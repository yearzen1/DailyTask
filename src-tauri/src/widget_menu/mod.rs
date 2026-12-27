pub mod session;
pub mod window;

use std::sync::{Arc, Mutex};

pub use session::{Action, Event, OpenRequest, Payload, Point, Rect};

/// 菜单窗口标签与事件名属于切片契约，组合根从这里取用。
pub const WIDGET_MENU_WINDOW: &str = "widget-menu";
pub const WIDGET_MENU_OPEN_EVENT: &str = "widget-menu:open";
pub const WIDGET_MENU_ACTION_EVENT: &str = "widget:menu-action";

/// 端口：用例只认这些动作，具体窗口实现由组合根装配。
/// 签名里不出现 `tauri` 类型，几何用自己的 `Point` / `Rect`。
pub trait MenuHost: Send + Sync {
    /// 挂件窗口左上角（物理像素），用来把新窗口先放到同一显示器。
    fn widget_anchor(&self) -> Option<Point>;
    fn spawn_hidden(&self, at: Option<Point>) -> Result<(), String>;
    fn present(&self, rect: Rect) -> Result<(), String>;
    fn conceal(&self);
    fn dispose(&self);
    fn deliver(&self, payload: &Payload) -> Result<(), String>;
    fn forward(&self, action: &Action) -> Result<(), String>;
    fn schedule_idle(&self, generation: u64);
}

/// 用例服务：状态机算「该做什么」，这里把效果解释成端口调用。
/// 锁只在纯转换期间持有，端口调用在锁外执行，避免窗口事件重入死锁。
pub struct MenuService {
    session: Mutex<session::Session>,
    host: Arc<dyn MenuHost>,
}

impl MenuService {
    pub fn new(host: Arc<dyn MenuHost>) -> Self {
        Self {
            session: Mutex::new(session::Session::default()),
            host,
        }
    }

    /// 预热：只建隐藏窗口，不产生请求。
    pub fn prewarm(&self) -> Result<(), String> {
        let at = self.host.widget_anchor();
        self.dispatch(Event::Prewarm { at }).map(|_| ())
    }

    /// 新请求；`seq` 由状态机自增。窗口已就绪就直接推送，否则等报到。
    pub fn open(&self, request: OpenRequest) -> Result<(), String> {
        let at = self.host.widget_anchor();
        self.dispatch(Event::Open { request, at }).map(|_| ())
    }

    /// 新窗口报到：幂等返回仍未关闭的请求。
    pub fn ready(&self) -> Result<Option<Payload>, String> {
        self.dispatch(Event::Ready)
    }

    /// `seq` 匹配才定位、显示、聚焦；迟到的一帧在这里丢弃。
    pub fn place(&self, seq: u64, rect: Rect) -> Result<(), String> {
        self.dispatch(Event::Place { seq, rect }).map(|_| ())
    }

    /// 关闭：隐藏 + 清请求，窗口留着复用。
    pub fn dismiss(&self) -> Result<(), String> {
        self.dispatch(Event::Dismiss).map(|_| ())
    }

    /// 菜单动作：只有当前显示中的请求可以回传，随后关闭。
    pub fn action(&self, action: Action) -> Result<(), String> {
        self.dispatch(Event::Action(action)).map(|_| ())
    }

    pub fn focus(&self, focused: bool) {
        if let Err(error) = self.dispatch(Event::Focus(focused)) {
            eprintln!("[widget-menu] 更新焦点失败: {error}");
        }
    }

    /// 菜单是否正显示：外部点击判定要豁免可见菜单窗口，隐藏的预热窗口不算。
    pub fn is_showing(&self) -> bool {
        self.session
            .lock()
            .map(|session| session.is_visible())
            .unwrap_or(false)
    }

    /// 回收：销毁窗口 + 清请求。
    pub fn recycle(&self) -> Result<(), String> {
        self.dispatch(Event::Recycle).map(|_| ())
    }

    /// 闲置计时回调：generation 过期或菜单正显示时会被状态机忽略。
    pub fn on_idle_elapsed(&self, generation: u64) {
        if let Err(error) = self.dispatch(Event::IdleElapsed { generation }) {
            eprintln!("[widget-menu] 闲置回收失败: {error}");
        }
    }

    fn dispatch(&self, event: Event) -> Result<Option<Payload>, String> {
        let transition = {
            let mut session = self
                .session
                .lock()
                .map_err(|_| "widget menu session lock poisoned".to_string())?;
            session::apply(&mut session, event)
        };

        let mut first_error = None;
        let mut lost_window = false;
        for effect in transition.effects {
            let result = match effect {
                session::Effect::SpawnHidden { at } => {
                    let result = self.host.spawn_hidden(at);
                    lost_window = result.is_err();
                    result
                }
                session::Effect::Deliver(payload) => {
                    let result = self.host.deliver(&payload);
                    lost_window = result.is_err();
                    result
                }
                session::Effect::Present(rect) => self.host.present(rect),
                session::Effect::Conceal => {
                    self.host.conceal();
                    Ok(())
                }
                session::Effect::Dispose => {
                    self.host.dispose();
                    Ok(())
                }
                session::Effect::Forward(action) => self.host.forward(&action),
                session::Effect::ScheduleIdle { generation } => {
                    self.host.schedule_idle(generation);
                    Ok(())
                }
            };
            if let Err(error) = result {
                if first_error.is_none() {
                    first_error = Some(error);
                }
            }
        }

        if lost_window {
            // 建窗或投递失败说明窗口实际已经不在：退回 Gone，下次右键重试。
            let _ = self.dispatch(Event::Recycle);
        }

        match first_error {
            Some(error) => Err(error),
            None => Ok(transition.reply),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::session::Labels;
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    #[derive(Default)]
    struct FakeHost {
        fail_spawn: AtomicBool,
        fail_deliver: AtomicBool,
        spawned: AtomicUsize,
        delivered: Mutex<Vec<u64>>,
    }

    impl MenuHost for FakeHost {
        fn widget_anchor(&self) -> Option<Point> {
            None
        }

        fn spawn_hidden(&self, _at: Option<Point>) -> Result<(), String> {
            self.spawned.fetch_add(1, Ordering::SeqCst);
            if self.fail_spawn.load(Ordering::SeqCst) {
                Err("build failed".into())
            } else {
                Ok(())
            }
        }

        fn present(&self, _rect: Rect) -> Result<(), String> {
            Ok(())
        }

        fn conceal(&self) {}

        fn dispose(&self) {}

        fn deliver(&self, payload: &Payload) -> Result<(), String> {
            if self.fail_deliver.load(Ordering::SeqCst) {
                return Err("menu window missing".into());
            }
            self.delivered
                .lock()
                .expect("delivered lock")
                .push(payload.seq);
            Ok(())
        }

        fn forward(&self, _action: &Action) -> Result<(), String> {
            Ok(())
        }

        fn schedule_idle(&self, _generation: u64) {}
    }

    fn request(name: &str) -> OpenRequest {
        OpenRequest {
            kind: "task".into(),
            id: "t1".into(),
            name: name.into(),
            current: None,
            theme: "light".into(),
            labels: Labels {
                menu: "menu".into(),
                copy: "copy".into(),
                status: "status".into(),
                done: "done".into(),
                missed: "missed".into(),
                skipped: "skipped".into(),
                unskip: "unskip".into(),
                clear: "clear".into(),
                close: "close".into(),
            },
            anchor: Point { x: 0.0, y: 0.0 },
            widget: Rect {
                x: 0.0,
                y: 0.0,
                width: 260.0,
                height: 360.0,
            },
            work_area: Rect {
                x: 0.0,
                y: 0.0,
                width: 1920.0,
                height: 1040.0,
            },
            scale_factor: 1.0,
        }
    }

    #[test]
    fn a_failed_spawn_does_not_wedge_the_menu() {
        let host = Arc::new(FakeHost::default());
        host.fail_spawn.store(true, Ordering::SeqCst);
        let service = MenuService::new(host.clone());

        assert!(service.prewarm().is_err());

        // 状态机退回 Gone：下一次右键仍会尝试建窗，而不是卡在 Booting。
        host.fail_spawn.store(false, Ordering::SeqCst);
        service.open(request("跑步")).expect("open retried");
        assert_eq!(host.spawned.load(Ordering::SeqCst), 2);

        let payload = service.ready().expect("ready ok").expect("request kept");
        assert_eq!(payload.name, "跑步");
        assert!(host
            .delivered
            .lock()
            .expect("delivered lock")
            .is_empty());
    }

    #[test]
    fn is_showing_tracks_only_a_presented_menu() {
        let host = Arc::new(FakeHost::default());
        let service = MenuService::new(host);
        service.prewarm().expect("prewarm ok");
        service.ready().expect("ready ok");
        assert!(!service.is_showing());

        service.open(request("跑步")).expect("open ok");
        let seq = service
            .ready()
            .expect("ready ok")
            .expect("request kept")
            .seq;
        assert!(!service.is_showing());

        service
            .place(
                seq,
                Rect {
                    x: 1400.0,
                    y: 380.0,
                    width: 220.0,
                    height: 244.0,
                },
            )
            .expect("place ok");
        assert!(service.is_showing());

        service.dismiss().expect("dismiss ok");
        assert!(!service.is_showing());
    }

    #[test]
    fn a_failed_delivery_falls_back_to_spawning_again() {
        let host = Arc::new(FakeHost::default());
        let service = MenuService::new(host.clone());
        service.prewarm().expect("prewarm ok");
        service.ready().expect("ready ok");
        assert_eq!(host.spawned.load(Ordering::SeqCst), 1);

        // 窗口实际已经没了：热打开投递失败，状态机退回 Gone。
        host.fail_deliver.store(true, Ordering::SeqCst);
        assert!(service.open(request("跑步")).is_err());

        host.fail_deliver.store(false, Ordering::SeqCst);
        service.open(request("开会")).expect("open retried");
        assert_eq!(host.spawned.load(Ordering::SeqCst), 2);
    }
}
