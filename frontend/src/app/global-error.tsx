'use client'

import * as React from 'react'
import { useT } from '@/lib/i18n'

export default function GlobalError({
  reset
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const { t, locale } = useT()

  return (
    <html lang={locale}>
      <body className="min-h-screen flex items-center justify-center bg-background text-foreground p-6 font-sans">
        <div className="max-w-md w-full rounded-2xl border border-border bg-card p-6 text-center shadow-sm space-y-4">
          <h2 className="text-lg font-bold">{t.errors.genericTitle}</h2>
          <p className="text-sm text-muted-foreground">
            {t.errors.genericDesc}
          </p>
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-semibold cursor-pointer"
          >
            {t.errors.retryBtn}
          </button>
        </div>
      </body>
    </html>
  )
}
