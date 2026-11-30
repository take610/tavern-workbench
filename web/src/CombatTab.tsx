import { useEffect, useState } from "react";
import type { Bundle, CardInfo, Json, Meta } from "./api";
import { Card, Zone } from "./components/Card";
import { DebugPanel, type Selection } from "./components/DebugPanel";

type Run = (op: Json) => Promise<unknown>;

/** Combat testing: edit two seats' boards, simulate combats between them, replay one. */
export function CombatTab({
  b,
  run,
  meta,
  catalog,
  sel,
  setSel,
  preview,
}: {
  b: Bundle;
  run: Run;
  meta: Meta;
  catalog: CardInfo[];
  sel: Selection | null;
  setSel: (s: Selection | null) => void;
  /** Runs a read-only debug command and returns its result. */
  preview: (cmd: Json) => Promise<Json>;
}) {
  const v = b.view;
  const a = b.seat;
  const others: Json[] = v.opponents ?? [];
  const [bSeat, setBSeat] = useState<number>(() => v.me.next_opponent ?? others[0]?.id ?? (a + 1) % 8);
  const [editSeat, setEditSeat] = useState<number>(a);
  const [n, setN] = useState(500);
  const [ghost, setGhost] = useState(false);
  const [result, setResult] = useState<Json | null>(null);
  const [replay, setReplay] = useState<Json | null>(null);
  const opp = others.find((o) => o.id === bSeat);
  const boardOf = (p: number): Json[] => (p === a ? v.me.board : others.find((o) => o.id === p)?.board ?? []);
  const boardA = boardOf(a);
  const boardB = boardOf(bSeat);
  useEffect(() => {
    if (editSeat !== a && editSeat !== bSeat) setEditSeat(a);
  }, [a, bSeat, editSeat]);

  const pick = (p: number, index: number) => {
    setEditSeat(p);
    setSel(sel && sel.p === p && sel.zone === "board" && sel.index === index ? null : { p, zone: "board", index });
  };
  const isSel = (p: number, i: number) => !!sel && sel.p === p && sel.zone === "board" && sel.index === i;
  const selectedMinion = sel && sel.zone === "board" ? boardOf(sel.p)[sel.index] ?? null : null;

  const simulate = async () => {
    const r = await preview({ cmd: "combat_preview", a, b: bSeat, n, ghost_b: ghost });
    if (r) {
      setResult(r);
      setReplay(r.sample ?? null);
    }
  };
  const swap = async () => {
    // Swap the two warbands by rebuilding each from the other's cards.
    const rebuild = (p: number, cards: Json[]) => [
      { op: "debug", cmd: { cmd: "clear_zone", p, zone: "board" } },
      ...cards.map((m) => ({
        op: "debug",
        cmd: { cmd: "add_minion", p, zone: "board", card: m.id, golden: m.golden, atk: m.atk, hp: m.hp },
      })),
    ];
    for (const op of [...rebuild(a, boardB), ...rebuild(bSeat, boardA)]) await run(op);
  };

  return (
    <div className="split">
      <div className="main-col">
        <div className="box form wrap">
          <span>
            A: 席 {a} ({v.me.hero?.name ?? "—"})
          </span>
          <label>
            B: 席
            <select value={bSeat} onChange={(e) => setBSeat(Number(e.target.value))}>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} ({o.hero?.name ?? "—"}){o.is_next_opponent ? " 次の相手" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            回数
            <input className="n" type="number" value={n} min={1} max={5000} onChange={(e) => setN(Number(e.target.value))} />
          </label>
          <label className="check" title="Bの盤面をゴースト(ヒーローダメージを受けない)として戦う">
            <input type="checkbox" checked={ghost} onChange={(e) => setGhost(e.target.checked)} />
            Bをゴーストに
          </label>
          <button className="primary" onClick={simulate}>
            戦闘をシミュレート
          </button>
          <button onClick={swap} title="AとBの盤面を入れ替える">
            盤面を入れ替え
          </button>
        </div>

        <Zone title={`A: 席 ${a} の盤面 (${boardA.length}/7)`} extra={<SeatInfo s={b.seats[a]} />}>
          {boardA.map((m, i) => (
            <Card key={m.eid} c={m} selected={isSel(a, i)} onClick={() => pick(a, i)} />
          ))}
        </Zone>
        <Zone title={`B: 席 ${bSeat} の盤面 (${boardB.length}/7)`} extra={<SeatInfo s={b.seats[bSeat]} />}>
          {boardB.map((m, i) => (
            <Card key={m.eid} c={m} selected={isSel(bSeat, i)} onClick={() => pick(bSeat, i)} />
          ))}
        </Zone>

        {result ? (
          <div className="box result">
            <h4>シミュレーション結果 ({result.n}回)</h4>
            <div className="bars">
              <Bar label="A勝ち" frac={result.win_a} cls="win" />
              <Bar label="引き分け" frac={result.tie} cls="tie" />
              <Bar label="B勝ち" frac={result.win_b} cls="loss" />
            </div>
            <div className="dim">
              平均ダメージ: Aの勝ち {result.avg_damage_by_a.toFixed(2)} / Bの勝ち {result.avg_damage_by_b.toFixed(2)}
            </div>
          </div>
        ) : null}

        {(v.combats ?? []).length > 0 ? (
          <div className="box form wrap">
            <span className="dim">直前のターンの実戦:</span>
            {v.combats.map((c: Json, i: number) => (
              <button key={i} onClick={() => setReplay(c)}>
                席{c.a} vs {c.b ?? "ゴースト"} (t{c.turn})
              </button>
            ))}
          </div>
        ) : null}

        {replay ? <Replay rec={replay} /> : null}
        {opp === undefined ? <div className="dim">相手の席がありません。</div> : null}
      </div>
      <div className="side-col">
        <div className="box form">
          <span>編集する席:</span>
          <button className={editSeat === a ? "primary" : ""} onClick={() => setEditSeat(a)}>
            A (席 {a})
          </button>
          <button className={editSeat === bSeat ? "primary" : ""} onClick={() => setEditSeat(bSeat)}>
            B (席 {bSeat})
          </button>
        </div>
        <DebugPanel
          p={editSeat}
          run={run}
          meta={meta}
          catalog={catalog}
          selected={sel}
          selectedMinion={sel?.p === editSeat ? selectedMinion : null}
          playerView={editSeat === a ? v.me : undefined}
          zones={["board"]}
        />
      </div>
    </div>
  );
}

function SeatInfo({ s }: { s: Json }) {
  if (!s) return null;
  return (
    <span className="dim">
      {s.hero ?? "—"} / 体力 {s.health}
      {s.armor ? `+${s.armor}` : ""} / Tier {s.tier}
    </span>
  );
}

function Bar({ label, frac, cls }: { label: string; frac: number; cls: string }) {
  return (
    <div className="bar-row">
      <span className="bar-label">{label}</span>
      <div className="bar">
        <div className={`bar-fill ${cls}`} style={{ width: `${(frac * 100).toFixed(1)}%` }} />
      </div>
      <span className="bar-val">{(frac * 100).toFixed(1)}%</span>
    </div>
  );
}

const WINNER = ["A(左上)の勝ち", "B(下)の勝ち", "引き分け"];

/** Step through a recorded combat: both boards per frame, the frame's log and its attacks. */
export function Replay({ rec }: { rec: Json }) {
  const frames: Json[] = rec.frames ?? [];
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [rec]);
  if (frames.length === 0) return <div className="box dim">このリプレイにはフレームがありません(ログ記録が無効だった可能性があります)。</div>;
  const f = frames[Math.min(i, frames.length - 1)];
  const attackers = new Set<number>((f.attacks ?? []).map((x: number[]) => x[0]));
  const defenders = new Set<number>((f.attacks ?? []).map((x: number[]) => x[1]));
  const hl = (m: Json) => (attackers.has(m.eid) ? "attacker" : defenders.has(m.eid) ? "defender" : undefined);
  return (
    <div className="box replay">
      <h4>
        リプレイ: 席{rec.a} vs {rec.b ?? "ゴースト"} — {WINNER[rec.winner] ?? rec.winner}
        {rec.damage ? `, ダメージ ${rec.damage}` : ""}
        {rec.truncated ? " (打ち切り)" : ""}
      </h4>
      <div className="form">
        <button disabled={i === 0} onClick={() => setI(0)}>
          ⏮
        </button>
        <button disabled={i === 0} onClick={() => setI(i - 1)}>
          ◀
        </button>
        <input type="range" min={0} max={frames.length - 1} value={i} onChange={(e) => setI(Number(e.target.value))} />
        <button disabled={i >= frames.length - 1} onClick={() => setI(i + 1)}>
          ▶
        </button>
        <button disabled={i >= frames.length - 1} onClick={() => setI(frames.length - 1)}>
          ⏭
        </button>
        <span>
          {i + 1} / {frames.length}
        </span>
      </div>
      <Zone title={`席 ${rec.a}`}>
        {f.boards[0].map((m: Json) => (
          <Card key={m.eid} c={m} compact highlight={hl(m)} />
        ))}
      </Zone>
      <Zone title={`席 ${rec.b ?? "ゴースト"}`}>
        {f.boards[1].map((m: Json) => (
          <Card key={m.eid} c={m} compact highlight={hl(m)} />
        ))}
      </Zone>
      <div className="frame-log">
        {(f.log ?? []).map((l: string, k: number) => (
          <div key={k}>{l}</div>
        ))}
      </div>
    </div>
  );
}
