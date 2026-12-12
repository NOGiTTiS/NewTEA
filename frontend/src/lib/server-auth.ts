import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'

export async function requireServerRole(allowedRoles: string[], callbackPath?: string) {
  let session: Awaited<ReturnType<typeof auth.api.getSession>> = null
  try {
    session = await auth.api.getSession({
      headers: await headers()
    })
  } catch {
    session = null
  }

  if (!session?.user) {
    const target = callbackPath
      ? `/login?callbackUrl=${encodeURIComponent(callbackPath)}`
      : '/login'
    redirect(target)
  }

  const role = ((session.user as { role?: string }).role || '').toUpperCase()
  if (!allowedRoles.includes(role)) {
    redirect('/')
  }

  return session
}
