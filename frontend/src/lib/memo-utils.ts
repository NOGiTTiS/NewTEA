import { isActiveEnrollmentForReport } from '@/lib/academic-utils'
import {
  calculateStandardGrade,
  calculateWeightedTotalScore
} from '@/lib/calculation-engine'
import { compareRooms } from '@/lib/utils'

export interface MemoScoreColumn {
  id: string
  name: string
  maxScore: number
  weight: number
  periodType: number
  sequence?: number
}

export interface MemoStudentEvaluation {
  attendancePercentage?: number
  totalScore?: number
  grade?: string
  specialGrade?: string
  overrideReason?: string
}

export interface MemoGradebookStudent {
  enrollmentId: string
  studentId: string
  studentCode: string
  prefix: string
  firstName: string
  lastName: string
  roomId: string
  seatNo: number
  status?: string
  studentStatus?: string
  scores?: Record<string, number>
  absentMap?: Record<string, boolean>
  evaluation?: MemoStudentEvaluation
}

export interface MemoCourseBundle {
  courseId: string
  courseCode: string
  courseName: string
  department: string
  isActiveTerm: boolean
  scoreColumns: MemoScoreColumn[]
  students: MemoGradebookStudent[]
}

export interface MemoStudentRow {
  rowKey: string
  enrollmentId: string
  courseId: string
  courseCode: string
  courseName: string
  prefix: string
  firstName: string
  lastName: string
  fullName: string
  roomId: string
  seatNo: number
  finalGrade: string
  autoReason: string
}

const THAI_DIGITS = ['๐', '๑', '๒', '๓', '๔', '๕', '๖', '๗', '๘', '๙']

const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม'
]

export const DEFAULT_FAILING_MEMO_GRADES = ['0', 'ร', 'มส']

export function toThaiDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => THAI_DIGITS[Number(d)] ?? d)
}

export function formatThaiOfficialDate(dateIso: string, useThaiDigits = true): string {
  let year = 0
  let monthIdx = -1
  let day = 0

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateIso || '').trim())
  if (match) {
    year = Number(match[1])
    monthIdx = Number(match[2]) - 1
    day = Number(match[3])
  }

  if (year < 1900 || monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) {
    const now = new Date()
    year = now.getFullYear()
    monthIdx = now.getMonth()
    day = now.getDate()
  }

  const beYear = year < 2400 ? year + 543 : year
  const monthName = THAI_MONTHS[monthIdx] || THAI_MONTHS[0]
  const formatted = `${day} ${monthName} ${beYear}`
  return useThaiDigits ? toThaiDigits(formatted) : formatted
}

export function parseTeacherAssignedRooms(raw: string | string[] | undefined): string[] {
  if (Array.isArray(raw)) {
    return raw.map((r) => String(r).trim()).filter(Boolean)
  }
  if (typeof raw !== 'string') return []
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed.map((r) => String(r).trim()).filter(Boolean)
      }
    } catch {
      // fall back to comma split
    }
  }
  return trimmed.split(',').map((r) => r.trim()).filter(Boolean)
}

export function formatStudentDisplayName(prefix: string, firstName: string, lastName: string): string {
  const cleanPrefix = (prefix || '').trim()
  const cleanFirst = (firstName || '').trim()
  const cleanLast = (lastName || '').trim()
  const fullName = [cleanFirst, cleanLast].filter(Boolean).join(' ')
  if (!cleanPrefix) return fullName
  return `${cleanPrefix}${fullName}`
}

export function getEffectiveFinalGrade(
  student: MemoGradebookStudent,
  scoreColumns: MemoScoreColumn[]
): string {
  const special = (student.evaluation?.specialGrade || '').trim()
  if (special) return special

  const storedGrade = (student.evaluation?.grade || '').trim()
  if (storedGrade) return storedGrade

  const scores = student.scores || {}
  const absentMap = student.absentMap || {}
  const total = calculateWeightedTotalScore(scores, absentMap, scoreColumns)
  return calculateStandardGrade(total)
}

export function isFailingMemoGrade(
  finalGrade: string,
  allowedGrades: string[] = DEFAULT_FAILING_MEMO_GRADES
): boolean {
  const clean = (finalGrade || '').trim()
  if (!clean) return false
  return allowedGrades.includes(clean)
}

function isPeriodScoreBelowThreshold(
  student: MemoGradebookStudent,
  scoreColumns: MemoScoreColumn[],
  periodType: number,
  thresholdPercent = 60
): boolean {
  const cols = scoreColumns.filter((c) => c.periodType === periodType)
  if (cols.length === 0) return false

  let totalMaxWeight = 0
  let totalEarned = 0
  const scores = student.scores || {}
  const absentMap = student.absentMap || {}

  for (const col of cols) {
    const weight = col.weight > 0 ? col.weight : col.maxScore
    if (weight <= 0) continue
    totalMaxWeight += weight
    const isAbsent = Boolean(absentMap[col.id])
    const rawScore = isAbsent ? 0 : Math.max(0, Number(scores[col.id] ?? 0))
    const earned = col.maxScore > 0 ? (Math.min(rawScore, col.maxScore) / col.maxScore) * weight : 0
    totalEarned += earned
  }

  if (totalMaxWeight <= 0) return false
  return (totalEarned / totalMaxWeight) * 100 < thresholdPercent
}

function hasPeriodExamAbsent(
  student: MemoGradebookStudent,
  scoreColumns: MemoScoreColumn[],
  periodType: number
): boolean {
  const absentMap = student.absentMap || {}
  return scoreColumns.some((c) => c.periodType === periodType && Boolean(absentMap[c.id]))
}

export function generateFailingReason(
  student: MemoGradebookStudent,
  scoreColumns: MemoScoreColumn[],
  finalGrade: string
): string {
  const reasons: string[] = []

  const attendancePct = student.evaluation?.attendancePercentage
  if ((attendancePct !== undefined && attendancePct < 80) || finalGrade === 'มส') {
    reasons.push('เวลาเรียนไม่ถึงร้อยละ 80')
  }

  const lowP1 = isPeriodScoreBelowThreshold(student, scoreColumns, 1, 60)
  const lowP3 = isPeriodScoreBelowThreshold(student, scoreColumns, 3, 60)
  if (lowP1 && lowP3) {
    reasons.push('คะแนนก่อน/หลังกลางภาคไม่ถึงร้อยละ 60')
  } else if (lowP1) {
    reasons.push('คะแนนก่อนกลางภาคไม่ถึงร้อยละ 60')
  } else if (lowP3) {
    reasons.push('คะแนนหลังกลางภาคไม่ถึงร้อยละ 60')
  }

  const absentMid = hasPeriodExamAbsent(student, scoreColumns, 2)
  const absentFinal = hasPeriodExamAbsent(student, scoreColumns, 4)
  if (absentMid && absentFinal) {
    reasons.push('ขาดสอบกลางภาค/ปลายภาค')
  } else if (absentMid) {
    reasons.push('ขาดสอบกลางภาค')
  } else if (absentFinal) {
    reasons.push('ขาดสอบปลายภาค')
  }

  if (reasons.length > 0) {
    return reasons.join('\n')
  }

  const overrideReason = (student.evaluation?.overrideReason || '').trim()
  if (overrideReason) return overrideReason

  if (finalGrade === 'ร') return 'ส่งงาน/ภาระงานไม่ครบตามกำหนด'
  if (finalGrade === 'มผ') return 'ไม่ผ่านเกณฑ์การประเมินรายวิชากิจกรรม'
  return 'คะแนนรวมไม่ถึงร้อยละ 50'
}

export function buildMemoStudentRows(
  bundles: MemoCourseBundle[],
  options: {
    roomScope: string
    myRooms?: string[]
    allowedGrades?: string[]
  }
): MemoStudentRow[] {
  const rows: MemoStudentRow[] = []
  const allowedGrades = options.allowedGrades ?? DEFAULT_FAILING_MEMO_GRADES
  const myRoomsSet = new Set(options.myRooms || [])

  for (const bundle of bundles) {
    for (const s of bundle.students) {
      if (!isActiveEnrollmentForReport(s, bundle.isActiveTerm)) {
        continue
      }
      if (options.roomScope === 'MY_ROOMS') {
        if (myRoomsSet.size > 0 && !myRoomsSet.has(s.roomId)) {
          continue
        }
      } else if (options.roomScope !== 'ALL' && s.roomId !== options.roomScope) {
        continue
      }

      const finalGrade = getEffectiveFinalGrade(s, bundle.scoreColumns)
      if (!isFailingMemoGrade(finalGrade, allowedGrades)) {
        continue
      }

      rows.push({
        rowKey: `${bundle.courseId}:${s.enrollmentId}`,
        enrollmentId: s.enrollmentId,
        courseId: bundle.courseId,
        courseCode: bundle.courseCode,
        courseName: bundle.courseName,
        prefix: s.prefix,
        firstName: s.firstName,
        lastName: s.lastName,
        fullName: formatStudentDisplayName(s.prefix, s.firstName, s.lastName),
        roomId: s.roomId,
        seatNo: s.seatNo,
        finalGrade,
        autoReason: generateFailingReason(s, bundle.scoreColumns, finalGrade)
      })
    }
  }

  rows.sort((a, b) => {
    const codeCmp = a.courseCode.localeCompare(b.courseCode, 'th')
    if (codeCmp !== 0) return codeCmp
    const roomCmp = compareRooms(a.roomId, b.roomId)
    if (roomCmp !== 0) return roomCmp
    return a.seatNo - b.seatNo
  })

  return rows
}
