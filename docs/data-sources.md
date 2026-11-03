# データ出典・ID対応・ライセンス記録

記録日：2026-11-03（Asia/Tokyo）  
対象：`public/models/sample.obj`（BodyParts3D MVP-0 の表示用モデル）

このアプリが配信する 3D モデルは、BodyParts3D 公式アーカイブから取得した実データを無加工でコピーしたものである。ダミー形状への置き換えは行っていない。

## 1. 取得元

| 項目 | 内容 |
|---|---|
| データベース | BodyParts3D（ライフサイエンス統合データベースセンター / DBCLS） |
| ダウンロードページ | https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/download.html |
| 公式説明（日本語） | https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README.html |
| 公式説明（英語） | https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html |
| 利用許諾ページ | https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/lic.html |
| 取得日 | 2026-11-03 |
| 取得方法 | ダウンロードページに記載された実リンクから `curl.exe -L --fail` で取得 |

### 実際に取得したファイル

| ファイル | 用途 | バイト数 | SHA-256 |
|---|---|---|---|
| `https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip` | 3Dモデル（99%削減版） | 142,903,898 | `40665852C49F218326590E204DB91064A1ECFC3C6F8CBD7BBBCAAC62C7CD409E` |
| `https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_parts_list.txt` | 概念ID・3D表現ID・名称の対応表 | 302,828 | `E5F32398B916E259B88B8AABADAC347FE4E0D6BCB2B6535A45EC66B5E60B32B5` |
| `https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_element_parts.txt` | 概念とELEMENT（OBJファイル）の対応表 | 1,142,159 | `A3DE74423F943B0D724AE8F59B3A817F87C423A544F8DB98113B1980817CBEAF` |

ZIP の展開結果：2,234 個の OBJ ファイル、合計 479,605,380 バイト（`data/raw/extracted/isa_BP3D_4.0_obj_99/`）。取得した ZIP・展開結果・対応表は `data/raw/` に置き、Git 管理から除外している（`.gitignore`）。

### 対応表の形式（実物で確認）

- 文字コード：UTF-8、改行 LF、タブ区切り、1行目はヘッダー行。
- `isa_parts_list.txt` の列：`concept id` / `representation id` / `en` / `kanji` / `kana`。
- `isa_element_parts.txt` の列：`concept id` / `name` / `element file id`。

## 2. 選定したモデル

ZIP 内の OBJ を容量・頂点・面で比較し、単一 ELEMENT で構成され、ブラウザでの視認性が高いものを選んだ（初回検討では大殿筋 FJ1418M を試したが、99% 削減版では面の欠落が多く殻のように見えたため、二頭筋長頭を採用した）。

| 項目 | 内容 |
|---|---|
| 元ファイル（ZIP内） | `FJ1395M.obj`（ZIP直下） |
| 公開先 | `public/models/sample.obj` |
| 加工 | なし（バイト単位でコピー。SHA-256 が元ファイルと一致） |
| サイズ | 338,042 バイト |
| SHA-256 | `F9B7A8BC5DB9FF1C7A6DC25FB15CDAC175C96D4A52EC9304709DFF5468E8A11B` |
| 頂点数 / 面数 | 2,837 頂点 / 5,110 三角形（`vn` は頂点単位で同梱、`vt` なし、`g grp1` / `usemtl mtl1` の1グループ） |
| 元座標の範囲 | X: 48.69〜126.64 / Y: -72.19〜-18.31 / Z: 327.90〜764.75（mm スケール、Z が体軸方向） |

### ID 対応（公式表の実データより）

`isa_element_parts.txt` の該当行：

| concept id | name | element file id |
|---|---|---|
| FMA45889 | long head of left biceps femoris | **FJ1395M** |
| FMA45888 | long head of right biceps femoris | FJ1395 |
| FMA45887 | long head of biceps femoris | FJ1395, FJ1395M |

`isa_parts_list.txt` の該当行：

| concept id | representation id | en | kanji | kana |
|---|---|---|---|---|
| FMA45889 | BP8331 | long head of left biceps femoris | （英語名の繰り返し。日本語名なし） | 同左 |
| FMA45887 | BP8332 | long head of biceps femoris | 大腿二頭筋の長頭 | だいたいにとうきんのちょうとう |

したがって:

- 表示対象の ELEMENT `FJ1395M` は、概念 `FMA45889`（3D表現 `BP8331`）/「long head of left biceps femoris」に対応する。左右の区別は公式表の記載によるもので、形状から目視判断したものではない。
- 親概念 `FMA45887`（`BP8332`）は左右2つの ELEMENT（`FJ1395` / `FJ1395M`）で構成される。そのため 1つの ELEMENT を「大腿二頭筋の長頭 全体」とは表示しない。
- 日本語名「大腿二頭筋の長頭」は親概念 `FMA45887` の公式和名であり、`FMA45889` 自身の公式和名は提供されていない。UI ではこの根拠を併記している（`src/lib/anatomyModels.ts`）。

## 3. 座標系とアプリ側の扱い

- 配布 OBJ は Z 軸が体軸方向（上方向）の座標系である。Three.js の既定（Y 上）に合わせるため、`src/lib/createAnatomyViewer.ts` で読み込みグループに `rotation.x = -Math.PI / 2` を適用している。
- 頂点座標そのものは書き換えていない（個別の center 処理もしていない）。将来複数モデルを追加しても元の相対位置が保たれる。
- 表示用マテリアル（色・粗さ）はアプリ側で付与しており、データファイルには含まれない。データファイル自体は無加工である。

## 4. ライセンスとクレジット

- 公式サイトの現行利用許諾（2025-02-27 更新）は **Creative Commons Attribution 4.0 International（CC BY 4.0）**。
- 公式クレジット（英語表記）:

  > BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International

- 参照先:
  - https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/lic.html
  - https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html
  - https://creativecommons.org/licenses/by/4.0/

### 注意（既知の表記差異）

ZIP 内の各 OBJ ファイル先頭には、2013 年リリース時点の次のコメントが埋め込まれている（今回コピーした `sample.obj` にもそのまま残している）。

```text
# The license for this database is specified in the Creative Commons Attribution-Share Alike 2.1 Japan. If you use data from this database, please be sure attribute this database as follows: "BodyParts3D, (c)  The Database Center for Life Science licensed under CC Attribution-Share Alike 2.1 Japan".
```

- ファイル埋め込み表記：CC BY-SA 2.1 Japan（2013年時点）
- アーカイブサイトの現行表記：CC BY 4.0（2025-02-27 更新）

本アプリは、配布元が現在提示している条件（CC BY 4.0）とクレジットを画面に表示する。データファイルのヘッダーコメントは改変していない。ライセンス条件の解釈が重要な用途で使う場合は、DBCLS の現行表記を再確認すること。

アプリ本体のソースコードのライセンスはこのデータのライセンスとは別であり、本 MVP-0 では未設定である。
