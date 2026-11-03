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
