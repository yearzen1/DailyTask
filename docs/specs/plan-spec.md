# 计划规格（PlanSpec）与轮换组

> 类型：参考
> 状态：已实现
> 适用版本：未发布
> 相关：../reference/tasks-and-intervals.md、../reference/domain-functions.md、../how-to/manage-tasks.md

## 目标

用一个 `PlanSpec` 契约统一「每日任务」「每 N 天」「轮换组」的创建与展示。运行时继续使用区间扁平模型，不引入新的调度实体；今日页、任务表、统计、挂件都不需要知道轮换组存在。

## 背景

`everyDays` 已经能把「错开启用日 + 每 N 天」表达成轮换。今天做 A、明天做 B、后天做 C，等价于：

| 任务 | 区间 `start` | `everyDays` |
|---|---|---|
| A | 2026-12-14 | 3 |
| B | 2026-12-15 | 3 |
| C | 2026-12-16 | 3 |

手写这套配置要自己算日期，加第 4 个动作还要把所有人的间隔改成 4 并重排。所以把「创建」抽成计划编译：

```text
PlanSpec --validatePlan--> 错误或通过
PlanSpec --previewPlan--> 预览日期与动作名
PlanSpec --materializePlan--> 1..N 条任务输入 --createTask--> tasks
```

轮换组只是在创建后额外记录一条元数据，供徽标与后续重排使用；它不参与适用性判定。

## 契约

```ts
interface PlanBase {
  typeId: string;
  /** 第一个出现日；轮换组以这天作为第 1 个成员的日子。 */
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

validatePlan(spec: PlanSpec): PlanError | null
previewPlan(spec: PlanSpec, days: number): { date: string; label: string }[]
materializePlan(spec: PlanSpec): PlanTaskInput[]
```

### 校验

| 错误 | 触发条件 |
|---|---|
| `missing-type` | `typeId` 为空 |
| `bad-anchor` | `anchor` 为空或不是 `YYYY-MM-DD` |
| `empty-name` | 单个任务的名称去空格后为空；轮换组任意一行动作名为空 |
| `duplicate-name` | 轮换组动作名去空格后重复 |
| `too-few-members` | 轮换组少于 2 个动作 |
| `too-many-members` | 轮换组多于 12 个动作 |
| `end-before-start` | 单个任务的截止日期早于启用日期 |

`everyDays` 不参与报错，落库前统一走 `normalizeEveryDays`（1–365）。

### materialize

- `single`：生成 1 条输入，`startDate = anchor`，`endDate` 原样，`everyDays` 规范化。
- `rotation`：生成 `names.length` 条输入；第 `i` 个动作 `startDate = anchor + i` 天，`everyDays = names.length`，`endDate = null`。
- 名称统一 `trim`。
- 输出顺序就是轮换顺序。

示例：

```ts
materializePlan({
  kind: "rotation",
  typeId: "fitness",
  anchor: "2026-12-14",
  names: ["深蹲", "卧推", "硬拉"],
});
// [
//   { name: "深蹲", startDate: "2026-12-14", everyDays: 3, endDate: null, typeId: "fitness" },
//   { name: "卧推", startDate: "2026-12-15", everyDays: 3, endDate: null, typeId: "fitness" },
//   { name: "硬拉", startDate: "2026-12-16", everyDays: 3, endDate: null, typeId: "fitness" },
// ]
```

### preview

- 从 `anchor` 起连续 `days` 天。
- `single`：只返回命中 `everyDays` 的日期，`label` 是任务名。
- `rotation`：每天一个，`label` 是 `names[i % size]`。
- `days ≤ 0`、轮换组没有成员时返回空数组。

## 运行时

运行时不新增接口。轮换组被编译成 N 段错开的区间后：

```ts
applicableTasks(tasks, date) // 今日页、任务表、统计、挂件共用
```

- 任意一天最多命中一个成员（`everyDays = N` 且 `start` 依次错开）。
- 非周期日返回 `none`，格子禁用、不进分母。
- `everyDays` 只决定今天是否要打卡，不参与生命周期判定。

## RotationGroup

轮换组的元数据存在 `settings` 表的 `rotationGroups` 键里，不建新表、不加迁移。

```ts
interface RotationGroup {
  id: string;
  anchor: string;
  /** 按轮换顺序排列的任务 id。 */
  taskIds: string[];
  createdAt: string;
  updatedAt: string;
}
```

### 一致性

读取时校验，全部满足才显示「轮换 i/n」徽标：

1. 成员 2–12 个，id 不重复，任务都存在。
2. 每个成员都有一段开放区间（`end = null`），`everyDays = 成员数`。
3. 存在同一个基准日 `base`，使第 `i` 个成员的开放区间 `start = base + i`。
4. `base` 与 `anchor` 相差成员数的整数倍。

不满足时视为组已失效：不显示徽标，也不影响任务本身的区间与打卡。组数据保留，等用户自己处理。

### 展示

`planBadges(membership, latestEveryDays)` 返回 0 或 1 个徽标：

| 情况 | 徽标 |
|---|---|
| 在有效轮换组里 | `轮换 i/n` |
| 不在组里且 `everyDays > 1` | `每 N 天` |
| 其余 | 无 |

轮换徽标优先，避免同一个任务同时显示「每 3 天」和「轮换 1/3」。

## 边界

- 首个动作日期允许选过去：昨天已经练了 A，今天可以从 B 开始。过去日期按现有规则投影，可能出现漏做。
- 手动编辑成员的启用日期 / 间隔、停用成员、删除成员，都会让组失效；任务继续按自己的区间运行。
- 删除组内任务后，剩下成员仍按原间隔出现，会留出一天空档；不会自动重排。
- 创建不是事务：任务先落库，组信息后写。组写入失败时任务保留但没有徽标，弹窗显示错误。
- 导入旧 JSON（没有 `rotationGroups`）时按空数组处理；导入的组引用了不存在的任务视为失效组。
- 组信息随 settings 一起导出 / 导入，不升 JSON 版本。

## 验收

| # | 操作 | 预期 |
|---|---|---|
| 1 | 锚点 `2026-12-14`，动作 `深蹲 / 卧推 / 硬拉` | 任务管理出现 3 行，启用日 12-14 / 12-15 / 12-16，间隔都是 3 |
| 2 | 今日 `2026-12-14` | 今日页只有深蹲；12-15 只有卧推；12-16 只有硬拉；12-17 又是深蹲 |
| 3 | 任务表查看 12-15 | 卧推可点，深蹲和硬拉格子禁用 |
| 4 | 统计近 30 天 | 三个动作各自独立一条记录，分母只算各自周期日 |
| 5 | 名称留空 / 只有 1 个动作 / 重名 | 创建按钮禁用或提示对应错误 |
| 6 | 删除组内一个任务 | 其余成员仍按每 3 天出现；组失效，徽标消失 |
| 7 | 手动把成员改成每 2 天 | 组失效，徽标消失，任务按每 2 天运行 |
| 8 | 导出后导入到空库 | 3 个任务与组信息都在，徽标恢复 |
| 9 | 只填普通任务（`kind: single`） | 与旧「新建任务」完全一致，不写组信息 |
