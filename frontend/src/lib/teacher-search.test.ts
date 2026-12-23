import { describe, expect, it } from 'bun:test'
import {
  extractCandidateDepartments,
  filterAndSortTeacherCandidates,
  type TeacherCandidate
} from './teacher-search'

const SAMPLE_TEACHERS: TeacherCandidate[] = [
  {
    id: 't1',
    name: 'สมชาย ใจดี',
    email: 'somchai@tn.ac.th',
    department: 'กลุ่มสาระการเรียนรู้คณิตศาสตร์'
  },
  {
    id: 't2',
    name: 'กานดา รักเรียน',
    email: 'kanda@tn.ac.th',
    department: 'กลุ่มสาระการเรียนรู้ภาษาไทย'
  },
  {
    id: 't3',
    name: 'ณัฐพล วิทย์เก่ง',
    email: 'nattapol@tn.ac.th',
    department: 'กลุ่มสาระการเรียนรู้วิทยาศาสตร์และเทคโนโลยี'
  },
  {
    id: 't4',
    name: 'ขนิษฐา คณิตแม่น',
    email: 'khanittha@tn.ac.th',
    department: 'กลุ่มสาระการเรียนรู้คณิตศาสตร์'
  },
  {
    id: 't5',
    name: 'อาจารย์พิเศษ ทดสอบ',
    email: 'guest@tn.ac.th',
    department: 'กลุ่มงานพิเศษ'
  }
]

describe('filterAndSortTeacherCandidates', () => {
  it('excludes already-assigned teacher IDs', () => {
    const res = filterAndSortTeacherCandidates(SAMPLE_TEACHERS, {
      excludeUserIds: ['t1', 't3']
    })
    expect(res.map((t) => t.id)).toEqual(['t2', 't4', 't5'])
  })

  it('supports single-token and multi-token search across name, email, and department', () => {
    const byEmail = filterAndSortTeacherCandidates(SAMPLE_TEACHERS, {
      query: 'kanda@tn'
    })
    expect(byEmail.map((t) => t.id)).toEqual(['t2'])

    const multiToken = filterAndSortTeacherCandidates(SAMPLE_TEACHERS, {
      query: 'สมชาย คณิต'
    })
    expect(multiToken.map((t) => t.id)).toEqual(['t1'])

    const byDeptAndName = filterAndSortTeacherCandidates(SAMPLE_TEACHERS, {
      query: 'วิทย์ nattapol'
    })
    expect(byDeptAndName.map((t) => t.id)).toEqual(['t3'])
  })

  it('filters by sameDeptOnly when courseDepartment is provided', () => {
    const res = filterAndSortTeacherCandidates(SAMPLE_TEACHERS, {
      sameDeptOnly: true,
      courseDepartment: 'กลุ่มสาระการเรียนรู้คณิตศาสตร์'
    })
    expect(res.map((t) => t.id)).toEqual(['t4', 't1'])
  })

  it('filters by departmentFilter dropdown when sameDeptOnly is false', () => {
    const res = filterAndSortTeacherCandidates(SAMPLE_TEACHERS, {
      departmentFilter: 'กลุ่มสาระการเรียนรู้ภาษาไทย'
    })
    expect(res.map((t) => t.id)).toEqual(['t2'])
  })

  it('prioritizes same-department teachers first, then sorts alphabetically', () => {
    const res = filterAndSortTeacherCandidates(SAMPLE_TEACHERS, {
      courseDepartment: 'กลุ่มสาระการเรียนรู้คณิตศาสตร์'
    })
    expect(res.map((t) => t.id)).toEqual(['t4', 't1', 't2', 't3', 't5'])
  })
})

describe('extractCandidateDepartments', () => {
  it('deduplicates, excludes assigned teachers, and orders standard departments first', () => {
    const depts = extractCandidateDepartments(SAMPLE_TEACHERS, ['t3'])
    expect(depts).toEqual([
      'กลุ่มสาระการเรียนรู้ภาษาไทย',
      'กลุ่มสาระการเรียนรู้คณิตศาสตร์',
      'กลุ่มงานพิเศษ'
    ])
  })
})
