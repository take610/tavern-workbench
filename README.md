# Tavern Workbench

[TavernGym (AutoTavern / FreshTavern)](https://github.com/take610/FreshTavern) のエンジン実装を、ブラウザのGUIで手動テストするためのツールです。

- **酒場テスト**: 好きな席の酒場をそのまま操作します(購入・売却・配置・移動・ヒーローパワー・発見などの選択)。デバッグパネルで、カードの追加、ステータスやキーワードの書き換え、ゴールドやTierの変更ができます。
- **戦闘テスト**: 2つの席の盤面を組み、戦闘を何回でもシミュレートして勝率と平均ダメージを出します。1戦目はリプレイでフレームごとに確認できます。直前のターンの実戦のリプレイも見られます。
- **シナリオの保存・読込**: 今の状態を名前付きで `scenarios/<名前>.json` に保存します。保存するのは seed・ルール設定・操作手順(ジャーナル)で、読み込むと最初から再生します。生の状態ダンプではないので、エンジンのカード表が変わっても(使ったカードが残っていれば)読み込めます。
- **元に戻す**: 直前の操作を取り消します(ジャーナルを1つ減らして再生)。
- **ログ**: エンジンのイベントログ。

## 構成

```
server/   Rust (axum)。taverngym クレートを直接リンクし、/api を提供
web/      React + TypeScript (Vite)。ビルド結果 web/dist をサーバーが配信
scenarios/ 保存したシナリオ
```

エンジンは `Cargo.toml` で FreshTavern の `main` ブランチを git 依存にしています。画面に出る情報は、エンジンの `taverngym::debug::view` と debug コマンド(`DebugCmd`)をそのまま使っています。

## 使い方

必要なもの: Rust 1.98 以上(`rust-toolchain.toml` で固定)、Node.js 20 以上。

```sh
cd web && npm install && npm run build && cd ..
cargo run --release
# → http://127.0.0.1:5170 を開く
```

オプション: `--port 5170`、`--scenarios <フォルダ>`、`--web <ビルド済みUIのフォルダ>`。

UIを触りながら開発するときは、サーバーを `cargo run` で起動したまま、別のターミナルで `cd web && npm run dev` を実行し、http://127.0.0.1:5173 を開きます(`/api` は 5170 に転送されます)。

## ローカルのエンジンを使う

未pushのブランチなど、手元のエンジンで試すときは `.cargo/config.toml` のコメントを外し、パスを手元の FreshTavern に合わせます。

```toml
[patch."https://github.com/take610/FreshTavern"]
taverngym = { path = "../freshtavern/crates/taverngym" }
```

別のブランチを使う場合は `Cargo.toml` の `branch = "main"` を書き換えて `cargo update -p taverngym` を実行します。

## API

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | `/api/meta` | エンジンのバージョン、キーワード一覧、既定のルール設定 |
| GET | `/api/catalog` | 全カード |
| POST | `/api/sessions` | 新しいゲーム `{seed, config?, journal?, p?}` |
| GET | `/api/sessions/{id}?p=` | 席 p のビュー、合法手、席一覧、ログ、ジャーナル |
| POST | `/api/sessions/{id}/op` | 操作 `{op, p}`(下記) |
| POST | `/api/sessions/{id}/undo` | 直前の操作を取り消す |
| GET | `/api/sessions/{id}/journal` | 保存用のレシピ(seed・設定・ジャーナル) |
| GET | `/api/sessions/{id}/state` | エンジンの状態そのもの(`Game` のJSON) |
| GET | `/api/scenarios` | 保存したシナリオの一覧 |
| GET/PUT/DELETE | `/api/scenarios/{name}` | シナリオの取得・保存・削除 |
| POST | `/api/scenarios/{name}/load` | シナリオを再生して新しいセッションを作る |

操作 (`op`):

- `{"op":"quick_start","seat":0,"hero":null}` 全員のヒーロー選択を済ませ、席 `seat` の行動回数制限を外す
- `{"op":"step","p":0,"action":8}` 合法手(フラットな行動番号)
- `{"op":"debug","cmd":{"cmd":"add_minion","p":0,"zone":"board","card":"BGS_004"}}` エンジンの debug コマンド
- `{"op":"bot","p":3}` その席を bot に進めさせる
- `{"op":"end_turn_all","p":0}` 他の席を bot が終え、席 p もターンを終える(戦闘まで進む)

`combat_preview` は状態を変えないのでジャーナルに残りません。
