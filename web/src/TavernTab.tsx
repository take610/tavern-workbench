import { useState } from "react";
import { actions, legal } from "./api";
import type { Bundle, CardInfo, Json, Meta } from "./api";
import { Card, Zone } from "./components/Card";
import { DebugPanel, type Selection } from "./components/DebugPanel";
import { PickChip, PickInfo } from "./components/Pick";

type Run = (op: Json) => Promise<unknown>;

/** Recruit-phase testing: the viewed seat's tavern, driven by legal actions, plus debug edits. */
export function TavernTab({
  b,
  run,
  meta,
  catalog,
  sel,
  setSel,
}: {
  b: Bundle;
  run: Run;
  meta: Meta;
  catalog: CardInfo[];
  sel: Selection | null;
  setSel: (s: Selection | null) => void;
}) {
  const v = b.view;
  const me = v.me;
  const A = actions(v);
  const p = b.seat;
  const step = (a: number) => run({ op: "step", p, action: a });
  const can = (a: number) => legal(v, a);
  const pick = (zone: Selection["zone"], index: number) =>
    setSel(sel && sel.p === p && sel.zone === zone && sel.index === index ? null : { p, zone, index });
  const isSel = (zone: string, index: number) => !!sel && sel.p === p && sel.zone === zone && sel.index === index;
  const selectedMinion = sel && sel.p === p ? me[sel.zone]?.[sel.index] ?? null : null;
  const [showAll, setShowAll] = useState(false);

  if (v.phase === "hero_select") {
    return (
      <div className="box">
        <h3>ヒーロー選択中</h3>
        <p className="dim">ヘッダーの「クイックスタート」で全員のヒーロー選択を済ませるか、ここで選んでください。</p>
        <Pending me={me} v={v} step={step} />
      </div>
    );
  }

  return (
    <div className="split">
      <div className="main-col">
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
            {me.ended_turn ? <span className="chip">ターン終了済み</span> : null}
            {me.frozen ? <span className="chip frozen">ショップ凍結</span> : null}
          </div>
          <div className="buttons">
            <button disabled={!can(A.upgrade)} onClick={() => step(A.upgrade)}>
              アップグレード ({me.upgrade_price}g)
            </button>
            <button disabled={!can(A.refresh)} onClick={() => step(A.refresh)}>
              更新 ({me.refresh_price}g{me.free_refreshes ? ` / 無料${me.free_refreshes}` : ""})
            </button>
            <button disabled={!can(A.freeze)} onClick={() => step(A.freeze)}>
              凍結
            </button>
            {(me.hero_powers ?? []).map((hp: Json) => (
              <button
                key={hp.slot}
                disabled={!can(A.heroPower(hp.slot))}
                onClick={() => step(A.heroPower(hp.slot))}
                title={hp.text?.replace(/<[^>]+>/g, "")}
              >
                {hp.name} ({hp.price}g)
              </button>
            ))}
            {me.dark_gift?.available ? (
              <button disabled={!can(A.darkGift)} onClick={() => step(A.darkGift)}>
                闇の贈り物 ({me.dark_gift.cost}g)
              </button>
            ) : null}
            {me.cancellable ? (
              <button disabled={!can(A.cancel)} onClick={() => step(A.cancel)}>
                キャンセル
              </button>
            ) : null}
            <span className="spacer" />
            <button disabled={!can(A.end)} onClick={() => step(A.end)} title="この席だけターンを終える">
              この席のターン終了
            </button>
            <button className="primary" onClick={() => run({ op: "end_turn_all", p })} title="他の席はbotが進め、戦闘まで進む">
              ターン終了 → 戦闘へ
            </button>
          </div>
          <Extras me={me} />
        </div>

        <Pending me={me} v={v} step={step} />

        <Zone title={`ショップ (${me.shop.length})`} extra={<PickInfo b={b} />}>
          {me.shop.map((c: Json, i: number) => (
            <Card key={c.sid} c={c} selected={isSel("shop", i)} onClick={() => pick("shop", i)}>
              <PickChip b={b} i={i} />
              <button disabled={!can(A.buy(i))} onClick={(e) => (e.stopPropagation(), step(A.buy(i)))}>
                買う
              </button>
            </Card>
          ))}
        </Zone>

        <Zone title={`盤面 (${me.board.length}/7)`}>
          {me.board.map((c: Json, i: number) => (
            <Card key={c.eid} c={c} selected={isSel("board", i)} onClick={() => pick("board", i)}>
              <button disabled={!can(A.sell(i))} onClick={(e) => (e.stopPropagation(), step(A.sell(i)))}>
                売る
              </button>
              <button disabled={i === 0 || !can(A.move(i, i - 1))} onClick={(e) => (e.stopPropagation(), step(A.move(i, i - 1)))}>
                ←
              </button>
              <button
                disabled={!can(A.move(i, i + 1))}
                onClick={(e) => (e.stopPropagation(), step(A.move(i, i + 1)))}
              >
                →
              </button>
              {can(A.activate(i)) ? (
                <button onClick={(e) => (e.stopPropagation(), step(A.activate(i)))}>起動</button>
              ) : null}
            </Card>
          ))}
        </Zone>

        <Zone title={`手札 (${me.hand.length}/${me.hand_limit})`}>
          {me.hand.map((c: Json, i: number) => (
            <HandCard
              key={c.hid}
              c={c}
              i={i}
              v={v}
              selected={isSel("hand", i)}
              onSelect={() => pick("hand", i)}
              step={step}
            />
          ))}
        </Zone>

        <div className="box">
          <button onClick={() => setShowAll(!showAll)}>合法手の一覧 ({b.legal.length}) {showAll ? "▲" : "▼"}</button>
          {showAll ? (
            <div className="form wrap">
              {b.legal.map((l) => (
                <button key={l.a} onClick={() => step(l.a)}>
                  {l.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="side-col">
        <DebugPanel
          p={p}
          run={run}
          meta={meta}
          catalog={catalog}
          selected={sel}
          selectedMinion={selectedMinion}
          playerView={me}
        />
      </div>
    </div>
  );
}

function HandCard({
  c,
  i,
  v,
  selected,
  onSelect,
  step,
}: {
  c: Json;
  i: number;
  v: Json;
  selected: boolean;
  onSelect: () => void;
  step: (a: number) => unknown;
}) {
  const A = actions(v);
  const nPos = v.actions.N_POS as number;
  const nBoard = v.actions.N_BOARD as number;
  const positions = Array.from({ length: nPos }, (_, k) => k).filter((k) => legal(v, A.play(i, k)));
  const mags = Array.from({ length: nBoard }, (_, k) => k).filter((k) => legal(v, A.magnetize(i, k)));
  const boardLen = v.me.board.length as number;
  const defaultPos = positions.includes(boardLen) ? boardLen : positions[positions.length - 1];
  const [pos, setPos] = useState<number | null>(null);
  const chosen = pos !== null && positions.includes(pos) ? pos : defaultPos;
  return (
    <Card c={c} selected={selected} onClick={onSelect}>
      <button disabled={chosen === undefined} onClick={(e) => (e.stopPropagation(), step(A.play(i, chosen!)))}>
        出す
      </button>
      {positions.length > 1 ? (
        <select
          value={chosen}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setPos(Number(e.target.value))}
          title="出す位置"
        >
          {positions.map((k) => (
            <option key={k} value={k}>
              位置{k + 1}
            </option>
          ))}
        </select>
      ) : null}
      {mags.map((k) => (
        <button key={k} onClick={(e) => (e.stopPropagation(), step(A.magnetize(i, k)))} title="磁力で合体">
          磁→{k + 1}
        </button>
      ))}
      {c.locked ? <span className="chip">ロック {c.locked}</span> : null}
    </Card>
  );
}

export const PENDING_LABEL: Record<string, string> = {
  hero: "ヒーローを選ぶ",
  discover: "発見",
  choose_one: "どちらかを選ぶ",
  target: "対象を選ぶ",
  hero_power: "ヒーローパワーを選ぶ",
  trinket: "装身具を選ぶ",
  timewarp: "タイムワープ",
  quest: "クエストを選ぶ",
};

/** The seat's pending choice (Discover, targets, trinkets, ...): each option is Choose(i). */
function Pending({ me, v, step }: { me: Json; v: Json; step: (a: number) => unknown }) {
  const pd = me.pending;
  if (!pd) return null;
  const A = actions(v);
  const options: Json[] = pd.options ?? [];
  const targets: Json[] = pd.targets ?? [];
  return (
    <div className="box pending">
      <h4>
        {PENDING_LABEL[pd.kind] ?? pd.kind}
        {pd.source ? <span className="dim"> ({pd.source.name})</span> : null}
      </h4>
      <div className="zone-cards">
        {options.map((o, i) => (
          <Card key={i} c={o}>
            <button disabled={!legal(v, A.choose(i))} onClick={() => step(A.choose(i))}>
              選ぶ{o.cost !== undefined && pd.kind === "trinket" ? ` (${o.cost}g)` : ""}
              {o.chronum_cost !== undefined ? ` (${o.chronum_cost}クロナム)` : ""}
            </button>
          </Card>
        ))}
        {targets.map((t, i) => (
          <button key={i} disabled={!legal(v, A.choose(i))} onClick={() => step(A.choose(i))}>
            対象 {i + 1}: {targetLabel(t, me)}
          </button>
        ))}
        {pd.kind === "timewarp" ? (
          <button disabled={!legal(v, A.choose(pd.leave))} onClick={() => step(A.choose(pd.leave))}>
            退出
          </button>
        ) : null}
      </div>
    </div>
  );
}

function targetLabel(t: Json, me: Json): string {
  if (typeof t === "number") {
    const m = me.board.find((x: Json) => x.eid === t);
    return m ? `${m.name} (eid ${t})` : `eid ${t}`;
  }
  return JSON.stringify(t);
}

export function Extras({ me }: { me: Json }) {
  const items: [string, Json[]][] = [
    ["装身具", me.trinkets ?? []],
    ["クエスト", (me.quests ?? []).map((q: Json) => ({ ...q.quest, name: `${q.quest.name} ${q.progress}/${q.goal} → ${q.reward?.name}` }))],
    ["報酬", me.rewards ?? []],
    ["シークレット", me.secrets ?? []],
    ["効果", (me.effects ?? []).map((e: Json) => ({ ...e.card, name: `${e.card.name}${e.stacks > 1 ? ` ×${e.stacks}` : ""}` }))],
  ];
  const shown = items.filter(([, xs]) => xs.length > 0);
  if (shown.length === 0) return null;
  return (
    <div className="extras">
      {shown.map(([label, xs]) => (
        <div key={label}>
          <span className="dim">{label}: </span>
          {xs.map((x, i) => (
            <span key={i} className="chip" title={x.text?.replace(/<[^>]+>/g, "")}>
              {x.name}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
