import { describe, expect, it } from 'bun:test'
import {
  hexToRgb,
  rgbToHex,
  mixColors,
  getContrastColor,
  generateColorPalette,
  DEFAULT_DAY_COLORS,
  resolveEffectiveThemeColor,
  applyFavicon
} from '@/components/dynamic-branding'
import {
  isSafeBrandingAssetUrl,
  resolveEffectiveFaviconUrl,
  inferFaviconMimeType
} from '@/lib/branding-utils'

describe('Dynamic Branding Engine', () => {
  it('hexToRgb accurately converts hex color to rgb components', () => {
    const rgb1 = hexToRgb('#5f06c4')
    expect(rgb1).toEqual({ r: 95, g: 6, b: 196 })

    const rgb2 = hexToRgb('#ffffff')
    expect(rgb2).toEqual({ r: 255, g: 255, b: 255 })

    const rgb3 = hexToRgb('#000000')
    expect(rgb3).toEqual({ r: 0, g: 0, b: 0 })

    // Invalid fallback
    const fallback = hexToRgb('invalid')
    expect(fallback).toEqual({ r: 95, g: 6, b: 196 })
  })

  it('rgbToHex converts rgb values to valid hex code', () => {
    expect(rgbToHex(95, 6, 196)).toBe('#5f06c4')
    expect(rgbToHex(255, 255, 255)).toBe('#ffffff')
    expect(rgbToHex(0, 0, 0)).toBe('#000000')
    // Clamping test
    expect(rgbToHex(300, -10, 128)).toBe('#ff0080')
  })

  it('mixColors interpolates between two colors', () => {
    const white = { r: 255, g: 255, b: 255 }
    const black = { r: 0, g: 0, b: 0 }
    const mid = mixColors(black, white, 0.5)
    expect(mid).toBe('#808080')
  })

  it('getContrastColor returns high contrast foreground for dark and light backgrounds', () => {
    expect(getContrastColor({ r: 255, g: 255, b: 255 })).toBe('#0f172a') // Dark text on white
    expect(getContrastColor({ r: 0, g: 0, b: 0 })).toBe('#ffffff') // Light text on black
    expect(getContrastColor({ r: 95, g: 6, b: 196 })).toBe('#ffffff') // Brand purple needs white text
  })

  it('generateColorPalette generates 50 through 950 shades and foreground', () => {
    const palette = generateColorPalette('#5f06c4')
    expect(palette[500]).toBe('#5f06c4')
    expect(palette[50]).toMatch(/^#[0-9A-Fa-f]{6}$/)
    expect(palette[100]).toMatch(/^#[0-9A-Fa-f]{6}$/)
    expect(palette[950]).toMatch(/^#[0-9A-Fa-f]{6}$/)
    expect(palette.foreground).toBe('#ffffff')
  })

  it('DEFAULT_DAY_COLORS defines all 7 days of the week', () => {
    expect(Object.keys(DEFAULT_DAY_COLORS).length).toBe(7)
    expect(DEFAULT_DAY_COLORS[0].name).toBe('วันอาทิตย์')
    expect(DEFAULT_DAY_COLORS[0].defaultHex).toBe('#dc2626')
    expect(DEFAULT_DAY_COLORS[1].name).toBe('วันจันทร์')
    expect(DEFAULT_DAY_COLORS[1].defaultHex).toBe('#b45309')
    expect(DEFAULT_DAY_COLORS[2].name).toBe('วันอังคาร')
    expect(DEFAULT_DAY_COLORS[2].defaultHex).toBe('#db2777')
    expect(DEFAULT_DAY_COLORS[3].name).toBe('วันพุธ')
    expect(DEFAULT_DAY_COLORS[3].defaultHex).toBe('#059669')
    expect(DEFAULT_DAY_COLORS[4].name).toBe('วันพฤหัสบดี')
    expect(DEFAULT_DAY_COLORS[4].defaultHex).toBe('#ea580c')
    expect(DEFAULT_DAY_COLORS[5].name).toBe('วันศุกร์')
    expect(DEFAULT_DAY_COLORS[5].defaultHex).toBe('#0284c7')
    expect(DEFAULT_DAY_COLORS[6].name).toBe('วันเสาร์')
    expect(DEFAULT_DAY_COLORS[6].defaultHex).toBe('#7c3aed')
  })

  it('resolveEffectiveThemeColor returns custom primary color when auto theme is disabled', () => {
    const settings = {
      theme_auto_color_enabled: 'false',
      theme_primary_color: '#2563eb'
    }
    expect(resolveEffectiveThemeColor(settings)).toBe('#2563eb')
  })

  it('resolveEffectiveThemeColor falls back to #5f06c4 when invalid primary is provided', () => {
    const settings = {
      theme_auto_color_enabled: 'false',
      theme_primary_color: 'invalid-hex'
    }
    expect(resolveEffectiveThemeColor(settings)).toBe('#5f06c4')
  })

  it('resolveEffectiveThemeColor returns day color when auto theme is enabled', () => {
    const todayIndex = new Date().getDay()
    const expectedDefaultHex = DEFAULT_DAY_COLORS[todayIndex].defaultHex

    const settings = {
      theme_auto_color_enabled: 'true',
      theme_primary_color: '#2563eb'
    }
    expect(resolveEffectiveThemeColor(settings)).toBe(expectedDefaultHex)
  })

  it('resolveEffectiveThemeColor respects customized day color when auto theme is enabled', () => {
    const todayIndex = new Date().getDay()
    const todayKey = DEFAULT_DAY_COLORS[todayIndex].key

    const settings: Record<string, string> = {
      theme_auto_color_enabled: 'true',
      theme_primary_color: '#2563eb',
      [todayKey]: '#10b981'
    }
    expect(resolveEffectiveThemeColor(settings)).toBe('#10b981')
  })
})

interface MockLinkElement {
  rel: string
  href: string
  type: string
  sizes: string
  removedAttributes: string[]
  removeAttribute: (name: string) => void
}

function createMockLink(initial: Partial<MockLinkElement> = {}): MockLinkElement {
  const el: MockLinkElement = {
    rel: initial.rel || '',
    href: initial.href || '',
    type: initial.type || '',
    sizes: initial.sizes || '',
    removedAttributes: [],
    removeAttribute(name: string) {
      el.removedAttributes.push(name)
      if (name === 'type') el.type = ''
      if (name === 'sizes') el.sizes = ''
    }
  }
  return el
}

describe('Favicon & Branding Asset Utilities', () => {
  it('isSafeBrandingAssetUrl allows /uploads/, https://, and http:// only', () => {
    expect(isSafeBrandingAssetUrl('/uploads/branding/favicon.png')).toBe(true)
    expect(isSafeBrandingAssetUrl('  https://tn.ac.th/favicon.ico  ')).toBe(true)
    expect(isSafeBrandingAssetUrl('http://localhost:8080/uploads/branding/a.png')).toBe(true)
    expect(isSafeBrandingAssetUrl('')).toBe(false)
    expect(isSafeBrandingAssetUrl('   ')).toBe(false)
    expect(isSafeBrandingAssetUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeBrandingAssetUrl('data:image/png;base64,AAA')).toBe(false)
    expect(isSafeBrandingAssetUrl('//evil.example/favicon.ico')).toBe(false)
  })

  it('resolveEffectiveFaviconUrl returns trimmed URL or /icon.svg fallback', () => {
    expect(resolveEffectiveFaviconUrl('  /uploads/branding/fav.png  ')).toBe('/uploads/branding/fav.png')
    expect(resolveEffectiveFaviconUrl('')).toBe('/icon.svg')
    expect(resolveEffectiveFaviconUrl(undefined)).toBe('/icon.svg')
    expect(resolveEffectiveFaviconUrl('javascript:alert(1)')).toBe('/icon.svg')
  })

  it('inferFaviconMimeType maps supported extensions and ignores query strings', () => {
    expect(inferFaviconMimeType('/icon.svg')).toBe('image/svg+xml')
    expect(inferFaviconMimeType('/uploads/branding/fav.png?v=123')).toBe('image/png')
    expect(inferFaviconMimeType('/uploads/branding/fav.ICO#hash')).toBe('image/x-icon')
    expect(inferFaviconMimeType('/uploads/branding/fav.webp')).toBe('image/webp')
    expect(inferFaviconMimeType('/uploads/branding/fav.gif')).toBe('image/gif')
    expect(inferFaviconMimeType('/uploads/branding/fav.jpg')).toBe('image/jpeg')
    expect(inferFaviconMimeType('/uploads/branding/fav.jpeg')).toBe('image/jpeg')
    expect(inferFaviconMimeType('/uploads/branding/fav.unknown')).toBeUndefined()
  })

  it('applyFavicon updates existing links in place with correct MIME type and removes stale sizes', () => {
    const originalDocument = globalThis.document
    const existingIcon = createMockLink({
      rel: 'icon',
      href: '/icon.svg?123',
      type: 'image/svg+xml',
      sizes: '32x32'
    })
    const existingSecondary = createMockLink({
      rel: 'icon',
      href: '/old.ico',
      type: 'image/x-icon',
      sizes: '16x16'
    })
    const appended: MockLinkElement[] = []

    const mockHead = {
      querySelectorAll: () => [existingIcon, existingSecondary],
      appendChild: (node: MockLinkElement) => {
        appended.push(node)
        return node
      }
    }

    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        head: mockHead,
        createElement: () => createMockLink()
      }
    })

    try {
      applyFavicon('/uploads/branding/custom.png')

      expect(existingIcon.href).toBe('/uploads/branding/custom.png')
      expect(existingIcon.type).toBe('image/png')
      expect(existingIcon.sizes).toBe('')
      expect(existingIcon.removedAttributes).toContain('sizes')

      expect(existingSecondary.href).toBe('/uploads/branding/custom.png')
      expect(existingSecondary.type).toBe('image/png')
      expect(existingSecondary.sizes).toBe('')

      // shortcut icon was missing, so it should be created and appended
      expect(appended.length).toBe(1)
      expect(appended[0].rel).toBe('shortcut icon')
      expect(appended[0].href).toBe('/uploads/branding/custom.png')
      expect(appended[0].type).toBe('image/png')
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: originalDocument
      })
    }
  })

  it('applyFavicon creates icon and shortcut icon links when head has none and resets to /icon.svg when empty', () => {
    const originalDocument = globalThis.document
    const appended: MockLinkElement[] = []

    const mockHead = {
      querySelectorAll: () => [],
      appendChild: (node: MockLinkElement) => {
        appended.push(node)
        return node
      }
    }

    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        head: mockHead,
        createElement: () => createMockLink()
      }
    })

    try {
      applyFavicon('')

      expect(appended.length).toBe(2)
      expect(appended[0].rel).toBe('icon')
      expect(appended[0].href).toBe('/icon.svg')
      expect(appended[0].type).toBe('image/svg+xml')

      expect(appended[1].rel).toBe('shortcut icon')
      expect(appended[1].href).toBe('/icon.svg')
      expect(appended[1].type).toBe('image/svg+xml')
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: originalDocument
      })
    }
  })
})
