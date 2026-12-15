'use client'

import * as React from 'react'
import { useT } from '@/lib/i18n'
import { Globe } from 'lucide-react'

interface LanguageToggleProps {
  compact?: boolean
}

const emptySubscribe = () => () => {}

export function LanguageToggle({ compact = false }: LanguageToggleProps) {
  const { locale, setLocale, toggleLocale, t } = useT()
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )

  if (!mounted) {
    return (
      <div
        className={
          compact
            ? 'w-10 h-10 rounded-xl bg-muted animate-pulse'
            : 'w-20 h-9 rounded-xl bg-muted animate-pulse'
        }
      />
    )
  }

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggleLocale}
        className="w-10 h-10 rounded-xl border border-border bg-card/80 hover:bg-muted text-foreground flex items-center justify-center text-[11px] font-bold transition-all cursor-pointer shadow-xs active:scale-95"
        title={t.common.langSwitchTooltip}
        aria-label={t.common.langSwitchTooltip}
      >
        {locale === 'th' ? 'TH' : 'EN'}
      </button>
    )
  }

  return (
    <div
      className="flex items-center gap-0.5 p-1 bg-muted/60 border border-border rounded-xl"
      role="group"
      aria-label={t.common.langSwitchTooltip}
    >
      <Globe className="w-3.5 h-3.5 text-muted-foreground mx-1.5 shrink-0 hidden sm:block" />
      <button
        type="button"
        onClick={() => setLocale('th')}
        className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
          locale === 'th'
            ? 'bg-card text-brand-600 dark:text-brand-400 shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        }`}
        title="ภาษาไทย"
        aria-pressed={locale === 'th'}
      >
        TH
      </button>
      <button
        type="button"
        onClick={() => setLocale('en')}
        className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
          locale === 'en'
            ? 'bg-card text-brand-600 dark:text-brand-400 shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        }`}
        title="English"
        aria-pressed={locale === 'en'}
      >
        EN
      </button>
    </div>
  )
}
