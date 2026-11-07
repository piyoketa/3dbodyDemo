/** 同梱する関係性メモ JSON の相対パス。BASE_URL は呼び出し側で付ける。 */
export const CONNECTION_MEMO_FILES = [
  'memos/symptom-1.json',
  'memos/symptom-2.json',
  'memos/upper-crossed-syndrome.json',
] as const

/** Exact pre-Z-Anatomy bundled contents. Edited user memos never match. */
export const PRE_Z_ANATOMY_MEMO_FINGERPRINTS: Record<string, string | readonly string[]> = {
  'symptom-1-left-serratus-pain': 'e6005770bad5c2403c83eedbe0a32631dfbb61e98d88c8633a3f600cb49cafef',
  'symptom-2-left-back-extension-pain': ['328d68c93878c23835cbdf78fd58c61ae9a77715529b94d53a8df0853609408f', 'b427667ec62bdaa69175c0e91ca2190a61607a11a5aa7d5ed8a59caa5224392a'],
}

export function resolveMemoAssetUrl(relativePath: string, baseUrl = import.meta.env.BASE_URL): string {
  return `${baseUrl}${relativePath}`
}

/**
 * カタログの日本語名が不自然に英語混じりになる場合だけ補う明示辞書。
 * 名称だけを補い、概念 ID や部位分類は変更しない。
 */
export const CONNECTION_NAME_OVERRIDES: Record<string, string> = {
  FMA33581: '右僧帽筋下部（上行部）',
  FMA33583: '左僧帽筋下部（上行部）',
  FMA33584: '右僧帽筋中部（横行部）',
  FMA33585: '左僧帽筋中部（横行部）',
  FMA33586: '右僧帽筋上部（下行部）',
  FMA33587: '左僧帽筋上部（下行部）',
  FMA58776: '右腸脛靭帯',
  FMA58777: '左腸脛靭帯',
  FMA22742: '右胸腸肋筋',
  FMA22743: '左胸腸肋筋',
  FMA46284: '左頸長筋の上斜部',
  FMA46286: '左頸長筋の垂直中間部',
  FMA46288: '左頸長筋の下斜部',
}

export function connectionConceptName(
  conceptId: string,
  concept: { japaneseName?: string; englishName: string } | undefined,
): string {
  return CONNECTION_NAME_OVERRIDES[conceptId] ?? concept?.japaneseName ?? concept?.englishName ?? conceptId
}
