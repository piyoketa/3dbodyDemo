# 説明用プリセットの根拠

作成日：2026-11-03  
対応TODO：F01〜F09  
対象データ：BodyParts3D 4.0 / `isa_BP3D_4.0_obj_99.zip`（ポリゴン99%削減版）

このファイルは `src/data/explanationPresets.ts` に定義した表示例の、実 ID・根拠・品質・未特定事項を記録する。
表示文は「施術者から聞いた関連の仮説（表示例）」であり、因果関係や痛みの診断を確定するものではない。

## 1. 構成

| 段階 | 概念ID | 公式英語名 | ELEMENT | 状態 |
|---|---|---|---|---|
| ① 背中 | FMA22741 | left iliocostalis lumborum | FJ1527M | 収録済み |
| ① 背中 | FMA22753 | left longissimus thoracis | FJ1535M | 収録済み |
| ① 背中 | FMA22780 | left spinalis thoracis | FJ1544M | 収録済み |
| ② 左臀部 | FMA22329 | left gluteus maximus | FJ1418M | 収録済み |
| ③ 左大腿後面 | FMA45889 | long head of left biceps femoris | FJ1395M | 収録済み |
| ③ 左大腿後面 | FMA45892 | short head of left biceps femoris | FJ1444M | 収録済み |

ID は `isa_parts_list.txt`（概念ID・表現ID・英語名）と `isa_element_parts.txt`（概念ID→ELEMENT）で確認した。
名称の正規表現から ID を推測していない。`tests/catalog.test.ts` がカタログとの一致を検証する。

## 2. 各段階の根拠と限界

### ① 背中（左脊柱起立筋群）

- **根拠**：`isa_inclusion_relation_list.txt` の IS-A 階層で、左腸肋筋腰部・左最長筋胸部・左棘筋胸部がいずれも `muscle of vertebral column` の配下にあることを確認した。
- **未確定**：`erector spinae` という単一概念は BodyParts3D 4.0 に存在しない。そのため「脊柱起立筋群」は収録済みの 3 筋の集合として提示しており、筋膜的な連続体ではない。
- **未特定**：点状の痛みの位置は特定していない。施術者が指した部位そのものは表示していない。
- 頸部・腰部の他の構成（iliocostalis cervicis、longissimus cervicis など）は今回の表示例に含めていない。必要なら部位リストから追加できる。

### ② 左臀部

- **根拠**：FMA22329 `left gluteus maximus` は `gluteus maximus`（FMA22314）の左右対の片側で、ELEMENT を 1 つ持つ。
- **初期表示例として選定**：施術者が指した筋は未特定。`docs` と UI の両方にその旨を表示している。
- **代替候補**：左中殿筋 FMA22331（FJ1419M）。UI から追加できる。

### ③ 左外側ハムストリングス

- **根拠**：FMA45889 と FMA45892 は IS-A 上 `head of muscle organ`（FMA85453）配下の左右対概念で、それぞれ ELEMENT を 1 つ持つ。
- **長頭のみで全体と表示しない**：`src/data/explanationPresets.ts` は長頭と短頭の両方を注目集合に入れる。長頭 FMA45888（右）/ FMA45889（左）だけを大腿二頭筋全体として扱わない。
- **未収録**：坐骨神経など同領域の神経は BodyParts3D 4.0 に収録されていない（`docs/atlas-coverage.md` 参照）。

## 3. データ品質

- 99%削減版のメッシュで、上記 6 概念は正面・背面・左背面のいずれでも面として判読できることをブラウザで確認した（`docs/screenshots/mvp1/05-desktop-preset-all-stages.png`）。
- 大殿筋（FJ1418M）は殻状の破綻が見られなかったため、公式の別解像度データへの差し替えは行っていない。
- 高解像度データが必要になった場合の手順：
  1. 公式配布物から同一 ELEMENT ID の高解像度 OBJ を取得する。
  2. `data/raw/extracted/` の同名ファイルを置き換える（元座標・ID を保持する）。
  3. `npm run prepare:atlas` を再実行する。`catalog.json` の `bounds` と `vertexCount` が更新され、参照整合は生成時に検査される。

## 4. プリセット適用時の状態

`applyPresetStages()`（[App.vue](../src/App.vue)）が次をまとめて設定する。

1. 注目集合 = 対象概念の集合和（親子重複は集合で吸収）
2. 筋肉 ON / 骨格 OFF / 神経 OFF
3. 対象概念の部位 override を削除（前回の非表示・不透明度指定を解除）
4. 「注目以外の筋肉を薄く」ON、「注目のみ」OFF、表層透過 OFF
5. 背面方向で全注目部位へフィット

適用後も、骨格 ON・表層透過・注目追加／削除・注目のみ表示へ自由に変更できる。
