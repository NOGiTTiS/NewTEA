'use client'

import { useCallback, useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { fetchApi } from '@/lib/api'
import { useBrandingStore } from '@/lib/branding-store'
import {
  DEFAULT_SYSTEM_NAME,
  DEFAULT_SYSTEM_DETAIL,
  formatDocumentTitle,
  isSafeBrandingAssetUrl,
  resolveEffectiveFaviconUrl,
  inferFaviconMimeType
} from '@/lib/branding-utils'
import {
  DEFAULT_BRAND_PRIMARY_HEX,
  DEFAULT_DAY_COLORS,
  DayPaletteInfo
} from '@/lib/theme-tokens'

export interface RgbColor {
  r: number
  g: number
  b: number
}

export function hexToRgb(hex: string): RgbColor {
  const cleanHex = hex.replace('#', '')
  if (cleanHex.length !== 6) return { r: 95, g: 6, b: 196 }
  return {
    r: parseInt(cleanHex.substring(0, 2), 16),
    g: parseInt(cleanHex.substring(2, 4), 16),
    b: parseInt(cleanHex.substring(4, 6), 16)
  }
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.min(255, Math.max(0, Math.round(v)))
  return `#${[clamp(r), clamp(g), clamp(b)].map((x) => x.toString(16).padStart(2, '0')).join('')}`
}

export function mixColors(c1: RgbColor, c2: RgbColor, weight: number): string {
  const w1 = weight
  const w2 = 1 - weight
  return rgbToHex(
    c1.r * w1 + c2.r * w2,
    c1.g * w1 + c2.g * w2,
    c1.b * w1 + c2.b * w2
  )
}

export function getContrastColor(rgb: RgbColor): string {
  const yiq = (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000
  return yiq >= 150 ? '#0f172a' : '#ffffff'
}

export function generateColorPalette(baseHex: string) {
  const rgb = hexToRgb(baseHex)
  const white: RgbColor = { r: 255, g: 255, b: 255 }
  const black: RgbColor = { r: 0, g: 0, b: 0 }

  return {
    50: mixColors(rgb, white, 0.08),
    100: mixColors(rgb, white, 0.16),
    200: mixColors(rgb, white, 0.30),
    300: mixColors(rgb, white, 0.50),
    400: mixColors(rgb, white, 0.75),
    500: baseHex,
    600: mixColors(rgb, black, 0.85),
    700: mixColors(rgb, black, 0.70),
    800: mixColors(rgb, black, 0.55),
    900: mixColors(rgb, black, 0.40),
    950: mixColors(rgb, black, 0.25),
    foreground: getContrastColor(rgb)
  }
}

export type DayColorConfig = DayPaletteInfo
export { DEFAULT_DAY_COLORS }

export function resolveEffectiveThemeColor(settings: Record<string, string>): string {
  const isAuto = settings['theme_auto_color_enabled'] === 'true'
  if (isAuto) {
    const todayIndex = new Date().getDay()
    const dayConfig = DEFAULT_DAY_COLORS[todayIndex]
    const customHex = settings[dayConfig.key]
    if (customHex && /^#[0-9A-Fa-f]{6}$/.test(customHex)) {
      return customHex
    }
    return dayConfig.defaultHex
  }
  const primary = settings['theme_primary_color']
  if (primary && /^#[0-9A-Fa-f]{6}$/.test(primary)) {
    return primary
  }
  return DEFAULT_BRAND_PRIMARY_HEX
}

export function applyThemeColors(themeColor: string) {
  if (!themeColor || !/^#[0-9A-Fa-f]{6}$/.test(themeColor)) return
  if (typeof document === 'undefined') return

  const p = generateColorPalette(themeColor)
  const root = document.documentElement

  // 1. Set direct CSS variables on root style attribute
  root.style.setProperty('--color-brand-50', p[50])
  root.style.setProperty('--color-brand-100', p[100])
  root.style.setProperty('--color-brand-200', p[200])
  root.style.setProperty('--color-brand-300', p[300])
  root.style.setProperty('--color-brand-400', p[400])
  root.style.setProperty('--color-brand-500', p[500])
  root.style.setProperty('--color-brand-600', p[600])
  root.style.setProperty('--color-brand-700', p[700])
  root.style.setProperty('--color-brand-800', p[800])
  root.style.setProperty('--color-brand-900', p[900])
  root.style.setProperty('--color-brand-950', p[950])
  root.style.setProperty('--color-brand-foreground', p.foreground)

  root.style.setProperty('--primary', p[500])
  root.style.setProperty('--primary-hover', p[600])
  root.style.setProperty('--primary-foreground', p.foreground)
  root.style.setProperty('--ring', p[500])

  // 2. Inject or update dynamic <style id="tea-theme-override"> tag with !important
  // This guarantees that Tailwind CSS v4 @theme and .dark rules are strictly overridden across all components
  let styleEl = document.getElementById('tea-theme-override') as HTMLStyleElement | null
  if (!styleEl) {
    styleEl = document.createElement('style')
    styleEl.id = 'tea-theme-override'
    document.head.appendChild(styleEl)
  }

  styleEl.textContent = `
    :root, .dark {
      --color-brand-50: ${p[50]} !important;
      --color-brand-100: ${p[100]} !important;
      --color-brand-200: ${p[200]} !important;
      --color-brand-300: ${p[300]} !important;
      --color-brand-400: ${p[400]} !important;
      --color-brand-500: ${p[500]} !important;
      --color-brand-600: ${p[600]} !important;
      --color-brand-700: ${p[700]} !important;
      --color-brand-800: ${p[800]} !important;
      --color-brand-900: ${p[900]} !important;
      --color-brand-950: ${p[950]} !important;
      --color-brand-foreground: ${p.foreground} !important;
      --primary: ${p[500]} !important;
      --primary-hover: ${p[600]} !important;
      --primary-foreground: ${p.foreground} !important;
      --ring: ${p[500]} !important;
      --accent: ${p[50]} !important;
      --accent-foreground: ${p[700]} !important;
    }
    .dark {
      --primary: ${p[400]} !important;
      --primary-hover: ${p[300]} !important;
      --ring: ${p[400]} !important;
      --accent: ${p[900]} !important;
      --accent-foreground: ${p[200]} !important;
    }
  `

  try {
    localStorage.setItem('tea_theme_color', themeColor)
  } catch {
    // Ignore storage quota or restriction errors
  }
}

export function applyFavicon(faviconUrl?: string): void {
  if (typeof document === 'undefined' || !document.head) return

  const effectiveFavicon = resolveEffectiveFaviconUrl(faviconUrl)
  const mimeType = inferFaviconMimeType(effectiveFavicon)

  const syncLink = (el: HTMLLinkElement) => {
    el.href = effectiveFavicon
    if (mimeType) {
      el.type = mimeType
    } else {
      el.removeAttribute('type')
    }
    el.removeAttribute('sizes')
  }

  let hasIcon = false
  let hasShortcutIcon = false

  const existingLinks = document.head.querySelectorAll<HTMLLinkElement>("link[rel~='icon']")
  existingLinks.forEach((el) => {
    syncLink(el)
    const rel = (el.rel || '').toLowerCase().trim()
    if (rel === 'icon') hasIcon = true
    if (rel === 'shortcut icon') hasShortcutIcon = true
  })

  if (!hasIcon) {
    const link = document.createElement('link')
    link.rel = 'icon'
    syncLink(link)
    document.head.appendChild(link)
  }

  if (!hasShortcutIcon) {
    const shortcutLink = document.createElement('link')
    shortcutLink.rel = 'shortcut icon'
    syncLink(shortcutLink)
    document.head.appendChild(shortcutLink)
  }
}

export function DynamicBranding({ initialSettings }: { initialSettings?: Record<string, string> }) {
  const pathname = usePathname()
  const systemName = useBrandingStore((s) => s.systemName)
  const systemDetail = useBrandingStore((s) => s.systemDetail)
  const siteFavicon = useBrandingStore((s) => s.siteFavicon)
  const hasHydratedSettingsRef = useRef(false)

  useEffect(() => {
    document.title = formatDocumentTitle(systemName, systemDetail)
  }, [pathname, systemName, systemDetail])

  useEffect(() => {
    if (!hasHydratedSettingsRef.current) return
    applyFavicon(siteFavicon)
  }, [pathname, siteFavicon])

  const applySettingsPayload = useCallback((d: Record<string, string>, explicitColor?: string) => {
    const sysName = d['system_name']
    const sysDetail = d['system_detail'] !== undefined ? d['system_detail'] : DEFAULT_SYSTEM_DETAIL
    const schoolName = d['school_name']
    const faviconUrl = d['site_favicon']
    const siteLogo = d['site_logo']
    const siteCopyright = d['site_copyright']
    const safeLogo = isSafeBrandingAssetUrl(siteLogo) ? siteLogo.trim() : ''
    const safeFavicon = isSafeBrandingAssetUrl(faviconUrl) ? faviconUrl.trim() : ''

    hasHydratedSettingsRef.current = true

    useBrandingStore.getState().setBranding({
      systemName: sysName || DEFAULT_SYSTEM_NAME,
      systemDetail: sysDetail,
      schoolName: schoolName || 'โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ',
      schoolAddress: d['school_address'] || 'ตำบลหัวรอ อำเภอเมืองพิษณุโลก จังหวัดพิษณุโลก',
      directorName: d['director_name'] || 'นายยงค์ยุทธ รุ่งแจ้ง',
      directorTitle: d['director_title'] || 'ผู้อำนวยการโรงเรียนเตรียมอุดมศึกษา ภาคเหนือ',
      siteLogo: safeLogo,
      siteFavicon: safeFavicon,
      siteCopyright: siteCopyright || '© 2026 โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ. All rights reserved.'
    })

    const targetColor =
      explicitColor ||
      resolveEffectiveThemeColor(d) ||
      (typeof window !== 'undefined' ? localStorage.getItem('tea_theme_color') : null)

    if (targetColor && /^#[0-9A-Fa-f]{6}$/.test(targetColor)) {
      applyThemeColors(targetColor)
    }

    applyFavicon(safeFavicon)

    document.title = formatDocumentTitle(sysName || DEFAULT_SYSTEM_NAME, sysDetail)
  }, [])

  const updateBranding = useCallback((explicitColor?: string, forceFetch = false) => {
    if (typeof window !== 'undefined') {
      const activeColor = explicitColor || localStorage.getItem('tea_theme_color')
      if (activeColor && /^#[0-9A-Fa-f]{6}$/.test(activeColor)) {
        applyThemeColors(activeColor)
      }
      const cached = useBrandingStore.getState()
      if (cached.systemName) {
        document.title = formatDocumentTitle(cached.systemName, cached.systemDetail)
      }
    }

    if (!forceFetch && !explicitColor && initialSettings && Object.keys(initialSettings).length > 0) {
      applySettingsPayload(initialSettings)
      return
    }

    fetchApi<{ data?: Record<string, string>, settings?: Record<string, string> }>('/api/settings/public', {
      cache: 'no-store'
    })
      .then((res) => {
        const d = res?.data || res?.settings || {}
        applySettingsPayload(d, explicitColor)
      })
      .catch(() => {})
  }, [applySettingsPayload, initialSettings])

  useEffect(() => {
    updateBranding()

    // 1. Listen for in-app settings updated event
    const handleBrandingUpdated = (e?: Event) => {
      const customEvent = e as CustomEvent<{ themeColor?: string; settings?: Record<string, string> }>
      const newColor = customEvent?.detail?.themeColor
      if (newColor && /^#[0-9A-Fa-f]{6}$/.test(newColor)) {
        applyThemeColors(newColor)
      }
      if (customEvent?.detail?.settings) {
        applySettingsPayload(customEvent.detail.settings, newColor)
      }
      updateBranding(newColor, true)
    }

    // 2. Listen for cross-tab storage changes (sync across open tabs immediately)
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'tea_theme_color' && e.newValue && /^#[0-9A-Fa-f]{6}$/.test(e.newValue)) {
        applyThemeColors(e.newValue)
      }
      if (e.key === 'tea_branding_updated_at') {
        updateBranding(undefined, true)
      }
    }

    // 3. Midnight rollover check (every 60 seconds)
    let lastCheckedDay = new Date().getDay()
    const midnightInterval = setInterval(() => {
      const currentDay = new Date().getDay()
      if (currentDay !== lastCheckedDay) {
        lastCheckedDay = currentDay
        updateBranding(undefined, true)
      }
    }, 60000)

    window.addEventListener('branding-updated', handleBrandingUpdated)
    window.addEventListener('storage', handleStorageChange)

    return () => {
      clearInterval(midnightInterval)
      window.removeEventListener('branding-updated', handleBrandingUpdated)
      window.removeEventListener('storage', handleStorageChange)
    }
  }, [applySettingsPayload, updateBranding])

  return null
}
