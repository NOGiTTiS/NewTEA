'use client'

import * as React from 'react'
import { DashboardShell } from '@/components/dashboard-shell'
import { RoleGuard } from '@/components/role-guard'
import { Pagination } from '@/components/pagination'
import { paginateArray } from '@/lib/pagination'
import { fetchApi } from '@/lib/api'
import { sortRooms } from '@/lib/utils'
import { formatMsg, useT } from '@/lib/i18n'
import {
  Users,
  Search,
  GraduationCap,
  BookOpen,
  Layers,
  ShieldCheck,
  CheckCircle2,
  RefreshCw,
  UserCheck
} from 'lucide-react'
import { toast } from 'sonner'

interface RoomAdvisor {
  id: string
  roomId: string
  advisorOrder: number
  user: {
    name: string
    email: string
  }
}

interface Student {
  id: string
  studentId: string
  nationalId?: string
  prefix: string
  firstName: string
  lastName: string
  roomId: string
  seatNo: number
  languageGroup?: string
  electiveGroup?: string
  status: string
}

interface RoomDashboardData {
  room: {
    id: string
    gradeLevel: number
    roomNumber: number
  }
  advisors: RoomAdvisor[]
  totalStudents: number
  activeStudents: number
  languageGroups: Record<string, number>
  electiveGroups: Record<string, number>
  students: Student[]
}

const DEFAULT_48_ROOMS = [
  '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '4.10', '4.11', '4.12', '4.13', '4.14', '4.15', '4.16',
  '5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '5.10', '5.11', '5.12', '5.13', '5.14', '5.15', '5.16',
  '6.1', '6.2', '6.3', '6.4', '6.5', '6.6', '6.7', '6.8', '6.9', '6.10', '6.11', '6.12', '6.13', '6.14', '6.15', '6.16'
]

export default function AdvisorDashboardPage() {
  const { t, locale } = useT()
  const [assignedRooms, setAssignedRooms] = React.useState<string[]>([])
  const [allRooms, setAllRooms] = React.useState<string[]>(DEFAULT_48_ROOMS)
  const [selectedRoom, setSelectedRoom] = React.useState<string>('4.1')
  const [activeGradeTab, setActiveGradeTab] = React.useState<string>('4')
  const [dashboardData, setDashboardData] = React.useState<RoomDashboardData | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)
  const [searchQuery, setSearchQuery] = React.useState('')
  const [currentPage, setCurrentPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(25)

  // Keep activeGradeTab in sync with selectedRoom
  const [prevSelectedRoom, setPrevSelectedRoom] = React.useState(selectedRoom)
  if (prevSelectedRoom !== selectedRoom) {
    setPrevSelectedRoom(selectedRoom)
    if (selectedRoom) {
      const g = selectedRoom.split('.')[0]
      if (['4', '5', '6'].includes(g)) {
        setActiveGradeTab(g)
      }
    }
  }

  // Filter 16 rooms for the active grade tab
  const activeGradeRooms = React.useMemo(() => {
    const matched = allRooms.filter((r) => r.startsWith(`${activeGradeTab}.`))
    return matched.length > 0 ? sortRooms(matched) : Array.from({ length: 16 }, (_, i) => `${activeGradeTab}.${i + 1}`)
  }, [allRooms, activeGradeTab])

  // Load available rooms (48 rooms and advisor's assigned rooms)
  React.useEffect(() => {
    fetchApi<{ rooms?: string[], assignedRooms?: string[], allRooms?: string[] }>('/api/advisor/my-rooms')
      .then((res) => {
        const full = res.allRooms && res.allRooms.length > 0 ? res.allRooms : (res.rooms && res.rooms.length > 0 ? res.rooms : DEFAULT_48_ROOMS)
        const assigned = res.assignedRooms || []
        setAllRooms(full)
        setAssignedRooms(assigned)
        if (assigned.length > 0) {
          setSelectedRoom((prev) => (assigned.includes(prev) ? prev : assigned[0]))
        }
      })
      .catch(() => {
        // Fallback to rooms endpoint or default
        fetchApi<{ rooms: { id: string }[] }>('/api/rooms')
          .then((data) => {
            if (data.rooms && data.rooms.length > 0) {
              setAllRooms(data.rooms.map((r) => r.id))
            }
          })
          .catch(() => {
            setAllRooms(DEFAULT_48_ROOMS)
          })
      })
  }, [])

  // Load Room Dashboard
  const loadRoomData = React.useCallback((signal?: AbortSignal) => {
    if (!selectedRoom) return

    setIsLoading(true)
    fetchApi<RoomDashboardData>(`/api/advisor/room/${selectedRoom}`, { signal })
      .then((data) => {
        setDashboardData(data)
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        toast.error('ไม่สามารถโหลดข้อมูลห้องเรียนได้')
      })
      .finally(() => {
        if (!signal?.aborted) setIsLoading(false)
      })
  }, [selectedRoom])

  React.useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (!controller.signal.aborted) loadRoomData(controller.signal)
    })
    return () => controller.abort()
  }, [loadRoomData])

  // Filtered Students
  const filteredStudents = React.useMemo(() => {
    if (!dashboardData) return []
    if (!searchQuery) return dashboardData.students

    const q = searchQuery.toLowerCase()
    return dashboardData.students.filter(
      (s) =>
        s.studentId.includes(q) ||
        s.firstName.toLowerCase().includes(q) ||
        s.lastName.toLowerCase().includes(q)
    )
  }, [dashboardData, searchQuery])

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1
  const paginatedStudents = paginateArray(filteredStudents, currentPage, pageSize)

  return (
    <RoleGuard>
      <DashboardShell
      title={t.advisor.pageTitle}
      description={t.advisor.pageDesc}
      badge={`${t.common.room} ${selectedRoom}`}
      actions={
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => loadRoomData()}
            disabled={isLoading}
            className="flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer shrink-0"
            title={t.common.refresh}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t.common.refresh}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Modern Interactive 16-Room Quick Selector */}
        <div className="bg-card border border-border p-4 sm:p-5 rounded-2xl shadow-xs space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3.5 border-b border-border">
            {/* Grade Level Tabs */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-muted-foreground font-medium mr-1 hidden sm:inline">ระดับชั้น:</span>
              {(['4', '5', '6'] as const).map((g) => {
                const isActive = activeGradeTab === g
                const assignedInGrade = assignedRooms.filter((r) => r.startsWith(`${g}.`)).length
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setActiveGradeTab(g)
                      if (!selectedRoom.startsWith(`${g}.`)) {
                        const firstAssigned = assignedRooms.find((r) => r.startsWith(`${g}.`))
                        setSelectedRoom(firstAssigned || `${g}.1`)
                        setCurrentPage(1)
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                      isActive
                        ? 'bg-brand-500 text-white shadow-xs'
                        : 'bg-muted/50 hover:bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span>{locale === 'en' ? `Grade M.${g}` : `มัธยมศึกษาปีที่ ${g}`}</span>
                    {assignedInGrade > 0 && (
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                        isActive ? 'bg-white/20 text-white' : 'bg-brand-500/10 text-brand-600 dark:text-brand-400'
                      }`}>
                        ★ {assignedInGrade}
                      </span>
                    )}
                  </button>
                )
              })}

              {assignedRooms.length > 0 && (
                <div className="ml-auto md:ml-2">
                  <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-xl border border-amber-500/20 inline-flex items-center gap-1">
                    <span>★</span>
                    <span>{t.advisor.myRoomsTab}: {assignedRooms.join(', ')}</span>
                  </span>
                </div>
              )}
            </div>

            {/* Direct Dropdown & Search Selector */}
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-muted-foreground font-medium hidden lg:inline">ค้นหาห้อง:</span>
              <select
                value={selectedRoom}
                onChange={(e) => {
                  setSelectedRoom(e.target.value)
                  setCurrentPage(1)
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer"
              >
                {assignedRooms.length > 0 && (
                  <optgroup label="★ ห้องในความดูแลของท่าน">
                    {assignedRooms.map((r) => (
                      <option key={`my-${r}`} value={r}>
                        ★ ห้อง ม.{r} (ห้องที่ปรึกษา)
                      </option>
                    ))}
                  </optgroup>
                )}

                <optgroup label="มัธยมศึกษาปีที่ 4 (4.1 - 4.16)">
                  {allRooms
                    .filter((r) => r.startsWith('4.'))
                    .map((r) => (
                      <option key={r} value={r}>
                        ห้อง ม.{r}
                      </option>
                    ))}
                </optgroup>

                <optgroup label="มัธยมศึกษาปีที่ 5 (5.1 - 5.16)">
                  {allRooms
                    .filter((r) => r.startsWith('5.'))
                    .map((r) => (
                      <option key={r} value={r}>
                        ห้อง ม.{r}
                      </option>
                    ))}
                </optgroup>

                <optgroup label="มัธยมศึกษาปีที่ 6 (6.1 - 6.16)">
                  {allRooms
                    .filter((r) => r.startsWith('6.'))
                    .map((r) => (
                      <option key={r} value={r}>
                        ห้อง ม.{r}
                      </option>
                    ))}
                </optgroup>
              </select>
            </div>
          </div>

          {/* 16-Room Pills Grid (Matrix 8 columns x 2 rows) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground font-medium">
              <span>เลือกห้องเรียน 16 ห้อง (ม.{activeGradeTab}.1 - ม.{activeGradeTab}.16):</span>
              <span className="text-foreground font-bold">
                ห้องปัจจุบัน: ม.{selectedRoom}
              </span>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-8 lg:grid-cols-16 gap-1.5">
              {activeGradeRooms.map((room) => {
                const isSelected = selectedRoom === room
                const isMyRoom = assignedRooms.includes(room)
                const roomNum = room.split('.')[1] || room

                return (
                  <button
                    key={room}
                    type="button"
                    onClick={() => {
                      setSelectedRoom(room)
                      setCurrentPage(1)
                    }}
                    className={`py-2 px-1 rounded-xl text-center text-xs transition-all cursor-pointer border relative group ${
                      isSelected
                        ? 'bg-brand-500 text-white font-bold border-brand-500 shadow-sm scale-102 ring-2 ring-brand-500/20'
                        : isMyRoom
                        ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30 font-semibold'
                        : 'bg-background hover:bg-muted text-muted-foreground hover:text-foreground border-border font-medium'
                    }`}
                    title={`ห้อง ม.${room}${isMyRoom ? ' (ห้องที่ปรึกษา)' : ''}`}
                  >
                    <div className="flex items-center justify-center gap-0.5">
                      {isMyRoom && <span className="text-[10px] text-amber-500">★</span>}
                      <span>.{roomNum}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Advisory Teachers and Room Info Bar */}
          <div className="pt-2.5 border-t border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground font-medium flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                ครูที่ปรึกษาประจำห้อง ม.{selectedRoom}:
              </span>
              {dashboardData?.advisors && dashboardData.advisors.length > 0 ? (
                dashboardData.advisors.map((adv) => (
                  <span
                    key={adv.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-muted border border-border text-foreground font-medium text-[11px]"
                  >
                    <ShieldCheck className="w-3 h-3 text-brand-500 shrink-0" />
                    {adv.user.name}
                    <span className="text-[10px] text-muted-foreground">
                      (คนที่ {adv.advisorOrder})
                    </span>
                  </span>
                ))
              ) : (
                <span className="text-muted-foreground italic text-[11px]">ยังไม่มีข้อมูลครูที่ปรึกษา</span>
              )}
            </div>

            <div className="text-[11px] text-muted-foreground">
              นักเรียน Active: <span className="font-bold text-foreground">{dashboardData?.activeStudents || 0}</span>/{dashboardData?.totalStudents || 0} คน
            </div>
          </div>
        </div>

        {/* Quick Stats Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Total */}
          <div className="bg-card border border-border p-5 rounded-2xl shadow-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium">นักเรียนทั้งหมด</span>
              <div className="w-8 h-8 rounded-xl bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-300 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 shrink-0" />
              </div>
            </div>
            <div className="text-2xl font-bold text-foreground">
              {dashboardData?.totalStudents ?? 0}{' '}
              <span className="text-xs font-normal text-muted-foreground">คน</span>
            </div>
          </div>

          {/* Card 2: Active */}
          <div className="bg-card border border-border p-5 rounded-2xl shadow-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium">สถานะปกติ</span>
              <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              </div>
            </div>
            <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {dashboardData?.activeStudents ?? 0}{' '}
              <span className="text-xs font-normal text-muted-foreground">คน</span>
            </div>
          </div>

          {/* Card 3: Other Status */}
          <div className="bg-card border border-border p-5 rounded-2xl shadow-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium">ย้าย/ลาออก</span>
              <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <GraduationCap className="w-4 h-4 shrink-0" />
              </div>
            </div>
            <div className="text-2xl font-bold text-amber-600 dark:text-amber-400">
              {(dashboardData?.totalStudents ?? 0) - (dashboardData?.activeStudents ?? 0)}{' '}
              <span className="text-xs font-normal text-muted-foreground">คน</span>
            </div>
          </div>

          {/* Card 4: Languages count */}
          <div className="bg-card border border-border p-5 rounded-2xl shadow-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium">ภาษาที่ 3</span>
              <div className="w-8 h-8 rounded-xl bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                <BookOpen className="w-4 h-4 shrink-0" />
              </div>
            </div>
            <div className="text-2xl font-bold text-purple-600 dark:text-purple-400">
              {Object.keys(dashboardData?.languageGroups ?? {}).length}{' '}
              <span className="text-xs font-normal text-muted-foreground">กลุ่มภาษา</span>
            </div>
          </div>
        </div>

        {/* Group Breakdown Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Language Groups */}
          <div className="bg-card border border-border p-5 rounded-2xl shadow-xs space-y-3">
            <h3 className="font-bold text-xs uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-brand-500 shrink-0" />
              จำแนกตามภาษาที่ 3 (แผนการเรียน)
            </h3>
            <div className="flex flex-wrap gap-2 pt-1">
              {dashboardData?.languageGroups &&
              Object.keys(dashboardData.languageGroups).length > 0 ? (
                Object.entries(dashboardData.languageGroups).map(([lang, count]) => (
                  <div
                    key={lang}
                    className="p-3 rounded-xl bg-muted/40 border border-border flex items-center gap-3 flex-1 min-w-[140px]"
                  >
                    <div className="w-2.5 h-2.5 rounded-full bg-blue-500 shrink-0" />
                    <div>
                      <div className="font-bold text-sm text-foreground">{lang}</div>
                      <div className="text-[11px] text-muted-foreground">{count} คน</div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-xs text-muted-foreground italic p-2">ไม่มีข้อมูลภาษาที่ 3</div>
              )}
            </div>
          </div>

          {/* Elective Groups */}
          <div className="bg-card border border-border p-5 rounded-2xl shadow-xs space-y-3">
            <h3 className="font-bold text-xs uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <Layers className="w-4 h-4 text-brand-500 shrink-0" />
              จำแนกตามกลุ่มวิชาเลือกเฉพาะ
            </h3>
            <div className="flex flex-wrap gap-2 pt-1">
              {dashboardData?.electiveGroups &&
              Object.keys(dashboardData.electiveGroups).length > 0 ? (
                Object.entries(dashboardData.electiveGroups).map(([elec, count]) => (
                  <div
                    key={elec}
                    className="p-3 rounded-xl bg-muted/40 border border-border flex items-center gap-3 flex-1 min-w-[140px]"
                  >
                    <div className="w-2.5 h-2.5 rounded-full bg-purple-500 shrink-0" />
                    <div>
                      <div className="font-bold text-sm text-foreground">{elec}</div>
                      <div className="text-[11px] text-muted-foreground">{count} คน</div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-xs text-muted-foreground italic p-2">ไม่มีข้อมูลวิชาเลือกเฉพาะ</div>
              )}
            </div>
          </div>
        </div>

        {/* Student Roster Section */}
        <div className="bg-card border border-border rounded-2xl shadow-xs overflow-hidden space-y-4 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <Users className="w-4 h-4 text-brand-500 shrink-0" />
                {t.common.room} {selectedRoom}
              </h3>
              <p className="text-xs text-muted-foreground">
                {formatMsg(t.common.studentsCount, { count: filteredStudents.length })}
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder={t.advisor.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setCurrentPage(1)
                }}
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 text-muted-foreground uppercase text-[10px] tracking-wider border-b border-border">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">{t.advisor.colNo}</th>
                  <th className="px-4 py-2.5 font-semibold">{t.advisor.colStudentId}</th>
                  <th className="px-4 py-2.5 font-semibold">{t.advisor.colStudentName}</th>
                  <th className="px-4 py-2.5 font-semibold">{t.advisor.colThirdLang}</th>
                  <th className="px-4 py-2.5 font-semibold">{t.advisor.colElective}</th>
                  <th className="px-4 py-2.5 font-semibold">{t.advisor.colStatus}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paginatedStudents.map((s) => (
                  <tr key={s.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-2.5 font-bold text-brand-600 dark:text-brand-400">
                      #{s.seatNo}
                    </td>
                    <td className="px-4 py-2.5 font-mono">{s.studentId}</td>
                    <td className="px-4 py-2.5 font-medium text-foreground">
                      {s.prefix} {s.firstName} {s.lastName}
                    </td>
                    <td className="px-4 py-2.5">
                      {s.languageGroup ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-blue-500/10 text-blue-600 dark:text-blue-400">
                          {s.languageGroup}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {s.electiveGroup ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-purple-500/10 text-purple-600 dark:text-purple-400">
                          {s.electiveGroup}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          s.status === 'ACTIVE'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : s.status === 'TRANSFERRED'
                            ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'bg-red-500/10 text-red-600 dark:text-red-400'
                        }`}
                      >
                        {s.status === 'ACTIVE' && t.status.active}
                        {s.status === 'TRANSFERRED' && t.status.transferred}
                        {s.status === 'RESIGNED' && t.status.resigned}
                      </span>
                    </td>
                  </tr>
                ))}

                {filteredStudents.length === 0 && !isLoading && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      ไม่พบข้อมูลนักเรียนในห้องนี้
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {filteredStudents.length > 0 && (
            <div className="pt-3 border-t border-border">
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={filteredStudents.length}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={setPageSize}
                pageSizeOptions={[10, 25, 50]}
              />
            </div>
          )}
        </div>
      </div>
      </DashboardShell>
    </RoleGuard>
  )
}
