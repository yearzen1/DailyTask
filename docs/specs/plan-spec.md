# 计划规格（PlanSpec）与轮换组

> 类型：参考
> 状态：已实现
> 适用版本：未发布
> 相关：../reference/tasks-and-intervals.md、../reference/domain-functions.md、../how-to/manage-tasks.md

## 目标

用一个 `PlanSpec` 契约统一「每日任务」「每 N 天」「轮换组」的创建与编辑。运行时继续使用区间扁平模型，不引入新的调度实体；今日页、任务表、统计、挂件都不需要知道轮换组存在。

轮换组支持：

- 一组动作按顺序分块轮换；
- 每天做 1..N 个动作；
- 创建后增删动作、改名、调整顺序、修改每天动作数；
- 编辑从下一个周期生效，不改历史打卡。

## 背景

`everyDays` 已经能把「错开启用日 + 每 N 天」表达成轮换。今天做 A、明天做 B、后天做 C，等价于：

| 任务 | 区间 `start` | `everyDays` |
|---|---|---|
| A | 2026-12-14 | 3 |
| B | 2026-12-15 | 3 |
| C | 2026-12-16 | 3 |

每天做 2 个动作时，按顺序切块：A、B 同一天，C、D 第二天，E、F 第三天。换算成区间仍然是「每个动作每 3 天出现一次」，只是启用日从「每个动作差 1 天」变成「每块差 1 天」。

所以把创建和编辑都抽成计划编译：

```text
PlanSpec --validatePlan--> 错误或通过
PlanSpec --previewPlan--> 预览每天的动作
PlanSpec --materializePlan--> 1..N 条任务输入 --createTask--> tasks

RotationGroup --planRotationEdit--> 改写/截断/追加/新建的指令 --store--> 区间
```

轮换组只是一条元数据，供编译、徽标和重排使用；它不参与适用性判定。

## 契约

```ts
interface PlanBase {
  typeId: string;
  /** 第一个出现日；轮换组以这天作为当前周期的第 1 天。 */
  anchor: string;
}

interface SinglePlan extends PlanBase {
  kind: "single";
  name: string;
  /** 1 = 每天；N = 每 N 天。 */
  everyDays: number;
  end: string | null;
}

interface RotationPlan extends PlanBase {
  kind: "rotation";
  /** 2–12 个动作名，按轮换顺序。 */
  names: string[];
  /** 每天做几个动作；1..names.length，缺省 1。 */
  perDay: number;
}

type PlanSpec = SinglePlan | RotationPlan;

interface PlanTaskInput {
  name: string;
  typeId: string;
  startDate: string;
  endDate: string | null;
  everyDays: number;
}

type PlanError =
  | "empty-name"
  | "duplicate-name"
  | "too-few-members"
  | "too-many-members"
  | "bad-anchor"
  | "missing-type"
  | "end-before-start";

const MIN_ROTATION_MEMBERS = 2;
const MAX_ROTATION_MEMBERS = 12;

normalizePerDay(value: number, memberCount: number): number
validatePlan(spec: PlanSpec): PlanError | null
previewPlan(spec: PlanSpec, days: number): { date: string; label: string }[]
materializePlan(spec: PlanSpec): PlanTaskInput[]
```

### 校验

| 错误 | 触发条件 |
|---|---|
| `missing-type` | `typeId` 为空 |
| `bad-anchor` | `anchor` 为空或不是 `YYYY-MM-DD` |
| `empty-name` | 单个任务名称去空格后为空；轮换组任意一行动作名为空 |
| `duplicate-name` | 轮换组动作名去空格后重复 |
| `too-few-members` | 轮换组少于 2 个动作 |
| `too-many-members` | 轮换组多于 12 个动作 |
| `end-before-start` | 单个任务的截止日期早于启用日期 |

- `everyDays` 不参与报错，落库前走 `normalizeEveryDays`（1–365）。
- `perDay` 不参与报错，统一走 `normalizePerDay`：先取整，再夹到 `1..成员数`；坏值按 1。
- `perDay > 成员数` 等价于所有动作每天出现。

### materialize

- `single`：生成 1 条输入，`startDate = anchor`，`endDate` 原样，`everyDays` 规范化。
- `rotation`：
  - `perDay = normalizePerDay(...)`
  - `dayCount = ceil(成员数 / perDay)`
  - 第 `i` 个动作 `startDate = anchor + floor(i / perDay)` 天，`everyDays = dayCount`，`endDate = null`
- 名称统一 `trim`；输出顺序就是轮换顺序。

示例：

```ts
materializePlan({
  kind: "rotation",
  typeId: "fitness",
  anchor: "2026-12-14",
  names: ["深蹲", "卧推", "硬拉", "划船", "弯举", "下压"],
  perDay: 2,
});
// [
//   { name: "深蹲", startDate: "2026-12-14", everyDays: 3, endDate: null, typeId: "fitness" },
//   { name: "卧推", startDate: "2026-12-14", everyDays: 3, endDate: null, typeId: "fitness" },
//   { name: "硬拉", startDate: "2026-12-15", everyDays: 3, endDate: null, typeId: "fitness" },
//   { name: "划船", startDate: "2026-12-15", everyDays: 3, endDate: null, typeId: "fitness" },
//   { name: "弯举", startDate: "2026-12-16", everyDays: 3, endDate: null, typeId: "fitness" },
//   { name: "下压", startDate: "2026-12-16", everyDays: 3, endDate: null, typeId: "fitness" },
// ]
```

5 个动作、每天 2 个时，`dayCount = 3`，最后一块只有 1 个动作，合法。

### preview

- 从 `anchor` 起连续 `days` 天。
- `single`：只返回命中 `everyDays` 的日期，`label` 是任务名。
- `rotation`：每天按 `dayIndex % dayCount` 取块，块内动作名用 ` + ` 连接。
- `days ≤ 0`、轮换组没有成员时返回空数组。

示例，6 个动作、每天 2 个：

```ts
previewPlan(spec, 4)
// [
//   { date: "2026-12-14", label: "深蹲 + 卧推" },
//   { date: "2026-12-15", label: "硬拉 + 划船" },
//   { date: "2026-12-16", label: "弯举 + 下压" },
//   { date: "2026-12-17", label: "深蹲 + 卧推" },
// ]
```

## 运行时

运行时不新增接口。轮换组被编译成错开的区间后：

```ts
applicableTasks(tasks, date) // 今日页、任务表、统计、挂件共用
```

- 每天命中一个块（1..perDay 个任务）。
- 非周期日返回 `none`，格子禁用、不进分母。
- `everyDays` 只决定今天是否要打卡，不参与生命周期判定。

## RotationGroup

轮换组的元数据存在 `settings` 表的 `rotationGroups` 键里，不建新表、不加迁移。

```ts
interface RotationGroup {
  id: string;
  /** 当前周期的第 1 天；重排后更新为新的周期起点。 */
  anchor: string;
  /** 每天做几个动作；1..taskIds.length，缺省 1。 */
  perDay: number;
  /** 按轮换顺序排列的任务 id。 */
  taskIds: string[];
  createdAt: string;
  updatedAt: string;
}
```

- 旧数据没有 `perDay` 按 1 处理，`anchor` 就是当前周期起点，无需迁移。
- `perDay` 超过成员数时按成员数处理。

### 一致性

读取时校验，全部满足才算有效组：

1. 成员 2–12 个，id 不重复，任务都存在。
2. `perDay = normalizePerDay(perDay, 成员数)`，`dayCount = ceil(成员数 / perDay)`。
3. 第 `i` 个成员都有一段开放区间（`end = null`），`start = anchor + floor(i / perDay)`、`everyDays = dayCount`。
4. `anchor` 就是当前周期的基准日，不再允许「anchor + k×周期」的偏移。

不满足时视为组已失效：任务管理显示「轮换组（需修复）」，不再显示执行顺序；任务本身仍按自己的区间运行，打卡与历史不变。

### 徽标

任务管理每行按 membership 显示：

| 情况 | 徽标 |
|---|---|
| 有效组 | `轮换 i/n` + `perDay > 1` 时 `每天 N 个` |
| 在失效组里 | `轮换组（需修复）` |
| 不在组里且 `everyDays > 1` | `每 N 天` |
| 其余 | 无 |

轮换徽标优先，避免同一个任务同时显示「每 3 天」和「轮换 1/6」。徽标可点击，打开「编辑轮换组」。

## 编辑与重排

### 生效日

- 组还没开始（`today < anchor`）→ `effective = anchor`。
- 已开始 → `effective = anchor + (floor(diffDays(today, anchor) / dayCount) + 1) × dayCount`。
- 即：当前周期按旧计划跑完，从下一个周期起点生效。

### 纯函数

```ts
interface RotationEditMember {
  taskId: string | null; // null = 新动作
  name: string;
}

planRotationEdit({
  group, tasks, members, perDay, today,
}): {
  effective: string;
  perDay: number;
  dayCount: number;
  kept: Array<{
    taskId: string | null;
    name: string;
    start: string;
    rewriteIntervalId: string | null;
    closeOpen: boolean;
    discardIntervalIds: string[];
    create: boolean;
  }>;
  removed: Array<{
    taskId: string;
    closeOpen: boolean;
    discardIntervalIds: string[];
  }>;
}
```

### 执行顺序

1. 移除的成员：先删除未来区间，再把已开始的开放区间截到 `effective - 1`。
2. 保留的成员：
   - 生效日及以后、还没开始的区间 → 原地改写 `start / everyDays`；
   - 已进入当前周期的开放区间 → 截到 `effective - 1`，再追加新段；
   - 没有开放区间（曾停用）→ 追加新段，等于重新启用；
   - 名称变化 → 只修正当前名字。
3. 新成员：从 `effective + floor(i / perDay)` 建任务，类型沿用组内第一个任务的类型。
4. 更新组：`anchor = effective`、`perDay`、`taskIds` 按新顺序。

### 未来组

组还没开始时，所有开放区间都在未来：保留成员原地改写，移除成员直接删区间，不会产生 `end < start` 的非法段。

### 删除成员任务

在任务管理里删除一个轮换组成员时：

1. 先正常删除任务（区间、名称段、打卡一并删除）。
2. 找包含它的轮换组，按删除后**仍存在的成员**判断：
   - ≥ 2 个：用剩余成员从下一个周期起点自动重排；顺序保持，`perDay` 超过人数时夹到人数。
   - < 2 个：删除整条组；最后剩下的任务变独立任务，**保留自己的区间**。
3. 当前周期里被删动作原本要出现的日子会空出来，不会临时补位。
4. 组写入失败只记录日志，不让删除弹窗误报；启动清理会兜底。

## 孤儿组清理

启动、打开任务管理、导入后都会跑一次 `pruneRotationGroups`：

- 现存成员 ≥ 2 → 保留（部分成员缺失但仍有 2 个的组保留，显示「需修复」）；
- 现存成员 < 2 → 删除整条组；
- 只在过滤结果变化时写 `settings`；
- 清理是全量兜底：删除任务时的组写入失败、导入外部数据、历史遗留都能自愈。

## 边界

- 首个动作日期允许选过去：昨天已经练了 A，今天可以从 B 开始。过去日期按现有规则投影，可能出现漏做。
- 重排可能让「旧周期最后一天的动作」变成「新周期第一天」，出现一次连做；这是按用户顺序执行的代价，不做额外插休息日。
- 手动编辑成员的启用日期 / 间隔、停用成员、删除成员，都会让组失效；可在「编辑轮换组」里保存修复。
- 删除成员后，当前周期被删动作的日子会空出来；下一个周期才按剩余成员重排。
- 解散组时，最后剩下的任务保留原区间，不会自动改成每天。
- 创建和重排都不是事务：任务先落库，组信息后写。组写入失败时任务保留但组失效，弹窗显示错误。
- 删除任务后的组清理同样不是事务：任务删除成功后组写入失败，只记录日志，启动清理会删除「不足 2 个成员」的组。
- 导入旧 JSON（没有 `rotationGroups` / `perDay`）按空数组 / 1 处理；导入后跑一次孤儿清理。
- 组信息随 settings 一起导出 / 导入，不升 JSON 版本。

## 验收

| # | 操作 | 预期 |
|---|---|---|
| 1 | 锚点 `2026-12-14`，6 个动作，每天 2 个 | 12-14 A+B，12-15 C+D，12-16 E+F；每行「轮换 i/6」+「每天 2 个」 |
| 2 | 今日 `2026-12-14` | 今日页同时出现 A、B；12-15 只有 C、D |
| 3 | 任务表查看 12-15 | C、D 可点，其余成员格子禁用 |
| 4 | 统计近 30 天 | 每个动作独立记录，分母只算各自周期日 |
| 5 | 名称留空 / 只有 1 个动作 / 重名 | 创建或保存按钮禁用，并提示对应错误 |
| 6 | 12-15 打开编辑，改成每天 3 个 | 提示 12-17 起生效；12-15 仍是 C+D |
| 7 | 12-15 调顺序并新增一个动作 | 12-17 起按新顺序；当前周期到 12-16 不变 |
| 8 | 删除一个成员 | 该任务与打卡删除；剩余 ≥ 2 个时从 12-17 起按剩余成员重排 |
| 9 | 组还没开始时编辑并移除成员 | 直接改写/删除未来区间，不留空段 |
| 10 | 2 人组删 1 个 | 组解散；剩余任务独立，保留原区间 |
| 11 | 逐删到只剩 0 个 | settings 里不再有该组 |
| 12 | 已有全删空的孤儿组 | 启动或打开任务管理后自动消失 |
| 13 | 手动改过成员启用日后再打开编辑 | 提示组已不一致，保存后从新周期修复 |
| 14 | 5 个动作、每天 2 个 | A+B / C+D / E，合法 |
| 15 | 导出后导入到空库 | 任务、组信息与 `perDay` 都在，徽标恢复 |
| 16 | 只填普通任务（`kind: single`） | 与旧「新建任务」完全一致，不写组信息 |
