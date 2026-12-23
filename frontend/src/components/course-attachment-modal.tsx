'use client'

import * as React from 'react'
import {
  X,
  Upload,
  FileText,
  ExternalLink,
  CheckCircle2,
  Clock,
  BookOpen,
  Layers,
  Loader2,
  Trash2
} from 'lucide-react'
import { toast } from 'sonner'
import {
  CourseAttachmentItem,
  parseAttachmentFiles,
  detectRoomFromFilename,
  resolveCourseAttachmentUrl
} from '@/lib/attachment-utils'
import { fetchApi, uploadApi } from '@/lib/api'
import { useT } from '@/lib/i18n'

interface CourseTeacherAssignment {
  id?: string
  userId: string
  user?: {
    id?: string
    name?: string
    email?: string
  }
}

export interface CourseDetailModalData {
  id: string
  courseCode: string
  courseName: string
  credits: number
  totalHours: number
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
  teachers?: CourseTeacherAssignment[]
}

interface CourseAttachmentModalProps {
  isOpen: boolean
  onClose: () => void
  courseId: string
  course: CourseDetailModalData
  rooms: string[]
  initialTab?: 'info' | 'structure' | 'attendance' | 'sgs'
  initialRoom?: string
  showCourseInfoForm?: boolean
  onUpdated: () => Promise<void> | void
}

export function CourseAttachmentModal({
  isOpen,
  onClose,
  courseId,
  course,
  rooms,
  initialTab = 'info',
  initialRoom = 'ALL',
  showCourseInfoForm = false,
  onUpdated
}: CourseAttachmentModalProps) {
  const { t } = useT()
  const [activeTab, setActiveTab] = React.useState<'info' | 'structure' | 'attendance' | 'sgs'>(initialTab)
  const [selectedRoom, setSelectedRoom] = React.useState<string>(initialRoom)

  // Course info form fields (if showCourseInfoForm is true)
  const [infoCourseCode, setInfoCourseCode] = React.useState(course.courseCode || '')
  const [infoCourseName, setInfoCourseName] = React.useState(course.courseName || '')
  const [infoDepartment, setInfoDepartment] = React.useState(course.department || '')
  const [infoCourseType, setInfoCourseType] = React.useState(course.courseType || 'BASIC')
  const [infoCredits, setInfoCredits] = React.useState<number>(course.credits || 1.0)
  const [infoTotalHours, setInfoTotalHours] = React.useState<number>(course.totalHours || 40)
  const [infoDescription, setInfoDescription] = React.useState(course.description || '')
  const [infoStructureData, setInfoStructureData] = React.useState(course.structureData || '')
  const [isSavingInfo, setIsSavingInfo] = React.useState(false)

  // Uploading and Batch Staging state
  const [isUploading, setIsUploading] = React.useState(false)
  const [stagedFiles, setStagedFiles] = React.useState<{
    id: string
    file: File
    roomId: string
    isAutoDetected: boolean
  }[]>([])
  const [isDraggingOver, setIsDraggingOver] = React.useState(false)

  const [prevIsOpen, setPrevIsOpen] = React.useState(isOpen)
  const [prevActiveTab, setPrevActiveTab] = React.useState(activeTab)

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen)
    if (isOpen) {
      setActiveTab(initialTab)
      setSelectedRoom(initialRoom)
      setInfoCourseCode(course.courseCode || '')
      setInfoCourseName(course.courseName || '')
      setInfoDepartment(course.department || '')
      setInfoCourseType(course.courseType || 'BASIC')
      setInfoCredits(course.credits || 1.0)
      setInfoTotalHours(course.totalHours || 40)
      setInfoDescription(course.description || '')
      setInfoStructureData(course.structureData || '')
      setStagedFiles([])
      setIsDraggingOver(false)
    }
  }

  if (activeTab !== prevActiveTab) {
    setPrevActiveTab(activeTab)
    setStagedFiles([])
    setIsDraggingOver(false)
  }

  if (!isOpen) return null

  // Parsed attachments for all 4 types
  const descFiles = parseAttachmentFiles(
    course.descriptionFiles,
    course.descriptionFilePath,
    course.descriptionFileType
  )
  const structFiles = parseAttachmentFiles(
    course.structureFiles,
    course.structureFilePath,
    course.structureFileType
  )
  const attendanceFiles = parseAttachmentFiles(course.attendanceFiles)
  const sgsFiles = parseAttachmentFiles(course.sgsFiles)

  // Handle uploading attachment
  const handleUpload = async (
    type: 'description' | 'structure' | 'attendance' | 'sgs',
    files: FileList | File[] | File,
    targetRoom: string
  ) => {
    const formData = new FormData()
    formData.append('type', type)
    if (type === 'attendance' || type === 'sgs') {
      formData.append('roomId', targetRoom || 'ALL')
    }

    if (files instanceof File) {
      formData.append('files', files)
    } else {
      const arr = Array.from(files)
      for (const f of arr) {
        formData.append('files', f)
      }
    }

    setIsUploading(true)
    try {
      await uploadApi(`/api/courses/${courseId}/attachments`, formData)
      toast.success('อัปโหลดไฟล์แนบเรียบร้อยแล้ว')
      await onUpdated()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการอัปโหลด'
      toast.error(msg)
    } finally {
      setIsUploading(false)
    }
  }

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
  }

  const handleFilesSelected = (files: FileList | File[]) => {
    const fileArr = Array.from(files).filter((f) => {
      const ext = f.name.toLowerCase()
      return (
        ext.endsWith('.pdf') ||
        ext.endsWith('.png') ||
        ext.endsWith('.jpg') ||
        ext.endsWith('.jpeg') ||
        ext.endsWith('.webp')
      )
    })
    if (fileArr.length === 0) {
      toast.error('กรุณาเลือกไฟล์ PDF หรือรูปภาพ')
      return
    }

    const fallbackRoom = selectedRoom !== 'ALL' ? selectedRoom : 'ALL'
    const newItems = fileArr.map((f, idx) => {
      const match = detectRoomFromFilename(f.name, rooms, fallbackRoom)
      return {
        id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        file: f,
        roomId: match.roomId,
        isAutoDetected: match.isAutoDetected
      }
    })

    setStagedFiles((prev) => [...prev, ...newItems])
  }

  const handleUpdateStagedRoom = (id: string, newRoom: string) => {
    setStagedFiles((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, roomId: newRoom, isAutoDetected: false } : item
      )
    )
  }

  const handleRemoveStaged = (id: string) => {
    setStagedFiles((prev) => prev.filter((item) => item.id !== id))
  }

  const handleClearStaged = () => {
    setStagedFiles([])
  }

  const handleBatchUpload = async (type: 'attendance' | 'sgs') => {
    if (stagedFiles.length === 0) return

    const formData = new FormData()
    formData.append('type', type)

    for (const item of stagedFiles) {
      formData.append('files', item.file)
      formData.append('roomIds', item.roomId || 'ALL')
    }

    setIsUploading(true)
    try {
      await uploadApi(`/api/courses/${courseId}/attachments`, formData)
      toast.success(`อัปโหลดไฟล์แนบ ${stagedFiles.length} รายการเรียบร้อยแล้ว`)
      setStagedFiles([])
      await onUpdated()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการอัปโหลด'
      toast.error(msg)
    } finally {
      setIsUploading(false)
    }
  }

  // Handle deleting attachment
  const handleDelete = async (
    type: 'description' | 'structure' | 'attendance' | 'sgs',
    fileIndex?: number,
    targetRoom?: string,
    fileUrl?: string
  ) => {
    const confirmMsg = fileUrl
      ? 'ยืนยันลบไฟล์แนบนี้?'
      : targetRoom
        ? `ยืนยันลบไฟล์แนบของห้อง ม.${targetRoom}?`
        : fileIndex !== undefined
          ? 'ยืนยันลบไฟล์นี้?'
          : 'ยืนยันลบไฟล์แนบทั้งหมดในส่วนนี้?'
    if (!confirm(confirmMsg)) return

    try {
      let query = ''
      if (fileUrl) {
        query = `?fileUrl=${encodeURIComponent(fileUrl)}`
      } else if (targetRoom) {
        query = `?roomId=${encodeURIComponent(targetRoom)}`
      } else if (fileIndex !== undefined) {
        query = `?index=${fileIndex}`
      }
      await fetchApi(`/api/courses/${courseId}/attachments/${type}${query}`, {
        method: 'DELETE'
      })
      toast.success('ลบไฟล์แนบเรียบร้อยแล้ว')
      await onUpdated()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการลบไฟล์'
      toast.error(msg)
    }
  }

  // Handle saving course info & descriptions
  const handleSaveInfo = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSavingInfo(true)
    try {
      const payload: Record<string, unknown> = {
        description: infoDescription,
        structureData: infoStructureData
      }
      if (showCourseInfoForm) {
        payload.courseCode = infoCourseCode
        payload.courseName = infoCourseName
        payload.department = infoDepartment
        payload.courseType = infoCourseType
        payload.credits = infoCredits
        payload.totalHours = infoTotalHours
      }

      await fetchApi(`/api/courses/${courseId}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      })
      toast.success('บันทึกข้อมูลเรียบร้อยแล้ว')
      await onUpdated()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึก'
      toast.error(msg)
    } finally {
      setIsSavingInfo(false)
    }
  }

  // Filter current attachments for attendance or sgs by selected room
  const filteredAttendance = selectedRoom === 'ALL'
    ? attendanceFiles
    : attendanceFiles.filter((a) => a.roomId === selectedRoom)

  const filteredSgs = selectedRoom === 'ALL'
    ? sgsFiles
    : sgsFiles.filter((a) => a.roomId === selectedRoom)

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-card border border-border w-full max-w-3xl max-h-[92dvh] overflow-hidden rounded-2xl shadow-2xl flex flex-col">
        {/* Modal Header */}
        <div className="flex items-start sm:items-center justify-between gap-2 border-b border-border px-3.5 sm:px-5 py-3 sm:py-3.5 bg-muted/20 shrink-0">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
              <FileText className="w-4 h-4 shrink-0" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-bold text-sm sm:text-base text-foreground leading-tight flex items-center gap-1.5 flex-wrap min-w-0">
                <span className="truncate">{t.attachments.modalTitle}</span>
                <span className="font-mono text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-400 font-bold border border-brand-500/20 shrink-0">
                  {course.courseCode}
                </span>
              </h3>
              <p
                title={`${course.courseName} • ${t.attachments.modalDesc}`}
                className="text-[11px] text-muted-foreground truncate mt-0.5"
              >
                {course.courseName} • {t.attachments.modalDesc}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-all cursor-pointer shrink-0"
            aria-label={t.common.close}
          >
            <X className="w-5 h-5 shrink-0" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="grid grid-cols-2 sm:flex sm:items-center border-b border-border p-2 sm:p-0 sm:px-4 bg-muted/40 sm:overflow-x-auto gap-1.5 sm:gap-1 text-xs font-semibold shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('info')}
            className={`flex items-center justify-between sm:justify-start gap-1.5 rounded-xl sm:rounded-none sm:rounded-t-lg border sm:border-0 sm:border-b-2 px-2.5 py-2 sm:py-2.5 sm:px-3 transition-all cursor-pointer min-w-0 sm:shrink-0 ${
              activeTab === 'info'
                ? 'border-brand-500 text-brand-600 dark:text-brand-400 bg-card shadow-2xs font-bold'
                : 'border-border/60 sm:border-transparent text-muted-foreground hover:text-foreground bg-card/40 sm:bg-transparent'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">1. {t.attachments.tabDescription}</span>
            </span>
            {descFiles.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold shrink-0">
                {descFiles.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('structure')}
            className={`flex items-center justify-between sm:justify-start gap-1.5 rounded-xl sm:rounded-none sm:rounded-t-lg border sm:border-0 sm:border-b-2 px-2.5 py-2 sm:py-2.5 sm:px-3 transition-all cursor-pointer min-w-0 sm:shrink-0 ${
              activeTab === 'structure'
                ? 'border-brand-500 text-brand-600 dark:text-brand-400 bg-card shadow-2xs font-bold'
                : 'border-border/60 sm:border-transparent text-muted-foreground hover:text-foreground bg-card/40 sm:bg-transparent'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">2. {t.attachments.tabStructure}</span>
            </span>
            {structFiles.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold shrink-0">
                {structFiles.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('attendance')}
            className={`flex items-center justify-between sm:justify-start gap-1.5 rounded-xl sm:rounded-none sm:rounded-t-lg border sm:border-0 sm:border-b-2 px-2.5 py-2 sm:py-2.5 sm:px-3 transition-all cursor-pointer min-w-0 sm:shrink-0 ${
              activeTab === 'attendance'
                ? 'border-brand-500 text-brand-600 dark:text-brand-400 bg-card shadow-2xs font-bold'
                : 'border-border/60 sm:border-transparent text-muted-foreground hover:text-foreground bg-card/40 sm:bg-transparent'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">3. {t.attachments.tabAttendance}</span>
            </span>
            {attendanceFiles.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold shrink-0">
                {attendanceFiles.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('sgs')}
            className={`flex items-center justify-between sm:justify-start gap-1.5 rounded-xl sm:rounded-none sm:rounded-t-lg border sm:border-0 sm:border-b-2 px-2.5 py-2 sm:py-2.5 sm:px-3 transition-all cursor-pointer min-w-0 sm:shrink-0 ${
              activeTab === 'sgs'
                ? 'border-brand-500 text-brand-600 dark:text-brand-400 bg-card shadow-2xs font-bold'
                : 'border-border/60 sm:border-transparent text-muted-foreground hover:text-foreground bg-card/40 sm:bg-transparent'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">4. {t.attachments.tabSgs}</span>
            </span>
            {sgsFiles.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold shrink-0">
                {sgsFiles.length}
              </span>
            )}
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 space-y-4 text-xs">
          {/* TAB 1: Course Info & Description */}
          {activeTab === 'info' && (
            <div className="space-y-4">
              {showCourseInfoForm && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl border border-border bg-muted/20">
                  <div className="space-y-1">
                    <label className="font-semibold text-foreground block">
                      รหัสวิชา: <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={infoCourseCode}
                      onChange={(e) => setInfoCourseCode(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold text-foreground block">
                      ชื่อวิชา: <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={infoCourseName}
                      onChange={(e) => setInfoCourseName(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold text-foreground block">กลุ่มสาระการเรียนรู้:</label>
                    <input
                      type="text"
                      value={infoDepartment}
                      onChange={(e) => setInfoDepartment(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="font-semibold text-foreground block">หน่วยกิต:</label>
                      <input
                        type="number"
                        step="0.5"
                        value={infoCredits}
                        onChange={(e) => setInfoCredits(parseFloat(e.target.value) || 0)}
                        className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-semibold text-foreground block">คาบทั้งหมด:</label>
                      <input
                        type="number"
                        value={infoTotalHours}
                        onChange={(e) => setInfoTotalHours(parseInt(e.target.value, 10) || 0)}
                        className="w-full px-3 py-1.5 rounded-xl bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Attachments Section for Description */}
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="font-bold text-foreground">เอกสารแนบคำอธิบายรายวิชา (PDF หรือ รูปภาพ):</span>
                  <span className="text-[10px] text-muted-foreground">* แสดงใน ปพ.5 องค์ประกอบที่ 2</span>
                </div>

                {descFiles.length > 0 ? (
                  <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        แนบแล้ว {descFiles.length} ไฟล์ ({descFiles[0].type === 'pdf' ? 'PDF เอกสาร' : 'รูปภาพ'})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDelete('description')}
                        className="text-[11px] text-red-500 hover:text-red-700 font-semibold cursor-pointer"
                      >
                        ลบทั้งหมด
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {descFiles.map((file, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-card border border-border"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <FileText className="w-4 h-4 text-brand-500 shrink-0" />
                            <span className="truncate text-foreground font-medium" title={file.name || `หน้า ${idx + 1}`}>
                              {file.name || `หน้า ${idx + 1}`}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <a
                              href={resolveCourseAttachmentUrl(courseId, file.url)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-brand-600 dark:text-brand-400 hover:bg-muted rounded-lg p-1.5"
                              title="ดูตัวอย่าง"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => handleDelete('description', idx)}
                              className="text-red-500 hover:bg-red-500/10 rounded-lg p-1.5 cursor-pointer"
                              title="ลบไฟล์นี้"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label className="inline-flex w-full sm:w-auto justify-center items-center gap-1.5 px-3 py-2.5 sm:py-2 rounded-xl border border-dashed border-border hover:bg-muted cursor-pointer text-foreground font-semibold">
                      <Upload className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                      <span>{isUploading ? 'กำลังอัปโหลด...' : 'แนบไฟล์ PDF หรือรูปภาพ'}</span>
                      <input
                        type="file"
                        accept=".pdf,image/*"
                        disabled={isUploading}
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            handleUpload('description', e.target.files, 'ALL')
                          }
                        }}
                      />
                    </label>
                    <span className="text-[10px] text-muted-foreground italic">
                      (หากแนบไฟล์ PDF ระบบจะแสดงทุกหน้าอัตโนมัติในเล่ม ปพ.5)
                    </span>
                  </div>
                )}
              </div>

              {/* Text Description */}
              <div className="space-y-1">
                <label className="font-semibold text-foreground block">
                  ข้อความคำอธิบายรายวิชา (กรณีไม่แนบไฟล์ หรือแสดงควบคู่):
                </label>
                <textarea
                  rows={4}
                  value={infoDescription}
                  onChange={(e) => setInfoDescription(e.target.value)}
                  placeholder="ศึกษาและปฏิบัติเกี่ยวกับ... เพื่อให้เกิดความรู้ความเข้าใจ ทักษะ และเจตคติที่ดี..."
                  className="w-full p-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 leading-relaxed"
                />
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleSaveInfo}
                  disabled={isSavingInfo}
                  className="flex w-full sm:w-auto justify-center items-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold transition-all cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isSavingInfo ? 'กำลังบันทึก...' : 'บันทึกคำอธิบายรายวิชา'}</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: Course Structure */}
          {activeTab === 'structure' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="font-bold text-foreground">เอกสารแนบโครงสร้างรายวิชา (PDF หรือ รูปภาพ):</span>
                  <span className="text-[10px] text-muted-foreground">* แสดงใน ปพ.5 องค์ประกอบที่ 3</span>
                </div>

                {structFiles.length > 0 ? (
                  <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        แนบแล้ว {structFiles.length} ไฟล์ ({structFiles[0].type === 'pdf' ? 'PDF เอกสาร' : 'รูปภาพ'})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDelete('structure')}
                        className="text-[11px] text-red-500 hover:text-red-700 font-semibold cursor-pointer"
                      >
                        ลบทั้งหมด
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {structFiles.map((file, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-card border border-border"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <FileText className="w-4 h-4 text-brand-500 shrink-0" />
                            <span className="truncate text-foreground font-medium" title={file.name || `หน้า ${idx + 1}`}>
                              {file.name || `หน้า ${idx + 1}`}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <a
                              href={resolveCourseAttachmentUrl(courseId, file.url)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-brand-600 dark:text-brand-400 hover:bg-muted rounded-lg p-1.5"
                              title="ดูตัวอย่าง"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => handleDelete('structure', idx)}
                              className="text-red-500 hover:bg-red-500/10 rounded-lg p-1.5 cursor-pointer"
                              title="ลบไฟล์นี้"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label className="inline-flex w-full sm:w-auto justify-center items-center gap-1.5 px-3 py-2.5 sm:py-2 rounded-xl border border-dashed border-border hover:bg-muted cursor-pointer text-foreground font-semibold">
                      <Upload className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                      <span>{isUploading ? 'กำลังอัปโหลด...' : 'แนบไฟล์ PDF หรือรูปภาพ'}</span>
                      <input
                        type="file"
                        accept=".pdf,image/*"
                        disabled={isUploading}
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            handleUpload('structure', e.target.files, 'ALL')
                          }
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Text Structure */}
              <div className="space-y-1">
                <label className="font-semibold text-foreground block">
                  โครงสร้างหน่วยการเรียนรู้และตัวชี้วัด (กรณีไม่แนบไฟล์ หรือแสดงควบคู่):
                </label>
                <textarea
                  rows={4}
                  value={infoStructureData}
                  onChange={(e) => setInfoStructureData(e.target.value)}
                  placeholder="หน่วยที่ 1: การสืบค้นข้อมูล (10 คะแนน, 8 คาบ)&#10;หน่วยที่ 2: การวิเคราะห์ข้อมูล (20 คะแนน, 12 คาบ)..."
                  className="w-full p-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 leading-relaxed"
                />
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleSaveInfo}
                  disabled={isSavingInfo}
                  className="flex w-full sm:w-auto justify-center items-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold transition-all cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isSavingInfo ? 'กำลังบันทึก...' : 'บันทึกโครงสร้างรายวิชา'}</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: StudentCare Attendance PDF */}
          {activeTab === 'attendance' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-border bg-muted/20 space-y-1.5">
                <div className="flex items-center gap-2 text-foreground font-bold">
                  <Clock className="w-4 h-4 text-brand-500" />
                  <span>แบบบันทึกเวลาเรียนประจำห้องเรียน (StudentCare)</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  พิมพ์รายงานบันทึกเวลาเรียนจากระบบ StudentCare เป็นไฟล์ PDF แล้วนำมาแนบที่นี่เพื่อผสานเข้าสู่เล่ม ปพ.5 (องค์ประกอบที่ 4)
                  โดยหากไม่ได้แนบไฟล์ ระบบจะข้ามและไม่พิมพ์หน้าว่าง (สามารถเลือกไฟล์หรือลากวางพร้อมกันหลายไฟล์ได้)
                </p>
              </div>

              {/* Multi-File Upload Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setIsDraggingOver(true)
                }}
                onDragLeave={() => setIsDraggingOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setIsDraggingOver(false)
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    handleFilesSelected(e.dataTransfer.files)
                  }
                }}
                className={`p-3.5 sm:p-4 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center gap-2 text-center ${
                  isDraggingOver
                    ? 'border-brand-500 bg-brand-500/10'
                    : 'border-border hover:border-brand-500/50 hover:bg-muted/30 bg-muted/10'
                }`}
              >
                <div className="w-9 h-9 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="space-y-0.5">
                  <p className="font-bold text-foreground text-xs sm:text-sm">
                    ลากไฟล์ PDF หลายไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    รองรับหลายไฟล์พร้อมกัน — ระบบจะตรวจจับห้องเรียนให้อัตโนมัติจากชื่อไฟล์ เช่น <span className="font-mono text-brand-600 dark:text-brand-400 font-semibold">เวลาเรียน_4.1.pdf</span>, <span className="font-mono text-brand-600 dark:text-brand-400 font-semibold">ม.4.2.pdf</span>
                  </p>
                </div>
                <label className="inline-flex w-full sm:w-auto justify-center items-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs cursor-pointer transition-all shadow-xs shadow-brand-500/20 text-center">
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>+ เลือกไฟล์ PDF เวลาเรียน (หลายไฟล์)</span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,image/*"
                    disabled={isUploading}
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        handleFilesSelected(e.target.files)
                        e.target.value = ''
                      }
                    }}
                  />
                </label>
              </div>

              {/* Staging Review Card */}
              {stagedFiles.length > 0 && (
                <div className="p-3 sm:p-3.5 rounded-xl border border-brand-500/40 bg-brand-500/5 space-y-3">
                  <div className="flex items-start sm:items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                      <div className="w-6 h-6 rounded-lg bg-brand-500/20 text-brand-600 dark:text-brand-400 flex items-center justify-center font-bold text-xs shrink-0">
                        {stagedFiles.length}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="font-bold text-foreground text-xs sm:text-sm">
                          เตรียมอัปโหลด ({stagedFiles.length} ไฟล์)
                        </h4>
                        <p className="text-[11px] text-muted-foreground">
                          ตรวจพบห้องเรียนอัตโนมัติ ({stagedFiles.filter((f) => f.isAutoDetected).length}/{stagedFiles.length} ห้อง) — สามารถปรับเปลี่ยนห้องได้ก่อนกดยืนยัน
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearStaged}
                      disabled={isUploading}
                      className="text-xs text-muted-foreground hover:text-destructive cursor-pointer font-medium disabled:opacity-50 shrink-0"
                    >
                      ยกเลิกทั้งหมด
                    </button>
                  </div>

                  <div className="max-h-56 overflow-y-auto space-y-2 pr-1 divide-y divide-border/40">
                    {stagedFiles.map((item) => (
                      <div key={item.id} className="pt-2 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <FileText className="w-4 h-4 text-brand-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <span className="text-xs font-semibold text-foreground truncate block" title={item.file.name}>
                              {item.file.name}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {formatBytes(item.file.size)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
                          <div className="flex items-center gap-1.5 flex-1 sm:flex-none min-w-0">
                            <select
                              value={item.roomId}
                              onChange={(e) => handleUpdateStagedRoom(item.id, e.target.value)}
                              className="flex-1 sm:flex-none min-w-0 px-2.5 py-1.5 sm:py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer"
                            >
                              <option value="ALL">★ ทุกห้อง (ALL)</option>
                              {rooms.map((r) => (
                                <option key={r} value={r}>
                                  ห้อง ม.{r}
                                </option>
                              ))}
                            </select>
                            {item.isAutoDetected && (
                              <span className="inline-block px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold border border-emerald-500/20 whitespace-nowrap shrink-0">
                                ✓ อัตโนมัติ
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveStaged(item.id)}
                            disabled={isUploading}
                            className="p-1.5 sm:p-1 rounded-lg hover:bg-destructive/10 text-muted-foreground hover:text-destructive cursor-pointer disabled:opacity-50 shrink-0"
                            title="ลบไฟล์นี้ออก"
                          >
                            <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-border/50">
                    <button
                      type="button"
                      onClick={handleClearStaged}
                      disabled={isUploading}
                      className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-xl border border-border hover:bg-muted text-foreground text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBatchUpload('attendance')}
                      disabled={isUploading}
                      className="flex w-full sm:w-auto justify-center items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs shadow-xs shadow-brand-500/20 cursor-pointer transition-all disabled:opacity-50"
                    >
                      {isUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{isUploading ? 'กำลังอัปโหลด...' : `ยืนยันและอัปโหลด (${stagedFiles.length} ไฟล์)`}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Room Scope Filter & List */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-border/50">
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
                  <label htmlFor="att-room-select" className="font-semibold text-foreground text-xs sm:text-sm shrink-0">แสดงไฟล์ของห้อง:</label>
                  <select
                    id="att-room-select"
                    value={selectedRoom}
                    onChange={(e) => setSelectedRoom(e.target.value)}
                    className="w-full sm:w-auto max-w-full px-3 py-2 sm:py-1.5 rounded-xl bg-background border border-border text-foreground font-semibold text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer"
                  >
                    <option value="ALL">★ ทุกห้องเรียน / ไฟล์รวม (ALL)</option>
                    {rooms.map((r) => (
                      <option key={r} value={r}>
                        ห้อง ม.{r}
                      </option>
                    ))}
                  </select>
                </div>

                <span className="text-xs text-muted-foreground font-medium">
                  บันทึกแล้ว {filteredAttendance.length} ไฟล์
                </span>
              </div>

              {/* List of Attachments */}
              <div className="space-y-2">
                {filteredAttendance.length > 0 ? (
                  <div className="space-y-2">
                    {filteredAttendance.map((file, idx) => (
                      <div
                        key={idx}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-card border border-border shadow-2xs"
                      >
                        <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
                            <Clock className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-foreground truncate" title={file.name || 'รายงานเวลาเรียน.pdf'}>
                              {file.name || 'รายงานเวลาเรียน.pdf'}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              <span className="px-2 py-0.5 rounded-full bg-muted border border-border text-[10px] font-mono font-bold text-foreground shrink-0">
                                {file.roomId === 'ALL' || !file.roomId ? 'ทุกห้อง (ALL)' : `ห้อง ม.${file.roomId}`}
                              </span>
                              <span className="text-[10px] text-muted-foreground uppercase">{file.type} เอกสาร</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/60 shrink-0">
                          <a
                            href={resolveCourseAttachmentUrl(courseId, file.url)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex flex-1 sm:flex-none justify-center items-center gap-1 px-3 py-1.5 sm:py-1 rounded-lg bg-muted hover:bg-muted/80 text-foreground font-semibold text-[11px]"
                            title="ดูตัวอย่างไฟล์"
                          >
                            <span>เปิดดู</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleDelete('attendance', undefined, file.roomId, file.url)}
                            className="p-2 sm:p-1.5 rounded-lg hover:bg-destructive/10 text-destructive cursor-pointer shrink-0"
                            title="ลบไฟล์นี้"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-8 rounded-2xl border-2 border-dashed border-border bg-muted/10 text-center space-y-2">
                    <Clock className="w-8 h-8 text-muted-foreground mx-auto" />
                    <p className="font-semibold text-foreground">
                      ยังไม่มีไฟล์แนบเวลาเรียน {selectedRoom === 'ALL' ? 'ในรายวิชานี้' : `สำหรับห้อง ม.${selectedRoom}`}
                    </p>
                    <p className="text-[11px] text-muted-foreground max-w-sm mx-auto">
                      เมื่อไม่มีไฟล์แนบ ระบบจะไม่พิมพ์หน้าว่างหรือหน้าสอดแทรกในเล่ม ปพ.5 (0 blank pages)
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: SGS Grade Report PDF */}
          {activeTab === 'sgs' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-border bg-muted/20 space-y-1.5">
                <div className="flex items-center gap-2 text-foreground font-bold">
                  <FileText className="w-4 h-4 text-brand-500" />
                  <span>แบบรายงานผลการเรียนจากระบบ SGS</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  พิมพ์แบบรายงานผลการเรียนที่ได้รับอนุมัติจากระบบ SGS ของ สพฐ. เป็นไฟล์ PDF แล้วนำมาแนบที่นี่เพื่อผสานเข้าสู่เล่ม ปพ.5 (องค์ประกอบที่ 7)
                  โดยหากไม่ได้แนบไฟล์ ระบบจะไม่พิมพ์หน้าว่างในเล่ม (สามารถเลือกไฟล์หรือลากวางพร้อมกันหลายไฟล์ได้)
                </p>
              </div>

              {/* Multi-File Upload Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setIsDraggingOver(true)
                }}
                onDragLeave={() => setIsDraggingOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setIsDraggingOver(false)
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    handleFilesSelected(e.dataTransfer.files)
                  }
                }}
                className={`p-3.5 sm:p-4 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center gap-2 text-center ${
                  isDraggingOver
                    ? 'border-brand-500 bg-brand-500/10'
                    : 'border-border hover:border-brand-500/50 hover:bg-muted/30 bg-muted/10'
                }`}
              >
                <div className="w-9 h-9 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="space-y-0.5">
                  <p className="font-bold text-foreground text-xs sm:text-sm">
                    ลากไฟล์ PDF หลายไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    รองรับหลายไฟล์พร้อมกัน — ระบบจะตรวจจับห้องเรียนให้อัตโนมัติจากชื่อไฟล์ เช่น <span className="font-mono text-brand-600 dark:text-brand-400 font-semibold">SGS_4.1.pdf</span>, <span className="font-mono text-brand-600 dark:text-brand-400 font-semibold">ม.4.2.pdf</span>
                  </p>
                </div>
                <label className="inline-flex w-full sm:w-auto justify-center items-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs cursor-pointer transition-all shadow-xs shadow-brand-500/20 text-center">
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>+ เลือกไฟล์ PDF ผลการเรียน SGS (หลายไฟล์)</span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,image/*"
                    disabled={isUploading}
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        handleFilesSelected(e.target.files)
                        e.target.value = ''
                      }
                    }}
                  />
                </label>
              </div>

              {/* Staging Review Card */}
              {stagedFiles.length > 0 && (
                <div className="p-3 sm:p-3.5 rounded-xl border border-brand-500/40 bg-brand-500/5 space-y-3">
                  <div className="flex items-start sm:items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                      <div className="w-6 h-6 rounded-lg bg-brand-500/20 text-brand-600 dark:text-brand-400 flex items-center justify-center font-bold text-xs shrink-0">
                        {stagedFiles.length}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="font-bold text-foreground text-xs sm:text-sm">
                          เตรียมอัปโหลด ({stagedFiles.length} ไฟล์)
                        </h4>
                        <p className="text-[11px] text-muted-foreground">
                          ตรวจพบห้องเรียนอัตโนมัติ ({stagedFiles.filter((f) => f.isAutoDetected).length}/{stagedFiles.length} ห้อง) — สามารถปรับเปลี่ยนห้องได้ก่อนกดยืนยัน
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearStaged}
                      disabled={isUploading}
                      className="text-xs text-muted-foreground hover:text-destructive cursor-pointer font-medium disabled:opacity-50 shrink-0"
                    >
                      ยกเลิกทั้งหมด
                    </button>
                  </div>

                  <div className="max-h-56 overflow-y-auto space-y-2 pr-1 divide-y divide-border/40">
                    {stagedFiles.map((item) => (
                      <div key={item.id} className="pt-2 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <FileText className="w-4 h-4 text-brand-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <span className="text-xs font-semibold text-foreground truncate block" title={item.file.name}>
                              {item.file.name}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {formatBytes(item.file.size)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
                          <div className="flex items-center gap-1.5 flex-1 sm:flex-none min-w-0">
                            <select
                              value={item.roomId}
                              onChange={(e) => handleUpdateStagedRoom(item.id, e.target.value)}
                              className="flex-1 sm:flex-none min-w-0 px-2.5 py-1.5 sm:py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer"
                            >
                              <option value="ALL">★ ทุกห้อง (ALL)</option>
                              {rooms.map((r) => (
                                <option key={r} value={r}>
                                  ห้อง ม.{r}
                                </option>
                              ))}
                            </select>
                            {item.isAutoDetected && (
                              <span className="inline-block px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold border border-emerald-500/20 whitespace-nowrap shrink-0">
                                ✓ อัตโนมัติ
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveStaged(item.id)}
                            disabled={isUploading}
                            className="p-1.5 sm:p-1 rounded-lg hover:bg-destructive/10 text-muted-foreground hover:text-destructive cursor-pointer disabled:opacity-50 shrink-0"
                            title="ลบไฟล์นี้ออก"
                          >
                            <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-border/50">
                    <button
                      type="button"
                      onClick={handleClearStaged}
                      disabled={isUploading}
                      className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-xl border border-border hover:bg-muted text-foreground text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBatchUpload('sgs')}
                      disabled={isUploading}
                      className="flex w-full sm:w-auto justify-center items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs shadow-xs shadow-brand-500/20 cursor-pointer transition-all disabled:opacity-50"
                    >
                      {isUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{isUploading ? 'กำลังอัปโหลด...' : `ยืนยันและอัปโหลด (${stagedFiles.length} ไฟล์)`}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Room Scope Filter & List */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-border/50">
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
                  <label htmlFor="sgs-room-select" className="font-semibold text-foreground text-xs sm:text-sm shrink-0">แสดงไฟล์ของห้อง:</label>
                  <select
                    id="sgs-room-select"
                    value={selectedRoom}
                    onChange={(e) => setSelectedRoom(e.target.value)}
                    className="w-full sm:w-auto max-w-full px-3 py-2 sm:py-1.5 rounded-xl bg-background border border-border text-foreground font-semibold text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 cursor-pointer"
                  >
                    <option value="ALL">★ ทุกห้องเรียน / ไฟล์รวม (ALL)</option>
                    {rooms.map((r) => (
                      <option key={r} value={r}>
                        ห้อง ม.{r}
                      </option>
                    ))}
                  </select>
                </div>

                <span className="text-xs text-muted-foreground font-medium">
                  บันทึกแล้ว {filteredSgs.length} ไฟล์
                </span>
              </div>

              {/* List of Attachments */}
              <div className="space-y-2">
                {filteredSgs.length > 0 ? (
                  <div className="space-y-2">
                    {filteredSgs.map((file, idx) => (
                      <div
                        key={idx}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-card border border-border shadow-2xs"
                      >
                        <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-foreground truncate" title={file.name || 'รายงานผลSGS.pdf'}>
                              {file.name || 'รายงานผลSGS.pdf'}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              <span className="px-2 py-0.5 rounded-full bg-muted border border-border text-[10px] font-mono font-bold text-foreground shrink-0">
                                {file.roomId === 'ALL' || !file.roomId ? 'ทุกห้อง (ALL)' : `ห้อง ม.${file.roomId}`}
                              </span>
                              <span className="text-[10px] text-muted-foreground uppercase">{file.type} เอกสาร</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/60 shrink-0">
                          <a
                            href={resolveCourseAttachmentUrl(courseId, file.url)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex flex-1 sm:flex-none justify-center items-center gap-1 px-3 py-1.5 sm:py-1 rounded-lg bg-muted hover:bg-muted/80 text-foreground font-semibold text-[11px]"
                            title="ดูตัวอย่างไฟล์"
                          >
                            <span>เปิดดู</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleDelete('sgs', undefined, file.roomId, file.url)}
                            className="p-2 sm:p-1.5 rounded-lg hover:bg-destructive/10 text-destructive cursor-pointer shrink-0"
                            title="ลบไฟล์นี้"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-8 rounded-2xl border-2 border-dashed border-border bg-muted/10 text-center space-y-2">
                    <FileText className="w-8 h-8 text-muted-foreground mx-auto" />
                    <p className="font-semibold text-foreground">
                      ยังไม่มีไฟล์แนบรายงาน SGS {selectedRoom === 'ALL' ? 'ในรายวิชานี้' : `สำหรับห้อง ม.${selectedRoom}`}
                    </p>
                    <p className="text-[11px] text-muted-foreground max-w-sm mx-auto">
                      เมื่อไม่มีไฟล์แนบ ระบบจะไม่พิมพ์หน้าว่างหรือหน้าสอดแทรกในเล่ม ปพ.5 (0 blank pages)
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-t border-border px-3.5 sm:px-5 py-3 bg-muted/20 text-xs shrink-0">
          <span className="text-[11px] text-muted-foreground">
            * เอกสาร PDF ที่แนบจะถูกแปลงเป็นหน้าพิมพ์ ปพ.5 แบบคมชัดสูงอัตโนมัติ
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2 rounded-xl bg-card border border-border hover:bg-muted text-foreground font-semibold transition-all cursor-pointer shrink-0"
          >
            {t.common.close}
          </button>
        </div>
      </div>
    </div>
  )
}
