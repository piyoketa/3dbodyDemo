# データ出典・ID対応

記録日：2026-11-03（Asia/Tokyo）  
対象：`public/atlas/catalog.json` と `public/models/atlas/`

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

## 2. ID対応

概念ID（FMA）・表現ID（BP）・ELEMENT ID（OBJファイル名）は別の識別子として扱う。
`isa_parts_list.txt` と `isa_element_parts.txt` で対応を確認し、概念から複数の ELEMENT への展開や共有を保持する。片側や筋頭だけを筋全体として表示しない。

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

ZIP 内の各 OBJ ファイル先頭には、2013 年リリース時点の次のコメントが埋め込まれている。

```text
# The license for this database is specified in the Creative Commons Attribution-Share Alike 2.1 Japan. If you use data from this database, please be sure attribute this database as follows: "BodyParts3D, (c)  The Database Center for Life Science licensed under CC Attribution-Share Alike 2.1 Japan".
```

- ファイル埋め込み表記：CC BY-SA 2.1 Japan（2013年時点）
- アーカイブサイトの現行表記：CC BY 4.0（2025-02-27 更新）

本アプリは、配布元が現在提示している条件（CC BY 4.0）とクレジットを画面に表示する。データファイルのヘッダーコメントは改変していない。ライセンス条件の解釈が重要な用途で使う場合は、DBCLS の現行表記を再確認すること。

アプリ本体のソースコードのライセンスは、このデータのライセンスとは別に扱う。

---

## 5. 全身アトラスのデータ構成

取得・生成するデータは次のとおり。

### 5.1 追加取得した公式ファイル

| ファイル | 取得元 | サイズ | 用途 |
| --- | --- | ---: | --- |
| `data/raw/extra/isa_parts_list_ja.txt` | https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_parts_list.txt | 302,828 B | 概念ID・表現ID・英語名・漢字・かな |
| `data/raw/extra/isa_inclusion_relation_list.txt` | https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_inclusion_relation_list.txt | 207,664 B | IS-A 階層（系統・身体領域の判定根拠） |
| `data/raw/extra/partof_inclusion_relation_list.txt` | https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_inclusion_relation_list.txt | 91,241 B | 調査用（PART-OF。筋頭部の親子関係は IS-A 側に無いため今回は未使用） |

- `isa_parts_list_ja.txt` の SHA-256 は既存 `data/raw/isa_parts_list.txt` と一致（`E5F32398B916E259B88B8AABADAC347FE4E0D6BCB2B6535A45EC66B5E60B32B5`）。同じ内容を別名で保持しているだけである。
- ダウンロードページの README（2025-02-27 更新）に記載されたファイル名・列定義と一致することを確認した。

### 5.2 生成物

| 出力 | 内容 |
| --- | --- |
| `public/atlas/catalog.json` | 606 概念・632 ELEMENT のカタログ（約 697 KB）。生成日時・入力ハッシュ・集計・出典を含む |
| `public/models/atlas/<ELEMENT ID>.obj` | 632 ファイル・206.5 MB。`isa_BP3D_4.0_obj_99.zip` の内容を無加工でコピー |
| `Documents/SPEC/atlas-coverage.md` | 系統×領域×左右の概念数、表層／深層、整合検査、既知欠落、入力ハッシュ |

生成コマンドは `npm run prepare:atlas`（`scripts/prepare-atlas.mjs`）。

- 変換は行っていない。OBJ の頂点座標・面・ファイル名は配布物のまま。
- 公開対象は筋肉・骨格・神経の 3 系統に属する ELEMENT のみ。raw 全体（2,234 ELEMENT / 479.6 MB）は public へコピーしない。
- 同じ ELEMENT を複数概念が共有する場合も、公開ファイルは 1 つだけ。

### 5.3 分類の根拠（公式データに無い情報）

| 情報 | 出典 | 補足 |
| --- | --- | --- |
| 系統（筋肉・骨格・神経） | `isa_inclusion_relation_list.txt` の IS-A 部分木 | 根は FMA5022 / FMA85453 / FMA10474（筋肉）、FMA5018（骨格）、FMA65132（神経） |
| 身体領域 | IS-A の `muscle of ...` 祖先名、骨は骨名トークンとの明示対応 | `data/curation/regions.json`。名称の正規表現だけで確定しない |
| 左右 | 公式英語名の left / right 表記、または左右対の子概念 | `left gluteus maximus` と `right gluteus maximus` の対で確認 |
| 表層／深層 | 標準的な肉眼解剖の記載にもとづく明示対応 | `data/curation/muscle-depth.json`。公式分類フィールドは存在しない |
| 既知の欠落 | 公式一覧の検索結果 | `data/curation/known-gaps.json` |

日本語名は公式 `isa_parts_list.txt` の漢字列を優先し、無い場合は左右対の基底概念の漢字に「左／右」を付加した（`classification.name` に根拠を記録）。
どちらも無い概念は英語名で表示する。

### 5.4 ライセンス表記

配布元の現行表記（CC BY 4.0）とクレジットを画面とカタログに記録している。
OBJ ファイル先頭の 2013 年時点コメントは改変していない。
