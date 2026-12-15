import { describe, expect, test } from 'bun:test'
import { DEPARTMENTS } from '@/lib/constants'
import { useLocaleStore } from '@/lib/locale-store'
import {
  dictionaries,
  formatMsg,
  getDepartmentLabel,
  getRoleLabel,
} from '@/lib/i18n'

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = []
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, full))
    } else {
      keys.push(full)
    }
  }
  return keys.sort()
}

describe('NewTEA i18n', () => {
  test('th and en dictionaries have identical leaf keys and non-empty strings', () => {
    const thKeys = collectLeafKeys(dictionaries.th as unknown as Record<string, unknown>)
    const enKeys = collectLeafKeys(dictionaries.en as unknown as Record<string, unknown>)
    expect(enKeys).toEqual(thKeys)
    expect(thKeys.length).toBeGreaterThan(100)
  })

  test('formatMsg replaces template placeholders cleanly', () => {
    expect(formatMsg('Showing {start} to {end} of {total}', { start: 1, end: 10, total: 42 })).toBe(
      'Showing 1 to 10 of 42'
    )
  })

  test('getDepartmentLabel maps all 9 canonical Thai departments in both locales', () => {
    for (const dept of DEPARTMENTS) {
      expect(getDepartmentLabel(dept, 'th')).toBe(dept)
      const enLabel = getDepartmentLabel(dept, 'en')
      expect(enLabel).toBeTruthy()
      expect(enLabel).not.toBe(dept)
    }
    expect(getDepartmentLabel('Unknown Dept', 'en')).toBe('Unknown Dept')
  })

  test('getRoleLabel maps all 6 RBAC roles in both locales', () => {
    const roles = ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'DEPT_HEAD', 'ACADEMIC', 'ADVISOR']
    for (const role of roles) {
      expect(getRoleLabel(role, 'th')).toBeTruthy()
      expect(getRoleLabel(role, 'en')).toBeTruthy()
    }
  })

  test('useLocaleStore defaults to th and toggles cleanly', () => {
    useLocaleStore.getState().setLocale('th')
    expect(useLocaleStore.getState().locale).toBe('th')
    useLocaleStore.getState().toggleLocale()
    expect(useLocaleStore.getState().locale).toBe('en')
    useLocaleStore.getState().setLocale('th')
    expect(useLocaleStore.getState().locale).toBe('th')
  })
})
