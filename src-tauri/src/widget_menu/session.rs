use serde::{Deserialize, Serialize};

/// 物理像素坐标；端口签名不出现 tauri 类型。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    pub menu: String,
    pub copy: String,
    pub status: String,
    pub done: String,
    pub missed: String,
    pub skipped: String,
    pub unskip: String,
    pub clear: String,
    pub close: String,
}

/// 挂件发起的打开请求；`seq` 由 Rust 分配，所以入参里没有。
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRequest {
    pub kind: String,
    pub id: String,
    pub name: String,
    pub current: Option<String>,
    pub theme: String,
    pub labels: Labels,
    pub anchor: Point,
    pub widget: Rect,
    pub work_area: Rect,
    pub scale_factor: f64,
}

/// 交给菜单窗口的请求数据；`seq` 是本次请求的唯一凭证。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Payload {
    pub seq: u64,
    pub kind: String,
    pub id: String,
    pub name: String,
    pub current: Option<String>,
    pub theme: String,
    pub labels: Labels,
    pub anchor: Point,
    pub widget: Rect,
    pub work_area: Rect,
    pub scale_factor: f64,
}

impl Payload {
    fn from_request(seq: u64, request: OpenRequest) -> Self {
        Self {
            seq,
            kind: request.kind,
            id: request.id,
            name: request.name,
            current: request.current,
            theme: request.theme,
            labels: request.labels,
            anchor: request.anchor,
            widget: request.widget,
            work_area: request.work_area,
            scale_factor: request.scale_factor,
        }
    }
}

/// 菜单回传的动作；`seq` 让 Rust 能丢弃过期菜单的点击。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub seq: u64,
    pub kind: String,
    pub id: String,
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copied: Option<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Presence {
    /// 窗口不存在。
    Gone,
    /// 窗口已创建，页面还没报到。
    Booting,
    /// 页面已报到，隐藏着等请求。
    Alive,
}

#[derive(Debug)]
pub struct Session {
    presence: Presence,
    request: Option<Payload>,
    visible: bool,
    got_focus: bool,
    next_seq: u64,
    idle_generation: u64,
}

impl Default for Session {
    fn default() -> Self {
        Self {
            presence: Presence::Gone,
            request: None,
            visible: false,
            got_focus: false,
            next_seq: 1,
            idle_generation: 0,
        }
    }
}

#[derive(Debug)]
pub enum Event {
    Prewarm {
        at: Option<Point>,
    },
    Open {
        request: OpenRequest,
        at: Option<Point>,
    },
    Ready,
    Place {
        seq: u64,
        rect: Rect,
    },
    Dismiss,
    Action(Action),
    Focus(bool),
    IdleElapsed {
        generation: u64,
    },
    Recycle,
}

#[derive(Debug, PartialEq)]
pub enum Effect {
    SpawnHidden { at: Option<Point> },
    Deliver(Payload),
    Present(Rect),
    Conceal,
    Dispose,
    Forward(Action),
    ScheduleIdle { generation: u64 },
}

#[derive(Debug, Default)]
pub struct Transition {
    pub effects: Vec<Effect>,
    pub reply: Option<Payload>,
}

/// 纯状态转换：不碰窗口、不碰线程，只产出「该做什么」。
pub fn apply(session: &mut Session, event: Event) -> Transition {
    let mut effects = Vec::new();
    let mut reply = None;

    match event {
        Event::Prewarm { at } => {
            if session.presence == Presence::Gone {
                session.presence = Presence::Booting;
                effects.push(Effect::SpawnHidden { at });
            }
            session.arm_idle(&mut effects);
        }
        Event::Open { request, at } => {
            // 已经显示着旧菜单时，新的右键先顶掉它，迟到回调靠 seq 失效。
            if session.visible {
                session.visible = false;
                session.got_focus = false;
                session.request = None;
                effects.push(Effect::Conceal);
            }
            let seq = session.next_seq;
            session.next_seq = session.next_seq.wrapping_add(1);
            let payload = Payload::from_request(seq, request);
            session.request = Some(payload.clone());
            match session.presence {
                Presence::Gone => {
                    session.presence = Presence::Booting;
                    effects.push(Effect::SpawnHidden { at });
                }
                // 页面还没报到：请求先存着，等 Ready 一次性交付。
                Presence::Booting => {}
                Presence::Alive => effects.push(Effect::Deliver(payload)),
            }
            session.arm_idle(&mut effects);
        }
        Event::Ready => {
            // 回收之后迟到的报到：窗口已经不该存在，忽略。
            if session.presence == Presence::Gone {
                return Transition::default();
            }
            session.presence = Presence::Alive;
            // 不消费请求：StrictMode 会跑两遍 effect，幂等才不空白。
            reply = session.request.clone();
            session.arm_idle(&mut effects);
        }
        Event::Place { seq, rect } => {
            if session.presence != Presence::Alive || session.current_seq() != Some(seq) {
                return Transition::default();
            }
            session.visible = true;
            // 真正的焦点事件随后到；没拿到过焦点时失焦不关菜单。
            session.got_focus = false;
            effects.push(Effect::Present(rect));
        }
        Event::Dismiss => {
            if session.presence == Presence::Gone {
                return Transition::default();
            }
            session.close(&mut effects);
            session.arm_idle(&mut effects);
        }
        Event::Action(action) => {
            if !session.visible || session.current_seq() != Some(action.seq) {
                return Transition::default();
            }
            effects.push(Effect::Forward(action));
            session.close(&mut effects);
            session.arm_idle(&mut effects);
        }
        Event::Focus(focused) => {
            if focused {
                if session.visible {
                    session.got_focus = true;
                }
            } else if session.visible && session.got_focus {
                session.close(&mut effects);
                session.arm_idle(&mut effects);
            }
        }
        Event::IdleElapsed { generation } => {
            // 计时器会被每次打开 / 关闭重置；只有最新一代、且菜单没显示时才回收。
            if generation != session.idle_generation
                || session.presence == Presence::Gone
                || session.visible
            {
                return Transition::default();
            }
            session.reset_to_gone();
            effects.push(Effect::Dispose);
        }
        Event::Recycle => {
            if session.presence == Presence::Gone {
                return Transition::default();
            }
            session.reset_to_gone();
            effects.push(Effect::Dispose);
        }
    }

    Transition { effects, reply }
}

impl Session {
    /// 菜单窗口当前是否正显示在桌面上（隐藏预热窗口不算）。
    pub fn is_visible(&self) -> bool {
        self.visible
    }

    fn arm_idle(&mut self, effects: &mut Vec<Effect>) {
        self.idle_generation = self.idle_generation.wrapping_add(1);
        if self.presence != Presence::Gone {
            effects.push(Effect::ScheduleIdle {
                generation: self.idle_generation,
            });
        }
    }

    fn current_seq(&self) -> Option<u64> {
        self.request.as_ref().map(|payload| payload.seq)
    }

    fn close(&mut self, effects: &mut Vec<Effect>) {
        if self.visible {
            self.visible = false;
            effects.push(Effect::Conceal);
        }
        self.got_focus = false;
        self.request = None;
    }

    fn reset_to_gone(&mut self) {
        self.presence = Presence::Gone;
        self.visible = false;
        self.got_focus = false;
        self.request = None;
        self.idle_generation = self.idle_generation.wrapping_add(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn labels() -> Labels {
        Labels {
            menu: "任务操作".into(),
            copy: "复制名字".into(),
            status: "今日状态".into(),
            done: "已完成".into(),
            missed: "未完成".into(),
            skipped: "今天不做".into(),
            unskip: "取消".into(),
            clear: "清除".into(),
            close: "关闭菜单".into(),
        }
    }

    fn request(name: &str) -> OpenRequest {
        OpenRequest {
            kind: "task".into(),
            id: "t1".into(),
            name: name.into(),
            current: None,
            theme: "light".into(),
            labels: labels(),
            anchor: Point {
                x: 1700.0,
                y: 400.0,
            },
            widget: Rect {
                x: 1600.0,
                y: 300.0,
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

    fn menu_rect() -> Rect {
        Rect {
            x: 1400.0,
            y: 380.0,
            width: 220.0,
            height: 244.0,
        }
    }

    fn action(seq: u64) -> Action {
        Action {
            seq,
            kind: "task".into(),
            id: "t1".into(),
            action: "status".into(),
            status: Some("missed".into()),
            copied: None,
        }
    }

    fn ready_session() -> Session {
        let mut session = Session::default();
        apply(&mut session, Event::Prewarm { at: None });
        apply(&mut session, Event::Ready);
        session
    }

    #[test]
    fn prewarm_spawns_a_hidden_window_without_a_request() {
        let mut session = Session::default();
        let warm = apply(&mut session, Event::Prewarm { at: None });

        assert_eq!(
            warm.effects,
            vec![
                Effect::SpawnHidden { at: None },
                Effect::ScheduleIdle { generation: 1 }
            ]
        );
        assert!(warm.reply.is_none());

        let ready = apply(&mut session, Event::Ready);
        assert!(ready.reply.is_none());
        assert!(!ready
            .effects
            .iter()
            .any(|effect| matches!(effect, Effect::Deliver(_))));
    }

    #[test]
    fn a_cold_open_delivers_through_ready_then_places() {
        let mut session = Session::default();
        let opened = apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        assert_eq!(opened.effects.first(), Some(&Effect::SpawnHidden { at: None }));

        let seq = session.request.as_ref().expect("request stored").seq;
        let ready = apply(&mut session, Event::Ready);
        assert_eq!(ready.reply.as_ref().map(|payload| payload.seq), Some(seq));

        let placed = apply(
            &mut session,
            Event::Place {
                seq,
                rect: menu_rect(),
            },
        );
        assert_eq!(placed.effects, vec![Effect::Present(menu_rect())]);
        assert!(session.visible);
    }

    #[test]
    fn a_warm_open_delivers_without_spawning() {
        let mut session = ready_session();
        let opened = apply(
            &mut session,
            Event::Open {
                request: request("开会"),
                at: None,
            },
        );

        assert!(opened
            .effects
            .iter()
            .any(|effect| matches!(effect, Effect::Deliver(payload) if payload.name == "开会")));
        assert!(!opened
            .effects
            .iter()
            .any(|effect| matches!(effect, Effect::SpawnHidden { .. })));
    }

    #[test]
    fn a_rebuilt_window_cannot_replay_a_dismissed_request() {
        let mut session = Session::default();
        apply(&mut session, Event::Prewarm { at: None });
        apply(&mut session, Event::Ready);

        apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        let seq = session.request.as_ref().expect("request stored").seq;
        apply(
            &mut session,
            Event::Place {
                seq,
                rect: menu_rect(),
            },
        );

        apply(&mut session, Event::Dismiss);
        apply(&mut session, Event::Recycle);
        apply(&mut session, Event::Prewarm { at: None });

        let ready = apply(&mut session, Event::Ready);
        assert!(ready.reply.is_none());
        assert!(ready
            .effects
            .iter()
            .all(|effect| !matches!(effect, Effect::Deliver(_))));
    }

    #[test]
    fn only_the_latest_request_can_be_placed() {
        let mut session = ready_session();
        apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        let old = session.request.as_ref().expect("request stored").seq;

        apply(
            &mut session,
            Event::Open {
                request: request("开会"),
                at: None,
            },
        );
        let new = session.request.as_ref().expect("request stored").seq;
        assert!(new > old);

        let stale = apply(
            &mut session,
            Event::Place {
                seq: old,
                rect: menu_rect(),
            },
        );
        assert!(stale.effects.is_empty());
        assert!(!session.visible);

        let fresh = apply(
            &mut session,
            Event::Place {
                seq: new,
                rect: menu_rect(),
            },
        );
        assert_eq!(fresh.effects, vec![Effect::Present(menu_rect())]);
    }

    #[test]
    fn stale_actions_are_dropped_and_current_actions_close_the_menu() {
        let mut session = ready_session();
        apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        let seq = session.request.as_ref().expect("request stored").seq;
        apply(
            &mut session,
            Event::Place {
                seq,
                rect: menu_rect(),
            },
        );

        let stale = apply(&mut session, Event::Action(action(seq + 99)));
        assert!(stale.effects.is_empty());
        assert!(session.visible);

        let current = apply(&mut session, Event::Action(action(seq)));
        assert_eq!(
            current.effects.first(),
            Some(&Effect::Forward(action(seq)))
        );
        assert!(current.effects.contains(&Effect::Conceal));
        assert!(!session.visible);
        assert!(session.request.is_none());
    }

    #[test]
    fn ready_is_idempotent_so_a_remounted_window_still_gets_the_request() {
        let mut session = Session::default();
        apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        let seq = session.request.as_ref().expect("request stored").seq;

        let first = apply(&mut session, Event::Ready);
        let second = apply(&mut session, Event::Ready);

        assert_eq!(first.reply.as_ref().map(|payload| payload.seq), Some(seq));
        assert_eq!(second.reply.as_ref().map(|payload| payload.seq), Some(seq));
        // 报到不消费请求，兑现凭证留给 Place。
        assert_eq!(session.request.as_ref().map(|payload| payload.seq), Some(seq));
    }

    #[test]
    fn focus_loss_closes_only_after_the_menu_got_focus() {
        let mut session = ready_session();
        apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        let seq = session.request.as_ref().expect("request stored").seq;
        apply(
            &mut session,
            Event::Place {
                seq,
                rect: menu_rect(),
            },
        );

        assert!(apply(&mut session, Event::Focus(false)).effects.is_empty());
        assert!(session.visible);

        apply(&mut session, Event::Focus(true));
        let closed = apply(&mut session, Event::Focus(false));
        assert!(closed.effects.contains(&Effect::Conceal));
        assert!(!session.visible);
    }

    #[test]
    fn recycle_disposes_and_clears_the_request() {
        let mut session = ready_session();
        apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        let seq = session.request.as_ref().expect("request stored").seq;
        apply(
            &mut session,
            Event::Place {
                seq,
                rect: menu_rect(),
            },
        );

        let recycled = apply(&mut session, Event::Recycle);
        assert_eq!(recycled.effects, vec![Effect::Dispose]);
        assert!(session.request.is_none());

        // 回收之后迟到的一帧不能把窗口再点亮。
        assert!(apply(
            &mut session,
            Event::Place {
                seq,
                rect: menu_rect(),
            },
        )
        .effects
        .is_empty());
        assert!(apply(&mut session, Event::Ready).reply.is_none());
    }

    #[test]
    fn idle_fires_only_for_the_latest_generation_while_hidden() {
        let mut session = ready_session();
        let generation = session.idle_generation;

        assert!(apply(
            &mut session,
            Event::IdleElapsed {
                generation: generation + 1,
            },
        )
        .effects
        .is_empty());

        let fired = apply(&mut session, Event::IdleElapsed { generation });
        assert_eq!(fired.effects, vec![Effect::Dispose]);
        assert_eq!(session.presence, Presence::Gone);
    }

    #[test]
    fn an_open_menu_blocks_idle_recycling() {
        let mut session = ready_session();
        apply(
            &mut session,
            Event::Open {
                request: request("跑步"),
                at: None,
            },
        );
        let seq = session.request.as_ref().expect("request stored").seq;
        apply(
            &mut session,
            Event::Place {
                seq,
                rect: menu_rect(),
            },
        );

        let generation = session.idle_generation;
        let fired = apply(
            &mut session,
            Event::IdleElapsed { generation },
        );
        assert!(fired.effects.is_empty());
        assert!(session.visible);
    }
}
