'use client'

import * as React from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react'

interface AcademicErrorProps {
  error: Error & { digest?: string }
  reset: () => void
}

export default function AcademicError({ error, reset }: AcademicErrorProps) {
  React.useEffect(() => {
    console.error('[AcademicPageError]', error)
  }, [error])

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 sm:p-8 text-center space-y-5 shadow-lg">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400">
          <AlertTriangle className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            เกิดข้อผิดพลาดในการแสดงผลหน้าวิชาการ
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            ระบบพบข้อผิดพลาดชั่วคราวขณะประมวลผลข้อมูล กรุณาลองโหลดหน้านี้อีกครั้งหรือกลับไปที่หน้าหลัก
          </p>
          {error?.digest && (
            <p className="text-[11px] font-mono text-muted-foreground/80">
              รหัสอ้างอิง: {error.digest}
            </p>
          )}
        </div>

        <div className="pt-2 flex flex-col sm:flex-row items-center gap-2.5">
          <button
            type="button"
            onClick={reset}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs transition-all shadow-sm cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            ลองโหลดใหม่
          </button>
          <Link
            href="/"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all"
          >
            <ArrowLeft className="w-4 h-4" />
            กลับหน้าหลัก
          </Link>
        </div>
      </div>
    </div>
  )
}
