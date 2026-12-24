import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SKIP_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".worktrees",
  "coverage",
  "node_modules",
]);

async function findModuleCss(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const matches: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRECTORIES.has(entry.name)) continue;
      matches.push(...(await findModuleCss(fullPath)));
      continue;
    }
    if (entry.name.endsWith(".module.css")) matches.push(fullPath);
  }
  return matches;
}

describe("repository conventions", () => {
  it("does not keep co-located *.module.css files", async () => {
    await expect(findModuleCss(process.cwd())).resolves.toEqual([]);
  });
});
