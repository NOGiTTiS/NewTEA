export const DEFAULT_SYSTEM_NAME = 'NewTEA - Triam Evaluation & Assessment'
export const DEFAULT_SYSTEM_DETAIL = 'ระบบบันทึกผลการเรียนประจำรายวิชา โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ'

export function formatDocumentTitle(systemName?: string, systemDetail?: string): string {
  const name = (systemName || '').trim() || 'NewTEA'
  const detail = (systemDetail || '').trim()
  return detail ? `${name} | ${detail}` : name
}
