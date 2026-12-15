'use client'

import Link from 'next/link'
import { FileQuestion, Home } from 'lucide-react'
import { useT } from '@/lib/i18n'

export default function NotFound() {
  const { t } = useT()

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-border bg-card p-6 text-center shadow-sm space-y-4">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-brand/10 text-brand flex items-center justify-center">
          <FileQuestion className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-foreground">{t.errors.notFoundTitle}</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {t.errors.notFoundDesc}
          </p>
        </div>
        <div className="pt-2">
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-brand text-brand-foreground text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            <Home className="w-4 h-4" />
            {t.errors.backHomeBtn}
          </Link>
        </div>
      </div>
    </div>
  )
}
