'use client'

import * as React from 'react'
import { AlertTriangle, ClipboardCopy, X } from 'lucide-react'
import { AutoSGSExportMode } from '@/lib/calculation-engine'

interface AutoSgsRoomModalProps {
  isOpen: boolean
  pendingAutoSGSMode: AutoSGSExportMode | null
  totalStudents: number
  rooms: string[]
  roomCountsMap: Map<string, number>
  onSelectRoom: (roomId: string) => void
  onExportAllRooms: () => void
  onClose: () => void
}

export function AutoSgsRoomModal({
  isOpen,
  pendingAutoSGSMode,
  totalStudents,
  rooms,
  roomCountsMap,
  onSelectRoom,
  onExportAllRooms,
  onClose
}: AutoSgsRoomModalProps) {
  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-card border border-border w-full max-w-lg rounded-2xl p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-brand-50 dark:bg-brand-950 flex items-center justify-center text-brand-600 dark:text-brand-400">
              <ClipboardCopy className="w-4 h-4 shrink-0" />
            </div>
            <div>
              <h3 className="font-bold text-base text-foreground leading-tight">
                เลือกห้องเรียนสำหรับ AutoSGS
              </h3>
              <p className="text-[11px] text-muted-foreground">
                {pendingAutoSGSMode === 'SCORES_MIDTERM'
                  ? 'โหมด: คะแนนก่อนกลางภาค + กลางภาค'
                  : pendingAutoSGSMode === 'SCORES_FINAL'
                  ? 'โหมด: คะแนนหลังกลางภาค + ปลายภาค'
                  : pendingAutoSGSMode === 'DESIRABLE'
                  ? 'โหมด: คุณลักษณะอันพึงประสงค์ (8 ช่อง)'
                  : 'โหมด: การอ่าน คิดวิเคราะห์ และเขียน (5 ช่อง)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-all cursor-pointer"
          >
            <X className="w-5 h-5 shrink-0" />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>คำเตือน: ระบบ SGS บันทึกผลการเรียนทีละห้องเรียน</span>
          </div>
          <p className="leading-relaxed">
            เนื่องจากท่านกำลังเลือกแท็บ <strong>&quot;รวมทุกห้อง (ALL)&quot;</strong> การคัดลอกนักเรียนทั้งหมด ({totalStudents} คน) จะทำให้คะแนนพิมพ์ล้นออกนอกตารางในเว็บ SGS กรุณาเลือกห้องเรียนที่ท่านเปิดอยู่ใน SGS:
          </p>
        </div>

        <div className="space-y-2">
          <label className="font-semibold text-xs text-foreground block">
            คลิกเลือกห้องเรียนเพื่อคัดลอกลง Clipboard ทันที:
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto p-1">
            {rooms.map((roomId) => {
              const roomStudentCount = roomCountsMap.get(roomId) ?? 0
              return (
                <button
                  key={roomId}
                  type="button"
                  onClick={() => onSelectRoom(roomId)}
                  className="flex flex-col items-center justify-center p-3 rounded-xl border border-border bg-card hover:border-brand-500 hover:bg-brand-50/50 dark:hover:bg-brand-950/40 transition-all cursor-pointer text-center group"
                >
                  <span className="font-bold text-sm text-foreground group-hover:text-brand-600 dark:group-hover:text-brand-400">
                    ห้อง {roomId}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {roomStudentCount} คน
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onExportAllRooms}
            className="text-[11px] text-muted-foreground hover:text-foreground underline decoration-dotted transition-colors cursor-pointer"
            title="คัดลอกนักเรียนครบทุกคนเพื่อสำรองข้อมูลภายนอก"
          >
            ยืนยันคัดลอกรวมทุกห้อง ({totalStudents} คน)
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-xl border border-border hover:bg-muted text-xs font-semibold text-foreground transition-all cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  )
}
