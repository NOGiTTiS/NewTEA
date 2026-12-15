import type { Metadata } from 'next'
import { Prompt, Inter, Sarabun } from 'next/font/google'
import './globals.css'
import { ThemeProvider } from '@/components/theme-provider'
import { DynamicBranding } from '@/components/dynamic-branding'
import { LocaleSync } from '@/components/locale-sync'
import {
  DEFAULT_SYSTEM_NAME,
  DEFAULT_SYSTEM_DETAIL,
  formatDocumentTitle,
  resolveEffectiveFaviconUrl,
  inferFaviconMimeType
} from '@/lib/branding-utils'
import { Toaster } from 'sonner'

const prompt = Prompt({
  weight: ['300', '400', '500', '600', '700'],
  subsets: ['latin', 'thai'],
  variable: '--font-prompt',
  display: 'swap',
})

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
})

const sarabun = Sarabun({
  weight: ['400', '500', '600', '700'],
  subsets: ['latin', 'thai'],
  variable: '--font-sarabun',
  display: 'swap',
})

async function getPublicSettings(): Promise<Record<string, string>> {
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    return {}
  }
  const baseUrl = process.env.BACKEND_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8080'
  try {
    const res = await fetch(`${baseUrl}/api/settings/public`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000)
    })
    if (res.ok) {
      const json = (await res.json()) as { data?: Record<string, string>; settings?: Record<string, string> }
      return json?.data || json?.settings || {}
    }
  } catch {
    // Fallback to default branding metadata when backend is unreachable
  }
  return {}
}

export async function generateMetadata(): Promise<Metadata> {
  const d = await getPublicSettings()
  const systemName = d.system_name || DEFAULT_SYSTEM_NAME
  const systemDetail = d.system_detail !== undefined ? d.system_detail : DEFAULT_SYSTEM_DETAIL
  const effectiveFavicon = resolveEffectiveFaviconUrl(d.site_favicon)
  const faviconType = inferFaviconMimeType(effectiveFavicon)

  return {
    title: formatDocumentTitle(systemName, systemDetail),
    description: systemDetail || DEFAULT_SYSTEM_DETAIL,
    icons: {
      icon: faviconType
        ? [{ url: effectiveFavicon, type: faviconType }]
        : [{ url: effectiveFavicon }],
      shortcut: [effectiveFavicon]
    }
  }
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const initialSettings = await getPublicSettings()

  return (
    <html
      lang="th"
      suppressHydrationWarning
      className={`${prompt.variable} ${inter.variable} ${sarabun.variable}`}
    >
      <body className="antialiased min-h-screen bg-background text-foreground transition-colors">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <DynamicBranding initialSettings={initialSettings} />
          <LocaleSync />
          {children}
          <Toaster richColors position="top-right" />
        </ThemeProvider>
      </body>
    </html>
  )
}
