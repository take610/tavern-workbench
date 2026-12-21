//! Sessions and the operations the GUI sends. Every state-changing operation is kept in
//! the session's journal, which is what a saved scenario stores and what undo replays.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use taverngym::actions::{A_CHOOSE, A_END, Action, N_ACTIONS};
use taverngym::debug::{self, DebugCmd};
use taverngym::engine::Phase;
use taverngym::{Game, RulesConfig, bot};

/// How many log lines a view carries (the newest ones).
const LOG_TAIL: usize = 400;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Op {
    /// Finish hero selection for every seat (first offer; `hero` forces `seat`'s hero) and
    /// lift the per-turn action cap from `seat`.
    QuickStart {
        seat: usize,
        #[serde(default)]
        hero: Option<String>,
    },
    /// An engine debug command (`taverngym::debug::DebugCmd`), e.g. `{"cmd":"add_minion",...}`.
    Debug { cmd: Value },
    /// A flat action index for seat `p`.
    Step { p: usize, action: usize },
    /// The scripted bot plays seat `p` until it no longer needs to act.
    Bot { p: usize },
    /// Bots finish every other seat, then `p` ends its turn (combat follows).
    EndTurnAll { p: usize },
}

impl Op {
    /// Operations that read the game but never change it are not journaled.
    fn is_read_only(&self) -> bool {
        matches!(self, Op::Debug { cmd } if cmd["cmd"] == "combat_preview")
    }
}

pub struct Session {
    pub seed: u64,
    pub config: Option<Value>,
    pub game: Game,
    pub journal: Vec<Op>,
}

fn make_game(seed: u64, config: &Option<Value>) -> Result<Game, String> {
    let mut cfg = match config {
        None => RulesConfig::default(),
        Some(v) => RulesConfig::from_json(&v.to_string())?,
    };
    // The GUI needs the event log and the combat replays.
    cfg.record_log = true;
    Ok(Game::new(seed, cfg))
}

fn apply(g: &mut Game, op: &Op) -> Result<Value, String> {
    let np = g.players.len();
    let seat = |p: usize| {
        if p < np {
            Ok(())
        } else {
            Err(format!("seat {p} out of range (0..{np})"))
        }
    };
    match op {
        Op::QuickStart { seat: s, hero } => {
            seat(*s)?;
            if g.phase != Phase::HeroSelect {
                return Err("quick start is only for hero selection".into());
            }
            if let Some(h) = hero.as_deref().filter(|h| !h.is_empty()) {
                let cmd = json!({"cmd": "offer_hero", "p": s, "hero": h});
                run_debug(g, &cmd)?;
            }
            let mut guard = 0;
            while g.phase == Phase::HeroSelect && guard < 1000 {
                guard += 1;
                let Some(p) = (0..np).find(|&p| g.needs_action(p)) else {
                    break;
                };
                g.apply_index(p, A_CHOOSE).map_err(|e| format!("seat {p}: {e}"))?;
            }
            run_debug(g, &json!({"cmd": "action_cap", "p": s, "on": false}))?;
            Ok(json!({"ok": true}))
        }
        Op::Debug { cmd } => run_debug(g, cmd),
        Op::Step { p, action } => {
            seat(*p)?;
            g.apply_index(*p, *action)
                .map_err(|e| format!("{}: {e}", action_name(*action)))?;
            Ok(json!({"ok": true}))
        }
        Op::Bot { p } => {
            seat(*p)?;
            bot::play_turn(g, *p);
            Ok(json!({"ok": true}))
        }
        Op::EndTurnAll { p } => {
            seat(*p)?;
            let turn = g.turn;
            for q in (0..np).filter(|&q| q != *p) {
                let mut guard = 0;
                while g.turn == turn && g.needs_action(q) && guard < 20 {
                    guard += 1;
                    if !bot::play_turn(g, q) {
                        break;
                    }
                }
            }
            if g.turn == turn && g.needs_action(*p) {
                if !g.players[*p].pending.is_empty() {
                    return Err("seat has a pending choice; resolve it before ending the turn".into());
                }
                g.apply_index(*p, A_END).map_err(|e| format!("end turn: {e}"))?;
            }
            Ok(json!({"ok": true, "turn_before": turn, "turn_after": g.turn}))
        }
    }
}

fn run_debug(g: &mut Game, cmd: &Value) -> Result<Value, String> {
    let c: DebugCmd = serde_json::from_value(cmd.clone()).map_err(|e| format!("bad command: {e}"))?;
    debug::run_debug(g, c)
}

pub fn action_name(a: usize) -> String {
    Action::decode(a).map_or_else(|| format!("#{a}"), |x| format!("{x:?}"))
}

impl Session {
    /// A new game, with `journal` applied in order.
    pub fn replay(seed: u64, config: Option<Value>, journal: &[Op]) -> Result<Session, String> {
        let mut s = Session {
            seed,
            game: make_game(seed, &config)?,
            config,
            journal: Vec::new(),
        };
        s.extend(journal)?;
        Ok(s)
    }

    /// Apply `ops` in order. Unlike `run`, a failing op is not rolled back (no copy of the
    /// game per op, which a long journal such as an agent trace would pay for): the caller
    /// drops the session on an error.
    pub fn extend(&mut self, ops: &[Op]) -> Result<(), String> {
        for op in ops {
            apply(&mut self.game, op).map_err(|e| format!("step {} ({op:?}): {e}", self.journal.len() + 1))?;
            if !op.is_read_only() {
                self.journal.push(op.clone());
            }
        }
        Ok(())
    }

    pub fn check_seat(&self, p: usize) -> Result<(), String> {
        let n = self.game.players.len();
        if p < n {
            Ok(())
        } else {
            Err(format!("seat {p} out of range (0..{n})"))
        }
    }

    /// Apply `op`; on an error the game is left as it was.
    pub fn run(&mut self, op: Op) -> Result<Value, String> {
        let before = self.game.clone();
        match apply(&mut self.game, &op) {
            Ok(v) => {
                if !op.is_read_only() {
                    self.journal.push(op);
                }
                Ok(v)
            }
            Err(e) => {
                self.game = before;
                Err(e)
            }
        }
    }

    /// Drop the last journaled operation by replaying the rest from the seed.
    pub fn undo(&mut self) -> Result<(), String> {
        if self.journal.is_empty() {
            return Err("nothing to undo".into());
        }
        let mut ops = std::mem::take(&mut self.journal);
        ops.pop();
        *self = Session::replay(self.seed, self.config.take(), &ops)?;
        Ok(())
    }

    /// What a scenario stores.
    pub fn recipe(&self) -> Value {
        json!({
            "seed": self.seed,
            "config": self.config,
            "journal": self.journal,
            "engine_version": taverngym::VERSION,
            "game_version": taverngym::GAME_VERSION,
        })
    }

    /// Everything the GUI shows for seat `p`.
    pub fn bundle(&self, id: u64, p: usize) -> Value {
        let g = &self.game;
        let mask = g.legal_mask(p);
        let legal: Vec<Value> = (0..N_ACTIONS)
            .filter(|&a| mask[a])
            .map(|a| json!({"a": a, "name": action_name(a)}))
            .collect();
        let seats: Vec<Value> = g
            .players
            .iter()
            .enumerate()
            .map(|(i, pl)| {
                json!({
                    "id": i,
                    "hero": pl.hero.map(|h| taverngym::cards::db().get(h).name.clone()),
                    "health": pl.health,
                    "armor": pl.armor,
                    "tier": pl.tier,
                    "alive": pl.alive,
                    "placement": pl.placement,
                    "ended_turn": pl.ended_turn,
                    "needs_action": g.needs_action(i),
                    "board_size": pl.board.len(),
                })
            })
            .collect();
        let start = g.log.len().saturating_sub(LOG_TAIL);
        json!({
            "id": id,
            "seat": p,
            "view": debug::view(g, p),
            "legal": legal,
            "pick": crate::pick::for_seat(g, p),
            "seats": seats,
            "log": &g.log[start..],
            "log_total": g.log.len(),
            "journal": self.journal,
            "seed": self.seed,
            "config": self.config,
        })
    }
}
