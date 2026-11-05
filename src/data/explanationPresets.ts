/**
 * 説明用プリセット（表示例）。
 *
 * 施術者から聞いた関連の「仮説」を順に確認するための表示例であり、
 * 因果関係や痛みの診断を確定するものではない。
 * conceptIds は BodyParts3D 公式データで存在を確認した FMA ID のみを記載する。
 * 内訳・出典・品質は Documents/SPEC/explanation-presets.md を参照。
 */
import type { ViewDirection } from '../lib/anatomicalDirections'

export interface PresetConceptRef {
  id: string
  /** カタログとの照合に使う公式英語名（変更を検知するため保持する） */
  expectedEnglishName: string
}

export interface PresetStage {
  id: string
  title: string
  summary: string
  conceptIds: PresetConceptRef[]
  notes: string[]
}

export interface ExplanationPreset {
  id: string
  title: string
  disclaimer: string
  cameraDirection: ViewDirection
  stages: PresetStage[]
}

export const EXPLANATION_PRESET: ExplanationPreset = {
  id: 'back-gluteal-hamstring',
  title: '背中・左臀部・左大腿後面',
  disclaimer: '施術者から聞いた関連の仮説（表示例）。診断ではありません。',
  cameraDirection: 'back',
  stages: [
    {
      id: 'back',
      title: '① 背中（左脊柱起立筋群）',
      summary: '左の脊柱起立筋群のうち、腰部〜胸部の構成（腸肋筋・最長筋・棘筋）を表示します。',
      conceptIds: [
        { id: 'FMA22741', expectedEnglishName: 'left iliocostalis lumborum' },
        { id: 'FMA22753', expectedEnglishName: 'left longissimus thoracis' },
        { id: 'FMA22780', expectedEnglishName: 'left spinalis thoracis' },
      ],
      notes: [
        '脊柱起立筋は公式データに単一概念として存在しないため、収録済みの3筋（腸肋筋腰部・最長筋胸部・棘筋胸部）で構成しています。',
        '点状の痛みの位置は未特定です。施術者が指した部位そのものは表示していません。',
      ],
    },
    {
      id: 'gluteal',
      title: '② 左臀部',
      summary: '左大殿筋を初期表示例として表示します。',
      conceptIds: [{ id: 'FMA22329', expectedEnglishName: 'left gluteus maximus' }],
      notes: [
        '施術者が指した筋は未特定です。必要に応じて部位リストから左中殿筋（FMA22331）などに変更できます。',
      ],
    },
    {
      id: 'hamstring',
      title: '③ 左外側ハムストリングス',
      summary: '左大腿二頭筋の長頭と短頭を表示します。',
      conceptIds: [
        { id: 'FMA45889', expectedEnglishName: 'long head of left biceps femoris' },
        { id: 'FMA45892', expectedEnglishName: 'short head of left biceps femoris' },
      ],
      notes: [
        '長頭と短頭の両方を表示しており、長頭のみを大腿二頭筋全体として表示していません。',
        '坐骨神経など同領域の神経は BodyParts3D 4.0 に収録されていません。',
      ],
    },
  ],
}
