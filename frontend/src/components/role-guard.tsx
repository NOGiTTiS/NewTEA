'use client'

import * as React from 'react'
import Link from 'next/link'
import { useSession } from '@/lib/auth-client'
import { useBrandingStore } from '@/lib/branding-store'
import { formatMsg, useT } from '@/lib/i18n'
import { ShieldAlert, ArrowLeft, LogIn, RefreshCw } from 'lucide-react'

interface RoleGuardProps {
  children: React.ReactNode
  allowedRoles?: string[]
}

export function RoleGuard({ children, allowedRoles }: RoleGuardProps) {
  const { data: session, isPending } = useSession()
  const { shortSystemName } = useBrandingStore()
  const { t } = useT()

  // 1. Loading State
  if (isPending) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3">
        <RefreshCw className="w-6 h-6 animate-spin text-brand-500" />
        <span className="text-xs text-muted-foreground font-medium">{t.auth.checkingSession}</span>
      </div>
    )
  }

  // 2. Unauthenticated State
  if (!session?.user) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-card border border-border rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-lg">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400">
            <LogIn className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              {t.auth.loginRequiredTitle}
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              {formatMsg(t.auth.loginRequiredDesc, { system: shortSystemName || 'NewTEA' })}
            </p>
          </div>
          <div className="pt-2 flex flex-col sm:flex-row items-center gap-2.5">
            <Link
              href="/login"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs transition-all shadow-sm"
            >
              <LogIn className="w-4 h-4" />
              {t.auth.signInWithSchool}
            </Link>
            <Link
              href="/"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all"
            >
              <ArrowLeft className="w-4 h-4" />
              {t.common.backHome}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // 3. Role Authorization Check
  const userRole = (session.user as { role?: string }).role || 'TEACHER'

  // SUPER_ADMIN always passes (ADMIN must be explicitly listed in allowedRoles)
  if (userRole.toUpperCase() === 'SUPER_ADMIN') {
    return <>{children}</>
  }

  // Check if user role matches allowed roles
  if (allowedRoles && allowedRoles.length > 0) {
    const isAllowed = allowedRoles.some((r) => r.toUpperCase() === userRole.toUpperCase())
    if (!isAllowed) {
      return (
        <div className="min-h-[60vh] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-card border border-border rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-lg">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-bold tracking-tight text-foreground">
                {t.auth.forbiddenTitle}
              </h2>
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                {formatMsg(t.auth.forbiddenDesc, {
                  role: userRole,
                  allowed: allowedRoles.join(', '),
                })}
              </p>
            </div>
            <div className="pt-2 flex flex-col sm:flex-row items-center gap-2.5">
              <Link
                href="/"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs transition-all shadow-sm"
              >
                <ArrowLeft className="w-4 h-4" />
                {t.common.backHome}
              </Link>
              <Link
                href="/login"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all"
              >
                <LogIn className="w-4 h-4" />
                {t.auth.switchAccount}
              </Link>
            </div>
          </div>
        </div>
      )
    }
  }

  return <>{children}</>
}
