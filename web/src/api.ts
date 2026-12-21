// Thin client for the tavern-workbench server (`server/src`). Views are the engine's
// `taverngym::debug::view` JSON, kept loosely typed on purpose: the engine adds fields often.

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Json = any;

export interface Bundle {
  id: number;
  seat: number;
  view: Json;
  legal: { a: number; name: string }[];
  /** Pick probabilities per Tavern slot, when the server has a pick model (else null). */
  pick?: { probs: (number | null)[] | null; model: Json } | null;
  seats: Json[];
  log: string[];
  log_total: number;
  journal: Json[];
  seed: number;
  config: Json;
  result?: Json;
  scenario?: Json;
}

export interface Meta {
  engine_version: string;
  game_version: string;
  server_rules_version: string;
  keywords: string[];
  races: string[];
  default_config: Json;
}

export interface CardInfo {
  cid: number;
  id: string;
  name: string;
  text: string;
  kind: string;
  tier: number;
  cost: number;
  atk: number;
  hp: number;
  races: string[];
  implemented: boolean;
  in_pool: boolean;
  scripted: boolean;
  golden_id: string | null;
  normal_id: string | null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: Json;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`${res.status}: ${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(data?.error ?? `${res.status}`);
  return data as T;
}

export const api = {
  meta: () => call<Meta>("GET", "/meta"),
  catalog: () => call<CardInfo[]>("GET", "/catalog"),
  create: (seed: number, config: Json | null, journal: Json[], p: number) =>
    call<Bundle>("POST", "/sessions", { seed, config, journal, p }),
  get: (id: number, p: number) => call<Bundle>("GET", `/sessions/${id}?p=${p}`),
  op: (id: number, op: Json, p: number) => call<Bundle>("POST", `/sessions/${id}/op`, { op, p }),
  ops: (id: number, ops: Json[], p: number) => call<Bundle>("POST", `/sessions/${id}/ops`, { ops, p }),
  remove: (id: number) => call<Json>("DELETE", `/sessions/${id}`),
  undo: (id: number, p: number) => call<Bundle>("POST", `/sessions/${id}/undo?p=${p}`),
  recipe: (id: number) => call<Json>("GET", `/sessions/${id}/journal`),
  stateUrl: (id: number) => `/api/sessions/${id}/state`,
  scenarios: () => call<Json[]>("GET", "/scenarios"),
  scenario: (name: string) => call<Json>("GET", `/scenarios/${encodeURIComponent(name)}`),
  saveScenario: (name: string, body: Json) =>
    call<Json>("PUT", `/scenarios/${encodeURIComponent(name)}`, body),
  deleteScenario: (name: string) => call<Json>("DELETE", `/scenarios/${encodeURIComponent(name)}`),
  traces: () => call<Json[]>("GET", "/traces"),
  trace: (name: string) => call<Json>("GET", `/traces/${encodeURIComponent(name)}`),
  loadScenario: (name: string, p: number) =>
    call<Bundle>("POST", `/scenarios/${encodeURIComponent(name)}/load?p=${p}`),
};

/** Flat action indices, from the view's `actions` table. */
export function actions(view: Json) {
  const A = view.actions;
  return {
    end: A.END as number,
    refresh: A.REFRESH as number,
    freeze: A.FREEZE as number,
    upgrade: A.UPGRADE as number,
    darkGift: A.DARK_GIFT as number,
    cancel: A.CANCEL as number,
    heroPower: (slot: number) => A.HERO_POWER + slot,
    buy: (i: number) => A.BUY + i,
    sell: (i: number) => A.SELL + i,
    activate: (i: number) => A.ACTIVATE + i,
    choose: (i: number) => A.CHOOSE + i,
    play: (hand: number, pos: number) => A.PLAY + hand * A.N_POS + pos,
    magnetize: (hand: number, board: number) => A.MAGNETIZE + hand * A.N_BOARD + board,
    move: (from: number, to: number) => A.MOVE + from * A.N_BOARD + to,
  };
}

export const legal = (view: Json, a: number) => view.mask?.[a] === 1;
