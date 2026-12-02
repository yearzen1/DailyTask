use std::sync::{
    mpsc::{self, Receiver, RecvTimeoutError, Sender},
    Arc, OnceLock, Weak,
};
use std::thread;
use std::time::Duration;

use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
    WebviewWindowBuilder,
};

use super::{
    Action, MenuHost, MenuService, Payload, Point, Rect, WIDGET_MENU_ACTION_EVENT,
    WIDGET_MENU_OPEN_EVENT, WIDGET_MENU_WINDOW,
};
use crate::WIDGET_WINDOW;

/// 闲置超过这个时间就销毁菜单窗口，把渲染进程还给系统。
const IDLE_WINDOW: Duration = Duration::from_secs(5 * 60);

/// Tauri 端口实现：只做窗口与事件，不做任何请求决策。
pub struct TauriMenuHost {
    app: AppHandle,
    /// 组合根先建宿主再建服务，报到链路用弱引用避免循环引用。
    service: Arc<OnceLock<Weak<MenuService>>>,
    idle: Sender<u64>,
}

impl TauriMenuHost {
    pub fn new(app: AppHandle) -> Arc<Self> {
        let service = Arc::new(OnceLock::new());
        let (idle, idle_rx) = mpsc::channel();
        spawn_idle_watcher(app.clone(), service.clone(), idle_rx);
        Arc::new(Self {
            app,
            service,
            idle,
        })
    }

    /// 服务建好后回填弱引用，闲置线程才能把唤醒送回状态机。
    pub fn bind(&self, service: &Arc<MenuService>) {
        let _ = self.service.set(Arc::downgrade(service));
    }
}

impl MenuHost for TauriMenuHost {
    fn widget_anchor(&self) -> Option<Point> {
        self.app
            .get_webview_window(WIDGET_WINDOW)
            .and_then(|window| window.outer_position().ok())
            .map(|position| Point {
                x: f64::from(position.x),
                y: f64::from(position.y),
            })
    }

    fn spawn_hidden(&self, at: Option<Point>) -> Result<(), String> {
        // 状态机认为窗口不存在；若有残留先清掉，避免 label 冲突。
        if let Some(window) = self.app.get_webview_window(WIDGET_MENU_WINDOW) {
            let _ = window.destroy();
        }

        let window = WebviewWindowBuilder::new(
            &self.app,
            WIDGET_MENU_WINDOW,
            WebviewUrl::App("index.html?window=widget-menu".into()),
        )
        .title("DailyTask 菜单")
        .inner_size(220.0, 260.0)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|error| {
            eprintln!("[widget-menu] build failed: {error}");
            error.to_string()
        })?;

        // 先落在挂件所在显示器，混合 DPI 时菜单尺寸才不会被拉伸。
        if let Some(at) = at {
            let _ = window.set_position(PhysicalPosition::new(
                round_i32(at.x),
                round_i32(at.y),
            ));
        }

        Ok(())
    }

    fn present(&self, rect: Rect) -> Result<(), String> {
        let window = self
            .app
            .get_webview_window(WIDGET_MENU_WINDOW)
            .ok_or_else(|| "widget menu window missing".to_string())?;
        window
            .set_size(PhysicalSize::new(
                rect.width.max(1.0).round() as u32,
                rect.height.max(1.0).round() as u32,
            ))
            .map_err(|error| error.to_string())?;
        window
            .set_position(PhysicalPosition::new(
                round_i32(rect.x),
                round_i32(rect.y),
            ))
            .map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
        Ok(())
    }

    fn conceal(&self) {
        if let Some(window) = self.app.get_webview_window(WIDGET_MENU_WINDOW) {
            let _ = window.hide();
        }
    }

    fn dispose(&self) {
        if let Some(window) = self.app.get_webview_window(WIDGET_MENU_WINDOW) {
            let _ = window.destroy();
        }
    }

    fn deliver(&self, payload: &Payload) -> Result<(), String> {
        // 窗口可能被外部销毁；缺失时返回错误，让状态机退回 Gone 并在下次右键重建。
        let window = self
            .app
            .get_webview_window(WIDGET_MENU_WINDOW)
            .ok_or_else(|| "widget menu window missing".to_string())?;
        // 挂件可能被拖到另一块屏；隐藏状态下先挪过去，DPI 才和挂件一致。
        if let Some(at) = self.widget_anchor() {
            let _ = window.set_position(PhysicalPosition::new(
                round_i32(at.x),
                round_i32(at.y),
            ));
        }
        self.app
            .emit_to(WIDGET_MENU_WINDOW, WIDGET_MENU_OPEN_EVENT, payload)
            .map_err(|error| error.to_string())
    }

    fn forward(&self, action: &Action) -> Result<(), String> {
        self.app
            .emit_to(WIDGET_WINDOW, WIDGET_MENU_ACTION_EVENT, action)
            .map_err(|error| error.to_string())
    }

    fn schedule_idle(&self, generation: u64) {
        let _ = self.idle.send(generation);
    }
}

fn round_i32(value: f64) -> i32 {
    value.round() as i32
}

/// 单线程计时器：每次 schedule 都把 5 分钟窗口重置一次，
/// 到点把 generation 送回状态机，让状态机决定是否真的回收。
fn spawn_idle_watcher(
    app: AppHandle,
    service: Arc<OnceLock<Weak<MenuService>>>,
    rx: Receiver<u64>,
) {
    thread::spawn(move || loop {
        let Ok(mut generation) = rx.recv() else {
            return;
        };
        loop {
            match rx.recv_timeout(IDLE_WINDOW) {
                Ok(next) => generation = next,
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }

        let Some(service) = service.get().cloned() else {
            continue;
        };
        let _ = app.clone().run_on_main_thread(move || {
            if let Some(service) = service.upgrade() {
                service.on_idle_elapsed(generation);
            }
        });
    });
}
