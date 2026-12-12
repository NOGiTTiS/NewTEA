export interface DayPaletteInfo {
  dayIndex: number
  key:
    | 'theme_day_color_sun'
    | 'theme_day_color_mon'
    | 'theme_day_color_tue'
    | 'theme_day_color_wed'
    | 'theme_day_color_thu'
    | 'theme_day_color_fri'
    | 'theme_day_color_sat'
  name: string
  enName: string
  defaultHex: string
}

export const DEFAULT_BRAND_PRIMARY_HEX = '#5f06c4'

export const THEME_COLOR_PRESETS = [
  { name: 'ม่วงพระเกี้ยว (TUNorth)', hex: '#5f06c4' },
  { name: 'น้ำเงินเตรียม', hex: '#1e40af' },
  { name: 'ฟ้าสดใส', hex: '#0284c7' },
  { name: 'เขียวมรกต', hex: '#059669' },
  { name: 'ส้มสดใส', hex: '#ea580c' },
  { name: 'ชมพูกุหลาบ', hex: '#ec4899' },
  { name: 'แดงทับทิม', hex: '#dc2626' }
] as const

// Monday uses accessible amber/gold (#b45309) for >= 4.5:1 WCAG AA contrast with white text
export const DEFAULT_DAY_COLORS: Record<number, DayPaletteInfo> = {
  0: { dayIndex: 0, key: 'theme_day_color_sun', name: 'วันอาทิตย์', enName: 'Sunday', defaultHex: '#dc2626' },
  1: { dayIndex: 1, key: 'theme_day_color_mon', name: 'วันจันทร์', enName: 'Monday', defaultHex: '#b45309' },
  2: { dayIndex: 2, key: 'theme_day_color_tue', name: 'วันอังคาร', enName: 'Tuesday', defaultHex: '#db2777' },
  3: { dayIndex: 3, key: 'theme_day_color_wed', name: 'วันพุธ', enName: 'Wednesday', defaultHex: '#059669' },
  4: { dayIndex: 4, key: 'theme_day_color_thu', name: 'วันพฤหัสบดี', enName: 'Thursday', defaultHex: '#ea580c' },
  5: { dayIndex: 5, key: 'theme_day_color_fri', name: 'วันศุกร์', enName: 'Friday', defaultHex: '#0284c7' },
  6: { dayIndex: 6, key: 'theme_day_color_sat', name: 'วันเสาร์', enName: 'Saturday', defaultHex: '#7c3aed' }
}
