import * as React from 'react'
import { requireServerRole } from '@/lib/server-auth'

export default async function DeptHeadLayout({
  children
}: {
  children: React.ReactNode
}) {
  await requireServerRole(['SUPER_ADMIN', 'ADMIN', 'DEPT_HEAD'], '/dept-head')
  return <>{children}</>
}
