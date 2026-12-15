'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { fetchApi } from '@/lib/api'
import { RoleGuard } from '@/components/role-guard'
import { useSession } from '@/lib/auth-client'
import { useBrandingStore } from '@/lib/branding-store'
import { useT } from '@/lib/i18n'
import { sortRooms } from '@/lib/utils'
import {
  MemoCourseBundle,
  MemoScoreColumn,
  MemoGradebookStudent,
  buildMemoStudentRows,
  formatThaiOfficialDate,
  parseTeacherAssignedRooms,
  toThaiDigits
} from '@/lib/memo-utils'
import {
  ArrowLeft,
  Printer,
  Filter,
  SlidersHorizontal,
  Layers,
  RotateCcw,
  EyeOff,
  Eye,
  CheckCircle2,
  ChevronDown,
  FileWarning
} from 'lucide-react'
import { toast } from 'sonner'

interface TeacherAssignment {
  id?: string
  userId: string
  user?: {
    id?: string
    name?: string
    email?: string
    department?: string
  }
  isPrimary?: boolean
  assignedRooms?: string | string[]
}

interface CourseDetail {
  id: string
  courseCode: string
  courseName: string
  department: string
  term?: {
    id: string
    year: number
    semester: number
    isActive?: boolean
  }
  teachers?: TeacherAssignment[]
}

interface GradebookApiResponse {
  course: CourseDetail
  rooms: string[]
  scoreColumns: MemoScoreColumn[]
  students: MemoGradebookStudent[]
}

interface CourseListItem {
  id: string
  courseCode: string
  courseName: string
  department: string
}

function getTodayIsoLocal(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export default function CourseFailingMemoPage() {
  const params = useParams()
  const courseId = params?.id as string
  const { data: session } = useSession()
  const { schoolName, schoolAddress, siteLogo, directorTitle } = useBrandingStore()
  const { t, locale } = useT()

  const [primaryCourse, setPrimaryCourse] = React.useState<CourseDetail | null>(null)
  const [bundlesById, setBundlesById] = React.useState<Record<string, MemoCourseBundle>>({})
  const [rooms, setRooms] = React.useState<string[]>([])
  const [termCourses, setTermCourses] = React.useState<CourseListItem[]>([])
  const [selectedExtraCourseIds, setSelectedExtraCourseIds] = React.useState<string[]>([])
  const [loadingExtraId, setLoadingExtraId] = React.useState<string | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)

  // Print & Filter Controls
  const [roomScope, setRoomScope] = React.useState<string>('ALL')
  const [selectedGrades, setSelectedGrades] = React.useState<string[]>(['0', 'ร', 'มส'])
  const [includeMemoCover, setIncludeMemoCover] = React.useState(true)
  const [useThaiDigits, setUseThaiDigits] = React.useState(true)
  const [memoDate, setMemoDate] = React.useState<string>(getTodayIsoLocal)
  const [docNumber, setDocNumber] = React.useState('')
  const [signerNameOverride, setSignerNameOverride] = React.useState<string | null>(null)
  const [signerTitle, setSignerTitle] = React.useState('ครูประจำวิชา')
  const [isSettingsOpen, setIsSettingsOpen] = React.useState(false)
  const [isCoursePickerOpen, setIsCoursePickerOpen] = React.useState(false)
  const [reasonOverrides, setReasonOverrides] = React.useState<Record<string, string>>({})
  const [excludedRowKeys, setExcludedRowKeys] = React.useState<Record<string, boolean>>({})
  const coursePickerRef = React.useRef<HTMLDivElement>(null)

  const currentUserId = session?.user?.id || ''
  const currentUserName = session?.user?.name || ''

  React.useEffect(() => {
    if (!isCoursePickerOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (coursePickerRef.current && !coursePickerRef.current.contains(e.target as Node)) {
        setIsCoursePickerOpen(false)
      }
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsCoursePickerOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [isCoursePickerOpen])

  // Load primary course gradebook
  const loadPrimaryCourse = React.useCallback(async () => {
    if (!courseId) return
    setIsLoading(true)
    try {
      const res = await fetchApi<GradebookApiResponse>(`/api/courses/${courseId}/gradebook`)
      const c = res.course
      setPrimaryCourse(c)
      setRooms(sortRooms(res.rooms || []))
      setBundlesById((prev) => ({
        ...prev,
        [c.id]: {
          courseId: c.id,
          courseCode: c.courseCode,
          courseName: c.courseName,
          department: c.department,
          isActiveTerm: c.term?.isActive ?? true,
          scoreColumns: res.scoreColumns || [],
          students: res.students || []
        }
      }))
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลรายวิชาได้')
    } finally {
      setIsLoading(false)
    }
  }, [courseId])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadPrimaryCourse()
    })
    return () => {
      cancelled = true
    }
  }, [loadPrimaryCourse])

  const defaultSignerName = React.useMemo(() => {
    if (!primaryCourse) return currentUserName
    const teachers = primaryCourse.teachers || []
    const matchedSelf = teachers.find((t) => t.userId === currentUserId)
    const primaryTeacher = teachers.find((t) => t.isPrimary) || teachers[0]
    return matchedSelf?.user?.name || primaryTeacher?.user?.name || currentUserName
  }, [primaryCourse, currentUserId, currentUserName])

  const signerName = signerNameOverride ?? defaultSignerName

  // Load other courses taught by current user in the same term
  React.useEffect(() => {
    const termId = primaryCourse?.term?.id
    if (!termId) return
    let cancelled = false
    fetchApi<{ courses?: CourseListItem[] }>(`/api/courses?term_id=${encodeURIComponent(termId)}&scope=my`)
      .then((res) => {
        if (!cancelled) {
          setTermCourses((res.courses || []).filter((item) => item.id !== courseId))
        }
      })
      .catch(() => {
        // Optional feature; ignore errors silently
      })
    return () => {
      cancelled = true
    }
  }, [primaryCourse?.term?.id, courseId])

  const myAssignedRooms = React.useMemo(() => {
    if (!primaryCourse || !currentUserId) return []
    const t = (primaryCourse.teachers || []).find((item) => item.userId === currentUserId)
    return parseTeacherAssignedRooms(t?.assignedRooms)
  }, [primaryCourse, currentUserId])

  const handleToggleExtraCourse = async (extraId: string) => {
    if (selectedExtraCourseIds.includes(extraId)) {
      setSelectedExtraCourseIds((prev) => prev.filter((id) => id !== extraId))
      return
    }
    if (!bundlesById[extraId]) {
      setLoadingExtraId(extraId)
      try {
        const res = await fetchApi<GradebookApiResponse>(`/api/courses/${extraId}/gradebook`)
        const c = res.course
        setBundlesById((prev) => ({
          ...prev,
          [c.id]: {
            courseId: c.id,
            courseCode: c.courseCode,
            courseName: c.courseName,
            department: c.department,
            isActiveTerm: c.term?.isActive ?? true,
            scoreColumns: res.scoreColumns || [],
            students: res.students || []
          }
        }))
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลรายวิชาเพิ่มเติมได้')
        setLoadingExtraId(null)
        return
      } finally {
        setLoadingExtraId(null)
      }
    }
    setSelectedExtraCourseIds((prev) => [...prev, extraId])
  }

  const activeBundles = React.useMemo(() => {
    const list: MemoCourseBundle[] = []
    if (bundlesById[courseId]) {
      list.push(bundlesById[courseId])
    }
    for (const extraId of selectedExtraCourseIds) {
      if (bundlesById[extraId]) {
        list.push(bundlesById[extraId])
      }
    }
    return list
  }, [bundlesById, courseId, selectedExtraCourseIds])

  const allMatchingRows = React.useMemo(() => {
    return buildMemoStudentRows(activeBundles, {
      roomScope,
      myRooms: myAssignedRooms,
      allowedGrades: selectedGrades
    })
  }, [activeBundles, roomScope, myAssignedRooms, selectedGrades])

  const visibleRows = React.useMemo(() => {
    return allMatchingRows.filter((r) => !excludedRowKeys[r.rowKey])
  }, [allMatchingRows, excludedRowKeys])

  const excludedCount = allMatchingRows.length - visibleRows.length

  const gradeBreakdown = React.useMemo(() => {
    const counts: Record<string, number> = { '0': 0, 'ร': 0, 'มส': 0, 'มผ': 0 }
    for (const r of visibleRows) {
      counts[r.finalGrade] = (counts[r.finalGrade] || 0) + 1
    }
    return counts
  }, [visibleRows])

  const toggleGradeFilter = (grade: string) => {
    setSelectedGrades((prev) =>
      prev.includes(grade) ? prev.filter((g) => g !== grade) : [...prev, grade]
    )
  }

  const semester = primaryCourse?.term?.semester ?? 1
  const year = primaryCourse?.term?.year ?? 2569
  const termArabic = `${semester}/${year}`
  const termDisplay = useThaiDigits ? toThaiDigits(termArabic) : termArabic
  const formattedDate = formatThaiOfficialDate(memoDate, useThaiDigits)
  const percent100 = useThaiDigits ? toThaiDigits(100) : '100'
  const effectiveSchoolName = schoolName || 'โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ'
  const effectiveDirector = directorTitle || `ผู้อำนวยการ${effectiveSchoolName}`
  const effectiveSigner = signerName.trim() || '........................................'
  const courseTeachers = (primaryCourse?.teachers || [])
    .map((t) => t.user?.name)
    .filter((name): name is string => Boolean(name && name.trim()))

  const courseNamesJoined = React.useMemo(() => {
    const names = Array.from(new Set(activeBundles.map((b) => b.courseName).filter(Boolean)))
    return names.join(' , ') || primaryCourse?.courseName || '-'
  }, [activeBundles, primaryCourse?.courseName])

  const departmentJoined = React.useMemo(() => {
    const depts = Array.from(new Set(activeBundles.map((b) => b.department).filter(Boolean)))
    return depts.join(' , ') || primaryCourse?.department || ''
  }, [activeBundles, primaryCourse?.department])

  const schoolLineWithProvince = React.useMemo(() => {
    if (schoolAddress && schoolAddress.includes('พิษณุโลก')) {
      return `${effectiveSchoolName} จังหวัดพิษณุโลก`
    }
    return effectiveSchoolName
  }, [effectiveSchoolName, schoolAddress])

  const handlePrint = () => {
    window.print()
  }

  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN', 'ADMIN', 'ACADEMIC', 'DEPT_HEAD', 'TEACHER']}>
      <div className="min-h-screen bg-muted/40 print:bg-white">
        {/* Top Control Bar (Hidden when printing) */}
        <header className="no-print sticky top-0 z-40 bg-card/90 backdrop-blur-md border-b border-border shadow-xs">
          <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link
                href={`/courses/${courseId}`}
                className="p-2 rounded-xl border border-border bg-card hover:bg-muted text-foreground transition-all shrink-0"
                title={t.printToolbar.backToGradebook}
              >
                <ArrowLeft className="w-4 h-4" />
              </Link>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-sm sm:text-base font-bold text-foreground truncate flex items-center gap-1.5">
                    <FileWarning className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>{t.printToolbar.memoTitle}</span>
                  </h1>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                    {visibleRows.length}
                  </span>
                  {locale === 'en' && (
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-medium">
                      {t.printToolbar.officialThaiNote}
                    </span>
                  )}
                </div>
                {primaryCourse && (
                  <p className="text-xs text-muted-foreground truncate">
                    {primaryCourse.courseCode} {primaryCourse.courseName} (ภาคเรียนที่ {termArabic})
                    {visibleRows.length > 0 && (
                      <span className="ml-2">
                        • 0: {gradeBreakdown['0'] || 0} | ร: {gradeBreakdown['ร'] || 0} | มส: {gradeBreakdown['มส'] || 0}
                        {selectedGrades.includes('มผ') ? ` | มผ: ${gradeBreakdown['มผ'] || 0}` : ''}
                      </span>
                    )}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Room Scope Filter */}
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs">
                <Filter className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                <select
                  value={roomScope}
                  onChange={(e) => setRoomScope(e.target.value)}
                  className="bg-transparent text-foreground font-semibold focus:outline-none cursor-pointer"
                >
                  <option value="ALL">ทุกห้องที่สอน ({rooms.length})</option>
                  {myAssignedRooms.length > 0 && (
                    <option value="MY_ROOMS">เฉพาะห้องที่ฉันรับผิดชอบ ({myAssignedRooms.length})</option>
                  )}
                  {rooms.map((rm) => (
                    <option key={rm} value={rm}>
                      เฉพาะห้อง ม.{rm}
                    </option>
                  ))}
                </select>
              </div>

              {/* Multi-course Picker */}
              {termCourses.length > 0 && (
                <div className="relative" ref={coursePickerRef}>
                  <button
                    type="button"
                    onClick={() => setIsCoursePickerOpen((prev) => !prev)}
                    className="flex items-center gap-1.5 px-3 py-1.5 sm:py-2 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                    <span className="hidden sm:inline">รวมรายวิชาอื่น</span>
                    {selectedExtraCourseIds.length > 0 && (
                      <span className="px-1.5 py-0.2 rounded-md bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300 text-[10px] font-bold">
                        +{selectedExtraCourseIds.length}
                      </span>
                    )}
                    <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
                  </button>

                  {isCoursePickerOpen && (
                    <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-card border border-border shadow-xl p-3 z-50 space-y-2">
                      <div className="pb-2 border-b border-border flex items-center justify-between">
                        <span className="text-xs font-bold text-foreground">รวมรายวิชาที่สอนในภาคเรียนนี้</span>
                        {selectedExtraCourseIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedExtraCourseIds([])}
                            className="text-[11px] text-brand-600 dark:text-brand-400 hover:underline font-semibold cursor-pointer"
                          >
                            ล้างที่เลือก
                          </button>
                        )}
                      </div>
                      <div className="max-h-60 overflow-y-auto space-y-1">
                        {termCourses.map((tc) => {
                          const checked = selectedExtraCourseIds.includes(tc.id)
                          const loadingThis = loadingExtraId === tc.id
                          return (
                            <label
                              key={tc.id}
                              className="flex items-center gap-2 p-2 rounded-xl hover:bg-muted cursor-pointer text-xs select-none"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={loadingThis}
                                onChange={() => void handleToggleExtraCourse(tc.id)}
                                className="rounded text-brand-500 focus:ring-brand-500 cursor-pointer"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-foreground truncate">
                                  {tc.courseCode} {tc.courseName}
                                </div>
                                <div className="text-[10px] text-muted-foreground truncate">
                                  {loadingThis ? 'กำลังโหลดข้อมูล...' : tc.department}
                                </div>
                              </div>
                              {checked && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Settings Drawer Toggle */}
              <button
                type="button"
                onClick={() => setIsSettingsOpen((prev) => !prev)}
                className={`flex items-center gap-1.5 px-3 py-1.5 sm:py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                  isSettingsOpen
                    ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300'
                    : 'border-border bg-card hover:bg-muted text-foreground'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">ตั้งค่าบันทึก</span>
              </button>

              {/* Print Button */}
              <button
                type="button"
                onClick={handlePrint}
                className="flex items-center gap-1.5 px-3.5 py-1.5 sm:py-2 rounded-xl bg-brand-500 hover:bg-brand-600 active:scale-98 text-white text-xs font-bold shadow-xs shadow-brand-500/20 transition-all cursor-pointer"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>{t.printToolbar.printBtn}</span>
              </button>
            </div>
          </div>

          {/* Expandable Settings Panel */}
          {isSettingsOpen && (
            <div className="border-t border-border bg-muted/30">
              <div className="max-w-6xl mx-auto px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="space-y-1">
                  <label className="font-semibold text-foreground block">เลขที่หนังสือ (ถ้ามี)</label>
                  <input
                    type="text"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    placeholder="เว้นว่างเพื่อเขียนเติมภายหลัง"
                    className="w-full px-3 py-1.5 rounded-xl border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-foreground block">วันที่บนบันทึกข้อความ</label>
                  <input
                    type="date"
                    value={memoDate}
                    onChange={(e) => setMemoDate(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-xl border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-foreground block">ชื่อผู้ลงนาม (ครูผู้สอน)</label>
                  <input
                    type="text"
                    value={signerName}
                    onChange={(e) => setSignerNameOverride(e.target.value)}
                    list="memo-signer-list"
                    placeholder="เช่น นายสิทธิกร บุญเกิด"
                    className="w-full px-3 py-1.5 rounded-xl border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                  {courseTeachers.length > 0 && (
                    <datalist id="memo-signer-list">
                      {courseTeachers.map((tName) => (
                        <option key={tName} value={tName} />
                      ))}
                    </datalist>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-foreground block">ตำแหน่งท้ายชื่อ</label>
                  <input
                    type="text"
                    value={signerTitle}
                    onChange={(e) => setSignerTitle(e.target.value)}
                    placeholder="ครูประจำวิชา"
                    className="w-full px-3 py-1.5 rounded-xl border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border/60">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-muted-foreground">เกรดที่นำเข้าบันทึก:</span>
                    {['0', 'ร', 'มส', 'มผ'].map((g) => (
                      <label key={g} className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={selectedGrades.includes(g)}
                          onChange={() => toggleGradeFilter(g)}
                          className="rounded text-brand-500 focus:ring-brand-500 cursor-pointer"
                        />
                        <span className="font-semibold text-foreground">{g}</span>
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeMemoCover}
                        onChange={(e) => setIncludeMemoCover(e.target.checked)}
                        className="rounded text-brand-500 focus:ring-brand-500 cursor-pointer"
                      />
                      <span className="font-medium text-foreground">แสดงหน้า 1 (บันทึกข้อความ)</span>
                    </label>

                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={useThaiDigits}
                        onChange={(e) => setUseThaiDigits(e.target.checked)}
                        className="rounded text-brand-500 focus:ring-brand-500 cursor-pointer"
                      />
                      <span className="font-medium text-foreground">ใช้เลขไทยในบันทึกข้อความ (๑/๒๕๖๙)</span>
                    </label>

                    {excludedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setExcludedRowKeys({})}
                        className="inline-flex items-center gap-1 text-brand-600 dark:text-brand-400 hover:underline font-semibold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>แสดงรายชื่อที่ซ่อนไว้ ({excludedCount} คน)</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </header>

        {/* Printable A4 Document Area */}
        <main className="max-w-[210mm] mx-auto py-8 print:p-0 print:m-0 print:max-w-none font-thai-official">
          {isLoading ? (
            <div className="no-print bg-card border border-border rounded-3xl p-12 text-center text-sm text-muted-foreground">
              กำลังโหลดข้อมูลผลการเรียนและสร้างแบบบันทึกข้อความ...
            </div>
          ) : (
            <>
              {/* ========================================================= */}
              {/* SHEET 1: OFFICIAL THAI MEMO (บันทึกข้อความ - ตราครุฑ)       */}
              {/* ========================================================= */}
              {includeMemoCover && (
                <section className="bg-white text-black shadow-md border border-slate-200 min-h-[297mm] print:min-h-0 print:h-auto px-[22mm] py-[18mm] mb-8 page-break print:shadow-none print:border-none print:m-0 print:px-[18mm] print:py-[14mm]">
                  {/* Top Garuda + บันทึกข้อความ */}
                  <div className="relative flex items-end justify-center min-h-[19mm] mb-4">
                    <img
                      src="/garuda.png"
                      alt="ตราครุฑ"
                      className="w-[15mm] h-auto object-contain absolute left-0 bottom-0"
                    />
                    <h2 className="text-[26pt] font-bold leading-none tracking-tight text-center">
                      บันทึกข้อความ
                    </h2>
                  </div>

                  {/* Memo Metadata Lines */}
                  <div className="space-y-1 text-[16pt] leading-[1.45]">
                    <div className="flex items-baseline gap-3">
                      <span className="font-bold shrink-0">ส่วนราชการ</span>
                      <span>{effectiveSchoolName}</span>
                    </div>

                    <div className="grid grid-cols-12 gap-2 items-baseline">
                      <div className="col-span-6 flex items-baseline gap-2">
                        <span className="font-bold shrink-0">ที่</span>
                        <span>{docNumber || ''}</span>
                      </div>
                      <div className="col-span-6 flex items-baseline gap-3">
                        <span className="font-bold shrink-0">วันที่</span>
                        <span>{formattedDate}</span>
                      </div>
                    </div>

                    <div className="flex items-baseline gap-3 pb-1 border-b-[1.5px] border-black">
                      <span className="font-bold shrink-0">เรื่อง</span>
                      <span>ชี้แจงเหตุผลนักเรียนติด 0 ร มส. ในภาคเรียนที่ {termDisplay}</span>
                    </div>
                  </div>

                  {/* Addressee */}
                  <div className="mt-4 text-[16pt] leading-[1.5]">
                    <span className="font-bold">เรียน</span>{' '}
                    <span>{effectiveDirector}</span>
                  </div>

                  {/* Body Paragraphs (3 official paragraphs matching template) */}
                  <div className="mt-3 space-y-2.5 text-[16pt] leading-[1.6] text-justify">
                    <p className="indent-[25mm]">
                      ตามที่ ฝ่ายบริหารงานวิชาการ {effectiveSchoolName} ได้แจ้งให้ครูประจำวิชาชี้แจงเหตุผลนักเรียนติด 0 ร มส. ในภาคเรียนที่ {termDisplay} เพื่ออธิบายถึงเหตุผลและความจำเป็นที่จะต้องให้เกรด 0 ร มส. แก่นักเรียนในรายวิชาที่รับผิดชอบ และเพื่อเป็นการดำเนินงานแก้ไขผลการเรียนเป็นไปอย่างมีประสิทธิภาพ สามารถแก้ไขผลการเรียนให้เสร็จสิ้นภายในปีการศึกษา และส่งผลให้นักเรียนสำเร็จการศึกษา {percent100} เปอร์เซ็นต์
                    </p>
                    <p className="indent-[25mm]">
                      ดังนั้น ข้าพเจ้าขอชี้แจงเหตุผลนักเรียนที่ยังติด 0 ร มส. ในภาคเรียนที่ {termDisplay} ตามรายละเอียดดังแนบ
                    </p>
                    <p className="indent-[25mm]">
                      จึงเรียนมาเพื่อโปรดทราบและพิจารณา
                    </p>
                  </div>

                  {/* Signature Block */}
                  <div className="mt-20 flex justify-end pr-6">
                    <div className="text-[16pt] leading-[1.5] text-center min-w-[75mm]">
                      <div className="text-left pl-4">
                        ลงชื่อ.......................................................
                      </div>
                      <div className="mt-0.5">({effectiveSigner})</div>
                      <div>{signerTitle}</div>
                    </div>
                  </div>
                </section>
              )}

              {/* ========================================================= */}
              {/* SHEET 2+: ATTACHMENT TABLE (แบบชี้แจงเหตุผล 7 คอลัมน์)       */}
              {/* ========================================================= */}
              <section className="bg-white text-black shadow-md border border-slate-200 min-h-[297mm] print:min-h-0 print:h-auto px-[14mm] py-[14mm] mb-8 print:shadow-none print:border-none print:m-0 print:px-[10mm] print:py-[8mm]">
                {/* School Emblem & Attachment Title */}
                <div className="text-center space-y-0.5 mb-3">
                  <img
                    src={siteLogo || '/school-logo.png'}
                    alt="ตราโรงเรียน"
                    className="w-[17mm] h-[17mm] object-contain mx-auto mb-1"
                  />
                  <h3 className="text-[16pt] font-bold leading-snug">
                    แบบชี้แจงเหตุผลนักเรียนติด 0 ร มส. ในภาคเรียนที่ {termArabic}
                  </h3>
                  <p className="text-[14pt] leading-snug">{schoolLineWithProvince}</p>
                  <p className="text-[14pt] leading-snug">
                    ครูประจำวิชา {courseNamesJoined}
                    {departmentJoined ? `  ${departmentJoined}` : ''}
                  </p>
                </div>

                {/* 7-Column Table */}
                <table className="memo-table w-full border-collapse border border-black text-[12.5pt] leading-[1.3]">
                  <thead>
                    <tr className="bg-slate-100 print:bg-slate-100">
                      <th className="border border-black py-1.5 px-1.5 text-center w-[9mm] font-bold">ที่</th>
                      <th className="border border-black py-1.5 px-2 text-center w-[42mm] font-bold">ชื่อ-สกุล</th>
                      <th className="border border-black py-1.5 px-1 text-center w-[12mm] font-bold">ชั้น</th>
                      <th className="border border-black py-1.5 px-1 text-center w-[12mm] font-bold">เลขที่</th>
                      <th className="border border-black py-1.5 px-1.5 text-center w-[18mm] font-bold">รหัสวิชา</th>
                      <th className="border border-black py-1.5 px-2 text-center w-[32mm] font-bold">รายวิชา</th>
                      <th className="border border-black py-1.5 px-2 text-center font-bold">เหตุผล</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="border border-black py-8 px-4 text-center text-[13pt]">
                          ไม่พบนักเรียนที่มีผลการเรียน {selectedGrades.join(' / ')} ในขอบเขตที่เลือก
                        </td>
                      </tr>
                    ) : (
                      visibleRows.map((row, idx) => {
                        const isOverridden = Object.prototype.hasOwnProperty.call(reasonOverrides, row.rowKey)
                        const displayReason = isOverridden ? reasonOverrides[row.rowKey] : row.autoReason

                        return (
                          <tr key={row.rowKey} className="align-top">
                            <td className="border border-black py-1 px-1 text-center">{idx + 1}</td>
                            <td className="border border-black py-1 px-2 text-left">{row.fullName}</td>
                            <td className="border border-black py-1 px-1 text-center">{row.roomId}</td>
                            <td className="border border-black py-1 px-1 text-center">{row.seatNo}</td>
                            <td className="border border-black py-1 px-1.5 text-center">{row.courseCode}</td>
                            <td className="border border-black py-1 px-2 text-left">{row.courseName}</td>
                            <td className="border border-black py-1 px-2 text-left">
                              {/* Print text */}
                              <div className="hidden print:block whitespace-pre-line">
                                {displayReason}
                              </div>

                              {/* Editable screen view */}
                              <div className="print:hidden space-y-1">
                                <textarea
                                  value={displayReason}
                                  onChange={(e) =>
                                    setReasonOverrides((prev) => ({
                                      ...prev,
                                      [row.rowKey]: e.target.value
                                    }))
                                  }
                                  rows={Math.max(2, displayReason.split('\n').length)}
                                  className="w-full bg-transparent border border-transparent hover:border-slate-300 focus:border-brand-500 rounded px-1 py-0.5 text-[12pt] leading-[1.3] focus:outline-none resize-y"
                                />
                                <div className="flex items-center justify-between gap-2 text-[10px] font-sans">
                                  <span className="text-slate-500">
                                    เกรด: <strong className="text-rose-600">{row.finalGrade}</strong>
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {isOverridden && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setReasonOverrides((prev) => {
                                            const next = { ...prev }
                                            delete next[row.rowKey]
                                            return next
                                          })
                                        }
                                        className="inline-flex items-center gap-0.5 text-brand-600 hover:underline cursor-pointer"
                                        title="คืนค่าเหตุผลอัตโนมัติ"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        <span>คืนค่า</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExcludedRowKeys((prev) => ({
                                          ...prev,
                                          [row.rowKey]: true
                                        }))
                                      }
                                      className="inline-flex items-center gap-0.5 text-slate-500 hover:text-rose-600 cursor-pointer"
                                      title="ซ่อนแถวนี้ชั่วคราวก่อนพิมพ์"
                                    >
                                      <EyeOff className="w-3 h-3" />
                                      <span>ซ่อน</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>

                {/* Bottom Signature Block */}
                <div className="avoid-break mt-10 flex justify-end pr-6">
                  <div className="text-[14pt] leading-[1.5] text-center min-w-[80mm]">
                    <div>ลงชื่อ.........................................................ครูผู้สอน</div>
                    <div className="mt-0.5">({effectiveSigner})</div>
                    <div>{formattedDate}</div>
                  </div>
                </div>
              </section>
            </>
          )}
        </main>
      </div>
    </RoleGuard>
  )
}
