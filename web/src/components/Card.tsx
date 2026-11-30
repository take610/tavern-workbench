import type { ReactNode } from "react";
import type { Json } from "../api";

const KW_SHORT: Record<string, string> = {
  TAUNT: "挑発",
  DIVINE_SHIELD: "聖盾",
  WINDFURY: "疾風",
  MEGA_WINDFURY: "超疾風",
  REBORN: "蘇り",
  VENOMOUS: "猛毒",
  POISONOUS: "毒",
  CLEAVE: "薙ぎ",
  STEALTH: "隠れ身",
  MAGNETIC: "磁力",
  RESILIENT: "不屈",
};

export function kwLabel(k: string) {
  return KW_SHORT[k] ?? k;
}

/** A minion, spell, trinket or other card from a view. */
export function Card({
  c,
  selected,
  onClick,
  children,
  compact,
  highlight,
}: {
  c: Json;
  selected?: boolean;
  onClick?: () => void;
  children?: ReactNode;
  compact?: boolean;
  highlight?: "attacker" | "defender";
}) {
  const isMinion = c.atk !== undefined && c.hp !== undefined && c.type !== "spell" && c.kind !== "tavern_spell";
  const classes = [
    "card",
    c.golden ? "golden" : "",
    selected ? "selected" : "",
    c.implemented === false ? "unimplemented" : "",
    highlight ?? "",
    onClick ? "clickable" : "",
  ].join(" ");
  const temp = (c.temp_atk ?? 0) !== 0 || (c.temp_hp ?? 0) !== 0;
  return (
    <div className={classes} onClick={onClick} title={`${c.id}${c.eid !== undefined ? ` (eid ${c.eid})` : ""}`}>
      <div className="card-head">
        {c.tier ? <span className="tier">★{c.tier}</span> : null}
        <span className="name">{c.name}</span>
      </div>
      {!compact && c.text ? (
        <div className={`text ${c.live_text ? "live" : ""}`} dangerouslySetInnerHTML={{ __html: c.text }} />
      ) : null}
      <div className="chips">
        {(c.keywords ?? []).map((k: string) => (
          <span key={k} className="chip kw">
            {kwLabel(k)}
          </span>
        ))}
        {(c.races ?? []).filter((r: string) => r !== "NONE").map((r: string) => (
          <span key={r} className="chip race">
            {r}
          </span>
        ))}
        {c.implemented === false ? <span className="chip warn">未実装</span> : null}
        {c.mission ? (
          <span className="chip">
            任務 {c.mission.progress}/{c.mission.goal}
            {c.mission.done ? " ✓" : ""}
          </span>
        ) : null}
        {(c.attached ?? []).map((a: Json, i: number) => (
          <span key={i} className="chip attach" title={a.text}>
            +{a.name}
          </span>
        ))}
        {c.price !== undefined && c.price !== null ? <span className="chip gold">{c.price}g</span> : null}
        {c.frozen ? <span className="chip frozen">凍結</span> : null}
        {c.counter ? <span className="chip">count {c.counter}</span> : null}
      </div>
      {isMinion ? (
        <div className="stats">
          <span className="atk">{c.atk}</span>
          <span className={`hp ${c.max_hp !== undefined && c.hp < c.max_hp ? "damaged" : ""}`}>{c.hp}</span>
          {temp ? (
            <span className="temp">
              (一時 +{c.temp_atk}/+{c.temp_hp})
            </span>
          ) : null}
        </div>
      ) : null}
      {children ? <div className="card-actions">{children}</div> : null}
    </div>
  );
}

export function Zone({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="zone">
      <div className="zone-title">
        <span>{title}</span>
        {extra}
      </div>
      <div className="zone-cards">{children}</div>
    </section>
  );
}
