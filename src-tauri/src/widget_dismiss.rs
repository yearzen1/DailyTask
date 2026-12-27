//! 挂件外点击自动收起：Windows 侧全局监听鼠标按下，命中挂件或右键菜单矩形之外的点击时通知挂件。

#[cfg(target_os = "windows")]
use std::{sync::Arc, thread, time::Duration};

#[cfg(target_os = "windows")]
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "windows")]
use crate::widget_menu::{MenuService, WIDGET_MENU_WINDOW};
#[cfg(target_os = "windows")]
use crate::WIDGET_WINDOW;

pub const WIDGET_AUTO_COLLAPSE_EVENT: &str = "widget:auto-collapse";

/// 物理像素矩形，坐标系与 `outer_position` / `GetCursorPos` 一致。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ClickRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// 点是否落在矩形内：左上闭、右下开，避免相邻窗口共享边界时双重命中。
pub fn point_in_rect(rect: ClickRect, x: i32, y: i32) -> bool {
    let right = i64::from(rect.x) + i64::from(rect.width);
    let bottom = i64::from(rect.y) + i64::from(rect.height);
    let px = i64::from(x);
    let py = i64::from(y);
    px >= i64::from(rect.x) && px < right && py >= i64::from(rect.y) && py < bottom
}

/// 点击既不落在挂件窗口内，也不落在可见的右键菜单窗口内，才应自动收起。
pub fn should_collapse(click: (i32, i32), widget: ClickRect, menu: Option<ClickRect>) -> bool {
    let inside_widget = point_in_rect(widget, click.0, click.1);
    let inside_menu = menu.is_some_and(|rect| point_in_rect(rect, click.0, click.1));
    !inside_widget && !inside_menu
}

/// 启动全局鼠标监听线程；非 Windows 平台为空实现。
#[cfg(target_os = "windows")]
pub fn spawn_click_watcher(app: AppHandle) {
    thread::spawn(move || watch_buttons(app));
}

#[cfg(not(target_os = "windows"))]
pub fn spawn_click_watcher(_app: tauri::AppHandle) {}

#[cfg(target_os = "windows")]
fn watch_buttons(app: AppHandle) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
    };

    const KEYS: [i32; 3] = [VK_LBUTTON as i32, VK_RBUTTON as i32, VK_MBUTTON as i32];
    let mut was_down = [false; 3];

    loop {
        let mut just_pressed = false;
        for (index, key) in KEYS.iter().enumerate() {
            let down = unsafe { (GetAsyncKeyState(*key) as u16 & 0x8000) != 0 };
            if down && !was_down[index] {
                just_pressed = true;
            }
            was_down[index] = down;
        }
        if just_pressed {
            if let Some((x, y)) = cursor_position() {
                handle_click(&app, x, y);
            }
        }
        thread::sleep(Duration::from_millis(15));
    }
}

#[cfg(target_os = "windows")]
fn cursor_position() -> Option<(i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut point = POINT { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&mut point) };
    (ok != 0).then_some((point.x, point.y))
}

#[cfg(target_os = "windows")]
fn handle_click(app: &AppHandle, x: i32, y: i32) {
    let Some(widget) = app.get_webview_window(WIDGET_WINDOW) else {
        return;
    };
    if !widget.is_visible().unwrap_or(false) {
        return;
    }
    let (Ok(position), Ok(size)) = (widget.outer_position(), widget.outer_size()) else {
        return;
    };
    let widget_rect = ClickRect {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    };

    let menu_showing = app
        .try_state::<Arc<MenuService>>()
        .map(|menu| menu.is_showing())
        .unwrap_or(false);
    let menu_rect = if menu_showing {
        let Some(menu_window) = app.get_webview_window(WIDGET_MENU_WINDOW) else {
            return;
        };
        let (Ok(menu_position), Ok(menu_size)) =
            (menu_window.outer_position(), menu_window.outer_size())
        else {
            // 菜单正显示却拿不到矩形时宁可放过这一次点击，也不要误收起。
            return;
        };
        Some(ClickRect {
            x: menu_position.x,
            y: menu_position.y,
            width: menu_size.width,
            height: menu_size.height,
        })
    } else {
        None
    };

    if !should_collapse((x, y), widget_rect, menu_rect) {
        return;
    }
    if let Err(error) = app.emit_to(WIDGET_WINDOW, WIDGET_AUTO_COLLAPSE_EVENT, ()) {
        eprintln!("[widget] 广播外部点击失败: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> ClickRect {
        ClickRect {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn point_on_widget_bounds_is_inside() {
        let widget = rect(1600, 300, 520, 720);

        assert!(point_in_rect(widget, 1600, 300));
        assert!(point_in_rect(widget, 2119, 1019));
        assert!(!point_in_rect(widget, 1599, 300));
        assert!(!point_in_rect(widget, 1600, 1020));
        assert!(!point_in_rect(widget, 2120, 300));
    }

    #[test]
    fn clicks_inside_widget_or_menu_do_not_collapse() {
        let widget = rect(1600, 300, 520, 720);
        let menu = rect(1350, 320, 240, 480);

        assert!(!should_collapse((1700, 400), widget, Some(menu)));
        assert!(!should_collapse((1400, 400), widget, Some(menu)));
    }

    #[test]
    fn clicks_outside_widget_and_menu_collapse() {
        let widget = rect(1600, 300, 520, 720);
        let menu = rect(1350, 320, 240, 480);

        assert!(should_collapse((100, 100), widget, Some(menu)));
        assert!(should_collapse((1400, 900), widget, Some(menu)));
    }

    #[test]
    fn without_a_visible_menu_only_the_widget_is_exempt() {
        let widget = rect(1600, 300, 520, 720);
        let old_menu_spot = (1400, 400);

        assert!(should_collapse(old_menu_spot, widget, None));
    }
}
