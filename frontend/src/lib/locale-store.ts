'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Locale } from './i18n/types'

interface LocaleState {
  locale: Locale
  setLocale: (locale: Locale) => void
  toggleLocale: () => void
}

export const useLocaleStore = create<LocaleState>()(
  persist(
    (set) => ({
      locale: 'th',
      setLocale: (locale: Locale) => set({ locale: locale === 'en' ? 'en' : 'th' }),
      toggleLocale: () =>
        set((state) => ({ locale: state.locale === 'th' ? 'en' : 'th' }))
    }),
    {
      name: 'tea_locale'
    }
  )
)
