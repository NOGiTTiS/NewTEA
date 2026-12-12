'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  DEFAULT_SYSTEM_NAME,
  DEFAULT_SYSTEM_DETAIL,
  formatDocumentTitle
} from './branding-utils'

export { formatDocumentTitle }

export interface BrandingState {
  systemName: string
  shortSystemName: string
  systemDetail: string
  schoolName: string
  schoolAddress: string
  directorName: string
  directorTitle: string
  siteLogo: string
  siteFavicon: string
  siteCopyright: string
  setBranding: (branding: Partial<BrandingState>) => void
}

export function computeShortSystemName(name?: string): string {
  if (!name) return 'NewTEA'
  const trimmed = name.trim()
  if (!trimmed) return 'NewTEA'
  return trimmed.split(' - ')[0].trim() || 'NewTEA'
}

export const useBrandingStore = create<BrandingState>()(
  persist(
    (set) => ({
      systemName: DEFAULT_SYSTEM_NAME,
      shortSystemName: 'NewTEA',
      systemDetail: DEFAULT_SYSTEM_DETAIL,
      schoolName: 'โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ',
      schoolAddress: 'ตำบลหัวรอ อำเภอเมืองพิษณุโลก จังหวัดพิษณุโลก',
      directorName: 'นายยงค์ยุทธ รุ่งแจ้ง',
      directorTitle: 'ผู้อำนวยการโรงเรียนเตรียมอุดมศึกษา ภาคเหนือ',
      siteLogo: '',
      siteFavicon: '',
      siteCopyright: '© 2026 โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ. All rights reserved.',
      setBranding: (branding) =>
        set((state) => {
          const nextSystemName = branding.systemName !== undefined ? branding.systemName : state.systemName
          const nextShort =
            branding.shortSystemName !== undefined
              ? branding.shortSystemName
              : computeShortSystemName(nextSystemName)
          return {
            ...state,
            ...branding,
            systemName: nextSystemName,
            shortSystemName: nextShort
          }
        })
    }),
    {
      name: 'tea_branding_store'
    }
  )
)
