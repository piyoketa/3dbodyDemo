/**
 * 選択部位の白線用マスク処理（Three.js / WebGL 非依存の純粋関数）。
 *
 * 入力は選択部位だけを描いた二値マスク（0 = 背景、それ以外 = 選択面）。
 * 出力は「現在の視点での最外周」にだけ立つ細い band。
 *
 * - 選択した複数 ELEMENT の重なりは入力側で union 済み。内部の境界線は作らない。
 * - crop 外側から空ピクセルを flood-fill し、境界へ到達できない空領域を内部穴として埋める。
 *   内部穴の縁は外側ではないため band にならない。
 * - 離れた島はそれぞれの外周だけを持ち、島どうしを結ぶ線は作らない。
 */
export interface SelectionMaskOptions {
  /** band の幅（マスクのピクセル）。1 以上を想定。 */
  radiusPx: number
  /** これ未満の値は背景として扱う。 */
  threshold?: number
}

export const OUTLINE_EMPTY = 0
export const OUTLINE_STROKE = 255

/** マスクの非空境界（ピクセル）。空なら null。 */
export function maskBounds(
  mask: Uint8Array,
  width: number,
  height: number,
  threshold = 0,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y += 1) {
    const row = y * width
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x] <= threshold) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY }
}

export function buildSelectionOutlineMask(
  mask: Uint8Array,
  width: number,
  height: number,
  options: SelectionMaskOptions,
): Uint8Array {
  const result = new Uint8Array(width * height)
  if (width <= 0 || height <= 0) return result
  const threshold = options.threshold ?? 0
  const radius = Math.max(1, Math.floor(options.radiusPx))

  const solidCount = countSolid(mask, width * height, threshold)
  if (solidCount === 0) return result

  // 1. crop 境界から空ピクセルを 4 近傍でたどり、外側背景を求める。
  const outside = new Uint8Array(width * height)
  const queue = new Int32Array(width * height)
  let tail = 0
  const seed = (index: number): void => {
    if (outside[index] || mask[index] > threshold) return
    outside[index] = 1
    queue[tail] = index
    tail += 1
  }
  for (let x = 0; x < width; x += 1) {
    seed(x)
    seed((height - 1) * width + x)
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width)
    seed(y * width + width - 1)
  }
  let head = 0
  while (head < tail) {
    const index = queue[head]
    head += 1
    const x = index % width
    const y = (index - x) / width
    if (x > 0) seed(index - 1)
    if (x + 1 < width) seed(index + 1)
    if (y > 0) seed(index - width)
    if (y + 1 < height) seed(index + width)
  }

  // 2. 外側背景からの距離を radius まで求め、選択面のうち外側に接する帯だけを残す。
  //    内部穴は外側に到達しないため、その縁は帯にならない。
  const distance = new Uint8Array(width * height).fill(0xff)
  tail = 0
  for (let index = 0; index < outside.length; index += 1) {
    if (!outside[index]) continue
    distance[index] = 0
    queue[tail] = index
    tail += 1
  }
  head = 0
  while (head < tail) {
    const index = queue[head]
    head += 1
    const current = distance[index]
    if (current >= radius) continue
    const x = index % width
    const y = (index - x) / width
    const next = current + 1
    const visit = (neighbor: number): void => {
      if (distance[neighbor] <= next) return
      distance[neighbor] = next
      queue[tail] = neighbor
      tail += 1
    }
    if (x > 0) visit(index - 1)
    if (x + 1 < width) visit(index + 1)
    if (y > 0) visit(index - width)
    if (y + 1 < height) visit(index + width)
  }

  for (let index = 0; index < result.length; index += 1) {
    if (mask[index] <= threshold) continue
    if (distance[index] === 0xff) continue
    if (distance[index] > radius) continue
    result[index] = OUTLINE_STROKE
  }
  return result
}

function countSolid(mask: Uint8Array, length: number, threshold: number): number {
  let count = 0
  for (let index = 0; index < length; index += 1) {
    if (mask[index] > threshold) count += 1
  }
  return count
}
