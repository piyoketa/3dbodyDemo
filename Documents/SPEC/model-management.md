# モデル管理仕様

BodyParts3D のモデルデータの管理に関する情報をまとめます。起動手順や利用方法は [README.md](../../README.md) を参照してください。

## 運用方針

`make prepare-atlas` は元データを更新するときだけ実行します。Git 管理外の `data/raw/` に名称表・IS-A 階層・ELEMENT 構成表・展開済み OBJ が必要です。自動ダウンロードは行いません。入力の詳細は [生成スクリプト](../../scripts/prepare-atlas.mjs)、出典と取得先は [データソース](data-sources.md) を参照してください。

## データの取得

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

## データの配置

- `data/raw/`：取得した元データ。Git 管理対象外。
- `data/curation/`：分類・既知欠落の対応と根拠。
- `public/atlas/catalog.json`：生成したカタログ。
- `public/models/atlas/`：ブラウザ表示に必要な OBJ のみ配置。
- `Documents/SPEC/`：管理仕様・出典・収録範囲・表示例の根拠。

## ライセンスとクレジット

BodyParts3D公式アーカイブの現行ライセンス表記は **Creative Commons Attribution 4.0 International（CC BY 4.0）**。

公式の英語クレジット：

> BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International

参照先：

- https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html
- https://creativecommons.org/licenses/by/4.0/

本プロジェクトでは、アプリ内または適切なクレジット画面に出典とライセンスを表示する。

OBJデータを変換・軽量化・加工した場合は、その変更内容も記録する。

古いデータセットや第三者の派生リポジトリを使用する場合は、適用されるライセンスが異なる可能性があるため、使用するファイルの条件を別途確認する。

## 収録範囲とデータ準備

| 系統 | 公開概念数 | 公開ELEMENT数 | 容量 |
| --- | ---: | ---: | ---: |
| 筋肉 | 380 | 403 | 172.9 MB |
| 骨格 | 200 | 203 | 31.8 MB |
| 神経 | 26 | 26 | 1.8 MB |
| 合計 | 606 | 632 | 206.5 MB |

数値は `npm run prepare:atlas` が `public/atlas/catalog.json` と `Documents/SPEC/atlas-coverage.md` に出力した実測値。

- 頭部から足部までの筋肉・骨格を閲覧できる。数個のサンプルを並べた状態ではない。
- 神経は BodyParts3D 4.0 に収録された頭蓋神経枝 26 ELEMENT のみ。未収録は未収録として UI と文書に明示する。

### データ準備

公式配布物からカタログと公開モデルを生成する。手作業のID対応表は作らない。

```bash
npm run prepare:atlas
# 入力位置を変える場合
npm run prepare:atlas -- --data-root data/raw --curation data/curation --out public --docs Documents/SPEC
```

| 入力 | 用途 |
| --- | --- |
| `data/raw/extra/isa_parts_list_ja.txt` | 概念ID・表現ID・英語名・漢字・かな |
| `data/raw/extra/isa_inclusion_relation_list.txt` | IS-A 階層（系統・領域の判定） |
| `data/raw/isa_element_parts.txt` | COMPOUND 概念 → ELEMENT |
| `data/raw/extracted/isa_BP3D_4.0_obj_99/*.obj` | 99%削減版ポリゴン |
| `data/curation/*.json` | 系統・領域・表層深層・既知欠落の明示対応と根拠 |

出力は `public/atlas/catalog.json`、`public/models/atlas/<ELEMENT ID>.obj`、`Documents/SPEC/atlas-coverage.md`。
参照先の欠落・空 geometry・非有限座標があればコマンドは失敗終了する。raw 全体は public へコピーしない。

## 表示制御と関連ファイル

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

## モデルデータの制約

- 神経は頭蓋神経枝 26 ELEMENT のみ。脊髄神経・腕神経叢・坐骨神経などは収録されていない。
- 表層／深層は公式分類が存在しないため `data/curation/muscle-depth.json` の明示対応。根拠は標準的な肉眼解剖の記載。
- 未収録の主要概念（広背筋、腹直筋、咬筋など）は `data/curation/known-gaps.json` と `Documents/SPEC/atlas-coverage.md` を参照。
- 公開モデルは 632 ファイル・206.5 MB。初回表示はネットワークとデバイス性能に依存する。

## 関連仕様

- [データ出典・ID対応](data-sources.md)
- [収録範囲（自動生成）](atlas-coverage.md)
- [説明用プリセットの根拠](explanation-presets.md)
