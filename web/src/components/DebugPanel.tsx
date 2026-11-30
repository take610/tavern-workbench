import { useEffect, useState } from "react";
import type { CardInfo, Json, Meta } from "../api";
import { CardPicker } from "./CardPicker";
import { kwLabel } from "./Card";

export type Zone = "board" | "hand" | "shop";
export interface Selection {
  p: number;
  zone: Zone;
  index: number;
}

type Run = (op: Json) => Promise<unknown>;
const debug = (cmd: Json) => ({ op: "debug", cmd });

const num = (s: string) => (s.trim() === "" ? undefined : Number(s));

/** Engine debug commands for one seat: add cards, edit the player, edit the selected minion. */
export function DebugPanel({
  p,
  run,
  meta,
  catalog,
  selected,
  selectedMinion,
  playerView,
  zones = ["board", "hand", "shop"],
}: {
  p: number;
  run: Run;
  meta: Meta;
  catalog: CardInfo[];
  selected: Selection | null;
  selectedMinion: Json | null;
  /** `view.me` when p is the viewed seat (prefills the player form). */
  playerView?: Json;
  zones?: Zone[];
}) {
  return (
    <div className="debug-panel">
      <AddCard p={p} run={run} catalog={catalog} zones={zones} />
      {selected && selected.p === p && selectedMinion ? (
        <EditMinion sel={selected} m={selectedMinion} run={run} meta={meta} catalog={catalog} />
      ) : (
        <div className="box dim">カードをクリックすると、ここで編集できます。</div>
      )}
      <PlayerForm p={p} run={run} me={playerView} />
      <Misc p={p} run={run} zones={zones} />
    </div>
  );
}

function AddCard({ p, run, catalog, zones }: { p: number; run: Run; catalog: CardInfo[]; zones: Zone[] }) {
  const [card, setCard] = useState<CardInfo | null>(null);
  const [zone, setZone] = useState<Zone>(zones[0]);
  const [golden, setGolden] = useState(false);
  const [atk, setAtk] = useState("");
  const [hp, setHp] = useState("");
  const [pos, setPos] = useState("");
  const [slot, setSlot] = useState(0);
  const add = () => {
    if (!card) return;
    const k = card.kind;
    if (k === "minion")
      return run(debug({ cmd: "add_minion", p, zone, card: card.id, golden, atk: num(atk), hp: num(hp), pos: num(pos) }));
    if (k === "tavern_spell" || k === "spell")
      return run(debug({ cmd: "add_spell", p, zone: zone === "board" ? "hand" : zone, card: card.id }));
    if (k === "trinket_lesser" || k === "trinket_greater") return run(debug({ cmd: "give_trinket", p, card: card.id }));
    if (k === "hero") return run(debug({ cmd: "set_hero", p, hero: card.id }));
    if (k === "hero_power") return run(debug({ cmd: "set_hero_power", p, slot, card: card.id }));
    if (k === "quest") return run(debug({ cmd: "give_quest", p, quest: card.id }));
    if (k === "quest_reward") return run(debug({ cmd: "give_reward", p, card: card.id }));
  };
  const k = card?.kind;
  return (
    <div className="box">
      <h4>カードを追加(席 {p})</h4>
      <CardPicker catalog={catalog} value={card} onPick={setCard} />
      {card ? (
        <div className="form">
          {k === "minion" ? (
            <>
              <label>
                場所
                <select value={zone} onChange={(e) => setZone(e.target.value as Zone)}>
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {ZONE_LABEL[z]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="check">
                <input type="checkbox" checked={golden} onChange={(e) => setGolden(e.target.checked)} />
                ゴールデン
              </label>
              <label>
                攻撃
                <input className="n" value={atk} onChange={(e) => setAtk(e.target.value)} placeholder="既定" />
              </label>
              <label>
                体力
                <input className="n" value={hp} onChange={(e) => setHp(e.target.value)} placeholder="既定" />
              </label>
              <label>
                位置
                <input className="n" value={pos} onChange={(e) => setPos(e.target.value)} placeholder="末尾" />
              </label>
            </>
          ) : null}
          {k === "tavern_spell" || k === "spell" ? (
            <label>
              場所
              <select value={zone} onChange={(e) => setZone(e.target.value as Zone)}>
                <option value="hand">手札</option>
                <option value="shop">ショップ</option>
              </select>
            </label>
          ) : null}
          {k === "hero_power" ? (
            <label>
              スロット
              <input className="n" type="number" value={slot} onChange={(e) => setSlot(Number(e.target.value))} />
            </label>
          ) : null}
          {k === "dark_gift" ? (
            <span className="dim">闇の贈り物は「選択中のミニオン」の付与から付けられます。</span>
          ) : (
            <button className="primary" onClick={add}>
              追加
            </button>
          )}
          {k === "spell" || k === "tavern_spell" ? (
            <button onClick={() => run(debug({ cmd: "add_secret", p, card: card.id }))}>シークレットとして配置</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const ZONE_LABEL: Record<Zone, string> = { board: "盤面", hand: "手札", shop: "ショップ" };

function EditMinion({ sel, m, run, meta, catalog }: { sel: Selection; m: Json; run: Run; meta: Meta; catalog: CardInfo[] }) {
  const [atk, setAtk] = useState(String(m.atk));
  const [hp, setHp] = useState(String(m.hp));
  const [kws, setKws] = useState<string[]>(m.keywords ?? []);
  const [golden, setGolden] = useState(!!m.golden);
  const [attach, setAttach] = useState<CardInfo | null>(null);
  const [showAttach, setShowAttach] = useState(false);
  useEffect(() => {
    setAtk(String(m.atk));
    setHp(String(m.hp));
    setKws(m.keywords ?? []);
    setGolden(!!m.golden);
  }, [m.eid, m.atk, m.hp, m.golden, JSON.stringify(m.keywords)]);
  const base = { p: sel.p, zone: sel.zone, index: sel.index };
  const isMinion = m.atk !== undefined && m.type !== "spell";
  return (
    <div className="box">
      <h4>
        選択中: {m.name}{" "}
        <span className="dim">
          ({ZONE_LABEL[sel.zone]} {sel.index + 1}番目)
        </span>
      </h4>
      {isMinion ? (
        <div className="form">
          <label>
            攻撃
            <input className="n" value={atk} onChange={(e) => setAtk(e.target.value)} />
          </label>
          <label>
            体力
            <input className="n" value={hp} onChange={(e) => setHp(e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={golden} onChange={(e) => setGolden(e.target.checked)} />
            ゴールデン
          </label>
          <div className="kw-grid">
            {meta.keywords.map((k) => (
              <label key={k} className="check">
                <input
                  type="checkbox"
                  checked={kws.includes(k)}
                  onChange={(e) => setKws(e.target.checked ? [...kws, k] : kws.filter((x) => x !== k))}
                />
                {kwLabel(k)}
              </label>
            ))}
          </div>
          <button
            className="primary"
            onClick={() =>
              run(debug({ cmd: "edit_minion", ...base, atk: num(atk), hp: num(hp), keywords: kws, golden }))
            }
          >
            反映
          </button>
          <button onClick={() => setShowAttach(!showAttach)}>付与(磁力・闇の贈り物など)</button>
        </div>
      ) : null}
      {showAttach ? (
        <div>
          <CardPicker catalog={catalog} value={attach} onPick={setAttach} />
          {attach ? (
            <button onClick={() => run(debug({ cmd: "edit_minion", ...base, attach: attach.id }))}>
              {attach.name} を付与
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="form">
        <button className="danger" onClick={() => run(debug({ cmd: "remove", ...base }))}>
          取り除く
        </button>
      </div>
    </div>
  );
}

const PLAYER_FIELDS: [string, string][] = [
  ["health", "体力"],
  ["armor", "アーマー"],
  ["tier", "酒場Tier"],
  ["gold", "ゴールド"],
  ["max_gold_bonus", "最大ゴールド+"],
  ["gold_next_turn", "次ターンゴールド+"],
  ["free_refreshes", "無料更新"],
  ["upgrade_cost", "アップグレード費"],
];

function PlayerForm({ p, run, me }: { p: number; run: Run; me?: Json }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [turn, setTurn] = useState("");
  const set = () => {
    const cmd: Json = { cmd: "set_player", p };
    for (const [k] of PLAYER_FIELDS) if (vals[k]?.trim()) cmd[k] = Number(vals[k]);
    setVals({});
    return run(debug(cmd));
  };
  return (
    <div className="box">
      <h4>プレイヤー(席 {p})</h4>
      <div className="form grid">
        {PLAYER_FIELDS.map(([k, label]) => (
          <label key={k}>
            {label}
            <input
              className="n"
              value={vals[k] ?? ""}
              placeholder={me?.[k === "upgrade_cost" ? "upgrade_price" : k]?.toString() ?? ""}
              onChange={(e) => setVals({ ...vals, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="form">
        <button className="primary" onClick={set}>
          反映
        </button>
        <label>
          ターン
          <input className="n" value={turn} onChange={(e) => setTurn(e.target.value)} />
        </label>
        <button onClick={() => turn && run(debug({ cmd: "set_turn", turn: Number(turn) }))}>ターンを設定</button>
      </div>
    </div>
  );
}

function Misc({ p, run, zones }: { p: number; run: Run; zones: Zone[] }) {
  return (
    <div className="box">
      <h4>その他</h4>
      <div className="form wrap">
        {zones.map((z) => (
          <button key={z} onClick={() => run(debug({ cmd: "clear_zone", p, zone: z }))}>
            {ZONE_LABEL[z]}を空にする
          </button>
        ))}
        {zones.includes("shop") ? (
          <>
            <button onClick={() => run(debug({ cmd: "refresh_shop", p }))}>無料で更新</button>
            <button onClick={() => run(debug({ cmd: "reset_limits", p }))}>ターン制限をリセット</button>
            <button onClick={() => run(debug({ cmd: "advance_countdowns", p }))}>カウントダウンを進める</button>
            <button onClick={() => run(debug({ cmd: "offer_trinkets", p, greater: false }))}>小装身具を提示</button>
            <button onClick={() => run(debug({ cmd: "offer_trinkets", p, greater: true }))}>大装身具を提示</button>
            <button onClick={() => run(debug({ cmd: "open_timewarp", p, major: false }))}>タイムワープ(小)</button>
            <button onClick={() => run(debug({ cmd: "open_timewarp", p, major: true }))}>タイムワープ(大)</button>
          </>
        ) : null}
      </div>
    </div>
  );
}
