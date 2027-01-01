# 两个窗口与托盘

> 类型：参考
> 状态：稳定
> 适用版本：v0.1.9+
> 相关：explanation/architecture.md、reference/i18n.md、how-to/daily-use.md

---

## 1. 主窗口

| 项 | 值 |
|---|---|
| 默认尺寸 | 1080×720 |
| 最小尺寸 | 900×640 |
| 装饰 | 原生标题栏 |
| 拖放 | `dragDropEnabled: false`；Windows 上必须关闭 Tauri 原生拖放，HTML5 拖拽才能收到 `dragstart / dragover / drop` |
| 关闭行为 | 销毁主 WebView，保留或重建挂件；再次打开时按需重建主窗 |
| 入口 | 启动时显示；托盘或单实例唤回 |

布局：左侧 200px 导航 + 右侧内容区。导航支持拖动排序、`Alt + ↑/↓`、长按显示抓取光标；顺序存 settings 表。

## 2. 悬浮挂件

| 项 | 值 |
|---|---|
| 展开尺寸 | 260×360（含 8px 透明边距） |
| 胶囊尺寸 | 96×36 |
| 装饰 | `decorations:false`、`transparent:true`、圆角 16 |
| 层级 | `alwaysOnTop` 可配置；`skipTaskbar` |
| 拖拽 | 标题区 `data-tauri-drag-region`；胶囊拖动后吸附左右边缘 |
| 落位 | 展开 / 收起走 `place_widget_hidden`（藏窗后 resize 再显示）；启动恢复与拖动吸附走 `place_widget`，一次 `set_size` + `set_position` |
| 关闭 | 隐藏，可从托盘唤回 |

### 2.1 展开态内容

与今日页同构：

- 标题 + 日期
- 打卡进度环、打卡率、剩余数量（任务 ✓ 和 × 均计入进度，另加今日到期待办）
- 顶层类型 / 待办分项
- 按类型树分组：顺序跟随「任务管理」里的类型树；子类型缩进显示；父组折叠隐藏全部子组；空类型不显示
- 已完成 / 跳过 / 漏打全部显示；挂件不显示任务截止日期或倒计时
- 今日到期待办：逾期在前；当天完成的保留并显示勾选，次日移除；挂件仍只显示今天/逾期待办
- 各类型组头与待办组头都可整行点击折叠，折叠后保留标题与 `x / n`

标题与进度固定，中间内容滚动；滚动条 4px 半透明。

### 2.2 挂件交互

- 单击任务行：按今日页规则循环 `pending/skipped → done → missed → 清除`
- 值 chip：点击进入行内编辑，`Enter` / 失焦保存，`Esc` 取消
- 右键或 `⋯`：任务菜单（复制名字 / 今日状态：已完成 / 未完成 / 今天不做 / 清除）；标题右上角 `×` 可关闭
- 右键待办行：待办菜单，提供「复制名字」
- 复制成功底部显示「已复制」，失败显示「复制失败」
- 点待办行：完成 / 取消完成
- 点区块组头：折叠 / 展开；折叠状态不持久化，回到胶囊再展开时全部恢复展开
- 待办标题过长或含换行时换行，不省略
- 任务名过长或含换行时换行，不省略；行高随内容增长，内容在滚动区内展开
- 悬停标题区：展开主窗、置顶、收起
- 点击挂件窗口外的任意区域：展开态自动收起为胶囊；点右键菜单内部不触发，菜单打开时点外面会关闭菜单并同时收起挂件
- 展开 / 收起过渡期间的挂件外点击在展开完成后补收一次，不会把已收起的挂件再展开
- 胶囊右键：系统原生菜单，提供「展开挂件 / 隐藏挂件」
- 无最小化按钮；隐藏挂件走托盘或胶囊右键，二者都销毁挂件窗口
- 胶囊单击：**展开方向先落位再挂载展开内容，收起方向先换回胶囊再缩窗**；两个方向都只有胶囊经历 resize，不会出现展开内容被挤在 96×36 里的中间帧
- 落位走 `place_widget_hidden`：**先把窗口藏起来再改尺寸和位置，最后一帧内 `show`**，避免透明窗口重建合成表面时闪一帧
- 展开 / 收起过渡：面板以停靠侧上角为原点做 160ms 缩放淡入，胶囊同时交叉淡出；收起先用 120ms 让面板缩回胶囊位置、胶囊淡入，再缩窗。`prefers-reduced-motion: reduce` 时直接切换，不等待
- 胶囊本体固定 88×28 并贴在停靠侧，窗口尺寸变化时它在屏幕上的位置不动
- 落位失败也要切到目标状态：宁可内容挤压，也不让胶囊点不动

### 2.3 右键菜单窗口

挂件只有 260×360，HTML 菜单画在窗口里一定会被裁掉，所以任务 / 待办菜单改由独立窗口承载：

| 项 | 值 |
|---|---|
| 尺寸 | 菜单内容 + 四周 12px 透明投影边距；内容超出工作区可用尺寸时限制卡片宽高并允许内部滚动 |
| 装饰 | `decorations:false`、`transparent:true`、`shadow:false`、`resizable:false` |
| 层级 | `alwaysOnTop`、`skipTaskbar`；打开后显示并聚焦 |
| 落点 | 挂件右侧 8px → 左侧 8px → 光标右下 2px；纵向对齐被点行，下方不够就向上翻；最后夹进当前显示器工作区并留 8px |
| 宽度 | 196px；标题最多 2 行，超出省略，`title` 保留全文 |
| 关闭 | 失焦、`Esc`、`×`、点任一项、点挂件、挂件滚动、挂件收起 / 销毁 |
| 动作 | 复制在菜单窗口内完成；状态动作经 `widget:menu-action` 回传挂件写库 |

菜单窗口只消费挂件传来的 payload（文案、当前状态、落点信息），不打开数据库、不初始化 i18n；样式复用 `MenuSurface` / `MenuItem`，投影用 `--shadow-float`。

**请求协议（重新设计后）**：

每次右键产生一个请求，由 Rust 自增 `seq`。请求只能通过两条路交付：窗口已就绪时 `emit widget-menu:open`，新窗口挂载时报到 `widget_menu_ready` 拿返回值。**没有「读最近一份 payload」的命令**，所以被重建的窗口拿不到历史请求。`place_widget_menu` 与 `widget_menu_action` 都必须带 `seq`，不匹配一律丢弃。

| 命令 | 语义 |
|---|---|
| `ensure_widget_menu` | 预热：只建隐藏窗口，不产生请求 |
| `open_widget_menu` | 新请求（Rust 分配 `seq`）；窗口已就绪则推送 |
| `widget_menu_ready` | 新窗口报到；幂等返回仍未关闭的请求或 `null` |
| `place_widget_menu` | `seq` 匹配才定位、显示、聚焦 |
| `close_widget_menu` | 关闭：隐藏 + 清请求，窗口保留复用 |
| `widget_menu_action` | `seq` 匹配且已显示才转发动作，随后关闭 |
| `destroy_widget_menu` | 回收：销毁窗口 + 清请求 |

**生命周期（速度 / 内存的一对权衡）**：

1. **按交互预热**：仅在有任务或待办、指针进入列表并停留 200 ms 后调用 `ensure_widget_menu`。移出或收起时取消计时。直接右键仍能按需建窗，首次可能需要等待冷启动。
2. 每次右键写入新请求并 `emit widget-menu:open`，菜单重渲染 → 同步量尺寸 → `place_widget_menu(seq, …)` 一次性 `set_size` / `set_position` / `show` / `set_focus`。
3. 关闭走 `hide` 复用；**收起成胶囊、闲置 5 分钟、或挂件销毁时 `destroy`**，把那一个渲染进程还给系统。闲置计时在 Rust 侧，用 generation 保证过期唤醒不误伤正在显示的菜单。
4. 换显示器时先在隐藏状态把窗口挪到挂件所在显示器，保证 DPI 与尺寸换算一致。
5. 菜单窗口的契约是 **先注册 `widget-menu:open` 监听，再调用 `widget_menu_ready`**；这样「已就绪」蕴含「监听可用」，热打开的事件不会丢。

实现与架构约束见 [挂件右键菜单设计](../specs/widget-menu/01-usecases.md)。

实测（开发构建、200% 缩放，右键到菜单窗口可见）：

| 场景 | 耗时 |
|---|---|
| 冷启动，每次重建 WebView | 410 ms |
| 预热后热打开 | **25 ms**（20–29 ms） |
| 刚预热后的第一次 | 126 ms |
| 闲置回收后第一次（重新建窗） | ~410 ms |

Windows 版默认使用 WebView2 软件渲染降低私有内存，滚动复杂任务表时可能增加 CPU 占用。如果出现绘制问题或滚动卡顿，从托盘完全退出后，在 PowerShell 中设置 `$env:DAILYTASK_HARDWARE_ACCELERATION = "1"`，从同一终端启动应用即可恢复 WebView2 默认加速策略。该设置仅作用于当前终端和子进程。详见[常驻内存实测](../specs/app-memory.md)。

## 3. 托盘

菜单项：

- 今日进度（只读，前端写文案；任务 + 今日到期待办的合并口径）
- 显示 / 隐藏主窗口（同一项切换）
- 显示 / 隐藏挂件（同一项切换）
- 退出

左键托盘同时显示主窗口与挂件；右键菜单可以分别显示或隐藏。关闭主窗口后挂件继续保留，只有主 WebView 被销毁。

### 3.1 语言

静态文案不写死在 Rust：

- 前端 `useTrayLabels` 在语言变化时调用 `set_tray_labels`
- Rust `TrayState` 保存当前文案，`sync_tray_labels` 根据窗口可见性选择显示/隐藏
- 进度文案由 `useTrayProgress` 通过 `set_tray_progress` 写入

详见 [国际化](i18n.md)。

## 4. 跨窗口事件

事件名与 payload 集中在 `src/shared/events.ts`：

```ts
export const Events = {
  checkinsChanged: "checkins:changed",
  tasksChanged: "tasks:changed",
  taskTypesChanged: "task-types:changed",
  todosChanged: "todos:changed",
  settingsChanged: "settings:changed",
  widgetExpand: "widget:expand",
  widgetMenuAction: "widget:menu-action",
  widgetAutoCollapse: "widget:auto-collapse",
} as const;
```

| 事件 | payload | 发送方 | 监听方 |
|---|---|---|---|
| `checkinsChanged` | `{ date, source }` | 写打卡的窗口 | 另一窗口 |
| `tasksChanged` | `{ source }` | 主窗 | 挂件 |
| `taskTypesChanged` | `{ source }` | 主窗 | 挂件 |
| `todosChanged` | `{ source }` | 主窗/挂件 | 另一窗口 |
| `settingsChanged` | `{ source }` | 主窗 | 挂件 |
| `widgetExpand` | `{ source }` | 挂件 | 主窗 |
| `widgetMenuAction` | `{ seq, kind, id, action, status?, copied? }` | 菜单窗口（经 Rust） | 挂件 |
| `widgetMenuOpen` | 菜单 payload（含 `seq`） | Rust | 菜单窗口 |
| `widgetAutoCollapse` | 无 | Rust（全局鼠标点击） | 挂件 |

规则：

- payload 只做失效信号，不带全量数据
- 例外：`widgetMenuAction` 是菜单动作回传，带 `id / action / status`
- 监听方收到后自己重查
- `source` 由窗口 label 推导，丢弃自己发出的事件
- 写库成功后再发事件

## 5. 关闭 / 隐藏 / 唤回

```text
主窗 X          → destroy WebView + 同步托盘文案
托盘切换主窗     → destroy / 按需创建 + sync
托盘切换挂件     → destroy / 按需创建 + sync
胶囊右键隐藏     → invoke hide_widget → destroy 挂件与菜单 + sync
挂件展开按钮     → emit widget:expand → 创建主窗并保留挂件
托盘左键         → 同时显示主窗与挂件
单实例第二次启动 → 同时显示主窗与挂件
挂件销毁         → 一并销毁菜单窗口 + 清空请求
菜单失焦         → 隐藏菜单窗口 + 清空请求（窗口保留复用）
```

## 6. 跨日刷新

两个窗口各自跑 `startDayRollover()`（`src/app/dayRollover.ts`），没有任何用户操作也会换日：

- `src/stores/dayStore.ts` 存最近一次采样时刻，`sync(now, start)` 依据本地小时和分钟判断逻辑日，同一天内重复调用不触发重渲染
- 轮询 30s + `window focus` / `document visibilitychange` 立即采样；休眠或改系统时间也能在下一次采样纠回来
- 今日页、任务表、统计、待办、任务管理、挂件与托盘进度都订阅 `useDayNow()`，跨日后一起重算
- 漏打 / 自动结算仍是 `projectCell` 的投影，`today` 前进即生效，不写库

手动验证：设置页把「每日换日时间」改到当前时间之后 1 分钟，检查日期立即更新并在到达该分钟时切换。
