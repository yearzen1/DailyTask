# 数据模型（SQLite）

> 类型：参考
> 状态：稳定
> 适用版本：v0.1.9+
> 相关：reference/domain-functions.md、how-to/backup-and-restore.md、how-to/release.md

---

## 1. 数据库位置

| 环境 | 路径 |
|---|---|
| 生产 | `%APPDATA%\com.dailytask.app\dailytask.db` |
| 开发 | `%APPDATA%\com.dailytask.app.dev\dailytask.db` |
| 备份 | 同目录 `backup/` |

启动时加载全部数据（< 2 万行，约 2 MB），跨年滚动不再查库。若未来超过阈值，再退化为按日期范围加载。

## 2. 当前表结构

```sql
CREATE TABLE task_types (
  id         TEXT PRIMARY KEY,
  name       TEXT,                        -- NULL = 内置类型，显示走 i18n
  parent_id  TEXT REFERENCES task_types(id),
  sort_order INTEGER NOT NULL DEFAULT 0,  -- 只在同级内比较
  system_key TEXT UNIQUE,                 -- 'voluntary' | 'forced'
  color      TEXT,                        -- 调色板 key；NULL 用默认色
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE TABLE tasks (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL CHECK (category IN ('voluntary','forced')), -- 旧版本兼容列
  type_id     TEXT,                        -- 权威类型；NULL 时回退 category
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_tasks_type ON tasks(type_id);

CREATE TABLE task_intervals (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  start_date  TEXT NOT NULL,
  end_date    TEXT,                        -- 截止日期；NULL = 一直有效
  every_days  INTEGER NOT NULL DEFAULT 1,  -- 1 = 每天；N = 每 N 天
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX idx_intervals_task ON task_intervals(task_id);

CREATE TABLE task_name_periods (
  id         TEXT PRIMARY KEY,
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL,               -- 含当天
  end_date   TEXT,                        -- NULL = 至今
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE UNIQUE INDEX idx_name_periods_task_start
  ON task_name_periods(task_id, start_date);

CREATE TABLE checkins (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,               -- YYYY-MM-DD
  status      TEXT NOT NULL CHECK (status IN ('done','missed','skipped')),
  value       TEXT,                        -- 自由值，不构成状态
  note        TEXT,
  updated_at  TEXT NOT NULL,
  UNIQUE (task_id, date)
);
CREATE INDEX idx_checkins_date ON checkins(date);

CREATE TABLE todos (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  due_date     TEXT,
  done         INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX idx_todos_due ON todos(done, due_date);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

### 2.1 任务名与名称段

`tasks.name` 保留为「当前名字」缓存；读取任务时以最新 `task_name_periods` 段为准。

改名有两种模式，由编辑弹窗的「只修正当前名字」开关决定（**默认开启**）：

- 默认 `rewrite-current`：原地改写当前段，不新增段
- 取消勾选 → `from-today`：当前段截到昨天、从今天追加一段；历史打卡永远挂在原名下，不会被新名字追溯覆盖
- 第一个名称段的 `start_date` 与任务最早打卡区间起点对齐：编辑开始日期会自动同步第一段，之后改名产生的历史段边界保持不变

### 2.2 任务类型

- 类型是一棵树：`parent_id = NULL` 为顶层，子类型缩进显示。
- 内置类型 id 固定为 `voluntary` / `forced`，`system_key` 非空；行为与自定义类型一致，可拖动、嵌套和删除。
- 至少保留一个类型；有任务或子类型时拒绝删除。
- 内置类型 `name IS NULL` 时显示 `t("type.voluntary")` / `t("type.forced")`；改名后写 `name`。
- 同一父级下类型名唯一；改父级时禁止形成环。
- `tasks.type_id` 是任务归属的唯一读取来源；`tasks.category` 只作为旧版本兼容列，写入时按类型根节点同步。
- 删除类型：有直属任务或有子类型时拒绝；空类型才允许删除。

### 2.3 循环类型日程

- `task_types` 增加可空列 `cycle_schedule TEXT`（JSON）：`{ anchor, versions: [{ effectiveFrom, days: string[][] }] }`；`NULL` 为普通类型。
- 不建新表；日程随类型行读写，随导出/导入一起走 `taskTypes`。
- 循环类型必须是叶子；适用性由 `buildCycleIndex` 跨所有循环类型版本计算，规则见 [specs/plan-spec.md](../specs/plan-spec.md)。
- 旧 `settings.rotationGroups` 在启动加载时一次性迁移为循环类型并删除该键；旧 JSON 导入忽略该键。

## 3. 迁移历史

| 版本 | 文件 | 内容 |
|---|---|---|
| 1 | `001_init.sql` | 5 张表 + 索引 |
| 2 | `002_checkin_value.sql` | 打卡加 `value`，状态加 `recorded` |
| 3 | `003_task_interval_every_days.sql` | 区间加 `every_days` |
| 4 | `004_drop_recorded_status.sql` | 重建 checkins，移除 `recorded`，旧值转 `done` |
| 5 | `005_task_name_periods.sql` | 新增 `task_name_periods`，按最早区间启用日回填一段 |
| 6 | `006_task_types.sql` | 新增 `task_types`；插入两个内置类型；`tasks` 加 `type_id` 并回填 |
| 7 | `007_task_type_cycle.sql` | `task_types` 加可空列 `cycle_schedule`（循环类型日程 JSON） |
| 8 | `008_align_name_periods.sql` | 第一个名称段起点对齐最早区间起点，修复与打卡区间错位的旧数据 |

规则：

- migration **只追加**，禁止改已发布脚本
- 迁移文件必须是 **LF** 行尾，`.gitattributes` 已固定 `src-tauri/migrations/** text eol=lf`：sqlx 用 SHA-384 按字节校验，CRLF 会触发 `migration N was previously applied but has been modified`
- 迁移在 `src-tauri/src/lib.rs` 的 `Migration` 数组注册
- 改 `CHECK` 约束只能重建表（SQLite 不支持直接放宽）

### 3.1 002：自由值

`upsertCheckin` 只改 `status` / `note`，不碰 `value`；`setCheckinValue` 只改 `value`。这样判定与记录互不覆盖。

### 3.2 004：去掉 recorded

旧 `recorded` 行统一迁移为 `done`，保留 `id / value / note / updated_at`：

```sql
CASE WHEN status = 'recorded' THEN 'done' ELSE status END
```

旧 JSON 导入时也做同样归一。

### 3.3 006：任务类型

- 新建 `task_types`，插入 `voluntary` / `forced` 两个内置类型
- `tasks` 增加 `type_id`，按 `category` 回填
- `category` 保留为旧版本兼容列，写任务时按类型根节点同步
- 索引 `idx_tasks_type` 加速按类型过滤

## 4. JSON v3 导出 / 导入

```json
{
  "version": 3,
  "exportedAt": "2026-11-05T00:00:00.000Z",
  "taskTypes": [],
  "tasks": [],
  "namePeriods": [],
  "intervals": [],
  "checkins": [],
  "todos": [],
  "settings": {}
}
```

- 任务、类型、名称段与区间分开放，导入按 id upsert
- `tasks[].typeId` 指向 `taskTypes[].id`；引用不存在的类型视为结构错误
- 名称段以 `(task_id, start_date)` 为语义键合并，重名不产生重复行
- 打卡按 `(task_id, date)` 语义键合并
- 本地多出来的行保留，不删数据
- v1/v2 文件仍可导入：`category` 映射到同名内置类型，导出时补齐 `typeId`
- v1/v2 导入只补内置类型，不覆盖本地改过的默认类型名
- v1 文件没有名称段：每个任务按最早区间启用日合成一段名称
- 旧 JSON 的 `recorded` 转 `done`
- 旧 JSON 缺少 `everyDays` 按 `1` 处理
- 导出不包含备份文件和 WebView localStorage
- `taskTypes[].cycle` 可选，随类型导出/导入；旧文件缺少时按 `null` 处理
- `settings.rotationGroups` 已移除；旧文件中出现时导入忽略，启动时旧数据另行迁移为循环类型

## 5. 备份

两种备份统一放 `backup/`：

| 类型 | 文件名 | 保留 |
|---|---|---|
| 每日轮转 | `dailytask-YYYYMMDD.db` | 最近 7 份 |
| 更新前快照 | `pre-update-{version}.db` | 不自动清理 |

详见 [备份](../how-to/backup-and-restore.md)。

## 6. 删除策略

- 删除任务：显式删除 `checkins → task_name_periods → task_intervals → tasks`，不依赖 SQLite 外键开关
- 删除类型：有直属任务或有子类型时拒绝；空类型直接删除
- 删除待办：单表删除
- 所有 UI 删除入口必须走 `ConfirmDeleteButton`
- store 删除方法要求 `DeleteConfirmation` 令牌

## 7. 相关代码

| 文件 | 职责 |
|---|---|
| `src/db/client.ts` | `Database.load` + 迁移入口 |
| `src/db/tasks.ts` | 任务/区间/名称段 CRUD、改名、批量改类型、级联删除 |
| `src/db/taskTypes.ts` | 类型树 CRUD、排序、拖拽移动、改父级、删除保护 |
| `src/db/checkins.ts` | 状态、值、备注、删除 |
| `src/db/todos.ts` | 待办 CRUD |
| `src/db/settings.ts` | kv JSON 读写与 sanitize |
| `src/db/backup.ts` | 每日轮转 + 更新前快照 |
| `src/db/transfer.ts` | JSON v2 导入导出（兼容 v1） |
