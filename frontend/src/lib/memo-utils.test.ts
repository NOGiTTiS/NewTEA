import { describe, expect, test } from 'bun:test'
import {
  toThaiDigits,
  formatThaiOfficialDate,
  parseTeacherAssignedRooms,
  formatStudentDisplayName,
  getEffectiveFinalGrade,
  isFailingMemoGrade,
  generateFailingReason,
  buildMemoStudentRows,
  MemoScoreColumn,
  MemoGradebookStudent
} from '@/lib/memo-utils'

const SAMPLE_COLUMNS: MemoScoreColumn[] = [
  { id: 'c1', name: 'เก็บก่อนกลางภาค', maxScore: 30, weight: 30, periodType: 1 },
  { id: 'c2', name: 'สอบกลางภาค', maxScore: 20, weight: 20, periodType: 2 },
  { id: 'c3', name: 'เก็บหลังกลางภาค', maxScore: 30, weight: 30, periodType: 3 },
  { id: 'c4', name: 'สอบปลายภาค', maxScore: 20, weight: 20, periodType: 4 }
]

function makeStudent(overrides: Partial<MemoGradebookStudent> = {}): MemoGradebookStudent {
  return {
    enrollmentId: 'e1',
    studentId: 's1',
    studentCode: '50001',
    prefix: 'นาย',
    firstName: 'สมชาย',
    lastName: 'ใจดี',
    roomId: '6.4',
    seatNo: 12,
    status: 'ENROLLED',
    studentStatus: 'ACTIVE',
    scores: { c1: 25, c2: 15, c3: 25, c4: 15 },
    absentMap: {},
    evaluation: {
      attendancePercentage: 100,
      totalScore: 80,
      grade: '4',
      specialGrade: ''
    },
    ...overrides
  }
}

describe('memo-utils', () => {
  test('toThaiDigits converts Arabic digits to Thai digits', () => {
    expect(toThaiDigits('1/2569')).toBe('๑/๒๕๖๙')
    expect(toThaiDigits(100)).toBe('๑๐๐')
  })

  test('formatThaiOfficialDate formats Buddhist Era date in Thai and Arabic digits', () => {
    expect(formatThaiOfficialDate('2026-10-02', true)).toBe('๒ ตุลาคม ๒๕๖๙')
    expect(formatThaiOfficialDate('2026-10-02', false)).toBe('2 ตุลาคม 2569')
  })

  test('parseTeacherAssignedRooms handles array, JSON string, CSV, and empty', () => {
    expect(parseTeacherAssignedRooms(['4.1', '4.2'])).toEqual(['4.1', '4.2'])
    expect(parseTeacherAssignedRooms('["6.4","6.12"]')).toEqual(['6.4', '6.12'])
    expect(parseTeacherAssignedRooms('5.1, 5.2')).toEqual(['5.1', '5.2'])
    expect(parseTeacherAssignedRooms(undefined)).toEqual([])
  })

  test('formatStudentDisplayName joins Thai prefix without extra space before firstName', () => {
    expect(formatStudentDisplayName('นาย', 'นพภูพัฒน์', 'เกตุแก้ว')).toBe('นายนพภูพัฒน์ เกตุแก้ว')
    expect(formatStudentDisplayName('', 'สมหญิง', 'รักเรียน')).toBe('สมหญิง รักเรียน')
  })

  test('getEffectiveFinalGrade and isFailingMemoGrade prioritize specialGrade', () => {
    const msStudent = makeStudent({
      evaluation: { attendancePercentage: 65, grade: '0', specialGrade: 'มส' }
    })
    expect(getEffectiveFinalGrade(msStudent, SAMPLE_COLUMNS)).toBe('มส')
    expect(isFailingMemoGrade('มส')).toBe(true)
    expect(isFailingMemoGrade('0')).toBe(true)
    expect(isFailingMemoGrade('ร')).toBe(true)
    expect(isFailingMemoGrade('4')).toBe(false)
    expect(isFailingMemoGrade('มผ')).toBe(false)
    expect(isFailingMemoGrade('มผ', ['0', 'ร', 'มส', 'มผ'])).toBe(true)
  })

  test('generateFailingReason combines attendance <80% and absent midterm', () => {
    const s = makeStudent({
      scores: { c1: 24, c2: 0, c3: 24, c4: 15 },
      absentMap: { c2: true },
      evaluation: { attendancePercentage: 75, grade: '0', specialGrade: 'มส' }
    })
    expect(generateFailingReason(s, SAMPLE_COLUMNS, 'มส')).toBe(
      'เวลาเรียนไม่ถึงร้อยละ 80\nขาดสอบกลางภาค'
    )
  })

  test('generateFailingReason combines attendance, both before/after <60%, and both exams absent', () => {
    const s = makeStudent({
      scores: { c1: 10, c2: 0, c3: 10, c4: 0 },
      absentMap: { c2: true, c4: true },
      evaluation: { attendancePercentage: 70, grade: '0', specialGrade: 'มส' }
    })
    expect(generateFailingReason(s, SAMPLE_COLUMNS, 'มส')).toBe(
      'เวลาเรียนไม่ถึงร้อยละ 80\nคะแนนก่อน/หลังกลางภาคไม่ถึงร้อยละ 60\nขาดสอบกลางภาค/ปลายภาค'
    )
  })

  test('generateFailingReason detects single period <60% and absent final', () => {
    const s1 = makeStudent({
      scores: { c1: 12, c2: 12, c3: 20, c4: 12 },
      evaluation: { attendancePercentage: 95, grade: '0' }
    })
    expect(generateFailingReason(s1, SAMPLE_COLUMNS, '0')).toBe('คะแนนก่อนกลางภาคไม่ถึงร้อยละ 60')

    const s2 = makeStudent({
      scores: { c1: 22, c2: 12, c3: 10, c4: 0 },
      absentMap: { c4: true },
      evaluation: { attendancePercentage: 90, grade: '0', specialGrade: 'ร' }
    })
    expect(generateFailingReason(s2, SAMPLE_COLUMNS, 'ร')).toBe(
      'คะแนนหลังกลางภาคไม่ถึงร้อยละ 60\nขาดสอบปลายภาค'
    )
  })

  test('generateFailingReason uses overrideReason and grade fallbacks when no threshold triggers', () => {
    const withOverride = makeStudent({
      scores: { c1: 20, c2: 10, c3: 20, c4: 10 },
      evaluation: { attendancePercentage: 100, grade: '0', specialGrade: 'ร', overrideReason: 'ค้างส่งชิ้นงานหุ่นยนต์' }
    })
    expect(generateFailingReason(withOverride, SAMPLE_COLUMNS, 'ร')).toBe('ค้างส่งชิ้นงานหุ่นยนต์')

    const rFallback = makeStudent({
      scores: { c1: 20, c2: 10, c3: 20, c4: 10 },
      evaluation: { attendancePercentage: 100, grade: '0', specialGrade: 'ร' }
    })
    expect(generateFailingReason(rFallback, SAMPLE_COLUMNS, 'ร')).toBe('ส่งงาน/ภาระงานไม่ครบตามกำหนด')

    const zeroFallback = makeStudent({
      scores: { c1: 19, c2: 5, c3: 19, c4: 5 },
      evaluation: { attendancePercentage: 100, grade: '0' }
    })
    expect(generateFailingReason(zeroFallback, SAMPLE_COLUMNS, '0')).toBe('คะแนนรวมไม่ถึงร้อยละ 50')
  })

  test('buildMemoStudentRows filters inactive, applies roomScope, merges multi-courses, and sorts naturally', () => {
    const rows = buildMemoStudentRows(
      [
        {
          courseId: 'course-2',
          courseCode: 'ว30281',
          courseName: 'หุ่นยนต์อัตโนมัติ 3',
          department: 'วิทยาศาสตร์',
          isActiveTerm: true,
          scoreColumns: SAMPLE_COLUMNS,
          students: [
            makeStudent({
              enrollmentId: 'e-614',
              roomId: '6.14',
              seatNo: 11,
              scores: { c1: 10, c2: 10, c3: 10, c4: 10 },
              evaluation: { attendancePercentage: 90, grade: '0' }
            }),
            makeStudent({
              enrollmentId: 'e-62',
              roomId: '6.2',
              seatNo: 5,
              scores: { c1: 10, c2: 10, c3: 10, c4: 10 },
              evaluation: { attendancePercentage: 90, grade: '0' }
            }),
            makeStudent({
              enrollmentId: 'e-transferred',
              roomId: '6.2',
              seatNo: 1,
              studentStatus: 'TRANSFERRED',
              scores: { c1: 0, c2: 0, c3: 0, c4: 0 },
              evaluation: { attendancePercentage: 0, grade: '0' }
            })
          ]
        },
        {
          courseId: 'course-1',
          courseCode: 'ว30274',
          courseName: 'เทคโนโลยีสัมพันธ์',
          department: 'วิทยาศาสตร์',
          isActiveTerm: true,
          scoreColumns: SAMPLE_COLUMNS,
          students: [
            makeStudent({
              enrollmentId: 'e-pass',
              roomId: '6.2',
              seatNo: 2,
              evaluation: { attendancePercentage: 100, grade: '4' }
            }),
            makeStudent({
              enrollmentId: 'e-fail',
              roomId: '6.2',
              seatNo: 19,
              scores: { c1: 10, c2: 10, c3: 20, c4: 10 },
              evaluation: { attendancePercentage: 95, grade: '0' }
            })
          ]
        }
      ],
      { roomScope: 'ALL' }
    )

    expect(rows.map((r) => `${r.courseCode}:${r.roomId}:${r.seatNo}`)).toEqual([
      'ว30274:6.2:19',
      'ว30281:6.2:5',
      'ว30281:6.14:11'
    ])

    const myRoomsOnly = buildMemoStudentRows(
      [
        {
          courseId: 'course-2',
          courseCode: 'ว30281',
          courseName: 'หุ่นยนต์อัตโนมัติ 3',
          department: 'วิทยาศาสตร์',
          isActiveTerm: true,
          scoreColumns: SAMPLE_COLUMNS,
          students: [
            makeStudent({ enrollmentId: 'e-1', roomId: '6.2', seatNo: 5, evaluation: { attendancePercentage: 70, specialGrade: 'มส' } }),
            makeStudent({ enrollmentId: 'e-2', roomId: '6.14', seatNo: 11, evaluation: { attendancePercentage: 70, specialGrade: 'มส' } })
          ]
        }
      ],
      { roomScope: 'MY_ROOMS', myRooms: ['6.14'] }
    )
    expect(myRoomsOnly).toHaveLength(1)
    expect(myRoomsOnly[0].roomId).toBe('6.14')
  })
})
