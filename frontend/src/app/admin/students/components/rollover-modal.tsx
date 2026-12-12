'use client'

import * as React from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  GraduationCap,
  RefreshCw,
  Sparkles,
  Upload,
  Users,
  X
} from 'lucide-react'

export interface RolloverPreview {
  m6ActiveCount: number
  m5ActiveCount: number
  m4ActiveCount: number
  graduatedCount: number
  otherStatusCount: number
  activeM6Rooms: string[]
  canPromote: boolean
  promoteBlockReason?: string
}

interface RolloverModalProps {
  isOpen: boolean
  onClose: () => void
  rolloverStep: 1 | 2 | 3 | 4
  setRolloverStep: React.Dispatch<React.SetStateAction<1 | 2 | 3 | 4>>
  rolloverPreview: RolloverPreview | null
  graduationReason: string
  setGraduationReason: (val: string) => void
  isGraduatingM6: boolean
  onGraduateM6: () => void
  promotionReason: string
  setPromotionReason: (val: string) => void
  isPromoting: boolean
  onPromoteStudents: () => void
  shortSystemName: string
  onOpenImportStudents: () => void
}

export function RolloverModal({
  isOpen,
  onClose,
  rolloverStep,
  setRolloverStep,
  rolloverPreview,
  graduationReason,
  setGraduationReason,
  isGraduatingM6,
  onGraduateM6,
  promotionReason,
  setPromotionReason,
  isPromoting,
  onPromoteStudents,
  shortSystemName,
  onOpenImportStudents
}: RolloverModalProps) {
  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-card border border-border rounded-3xl p-6 max-w-2xl w-full shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-600 dark:text-purple-400">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base text-foreground">
                ระบบเลื่อนชั้นปีการศึกษา (Year-End Rollover Wizard)
              </h3>
              <p className="text-xs text-muted-foreground">
                ดำเนินการเปลี่ยนผ่านปีการศึกษา: ม.6 จบการศึกษา, เลื่อนชั้น ม.4-ม.5, และรับ ม.4 ใหม่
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

        <div className="grid grid-cols-4 gap-2 text-xs font-semibold">
          {([
            [1, '1. จบ ม.6'],
            [2, '2. เลื่อน ม.4-ม.5'],
            [3, '3. รับ ม.4 ใหม่'],
            [4, '4. เปิดปีใหม่']
          ] as const).map(([step, label]) => (
            <button
              key={step}
              type="button"
              onClick={() => setRolloverStep(step)}
              className={`py-2 px-3 rounded-xl border text-center transition-all cursor-pointer ${
                rolloverStep === step
                  ? 'border-purple-500 bg-purple-500/10 text-purple-700 dark:text-purple-300'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {rolloverStep === 1 && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-2xl border border-purple-500/30 bg-purple-500/5 space-y-1">
                <span className="text-[11px] text-muted-foreground block">ม.6 ในห้องปกติ</span>
                <span className="text-xl font-bold font-mono text-purple-600 dark:text-purple-400">
                  {rolloverPreview?.m6ActiveCount ?? '...'}
                </span>
                <span className="text-[10px] text-muted-foreground block">คน (รอจบการศึกษา)</span>
              </div>
              <div className="p-3 rounded-2xl border border-border bg-card space-y-1">
                <span className="text-[11px] text-muted-foreground block">ม.5 ในห้องปกติ</span>
                <span className="text-xl font-bold font-mono text-foreground">
                  {rolloverPreview?.m5ActiveCount ?? '...'}
                </span>
                <span className="text-[10px] text-muted-foreground block">คน (รอขึ้น ม.6)</span>
              </div>
              <div className="p-3 rounded-2xl border border-border bg-card space-y-1">
                <span className="text-[11px] text-muted-foreground block">ม.4 ในห้องปกติ</span>
                <span className="text-xl font-bold font-mono text-foreground">
                  {rolloverPreview?.m4ActiveCount ?? '...'}
                </span>
                <span className="text-[10px] text-muted-foreground block">คน (รอขึ้น ม.5)</span>
              </div>
              <div className="p-3 rounded-2xl border border-border bg-card space-y-1">
                <span className="text-[11px] text-muted-foreground block">จบการศึกษาแล้ว</span>
                <span className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
                  {rolloverPreview?.graduatedCount ?? '...'}
                </span>
                <span className="text-[10px] text-muted-foreground block">คน (ศิษย์เก่า)</span>
              </div>
            </div>

            {(rolloverPreview?.m6ActiveCount ?? 0) > 0 ? (
              <div className="space-y-3 p-4 rounded-2xl border border-purple-500/30 bg-purple-500/5">
                <div className="flex items-start gap-2.5">
                  <GraduationCap className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h4 className="font-bold text-foreground">
                      อนุมัติจบการศึกษานักเรียนชั้น ม.6 ทั้งหมด ({rolloverPreview?.m6ActiveCount} คน)
                    </h4>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">
                      เมื่ออนุมัติ นักเรียน ม.6 ทั้งหมดจะเปลี่ยนสถานะเป็น <span className="font-semibold text-purple-600 dark:text-purple-400">จบการศึกษา (GRADUATED)</span> โดยประวัติผลการเรียนตลอด 3 ปี (ม.4 - ม.6) จะถูกเก็บรักษาไว้อย่างสมบูรณ์ 100% และห้อง 6.1 - 6.16 จะว่างลงเพื่อรองรับนักเรียน ม.5 ที่จะเลื่อนชั้นขึ้นมา
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-purple-500/20 space-y-1.5">
                  <label className="block text-foreground font-semibold">ระบุหมายเหตุการจบการศึกษา:</label>
                  <input
                    type="text"
                    value={graduationReason}
                    onChange={(e) => setGraduationReason(e.target.value)}
                    placeholder="จบการศึกษาตามหลักสูตรแกนกลางการศึกษาขั้นพื้นฐาน"
                    className="w-full px-3 py-2 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-purple-500/30 text-xs"
                  />
                </div>

                <button
                  type="button"
                  onClick={onGraduateM6}
                  disabled={isGraduatingM6}
                  className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 active:scale-98 text-white font-semibold flex items-center justify-center gap-2 shadow-xs shadow-purple-600/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  <GraduationCap className="w-4 h-4" />
                  <span>{isGraduatingM6 ? 'กำลังบันทึกการจบการศึกษา...' : `ยืนยันอนุมัติจบการศึกษา ม.6 ทั้งหมด (${rolloverPreview?.m6ActiveCount} คน)`}</span>
                </button>
              </div>
            ) : (
              <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 space-y-2">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>นักเรียนชั้น ม.6 จบการศึกษาเรียบร้อยแล้ว</span>
                </div>
                <p className="text-muted-foreground text-[11px]">
                  ห้อง ม.6.1 ถึง ม.6.16 ว่างเรียบร้อยแล้ว พร้อมสำหรับเลื่อนนักเรียนชั้น ม.5 ขึ้นเป็น ม.6
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setRolloverStep(2)}
                    className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <span>ไปขั้นตอนที่ 2: เลื่อนชั้น ม.4 และ ม.5</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {rolloverStep === 2 && (
          <div className="space-y-4 text-xs">
            {!rolloverPreview?.canPromote ? (
              <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-2">
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold">
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                  <span>ไม่สามารถเลื่อนชั้นได้ในขณะนี้</span>
                </div>
                <p className="text-muted-foreground text-[11px] leading-relaxed">
                  {rolloverPreview?.promoteBlockReason || 'ยังมีนักเรียน ม.6 ค้างอยู่ในห้องเรียนปกติ กรุณาดำเนินการอนุมัติจบการศึกษา ม.6 ในขั้นตอนที่ 1 ให้เรียบร้อยก่อน'}
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setRolloverStep(1)}
                    className="px-4 py-2 rounded-xl border border-border bg-card hover:bg-muted font-semibold cursor-pointer"
                  >
                    กลับไปขั้นตอนที่ 1: จบ ม.6
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-2xl border border-brand-500/30 bg-brand-500/5 space-y-1">
                    <span className="text-[11px] font-semibold text-brand-700 dark:text-brand-300">
                      เลื่อน ม.5 ➔ ม.6 (16 ห้อง)
                    </span>
                    <span className="text-2xl font-bold font-mono text-brand-600 dark:text-brand-400 block">
                      {rolloverPreview.m5ActiveCount} คน
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      ห้อง 5.1-5.16 ปรับเป็น 6.1-6.16
                    </span>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-brand-500/30 bg-brand-500/5 space-y-1">
                    <span className="text-[11px] font-semibold text-brand-700 dark:text-brand-300">
                      เลื่อน ม.4 ➔ ม.5 (16 ห้อง)
                    </span>
                    <span className="text-2xl font-bold font-mono text-brand-600 dark:text-brand-400 block">
                      {rolloverPreview.m4ActiveCount} คน
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      ห้อง 4.1-4.16 ปรับเป็น 5.1-5.16
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-border bg-muted/40 space-y-3">
                  <div className="space-y-1">
                    <h4 className="font-bold text-foreground">
                      การเลื่อนชั้นปีการศึกษาแบบ 1-to-1 (ห้องเดิม)
                    </h4>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">
                      ระบบจะเลื่อนห้องเรียนให้อัตโนมัติในฐานข้อมูลแบบ Transaction ที่ปลอดภัย:
                      <br />• ม.5.1 ถึง ม.5.16 ➔ เลื่อนเป็น ม.6.1 ถึง ม.6.16
                      <br />• ม.4.1 ถึง ม.4.16 ➔ เลื่อนเป็น ม.5.1 ถึง ม.5.16
                      <br />• คงเลขที่, วิชาเลือก, และกลุ่มภาษาเดิม พร้อมบันทึกประวัติ Audit Trail
                    </p>
                  </div>

                  <div className="pt-2 border-t border-border space-y-1.5">
                    <label className="block text-foreground font-semibold">หมายเหตุการเลื่อนชั้น:</label>
                    <input
                      type="text"
                      value={promotionReason}
                      onChange={(e) => setPromotionReason(e.target.value)}
                      placeholder="เลื่อนชั้นปีการศึกษา (5.x -> 6.x, 4.x -> 5.x)"
                      className="w-full px-3 py-2 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 text-xs"
                    />
                  </div>

                  {rolloverPreview.m5ActiveCount > 0 || rolloverPreview.m4ActiveCount > 0 ? (
                    <button
                      type="button"
                      onClick={onPromoteStudents}
                      disabled={isPromoting}
                      className="w-full py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 active:scale-98 text-white font-semibold flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>{isPromoting ? 'กำลังดำเนินการเลื่อนชั้น...' : `ยืนยันเลื่อนชั้นปีการศึกษา (${rolloverPreview.m5ActiveCount + rolloverPreview.m4ActiveCount} คน)`}</span>
                    </button>
                  ) : (
                    <div className="flex items-center justify-between p-3 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                      <span className="font-semibold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        เลื่อนชั้นเรียบร้อยแล้ว หรือไม่มีนักเรียนที่ต้องเลื่อน
                      </span>
                      <button
                        type="button"
                        onClick={() => setRolloverStep(3)}
                        className="px-3 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer"
                      >
                        <span>ไปขั้นตอนที่ 3: รับ ม.4 ใหม่</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {rolloverStep === 3 && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 space-y-2">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span>ห้องเรียน ม.4.1 ถึง ม.4.16 ว่างพร้อมรับนักเรียนใหม่แล้ว!</span>
              </div>
              <p className="text-muted-foreground text-[11px] leading-relaxed">
                ขณะนี้นักเรียน ม.4 เดิมได้เลื่อนขึ้นไปอยู่ ม.5 เรียบร้อยแล้ว ฝ่ายทะเบียนสามารถนำเข้าไฟล์รายชื่อนักเรียนใหม่ ม.4.1 ถึง ม.4.16 (~480-500 คน) เข้าสู่ระบบ {shortSystemName} ได้ทันที
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-4 rounded-2xl border border-border bg-card space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1">
                  <span className="font-bold text-foreground flex items-center gap-1.5">
                    <Download className="w-4 h-4 text-brand-500" />
                    แม่แบบไฟล์ Excel สำหรับ ม.4 ใหม่
                  </span>
                  <p className="text-muted-foreground text-[11px] leading-relaxed">
                    ดาวน์โหลดเทมเพลตรายชื่อนักเรียน พร้อมคอลัมน์เลขประจำตัว, คำนำหน้า, ชื่อ-สกุล, ห้อง (4.1-4.16), เลขที่, ภาษาที่ 3, และวิชาเลือก
                  </p>
                </div>
                <a
                  href="/api/templates/students.xlsx"
                  download={`Template_นักเรียน_${shortSystemName}.xlsx`}
                  className="w-full py-2 px-3 rounded-xl border border-border hover:bg-muted font-semibold flex items-center justify-center gap-1.5 text-center text-foreground transition-all"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ดาวน์โหลดแม่แบบ Excel</span>
                </a>
              </div>

              <div className="p-4 rounded-2xl border border-brand-500/30 bg-brand-500/5 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1">
                  <span className="font-bold text-foreground flex items-center gap-1.5">
                    <Upload className="w-4 h-4 text-brand-500" />
                    นำเข้าไฟล์รายชื่อนักเรียน ม.4
                  </span>
                  <p className="text-muted-foreground text-[11px] leading-relaxed">
                    เปิดหน้าต่างอัปโหลดไฟล์ Excel/CSV เพื่อนำเข้านักเรียนใหม่ ม.4 เข้าสู่ระบบทันที
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenImportStudents}
                  className="w-full py-2 px-3 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>เปิดหน้าต่างนำเข้าไฟล์นักเรียน</span>
                </button>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setRolloverStep(4)}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <span>ไปขั้นตอนที่ 4: แต่งตั้งครูที่ปรึกษา & เปิดปีใหม่</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {rolloverStep === 4 && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-2xl border border-purple-500/30 bg-purple-500/5 space-y-1">
              <h4 className="font-bold text-foreground flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                ขั้นตอนสุดท้ายในการเปลี่ยนปีการศึกษา
              </h4>
              <p className="text-muted-foreground text-[11px] leading-relaxed">
                หลังจากเลื่อนชั้นและนำเข้านักเรียนเรียบร้อยแล้ว ให้ดำเนินการ 2 ส่วนนี้เพื่อเริ่มปีการศึกษาใหม่อย่างสมบูรณ์:
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <a
                href="/admin/advisors"
                className="p-4 rounded-2xl border border-border bg-card hover:bg-muted/40 transition-all space-y-2 block"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-foreground flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-brand-500" />
                    1. แต่งตั้งครูที่ปรึกษา 48 ห้อง
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                </div>
                <p className="text-muted-foreground text-[11px] leading-relaxed">
                  อัปเดตคำสั่งแต่งตั้งครูที่ปรึกษาประจำห้อง 4.1 ถึง 6.16 (1-3 ท่านต่อห้อง) สำหรับปีการศึกษาใหม่
                </p>
              </a>

              <a
                href="/admin/terms"
                className="p-4 rounded-2xl border border-border bg-card hover:bg-muted/40 transition-all space-y-2 block"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-foreground flex items-center gap-1.5">
                    <RefreshCw className="w-4 h-4 text-purple-500" />
                    2. เปิดปีการศึกษาใหม่ (Activate)
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                </div>
                <p className="text-muted-foreground text-[11px] leading-relaxed">
                  สร้างปีการศึกษาใหม่ เช่น 2569 ภาคเรียนที่ 1 และกด &quot;ตั้งเป็นภาคเรียนปัจจุบัน&quot; เพื่อให้ครูเริ่มสร้างรายวิชาได้ทันที
                </p>
              </a>
            </div>

            <div className="pt-3 border-t border-border flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold transition-all cursor-pointer shadow-xs"
              >
                เสร็จสิ้นการเลื่อนชั้นปีการศึกษา
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
