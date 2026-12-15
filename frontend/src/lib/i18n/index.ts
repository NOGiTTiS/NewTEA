'use client'

import * as React from 'react'
import { useLocaleStore } from '@/lib/locale-store'
import { en } from './en'
import { th } from './th'
import type { Dictionary, Locale } from './types'

export type { Dictionary, Locale } from './types'

export const dictionaries: Record<Locale, Dictionary> = {
  th,
  en,
}

export function getDictionary(locale: Locale = 'th'): Dictionary {
  return dictionaries[locale === 'en' ? 'en' : 'th']
}

export function formatMsg(
  template: string,
  params: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  )
}

export function getDepartmentLabel(dept: string, locale: Locale = 'th'): string {
  if (!dept) {
    return ''
  }
  const dict = getDictionary(locale)
  return dict.departments[dept] || dept
}

export function getRoleLabel(role: string, locale: Locale = 'th'): string {
  if (!role) {
    return ''
  }
  const dict = getDictionary(locale)
  const key = role.toUpperCase()
  return dict.roles[key] || role
}

const emptySubscribe = () => () => {}

export function useT() {
  const storeLocale = useLocaleStore((s) => s.locale)
  const setLocale = useLocaleStore((s) => s.setLocale)
  const toggleLocale = useLocaleStore((s) => s.toggleLocale)
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )

  const locale: Locale = mounted ? storeLocale : 'th'
  const t = getDictionary(locale)

  return {
    t,
    locale,
    setLocale,
    toggleLocale,
    mounted,
  }
}
