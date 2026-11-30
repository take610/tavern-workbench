import { useMemo, useState } from "react";
import type { CardInfo } from "../api";

const KINDS: [string, string][] = [
  ["", "すべて"],
  ["minion", "ミニオン"],
  ["tavern_spell", "酒場呪文"],
  ["spell", "呪文"],
  ["trinket_lesser", "小装身具"],
  ["trinket_greater", "大装身具"],
  ["hero", "ヒーロー"],
  ["hero_power", "ヒーローパワー"],
  ["quest", "クエスト"],
  ["quest_reward", "クエスト報酬"],
  ["dark_gift", "闇の贈り物"],
];

/** Search the engine's card catalog by name, id or text. */
export function CardPicker({
  catalog,
  value,
  onPick,
  kinds,
}: {
  catalog: CardInfo[];
  value: CardInfo | null;
  onPick: (c: CardInfo) => void;
  /** Limit the kind filter to these kinds. */
  kinds?: string[];
}) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState(kinds?.[0] ?? "");
  const [tier, setTier] = useState(0);
  const [poolOnly, setPoolOnly] = useState(true);
  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out: CardInfo[] = [];
    for (const c of catalog) {
      if (kind && c.kind !== kind) continue;
      if (kinds && !kind && !kinds.includes(c.kind)) continue;
      if (tier && c.tier !== tier) continue;
      if (poolOnly && !c.in_pool && !c.normal_id) continue;
      if (
        needle &&
        !c.name.toLowerCase().includes(needle) &&
        !c.id.toLowerCase().includes(needle) &&
        !(c.text ?? "").toLowerCase().includes(needle)
      )
        continue;
      out.push(c);
      if (out.length >= 60) break;
    }
    return out;
  }, [catalog, q, kind, tier, poolOnly, kinds]);
  const kindOptions = kinds ? KINDS.filter(([k]) => k === "" || kinds.includes(k)) : KINDS;
  return (
    <div className="picker">
      <div className="row">
        <input placeholder="名前・ID・テキストで検索" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="row">
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          {kindOptions.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select value={tier} onChange={(e) => setTier(Number(e.target.value))}>
          <option value={0}>全Tier</option>
          {[1, 2, 3, 4, 5, 6, 7].map((t) => (
            <option key={t} value={t}>
              Tier {t}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={poolOnly} onChange={(e) => setPoolOnly(e.target.checked)} />
          プールのみ
        </label>
      </div>
      <div className="picker-list">
        {hits.map((c) => (
          <div
            key={c.cid}
            className={`picker-item ${value?.cid === c.cid ? "selected" : ""} ${c.implemented ? "" : "unimplemented"}`}
            onClick={() => onPick(c)}
            title={c.text?.replace(/<[^>]+>/g, "")}
          >
            <span className="tier">{c.tier ? `★${c.tier}` : ""}</span>
            <span className="name">{c.name}</span>
            {c.kind === "minion" ? (
              <span className="dim">
                {c.atk}/{c.hp}
              </span>
            ) : (
              <span className="dim">{c.kind}</span>
            )}
            {!c.implemented ? <span className="chip warn">未実装</span> : null}
          </div>
        ))}
        {hits.length === 0 ? <div className="dim">該当なし</div> : null}
      </div>
      {value ? (
        <div className="picked">
          <b>{value.name}</b> <span className="dim">{value.id}</span>
          <div className="text" dangerouslySetInnerHTML={{ __html: value.text ?? "" }} />
        </div>
      ) : null}
    </div>
  );
}
