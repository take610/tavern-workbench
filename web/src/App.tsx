import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { Bundle, CardInfo, Json, Meta } from "./api";
import { TavernTab } from "./TavernTab";
import { CombatTab } from "./CombatTab";
import { ScenarioTab, describe } from "./ScenarioTab";
import { AgentTab } from "./AgentTab";
import type { Selection } from "./components/DebugPanel";

type Tab = "tavern" | "combat" | "agent" | "scenarios" | "log";
const TABS: [Tab, string][] = [
  ["tavern", "酒場テスト"],
  ["combat", "戦闘テスト"],
  ["agent", "エージェント観戦"],
  ["scenarios", "シナリオ保存・読込"],
  ["log", "ログ"],
];

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [catalog, setCatalog] = useState<CardInfo[]>([]);
  const [b, setB] = useState<Bundle | null>(null);
  const [tab, setTab] = useState<Tab>((store.get("tw.tab") as Tab) ?? "tavern");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Selection | null>(null);

  const onError = useCallback((e: unknown) => setErr(e instanceof Error ? e.message : String(e)), []);
  const show = useCallback((nb: Bundle) => {
    setB(nb);
    setErr("");
    store.set("tw.session", String(nb.id));
  }, []);

  useEffect(() => {
    api.meta().then(setMeta).catch(onError);
    api.catalog().then(setCatalog).catch(onError);
    const id = Number(store.get("tw.session"));
    const p = Number(store.get("tw.seat") ?? 0);
    if (id) api.get(id, p).then(show).catch(() => newGame(1, null, true, "", 0));
    else newGame(1, null, true, "", 0);
  }, []);
  useEffect(() => {
    store.set("tw.tab", tab);
    if (tab === "tavern" || tab === "combat") store.set("tw.lastKind", tab);
  }, [tab]);
  useEffect(() => {
    if (b) store.set("tw.seat", String(b.seat));
  }, [b?.seat]);

  const guard = async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    try {
      return await f();
    } catch (e) {
      onError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  const newGame = (seed: number, config: Json | null, quick: boolean, hero: string, seat: number) =>
    guard(async () => {
      const journal = quick ? [{ op: "quick_start", seat, hero: hero || null }] : [];
      show(await api.create(seed, config, journal, seat));
      setSel(null);
    });

  const run = (op: Json) =>
    guard(async () => {
      if (!b) return;
      const nb = await api.op(b.id, op, b.seat);
      show(nb);
      // A removed or moved card leaves a stale selection.
      if (op.op !== "debug" || ["remove", "clear_zone"].includes(op.cmd?.cmd)) setSel(null);
      return nb.result;
    });

  const preview = (cmd: Json) =>
    guard(async () => {
      if (!b) return null;
      const nb = await api.op(b.id, { op: "debug", cmd }, b.seat);
      return nb.result;
    });

  const undo = () =>
    guard(async () => {
      if (!b) return;
      show(await api.undo(b.id, b.seat));
      setSel(null);
    });

  const viewSeat = (p: number) =>
    guard(async () => {
      if (!b) return;
      show(await api.get(b.id, p));
      setSel(null);
    });

  return (
    <div className="app">
      <header>
        <div className="title">
          <b>Tavern Workbench</b>
          {meta ? (
            <span className="dim">
              engine {meta.engine_version} / game {meta.game_version}
            </span>
          ) : null}
        </div>
        <NewGame onStart={newGame} b={b} />
        {b ? (
          <div className="session">
            <label>
              表示する席
              <select value={b.seat} onChange={(e) => viewSeat(Number(e.target.value))}>
                {b.seats.map((s: Json) => (
                  <option key={s.id} value={s.id}>
                    {s.id}: {s.hero ?? "—"} ({s.health}){s.alive ? "" : " 脱落"}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={undo} disabled={b.journal.length === 0} title={b.journal.length ? describe(b.journal[b.journal.length - 1]) : ""}>
              元に戻す ({b.journal.length})
            </button>
            {busy ? <span className="dim">実行中…</span> : null}
          </div>
        ) : null}
      </header>
      <nav>
        {TABS.map(([t, label]) => (
          <button key={t} className={t === tab ? "tab active" : "tab"} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
        {b ? <Seats b={b} /> : null}
      </nav>
      {err ? (
        <div className="error" onClick={() => setErr("")}>
          {err} <span className="dim">(クリックで閉じる)</span>
        </div>
      ) : null}
      <main>
        {!b || !meta ? (
          <div className="dim">読み込み中…</div>
        ) : tab === "tavern" ? (
          <TavernTab b={b} run={run} meta={meta} catalog={catalog} sel={sel} setSel={setSel} />
        ) : tab === "combat" ? (
          <CombatTab b={b} run={run} meta={meta} catalog={catalog} sel={sel} setSel={setSel} preview={preview} />
        ) : tab === "agent" ? (
          <AgentTab
            onOpen={(nb) => {
              show(nb);
              setSel(null);
              setTab("tavern");
            }}
            onError={onError}
          />
        ) : tab === "scenarios" ? (
          <ScenarioTab
            b={b}
            onLoaded={(nb) => {
              show(nb);
              setSel(null);
              if (nb.scenario?.kind === "combat") setTab("combat");
              else if (nb.scenario?.kind === "tavern") setTab("tavern");
            }}
            onError={onError}
            defaultKind={store.get("tw.lastKind") === "combat" ? "combat" : "tavern"}
          />
        ) : (
          <LogView b={b} />
        )}
      </main>
    </div>
  );
}

function NewGame({ onStart, b }: { onStart: (seed: number, config: Json | null, quick: boolean, hero: string, seat: number) => void; b: Bundle | null }) {
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState("1");
  const [quick, setQuick] = useState(true);
  const [hero, setHero] = useState("");
  const [config, setConfig] = useState("");
  const [cfgErr, setCfgErr] = useState("");
  const start = () => {
    let cfg: Json | null = null;
    if (config.trim()) {
      try {
        cfg = JSON.parse(config);
      } catch (e) {
        return setCfgErr(String(e));
      }
    }
    setCfgErr("");
    onStart(Number(seed) || 0, cfg, quick, hero.trim(), b?.seat ?? 0);
    setOpen(false);
  };
  return (
    <div className="newgame">
      <button onClick={() => setOpen(!open)}>新しいゲーム {open ? "▲" : "▼"}</button>
      {b ? <span className="dim">seed {b.seed}</span> : null}
      {open ? (
        <div className="popover box">
          <div className="form">
            <label>
              seed
              <input className="n" value={seed} onChange={(e) => setSeed(e.target.value)} />
            </label>
            <button onClick={() => setSeed(String(Math.floor(Math.random() * 1e9)))}>ランダム</button>
          </div>
          <label className="check">
            <input type="checkbox" checked={quick} onChange={(e) => setQuick(e.target.checked)} />
            クイックスタート(全員のヒーロー選択を済ませてターン1から)
          </label>
          {quick ? (
            <label>
              自分のヒーローID(任意)
              <input value={hero} onChange={(e) => setHero(e.target.value)} placeholder="例: TB_BaconShop_HERO_01" />
            </label>
          ) : null}
          <label>
            ルール設定 (RulesConfig の上書きJSON、空なら既定)
            <textarea rows={4} value={config} onChange={(e) => setConfig(e.target.value)} placeholder='{"timewarp_enabled": true}' />
          </label>
          {cfgErr ? <div className="error">{cfgErr}</div> : null}
          <button className="primary" onClick={start}>
            開始
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Seats({ b }: { b: Bundle }) {
  const next = b.view.me?.next_opponent;
  return (
    <div className="seats">
      {b.seats.map((s: Json) => (
        <span
          key={s.id}
          className={`seat ${s.id === b.seat ? "me" : ""} ${s.alive ? "" : "dead"} ${s.id === next ? "next" : ""}`}
          title={`${s.hero ?? "—"} 体力${s.health}+${s.armor} Tier${s.tier}${s.ended_turn ? " 終了済み" : ""}`}
        >
          {s.id}:{s.health}
        </span>
      ))}
    </div>
  );
}

function LogView({ b }: { b: Bundle }) {
  const [q, setQ] = useState("");
  const lines = b.log.filter((l) => !q || l.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="box">
      <div className="form">
        <input placeholder="絞り込み(例: p0, Deathrattle)" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="dim">
          直近 {b.log.length} 行 / 全 {b.log_total} 行
        </span>
      </div>
      <div className="log">
        {lines.map((l, i) => (
          <div key={i}>{l}</div>
        ))}
      </div>
    </div>
  );
}
