//! Recorded games of an agent ("traces"): one JSON file each in the trace folder, written by
//! FreshTavern's `python -m taverngym.rl trace`. A trace holds the seed, the rules config and
//! the journal of every seat's actions (so any moment of the game can be rebuilt as a
//! session), plus one entry per decision of the agent's seat with its probabilities and value.
//! The server only lists and serves them; the agent tab does the rest.

use std::path::{Path as FsPath, PathBuf};
use std::time::UNIX_EPOCH;

use axum::Json;
use axum::extract::{Path, State};
use serde_json::{Value, json};

use crate::{ApiError, ApiResult, Shared, bad, not_found};

fn file_of(dir: &FsPath, name: &str) -> Result<PathBuf, ApiError> {
    let ok = !name.is_empty()
        && name.chars().count() <= 200
        && !name.starts_with('.')
        && !name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control());
    if !ok {
        return Err(bad(format!("bad trace name {name:?}")));
    }
    Ok(dir.join(format!("{name}.json")))
}

fn read(dir: &FsPath, name: &str) -> Result<Value, ApiError> {
    let path = file_of(dir, name)?;
    let text = std::fs::read_to_string(&path).map_err(|_| not_found(format!("no trace {name}")))?;
    let mut v: Value = serde_json::from_str(&text).map_err(|e| bad(format!("{}: {e}", path.display())))?;
    if v["kind"] != "agent_trace" {
        return Err(bad(format!("{} is not an agent trace", path.display())));
    }
    v["name"] = json!(name);
    Ok(v)
}

/// The traces of the folder, newest first, without their decisions and journals.
pub async fn list(State(st): State<Shared>) -> ApiResult {
    let dir = st.trace_dir.clone();
    let out = tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return out;
        };
        for e in entries.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("json") {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let Ok(v) = read(&dir, name) else {
                continue;
            };
            let modified = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs());
            out.push(json!({
                "name": name,
                "policy": v["policy"],
                "seed": v["seed"],
                "seat": v["seat"],
                "placement": v["placement"],
                "turns": v["turns"],
                "decisions": v["decisions"].as_array().map_or(0, |d| d.len()),
                "game_version": v["game_version"],
                "modified": modified,
            }));
        }
        out.sort_by(|a, b| b["modified"].as_u64().cmp(&a["modified"].as_u64()));
        out
    })
    .await
    .map_err(|e| bad(e.to_string()))?;
    Ok(Json(Value::Array(out)))
}

pub async fn get_one(State(st): State<Shared>, Path(name): Path<String>) -> ApiResult {
    read(&st.trace_dir, &name).map(Json)
}
