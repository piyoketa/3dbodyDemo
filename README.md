# BodyParts3D Anatomy Viewer
## このアプリは何？
筋肉・骨格などを表示する3D人体アトラスです。
将来的には、LLMと連携しながら、筋肉の痛みや姿勢の悪化などに対するセルフケアの学習やアドバイスを受けられるアプリにしたいです。

## デモ画面の起動手順

コマンドはリポジトリのルートで実行してください。

### npm で起動する（Windows PowerShell でも利用可能）

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

ブラウザで **http://127.0.0.1:5173/** を開きます。

### 表示モード

ヘッダーの切り替えで2つのモードを排他的に表示します（初期は軽量GLB）。

| モード | 内容 |
| --- | --- |
| 軽量GLB（試用） | 配布済みの軽量な全身筋肉＋皮膚ガイド。クリックまたは筋肉リストで部位を選び、「対象へ寄る」「対象のみ表示」で形状を確認できます。既存OBJは取得しません。 |
| 既存OBJ（全身アトラス） | 従来の 403 ELEMENT 表示。系統・注目・説明用プリセットなど既存の操作が使えます。 |

軽量GLBの出典・座標・部位ID対応・実測・制限は
[軽量GLB試用仕様](Documents/SPEC/lightweight-preview.md) を参照してください。

### モデルデータとトラブル対処

デモに必要な `public/atlas/catalog.json`、`public/models/atlas/` の OBJ、
`public/models/preview-rsu/` の軽量GLBは収録済みです。
通常の起動ではデータの再生成、API キーや環境変数の設定は不要です。初回読み込みには時間がかかる場合があります。

軽量GLBを取得し直す場合だけ `npm run fetch:preview`（ハッシュ固定・任意）を使います。

モデルの取得・配置・再生成、収録範囲、表示制御の詳細は [モデル管理仕様](Documents/SPEC/model-management.md) を参照してください。

## 2. 技術スタック

| 用途 | 技術 |
|---|---|
| フロントエンド | Vue 3 |
| 開発言語 | TypeScript |
| ビルド・開発サーバー | Vite |
| 3Dレンダリング | Three.js |
| 3D操作 | OrbitControls |
| OBJ読み込み | OBJLoader |
| GLB読み込み | GLTFLoader + MeshoptDecoder |
| スタイリング | CSS |
| パッケージ管理 | npm |
| 解剖学3Dデータ | BodyParts3D 4.0 |

### マウス操作

| 操作 | 動作 |
|---|---|
| 左ドラッグ | 回転 |
| ホイール | 拡大・縮小 |
| 右ドラッグ | 平行移動 |
| クリック | メッシュ選択 |
| リセットボタン | 初期カメラ位置・選択状態に戻す |

ドラッグ操作とクリック選択が競合しないようにする。

## ライセンスとクレジット

BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International

詳細は [モデル管理仕様](Documents/SPEC/model-management.md#ライセンスとクレジット) を参照してください。

## 仕様資料

- [モデル管理仕様](Documents/SPEC/model-management.md)
- [軽量GLB試用仕様](Documents/SPEC/lightweight-preview.md)
- [データ出典・ID対応](Documents/SPEC/data-sources.md)
- [収録範囲](Documents/SPEC/atlas-coverage.md)
- [説明用プリセットの根拠](Documents/SPEC/explanation-presets.md)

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

### 必要環境とコマンド

Node.js v24.19.0 / npm 11.17.0 で動作確認。

```bash
npm install           # 依存導入
npm run fetch:preview # 軽量GLB試用モデルの取得（収録済み。上流更新時のみ任意で実行）
npm run prepare:atlas # カタログと公開モデルの再生成（元データ変更時のみ。通常の起動では不要）
npm run dev           # 開発サーバー（http://localhost:5173/）
npm run build         # vue-tsc の型検査 + vite build
npm run preview       # dist/ の確認（http://localhost:4173/）
npm test              # vitest（表示優先順位・bounds・ロードキュー・カタログ整合）
```
