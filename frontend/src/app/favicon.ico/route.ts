import { NextRequest, NextResponse } from 'next/server'
import { resolveEffectiveFaviconUrl } from '@/lib/branding-utils'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const baseUrl =
    process.env.BACKEND_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://127.0.0.1:8080'

  let siteFavicon: string | undefined

  try {
    const res = await fetch(`${baseUrl}/api/settings/public`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000)
    })
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Record<string, string>
        settings?: Record<string, string>
      }
      siteFavicon = json?.data?.site_favicon || json?.settings?.site_favicon
    }
  } catch {
    // Fallback to default favicon when backend is unreachable
  }

  const target = resolveEffectiveFaviconUrl(siteFavicon)
  const redirectUrl =
    target.startsWith('http://') || target.startsWith('https://')
      ? target
      : new URL(target, request.url)

  return NextResponse.redirect(redirectUrl, {
    status: 307,
    headers: {
      'Cache-Control': 'no-store'
    }
  })
}
