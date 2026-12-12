'use client'

import * as React from 'react'
import { fetchApi } from '@/lib/api'
import { Pagination } from '@/components/pagination'
import { paginateArray } from '@/lib/pagination'
import { toSafeArray, toSafeNumber } from '@/lib/academic-utils'
import { copyTextToClipboard } from '@/lib/clipboard'
import {
  AlertTriangle,
  Search,
  Copy,
  Printer,
  RefreshCw,
  GraduationCap,
  UserX,
  Clock,
  CheckCircle2,
  AlertCircle
} from 'lucide-react'
import { toast } from 'sonner'

export interface AtRiskStudentItem {
  enrollmentId: string
  studentId: string
  studentCode: string
  prefix: string
  firstName: string
  lastName: string
  roomId: string
  seatNo: number
  courseId: string
  courseCode: string
  courseName: string
  department: string
  credits: number
  primaryTeacher: string
  grade: string
  specialGrade: string
  totalScore: number
  attendancePct: number
  riskCategory: 'GRADE_0' | 'MS' | 'R' | 'MP' | 'LOW_ATTENDANCE'
}

interface AcademicAtRiskResponse {
  termId: string
  year: number
  semester: number
  totalAtRiskRecords: number
  countGrade0: number
  countGradeR: number
  countGradeMs: number
  countGradeMp: number
  countLowAttendance: number
  students: AtRiskStudentItem[]
}

interface AcademicAtRiskTabProps {
  termId: string
  selectedDept: string
  selectedGrade: string
}

export function AcademicAtRiskTab({
  termId,
  selectedDept,
  selectedGrade
}: AcademicAtRiskTabProps) {
  const [data, setData] = React.useState<AcademicAtRiskResponse | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)

  // Filters
  const [categoryFilter, setCategoryFilter] = React.useState<string>('ALL') // ALL, GRADE_0, MS, R, MP, LOW_ATTENDANCE
  const [selectedRoom, setSelectedRoom] = React.useState<string>('ALL')
  const [searchQuery, setSearchQuery] = React.useState('')
  const [debouncedSearch, setDebouncedSearch] = React.useState('')
  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery), 300)
    return () => clearTimeout(t)
  }, [searchQuery])

  // Pagination
  const [currentPage, setCurrentPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(25)
  const [allRooms, setAllRooms] = React.useState<string[]>([])

  React.useEffect(() => {
    let active = true
    const loadRooms = async () => {
      try {
        const res = await fetchApi<{ rooms?: Array<{ id?: string; name?: string }> } | Array<{ id?: string; name?: string }>>('/api/rooms')
        if (!active) return
        const list = Array.isArray(res) ? res : (res?.rooms || [])
        const roomIds = list
          .map((r) => String(r.id || r.name || '').trim())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        setAllRooms(roomIds)
      } catch {
        // Fallback handled by uniqueRooms from current data
      }
    }
    loadRooms()
    return () => {
      active = false
    }
  }, [])

  const loadData = React.useCallback(async (signal?: AbortSignal) => {
    if (!termId) return
    setIsLoading(true)
    try {
      const queryParams = new URLSearchParams()
      queryParams.set('termId', termId)
      if (selectedDept && selectedDept !== 'ALL') {
        queryParams.set('department', selectedDept)
      }
      if (selectedGrade && selectedGrade !== 'ALL') {
        queryParams.set('gradeLevel', selectedGrade)
      }
      if (categoryFilter && categoryFilter !== 'ALL') {
        queryParams.set('riskType', categoryFilter)
      }
      if (selectedRoom && selectedRoom !== 'ALL') {
        queryParams.set('roomId', selectedRoom)
      }
      if (debouncedSearch.trim()) {
        queryParams.set('search', debouncedSearch.trim())
      }

      const res = await fetchApi<AcademicAtRiskResponse>(
        `/api/academic/reports/at-risk?${queryParams.toString()}`,
        { signal }
      )
      setData(res)
      setCurrentPage(1)
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลนักเรียนกลุ่มเฝ้าระวังได้'
      toast.error(msg)
    } finally {
      if (!signal?.aborted) setIsLoading(false)
    }
  }, [termId, selectedDept, selectedGrade, categoryFilter, selectedRoom, debouncedSearch])

  React.useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void loadData(controller.signal)
      }
    })
    return () => controller.abort()
  }, [loadData])

  const students = toSafeArray(data?.students)

  // Extract unique rooms for the room filter dropdown (prefer full room list so selecting one room never hides others)
  const uniqueRooms = React.useMemo(() => {
    if (allRooms.length > 0) return allRooms
    const studentList = toSafeArray(data?.students)
    if (studentList.length === 0) return []
    const rooms = Array.from(new Set(studentList.map((s) => s.roomId).filter(Boolean)))
    return rooms.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  }, [allRooms, data])

  // Paginated students
  const totalPages = Math.ceil((students.length || 0) / pageSize) || 1
  const paginatedStudents = React.useMemo(() => {
    return paginateArray(students, currentPage, pageSize)
  }, [students, currentPage, pageSize])

  // Copy Tab-delimited table to clipboard for Excel / Google Sheets
  const handleCopyToClipboard = () => {
    if (students.length === 0) {
      toast.info('ไม่มีข้อมูลสำหรับคัดลอก')
      return
    }

    const header = [
      'ลำดับ',
      'รหัสนักเรียน',
      'ชื่อ-นามสกุล',
      'ห้อง',
      'เลขที่',
      'รหัสวิชา',
      'ชื่อรายวิชา',
      'กลุ่มสาระฯ',
      'ครูผู้สอน',
      'คะแนนรวม',
      'เวลาเรียน(%)',
      'เกรด',
      'ประเภทเฝ้าระวัง'
    ].join('\t')

    const rows = students.map((s, idx) => {
      const catLabel =
        s.riskCategory === 'GRADE_0'
          ? 'ติด 0'
          : s.riskCategory === 'MS'
          ? 'ติด มส'
          : s.riskCategory === 'R'
          ? 'ติด ร'
          : s.riskCategory === 'MP'
          ? 'ติด มผ'
          : 'เวลาเรียน < 80%'

      return [
        idx + 1,
        s.studentCode,
        `${s.prefix}${s.firstName} ${s.lastName}`,
        s.roomId,
        s.seatNo,
        s.courseCode,
        s.courseName,
        s.department,
        s.primaryTeacher,
        s.totalScore,
        `${toSafeNumber(s.attendancePct).toFixed(1)}%`,
        s.specialGrade || s.grade || '-',
        catLabel
      ].join('\t')
    })

    const content = [header, ...rows].join('\n')
    void copyTextToClipboard(content).then((ok) => {
      if (ok) {
        toast.success(`คัดลอกข้อมูลนักเรียนเฝ้าระวัง ${students.length} รายการแล้ว (สามารถวางใน Excel ได้ทันที)`)
      } else {
        toast.error('ไม่สามารถคัดลอกข้อมูลได้')
      }
    })
  }

  // Print list
  const handlePrint = () => {
    window.print()
  }

  const renderRiskBadge = (cat: string) => {
    switch (cat) {
      case 'GRADE_0':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
            ติด 0
          </span>
        )
      case 'MS':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-300 dark:border-purple-800">
            ติด มส
          </span>
        )
      case 'R':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
            ติด ร
          </span>
        )
      case 'MP':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300 border border-red-300 dark:border-red-800">
            ติด มผ
          </span>
        )
      case 'LOW_ATTENDANCE':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-800 dark:bg-orange-950/70 dark:text-orange-300 border border-orange-300 dark:border-orange-800">
            เวลาเรียน &lt; 80%
          </span>
        )
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-muted text-muted-foreground border border-border">
            เฝ้าระวัง
          </span>
        )
    }
  }

  return (
    <div className="space-y-6">
      {/* Category Filter Chips & Counter Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* All At-Risk */}
        <button
          type="button"
          onClick={() => setCategoryFilter('ALL')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            categoryFilter === 'ALL'
              ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/40 shadow-sm ring-1 ring-brand-500'
              : 'border-border bg-card hover:bg-muted/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">ทั้งหมด</span>
            <AlertTriangle className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
          </div>
          <div className="mt-2 text-xl font-extrabold text-foreground">
            {data?.totalAtRiskRecords || 0}
          </div>
          <div className="text-[10px] text-muted-foreground mt-0.5">รายการเฝ้าระวัง</div>
        </button>

        {/* Grade 0 */}
        <button
          type="button"
          onClick={() => setCategoryFilter('GRADE_0')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            categoryFilter === 'GRADE_0'
              ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/40 shadow-sm ring-1 ring-rose-500'
              : 'border-border bg-card hover:bg-muted/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">ติด 0</span>
            <UserX className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="mt-2 text-xl font-extrabold text-rose-700 dark:text-rose-400">
            {data?.countGrade0 || 0}
          </div>
          <div className="text-[10px] text-muted-foreground mt-0.5">คะแนน &lt; 50</div>
        </button>

        {/* Grade R */}
        <button
          type="button"
          onClick={() => setCategoryFilter('R')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            categoryFilter === 'R'
              ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/40 shadow-sm ring-1 ring-amber-500'
              : 'border-border bg-card hover:bg-muted/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">ติด ร</span>
            <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-xl font-extrabold text-amber-700 dark:text-amber-400">
            {data?.countGradeR || 0}
          </div>
          <div className="text-[10px] text-muted-foreground mt-0.5">รอการตัดสิน</div>
        </button>

        {/* Grade MS */}
        <button
          type="button"
          onClick={() => setCategoryFilter('MS')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            categoryFilter === 'MS'
              ? 'border-purple-500 bg-purple-50/60 dark:bg-purple-950/40 shadow-sm ring-1 ring-purple-500'
              : 'border-border bg-card hover:bg-muted/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-purple-700 dark:text-purple-400">ติด มส</span>
            <AlertCircle className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
          </div>
          <div className="mt-2 text-xl font-extrabold text-purple-700 dark:text-purple-400">
            {data?.countGradeMs || 0}
          </div>
          <div className="text-[10px] text-muted-foreground mt-0.5">เวลาเรียน &lt; 80%</div>
        </button>

        {/* Grade MP */}
        <button
          type="button"
          onClick={() => setCategoryFilter('MP')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            categoryFilter === 'MP'
              ? 'border-red-500 bg-red-50/60 dark:bg-red-950/40 shadow-sm ring-1 ring-red-500'
              : 'border-border bg-card hover:bg-muted/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-red-700 dark:text-red-400">ติด มผ</span>
            <UserX className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
          </div>
          <div className="mt-2 text-xl font-extrabold text-red-700 dark:text-red-400">
            {data?.countGradeMp || 0}
          </div>
          <div className="text-[10px] text-muted-foreground mt-0.5">ไม่ผ่านกิจกรรม</div>
        </button>

        {/* Low Attendance */}
        <button
          type="button"
          onClick={() => setCategoryFilter('LOW_ATTENDANCE')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            categoryFilter === 'LOW_ATTENDANCE'
              ? 'border-orange-500 bg-orange-50/60 dark:bg-orange-950/40 shadow-sm ring-1 ring-orange-500'
              : 'border-border bg-card hover:bg-muted/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-orange-700 dark:text-orange-400">เวลา &lt; 80%</span>
            <Clock className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
          </div>
          <div className="mt-2 text-xl font-extrabold text-orange-700 dark:text-orange-400">
            {data?.countLowAttendance || 0}
          </div>
          <div className="text-[10px] text-muted-foreground mt-0.5">เสี่ยงติด มส</div>
        </button>
      </div>

      {/* Control Bar: Filters, Search, Export/Print */}
      <div className="rounded-2xl border border-border bg-card p-4 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          {/* Room Filter */}
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/50 px-2.5 py-1.5 rounded-xl border border-border">
            <GraduationCap className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 shrink-0" />
            <span className="font-medium">ห้อง:</span>
            <select
              value={selectedRoom}
              onChange={(e) => setSelectedRoom(e.target.value)}
              className="bg-transparent text-foreground font-semibold focus:outline-none cursor-pointer"
            >
              <option value="ALL">ทุกห้องเรียน</option>
              {uniqueRooms.map((r) => (
                <option key={r} value={r}>
                  ห้อง {r}
                </option>
              ))}
            </select>
          </div>

          {/* Search Bar */}
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่อ, รหัสนักเรียน, ห้อง..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-brand-500/20 text-foreground"
            />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyToClipboard}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
            title="คัดลอกตารางเพื่อเปิดใน Excel หรือ Google Sheets"
          >
            <Copy className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
            <span>คัดลอกรายชื่อ</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
            title="สั่งพิมพ์บัญชีรายชื่อเฝ้าระวัง"
          >
            <Printer className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
            <span>พิมพ์รายชื่อ</span>
          </button>
        </div>
      </div>

      {/* Table Container */}
      <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center p-12">
            <RefreshCw className="w-7 h-7 text-brand-500 animate-spin mb-2" />
            <p className="text-xs text-muted-foreground">กำลังประมวลผลรายชื่อนักเรียนกลุ่มเฝ้าระวัง...</p>
          </div>
        ) : students.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mb-2" />
            <p className="text-sm font-semibold text-foreground">ไม่พบนักเรียนกลุ่มเฝ้าระวังตามเงื่อนไขที่เลือก</p>
            <p className="text-xs text-muted-foreground mt-1">ยอดเยี่ยมมาก! ไม่มีนักเรียนติด 0, ร, มส หรือขาดเรียนเกินเกณฑ์</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold">
                    <th className="py-2.5 px-3 w-12 text-center">ลำดับ</th>
                    <th className="py-2.5 px-3">รหัสนักเรียน</th>
                    <th className="py-2.5 px-3">ชื่อ-นามสกุล</th>
                    <th className="py-2.5 px-3 text-center">ห้อง/เลขที่</th>
                    <th className="py-2.5 px-3">รายวิชา</th>
                    <th className="py-2.5 px-3">กลุ่มสาระฯ</th>
                    <th className="py-2.5 px-3">ครูผู้สอน</th>
                    <th className="py-2.5 px-3 text-right">คะแนนรวม</th>
                    <th className="py-2.5 px-3 text-right">เวลาเรียน</th>
                    <th className="py-2.5 px-3 text-center">เกรด/สถานะ</th>
                    <th className="py-2.5 px-3 text-center">ประเภทเฝ้าระวัง</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {paginatedStudents.map((s, idx) => {
                    const rowNum = (currentPage - 1) * pageSize + idx + 1
                    return (
                      <tr key={s.enrollmentId} className="hover:bg-muted/30 transition-colors">
                        <td className="py-2.5 px-3 text-center font-medium text-muted-foreground">
                          {rowNum}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-medium text-foreground">
                          {s.studentCode}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-foreground whitespace-nowrap">
                          {s.prefix}{s.firstName} {s.lastName}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap font-medium">
                          {s.roomId} / {s.seatNo}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-foreground">{s.courseCode}</div>
                          <div className="text-[11px] text-muted-foreground truncate max-w-[200px]" title={s.courseName}>
                            {s.courseName}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-muted-foreground text-[11px] max-w-[150px] truncate" title={s.department}>
                          {s.department}
                        </td>
                        <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                          {s.primaryTeacher || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-foreground">
                          {s.totalScore}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`font-semibold ${
                              toSafeNumber(s.attendancePct) < 80
                                ? 'text-rose-600 dark:text-rose-400 font-bold'
                                : 'text-foreground'
                            }`}
                          >
                            {toSafeNumber(s.attendancePct).toFixed(1)}%
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-extrabold text-foreground">
                          {s.specialGrade || s.grade || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {renderRiskBadge(s.riskCategory)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="p-3 border-t border-border">
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                pageSize={pageSize}
                totalItems={students.length}
                onPageChange={setCurrentPage}
                onPageSizeChange={(newSize) => {
                  setPageSize(newSize)
                  setCurrentPage(1)
                }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
