'use client'

import * as React from 'react'
import { useBrandingStore } from '@/lib/branding-store'
import { toSafeArray, toSafeNumber } from '@/lib/academic-utils'
import { useT } from '@/lib/i18n'
import {
  Printer,
  X,
  FileText,
  Award,
  AlertTriangle,
  CheckCircle2,
  GraduationCap
} from 'lucide-react'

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

interface DepartmentCompliance {
  department: string
  totalCourses: number
  round1Submitted: number
  round2Submitted: number
  round3Submitted: number
  sgsTransferred: number
  submissionRate: number
  pp5Completed: number
}

interface AcademicExecutiveBriefingModalProps {
  isOpen: boolean
  onClose: () => void
  year: number
  semester: number
  performanceData?: {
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
  } | null
  atRiskData?: {
    totalAtRiskRecords: number
    countGrade0: number
    countGradeR: number
    countGradeMs: number
    countGradeMp: number
    countLowAttendance: number
  } | null
  complianceData?: {
    totalCourses: number
    totalSubmittedR1: number
    totalSubmittedR2: number
    totalSubmittedR3: number
    totalSGSTransferred: number
    overallSubmitRate: number
    departmentStats: DepartmentCompliance[]
  } | null
}

export function AcademicExecutiveBriefingModal({
  isOpen,
  onClose,
  year,
  semester,
  performanceData,
  atRiskData,
  complianceData
}: AcademicExecutiveBriefingModalProps) {
  const { schoolName, siteLogo, directorName, directorTitle } = useBrandingStore()
  const { t, locale } = useT()

  if (!isOpen) return null

  const handlePrint = () => {
    window.print()
  }

  const dist = performanceData?.distribution || {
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

  const totalEvaluated = toSafeNumber(performanceData?.totalEvaluated)
  const avgGPA = toSafeNumber(performanceData?.averageGPA)
  const qualityPct = toSafeNumber(performanceData?.qualityPercentage)
  const totalCourses = toSafeNumber(performanceData?.totalCourses || complianceData?.totalCourses)
  const totalFailures = toSafeNumber(performanceData?.totalFailureCount)
  const failPct = totalEvaluated > 0 ? (totalFailures / totalEvaluated) * 100 : 0
  const gradeLevelStats = toSafeArray(performanceData?.gradeLevelStats)
  const complianceDeptStats = toSafeArray(complianceData?.departmentStats)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-background/80 backdrop-blur-sm overflow-y-auto print:p-0 print:bg-white print:static print:overflow-visible">
      {/* Modal Dialog Card */}
      <div className="relative w-full max-w-5xl max-h-[92vh] flex flex-col rounded-3xl border border-border bg-card shadow-2xl overflow-hidden my-auto print:border-none print:shadow-none print:max-h-none print:overflow-visible print:w-full print:max-w-none print:static">
        {/* Modal Top Control Bar (Hidden on print) */}
        <div className="no-print sticky top-0 z-10 flex items-center justify-between px-5 py-3.5 border-b border-border bg-card/95 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-foreground">
                  {t.academic.briefingModalTitle}
                </h2>
                {locale === 'en' && (
                  <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-medium">
                    {t.printToolbar.officialThaiNote}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {t.common.semester} {semester} {t.common.academicYear} {year}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs transition-all shadow-sm cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>{t.academic.briefingPrintBtn}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition-all cursor-pointer"
              title={t.common.close}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Printable Sheet Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-muted/20 print:p-0 print:bg-white print:overflow-visible">
          <div
            id="executive-briefing-sheet"
            className="print-fill-page w-full max-w-4xl mx-auto bg-card border border-border/80 rounded-2xl p-6 sm:p-10 shadow-sm text-foreground print:bg-white print:text-black print:border-none print:shadow-none print:p-0"
          >
            {/* 1. Official Header */}
            <div className="text-center pb-6 border-b border-border/80">
              {siteLogo ? (
                <img
                  src={siteLogo}
                  alt="School Logo"
                  className="w-16 h-16 mx-auto mb-2 object-contain"
                />
              ) : (
                <div className="w-14 h-14 mx-auto mb-2 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center font-bold text-xl border border-brand-200">
                  ต.อ.น.
                </div>
              )}
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
                {schoolName || 'โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ จังหวัดพิษณุโลก'}
              </h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                สำนักงานเขตพื้นที่การศึกษามัธยมศึกษาพิษณุโลก อุตรดิตถ์
              </p>
              <div className="mt-3 inline-block px-4 py-1 rounded-full bg-brand-50 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300 font-bold text-xs sm:text-sm">
                บันทึกข้อความสรุปผลการประเมินผลการเรียนรู้และการส่งผลการเรียน
              </div>
              <p className="text-xs font-semibold text-foreground mt-2">
                ประจำภาคเรียนที่ {semester} ปีการศึกษา {year}
              </p>
            </div>

            {/* 2. Key Executive Summary Cards */}
            <div className="mt-6">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-brand-600" />
                <span>1. สรุปภาพรวมผลสัมฤทธิ์ทางการเรียนและเกณฑ์คุณภาพ</span>
              </h3>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl border border-border bg-muted/20">
                  <span className="text-[11px] text-muted-foreground">เกรดเฉลี่ย GPA รวม</span>
                  <div className="mt-1 text-2xl font-extrabold text-foreground">{avgGPA.toFixed(2)}</div>
                  <span className="text-[10px] text-muted-foreground">จาก 4.00</span>
                </div>
                <div className="p-3 rounded-xl border border-border bg-muted/20">
                  <span className="text-[11px] text-muted-foreground">ร้อยละเกรดคุณภาพ (&ge;3.00)</span>
                  <div className="mt-1 text-2xl font-extrabold text-emerald-600">{qualityPct.toFixed(1)}%</div>
                  <span className="text-[10px] text-muted-foreground">เกณฑ์มาตรฐาน สมศ./สพฐ.</span>
                </div>
                <div className="p-3 rounded-xl border border-border bg-muted/20">
                  <span className="text-[11px] text-muted-foreground">นักเรียนประเมินแล้ว</span>
                  <div className="mt-1 text-2xl font-extrabold text-foreground">
                    {totalEvaluated.toLocaleString()}
                  </div>
                  <span className="text-[10px] text-muted-foreground">จากทั้งหมด {totalCourses} วิชา</span>
                </div>
                <div className="p-3 rounded-xl border border-border bg-muted/20">
                  <span className="text-[11px] text-muted-foreground">ไม่ผ่านเกณฑ์ (0/ร/มส)</span>
                  <div className="mt-1 text-2xl font-extrabold text-rose-600">
                    {totalFailures.toLocaleString()}
                  </div>
                  <span className="text-[10px] text-muted-foreground">คิดเป็น {failPct.toFixed(1)}%</span>
                </div>
              </div>

              {/* Grade Distribution Micro Table */}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-center text-xs border border-border">
                  <thead>
                    <tr className="bg-muted/40 font-bold border-b border-border">
                      <th className="py-1.5 px-2">เกรด 4</th>
                      <th className="py-1.5 px-2">เกรด 3.5</th>
                      <th className="py-1.5 px-2">เกรด 3</th>
                      <th className="py-1.5 px-2">เกรด 2.5</th>
                      <th className="py-1.5 px-2">เกรด 2</th>
                      <th className="py-1.5 px-2">เกรด 1.5</th>
                      <th className="py-1.5 px-2">เกรด 1</th>
                      <th className="py-1.5 px-2 text-rose-600">เกรด 0</th>
                      <th className="py-1.5 px-2 text-amber-600">ร</th>
                      <th className="py-1.5 px-2 text-purple-600">มส</th>
                      <th className="py-1.5 px-2 text-teal-600">ผ</th>
                      <th className="py-1.5 px-2 text-rose-600">มผ</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="divide-x divide-border">
                      <td className="py-1.5 px-2 font-semibold">{dist.grade4}</td>
                      <td className="py-1.5 px-2 font-semibold">{dist.grade35}</td>
                      <td className="py-1.5 px-2 font-semibold">{dist.grade3}</td>
                      <td className="py-1.5 px-2 font-semibold">{dist.grade25}</td>
                      <td className="py-1.5 px-2 font-semibold">{dist.grade2}</td>
                      <td className="py-1.5 px-2 font-semibold">{dist.grade15}</td>
                      <td className="py-1.5 px-2 font-semibold">{dist.grade1}</td>
                      <td className="py-1.5 px-2 font-bold text-rose-600">{dist.grade0}</td>
                      <td className="py-1.5 px-2 font-bold text-amber-600">{dist.gradeR}</td>
                      <td className="py-1.5 px-2 font-bold text-purple-600">{dist.gradeMs}</td>
                      <td className="py-1.5 px-2 font-semibold text-teal-600">{dist.gradeP}</td>
                      <td className="py-1.5 px-2 font-bold text-rose-600">{dist.gradeMp}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* 3. Grade Level Breakdown */}
            <div className="mt-6 avoid-break">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
                <GraduationCap className="w-3.5 h-3.5 text-brand-600" />
                <span>2. ผลสัมฤทธิ์จำแนกตามระดับชั้น (ม.4 - ม.6)</span>
              </h3>
              <table className="w-full text-left text-xs border border-border">
                <thead>
                  <tr className="bg-muted/40 font-bold border-b border-border">
                    <th className="py-1.5 px-3">ระดับชั้น</th>
                    <th className="py-1.5 px-3 text-right">จำนวนวิชา</th>
                    <th className="py-1.5 px-3 text-right">ประเมินแล้ว</th>
                    <th className="py-1.5 px-3 text-right">เกรดคุณภาพ (&ge;3.0)</th>
                    <th className="py-1.5 px-3 text-right">ร้อยละคุณภาพ</th>
                    <th className="py-1.5 px-3 text-right">ไม่ผ่าน (0/ร/มส)</th>
                    <th className="py-1.5 px-3 text-right">GPA เฉลี่ย</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {gradeLevelStats.map((gl) => (
                    <tr key={gl.gradeLevel}>
                      <td className="py-1.5 px-3 font-semibold">มัธยมศึกษาปีที่ {gl.gradeLevel}</td>
                      <td className="py-1.5 px-3 text-right">{toSafeNumber(gl.courseCount)}</td>
                      <td className="py-1.5 px-3 text-right">{toSafeNumber(gl.evaluatedCount).toLocaleString()}</td>
                      <td className="py-1.5 px-3 text-right text-emerald-600 font-semibold">{toSafeNumber(gl.qualityCount).toLocaleString()}</td>
                      <td className="py-1.5 px-3 text-right font-bold text-emerald-600">{toSafeNumber(gl.qualityPercentage).toFixed(1)}%</td>
                      <td className="py-1.5 px-3 text-right text-rose-600 font-semibold">{toSafeNumber(gl.failureCount)}</td>
                      <td className="py-1.5 px-3 text-right font-extrabold text-brand-600">{toSafeNumber(gl.averageGPA).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 4. At-Risk Summary */}
            <div className="mt-6 avoid-break">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                <span>3. สรุปกลุ่มนักเรียนที่ต้องเฝ้าระวังและช่วยเหลือเร่งด่วน</span>
              </h3>
              <div className="p-3.5 rounded-xl border border-border bg-muted/10 grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                <div className="border-r border-border last:border-none">
                  <span className="text-[11px] text-muted-foreground">ผลการเรียน 0</span>
                  <div className="text-lg font-bold text-rose-600">{atRiskData?.countGrade0 || 0} รายการ</div>
                </div>
                <div className="border-r border-border last:border-none">
                  <span className="text-[11px] text-muted-foreground">ผลการเรียน ร</span>
                  <div className="text-lg font-bold text-amber-600">{atRiskData?.countGradeR || 0} รายการ</div>
                </div>
                <div className="border-r border-border last:border-none">
                  <span className="text-[11px] text-muted-foreground">ผลการเรียน มส</span>
                  <div className="text-lg font-bold text-purple-600">{atRiskData?.countGradeMs || 0} รายการ</div>
                </div>
                <div className="border-r border-border last:border-none">
                  <span className="text-[11px] text-muted-foreground">ผลการเรียน มผ</span>
                  <div className="text-lg font-bold text-red-600">{atRiskData?.countGradeMp || 0} รายการ</div>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground">เวลาเรียน &lt; 80%</span>
                  <div className="text-lg font-bold text-orange-600">{atRiskData?.countLowAttendance || 0} รายการ</div>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground italic">
                * แนวทางดำเนินงาน: จัดส่งบัญชีรายชื่อให้นายทะเบียนและหัวหน้ากลุ่มสาระการเรียนรู้เพื่อเปิดรอบสอบแก้ตัวและสอนซ่อมเสริมตามกำหนดการฝ่ายวิชาการ
              </p>
            </div>

            {/* 5. Compliance & PP5 Completeness */}
            <div className="mt-6 avoid-break">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-brand-600" />
                <span>4. สรุปการส่งผลการเรียนและการจัดทำเอกสาร ปพ.5</span>
              </h3>
              <div className="text-xs space-y-1 mb-3">
                <div className="flex items-center justify-between">
                  <span>อัตราการส่งผลการเรียนระยะที่ 3 (ปลายภาค):</span>
                  <span className="font-bold text-foreground">
                    {complianceData?.totalSubmittedR3 || 0} / {totalCourses} วิชา ({complianceData?.overallSubmitRate || 0}%)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>การนำเข้าข้อมูลระบบ SGS ของโรงเรียน:</span>
                  <span className="font-bold text-teal-600">
                    {complianceData?.totalSGSTransferred || 0} / {totalCourses} วิชา
                  </span>
                </div>
              </div>

              {/* Department Table */}
              <table className="w-full text-left text-[11px] border border-border">
                <thead>
                  <tr className="bg-muted/40 font-bold border-b border-border">
                    <th className="py-1 px-2">กลุ่มสาระการเรียนรู้</th>
                    <th className="py-1 px-2 text-right">วิชาทั้งหมด</th>
                    <th className="py-1 px-2 text-right">ส่งระยะ 3</th>
                    <th className="py-1 px-2 text-right">นำเข้า SGS</th>
                    <th className="py-1 px-2 text-right">ปพ.5 ครบถ้วน</th>
                    <th className="py-1 px-2 text-right">ร้อยละการส่ง</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {complianceDeptStats.map((d) => (
                    <tr key={d.department}>
                      <td className="py-1 px-2 font-medium">{d.department}</td>
                      <td className="py-1 px-2 text-right">{toSafeNumber(d.totalCourses)}</td>
                      <td className="py-1 px-2 text-right">{toSafeNumber(d.round3Submitted)}</td>
                      <td className="py-1 px-2 text-right">{toSafeNumber(d.sgsTransferred)}</td>
                      <td className="py-1 px-2 text-right font-semibold text-brand-600">{toSafeNumber(d.pp5Completed)}</td>
                      <td className="py-1 px-2 text-right font-bold">{toSafeNumber(d.submissionRate).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 6. Official 3-Column Signatures Block */}
            <div className="mt-10 pt-6 border-t border-border avoid-break">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 text-center text-xs">
                {/* 1. Head of Measurement & Assessment */}
                <div className="flex flex-col items-center">
                  <p className="font-medium text-muted-foreground mb-8">ผู้จัดทำและสรุปรายงาน</p>
                  <p className="font-semibold text-foreground">
                    ลงชื่อ ............................................................
                  </p>
                  <p className="mt-1 text-muted-foreground">(............................................................)</p>
                  <p className="font-medium text-foreground mt-0.5">หัวหน้างานวัดและประเมินผลการเรียน</p>
                  <p className="text-[11px] text-muted-foreground mt-1">วันที่ ........ / .................... / ............</p>
                </div>

                {/* 2. Deputy Director of Academic Affairs */}
                <div className="flex flex-col items-center">
                  <p className="font-medium text-muted-foreground mb-8">ผู้ตรวจสอบรายงาน</p>
                  <p className="font-semibold text-foreground">
                    ลงชื่อ ............................................................
                  </p>
                  <p className="mt-1 text-muted-foreground">(............................................................)</p>
                  <p className="font-medium text-foreground mt-0.5">รองผู้อำนวยการกลุ่มบริหารวิชาการ</p>
                  <p className="text-[11px] text-muted-foreground mt-1">วันที่ ........ / .................... / ............</p>
                </div>

                {/* 3. School Director */}
                <div className="flex flex-col items-center">
                  <p className="font-medium text-muted-foreground mb-8">ผู้อนุมัติผลการประเมิน</p>
                  <p className="font-semibold text-foreground">
                    ลงชื่อ ............................................................
                  </p>
                  <p className="mt-1 text-muted-foreground">({directorName || '............................................................'})</p>
                  <p className="font-bold text-foreground mt-0.5">{directorTitle || 'ผู้อำนวยการโรงเรียนเตรียมอุดมศึกษา ภาคเหนือ'}</p>
                  <p className="text-[11px] text-muted-foreground mt-1">วันที่ ........ / .................... / ............</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
