/**
 * Netlify 本番環境など低解像度 GLB のみを配信するビルドかどうか。
 * VITE_LOW_RES_ONLY=true のときは高精細 OBJ 関連の読み込み・UI を無効化する。
 */
export const IS_LOW_RES_ONLY = import.meta.env.VITE_LOW_RES_ONLY === 'true'
