import * as React from 'react'
import { requireServerRole } from '@/lib/server-auth'

export default async function AcademicLayout({
  children
}: {
  children: React.ReactNode
}) {
  await requireServerRole(['SUPER_ADMIN', 'ADMIN', 'ACADEMIC'], '/academic')
  return <>{children}</>
}
