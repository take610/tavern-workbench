//! tavern-workbench: a local web GUI for manually testing the TavernGym engine.
//!
//! The server keeps live game sessions in memory and records every state-changing
//! operation in a journal. A saved scenario is the seed, the rules config and that journal,
//! so it is replayed on load instead of restoring a raw state dump: it keeps working after
//! the engine's card table changes, as long as the cards it uses still exist.

mod ops;
mod pick;
mod scenarios;
mod traces;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use tower_http::services::{ServeDir, ServeFile};

use ops::{Op, Session};

pub struct AppState {
    sessions: Mutex<HashMap<u64, Session>>,
    next_id: AtomicU64,
    scenario_dir: PathBuf,
    trace_dir: PathBuf,
}

type Shared = Arc<AppState>;

/// An error as `{"error": "..."}` with a status code.
pub struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

fn bad(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg.into())
}

fn not_found(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::NOT_FOUND, msg.into())
}

type ApiResult = Result<Json<Value>, ApiError>;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let arg = |name: &str| {
        args.iter()
            .position(|a| a == name)
            .and_then(|i| args.get(i + 1).cloned())
    };
    let port: u16 = arg("--port").and_then(|p| p.parse().ok()).unwrap_or(5170);
    let scenario_dir = PathBuf::from(arg("--scenarios").unwrap_or_else(|| "scenarios".into()));
    let web_dir = PathBuf::from(arg("--web").unwrap_or_else(|| "web/dist".into()));
    let trace_dir = PathBuf::from(arg("--traces").unwrap_or_else(|| "traces".into()));
    // Pick probabilities (FreshTavern `python -m taverngym.pick export`): `--pick-model`, or
    // `pick_model.json` in the working folder when it exists.
    let pick_path = arg("--pick-model")
        .map(PathBuf::from)
        .or_else(|| Some(PathBuf::from("pick_model.json")).filter(|p| p.exists()));
    pick::init(pick_path.and_then(|p| match pick::PickModel::load(&p) {
        Ok(m) => {
            eprintln!("pick model: {}", m.info());
            Some(m)
        }
        Err(e) => {
            eprintln!("pick model not loaded: {e}");
            None
        }
    }));
    std::fs::create_dir_all(&scenario_dir).expect("create the scenario folder");
    std::fs::create_dir_all(&trace_dir).expect("create the trace folder");

    let state = Arc::new(AppState {
        sessions: Mutex::new(HashMap::new()),
        next_id: AtomicU64::new(1),
        scenario_dir,
        trace_dir,
    });

    let api = Router::new()
        .route("/meta", get(meta))
        .route("/catalog", get(catalog))
        .route("/sessions", post(create_session))
        .route("/sessions/{id}", get(get_session).delete(delete_session))
        .route("/sessions/{id}/op", post(run_op))
        .route("/sessions/{id}/ops", post(run_ops))
        .route("/sessions/{id}/undo", post(undo))
        .route("/sessions/{id}/journal", get(journal))
        .route("/sessions/{id}/state", get(state_dump))
        .route("/scenarios", get(scenarios::list))
        .route(
            "/scenarios/{name}",
            get(scenarios::get_one)
                .put(scenarios::save)
                .delete(scenarios::delete),
        )
        .route("/scenarios/{name}/load", post(load_scenario))
        .route("/traces", get(traces::list))
        .route("/traces/{name}", get(traces::get_one))
        .with_state(state);

    let index = web_dir.join("index.html");
    let app = Router::new()
        .nest("/api", api)
        .fallback_service(ServeDir::new(&web_dir).fallback(ServeFile::new(index)));

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!(
        "tavern-workbench (engine {} / game {}) on http://{addr}",
        taverngym::VERSION,
        taverngym::GAME_VERSION
    );
    if !web_dir.join("index.html").is_file() {
        println!(
            "note: {} has no built UI; run `npm run build` in web/ (or `npm run dev` there)",
            web_dir.display()
        );
    }
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("serve");
}

async fn meta() -> Json<Value> {
    Json(json!({
        "engine_version": taverngym::VERSION,
        "game_version": taverngym::GAME_VERSION,
        "server_rules_version": taverngym::SERVER_RULES_VERSION,
        "keywords": taverngym::types::Kw::NAMES,
        "races": taverngym::types::Races::NAMES,
        "default_config": serde_json::to_value(taverngym::RulesConfig::default()).unwrap_or(Value::Null),
    }))
}

async fn catalog() -> Json<Value> {
    static CATALOG: OnceLock<Value> = OnceLock::new();
    Json(CATALOG.get_or_init(taverngym::debug::catalog).clone())
}

#[derive(Deserialize)]
struct ViewQuery {
    /// The seat to view.
    #[serde(default)]
    p: usize,
}

#[derive(Deserialize)]
struct CreateReq {
    #[serde(default)]
    seed: u64,
    /// RulesConfig overrides as JSON (unknown keys are refused by the engine).
    config: Option<Value>,
    #[serde(default)]
    journal: Vec<Op>,
    #[serde(default)]
    p: usize,
}

fn insert(st: &AppState, s: Session, p: usize) -> Value {
    let id = st.next_id.fetch_add(1, Ordering::Relaxed);
    let v = s.bundle(id, p);
    st.sessions.lock().unwrap().insert(id, s);
    v
}

async fn create_session(State(st): State<Shared>, Json(req): Json<CreateReq>) -> ApiResult {
    let st2 = st.clone();
    tokio::task::spawn_blocking(move || {
        let s = Session::replay(req.seed, req.config, &req.journal).map_err(bad)?;
        Ok(Json(insert(&st2, s, req.p)))
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
}

fn with_session<T>(
    st: &AppState,
    id: u64,
    f: impl FnOnce(&mut Session) -> Result<T, ApiError>,
) -> Result<T, ApiError> {
    let mut map = st.sessions.lock().unwrap();
    let s = map
        .get_mut(&id)
        .ok_or_else(|| not_found(format!("no session {id} (the server may have restarted)")))?;
    f(s)
}

async fn get_session(
    State(st): State<Shared>,
    Path(id): Path<u64>,
    Query(q): Query<ViewQuery>,
) -> ApiResult {
    with_session(&st, id, |s| {
        s.check_seat(q.p).map_err(bad)?;
        Ok(Json(s.bundle(id, q.p)))
    })
}

async fn delete_session(State(st): State<Shared>, Path(id): Path<u64>) -> ApiResult {
    st.sessions.lock().unwrap().remove(&id);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct OpReq {
    op: Op,
    /// The seat whose view comes back.
    #[serde(default)]
    p: usize,
}

async fn run_op(State(st): State<Shared>, Path(id): Path<u64>, Json(req): Json<OpReq>) -> ApiResult {
    let st2 = st.clone();
    tokio::task::spawn_blocking(move || {
        with_session(&st2, id, |s| {
            s.check_seat(req.p).map_err(bad)?;
            let result = s.run(req.op).map_err(bad)?;
            let mut v = s.bundle(id, req.p);
            v["result"] = result;
            Ok(Json(v))
        })
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
}

#[derive(Deserialize)]
struct OpsReq {
    ops: Vec<Op>,
    /// The seat whose view comes back.
    #[serde(default)]
    p: usize,
}

/// Several operations at once (the agent tab moving forward through a trace's journal); on an
/// error none of them is kept.
async fn run_ops(State(st): State<Shared>, Path(id): Path<u64>, Json(req): Json<OpsReq>) -> ApiResult {
    let st2 = st.clone();
    tokio::task::spawn_blocking(move || {
        with_session(&st2, id, |s| {
            s.check_seat(req.p).map_err(bad)?;
            let (game, n) = (s.game.clone(), s.journal.len());
            if let Err(e) = s.extend(&req.ops) {
                s.game = game;
                s.journal.truncate(n);
                return Err(bad(e));
            }
            Ok(Json(s.bundle(id, req.p)))
        })
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
}

async fn undo(State(st): State<Shared>, Path(id): Path<u64>, Query(q): Query<ViewQuery>) -> ApiResult {
    let st2 = st.clone();
    tokio::task::spawn_blocking(move || {
        with_session(&st2, id, |s| {
            s.undo().map_err(bad)?;
            Ok(Json(s.bundle(id, q.p)))
        })
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
}

async fn journal(State(st): State<Shared>, Path(id): Path<u64>) -> ApiResult {
    with_session(&st, id, |s| Ok(Json(s.recipe())))
}

async fn state_dump(State(st): State<Shared>, Path(id): Path<u64>) -> Result<Response, ApiError> {
    with_session(&st, id, |s| {
        let body = serde_json::to_string(&s.game).map_err(|e| bad(e.to_string()))?;
        Ok(([("content-type", "application/json")], body).into_response())
    })
}

async fn load_scenario(
    State(st): State<Shared>,
    Path(name): Path<String>,
    Query(q): Query<ViewQuery>,
) -> ApiResult {
    let sc = scenarios::read(&st.scenario_dir, &name)?;
    let st2 = st.clone();
    tokio::task::spawn_blocking(move || {
        let journal: Vec<Op> = serde_json::from_value(sc["journal"].clone())
            .map_err(|e| bad(format!("scenario journal: {e}")))?;
        let seed = sc["seed"].as_u64().unwrap_or(0);
        let config = sc.get("config").cloned().filter(|c| !c.is_null());
        let s = Session::replay(seed, config, &journal)
            .map_err(|e| bad(format!("scenario {name} no longer replays: {e}")))?;
        let p = sc["seat"].as_u64().map_or(q.p, |x| x as usize);
        let mut v = insert(&st2, s, p);
        v["scenario"] = sc;
        Ok(Json(v))
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
}
