import { describe, expect, it } from "vitest";

import type { Task } from "./types";
import { taskLifecycle } from "./lifecycle";

function task(
  intervals: { start: string; end: string | null; everyDays?: number }[],
): Task {
  return {
    id: "t",
    name: "t",
    typeId: "voluntary",
    category: "voluntary",
    intervals: intervals.map((interval, index) => ({
      id: `i${index}`,
      taskId: "t",
      ...interval,
    })),
    order: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const TODAY = "2026-11-04";

describe("taskLifecycle", () => {
  it("marks a task without intervals as never", () => {
    expect(taskLifecycle(task([]), TODAY)).toEqual({
      phase: "never",
      current: null,
      next: null,
      latest: null,
    });
  });

  it("marks an open interval that started today as active", () => {
    const lifecycle = taskLifecycle(
      task([{ start: TODAY, end: null }]),
      TODAY,
    );

    expect(lifecycle.phase).toBe("active");
    expect(lifecycle.current?.start).toBe(TODAY);
  });

  it("marks an open interval already running as active", () => {
    expect(
      taskLifecycle(task([{ start: "2026-10-01", end: null }]), TODAY).phase,
    ).toBe("active");
  });

  it("marks the last day of an interval as endingToday", () => {
    expect(
      taskLifecycle(task([{ start: "2026-10-01", end: TODAY }]), TODAY).phase,
    ).toBe("endingToday");
  });

  it("marks an interval ending within seven days as endingLater", () => {
    expect(
      taskLifecycle(
        task([{ start: "2026-10-01", end: "2026-11-11" }]),
        TODAY,
      ).phase,
    ).toBe("endingLater");
  });

  it("marks an interval ending eight days out as activeUntil", () => {
    expect(
      taskLifecycle(
        task([{ start: "2026-10-01", end: "2026-11-12" }]),
        TODAY,
      ).phase,
    ).toBe("activeUntil");
  });

  it("keeps a long-running range with a far deadline activeUntil", () => {
    const lifecycle = taskLifecycle(
      task([{ start: "2026-11-05", end: "2027-02-15" }]),
      "2026-12-04",
    );

    expect(lifecycle.phase).toBe("activeUntil");
    expect(lifecycle.current?.start).toBe("2026-11-05");
    expect(lifecycle.latest?.end).toBe("2027-02-15");
  });

  it("marks a future open interval as scheduled", () => {
    const lifecycle = taskLifecycle(
      task([{ start: "2026-12-01", end: null }]),
      TODAY,
    );

    expect(lifecycle.phase).toBe("scheduled");
    expect(lifecycle.next?.start).toBe("2026-12-01");
    expect(lifecycle.current).toBeNull();
  });

  it("keeps a cross-year future range scheduled instead of endingLater", () => {
    const lifecycle = taskLifecycle(
      task([{ start: "2026-12-07", end: "2027-01-15" }]),
      "2026-12-04",
    );

    expect(lifecycle.phase).toBe("scheduled");
    expect(lifecycle.next?.start).toBe("2026-12-07");
    expect(lifecycle.latest?.end).toBe("2027-01-15");
  });

  it("keeps a same-year future range scheduled instead of endingLater", () => {
    expect(
      taskLifecycle(
        task([{ start: "2026-11-10", end: "2026-11-20" }]),
        TODAY,
      ).phase,
    ).toBe("scheduled");
  });

  it("keeps a future range scheduled while today sits in a gap", () => {
    const lifecycle = taskLifecycle(
      task([
        { start: "2026-09-01", end: "2026-10-01" },
        { start: "2026-12-01", end: "2026-12-20" },
      ]),
      TODAY,
    );

    expect(lifecycle.phase).toBe("scheduled");
    expect(lifecycle.next?.start).toBe("2026-12-01");
  });

  it("marks every interval ending in the past as ended", () => {
    const lifecycle = taskLifecycle(
      task([
        { start: "2026-09-01", end: "2026-09-30" },
        { start: "2026-10-01", end: "2026-10-31" },
      ]),
      TODAY,
    );

    expect(lifecycle.phase).toBe("ended");
    expect(lifecycle.latest?.start).toBe("2026-10-01");
  });

  it("uses the covering interval with the latest start when ranges overlap", () => {
    const lifecycle = taskLifecycle(
      task([
        { start: "2026-10-01", end: null },
        { start: "2026-11-01", end: "2026-11-10" },
      ]),
      TODAY,
    );

    expect(lifecycle.phase).toBe("endingLater");
    expect(lifecycle.current?.start).toBe("2026-11-01");
    expect(lifecycle.latest?.start).toBe("2026-11-01");
  });

  it("lets today's ending range win over a range starting tomorrow", () => {
    const lifecycle = taskLifecycle(
      task([
        { start: "2026-10-01", end: TODAY },
        { start: "2026-11-05", end: null },
      ]),
      TODAY,
    );

    expect(lifecycle.phase).toBe("endingToday");
    expect(lifecycle.current?.start).toBe("2026-10-01");
    expect(lifecycle.next).toBeNull();
  });

  it("ignores everyDays when deciding the lifecycle phase", () => {
    expect(
      taskLifecycle(
        task([{ start: "2026-10-01", end: null, everyDays: 7 }]),
        TODAY,
      ).phase,
    ).toBe("active");
  });

  it("treats an interval ending yesterday with no future range as ended", () => {
    expect(
      taskLifecycle(
        task([{ start: "2026-10-01", end: "2026-11-03" }]),
        TODAY,
      ).phase,
    ).toBe("ended");
  });

  it("handles a cross-year range far from its end as activeUntil", () => {
    const lifecycle = taskLifecycle(
      task([{ start: "2026-12-07", end: "2027-01-15" }]),
      "2026-12-31",
    );

    expect(lifecycle.phase).toBe("activeUntil");
    expect(lifecycle.current?.start).toBe("2026-12-07");
  });

  it("handles a cross-year range inside the seven-day window as endingLater", () => {
    const lifecycle = taskLifecycle(
      task([{ start: "2026-12-07", end: "2027-01-15" }]),
      "2027-01-10",
    );

    expect(lifecycle.phase).toBe("endingLater");
    expect(lifecycle.current?.start).toBe("2026-12-07");
  });
});
