export function toSafeArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : []
}

export function toSafeNumber(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') {
    return fallback
  }
  const num = Number(value)
  return Number.isFinite(num) ? num : fallback
}

export function toSafeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export interface RawAcademicCourse {
  id?: unknown
  courseCode?: unknown
  courseName?: unknown
  department?: unknown
  credits?: unknown
  totalHours?: unknown
  courseType?: unknown
  primaryTeacher?: unknown
  teachers?: unknown
  rooms?: unknown
  enrolledCount?: unknown
  verifications?: unknown
}

export interface NormalizedAcademicCourse {
  id: string
  courseCode: string
  courseName: string
  department: string
  credits: number
  totalHours: number
  courseType: string
  primaryTeacher: string
  teachers: string[]
  rooms: string[]
  enrolledCount: number
  verifications: unknown[]
}

export function normalizeAcademicCourse<T extends RawAcademicCourse>(
  course: T
): Omit<T, keyof NormalizedAcademicCourse> & NormalizedAcademicCourse {
  return {
    ...course,
    id: toSafeString(course?.id),
    courseCode: toSafeString(course?.courseCode),
    courseName: toSafeString(course?.courseName),
    department: toSafeString(course?.department),
    credits: toSafeNumber(course?.credits),
    totalHours: toSafeNumber(course?.totalHours),
    courseType: toSafeString(course?.courseType),
    primaryTeacher: toSafeString(course?.primaryTeacher),
    teachers: toSafeArray(course?.teachers as string[] | null | undefined),
    rooms: toSafeArray(course?.rooms as string[] | null | undefined),
    enrolledCount: toSafeNumber(course?.enrolledCount),
    verifications: toSafeArray(course?.verifications as unknown[] | null | undefined)
  }
}

export interface RawDeptHeadCourseItem {
  course?: {
    id?: unknown
    courseCode?: unknown
    courseName?: unknown
    department?: unknown
    credits?: unknown
    totalHours?: unknown
    courseType?: unknown
  } | null
  primaryTeacher?: unknown
  rooms?: unknown
  enrolledCount?: unknown
  verifications?: unknown
}

export interface NormalizedDeptHeadCourse {
  course: {
    id: string
    courseCode: string
    courseName: string
    department: string
    credits: number
    totalHours: number
    courseType: string
  }
  primaryTeacher: string
  rooms: string[]
  enrolledCount: number
  verifications: unknown[]
}

export function normalizeDeptHeadCourse<T extends RawDeptHeadCourseItem>(
  item: T
): Omit<T, keyof NormalizedDeptHeadCourse> & NormalizedDeptHeadCourse {
  const c = item?.course
  return {
    ...item,
    course: {
      id: toSafeString(c?.id),
      courseCode: toSafeString(c?.courseCode),
      courseName: toSafeString(c?.courseName),
      department: toSafeString(c?.department),
      credits: toSafeNumber(c?.credits),
      totalHours: toSafeNumber(c?.totalHours),
      courseType: toSafeString(c?.courseType)
    },
    primaryTeacher: toSafeString(item?.primaryTeacher),
    rooms: toSafeArray(item?.rooms as string[] | null | undefined),
    enrolledCount: toSafeNumber(item?.enrolledCount),
    verifications: toSafeArray(item?.verifications as unknown[] | null | undefined)
  }
}

export function isActiveEnrollmentForReport(
  student: { status?: string; studentStatus?: string },
  isActiveTerm: boolean = true
): boolean {
  const enrollStatus = (student.status || 'ENROLLED').trim().toUpperCase()
  if (enrollStatus !== 'ENROLLED') {
    return false
  }
  const masterStatus = (student.studentStatus || 'ACTIVE').trim().toUpperCase()
  if (isActiveTerm && masterStatus !== 'ACTIVE') {
    return false
  }
  if (masterStatus === 'TRANSFERRED' || masterStatus === 'RESIGNED' || masterStatus === 'SUSPENDED') {
    return false
  }
  return true
}

export function getInactiveStatusLabel(status?: string): string {
  const normalized = (status || '').trim().toUpperCase()
  switch (normalized) {
    case 'TRANSFERRED':
      return 'ย้ายออก'
    case 'RESIGNED':
      return 'พ้นสภาพ/ลาออก'
    case 'SUSPENDED':
      return 'พักเรียน'
    case 'GRADUATED':
      return 'จบการศึกษา'
    default:
      return 'ไม่ปกติ'
  }
}
