# 検証記録（MVP-0）

実施日：2026-11-03（Asia/Tokyo）  
実施者：実装担当（AI コーディングエージェント）  
作業ディレクトリ：`E:\Projects\3dbodyDemo`

## 1. 検証環境

| 項目 | 内容 |
|---|---|
| OS | Windows（Windows NT 10.0.26100, x64） |
| Node.js | v24.19.0 |
| npm | 11.17.0 |
| ブラウザ | VS Code 統合ブラウザ（Chromium 150 / Electron 43.8.3）。Playwright で操作・撮影 |
| GPU | ANGLE (NVIDIA GeForce RTX 4090, Direct3D11) |
| 主要依存 | vue 3.5.44 / three 0.187.0 / vite 8.3.5 / typescript 6.0.3 / vue-tsc 3.3.14 |
| 表示モデル | `public/models/sample.obj`（BodyParts3D `FJ1395M.obj`、無加工） |

スクリーンショットは `docs/screenshots/` に保存している（ブラウザの拡大率により画像サイズは CSS ピクセルと一致しない）。

## 2. 結果一覧

| ID | 確認内容 | 結果 | 証拠 |
|---|---|---|---|
| V01 | `npm run dev` で起動し実際の URL を開く | 合格 | Vite 8.3.5 が `http://localhost:5173/` で起動、画面表示を確認 |
| V02 | 実 OBJ の取得と描画 | 合格 | パネルが「表示可能」。ネットワークで `models/sample.obj` を 200 / `model/obj` / 338,042 バイトで取得。`01-desktop-initial.png` |
| V03 | 回転・拡大縮小・平行移動 | 合格 | 左ドラッグで回転（`04-desktop-after-drag.png`）、ホイールで拡大（`02-desktop-zoom-in.png`）、右ドラッグで平行移動（`13-preview-pan.png`）を確認 |
| V04 | クリック選択・変色・識別情報・解除 | 合格 | クリックで対象が青色に変化し、名称/メッシュ名 `grp1`/FMA45889/BP8331/FJ1395M を表示（`03-desktop-selected.png`）。空白クリックで元色に戻り「モデルをクリックすると選択されます。」表示に復帰 |
| V05 | モデル上をドラッグしても誤選択しない | 合格 | 移動量 5 CSS px 超では選択されないことを確認（`04-desktop-after-drag.png` 撮影時、パネルは未選択のまま） |
| V06 | 視点・選択のリセット | 合格 | 視点変更・選択後にリセットボタンで初期視点へ戻り、選択が解除されることを確認（`05-desktop-after-reset.png`）。リサイズ後のリセットも現在の aspect で再フィット（`15-preview-reset-after-resize.png`） |
| V07 | デスクトップ／幅約 390px | 合格 | デスクトップは横並び（`11-desktop-final.png`）、幅約 390px では縦並びで canvas 高さを確保（`06-mobile-390.png`）。390px 幅でも選択・変色が動作（`07-mobile-390-selected.png`）。リサイズで canvas が追従し、視点は保持（`14-preview-resized.png`） |
| V08 | 存在しないモデル URL | 合格 | `public/models/sample.obj` を一時退避（元ファイルは保持）して再読み込み。画面に「モデルの取得結果が HTML でした（HTTP 200）…」のエラーを表示し、リセットボタンが無効化されることを確認（`08-error-http-404.png`）。確認後に元ファイルを復元（SHA-256 一致を再確認） |
| V09 | 空／不正な OBJ | 合格 | 空ファイルで「OBJ ファイルが空です。」（`09-error-empty-obj.png`）、面のない OBJ で「OBJ に有効なメッシュが含まれていません。」（`10-error-invalid-obj.png`）を表示。確認後に正常データへ復元 |
| V10 | `npm run build` | 合格 | `vue-tsc -b && vite build` が成功（型エラーなし）。出力 `dist/index.html` / JS 649.78 kB / CSS 3.68 kB、`dist/models/sample.obj` を同梱。500 kB 超チャンクの注意警告のみ |
| V11 | `npm run preview` で本番出力を表示 | 合格 | `http://localhost:4173/` で表示・選択が動作。`models/sample.obj` は 200 / `model/obj` / 338,042 バイト（`12-preview-selected.png`） |
| V12 | 画面のクレジットと出典文書の照合 | 合格 | 画面表記「BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International」、CC BY 4.0 リンク、使用アーカイブ名が [data-sources.md](./data-sources.md) の記録と一致 |

補足（V08 の挙動）： Vite の dev / preview は未存在パスに対して `index.html` を 200 で返す（SPA フォールバック）。そのため HTTP ステータスだけでは 404 を判別できず、アプリは Content-Type が HTML であることを検出してエラー表示している。実際の 404 応答時は「HTTP 404」を含むメッセージになる。

## 3. 未確認・制約

以下は実装済みだが、この環境では実機確認できていない。確認済みとしては扱わない。

| 項目 | 状態 | 手動確認手順 |
|---|---|---|
| タッチ操作（1本指回転、ピンチ拡大、2本指での誤選択防止） | 未確認 | スマートフォンまたはタッチ対応 PC で `npm run dev` の URL を開き、1本指ドラッグで回転、ピンチで拡大縮小、2本指操作後に選択が発生しないことを確認 |
| トラックパッドのピンチ操作 | 未確認 | ノート PC のトラックパッドでピンチ拡大と2本指スクロールを確認 |
| WebGL 初期化失敗時の画面表示 | 未確認（コード実装のみ） | ブラウザで WebGL を無効化（`chrome://flags` など）して開き、「WebGL の初期化が失敗しました…」が表示されることを確認 |
| アンマウント時のリソース解放・ロード中の破棄 | 未確認（コード実装のみ） | DevTools で `<AnatomyViewer>` を外す変更（HMR でのコンポーネント削除など）を行い、RAF 停止・イベント解除・エラーが出ないことを確認 |
| 右クリックメニュー抑止 | 未確認（コード実装のみ） | canvas 上で右クリックし、コンテキストメニューが表示されないことを確認（平行移動は確認済み） |

## 4. 実行したコマンド

```text
node --version            # v24.19.0
npm --version             # 11.17.0
git --version             # 2.41.0.windows.2（作業ディレクトリは Git リポジトリではない）
npm install               # 62 packages, 0 vulnerabilities
npm run dev -- --port 5173 --strictPort
npm run build             # vue-tsc -b && vite build 成功
npm run preview -- --port 4173 --strictPort
```

## 5. 検証時の一時変更（すべて復元済み）

1. `public/models/sample.obj` を `sample.obj.bak` に退避 → エラー表示を確認 → 復元。復元後の SHA-256 は `F9B7A8BC5DB9FF1C7A6DC25FB15CDAC175C96D4A52EC9304709DFF5468E8A11B` で元ファイルと一致。
2. 空ファイル（BOM のみ）で `OBJ ファイルが空です。` を確認 → 復元。
3. 面を含まない不正 OBJ で `OBJ に有効なメッシュが含まれていません。` を確認 → 復元。

---

## 7. MVP-1（全身アトラス）の検証

日時：2026-11-03（Asia/Tokyo）  
ブラウザ：VS Code 統合ブラウザ（Chromium 系、headless 相当の自動操作）  
表示領域：デスクトップ相当（1440×900 CSS px で撮影、DPR 0.8）  
対象：`http://localhost:5173/`（`npm run dev`）

### 7.1 自動テスト（`npm test`）

| ファイル | 検証内容 | 結果 |
| --- | --- | --- |
| `tests/displayState.test.ts` | 系統OFF優先、部位override、共有ELEMENTの最小opacity、注目、dimOthers、focusOnly、表層透過（未分類は対象外）、選択色、opacity制限、ロード計画 | 14 件パス |
| `tests/cameraFit.test.ts` | bounds 和集合、空・非有限の除外、画角と aspect の距離、視点ベクトル | 11 件パス |
| `tests/atlasLoader.test.ts` | 重複排除、並列数上限、失敗と再試行、待機中キャンセル、dispose 中断、優先度 | 6 件パス |
| `tests/catalog.test.ts` | 概念/ELEMENT の双方向参照、公開OBJの実在とサイズ、系統・領域・深さの充足、全身カバレッジ、プリセットID一致、共有ELEMENTの一意性 | 7 件パス |

合計 38 件パス（`npm test` 4 ファイル）。

### 7.2 データ準備

`npm run prepare:atlas` が成功。出力は概念 606 / ELEMENT 632 / 206.5 MB、領域未判定 0、深さ未分類 0。
形状不正（空 geometry／非有限座標）と参照欠落の検査を通過した。

### 7.3 ブラウザでの表示確認

| 項目 | 確認内容 | 結果 | 証拠 |
| --- | --- | --- | --- |
| 全身（筋肉＋骨格） | 起動時に頭部から足部まで表示され、筋肉403・骨格203 が `403 / 403`、`203 / 203` | OK | `docs/screenshots/mvp1/01-desktop-full-body.png` |
| 骨格のみ | 筋肉OFFで骨格203のみ表示（`表示対象 203 / 203`） | OK | `docs/screenshots/mvp1/03-desktop-skeleton-only.png` |
| 神経 | 神経ONで26 ELEMENT を読み込み（`26 / 26`）。頭蓋内の神経が黄色で描画される | OK | `docs/screenshots/mvp1/04-desktop-nerve-focus.png` |
| 説明用プリセット | 「3段階すべてを表示」で注目6件（左脊柱起立筋群3＋左大殿筋1＋左大腿二頭筋2）。背景筋が0.08で薄くなり、注目が青で不透明表示 | OK | `docs/screenshots/mvp1/05-desktop-preset-all-stages.png` |
| 対象フィット | 上記プリセットで、背面から注目部位が画面内に収まる（青いハイライトの外接矩形が画面の 64%×78%） | OK | 同上 |
| 表層透過 | ONで表層筋の赤色ピクセルが 3.7% → 2.4% に減少し、深層と骨格が透けて見える。OFFで復帰 | OK | 目視（スクリーンショットは保存していない） |
| 部位リスト | 「大殿筋」で2件、「ophthalmic nerve」で2件、「FMA52623」で1件に絞り込める | OK | 目視 |
| メッシュ選択 | クリックで概念名・FMA ID・ELEMENT ID・頂点/三角形数を表示（例：左腓腹筋外側頭 FMA45961 / FJ1394M） | OK | 目視 |
| 読み込み状態 | `表示対象 606 / 606 ELEMENT`、状態「表示可能」に到達 | OK | 同上 |

### 7.4 未確認・制約（MVP-1）

以下は実装済みだが**計測・実機確認をしていない**。完了扱いにしない。

- パフォーマンス：FPS、draw call 数、メモリ推移、初回表示時間、系統完了時間、転送量は未計測。目標（切替200ms以内、デスクトップ概ね30fps以上）は未評価。
- モバイル実機：幅390px相当での操作とタッチ（ピンチ・回転）は未確認。CSS のブレークポイントは実装済み。
- 透過の破綻：凹形状での前後関係は正面・背面以外の斜めで未精査。「注目のみ表示」が補助手段。
- 読み込み失敗：対象ファイル404、部分失敗、再試行は自動テストと実装で扱うが、ブラウザ上での意図的な再現は未実施。
- 連続切替：10回の ON/OFF での重複ロード・資源増加は未計測（キューは ELEMENT 単位で重複排除する実装）。
- 99%削減版の形状品質：プリセット対象6概念は面として判読できることを目視確認した。他の全 ELEMENT は未精査。

### 7.5 実行したコマンド

```bash
node --version                 # v24.19.0
npm --version                  # 11.17.0
npm install -D vitest          # 自動テスト用
npm run prepare:atlas          # 概念606 / ELEMENT632 / 206.5MB、整合検査OK
npm test                       # 4ファイル 38件パス
npm run build                  # vue-tsc -b && vite build 成功
npm run dev -- --port 5173 --strictPort
```
