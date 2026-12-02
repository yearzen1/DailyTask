# 挂件右键菜单 · 依赖关系

> 类型：参考
> 状态：已实现
> 适用版本：未发布
> 相关：03-calls.md、05-classes.md

## 1. 依赖规则

```text
lib.rs（组合根）
  ├─► widget_menu::mod（用例 + 端口）
  │      └─► widget_menu::session（实体）
  └─► widget_menu::window（适配器）
         ├─► widget_menu::mod（实现端口）
         └─► tauri
```

- 全部源码依赖指向内层：`session` 不知道 `mod`，`mod` 不知道 `window`。
- 端口由内层（`mod.rs`）定义，实现放在最外圈（`window.rs`），组合根在 `lib.rs` 完成装配。
- 跨切片依赖只有 `lib.rs → widget_menu`，没有反向依赖。
- 端口签名不出现外层类型：几何用自己的 `Point` / `Rect`，不出现 `PhysicalPosition` / `WebviewWindow`。

## 2. 端口清单

| 端口 | 方法 | 使用方 | 实现方 |
|---|---|---|---|
| `MenuHost` | `widget_anchor` | `MenuService` | `TauriMenuHost` |
| `MenuHost` | `spawn_hidden` | `MenuService` | `TauriMenuHost` |
| `MenuHost` | `present` | `MenuService` | `TauriMenuHost` |
| `MenuHost` | `conceal` | `MenuService` | `TauriMenuHost` |
| `MenuHost` | `dispose` | `MenuService` | `TauriMenuHost` |
| `MenuHost` | `deliver` | `MenuService` | `TauriMenuHost` |
| `MenuHost` | `forward` | `MenuService` | `TauriMenuHost` |
| `MenuHost` | `schedule_idle` | `MenuService` | `TauriMenuHost` |

只有一个实现（Tauri），但单测用效果序列替代 mock，不需要伪造窗口，所以端口没有变成假端口。

## 3. 状态不变量

以下三条由 `session.rs` 的转换保证，并由单测锁定：

1. `visible == true` 时，`request` 必然存在。
2. `request` 存在时，窗口必然不是 `Gone`。
3. 关闭（Dismiss）或回收（Recycle）之后，`request` 必然为空；这是「重建窗口不重放历史菜单」的根防线。

## 4. 架构约束测试

Rust 侧没有 ArchUnit，沿用仓库已有的「读源码断言」方式，落在
`src/windows/widget/windowConfig.test.ts`：

| 约束 | 断言 |
|---|---|
| 实体不依赖框架 | `src-tauri/src/widget_menu/session.rs` 不包含 `tauri` |
| 只有适配器能建窗 | 全仓库 Rust 源码里 `WebviewWindowBuilder::new` 只出现在 `lib.rs`（主窗）与 `window.rs`（菜单窗） |
| 菜单窗命令不再直接操作窗口 | `lib.rs` 不再出现 `fn create_widget_menu_window`、`fn read_widget_menu` |
| 端口不泄漏外层类型 | `mod.rs` 的 `MenuHost` trait 签名不出现 `PhysicalPosition` / `WebviewWindow` |

## 5. 验证方式

```bash
cd src-tauri && cargo test --lib widget_menu
npm run test -- src/windows/widget
npm run typecheck
npm run lint
npm run docs:check
```

「删掉框架仍能编译」的等价验证：`session.rs` 只依赖 `std` + `serde`，`cargo test` 在无窗口环境下即可运行。
