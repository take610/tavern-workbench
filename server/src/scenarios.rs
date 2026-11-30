//! Saved test setups ("scenarios"): one JSON file each in the scenario folder.
//!
//! A scenario holds the seed, the rules config and the journal of operations that built
//! it, plus a name, a description, a kind (`tavern` or `combat`) and the seat to view.

use std::path::{Path as FsPath, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::extract::{Path, State};
use serde_json::{Value, json};

use crate::{ApiError, ApiResult, Shared, bad, not_found};

fn file_of(dir: &FsPath, name: &str) -> Result<PathBuf, ApiError> {
    let ok = !name.is_empty()
        && name.chars().count() <= 100
        && !name.starts_with('.')
        && !name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control());
    if !ok {
        return Err(bad(format!("bad scenario name {name:?}")));
    }
    Ok(dir.join(format!("{name}.json")))
}

pub fn read(dir: &FsPath, name: &str) -> Result<Value, ApiError> {
    let path = file_of(dir, name)?;
    let text = std::fs::read_to_string(&path).map_err(|_| not_found(format!("no scenario {name}")))?;
    let mut v: Value = serde_json::from_str(&text).map_err(|e| bad(format!("{}: {e}", path.display())))?;
    v["name"] = json!(name);
    Ok(v)
}

pub async fn list(State(st): State<Shared>) -> ApiResult {
    let mut out = Vec::new();
    let entries = std::fs::read_dir(&st.scenario_dir).map_err(|e| bad(e.to_string()))?;
    for e in entries.flatten() {
        let path = e.path();
        if path.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if let Ok(v) = read(&st.scenario_dir, name) {
            out.push(json!({
                "name": name,
                "description": v["description"],
                "kind": v["kind"],
                "seat": v["seat"],
                "steps": v["journal"].as_array().map_or(0, |j| j.len()),
                "saved_at": v["saved_at"],
                "engine_version": v["engine_version"],
            }));
        }
    }
    out.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(Json(Value::Array(out)))
}

pub async fn get_one(State(st): State<Shared>, Path(name): Path<String>) -> ApiResult {
    read(&st.scenario_dir, &name).map(Json)
}

pub async fn save(State(st): State<Shared>, Path(name): Path<String>, Json(mut body): Json<Value>) -> ApiResult {
    let path = file_of(&st.scenario_dir, &name)?;
    if !body.is_object() || !body["journal"].is_array() {
        return Err(bad("a scenario needs a journal array"));
    }
    if let Some(o) = body.as_object_mut() {
        o.remove("name");
        o.insert(
            "saved_at".into(),
            json!(SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())),
        );
        o.insert("engine_version".into(), json!(taverngym::VERSION));
        o.insert("game_version".into(), json!(taverngym::GAME_VERSION));
    }
    let text = serde_json::to_string_pretty(&body).map_err(|e| bad(e.to_string()))?;
    std::fs::write(&path, text + "\n").map_err(|e| bad(e.to_string()))?;
    Ok(Json(json!({"ok": true, "name": name})))
}

pub async fn delete(State(st): State<Shared>, Path(name): Path<String>) -> ApiResult {
    let path = file_of(&st.scenario_dir, &name)?;
    std::fs::remove_file(&path).map_err(|_| not_found(format!("no scenario {name}")))?;
    Ok(Json(json!({"ok": true})))
}
