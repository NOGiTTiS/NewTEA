import { CourseAttachmentItem } from '@/lib/attachment-utils'

export interface VerificationMilestone {
  id: string
  termId: string
  round: number
  title: string
  teacherDeadline: string
  academicDeadline: string
}

export interface ScoreColumn {
  id: string
  courseId: string
  name: string
  maxScore: number
  weight: number
  periodType: number // 1:ก่อนกลาง, 2:กลาง, 3:หลังกลาง, 4:ปลายภาค
  sequence: number
}

export interface StudentEvaluation {
  id: string
  enrollmentId: string
  attendanceHoursPeriod1?: number
  attendanceHoursPeriod2?: number
  attendanceHours: number
  attendancePercentage: number
  totalScore: number
  grade: string
  specialGrade?: string
  desirableSubscores?: string | number[]
  desirableGrade: number
  readingSubscores?: string | number[]
  readingGrade: number
  competencySubscores?: string | number[]
  competencyGrade: number
  isOverridden: boolean
  overrideReason?: string
}

export interface CourseVerification {
  id: string
  courseId: string
  round: number // 1, 2, 3
  teacherSubmitted: boolean
  teacherSubmittedAt?: string
  sgsTransferred: boolean
  deptHeadStatus: 'PENDING' | 'APPROVED' | 'REVISE'
  deptHeadComment?: string
  deptHeadReviewedAt?: string
  academicStatus: 'PENDING' | 'APPROVED' | 'REVISE'
  academicComment?: string
  academicReviewedAt?: string
  unlockRequested?: boolean
  unlockReason?: string
  unlockRequestedAt?: string
  unlockApprovedBy?: string
  unlockApprovedAt?: string
  updatedAt?: string
}

export interface GradebookStudent {
  enrollmentId: string
  studentId: string
  studentCode: string
  prefix: string
  firstName: string
  lastName: string
  roomId: string
  seatNo: number
  languageGroup?: string
  electiveGroup?: string
  status: string
  studentStatus?: string // 'ACTIVE' | 'TRANSFERRED' | 'RESIGNED' | 'SUSPENDED'
  scores: Record<string, number>
  absentMap: Record<string, boolean>
  remarksMap: Record<string, string>
  evaluation?: StudentEvaluation
  parsedDesirableSubscores?: number[]
  parsedReadingSubscores?: number[]
  parsedCompetencySubscores?: number[]
}

export interface CourseTeacherAssignment {
  id?: string
  courseId?: string
  userId: string
  user?: {
    id?: string
    name?: string
    email?: string
  }
  isPrimary?: boolean
  assignedRooms?: string | string[]
}

export interface CourseDetail {
  id: string
  courseCode: string
  courseName: string
  credits: number
  totalHours: number
  attendanceMaxPeriod1?: number
  attendanceMaxPeriod2?: number
  courseType: string
  department: string
  description?: string
  descriptionFilePath?: string
  descriptionFileType?: string
  descriptionFiles?: CourseAttachmentItem[] | string
  structureData?: string
  structureFilePath?: string
  structureFileType?: string
  structureFiles?: CourseAttachmentItem[] | string
  attendanceFiles?: CourseAttachmentItem[] | string
  sgsFiles?: CourseAttachmentItem[] | string
  targetGroupType: string
  targetRooms?: string
  targetSubgroup?: string
  term?: {
    id: string
    year: number
    semester: number
    isActive?: boolean
  }
  verifications?: CourseVerification[]
  teachers?: CourseTeacherAssignment[]
}

export type ActiveViewMode = 'ATTENDANCE' | 'SCORES' | 'DESIRABLE' | 'READING' | 'COMPETENCY'
