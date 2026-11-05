/**
 * Shift＋左クリックで非表示を要求する操作の判定。
 *
 * PointerEvent 全体には依存せず、判定に必要なプロパティだけを受け取る。
 * 通常クリックの選択・OrbitControls のドラッグ操作は変更しない。
 */

export const HIDE_CLICK_DRAG_THRESHOLD_PX = 5

export interface HideGestureEvent {
  pointerType: string
  button: number
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}

/**
 * マウスの左ボタン + Shift のみを非表示要求とみなす。
 * Ctrl / Meta / Alt との複合とタッチ入力は対象外。
 */
export function isHideGesture(event: HideGestureEvent): boolean {
  return (
    event.pointerType === 'mouse' &&
    event.button === 0 &&
    event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  )
}

export interface Point2D {
  x: number
  y: number
}

/** 押下位置から移動していないこと（往復ドラッグも除外する）。 */
export function isWithinClickThreshold(
  from: Point2D,
  to: Point2D,
  threshold = HIDE_CLICK_DRAG_THRESHOLD_PX,
): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) <= threshold
}
