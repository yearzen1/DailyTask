import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterAll, bench, describe } from "vitest";
import type { SqlDatabase } from "../db/client";
import { listCheckinsBefore } from "../db/checkins";
import { checkinKey } from "../domain/keys";
import { buildToday } from "../stores/selectors/today";
import { buildGridData } from "../stores/selectors/grid";
import { buildStats } from "../stores/selectors/stats";
import { buildManageGroups, buildManageRows } from "../stores/selectors/manage";
import { buildTodoGroups } from "../stores/selectors/todos";
import { loadAppData } from "./init";

const sql = new DatabaseSync(":memory:");
afterAll(() => sql.close());
const migrations = "src-tauri/migrations";
for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
  sql.exec(readFileSync(`${migrations}/${file}`, "utf8"));
}
const date = "2026-11-02";
const now = new Date(2026, 10, 2, 9);
sql.exec(`
  CREATE TEMP TABLE nums AS WITH RECURSIVE n(i) AS
    (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<479) SELECT i FROM n;
  INSERT INTO task_types(id,name,parent_id,sort_order,created_at,updated_at)
    SELECT 'g'||i,'类型'||i,'voluntary',i,'2020-01-01','2020-01-01' FROM nums WHERE i<24;
  INSERT INTO tasks(id,name,category,type_id,sort_order,created_at,updated_at)
    SELECT 't'||i,'任务'||i,'voluntary','g'||(i%24),i,'2020-01-01','2020-01-01' FROM nums WHERE i<240;
  INSERT INTO task_intervals(id,task_id,start_date,end_date,every_days)
    SELECT id,id,'2020-01-01','2027-01-01',1 FROM tasks;
  INSERT INTO checkins(id,task_id,date,status,updated_at)
    SELECT tasks.id||':'||i,tasks.id,date('${date}','-'||i||' days'),'done','${date}'
    FROM tasks CROSS JOIN nums WHERE i<30;
  INSERT INTO todos(id,title,due_date,done,created_at,updated_at)
    SELECT 'd'||i,'待办'||i,date('${date}',(i%60-30)||' days'),0,'${date}','${date}' FROM nums;
`);
const db: SqlDatabase = {
  select: async <T>(query: string, values: unknown[] = []) =>
    sql.prepare(query).all(...values as SQLInputValue[]) as T,
  execute: async (query, values = []) => ({
    rowsAffected: Number(sql.prepare(query).run(...values as SQLInputValue[]).changes),
  }),
};
const { tasks, taskTypes: types, todos, settings, checkins } = await loadAppData(db);
const map = new Map(checkins.map((row) => [checkinKey(row.taskId, row.date), row]));
const scenarios = {
  startup: () => loadAppData(db, now),
  today: () => buildToday(tasks, map, settings, todos, now, types),
  widget: () => buildToday(tasks, map, settings, todos, now, types, "difficulty"),
  grid: () => buildGridData(tasks, map, settings, now, types),
  stats: () => buildStats(tasks, map, settings, now, types),
  manage: () => buildManageGroups(buildManageRows(tasks, date, types), types),
  todos: () => buildTodoGroups(todos, date),
  // 首次进入历史视图需要补读，单列延后执行的代价。
  deferredHistory: () => listCheckinsBefore(db, "2026-11-01"),
};

for (const [name, run] of Object.entries(scenarios)) {
  const samples: number[] = [];
  for (let i = 0; i < 26; i++) {
    const start = performance.now();
    await run();
    if (i >= 5) samples.push(performance.now() - start);
  }
  console.log("median-ms", name, samples.sort((a, b) => a - b)[10].toFixed(3));
}

describe("app data", () => {
  for (const [name, run] of Object.entries(scenarios)) {
    bench(name, async () => { await run(); }, { time: 800, iterations: 15 });
  }
});
