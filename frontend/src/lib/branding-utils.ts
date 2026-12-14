export const DEFAULT_SYSTEM_NAME = 'NewTEA - Triam Evaluation & Assessment'
export const DEFAULT_SYSTEM_DETAIL = 'ระบบบันทึกผลการเรียนประจำรายวิชา โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ'
export const DEFAULT_FAVICON_URL = '/icon.svg'

export function isSafeBrandingAssetUrl(url?: string): boolean {
  const val = (url || '').trim()
  return (
    val !== '' &&
    (val.startsWith('/uploads/') || val.startsWith('https://') || val.startsWith('http://'))
  )
}

export function resolveEffectiveFaviconUrl(siteFavicon?: string): string {
  return isSafeBrandingAssetUrl(siteFavicon) ? (siteFavicon || '').trim() : DEFAULT_FAVICON_URL
}

export function inferFaviconMimeType(url: string): string | undefined {
  const cleanPath = url.split(/[?#]/)[0].toLowerCase()
  if (cleanPath.endsWith('.svg')) return 'image/svg+xml'
  if (cleanPath.endsWith('.png')) return 'image/png'
  if (cleanPath.endsWith('.ico')) return 'image/x-icon'
  if (cleanPath.endsWith('.webp')) return 'image/webp'
  if (cleanPath.endsWith('.gif')) return 'image/gif'
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg'
  return undefined
}

export function formatDocumentTitle(systemName?: string, systemDetail?: string): string {
  const name = (systemName || '').trim() || 'NewTEA'
  const detail = (systemDetail || '').trim()
  return detail ? `${name} | ${detail}` : name
}
