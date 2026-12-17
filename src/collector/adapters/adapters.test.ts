import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  AdapterParseContext,
  CapabilityLookup,
  ProviderAdapter,
} from "@/lib/types";
import { __resetCodexDbCache } from "@/lib/codex-db";
import { zcodeStoredCapabilityUsage } from "../capabilities";
import { claudeAdapter } from "./claude";
import { codexAdapter } from "./codex";
import { piAdapter } from "./pi";
import { zcodeAdapter, __resetZcodeDbCache } from "./zcode";

const temporaryDirectories: string[] = [];

async function fixture(rows: unknown[], partial = false): Promise<string> {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "agentarium-adapter-"),
  );
  temporaryDirectories.push(directory);
  const filePath = path.join(directory, "session.jsonl");
  const body = rows.map((row) => JSON.stringify(row)).join("\n");
  await fs.writeFile(filePath, partial ? `${body}\n{"partial":` : body);
  return filePath;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

// Isolate the ZCode adapter's DB resolver so tests never read the real
// ~/.zcode database. Point it at a path that cannot exist; the adapter's
// read-only `fileMustExist` open fails gracefully. Tests that exercise the
// enrichment set ZCODE_DB_PATH to their own temp DB.
const ZCODE_DB_GUARD = "/dev/null/nonexistent-zcode-db";
const ZCODE_TASKS_DB_GUARD = "/dev/null/nonexistent-zcode-tasks-db";
const CODEX_DB_GUARD = "/dev/null/nonexistent-codex-db";
const CODEX_CATALOG_DB_GUARD = "/dev/null/nonexistent-codex-catalog-db";
beforeEach(() => {
  process.env.ZCODE_DB_PATH = ZCODE_DB_GUARD;
  process.env.ZCODE_TASKS_DB_PATH = ZCODE_TASKS_DB_GUARD;
  process.env.CODEX_STATE_DB_PATH = CODEX_DB_GUARD;
  process.env.CODEX_CATALOG_DB_PATH = CODEX_CATALOG_DB_GUARD;
  __resetCodexDbCache();
  __resetZcodeDbCache();
});
afterEach(() => {
  delete process.env.ZCODE_DB_PATH;
  delete process.env.ZCODE_TASKS_DB_PATH;
  delete process.env.CODEX_STATE_DB_PATH;
  delete process.env.CODEX_CATALOG_DB_PATH;
  __resetCodexDbCache();
  __resetZcodeDbCache();
});

async function parse(
  adapter: ProviderAdapter,
  rows: unknown[],
  partial = false,
  context?: AdapterParseContext,
) {
  return adapter.parse(await fixture(rows, partial), context);
}

describe("provider adapters", () => {
  it("normalizes Codex metadata, usage, and tools without retaining response bodies", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: {
          id: "codex-1",
          cwd: "/work/relay",
          git: { branch: "codex/feat/relay" },
          model_provider: "openai",
        },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Build the Relay dashboard" }],
        },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:02Z",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ text: "PRIVATE_RESPONSE_BODY" }],
        },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:03Z",
        payload: {
          type: "function_call",
          name: "exec_command",
          arguments: "SECRET_TOOL_ARGUMENTS",
        },
      },
      {
        type: "event_msg",
        timestamp: "2026-07-11T10:01:00Z",
        payload: {
          type: "token_count",
          info: { total_token_usage: { input_tokens: 100, output_tokens: 40 } },
        },
      },
      {
        type: "event_msg",
        timestamp: "2026-07-11T10:02:00Z",
        payload: { type: "task_complete" },
      },
    ]);
    expect(result.errors).toEqual([]);
    expect(result.sessions[0]).toMatchObject({
      externalId: "codex-1",
      title: "Build the Relay dashboard",
      repository: "relay",
      branch: "codex/feat/relay",
      status: "completed",
    });
    expect(JSON.stringify(result.sessions[0])).not.toContain(
      "PRIVATE_RESPONSE_BODY",
    );
    expect(JSON.stringify(result.sessions[0])).not.toContain(
      "SECRET_TOOL_ARGUMENTS",
    );
  });

  it("reports the Codex model from turn_context when a run produced no usage", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-24T09:00:00Z",
        payload: { id: "codex-noio", cwd: "/work/relay" },
      },
      {
        type: "turn_context",
        timestamp: "2026-07-24T09:00:01Z",
        payload: { model: "gpt-5.5" },
      },
      {
        // A zero-balance failure records a token_count with a null info body,
        // so no usage is extracted, but the model is still knowable.
        type: "event_msg",
        timestamp: "2026-07-24T09:00:02Z",
        payload: { type: "token_count", info: null },
      },
    ]);
    expect(result.errors).toEqual([]);
    expect(result.sessions[0].usage).toEqual([]);
    expect(result.sessions[0].model).toBe("gpt-5.5");
  });

  it("skips harness-injected wrapper blocks when titling Codex sessions", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: { id: "codex-title", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [
            {
              text: "<recommended_plugins>plugin catalog</recommended_plugins>",
            },
          ],
        },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:02Z",
        payload: {
          type: "message",
          role: "user",
          content: [
            {
              text: '<in-app-browser-context source="ambient-ui-state">This block is automatically supplied by the harness.</in-app-browser-context>',
            },
          ],
        },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:03Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Fix the sidebar layout" }],
        },
      },
    ]);
    expect(result.sessions[0].title).toBe("Fix the sidebar layout");
  });

  it("uses the Codex app database title when it is available", async () => {
    const dbDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "agentarium-codex-db-"),
    );
    temporaryDirectories.push(dbDir);
    const dbPath = path.join(dbDir, "state_5.sqlite");
    const db = new Database(dbPath);
    db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT NOT NULL)");
    db.prepare("INSERT INTO threads (id, title) VALUES (?, ?)").run(
      "codex-app-title",
      "Title shown in Codex",
    );
    db.close();
    process.env.CODEX_STATE_DB_PATH = dbPath;

    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: { id: "codex-app-title", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Original user request" }],
        },
      },
    ]);

    expect(result.sessions[0]?.title).toBe("Title shown in Codex");
  });

  async function catalogFixture(
    rows: Array<{
      threadId: string;
      title: string;
      hostId?: string;
      recency?: number;
      missing?: boolean;
    }>,
  ): Promise<string> {
    const dbDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "agentarium-codex-catalog-"),
    );
    temporaryDirectories.push(dbDir);
    const dbPath = path.join(dbDir, "codex-dev.db");
    const db = new Database(dbPath);
    db.exec(`CREATE TABLE local_thread_catalog (
      host_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      display_title TEXT NOT NULL,
      source_created_at REAL NOT NULL,
      source_updated_at REAL NOT NULL,
      source_recency_at REAL NOT NULL DEFAULT 0,
      missing_candidate INTEGER NOT NULL DEFAULT 0,
      observation_sequence INTEGER NOT NULL,
      PRIMARY KEY (host_id, thread_id)
    )`);
    const insert = db.prepare(
      `INSERT INTO local_thread_catalog
       (host_id, thread_id, display_title, source_created_at, source_updated_at, source_recency_at, missing_candidate, observation_sequence)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows)
      insert.run(
        row.hostId ?? "local",
        row.threadId,
        row.title,
        1789600000,
        1789600000,
        row.recency ?? 1789600000,
        row.missing ? 1 : 0,
        1,
      );
    db.close();
    return dbPath;
  }

  it("prefers the Codex thread catalog title over the legacy state title", async () => {
    const dbDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "agentarium-codex-db-"),
    );
    temporaryDirectories.push(dbDir);
    const statePath = path.join(dbDir, "state_5.sqlite");
    const stateDb = new Database(statePath);
    stateDb.exec(
      "CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT NOT NULL)",
    );
    stateDb
      .prepare("INSERT INTO threads (id, title) VALUES (?, ?)")
      .run("codex-catalog-title", "Frozen legacy title");
    stateDb.close();
    process.env.CODEX_STATE_DB_PATH = statePath;
    process.env.CODEX_CATALOG_DB_PATH = await catalogFixture([
      { threadId: "codex-catalog-title", title: "Clean Up Answer Bank" },
    ]);

    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-16T21:00:00Z",
        payload: { id: "codex-catalog-title", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-09-16T21:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Let's refine the answer bank a little bit" }],
        },
      },
    ]);

    expect(result.sessions[0]?.title).toBe("Clean Up Answer Bank");
  });

  it("uses the freshest non-missing Codex catalog row for a thread", async () => {
    process.env.CODEX_CATALOG_DB_PATH = await catalogFixture([
      {
        threadId: "codex-multi-host",
        title: "Synced cloud copy",
        hostId: "chatgpt:cloud",
        recency: 1789600000,
      },
      {
        threadId: "codex-multi-host",
        title: "Renamed on this machine",
        hostId: "local",
        recency: 1789605000,
      },
      {
        threadId: "codex-multi-host",
        title: "Deleted duplicate",
        hostId: "local:old",
        recency: 1789609999,
        missing: true,
      },
    ]);

    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-16T21:00:00Z",
        payload: { id: "codex-multi-host", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-09-16T21:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Original user request" }],
        },
      },
    ]);

    expect(result.sessions[0]?.title).toBe("Renamed on this machine");
  });

  it("uses the task input from a delegated Codex app title", async () => {
    const dbDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "agentarium-codex-db-"),
    );
    temporaryDirectories.push(dbDir);
    const dbPath = path.join(dbDir, "state_5.sqlite");
    const db = new Database(dbPath);
    db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT NOT NULL)");
    db.prepare("INSERT INTO threads (id, title) VALUES (?, ?)").run(
      "codex-delegated-title",
      `<codex_delegation>
  <source_thread_id>parent-thread</source_thread_id>
  <input>Redesign Agent Setup Inventory</input>
</codex_delegation>`,
    );
    db.close();
    process.env.CODEX_STATE_DB_PATH = dbPath;

    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: { id: "codex-delegated-title", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Raw delegated task" }],
        },
      },
    ]);

    expect(result.sessions[0]?.title).toBe("Redesign Agent Setup Inventory");
  });

  it("marks Codex as interrupted only for an explicit abort marker", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: { id: "codex-abort", cwd: "/work/relay" },
      },
      {
        type: "event_msg",
        timestamp: "2026-07-11T10:01:00Z",
        payload: { type: "task_started" },
      },
      {
        type: "event_msg",
        timestamp: "2026-07-11T10:02:00Z",
        payload: { type: "turn_aborted" },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({
      status: "interrupted",
      endedAt: "2026-07-11T10:02:00Z",
    });
  });

  it("preserves Codex subagent parentage and label", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: {
          id: "codex-child",
          cwd: "/work/relay",
          parent_thread_id: "codex-parent",
          agent_nickname: "Scout",
          source: {
            subagent: {
              thread_spawn: {
                parent_thread_id: "codex-parent",
                depth: 1,
              },
            },
          },
        },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Inspect the data model" }],
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({
      externalId: "codex-child",
      parentExternalId: "codex-parent",
      sessionKind: "subagent",
      agentLabel: "Scout",
      agentDepth: 1,
    });
  });

  it("nests a Codex agent-created thread under its delegation source", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-17T00:19:59Z",
        payload: {
          id: "codex-agent-created",
          cwd: "/work/relay",
          source: "vscode",
          thread_source: "agent_created_thread",
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:20:00Z",
        payload: {
          type: "function_call_output",
          id: "fco_codex-agent-created",
          name: "create_thread",
          namespace: "codex_app",
          output: `<codex_delegation>
  <source_thread_id>codex-originating-thread</source_thread_id>
  <input>Check whether a fresh task can access the sheet</input>
</codex_delegation>`,
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:20:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [
            { text: "Check whether a fresh task can access the sheet" },
          ],
        },
      },
    ]);

    expect(result.sessions[0]).toMatchObject({
      externalId: "codex-agent-created",
      parentExternalId: "codex-originating-thread",
      sessionKind: "thread",
      agentLabel: undefined,
      agentDepth: 1,
    });
  });

  it("keeps a Codex thread main when create_thread returned a plain result", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-17T00:09:07Z",
        payload: { id: "codex-originating-thread", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:10:05Z",
        payload: {
          type: "function_call",
          name: "create_thread",
          namespace: "mcp__codex_app",
          call_id: "call_create",
          arguments:
            '{"target":{"type":"project"},"title":"Clean up symlinks"}',
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:10:05Z",
        payload: {
          type: "function_call_output",
          call_id: "call_create",
          name: "create_thread",
          namespace: "mcp__codex_app",
          output: '{"threadId":"codex-agent-created","hostId":"local"}',
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:10:06Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Please clean up the migration symlinks" }],
        },
      },
    ]);

    expect(result.sessions[0]).toMatchObject({
      externalId: "codex-originating-thread",
      sessionKind: "main",
      agentDepth: 0,
    });
  });

  it("ignores delegation blobs on send_message_to_thread outputs", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-17T00:09:07Z",
        payload: { id: "codex-originating-thread", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:12:00Z",
        payload: {
          type: "function_call_output",
          name: "send_message_to_thread",
          namespace: "codex_app",
          output: `<codex_delegation>
  <source_thread_id>codex-agent-created</source_thread_id>
  <input>Cleanup finished; three symlinks remain.</input>
</codex_delegation>`,
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:12:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Thanks, please wrap up" }],
        },
      },
    ]);

    expect(result.sessions[0]).toMatchObject({
      externalId: "codex-originating-thread",
      sessionKind: "main",
      agentDepth: 0,
    });
  });

  it("prefers Codex session_meta parentage over the create_thread delegation", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-17T00:19:59Z",
        payload: {
          id: "codex-spawned-child",
          cwd: "/work/relay",
          parent_thread_id: "codex-meta-parent",
          agent_nickname: "Scout",
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:20:00Z",
        payload: {
          type: "function_call_output",
          name: "create_thread",
          namespace: "codex_app",
          output: `<codex_delegation>
  <source_thread_id>codex-delegation-parent</source_thread_id>
  <input>Task prompt</input>
</codex_delegation>`,
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-17T00:20:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Inspect the data model" }],
        },
      },
    ]);

    expect(result.sessions[0]).toMatchObject({
      parentExternalId: "codex-meta-parent",
      sessionKind: "subagent",
      agentLabel: "Scout",
    });
  });

  it("titles a Codex subagent from its agent path when no readable prompt exists", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-18T18:12:17Z",
        payload: {
          id: "codex-task-child",
          cwd: "/work/relay",
          parent_thread_id: "codex-parent",
          agent_nickname: "Parfit",
          agent_path: "/root/task_1_bootstrap",
          source: {
            subagent: {
              thread_spawn: {
                parent_thread_id: "codex-parent",
                depth: 1,
                agent_path: "/root/task_1_bootstrap",
                agent_nickname: "Parfit",
              },
            },
          },
        },
      },
      {
        type: "response_item",
        timestamp: "2026-07-18T18:12:18Z",
        payload: {
          type: "message",
          role: "user",
          content: [
            {
              type: "input_text",
              text: "<recommended_plugins>\nHere is a list of plugins.\n</recommended_plugins>",
            },
          ],
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({
      externalId: "codex-task-child",
      sessionKind: "subagent",
      title: "Task 1 bootstrap",
    });
  });

  it("normalizes Claude Code and tolerates a partially written final line", async () => {
    const result = await parse(
      claudeAdapter,
      [
        {
          type: "user",
          uuid: "u1",
          sessionId: "claude-1",
          timestamp: "2026-07-11T10:00:00Z",
          cwd: "/work/relay",
          gitBranch: "main",
          message: { role: "user", content: "Fix session filters" },
        },
        {
          type: "assistant",
          uuid: "a1",
          sessionId: "claude-1",
          timestamp: "2026-07-11T10:01:00Z",
          message: {
            role: "assistant",
            model: "claude-opus",
            content: [
              { type: "tool_use", name: "Read", input: { secret: true } },
            ],
          },
        },
        {
          type: "result",
          uuid: "r1",
          sessionId: "claude-1",
          timestamp: "2026-07-11T10:02:00Z",
        },
      ],
      true,
    );
    expect(result.sessions[0]).toMatchObject({
      externalId: "claude-1",
      provider: "claude",
      status: "completed",
    });
    expect(
      result.sessions[0].events.some((event) => event.title === "Used Read"),
    ).toBe(true);
  });

  it("attributes a linked worktree session to its parent repository", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "agentarium-worktree-"),
    );
    temporaryDirectories.push(directory);
    const repository = path.join(directory, "agent-sessions");
    const worktree = path.join(
      repository,
      ".worktrees",
      "backend-review-fixes",
    );
    const gitDirectory = path.join(repository, ".git");
    await fs.mkdir(
      path.join(gitDirectory, "worktrees", "backend-review-fixes"),
      {
        recursive: true,
      },
    );
    await fs.mkdir(worktree, { recursive: true });
    await fs.writeFile(
      path.join(worktree, ".git"),
      `gitdir: ${path.join(gitDirectory, "worktrees", "backend-review-fixes")}\n`,
    );

    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-worktree",
        cwd: worktree,
        gitBranch: "zcode/fix/backend-review-fixes",
        timestamp: "2026-08-04T22:46:19.726Z",
        message: { role: "user", content: "Review the backend changes" },
      },
    ]);

    expect(result.sessions[0]).toMatchObject({
      repository: "agent-sessions",
      cwd: worktree,
      branch: "zcode/fix/backend-review-fixes",
    });
  });

  it("normalizes Claude skill and MCP calls without retaining arguments", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u-cap",
        sessionId: "claude-capabilities",
        timestamp: "2026-07-22T10:00:00Z",
        message: { role: "user", content: "Inspect capability use" },
      },
      {
        type: "assistant",
        uuid: "a-skill",
        sessionId: "claude-capabilities",
        timestamp: "2026-07-22T10:01:00Z",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "skill-call",
              name: "Skill",
              input: { skill: "frontend-rules", args: "SECRET_ARGS" },
            },
            {
              type: "tool_use",
              id: "mcp-call",
              name: "mcp__github__search_prs",
              input: { query: "SECRET_QUERY" },
            },
          ],
        },
      },
    ]);

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({ kind: "skill", name: "frontend-rules" }),
      expect.objectContaining({ kind: "mcp", name: "github" }),
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toMatch(
      /SECRET_ARGS|SECRET_QUERY/,
    );
  });

  it("normalizes paired Claude slash-skill commands without retaining arguments", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "claude-command-skill",
        sessionId: "claude-command-capabilities",
        timestamp: "2026-08-16T18:43:28.362Z",
        message: {
          role: "user",
          content:
            "<command-message>commit</command-message>\n<command-name>/commit</command-name>\n<command-args>SECRET_ARGS</command-args>",
        },
      },
      {
        type: "user",
        uuid: "claude-unpaired-command",
        sessionId: "claude-command-capabilities",
        timestamp: "2026-08-16T18:44:00.000Z",
        message: {
          role: "user",
          content: "Mention only: <command-name>/not-invoked</command-name>",
        },
      },
    ]);

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      {
        externalId: "skill:claude-command-skill",
        kind: "skill",
        name: "commit",
        occurredAt: "2026-08-16T18:43:28.362Z",
      },
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toContain(
      "SECRET_ARGS",
    );
  });

  it("ignores Claude SKILL.md reads while retaining native Skill evidence", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map([
        ["/safe/links/frontend-rules/SKILL.md", "frontend-rules"],
      ]),
      mcpNames: new Map(),
    };
    const result = await parse(
      claudeAdapter,
      [
        {
          type: "assistant",
          uuid: "claude-native-and-read",
          sessionId: "claude-native-only",
          timestamp: "2026-07-22T10:01:00Z",
          message: {
            role: "assistant",
            content: [
              {
                type: "tool_use",
                id: "claude-native-skill",
                name: "Skill",
                input: { skill: "review-code-changes" },
              },
              {
                type: "tool_use",
                id: "claude-skill-read",
                name: "Read",
                input: { file_path: "/safe/links/frontend-rules/SKILL.md" },
              },
            ],
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({
        externalId: "skill:claude-native-skill",
        kind: "skill",
        name: "review-code-changes",
      }),
    ]);
  });

  it("normalizes exact Codex skill reads and namespaced MCP calls", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map([
        ["/safe/links/frontend-rules/SKILL.md", "frontend-rules"],
        ["/safe/source/frontend-rules/SKILL.md", "frontend-rules"],
      ]),
      mcpNames: new Map([["github", "github"]]),
    };
    const result = await parse(
      codexAdapter,
      [
        {
          type: "session_meta",
          timestamp: "2026-07-22T10:00:00Z",
          payload: { id: "codex-capabilities", cwd: "/work/relay" },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:01:00Z",
          payload: {
            type: "function_call",
            call_id: "read-skill",
            name: "exec_command",
            arguments: JSON.stringify({
              cmd: "sed -n '1,240p' /safe/links/frontend-rules/SKILL.md",
            }),
          },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:02:00Z",
          payload: {
            type: "function_call",
            call_id: "github-call",
            namespace: "mcp__codex_apps__github",
            name: "_search_prs",
            arguments: "SECRET_MCP_ARGUMENTS",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:03:00Z",
          payload: {
            type: "function_call",
            call_id: "unmatched-read",
            name: "exec_command",
            arguments: JSON.stringify({ cmd: "cat /tmp/SKILL.md" }),
          },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:04:00Z",
          payload: {
            type: "developer",
            content: "Catalog: /safe/links/frontend-rules/SKILL.md",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:05:00Z",
          payload: {
            type: "function_call",
            call_id: "patch-skill",
            name: "apply_patch",
            arguments: JSON.stringify({
              patch: "*** Update File: /safe/links/frontend-rules/SKILL.md",
            }),
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({ kind: "skill", name: "frontend-rules" }),
      expect.objectContaining({ kind: "mcp", name: "github" }),
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toContain(
      "SECRET_MCP_ARGUMENTS",
    );
  });

  it("normalizes Codex custom tool calls without retaining input", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map([
        ["/safe/links/frontend-rules/SKILL.md", "frontend-rules"],
      ]),
      mcpNames: new Map([["event_stream", "event-stream"]]),
    };
    const result = await parse(
      codexAdapter,
      [
        {
          type: "session_meta",
          timestamp: "2026-07-22T10:00:00Z",
          payload: { id: "codex-custom-capabilities", cwd: "/work/relay" },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:01:00Z",
          id: "custom-row-read",
          payload: {
            type: "custom_tool_call",
            call_id: "custom-read-skill",
            name: "exec_command",
            input:
              "sed -n '1,240p' /safe/links/frontend-rules/SKILL.md && echo SECRET_CUSTOM_INPUT",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:02:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "custom-event-stream",
            name: "mcp__event_stream__publish",
            input: "SECRET_CUSTOM_MCP_INPUT",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:03:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "custom-unmatched-read",
            name: "exec_command",
            input: "cat /tmp/SKILL.md",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-07-22T10:04:00Z",
          payload: {
            type: "developer",
            content: "Mention only: /safe/links/frontend-rules/SKILL.md",
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({
        externalId: "skill-read:custom-read-skill:frontend-rules",
        kind: "skill",
        name: "frontend-rules",
      }),
      expect.objectContaining({
        externalId: "mcp:custom-event-stream",
        kind: "mcp",
        name: "event-stream",
      }),
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toMatch(
      /SECRET_CUSTOM_INPUT|SECRET_CUSTOM_MCP_INPUT|custom-unmatched-read/,
    );
    expect(
      result.sessions[0]?.events.filter((event) => event.kind === "tool"),
    ).toHaveLength(3);
    expect(
      result.sessions[0]?.events
        .filter((event) => event.kind === "tool")
        .map((event) => event.externalId),
    ).toEqual([
      "custom-read-skill",
      "custom-event-stream",
      "custom-unmatched-read",
    ]);
  });

  it("normalizes Codex execution-wrapper skill reads", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map([
        ["/safe/links/frontend-rules/SKILL.md", "frontend-rules"],
      ]),
      mcpNames: new Map(),
    };
    const result = await parse(
      codexAdapter,
      [
        {
          type: "session_meta",
          timestamp: "2026-08-02T10:00:00Z",
          payload: { id: "codex-execution-wrapper", cwd: "/work/relay" },
        },
        {
          type: "response_item",
          timestamp: "2026-08-02T10:01:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "execution-wrapper-read",
            name: "exec",
            input:
              'const result = await tools.exec_command({"cmd":"sed -n \'1,240p\' /safe/links/frontend-rules/SKILL.md","workdir":"/work/relay"});',
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({
        externalId: "skill-read:execution-wrapper-read:frontend-rules",
        kind: "skill",
        name: "frontend-rules",
      }),
    ]);
  });

  it("normalizes only executed MCP calls inside Codex execution wrappers", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map(),
      mcpNames: new Map([["node_repl", "node_repl"]]),
    };
    const result = await parse(
      codexAdapter,
      [
        {
          type: "session_meta",
          timestamp: "2026-08-22T10:00:00Z",
          payload: { id: "codex-nested-mcp-wrapper", cwd: "/work/relay" },
        },
        {
          type: "response_item",
          timestamp: "2026-08-22T10:01:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "nested-mcp-call",
            name: "exec",
            input:
              'const pattern = /\\{/;\nconst r = await tools.mcp__node_repl__js({title:"Use browser",code:`SECRET_BROWSER_CODE`});\nconst verification = await tools.mcp__node_repl__js({title:"Verify browser",code:`SECOND_SECRET`});',
          },
        },
        {
          type: "response_item",
          timestamp: "2026-08-22T10:02:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "nested-mcp-mention",
            name: "exec",
            input:
              'text("Documentation mentions await tools.mcp__node_repl__js({})");',
          },
        },
        {
          type: "response_item",
          timestamp: "2026-08-22T10:03:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "nested-mcp-template-mention",
            name: "exec",
            input:
              "const docs = `Example:\nawait tools.mcp__node_repl__js({})\n`;",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-08-22T10:04:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "nested-mcp-comment-mention",
            name: "exec",
            input:
              "/* Example:\nawait tools.mcp__node_repl__js({})\n*/\ntext('done');",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-08-22T10:05:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "nested-mcp-uninvoked-function",
            name: "exec",
            input:
              "async function later() {\nawait tools.mcp__node_repl__js({});\n}",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-08-22T10:06:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "nested-mcp-false-condition",
            name: "exec",
            input: "if (false)\nawait tools.mcp__node_repl__js({});",
          },
        },
        {
          type: "response_item",
          timestamp: "2026-08-22T10:07:00Z",
          payload: {
            type: "custom_tool_call",
            call_id: "nested-mcp-uninvoked-arrow",
            name: "exec",
            input:
              "const later = async () =>\nawait tools.mcp__node_repl__js({});",
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      {
        externalId: "mcp:nested-mcp-call:0",
        kind: "mcp",
        name: "node_repl",
        toolName: "js",
        occurredAt: "2026-08-22T10:01:00Z",
      },
      {
        externalId: "mcp:nested-mcp-call:1",
        kind: "mcp",
        name: "node_repl",
        toolName: "js",
        occurredAt: "2026-08-22T10:01:00Z",
      },
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toContain(
      "SECRET_BROWSER_CODE",
    );
  });

  it("skips capability evidence with missing or malformed timestamps", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map([
        ["/safe/links/frontend-rules/SKILL.md", "frontend-rules"],
      ]),
      mcpNames: new Map([["github", "github"]]),
    };
    const contexts = { capabilities: lookup };
    const [claude, codex, pi, zcode] = await Promise.all([
      parse(claudeAdapter, [
        {
          type: "assistant",
          sessionId: "claude-malformed-capability-time",
          timestamp: "not-a-date",
          message: {
            role: "assistant",
            content: [
              {
                type: "tool_use",
                id: "claude-invalid-time",
                name: "Skill",
                input: { skill: "frontend-rules" },
              },
            ],
          },
        },
      ]),
      parse(
        codexAdapter,
        [
          {
            type: "session_meta",
            timestamp: "2026-07-22T10:00:00Z",
            payload: { id: "codex-malformed-capability-time" },
          },
          {
            type: "response_item",
            timestamp: "invalid",
            payload: {
              type: "custom_tool_call",
              call_id: "codex-invalid-time",
              name: "exec_command",
              input: "cat /safe/links/frontend-rules/SKILL.md",
            },
          },
        ],
        false,
        contexts,
      ),
      parse(
        piAdapter,
        [
          {
            type: "session",
            id: "pi-malformed-capability-time",
            timestamp: "2026-07-22T10:00:00Z",
          },
          {
            type: "message",
            message: {
              role: "assistant",
              content: [
                {
                  type: "toolCall",
                  id: "pi-missing-time",
                  name: "mcp__github__search_prs",
                },
              ],
            },
          },
        ],
        false,
        contexts,
      ),
      parse(zcodeAdapter, [
        {
          type: "model_io",
          sessionId: "zcode-malformed-capability-time",
          startedAt: "not-a-date",
          response: {
            toolCalls: [
              {
                id: "zcode-invalid-time",
                name: "Skill",
                arguments: { skill: "frontend-rules" },
              },
            ],
          },
        },
      ]),
    ]);

    for (const result of [claude, codex, pi, zcode]) {
      expect(result.sessions[0]?.capabilityUsage).toEqual([]);
    }
  });

  it("prefers Claude's latest custom title over generated titles and user messages", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-title",
        timestamp: "2026-07-11T10:00:00Z",
        message: { role: "user", content: "Original user request" },
      },
      {
        type: "ai-title",
        sessionId: "claude-title",
        aiTitle: "Generated session title",
      },
      {
        type: "custom-title",
        sessionId: "claude-title",
        customTitle: "First custom title",
      },
      {
        type: "custom-title",
        sessionId: "claude-title",
        customTitle: "Latest custom title",
      },
    ]);

    expect(result.sessions[0]?.title).toBe("Latest custom title");
  });

  it("uses Claude's latest generated title when no custom title exists", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-ai-title",
        timestamp: "2026-07-11T10:00:00Z",
        message: { role: "user", content: "Original user request" },
      },
      {
        type: "ai-title",
        sessionId: "claude-ai-title",
        aiTitle: "First generated title",
      },
      {
        type: "ai-title",
        sessionId: "claude-ai-title",
        aiTitle: "Latest generated title",
      },
    ]);

    expect(result.sessions[0]?.title).toBe("Latest generated title");
  });

  it("recognizes a current-format Claude end turn as completed", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-current",
        timestamp: "2026-07-11T10:00:00Z",
        message: { role: "user", content: "Explain the status" },
      },
      {
        type: "assistant",
        uuid: "a1",
        sessionId: "claude-current",
        timestamp: "2026-07-11T10:01:00Z",
        message: {
          role: "assistant",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "PRIVATE_RESPONSE_BODY" }],
        },
      },
    ]);
    expect(result.sessions[0]?.status).toBe("completed");
  });

  it("marks Claude rate-limit errors as usage-limit failures", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-rate-limited",
        timestamp: "2026-07-21T23:00:00Z",
        message: { role: "user", content: "Continue the task" },
      },
      {
        type: "assistant",
        uuid: "a1",
        sessionId: "claude-rate-limited",
        timestamp: "2026-07-21T23:01:00Z",
        error: "rate_limit",
        message: {
          role: "assistant",
          stop_reason: "stop_sequence",
          content: [],
        },
      },
    ]);

    expect(result.sessions[0]).toMatchObject({
      status: "failed",
      statusReason: "usage_limit",
    });
  });

  it("uses Claude's agent id for sidechains and links them to the main session", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-parent",
        agentId: "agent-child",
        isSidechain: true,
        timestamp: "2026-07-11T10:00:00Z",
        message: { role: "user", content: "Fix the child task" },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({
      externalId: "agent-child",
      parentExternalId: "claude-parent",
      sessionKind: "subagent",
      agentLabel: "agent-child",
      agentDepth: 1,
    });
  });

  it("marks a stale trailing Claude user message as incomplete", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-unanswered",
        timestamp: "2020-01-01T10:00:00Z",
        message: { role: "user", content: "Are you still there?" },
      },
    ]);
    expect(result.sessions[0]?.status).toBe("incomplete");
  });

  it("normalizes Pi lifecycle records", async () => {
    const result = await parse(piAdapter, [
      {
        type: "session",
        id: "pi-1",
        timestamp: "2026-07-11T10:00:00Z",
        cwd: "/work/relay",
      },
      {
        type: "model_change",
        id: "m1",
        parentId: "pi-1",
        timestamp: "2026-07-11T10:00:01Z",
        modelId: "gpt-5",
        provider: "openai",
      },
      {
        type: "message",
        id: "u1",
        parentId: "pi-1",
        timestamp: "2026-07-11T10:00:02Z",
        message: { role: "user", content: "Inspect local sessions" },
      },
      {
        type: "message",
        id: "a1",
        parentId: "pi-1",
        timestamp: "2026-07-11T10:00:03Z",
        message: {
          role: "assistant",
          model: "gpt-5",
          content: [{ type: "text", text: "PRIVATE_RESPONSE_BODY" }],
          usage: { input: 100, output: 20 },
        },
      },
      { type: "session_end", id: "end", timestamp: "2026-07-11T10:05:00Z" },
    ]);
    expect(result.sessions[0]).toMatchObject({
      externalId: "pi-1",
      title: "Inspect local sessions",
      status: "completed",
    });
    expect(result.sessions[0].model).toBe("gpt-5");
  });

  it("recognizes a Pi assistant stop as a completed turn", async () => {
    const timestamp = new Date().toISOString();
    const result = await parse(piAdapter, [
      {
        type: "session",
        id: "pi-stopped",
        timestamp,
        cwd: "/work/relay",
      },
      {
        type: "message",
        id: "u1",
        timestamp,
        message: { role: "user", content: "Inspect local sessions" },
      },
      {
        type: "message",
        id: "a1",
        timestamp,
        message: {
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "text", text: "PRIVATE_RESPONSE_BODY" }],
        },
      },
    ]);

    expect(result.sessions[0]?.status).toBe("completed");
  });

  it("normalizes Pi exact skill reads and namespaced MCP calls", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map([
        ["/safe/links/frontend-rules/SKILL.md", "frontend-rules"],
      ]),
      mcpNames: new Map(),
    };
    const result = await parse(
      piAdapter,
      [
        {
          type: "session",
          id: "pi-capabilities",
          timestamp: "2026-07-22T10:00:00Z",
        },
        {
          type: "message",
          id: "pi-call-row",
          timestamp: "2026-07-22T10:01:00Z",
          message: {
            role: "assistant",
            content: [
              {
                type: "toolCall",
                id: "pi-read",
                name: "read",
                arguments: { path: "/safe/links/frontend-rules/SKILL.md" },
              },
              {
                type: "toolCall",
                id: "pi-mcp",
                namespace: "mcp__codex_apps__github",
                name: "_search_prs",
                arguments: { query: "SECRET_PI_QUERY" },
              },
            ],
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({ kind: "skill", name: "frontend-rules" }),
      expect.objectContaining({ kind: "mcp", name: "github" }),
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toContain(
      "SECRET_PI_QUERY",
    );
  });

  it("normalizes Zcode model I/O without storing request or response bodies", async () => {
    const result = await parse(zcodeAdapter, [
      {
        type: "model_io",
        sessionId: "z-1",
        turnId: "t1",
        startedAt: "2026-07-11T10:00:00Z",
        completedAt: "2026-07-11T10:01:00Z",
        model: "gpt-5",
        request: { content: "Plan the collector" },
        response: { content: "PRIVATE_ZCODE_RESPONSE" },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({
      externalId: "z-1",
      title: "Plan the collector",
      provider: "zcode",
      status: "completed",
    });
    expect(JSON.stringify(result.sessions[0])).not.toContain(
      "PRIVATE_ZCODE_RESPONSE",
    );
  });

  it("normalizes Zcode Skill and MCP calls without retaining inputs", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map(),
      mcpNames: new Map([
        ["plugin_openai-developers_openaideveloperdocs", "openaiDeveloperDocs"],
      ]),
    };
    const result = await parse(
      zcodeAdapter,
      [
        {
          type: "model_io",
          sessionId: "z-capabilities",
          turnId: "turn-capabilities",
          startedAt: "2026-07-22T10:00:00Z",
          completedAt: "2026-07-22T10:01:00Z",
          request: {
            messages: [
              {
                role: "assistant",
                toolCalls: [
                  {
                    id: "z-skill",
                    name: "Skill",
                    arguments: {
                      skill: "review-code-changes",
                      args: "SECRET_ZCODE_ARGS",
                    },
                  },
                  {
                    id: "z-mcp",
                    name: "mcp__plugin_openai-developers_openaiDeveloperDocs__search_openai_docs",
                    arguments: { query: "SECRET_ZCODE_QUERY" },
                  },
                ],
              },
            ],
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({ kind: "skill", name: "review-code-changes" }),
      expect.objectContaining({ kind: "mcp", name: "openaiDeveloperDocs" }),
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toMatch(
      /SECRET_ZCODE_ARGS|SECRET_ZCODE_QUERY/,
    );
  });

  it("ignores Zcode rollout SKILL.md reads while retaining native Skill evidence", async () => {
    const lookup: CapabilityLookup = {
      skillFiles: new Map([
        ["/safe/links/frontend-rules/SKILL.md", "frontend-rules"],
      ]),
      mcpNames: new Map(),
    };
    const result = await parse(
      zcodeAdapter,
      [
        {
          type: "model_io",
          sessionId: "z-native-only",
          startedAt: "2026-07-22T10:00:00Z",
          completedAt: "2026-07-22T10:01:00Z",
          request: {
            messages: [
              {
                role: "assistant",
                toolCalls: [
                  {
                    id: "z-native-skill",
                    name: "Skill",
                    arguments: { skill: "systematic-debugging" },
                  },
                  {
                    id: "z-skill-read",
                    name: "read",
                    arguments: {
                      path: "/safe/links/frontend-rules/SKILL.md",
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
      false,
      { capabilities: lookup },
    );

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({
        externalId: "skill:z-native-skill",
        kind: "skill",
        name: "systematic-debugging",
      }),
    ]);
  });

  it("normalizes authoritative Zcode database capability usage safely", () => {
    const capabilityUsage = zcodeStoredCapabilityUsage(
      [
        {
          id: "message-1",
          timeCreated: 1_750_000_000_000,
          data: { role: "assistant" },
          parts: [
            {
              id: "skill-part",
              timeCreated: 1_750_000_000_100,
              data: {
                type: "tool",
                tool: "Skill",
                state: {
                  input: {
                    skill: "systematic-debugging",
                    args: "PRIVATE_SKILL_INPUT",
                  },
                  output: "PRIVATE_SKILL_OUTPUT",
                },
              },
            },
            {
              id: "unsafe-part",
              timeCreated: 1_750_000_000_200,
              data: {
                type: "text",
                tool: "Skill",
                state: { input: { skill: "must-not-appear" } },
              },
            },
          ],
        },
      ],
      [
        {
          toolCallId: "mcp-call",
          toolName:
            "mcp__plugin_openai-developers_openaiDeveloperDocs__search_openai_docs",
          startedAt: 1_750_000_000_300,
        },
        {
          toolCallId: "plain-call",
          toolName: "read",
          startedAt: 1_750_000_000_400,
        },
      ],
      {
        skillFiles: new Map(),
        mcpNames: new Map([
          [
            "plugin_openai-developers_openaideveloperdocs",
            "openaiDeveloperDocs",
          ],
        ]),
      },
    );

    expect(capabilityUsage).toEqual([
      {
        externalId: "skill:skill-part",
        kind: "skill",
        name: "systematic-debugging",
        occurredAt: new Date(1_750_000_000_100).toISOString(),
      },
      {
        externalId: "mcp:mcp-call",
        kind: "mcp",
        name: "openaiDeveloperDocs",
        toolName: "search_openai_docs",
        occurredAt: new Date(1_750_000_000_300).toISOString(),
      },
    ]);
    expect(JSON.stringify(capabilityUsage)).not.toMatch(
      /PRIVATE_SKILL_INPUT|PRIVATE_SKILL_OUTPUT|must-not-appear|plain-call/,
    );
  });

  it("skips malformed authoritative Zcode database capability timestamps", () => {
    const capabilityUsage = zcodeStoredCapabilityUsage(
      [
        {
          id: "message-invalid-time",
          timeCreated: Number.NaN,
          data: { role: "assistant" },
          parts: [
            {
              id: "skill-invalid-time",
              timeCreated: Number.NaN,
              data: {
                type: "tool",
                tool: "Skill",
                state: { input: { skill: "systematic-debugging" } },
              },
            },
          ],
        },
      ],
      [
        {
          toolCallId: "mcp-invalid-time",
          toolName: "mcp__github__search_prs",
          startedAt: Number.NaN,
        },
      ],
    );

    expect(capabilityUsage).toEqual([]);
  });

  it("captures MCP calls recorded only as Zcode tool parts", () => {
    const capabilityUsage = zcodeStoredCapabilityUsage(
      [
        {
          id: "message-part-mcp",
          timeCreated: 1_750_000_000_000,
          data: { role: "assistant" },
          parts: [
            {
              id: "analyze-part",
              timeCreated: 1_750_000_000_100,
              data: {
                type: "tool",
                callID: "call_analyze",
                tool: "mcp__4_5v_mcp__analyze_image",
                state: {
                  input: { imageSource: "PRIVATE_IMAGE_URL" },
                  output: "PRIVATE_ANALYSIS",
                },
              },
            },
            {
              id: "no-call-id-part",
              timeCreated: 1_750_000_000_150,
              data: {
                type: "tool",
                tool: "mcp__4_5v_mcp__analyze_image",
              },
            },
            {
              id: "plain-tool-part",
              timeCreated: 1_750_000_000_200,
              data: {
                type: "tool",
                callID: "call_bash",
                tool: "Bash",
              },
            },
          ],
        },
      ],
      [],
    );

    expect(capabilityUsage).toEqual([
      {
        externalId: "mcp:call_analyze",
        kind: "mcp",
        name: "4_5v_mcp",
        toolName: "analyze_image",
        occurredAt: new Date(1_750_000_000_100).toISOString(),
      },
    ]);
    expect(JSON.stringify(capabilityUsage)).not.toMatch(
      /PRIVATE_IMAGE_URL|PRIVATE_ANALYSIS/,
    );
  });

  it("keeps a single record when a Zcode MCP call appears in both tool usage and a tool part", () => {
    const capabilityUsage = zcodeStoredCapabilityUsage(
      [
        {
          id: "message-shared-call",
          timeCreated: 1_750_000_000_000,
          data: { role: "assistant" },
          parts: [
            {
              id: "shared-part",
              timeCreated: 1_750_000_000_100,
              data: {
                type: "tool",
                callID: "shared-call",
                tool: "mcp__node_repl__js",
              },
            },
          ],
        },
      ],
      [
        {
          toolCallId: "shared-call",
          toolName: "mcp__node_repl__js",
          startedAt: 1_750_000_000_300,
        },
      ],
    );

    expect(capabilityUsage).toEqual([
      {
        externalId: "mcp:shared-call",
        kind: "mcp",
        name: "node_repl",
        toolName: "js",
        occurredAt: new Date(1_750_000_000_300).toISOString(),
      },
    ]);
  });

  it("normalizes Zcode capability calls found only in a model response", async () => {
    const result = await parse(zcodeAdapter, [
      {
        type: "model_io",
        sessionId: "z-response-capabilities",
        startedAt: "2026-07-22T10:00:00Z",
        completedAt: "2026-07-22T10:01:00Z",
        request: { messages: [] },
        response: {
          toolCalls: [
            {
              id: "z-response-skill",
              name: "Skill",
              arguments: {
                skill: "review-code-changes",
                args: "SECRET_RESPONSE_ARGS",
              },
            },
          ],
        },
      },
    ]);

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({ kind: "skill", name: "review-code-changes" }),
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toContain(
      "SECRET_RESPONSE_ARGS",
    );
  });

  it("deduplicates echoed Zcode request and response calls by stable call id", async () => {
    const echoedCall = {
      id: "z-echoed-call",
      name: "mcp__openaiDeveloperDocs__search_openai_docs",
      arguments: { query: "SECRET_ECHO_QUERY" },
    };
    const result = await parse(zcodeAdapter, [
      {
        type: "model_io",
        sessionId: "z-echoed-capability",
        startedAt: "2026-07-22T10:00:00Z",
        completedAt: "2026-07-22T10:01:00Z",
        request: { messages: [{ role: "assistant", toolCalls: [echoedCall] }] },
        response: { toolCalls: [echoedCall] },
      },
    ]);

    expect(result.sessions[0]?.capabilityUsage).toEqual([
      expect.objectContaining({
        externalId: "mcp:z-echoed-call",
        kind: "mcp",
        name: "openaideveloperdocs",
      }),
    ]);
    expect(JSON.stringify(result.sessions[0]?.capabilityUsage)).not.toContain(
      "SECRET_ECHO_QUERY",
    );
  });

  it("uses explicit Zcode cancellation and failure statuses", async () => {
    const cancelled = await parse(zcodeAdapter, [
      {
        sessionId: "z-cancelled",
        timestamp: "2026-07-11T10:00:00Z",
        status: "cancelled",
      },
    ]);
    const failed = await parse(zcodeAdapter, [
      {
        sessionId: "z-failed",
        timestamp: "2026-07-11T10:00:00Z",
        status: "failed",
      },
    ]);
    expect(cancelled.sessions[0]?.status).toBe("interrupted");
    expect(failed.sessions[0]?.status).toBe("failed");
    expect(failed.sessions[0]?.statusReason).toBe("execution_error");
  });

  it("resolves the Zcode workspace from Zcode's session DB when the rollout omits cwd", async () => {
    const dbDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "agentarium-zcode-db-"),
    );
    temporaryDirectories.push(dbDir);
    const dbPath = path.join(dbDir, "db.sqlite");
    const db = new Database(dbPath);
    db.exec(
      "CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT NOT NULL, title TEXT NOT NULL)",
    );
    db.prepare(
      "INSERT INTO session (id, directory, title) VALUES (?, ?, ?)",
    ).run("z-1", "/projects/relay-demo", "Build the session inspector");
    db.close();
    process.env.ZCODE_DB_PATH = dbPath;
    __resetZcodeDbCache();

    const result = await parse(zcodeAdapter, [
      {
        type: "model_io",
        sessionId: "z-1",
        turnId: "t1",
        startedAt: "2026-07-11T10:00:00Z",
        completedAt: "2026-07-11T10:01:00Z",
        model: "gpt-5",
        request: { content: "Plan the collector" },
        response: { content: "PRIVATE_ZCODE_RESPONSE" },
      },
    ]);
    const session = result.sessions[0];
    expect(session?.cwd).toBe("/projects/relay-demo");
    expect(session?.repository).toBe("relay-demo");
    expect(session?.summary).toBe("Zcode session in relay-demo.");
    expect(session?.title).toBe("Build the session inspector");
  });

  it("leaves the Zcode workspace unknown when the session id is absent from the DB", async () => {
    const result = await parse(zcodeAdapter, [
      {
        type: "model_io",
        sessionId: "z-missing",
        startedAt: "2026-07-11T10:00:00Z",
        completedAt: "2026-07-11T10:01:00Z",
        model: "gpt-5",
        request: { content: "Hello" },
      },
    ]);
    const session = result.sessions[0];
    expect(session?.cwd).toBeUndefined();
    expect(session?.repository).toBeUndefined();
    expect(session?.summary).toBe("Zcode session in an unknown workspace.");
  });

  it("accumulates Claude usage per model and counts each message once", async () => {
    const assistantRow = (
      uuid: string,
      id: string,
      model: string,
      usage: Record<string, number>,
    ) => ({
      type: "assistant",
      uuid,
      sessionId: "claude-usage",
      timestamp: "2026-07-11T10:01:00Z",
      message: { role: "assistant", id, model, usage },
    });
    const result = await parse(claudeAdapter, [
      assistantRow("a1", "msg_1", "claude-fable-5", {
        input_tokens: 100,
        output_tokens: 50,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 200,
      }),
      // Streaming repeats the same message id — must not double count.
      assistantRow("a2", "msg_1", "claude-fable-5", {
        input_tokens: 100,
        output_tokens: 50,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 200,
      }),
      assistantRow("a3", "msg_2", "claude-sonnet-5", {
        input_tokens: 10,
        output_tokens: 5,
      }),
      assistantRow("a4", "msg_3", "<synthetic>", { input_tokens: 999 }),
    ]);
    expect(result.sessions[0].usage).toEqual([
      {
        model: "claude-fable-5",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 1000,
        cacheWriteTokens: 200,
      },
      {
        model: "claude-sonnet-5",
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    ]);
    expect(result.sessions[0].model).toBe("claude-fable-5");
  });

  it("normalizes cumulative Codex usage and attributes it to the turn model", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: { id: "codex-usage", model_provider: "openai" },
      },
      {
        type: "turn_context",
        timestamp: "2026-07-11T10:00:01Z",
        payload: { model: "gpt-5.5" },
      },
      {
        type: "event_msg",
        timestamp: "2026-07-11T10:00:02Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 500,
              cached_input_tokens: 100,
              output_tokens: 40,
            },
          },
        },
      },
      {
        type: "event_msg",
        timestamp: "2026-07-11T10:01:00Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 1000,
              cached_input_tokens: 800,
              output_tokens: 90,
              reasoning_output_tokens: 30,
            },
          },
        },
      },
    ]);
    // Last cumulative total wins; cached tokens are a subset of input.
    expect(result.sessions[0].usage).toEqual([
      {
        model: "gpt-5.5",
        inputTokens: 200,
        outputTokens: 90,
        cacheReadTokens: 800,
        cacheWriteTokens: 0,
      },
    ]);
    expect(result.sessions[0].model).toBe("gpt-5.5");
  });

  it("sums Pi reported cost alongside normalized usage", async () => {
    const result = await parse(piAdapter, [
      {
        type: "session",
        id: "pi-cost",
        timestamp: "2026-07-11T10:00:00Z",
        cwd: "/work/relay",
      },
      {
        type: "message",
        id: "a1",
        timestamp: "2026-07-11T10:00:01Z",
        message: {
          role: "assistant",
          model: "z-ai/glm-5.2",
          content: [],
          usage: {
            input: 100,
            output: 10,
            cacheRead: 50,
            cacheWrite: 0,
            cost: { total: 0.002 },
          },
        },
      },
      {
        type: "message",
        id: "a2",
        timestamp: "2026-07-11T10:00:02Z",
        message: {
          role: "assistant",
          model: "z-ai/glm-5.2",
          content: [],
          usage: {
            input: 200,
            output: 20,
            cacheRead: 100,
            cacheWrite: 0,
            cost: { total: 0.003 },
          },
        },
      },
    ]);
    expect(result.sessions[0].usage).toEqual([
      {
        model: "z-ai/glm-5.2",
        inputTokens: 300,
        outputTokens: 30,
        cacheReadTokens: 150,
        cacheWriteTokens: 0,
        reportedCostUsd: 0.005,
      },
    ]);
  });

  it("normalizes Zcode camelCase usage where input includes cache tokens", async () => {
    const result = await parse(zcodeAdapter, [
      {
        type: "model_io",
        sessionId: "z-usage",
        startedAt: "2026-07-11T10:00:00Z",
        completedAt: "2026-07-11T10:01:00Z",
        model: { modelId: "GLM-5.2", providerId: "builtin:zai-coding-plan" },
        response: {
          usage: {
            inputTokens: 1000,
            outputTokens: 50,
            cacheReadTokens: 600,
            cacheWriteTokens: 100,
          },
        },
      },
    ]);
    expect(result.sessions[0].usage).toEqual([
      {
        model: "GLM-5.2",
        inputTokens: 300,
        outputTokens: 50,
        cacheReadTokens: 600,
        cacheWriteTokens: 100,
      },
    ]);
  });

  it("treats a zero-byte source as an empty session", async () => {
    const result = await parse(claudeAdapter, []);
    expect(result.sessions).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it("returns a structured parse error for a malformed source", async () => {
    const result = await parse(codexAdapter, [], true);
    expect(result.sessions).toEqual([]);
    expect(result.errors[0]).toMatchObject({
      provider: "codex",
      code: "parse_error",
    });
  });
});

it("joins explicit Codex plugin attribution by call, server and tool without double counting", async () => {
  const timestamp = "2026-09-13T12:00:00Z";
  const call = (id: string, server: string) => ({
    timestamp,
    type: "response_item",
    payload: {
      type: "function_call",
      call_id: id,
      name: "js",
      namespace: `mcp__${server}`,
      arguments: "{}",
    },
  });
  const completed = (id: string, server: string, pluginId: string) => ({
    timestamp,
    type: "event_msg",
    payload: {
      type: "item_completed",
      item: {
        type: "McpToolCall",
        id,
        server,
        tool: "js",
        pluginId,
        arguments: { secret: "PRIVATE_ARGUMENT" },
        result: "PRIVATE_RESULT",
      },
    },
  });
  const file = await fixture([
    {
      timestamp,
      type: "session_meta",
      payload: { id: "plugin-attribution", cwd: "/safe" },
    },
    call("a", "cua_repl"),
    completed("a", "cua_repl", "unified-computer-use@openai-bundled"),
    completed("a", "cua_repl", "unified-computer-use@openai-bundled"),
    call("b", "node_repl"),
    completed("b", "other-server", "browser@openai-bundled"),
    call("c", "node_repl"),
    completed("c", "node_repl", "../../PRIVATE_PLUGIN"),
    call("d", "node_repl"),
    completed("d", "node_repl", "one@market"),
    completed("d", "node_repl", "two@market"),
  ]);
  const result = await codexAdapter.parse(file);
  const usage = result.sessions[0]!.capabilityUsage;
  expect(usage).toHaveLength(4);
  expect(usage[0]).toMatchObject({
    name: "cua_repl",
    pluginId: "unified-computer-use@openai-bundled",
  });
  for (const item of usage.slice(1))
    expect(item).not.toHaveProperty("pluginId");
  expect(JSON.stringify(usage)).not.toMatch(
    /PRIVATE_ARGUMENT|PRIVATE_RESULT|PRIVATE_PLUGIN/,
  );
});

describe("file change counts", () => {
  it("counts Claude edits without retaining the paths or the code", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        timestamp: "2026-07-11T10:00:00Z",
        cwd: "/work/relay",
        message: { role: "user", content: "Refactor the parser" },
      },
      {
        type: "assistant",
        uuid: "a1",
        timestamp: "2026-07-11T10:00:05Z",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "call-1",
              name: "Edit",
              input: {
                file_path: "/work/relay/src/parser.ts",
                old_string: "const a = 1;",
                new_string: "const a = 2;\nconst b = 3;",
              },
            },
            {
              type: "tool_use",
              id: "call-2",
              name: "Write",
              input: {
                file_path: "/work/relay/src/new.ts",
                content: "export const x = 1;\n",
              },
            },
          ],
        },
      },
    ]);
    const [session] = result.sessions;
    expect(session).toMatchObject({
      filesChanged: 2,
      additions: 3,
      deletions: 1,
    });
    const serialized = JSON.stringify(session);
    expect(serialized).not.toContain("parser.ts");
    expect(serialized).not.toContain("const a = 2;");
  });

  it("leaves the counts unset when a session edited nothing", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        timestamp: "2026-07-11T10:00:00Z",
        cwd: "/work/relay",
        message: { role: "user", content: "What does this do?" },
      },
      {
        type: "assistant",
        uuid: "a1",
        timestamp: "2026-07-11T10:00:05Z",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "call-1",
              name: "Read",
              input: { file_path: "/work/relay/src/parser.ts" },
            },
          ],
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({
      filesChanged: undefined,
      additions: undefined,
      deletions: undefined,
    });
  });

  it("counts a Codex apply_patch envelope", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-07-11T10:00:00Z",
        payload: { id: "codex-edits", cwd: "/work/relay" },
      },
      {
        type: "response_item",
        timestamp: "2026-07-11T10:00:02Z",
        payload: {
          type: "function_call",
          call_id: "call-1",
          name: "apply_patch",
          arguments: JSON.stringify({
            patch: [
              "*** Begin Patch",
              "*** Update File: src/a.ts",
              "-const a = 1;",
              "+const a = 2;",
              "*** End Patch",
            ].join("\n"),
          }),
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({
      filesChanged: 1,
      additions: 1,
      deletions: 1,
    });
  });
});

describe("scheduled-task detection", () => {
  it("flags a Claude run opened by a scheduled task", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-scheduled",
        timestamp: "2026-09-20T12:00:00Z",
        message: {
          role: "user",
          content:
            '<scheduled-task name="daily-pr-triage" file="/Users/test/.claude/scheduled-tasks/daily-pr-triage/SKILL.md">\nThis is an automated run of a scheduled task.\n</scheduled-task>',
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({ isScheduled: true });
    // The marker names a task file, which must not survive normalization.
    expect(JSON.stringify(result.sessions[0])).not.toContain("SKILL.md");
  });

  it("leaves a Claude session that merely discusses a scheduled task unflagged", async () => {
    const result = await parse(claudeAdapter, [
      {
        type: "user",
        uuid: "u1",
        sessionId: "claude-authoring",
        timestamp: "2026-09-20T12:00:00Z",
        message: { role: "user", content: "Write me a scheduled task" },
      },
      {
        type: "user",
        uuid: "u2",
        sessionId: "claude-authoring",
        timestamp: "2026-09-20T12:05:00Z",
        message: {
          role: "user",
          content: '<scheduled-task name="draft">body</scheduled-task>',
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({ isScheduled: false });
  });

  it("flags a Codex automation dispatch from session_meta", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-20T16:00:32Z",
        payload: {
          id: "codex-automation",
          cwd: "/work/relay",
          thread_source: "automation",
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-20T16:00:35Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Automation: Weekly digest edit" }],
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({ isScheduled: true });
  });

  it("leaves an interactive Codex session unflagged", async () => {
    const result = await parse(codexAdapter, [
      {
        type: "session_meta",
        timestamp: "2026-09-20T16:00:32Z",
        payload: {
          id: "codex-interactive",
          cwd: "/work/relay",
          thread_source: "user",
        },
      },
      {
        type: "response_item",
        timestamp: "2026-09-20T16:00:35Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ text: "Fix the failing test" }],
        },
      },
    ]);
    expect(result.sessions[0]).toMatchObject({ isScheduled: false });
  });

  it("flags a Zcode session an automation run was dispatched to", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "agentarium-zcode-tasks-"),
    );
    temporaryDirectories.push(directory);
    const dbPath = path.join(directory, "tasks-index.sqlite");
    const db = new Database(dbPath);
    db.exec(`CREATE TABLE automation_runs (
      run_id TEXT PRIMARY KEY, automation_id TEXT NOT NULL,
      workspace_key TEXT NOT NULL, scheduled_at INTEGER,
      trigger TEXT NOT NULL DEFAULT 'schedule',
      dispatch_status TEXT NOT NULL DEFAULT 'claimed', outcome TEXT,
      session_id TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );`);
    db.prepare(
      `INSERT INTO automation_runs
       (run_id, automation_id, workspace_key, trigger, session_id, created_at, updated_at)
       VALUES ('run-1', 'automation-1', '/work', 'schedule', 'sess_zcode_scheduled', 1, 1)`,
    ).run();
    db.close();
    process.env.ZCODE_TASKS_DB_PATH = dbPath;
    __resetZcodeDbCache();

    const scheduled = await parse(zcodeAdapter, [
      {
        sessionId: "sess_zcode_scheduled",
        cwd: "/work/relay",
        time: "2026-09-20T12:00:00Z",
        request: { messages: [{ role: "user", content: "Run the digest" }] },
      },
    ]);
    expect(scheduled.sessions[0]).toMatchObject({ isScheduled: true });

    const interactive = await parse(zcodeAdapter, [
      {
        sessionId: "sess_zcode_interactive",
        cwd: "/work/relay",
        time: "2026-09-20T12:00:00Z",
        request: { messages: [{ role: "user", content: "Fix the build" }] },
      },
    ]);
    expect(interactive.sessions[0]).toMatchObject({ isScheduled: false });
  });
});
