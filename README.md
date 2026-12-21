# Tavern Workbench

[TavernGym (AutoTavern / FreshTavern)](https://github.com/take610/FreshTavern) のエンジン実装を、ブラウザのGUIで手動テストするためのツールです。

- **酒場テスト**: 好きな席の酒場をそのまま操作します(購入・売却・配置・移動・ヒーローパワー・発見などの選択)。デバッグパネルで、カードの追加、ステータスやキーワードの書き換え、ゴールドやTierの変更ができます。
- **戦闘テスト**: 2つの席の盤面を組み、戦闘を何回でもシミュレートして勝率と平均ダメージを出します。1戦目はリプレイでフレームごとに確認できます。直前のターンの実戦のリプレイも見られます。
- **シナリオの保存・読込**: 今の状態を名前付きで `scenarios/<名前>.json` に保存します。保存するのは seed・ルール設定・操作手順(ジャーナル)で、読み込むと最初から再生します。生の状態ダンプではないので、エンジンのカード表が変わっても(使ったカードが残っていれば)読み込めます。
- **元に戻す**: 直前の操作を取り消します(ジャーナルを1つ減らして再生)。
- **エージェント観戦**: 学習済みエージェントの1試合を、決定ごとにたどります(下記)。
- **ログ**: エンジンのイベントログ。

## エージェント観戦

FreshTavern の学習パイプライン(`python -m taverngym.rl`)で作ったモデルの試合を記録し、このタブで見ます。

```sh
# FreshTavern 側で1試合を記録する(席0がモデル、他の7席はスクリプトbot)
python -m taverngym.rl trace runs/ppo/final.pt --seed 7 --out ../tavern-workbench/traces/ppo-seed7.json
```

`traces/` フォルダ(`--traces` で変更可)に置いたトレースが一覧に出ます。「ファイルを開く」で直接読むこともできます。

- **グラフ**: 価値ヘッドの予想順位と体力+アーマーの推移。オレンジの点はスクリプトbotと違う行動を選んだ決定です。クリックでその決定に移動します。
- **決定**: 選んだ行動とその確率、価値、方策のエントロピー、同じ局面で bot が選ぶ行動、全合法手の確率。
- **局面**: その決定の直前の酒場・盤面・手札を、エンジンでジャーナルを再生して再現します。各カードにはそのカードに関わる行動(買う・売る・使う…)の確率が出ます。前のターンの戦闘はリプレイで見られます。
- **この局面を酒場テストで開く**: その時点から通常のセッションを作るので、別の手を試せます。
- 操作: ← → で前後の決定、Shift+← → でターン単位。

トレースはエンジンでの再生が前提なので、記録したときと同じエンジン(カード表)で見てください。

## ピック確率

FreshTavern の `taverngym.pick` で人間のリプレイから学習したピックモデルを読み込むと、酒場テストとエージェント観戦のショップの各カードに「ピック ○%」が出ます。今どれか1枚を買うなら、人間がそのカードを選ぶ確率です(買うかどうかの確率ではありません)。一番高いカードは塗りつぶしで表示します。

```sh
# FreshTavern 側でモデルを学習して書き出す
python -m taverngym.pick export --data runs/replays.npz --out ../tavern-workbench/pick_model.json
```

サーバーは起動時に作業フォルダの `pick_model.json` を読みます(`--pick-model <ファイル>` で変更可)。ファイルがなければピック確率は出ません。計算はサーバー側(`server/src/pick.rs`)で、エンジンの観測(学習時と同じ符号化)から行います。

## 構成

```
server/   Rust (axum)。taverngym クレートを直接リンクし、/api を提供
web/      React + TypeScript (Vite)。ビルド結果 web/dist をサーバーが配信
scenarios/ 保存したシナリオ
traces/    エージェントのトレース(FreshTavern の taverngym.rl trace が書く)
```

エンジンは `Cargo.toml` で FreshTavern の `main` ブランチを git 依存にしています。画面に出る情報は、エンジンの `taverngym::debug::view` と debug コマンド(`DebugCmd`)をそのまま使っています。

## 使い方

必要なもの: Rust 1.98 以上(`rust-toolchain.toml` で固定)、Node.js 20 以上。

```sh
cd web && npm install && npm run build && cd ..
cargo run --release
# → http://127.0.0.1:5170 を開く
```

オプション: `--port 5170`、`--scenarios <フォルダ>`、`--traces <フォルダ>`、`--web <ビルド済みUIのフォルダ>`、`--pick-model <ピックモデルのJSON>`。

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
| POST | `/api/sessions/{id}/ops` | 複数の操作をまとめて実行 `{ops, p}`(どれかが失敗したら全部取り消し) |
| POST | `/api/sessions/{id}/undo` | 直前の操作を取り消す |
| GET | `/api/sessions/{id}/journal` | 保存用のレシピ(seed・設定・ジャーナル) |
| GET | `/api/sessions/{id}/state` | エンジンの状態そのもの(`Game` のJSON) |
| GET | `/api/traces` | `traces/` にあるエージェントのトレースの一覧 |
| GET | `/api/traces/{name}` | トレース1件 |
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
