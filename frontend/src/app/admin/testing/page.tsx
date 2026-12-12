'use client'

import * as React from 'react'
import Link from 'next/link'
import { DashboardShell } from '@/components/dashboard-shell'
import { RoleGuard } from '@/components/role-guard'
import { fetchApi } from '@/lib/api'
import { copyTextToClipboard } from '@/lib/clipboard'
import { useSession } from '@/lib/auth-client'
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Database,
  Eraser,
  FlaskConical,
  GraduationCap,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'

interface ReadinessCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

interface TestingStatusResponse {
  counts: {
    users: number
    students: number
    courses: number
    enrollments: number
    scores: number
    verifications: number
    terms: number
    advisors: number
    rooms: number
  }
  demoCounts: {
    users: number
    students: number
    courses: number
    enrollments: number
  }
  activeTerm: {
    id: string
    year: number
    semester: number
  } | null
  checks: ReadinessCheck[]
}

interface DemoCredential {
  email: string
  name: string
  role: string
  department: string
  temporaryPassword: string
}

const UAT_STEPS = [
  {
    step: 1,
    title: 'ตรวจสอบรายชื่อนักเรียน & การเรียงเลขที่ SGS',
    detail: 'ดูรายชื่อนักเรียนทดสอบ (990001–990030) ห้อง 4.1–4.2 และทดลองเพิ่ม/นำเข้านักเรียนหรือกดปุ่ม "เรียงเลขที่ SGS"',
    href: '/admin/students',
    linkLabel: 'เปิดหน้าบัญชีนักเรียน'
  },
  {
    step: 2,
    title: 'ทดลองกรอกคะแนน & วางคะแนนจาก Excel (Ctrl+V)',
    detail: 'เปิดรายวิชา ค99101 [TEST] คณิตศาสตร์พื้นฐาน เพื่อทดสอบกรอกคะแนน, Copy-Paste จาก Excel, Undo, AutoSGS และพิมพ์ ปพ.5',
    href: '/courses',
    linkLabel: 'เปิดหน้ารายวิชา'
  },
  {
    step: 3,
    title: 'ทดลองตรวจรับรองโดยหัวหน้ากลุ่มสาระฯ',
    detail: 'ตรวจสอบรายวิชา ว99101 [TEST] วิทยาศาสตร์กายภาพ ที่ครูส่งตรวจระยะที่ 1 แล้ว พร้อมลองอนุมัติหรือส่งกลับแก้ไข',
    href: '/dept-head',
    linkLabel: 'เปิดหน้าหัวหน้ากลุ่มสาระฯ'
  },
  {
    step: 4,
    title: 'ทดลองอนุมัติ, ปลดล็อก & รายงานฝ่ายวิชาการ',
    detail: 'ตรวจรายวิชา ท99101 [TEST] ที่ขอปลดล็อก พร้อมดูรายงานผลสัมฤทธิ์, นักเรียนกลุ่มเฝ้าระวัง (0/ร/มส) และความครบถ้วน ปพ.5',
    href: '/academic',
    linkLabel: 'เปิดหน้าฝ่ายวิชาการ'
  },
  {
    step: 5,
    title: 'ทดลองมุมมองครูที่ปรึกษา',
    detail: 'ดูสถิตินักเรียนรายห้อง 4.1 กลุ่มภาษาที่ 3 วิชาเลือก และสถานะนักเรียนย้ายออก (990015)',
    href: '/advisor',
    linkLabel: 'เปิดหน้าครูที่ปรึกษา'
  },
  {
    step: 6,
    title: 'ล้างข้อมูลทดสอบก่อนเปิดใช้งานจริง',
    detail: 'เมื่อทดสอบครบทุกขั้นตอนแล้ว กดปุ่ม "ล้างเฉพาะข้อมูลทดสอบ" เพื่อนำบัญชี นักเรียน และรายวิชา [TEST] ออกทั้งหมด',
    href: '#clean-demo-section',
    linkLabel: 'ไปที่ปุ่มล้างข้อมูลทดสอบ'
  }
]

export default function AdminTestingPage() {
  const { data: session, isPending: isSessionPending } = useSession()
  const userRole = ((session?.user as { role?: string })?.role || '').toUpperCase()
  const canAccess = ['SUPER_ADMIN', 'ADMIN', 'ACADEMIC'].includes(userRole)
  const isSuperAdmin = userRole === 'SUPER_ADMIN'

  const [statusData, setStatusData] = React.useState<TestingStatusResponse | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)
  const [isSeeding, setIsSeeding] = React.useState(false)
  const [isCleaningDemo, setIsCleaningDemo] = React.useState(false)
  const [demoCredentials, setDemoCredentials] = React.useState<DemoCredential[]>([])

  // Pre-Production Wipe (SUPER_ADMIN only)
  const [resetCourses, setResetCourses] = React.useState(true)
  const [resetStudents, setResetStudents] = React.useState(false)
  const [resetAdvisors, setResetAdvisors] = React.useState(false)
  const [resetTerms, setResetTerms] = React.useState(false)
  const [resetNonAdmins, setResetNonAdmins] = React.useState(false)
  const [confirmText, setConfirmText] = React.useState('')
  const [isResettingProd, setIsResettingProd] = React.useState(false)

  const loadStatus = React.useCallback(async () => {
    setIsLoading(true)
    try {
      const res = await fetchApi<TestingStatusResponse>('/api/admin/testing/status')
      setStatusData(res)
    } catch (err) {
      toast.error((err as Error).message || 'ไม่สามารถโหลดสถานะระบบได้')
    } finally {
      setIsLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (isSessionPending || !canAccess) return
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadStatus()
    })
    return () => {
      cancelled = true
    }
  }, [isSessionPending, canAccess, loadStatus])

  const handleSeedDemo = async () => {
    setIsSeeding(true)
    try {
      const res = await fetchApi<{
        message: string
        summary?: {
          createdUsers: number
          createdStudents: number
          createdCourses: number
        }
        demoCredentials?: DemoCredential[]
      }>('/api/admin/testing/seed-demo', {
        method: 'POST'
      })
      toast.success(res.message || 'สร้างชุดข้อมูลทดสอบสำเร็จ')
      if (res.demoCredentials && res.demoCredentials.length > 0) {
        setDemoCredentials(res.demoCredentials)
      }
      await loadStatus()
    } catch (err) {
      toast.error((err as Error).message || 'ไม่สามารถสร้างชุดข้อมูลทดสอบได้')
    } finally {
      setIsSeeding(false)
    }
  }

  const handleCleanDemo = async () => {
    setIsCleaningDemo(true)
    try {
      const res = await fetchApi<{
        message: string
        deleted?: {
          courses: number
          students: number
          users: number
        }
      }>('/api/admin/testing/clean-demo', {
        method: 'POST'
      })
      const d = res.deleted
      toast.success(
        `ล้างข้อมูลทดสอบเรียบร้อย (ลบวิชา ${d?.courses ?? 0}, นักเรียน ${d?.students ?? 0}, บัญชีทดสอบ ${d?.users ?? 0})`
      )
      setDemoCredentials([])
      await loadStatus()
    } catch (err) {
      toast.error((err as Error).message || 'ไม่สามารถล้างข้อมูลทดสอบได้')
    } finally {
      setIsCleaningDemo(false)
    }
  }

  const handleCopyCredential = async (cred: DemoCredential) => {
    const text = `Email: ${cred.email}\nPassword: ${cred.temporaryPassword}\nRole: ${cred.role}`
    const ok = await copyTextToClipboard(text)
    if (ok) {
      toast.success(`คัดลอกข้อมูลเข้าสู่ระบบของ ${cred.email} แล้ว`)
    } else {
      toast.error('ไม่สามารถคัดลอกลงคลิปบอร์ดได้')
    }
  }

  const handleResetProduction = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isSuperAdmin) return
    if (confirmText.trim() !== 'RESET-NEWTEA') {
      toast.error('กรุณาพิมพ์ RESET-NEWTEA ให้ตรงกันเพื่อยืนยัน')
      return
    }
    if (!resetCourses && !resetStudents && !resetAdvisors && !resetTerms && !resetNonAdmins) {
      toast.error('กรุณาเลือกอย่างน้อย 1 รายการที่ต้องการล้างข้อมูล')
      return
    }

    setIsResettingProd(true)
    try {
      const res = await fetchApi<{
        message: string
        deleted?: Record<string, number>
      }>('/api/admin/testing/reset-production', {
        method: 'POST',
        body: JSON.stringify({
          confirmText: confirmText.trim(),
          resetCourses,
          resetStudents,
          resetAdvisors,
          resetTerms,
          resetNonAdmins
        })
      })
      toast.success(res.message || 'ล้างข้อมูลเตรียมขึ้นระบบจริงเรียบร้อยแล้ว')
      setConfirmText('')
      setDemoCredentials([])
      await loadStatus()
    } catch (err) {
      toast.error((err as Error).message || 'ไม่สามารถล้างข้อมูลระบบได้')
    } finally {
      setIsResettingProd(false)
    }
  }

  const totalDemoItems =
    (statusData?.demoCounts.users ?? 0) +
    (statusData?.demoCounts.students ?? 0) +
    (statusData?.demoCounts.courses ?? 0)

  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN', 'ADMIN', 'ACADEMIC']}>
      <DashboardShell
        title="ศูนย์ทดสอบระบบ & ล้างข้อมูล"
        description="ตรวจสอบความพร้อมก่อนใช้งานจริง จำลองข้อมูลสำหรับฝ่ายวิชาการทดสอบ (UAT) และล้างข้อมูลทดสอบอย่างปลอดภัย"
        badge={totalDemoItems > 0 ? `มีข้อมูลทดสอบ ${totalDemoItems} รายการ` : 'ระบบสะอาด'}
        actions={
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-brand-500 ${isLoading ? 'animate-spin' : ''}`} />
            <span>รีเฟรชสถานะ</span>
          </button>
        }
      >
        <div className="space-y-6">
          {/* Warning Banner when Demo Data exists */}
          {totalDemoItems > 0 && (
            <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                    ระบบกำลังมีข้อมูลทดสอบจำลองค้างอยู่ ({statusData?.demoCounts.courses ?? 0} รายวิชา,{' '}
                    {statusData?.demoCounts.students ?? 0} นักเรียน, {statusData?.demoCounts.users ?? 0} บัญชีทดสอบ)
                  </p>
                  <p className="text-xs text-amber-800/90 dark:text-amber-300/80">
                    สามารถทดลองใช้งานได้ตามปกติ และอย่าลืมกด &quot;ล้างเฉพาะข้อมูลทดสอบ&quot; ก่อนเปิดให้ครูใช้งานจริง
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCleanDemo}
                disabled={isCleaningDemo}
                className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
              >
                {isCleaningDemo ? 'กำลังล้าง...' : 'ล้างข้อมูลทดสอบทันที'}
              </button>
            </div>
          )}

          {/* Live DB Summary Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'ผู้ใช้งานทั้งหมด', value: statusData?.counts.users ?? '-', sub: `ทดสอบ ${statusData?.demoCounts.users ?? 0}`, icon: Users },
              { label: 'นักเรียนทั้งหมด', value: statusData?.counts.students ?? '-', sub: `ทดสอบ ${statusData?.demoCounts.students ?? 0}`, icon: GraduationCap },
              { label: 'รายวิชาทั้งหมด', value: statusData?.counts.courses ?? '-', sub: `ทดสอบ ${statusData?.demoCounts.courses ?? 0}`, icon: BookOpen },
              { label: 'การลงทะเบียนเรียน', value: statusData?.counts.enrollments ?? '-', sub: `ทดสอบ ${statusData?.demoCounts.enrollments ?? 0}`, icon: Database },
              { label: 'รายการคะแนน', value: statusData?.counts.scores ?? '-', sub: `ส่งตรวจ ${statusData?.counts.verifications ?? 0}`, icon: Sparkles },
              {
                label: 'ภาคเรียนปัจจุบัน',
                value: statusData?.activeTerm ? `${statusData.activeTerm.year}/${statusData.activeTerm.semester}` : 'ยังไม่ตั้ง',
                sub: `ทั้งหมด ${statusData?.counts.terms ?? 0} เทอม`,
                icon: ShieldCheck
              }
            ].map((item) => {
              const IconComp = item.icon
              return (
                <div key={item.label} className="p-4 rounded-2xl border border-border bg-card shadow-2xs space-y-1">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{item.label}</span>
                    <IconComp className="w-4 h-4 text-brand-500 shrink-0" />
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-foreground">{item.value}</div>
                  <div className="text-[11px] text-muted-foreground">{item.sub}</div>
                </div>
              )
            })}
          </div>

          {/* Section 1: Go-Live Readiness Checklist */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-foreground">ตรวจสอบความพร้อมก่อนเปิดใช้งานจริง (Go-Live Checklist)</h2>
                <p className="text-xs text-muted-foreground">ตรวจสอบโครงสร้างพื้นฐาน ฐานข้อมูล สิทธิ์ไฟล์ และการตั้งค่าที่จำเป็น</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(statusData?.checks || []).map((chk) => (
                <div
                  key={chk.id}
                  className="p-3.5 rounded-xl border border-border bg-background/60 flex items-start gap-3"
                >
                  {chk.status === 'pass' ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : chk.status === 'warn' ? (
                    <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-bold text-foreground">{chk.label}</div>
                    <div className="text-[11px] text-muted-foreground leading-relaxed">{chk.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 2: Demo Sandbox & UAT Guide */}
          <section id="clean-demo-section" className="rounded-2xl border border-border bg-card p-5 shadow-2xs space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
                  <FlaskConical className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-foreground">ชุดจำลองข้อมูลทดสอบสำหรับฝ่ายวิชาการ (Demo Sandbox)</h2>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    สร้างบัญชีทดสอบ 4 บทบาท, นักเรียนจำลอง 30 คน (รหัส <code className="font-mono">990001–990030</code> ห้อง 4.1–4.2) และรายวิชา <code className="font-mono">[TEST]</code> 4 วิชา
                    ครอบคลุมคะแนน เกรด 0/ร/มส การส่งตรวจ 3 ระยะ และคำขอปลดล็อก — เมื่อกดล้างจะลบเฉพาะข้อมูลจำลองนี้เท่านั้น
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={isSeeding}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className={`w-4 h-4 ${isSeeding ? 'animate-spin' : ''}`} />
                  <span>{isSeeding ? 'กำลังสร้างข้อมูลทดสอบ...' : 'สร้างชุดข้อมูลทดสอบ'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCleanDemo}
                  disabled={isCleaningDemo || totalDemoItems === 0}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Eraser className="w-4 h-4" />
                  <span>{isCleaningDemo ? 'กำลังล้าง...' : 'ล้างเฉพาะข้อมูลทดสอบ'}</span>
                </button>
              </div>
            </div>

            {/* Generated Demo Credentials */}
            {demoCredentials.length > 0 && (
              <div className="p-4 rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50/40 dark:bg-brand-950/20 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-brand-700 dark:text-brand-300">
                  <KeyRound className="w-4 h-4" />
                  <span>บัญชีทดสอบที่สร้าง (รหัสผ่านชั่วคราวแสดงครั้งเดียว — กดคัดลอกเพื่อใช้ทดสอบสลับบทบาท)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {demoCredentials.map((cred) => (
                    <div
                      key={cred.email}
                      className="p-3 rounded-xl border border-border bg-card flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-foreground truncate">{cred.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono font-semibold text-foreground">
                            {cred.role}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-muted-foreground truncate">{cred.email}</div>
                        <div className="text-[11px] font-mono text-brand-600 dark:text-brand-400">
                          Pass: <strong>{cred.temporaryPassword}</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyCredential(cred)}
                        className="shrink-0 p-2 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                        title="คัดลอก Email และ Password"
                      >
                        <ClipboardCopy className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 6-Step UAT Guide */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                ลำดับการทดสอบสำหรับฝ่ายวิชาการ (UAT Checklist)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {UAT_STEPS.map((s) => (
                  <div key={s.step} className="p-3.5 rounded-xl border border-border bg-background/60 flex flex-col justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-brand-500 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                          {s.step}
                        </span>
                        <span className="text-xs font-bold text-foreground leading-snug">{s.title}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">{s.detail}</p>
                    </div>
                    <Link
                      href={s.href}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      <span>{s.linkLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Section 3: Pre-Production Wipe (SUPER_ADMIN ONLY) */}
          {isSuperAdmin ? (
            <section className="rounded-2xl border border-red-300 dark:border-red-900 bg-card p-5 shadow-2xs space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-red-700 dark:text-red-400">
                    ล้างข้อมูลเตรียมขึ้นระบบจริง (Pre-Production Wipe — SUPER_ADMIN เท่านั้น)
                  </h2>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    ใช้เมื่อทดสอบระบบเสร็จสิ้นและต้องการล้างข้อมูลทดลองทั้งหมดเพื่อเริ่มต้นเปิดใช้งานจริง (การดำเนินการนี้ไม่สามารถย้อนกลับได้ แนะนำให้สำรองฐานข้อมูลก่อนเสมอ)
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/20 text-xs text-emerald-800 dark:text-emerald-300">
                <strong>ข้อมูลที่ระบบจะเก็บรักษาไว้เสมอ (ไม่ถูกลบ):</strong> บัญชีผู้ดูแลระบบสูงสุด (<code className="font-mono">SUPER_ADMIN</code>) และบัญชีที่คุณกำลังล็อกอิน, โครงสร้างห้องเรียน 48 ห้อง, และการตั้งค่าสถานศึกษา/ธีมสี/เกณฑ์ 3 ด้าน
              </div>

              <form onSubmit={handleResetProduction} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-border bg-background/60 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetCourses}
                      onChange={(e) => setResetCourses(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-foreground">ล้างรายวิชา คะแนน และไฟล์แนบ ปพ.5</strong>
                      <span className="text-[11px] text-muted-foreground">ลบ courses, score_columns, enrollments, scores, evaluations, verifications</span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-border bg-background/60 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetStudents}
                      onChange={(e) => setResetStudents(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-foreground">ล้างข้อมูลนักเรียนทั้งหมด</strong>
                      <span className="text-[11px] text-muted-foreground">ลบ students, course_enrollments และ student_audit_logs</span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-border bg-background/60 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetAdvisors}
                      onChange={(e) => setResetAdvisors(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-foreground">ล้างการแต่งตั้งครูที่ปรึกษา</strong>
                      <span className="text-[11px] text-muted-foreground">ลบ room_advisors ทั้งหมด (ไม่ลบบัญชีครู)</span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-border bg-background/60 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetTerms}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setResetTerms(checked)
                        if (checked) setResetCourses(true)
                      }}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-foreground">ล้างปีการศึกษา & กำหนดการตรวจ 3 ระยะ</strong>
                      <span className="text-[11px] text-muted-foreground">ลบ academic_terms และ milestones (บังคับล้างรายวิชาด้วย)</span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-red-300/70 dark:border-red-900 bg-red-50/30 dark:bg-red-950/20 cursor-pointer sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={resetNonAdmins}
                      onChange={(e) => setResetNonAdmins(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-red-700 dark:text-red-400">ล้างบัญชีผู้ใช้ทั่วไปทั้งหมด (ยกเว้น SUPER_ADMIN)</strong>
                      <span className="text-[11px] text-muted-foreground">ลบบัญชี ADMIN / ACADEMIC / DEPT_HEAD / TEACHER / ADVISOR ที่ไม่ได้เป็นเจ้าของรายวิชาคงเหลือ</span>
                    </span>
                  </label>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 pt-2 border-t border-border">
                  <div className="flex-1 space-y-1">
                    <label htmlFor="reset-confirm-input" className="text-xs font-semibold text-foreground block">
                      พิมพ์ <code className="font-mono text-red-600 dark:text-red-400">RESET-NEWTEA</code> เพื่อยืนยันการล้างข้อมูล:
                    </label>
                    <input
                      id="reset-confirm-input"
                      type="text"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      placeholder="RESET-NEWTEA"
                      className="w-full px-3 py-2 rounded-xl border border-border bg-background text-sm font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-red-500/40"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isResettingProd || confirmText.trim() !== 'RESET-NEWTEA'}
                    className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{isResettingProd ? 'กำลังล้างข้อมูล...' : 'ยืนยันล้างข้อมูลเตรียมขึ้นระบบจริง'}</span>
                  </button>
                </div>
              </form>
            </section>
          ) : (
            <div className="p-4 rounded-2xl border border-border bg-muted/30 flex items-center gap-3 text-xs text-muted-foreground">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                ส่วน <strong>ล้างข้อมูลเตรียมขึ้นระบบจริง (Pre-Production Wipe)</strong> ถูกจำกัดสิทธิ์เฉพาะผู้ดูแลระบบสูงสุด (<strong>SUPER_ADMIN</strong>) เท่านั้น
              </span>
            </div>
          )}
        </div>
      </DashboardShell>
    </RoleGuard>
  )
}
