import { describe, expect, it } from 'bun:test'
import {
  getInactiveStatusLabel,
  isActiveEnrollmentForReport,
  normalizeAcademicCourse,
  normalizeDeptHeadCourse,
  toSafeArray,
  toSafeNumber
} from './academic-utils'

describe('Academic & DeptHead Payload Utilities', () => {
  it('toSafeArray returns empty array for null, undefined, and non-arrays', () => {
    expect(toSafeArray(null)).toEqual([])
    expect(toSafeArray(undefined)).toEqual([])
    expect(toSafeArray('not-an-array' as unknown as string[])).toEqual([])
    expect(toSafeArray(['4.1', '4.2'])).toEqual(['4.1', '4.2'])
  })

  it('toSafeNumber safely converts values and falls back for invalid numbers', () => {
    expect(toSafeNumber(null)).toBe(0)
    expect(toSafeNumber(undefined)).toBe(0)
    expect(toSafeNumber('')).toBe(0)
    expect(toSafeNumber(Number.NaN, 1)).toBe(1)
    expect(toSafeNumber(Number.POSITIVE_INFINITY, 2)).toBe(2)
    expect(toSafeNumber('3.5')).toBe(3.5)
    expect(toSafeNumber(4.0)).toBe(4.0)
  })

  it('normalizeAcademicCourse prevents TypeError when API returns null arrays or null strings', () => {
    const raw = {
      id: 'course-1',
      courseCode: null,
      courseName: null,
      department: null,
      credits: null,
      totalHours: undefined,
      courseType: null,
      primaryTeacher: null,
      teachers: null,
      rooms: null,
      enrolledCount: null,
      verifications: null
    }

    const normalized = normalizeAcademicCourse(raw)
    expect(normalized.rooms).toEqual([])
    expect(normalized.rooms.slice(0, 2)).toEqual([])
    expect(normalized.rooms.length).toBe(0)
    expect(normalized.teachers).toEqual([])
    expect(normalized.verifications).toEqual([])
    expect(normalized.verifications.find(() => true)).toBeUndefined()
    expect(normalized.department.replace('กลุ่มสาระการเรียนรู้', '')).toBe('')
    expect(normalized.courseCode.toLowerCase()).toBe('')
    expect(normalized.courseName.toLowerCase()).toBe('')
    expect(normalized.primaryTeacher.toLowerCase()).toBe('')
    expect(normalized.enrolledCount).toBe(0)
  })

  it('normalizeDeptHeadCourse prevents TypeError when rooms or verifications are null', () => {
    const raw = {
      course: {
        id: 'course-2',
        courseCode: null,
        courseName: null,
        department: null,
        credits: null,
        totalHours: null,
        courseType: null
      },
      primaryTeacher: null,
      rooms: null,
      enrolledCount: null,
      verifications: null
    }

    const normalized = normalizeDeptHeadCourse(raw)
    expect(normalized.rooms.slice(0, 3)).toEqual([])
    expect(normalized.rooms.length).toBe(0)
    expect(normalized.verifications.find(() => true)).toBeUndefined()
    expect(normalized.primaryTeacher.toLowerCase()).toBe('')
    expect(normalized.course.courseCode.toLowerCase()).toBe('')
  })

  it('isActiveEnrollmentForReport excludes TRANSFERRED/RESIGNED/SUSPENDED while preserving historical GRADUATED', () => {
    expect(isActiveEnrollmentForReport({ status: 'ENROLLED', studentStatus: 'ACTIVE' }, true)).toBe(true)
    expect(isActiveEnrollmentForReport({ status: 'ENROLLED', studentStatus: 'TRANSFERRED' }, true)).toBe(false)
    expect(isActiveEnrollmentForReport({ status: 'ENROLLED', studentStatus: 'RESIGNED' }, true)).toBe(false)
    expect(isActiveEnrollmentForReport({ status: 'ENROLLED', studentStatus: 'SUSPENDED' }, true)).toBe(false)
    expect(isActiveEnrollmentForReport({ status: 'TRANSFERRED', studentStatus: 'ACTIVE' }, true)).toBe(false)
    expect(isActiveEnrollmentForReport({ status: 'RESIGNED', studentStatus: 'RESIGNED' }, false)).toBe(false)
    // Historical term M.6 GRADUATED students with ENROLLED status must stay in historical PP5
    expect(isActiveEnrollmentForReport({ status: 'ENROLLED', studentStatus: 'GRADUATED' }, false)).toBe(true)
    expect(isActiveEnrollmentForReport({ status: 'ENROLLED', studentStatus: 'GRADUATED' }, true)).toBe(false)
  })

  it('getInactiveStatusLabel maps statuses to readable Thai labels', () => {
    expect(getInactiveStatusLabel('TRANSFERRED')).toBe('ย้ายออก')
    expect(getInactiveStatusLabel('RESIGNED')).toBe('พ้นสภาพ/ลาออก')
    expect(getInactiveStatusLabel('SUSPENDED')).toBe('พักเรียน')
    expect(getInactiveStatusLabel('GRADUATED')).toBe('จบการศึกษา')
    expect(getInactiveStatusLabel('UNKNOWN')).toBe('ไม่ปกติ')
  })
})
