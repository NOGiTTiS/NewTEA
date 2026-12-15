'use client'

import * as React from 'react'
import { useLocaleStore } from '@/lib/locale-store'

export function LocaleSync() {
  const locale = useLocaleStore((s) => s.locale)

  React.useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale
    }
  }, [locale])

  return null
}
