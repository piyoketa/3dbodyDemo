/**
 * 表示対象モデルの定義。
 * 名称・IDは公式配布物（isa_parts_list.txt / isa_element_parts.txt）で確認した値のみを記載する。
 * 確認できていない日本語名・FMA IDを推測で追加しない。
 */
export interface AnatomyModelDefinition {
  /** アプリ内部での識別子 */
  id: string
  /** 画面に表示する名称（公式英語名） */
  label: string
  /** 参考として表示する和名（確認できた場合のみ） */
  japaneseLabel?: string
  /** japaneseLabel の根拠 */
  japaneseLabelSource?: string
  /** 公式の概念ID（FMA） */
  conceptId: string
  /** 公式の3D表現ID（BP） */
  representationId: string
  /** OBJファイルID（FJ）。ZIP内のファイル名と一致する */
  elementFileId: string
  /** 元アーカイブ内のファイル名 */
  sourceFile: string
  /** UI に出す補足 */
  note?: string
  /** ブラウザから取得する URL */
  url: string
}

const baseUrl = import.meta.env.BASE_URL

export const SAMPLE_MODEL: AnatomyModelDefinition = {
  id: 'FJ1395M',
  label: 'long head of left biceps femoris',
  japaneseLabel: '大腿二頭筋の長頭',
  japaneseLabelSource: '親概念 FMA45887 の公式和名（大腿二頭筋の長頭）',
  conceptId: 'FMA45889',
  representationId: 'BP8331',
  elementFileId: 'FJ1395M',
  sourceFile: 'FJ1395M.obj',
  note:
    '公式表で「long head of left biceps femoris」に対応する単一ELEMENT。親概念 FMA45887（long head of biceps femoris）は左右2つのELEMENT（FJ1395 / FJ1395M）で構成されるため、このモデル単体を構造全体とは表示しない。',
  url: `${baseUrl}models/sample.obj`,
}

export const DATA_SOURCE = {
  title: 'BodyParts3D',
  archive: 'isa_BP3D_4.0_obj_99.zip（ポリゴン99%削減版）',
  credit:
    'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  licenseName: 'CC BY 4.0 International',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  downloadUrl: 'https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/download.html',
  readmeUrl: 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README.html',
  licensePageUrl: 'https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/lic.html',
} as const
