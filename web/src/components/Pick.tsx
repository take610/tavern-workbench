import type { Bundle } from "../api";

/**
 * Pick probabilities from the replay-trained model (FreshTavern `taverngym.pick`), when the
 * server loaded one: for each Tavern slot, the chance a human buys that card if they buy one
 * now.
 */
export function pickProb(b: Bundle, i: number): number | null {
  return b.pick?.probs?.[i] ?? null;
}

/** A chip for Tavern slot `i`; the most likely slot is highlighted. */
export function PickChip({ b, i }: { b: Bundle; i: number }) {
  const p = pickProb(b, i);
  if (p === null) return null;
  const top = Math.max(...(b.pick?.probs ?? []).map((x) => x ?? 0));
  return (
    <span
      className={`chip pick ${p === top ? "top" : ""}`}
      title="人間のリプレイから学習したモデルで、今どれか1枚を買うならこのカードを選ぶ確率"
    >
      ピック {(p * 100).toFixed(0)}%
    </span>
  );
}

/** The model's name and training data, for a zone title. */
export function PickInfo({ b }: { b: Bundle }) {
  const m = b.pick?.model;
  if (!m) return null;
  const games = m.meta?.games;
  return (
    <span className="dim pick-info" title={m.path}>
      ピック確率: {m.variant}
      {games ? `・リプレイ ${games} 試合` : ""}
      {m.unknown_cards ? `・未知のカード ${m.unknown_cards}` : ""}
    </span>
  );
}
