import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import type { SqlDatabase } from "../db/client";
import { listCheckinsBefore, upsertCheckin } from "../db/checkins";
import { setSetting } from "../db/settings";
import { createTask } from "../db/tasks";
import { createTodo } from "../db/todos";
import { loadAppData } from "./init";

const MIGRATION = [
  "001_init.sql",
  "002_checkin_value.sql",
  "003_task_interval_every_days.sql",
  "004_drop_recorded_status.sql",
  "005_task_name_periods.sql",
  "006_task_types.sql",
  "007_task_type_cycle.sql",
]
  .map((name) =>
    readFileSync(resolve(process.cwd(), "src-tauri/migrations", name), "utf8"),
  )
  .join("\n");

type BindValue = string | number | bigint | null | Uint8Array;

let tempDir: string | null = null;

function openDb(file: string, migrate: boolean): { db: SqlDatabase; close: () => void } {
  const sqlite = new DatabaseSync(file);
  if (migrate) {
    sqlite.exec(MIGRATION);
  }

  return {
    db: {
      select: async <T>(query: string, values: unknown[] = []) =>
        sqlite.prepare(query).all(...(values as BindValue[])) as T,
      execute: async (query: string, values: unknown[] = []) => {
        const result = sqlite.prepare(query).run(...(values as BindValue[]));
        return { rowsAffected: Number(result.changes) };
      },
    },
    close: () => sqlite.close(),
  };
}

afterEach(() => {
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("restart persistence", () => {
  it("reads only recent checkins for startup, retaining full history in storage", async () => {
    const { db, close } = openDb(":memory:", true);
    try {
      const task = await createTask(db, {
        name: "运动", category: "voluntary", startDate: "2020-01-01",
      });
      for (const date of ["2020-01-01", "2026-10-31", "2026-11-01", "2026-11-02"]) {
        await upsertCheckin(db, { taskId: task.id, date, status: "done" });
      }
      const recent = await loadAppData(db, new Date(2026, 10, 2, 3));
      expect(recent.checkins.map((row) => row.date).sort()).toEqual([
        "2026-11-01", "2026-11-02",
      ]);
      expect(recent.historyBefore).toBe("2026-11-01");
      const older = await listCheckinsBefore(db, recent.historyBefore!);
      expect(older.map((row) => row.date).sort()).toEqual(["2020-01-01", "2026-10-31"]);
      const all = (await loadAppData(db)).checkins;
      expect(all).toHaveLength(4);
      expect([...older, ...recent.checkins]).toEqual(expect.arrayContaining(all));
    } finally {
      close();
    }
  });

  it("seeds difficulty by type once and restores the user's order and separate modes", async () => {
    tempDir = mkdtempSync(join(tmpdir(), "dailytask-"));
    const file = join(tempDir, "dailytask.db");
    const first = openDb(file, true);
    const forced = await createTask(first.db, {
      name: "开会", category: "forced", startDate: "2026-11-01",
    });
    const voluntary = await createTask(first.db, {
      name: "跑步", category: "voluntary", startDate: "2026-11-01",
    });
    const initial = await loadAppData(first.db);
    const order = [forced.id, voluntary.id];
    await setSetting(first.db, "difficultyOrder", order);
    await setSetting(first.db, "difficultyLevels", { [forced.id]: 5 });
    await setSetting(first.db, "todoDifficultyLevels", { abc: 2 });
    await setSetting(first.db, "todaySort", "difficulty");
    await setSetting(first.db, "widgetSort", "type");
    first.close();

    const second = openDb(file, false);
    const restored = await loadAppData(second.db);
    second.close();
    expect(initial.settings.difficultyOrder).toEqual([voluntary.id, forced.id]);
    expect(restored.settings).toMatchObject({
      difficultyOrder: order, todaySort: "difficulty", widgetSort: "type",
      difficultyLevels: { [forced.id]: 5 }, todoDifficultyLevels: { abc: 2 },
    });
  });

  it("loads tasks, checkins, todos and settings back after reopening the DB", async () => {
    tempDir = mkdtempSync(join(tmpdir(), "dailytask-"));
    const file = join(tempDir, "dailytask.db");

    const first = openDb(file, true);
    const task = await createTask(first.db, {
      name: "跑步",
      category: "voluntary",
      startDate: "2026-11-01",
    });
    await upsertCheckin(first.db, {
      taskId: task.id,
      date: "2026-11-02",
      status: "skipped",
    });
    const todo = await createTodo(first.db, {
      title: "交房租",
      dueDate: "2026-11-03",
    });
    await setSetting(first.db, "dayStartHour", 5);
    await setSetting(first.db, "dayStartMinute", 37);
    first.close();

    const second = openDb(file, false);
    const data = await loadAppData(second.db);
    second.close();

    expect(data.tasks).toEqual([
      expect.objectContaining({ id: task.id, name: "跑步" }),
    ]);
    expect(data.checkins).toEqual([
      expect.objectContaining({
        taskId: task.id,
        date: "2026-11-02",
        status: "skipped",
      }),
    ]);
    expect(data.todos).toEqual([
      expect.objectContaining({ title: "交房租", dueDate: "2026-11-03" }),
    ]);
    expect(data.settings.dayStartHour).toBe(5);
    expect(data.settings.dayStartMinute).toBe(37);
    expect(data.settings.todoDifficultyOrder).toEqual([todo.id]);
  });
});
