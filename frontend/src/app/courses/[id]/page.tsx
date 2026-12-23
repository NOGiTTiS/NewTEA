'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { DashboardShell } from '@/components/dashboard-shell'
import { RoleGuard } from '@/components/role-guard'
import { fetchApi } from '@/lib/api'
import { copyTextToClipboard } from '@/lib/clipboard'
import { AUTOSGS_NEWTEA_MESSAGE_TYPE, AUTOSGS_WEB_URL } from '@/lib/constants'
import { sortRooms } from '@/lib/utils'
import { isActiveEnrollmentForReport, getInactiveStatusLabel } from '@/lib/academic-utils'
import { getEffectiveFinalGrade, isFailingMemoGrade } from '@/lib/memo-utils'
import {
  calculateAttendancePercentage,
  calculateStandardGrade,
  evaluateStudent,
  ScoreColumnDefinition,
  DESIRABLE_ITEMS,
  READING_ITEMS,
  COMPETENCY_ITEMS,
  calculateSummaryGradeFromSubscores,
  AssessmentCriteriaConfig,
  DEFAULT_ASSESSMENT_CRITERIA,
  isScoreBelowThreshold,
  getDesirableLabel,
  getReadingLabel,
  getCompetencyItemLabel,
  getCompetencySummaryLabel,
  formatAutoSGSText,
  AutoSGSExportMode
} from '@/lib/calculation-engine'
import {
  ArrowLeft,
  Plus,
  CheckCircle2,
  AlertCircle,
  Search,
  Clock,
  Edit2,
  Trash2,
  X,
  Award,
  BookOpen,
  Compass,
  RotateCcw,
  Sparkles,
  ClipboardCopy,
  ChevronDown,
  Layers,
  Settings2,
  ShieldCheck,
  Send,
  Lock,
  AlertTriangle,
  Calendar,
  Info,
  Printer,
  RefreshCw,
  ExternalLink,
  FileWarning,
  MoreVertical
} from 'lucide-react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { toast } from 'sonner'
import { useSession } from '@/lib/auth-client'
import { formatMsg, getDepartmentLabel, useT } from '@/lib/i18n'
import {
  detectHeaderRow,
  isMultiCellGrid,
  parseAttendanceCellInput,
  parseClipboardGrid,
  parseScoreCellInput,
  parseSubscoreCellInput
} from '@/lib/gradebook-paste'
import { CourseAttachmentModal } from '@/components/course-attachment-modal'
import {
  ActiveViewMode,
  CourseDetail,
  CourseVerification,
  GradebookStudent,
  ScoreColumn,
  StudentEvaluation,
  VerificationMilestone
} from './components/gradebook-types'
import { AutoSgsRoomModal } from './components/gradebook-modals'
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  ColumnDef
} from '@tanstack/react-table'

function parseAssignedRooms(raw?: unknown): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw.map((r) => String(r).trim()).filter(Boolean)
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === '[]') return []
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          return parsed.map((r) => String(r).trim()).filter(Boolean)
        }
      } catch {
        // fallback
      }
    }
    if (trimmed.includes(',')) {
      return trimmed.split(',').map((r) => r.trim()).filter(Boolean)
    }
    return [trimmed]
  }
  return []
}

function parseSubscores(raw: unknown, defaultCount: number, defaultLevel: number): number[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => Number(x) || 0)
  }
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.map((x) => Number(x) || 0)
      }
    } catch {
      // fallback
    }
  }
  return Array.from({ length: defaultCount }, () => defaultLevel)
}

export default function CourseGradebookPage() {
  const params = useParams()
  const courseId = params?.id as string
  const { t, locale } = useT()

  const [course, setCourse] = React.useState<CourseDetail | null>(null)
  const [rooms, setRooms] = React.useState<string[]>([])
  const [selectedRoomTab, setSelectedRoomTab] = React.useState<string>('ALL')
  const [scoreColumns, setScoreColumns] = React.useState<ScoreColumn[]>([])
  const [students, setStudents] = React.useState<GradebookStudent[]>([])
  const studentsRef = React.useRef<GradebookStudent[]>([])
  React.useEffect(() => {
    studentsRef.current = students
  }, [students])

  const failingMemoCount = React.useMemo(() => {
    const isActiveTerm = course?.term?.isActive ?? true
    let count = 0
    for (const s of students) {
      if (!isActiveEnrollmentForReport(s, isActiveTerm)) continue
      const grade = getEffectiveFinalGrade(s, scoreColumns)
      if (isFailingMemoGrade(grade)) count++
    }
    return count
  }, [students, scoreColumns, course?.term?.isActive])
  const isMountedRef = React.useRef(true)
  const [isLoading, setIsLoading] = React.useState(true)
  const [isSyncingStudents, setIsSyncingStudents] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState('')
  const [activeMode, setActiveMode] = React.useState<ActiveViewMode>('ATTENDANCE')
  const [criteriaConfig, setCriteriaConfig] = React.useState<AssessmentCriteriaConfig>(DEFAULT_ASSESSMENT_CRITERIA)

  // User Session & Role
  const { data: session } = useSession()
  const currentUser = session?.user as { id?: string; role?: string; name?: string; email?: string } | undefined
  const userRole = (currentUser?.role || '').toUpperCase()
  const isAdminOrAcademic = userRole === 'SUPER_ADMIN' || userRole === 'ADMIN' || userRole === 'ACADEMIC'

  // Teacher co-teaching assignment resolution
  const courseTeachers = React.useMemo(() => course?.teachers || [], [course?.teachers])
  const hasMultipleTeachers = courseTeachers.length > 1

  const myTeacherAssignment = React.useMemo(() => {
    if (!currentUser) return undefined
    return courseTeachers.find(
      (t) => t.userId === currentUser.id || (currentUser.email && t.user?.email === currentUser.email)
    )
  }, [courseTeachers, currentUser])

  const myAssignedRooms = React.useMemo(() => {
    if (!hasMultipleTeachers) {
      return rooms
    }
    return parseAssignedRooms(myTeacherAssignment?.assignedRooms)
  }, [hasMultipleTeachers, rooms, myTeacherAssignment?.assignedRooms])

  const isRoomEditable = React.useCallback(
    (roomId: string) => {
      if (isAdminOrAcademic) return true
      if (!hasMultipleTeachers) return true
      return myAssignedRooms.includes(roomId)
    },
    [isAdminOrAcademic, hasMultipleTeachers, myAssignedRooms]
  )

  const isCurrentRoomEditable = React.useMemo(() => {
    if (selectedRoomTab === 'ALL') return false
    return isRoomEditable(selectedRoomTab)
  }, [selectedRoomTab, isRoomEditable])

  const currentRoomTeacherName = React.useMemo(() => {
    if (selectedRoomTab === 'ALL') return null
    const teacher = courseTeachers.find((t) => {
      const assigned = parseAssignedRooms(t.assignedRooms)
      return assigned.includes(selectedRoomTab)
    })
    return teacher?.user?.name || null
  }, [selectedRoomTab, courseTeachers])

  // Initial room auto-selection for assigned teacher
  const initialRoomSelectedRef = React.useRef(false)
  React.useEffect(() => {
    if (!initialRoomSelectedRef.current && course && currentUser && !isAdminOrAcademic) {
      if (hasMultipleTeachers && myAssignedRooms.length > 0) {
        setSelectedRoomTab(myAssignedRooms[0])
        initialRoomSelectedRef.current = true
      }
    }
  }, [course, currentUser, isAdminOrAcademic, hasMultipleTeachers, myAssignedRooms])

  // Check URL query parameter for initial active mode (e.g. ?mode=SCORES)
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      const modeParam = params.get('mode') as ActiveViewMode | null
      if (
        modeParam &&
        ['ATTENDANCE', 'SCORES', 'DESIRABLE', 'READING', 'COMPETENCY'].includes(modeParam)
      ) {
        setActiveMode(modeParam)
      }
    }
  }, [])

  // Auto-Save Status: 'idle' | 'saving' | 'saved' | 'error'
  const [saveStatus, setSaveStatus] = React.useState<'idle' | 'saving' | 'saved' | 'error'>('saved')

  // Column Management Modal State
  const [isColumnModalOpen, setIsColumnModalOpen] = React.useState(false)
  const [isEditingColumn, setIsEditingColumn] = React.useState(false)
  const [columnIdToEdit, setColumnIdToEdit] = React.useState<string | null>(null)
  const [addingToPeriod, setAddingToPeriod] = React.useState<number | null>(null)
  const [colName, setColName] = React.useState('')
  const [colMaxScore, setColMaxScore] = React.useState<number>(10)
  const [colWeight, setColWeight] = React.useState<number>(10)
  const [colPeriodType, setColPeriodType] = React.useState<number>(1)
  const [isSavingColumn, setIsSavingColumn] = React.useState(false)

  // Attendance Configuration Modal State
  const [isAttendanceConfigOpen, setIsAttendanceConfigOpen] = React.useState(false)
  const [configMaxP1, setConfigMaxP1] = React.useState<number>(20)
  const [configMaxP2, setConfigMaxP2] = React.useState<number>(20)
  const [isSavingAttendanceConfig, setIsSavingAttendanceConfig] = React.useState(false)

  // Evaluation Override Modal State
  const [selectedStudentForOverride, setSelectedStudentForOverride] = React.useState<GradebookStudent | null>(null)
  const [isOverrideModalOpen, setIsOverrideModalOpen] = React.useState(false)
  const [overrideAttendance, setOverrideAttendance] = React.useState<number>(100)
  const [overrideSpecialGrade, setOverrideSpecialGrade] = React.useState('')
  const [overrideDesirable, setOverrideDesirable] = React.useState<number>(3)
  const [overrideReading, setOverrideReading] = React.useState<number>(3)
  const [overrideCompetency, setOverrideCompetency] = React.useState<number>(3)
  const [overrideReason, setOverrideReason] = React.useState('')
  const [isSavingOverride, setIsSavingOverride] = React.useState(false)

  // Verification Submission Modal State
  const [isVerificationModalOpen, setIsVerificationModalOpen] = React.useState(false)
  const [selectedRoundToSubmit, setSelectedRoundToSubmit] = React.useState<number>(1)
  const [isSubmittingVerification, setIsSubmittingVerification] = React.useState(false)
  const [termMilestones, setTermMilestones] = React.useState<VerificationMilestone[]>([])

  // Unlock Request Modal State
  const [isUnlockModalOpen, setIsUnlockModalOpen] = React.useState(false)
  const [unlockRoundToRequest, setUnlockRoundToRequest] = React.useState<number>(1)
  const [unlockReasonInput, setUnlockReasonInput] = React.useState('')
  const [isSubmittingUnlock, setIsSubmittingUnlock] = React.useState(false)

  // AutoSGS Room Selector Guard Modal State
  const [isAutoSGSRoomModalOpen, setIsAutoSGSRoomModalOpen] = React.useState(false)
  const [pendingAutoSGSMode, setPendingAutoSGSMode] = React.useState<AutoSGSExportMode | null>(null)

  // Course Info & Description Modal State (for ปพ.5)
  const [isCourseInfoModalOpen, setIsCourseInfoModalOpen] = React.useState(false)

  // Separate Debounce Timer Refs for scores vs evaluations so one never cancels the other
  const scoreDebounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const evalDebounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingScoresRef = React.useRef<
    Record<string, { enrollmentId: string; scoreColumnId: string; score: number; isAbsent: boolean }>
  >({})
  const pendingEvaluationsRef = React.useRef<
    Record<
      string,
      {
        enrollmentId: string
        attendanceHoursPeriod1?: number
        attendanceHoursPeriod2?: number
        desirableSubscores?: number[]
        desirableGrade?: number
        readingSubscores?: number[]
        readingGrade?: number
        competencySubscores?: number[]
        competencyGrade?: number
        isOverridden?: boolean
      }
    >
  >({})

  // Load Gradebook Data
  const loadGradebook = React.useCallback(async () => {
    if (!courseId) return
    setIsLoading(true)
    try {
      const [gradebookRes, criteriaRes, verRes] = await Promise.all([
        fetchApi<{
          course: CourseDetail
          rooms: string[]
          scoreColumns: ScoreColumn[]
          students: GradebookStudent[]
        }>(`/api/courses/${courseId}/gradebook`),
        fetchApi<{ criteria: AssessmentCriteriaConfig }>('/api/settings/assessment-criteria').catch(() => null),
        fetchApi<{ verifications: CourseVerification[]; milestones: VerificationMilestone[] }>(
          `/api/courses/${courseId}/verifications`
        ).catch(() => null)
      ])

      if (criteriaRes?.criteria) {
        setCriteriaConfig(criteriaRes.criteria)
      }

      if (verRes?.milestones) {
        setTermMilestones(verRes.milestones)
      }

      if (verRes?.verifications && gradebookRes.course) {
        gradebookRes.course.verifications = verRes.verifications
      }

      setCourse(gradebookRes.course)
      setRooms(gradebookRes.rooms || [])
      setScoreColumns(gradebookRes.scoreColumns || [])

      const maxP1 = gradebookRes.course.attendanceMaxPeriod1 ?? 20
      const maxP2 = gradebookRes.course.attendanceMaxPeriod2 ?? 20
      setConfigMaxP1(maxP1)
      setConfigMaxP2(maxP2)

      const preparedStudents = (gradebookRes.students || []).map((s) => {
        const dGrade = s.evaluation?.desirableGrade ?? 3
        const dSub = parseSubscores(s.evaluation?.desirableSubscores, 8, dGrade)
        if (!s.evaluation?.isOverridden && dSub.length === 8 && dGrade >= 2) {
          dSub[0] = 3
          dSub[1] = 3
          dSub[7] = 3
        }

        const currentEval = s.evaluation
        const evalWithAttendance: StudentEvaluation = currentEval
          ? {
              ...currentEval,
              attendanceHoursPeriod1: currentEval.attendanceHoursPeriod1 ?? maxP1,
              attendanceHoursPeriod2: currentEval.attendanceHoursPeriod2 ?? maxP2
            }
          : {
              id: '',
              enrollmentId: s.enrollmentId,
              attendanceHoursPeriod1: maxP1,
              attendanceHoursPeriod2: maxP2,
              attendanceHours: maxP1 + maxP2,
              attendancePercentage: 100,
              totalScore: 0,
              grade: '0',
              desirableGrade: 3,
              readingGrade: 3,
              competencyGrade: 3,
              isOverridden: false
            }

        return {
          ...s,
          evaluation: evalWithAttendance,
          parsedDesirableSubscores: dSub,
          parsedReadingSubscores: parseSubscores(s.evaluation?.readingSubscores, 5, s.evaluation?.readingGrade ?? 3),
          parsedCompetencySubscores: parseSubscores(s.evaluation?.competencySubscores, 5, s.evaluation?.competencyGrade ?? 3)
        }
      })

      setStudents(preparedStudents)
      setSaveStatus('saved')
    } catch {
      toast.error('ไม่สามารถโหลดข้อมูลตารางคะแนนได้')
    } finally {
      setIsLoading(false)
    }
  }, [courseId])

  React.useEffect(() => {
    loadGradebook()
  }, [loadGradebook])

  // Verification & Locking Helpers
  const isRoundLocked = React.useCallback(
    (round: number) => {
      const ver = course?.verifications?.find((v) => v.round === round)
      if (!ver) return false
      // Locked if submitted by teacher and not returned for revision
      return ver.teacherSubmitted && ver.deptHeadStatus !== 'REVISE' && ver.academicStatus !== 'REVISE'
    },
    [course?.verifications]
  )

  const isPeriodLocked = React.useCallback(
    (periodType: number) => {
      let round = 1
      if (periodType === 2) round = 2
      else if (periodType === 3 || periodType === 4) round = 3
      return isRoundLocked(round)
    },
    [isRoundLocked]
  )

  const revisionRounds = React.useMemo(() => {
    return (course?.verifications || []).filter(
      (v) => v.deptHeadStatus === 'REVISE' || v.academicStatus === 'REVISE'
    )
  }, [course?.verifications])

  const handleSubmitVerification = async (round: number) => {
    try {
      setIsSubmittingVerification(true)
      await flushAllPending()
      const res = await fetchApi<{ message: string; verification: CourseVerification }>(
        `/api/courses/${courseId}/verifications/submit`,
        {
          method: 'POST',
          body: JSON.stringify({ round })
        }
      )
      toast.success(res.message)
      setIsVerificationModalOpen(false)
      await loadGradebook()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งตรวจ'
      toast.error(msg)
    } finally {
      setIsSubmittingVerification(false)
    }
  }

  const unlockRequestedRounds = React.useMemo(() => {
    return (course?.verifications || []).filter((v) => v.unlockRequested)
  }, [course?.verifications])

  const handleRequestUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!unlockReasonInput.trim()) {
      toast.error('กรุณาระบุเหตุผลในการขอปลดล็อกแก้ไขคะแนน')
      return
    }

    try {
      setIsSubmittingUnlock(true)
      const res = await fetchApi<{ message: string; verification: CourseVerification }>(
        `/api/courses/${courseId}/verifications/request-unlock`,
        {
          method: 'POST',
          body: JSON.stringify({
            round: unlockRoundToRequest,
            reason: unlockReasonInput.trim()
          })
        }
      )
      toast.success(res.message)
      setIsUnlockModalOpen(false)
      setUnlockReasonInput('')
      await loadGradebook()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการยื่นคำขอปลดล็อก'
      toast.error(msg)
    } finally {
      setIsSubmittingUnlock(false)
    }
  }

  // Precompute active vs inactive students (inactive = TRANSFERRED / RESIGNED / SUSPENDED in active term)
  const isActiveTerm = course?.term?.isActive ?? true
  const [showInactiveDrawer, setShowInactiveDrawer] = React.useState(false)

  const activeStudents = React.useMemo(() => {
    return students.filter((s) => isActiveEnrollmentForReport(s, isActiveTerm))
  }, [students, isActiveTerm])

  const inactiveStudents = React.useMemo(() => {
    return students.filter((s) => !isActiveEnrollmentForReport(s, isActiveTerm))
  }, [students, isActiveTerm])

  // Precompute student counts per room (active students only)
  const roomCountsMap = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of activeStudents) {
      counts.set(s.roomId, (counts.get(s.roomId) ?? 0) + 1)
    }
    return counts
  }, [activeStudents])

  // Filter active students by selected tab & search
  const filteredStudents = React.useMemo(() => {
    return activeStudents.filter((s) => {
      const matchRoom = selectedRoomTab === 'ALL' || s.roomId === selectedRoomTab
      const q = searchQuery.toLowerCase().trim()
      const matchSearch =
        !q ||
        s.studentCode.includes(q) ||
        s.firstName.toLowerCase().includes(q) ||
        s.lastName.toLowerCase().includes(q)
      return matchRoom && matchSearch
    })
  }, [activeStudents, selectedRoomTab, searchQuery])

  const filteredInactiveStudents = React.useMemo(() => {
    return inactiveStudents.filter((s) => {
      const matchRoom = selectedRoomTab === 'ALL' || s.roomId === selectedRoomTab
      const q = searchQuery.toLowerCase().trim()
      const matchSearch =
        !q ||
        s.studentCode.includes(q) ||
        s.firstName.toLowerCase().includes(q) ||
        s.lastName.toLowerCase().includes(q)
      return matchRoom && matchSearch
    })
  }, [inactiveStudents, selectedRoomTab, searchQuery])

  // Map ScoreColumns to calculation engine definition
  const columnDefsForCalc: ScoreColumnDefinition[] = React.useMemo(() => {
    return scoreColumns.map((col) => ({
      id: col.id,
      name: col.name,
      maxScore: col.maxScore,
      weight: col.weight,
      periodType: col.periodType,
      sequence: col.sequence
    }))
  }, [scoreColumns])

  // Flush Pending Scores to Backend (snapshot keys before await so concurrent keystrokes are never lost)
  const flushPendingScores = React.useCallback(async () => {
    const entries = Object.entries(pendingScoresRef.current)
    if (entries.length === 0) return

    const snapshot: Record<string, { enrollmentId: string; scoreColumnId: string; score: number; isAbsent: boolean }> = {}
    for (const [k, v] of entries) {
      snapshot[k] = v
      delete pendingScoresRef.current[k]
    }
    const items = Object.values(snapshot)

    if (isMountedRef.current) setSaveStatus('saving')
    try {
      await fetchApi(`/api/courses/${courseId}/scores`, {
        method: 'POST',
        body: JSON.stringify(items),
        keepalive: true
      })
      if (isMountedRef.current && Object.keys(pendingScoresRef.current).length === 0 && Object.keys(pendingEvaluationsRef.current).length === 0) {
        setSaveStatus('saved')
      }
    } catch {
      for (const [k, v] of Object.entries(snapshot)) {
        if (!pendingScoresRef.current[k]) {
          pendingScoresRef.current[k] = v
        }
      }
      if (isMountedRef.current) {
        setSaveStatus('error')
        toast.error('บันทึกคะแนนไม่สำเร็จ โปรดตรวจสอบการเชื่อมต่อ')
      }
    }
  }, [courseId])

  // Flush Pending Evaluations to Backend (snapshot keys before await)
  const flushPendingEvaluations = React.useCallback(async () => {
    const entries = Object.entries(pendingEvaluationsRef.current)
    if (entries.length === 0) return

    const snapshot: Record<string, (typeof pendingEvaluationsRef.current)[string]> = {}
    for (const [k, v] of entries) {
      snapshot[k] = v
      delete pendingEvaluationsRef.current[k]
    }
    const items = Object.values(snapshot)

    if (isMountedRef.current) setSaveStatus('saving')
    try {
      await fetchApi(`/api/courses/${courseId}/evaluations/batch`, {
        method: 'POST',
        body: JSON.stringify(items),
        keepalive: true
      })
      if (isMountedRef.current && Object.keys(pendingScoresRef.current).length === 0 && Object.keys(pendingEvaluationsRef.current).length === 0) {
        setSaveStatus('saved')
      }
    } catch {
      for (const [k, v] of Object.entries(snapshot)) {
        if (!pendingEvaluationsRef.current[k]) {
          pendingEvaluationsRef.current[k] = v
        }
      }
      if (isMountedRef.current) {
        setSaveStatus('error')
        toast.error('บันทึกผลการประเมินไม่สำเร็จ โปรดลองอีกครั้ง')
      }
    }
  }, [courseId])

  const flushAllPending = React.useCallback(async () => {
    if (scoreDebounceTimerRef.current) {
      clearTimeout(scoreDebounceTimerRef.current)
      scoreDebounceTimerRef.current = null
    }
    if (evalDebounceTimerRef.current) {
      clearTimeout(evalDebounceTimerRef.current)
      evalDebounceTimerRef.current = null
    }
    await Promise.all([flushPendingScores(), flushPendingEvaluations()])
  }, [flushPendingScores, flushPendingEvaluations])

  // Warn before closing tab with unsaved changes and flush on unmount
  React.useEffect(() => {
    isMountedRef.current = true
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (Object.keys(pendingScoresRef.current).length > 0 || Object.keys(pendingEvaluationsRef.current).length > 0) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      isMountedRef.current = false
      window.removeEventListener('beforeunload', handleBeforeUnload)
      if (scoreDebounceTimerRef.current) clearTimeout(scoreDebounceTimerRef.current)
      if (evalDebounceTimerRef.current) clearTimeout(evalDebounceTimerRef.current)
      void flushPendingScores()
      void flushPendingEvaluations()
    }
  }, [flushPendingScores, flushPendingEvaluations])

  // Handle Score Input Change with Debounced Auto-save and 'ข' support
  const handleScoreChange = (
    enrollmentId: string,
    scoreColumnId: string,
    inputValue: string,
    maxScore: number
  ) => {
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขคะแนนห้องนี้')
      return
    }

    const trimmed = inputValue.trim()
    const isAbsentInput = trimmed === 'ข' || trimmed === 'x' || trimmed === 'X'

    let finalScore = 0
    let isAbsent = false

    if (isAbsentInput) {
      isAbsent = true
      finalScore = 0
    } else if (trimmed === '') {
      isAbsent = false
      finalScore = 0
    } else {
      let numVal = parseFloat(trimmed)
      if (isNaN(numVal) || numVal < 0) {
        numVal = 0
      }
      if (numVal > maxScore) {
        toast.warning(`คะแนนเกินคะแนนเต็ม (${maxScore})`)
        numVal = maxScore
      }
      isAbsent = false
      finalScore = numVal
    }

    // 1. Update local state immediately with Calculation Engine
    setStudents((prev) =>
      prev.map((student) => {
        if (student.enrollmentId !== enrollmentId) return student

        const newScores = { ...student.scores }
        if (trimmed === '') {
          delete newScores[scoreColumnId]
        } else {
          newScores[scoreColumnId] = finalScore
        }
        const newAbsentMap = { ...student.absentMap, [scoreColumnId]: isAbsent }

        const evalResult = evaluateStudent({
          scores: newScores,
          absentMap: newAbsentMap,
          columns: columnDefsForCalc,
          attendancePercentage: student.evaluation?.attendancePercentage ?? 100,
          specialGrade: student.evaluation?.specialGrade,
          isOverridden: student.evaluation?.isOverridden,
          overrideDesirable: student.evaluation?.desirableGrade,
          overrideReading: student.evaluation?.readingGrade,
          overrideCompetency: student.evaluation?.competencyGrade,
          criteriaConfig
        })

        return {
          ...student,
          scores: newScores,
          absentMap: newAbsentMap,
          parsedDesirableSubscores: student.evaluation?.isOverridden
            ? student.parsedDesirableSubscores
            : evalResult.desirableSubscores,
          parsedReadingSubscores: student.evaluation?.isOverridden
            ? student.parsedReadingSubscores
            : evalResult.readingSubscores,
          parsedCompetencySubscores: student.evaluation?.isOverridden
            ? student.parsedCompetencySubscores
            : evalResult.competencySubscores,
          evaluation: student.evaluation
            ? {
                ...student.evaluation,
                totalScore: evalResult.totalScore,
                grade: evalResult.grade,
                specialGrade: evalResult.specialGrade,
                desirableGrade: evalResult.desirableGrade,
                readingGrade: evalResult.readingGrade,
                competencyGrade: evalResult.competencyGrade
              }
            : undefined
        }
      })
    )

    // 2. Queue for debounced auto-save
    const key = `${enrollmentId}_${scoreColumnId}`
    pendingScoresRef.current[key] = {
      enrollmentId,
      scoreColumnId,
      score: finalScore,
      isAbsent
    }

    setSaveStatus('saving')
    if (scoreDebounceTimerRef.current) {
      clearTimeout(scoreDebounceTimerRef.current)
    }
    scoreDebounceTimerRef.current = setTimeout(() => {
      flushPendingScores()
    }, 1000)
  }

  // Handle Subscore Change for 3 Assessments
  const handleSubscoreChange = (
    enrollmentId: string,
    aspect: 'DESIRABLE' | 'READING' | 'COMPETENCY',
    itemIndex: number,
    valStr: string
  ) => {
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขผลการประเมินห้องนี้')
      return
    }

    let level = parseInt(valStr, 10)
    if (isNaN(level) || level < 0) level = 0
    if (level > 3) level = 3

    const target = studentsRef.current.find((s) => s.enrollmentId === enrollmentId)
    if (!target) return
    const pendingEntry = pendingEvaluationsRef.current[enrollmentId]

    if (aspect === 'DESIRABLE') {
      const baseArr = pendingEntry?.desirableSubscores || target.parsedDesirableSubscores || [3, 3, 3, 3, 3, 3, 3, 3]
      const currentArr = [...baseArr]
      currentArr[itemIndex] = level
      const summary = calculateSummaryGradeFromSubscores(currentArr)

      pendingEvaluationsRef.current[enrollmentId] = {
        ...(pendingEntry || { enrollmentId }),
        desirableSubscores: currentArr,
        desirableGrade: summary,
        isOverridden: true
      }

      setStudents((prev) =>
        prev.map((student) =>
          student.enrollmentId !== enrollmentId
            ? student
            : {
                ...student,
                parsedDesirableSubscores: currentArr,
                evaluation: student.evaluation
                  ? { ...student.evaluation, desirableGrade: summary, isOverridden: true }
                  : undefined
              }
        )
      )
    } else if (aspect === 'READING') {
      const baseArr = pendingEntry?.readingSubscores || target.parsedReadingSubscores || [3, 3, 3, 3, 3]
      const currentArr = [...baseArr]
      currentArr[itemIndex] = level
      const summary = calculateSummaryGradeFromSubscores(currentArr)

      pendingEvaluationsRef.current[enrollmentId] = {
        ...(pendingEntry || { enrollmentId }),
        readingSubscores: currentArr,
        readingGrade: summary,
        isOverridden: true
      }

      setStudents((prev) =>
        prev.map((student) =>
          student.enrollmentId !== enrollmentId
            ? student
            : {
                ...student,
                parsedReadingSubscores: currentArr,
                evaluation: student.evaluation
                  ? { ...student.evaluation, readingGrade: summary, isOverridden: true }
                  : undefined
              }
        )
      )
    } else {
      const baseArr = pendingEntry?.competencySubscores || target.parsedCompetencySubscores || [3, 3, 3, 3, 3]
      const currentArr = [...baseArr]
      currentArr[itemIndex] = level
      const summary = calculateSummaryGradeFromSubscores(currentArr)

      pendingEvaluationsRef.current[enrollmentId] = {
        ...(pendingEntry || { enrollmentId }),
        competencySubscores: currentArr,
        competencyGrade: summary,
        isOverridden: true
      }

      setStudents((prev) =>
        prev.map((student) =>
          student.enrollmentId !== enrollmentId
            ? student
            : {
                ...student,
                parsedCompetencySubscores: currentArr,
                evaluation: student.evaluation
                  ? { ...student.evaluation, competencyGrade: summary, isOverridden: true }
                  : undefined
              }
        )
      )
    }

    setSaveStatus('saving')
    if (evalDebounceTimerRef.current) {
      clearTimeout(evalDebounceTimerRef.current)
    }
    evalDebounceTimerRef.current = setTimeout(() => {
      flushPendingEvaluations()
    }, 1000)
  }

  // Batch Fill All in Room with Level 3
  const handleBatchFillAllThree = (aspect: 'DESIRABLE' | 'READING' | 'COMPETENCY') => {
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขผลการประเมินห้องนี้')
      return
    }

    const count = aspect === 'DESIRABLE' ? 8 : 5
    const fullLevel3 = Array.from({ length: count }, () => 3)

    for (const student of students) {
      const matchRoom = selectedRoomTab === 'ALL' || student.roomId === selectedRoomTab
      if (!matchRoom) continue
      if (aspect === 'DESIRABLE') {
        pendingEvaluationsRef.current[student.enrollmentId] = {
          ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
          desirableSubscores: fullLevel3,
          desirableGrade: 3,
          isOverridden: true
        }
      } else if (aspect === 'READING') {
        pendingEvaluationsRef.current[student.enrollmentId] = {
          ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
          readingSubscores: fullLevel3,
          readingGrade: 3,
          isOverridden: true
        }
      } else {
        pendingEvaluationsRef.current[student.enrollmentId] = {
          ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
          competencySubscores: fullLevel3,
          competencyGrade: 3,
          isOverridden: true
        }
      }
    }

    setStudents((prev) =>
      prev.map((student) => {
        const matchRoom = selectedRoomTab === 'ALL' || student.roomId === selectedRoomTab
        if (!matchRoom) return student

        if (aspect === 'DESIRABLE') {
          return {
            ...student,
            parsedDesirableSubscores: fullLevel3,
            evaluation: student.evaluation
              ? { ...student.evaluation, desirableGrade: 3, isOverridden: true }
              : undefined
          }
        } else if (aspect === 'READING') {
          return {
            ...student,
            parsedReadingSubscores: fullLevel3,
            evaluation: student.evaluation
              ? { ...student.evaluation, readingGrade: 3, isOverridden: true }
              : undefined
          }
        } else {
          return {
            ...student,
            parsedCompetencySubscores: fullLevel3,
            evaluation: student.evaluation
              ? { ...student.evaluation, competencyGrade: 3, isOverridden: true }
              : undefined
          }
        }
      })
    )

    void flushPendingEvaluations()
    const levelLabel = aspect === 'COMPETENCY' ? 'ระดับ 3 (ดีมาก)' : 'ระดับ 3 (ดีเยี่ยม)'
    toast.success(`กำหนด${levelLabel} ให้ทุกคนในห้องนี้เรียบร้อยแล้ว`)
  }

  // Handle Attendance Change (Period 1 or 2)
  const handleAttendanceChange = (
    enrollmentId: string,
    period: 1 | 2,
    inputValue: string
  ) => {
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขเวลาเรียนห้องนี้')
      return
    }

    const maxP1 = course?.attendanceMaxPeriod1 ?? 20
    const maxP2 = course?.attendanceMaxPeriod2 ?? 20
    const currentMax = period === 1 ? maxP1 : maxP2

    let val = parseFloat(inputValue)
    if (isNaN(val) || val < 0) {
      val = 0
    }
    if (val > currentMax) {
      toast.warning(`เวลาเรียนเกินชั่วโมงเต็ม (${currentMax} ชม.)`)
      val = currentMax
    }

    const targetStudent = studentsRef.current.find((s) => s.enrollmentId === enrollmentId)
    if (!targetStudent) return
    const pendingEntry = pendingEvaluationsRef.current[enrollmentId]

    const currentP1 = pendingEntry?.attendanceHoursPeriod1 ?? targetStudent.evaluation?.attendanceHoursPeriod1 ?? maxP1
    const currentP2 = pendingEntry?.attendanceHoursPeriod2 ?? targetStudent.evaluation?.attendanceHoursPeriod2 ?? maxP2
    const newP1 = period === 1 ? val : currentP1
    const newP2 = period === 2 ? val : currentP2

    pendingEvaluationsRef.current[enrollmentId] = {
      ...(pendingEntry || { enrollmentId }),
      attendanceHoursPeriod1: newP1,
      attendanceHoursPeriod2: newP2
    }

    setStudents((prev) =>
      prev.map((student) => {
        if (student.enrollmentId !== enrollmentId) return student

        const calcResult = calculateAttendancePercentage(newP1, newP2, maxP1, maxP2)
        const prevEval = student.evaluation
        const newTotalScore = prevEval?.totalScore ?? 0

        let newSpecialGrade = prevEval?.specialGrade
        let newGrade = prevEval?.grade ?? '0'

        if (calcResult.isMs) {
          newSpecialGrade = 'มส'
          newGrade = '0'
        } else if (newSpecialGrade === 'มส') {
          newSpecialGrade = undefined
          newGrade = calculateStandardGrade(newTotalScore)
        }

        const updatedEval: StudentEvaluation = {
          id: prevEval?.id || '',
          enrollmentId,
          attendanceHoursPeriod1: newP1,
          attendanceHoursPeriod2: newP2,
          attendanceHours: Math.round(newP1 + newP2),
          attendancePercentage: calcResult.attendancePercentage,
          totalScore: newTotalScore,
          grade: newGrade,
          specialGrade: newSpecialGrade,
          desirableGrade: prevEval?.desirableGrade ?? 3,
          readingGrade: prevEval?.readingGrade ?? 3,
          competencyGrade: prevEval?.competencyGrade ?? 3,
          isOverridden: prevEval?.isOverridden ?? false,
          overrideReason: prevEval?.overrideReason
        }

        return {
          ...student,
          evaluation: updatedEval
        }
      })
    )

    setSaveStatus('saving')
    if (evalDebounceTimerRef.current) {
      clearTimeout(evalDebounceTimerRef.current)
    }
    evalDebounceTimerRef.current = setTimeout(() => {
      flushPendingEvaluations()
    }, 1000)
  }

  // Quick fill 100% attendance for all students in current room
  const handleBatchFillAttendance100 = () => {
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขเวลาเรียนห้องนี้')
      return
    }

    const maxP1 = course?.attendanceMaxPeriod1 ?? 20
    const maxP2 = course?.attendanceMaxPeriod2 ?? 20

    for (const student of students) {
      const matchRoom = selectedRoomTab === 'ALL' || student.roomId === selectedRoomTab
      if (!matchRoom) continue
      pendingEvaluationsRef.current[student.enrollmentId] = {
        ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
        attendanceHoursPeriod1: maxP1,
        attendanceHoursPeriod2: maxP2
      }
    }

    setStudents((prev) =>
      prev.map((student) => {
        const matchRoom = selectedRoomTab === 'ALL' || student.roomId === selectedRoomTab
        if (!matchRoom) return student

        const prevEval = student.evaluation
        const newTotalScore = prevEval?.totalScore ?? 0
        let newSpecialGrade = prevEval?.specialGrade
        let newGrade = prevEval?.grade ?? '0'

        if (newSpecialGrade === 'มส') {
          newSpecialGrade = undefined
          newGrade = calculateStandardGrade(newTotalScore)
        }

        const updatedEval: StudentEvaluation = {
          id: prevEval?.id || '',
          enrollmentId: student.enrollmentId,
          attendanceHoursPeriod1: maxP1,
          attendanceHoursPeriod2: maxP2,
          attendanceHours: Math.round(maxP1 + maxP2),
          attendancePercentage: 100,
          totalScore: newTotalScore,
          grade: newGrade,
          specialGrade: newSpecialGrade,
          desirableGrade: prevEval?.desirableGrade ?? 3,
          readingGrade: prevEval?.readingGrade ?? 3,
          competencyGrade: prevEval?.competencyGrade ?? 3,
          isOverridden: prevEval?.isOverridden ?? false,
          overrideReason: prevEval?.overrideReason
        }

        return {
          ...student,
          evaluation: updatedEval
        }
      })
    )

    void flushPendingEvaluations()
    toast.success('บันทึกเวลาเรียนเต็ม 100% ให้ทุกคนในห้องนี้เรียบร้อยแล้ว')
  }

  // Save Attendance Config (Max hours per period)
  const handleSaveAttendanceConfig = async (e: React.FormEvent) => {
    e.preventDefault()
    if (configMaxP1 < 0 || configMaxP2 < 0 || (configMaxP1 + configMaxP2) <= 0) {
      toast.error('เวลาเรียนเต็มต้องมากกว่า 0 ชม.')
      return
    }

    try {
      setIsSavingAttendanceConfig(true)
      const res = await fetchApi<{ message: string; course: CourseDetail }>(
        `/api/courses/${courseId}/attendance-config`,
        {
          method: 'PUT',
          body: JSON.stringify({
            attendanceMaxPeriod1: configMaxP1,
            attendanceMaxPeriod2: configMaxP2
          })
        }
      )
      toast.success(res.message || 'บันทึกการตั้งค่าเวลาเรียนสำเร็จ')
      setIsAttendanceConfigOpen(false)
      await loadGradebook()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการตั้งค่า'
      toast.error(msg)
    } finally {
      setIsSavingAttendanceConfig(false)
    }
  }

  // Trigger Backend Auto-Calculation based on Admin Criteria
  const handleTriggerAutoCalculate = async () => {
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขผลการประเมินห้องนี้')
      return
    }

    try {
      setSaveStatus('saving')
      const query = selectedRoomTab !== 'ALL' ? `?room_id=${encodeURIComponent(selectedRoomTab)}` : ''
      const res = await fetchApi<{ message: string }>(`/api/courses/${courseId}/evaluations/auto-calculate${query}`, {
        method: 'POST'
      })
      toast.success(res.message || 'คำนวณการประเมิน 3 ด้านอัตโนมัติสำเร็จ')
      await loadGradebook()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการคำนวณ'
      toast.error(msg)
    } finally {
      setSaveStatus('saved')
    }
  }

  // Column Management Helpers
  const handleStartAddColumn = (periodType: number) => {
    setIsEditingColumn(false)
    setColumnIdToEdit(null)
    setColPeriodType(periodType)
    setColName('')
    setColMaxScore(10)
    setColWeight(10)
    setAddingToPeriod(periodType)
  }

  const handleStartEditColumn = (col: ScoreColumn) => {
    setIsEditingColumn(true)
    setColumnIdToEdit(col.id)
    setColPeriodType(col.periodType)
    setColName(col.name)
    setColMaxScore(col.maxScore)
    setColWeight(col.weight)
    setAddingToPeriod(col.periodType)
  }

  const handleCancelAddEdit = () => {
    setIsEditingColumn(false)
    setColumnIdToEdit(null)
    setAddingToPeriod(null)
    setColName('')
    setColMaxScore(10)
    setColWeight(10)
  }

  // Reset Score Columns to Default (10+10+10 / 20 / 10+10+10 / 20)
  const handleResetColumnsToDefault = async () => {
    const confirmReset = window.confirm(
      'คุณต้องการรีเซ็ตช่องคะแนนเป็นค่าเริ่มต้น (10+10+10 / 20 / 10+10+10 / 20) หรือไม่?\n(คำเตือน: คะแนนดิบในช่องเดิมจะถูกล้าง)'
    )
    if (!confirmReset) return

    try {
      setIsSavingColumn(true)
      const res = await fetchApi<{ message: string; columns: ScoreColumn[] }>(
        `/api/courses/${courseId}/columns/reset`,
        { method: 'POST' }
      )
      toast.success(res.message)
      await loadGradebook()
      handleCancelAddEdit()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการรีเซ็ตช่องคะแนน'
      toast.error(msg)
    } finally {
      setIsSavingColumn(false)
    }
  }

  // Save Column (Create or Update)
  const handleSaveColumn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!colName.trim()) {
      toast.error('กรุณาระบุชื่อช่องคะแนน')
      return
    }

    setIsSavingColumn(true)
    try {
      if (isEditingColumn && columnIdToEdit) {
        await fetchApi(`/api/courses/${courseId}/columns/${columnIdToEdit}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: colName,
            maxScore: colMaxScore,
            weight: colWeight,
            periodType: colPeriodType
          })
        })
        toast.success('แก้ไขช่องคะแนนสำเร็จ')
      } else {
        await fetchApi(`/api/courses/${courseId}/columns`, {
          method: 'POST',
          body: JSON.stringify({
            name: colName,
            maxScore: colMaxScore,
            weight: colWeight,
            periodType: colPeriodType
          })
        })
        toast.success('เพิ่มช่องคะแนนสำเร็จ')
      }

      await loadGradebook()
      handleCancelAddEdit()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'บันทึกช่องคะแนนไม่สำเร็จ'
      toast.error(msg)
    } finally {
      setIsSavingColumn(false)
    }
  }

  // Delete Column
  const handleDeleteColumn = async (colId: string, colNameStr: string) => {
    if (!window.confirm(`ยืนยันการลบช่องคะแนน "${colNameStr}" หรือไม่? คะแนนของนักเรียนในช่องนี้จะถูกลบออกด้วย`)) {
      return
    }

    try {
      await fetchApi(`/api/courses/${courseId}/columns/${colId}`, {
        method: 'DELETE'
      })
      toast.success(`ลบช่องคะแนน "${colNameStr}" สำเร็จ`)
      await loadGradebook()
    } catch {
      toast.error('ลบช่องคะแนนไม่สำเร็จ')
    }
  }

  const handleSyncCourseStudents = async () => {
    setIsSyncingStudents(true)
    try {
      const res = await fetchApi<{
        message: string
        result?: {
          enrollmentsAdded?: number
          enrollmentsUpdated?: number
          enrollmentsRemoved?: number
        }
      }>(`/api/courses/${courseId}/sync-students`, {
        method: 'POST'
      })
      const r = res.result
      toast.success(
        `ซิงค์รายชื่อนักเรียนสำเร็จ (เพิ่มใหม่ ${r?.enrollmentsAdded ?? 0}, อัปเดตเลขที่ ${r?.enrollmentsUpdated ?? 0})`
      )
      await loadGradebook()
    } catch (err) {
      toast.error((err as Error).message || 'ไม่สามารถซิงค์รายชื่อนักเรียนได้')
    } finally {
      setIsSyncingStudents(false)
    }
  }

  // Open Course Info & PP5 Attachments Modal
  const handleOpenCourseInfo = () => {
    if (!course) return
    setIsCourseInfoModalOpen(true)
  }

  // Notify AutoSGS Browser Extension (Cross-Tab Smart Handoff)
  const notifyAutoSGSExtension = (
    mode: AutoSGSExportMode,
    tsv: string,
    roomLabel: string,
    studentCount: number
  ) => {
    if (typeof window === 'undefined') return
    window.postMessage(
      {
        type: AUTOSGS_NEWTEA_MESSAGE_TYPE,
        payload: {
          tsv,
          mode,
          roomLabel,
          courseCode: course?.courseCode,
          studentCount,
          language: locale,
          timestamp: Date.now()
        }
      },
      window.location.origin
    )
  }

  // Core AutoSGS exporter for a given target list of students and room label
  const executeAutoSGSExport = async (
    mode: AutoSGSExportMode,
    targetStudents: GradebookStudent[],
    roomLabel: string
  ) => {
    const sortedStudents = [...targetStudents].sort((a, b) => a.seatNo - b.seatNo)
    if (sortedStudents.length === 0) {
      toast.warning(`ไม่มีข้อมูลนักเรียนใน${roomLabel}`)
      return
    }

    await flushAllPending()

    if (mode === 'SCORES_MIDTERM') {
      const targetCols = scoreColumns.filter((col) => col.periodType === 1 || col.periodType === 2)
      if (targetCols.length === 0) {
        toast.warning('ไม่พบคอลัมน์คะแนนช่วงก่อนกลางภาคหรือกลางภาค')
        return
      }
      const tsv = formatAutoSGSText('SCORES_MIDTERM', sortedStudents, scoreColumns)
      const ok = await copyTextToClipboard(tsv)
      if (!ok) {
        toast.error('ไม่สามารถคัดลอกลงคลิปบอร์ดได้ (เบราว์เซอร์บล็อกสิทธิ์ Clipboard)')
        return
      }
      notifyAutoSGSExtension('SCORES_MIDTERM', tsv, roomLabel, sortedStudents.length)
      toast.success(
        `${t.gradebook.autoSgsCopiedToast} (${roomLabel} · ${targetCols.length} cols, ${sortedStudents.length})`
      )
      return
    }

    if (mode === 'SCORES_FINAL') {
      const targetCols = scoreColumns.filter((col) => col.periodType === 3 || col.periodType === 4)
      if (targetCols.length === 0) {
        toast.warning(locale === 'en' ? 'No Post-Midterm or Final score columns found' : 'ไม่พบคอลัมน์คะแนนช่วงหลังกลางภาคหรือปลายภาค')
        return
      }
      const tsv = formatAutoSGSText('SCORES_FINAL', sortedStudents, scoreColumns)
      const ok = await copyTextToClipboard(tsv)
      if (!ok) {
        toast.error(locale === 'en' ? 'Clipboard permission denied by browser' : 'ไม่สามารถคัดลอกลงคลิปบอร์ดได้ (เบราว์เซอร์บล็อกสิทธิ์ Clipboard)')
        return
      }
      notifyAutoSGSExtension('SCORES_FINAL', tsv, roomLabel, sortedStudents.length)
      toast.success(
        `${t.gradebook.autoSgsCopiedToast} (${roomLabel} · ${targetCols.length} cols, ${sortedStudents.length})`
      )
      return
    }

    if (mode === 'DESIRABLE') {
      const tsv = formatAutoSGSText('DESIRABLE', sortedStudents, scoreColumns)
      const ok = await copyTextToClipboard(tsv)
      if (!ok) {
        toast.error(locale === 'en' ? 'Clipboard permission denied by browser' : 'ไม่สามารถคัดลอกลงคลิปบอร์ดได้ (เบราว์เซอร์บล็อกสิทธิ์ Clipboard)')
        return
      }
      notifyAutoSGSExtension('DESIRABLE', tsv, roomLabel, sortedStudents.length)
      toast.success(
        `${t.gradebook.autoSgsCopiedToast} (${roomLabel} · 8 cols, ${sortedStudents.length})`
      )
      return
    }

    if (mode === 'READING') {
      const tsv = formatAutoSGSText('READING', sortedStudents, scoreColumns)
      const ok = await copyTextToClipboard(tsv)
      if (!ok) {
        toast.error(locale === 'en' ? 'Clipboard permission denied by browser' : 'ไม่สามารถคัดลอกลงคลิปบอร์ดได้ (เบราว์เซอร์บล็อกสิทธิ์ Clipboard)')
        return
      }
      notifyAutoSGSExtension('READING', tsv, roomLabel, sortedStudents.length)
      toast.success(
        `${t.gradebook.autoSgsCopiedToast} (${roomLabel} · 5 cols, ${sortedStudents.length})`
      )
      return
    }
  }

  // 1-Click Clipboard Export for AutoSGS (Rule 7) with Room Guard
  const handleExportToAutoSGS = (mode: AutoSGSExportMode) => {
    if (selectedRoomTab === 'ALL') {
      // Room Guard: Prompt teacher to pick a specific classroom before copying to SGS
      setPendingAutoSGSMode(mode)
      setIsAutoSGSRoomModalOpen(true)
      return
    }

    const fullRoomStudents = activeStudents.filter((s) => s.roomId === selectedRoomTab)
    if (searchQuery.trim() !== '') {
      toast.info(`คัดลอกข้อมูลครบทั้งห้อง ${selectedRoomTab} (${fullRoomStudents.length} คน) โดยไม่ติดตัวกรองค้นหา`)
    }
    void executeAutoSGSExport(mode, fullRoomStudents, `ห้อง ${selectedRoomTab}`)
  }

  const handleSelectRoomForAutoSGS = (roomId: string) => {
    if (!pendingAutoSGSMode) return
    const roomStudents = activeStudents.filter((s) => s.roomId === roomId)
    void executeAutoSGSExport(pendingAutoSGSMode, roomStudents, `ห้อง ${roomId}`)
    setIsAutoSGSRoomModalOpen(false)
    setPendingAutoSGSMode(null)
  }

  const handleExportAllRoomsForAutoSGS = () => {
    if (!pendingAutoSGSMode) return
    executeAutoSGSExport(pendingAutoSGSMode, activeStudents, 'รวมทุกห้อง')
    setIsAutoSGSRoomModalOpen(false)
    setPendingAutoSGSMode(null)
  }

  // Keyboard navigation handler (Tab, Enter, Arrow keys)
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number, colIndex: number) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault()
      const nextInput = document.getElementById(`cell-${rowIndex + 1}-${colIndex}`)
      nextInput?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const prevInput = document.getElementById(`cell-${rowIndex - 1}-${colIndex}`)
      prevInput?.focus()
    } else if (e.key === 'ArrowRight' && (e.currentTarget.selectionStart === e.currentTarget.value.length || e.currentTarget.value === '')) {
      const rightInput = document.getElementById(`cell-${rowIndex}-${colIndex + 1}`)
      if (rightInput) {
        e.preventDefault()
        rightInput.focus()
      }
    } else if (e.key === 'ArrowLeft' && (e.currentTarget.selectionStart === 0 || e.currentTarget.value === '')) {
      const leftInput = document.getElementById(`cell-${rowIndex}-${colIndex - 1}`)
      if (leftInput) {
        e.preventDefault()
        leftInput.focus()
      }
    }
  }

  // Open Override Modal
  const openOverrideModal = (student: GradebookStudent) => {
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขผลการประเมินห้องนี้')
      return
    }

    setSelectedStudentForOverride(student)
    setOverrideAttendance(student.evaluation?.attendancePercentage ?? 100)
    setOverrideSpecialGrade(student.evaluation?.specialGrade ?? '')
    setOverrideDesirable(student.evaluation?.desirableGrade ?? 3)
    setOverrideReading(student.evaluation?.readingGrade ?? 3)
    setOverrideCompetency(student.evaluation?.competencyGrade ?? 3)
    setOverrideReason(student.evaluation?.overrideReason ?? '')
    setIsOverrideModalOpen(true)
  }

  // Save Override
  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขผลการประเมินห้องนี้')
      return
    }
    if (!selectedStudentForOverride || !selectedStudentForOverride.evaluation) return

    setIsSavingOverride(true)
    try {
      await fetchApi(
        `/api/courses/${courseId}/evaluations/${selectedStudentForOverride.evaluation.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            attendancePercentage: overrideAttendance,
            specialGrade: overrideSpecialGrade,
            desirableGrade: overrideDesirable,
            readingGrade: overrideReading,
            competencyGrade: overrideCompetency,
            isOverridden: true,
            overrideReason: overrideReason
          })
        }
      )

      toast.success('ปรับแก้ผลการประเมินรายบุคคลสำเร็จ')
      await loadGradebook()
      setIsOverrideModalOpen(false)
    } catch {
      toast.error('ปรับแก้ผลการประเมินไม่สำเร็จ')
    } finally {
      setIsSavingOverride(false)
    }
  }

  const handleGridPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    startRowIndex: number,
    startColIndex: number
  ) => {
    const rawText = e.clipboardData.getData('text/plain')
    const rawGrid = parseClipboardGrid(rawText)
    if (!isMultiCellGrid(rawGrid)) return

    e.preventDefault()

    if (!isCurrentRoomEditable) {
      toast.warning('โหมดอ่านอย่างเดียว: คุณไม่มีสิทธิ์แก้ไขข้อมูลห้องนี้')
      return
    }

    const skippedHeader = detectHeaderRow(rawGrid, activeMode === 'SCORES')
    const grid = skippedHeader ? rawGrid.slice(1) : rawGrid
    if (grid.length === 0) return

    if (
      (activeMode === 'DESIRABLE' || activeMode === 'READING' || activeMode === 'COMPETENCY') &&
      isRoundLocked(3)
    ) {
      toast.warning('ไม่สามารถวางข้อมูลได้ เนื่องจากส่งตรวจระยะที่ 3 แล้วและถูกล็อกการแก้ไข')
      return
    }

    let updatedCells = 0
    let clearedCells = 0
    let skippedLocked = 0
    let skippedInactive = 0
    let skippedInvalid = 0
    let clampedCount = 0
    let truncatedRows = 0
    let truncatedCols = 0

    const prevSnapshotMap = new Map<string, GradebookStudent>()
    const nextStudentMap = new Map<string, GradebookStudent>()

    if (activeMode === 'SCORES') {
      const touchedScoreKeys: Array<{ enrollmentId: string; scoreColumnId: string }> = []

      for (let rOffset = 0; rOffset < grid.length; rOffset++) {
        const rowIdx = startRowIndex + rOffset
        if (rowIdx >= filteredStudents.length) {
          truncatedRows++
          continue
        }

        const student = filteredStudents[rowIdx]
        if (student.studentStatus && student.studentStatus !== 'ACTIVE') {
          skippedInactive++
          continue
        }

        const rowCells = grid[rOffset]
        const newScores = { ...student.scores }
        const newAbsentMap = { ...student.absentMap }
        let studentChanged = false

        for (let cOffset = 0; cOffset < rowCells.length; cOffset++) {
          const colIdx = startColIndex + cOffset
          if (colIdx >= scoreColumns.length) {
            truncatedCols++
            continue
          }

          const col = scoreColumns[colIdx]
          if (isPeriodLocked(col.periodType)) {
            skippedLocked++
            continue
          }

          const parsed = parseScoreCellInput(rowCells[cOffset], col.maxScore)
          if (parsed.kind === 'invalid') {
            skippedInvalid++
            continue
          }

          let score = 0
          let isAbsent = false
          if (parsed.kind === 'empty') {
            delete newScores[col.id]
            newAbsentMap[col.id] = false
            clearedCells++
            updatedCells++
          } else if (parsed.kind === 'absent') {
            isAbsent = true
            score = 0
            newScores[col.id] = 0
            newAbsentMap[col.id] = true
            updatedCells++
          } else {
            score = parsed.value
            newScores[col.id] = score
            newAbsentMap[col.id] = false
            updatedCells++
            if (parsed.clamped) clampedCount++
          }

          studentChanged = true
          const pendingKey = `${student.enrollmentId}_${col.id}`
          pendingScoresRef.current[pendingKey] = {
            enrollmentId: student.enrollmentId,
            scoreColumnId: col.id,
            score,
            isAbsent
          }
          touchedScoreKeys.push({ enrollmentId: student.enrollmentId, scoreColumnId: col.id })
        }

        if (studentChanged) {
          prevSnapshotMap.set(student.enrollmentId, student)
          const evalResult = evaluateStudent({
            scores: newScores,
            absentMap: newAbsentMap,
            columns: columnDefsForCalc,
            attendancePercentage: student.evaluation?.attendancePercentage ?? 100,
            specialGrade: student.evaluation?.specialGrade,
            isOverridden: student.evaluation?.isOverridden,
            overrideDesirable: student.evaluation?.desirableGrade,
            overrideReading: student.evaluation?.readingGrade,
            overrideCompetency: student.evaluation?.competencyGrade,
            criteriaConfig
          })

          nextStudentMap.set(student.enrollmentId, {
            ...student,
            scores: newScores,
            absentMap: newAbsentMap,
            parsedDesirableSubscores: student.evaluation?.isOverridden
              ? student.parsedDesirableSubscores
              : evalResult.desirableSubscores,
            parsedReadingSubscores: student.evaluation?.isOverridden
              ? student.parsedReadingSubscores
              : evalResult.readingSubscores,
            parsedCompetencySubscores: student.evaluation?.isOverridden
              ? student.parsedCompetencySubscores
              : evalResult.competencySubscores,
            evaluation: student.evaluation
              ? {
                  ...student.evaluation,
                  totalScore: evalResult.totalScore,
                  grade: evalResult.grade,
                  specialGrade: evalResult.specialGrade,
                  desirableGrade: evalResult.desirableGrade,
                  readingGrade: evalResult.readingGrade,
                  competencyGrade: evalResult.competencyGrade
                }
              : undefined
          })
        }
      }

      if (updatedCells > 0) {
        setStudents((prev) => prev.map((s) => nextStudentMap.get(s.enrollmentId) ?? s))
        setSaveStatus('saving')
        if (scoreDebounceTimerRef.current) clearTimeout(scoreDebounceTimerRef.current)
        scoreDebounceTimerRef.current = setTimeout(() => {
          flushPendingScores()
        }, 1000)
      }

      const undoScores = () => {
        setStudents((prev) => prev.map((s) => prevSnapshotMap.get(s.enrollmentId) ?? s))
        for (const { enrollmentId, scoreColumnId } of touchedScoreKeys) {
          const prevStudent = prevSnapshotMap.get(enrollmentId)
          if (!prevStudent) continue
          const prevAbsent = Boolean(prevStudent.absentMap[scoreColumnId])
          const prevScore = prevAbsent ? 0 : (prevStudent.scores[scoreColumnId] ?? 0)
          pendingScoresRef.current[`${enrollmentId}_${scoreColumnId}`] = {
            enrollmentId,
            scoreColumnId,
            score: prevScore,
            isAbsent: prevAbsent
          }
        }
        setSaveStatus('saving')
        void flushPendingScores()
        toast.success('ย้อนคืนคะแนนเดิมเรียบร้อยแล้ว')
      }

      showPasteSummaryToast(updatedCells, clearedCells, skippedHeader, clampedCount, skippedLocked, skippedInactive, skippedInvalid, truncatedRows, truncatedCols, undoScores)
      return
    }

    if (activeMode === 'ATTENDANCE') {
      const maxP1 = course?.attendanceMaxPeriod1 ?? 20
      const maxP2 = course?.attendanceMaxPeriod2 ?? 20

      for (let rOffset = 0; rOffset < grid.length; rOffset++) {
        const rowIdx = startRowIndex + rOffset
        if (rowIdx >= filteredStudents.length) {
          truncatedRows++
          continue
        }

        const student = filteredStudents[rowIdx]
        if (student.studentStatus && student.studentStatus !== 'ACTIVE') {
          skippedInactive++
          continue
        }

        const rowCells = grid[rOffset]
        const pendingEntry = pendingEvaluationsRef.current[student.enrollmentId]
        let newP1 = pendingEntry?.attendanceHoursPeriod1 ?? student.evaluation?.attendanceHoursPeriod1 ?? maxP1
        let newP2 = pendingEntry?.attendanceHoursPeriod2 ?? student.evaluation?.attendanceHoursPeriod2 ?? maxP2
        let studentChanged = false

        for (let cOffset = 0; cOffset < rowCells.length; cOffset++) {
          const colIdx = startColIndex + cOffset
          if (colIdx >= 2) {
            truncatedCols++
            continue
          }

          const isColLocked = colIdx === 0 ? isRoundLocked(1) : isRoundLocked(3)
          if (isColLocked) {
            skippedLocked++
            continue
          }

          const maxHours = colIdx === 0 ? maxP1 : maxP2
          const parsed = parseAttendanceCellInput(rowCells[cOffset], maxHours)
          if (parsed.kind === 'invalid') {
            skippedInvalid++
            continue
          }

          const val = parsed.kind === 'empty' ? 0 : parsed.value
          if (parsed.kind === 'empty') clearedCells++
          else if (parsed.clamped) clampedCount++

          if (colIdx === 0) newP1 = val
          else newP2 = val

          updatedCells++
          studentChanged = true
        }

        if (studentChanged) {
          prevSnapshotMap.set(student.enrollmentId, student)
          pendingEvaluationsRef.current[student.enrollmentId] = {
            ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
            attendanceHoursPeriod1: newP1,
            attendanceHoursPeriod2: newP2
          }

          const calcResult = calculateAttendancePercentage(newP1, newP2, maxP1, maxP2)
          const prevEval = student.evaluation
          const newTotalScore = prevEval?.totalScore ?? 0
          let newSpecialGrade = prevEval?.specialGrade
          let newGrade = prevEval?.grade ?? '0'

          if (calcResult.isMs) {
            newSpecialGrade = 'มส'
            newGrade = '0'
          } else if (newSpecialGrade === 'มส') {
            newSpecialGrade = undefined
            newGrade = calculateStandardGrade(newTotalScore)
          }

          nextStudentMap.set(student.enrollmentId, {
            ...student,
            evaluation: {
              id: prevEval?.id || '',
              enrollmentId: student.enrollmentId,
              attendanceHoursPeriod1: newP1,
              attendanceHoursPeriod2: newP2,
              attendanceHours: Math.round(newP1 + newP2),
              attendancePercentage: calcResult.attendancePercentage,
              totalScore: newTotalScore,
              grade: newGrade,
              specialGrade: newSpecialGrade,
              desirableGrade: prevEval?.desirableGrade ?? 3,
              readingGrade: prevEval?.readingGrade ?? 3,
              competencyGrade: prevEval?.competencyGrade ?? 3,
              isOverridden: prevEval?.isOverridden ?? false,
              overrideReason: prevEval?.overrideReason
            }
          })
        }
      }

      if (updatedCells > 0) {
        setStudents((prev) => prev.map((s) => nextStudentMap.get(s.enrollmentId) ?? s))
        setSaveStatus('saving')
        if (evalDebounceTimerRef.current) clearTimeout(evalDebounceTimerRef.current)
        evalDebounceTimerRef.current = setTimeout(() => {
          flushPendingEvaluations()
        }, 1000)
      }

      const undoAttendance = () => {
        setStudents((prev) => prev.map((s) => prevSnapshotMap.get(s.enrollmentId) ?? s))
        prevSnapshotMap.forEach((prevStudent, enrollmentId) => {
          pendingEvaluationsRef.current[enrollmentId] = {
            ...(pendingEvaluationsRef.current[enrollmentId] || { enrollmentId }),
            attendanceHoursPeriod1: prevStudent.evaluation?.attendanceHoursPeriod1 ?? maxP1,
            attendanceHoursPeriod2: prevStudent.evaluation?.attendanceHoursPeriod2 ?? maxP2
          }
        })
        setSaveStatus('saving')
        void flushPendingEvaluations()
        toast.success('ย้อนคืนเวลาเรียนเดิมเรียบร้อยแล้ว')
      }

      showPasteSummaryToast(updatedCells, clearedCells, skippedHeader, clampedCount, skippedLocked, skippedInactive, skippedInvalid, truncatedRows, truncatedCols, undoAttendance)
      return
    }

    // DESIRABLE (8 cols) | READING (5 cols) | COMPETENCY (5 cols)
    const maxCols = activeMode === 'DESIRABLE' ? 8 : 5
    const defaultSubscores = activeMode === 'DESIRABLE' ? [3, 3, 3, 3, 3, 3, 3, 3] : [3, 3, 3, 3, 3]

    for (let rOffset = 0; rOffset < grid.length; rOffset++) {
      const rowIdx = startRowIndex + rOffset
      if (rowIdx >= filteredStudents.length) {
        truncatedRows++
        continue
      }

      const student = filteredStudents[rowIdx]
      if (student.studentStatus && student.studentStatus !== 'ACTIVE') {
        skippedInactive++
        continue
      }

      const rowCells = grid[rOffset]
      const pendingEntry = pendingEvaluationsRef.current[student.enrollmentId]
      const baseArr =
        activeMode === 'DESIRABLE'
          ? (pendingEntry?.desirableSubscores || student.parsedDesirableSubscores || defaultSubscores)
          : activeMode === 'READING'
          ? (pendingEntry?.readingSubscores || student.parsedReadingSubscores || defaultSubscores)
          : (pendingEntry?.competencySubscores || student.parsedCompetencySubscores || defaultSubscores)
      const currentArr = [...baseArr]
      let studentChanged = false

      for (let cOffset = 0; cOffset < rowCells.length; cOffset++) {
        const colIdx = startColIndex + cOffset
        if (colIdx >= maxCols) {
          truncatedCols++
          continue
        }

        const parsed = parseSubscoreCellInput(rowCells[cOffset])
        if (parsed.kind === 'invalid') {
          skippedInvalid++
          continue
        }

        const level = parsed.kind === 'empty' ? 0 : parsed.value
        if (parsed.kind === 'empty') clearedCells++
        else if (parsed.clamped) clampedCount++

        currentArr[colIdx] = level
        updatedCells++
        studentChanged = true
      }

      if (studentChanged) {
        prevSnapshotMap.set(student.enrollmentId, student)
        const summary = calculateSummaryGradeFromSubscores(currentArr)

        if (activeMode === 'DESIRABLE') {
          pendingEvaluationsRef.current[student.enrollmentId] = {
            ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
            desirableSubscores: currentArr,
            desirableGrade: summary,
            isOverridden: true
          }
          nextStudentMap.set(student.enrollmentId, {
            ...student,
            parsedDesirableSubscores: currentArr,
            evaluation: student.evaluation ? { ...student.evaluation, desirableGrade: summary } : undefined
          })
        } else if (activeMode === 'READING') {
          pendingEvaluationsRef.current[student.enrollmentId] = {
            ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
            readingSubscores: currentArr,
            readingGrade: summary,
            isOverridden: true
          }
          nextStudentMap.set(student.enrollmentId, {
            ...student,
            parsedReadingSubscores: currentArr,
            evaluation: student.evaluation ? { ...student.evaluation, readingGrade: summary } : undefined
          })
        } else {
          pendingEvaluationsRef.current[student.enrollmentId] = {
            ...(pendingEvaluationsRef.current[student.enrollmentId] || { enrollmentId: student.enrollmentId }),
            competencySubscores: currentArr,
            competencyGrade: summary,
            isOverridden: true
          }
          nextStudentMap.set(student.enrollmentId, {
            ...student,
            parsedCompetencySubscores: currentArr,
            evaluation: student.evaluation ? { ...student.evaluation, competencyGrade: summary } : undefined
          })
        }
      }
    }

    if (updatedCells > 0) {
      setStudents((prev) => prev.map((s) => nextStudentMap.get(s.enrollmentId) ?? s))
      setSaveStatus('saving')
      if (evalDebounceTimerRef.current) clearTimeout(evalDebounceTimerRef.current)
      evalDebounceTimerRef.current = setTimeout(() => {
        flushPendingEvaluations()
      }, 1000)
    }

    const undoSubscores = () => {
      setStudents((prev) => prev.map((s) => prevSnapshotMap.get(s.enrollmentId) ?? s))
      prevSnapshotMap.forEach((prevStudent, enrollmentId) => {
        if (activeMode === 'DESIRABLE') {
          pendingEvaluationsRef.current[enrollmentId] = {
            ...(pendingEvaluationsRef.current[enrollmentId] || { enrollmentId }),
            desirableSubscores: prevStudent.parsedDesirableSubscores || defaultSubscores,
            desirableGrade: prevStudent.evaluation?.desirableGrade ?? 3,
            isOverridden: prevStudent.evaluation?.isOverridden ?? false
          }
        } else if (activeMode === 'READING') {
          pendingEvaluationsRef.current[enrollmentId] = {
            ...(pendingEvaluationsRef.current[enrollmentId] || { enrollmentId }),
            readingSubscores: prevStudent.parsedReadingSubscores || defaultSubscores,
            readingGrade: prevStudent.evaluation?.readingGrade ?? 3,
            isOverridden: prevStudent.evaluation?.isOverridden ?? false
          }
        } else {
          pendingEvaluationsRef.current[enrollmentId] = {
            ...(pendingEvaluationsRef.current[enrollmentId] || { enrollmentId }),
            competencySubscores: prevStudent.parsedCompetencySubscores || defaultSubscores,
            competencyGrade: prevStudent.evaluation?.competencyGrade ?? 3,
            isOverridden: prevStudent.evaluation?.isOverridden ?? false
          }
        }
      })
      setSaveStatus('saving')
      void flushPendingEvaluations()
      toast.success('ย้อนคืนผลการประเมินเดิมเรียบร้อยแล้ว')
    }

    showPasteSummaryToast(updatedCells, clearedCells, skippedHeader, clampedCount, skippedLocked, skippedInactive, skippedInvalid, truncatedRows, truncatedCols, undoSubscores)
  }

  const showPasteSummaryToast = (
    updatedCells: number,
    clearedCells: number,
    skippedHeader: boolean,
    clampedCount: number,
    skippedLocked: number,
    skippedInactive: number,
    skippedInvalid: number,
    truncatedRows: number,
    truncatedCols: number,
    onUndo: () => void
  ) => {
    const details: string[] = []
    if (clearedCells > 0) details.push(`ล้างค่า ${clearedCells}`)
    if (skippedHeader) details.push('ข้ามหัวตาราง 1 แถว')
    if (clampedCount > 0) details.push(`ปรับค่าเกินขอบเขต ${clampedCount}`)
    if (skippedLocked > 0) details.push(`ข้ามช่องล็อก ${skippedLocked}`)
    if (skippedInactive > 0) details.push(`ข้าม นร.ไม่ปกติ ${skippedInactive} แถว`)
    if (skippedInvalid > 0) details.push(`ข้ามค่าไม่ถูกต้อง ${skippedInvalid}`)
    if (truncatedRows > 0 || truncatedCols > 0) details.push('ข้อมูลเกินขนาดตารางถูกตัด')
    if (searchQuery.trim()) details.push('วางลงเฉพาะผลที่ค้นหาอยู่')

    const suffix = details.length > 0 ? ` (${details.join(', ')})` : ''
    if (updatedCells === 0) {
      toast.warning(`ไม่มีช่องที่ถูกอัปเดต${suffix}`)
      return
    }

    toast.success(`วางข้อมูลสำเร็จ ${updatedCells} ช่อง${suffix}`, {
      duration: 8000,
      action: {
        label: 'เลิกทำ (Undo)',
        onClick: onUndo
      }
    })
  }

  const handlersRef = React.useRef({
    handleScoreChange,
    handleSubscoreChange,
    handleAttendanceChange,
    handleGridPaste,
    openOverrideModal
  })
  React.useEffect(() => {
    handlersRef.current = {
      handleScoreChange,
      handleSubscoreChange,
      handleAttendanceChange,
      handleGridPaste,
      openOverrideModal
    }
  })

  // Columns definition based on activeMode
  const columns: ColumnDef<GradebookStudent>[] = React.useMemo(() => {
    const baseCols: ColumnDef<GradebookStudent>[] = [
      {
        accessorKey: 'seatNo',
        header: 'เลขที่',
        cell: (info) => (
          <span className="font-mono text-center block text-xs font-semibold text-muted-foreground">
            {info.getValue() as number}
          </span>
        )
      },
      {
        accessorKey: 'studentCode',
        header: 'รหัส',
        cell: (info) => (
          <span className="font-mono text-xs font-semibold text-foreground text-center block">
            {info.getValue() as string}
          </span>
        )
      },
      {
        id: 'name',
        header: 'ชื่อ - สกุล',
        cell: (info) => {
          const student = info.row.original
          const fullName = `${student.prefix}${student.firstName} ${student.lastName}`
          const isInactive = student.studentStatus && student.studentStatus !== 'ACTIVE'

          return (
            <div className="flex items-center gap-1.5 min-w-0" title={fullName}>
              <span
                className={`font-medium text-xs truncate max-w-[125px] ${
                  isInactive ? 'line-through text-muted-foreground opacity-80' : 'text-foreground'
                }`}
              >
                {fullName}
              </span>
              {student.studentStatus === 'TRANSFERRED' && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800 shadow-2xs">
                  ย้ายห้อง
                </span>
              )}
              {student.studentStatus === 'RESIGNED' && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-red-50 dark:bg-red-950/80 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800 shadow-2xs">
                  ลาออก
                </span>
              )}
              {student.studentStatus === 'SUSPENDED' && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-orange-50 dark:bg-orange-950/80 text-orange-700 dark:text-orange-300 border border-orange-300 dark:border-orange-800 shadow-2xs">
                  พักเรียน
                </span>
              )}
            </div>
          )
        }
      }
    ]

    // Only show roomId column if ALL rooms are selected
    if (selectedRoomTab === 'ALL') {
      baseCols.push({
        accessorKey: 'roomId',
        header: 'ห้อง',
        cell: (info) => (
          <span className="px-1.5 py-0.5 rounded-md font-mono text-[10px] font-bold bg-muted text-muted-foreground whitespace-nowrap block text-center">
            {info.getValue() as string}
          </span>
        )
      })
    }

    // Mode 0: ATTENDANCE (บันทึกเวลาเรียน ก่อนกลางภาค / หลังกลางภาค)
    if (activeMode === 'ATTENDANCE') {
      const maxP1 = course?.attendanceMaxPeriod1 ?? 20
      const maxP2 = course?.attendanceMaxPeriod2 ?? 20
      const maxTotal = maxP1 + maxP2

      baseCols.push(
        {
          id: 'attendance_period1',
          header: () => (
            <div className="flex flex-col items-center justify-center p-0.5 text-center w-full" title={`ก่อนกลางภาค (เต็ม ${maxP1} ชม.)`}>
              <span className="font-bold text-foreground text-[11px] truncate block">
                ก่อนกลางภาค
              </span>
              <span className="text-[9px] text-muted-foreground font-mono leading-none">
                เต็ม {maxP1} ชม.
              </span>
            </div>
          ),
          cell: (info) => {
            const rIdx = info.row.index
            const evalData = info.row.original.evaluation
            const p1 = evalData?.attendanceHoursPeriod1 ?? maxP1
            const isInactive = info.row.original.studentStatus && info.row.original.studentStatus !== 'ACTIVE'
            const isP1Locked = isRoundLocked(1)
            const isCellDisabled = Boolean(isInactive || isP1Locked || !isCurrentRoomEditable)

            return (
              <input
                id={`cell-${rIdx}-0`}
                type="number"
                step="any"
                min="0"
                max={maxP1}
                value={p1}
                disabled={isCellDisabled}
                onChange={(e) =>
                  handlersRef.current.handleAttendanceChange(info.row.original.enrollmentId, 1, e.target.value)
                }
                onPaste={(e) => handlersRef.current.handleGridPaste(e, rIdx, 0)}
                onKeyDown={(e) => handleKeyDown(e, rIdx, 0)}
                onFocus={(e) => e.target.select()}
                title={
                  isInactive
                    ? 'นักเรียนไม่ได้อยู่ในสถานะปกติ'
                    : !isCurrentRoomEditable
                    ? selectedRoomTab === 'ALL'
                      ? 'โหมดภาพรวม (อ่านอย่างเดียว) — เลือกแท็บห้องเรียนเพื่อแก้ไข'
                      : `โหมดอ่านอย่างเดียว (ห้อง ม.${selectedRoomTab} อยู่ในความรับผิดชอบของ ${currentRoomTeacherName || 'ครูท่านอื่น'})`
                    : isP1Locked
                    ? `ก่อนกลางภาค: ${p1}/${maxP1} ชม. (🔒 ล็อก - ส่งตรวจระยะที่ 1 แล้ว)`
                    : `ก่อนกลางภาค: ${p1}/${maxP1} ชม.`
                }
                className={`w-16 mx-auto block text-center py-1 px-1 rounded-lg border font-mono font-bold focus:outline-none focus:ring-2 focus:ring-brand-500 hover:border-brand-500/50 transition-all text-xs ${
                  isCellDisabled
                    ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border/60 text-muted-foreground'
                    : 'bg-background border-border/80 text-foreground'
                }`}
              />
            )
          }
        },
        {
          id: 'attendance_period2',
          header: () => (
            <div className="flex flex-col items-center justify-center p-0.5 text-center w-full" title={`หลังกลางภาค (เต็ม ${maxP2} ชม.)`}>
              <span className="font-bold text-foreground text-[11px] truncate block">
                หลังกลางภาค
              </span>
              <span className="text-[9px] text-muted-foreground font-mono leading-none">
                เต็ม {maxP2} ชม.
              </span>
            </div>
          ),
          cell: (info) => {
            const rIdx = info.row.index
            const evalData = info.row.original.evaluation
            const p2 = evalData?.attendanceHoursPeriod2 ?? maxP2
            const isInactive = info.row.original.studentStatus && info.row.original.studentStatus !== 'ACTIVE'
            const isP2Locked = isRoundLocked(3)
            const isCellDisabled = Boolean(isInactive || isP2Locked || !isCurrentRoomEditable)

            return (
              <input
                id={`cell-${rIdx}-1`}
                type="number"
                step="any"
                min="0"
                max={maxP2}
                value={p2}
                disabled={isCellDisabled}
                onChange={(e) =>
                  handlersRef.current.handleAttendanceChange(info.row.original.enrollmentId, 2, e.target.value)
                }
                onPaste={(e) => handlersRef.current.handleGridPaste(e, rIdx, 1)}
                onKeyDown={(e) => handleKeyDown(e, rIdx, 1)}
                onFocus={(e) => e.target.select()}
                title={
                  isInactive
                    ? 'นักเรียนไม่ได้อยู่ในสถานะปกติ'
                    : !isCurrentRoomEditable
                    ? selectedRoomTab === 'ALL'
                      ? 'โหมดภาพรวม (อ่านอย่างเดียว) — เลือกแท็บห้องเรียนเพื่อแก้ไข'
                      : `โหมดอ่านอย่างเดียว (ห้อง ม.${selectedRoomTab} อยู่ในความรับผิดชอบของ ${currentRoomTeacherName || 'ครูท่านอื่น'})`
                    : isP2Locked
                    ? `หลังกลางภาค: ${p2}/${maxP2} ชม. (🔒 ล็อก - ส่งตรวจระยะที่ 3 แล้ว)`
                    : `หลังกลางภาค: ${p2}/${maxP2} ชม.`
                }
                className={`w-16 mx-auto block text-center py-1 px-1 rounded-lg border font-mono font-bold focus:outline-none focus:ring-2 focus:ring-brand-500 hover:border-brand-500/50 transition-all text-xs ${
                  isCellDisabled
                    ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border/60 text-muted-foreground'
                    : 'bg-background border-border/80 text-foreground'
                }`}
              />
            )
          }
        },
        {
          id: 'attendance_total',
          header: () => (
            <div className="flex flex-col items-center justify-center p-0.5 text-center w-full" title={`รวมเวลาเรียน (เต็ม ${maxTotal} ชม.)`}>
              <span className="font-bold text-foreground text-[11px] truncate block">
                รวมเวลาเรียน
              </span>
              <span className="text-[9px] text-muted-foreground font-mono leading-none">
                เต็ม {maxTotal} ชม.
              </span>
            </div>
          ),
          cell: (info) => {
            const evalData = info.row.original.evaluation
            const p1 = evalData?.attendanceHoursPeriod1 ?? maxP1
            const p2 = evalData?.attendanceHoursPeriod2 ?? maxP2
            const total = Math.round((p1 + p2) * 10) / 10
            return (
              <span className="font-mono font-bold text-xs text-foreground text-center block">
                {total}
              </span>
            )
          }
        },
        {
          id: 'attendance_pct',
          header: 'ร้อยละ (%)',
          cell: (info) => {
            const evalData = info.row.original.evaluation
            const pct = evalData?.attendancePercentage ?? 100
            const isMs = pct < 80
            return (
              <span
                className={`font-mono tabular-nums text-xs text-center block ${
                  isMs ? 'text-red-600 dark:text-red-400 font-extrabold' : 'text-foreground font-bold'
                }`}
              >
                {pct}%
              </span>
            )
          }
        },
        {
          id: 'attendance_status',
          header: 'สถานะเวลาเรียน',
          cell: (info) => {
            const evalData = info.row.original.evaluation
            const pct = evalData?.attendancePercentage ?? 100
            const isMs = pct < 80
            if (isMs) {
              return (
                <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold text-center block bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900 shadow-2xs">
                  มส (&lt; 80%)
                </span>
              )
            }
            return (
              <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold text-center block bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900 shadow-2xs">
                ปกติ (≥ 80%)
              </span>
            )
          }
        }
      )
    }

    // Mode 1: SCORES (Academic Gradebook)
    if (activeMode === 'SCORES') {
      scoreColumns.forEach((col, cIdx) => {
        const isColLocked = isPeriodLocked(col.periodType)

        baseCols.push({
          id: `score_${col.id}`,
          header: () => (
            <div
              className="flex flex-col items-center justify-center p-0.5 text-center w-full"
              title={`${col.name} (เต็ม ${col.maxScore}, น้ำหนัก ${col.weight})${isColLocked ? ' - 🔒 ล็อกคะแนน (ส่งตรวจแล้ว)' : ''}`}
            >
              <div className="flex items-center justify-center gap-0.5 max-w-[64px]">
                <span className="font-bold text-foreground text-[11px] truncate block">
                  {col.name}
                </span>
                {isColLocked && <Lock className="w-2.5 h-2.5 text-amber-500 shrink-0 inline" />}
              </div>
              <span className="text-[9px] text-muted-foreground font-mono leading-none">
                {col.weight}บ.
              </span>
            </div>
          ),
          cell: (info) => {
            const rIdx = info.row.index
            const rawScore = info.row.original.scores[col.id]
            const isAbsent = info.row.original.absentMap[col.id]
            const isInactive = info.row.original.studentStatus && info.row.original.studentStatus !== 'ACTIVE'
            const displayVal = isAbsent ? 'ข' : rawScore !== undefined ? String(rawScore) : ''
            const isBelow60 = isScoreBelowThreshold(rawScore, col.maxScore, col.periodType, isAbsent) && displayVal !== ''

            const isCellDisabled = Boolean(isInactive || isColLocked || !isCurrentRoomEditable)

            return (
              <input
                id={`cell-${rIdx}-${cIdx}`}
                type="text"
                value={displayVal}
                disabled={isCellDisabled}
                onChange={(e) =>
                  handlersRef.current.handleScoreChange(info.row.original.enrollmentId, col.id, e.target.value, col.maxScore)
                }
                onPaste={(e) => handlersRef.current.handleGridPaste(e, rIdx, cIdx)}
                onKeyDown={(e) => handleKeyDown(e, rIdx, cIdx)}
                onFocus={(e) => e.target.select()}
                title={
                  isInactive
                    ? 'นักเรียนไม่ได้อยู่ในสถานะปกติ'
                    : !isCurrentRoomEditable
                    ? selectedRoomTab === 'ALL'
                      ? 'โหมดภาพรวม (อ่านอย่างเดียว) — เลือกแท็บห้องเรียนเพื่อแก้ไข'
                      : `โหมดอ่านอย่างเดียว (ห้อง ม.${selectedRoomTab} อยู่ในความรับผิดชอบของ ${currentRoomTeacherName || 'ครูท่านอื่น'})`
                    : isColLocked
                    ? `คะแนนถูกล็อกแล้ว (ส่งตรวจระยะที่ ${col.periodType === 1 ? 1 : col.periodType === 2 ? 2 : 3} เรียบร้อย)`
                    : isAbsent
                    ? 'ขาดสอบ (ข)'
                    : isBelow60
                    ? `คะแนนต่ำกว่าเกณฑ์ร้อยละ 60 (${rawScore}/${col.maxScore} คะแนน - เกณฑ์ผ่าน ${(col.maxScore * 0.6).toFixed(1)} คะแนน)`
                    : rawScore !== undefined
                    ? `${rawScore}/${col.maxScore} คะแนน`
                    : undefined
                }
                className={`w-12 mx-auto block text-center py-1 px-0.5 rounded-lg border font-mono tabular-nums font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500 hover:border-brand-500/50 transition-all text-xs ${
                  isCellDisabled
                    ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border/60 text-muted-foreground'
                    : isAbsent
                    ? 'text-red-500 font-bold bg-red-50/20 dark:bg-red-950/20 border-red-300 dark:border-red-900'
                    : isBelow60
                    ? 'text-red-600 dark:text-red-400 font-bold bg-red-50/40 dark:bg-red-950/40 border-red-300 dark:border-red-900/60 shadow-2xs'
                    : 'text-foreground bg-background border-border/80 focus:border-brand-500'
                }`}
                placeholder="-"
              />
            )
          }
        })
      })

      // Summary score columns
      baseCols.push(
        {
          id: 'totalScore',
          header: 'รวม',
          cell: (info) => (
            <span className="font-mono tabular-nums font-bold text-xs text-foreground text-center block">
              {info.row.original.evaluation?.totalScore ?? 0}
            </span>
          )
        },
        {
          id: 'grade',
          header: 'เกรด',
          cell: (info) => {
            const evalData = info.row.original.evaluation
            const isMs = evalData?.specialGrade === 'มส' || (evalData?.attendancePercentage ?? 100) < 80
            const isR = evalData?.specialGrade === 'ร'

            if (isMs) return <span className="text-red-600 dark:text-red-400 font-extrabold text-xs block text-center">มส</span>
            if (isR) return <span className="text-amber-600 dark:text-amber-400 font-extrabold text-xs block text-center">ร</span>
            return (
              <span className="text-brand-600 dark:text-brand-400 font-bold text-xs block text-center">
                {evalData?.grade ?? '0'}
              </span>
            )
          }
        },
        {
          id: 'attendance',
          header: 'เวลา',
          cell: (info) => {
            const evalData = info.row.original.evaluation
            const pct = evalData?.attendancePercentage ?? 100
            const isMs = pct < 80
            return (
              <span
                className={`font-mono tabular-nums text-[11px] font-semibold text-center block ${
                  isMs ? 'text-red-600 dark:text-red-400 font-bold' : 'text-foreground'
                }`}
              >
                {pct}%
              </span>
            )
          }
        },
        {
          id: 'actions',
          header: 'แก้',
          cell: (info) => {
            const isFinalLocked = isRoundLocked(3)
            const isActionDisabled = Boolean(isFinalLocked || !isCurrentRoomEditable)
            return (
              <button
                type="button"
                disabled={isActionDisabled}
                onClick={() => handlersRef.current.openOverrideModal(info.row.original)}
                className={`p-1 rounded-lg transition-all mx-auto block ${
                  isActionDisabled
                    ? 'opacity-40 cursor-not-allowed text-muted-foreground'
                    : 'hover:bg-muted text-muted-foreground hover:text-brand-600 cursor-pointer'
                }`}
                title={
                  !isCurrentRoomEditable
                    ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                    : isFinalLocked
                    ? 'ผลการประเมินถูกล็อกแล้ว (ส่งตรวจระยะที่ 3 แล้ว)'
                    : 'ปรับแก้เวลาเรียน / เกรดพิเศษ'
                }
              >
                <Edit2 className="w-3.5 h-3.5 shrink-0" />
              </button>
            )
          }
        }
      )
    }

    // Mode 2: DESIRABLE (คุณลักษณะอันพึงประสงค์ - 8 ข้อ)
    if (activeMode === 'DESIRABLE') {
      const isRound3Locked = isRoundLocked(3)

      DESIRABLE_ITEMS.forEach((itemName, itemIdx) => {
        baseCols.push({
          id: `desirable_${itemIdx}`,
          header: () => (
            <div className="flex flex-col items-center justify-center p-0.5 text-center w-full" title={itemName}>
              <span className="font-bold text-foreground text-[11px]">
                ข้อ {itemIdx + 1}
              </span>
              <span className="text-[9px] text-muted-foreground truncate max-w-[48px] leading-snug">
                {itemName}
              </span>
            </div>
          ),
          cell: (info) => {
            const rIdx = info.row.index
            const items = info.row.original.parsedDesirableSubscores || [3, 3, 3, 3, 3, 3, 3, 3]
            const scoreVal = items[itemIdx] ?? 3
            const isInactive = info.row.original.studentStatus && info.row.original.studentStatus !== 'ACTIVE'

            const isCellDisabled = Boolean(isInactive || isRound3Locked || !isCurrentRoomEditable)

            return (
              <input
                id={`cell-${rIdx}-${itemIdx}`}
                type="number"
                min="0"
                max="3"
                value={scoreVal}
                disabled={isCellDisabled}
                title={
                  isInactive
                    ? 'นักเรียนไม่ได้อยู่ในสถานะปกติ'
                    : !isCurrentRoomEditable
                    ? selectedRoomTab === 'ALL'
                      ? 'โหมดภาพรวม (อ่านอย่างเดียว) — เลือกแท็บห้องเรียนเพื่อแก้ไข'
                      : `โหมดอ่านอย่างเดียว (ห้อง ม.${selectedRoomTab} อยู่ในความรับผิดชอบของ ${currentRoomTeacherName || 'ครูท่านอื่น'})`
                    : isRound3Locked
                    ? `${itemName}: ${getDesirableLabel(scoreVal)} (${scoreVal}) - 🔒 ล็อกแล้ว (ส่งตรวจระยะที่ 3 แล้ว)`
                    : `${itemName}: ${getDesirableLabel(scoreVal)} (${scoreVal})`
                }
                onChange={(e) =>
                  handlersRef.current.handleSubscoreChange(info.row.original.enrollmentId, 'DESIRABLE', itemIdx, e.target.value)
                }
                onPaste={(e) => handlersRef.current.handleGridPaste(e, rIdx, itemIdx)}
                onKeyDown={(e) => handleKeyDown(e, rIdx, itemIdx)}
                onFocus={(e) => e.target.select()}
                className={`w-10 mx-auto block text-center py-1 rounded-lg border font-mono font-bold focus:outline-none focus:ring-2 focus:ring-brand-500 text-xs ${
                  isCellDisabled
                    ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border/60 text-muted-foreground'
                    : scoreVal === 3
                    ? 'bg-background border-border/80 text-brand-600 dark:text-brand-400'
                    : scoreVal === 2
                    ? 'bg-background border-border/80 text-emerald-600 dark:text-emerald-400'
                    : scoreVal === 1
                    ? 'bg-background border-border/80 text-amber-600 dark:text-amber-400'
                    : 'bg-background border-border/80 text-red-500'
                }`}
              />
            )
          }
        })
      })

      baseCols.push({
        id: 'desirableSummary',
        header: 'สรุปผล',
        cell: (info) => {
          const gradeVal = info.row.original.evaluation?.desirableGrade ?? 3
          const label = `${getDesirableLabel(gradeVal)} (${gradeVal})`
          return (
            <span
              className={`px-1.5 py-0.5 rounded-lg text-[11px] font-bold text-center block ${
                gradeVal === 3
                  ? 'bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-800'
                  : gradeVal === 2
                  ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                  : gradeVal === 1
                  ? 'bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
                  : 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800'
              }`}
            >
              {label}
            </span>
          )
        }
      })
    }

    // Mode 3: READING (การอ่าน คิดวิเคราะห์ และเขียน - 5 ข้อ)
    if (activeMode === 'READING') {
      const isRound3Locked = isRoundLocked(3)

      READING_ITEMS.forEach((itemName, itemIdx) => {
        baseCols.push({
          id: `reading_${itemIdx}`,
          header: () => (
            <div className="flex flex-col items-center justify-center p-0.5 text-center w-full" title={itemName}>
              <span className="font-bold text-foreground text-[11px]">
                ข้อ {itemIdx + 1}
              </span>
              <span className="text-[9px] text-muted-foreground truncate max-w-[56px] leading-snug">
                {itemName}
              </span>
            </div>
          ),
          cell: (info) => {
            const rIdx = info.row.index
            const items = info.row.original.parsedReadingSubscores || [3, 3, 3, 3, 3]
            const scoreVal = items[itemIdx] ?? 3
            const isInactive = info.row.original.studentStatus && info.row.original.studentStatus !== 'ACTIVE'
            const isCellDisabled = Boolean(isInactive || isRound3Locked || !isCurrentRoomEditable)

            return (
              <input
                id={`cell-${rIdx}-${itemIdx}`}
                type="number"
                min="0"
                max="3"
                value={scoreVal}
                disabled={isCellDisabled}
                title={
                  isInactive
                    ? 'นักเรียนไม่ได้อยู่ในสถานะปกติ'
                    : !isCurrentRoomEditable
                    ? selectedRoomTab === 'ALL'
                      ? 'โหมดภาพรวม (อ่านอย่างเดียว) — เลือกแท็บห้องเรียนเพื่อแก้ไข'
                      : `โหมดอ่านอย่างเดียว (ห้อง ม.${selectedRoomTab} อยู่ในความรับผิดชอบของ ${currentRoomTeacherName || 'ครูท่านอื่น'})`
                    : isRound3Locked
                    ? `${itemName}: ${getReadingLabel(scoreVal)} (${scoreVal}) - 🔒 ล็อกแล้ว (ส่งตรวจระยะที่ 3 แล้ว)`
                    : `${itemName}: ${getReadingLabel(scoreVal)} (${scoreVal})`
                }
                onChange={(e) =>
                  handlersRef.current.handleSubscoreChange(info.row.original.enrollmentId, 'READING', itemIdx, e.target.value)
                }
                onPaste={(e) => handlersRef.current.handleGridPaste(e, rIdx, itemIdx)}
                onKeyDown={(e) => handleKeyDown(e, rIdx, itemIdx)}
                onFocus={(e) => e.target.select()}
                className={`w-10 mx-auto block text-center py-1 rounded-lg border font-mono font-bold focus:outline-none focus:ring-2 focus:ring-brand-500 text-xs ${
                  isCellDisabled
                    ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border/60 text-muted-foreground'
                    : scoreVal === 3
                    ? 'bg-background border-border/80 text-brand-600 dark:text-brand-400'
                    : scoreVal === 2
                    ? 'bg-background border-border/80 text-emerald-600 dark:text-emerald-400'
                    : scoreVal === 1
                    ? 'bg-background border-border/80 text-amber-600 dark:text-amber-400'
                    : 'bg-background border-border/80 text-red-500'
                }`}
              />
            )
          }
        })
      })

      baseCols.push({
        id: 'readingSummary',
        header: 'สรุปผล',
        cell: (info) => {
          const gradeVal = info.row.original.evaluation?.readingGrade ?? 3
          const label = `${getReadingLabel(gradeVal)} (${gradeVal})`
          return (
            <span
              className={`px-1.5 py-0.5 rounded-lg text-[11px] font-bold text-center block ${
                gradeVal === 3
                  ? 'bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-800'
                  : gradeVal === 2
                  ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                  : gradeVal === 1
                  ? 'bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
                  : 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800'
              }`}
            >
              {label}
            </span>
          )
        }
      })
    }

    // Mode 4: COMPETENCY (สมรรถนะสำคัญของผู้เรียน - 5 ด้าน)
    if (activeMode === 'COMPETENCY') {
      const isRound3Locked = isRoundLocked(3)

      COMPETENCY_ITEMS.forEach((itemName, itemIdx) => {
        baseCols.push({
          id: `competency_${itemIdx}`,
          header: () => (
            <div className="flex flex-col items-center justify-center p-0.5 text-center w-full" title={itemName}>
              <span className="font-bold text-foreground text-[11px]">
                ด้านที่ {itemIdx + 1}
              </span>
              <span className="text-[9px] text-muted-foreground truncate max-w-[56px] leading-snug">
                {itemName}
              </span>
            </div>
          ),
          cell: (info) => {
            const rIdx = info.row.index
            const items = info.row.original.parsedCompetencySubscores || [3, 3, 3, 3, 3]
            const scoreVal = items[itemIdx] ?? 3
            const isInactive = info.row.original.studentStatus && info.row.original.studentStatus !== 'ACTIVE'
            const isCellDisabled = Boolean(isInactive || isRound3Locked || !isCurrentRoomEditable)

            return (
              <input
                id={`cell-${rIdx}-${itemIdx}`}
                type="number"
                min="0"
                max="3"
                value={scoreVal}
                disabled={isCellDisabled}
                title={
                  isInactive
                    ? 'นักเรียนไม่ได้อยู่ในสถานะปกติ'
                    : !isCurrentRoomEditable
                    ? selectedRoomTab === 'ALL'
                      ? 'โหมดภาพรวม (อ่านอย่างเดียว) — เลือกแท็บห้องเรียนเพื่อแก้ไข'
                      : `โหมดอ่านอย่างเดียว (ห้อง ม.${selectedRoomTab} อยู่ในความรับผิดชอบของ ${currentRoomTeacherName || 'ครูท่านอื่น'})`
                    : isRound3Locked
                    ? `${itemName}: ${getCompetencyItemLabel(scoreVal)} (${scoreVal}) - 🔒 ล็อกแล้ว (ส่งตรวจระยะที่ 3 แล้ว)`
                    : `${itemName}: ${getCompetencyItemLabel(scoreVal)} (${scoreVal})`
                }
                onChange={(e) =>
                  handlersRef.current.handleSubscoreChange(info.row.original.enrollmentId, 'COMPETENCY', itemIdx, e.target.value)
                }
                onPaste={(e) => handlersRef.current.handleGridPaste(e, rIdx, itemIdx)}
                onKeyDown={(e) => handleKeyDown(e, rIdx, itemIdx)}
                onFocus={(e) => e.target.select()}
                className={`w-10 mx-auto block text-center py-1 rounded-lg border font-mono font-bold focus:outline-none focus:ring-2 focus:ring-brand-500 text-xs ${
                  isCellDisabled
                    ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border/60 text-muted-foreground'
                    : scoreVal === 3
                    ? 'bg-background border-border/80 text-brand-600 dark:text-brand-400'
                    : scoreVal === 2
                    ? 'bg-background border-border/80 text-emerald-600 dark:text-emerald-400'
                    : scoreVal === 1
                    ? 'bg-background border-border/80 text-amber-600 dark:text-amber-400'
                    : 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800'
                }`}
              />
            )
          }
        })
      })

      baseCols.push({
        id: 'competencySummary',
        header: 'สรุปผล',
        cell: (info) => {
          const gradeVal = info.row.original.evaluation?.competencyGrade ?? 3
          const label = `${getCompetencySummaryLabel(gradeVal)} (${gradeVal})`
          return (
            <span
              className={`px-1.5 py-0.5 rounded-lg text-[11px] font-bold text-center block ${
                gradeVal === 3
                  ? 'bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-800'
                  : gradeVal === 2
                  ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                  : gradeVal === 1
                  ? 'bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
                  : 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800'
              }`}
            >
              {label}
            </span>
          )
        }
      })
    }

    return baseCols
  }, [activeMode, scoreColumns, selectedRoomTab, isCurrentRoomEditable, course?.attendanceMaxPeriod1, course?.attendanceMaxPeriod2, currentRoomTeacherName, isPeriodLocked, isRoundLocked])

  // TanStack Table Instance
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 API
  const table = useReactTable({
    data: filteredStudents,
    columns,
    getCoreRowModel: getCoreRowModel()
  })

  // Calculate Total Weight across all score columns
  const totalWeight = React.useMemo(() => {
    return scoreColumns.reduce((sum, col) => sum + col.weight, 0)
  }, [scoreColumns])

  return (
    <RoleGuard>
      <DashboardShell
      title={course ? course.courseName : t.courses.openGradebook}
      description={
        course
          ? `${getDepartmentLabel(course.department, locale)} • ${course.credits} ${t.courses.credits} (${course.totalHours} ${locale === 'en' ? 'hrs' : 'คาบ'}) • ${formatMsg(t.common.studentsCount, { count: activeStudents.length })}${inactiveStudents.length > 0 ? ` (+${inactiveStudents.length} ${t.gradebook.inactiveStudentBadge})` : ''}`
          : t.gradebook.loadingGradebook
      }
      badge={course ? course.courseCode : 'Gradebook'}
      fullWidth={true}
      actions={
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Auto-save Status Indicator */}
          <div
            className="flex items-center gap-1.5 px-2 py-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border border-border bg-card text-xs font-semibold shrink-0"
            title={
              saveStatus === 'saving'
                ? t.gradebook.savingStatus
                : saveStatus === 'saved'
                ? t.gradebook.savedStatus
                : t.gradebook.unsavedStatus
            }
          >
            {saveStatus === 'saving' && (
              <>
                <Clock className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
                <span className="hidden md:inline text-amber-600 dark:text-amber-400">{t.gradebook.savingStatus}</span>
              </>
            )}
            {saveStatus === 'saved' && (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="hidden md:inline text-emerald-600 dark:text-emerald-400">{t.gradebook.savedStatus}</span>
              </>
            )}
            {saveStatus === 'error' && (
              <>
                <AlertCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                <span className="hidden md:inline text-red-600 dark:text-red-400">{t.gradebook.unsavedStatus}</span>
              </>
            )}
          </div>

          {/* Submit Verification Button */}
          <button
            type="button"
            onClick={() => {
              const unsubmitted = [1, 2, 3].find((r) => {
                const v = course?.verifications?.find((cv) => cv.round === r)
                return !v?.teacherSubmitted || v?.deptHeadStatus === 'REVISE' || v?.academicStatus === 'REVISE'
              })
              setSelectedRoundToSubmit(unsubmitted || 1)
              setIsVerificationModalOpen(true)
            }}
            className="flex items-center gap-1 sm:gap-1.5 px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-brand-500 hover:bg-brand-600 active:scale-98 text-white text-xs font-semibold shadow-xs shadow-brand-500/20 transition-all cursor-pointer shrink-0"
            title={t.gradebook.btnSubmitVerify}
          >
            <Send className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">{t.gradebook.btnSubmitVerify}</span>
            <span className="sm:hidden">{t.gradebook.btnSubmitShort}</span>
          </button>

          {/* Mobile / Tablet Tools Dropdown Menu */}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="lg:hidden relative flex items-center gap-1 px-2.5 py-1.5 sm:py-2 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-semibold transition-all cursor-pointer shrink-0"
                title={t.gradebook.btnTools}
                aria-label={t.gradebook.btnTools}
              >
                <MoreVertical className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 text-brand-600 dark:text-brand-400" />
                <span className="hidden sm:inline">{t.gradebook.btnTools}</span>
                {failingMemoCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0 absolute -top-0.5 -right-0.5 ring-2 ring-card" />
                )}
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                collisionPadding={12}
                className="z-50 w-60 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-border bg-card p-1.5 shadow-xl text-xs"
              >
                <DropdownMenu.Item
                  disabled={isSyncingStudents}
                  onSelect={handleSyncCourseStudents}
                  className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-foreground hover:bg-muted focus:bg-muted focus:outline-none cursor-pointer data-[disabled]:opacity-50 data-[disabled]:cursor-not-allowed"
                >
                  <RefreshCw className={`w-4 h-4 shrink-0 text-brand-600 dark:text-brand-400 ${isSyncingStudents ? 'animate-spin' : ''}`} />
                  <span className="truncate">{t.gradebook.btnSyncStudents}</span>
                </DropdownMenu.Item>

                <DropdownMenu.Item
                  onSelect={() => setIsColumnModalOpen(true)}
                  className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-foreground hover:bg-muted focus:bg-muted focus:outline-none cursor-pointer"
                >
                  <Settings2 className="w-4 h-4 shrink-0 text-brand-600 dark:text-brand-400" />
                  <span className="truncate">{t.gradebook.btnEditColumns}</span>
                </DropdownMenu.Item>

                <DropdownMenu.Item
                  onSelect={handleOpenCourseInfo}
                  className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-foreground hover:bg-muted focus:bg-muted focus:outline-none cursor-pointer"
                >
                  <BookOpen className="w-4 h-4 shrink-0 text-brand-600 dark:text-brand-400" />
                  <span className="truncate">{t.gradebook.btnAttachments}</span>
                </DropdownMenu.Item>

                <DropdownMenu.Separator className="my-1 h-px bg-border" />

                <DropdownMenu.Item asChild>
                  <Link
                    href={`/courses/${courseId}/pp5`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-foreground hover:bg-muted focus:bg-muted focus:outline-none cursor-pointer"
                  >
                    <Printer className="w-4 h-4 shrink-0 text-brand-600 dark:text-brand-400" />
                    <span className="truncate">{t.gradebook.btnPp5}</span>
                  </Link>
                </DropdownMenu.Item>

                <DropdownMenu.Item asChild>
                  <Link
                    href={`/courses/${courseId}/memo`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-foreground hover:bg-muted focus:bg-muted focus:outline-none cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <FileWarning className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                      <span className="truncate">{t.gradebook.btnMemo}</span>
                    </span>
                    {failingMemoCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10px] font-bold shrink-0">
                        {failingMemoCount}
                      </span>
                    )}
                  </Link>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          <Link
            href="/courses"
            className="p-1.5 sm:p-2 rounded-xl border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition-all shrink-0"
            title={t.gradebook.backToCourses}
            aria-label={t.gradebook.backToCourses}
          >
            <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </Link>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Desktop Course Tools Strip */}
        <div className="hidden lg:flex flex-wrap items-center justify-between gap-2 bg-card border border-border/80 rounded-2xl px-3 py-2 shadow-2xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsColumnModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold transition-all cursor-pointer shrink-0"
              title={t.gradebook.btnEditColumns}
            >
              <Settings2 className="w-3.5 h-3.5 shrink-0 text-brand-600 dark:text-brand-400" />
              <span>{t.gradebook.btnEditColumns}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenCourseInfo}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold transition-all cursor-pointer shrink-0"
              title={t.gradebook.btnAttachments}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0 text-brand-600 dark:text-brand-400" />
              <span>{t.gradebook.btnAttachments}</span>
            </button>

            <Link
              href={`/courses/${courseId}/pp5`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold transition-all cursor-pointer shrink-0"
              title={t.gradebook.btnPp5}
            >
              <Printer className="w-3.5 h-3.5 shrink-0 text-brand-600 dark:text-brand-400" />
              <span>{t.gradebook.btnPp5}</span>
            </Link>

            <Link
              href={`/courses/${courseId}/memo`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold transition-all cursor-pointer shrink-0"
              title={t.gradebook.btnMemo}
            >
              <FileWarning className="w-3.5 h-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>{t.gradebook.btnMemo}</span>
              {failingMemoCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10px] font-bold">
                  {failingMemoCount}
                </span>
              )}
            </Link>
          </div>

          <button
            type="button"
            onClick={handleSyncCourseStudents}
            disabled={isSyncingStudents}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold transition-all cursor-pointer shrink-0 disabled:opacity-50"
            title={t.gradebook.btnSyncStudents}
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 text-brand-600 dark:text-brand-400 ${isSyncingStudents ? 'animate-spin' : ''}`} />
            <span>{t.gradebook.btnSyncStudents}</span>
          </button>
        </div>

        {/* 3-Round Verification Status Tracker Bar */}
        {course?.verifications && course.verifications.length > 0 && (
          <div className="bg-card border border-border/80 rounded-2xl p-3 shadow-2xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                  <span>{locale === 'en' ? '3-Phase Verification Status:' : 'สถานะการส่งตรวจ 3 ระยะ:'}</span>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 flex-1 md:max-w-2xl">
                {[1, 2, 3].map((r) => {
                  const ver = course.verifications?.find((v) => v.round === r)
                  const roundTitle = r === 1 ? t.home.phase1Label : r === 2 ? t.home.phase2Label : t.home.phase3Label

                  const isSubmitted = ver?.teacherSubmitted
                  const isDeptApproved = ver?.deptHeadStatus === 'APPROVED'
                  const isDeptRevise = ver?.deptHeadStatus === 'REVISE'
                  const isAcademicApproved = ver?.academicStatus === 'APPROVED'
                  const isAcademicRevise = ver?.academicStatus === 'REVISE'

                  let statusText = t.status.pending
                  let badgeClass = 'bg-muted/70 text-muted-foreground border-border/60'

                  if (isAcademicApproved) {
                    statusText = t.status.approved
                    badgeClass = 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                  } else if (isAcademicRevise || isDeptRevise) {
                    statusText = t.status.revise
                    badgeClass = 'bg-red-50 dark:bg-red-950/70 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800'
                  } else if (isDeptApproved) {
                    statusText = locale === 'en' ? 'Dept. Approved' : 'หัวหน้ากลุ่มสาระฯ รับรอง'
                    badgeClass = 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-800'
                  } else if (ver?.unlockRequested) {
                    statusText = locale === 'en' ? 'Unlock Requested' : 'ขอปลดล็อกแก้ไข (รออนุมัติ)'
                    badgeClass = 'bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800 animate-pulse'
                  } else if (isSubmitted) {
                    statusText = t.status.submitted
                    badgeClass = 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                  }

                  return (
                    <div
                      key={r}
                      className="flex items-center justify-between gap-1.5 px-3 py-1.5 rounded-xl border border-border/60 bg-background/50 text-[11px]"
                    >
                      <span className="font-semibold text-foreground truncate">{roundTitle}</span>
                      <span className={`px-2 py-0.5 rounded-lg font-bold border text-[10px] shrink-0 ${badgeClass}`}>
                        {statusText}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* Unlock Request Alert Banner */}
        {unlockRequestedRounds.length > 0 && (
          <div className="bg-sky-50 dark:bg-sky-950/40 border border-sky-300 dark:border-sky-800/80 rounded-2xl p-4 text-xs space-y-2.5 shadow-2xs">
            <div className="flex items-center gap-2 font-bold text-sky-800 dark:text-sky-300 text-sm">
              <Clock className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" />
              <span>
                กำลังรอการพิจารณาอนุมัติปลดล็อกแก้ไขคะแนน ({unlockRequestedRounds.map((r) => `ระยะที่ ${r.round}`).join(', ')})
              </span>
            </div>
            <div className="space-y-1.5 pl-0 sm:pl-6">
              {unlockRequestedRounds.map((r) => (
                <div key={r.round} className="p-2.5 rounded-xl bg-background/80 border border-sky-200 dark:border-sky-900/60 text-foreground">
                  <div className="font-bold text-sky-900 dark:text-sky-200 mb-1">
                    ระยะที่ {r.round} ({r.round === 1 ? 'ก่อนกลางภาค' : r.round === 2 ? 'กลางภาค' : 'ปลายภาค + SGS'}):
                  </div>
                  {r.unlockReason && (
                    <div className="text-xs text-foreground/90">
                      <span className="font-semibold text-sky-600 dark:text-sky-400">เหตุผลที่ขอปลดล็อก:</span> {r.unlockReason}
                    </div>
                  )}
                  {r.unlockRequestedAt && (
                    <div className="text-[10px] text-muted-foreground pt-1">
                      ยื่นคำขอเมื่อ {new Date(r.unlockRequestedAt).toLocaleString('th-TH')}
                    </div>
                  )}
                </div>
              ))}
              <p className="text-[11px] text-muted-foreground pt-1">
                * คำขอปลดล็อกได้รับการบันทึกและแจ้งเตือนไปยังหัวหน้ากลุ่มสาระฯ และฝ่ายวิชาการแล้ว เมื่อได้รับการอนุมัติ ตารางคะแนนจะเปิดให้แก้ไขได้ทันที
              </p>
            </div>
          </div>
        )}

        {/* Revision Alert Banner (When any round is returned for revision) */}
        {revisionRounds.length > 0 && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/80 rounded-2xl p-4 text-xs space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300 text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>มีรายการส่งกลับให้แก้ไข ({revisionRounds.map((r) => `ระยะที่ ${r.round}`).join(', ')})</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedRoundToSubmit(revisionRounds[0].round)
                  setIsVerificationModalOpen(true)
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs transition-all cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>เปิดหน้าต่างส่งตรวจอีกครั้ง</span>
              </button>
            </div>
            <div className="space-y-1.5 pl-0 sm:pl-6">
              {revisionRounds.map((r) => (
                <div key={r.round} className="p-2.5 rounded-xl bg-background/80 border border-amber-200 dark:border-amber-900/60 text-foreground">
                  <div className="font-bold text-amber-900 dark:text-amber-200 mb-1">
                    ระยะที่ {r.round} ({r.round === 1 ? 'ก่อนกลางภาค' : r.round === 2 ? 'กลางภาค' : 'ปลายภาค + SGS'}):
                  </div>
                  {r.deptHeadComment && (
                    <div className="text-xs text-foreground/90">
                      <span className="font-semibold text-blue-600 dark:text-blue-400">หัวหน้ากลุ่มสาระฯ:</span> {r.deptHeadComment}
                    </div>
                  )}
                  {r.academicComment && (
                    <div className="text-xs text-foreground/90">
                      <span className="font-semibold text-purple-600 dark:text-purple-400">ฝ่ายวิชาการ:</span> {r.academicComment}
                    </div>
                  )}
                </div>
              ))}
              <p className="text-[11px] text-muted-foreground pt-1">
                * ระบบได้ปลดล็อกตารางคะแนนและข้อมูลที่เกี่ยวข้องให้ท่านแก้ไขแล้ว เมื่อแก้ไขเรียบร้อยแล้ว กรุณากดปุ่ม <strong>&quot;ส่งตรวจคะแนน&quot;</strong> เพื่อส่งตรวจใหม่อีกครั้ง
              </p>
            </div>
          </div>
        )}

        {/* Top Assessment Mode Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none border-b border-border bg-card/60 p-1.5 rounded-2xl">
          <button
            type="button"
            onClick={() => setActiveMode('ATTENDANCE')}
            className={`flex items-center gap-2 px-3 py-2 sm:px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeMode === 'ATTENDANCE'
                ? 'bg-brand-500 text-white shadow-xs shadow-brand-500/20'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>{t.gradebook.tabAttendance}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMode('SCORES')}
            className={`flex items-center gap-2 px-3 py-2 sm:px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeMode === 'SCORES'
                ? 'bg-brand-500 text-white shadow-xs shadow-brand-500/20'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span>{t.gradebook.tabScores}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMode('DESIRABLE')}
            className={`flex items-center gap-2 px-3 py-2 sm:px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeMode === 'DESIRABLE'
                ? 'bg-brand-500 text-white shadow-xs shadow-brand-500/20'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            <Award className="w-4 h-4 shrink-0" />
            <span>{t.gradebook.tabCharacteristics}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMode('READING')}
            className={`flex items-center gap-2 px-3 py-2 sm:px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeMode === 'READING'
                ? 'bg-brand-500 text-white shadow-xs shadow-brand-500/20'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            <BookOpen className="w-4 h-4 shrink-0" />
            <span>{t.gradebook.tabReading}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMode('COMPETENCY')}
            className={`flex items-center gap-2 px-3 py-2 sm:px-4 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeMode === 'COMPETENCY'
                ? 'bg-brand-500 text-white shadow-xs shadow-brand-500/20'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            <Compass className="w-4 h-4 shrink-0" />
            <span>{t.gradebook.tabCompetency}</span>
          </button>
        </div>

        {/* Room Dropdown Selection & Controls Bar */}
        <div className="bg-card border border-border p-3 rounded-2xl shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Room Dropdown Select (Prompt requirement 1) */}
          <div className="flex items-center gap-2.5 flex-wrap min-w-0">
            <div className="flex items-center gap-2 w-full sm:w-auto min-w-0">
              <label htmlFor="room-select" className="text-xs font-bold text-muted-foreground whitespace-nowrap shrink-0">
                {t.common.room}:
              </label>
              <div className="relative flex-1 sm:flex-none min-w-0">
                <select
                  id="room-select"
                  value={selectedRoomTab}
                  onChange={(e) => setSelectedRoomTab(e.target.value)}
                  className="appearance-none w-full sm:w-auto max-w-full min-w-0 sm:min-w-44 pl-3 pr-8 py-2 sm:py-1.5 text-xs font-bold rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer shadow-xs truncate"
                >
                  <option value="ALL">★ {t.gradebook.allRoomsTab} ({formatMsg(t.common.studentsCount, { count: activeStudents.length })})</option>
                  {sortRooms(rooms).map((room) => {
                    const countInRoom = roomCountsMap.get(room) ?? 0
                    const isMyRoom = myAssignedRooms.includes(room)
                    const roomTeacher = courseTeachers.find((ct) => parseAssignedRooms(ct.assignedRooms).includes(room))
                    const label = hasMultipleTeachers
                      ? isMyRoom
                        ? `${t.gradebook.roomTabPrefix} ${room} (${locale === 'en' ? 'My Room' : 'ห้องของฉัน'} - ${formatMsg(t.common.studentsCount, { count: countInRoom })})`
                        : `${t.gradebook.roomTabPrefix} ${room} (${roomTeacher?.user?.name || (locale === 'en' ? 'Other' : 'ครูท่านอื่น')} - ${formatMsg(t.common.studentsCount, { count: countInRoom })})`
                      : `${t.gradebook.roomTabPrefix} ${room} (${formatMsg(t.common.studentsCount, { count: countInRoom })})`

                    return (
                      <option key={room} value={room}>
                        {label}
                      </option>
                    )
                  })}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            {/* Quick Actions according to Active Mode */}
            {activeMode === 'ATTENDANCE' && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={!isCurrentRoomEditable}
                  onClick={handleBatchFillAttendance100}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-xs font-semibold transition-all shadow-xs ${
                    !isCurrentRoomEditable
                      ? 'opacity-40 cursor-not-allowed bg-muted/50 text-muted-foreground'
                      : 'bg-card hover:bg-muted text-foreground cursor-pointer'
                  }`}
                  title={
                    !isCurrentRoomEditable
                      ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                      : 'เติมชั่วโมงเต็ม 100% ให้ทุกคนในห้องนี้'
                  }
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>เติมเวลาเรียนเต็ม 100% (ทั้งห้อง)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfigMaxP1(course?.attendanceMaxPeriod1 ?? 20)
                    setConfigMaxP2(course?.attendanceMaxPeriod2 ?? 20)
                    setIsAttendanceConfigOpen(true)
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-50 dark:bg-brand-950 border border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300 text-xs font-semibold hover:bg-brand-100 dark:hover:bg-brand-900 transition-all cursor-pointer shadow-xs"
                  title="กำหนดชั่วโมงเต็มก่อนกลางภาค และหลังกลางภาค"
                >
                  <Settings2 className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>ตั้งค่าชั่วโมงเต็ม ({course?.attendanceMaxPeriod1 ?? 20} + {course?.attendanceMaxPeriod2 ?? 20} ชม.)</span>
                </button>
              </div>
            )}

            {activeMode === 'SCORES' && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleExportToAutoSGS('SCORES_MIDTERM')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer shadow-xs"
                  title="คัดลอกคะแนนช่วงก่อนกลางภาคและกลางภาคครบทุกคนในห้อง สำหรับนำไปกรอกบน SGS ด้วย AutoSGS (F2)"
                >
                  <ClipboardCopy className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>{t.gradebook.btnCopySgsMidterm}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportToAutoSGS('SCORES_FINAL')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer shadow-xs"
                  title={t.gradebook.btnCopySgsFinal}
                >
                  <ClipboardCopy className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>{t.gradebook.btnCopySgsFinal}</span>
                </button>
                <a
                  href={AUTOSGS_WEB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 dark:text-brand-300 px-2.5 py-1.5 rounded-xl bg-brand-50 dark:bg-brand-950 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 transition-all"
                  title={t.gradebook.btnOpenAutoSgsWeb}
                >
                  <span>{t.gradebook.btnOpenAutoSgsWeb}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            {activeMode === 'DESIRABLE' && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={!isCurrentRoomEditable}
                  onClick={handleTriggerAutoCalculate}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all shadow-xs ${
                    !isCurrentRoomEditable
                      ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border text-muted-foreground'
                      : 'bg-brand-50 dark:bg-brand-950 border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300 hover:bg-brand-100 transition-all cursor-pointer'
                  }`}
                  title={
                    !isCurrentRoomEditable
                      ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                      : 'คำนวณอัตโนมัติจากผลการเรียนตามเกณฑ์ Admin'
                  }
                >
                  <Sparkles className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>คำนวณอัตโนมัติจากเกรด</span>
                </button>
                <button
                  type="button"
                  disabled={!isCurrentRoomEditable}
                  onClick={() => handleBatchFillAllThree('DESIRABLE')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-xs font-semibold transition-all shadow-xs ${
                    !isCurrentRoomEditable
                      ? 'opacity-40 cursor-not-allowed bg-muted/50 text-muted-foreground'
                      : 'bg-card hover:bg-muted text-foreground cursor-pointer'
                  }`}
                  title={
                    !isCurrentRoomEditable
                      ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                      : 'เติมระดับ 3 ทั้งห้อง'
                  }
                >
                  <span>เติมระดับ 3 ทั้งห้อง</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportToAutoSGS('DESIRABLE')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
                  title="คัดลอก 8 ช่อง + 4 Tab สำหรับ AutoSGS"
                >
                  <ClipboardCopy className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>{t.gradebook.btnCopySgsTraits}</span>
                </button>
                <a
                  href={AUTOSGS_WEB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 dark:text-brand-300 px-2.5 py-1.5 rounded-xl bg-brand-50 dark:bg-brand-950 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 transition-all"
                  title={t.gradebook.btnOpenAutoSgsWeb}
                >
                  <span>{t.gradebook.btnOpenAutoSgsWeb}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            {activeMode === 'READING' && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={!isCurrentRoomEditable}
                  onClick={handleTriggerAutoCalculate}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all shadow-xs ${
                    !isCurrentRoomEditable
                      ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border text-muted-foreground'
                      : 'bg-brand-50 dark:bg-brand-950 border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300 hover:bg-brand-100 transition-all cursor-pointer'
                  }`}
                  title={
                    !isCurrentRoomEditable
                      ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                      : 'คำนวณอัตโนมัติจากเกรด'
                  }
                >
                  <Sparkles className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>คำนวณอัตโนมัติจากเกรด</span>
                </button>
                <button
                  type="button"
                  disabled={!isCurrentRoomEditable}
                  onClick={() => handleBatchFillAllThree('READING')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-xs font-semibold transition-all shadow-xs ${
                    !isCurrentRoomEditable
                      ? 'opacity-40 cursor-not-allowed bg-muted/50 text-muted-foreground'
                      : 'bg-card hover:bg-muted text-foreground cursor-pointer'
                  }`}
                  title={
                    !isCurrentRoomEditable
                      ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                      : 'เติมระดับ 3 ทั้งห้อง'
                  }
                >
                  <span>เติมระดับ 3 ทั้งห้อง</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportToAutoSGS('READING')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
                  title="คัดลอก 5 ช่อง + 3 Tab สำหรับ AutoSGS"
                >
                  <ClipboardCopy className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>{t.gradebook.btnCopySgsReading}</span>
                </button>
                <a
                  href={AUTOSGS_WEB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 dark:text-brand-300 px-2.5 py-1.5 rounded-xl bg-brand-50 dark:bg-brand-950 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 transition-all"
                  title={t.gradebook.btnOpenAutoSgsWeb}
                >
                  <span>{t.gradebook.btnOpenAutoSgsWeb}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            {activeMode === 'COMPETENCY' && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={!isCurrentRoomEditable}
                  onClick={handleTriggerAutoCalculate}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all shadow-xs ${
                    !isCurrentRoomEditable
                      ? 'opacity-40 cursor-not-allowed bg-muted/50 border-border text-muted-foreground'
                      : 'bg-brand-50 dark:bg-brand-950 border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300 hover:bg-brand-100 transition-all cursor-pointer'
                  }`}
                  title={
                    !isCurrentRoomEditable
                      ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                      : 'คำนวณอัตโนมัติจากเกรด'
                  }
                >
                  <Sparkles className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>คำนวณอัตโนมัติจากเกรด</span>
                </button>
                <button
                  type="button"
                  disabled={!isCurrentRoomEditable}
                  onClick={() => handleBatchFillAllThree('COMPETENCY')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-xs font-semibold transition-all shadow-xs ${
                    !isCurrentRoomEditable
                      ? 'opacity-40 cursor-not-allowed bg-muted/50 text-muted-foreground'
                      : 'bg-card hover:bg-muted text-foreground cursor-pointer'
                  }`}
                  title={
                    !isCurrentRoomEditable
                      ? 'โหมดอ่านอย่างเดียว (ไม่มีสิทธิ์แก้ไขห้องนี้)'
                      : 'เติมระดับ 3 ทั้งห้อง'
                  }
                >
                  <span>เติมระดับ 3 ทั้งห้อง</span>
                </button>
              </div>
            )}
          </div>

          {/* Search Input */}
          <div className="relative w-full lg:w-60 shrink-0">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="ค้นหาชื่อ, รหัส..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-xs rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            />
          </div>
        </div>

        {/* Strict Room Isolation / Read-Only Banner */}
        {!isCurrentRoomEditable && (
          <div className="bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-2xl p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
            <div className="flex items-center gap-2.5 text-sky-800 dark:text-sky-300 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-sky-100 dark:bg-sky-900/60 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              </div>
              <div className="min-w-0">
                <div className="font-bold flex items-center gap-1.5 flex-wrap">
                  <span>
                    {selectedRoomTab === 'ALL'
                      ? '📊 โหมดดูภาพรวมทุกห้องเรียน (โหมดอ่านอย่างเดียว)'
                      : `🔒 ห้อง ม.${selectedRoomTab} อยู่ในความรับผิดชอบของ ${currentRoomTeacherName || 'ครูผู้สอนท่านอื่น'}`}
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-sky-200/60 dark:bg-sky-900 text-sky-800 dark:text-sky-200 font-bold shrink-0">
                    Read-Only
                  </span>
                </div>
                <div className="text-[11px] text-sky-700/80 dark:text-sky-300/80 mt-0.5">
                  {selectedRoomTab === 'ALL'
                    ? 'เพื่อความถูกต้อง ป้องกันการบันทึกทับข้อมูลข้ามห้อง กรุณาเลือกห้องเรียนที่คุณรับผิดชอบจากเมนูด้านบนเพื่อบันทึกคะแนน'
                    : 'คุณสามารถดูคะแนนและผลการประเมินเพื่อเทียบเคียงได้ แต่ไม่สามารถแก้ไขข้อมูลของห้องเรียนนี้ได้'}
                </div>
              </div>
            </div>
            {myAssignedRooms.length > 0 && selectedRoomTab !== myAssignedRooms[0] && (
              <button
                type="button"
                onClick={() => setSelectedRoomTab(myAssignedRooms[0])}
                className="shrink-0 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs transition-all shadow-xs cursor-pointer self-start sm:self-auto"
              >
                ไปยังห้องของฉัน (ม.{myAssignedRooms[0]})
              </button>
            )}
          </div>
        )}

        {/* Hints and Status bar */}
        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground flex-wrap">
          {activeMode === 'SCORES' ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span>
                น้ำหนักคะแนนรวม:{' '}
                <strong className={totalWeight === 100 ? 'text-emerald-600 font-bold' : 'text-amber-600 font-bold'}>
                  {totalWeight} / 100
                </strong>
              </span>
              {totalWeight !== 100 && (
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  (ควรมีผลรวมน้ำหนัก 100 คะแนน)
                </span>
              )}
              <span className="text-muted-foreground/60 hidden sm:inline">•</span>
              <span className="flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                <span className="w-2 h-2 rounded-full bg-red-500 inline-block" />
                <span>ตัวเลขสีแดง: คะแนนไม่ถึงร้อยละ 60 ของคะแนนเต็ม (ก่อนกลาง/กลาง/หลังกลางภาค)</span>
              </span>
            </div>
          ) : activeMode === 'COMPETENCY' ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span>
                ระดับคะแนนแต่ละสมรรถนะ: <strong>3: ดีมาก, 2: ดี, 1: ปรับปรุง</strong>
              </span>
              <span className="text-muted-foreground/60 hidden sm:inline">•</span>
              <span>
                สรุปภาพรวม: <strong>3: ดีเยี่ยม, 2: ดี, 1: พอใช้, 0: ปรับปรุง</strong>
              </span>
            </div>
          ) : activeMode === 'DESIRABLE' ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span>
                ระดับคะแนน: <strong>3: ดีเยี่ยม, 2: ดี, 1: ผ่าน, 0: ไม่ผ่าน</strong>
              </span>
              <span className="text-muted-foreground/60 hidden sm:inline">•</span>
              <span className="text-brand-600 dark:text-brand-400 font-medium">
                (ข้อ 1, 2, 8 คงไว้ที่ระดับ 3 ดีเยี่ยม ทุกผลการเรียน)
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span>
                ระดับคะแนน: <strong>3: ดีเยี่ยม, 2: ดี, 1: ผ่าน, 0: ไม่ผ่าน</strong>
              </span>
            </div>
          )}

          <div className="hidden md:flex items-center gap-1.5 text-[10px] bg-muted/50 px-2.5 py-1 rounded-lg">
            <span>
              ⌨️ กด <kbd className="font-mono bg-card px-1 py-0.5 rounded border border-border">Enter</kbd> หรือ{' '}
              <kbd className="font-mono bg-card px-1 py-0.5 rounded border border-border">↓</kbd> เลื่อนลง,{' '}
              <kbd className="font-mono bg-card px-1 py-0.5 rounded border border-border">Tab</kbd> เลื่อนขวา • วางจาก Excel กด{' '}
              <kbd className="font-mono bg-card px-1 py-0.5 rounded border border-border">Ctrl+V</kbd>
              {activeMode === 'SCORES' && ' • ขาดสอบพิมพ์ ข'}
            </span>
          </div>
        </div>

        {/* TanStack Table Grid */}
        <div className="bg-card border border-border rounded-2xl shadow-xs overflow-hidden">
          <div className="overflow-x-auto max-h-[70vh]">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-muted/60 text-foreground sticky top-0 z-20 backdrop-blur-md shadow-xs border-b border-border text-[11px]">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const isSeat = header.id === 'seatNo'
                      const isCode = header.id === 'studentCode'
                      const isName = header.id === 'name'
                      const isRoom = header.id === 'roomId'
                      const isTotal = header.id === 'totalScore'
                      const isGrade = header.id === 'grade'
                      const isAtt = header.id === 'attendance'
                      const isAction = header.id === 'actions'
                      const isScoreCol = header.id.startsWith('score_')
                      const is3DCol =
                        header.id.startsWith('desirable_') ||
                        header.id.startsWith('reading_') ||
                        header.id.startsWith('competency_')
                      const isSummaryCol = header.id.endsWith('Summary')

                      let widthClass = ''
                      if (isSeat) widthClass = 'w-10 text-center'
                      else if (isCode) widthClass = 'w-16 text-center'
                      else if (isName) widthClass = 'w-36 text-left'
                      else if (isRoom) widthClass = 'w-12 text-center'
                      else if (isScoreCol) widthClass = 'w-14 min-w-[52px] max-w-[64px] text-center'
                      else if (is3DCol) widthClass = 'w-12 min-w-[48px] max-w-[56px] text-center'
                      else if (isTotal) widthClass = 'w-12 text-center'
                      else if (isGrade) widthClass = 'w-10 text-center'
                      else if (isAtt) widthClass = 'w-12 text-center'
                      else if (isAction) widthClass = 'w-9 text-center'
                      else if (isSummaryCol) widthClass = 'w-24 text-center'
                      else widthClass = 'text-center'

                      return (
                        <th
                          key={header.id}
                          className={`p-1.5 font-bold border-r border-border/60 select-none whitespace-nowrap ${widthClass}`}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </th>
                      )
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-border/60">
                {isLoading ? (
                  <tr>
                    <td colSpan={columns.length} className="text-center py-16 text-muted-foreground">
                      <Clock className="w-6 h-6 mx-auto mb-2 animate-spin text-brand-500" />
                      {t.gradebook.loadingGradebook}
                    </td>
                  </tr>
                ) : filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="text-center py-16 text-muted-foreground">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  table.getRowModel().rows.map((row) => {
                    const isInactive = row.original.studentStatus && row.original.studentStatus !== 'ACTIVE'
                    return (
                      <tr
                        key={row.id}
                        className={`transition-colors ${
                          isInactive
                            ? 'bg-muted/30 opacity-75 hover:bg-muted/50'
                            : 'hover:bg-muted/30'
                        }`}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <td key={cell.id} className="p-1 border-r border-border/40">
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Collapsible Read-Only Drawer for Transferred / Resigned / Suspended Students */}
        {filteredInactiveStudents.length > 0 && (
          <div className="bg-card border border-border rounded-2xl shadow-xs overflow-hidden">
            <button
              type="button"
              onClick={() => setShowInactiveDrawer((prev) => !prev)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-muted/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 shrink-0">
                  นักเรียนย้ายออก / พ้นสภาพ ({filteredInactiveStudents.length} คน)
                </span>
                <span className="text-xs text-muted-foreground truncate">
                  ซ่อนจากตารางกรอกคะแนน, ปพ.5 และ AutoSGS โดยอัตโนมัติ (คลิกเพื่อดูประวัติคะแนนเดิม)
                </span>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-muted-foreground shrink-0 transition-transform ${
                  showInactiveDrawer ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showInactiveDrawer && (
              <div className="border-t border-border overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-muted/30 text-muted-foreground text-[11px] border-b border-border">
                    <tr>
                      <th className="px-3 py-2 font-semibold w-16 text-center">ห้อง</th>
                      <th className="px-3 py-2 font-semibold w-24">รหัสนักเรียน</th>
                      <th className="px-3 py-2 font-semibold">ชื่อ - นามสกุล</th>
                      <th className="px-3 py-2 font-semibold w-32 text-center">สถานะ</th>
                      <th className="px-3 py-2 font-semibold w-24 text-center">คะแนนเดิม</th>
                      <th className="px-3 py-2 font-semibold w-20 text-center">เกรดเดิม</th>
                      <th className="px-3 py-2 font-semibold w-24 text-center">เวลาเรียน</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredInactiveStudents.map((s) => {
                      const statusKey = s.status && s.status !== 'ENROLLED' ? s.status : s.studentStatus
                      const statusLabel = getInactiveStatusLabel(statusKey)
                      return (
                        <tr key={s.enrollmentId} className="bg-muted/15 text-muted-foreground">
                          <td className="px-3 py-2 text-center font-mono">ม.{s.roomId}</td>
                          <td className="px-3 py-2 font-mono">{s.studentCode}</td>
                          <td className="px-3 py-2 line-through">
                            {s.prefix}{s.firstName} {s.lastName}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                              {statusLabel}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center font-mono">
                            {(s.evaluation?.totalScore ?? 0).toFixed(1)}
                          </td>
                          <td className="px-3 py-2 text-center font-mono font-bold">
                            {s.evaluation?.specialGrade || s.evaluation?.grade || '-'}
                          </td>
                          <td className="px-3 py-2 text-center font-mono">
                            {(s.evaluation?.attendancePercentage ?? 0).toFixed(0)}%
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Column Management Modal (Prompt requirement 2: Redesigned 4-Period Cards Layout) */}
      {isColumnModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-card border border-border w-full max-w-4xl rounded-2xl p-5 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-brand-100 dark:bg-brand-950/80 flex items-center justify-center text-brand-600 dark:text-brand-400">
                  <Settings2 className="w-4 h-4 shrink-0" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-foreground leading-tight">
                    จัดการโครงสร้างช่องคะแนน (Score Structure)
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    กำหนดและปรับแต่งช่องคะแนนแยกตาม 4 ช่วงเวลาการวัดผล
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  handleCancelAddEdit()
                  setIsColumnModalOpen(false)
                }}
                className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-all cursor-pointer"
              >
                <X className="w-5 h-5 shrink-0" />
              </button>
            </div>

            {/* Total Weight Status & Quick Reset Bar */}
            <div className="bg-muted/30 border border-border rounded-xl p-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`px-3 py-1.5 rounded-xl border font-mono font-extrabold text-sm flex items-center gap-1.5 ${
                    totalWeight === 100
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                      : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                  }`}
                >
                  {totalWeight === 100 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>น้ำหนักรวม: {totalWeight} / 100</span>
                </div>
                <div className="text-xs text-muted-foreground hidden md:block">
                  {totalWeight === 100 ? (
                    <span className="text-emerald-600 font-semibold">สัดส่วนครบ 100 คะแนนเรียบร้อย</span>
                  ) : (
                    <span>ควรมีผลรวมน้ำหนักครบ 100 คะแนน (ก่อน 30 + กลาง 20 + หลัง 30 + ปลาย 20)</span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetColumnsToDefault}
                disabled={isSavingColumn || isRoundLocked(1) || isRoundLocked(2) || isRoundLocked(3)}
                title={
                  isRoundLocked(1) || isRoundLocked(2) || isRoundLocked(3)
                    ? 'ไม่สามารถรีเซ็ตได้เนื่องจากมีระยะที่ส่งตรวจแล้วและถูกล็อก'
                    : undefined
                }
                className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50/50 dark:bg-brand-950/30 hover:bg-brand-100 dark:hover:bg-brand-900/40 text-xs font-bold text-brand-700 dark:text-brand-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>รีเซ็ตเป็นค่าเริ่มต้น (10+10+10 / 20 / 10+10+10 / 20)</span>
              </button>
            </div>

            {/* 4-Period Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[
                {
                  type: 1,
                  title: 'ก่อนกลางภาค',
                  targetWeight: 30,
                  badgeBg: 'bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-800'
                },
                {
                  type: 2,
                  title: 'กลางภาค',
                  targetWeight: 20,
                  badgeBg: 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                },
                {
                  type: 3,
                  title: 'หลังกลางภาค',
                  targetWeight: 30,
                  badgeBg: 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                },
                {
                  type: 4,
                  title: 'ปลายภาค',
                  targetWeight: 20,
                  badgeBg: 'bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
                }
              ].map((period) => {
                const periodCols = scoreColumns.filter((c) => c.periodType === period.type)
                const periodWeightSum = periodCols.reduce((sum, c) => sum + (c.weight || 0), 0)
                const isWeightMatch = periodWeightSum === period.targetWeight
                const isAddingHere = addingToPeriod === period.type
                const isThisPeriodLocked = isPeriodLocked(period.type)

                return (
                  <div
                    key={period.type}
                    className="bg-card border border-border rounded-xl p-3 flex flex-col justify-between shadow-2xs space-y-2.5"
                  >
                    <div>
                      {/* Period Card Header */}
                      <div className="flex items-center justify-between pb-2 border-b border-border/70">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] border ${period.badgeBg}`}>
                            ช่วงที่ {period.type}
                          </span>
                          <h4 className="font-bold text-xs text-foreground truncate">
                            {period.title}
                          </h4>
                          {isThisPeriodLocked && (
                            <span className="font-bold text-[10px] text-amber-600 dark:text-amber-400 flex items-center gap-0.5 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-800">
                              <Lock className="w-2.5 h-2.5" /> ล็อกแล้ว
                            </span>
                          )}
                        </div>

                        <span
                          className={`font-mono font-bold text-[11px] px-2 py-0.5 rounded-md border ${
                            isWeightMatch
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                          }`}
                          title={`เป้าหมาย ${period.targetWeight} คะแนน`}
                        >
                          {periodWeightSum} / {period.targetWeight}
                        </span>
                      </div>

                      {/* Columns in this period */}
                      <div className="mt-2 space-y-1.5 min-h-[50px]">
                        {periodCols.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground/60 italic py-2 text-center">
                            ยังไม่มีช่องคะแนนในส่วนนี้
                          </p>
                        ) : (
                          periodCols.map((col) => {
                            const isBeingEdited = isEditingColumn && columnIdToEdit === col.id
                            if (isBeingEdited) return null

                            return (
                              <div
                                key={col.id}
                                className="p-2 rounded-lg bg-muted/40 hover:bg-muted/70 border border-border/60 flex items-center justify-between gap-2 transition-colors text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <span className="font-semibold text-foreground truncate block">
                                    {col.name}
                                  </span>
                                  <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono mt-0.5">
                                    <span>เต็ม {col.maxScore}</span>
                                    <span>•</span>
                                    <span className="font-bold text-brand-600 dark:text-brand-400">
                                      น้ำหนัก {col.weight}
                                    </span>
                                  </div>
                                </div>

                                {!isThisPeriodLocked && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleStartEditColumn(col)}
                                      className="p-1 rounded-lg hover:bg-card text-muted-foreground hover:text-brand-600 border border-transparent hover:border-border transition-all cursor-pointer"
                                      title="แก้ไขช่องนี้"
                                    >
                                      <Edit2 className="w-3.5 h-3.5 shrink-0" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteColumn(col.id, col.name)}
                                      className="p-1 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-muted-foreground hover:text-red-600 border border-transparent hover:border-red-200 dark:hover:border-red-900 transition-all cursor-pointer"
                                      title="ลบช่องนี้"
                                    >
                                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>

                    {/* Inline Form or Add Button */}
                    <div className="pt-2 border-t border-border/70">
                      {isThisPeriodLocked ? (
                        <div className="py-2 text-center text-[11px] text-muted-foreground flex items-center justify-center gap-1.5 bg-muted/30 rounded-lg">
                          <Lock className="w-3 h-3 text-amber-500" />
                          <span>ระยะนี้ส่งตรวจแล้ว ถูกล็อกโครงสร้างคะแนน</span>
                        </div>
                      ) : isAddingHere ? (
                        <form onSubmit={handleSaveColumn} className="bg-muted/60 p-2.5 rounded-xl border border-brand-500/30 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-brand-600 dark:text-brand-400 flex items-center gap-1">
                              {isEditingColumn ? <Edit2 className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                              <span>{isEditingColumn ? 'แก้ไขช่องคะแนน' : 'เพิ่มช่องคะแนนใหม่'}</span>
                            </span>
                            <button
                              type="button"
                              onClick={handleCancelAddEdit}
                              className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="space-y-1.5 text-xs">
                            <div>
                              <input
                                type="text"
                                value={colName}
                                onChange={(e) => setColName(e.target.value)}
                                placeholder="ชื่อช่อง เช่น ใบงานที่ 1, สอบย่อย"
                                className="w-full px-2.5 py-1 text-xs rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
                                autoFocus
                                required
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="text-[10px] text-muted-foreground font-medium block mb-0.5">
                                  คะแนนเต็ม
                                </label>
                                <input
                                  type="number"
                                  step="0.5"
                                  min="1"
                                  value={colMaxScore}
                                  onChange={(e) => setColMaxScore(parseFloat(e.target.value) || 10)}
                                  className="w-full px-2 py-1 text-xs rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
                                  required
                                />
                              </div>
                              <div>
                                <label className="text-[10px] text-muted-foreground font-medium block mb-0.5">
                                  น้ำหนักคะแนน
                                </label>
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  value={colWeight}
                                  onChange={(e) => setColWeight(parseFloat(e.target.value) || 10)}
                                  className="w-full px-2 py-1 text-xs rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
                                  required
                                />
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={handleCancelAddEdit}
                              className="px-2.5 py-1 rounded-lg border border-border hover:bg-muted text-[11px] font-semibold text-foreground transition-all cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                            <button
                              type="submit"
                              disabled={isSavingColumn}
                              className="px-3 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-[11px] font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50"
                            >
                              {isSavingColumn ? 'กำลังบันทึก...' : isEditingColumn ? 'บันทึกแก้ไข' : 'เพิ่มช่อง'}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStartAddColumn(period.type)}
                          className="w-full py-1.5 px-2 rounded-lg border border-dashed border-border hover:border-brand-500/50 hover:bg-brand-50/30 dark:hover:bg-brand-950/20 text-muted-foreground hover:text-brand-600 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span>เพิ่มช่องในส่วนนี้</span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Modal Bottom Actions */}
            <div className="flex items-center justify-end pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => {
                  handleCancelAddEdit()
                  setIsColumnModalOpen(false)
                }}
                className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold shadow-xs transition-all cursor-pointer"
              >
                เสร็จสิ้น / ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Student Override Modal */}
      {isOverrideModalOpen && selectedStudentForOverride && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card border border-border w-full max-w-lg rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <Edit2 className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                <h3 className="font-bold text-sm text-foreground">
                  ปรับแก้ผลการเรียน:{' '}
                  {selectedStudentForOverride.prefix}
                  {selectedStudentForOverride.firstName} {selectedStudentForOverride.lastName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsOverrideModalOpen(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground transition-all cursor-pointer"
              >
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <form onSubmit={handleSaveOverride} className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-foreground">เวลาเรียน (%):</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={overrideAttendance}
                  onChange={(e) => setOverrideAttendance(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                />
                <p className="text-[10px] text-muted-foreground">
                  * หากเวลาเรียนต่ำกว่า 80% ระบบจะติด &quot;มส&quot; อัตโนมัติ
                </p>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-foreground">ผลการเรียนพิเศษ:</label>
                <select
                  value={overrideSpecialGrade}
                  onChange={(e) => setOverrideSpecialGrade(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer"
                >
                  <option value="">- ไม่มี (ตามคะแนนสอบ) -</option>
                  <option value="มส">มส (เวลาเรียนไม่ถึง 80%)</option>
                  <option value="ร">ร (รอการตัดสินผล)</option>
                  <option value="ผ">ผ (ผ่าน)</option>
                  <option value="มผ">มผ (ไม่ผ่าน)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <div className="space-y-1">
                  <label className="font-semibold text-foreground">คุณลักษณะฯ:</label>
                  <select
                    value={overrideDesirable}
                    onChange={(e) => setOverrideDesirable(parseInt(e.target.value, 10))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer"
                  >
                    <option value={3}>3 - ดีเยี่ยม</option>
                    <option value={2}>2 - ดี</option>
                    <option value={1}>1 - ผ่าน</option>
                    <option value={0}>0 - ไม่ผ่าน</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-foreground">การอ่าน คิดวิเคราะห์ฯ:</label>
                  <select
                    value={overrideReading}
                    onChange={(e) => setOverrideReading(parseInt(e.target.value, 10))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer"
                  >
                    <option value={3}>3 - ดีเยี่ยม</option>
                    <option value={2}>2 - ดี</option>
                    <option value={1}>1 - ผ่าน</option>
                    <option value={0}>0 - ไม่ผ่าน</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-foreground">สมรรถนะ (ภาพรวม):</label>
                  <select
                    value={overrideCompetency}
                    onChange={(e) => setOverrideCompetency(parseInt(e.target.value, 10))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer"
                  >
                    <option value={3}>3 - ดีเยี่ยม</option>
                    <option value={2}>2 - ดี</option>
                    <option value={1}>1 - พอใช้</option>
                    <option value={0}>0 - ปรับปรุง</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-foreground">เหตุผลการปรับแก้:</label>
                <input
                  type="text"
                  placeholder="เช่น ป่วยลากิจ, ซ่อมเสริมเรียบร้อย"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsOverrideModalOpen(false)}
                  className="px-3 py-1.5 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSavingOverride}
                  className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 active:scale-98 text-white text-xs font-bold shadow-xs shadow-brand-500/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingOverride ? 'กำลังบันทึก...' : 'บันทึกการปรับแก้'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attendance Config Modal */}
      {isAttendanceConfigOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card border border-border w-full max-w-md rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                <div>
                  <h3 className="font-bold text-sm text-foreground">
                    ตั้งค่าเวลาเรียนเต็ม (ก่อน / หลังกลางภาค)
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    วิชา {course?.courseCode} ({course?.totalHours} คาบ/ชั่วโมง)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAttendanceConfigOpen(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAttendanceConfig} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-foreground">
                    ก่อนกลางภาค (ชั่วโมงเต็ม):
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    value={configMaxP1}
                    onChange={(e) => setConfigMaxP1(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 rounded-xl bg-background border border-border font-mono font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-foreground">
                    หลังกลางภาค (ชั่วโมงเต็ม):
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    value={configMaxP2}
                    onChange={(e) => setConfigMaxP2(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 rounded-xl bg-background border border-border font-mono font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    required
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-muted/60 border border-border space-y-1">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">รวมเวลาเรียนเต็มทั้งหมด:</span>
                  <span className="font-mono font-bold text-foreground">
                    {(configMaxP1 + configMaxP2).toFixed(1)} ชั่วโมง
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">เกณฑ์เวลาเรียนขั้นต่ำ 80% (มส):</span>
                  <span className="font-mono font-bold text-red-600 dark:text-red-400">
                    {((configMaxP1 + configMaxP2) * 0.8).toFixed(1)} ชั่วโมง
                  </span>
                </div>
                <p className="text-[10px] text-muted-foreground pt-1">
                  * หากนักเรียนมีเวลาเรียนรวมต่ำกว่า 80% ระบบจะตัดเกรดติด &quot;มส&quot; อัตโนมัติ
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsAttendanceConfigOpen(false)}
                  className="px-3 py-1.5 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSavingAttendanceConfig}
                  className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 active:scale-98 text-white text-xs font-bold shadow-xs shadow-brand-500/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingAttendanceConfig ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3-Round Verification Submission Modal */}
      {isVerificationModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-card border border-border w-full max-w-2xl rounded-2xl p-5 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-brand-100 dark:bg-brand-950/80 flex items-center justify-center text-brand-600 dark:text-brand-400">
                  <Send className="w-4 h-4 shrink-0" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-foreground leading-tight">
                    {t.gradebook.verifyModalTitle}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {course?.courseCode} {course?.courseName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsVerificationModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-all cursor-pointer"
              >
                <X className="w-5 h-5 shrink-0" />
              </button>
            </div>

            {/* Round Selection Cards */}
            <div className="space-y-2">
              <label className="font-bold text-xs text-foreground block">
                {t.gradebook.verifySelectPhase}:
              </label>
              <div className="grid grid-cols-1 gap-2.5">
                {[
                  {
                    round: 1,
                    title: 'ระยะที่ 1: ก่อนกลางภาค',
                    desc: 'คะแนนเก็บช่วงก่อนกลางภาค (Period 1) และเวลาเรียนช่วงที่ 1'
                  },
                  {
                    round: 2,
                    title: 'ระยะที่ 2: กลางภาค',
                    desc: 'คะแนนสอบกลางภาค (Period 2)'
                  },
                  {
                    round: 3,
                    title: 'ระยะที่ 3: ปลายภาค + SGS',
                    desc: 'คะแนนหลังกลางภาค (Period 3), ปลายภาค (Period 4), เวลาเรียนทั้งหมด และผลการประเมิน 3 ด้าน'
                  }
                ].map((item) => {
                  const ver = course?.verifications?.find((v) => v.round === item.round)
                  const ms = termMilestones.find((m) => m.round === item.round)
                  const isSelected = selectedRoundToSubmit === item.round

                  const isSubmitted = ver?.teacherSubmitted
                  const isDeptApproved = ver?.deptHeadStatus === 'APPROVED'
                  const isDeptRevise = ver?.deptHeadStatus === 'REVISE'
                  const isAcademicApproved = ver?.academicStatus === 'APPROVED'
                  const isAcademicRevise = ver?.academicStatus === 'REVISE'

                  let statusBadge = (
                    <span className="px-2 py-0.5 rounded-md font-bold text-[10px] bg-muted text-muted-foreground border border-border">
                      ยังไม่ส่งตรวจ
                    </span>
                  )
                  if (isAcademicApproved) {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-md font-bold text-[10px] bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                        วิชาการอนุมัติแล้ว
                      </span>
                    )
                  } else if (isDeptRevise || isAcademicRevise) {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-md font-bold text-[10px] bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800">
                        ส่งกลับแก้ไข
                      </span>
                    )
                  } else if (isDeptApproved) {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-md font-bold text-[10px] bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-800">
                        หัวหน้ากลุ่มสาระฯ รับรองแล้ว
                      </span>
                    )
                  } else if (ver?.unlockRequested) {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-md font-bold text-[10px] bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border border-sky-300 dark:border-sky-800 animate-pulse">
                        ขอปลดล็อกแก้ไขแล้ว (รออนุมัติ)
                      </span>
                    )
                  } else if (isSubmitted) {
                    statusBadge = (
                      <span className="px-2 py-0.5 rounded-md font-bold text-[10px] bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                        ส่งตรวจแล้ว (รอตรวจ)
                      </span>
                    )
                  }

                  return (
                    <div
                      key={item.round}
                      onClick={() => setSelectedRoundToSubmit(item.round)}
                      className={`p-3.5 rounded-xl border text-xs cursor-pointer transition-all ${
                        isSelected
                          ? 'border-brand-500 bg-brand-50/30 dark:bg-brand-950/20 ring-2 ring-brand-500/20'
                          : 'border-border bg-card hover:bg-muted/30'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-foreground text-sm">{item.title}</span>
                            {statusBadge}
                          </div>
                          <p className="text-muted-foreground text-[11px] leading-relaxed">{item.desc}</p>
                          {ms?.teacherDeadline && (
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground pt-0.5">
                              <Calendar className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                              <span>เดดไลน์ครูผู้สอน: {new Date(ms.teacherDeadline).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
                            </div>
                          )}
                        </div>
                        <input
                          type="radio"
                          name="roundSelector"
                          checked={isSelected}
                          onChange={() => setSelectedRoundToSubmit(item.round)}
                          className="mt-1 text-brand-600 focus:ring-brand-500 cursor-pointer"
                        />
                      </div>

                      {/* Unlock Request Note if any */}
                      {ver?.unlockRequested && (
                        <div className="mt-2.5 pt-2 border-t border-sky-200 dark:border-sky-800/60 text-[11px] space-y-1 bg-sky-500/10 p-2 rounded-lg">
                          <span className="font-semibold text-sky-700 dark:text-sky-300">
                            ยื่นคำขอปลดล็อกแก้ไขแล้ว:
                          </span>{' '}
                          &quot;{ver.unlockReason}&quot;
                        </div>
                      )}

                      {/* Revision Comments if any */}
                      {(ver?.deptHeadComment || ver?.academicComment) && (
                        <div className="mt-2.5 pt-2 border-t border-border/60 text-[11px] space-y-1 bg-amber-500/10 p-2 rounded-lg">
                          {ver.deptHeadComment && (
                            <div>
                              <span className="font-semibold text-blue-600 dark:text-blue-400">หมายเหตุหัวหน้ากลุ่มสาระฯ:</span>{' '}
                              {ver.deptHeadComment}
                            </div>
                          )}
                          {ver.academicComment && (
                            <div>
                              <span className="font-semibold text-purple-600 dark:text-purple-400">หมายเหตุฝ่ายวิชาการ:</span>{' '}
                              {ver.academicComment}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Warning Box */}
            <div className="p-3 rounded-xl bg-muted/40 border border-border text-[11px] space-y-1.5 text-muted-foreground">
              <div className="flex items-center gap-1.5 font-bold text-foreground">
                <Info className="w-4 h-4 text-brand-500 shrink-0" />
                <span>ข้อกำหนดและผลของการส่งตรวจ:</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                <li>เมื่อยืนยันส่งตรวจแล้ว ตารางคะแนนและข้อมูลในระยะนี้จะถูก <strong>ล็อกเป็น Read-Only ทันที</strong></li>
                <li>หัวหน้ากลุ่มสาระฯ และฝ่ายวิชาการจะได้รับข้อมูลเพื่อตรวจสอบความถูกต้อง</li>
                <li>หากมีข้อผิดพลาด หรือนักเรียนส่งงานย้อนหลัง/แก้ตัว สามารถกดปุ่ม <strong>&quot;ขอปลดล็อกแก้ไขคะแนน&quot;</strong> เพื่อให้หัวหน้ากลุ่มสาระฯ หรือวิชาการพิจารณาปลดล็อก</li>
              </ul>
            </div>

            {/* Footer Buttons */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setIsVerificationModalOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
              >
                {t.common.cancel}
              </button>
              {(() => {
                const currentVer = course?.verifications?.find((v) => v.round === selectedRoundToSubmit)
                const isAcademicApproved = currentVer?.academicStatus === 'APPROVED'
                const isSubmittedPending = currentVer?.teacherSubmitted && currentVer?.deptHeadStatus !== 'REVISE' && currentVer?.academicStatus !== 'REVISE'

                if (isAcademicApproved || isSubmittedPending) {
                  if (currentVer?.unlockRequested) {
                    return (
                      <span className="px-4 py-2 rounded-xl bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border border-sky-300 dark:border-sky-800 text-xs font-bold animate-pulse">
                        ⏳ ยื่นคำขอปลดล็อกแล้ว (รออนุมัติ)
                      </span>
                    )
                  }

                  return (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className="px-3 py-2 rounded-xl bg-muted text-muted-foreground border border-border text-xs font-semibold">
                        {isAcademicApproved ? 'วิชาการอนุมัติแล้ว' : 'ส่งตรวจแล้ว (รอตรวจรับรอง)'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setUnlockRoundToRequest(selectedRoundToSubmit)
                          setUnlockReasonInput('')
                          setIsUnlockModalOpen(true)
                        }}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-98 text-white text-xs font-bold shadow-xs shadow-amber-500/20 transition-all cursor-pointer"
                        title="ขอปลดล็อกเพื่อแก้ไขคะแนน (เช่น นร. ส่งงานย้อนหลัง หรือส่งงานแก้ตัว)"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        <span>{t.gradebook.btnRequestUnlock}</span>
                      </button>
                    </div>
                  )
                }

                return (
                  <button
                    type="button"
                    disabled={isSubmittingVerification}
                    onClick={() => handleSubmitVerification(selectedRoundToSubmit)}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 active:scale-98 text-white text-xs font-bold shadow-xs shadow-brand-500/20 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isSubmittingVerification
                        ? t.common.saving
                        : `${t.gradebook.verifySubmitBtn} (${selectedRoundToSubmit})`}
                    </span>
                  </button>
                )
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Unlock Request Modal */}
      {isUnlockModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-card border border-border w-full max-w-lg rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-950/80 flex items-center justify-center text-amber-600 dark:text-amber-400">
                  <RotateCcw className="w-4 h-4 shrink-0" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-foreground leading-tight">
                    {t.gradebook.unlockModalTitle}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {course?.courseCode} - {locale === 'en' ? `Phase ${unlockRoundToRequest}` : `ระยะที่ ${unlockRoundToRequest}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsUnlockModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-all cursor-pointer"
              >
                <X className="w-5 h-5 shrink-0" />
              </button>
            </div>

            <form onSubmit={handleRequestUnlock} className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-semibold text-foreground block">
                  {t.gradebook.unlockReasonLabel}: <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={unlockReasonInput}
                  onChange={(e) => setUnlockReasonInput(e.target.value)}
                  placeholder={t.gradebook.unlockReasonPlaceholder}
                  className="w-full p-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 resize-none text-xs"
                  required
                />
              </div>

              {/* Special Warning if Round 3 and SGS transferred */}
              {(() => {
                const ver3 = course?.verifications?.find((v) => v.round === 3)
                if (unlockRoundToRequest === 3 && ver3?.sgsTransferred) {
                  return (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 space-y-1">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span>คำเตือน: วิชานี้ได้นำส่งคะแนนเข้า SGS เรียบร้อยแล้ว</span>
                      </div>
                      <p className="leading-relaxed">
                        การขอปลดล็อกระยะนี้จะต้องได้รับการอนุมัติจากฝ่ายวิชาการเท่านั้น และเมื่อแก้ไขเสร็จเรียบร้อย จะต้องทำการส่งออกคะแนนเข้าสู่ระบบ SGS ซ้ำใหม่อีกครั้ง
                      </p>
                    </div>
                  )
                }
                return null
              })()}

              <div className="p-3 rounded-xl bg-muted/40 border border-border text-[11px] text-muted-foreground space-y-1">
                <span className="font-semibold text-foreground block">ขั้นตอนหลังยื่นคำขอ:</span>
                <ul className="list-disc pl-5 space-y-0.5">
                  <li>คำขอจะส่งไปยังแดชบอร์ดของหัวหน้ากลุ่มสาระฯ และฝ่ายวิชาการ</li>
                  <li>เมื่อได้รับการอนุมัติ ตารางคะแนนระยะนี้จะปลดล็อกให้ท่านแก้ไขได้ทันที</li>
                  <li>หลังจากแก้ไขคะแนนเสร็จเรียบร้อย ให้กดส่งตรวจคะแนนอีกครั้ง</li>
                </ul>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsUnlockModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingUnlock}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-98 text-white text-xs font-bold shadow-xs shadow-amber-500/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>{isSubmittingUnlock ? t.common.saving : t.gradebook.unlockSubmitBtn}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AutoSGS Room Selector Modal (Room Guard) */}
      <AutoSgsRoomModal
        isOpen={isAutoSGSRoomModalOpen}
        pendingAutoSGSMode={pendingAutoSGSMode}
        totalStudents={activeStudents.length}
        rooms={rooms}
        roomCountsMap={roomCountsMap}
        onSelectRoom={handleSelectRoomForAutoSGS}
        onExportAllRooms={handleExportAllRoomsForAutoSGS}
        onClose={() => {
          setIsAutoSGSRoomModalOpen(false)
          setPendingAutoSGSMode(null)
        }}
      />

      {/* Course Info & PP5 Attachments Modal */}
      {isCourseInfoModalOpen && course && (
        <CourseAttachmentModal
          isOpen={isCourseInfoModalOpen}
          onClose={() => setIsCourseInfoModalOpen(false)}
          courseId={courseId}
          course={course}
          rooms={rooms}
          initialTab="info"
          initialRoom="ALL"
          showCourseInfoForm={true}
          onUpdated={loadGradebook}
        />
      )}
      </DashboardShell>
    </RoleGuard>
  )
}
