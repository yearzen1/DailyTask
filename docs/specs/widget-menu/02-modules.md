# 挂件右键菜单 · 模块分解

> 类型：参考
> 状态：已实现
> 适用版本：未发布
> 相关：01-usecases.md、03-calls.md

## 1. 切片边界

**切片名**：`widget_menu`（挂件右键菜单的请求与窗口生命周期）。

它负责：

- 唯一请求的编号、交付、兑现与作废；
- 菜单窗口的建、显示、隐藏、销毁；
- 菜单动作的准入校验（`seq` 匹配）与转发；
- 闲置回收计时。

它不负责：

- 菜单长什么样（`src/windows/widget/WidgetMenuWindow.tsx`）；
- 落点怎么算（`src/windows/widget/menuPlacement.ts`）；
- 菜单文案与主题（挂件算好后随 payload 带过来）；
- 挂件自身的展开 / 收起（`src/windows/widget/Widget.tsx`）。

## 2. 目录落盘

```text
src-tauri/src/
├─ lib.rs                    # 组合根：插件、迁移、托盘、窗口事件、命令壳
└─ widget_menu/              # 功能切片
   ├─ mod.rs                 # 用例服务（效果解释器）+ MenuHost 端口 + 命令类型
   ├─ session.rs             # 纯状态机：零 tauri 依赖，可单测
   └─ window.rs              # 端口实现：TauriMenuHost + 闲置计时线程
```

层与目录的对应：

| 文件 | 层 | 职责 | 允许依赖 |
|---|---|---|---|
| `session.rs` | Entities | 请求不变量、状态转换、效果清单 | 仅 `std`、`serde` |
| `mod.rs` | Use Cases + 端口 | 编排：把事件交给状态机，把效果交给端口 | `session` |
| `window.rs` | Frameworks & Drivers | 建窗 / 显示 / 隐藏 / 销毁 / 发事件 / 定时 | `tauri`、`mod.rs` 的 trait |
| `lib.rs` | 组合根 | 构造宿主与服务、注册命令、把窗口事件转成事件 | 三者 |

判定测试：

- **删除测试**：删掉 `widget_menu/` 只会影响 `lib.rs` 的构造与命令注册，以及前端的调用点，不会波及托盘、迁移、主窗。
- **第一眼测试**：`src-tauri/src` 顶层出现 `widget_menu`（功能名），不是 `services/`、`controllers/`。

## 3. 前端模块

| 文件 | 职责 | 本次改动 |
|---|---|---|
| `src/windows/widget/widgetMenu.ts` | 命令客户端：请求、报到、兑现、关闭、回收、回传动作 | 加 `seq`，新增 `readyWidgetMenu`，删除「读最近 payload」 |
| `src/windows/widget/WidgetMenuWindow.tsx` | 纯渲染 + 量尺寸 + 定位置 | 先注册监听再报到；按 `seq` 去重；place / action 带 `seq` |
| `src/windows/widget/Widget.tsx` | 右键入口、预热时机、关闭触发 | 删掉闲置计时器；其余不变 |
| `src/shared/events.ts` | 跨窗口事件契约 | `widgetMenuOpen` / `widgetMenuAction` 带 `seq` |

## 4. 横切关注点

| 关注点 | 处理方式 |
|---|---|
| 日志 | 适配器与命令壳失败时 `eprintln!` / `console.error`，状态机不回滚已生效的转换 |
| 锁 | 状态机锁只在纯转换期间持有；端口调用在锁外执行，避免窗口事件重入死锁 |
| 时序 | 所有异步回调都携带 `seq` 或 `generation`，过期即丢弃 |
| 资源回收 | 只由生命周期事件（收起、闲置、挂件销毁）触发销毁，关闭只隐藏 |

## 5. 完成判据

- [x] 每个文件能说清「负责什么、不负责什么」。
- [x] `session.rs` 不出现 `tauri::`，可脱离框架单测。
- [x] 切片能指回 01-usecases.md 的变化原因表。
- [x] 顶层出现的是功能名，不是层名。
