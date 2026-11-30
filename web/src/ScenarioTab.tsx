import { useEffect, useState } from "react";
import { api } from "./api";
import type { Bundle, Json } from "./api";

/** Save the current setup (seed + config + journal) under a name, and load saved ones. */
export function ScenarioTab({
  b,
  onLoaded,
  onError,
  defaultKind,
}: {
  b: Bundle;
  onLoaded: (b: Bundle) => void;
  onError: (e: unknown) => void;
  defaultKind: "tavern" | "combat";
}) {
  const [list, setList] = useState<Json[]>([]);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [kind, setKind] = useState<"tavern" | "combat">(defaultKind);
  const [filter, setFilter] = useState("");
  const [msg, setMsg] = useState("");
  const refresh = () => api.scenarios().then(setList).catch(onError);
  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => setKind(defaultKind), [defaultKind]);

  const save = async () => {
    if (!name.trim()) return setMsg("名前を入れてください");
    if (list.some((s) => s.name === name.trim()) && !confirm(`「${name}」を上書きしますか?`)) return;
    try {
      const r = await api.recipe(b.id);
      await api.saveScenario(name.trim(), { ...r, description: desc, kind, seat: b.seat });
      setMsg(`「${name}」を保存しました`);
      refresh();
    } catch (e) {
      onError(e);
    }
  };
  const load = async (n: string) => {
    try {
      const nb = await api.loadScenario(n, b.seat);
      onLoaded(nb);
      setMsg(`「${n}」を読み込みました`);
    } catch (e) {
      onError(e);
    }
  };
  const remove = async (n: string) => {
    if (!confirm(`「${n}」を削除しますか?`)) return;
    await api.deleteScenario(n).catch(onError);
    refresh();
  };
  const download = async (n: string) => {
    const s = await api.scenario(n).catch(onError);
    if (!s) return;
    const blob = new Blob([JSON.stringify(s, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${n}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importFile = async (f: File) => {
    try {
      const s = JSON.parse(await f.text());
      const n = (s.name as string | undefined) ?? f.name.replace(/\.json$/, "");
      await api.saveScenario(n, s);
      setMsg(`「${n}」を取り込みました`);
      refresh();
    } catch (e) {
      onError(e);
    }
  };

  const shown = list.filter(
    (s) => !filter || s.name.includes(filter) || (s.description ?? "").includes(filter),
  );
  return (
    <div className="split">
      <div className="main-col">
        <div className="box">
          <h4>保存したシナリオ</h4>
          <div className="form">
            <input placeholder="絞り込み" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <label className="file-btn">
              JSONを取り込む
              <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
            </label>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>名前</th>
                <th>種類</th>
                <th>説明</th>
                <th>手順</th>
                <th>保存日時</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.name}>
                  <td>
                    <b>{s.name}</b>
                  </td>
                  <td>{s.kind === "combat" ? "戦闘" : "酒場"}</td>
                  <td className="desc">{s.description}</td>
                  <td>{s.steps}</td>
                  <td className="dim">{s.saved_at ? new Date(s.saved_at * 1000).toLocaleString("ja-JP") : ""}</td>
                  <td className="nowrap">
                    <button className="primary" onClick={() => load(s.name)}>
                      読み込む
                    </button>
                    <button onClick={() => download(s.name)}>JSON</button>
                    <button className="danger" onClick={() => remove(s.name)}>
                      削除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 ? <div className="dim">まだありません。</div> : null}
        </div>
      </div>
      <div className="side-col">
        <div className="box">
          <h4>今の状態を保存</h4>
          <p className="dim">
            seed・ルール設定・ここまでの操作手順({b.journal.length}件)を保存します。読み込むと同じ手順を最初から再生するので、エンジンを更新しても使えます。
          </p>
          <div className="form col">
            <input placeholder="名前(例: 蘇り+聖盾の順番)" value={name} onChange={(e) => setName(e.target.value)} />
            <textarea placeholder="説明・確認したいこと" value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} />
            <div className="form">
              <label className="check">
                <input type="radio" checked={kind === "tavern"} onChange={() => setKind("tavern")} />
                酒場
              </label>
              <label className="check">
                <input type="radio" checked={kind === "combat"} onChange={() => setKind("combat")} />
                戦闘
              </label>
              <span className="dim">表示する席: {b.seat}</span>
            </div>
            <button className="primary" onClick={save}>
              保存
            </button>
            {msg ? <div className="ok">{msg}</div> : null}
          </div>
        </div>
        <div className="box">
          <h4>操作手順(ジャーナル)</h4>
          <ol className="journal">
            {b.journal.map((op, i) => (
              <li key={i}>{describe(op)}</li>
            ))}
          </ol>
          <a href={api.stateUrl(b.id)} download={`state-${b.id}.json`}>
            エンジンの状態をそのままダウンロード(state_json)
          </a>
        </div>
      </div>
    </div>
  );
}

export function describe(op: Json): string {
  switch (op.op) {
    case "quick_start":
      return `クイックスタート(席 ${op.seat}${op.hero ? `, ${op.hero}` : ""})`;
    case "step":
      return `席${op.p}: 行動 #${op.action}`;
    case "bot":
      return `席${op.p}: botが行動`;
    case "end_turn_all":
      return `ターン終了 → 戦闘(席${op.p})`;
    case "debug": {
      const { cmd, ...rest } = op.cmd;
      return `${cmd} ${JSON.stringify(rest)}`;
    }
    default:
      return JSON.stringify(op);
  }
}
