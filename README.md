# BodyParts3D Anatomy Viewer

BodyParts3Dの3D人体モデルをブラウザで閲覧するための、Vue.jsベースの個人開発プロジェクト。

最初のマイルストーンでは、BodyParts3Dの実際の3Dモデルをローカル環境で読み込み、ブラウザ上で回転・拡大・選択できるサンプルアプリを作成する。

将来的には、筋肉や骨の検索、症状の記録、LLMによる解剖学的な関連部位の可視化に発展させる。

## 1. プロジェクトの目的

このプロジェクトの最終的な目標は、Webとモバイルの両方で利用できる、LLM連携型のインタラクティブな3D人体アトラスを開発することである。

想定する利用例：

- 人体の骨・筋肉を3Dで閲覧する。
- 個々の筋肉を選択して名称や情報を確認する。
- 痛みの位置や症状を記録する。
- セラピストから聞いた仮説を記録する。
- LLMに関連する筋肉や構造を提案してもらい、3D上で色分けする。

ただし、**最初のサンプルアプリではLLM連携や症状記録を実装しない**。

まずはBodyParts3Dのモデルを正しく表示できることを最優先とする。

## 2. 技術スタック

| 用途 | 技術 |
|---|---|
| フロントエンド | Vue 3 |
| 開発言語 | TypeScript |
| ビルド・開発サーバー | Vite |
| 3Dレンダリング | Three.js |
| 3D操作 | OrbitControls |
| OBJ読み込み | OBJLoader |
| スタイリング | CSS |
| パッケージ管理 | npm |
| 解剖学3Dデータ | BodyParts3D 4.0 |

### Vue.jsを採用する理由

Vueのコンポーネントとリアクティブな状態管理を利用して、3Dビューアと周辺UIを分離できるため。

### Three.jsを採用する理由

BodyParts3Dが提供するWavefront OBJ形式を扱いやすく、カメラ操作、マウスによるオブジェクト選択、色や透明度の変更を実装できるため。

### Phaserについて

Phaserも検討対象だが、今回の主要機能は3D解剖学モデルの閲覧である。

Phaserは2Dゲーム開発を主な用途としているため、初期バージョンでは採用しない。

将来的にゲーム的な操作や2Dインタラクションが必要になった場合に再検討する。

## 3. 最初のマイルストーン：MVP-0

### 目標

**ローカルのブラウザで、BodyParts3Dの実際のOBJモデルを表示・操作できること。**

### 必須機能

- [ ] Vue 3 + TypeScript + Viteのプロジェクトを作成する。
- [ ] Three.jsを導入する。
- [ ] BodyParts3Dの公式OBJデータを取得する。
- [ ] 実際のOBJファイルを最低1つ表示する。
- [ ] マウス操作で3Dモデルを回転できる。
- [ ] ホイールまたはトラックパッドで拡大・縮小できる。
- [ ] モデルをクリックして選択できる。
- [ ] 選択したモデルの色が変わる。
- [ ] 選択中のモデル名またはファイルIDを画面に表示する。
- [ ] カメラと選択状態を初期化するボタンを用意する。
- [ ] `npm run dev` でローカルサーバーを起動できる。
- [ ] `npm run build` が成功する。

### できれば実装する機能

- [ ] ローディング表示
- [ ] モデル読み込み失敗時のエラーメッセージ
- [ ] グリッドまたは座標軸の表示切り替え
- [ ] スマートフォン画面でも操作できるレスポンシブレイアウト
- [ ] 2つ以上のOBJモデルを同時に表示する機能

### 今回は実装しない機能

- LLM API連携
- ユーザー認証
- データベース
- 症状の保存
- 全身のモデルの一括読み込み
- 解剖学的な関連性の自動推論
- 筋肉の動作シミュレーション
- ネイティブモバイルアプリ

## 4. BodyParts3Dデータの取得

### 公式データソース

- ダウンロードページ: https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/download.html
- データの説明: https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README.html

初期バージョンでは以下のファイルを使用する。

| ファイル | 用途 |
|---|---|
| `isa_BP3D_4.0_obj_99.zip` | 3Dモデル（OBJ形式、約136 MB） |
| `isa_parts_list.txt` | 解剖構造のIDと名称の対応 |
| `isa_element_parts.txt` | 複合的な解剖構造とELEMENTメッシュの対応 |

`isa_BP3D_4.0_obj_99.zip` は99%ポリゴン削減版のため、初期のWeb表示検証に使用する。

### 取得・配置の方針

1. 公式サイトから必要なデータを取得する。
2. ZIPファイルをローカルで展開する。
3. OBJファイルの一覧とファイルサイズを確認する。
4. 表示検証に適したOBJファイルを1つ選ぶ。
5. 選んだファイルを `public/models/sample.obj` として配置する。
6. 元のファイル名、出典、対応する解剖構造を記録する。

**重要：BodyParts3Dの実データを使用すること。**

Three.jsのBoxGeometryやSphereGeometryなどで作成したダミーモデルを、BodyParts3Dの代わりとして扱ってはならない。

表示検証用の一時的なダミー形状を使用することは許容するが、その場合は明示し、MVP-0の完了とは判定しない。

### データ取得時の注意

BodyParts3Dでは、解剖学的な概念ID（FMA ID）と、実際のOBJファイルIDが必ずしも一致しない。

複数のELEMENTメッシュを組み合わせて1つの解剖構造を表現する場合もある。

そのため、IDとモデルの対応は公式の名称表・ELEMENT構成表を使って確認すること。

不明な対応関係を推測で埋めない。

## 5. プロジェクト構成案

初期構成は以下を目安とする。

```text
bodyparts3d-viewer/
├── README.md
├── package.json
├── index.html
├── vite.config.ts
├── tsconfig.json
├── .gitignore
│
├── public/
│   └── models/
│       └── sample.obj
│
├── src/
│   ├── main.ts
│   ├── App.vue
│   ├── style.css
│   │
│   ├── components/
│   │   └── AnatomyViewer.vue
│   │
│   └── lib/
│       └── anatomyModels.ts
│
├── docs/
│   └── data-sources.md
│
└── data/
    └── raw/
        └── （ダウンロードした元データ）
```

`data/raw/` はGitの管理対象から除外する。

`public/models/` には、ブラウザ表示に必要な最小限のデータのみ配置する。

ファイル構成は実装上の合理的な理由があれば変更してよい。

## 6. 開発環境のセットアップ

### 必要な環境

- Node.js（利用するViteがサポートするバージョン）
- npm
- Git
- モダンブラウザ（Chromeなど）

### Vueプロジェクトの作成

新規ディレクトリでの基本コマンド：

```bash
npm create vite@latest . -- --template vue-ts
npm install
```

既存の `README.md` がある場合は削除・上書きせず、必要に応じて一時ディレクトリで生成してファイルを移すこと。

### Three.jsの導入

```bash
npm install three
npm install -D @types/three
```

### 開発サーバーの起動

```bash
npm run dev
```

ターミナルに表示されたローカルURLをブラウザで開く。

通常は以下のようなURLになる。

```text
http://localhost:5173/
```

ポート番号が異なる場合は、Viteが実際に表示したURLを使用する。

### ビルド確認

```bash
npm run build
```

TypeScriptのエラーやビルドエラーがないことを確認する。

## 7. 3Dビューアの実装仕様

### AnatomyViewer.vue

Three.jsのシーンとレンダリング処理を担当するVueコンポーネント。

実装する内容：

1. Vueの `onMounted` でThree.jsのシーンを初期化する。
2. `WebGLRenderer` を作成する。
3. `PerspectiveCamera` を作成する。
4. `OrbitControls` を設定する。
5. `AmbientLight` または `HemisphereLight` と `DirectionalLight` を追加する。
6. `OBJLoader` で `/models/sample.obj` を読み込む。
7. 読み込んだモデルに表示用マテリアルを設定する。
8. `Box3` でモデル全体の境界ボックスを計算する。
9. モデルが画面内に収まるようにカメラ位置と注視点を調整する。
10. アニメーションループでレンダリングする。
11. `Raycaster` でクリックしたメッシュを検出する。
12. 選択メッシュの色を変更する。
13. Vueコンポーネント破棄時にリソースとイベントを適切に解放する。

### カメラの扱い

OBJモデルの寸法や原点が不明なため、固定のカメラ座標を前提にしない。

読み込んだモデルの境界ボックスから表示範囲を計算し、カメラの位置、near/far、OrbitControlsの注視点を適切に設定する。

将来複数の筋肉を組み合わせて表示するため、**各OBJの頂点座標を個別に原点へ移動してはならない**。

複数モデルを読み込む際は、元データの相対位置関係を保持すること。

### マウス操作

| 操作 | 動作 |
|---|---|
| 左ドラッグ | 回転 |
| ホイール | 拡大・縮小 |
| 右ドラッグ | 平行移動 |
| クリック | メッシュ選択 |
| リセットボタン | 初期カメラ位置・選択状態に戻す |

ドラッグ操作とクリック選択が競合しないようにする。

### モデル選択

選択中のメッシュは、他のメッシュと区別できる色で表示する。

選択を解除した場合は元の色に戻す。

メッシュの名称が不明な場合は、実際のファイルIDや内部メッシュ名を表示する。

解剖学的な日本語名を表示する場合は、公式データとの対応が確認できていることを条件とする。

### エラーハンドリング

モデルが存在しない、読み込みに失敗した、ファイル形式が不正などの場合には、ブラウザ上にエラーメッセージを表示する。

コンソールにエラーが出るだけの状態にはしない。

## 8. 初期画面の仕様

画面はシンプルな構成とする。

### ヘッダー

- アプリ名：BodyParts3D Anatomy Viewer
- データソースの表示

### メイン領域

- 3Dビューア
- モデルをドラッグして回転できる
- 背景は落ち着いた暗色または明色

### サイドパネル

- 読み込み中のモデル名
- 選択中のメッシュ名
- リセットボタン
- 簡単な操作説明

デスクトップでは3Dビューアとサイドパネルを横並びにし、狭い画面では縦並びにする。

見た目の作り込みより、モデルの視認性と操作性を優先する。

## 9. コーディング方針

- Vue 3のComposition APIを使用する。
- TypeScriptを使用する。
- `<script setup lang="ts">` を基本とする。
- Three.jsの処理はVueのUI処理から可能な範囲で分離する。
- 初期段階では不要な状態管理ライブラリを導入しない。
- 不必要に依存パッケージを増やさない。
- APIキーや秘密情報をソースコードに含めない。
- 3Dモデルは初期段階ではローカルファイルとして配信する。
- 読み込み時のサイズ変更・カメラ調整は実データを確認して実装する。
- コード内の説明や作業報告は日本語で記述する。

## 10. ライセンスとクレジット

BodyParts3D公式アーカイブの現行ライセンス表記は **Creative Commons Attribution 4.0 International（CC BY 4.0）**。

公式の英語クレジット：

> BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International

参照先：

- https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html
- https://creativecommons.org/licenses/by/4.0/

本プロジェクトでは、アプリ内または適切なクレジット画面に出典とライセンスを表示する。

OBJデータを変換・軽量化・加工した場合は、その変更内容も記録する。

古いデータセットや第三者の派生リポジトリを使用する場合は、適用されるライセンスが異なる可能性があるため、使用するファイルの条件を別途確認する。

## 11. コーディングエージェントへの作業指示

このREADMEを初期仕様書として、MVP-0を実装すること。

以下の順序で作業する。

### Step 1：環境構築

Vue 3 + TypeScript + Viteのプロジェクトを作成し、Three.jsを導入する。

### Step 2：BodyParts3Dデータの取得

公式サイトからBodyParts3D 4.0のOBJデータを取得する。

まず1つの実在するOBJモデルを選択し、ファイルが正常に読み込めることを確認する。

データ取得に失敗した場合は、その原因を報告すること。別の出典のデータやダミー形状を、説明なしに代用してはならない。

### Step 3：3Dビューアの実装

OBJLoaderでモデルを読み込み、Three.jsのシーンに表示する。

回転、拡大・縮小、カメラリセットを実装する。

### Step 4：モデル選択

Raycasterによるクリック選択と、選択色の変更を実装する。

### Step 5：UIの整備

モデル名、選択状態、操作説明、エラー表示を追加する。

### Step 6：動作確認

以下を確認する。

- `npm run dev` で起動できる。
- ブラウザで実際のBodyParts3Dモデルが表示される。
- 回転とズームが動作する。
- クリック選択と色変更が動作する。
- `npm run build` が成功する。

可能であればブラウザ自動化ツールで画面を開き、描画結果も確認する。

ブラウザでの確認が実行できない環境では、その点を明記する。

### Step 7：READMEの更新と作業報告

実装完了後、実際のセットアップ方法、使用したモデルの出典、起動方法、確認できた動作をREADMEに反映する。

報告には以下を含める。

- 実装した機能
- 使用した主要パッケージ
- 使用したBodyParts3Dモデルの元ファイル名
- 実行した確認コマンドと結果
- ブラウザでの表示確認結果
- 未解決の問題
- 次のマイルストーンに向けた提案

**実際に確認していない項目を「動作確認済み」と報告しないこと。**

<!-- ここから下はMVP-0の記録。MVP-1で「全身のモデルの一括読み込みは対象外」の制約を解除した（後述「15. 実装状況（MVP-1）」を参照）。 -->

## 12. MVP-0の完了条件

次のすべてを満たしたらMVP-0完了とする。

- [ ] Vueアプリがローカルで起動する。
- [ ] BodyParts3D由来の実際の3Dモデルが表示される。
- [ ] マウスで回転・拡大・縮小できる。
- [ ] モデルをクリックすると色が変わる。
- [ ] 選択中のモデルを識別できる。
- [ ] エラーなくビルドできる。
- [ ] データの出典とライセンスが記録されている。

## 13. 次のマイルストーン

### MVP-1：複数の解剖構造を表示する

> **達成済み（2026-11-03）**。当初案より範囲を広げ、全身の筋肉・骨格・神経を対象にした。詳細は「15. 実装状況（MVP-1）」を参照。

- 複数のOBJファイルを読み込む。→ 632 ELEMENT を段階ロードする。
- 筋肉と骨を同時に表示する。→ 筋肉・骨格・神経の3系統を独立に切り替える。
- 解剖学的な位置関係を保持する。→ 共通ルート回転のみで個別補正をしない。
- FMA IDとモデルを対応付ける。→ `public/atlas/catalog.json`。
- 日本語の筋肉名で検索する。→ 部位リストで日英・ID検索。
- 部位ごとに表示・非表示・透明度を変更する。→ 概念単位の override。

当初の「腰部・骨盤・臀部・大腿後面のみ」から、全身へ拡張した。

### MVP-2：LLM連携

- 自由文で症状や仮説を入力する。
- LLMが関連する解剖構造の候補を返す。
- 返されたIDをアプリ側で検証する。
- 対応する3Dモデルをハイライトする。
- 解剖学的事実と臨床的仮説を区別する。

### MVP-3：症状・仮説の記録

- 症状をローカルに保存する。
- 日付ごとに記録を管理する。
- 3D表示状態を保存・復元する。
- 複数の仮説を比較する。

## 14. 注意事項

BodyParts3Dは人体の参照用解剖学データであり、個人の身体の形状や医学的状態を再現するものではない。

本プロジェクトは個人の学習・可視化を目的とし、医学的な診断や治療の判断を自動化するものではない。

## 15. 実装状況（MVP-1）

2026-11-03 時点の実装内容。MVP-0 の単一モデル表示から、全身アトラスへ拡張した。
検証の詳細は [docs/verification.md](./docs/verification.md)、収録範囲は [docs/atlas-coverage.md](./docs/atlas-coverage.md)、
データの出典とID対応は [docs/data-sources.md](./docs/data-sources.md)、表示例の根拠は [docs/explanation-presets.md](./docs/explanation-presets.md)。

### 到達点

| 系統 | 公開概念数 | 公開ELEMENT数 | 容量 |
| --- | ---: | ---: | ---: |
| 筋肉 | 380 | 403 | 172.9 MB |
| 骨格 | 200 | 203 | 31.8 MB |
| 神経 | 26 | 26 | 1.8 MB |
| 合計 | 606 | 632 | 206.5 MB |

数値は `npm run prepare:atlas` が `public/atlas/catalog.json` と `docs/atlas-coverage.md` に出力した実測値。

- 頭部から足部までの筋肉・骨格を閲覧できる。数個のサンプルを並べた状態ではない。
- 神経は BodyParts3D 4.0 に収録された頭蓋神経枝 26 ELEMENT のみ。未収録は未収録として UI と文書に明示する。

### データ準備

公式配布物からカタログと公開モデルを生成する。手作業のID対応表は作らない。

```bash
npm run prepare:atlas
# 入力位置を変える場合
npm run prepare:atlas -- --data-root data/raw --curation data/curation --out public --docs docs
```

| 入力 | 用途 |
| --- | --- |
| `data/raw/extra/isa_parts_list_ja.txt` | 概念ID・表現ID・英語名・漢字・かな |
| `data/raw/extra/isa_inclusion_relation_list.txt` | IS-A 階層（系統・領域の判定） |
| `data/raw/isa_element_parts.txt` | COMPOUND 概念 → ELEMENT |
| `data/raw/extracted/isa_BP3D_4.0_obj_99/*.obj` | 99%削減版ポリゴン |
| `data/curation/*.json` | 系統・領域・表層深層・既知欠落の明示対応と根拠 |

出力は `public/atlas/catalog.json`、`public/models/atlas/<ELEMENT ID>.obj`、`docs/atlas-coverage.md`。
参照先の欠落・空 geometry・非有限座標があればコマンドは失敗終了する。raw 全体は public へコピーしない。

### 操作

| 操作 | 内容 |
| --- | --- |
| 筋肉 / 骨格 / 神経 | 系統ごとに ON/OFF と不透明度。OFF は破棄せず非表示にするだけ |
| 部位リスト | 日本語・英語・FMA ID で検索、系統・身体領域・左右で絞り込み、40件ずつページ送り |
| 部位ごとの操作 | 表示/非表示、不透明度（系統に従う / 100 / 60 / 30 / 15%）、注目の追加・解除 |
| 表層筋を透過 | 確認済みの表層筋のみ 0.15 にする。未分類は透過しない |
| 注目以外の筋肉を薄く | 注目外の筋肉を 0.08 にする |
| 注目のみ表示 | 注目集合以外の筋肉を表示しない（透過の破綻がある場合の補助手段） |
| 注目部位を画面に収める | 注目集合の全 ELEMENT が入る位置へ約500msで移動 |
| 視点 | 前面 / 背面 / 左側面 / 右側面。現在の距離を保って向きだけ変える |
| 全身へ戻る | 表示設定を変えずに可視の全身へフィット |
| 表示設定を初期化 | 注目・部位 override・透過・系統を初期値へ戻して全身表示 |
| 説明用プリセット | 「背中・左臀部・左大腿後面」を段階ごと、または3段階まとめて表示 |

### 表示状態の優先順位

`src/lib/displayState.ts` の `resolveElementStyle()` が唯一の判定箇所（純粋関数）。

1. 有効な系統が無い、または明示非表示の概念から展開した ELEMENT は非表示。注目や選択で OFF を解除しない。
2. 部位の明示 opacity があれば採用。複数概念が競合する場合は非表示優先・opacity は最小値。
3. 部位 opacity 未指定なら、注目 ELEMENT は opacity=1・注目色。
4. それ以外の筋肉は、「注目以外を薄く」なら 0.08、表層透過なら確認済み表層のみ 0.15。
5. それ以外は有効系統 opacity の最大値（0〜1 に制限）。
6. 選択中は色だけ変え、非表示や opacity を解除しない。

透明度は `opacity < 1` のとき `transparent=true, depthWrite=false`、不透明に戻すとき `transparent=false, depthWrite=true`（切替時に `needsUpdate`）。

### 説明用プリセットの編集

`src/data/explanationPresets.ts` を編集する。`conceptIds` には、`isa_parts_list.txt` と `isa_element_parts.txt` で確認した FMA ID のみを書く。
`tests/catalog.test.ts` が ID と公式英語名の一致、ELEMENT の存在を検証するので、誤った ID は `npm test` で落ちる。

### 主要ファイル

| ファイル | 責務 |
| --- | --- |
| `scripts/prepare-atlas.mjs` | データ照合・公開モデル生成・カタログ生成・収録範囲ドキュメント生成 |
| `src/lib/anatomyModels.ts` | カタログ型・取得・整合検査 |
| `src/lib/atlasLoader.ts` | 重複排除・並列数4のロードキュー・再試行・キャンセル |
| `src/lib/displayState.ts` | 表示状態型と `resolveElementStyle()` / `collectLoadPlan()` |
| `src/lib/cameraFit.ts` | 対象 bounds の和集合・画角から距離・視点方向 |
| `src/lib/anatomicalDirections.ts` | 共通ルート回転と前後左右の校正値 |
| `src/lib/createAnatomyViewer.ts` | Three.js 実体・段階ロード・選択・カメラ補間・dispose |
| `src/components/AnatomyViewer.vue` | displayState の watch と viewer API の橋渡し |
| `src/components/AtlasControls.vue` | 系統・透過・視点・初期化 |
| `src/components/StructureBrowser.vue` | 検索・絞り込み・部位操作 |
| `src/data/explanationPresets.ts` | 確認済み ID のみの表示例 |

### 必要環境とコマンド

Node.js v24.19.0 / npm 11.17.0 で動作確認。

```bash
npm install           # 依存導入
npm run prepare:atlas # カタログと公開モデルの生成（初回と入力変更時）
npm run dev           # 開発サーバー（http://localhost:5173/）
npm run build         # vue-tsc の型検査 + vite build
npm run preview       # dist/ の確認（http://localhost:4173/）
npm test              # vitest（表示優先順位・bounds・ロードキュー・カタログ整合）
```

### 既知の制約

- 神経は頭蓋神経枝 26 ELEMENT のみ。脊髄神経・腕神経叢・坐骨神経などは収録されていない。
- 表層／深層は公式分類が存在しないため `data/curation/muscle-depth.json` の明示対応。根拠は標準的な肉眼解剖の記載。
- 通常の透過描画のため、凹形状では交差面の前後関係が破綻しうる。読めない場合は「注目のみ表示」を使う。
- 未収録の主要概念（広背筋、腹直筋、咬筋など）は `data/curation/known-gaps.json` と `docs/atlas-coverage.md` を参照。
- 公開モデルは 632 ファイル・206.5 MB。初回表示はネットワークとデバイス性能に依存する。
- パフォーマンス（FPS・転送量）とタッチ実機の計測は未実施。手順は `docs/verification.md` を参照。

---

**現在の優先事項：MVP-2（LLM連携）に進む前に、実データでの説明フローの使い勝手を確認する。**
