'use client'

import * as React from 'react'

export default function GlobalError({
  reset
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="th">
      <body className="min-h-screen flex items-center justify-center bg-background text-foreground p-6 font-sans">
        <div className="max-w-md w-full rounded-2xl border border-border bg-card p-6 text-center shadow-sm space-y-4">
          <h2 className="text-lg font-bold">เกิดข้อผิดพลาดร้ายแรง</h2>
          <p className="text-sm text-muted-foreground">
            กรุณารีโหลดหน้าเว็บใหม่อีกครั้ง หากปัญหายังคงอยู่โปรดติดต่อผู้ดูแลระบบ
          </p>
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-semibold cursor-pointer"
          >
            ลองใหม่อีกครั้ง
          </button>
        </div>
      </body>
    </html>
  )
}
