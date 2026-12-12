'use client'

import * as React from 'react'
import { DashboardShell } from '@/components/dashboard-shell'
import { RoleGuard } from '@/components/role-guard'
import { fetchApi } from '@/lib/api'
import { DEPARTMENTS } from '@/lib/constants'
import { authClient, useSession } from '@/lib/auth-client'
import {
  User as UserIcon,
  Mail,
  Shield,
  Building,
  KeyRound,
  Save,
  Eye,
  EyeOff,
  CheckCircle2,
  BookOpen,
  MonitorSmartphone,
  GraduationCap,
  RefreshCw,
  AlertCircle
} from 'lucide-react'
import { toast } from 'sonner'

interface ProfileUser {
  id: string
  name: string
  email: string
  image?: string
  role: string
  department?: string
  createdAt?: string
}

interface MeResponse {
  user: ProfileUser
  isAdvisor?: boolean
  advisorRooms?: string[]
  providers?: string[]
  hasPassword?: boolean
  teachingCourseCount?: number
  activeSessionCount?: number
}

const ROLE_META: Record<string, { label: string, badgeClass: string }> = {
  SUPER_ADMIN: {
    label: 'ผู้ดูแลระบบสูงสุด (SUPER_ADMIN)',
    badgeClass: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
  },
  ADMIN: {
    label: 'ผู้ดูแลระบบ (ADMIN)',
    badgeClass: 'bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-800'
  },
  ACADEMIC: {
    label: 'ฝ่ายวิชาการ (ACADEMIC)',
    badgeClass: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
  },
  DEPT_HEAD: {
    label: 'หัวหน้ากลุ่มสาระฯ (DEPT_HEAD)',
    badgeClass: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
  },
  ADVISOR: {
    label: 'ครูที่ปรึกษา (ADVISOR)',
    badgeClass: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
  },
  TEACHER: {
    label: 'ครูผู้สอน (TEACHER)',
    badgeClass: 'bg-muted text-muted-foreground border-border'
  }
}

export default function UserProfilePage() {
  const { refetch: refetchSession } = useSession()
  const [isLoading, setIsLoading] = React.useState(true)
  const [profile, setProfile] = React.useState<MeResponse | null>(null)

  const [name, setName] = React.useState('')
  const [department, setDepartment] = React.useState('')
  const [isSavingProfile, setIsSavingProfile] = React.useState(false)

  const [currentPassword, setCurrentPassword] = React.useState('')
  const [newPassword, setNewPassword] = React.useState('')
  const [confirmPassword, setConfirmPassword] = React.useState('')
  const [showCurrentPw, setShowCurrentPw] = React.useState(false)
  const [showNewPw, setShowNewPw] = React.useState(false)
  const [isSavingPassword, setIsSavingPassword] = React.useState(false)

  const loadProfile = React.useCallback(async () => {
    setIsLoading(true)
    try {
      const res = await fetchApi<MeResponse>('/api/users/me')
      setProfile(res)
      setName(res.user?.name || '')
      setDepartment(res.user?.department || '')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลโปรไฟล์ได้'
      toast.error(msg)
    } finally {
      setIsLoading(false)
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadProfile()
    })
    return () => {
      cancelled = true
    }
  }, [loadProfile])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      toast.error('กรุณาระบุชื่อ-สกุล')
      return
    }
    setIsSavingProfile(true)
    try {
      const res = await fetchApi<{ message: string, user: ProfileUser }>('/api/users/me', {
        method: 'PUT',
        body: JSON.stringify({
          name: trimmedName,
          department: department.trim()
        })
      })
      setProfile((prev) => (prev ? { ...prev, user: res.user } : prev))
      setName(res.user.name)
      setDepartment(res.user.department || '')
      try {
        await authClient.getSession({ query: { disableCookieCache: true } })
        await refetchSession()
      } catch {
        // Ignore session cache refresh failure
      }
      toast.success(res.message || 'บันทึกข้อมูลโปรไฟล์สำเร็จ')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลโปรไฟล์ได้'
      toast.error(msg)
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    const hasPassword = Boolean(profile?.hasPassword)

    if (hasPassword && !currentPassword) {
      toast.error('กรุณากรอกรหัสผ่านปัจจุบัน')
      return
    }
    if (newPassword.length < 8) {
      toast.error('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร')
      return
    }
    if (newPassword !== confirmPassword) {
      toast.error('รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน')
      return
    }

    setIsSavingPassword(true)
    try {
      const res = await fetchApi<{ message: string, hasPassword?: boolean }>('/api/users/me/password', {
        method: 'PUT',
        body: JSON.stringify({
          currentPassword: hasPassword ? currentPassword : '',
          newPassword
        })
      })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setProfile((prev) => {
        if (!prev) return prev
        const nextProviders = prev.providers?.includes('credential')
          ? prev.providers
          : [...(prev.providers || []), 'credential']
        return {
          ...prev,
          hasPassword: res.hasPassword ?? true,
          providers: nextProviders,
          activeSessionCount: 1
        }
      })
      toast.success(res.message || 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนรหัสผ่านได้'
      toast.error(msg)
    } finally {
      setIsSavingPassword(false)
    }
  }

  const user = profile?.user
  const roleKey = (user?.role || 'TEACHER').toUpperCase()
  const roleMeta = ROLE_META[roleKey] || ROLE_META.TEACHER
  const providers = profile?.providers || []
  const hasGoogle = providers.includes('google')
  const hasPassword = Boolean(profile?.hasPassword)
  const advisorRooms = profile?.advisorRooms || []
  const customDept = department && !DEPARTMENTS.includes(department) ? department : ''

  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN', 'ADMIN', 'ACADEMIC', 'DEPT_HEAD', 'ADVISOR', 'TEACHER']}>
      <DashboardShell
        title="โปรไฟล์ผู้ใช้งาน"
        description="จัดการข้อมูลส่วนตัว กลุ่มสาระการเรียนรู้ และความปลอดภัยของบัญชี"
      >
        <div className="max-w-4xl mx-auto space-y-6">
          {isLoading ? (
            <div className="bg-card border border-border rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <RefreshCw className="w-6 h-6 animate-spin text-brand-500" />
              <p className="text-xs font-medium">กำลังโหลดข้อมูลโปรไฟล์...</p>
            </div>
          ) : !user ? (
            <div className="bg-card border border-border rounded-2xl p-8 flex flex-col items-center gap-3 text-center">
              <AlertCircle className="w-8 h-8 text-rose-500" />
              <p className="text-sm font-semibold text-foreground">ไม่สามารถโหลดข้อมูลผู้ใช้งานได้</p>
              <button
                type="button"
                onClick={loadProfile}
                className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold cursor-pointer"
              >
                ลองใหม่อีกครั้ง
              </button>
            </div>
          ) : (
            <>
              {/* Profile Overview Header Card */}
              <div className="bg-card border border-border rounded-2xl p-6 shadow-xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    {user.image && (user.image.startsWith('https://') || user.image.startsWith('http://') || user.image.startsWith('/uploads/')) ? (
                      <img
                        src={user.image}
                        alt={user.name}
                        className="w-16 h-16 rounded-2xl object-cover border border-border shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-2xl bg-brand-500 text-white flex items-center justify-center font-bold text-2xl shadow-sm shrink-0">
                        {user.name ? user.name.charAt(0).toUpperCase() : 'U'}
                      </div>
                    )}
                    <div className="min-w-0 space-y-1">
                      <h2 className="text-lg font-bold text-foreground truncate">{user.name}</h2>
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground truncate">
                        <Mail className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{user.email}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-lg border ${roleMeta.badgeClass}`}>
                          <Shield className="w-3 h-3 shrink-0" />
                          {roleMeta.label}
                        </span>
                        {hasGoogle && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            Google Workspace (@tn.ac.th)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Quick Summary Chips */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-border/70">
                  <div className="rounded-xl bg-muted/40 border border-border/70 px-3.5 py-2.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">รายวิชาที่รับผิดชอบ</p>
                      <p className="text-sm font-bold text-foreground">{profile?.teachingCourseCount ?? 0} รายวิชา</p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-muted/40 border border-border/70 px-3.5 py-2.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                      <GraduationCap className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] text-muted-foreground">ห้องที่ปรึกษา</p>
                      <p className="text-sm font-bold text-foreground truncate">
                        {advisorRooms.length > 0 ? advisorRooms.map((r) => `ม.${r}`).join(', ') : 'ไม่ได้เป็นครูที่ปรึกษา'}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-muted/40 border border-border/70 px-3.5 py-2.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <MonitorSmartphone className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">เซสชันที่ใช้งานอยู่</p>
                      <p className="text-sm font-bold text-foreground">{profile?.activeSessionCount ?? 1} อุปกรณ์</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Edit Personal Info Form */}
              <form onSubmit={handleSaveProfile} className="bg-card border border-border rounded-2xl p-6 shadow-xs space-y-5">
                <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-brand-50 dark:bg-brand-950/50 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
                      <UserIcon className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-foreground">ข้อมูลส่วนตัว</h3>
                      <p className="text-[11px] text-muted-foreground">แก้ไขชื่อ-สกุล และกลุ่มสาระการเรียนรู้ที่แสดงในเอกสาร ปพ.5</p>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingProfile}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold shadow-xs shadow-brand-500/20 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span>{isSavingProfile ? 'กำลังบันทึก...' : 'บันทึกข้อมูลส่วนตัว'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="profile-name" className="text-xs font-bold text-foreground">
                      ชื่อ-สกุล <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="profile-name"
                        type="text"
                        required
                        maxLength={255}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2 text-xs rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                        placeholder="ระบุชื่อ-สกุล"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="profile-department" className="text-xs font-bold text-foreground">
                      กลุ่มสาระการเรียนรู้
                    </label>
                    <div className="relative">
                      <Building className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                      <select
                        id="profile-department"
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2 text-xs rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      >
                        <option value="">-- ไม่ระบุ / ส่วนกลาง --</option>
                        {customDept && <option value={customDept}>{customDept}</option>}
                        {DEPARTMENTS.map((dept) => (
                          <option key={dept} value={dept}>
                            {dept}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-muted-foreground">อีเมลบัญชี (ไม่สามารถแก้ไขเองได้)</label>
                    <input
                      type="email"
                      value={user.email}
                      disabled
                      className="w-full px-3.5 py-2 text-xs rounded-xl bg-muted/60 border border-border text-muted-foreground cursor-not-allowed"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-muted-foreground">บทบาทสิทธิ์ (กำหนดโดย SuperAdmin)</label>
                    <input
                      type="text"
                      value={roleMeta.label}
                      disabled
                      className="w-full px-3.5 py-2 text-xs rounded-xl bg-muted/60 border border-border text-muted-foreground cursor-not-allowed"
                    />
                  </div>
                </div>
              </form>

              {/* Security & Password Form */}
              <form onSubmit={handleChangePassword} className="bg-card border border-border rounded-2xl p-6 shadow-xs space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-foreground">
                        {hasPassword ? 'เปลี่ยนรหัสผ่าน' : 'ตั้งรหัสผ่านเสริมสำหรับบัญชี Google SSO'}
                      </h3>
                      <p className="text-[11px] text-muted-foreground">
                        {hasPassword
                          ? 'เมื่อเปลี่ยนรหัสผ่าน ระบบจะออกจากระบบบนอุปกรณ์อื่นทั้งหมดโดยอัตโนมัติ'
                          : 'บัญชีนี้เข้าสู่ระบบด้วย Google Workspace (@tn.ac.th) อยู่แล้ว สามารถตั้งรหัสผ่านเสริมเพื่อใช้ล็อกอินด้วยอีเมลได้'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingPassword}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-foreground text-background hover:opacity-90 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                  >
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    <span>{isSavingPassword ? 'กำลังบันทึก...' : hasPassword ? 'อัปเดตรหัสผ่าน' : 'ตั้งรหัสผ่าน'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {hasPassword && (
                    <div className="space-y-1.5">
                      <label htmlFor="current-password" className="text-xs font-bold text-foreground">
                        รหัสผ่านปัจจุบัน <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <input
                          id="current-password"
                          type={showCurrentPw ? 'text' : 'password'}
                          required
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          className="w-full pl-3.5 pr-9 py-2 text-xs rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                          placeholder="กรอกรหัสผ่านเดิม"
                          autoComplete="current-password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCurrentPw((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                          aria-label="แสดงหรือซ่อนรหัสผ่านปัจจุบัน"
                        >
                          {showCurrentPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="new-password" className="text-xs font-bold text-foreground">
                      รหัสผ่านใหม่ (อย่างน้อย 8 ตัว) <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="new-password"
                        type={showNewPw ? 'text' : 'password'}
                        required
                        minLength={8}
                        maxLength={128}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full pl-3.5 pr-9 py-2 text-xs rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                        placeholder="อย่างน้อย 8 ตัวอักษร"
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPw((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                        aria-label="แสดงหรือซ่อนรหัสผ่านใหม่"
                      >
                        {showNewPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="confirm-password" className="text-xs font-bold text-foreground">
                      ยืนยันรหัสผ่านใหม่ <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="confirm-password"
                      type={showNewPw ? 'text' : 'password'}
                      required
                      minLength={8}
                      maxLength={128}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full px-3.5 py-2 text-xs rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      placeholder="กรอกรหัสผ่านใหม่อีกครั้ง"
                      autoComplete="new-password"
                    />
                  </div>
                </div>
              </form>
            </>
          )}
        </div>
      </DashboardShell>
    </RoleGuard>
  )
}
