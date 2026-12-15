'use client'

import * as React from 'react'
import Link from 'next/link'
import { fetchApi } from '@/lib/api'
import { Pagination } from '@/components/pagination'
import { paginateArray } from '@/lib/pagination'
import { toSafeArray, toSafeNumber } from '@/lib/academic-utils'
import { useT } from '@/lib/i18n'
import {
  CheckCircle2,
  Clock,
  Send,
  Building,
  Search,
  Filter,
  FileText,
  RefreshCw,
  BookOpen
} from 'lucide-react'
import { toast } from 'sonner'

export interface TeacherCourseCompliance {
  courseId: string
  courseCode: string
  courseName: string
  department: string
  primaryTeacher: string
  teachers: string[]
  rooms: string[]
  round1Submitted: boolean
  round1Approved: boolean
  round2Submitted: boolean
  round2Approved: boolean
  round3Submitted: boolean
  round3Approved: boolean
  sgsTransferred: boolean
  hasDescription: boolean
  hasStructure: boolean
  hasAttendance: boolean
  hasSGS: boolean
  isPP5Complete: boolean
}

export interface DepartmentCompliance {
  department: string
  totalCourses: number
  round1Submitted: number
  round2Submitted: number
  round3Submitted: number
  sgsTransferred: number
  submissionRate: number
  pp5Completed: number
}

interface AcademicComplianceResponse {
  termId: string
  year: number
  semester: number
  totalCourses: number
  totalSubmittedR1: number
  totalSubmittedR2: number
  totalSubmittedR3: number
  totalSGSTransferred: number
  overallSubmitRate: number
  departmentStats: DepartmentCompliance[]
  courses: TeacherCourseCompliance[]
}

interface AcademicComplianceTabProps {
  termId: string
  selectedDept: string
}

export function AcademicComplianceTab({
  termId,
  selectedDept
}: AcademicComplianceTabProps) {
  const { t } = useT()
  const [data, setData] = React.useState<AcademicComplianceResponse | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)

  // Filters
  const [statusFilter, setStatusFilter] = React.useState<string>('ALL')
  const [searchQuery, setSearchQuery] = React.useState('')

  // Pagination
  const [currentPage, setCurrentPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(20)

  const loadData = React.useCallback(async () => {
    if (!termId) return
    setIsLoading(true)
    try {
      const queryParams = new URLSearchParams()
      queryParams.set('termId', termId)
      if (selectedDept && selectedDept !== 'ALL') {
        queryParams.set('department', selectedDept)
      }

      const res = await fetchApi<AcademicComplianceResponse>(
        `/api/academic/reports/compliance?${queryParams.toString()}`
      )
      setData(res)
      setCurrentPage(1)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลการติดตามการส่งคะแนนได้'
      toast.error(msg)
    } finally {
      setIsLoading(false)
    }
  }, [termId, selectedDept])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadData()
    })
    return () => {
      cancelled = true
    }
  }, [loadData])

  const allCourses = toSafeArray(data?.courses)
  const departmentStats = toSafeArray(data?.departmentStats)

  // Client-side filtering
  const filteredCourses = React.useMemo(() => {
    return allCourses.filter((c) => {
      // Status filter
      if (statusFilter === 'PENDING_R1' && c.round1Submitted) return false
      if (statusFilter === 'PENDING_R2' && c.round2Submitted) return false
      if (statusFilter === 'PENDING_R3' && c.round3Submitted) return false
      if (statusFilter === 'PENDING_SGS' && c.sgsTransferred) return false
      if (statusFilter === 'SGS_DONE' && !c.sgsTransferred) return false
      if (statusFilter === 'PP5_INCOMPLETE' && c.isPP5Complete) return false
      if (statusFilter === 'PP5_COMPLETE' && !c.isPP5Complete) return false

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim()
        const matchCode = (c.courseCode || '').toLowerCase().includes(q)
        const matchName = (c.courseName || '').toLowerCase().includes(q)
        const matchTeacher = (c.primaryTeacher || '').toLowerCase().includes(q)
        const matchAnyTeacher = toSafeArray(c.teachers).some((t) => (t || '').toLowerCase().includes(q))
        const matchRoom = toSafeArray(c.rooms).some((r) => (r || '').toLowerCase().includes(q))
        if (!matchCode && !matchName && !matchTeacher && !matchAnyTeacher && !matchRoom) {
          return false
        }
      }

      return true
    })
  }, [allCourses, statusFilter, searchQuery])

  // Paginated result
  const totalPages = Math.ceil((filteredCourses.length || 0) / pageSize) || 1
  const paginatedCourses = React.useMemo(() => {
    return paginateArray(filteredCourses, currentPage, pageSize)
  }, [filteredCourses, currentPage, pageSize])

  const renderStatusBadge = (submitted: boolean, approved: boolean) => {
    if (!submitted) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground border border-border">
          <Clock className="w-2.5 h-2.5" />
          ยังไม่ส่ง
        </span>
      )
    }
    if (approved) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
          <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
          อนุมัติแล้ว
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
        <Clock className="w-2.5 h-2.5 text-blue-600 dark:text-blue-400" />
        รอตรวจ
      </span>
    )
  }

  return (
    <div className="space-y-6">
      {/* KPI Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Overall Submit Rate */}
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">อัตราส่งเกรดปลายภาค</span>
            <div className="p-2 rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-foreground">
              {data?.overallSubmitRate || 0}%
            </span>
            <span className="text-xs text-muted-foreground">
              ({data?.totalSubmittedR3 || 0}/{data?.totalCourses || 0})
            </span>
          </div>
          <div className="mt-2 w-full bg-muted rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-brand-500 h-1.5 rounded-full transition-all duration-300"
              style={{ width: `${data?.overallSubmitRate || 0}%` }}
            />
          </div>
        </div>

        {/* Round 1 */}
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{t.deptHead.colPhase1}</span>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-foreground">
              {data?.totalSubmittedR1 || 0}
            </span>
            <span className="text-xs text-muted-foreground">/{data?.totalCourses || 0} วิชา</span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            ค้างส่ง {(data?.totalCourses || 0) - (data?.totalSubmittedR1 || 0)} วิชา
          </p>
        </div>

        {/* Round 2 */}
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{t.deptHead.colPhase2}</span>
            <div className="p-2 rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-foreground">
              {data?.totalSubmittedR2 || 0}
            </span>
            <span className="text-xs text-muted-foreground">/{data?.totalCourses || 0} วิชา</span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            ค้างส่ง {(data?.totalCourses || 0) - (data?.totalSubmittedR2 || 0)} วิชา
          </p>
        </div>

        {/* Round 3 */}
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{t.deptHead.colPhase3}</span>
            <div className="p-2 rounded-xl bg-purple-50 text-purple-600 dark:bg-purple-950/50 dark:text-purple-400">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-foreground">
              {data?.totalSubmittedR3 || 0}
            </span>
            <span className="text-xs text-muted-foreground">/{data?.totalCourses || 0} วิชา</span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            ค้างส่ง {(data?.totalCourses || 0) - (data?.totalSubmittedR3 || 0)} วิชา
          </p>
        </div>

        {/* SGS Transferred */}
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">นำเข้า SGS แล้ว</span>
            <div className="p-2 rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/50 dark:text-teal-400">
              <Send className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-teal-600 dark:text-teal-400">
              {data?.totalSGSTransferred || 0}
            </span>
            <span className="text-xs text-muted-foreground">/{data?.totalCourses || 0} วิชา</span>
          </div>
          <div className="mt-2 w-full bg-muted rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-teal-500 h-1.5 rounded-full transition-all duration-300"
              style={{
                width: `${data?.totalCourses ? ((data.totalSGSTransferred || 0) / data.totalCourses) * 100 : 0}%`
              }}
            />
          </div>
        </div>
      </div>

      {/* Department Compliance Summary Table */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Building className="w-4 h-4 text-brand-600 dark:text-brand-400" />
          <h3 className="font-semibold text-sm text-foreground">
            สรุปการส่งคะแนนและจัดทำ ปพ.5 แยกตามกลุ่มสาระการเรียนรู้
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold">
                <th className="py-2.5 px-3">กลุ่มสาระการเรียนรู้</th>
                <th className="py-2.5 px-3 text-right">จำนวนวิชา</th>
                <th className="py-2.5 px-3 text-right">ส่งระยะ 1</th>
                <th className="py-2.5 px-3 text-right">ส่งระยะ 2</th>
                <th className="py-2.5 px-3 text-right">ส่งระยะ 3</th>
                <th className="py-2.5 px-3 text-right">นำเข้า SGS</th>
                <th className="py-2.5 px-3 text-right">ปพ.5 ครบถ้วน</th>
                <th className="py-2.5 px-3 text-right">อัตราการส่ง (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {departmentStats.map((dept) => {
                const rate = toSafeNumber(dept.submissionRate)
                return (
                <tr key={dept.department} className="hover:bg-muted/30 transition-colors">
                  <td className="py-2.5 px-3 font-semibold text-foreground">
                    {dept.department}
                  </td>
                  <td className="py-2.5 px-3 text-right font-medium">{dept.totalCourses}</td>
                  <td className="py-2.5 px-3 text-right">
                    <span className={dept.round1Submitted === dept.totalCourses ? 'text-emerald-600 font-semibold' : 'text-foreground'}>
                      {dept.round1Submitted}/{dept.totalCourses}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <span className={dept.round2Submitted === dept.totalCourses ? 'text-emerald-600 font-semibold' : 'text-foreground'}>
                      {dept.round2Submitted}/{dept.totalCourses}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <span className={dept.round3Submitted === dept.totalCourses ? 'text-emerald-600 font-semibold' : 'text-foreground'}>
                      {dept.round3Submitted}/{dept.totalCourses}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right text-teal-600 dark:text-teal-400 font-semibold">
                    {dept.sgsTransferred}/{dept.totalCourses}
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-brand-600 dark:text-brand-400">
                    {dept.pp5Completed}/{dept.totalCourses}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-foreground">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-md ${
                        rate >= 100
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : rate >= 80
                          ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                          : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                      }`}
                    >
                      {rate.toFixed(1)}%
                    </span>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Filter and Course Table */}
      <div className="rounded-2xl border border-border bg-card p-4 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        {/* Status Filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/50 px-2.5 py-1.5 rounded-xl border border-border">
            <Filter className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 shrink-0" />
            <span className="font-medium">สถานะ:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-transparent text-foreground font-semibold focus:outline-none cursor-pointer"
            >
              <option value="ALL">วิชาทั้งหมด ({allCourses.length})</option>
              <option value="PENDING_R1">ค้างส่งระยะ 1 (ก่อนกลางภาค)</option>
              <option value="PENDING_R2">ค้างส่งระยะ 2 (กลางภาค)</option>
              <option value="PENDING_R3">ค้างส่งระยะ 3 (ปลายภาค)</option>
              <option value="PENDING_SGS">ยังไม่นำเข้า SGS</option>
              <option value="SGS_DONE">นำเข้า SGS แล้ว</option>
              <option value="PP5_INCOMPLETE">เอกสาร ปพ.5 ยังไม่สมบูรณ์</option>
              <option value="PP5_COMPLETE">เอกสาร ปพ.5 สมบูรณ์แล้ว</option>
            </select>
          </div>
        </div>

        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาชื่อครู, รหัสวิชา, ห้อง..."
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-brand-500/20 text-foreground"
          />
        </div>
      </div>

      {/* Course Compliance Table */}
      <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center p-12">
            <RefreshCw className="w-7 h-7 text-brand-500 animate-spin mb-2" />
            <p className="text-xs text-muted-foreground">กำลังประมวลผลสถานะการส่งคะแนน...</p>
          </div>
        ) : filteredCourses.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mb-2" />
            <p className="text-sm font-semibold text-foreground">ไม่พบรายการวิชาตามเงื่อนไขที่เลือก</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold">
                    <th className="py-2.5 px-3">รหัสและชื่อวิชา</th>
                    <th className="py-2.5 px-3">กลุ่มสาระฯ</th>
                    <th className="py-2.5 px-3">ครูผู้สอน</th>
                    <th className="py-2.5 px-3 text-center">ห้องเรียน</th>
                    <th className="py-2.5 px-3 text-center">ระยะ 1</th>
                    <th className="py-2.5 px-3 text-center">ระยะ 2</th>
                    <th className="py-2.5 px-3 text-center">ระยะ 3</th>
                    <th className="py-2.5 px-3 text-center">SGS</th>
                    <th className="py-2.5 px-3 text-center">เอกสาร ปพ.5</th>
                    <th className="py-2.5 px-3 text-center">การจัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {paginatedCourses.map((crs) => {
                    const crsTeachers = toSafeArray(crs.teachers)
                    const crsRooms = toSafeArray(crs.rooms)
                    return (
                    <tr key={crs.courseId} className="hover:bg-muted/30 transition-colors">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-foreground">{crs.courseCode}</div>
                        <div className="text-[11px] text-muted-foreground truncate max-w-[180px]" title={crs.courseName}>
                          {crs.courseName}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground text-[11px] max-w-[140px] truncate" title={crs.department}>
                        {crs.department}
                      </td>
                      <td className="py-2.5 px-3 text-foreground whitespace-nowrap">
                        <div className="font-medium">{crs.primaryTeacher || '-'}</div>
                        {crsTeachers.length > 1 && (
                          <div className="text-[10px] text-muted-foreground">
                            + ร่วมสอน {crsTeachers.length - 1} ท่าน
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {crsRooms.join(', ') || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {renderStatusBadge(crs.round1Submitted, crs.round1Approved)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {renderStatusBadge(crs.round2Submitted, crs.round2Approved)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {renderStatusBadge(crs.round3Submitted, crs.round3Approved)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {crs.sgsTransferred ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300 border border-teal-200 dark:border-teal-800">
                            <Send className="w-2.5 h-2.5" />
                            เรียบร้อย
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground border border-border">
                            ยังไม่เข้า
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5" title="คำอธิบาย, โครงสร้าง, เวลาเรียน, SGS">
                          <span
                            className={`w-2 h-2 rounded-full ${crs.hasDescription ? 'bg-emerald-500' : 'bg-muted-foreground/30'}`}
                            title={crs.hasDescription ? 'มีคำอธิบายรายวิชา' : 'ขาดคำอธิบายรายวิชา'}
                          />
                          <span
                            className={`w-2 h-2 rounded-full ${crs.hasStructure ? 'bg-emerald-500' : 'bg-muted-foreground/30'}`}
                            title={crs.hasStructure ? 'มีโครงสร้างรายวิชา' : 'ขาดโครงสร้างรายวิชา'}
                          />
                          <span
                            className={`w-2 h-2 rounded-full ${crs.hasAttendance ? 'bg-emerald-500' : 'bg-muted-foreground/30'}`}
                            title={crs.hasAttendance ? 'มีไฟล์เวลาเรียน' : 'ขาดไฟล์เวลาเรียน'}
                          />
                          <span
                            className={`w-2 h-2 rounded-full ${crs.hasSGS ? 'bg-emerald-500' : 'bg-muted-foreground/30'}`}
                            title={crs.hasSGS ? 'มีไฟล์ผล SGS' : 'ขาดไฟล์ผล SGS'}
                          />
                          {crs.isPP5Complete ? (
                            <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 ml-1">
                              ครบ
                            </span>
                          ) : (
                            <span className="text-[10px] text-muted-foreground ml-1">
                              ไม่ครบ
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          <Link
                            href={`/courses/${crs.courseId}`}
                            className="p-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition-all"
                            title="ดูสมุดบันทึกคะแนน"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                          </Link>
                          <Link
                            href={`/courses/${crs.courseId}/pp5`}
                            className="p-1.5 rounded-lg border border-border hover:bg-muted text-brand-600 dark:text-brand-400 transition-all"
                            title="ดูเล่ม ปพ.5"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </Link>
                        </div>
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
                totalItems={filteredCourses.length}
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
