import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { Bundle, Json } from "./api";
import { Card, Zone } from "./components/Card";
import { PickChip, PickInfo } from "./components/Pick";
import { Replay } from "./CombatTab";
import { Extras, PENDING_LABEL } from "./TavernTab";

/**
 * Watching an agent: a trace recorded by FreshTavern's `python -m taverngym.rl trace` holds the
 * seed, the rules and every seat's actions (the journal), and one entry per decision of the
 * agent's seat with its probabilities and value. Picking a decision rebuilds the game at that
 * moment as a session (the journal up to it), so the tavern, the hand and last turn's combats
 * are the engine's own view.
 */

// ---- Actions and their labels ------------------------------------------------------------

type Zone_ = "shop" | "board" | "hand" | "pending" | "button";

interface Decoded {
  verb: string;
  zone: Zone_;
  index: number;
  to?: number;
}

/** What flat action `a` is, from the view's `actions` table. */
function decode(A: Json, a: number): Decoded {
  const fixed: Record<number, string> = {
    [A.END]: "end",
    [A.REFRESH]: "refresh",
    [A.FREEZE]: "freeze",
    [A.UPGRADE]: "upgrade",
    [A.DARK_GIFT]: "dark_gift",
    [A.CANCEL]: "cancel",
  };
  if (fixed[a] !== undefined) return { verb: fixed[a], zone: "button", index: 0 };
  if (a >= A.HERO_POWER && a < A.DARK_GIFT) return { verb: "hero_power", zone: "button", index: a - A.HERO_POWER };
  if (a >= A.BUY && a < A.SELL) return { verb: "buy", zone: "shop", index: a - A.BUY };
  if (a >= A.SELL && a < A.ACTIVATE) return { verb: "sell", zone: "board", index: a - A.SELL };
  if (a >= A.ACTIVATE && a < A.CHOOSE) return { verb: "activate", zone: "board", index: a - A.ACTIVATE };
  if (a >= A.CHOOSE && a < A.PLAY) return { verb: "choose", zone: "pending", index: a - A.CHOOSE };
  if (a >= A.PLAY && a < A.MAGNETIZE) {
    const r = a - A.PLAY;
    return { verb: "play", zone: "hand", index: Math.floor(r / A.N_POS), to: r % A.N_POS };
  }
  if (a >= A.MAGNETIZE && a < A.MOVE) {
    const r = a - A.MAGNETIZE;
    return { verb: "magnetize", zone: "hand", index: Math.floor(r / A.N_BOARD), to: r % A.N_BOARD };
  }
  const r = a - A.MOVE;
  return { verb: "move", zone: "board", index: Math.floor(r / A.N_BOARD), to: r % A.N_BOARD };
}

const VERB: Record<string, string> = {
  end: "ターン終了",
  refresh: "更新",
  freeze: "凍結",
  upgrade: "アップグレード",
  dark_gift: "闇の贈り物",
  cancel: "キャンセル",
  hero_power: "ヒーローパワー",
  buy: "購入",
  sell: "売却",
  activate: "起動",
  choose: "選択",
  play: "使用",
  magnetize: "磁力",
  move: "移動",
};

const VERB_SHORT: Record<string, string> = { buy: "買", sell: "売", activate: "起動", play: "使用", magnetize: "磁力", move: "移動", choose: "選" };

const cardName = (c: Json) => (c ? `${c.name}${c.golden ? "(金)" : ""}${c.stats ? ` ${c.stats[0]}/${c.stats[1]}` : ""}` : "");

/** A trace label (`describe` in taverngym/rl/trace.py) as text. */
function fmtLabel(l: Json, phase?: string): string {
  if (!l) return "?";
  const verb = l.verb === "choose" && phase === "hero_select" ? "ヒーロー選択" : VERB[l.verb] ?? l.verb;
  const name = cardName(l.card);
  switch (l.verb) {
    case "play":
      return `${verb} ${name} → 位置${l.pos + 1}`;
    case "magnetize":
      return `${verb} ${name} → ${cardName(l.onto)}`;
    case "move":
      return `${verb} ${name} ${l.from + 1}→${l.to + 1}`;
    case "choose":
      return `${verb}${l.kind && l.kind !== "hero" ? `(${PENDING_LABEL[l.kind] ?? l.kind})` : ""} ${name || `#${l.index + 1}`}`;
    default:
      return name ? `${verb} ${name}` : verb;
  }
}

/** The label of action `a` in a view (same shape as the trace's). */
function labelIn(view: Json, a: number): Json {
  const d = decode(view.actions, a);
  const me = view.me ?? {};
  const card = (c: Json) => {
    if (!c) return null;
    const kind = c.type ?? c.kind; // board and shop minions carry neither
    const minion = (kind === undefined || kind === "minion") && c.atk !== undefined && c.hp !== undefined;
    return { name: c.name, stats: minion ? [c.atk, c.hp] : undefined, golden: c.golden };
  };
  switch (d.verb) {
    case "hero_power":
      return { verb: d.verb, card: card((me.hero_powers ?? []).find((h: Json) => h.slot === d.index)) };
    case "buy":
      return { verb: d.verb, card: card(me.shop?.[d.index]) };
    case "sell":
    case "activate":
      return { verb: d.verb, card: card(me.board?.[d.index]) };
    case "play":
      return { verb: d.verb, card: card(me.hand?.[d.index]), pos: d.to };
    case "magnetize":
      return { verb: d.verb, card: card(me.hand?.[d.index]), onto: card(me.board?.[d.to!]) };
    case "move":
      return { verb: d.verb, card: card(me.board?.[d.index]), from: d.index, to: d.to };
    case "choose": {
      const pd = me.pending ?? {};
      if (pd.kind === "target") {
        const eid = pd.targets?.[d.index];
        const all = [...(me.board ?? []), ...(me.shop ?? []), ...(me.hand ?? [])];
        return { verb: d.verb, kind: pd.kind, index: d.index, card: card(all.find((c: Json) => c.eid === eid)) };
      }
      return { verb: d.verb, kind: pd.kind, index: d.index, card: card(pd.kind === "choose_one" ? pd.source : pd.options?.[d.index]) };
    }
    default:
      return { verb: d.verb };
  }
}

const pct = (p: number) => (p >= 0.995 ? "100%" : p >= 0.1 ? `${Math.round(p * 100)}%` : `${(p * 100).toFixed(1)}%`);

// ---- The tab --------------------------------------------------------------------------------

interface Live {
  id: number;
  /** The trace and the journal length the session was built from. */
  t: Json;
  j: number;
}

export function AgentTab({ onOpen, onError }: { onOpen: (b: Bundle) => void; onError: (e: unknown) => void }) {
  const [list, setList] = useState<Json[]>([]);
  const [trace, setTrace] = useState<Json | null>(null);
  const [k, setK] = useState(0);
  const [b, setB] = useState<Bundle | null>(null);
  const [loading, setLoading] = useState(false);
  const [replay, setReplay] = useState<Json | null>(null);
  const live = useRef<Live | null>(null);
  const req = useRef(0);
  // Session work runs one job at a time (a forward step uses the session the previous job
  // left), and a job that is no longer the latest request is skipped.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const refresh = useCallback(() => api.traces().then(setList).catch(onError), [onError]);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const dropLive = () => {
    if (live.current) api.remove(live.current.id).catch(() => undefined);
    live.current = null;
  };
  useEffect(() => dropLive, []);

  const open = (t: Json) => {
    if (t.kind !== "agent_trace" || !Array.isArray(t.journal) || !Array.isArray(t.decisions)) {
      onError(new Error("エージェントのトレースではありません(kind: agent_trace が必要です)"));
      return;
    }
    setB(null);
    setReplay(null);
    setTrace(t);
    setK(0);
  };
  const openNamed = (name: string) => api.trace(name).then(open).catch(onError);
  const openFile = (f: File) =>
    f
      .text()
      .then((s) => open({ ...JSON.parse(s), name: f.name.replace(/\.json$/, "") }))
      .catch(onError);

  const decisions: Json[] = trace?.decisions ?? [];
  const d: Json | undefined = decisions[k];

  // Rebuild the game at decision k: forward from the live session when possible.
  useEffect(() => {
    if (!trace || !d) return;
    const my = ++req.current;
    const seat = trace.seat ?? 0;
    const j: number = d.j;
    setLoading(true);
    const job = async () => {
      if (my !== req.current) return;
      let nb: Bundle;
      const cur = live.current;
      if (cur && cur.t === trace && cur.j <= j) {
        nb = cur.j === j ? await api.get(cur.id, seat) : await api.ops(cur.id, trace.journal.slice(cur.j, j), seat);
      } else {
        dropLive();
        nb = await api.create(trace.seed ?? 0, trace.config ?? null, trace.journal.slice(0, j), seat);
      }
      live.current = { id: nb.id, t: trace, j };
      if (my === req.current) {
        setB(nb);
        setReplay(null);
      }
    };
    queue.current = queue.current
      .then(job)
      .catch((e) => {
        dropLive();
        if (my === req.current) onError(e);
      })
      .finally(() => {
        if (my === req.current) setLoading(false);
      });
  }, [trace, k]);

  // ←/→: previous/next decision; Shift: previous/next turn.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName) || !decisions.length) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      if (!e.shiftKey) return setK((x) => Math.max(0, Math.min(decisions.length - 1, x + dir)));
      setK((x) => {
        const turn = decisions[x].turn;
        if (dir > 0) {
          const n = decisions.findIndex((y, i) => i > x && y.turn !== turn);
          return n < 0 ? x : n;
        }
        const first = decisions.findIndex((y) => y.turn === turn);
        if (first < x) return first;
        const prevTurn = decisions[Math.max(0, first - 1)].turn;
        return decisions.findIndex((y) => y.turn === prevTurn);
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [decisions]);

  const openInTavern = async () => {
    if (!trace || !d) return;
    try {
      onOpen(await api.create(trace.seed ?? 0, trace.config ?? null, trace.journal.slice(0, d.j), trace.seat ?? 0));
    } catch (e) {
      onError(e);
    }
  };

  return (
    <div className="agent">
      <TracePicker list={list} current={trace?.name} onPick={openNamed} onFile={openFile} onRefresh={refresh} />
      {!trace ? (
        <div className="box dim">
          トレースを選んでください。FreshTavern で <code>python -m taverngym.rl trace runs/ppo/final.pt --seed 7 --out traces/ppo-seed7.json</code> を実行し、
          できたファイルをこのサーバーの <code>traces/</code> フォルダに置くと一覧に出ます(「ファイルを開く」でも読めます)。
        </div>
      ) : (
        <>
          <Summary t={trace} />
          {decisions.length === 0 ? (
            <div className="box dim">このトレースにはエージェントの決定がありません。</div>
          ) : (
            <>
              <Chart decisions={decisions} k={k} setK={setK} />
              <div className="split">
                <div className="main-col">
                  <DecisionBox d={d} k={k} n={decisions.length} setK={setK} b={b} loading={loading} onOpen={openInTavern} />
                  {b ? <Position b={b} d={d} seat={trace.seat ?? 0} onReplay={setReplay} /> : null}
                  {replay ? <Replay rec={replay} /> : null}
                </div>
                <div className="side-col">
                  <Timeline decisions={decisions} k={k} setK={setK} />
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function TracePicker({
  list,
  current,
  onPick,
  onFile,
  onRefresh,
}: {
  list: Json[];
  current?: string;
  onPick: (name: string) => void;
  onFile: (f: File) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="box form">
      <label>
        トレース
        <select value={list.some((t) => t.name === current) ? current : ""} onChange={(e) => e.target.value && onPick(e.target.value)}>
          <option value="">{list.length ? "選んでください" : "traces/ にトレースがありません"}</option>
          {list.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name} — {policyName(t.policy)} / seed {t.seed} / {t.placement}位 / 決定 {t.decisions}
            </option>
          ))}
        </select>
      </label>
      <button onClick={onRefresh}>一覧を更新</button>
      <label className="file-btn">
        ファイルを開く
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = "";
          }}
        />
      </label>
    </div>
  );
}

function policyName(p: Json): string {
  if (!p) return "?";
  if (p.kind === "checkpoint") return (p.path ?? "checkpoint").split(/[\\/]/).slice(-2).join("/");
  return p.kind === "bot" ? "スクリプトbot" : p.kind === "random" ? "ランダム" : p.kind;
}

function Summary({ t }: { t: Json }) {
  const ds: Json[] = t.decisions;
  const withBot = ds.filter((d) => d.bot !== undefined);
  const agree = withBot.filter((d) => d.bot === d.action).length;
  const withP = ds.filter((d) => d.entropy !== undefined);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : NaN);
  const placements: number[] = t.placements ?? [];
  return (
    <div className="box agent-summary">
      <span>
        <b>{policyName(t.policy)}</b>
        {t.policy?.kind === "checkpoint" ? <span className="dim"> ({t.policy.greedy ? "argmax" : "サンプリング"})</span> : null}
      </span>
      <span>席 {t.seat}</span>
      <span>seed {t.seed}</span>
      <span className={`placement p${t.placement}`}>最終 {t.placement}位</span>
      <span>{t.turns} ターン</span>
      <span>決定 {ds.length}</span>
      {withBot.length ? (
        <span title="同じ局面でスクリプトbotが選ぶ行動と一致した割合">bot一致率 {pct(agree / withBot.length)}</span>
      ) : null}
      {withP.length ? (
        <span title="選んだ行動の確率の平均 / 方策エントロピーの平均">
          平均確信度 {pct(mean(withP.map((d) => d.p)))} / 平均エントロピー {mean(withP.map((d) => d.entropy)).toFixed(2)}
        </span>
      ) : null}
      <span className="dim">
        全席の順位: {placements.map((p, i) => `${i}:${p}位`).join(" ")}
      </span>
      {t.game_version ? <span className="dim">game {t.game_version}</span> : null}
      {t.finished === false ? <span className="chip warn">試合が最後まで進んでいません</span> : null}
    </div>
  );
}

/** Expected placement (value head) and Health over the decisions; click to jump. */
function Chart({ decisions, k, setK }: { decisions: Json[]; k: number; setK: (k: number) => void }) {
  const W = 1000;
  const H = 150;
  const padL = 34;
  const padR = 34;
  const padT = 14;
  const padB = 18;
  const n = decisions.length;
  const x = (i: number) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (W - padL - padR));
  const hasValue = decisions.some((d) => d.expected_placement !== undefined);
  const maxHp = Math.max(1, ...decisions.map((d) => (d.health ?? 0) + (d.armor ?? 0)));
  const yPl = (p: number) => padT + ((p - 1) / 7) * (H - padT - padB);
  const yHp = (h: number) => padT + (1 - h / maxHp) * (H - padT - padB);
  const path = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)},${b.toFixed(1)}`).join("");
  const turns = useMemo(() => {
    const out: { i: number; turn: number }[] = [];
    decisions.forEach((d, i) => {
      if (i === 0 || d.turn !== decisions[i - 1].turn) out.push({ i, turn: d.turn });
    });
    return out;
  }, [decisions]);
  const svgRef = useRef<SVGSVGElement>(null);
  const pick = (e: React.MouseEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - padL) / (W - padL - padR)) * (n - 1));
    setK(Math.max(0, Math.min(n - 1, i)));
  };
  return (
    <div className="box chart">
      <div className="legend">
        {hasValue ? <span className="l-value">— 予想順位(価値ヘッド、上ほど良い)</span> : null}
        <span className="l-hp">— 体力+アーマー</span>
        <span className="l-diff">● botと違う行動</span>
        <span className="dim">クリックでその決定へ。← → で前後、Shift+← → でターン単位。</span>
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onClick={pick}>
        {turns.map((t) => (
          <g key={t.i}>
            <line x1={x(t.i)} x2={x(t.i)} y1={padT} y2={H - padB} className="grid" />
            <text x={x(t.i) + 2} y={H - 5} className="axis">
              T{t.turn}
            </text>
          </g>
        ))}
        {hasValue
          ? [1, 4, 8].map((p) => (
              <text key={p} x={2} y={yPl(p) + 4} className="axis value">
                {p}位
              </text>
            ))
          : null}
        <text x={W - padR + 4} y={yHp(maxHp) + 4} className="axis hp">
          {maxHp}
        </text>
        <text x={W - padR + 4} y={yHp(0) + 4} className="axis hp">
          0
        </text>
        <path d={path(decisions.map((d, i) => [x(i), yHp((d.health ?? 0) + (d.armor ?? 0))]))} className="line hp" />
        {hasValue ? (
          <path
            d={path(decisions.flatMap((d, i) => (d.expected_placement !== undefined ? [[x(i), yPl(Math.min(8, Math.max(1, d.expected_placement)))] as [number, number]] : [])))}
            className="line value"
          />
        ) : null}
        {decisions.map((d, i) =>
          d.bot !== undefined && d.bot !== d.action ? <circle key={i} cx={x(i)} cy={H - padB - 3} r={2.5} className="diff" /> : null,
        )}
        <line x1={x(k)} x2={x(k)} y1={padT - 6} y2={H - padB} className="cursor" />
      </svg>
    </div>
  );
}

function DecisionBox({
  d,
  k,
  n,
  setK,
  b,
  loading,
  onOpen,
}: {
  d: Json;
  k: number;
  n: number;
  setK: (k: number) => void;
  b: Bundle | null;
  loading: boolean;
  onOpen: () => void;
}) {
  const view = b?.view;
  const probs: [number, number][] = d.probs ?? [];
  const [all, setAll] = useState(false);
  const shown = all ? probs : probs.filter(([, p], i) => i < 12 && (i < 3 || p >= 0.005));
  const label = (a: number) => (view ? fmtLabel(labelIn(view, a), d.phase) : `#${a}`);
  const differs = d.bot !== undefined && d.bot !== d.action;
  return (
    <div className="box decision">
      <div className="form">
        <button disabled={k === 0} onClick={() => setK(k - 1)}>
          ◀
        </button>
        <b>
          ターン {d.turn} · 決定 {k + 1} / {n}
        </b>
        <button disabled={k >= n - 1} onClick={() => setK(k + 1)}>
          ▶
        </button>
        <span className="dim">
          体力 {d.health}
          {d.armor ? `+${d.armor}` : ""} · Tier {d.tier} · {d.gold}/{d.max_gold}g · 合法手 {d.legal}
        </span>
        {loading ? <span className="dim">局面を再現中…</span> : null}
        <span className="spacer" />
        <button onClick={onOpen} title="この局面から新しいセッションを作り、酒場テストで操作する">
          この局面を酒場テストで開く
        </button>
      </div>
      <div className="chosen">
        <span className="dim">選んだ行動</span> <b>{fmtLabel(d.label, d.phase)}</b>
        {d.p !== undefined ? <span className="chip">確率 {pct(d.p)}</span> : null}
        {d.bot !== undefined ? (
          differs ? (
            <span className="chip warn">bot なら: {fmtLabel(d.bot_label, d.phase)}</span>
          ) : (
            <span className="chip ok">botと同じ</span>
          )
        ) : null}
      </div>
      {d.value !== undefined ? (
        <div className="form dim">
          <span>
            価値 {d.value.toFixed(3)}(予想順位 {d.expected_placement.toFixed(2)}位)
          </span>
          <span>
            エントロピー {d.entropy.toFixed(2)} / 最大 {d.max_entropy.toFixed(2)}
          </span>
        </div>
      ) : null}
      {probs.length ? (
        <div className="probs">
          {shown.map(([a, p]) => (
            <div key={a} className={`prob-row ${a === d.action ? "chosen" : ""} ${a === d.bot ? "botpick" : ""}`}>
              <span className="prob-label" title={`action ${a}`}>
                {label(a)}
                {a === d.bot ? <span className="chip">bot</span> : null}
              </span>
              <span className="bar">
                <span className="bar-fill" style={{ width: `${Math.max(0.5, p * 100)}%` }} />
              </span>
              <span className="bar-val">{pct(p)}</span>
            </div>
          ))}
          {probs.length > shown.length || all ? (
            <button onClick={() => setAll(!all)}>{all ? "上位だけ表示" : `すべての合法手 (${probs.length})`}</button>
          ) : null}
        </div>
      ) : (
        <div className="dim">このトレースには方策の確率がありません(bot やランダムの記録)。</div>
      )}
    </div>
  );
}

/** The game at the decision, with the probability of each card's actions on it. */
function Position({ b, d, seat, onReplay }: { b: Bundle; d: Json; seat: number; onReplay: (r: Json) => void }) {
  const v = b.view;
  const me = v.me;
  const A = v.actions;
  const probs: [number, number][] = d.probs ?? [];
  const on = useMemo(() => {
    const m: Record<string, { verb: string; p: number }[]> = {};
    for (const [a, p] of probs) {
      const x = decode(A, a);
      const key = `${x.zone}:${x.zone === "button" ? x.verb + x.index : x.index}`;
      const list = (m[key] ??= []);
      const same = list.find((y) => y.verb === x.verb);
      if (same) same.p += p;
      else list.push({ verb: x.verb, p });
    }
    return m;
  }, [probs, A]);
  const chosen = decode(A, d.action);
  const isChosen = (zone: Zone_, i: number) => chosen.zone === zone && chosen.index === i;
  const chips = (zone: Zone_, i: number) =>
    (on[`${zone}:${i}`] ?? [])
      .filter((x) => x.p >= 0.01)
      .map((x) => (
        <span key={x.verb} className="chip prob" style={{ opacity: 0.45 + 0.55 * Math.min(1, x.p * 2) }}>
          {VERB_SHORT[x.verb] ?? VERB[x.verb]} {pct(x.p)}
        </span>
      ));
  const buttonP = (verb: string, index = 0) => on[`button:${verb}${index}`]?.[0]?.p;
  const combats: Json[] = (v.combats ?? []).slice().sort((x: Json, y: Json) => Number(y.a === seat || y.b === seat) - Number(x.a === seat || x.b === seat));
  const pd = me.pending;
  const buttons: [string, number][] = [
    ["end", 0],
    ["refresh", 0],
    ["freeze", 0],
    ["upgrade", 0],
    ...(me.hero_powers ?? []).map((h: Json) => ["hero_power", h.slot] as [string, number]),
    ["dark_gift", 0],
    ["cancel", 0],
  ];
  return (
    <>
      <div className="status box">
        <div className="hero">
          <b>{me.hero?.name ?? "—"}</b>
          <span>
            体力 {me.health}
            {me.armor ? ` +${me.armor}` : ""}
          </span>
          <span>酒場Tier {me.tier}</span>
          <span className="gold">
            {me.gold}/{me.max_gold}g
          </span>
          <span>ターン {v.turn}</span>
          {me.frozen ? <span className="chip frozen">ショップ凍結</span> : null}
          {me.next_opponent !== undefined && me.next_opponent !== null ? <span className="dim">次の相手: 席{me.next_opponent}</span> : null}
        </div>
        <div className="buttons">
          {buttons.map(([verb, i]) => {
            const p = buttonP(verb, i);
            const sel = chosen.zone === "button" && chosen.verb === verb && chosen.index === i;
            if (p === undefined && !sel) return null;
            const name = verb === "hero_power" ? (me.hero_powers ?? []).find((h: Json) => h.slot === i)?.name ?? VERB[verb] : VERB[verb];
            return (
              <span key={verb + i} className={`act ${sel ? "chosen" : ""}`}>
                {name} {p !== undefined ? pct(p) : ""}
              </span>
            );
          })}
        </div>
        <Extras me={me} />
      </div>

      {pd ? (
        <div className="box pending">
          <h4>
            {PENDING_LABEL[pd.kind] ?? pd.kind}
            {pd.source ? <span className="dim"> ({pd.source.name})</span> : null}
          </h4>
          <div className="zone-cards">
            {(pd.options ?? []).map((o: Json, i: number) => (
              <Card key={i} c={o} selected={isChosen("pending", i)}>
                {chips("pending", i)}
              </Card>
            ))}
            {(pd.targets ?? []).map((t: Json, i: number) => (
              <span key={i} className={`act ${isChosen("pending", i) ? "chosen" : ""}`}>
                対象 {i + 1}: {me.board.find((m: Json) => m.eid === t)?.name ?? `eid ${t}`} {chips("pending", i)}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <Zone title={`ショップ (${me.shop.length})`} extra={<PickInfo b={b} />}>
        {me.shop.map((c: Json, i: number) => (
          <Card key={c.sid ?? i} c={c} selected={isChosen("shop", i)}>
            {chips("shop", i)}
            <PickChip b={b} i={i} />
          </Card>
        ))}
      </Zone>
      <Zone title={`盤面 (${me.board.length}/7)`}>
        {me.board.map((c: Json, i: number) => (
          <Card key={c.eid ?? i} c={c} selected={isChosen("board", i)}>
            {chips("board", i)}
          </Card>
        ))}
      </Zone>
      <Zone title={`手札 (${me.hand.length}/${me.hand_limit})`}>
        {me.hand.map((c: Json, i: number) => (
          <Card key={c.hid ?? i} c={c} selected={isChosen("hand", i)}>
            {chips("hand", i)}
          </Card>
        ))}
      </Zone>
      {combats.length ? (
        <div className="box form wrap">
          <span className="dim">前のターンの戦闘:</span>
          {combats.map((c: Json, i: number) => (
            <button key={i} className={c.a === seat || c.b === seat ? "primary" : ""} onClick={() => onReplay(c)}>
              席{c.a} vs {c.b ?? "ゴースト"} (t{c.turn})
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

function Timeline({ decisions, k, setK }: { decisions: Json[]; k: number; setK: (k: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector(".tl-row.current")?.scrollIntoView({ block: "nearest" });
  }, [k]);
  return (
    <div className="box timeline" ref={ref}>
      <h4>決定の一覧</h4>
      {decisions.map((d, i) => {
        const head = i === 0 || d.turn !== decisions[i - 1].turn;
        const differs = d.bot !== undefined && d.bot !== d.action;
        return (
          <div key={i}>
            {head ? (
              <div className="tl-turn">
                ターン {d.turn} <span className="dim">体力 {d.health}{d.armor ? `+${d.armor}` : ""} · Tier {d.tier}</span>
              </div>
            ) : null}
            <div className={`tl-row ${i === k ? "current" : ""}`} onClick={() => setK(i)}>
              <span className="tl-label">{fmtLabel(d.label, d.phase)}</span>
              {differs ? <span className="tl-diff" title={`bot: ${fmtLabel(d.bot_label, d.phase)}`}>●</span> : null}
              {d.p !== undefined ? <span className={`tl-p ${d.p < 0.3 ? "low" : ""}`}>{pct(d.p)}</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
