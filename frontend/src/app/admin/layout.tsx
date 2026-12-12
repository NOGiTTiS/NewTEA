import * as React from 'react'
import { RoleGuard } from '@/components/role-guard'
import { requireServerRole } from '@/lib/server-auth'

export default async function AdminLayout({
  children
}: {
  children: React.ReactNode
}) {
  await requireServerRole(['SUPER_ADMIN', 'ADMIN', 'ACADEMIC'], '/admin')
  return <RoleGuard allowedRoles={['ADMIN', 'ACADEMIC']}>{children}</RoleGuard>
}
