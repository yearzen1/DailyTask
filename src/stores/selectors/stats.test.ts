import { describe, expect, it } from "vitest";

import { checkinKey } from "../../domain/keys";
import {
  DEFAULT_SETTINGS,
  type Checkin,
  type CheckinStatus,
  type Task,
} from "../../domain/types";
import { buildStats } from "./stats";

const NOW = new Date(2026, 10, 10, 9, 0, 0);
const TODAY = "2026-11-10";

function task(id: string, order: number, start = "2026-10-01"): Task {
  return {
    id,
    name: `任务${id}`,
    category: order % 2 === 0 ? "voluntary" : "forced",
    intervals: [{ id: `${id}-i`, taskId: id, start, end: null }],
    order,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };
}

function checkin(taskId: string, date: string, status: CheckinStatus): Checkin {
  return {
    id: `${taskId}-${date}`,
    taskId,
    date,
    status,
    value: null,
    note: null,
    updatedAt: `${date}T00:00:00.000Z`,
  };
}

describe("buildStats", () => {
  it("looks up each date once even when both metrics need it", () => {
    const seen = new Set<string>();
    class UniqueReads extends Map<string, Checkin> {
      override get(key: string) {
        expect(seen.has(key)).toBe(false);
        seen.add(key);
        return super.get(key);
      }
    }
    const values = new UniqueReads();
    for (const date of [TODAY, "2026-11-08"]) {
      values.set(checkinKey("a", date), checkin("a", date, "done"));
    }
    const result = buildStats([task("a", 0)], values, DEFAULT_SETTINGS, NOW);
    expect(result.rows[0]).toMatchObject({ streak: 1, rate: 2 / 30 });
    expect(seen.size).toBe(30);
  });

  it("keeps the task order and projects streak plus 30-day rate", () => {
    const tasks = [task("b", 1), task("a", 0)];
    const checkins = new Map<string, Checkin>([
      [checkinKey("a", "2026-11-10"), checkin("a", "2026-11-10", "done")],
      [checkinKey("a", "2026-11-09"), checkin("a", "2026-11-09", "done")],
    ]);

    const data = buildStats(tasks, checkins, DEFAULT_SETTINGS, NOW);

    expect(data.today).toBe(TODAY);
    expect(data.rows.map((row) => row.task.id)).toEqual(["a", "b"]);
    expect(data.rows[0].streak).toBe(2);
    expect(data.rows[0].rate).toBeCloseTo(2 / 30);
    expect(data.rows[1].streak).toBe(0);
  });

  it("does not count skipped days against the rate", () => {
    const tasks = [task("a", 0)];
    const checkins = new Map<string, Checkin>([
      [checkinKey("a", "2026-11-10"), checkin("a", "2026-11-10", "skipped")],
      [checkinKey("a", "2026-11-09"), checkin("a", "2026-11-09", "done")],
    ]);

    const data = buildStats(tasks, checkins, DEFAULT_SETTINGS, NOW);

    expect(data.rows[0].streak).toBe(1);
    expect(data.rows[0].rate).toBeCloseTo(1 / 29);
  });

  it("splits stats at each name period", () => {
    const renamed: Task = {
      ...task("a", 0),
      name: "每天两个",
      namePeriods: [
        {
          id: "p1",
          taskId: "a",
          name: "每天一个",
          start: "2026-10-01",
          end: "2026-10-31",
        },
        {
          id: "p2",
          taskId: "a",
          name: "每天两个",
          start: "2026-11-01",
          end: null,
        },
      ],
    };
    const checkins = new Map<string, Checkin>([
      [checkinKey("a", "2026-10-30"), checkin("a", "2026-10-30", "done")],
      [checkinKey("a", "2026-10-31"), checkin("a", "2026-10-31", "done")],
      [checkinKey("a", "2026-11-10"), checkin("a", "2026-11-10", "done")],
    ]);

    const data = buildStats([renamed], checkins, DEFAULT_SETTINGS, NOW);

    expect(data.rows.map((row) => row.key)).toEqual(["a", "a~p1"]);
    expect(data.rows.map((row) => row.name)).toEqual([
      "每天两个",
      "每天一个",
    ]);
    expect(data.rows[0]).toMatchObject({ current: true, streak: 1 });
    expect(data.rows[0].rate).toBeCloseTo(1 / 10);
    expect(data.rows[1]).toMatchObject({ current: false, streak: 2 });
    expect(data.rows[1].rate).toBeCloseTo(2 / 30);
  });
});

describe("cycle schedules in stats", () => {
  it("counts only scheduled days for streak and completion", () => {
    const cycleType = {
      id: "fitness",
      name: "健身",
      parentId: null,
      order: 0,
      systemKey: null,
      color: null,
      cycle: {
        anchor: "2026-11-01",
        versions: [{ effectiveFrom: "2026-11-01", days: [["a"], [], ["a"]] }],
      },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };
    const tasks: Task[] = [
      {
        ...task("a", 0, "2026-11-01"),
        typeId: "fitness",
        intervals: [{ id: "a-i", taskId: "a", start: "2026-11-01", end: null, everyDays: 5 }],
      },
    ];
    const checkins = new Map<string, Checkin>([
      [checkinKey("a", "2026-11-10"), checkin("a", "2026-11-10", "done")],
      [checkinKey("a", "2026-11-09"), checkin("a", "2026-11-09", "done")],
      [checkinKey("a", "2026-11-07"), checkin("a", "2026-11-07", "done")],
    ]);

    const data = buildStats(tasks, checkins, DEFAULT_SETTINGS, NOW, [cycleType as never]);

    // 11-07 起连续适用日：7、9、10 都完成，11-08 休息。
    expect(data.rows[0].streak).toBe(3);
  });
});
