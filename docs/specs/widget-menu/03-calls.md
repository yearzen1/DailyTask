# 挂件右键菜单 · 调用关系

> 类型：参考
> 状态：已实现
> 适用版本：未发布
> 相关：02-modules.md、04-deps.md

## 1. 冷打开（首次或回收后）

```text
用户右键任务
  → Widget.openWidgetMenu            （算好 payload，不带 seq）
  → invoke open_widget_menu
  → MenuService::open
      → session::apply(Open)         seq++，request = Some(payload)，presence = Booting，返回 SpawnHidden
      → MenuHost::spawn_hidden       建 visible:false 窗口，落在挂件所在显示器
  菜单窗口挂载
      → 先 listen widget-menu:open
      → invoke widget_menu_ready
      → MenuService::ready
          → session::apply(Ready)    presence = Alive，reply = request
      → 返回 payload
  → 量卡片尺寸 → computeMenuPlacement
  → invoke place_widget_menu(seq, x, y, width, height)
  → MenuService::place
      → session::apply(Place)        seq 匹配 → visible = true
      → MenuHost::present           set_size / set_position / show / set_focus
```

- 入口：挂件窗口的 `contextmenu`。
- 事务边界：一次 `apply` 调用，锁内只做状态转换。
- 失败：建窗 / 定位失败返回错误字符串，挂件与菜单窗口各自记录日志；状态机不回滚。

## 2. 热打开（窗口已预热）

```text
用户右键任务
  → invoke open_widget_menu
  → session::apply(Open)             presence = Alive → Deliver(payload)
  → MenuHost::deliver                emit widget-menu:open
  → 菜单窗口 applyPayload(seq 去重)
  → place_widget_menu(seq, …)        → show + focus
```

前置契约：**菜单窗口必须先注册 `widget-menu:open`，再调用 `widget_menu_ready`**。
因此 `presence == Alive` 蕴含「监听已就绪」，热打开的事件不会丢。

## 3. 关闭 / 回收

```text
点空白 / Esc / × / 滚轮 / 动作为一项
  → close_widget_menu 或 widget_menu_action(seq)
  → session::apply(Dismiss | Action)
      清 request → visible = false → Conceal（窗口保留）
      迟到或过期的 seq 一律丢弃

收起胶囊 / 闲置 5 分钟 / 挂件销毁
  → destroy_widget_menu 或窗口事件
  → session::apply(Recycle | IdleElapsed)
      presence = Gone → Dispose（销毁窗口，交还渲染进程）
```

## 4. 焦点与闲置

```text
菜单窗 Focused(true)  → focus(true)   visible 时记 got_focus
菜单窗 Focused(false) → focus(false)  visible && got_focus 才关闭
```

有些场景窗口拿不到前台焦点，不能把刚弹出的菜单直接关掉，所以失焦关闭要求先拿到过一次焦点。

闲置回收：

```text
每次进入 Alive / Open 后都会重新计时
  → Effect::ScheduleIdle { generation }
  → 闲置线程重置 5 分钟等待
  → 到点回调 MenuService::on_idle_elapsed(generation)
  → session 校验 generation 一致、窗口仍存在且不可见，才 Recycle
```

## 5. 全局拓扑

| 模块 | 扇入 | 扇出 |
|---|---|---|
| `session.rs` | `mod.rs` | 无 |
| `mod.rs` | `lib.rs`、`window.rs`（回调用例） | `session`、`MenuHost` |
| `window.rs` | 无 | `tauri`、`crate` 常量 |
| `WidgetMenuWindow.tsx` | `main.tsx` | `widgetMenu.ts`、`menuPlacement.ts` |
| `Widget.tsx` | `main.tsx` | `widgetMenu.ts`、`capsule.ts` |

调用可以向外（用例 → 端口 → 窗口），编译期依赖必须向内（见 04-deps.md）。
