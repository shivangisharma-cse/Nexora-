import { describe, expect, it } from "vitest";

import { findDeadlineConflicts, getUrgentTasks, getWorkloadLevel } from "@/lib/study-planning";

const task = (id: string, due_date: string | null, status = "todo") => ({
  id,
  title: `Task ${id}`,
  due_date,
  priority: "medium",
  status,
});

describe("deadline planning rules", () => {
  it("flags two or more unfinished tasks due on the same date", () => {
    const conflicts = findDeadlineConflicts([
      task("one", "2026-11-30"),
      task("two", "2026-11-30"),
      task("three", "2026-12-01"),
      task("done", "2026-11-30", "completed"),
    ]);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.date).toBe("2026-11-30");
    expect(conflicts[0]?.tasks.map((item) => item.id)).toEqual(["one", "two"]);
  });

  it("uses green for one task, yellow for two, and red for three or more", () => {
    expect(getWorkloadLevel(1)).toBe("green");
    expect(getWorkloadLevel(2)).toBe("yellow");
    expect(getWorkloadLevel(3)).toBe("red");
    expect(getWorkloadLevel(0)).toBe("clear");
  });

  it("marks overdue and due-today tasks urgent but excludes completed or future tasks", () => {
    const urgent = getUrgentTasks([
      task("overdue", "2026-11-27"),
      task("today", "2026-11-28"),
      task("future", "2026-11-29"),
      task("completed", "2026-11-28", "completed"),
      task("no-date", null),
    ], "2026-11-28");

    expect(urgent.map((item) => item.id)).toEqual(["overdue", "today"]);
  });
});