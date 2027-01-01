import Link from "next/link";
import { providerBadges, providerLabels } from "@/lib/labels";
import { setupHref, type AgentSetupFilters } from "./filters";
import { AlertTriangle, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { AgentInventory, ScheduledTask } from "@/lib/agent-inventory";
import {
  compareScheduledTasks,
  scheduledMinutes,
  formatTime,
} from "@/lib/agent-inventory/schedule";
import { shortenHomePath, absoluteTime } from "@/lib/format";
import { ProviderBadge } from "../provider-badge";

const scheduledStatusLabels: Record<ScheduledTask["status"], string> = {
  active: "Active",
  paused: "Paused",
  disabled: "Disabled",
  completed: "Completed",
  unknown: "Unknown",
};

const scheduledStatusBadges: Record<ScheduledTask["status"], string> = {
  active: "badge-status-ok",
  paused: "badge-status-warn",
  disabled: "badge-status-warn",
  completed: "badge-status-muted",
  unknown: "badge-status-muted",
};

export function scheduledTasksFor(
  inventories: AgentInventory[],
): ScheduledTask[] {
  return inventories
    .flatMap((inventory) => inventory.scheduledTasks ?? [])
    .sort(compareScheduledTasks);
}

function shift(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

interface ScheduledTasksProps {
  inventories: AgentInventory[];
  filters: AgentSetupFilters;
}

export function ScheduledTasksView({
  inventories,
  filters,
}: ScheduledTasksProps) {
  const query = filters.q?.toLowerCase();
  const tasks = scheduledTasksFor(inventories).filter(
    (task) =>
      !query ||
      [
        task.name,
        providerLabels[task.provider],
        task.targetProjectName,
        task.scheduleHuman,
      ].some((value) => value?.toLowerCase().includes(query)),
  );
  if (!tasks.length)
    return (
      <div className="card empty-state agent-empty-state">
        <h3>
          {query
            ? "No matching scheduled tasks."
            : "No scheduled tasks found across agents."}
        </h3>
      </div>
    );

  const today = new Date();
  const requested = new Date(filters.week + "T00:00:00");
  const anchor =
    filters.week && dateKey(requested) === filters.week ? requested : today;
  const monday = shift(anchor, -((anchor.getDay() + 6) % 7));
  const dates = Array.from({ length: 7 }, (_, index) => shift(monday, index));
  const range = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const placed = new Set<ScheduledTask>();
  const week = dates.map((date) => {
    const events = tasks
      .flatMap((task, index) => {
        if (task.status !== "active") return [];
        const times = scheduledMinutes(task.scheduleRaw, date);
        if (!times?.length) return [];
        placed.add(task);
        // Keep high-frequency cron jobs from filling the day with identical cards.
        const grouped = times.length > 6;
        return (grouped ? times.slice(0, 1) : times).map((time) => ({
          task,
          index,
          time,
          count: grouped ? times.length : 1,
        }));
      })
      .sort((a, b) => a.time - b.time);
    return { date, events };
  });
  const other = tasks.filter((task) => !placed.has(task));
  return (
    <>
      <section aria-label="Weekly schedule" className="task-calendar">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base">{range.formatRange(monday, dates[6])}</h2>
            <span className="text-muted-foreground">Local time</span>
          </div>
          <nav aria-label="Week navigation" className="flex gap-1">
            <Link
              scroll={false}
              className="btn btn-outline"
              aria-label="Previous week"
              href={setupHref(filters, { week: dateKey(shift(monday, -7)) })}
            >
              <ChevronLeft size={16} />
            </Link>
            <Link
              scroll={false}
              className="btn btn-outline"
              href={setupHref(filters, { week: undefined })}
            >
              Today
            </Link>
            <Link
              scroll={false}
              className="btn btn-outline"
              aria-label="Next week"
              href={setupHref(filters, { week: dateKey(shift(monday, 7)) })}
            >
              <ChevronRight size={16} />
            </Link>
          </nav>
        </header>
        <div className="flex flex-wrap gap-2" aria-label="Agent colors">
          {[...new Set(tasks.map((task) => task.provider))].map((provider) => (
            <ProviderBadge provider={provider} key={provider} />
          ))}
        </div>
        <div className="task-week">
          {week.map(({ date, events }) => (
            <section key={dateKey(date)} className="task-day">
              <h3
                aria-current={
                  dateKey(date) === dateKey(today) ? "date" : undefined
                }
              >
                {date.toLocaleDateString("en-US", { weekday: "short" })}{" "}
                {date.getDate()}
              </h3>
              {events.map(({ task, index, time, count }) => (
                <button
                  key={index + "-" + time}
                  type="button"
                  popoverTarget={"task-" + index}
                  className={`task-event ${providerBadges[task.provider]}`}
                >
                  <span className="sr-only">
                    {providerLabels[task.provider]}{" "}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatTime(Math.floor(time / 60), time % 60)}
                    {count > 1 && ` · ${count} runs`}
                  </span>
                  <span>{task.name}</span>
                  {task.warnings.some((w) => w.code === "orphaned") && (
                    <span className="agent-task-flag">Target missing</span>
                  )}
                </button>
              ))}
              {!events.length && (
                <span className="text-muted-foreground text-center">
                  No tasks
                </span>
              )}
            </section>
          ))}
        </div>
      </section>
      {tasks.map((task, index) =>
        placed.has(task) ? (
          <div
            key={index}
            popover="auto"
            id={"task-" + index}
            className="task-popover"
            role="dialog"
            aria-label={task.name}
          >
            <div className="flex items-center justify-between gap-2 p-3">
              <h3>{task.name}</h3>
              <button
                type="button"
                className="btn btn-outline"
                aria-label="Close task"
                popoverTarget={"task-" + index}
                popoverTargetAction="hide"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex flex-wrap gap-2 px-3 pb-3">
              <ProviderBadge provider={task.provider} />
              <span className="badge badge-status-ok">Active</span>
              <span>{task.scheduleHuman ?? task.scheduleRaw}</span>
            </div>
            <TaskMetadata task={task} />
          </div>
        ) : null,
      )}
      {other.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-2">Other tasks</h3>
          <div className="agent-task-table">
            {other.map((task) => (
              <ScheduledTaskDetails
                key={task.provider + ":" + task.id}
                task={task}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

interface TaskProps {
  task: ScheduledTask;
}

function ScheduledTaskDetails({ task }: TaskProps) {
  return (
    <details name="agent-tasks" className="agent-task-row">
      <summary className="agent-task-summary">
        <span className="agent-task-sched">
          {task.scheduleHuman ?? task.scheduleRaw ?? "Schedule unavailable"}
        </span>
        <span className="agent-task-title">
          <strong className="agent-task-name">{task.name}</strong>
          {task.warnings.some((w) => w.code === "orphaned") && (
            <span className="agent-task-flag">Target missing</span>
          )}
        </span>
        <ProviderBadge provider={task.provider} />
        <span
          className={`badge ${scheduledStatusBadges[task.status]} agent-status-tag`}
        >
          {scheduledStatusLabels[task.status]}
        </span>
      </summary>
      <TaskMetadata task={task} />
    </details>
  );
}

function TaskMetadata({ task }: TaskProps) {
  const project = task.targetProjectName ?? task.targetProject;
  return (
    <div className="agent-task-detail">
      <div className="agent-task-meta">
        {task.model ? (
          <span>
            Model: <code>{task.model}</code>
          </span>
        ) : null}
        {project ? (
          <span>
            Project: <code>{project}</code>
          </span>
        ) : null}
        {task.nextRunAt ? (
          <span>Next run: {absoluteTime(task.nextRunAt)}</span>
        ) : null}
        {task.runCount !== undefined ? (
          <span>
            Runs:{" "}
            {task.maxRuns !== undefined
              ? `${task.runCount} / ${task.maxRuns}`
              : task.runCount}
          </span>
        ) : null}
        <span>
          Source: <code>{shortenHomePath(task.sourcePath)}</code>
        </span>
      </div>
      {task.warnings.map((item) => (
        <div className="notice" key={`${item.code}:${item.message}`}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{item.message}</span>
        </div>
      ))}
      {task.instructionBody ? (
        <pre className="agent-task-instruction">{task.instructionBody}</pre>
      ) : null}
    </div>
  );
}
