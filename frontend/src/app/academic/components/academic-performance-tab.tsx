'use client'

import * as React from 'react'
import { fetchApi } from '@/lib/api'
import { toSafeArray, toSafeNumber } from '@/lib/academic-utils'
import { useT } from '@/lib/i18n'
import {
  TrendingUp,
  Award,
  AlertTriangle,
  GraduationCap,
  Building,
  RefreshCw,
  BarChart3,
  Layers
} from 'lucide-react'
import { toast } from 'sonner'

interface GradeDistribution {
  grade4: number
  grade35: number
  grade3: number
  grade25: number
  grade2: number
  grade15: number
  grade1: number
  grade0: number
  gradeMs: number
  gradeR: number
  gradeP: number
  gradeMp: number
}

interface DepartmentPerformance {
  department: string
  courseCount: number
  enrolledCount: number
  evaluatedCount: number
  qualityCount: number
  qualityPercentage: number
  averageGPA: number
  failureCount: number
}

interface GradeLevelPerformance {
  gradeLevel: number
  courseCount: number
  enrolledCount: number
  evaluatedCount: number
  qualityCount: number
  qualityPercentage: number
  averageGPA: number
  failureCount: number
}

interface AcademicPerformanceResponse {
  termId: string
  year: number
  semester: number
  totalCourses: number
  totalEnrolled: number
  totalEvaluated: number
  qualityGradeCount: number
  qualityPercentage: number
  averageGPA: number
  totalFailureCount: number
  distribution: GradeDistribution
  departmentStats: DepartmentPerformance[]
  gradeLevelStats: GradeLevelPerformance[]
}

interface AcademicPerformanceTabProps {
  termId: string
  selectedDept: string
  selectedGrade: string
}

export function AcademicPerformanceTab({
  termId,
  selectedDept,
  selectedGrade
}: AcademicPerformanceTabProps) {
  const { t } = useT()
  const [data, setData] = React.useState<AcademicPerformanceResponse | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)

  const loadData = React.useCallback(async () => {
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

      const res = await fetchApi<AcademicPerformanceResponse>(
        `/api/academic/reports/performance?${queryParams.toString()}`
      )
      setData(res)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลสถิติผลสัมฤทธิ์ได้'
      toast.error(msg)
    } finally {
      setIsLoading(false)
    }
  }, [termId, selectedDept, selectedGrade])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadData()
    })
    return () => {
      cancelled = true
    }
  }, [loadData])

  if (isLoading && !data) {
    return (
      <div className="flex flex-col items-center justify-center p-12 bg-card rounded-2xl border border-border">
        <RefreshCw className="w-8 h-8 text-brand-500 animate-spin mb-3" />
        <p className="text-sm font-medium text-muted-foreground">กำลังประมวลผลสถิติผลสัมฤทธิ์ทางการเรียน...</p>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="text-center p-12 bg-card rounded-2xl border border-border">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
        <p className="text-sm text-muted-foreground">ไม่พบข้อมูลผลการเรียนในภาคเรียนนี้</p>
      </div>
    )
  }

  const totalEvaluated = toSafeNumber(data.totalEvaluated)
  const totalEnrolled = toSafeNumber(data.totalEnrolled)
  const totalFailureCount = toSafeNumber(data.totalFailureCount)
  const qualityGradeCount = toSafeNumber(data.qualityGradeCount)
  const averageGPA = toSafeNumber(data.averageGPA)
  const qualityPercentage = toSafeNumber(data.qualityPercentage)
  const gradeLevelStats = toSafeArray(data.gradeLevelStats)
  const departmentStats = toSafeArray(data.departmentStats)

  const dist = data.distribution || {
    grade4: 0,
    grade35: 0,
    grade3: 0,
    grade25: 0,
    grade2: 0,
    grade15: 0,
    grade1: 0,
    grade0: 0,
    gradeMs: 0,
    gradeR: 0,
    gradeP: 0,
    gradeMp: 0
  }

  const gradeItems = [
    { label: 'เกรด 4.0', count: dist.grade4, color: 'bg-emerald-500', textColor: 'text-emerald-700 dark:text-emerald-400', badgeBg: 'bg-emerald-50 dark:bg-emerald-950/40' },
    { label: 'เกรด 3.5', count: dist.grade35, color: 'bg-emerald-400', textColor: 'text-emerald-600 dark:text-emerald-300', badgeBg: 'bg-emerald-50 dark:bg-emerald-950/30' },
    { label: 'เกรด 3.0', count: dist.grade3, color: 'bg-blue-500', textColor: 'text-blue-700 dark:text-blue-400', badgeBg: 'bg-blue-50 dark:bg-blue-950/40' },
    { label: 'เกรด 2.5', count: dist.grade25, color: 'bg-blue-400', textColor: 'text-blue-600 dark:text-blue-300', badgeBg: 'bg-blue-50 dark:bg-blue-950/30' },
    { label: 'เกรด 2.0', count: dist.grade2, color: 'bg-amber-400', textColor: 'text-amber-700 dark:text-amber-400', badgeBg: 'bg-amber-50 dark:bg-amber-950/30' },
    { label: 'เกรด 1.5', count: dist.grade15, color: 'bg-amber-500', textColor: 'text-amber-700 dark:text-amber-400', badgeBg: 'bg-amber-50 dark:bg-amber-950/40' },
    { label: 'เกรด 1.0', count: dist.grade1, color: 'bg-orange-500', textColor: 'text-orange-700 dark:text-orange-400', badgeBg: 'bg-orange-50 dark:bg-orange-950/40' },
    { label: 'เกรด 0', count: dist.grade0, color: 'bg-rose-500', textColor: 'text-rose-700 dark:text-rose-400', badgeBg: 'bg-rose-50 dark:bg-rose-950/40' },
    { label: 'ร', count: dist.gradeR, color: 'bg-rose-600', textColor: 'text-rose-800 dark:text-rose-300', badgeBg: 'bg-rose-100 dark:bg-rose-950/60' },
    { label: 'มส', count: dist.gradeMs, color: 'bg-rose-700', textColor: 'text-rose-900 dark:text-rose-200', badgeBg: 'bg-rose-100 dark:bg-rose-950/80' },
    { label: 'ผ (ผ่าน)', count: dist.gradeP, color: 'bg-teal-500', textColor: 'text-teal-700 dark:text-teal-400', badgeBg: 'bg-teal-50 dark:bg-teal-950/40' },
    { label: 'มผ (ไม่ผ่าน)', count: dist.gradeMp, color: 'bg-rose-400', textColor: 'text-rose-700 dark:text-rose-300', badgeBg: 'bg-rose-50 dark:bg-rose-950/30' }
  ]

  return (
    <div className="space-y-6">
      {/* KPI Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Overall GPA */}
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{t.academic.perfGpax}</span>
            <div className="p-2 rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold tracking-tight text-foreground">
              {averageGPA.toFixed(2)}
            </span>
            <span className="text-xs text-muted-foreground">GPAX รวม</span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            คำนวณจาก {totalEvaluated.toLocaleString()} รายการประเมิน
          </p>
        </div>

        {/* Quality Grade Percentage (KPI >= 3.0) */}
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{t.academic.perfQualityRate}</span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <Award className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold tracking-tight text-emerald-600 dark:text-emerald-400">
              {qualityPercentage.toFixed(1)}%
            </span>
            <span className="text-xs text-muted-foreground">เกรด &ge; 3.00</span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            คิดเป็น {qualityGradeCount.toLocaleString()} รายวิชา/คน (เกณฑ์ สมศ./สพฐ.)
          </p>
        </div>

        {/* Evaluated vs Enrolled */}
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">นักเรียนที่ประเมินแล้ว</span>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
              <GraduationCap className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold tracking-tight text-foreground">
              {totalEvaluated.toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground">/ {totalEnrolled.toLocaleString()}</span>
          </div>
          <div className="mt-2 w-full bg-muted rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-brand-500 h-1.5 rounded-full transition-all duration-300"
              style={{
                width: `${totalEnrolled > 0 ? (totalEvaluated / totalEnrolled) * 100 : 0}%`
              }}
            />
          </div>
        </div>

        {/* Total Failures */}
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">ผลการเรียนไม่ผ่าน (0/ร/มส)</span>
            <div className="p-2 rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold tracking-tight text-rose-600 dark:text-rose-400">
              {totalFailureCount.toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground">
              ({totalEvaluated > 0 ? ((totalFailureCount / totalEvaluated) * 100).toFixed(1) : 0}%)
            </span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            ต้องการการสอนซ่อมเสริมและการติดตาม
          </p>
        </div>
      </div>

      {/* Grade Distribution Visual Bars */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-brand-600 dark:text-brand-400" />
            <h3 className="font-semibold text-sm text-foreground">
              การกระจายตัวของผลการเรียน (Grade Distribution)
            </h3>
          </div>
          <span className="text-xs text-muted-foreground">
            ประเมินแล้วทั้งหมด {totalEvaluated.toLocaleString()} รายการ
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {gradeItems.map((item) => {
            const safeCount = toSafeNumber(item.count)
            const pct = totalEvaluated > 0 ? (safeCount / totalEvaluated) * 100 : 0
            return (
              <div
                key={item.label}
                className={`p-3 rounded-xl border border-border/70 ${item.badgeBg} flex flex-col justify-between`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-bold ${item.textColor}`}>{item.label}</span>
                  <span className="text-xs font-semibold text-foreground">{safeCount.toLocaleString()}</span>
                </div>
                <div className="mt-2.5">
                  <div className="flex justify-between items-center text-[10px] text-muted-foreground mb-1">
                    <span>สัดส่วน</span>
                    <span className="font-medium">{pct.toFixed(1)}%</span>
                  </div>
                  <div className="w-full bg-muted/80 rounded-full h-1.5 overflow-hidden">
                    <div
                      className={`${item.color} h-1.5 rounded-full transition-all duration-500`}
                      style={{ width: `${Math.min(pct, 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Breakdown by Grade Level (ม.4, ม.5, ม.6) */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Layers className="w-4 h-4 text-brand-600 dark:text-brand-400" />
          <h3 className="font-semibold text-sm text-foreground">
            ผลสัมฤทธิ์จำแนกตามระดับชั้น (มัธยมศึกษาปีที่ 4 - 6)
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold">
                <th className="py-2.5 px-3">ระดับชั้น</th>
                <th className="py-2.5 px-3 text-right">จำนวนวิชา</th>
                <th className="py-2.5 px-3 text-right">ลงทะเบียน</th>
                <th className="py-2.5 px-3 text-right">ประเมินแล้ว</th>
                <th className="py-2.5 px-3 text-right">เกรดคุณภาพ (&ge;3.0)</th>
                <th className="py-2.5 px-3 text-right">ร้อยละคุณภาพ</th>
                <th className="py-2.5 px-3 text-right">ไม่ผ่าน (0/ร/มส)</th>
                <th className="py-2.5 px-3 text-right">GPA เฉลี่ย</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {gradeLevelStats.map((gl) => (
                <tr key={gl.gradeLevel} className="hover:bg-muted/30 transition-colors">
                  <td className="py-2.5 px-3 font-bold text-foreground">
                    มัธยมศึกษาปีที่ {gl.gradeLevel}
                  </td>
                  <td className="py-2.5 px-3 text-right font-medium">{toSafeNumber(gl.courseCount)}</td>
                  <td className="py-2.5 px-3 text-right">{toSafeNumber(gl.enrolledCount).toLocaleString()}</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-foreground">
                    {toSafeNumber(gl.evaluatedCount).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400 font-semibold">
                    {toSafeNumber(gl.qualityCount).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                    {toSafeNumber(gl.qualityPercentage).toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-rose-600 dark:text-rose-400">
                    {toSafeNumber(gl.failureCount).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-brand-600 dark:text-brand-400 text-sm">
                    {toSafeNumber(gl.averageGPA).toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Breakdown by Department */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Building className="w-4 h-4 text-brand-600 dark:text-brand-400" />
          <h3 className="font-semibold text-sm text-foreground">
            ผลสัมฤทธิ์จำแนกตามกลุ่มสาระการเรียนรู้
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold">
                <th className="py-2.5 px-3">กลุ่มสาระการเรียนรู้</th>
                <th className="py-2.5 px-3 text-right">จำนวนวิชา</th>
                <th className="py-2.5 px-3 text-right">ลงทะเบียน</th>
                <th className="py-2.5 px-3 text-right">ประเมินแล้ว</th>
                <th className="py-2.5 px-3 text-right">เกรดคุณภาพ (&ge;3.0)</th>
                <th className="py-2.5 px-3 text-right">ร้อยละคุณภาพ</th>
                <th className="py-2.5 px-3 text-right">ไม่ผ่าน (0/ร/มส)</th>
                <th className="py-2.5 px-3 text-right">GPA เฉลี่ย</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {departmentStats.map((dept) => (
                <tr key={dept.department} className="hover:bg-muted/30 transition-colors">
                  <td className="py-2.5 px-3 font-semibold text-foreground">
                    {dept.department}
                  </td>
                  <td className="py-2.5 px-3 text-right font-medium">{toSafeNumber(dept.courseCount)}</td>
                  <td className="py-2.5 px-3 text-right">{toSafeNumber(dept.enrolledCount).toLocaleString()}</td>
                  <td className="py-2.5 px-3 text-right font-medium">
                    {toSafeNumber(dept.evaluatedCount).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400 font-semibold">
                    {toSafeNumber(dept.qualityCount).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                    {toSafeNumber(dept.qualityPercentage).toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-rose-600 dark:text-rose-400">
                    {toSafeNumber(dept.failureCount).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-brand-600 dark:text-brand-400 text-sm">
                    {toSafeNumber(dept.averageGPA).toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
