//! Pick probabilities from a model trained on replays (FreshTavern `taverngym.pick`).
//!
//! `python -m taverngym.pick export` writes the model as JSON: every card's embedding and the
//! weights of a few small layers. Given the seat's observation (the engine's own encoding, the
//! same one the model was trained on), it scores each card in the Tavern:
//!
//! ```text
//! b = phi(e) for the warband cards, h_ = phi(e) for the hand cards
//! h = ctx([mean(b), max(b), mean(h_), glob])       pools over no card are zero
//! score_i = item(e_i) . h + pop(e_i);  P = softmax(score / temperature) over buyable slots
//! ```
//!
//! P is "which card a human would buy, if they buy one now", not the chance of buying at all.

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;

use serde::Deserialize;
use serde_json::{Value, json};
use taverngym::Game;
use taverngym::actions::{A_BUY, N_BOARD, N_HAND, N_POWERS, N_SHOP};
use taverngym::cards::db;
use taverngym::obs::{GLOBAL_F, N_QUESTS, N_SECRETS, observe};
use taverngym::types::Races;

#[derive(Deserialize)]
struct Lin {
    w: Vec<Vec<f32>>,
    b: Vec<f32>,
}

impl Lin {
    fn apply(&self, x: &[f32]) -> Vec<f32> {
        self.w
            .iter()
            .zip(&self.b)
            .map(|(row, b)| row.iter().zip(x).map(|(w, v)| w * v).sum::<f32>() + b)
            .collect()
    }
}

fn relu(mut x: Vec<f32>) -> Vec<f32> {
    x.iter_mut().for_each(|v| *v = v.max(0.0));
    x
}

#[derive(Deserialize)]
struct Layers {
    phi: Lin,
    ctx: Vec<Lin>,
    item: Lin,
    pop: Lin,
}

#[derive(Deserialize)]
struct Doc {
    format: String,
    variant: String,
    dim: usize,
    hidden: usize,
    glob: Vec<String>,
    temperature: f32,
    layers: Layers,
    embeddings: HashMap<String, Vec<f32>>,
    #[serde(default)]
    meta: Value,
}

pub struct PickModel {
    doc: Doc,
    /// Embedding by card index (`CardId::idx`); None for a card the model does not know.
    emb: Vec<Option<Vec<f32>>>,
    path: String,
    unknown_cards: usize,
}

static MODEL: OnceLock<Option<PickModel>> = OnceLock::new();

/// Load the model once at startup (None: no pick probabilities).
pub fn init(model: Option<PickModel>) {
    let _ = MODEL.set(model);
}

pub fn model() -> Option<&'static PickModel> {
    MODEL.get().and_then(|m| m.as_ref())
}

/// The observation's card slots and global features the model reads.
const BOARD0: usize = 1 + N_POWERS + 2 + 3 * N_QUESTS + N_SECRETS;
const HAND0: usize = BOARD0 + N_BOARD;
const SHOP0: usize = HAND0 + N_HAND;
const F_TURN: usize = 0;
const F_HEALTH: usize = 5;
const F_GOLD: usize = 7;
const F_TIER: usize = 10;
const F_LOBBY: usize = GLOBAL_F - Races::COUNT;
const GLOB_LEN: usize = 3 + 6 + Races::COUNT;

impl PickModel {
    pub fn load(path: &Path) -> Result<PickModel, String> {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let doc: Doc =
            serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
        if doc.format != "taverngym-pick-v1" {
            return Err(format!(
                "{}: unknown format {:?}",
                path.display(),
                doc.format
            ));
        }
        if doc.glob.len() != GLOB_LEN {
            return Err(format!(
                "{}: the model reads {} global features, this engine gives {GLOB_LEN}",
                path.display(),
                doc.glob.len()
            ));
        }
        let l = &doc.layers;
        let shapes_ok = l.phi.w.iter().all(|r| r.len() == doc.dim)
            && l.phi.b.len() == doc.hidden
            && l.ctx.len() == 2
            && l.ctx[0]
                .w
                .iter()
                .all(|r| r.len() == 3 * doc.hidden + GLOB_LEN)
            && l.ctx[1].b.len() == doc.hidden
            && l.item.b.len() == doc.hidden
            && l.pop.b.len() == 1;
        if !shapes_ok {
            return Err(format!("{}: layer shapes do not match", path.display()));
        }
        let mut unknown = 0;
        let emb: Vec<Option<Vec<f32>>> = db()
            .iter()
            .map(|c| {
                let e = doc
                    .embeddings
                    .get(&c.id)
                    .filter(|e| e.len() == doc.dim)
                    .cloned();
                if e.is_none() {
                    unknown += 1;
                }
                e
            })
            .collect();
        Ok(PickModel {
            doc,
            emb,
            path: path.display().to_string(),
            unknown_cards: unknown,
        })
    }

    pub fn info(&self) -> Value {
        json!({
            "path": self.path,
            "variant": self.doc.variant,
            "temperature": self.doc.temperature,
            "unknown_cards": self.unknown_cards,
            "meta": self.doc.meta,
        })
    }

    /// The embedding for an observation card index (CardId + 1; 0 = empty).
    fn e(&self, idx: i32) -> Option<&[f32]> {
        if idx <= 0 {
            return None;
        }
        self.emb.get(idx as usize - 1)?.as_deref()
    }

    /// phi(e) of the cards in `slots` that are present.
    fn phis(&self, cards: &[i32]) -> Vec<Vec<f32>> {
        let zero = vec![0.0; self.doc.dim];
        cards
            .iter()
            .filter(|&&c| c > 0)
            .map(|&c| relu(self.doc.layers.phi.apply(self.e(c).unwrap_or(&zero))))
            .collect()
    }

    /// P(buy slot i | this Tavern) for seat `p`: one entry per Tavern slot (None: nothing there
    /// or it cannot be bought now). None when no Tavern card can be bought.
    pub fn shop_probs(&self, g: &Game, p: usize) -> Option<Vec<Option<f64>>> {
        let mask = g.legal_mask(p);
        if !(0..N_SHOP).any(|i| mask[A_BUY + i]) {
            return None;
        }
        let obs = observe(g, p);
        let (f, c) = (&obs.floats, &obs.cards);
        let hid = self.doc.hidden;
        let board = self.phis(&c[BOARD0..HAND0]);
        let hand = self.phis(&c[HAND0..SHOP0]);
        let mean = |xs: &[Vec<f32>]| -> Vec<f32> {
            let mut m = vec![0.0; hid];
            for x in xs {
                m.iter_mut()
                    .zip(x)
                    .for_each(|(a, b)| *a += b / xs.len() as f32);
            }
            m
        };
        let max = |xs: &[Vec<f32>]| -> Vec<f32> {
            if xs.is_empty() {
                return vec![0.0; hid];
            }
            (0..hid)
                .map(|k| xs.iter().map(|x| x[k]).fold(f32::MIN, f32::max))
                .collect()
        };
        let tier = ((f[F_TIER] * 6.0).round() as i32).clamp(1, 6) as usize;
        let mut ctx_in = Vec::with_capacity(3 * hid + GLOB_LEN);
        ctx_in.extend(mean(&board));
        ctx_in.extend(max(&board));
        ctx_in.extend(mean(&hand));
        ctx_in.extend([f[F_TURN], f[F_HEALTH], f[F_GOLD]]);
        ctx_in.extend((1..=6).map(|t| if t == tier { 1.0 } else { 0.0 }));
        ctx_in.extend(&f[F_LOBBY..F_LOBBY + Races::COUNT]);
        let l = &self.doc.layers;
        let h = l.ctx[1].apply(&relu(l.ctx[0].apply(&ctx_in)));
        let zero = vec![0.0; self.doc.dim];
        let scores: Vec<Option<f64>> = (0..N_SHOP)
            .map(|i| {
                let card = c[SHOP0 + i];
                if card <= 0 || !mask[A_BUY + i] {
                    return None;
                }
                let e = self.e(card).unwrap_or(&zero);
                let s: f32 = l
                    .item
                    .apply(e)
                    .iter()
                    .zip(&h)
                    .map(|(a, b)| a * b)
                    .sum::<f32>()
                    + l.pop.apply(e)[0];
                Some((s / self.doc.temperature) as f64)
            })
            .collect();
        let top = scores.iter().flatten().fold(f64::MIN, |a, &b| a.max(b));
        let z: f64 = scores.iter().flatten().map(|s| (s - top).exp()).sum();
        Some(
            scores
                .iter()
                .map(|s| s.map(|s| (s - top).exp() / z))
                .collect(),
        )
    }
}

/// What the GUI shows for seat `p`: `{probs, model}`, or null without a model.
pub fn for_seat(g: &Game, p: usize) -> Value {
    match model() {
        None => Value::Null,
        Some(m) => json!({ "probs": m.shop_probs(g, p), "model": m.info() }),
    }
}
