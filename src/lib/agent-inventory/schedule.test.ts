import { describe, expect, test } from "vitest";
import {
  compareScheduledTasks,
  scheduledMinutes,
  humanizeCron,
  humanizeSchedule,
  scheduledTaskSortKey,
} from "./schedule";
import type { ScheduledTask } from "./types";

describe("humanizeSchedule", () => {
  test("retains the interval even without a calendar anchor", () => {
    expect(humanizeSchedule("FREQ=DAILY;INTERVAL=3;BYHOUR=9")).toBe(
      "Every 3 days at 9:00 AM",
    );
  });
  test("weekly single day with time", () => {
    expect(
      humanizeSchedule("FREQ=WEEKLY;BYDAY=MO;BYHOUR=8;BYMINUTE=0;BYSECOND=0"),
    ).toBe("Mondays at 8:00 AM");
  });

  test("weekly multiple days", () => {
    expect(
      humanizeSchedule(
        "FREQ=WEEKLY;BYDAY=MO;BYDAY=WE;BYDAY=FR;BYHOUR=9;BYMINUTE=30",
      ),
    ).toBe("Mondays, Wednesdays, Fridays at 9:30 AM");
  });

  test("daily with time", () => {
    expect(humanizeSchedule("FREQ=DAILY;BYHOUR=0;BYMINUTE=0")).toBe(
      "Daily at 12:00 AM",
    );
  });

  test("renders noon and midnight unambiguously", () => {
    expect(humanizeSchedule("FREQ=DAILY;BYHOUR=12;BYMINUTE=0")).toBe(
      "Daily at 12:00 PM",
    );
    expect(humanizeSchedule("FREQ=DAILY;BYHOUR=0;BYMINUTE=0")).toBe(
      "Daily at 12:00 AM",
    );
  });

  test("renders afternoon hours in 12-hour form", () => {
    expect(humanizeSchedule("FREQ=DAILY;BYHOUR=17;BYMINUTE=45")).toBe(
      "Daily at 5:45 PM",
    );
  });

  test("monthly with day-of-month and time", () => {
    expect(
      humanizeSchedule("FREQ=MONTHLY;BYMONTHDAY=1;BYHOUR=0;BYMINUTE=0"),
    ).toBe("Monthly on day 1 at 12:00 AM");
  });

  test("weekly without time defaults to midnight", () => {
    expect(humanizeSchedule("FREQ=WEEKLY;BYDAY=MO")).toBe(
      "Mondays at 12:00 AM",
    );
  });

  test("returns undefined for unsupported FREQ", () => {
    expect(humanizeSchedule("FREQ=YEARLY")).toBeUndefined();
  });

  test("returns undefined for unparseable input", () => {
    expect(humanizeSchedule("not-an-rrule")).toBeUndefined();
  });

  test("returns undefined for empty string", () => {
    expect(humanizeSchedule("")).toBeUndefined();
  });

  test("strips RRULE: prefix (RFC 5545 form)", () => {
    expect(
      humanizeSchedule("RRULE:FREQ=WEEKLY;BYHOUR=7;BYMINUTE=0;BYDAY=MO"),
    ).toBe("Mondays at 7:00 AM");
  });

  test("renders comma-separated all-day weekly RRULEs as daily", () => {
    expect(
      humanizeSchedule(
        "RRULE:FREQ=WEEKLY;BYHOUR=7;BYMINUTE=0;BYDAY=SU,MO,TU,WE,TH,FR,SA",
      ),
    ).toBe("Daily at 7:00 AM");
  });
});

describe("humanizeCron", () => {
  test("minute interval", () => {
    expect(humanizeCron("*/20 * * * *")).toBe("Every 20 minutes");
  });

  test("hourly at a fixed minute", () => {
    expect(humanizeCron("30 * * * *")).toBe("Hourly at :30");
  });

  test("daily with time", () => {
    expect(humanizeCron("0 15 * * *")).toBe("Daily at 3:00 PM");
  });

  test("single weekday (0 = Sunday)", () => {
    expect(humanizeCron("0 15 * * 0")).toBe("Sundays at 3:00 PM");
  });

  test("weekday 7 also reads as Sunday", () => {
    expect(humanizeCron("0 9 * * 7")).toBe("Sundays at 9:00 AM");
  });

  test("weekday range expands to named days", () => {
    expect(humanizeCron("0 9 * * 1-5")).toBe(
      "Mondays, Tuesdays, Wednesdays, Thursdays, Fridays at 9:00 AM",
    );
  });

  test("weekday list with multiple hours", () => {
    expect(humanizeCron("0 9,15 * * 1,3")).toBe(
      "Mondays, Wednesdays at 9:00 AM, 3:00 PM",
    );
  });

  test("day of month", () => {
    expect(humanizeCron("0 8 1 * *")).toBe("Monthly on day 1 at 8:00 AM");
  });

  test("pinned date (dom and month restricted)", () => {
    expect(humanizeCron("30 14 17 8 *")).toBe("On August 17 at 2:30 PM");
  });

  test("returns undefined for multiple minutes", () => {
    expect(humanizeCron("0,30 9 * * *")).toBeUndefined();
  });

  test("returns undefined for day names", () => {
    expect(humanizeCron("0 15 * * SUN")).toBeUndefined();
  });

  test("returns undefined for wrong field count", () => {
    expect(humanizeCron("0 15 * * 0 2026")).toBeUndefined();
    expect(humanizeCron("0 15 * *")).toBeUndefined();
  });

  test("returns undefined for unparseable or empty input", () => {
    expect(humanizeCron("not-a-cron")).toBeUndefined();
    expect(humanizeCron("")).toBeUndefined();
  });
});

function task(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: "test",
    name: "Test",
    provider: "codex",
    scheduleMissing: false,
    status: "active",
    instructionFormat: "toml_prompt",
    sourcePath: "/safe/test",
    warnings: [],
    ...overrides,
  };
}

describe("scheduledTaskSortKey", () => {
  test("active ranks before inactive", () => {
    const active = task({ status: "active" });
    const paused = task({ status: "paused" });
    expect(scheduledTaskSortKey(active)[0]).toBe(0);
    expect(scheduledTaskSortKey(paused)[0]).toBe(1);
    expect(compareScheduledTasks(active, paused)).toBeLessThan(0);
  });

  test("daily ranks before weekly before monthly", () => {
    const daily = task({ scheduleRaw: "FREQ=DAILY;BYHOUR=2" });
    const weekly = task({ scheduleRaw: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=8" });
    const monthly = task({ scheduleRaw: "FREQ=MONTHLY;BYMONTHDAY=1" });
    expect(scheduledTaskSortKey(daily)[1]).toBe(0);
    expect(scheduledTaskSortKey(weekly)[1]).toBe(1);
    expect(scheduledTaskSortKey(monthly)[1]).toBe(2);
    expect(compareScheduledTasks(daily, weekly)).toBeLessThan(0);
    expect(compareScheduledTasks(weekly, monthly)).toBeLessThan(0);
  });

  test("unknown freq and scheduleMissing rank last (3)", () => {
    const unknown = task({ scheduleRaw: "FREQ=YEARLY" });
    const missing = task({ scheduleMissing: true });
    expect(scheduledTaskSortKey(unknown)[1]).toBe(3);
    expect(scheduledTaskSortKey(missing)[1]).toBe(3);
  });

  test("same frequency sorts by time ascending", () => {
    const early = task({ scheduleRaw: "FREQ=DAILY;BYHOUR=2;BYMINUTE=0" });
    const late = task({ scheduleRaw: "FREQ=DAILY;BYHOUR=18;BYMINUTE=0" });
    expect(scheduledTaskSortKey(early)[2]).toBe(120);
    expect(scheduledTaskSortKey(late)[2]).toBe(1080);
    expect(compareScheduledTasks(early, late)).toBeLessThan(0);
  });

  test("unparseable raw defaults to timeRank 0", () => {
    const t = task({ scheduleRaw: "not-an-rrule" });
    expect(scheduledTaskSortKey(t)[2]).toBe(0);
  });

  test("cron interval ranks in the daily band with time 0", () => {
    const t = task({ scheduleRaw: "*/15 * * * *" });
    expect(scheduledTaskSortKey(t)).toEqual([0, 0, 0]);
  });

  test("cron daily ranks in the daily band by wall-clock time", () => {
    const t = task({ scheduleRaw: "0 15 * * *" });
    expect(scheduledTaskSortKey(t)).toEqual([0, 0, 900]);
  });

  test("cron weekly ranks in the weekly band", () => {
    const t = task({ scheduleRaw: "0 15 * * 0" });
    expect(scheduledTaskSortKey(t)).toEqual([0, 1, 900]);
  });

  test("cron day-of-month ranks in the monthly band", () => {
    const t = task({ scheduleRaw: "0 8 1 * *" });
    expect(scheduledTaskSortKey(t)).toEqual([0, 2, 480]);
  });

  test("cron and rrule cadences interleave by band", () => {
    const cronWeekly = task({ id: "cw", scheduleRaw: "0 15 * * 0" });
    const rruleDaily = task({ id: "rd", scheduleRaw: "FREQ=DAILY;BYHOUR=2" });
    const sorted = [cronWeekly, rruleDaily].sort(compareScheduledTasks);
    expect(sorted.map((t) => t.id)).toEqual(["rd", "cw"]);
  });

  test("full ordering: active daily before active weekly before paused daily", () => {
    const activeDaily = task({
      id: "ad",
      scheduleRaw: "FREQ=DAILY;BYHOUR=2",
    });
    const activeWeekly = task({
      id: "aw",
      scheduleRaw: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=8",
    });
    const pausedDaily = task({
      id: "pd",
      scheduleRaw: "FREQ=DAILY;BYHOUR=2",
      status: "paused",
    });
    const sorted = [pausedDaily, activeWeekly, activeDaily].sort(
      compareScheduledTasks,
    );
    expect(sorted.map((t) => t.id)).toEqual(["ad", "aw", "pd"]);
  });
});

describe("scheduledMinutes", () => {
  const monday = new Date(2027, 1, 1);
  test("matches RRULE weekdays, month dates and multiple times", () => {
    expect(
      scheduledMinutes(
        "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=17,8;BYMINUTE=15",
        monday,
      ),
    ).toEqual([495, 1035]);
    expect(
      scheduledMinutes("FREQ=MONTHLY;BYMONTHDAY=1;BYHOUR=10", monday),
    ).toEqual([600]);
    expect(scheduledMinutes("FREQ=MONTHLY;BYMONTHDAY=31", monday)).toEqual([]);
    expect(
      scheduledMinutes("FREQ=DAILY;INTERVAL=3;BYHOUR=9", monday),
    ).toBeUndefined();
  });
  test("matches cron steps, weekday ranges and Sunday aliases", () => {
    expect(scheduledMinutes("*/20 8 * * 1-5", monday)).toEqual([480, 500, 520]);
    expect(scheduledMinutes("0 10 * * 7", new Date(2027, 1, 7))).toEqual([600]);
    expect(scheduledMinutes("0 9 1 * 4", monday)).toEqual([540]);
    expect(scheduledMinutes("0 9 * 3 *", monday)).toEqual([]);
    expect(scheduledMinutes("invalid", monday)).toBeUndefined();
  });
});
