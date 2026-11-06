# 全身アトラス 収録範囲（自動生成）

生成日時：2026-11-06T15:49:28.421Z
生成コマンド：`npm run prepare:atlas`
出典：BodyParts3D 4.0 / isa_BP3D_4.0_obj_99.zip（ポリゴン99%削減版）
ライセンス：CC BY 4.0 International

このファイルは `scripts/prepare-atlas.mjs` が入力データから生成する。手作業で編集しない。

## 1. 公開範囲の集計

| 系統 | 公開概念数 | 公開ELEMENT数 | 頂点数 | 三角形数 | 容量 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 筋肉 (muscle) | 386 | 409 | 1,699,959 | 2,381,472 | 177.7 MB |
| 骨格 (skeleton) | 200 | 203 | 278,497 | 505,532 | 31.8 MB |
| 神経 (nerve) | 26 | 26 | 16,555 | 28,928 | 1.8 MB |
| 合計 | 612 | 638 | 1,995,011 | 2,915,932 | 211.2 MB |

## 2. 系統 × 身体領域 × 左右（概念数）

| 系統 | 領域 | left | right | midline | bilateral | unknown | 計 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 筋肉 | 頭部 | 11 | 11 | 1 | 0 | 0 | 23 |
| 筋肉 | 頸部 | 30 | 27 | 1 | 0 | 0 | 58 |
| 筋肉 | 胸部 | 4 | 4 | 5 | 0 | 0 | 13 |
| 筋肉 | 腹部 | 1 | 1 | 0 | 0 | 0 | 2 |
| 筋肉 | 背部・脊柱 | 28 | 28 | 4 | 0 | 0 | 60 |
| 筋肉 | 骨盤・臀部 | 15 | 15 | 0 | 0 | 0 | 30 |
| 筋肉 | 上肢 | 52 | 52 | 0 | 0 | 0 | 104 |
| 筋肉 | 下肢 | 48 | 48 | 0 | 0 | 0 | 96 |
| 骨格 | 頭部 | 8 | 8 | 6 | 0 | 0 | 22 |
| 骨格 | 頸部 | 0 | 0 | 1 | 0 | 0 | 1 |
| 骨格 | 胸部 | 12 | 12 | 0 | 0 | 0 | 24 |
| 骨格 | 腹部 | 0 | 0 | 0 | 0 | 0 | 0 |
| 骨格 | 背部・脊柱 | 0 | 0 | 25 | 0 | 0 | 25 |
| 骨格 | 骨盤・臀部 | 1 | 1 | 0 | 0 | 0 | 2 |
| 骨格 | 上肢 | 32 | 32 | 0 | 0 | 0 | 64 |
| 骨格 | 下肢 | 31 | 31 | 0 | 0 | 0 | 62 |
| 神経 | 頭部 | 13 | 13 | 0 | 0 | 0 | 26 |
| 神経 | 頸部 | 0 | 0 | 0 | 0 | 0 | 0 |
| 神経 | 胸部 | 0 | 0 | 0 | 0 | 0 | 0 |
| 神経 | 腹部 | 0 | 0 | 0 | 0 | 0 | 0 |
| 神経 | 背部・脊柱 | 0 | 0 | 0 | 0 | 0 | 0 |
| 神経 | 骨盤・臀部 | 0 | 0 | 0 | 0 | 0 | 0 |
| 神経 | 上肢 | 0 | 0 | 0 | 0 | 0 | 0 |
| 神経 | 下肢 | 0 | 0 | 0 | 0 | 0 | 0 |

## 3. 表層／深層の分類

| 分類 | 概念数 |
| --- | ---: |
| 表層 (superficial) | 104 |
| 深層 (deep) | 282 |
| 混在 (mixed) | 0 |
| 未分類 (unknown) | 0 |

表層／深層は公式配布物に存在しないため `data/curation/muscle-depth.json` の明示対応で判定する。

## 4. データ整合の検査結果

- 1 ELEMENT を複数概念が共有: 2 件
- 末端概念に属さない ELEMENT（最深所有概念へ割当）: 2 件
  - FJ1543 → FMA77179 spinalis
  - FJ1543M → FMA77179 spinalis
- 領域未判定の概念: 0 件
- 参照先の無い ELEMENT / 空 geometry / 非有限座標: 0 件（生成時に失敗終了する検査）

## 5. 既知の欠落・制約

- 神経は頭蓋神経枝の26 ELEMENTのみ。脊髄神経・腕神経叢・腰仙骨神経叢・坐骨神経は収録されていない。
- 血管・臓器・皮膚は本アプリの公開対象外（今回は筋肉・骨格・神経のみ）。
- 左右は公式英語名の left / right 表記と IS-A の左右対を根拠とする。
- 表層／深層の公式な分類フィールドは配布物に存在しないため、data/curation/muscle-depth.json の明示対応を使用する。

未収録の主な概念（公式データに存在しない）:

- latissimus dorsi
- rectus abdominis
- transversus abdominis
- quadratus lumborum
- masseter
- temporalis
- orbicularis oculi
- orbicularis oris
- erector spinae（概念としてのまとまり。iliocostalis / longissimus / spinalis の各部は収録済み）

## 6. 入力ファイル

| 役割 | パス | SHA-256（先頭16桁） |
| --- | --- | --- |
| partsList | `data/raw/extra/isa_parts_list_ja.txt` | `e5f32398b916e259…` |
| relations | `data/raw/extra/isa_inclusion_relation_list.txt` | `26e7d818e03a8c90…` |
| elementParts | `data/raw/isa_element_parts.txt` | `a3de74423f943b0d…` |
| systems | `data/curation/systems.json` | `27b725f9fd66b9ee…` |
| regions | `data/curation/regions.json` | `979898041be04b72…` |
| muscleDepth | `data/curation/muscle-depth.json` | `fa74c145880c2095…` |
| knownGaps | `data/curation/known-gaps.json` | `367db90a39a42027…` |

OBJ 入力ディレクトリ：`data/raw/extracted/isa_BP3D_4.0_obj_99`

## 7. 再生成

```powershell
npm run prepare:atlas
# 入力位置を変える場合
npm run prepare:atlas -- --data-root data/raw --curation data/curation --out public --docs Documents/SPEC
```

同一入力からは同一のカタログが生成される（生成日時と入力ハッシュ以外は安定ソート）。
