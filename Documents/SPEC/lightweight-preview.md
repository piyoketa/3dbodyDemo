# 既存軽量GLBの試用（軽量GLBモード）

作成日：2026-11-05
対応：[既存軽量GLB試用 TODO](../TODO/20261105_既存軽量GLB試用_TODO.md) /
[実装計画書](../TODO/20261105_既存軽量GLB試用_実装計画書.md)

アプリは起動時に「軽量GLB（試用）」モードを表示し、ヘッダーの切り替えで従来の
「既存OBJ（全身アトラス）」モードへ移動できる。本ドキュメントは試用モデルの出典・
実データ解析結果・座標と ID の対応・制限・実測を記録する。

## 1. 出典とライセンス

| 項目 | 値 |
| --- | --- |
| 配布元 | Robotic Spine Universe（Body tab） |
| 配布一覧 | https://roboticspineuniverse.com/data |
| 加工方法・出典 | https://roboticspineuniverse.com/methods |
| 取得日 | 2026-11-05 |
| 取得方法 | `npm run fetch:preview`（固定 URL・固定ハッシュ。アプリ実行時は外部接続しない） |

| ファイル | URL | 実バイト数 | SHA-256 |
| --- | --- | ---: | --- |
| `muscles.m.glb` | `https://roboticspineuniverse.com/assets/fullbody/muscles.m.glb` | 4,269,804 | `94a3106e7bb132c7887f28fa65cb11ea37c7a4d1c3569d21267f300c1abf067f` |
| `skin.m.glb` | `https://roboticspineuniverse.com/assets/fullbody/skin.m.glb` | 320,896 | `8e03ddeb28f6f0810502768536393b3971101b620c67f9218dc4c7923440b5d6` |
| `parts.json` | `https://roboticspineuniverse.com/assets/fullbody/parts.json` | 588,837 | `af17c54c3badedc34632c4680fe46393993ea0a6707eac4033470e24e41ab356` |

- モデルデータの元は **BodyParts3D 4.0**（DBCLS）。クレジット：
  `BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International`（CC BY 4.0）。
- 配布者は [methods](https://roboticspineuniverse.com/methods) で、Body tab の
  骨格・筋・血管・臓器・脳・皮膚は BodyParts3D 4.0 由来で、各パーツを誤差上限つきで
  簡略化し、順序規則でレイヤーへ分類し、パーツごとに bounding box を 2 mm 以上動かさないと説明している。
- 配布サイトの本文・画像などのコンテンツは CC BY-NC-SA 4.0、サイトのコードは MIT。
  本アプリは**モデルファイルのみ**をローカルへ取得して表示し、本文・画像は取り込まない。
- 再配布条件はサイト上でモデル単位に明示されていない。本アプリはローカル試用にとどめ、
  モデルファイルの再配布物としての公開可否は別途確認が必要（下記「制限」）。

## 2. 配布物の形式（実データ解析）

| 項目 | 筋肉 | 皮膚 |
| --- | --- | --- |
| コンテナ | glTF 2.0 バイナリ（`asset.generator = glTF-Transform v4.5.1`） | 同左 |
| 必須拡張 | `EXT_meshopt_compression`, `KHR_mesh_quantization` | 同左 |
| メッシュ | 1 primitive（`mode: 4`） | 1 primitive |
| 頂点属性 | `POSITION`(int16 normalized), `NORMAL`(int8 normalized), `_PART`(uint16 normalized) | 同左（`_PART` は全頂点 0） |
| 材質・テクスチャ | なし（`materials` / `images` / `textures` 未定義） | なし |
| 頂点数 | 567,222 | 23,043 |
| 三角形数 | 423,016 | 45,000 |
| index 本数 | 1,269,048（uint32） | 135,000（uint16） |

- `EXT_meshopt_compression` が**必須**のため、Three.js の
  `MeshoptDecoder`（`three/addons/libs/meshopt_decoder.module.js`）を
  `GLTFLoader.setMeshoptDecoder()` へ設定している。Draco 等は不要。
- node は 1 個で、`translation` と**一様 `scale`（筋肉 804.88 / 皮膚 859.72）**を持つ。
  `KHR_mesh_quantization` の逆量子化はこの node 変換で行われるため、
  **node transform を保持したまま**シーンへ追加する（頂点を書き換えない）。
- GLTFLoader は未知の属性名を小文字化するため、読み込み後の属性名は `_part` になる。
  実装は `_part` を読み、無ければ `_PART` を参照する。

## 3. 座標系

`parts.json` の `frame` に従う。

- シーン座標は `three.js (x, y, z) = (right, superior, posterior)`、1 unit = 1 mm。
  BodyParts3D 元座標 `(x = left, y = posterior, z = superior)` からの変換は `scene = (-x, z, y)`。
- したがって **+X が被写体の右、+Y が頭側、+Z が背側**。既存 OBJ モードの
  「前 = +Z」に合わせるため、GLB モードは共通 root を **Y 軸で 180°** 回転する
  （剛体回転のみ。反射・左右反転はしない）。
- 既存 OBJ 用の `MODEL_ROOT_ROTATION_X = -90°`（Z 上 → Y 上）は **適用しない**。
  適用すると二重変換になる。
- 筋肉と皮膚は同じ root の子として同じ変換だけを受ける。個別の center / scale は行わない。
- 実測で `parts.json` の min/max は GLB の node 変換後 bounds と 1 mm 未満で一致した
  （例：左小胸筋 min `[-130.2, 1181.7, -173.0]` / max `[-69.7, 1326.7, -80.3]`、
  GLB 実頂点から求めた値との差は各軸 1 mm 未満）。部位 fit はこの宣言 bounds を使う。

## 4. 部位ラベル ↔ parts 配列の対応（根拠）

- 配布 `parts.json` の `layers.muscles.parts` は 440 件。`_PART` 属性の実値は
  `round(属性値 × 65535)` で、**0〜439 が 1 件ずつ出現**し、440 件すべてが使われる。
- 各ラベルの実頂点 bounds を `parts[label].min/max` と比較した結果、全 440 件で
  差が 1 mm 未満だった。**ラベル = parts 配列の添字**と確定できる。
  （配列 index を根拠なしに採用したのではなく、実頂点 bounds の一致で確認している）
- 1,269,048 頂点の index を三角形単位で走査し、**同じ三角形の 3 頂点のラベルが
  一致しない箇所は 0 件**だった。
- 皮膚は `_PART` が全頂点 0 で `layers.skin.parts` は 1 件。部位選択の対象外。

### 既存カタログとの対応

- 440 部位のうち **379 部位の FMA が既存カタログの概念 ID（`FMA...`）と一致**した。
  一致した 375 部位に既存の日本語名を補完する（残り 4 件はカタログ側に日本語名が無い）。
- 既存カタログの筋概念は 380 件。440 部位に無いのは
  `FMA21930 external anal sphincter` 1 件のみで、これは配布 `parts.json` の
  `audit.droppedOverlaps` で重複として落とされている。
- 逆に、FMA がカタログに無い配布部位が 61 件ある（大胸筋の腹部など部分概念）。
  **配布部位と ELEMENT は一対一ではない**。今回の画面は配布部位単位で動かし、
  既存 ELEMENT への差し替えは行わない。
- 名称から FMA / ELEMENT を推測しない。一致しない部位は配布英語名のまま表示する。

### 収録数の比較（筋肉）

| 指標 | 既存 OBJ（カタログ） | 軽量GLB | 比率 |
| --- | ---: | ---: | ---: |
| 三角形 | 2,311,852 | 423,016 | 18.3% |
| 頂点 | 1,656,047 | 567,222 | 34.3% |
| 配布/収録単位 | 403 ELEMENT / 380 概念 | 440 部位 | — |
| ファイル容量 | 181,315,733 B | 4,269,804 B | 2.4% |

## 5. 試用対象の部位（実データ確認済み）

| 部位 | 配布 ID | FMA | 三角形 | 宣言 bounds（min / max, mm） |
| --- | --- | --- | ---: | --- |
| 左小胸筋 | `left-pectoralis-minor` | FMA13376 | 1,374 | `[-130.2, 1181.7, -173.0]` / `[-69.7, 1326.7, -80.3]` |
| 右小胸筋 | `right-pectoralis-minor` | FMA13375 | — | — |
| 左前斜角筋 | `left-scalenus-anterior` | FMA13393 | 276 | `[-55.0, 1334.3, -96.8]` / `[-21.0, 1421.0, -78.9]` |
| 左中斜角筋 | `left-scalenus-medius` | FMA13391 | 720 | `[-54.3, 1343.2, -86.0]` / `[-20.9, 1448.6, -71.4]` |
| 左後斜角筋 | `left-scalenus-posterior` | FMA13389 | 410 | `[-72.8, 1341.4, -81.4]` / `[-23.6, 1403.0, -56.1]` |
| 右前斜角筋 | `right-scalenus-anterior` | FMA13392 | — | — |
| 右中斜角筋 | `right-scalenus-medius` | FMA13390 | — | — |
| 右後斜角筋 | `right-scalenus-posterior` | FMA13388 | — | — |

小胸筋・斜角筋はいずれも FMA 一致で日本語名を補完できた。小胸筋は前胸壁の深層に
あるため、全体表示では大胸筋に隠れる。単独表示で形状（起始・停止へ向かう走行）を
確認できる。ただし配布物はパーツ単位の簡略化（誤差上限 3 mm・最小 24 三角形）なので、
筋線維や厚みの細部は表現されない。

## 6. 画面と操作

| 操作 | 内容 |
| --- | --- |
| 軽量GLB（試用） / 既存OBJ（全身アトラス） | ヘッダーで切り替え。`v-if` で排他的にマウントし、非表示側の canvas と描画ループは破棄する |
| 回転・ズーム・平行移動 | OrbitControls。既存 OBJ と同程度の操作感 |
| 皮膚ガイド | ON/OFF と不透明度（初期 8%、`transparent` + `depthWrite: false`）。raycast 対象外 |
| 部位選択 | 筋肉メッシュのクリック、または筋肉リスト・確認ボタン。選択部位だけを別 index のハイライト Mesh で着色する |
| 対象へ寄る | 宣言 bounds からカメラをフィット（約 420 ms、`prefers-reduced-motion` では即時） |
| 対象のみ表示 / 全体に戻す | 筋肉 geometry の index を対象部位の三角形だけへ差し替える（元 index は保持） |
| 全身へ戻る | 筋肉＋皮膚の宣言 bounds の和へフィット |
| 視点 | 前面 / 背面 / 左側面 / 右側面（現在の距離を保って向きだけ変える） |
| 失敗時 | レイヤー別に状態とメッセージ、再試行ボタン。筋肉だけ成功しても操作可能（`partial`）。メタデータ取得に失敗した場合は再試行と「既存OBJで表示」を出す |

## 7. 実測（ローカル）

条件：開発サーバー（Vite, 127.0.0.1）、Chromium（Playwright、DPR 0.8）、ウォームキャッシュ。
固定回線・実機スマホでの比較は未実施。

| 指標 | 値 |
| --- | --- |
| 初回表示（ページ再読込 → 状態「表示可能」） | 202 ms |
| 取得ファイル（軽量GLBモード） | `parts.json` 588,837 B + `muscles.m.glb` 4,269,804 B + `skin.m.glb` 320,896 B |
| 既存OBJ取得 | 軽量GLBモードで **0 件**（`public/models/atlas/*.obj` へのリクエストなし） |
| draw call（通常表示） | 2（筋肉 1 + 皮膚 1） |
| draw call（選択中） | 3（+ ハイライト） |
| 描画三角形（通常） | 468,016（= 423,016 + 45,000） |
| 描画三角形（左小胸筋を単独表示） | 47,748（= 1,374 + ハイライト 1,374 + 皮膚 45,000） |
| 常駐（JS ヒープ、10 回切り替え後） | 約 117 MB |
| モード切り替え 10 回 | canvas は常に 1 個。破棄時に進行中の OBJ 取得は `ERR_ABORTED` で中断 |

未計測：GPU メモリ、展開後の geometry buffer 実測、FPS（固定条件の比較）、
スマホ実機、キャッシュ無効時のコールド転送。

## 8. 制限と注意

- 配布モデルは**概念単位の部位ラベル**であり、既存 ELEMENT（403 件）と一対一対応しない。
  既存詳細 OBJ への動的差し替えは行っていない。
- 材質・テクスチャはデータに含まれない。色はアプリ側の単色指定（筋肉 `0xa9504a`、
  皮膚 `0x9fb0c0`、選択 `0xffd166`）。
- 部位単独表示は index の差し替えであり、geometry を分割しない（draw call を増やさない）。
  単独表示中は他部位が非表示になるため、位置関係の確認には全体表示へ戻す。
- 皮膚は透明ガイドで、選択・fit の対象にしない。
- 宣言 bounds と実頂点の差が 8 mm を超えた場合は通知を出す実装上の安全弁がある
  （今回のデータでは発火しない）。
- モデルファイルの再配布条件は配布サイトで明示されていない。リポジトリへ同梱する場合は
  公開前に条件を確認すること。

## 9. 更新手順

```sh
npm run fetch:preview          # 取得済みでハッシュ一致なら何もしない
npm run fetch:preview -- --force  # 上流の更新を確認したうえで再取得
```

`scripts/fetch-preview-models.mjs` は期待バイト数と SHA-256 を固定している。
上流が更新されるとハッシュ不一致で停止し、ファイルを保存しない。更新する場合は
実データを解析し直し、期待値を手で書き換える。

## 10. 検証結果

- `npm test`：51 件成功（`tests/lightweightParts.test.ts` を含む）。
- `npm run build`：成功。
- ブラウザ（1 レイアウト）：表示・回転/ズーム/パン・選択・単独表示・対象 fit・
  皮膚 OFF/不透明度・視点・resize・筋肉のみ失敗からの再試行・10 回のモード切り替えを確認。
- 未確認：スマホ実機、キャッシュ無効・固定回線での比較、FPS の固定条件計測。

## 11. 判定

**そのまま採用候補（部位 ID と座標は信頼できる／描画は十分軽い）。ただし形状は概念確認向け。**

- 良い点：読み込みが軽く（筋肉 4.3 MB・45 万三角形・draw call 2）、部位ラベルが
  実データで検証でき、既存カタログの日本語名と FMA で接続できる。
- 注意点：403 ELEMENT との一対一対応は無い。筋の細部形状は簡略化されており、
  小胸筋・斜角筋のような深層筋は単独表示でも解像度が低い。
- 次の課題：注目部位だけ既存詳細 OBJ へ切り替える場合の FMA・座標一致検証、
  配布モデルの再配布条件の確認、固定条件での FPS と GPU メモリ計測。
