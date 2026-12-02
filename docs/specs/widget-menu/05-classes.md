# 挂件右键菜单 · 类型与端口

> 类型：参考
> 状态：已实现
> 适用版本：未发布
> 相关：04-deps.md、03-calls.md

## 1. 类型

```text
┌──────────────────────────────────────────────┐
│ session.rs                                   │
│                                              │
│  OpenRequest ──(seq++)──► Payload { seq, … }  │
│  Action { seq, kind, id, action, … }         │
│                                              │
│  Session {                                   │
│    presence: Gone | Booting | Alive          │
│    request: Option<Payload>                  │
│    visible: bool                             │
│    got_focus: bool                           │
│    next_seq: u64                             │
│    idle_generation: u64                      │
│  }                                           │
│                                              │
│  apply(&mut Session, Event) -> Transition    │
│    Transition { effects: Vec<Effect>,        │
│                 reply: Option<Payload> }     │
└──────────────────────────────────────────────┘
                 ▲
                 │ 使用
┌──────────────────────────────────────────────┐
│ mod.rs                                       │
│                                              │
│  MenuService ──uses──► «interface» MenuHost  │
│    session: Mutex<Session>                   │
│    host: Arc<dyn MenuHost>                   │
└──────────────────────────────────────────────┘
                 ▲
                 │ implements
┌──────────────────────────────────────────────┐
│ window.rs                                    │
│  TauriMenuHost { app, service: Weak<…> }     │
└──────────────────────────────────────────────┘
```

## 2. 事件与效果

| Event | 触发者 | 关键效果 |
|---|---|---|
| `Prewarm { at }` | `ensure_widget_menu` | `SpawnHidden`、`ScheduleIdle` |
| `Open { request, at }` | `open_widget_menu` | `SpawnHidden` 或 `Deliver`；新 `seq` |
| `Ready` | `widget_menu_ready` | 返回当前请求；`ScheduleIdle` |
| `Place { seq, rect }` | `place_widget_menu` | `Present`（`seq` 不匹配则丢弃） |
| `Dismiss` | `close_widget_menu`、失焦 | `Conceal`；清请求 |
| `Action(action)` | `widget_menu_action` | `Forward` + `Conceal`（`seq` 不匹配则丢弃） |
| `Focus(bool)` | 菜单窗焦点事件 | 失焦关闭需先拿到过焦点 |
| `IdleElapsed { generation }` | 闲置线程 | 过期或可见时不回收 |
| `Recycle` | 收起 / 挂件销毁 | `Dispose`；清请求 |

## 3. 端口结论表

| 端口 | 使用方 | 实现方 | 接口所在层 | 实现所在层 | 可替换 | 结论 |
|---|---|---|---|---|---|---|
| `MenuHost` | `MenuService` | `TauriMenuHost` | use cases | drivers | 是（单测用效果序列，不需要实现） | 通过 |

三条代表性链路：

1. **单实现链**：`MenuService::open` → `MenuHost::spawn_hidden` → `WebviewWindowBuilder`。
   使用方只依赖 trait，`tauri` 只出现在 `window.rs`。
2. **回调链**：闲置线程 → `MenuService::on_idle_elapsed` → `session::apply(IdleElapsed)`。
   线程属于适配器，决策属于实体，`generation` 跨线程传递。
3. **跨进程链**：`MenuHost::deliver` → `emit widget-menu:open` → 菜单窗口。
   `seq` 是唯一的准入凭证，跨进程也不会丢新鲜度。

## 4. 检查项

- [x] 每条链三者齐全：使用方、接口、实现方。
- [x] 所有箭头指向接口或更内层；没有「使用方 → 实现方」的直连。
- [x] 接口所在层严格深于实现层。
- [x] 没有假端口：端口方法里不出现 `tauri` 类型，单测不依赖端口实现。
