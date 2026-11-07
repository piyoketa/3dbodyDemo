/**
 * 関係性メモの状態色（硬い / 弱い）の設定と色計算。
 *
 * - Three.js に依存させない。混色は sRGB の見た目ではなく光の量（linear）で行う。
 * - 色は必ず baseColor から計算し、前回の表示色へ繰り返し混ぜない（累積防止）。
 * - 硬い / 弱いのスイッチは独立しており、OFF の分類は元の色へ戻すだけ。
 */
import type { ConceptState } from './connectionMemoState'

export interface ConnectionAppearance {
  showTightTint: boolean
  showWeakTint: boolean
}

export interface ConnectionLinearColor {
  r: number
  g: number
  b: number
}

export const DEFAULT_CONNECTION_APPEARANCE: Readonly<ConnectionAppearance> = Object.freeze({
  showTightTint: true,
  showWeakTint: true,
})

/** 筋肉の自然な赤褐色。 */
export const MUSCLE_BASE_COLOR = 0xa9504a
/** 結合組織（筋膜・腱膜・靭帯）の淡いアイボリー。 */
export const CONNECTIVE_BASE_COLOR = 0xd3c5ab

export const TIGHT_TINT_COLOR = 0xd8402f
export const WEAK_TINT_COLOR = 0x6f7cf0
export const BOTH_TINT_COLOR = 0xb0559f

// 画面確認で「base と区別できない」と判断したため、当初の 0.22 / 0.24 から増強した。
export const TIGHT_TINT_RATIO = 0.45
export const WEAK_TINT_RATIO = 0.55
export const BOTH_TINT_RATIO = 0.5

export function cloneConnectionAppearance(
  appearance?: Partial<ConnectionAppearance> | null,
): ConnectionAppearance {
  return {
    showTightTint: appearance?.showTightTint ?? DEFAULT_CONNECTION_APPEARANCE.showTightTint,
    showWeakTint: appearance?.showWeakTint ?? DEFAULT_CONNECTION_APPEARANCE.showWeakTint,
  }
}

/** 元の状態 `both` はスイッチに応じて片方の混色へ落とす。色から状態を判定し直さない。 */
export function resolveConnectionTint(
  state: ConceptState,
  appearance: ConnectionAppearance,
): { color: number; ratio: number } | null {
  const tight = appearance.showTightTint
  const weak = appearance.showWeakTint
  switch (state) {
    case 'tight':
      return tight ? { color: TIGHT_TINT_COLOR, ratio: TIGHT_TINT_RATIO } : null
    case 'weak':
      return weak ? { color: WEAK_TINT_COLOR, ratio: WEAK_TINT_RATIO } : null
    case 'both':
      if (tight && weak) return { color: BOTH_TINT_COLOR, ratio: BOTH_TINT_RATIO }
      if (tight) return { color: TIGHT_TINT_COLOR, ratio: TIGHT_TINT_RATIO }
      if (weak) return { color: WEAK_TINT_COLOR, ratio: WEAK_TINT_RATIO }
      return null
    default:
      return null
  }
}

/**
 * 表面色（linear）を base から計算する。スイッチ OFF や状態 `none` は base をそのまま返す。
 */
export function resolveConnectionSurfaceColor(
  state: ConceptState,
  appearance: ConnectionAppearance,
  baseColor: number,
): ConnectionLinearColor {
  const base = srgbHexToLinear(baseColor)
  const tint = resolveConnectionTint(state, appearance)
  if (!tint) return base
  const target = srgbHexToLinear(tint.color)
  const ratio = tint.ratio
  return {
    r: base.r + (target.r - base.r) * ratio,
    g: base.g + (target.g - base.g) * ratio,
    b: base.b + (target.b - base.b) * ratio,
  }
}

export function srgbHexToLinear(hex: number): ConnectionLinearColor {
  return {
    r: srgbChannelToLinear(((hex >> 16) & 0xff) / 255),
    g: srgbChannelToLinear(((hex >> 8) & 0xff) / 255),
    b: srgbChannelToLinear((hex & 0xff) / 255),
  }
}

export function linearToSrgbHex(color: ConnectionLinearColor): number {
  const r = Math.round(clamp01(linearChannelToSrgb(color.r)) * 255)
  const g = Math.round(clamp01(linearChannelToSrgb(color.g)) * 255)
  const b = Math.round(clamp01(linearChannelToSrgb(color.b)) * 255)
  return (r << 16) | (g << 8) | b
}

function srgbChannelToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function linearChannelToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}
