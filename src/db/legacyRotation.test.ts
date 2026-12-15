import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { beforeEach, describe, expect, it } from "vitest";

import type { SqlDatabase } from "./client";
import { migrateLegacyRotationGroups } from "./legacyRotation";
import { listTasks } from "./tasks";
import { listTaskTypes } from "./taskTypes";

const MIGRATIONS = [
  "001_init.sql",
  "002_checkin_value.sql",
  "003_task_interval_every_days.sql",
  "004_drop_recorded_status.sql",
  "005_task_name_periods.sql",
  "006_task_types.sql",
  "007_task_type_cycle.sql",
].map((name) =>
  readFileSync(resolve(process.cwd(), "src-tauri/migrations", name), "utf8"),
);

function adapter(sqlite: DatabaseSync): SqlDatabase {
  return {
    select: async <T>(query: string, values: unknown[] = []) =>
      sqlite.prepare(query).all(...(values as never[])) as T,
    execute: async (query: string, values: unknown[] = []) => {
      const result = sqlite.prepare(query).run(...(values as never[]));
      return { rowsAffected: Number(result.changes) };
    },
  };
}

function seedLegacy(sqlite: DatabaseSync, settings: Record<string, unknown>) {
  for (const [key, value] of Object.entries(settings)) {
    sqlite
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?)")
      .run(key, JSON.stringify(value));
  }
  const insertTask = sqlite.prepare(
    "INSERT INTO tasks (id, name, category, type_id, sort_order, created_at, updated_at) " +
      "VALUES (?, ?, 'voluntary', ?, ?, '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z')",
  );
  const insertInterval = sqlite.prepare(
    "INSERT INTO task_intervals (id, task_id, start_date, end_date, every_days) " +
      "VALUES (?, ?, ?, NULL, ?)",
  );
  insertTask.run("a", "深蹲", "voluntary", 0);
  insertTask.run("b", "卧推", "voluntary", 1);
  insertTask.run("c", "硬拉", "voluntary", 2);
  insertInterval.run("ia", "a", "2026-12-14", 3);
  insertInterval.run("ib", "b", "2026-12-15", 3);
  insertInterval.run("ic", "c", "2026-12-16", 3);
}

describe("migrateLegacyRotationGroups", () => {
  let sqlite: DatabaseSync;
  let db: SqlDatabase;

  beforeEach(() => {
    sqlite = new DatabaseSync(":memory:");
    for (const sql of MIGRATIONS) {
      sqlite.exec(sql);
    }
    db = adapter(sqlite);
  });

  it("converts valid v0.1.28 rotation groups into a leaf cycle type", async () => {
    seedLegacy(sqlite, {
      rotationGroups: [
        {
          id: "g1",
          anchor: "2026-12-14",
          perDay: 1,
          taskIds: ["a", "b", "c"],
          createdAt: "2026-12-14T00:00:00.000Z",
          updatedAt: "2026-12-14T00:00:00.000Z",
        },
      ],
    });

    expect(await migrateLegacyRotationGroups(db)).toBe(true);

    const types = await listTaskTypes(db);
    const cycleType = types.find((type) => type.id === "legacy-cycle-g1");
    expect(cycleType).toMatchObject({
      name: "循环",
      parentId: "voluntary",
      cycle: {
        anchor: "2026-12-14",
        versions: [
          {
            effectiveFrom: "2026-12-14",
            days: [["a"], ["b"], ["c"]],
          },
        ],
      },
    });
    const tasks = await listTasks(db);
    expect(tasks.map((task) => [task.id, task.typeId])).toEqual([
      ["a", "legacy-cycle-g1"],
      ["b", "legacy-cycle-g1"],
      ["c", "legacy-cycle-g1"],
    ]);
    expect(
      tasks.flatMap((task) => task.intervals.map((interval) => interval.everyDays)),
    ).toEqual([1, 1, 1]);
    expect(
      sqlite
        .prepare("SELECT COUNT(*) AS count FROM settings WHERE key = 'rotationGroups'")
        .get(),
    ).toEqual({ count: 0 });
    expect(await migrateLegacyRotationGroups(db)).toBe(false);
  });

  it("chunks perDay members into day plans", async () => {
    seedLegacy(sqlite, {
      rotationGroups: [
        {
          id: "g1",
          anchor: "2026-12-14",
          perDay: 2,
          taskIds: ["a", "b", "c"],
        },
      ],
    });
    // 旧组一致性要求：a/b 同一天启用，c 次日启用，everyDays=2
    sqlite.exec(
      "UPDATE task_intervals SET every_days = 2; " +
        "UPDATE task_intervals SET start_date = '2026-12-14' WHERE task_id IN ('a','b'); " +
        "UPDATE task_intervals SET start_date = '2026-12-15' WHERE task_id = 'c';",
    );

    await migrateLegacyRotationGroups(db);

    const cycleType = (await listTaskTypes(db)).find((type) => type.id === "legacy-cycle-g1");
    expect(cycleType?.cycle?.versions[0].days).toEqual([["a", "b"], ["c"]]);
  });

  it("drops invalid groups but still removes the legacy setting", async () => {
    seedLegacy(sqlite, {
      rotationGroups: [
        {
          id: "bad",
          anchor: "2026-12-14",
          perDay: 1,
          taskIds: ["a", "missing"],
        },
      ],
    });

    expect(await migrateLegacyRotationGroups(db)).toBe(true);
    expect(await listTaskTypes(db)).toHaveLength(2);
    const tasks = await listTasks(db);
    expect(tasks.every((task) => task.typeId === "voluntary")).toBe(true);
    expect(
      sqlite
        .prepare("SELECT COUNT(*) AS count FROM settings WHERE key = 'rotationGroups'")
        .get(),
    ).toEqual({ count: 0 });
  });

  it("is a no-op without legacy settings", async () => {
    expect(await migrateLegacyRotationGroups(db)).toBe(false);
  });
});
