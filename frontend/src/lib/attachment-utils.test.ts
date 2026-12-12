import { describe, expect, it } from 'bun:test'
import {
  parseAttachmentFiles,
  getAttachmentsForRoom,
  getGeneralAttachments,
  detectRoomFromFilename,
  resolveCourseAttachmentUrl,
  CourseAttachmentItem
} from './attachment-utils'

describe('Course Attachment Utilities', () => {
  it('parses JSON array of attachments correctly', () => {
    const raw = JSON.stringify([
      { url: '/uploads/courses/c1/att1.pdf', type: 'pdf', name: 'att1.pdf', roomId: '4.1' },
      { url: '/uploads/courses/c1/att2.pdf', type: 'pdf', name: 'att2.pdf', roomId: '4.2' }
    ])
    const items = parseAttachmentFiles(raw)
    expect(items.length).toBe(2)
    expect(items[0].roomId).toBe('4.1')
    expect(items[1].name).toBe('att2.pdf')
  })

  it('handles legacy single path fallback', () => {
    const items = parseAttachmentFiles(null, '/uploads/courses/c1/legacy.pdf', 'pdf')
    expect(items.length).toBe(1)
    expect(items[0].url).toBe('/uploads/courses/c1/legacy.pdf')
    expect(items[0].roomId).toBe('ALL')
    expect(items[0].type).toBe('pdf')
  })

  it('returns empty array on invalid or empty raw input', () => {
    expect(parseAttachmentFiles(null)).toEqual([])
    expect(parseAttachmentFiles('')).toEqual([])
    expect(parseAttachmentFiles('invalid-json')).toEqual([])
  })

  it('filters attachments specifically by room', () => {
    const attachments: CourseAttachmentItem[] = [
      { url: '/att_41.pdf', type: 'pdf', name: '41.pdf', roomId: '4.1' },
      { url: '/att_42.pdf', type: 'pdf', name: '42.pdf', roomId: '4.2' },
      { url: '/att_all.pdf', type: 'pdf', name: 'all.pdf', roomId: 'ALL' }
    ]

    const room41 = getAttachmentsForRoom(attachments, '4.1', 2, 'ALL')
    expect(room41.length).toBe(1)
    expect(room41[0].url).toBe('/att_41.pdf')

    const room42 = getAttachmentsForRoom(attachments, '4.2', 2, 'ALL')
    expect(room42.length).toBe(1)
    expect(room42[0].url).toBe('/att_42.pdf')

    // Room 4.3 has no specific file, and scope is 'ALL' with multiple rooms -> returns empty (handled at course level)
    const room43 = getAttachmentsForRoom(attachments, '4.3', 2, 'ALL')
    expect(room43.length).toBe(0)

    // When room 4.3 is explicitly selected in single-room scope, fallback to ALL
    const room43Selected = getAttachmentsForRoom(attachments, '4.3', 2, '4.3')
    expect(room43Selected.length).toBe(1)
    expect(room43Selected[0].url).toBe('/att_all.pdf')
  })

  it('correctly retrieves general course-level attachments', () => {
    const attachments: CourseAttachmentItem[] = [
      { url: '/att_41.pdf', type: 'pdf', name: '41.pdf', roomId: '4.1' },
      { url: '/att_all.pdf', type: 'pdf', name: 'all.pdf', roomId: 'ALL' }
    ]
    const general = getGeneralAttachments(attachments)
    expect(general.length).toBe(1)
    expect(general[0].url).toBe('/att_all.pdf')
  })
})

describe('Smart Room Auto-Detection', () => {
  const rooms = ['4.1', '4.2', '4.3', '4.5', '4.10', '4.12', '4.15', '4.16']

  it('matches standard dot notation (e.g. 4.1, 4.12, 4.16)', () => {
    const res1 = detectRoomFromFilename('เวลาเรียน_4.1.pdf', rooms)
    expect(res1.isAutoDetected).toBe(true)
    expect(res1.roomId).toBe('4.1')

    const res12 = detectRoomFromFilename('เวลาเรียน_4.12.pdf', rooms)
    expect(res12.isAutoDetected).toBe(true)
    expect(res12.roomId).toBe('4.12')

    const res16 = detectRoomFromFilename('เวลาเรียน_4.16.pdf', rooms)
    expect(res16.isAutoDetected).toBe(true)
    expect(res16.roomId).toBe('4.16')
  })

  it('matches Thai prefix (e.g. ม.4.2, ม4.10, ห้อง 4.5)', () => {
    const res2 = detectRoomFromFilename('SGS_ม.4.2_ฉบับสมบูรณ์.pdf', rooms)
    expect(res2.isAutoDetected).toBe(true)
    expect(res2.roomId).toBe('4.2')

    const res10 = detectRoomFromFilename('ม4.10_attendance.pdf', rooms)
    expect(res10.isAutoDetected).toBe(true)
    expect(res10.roomId).toBe('4.10')

    const res5 = detectRoomFromFilename('รายงานห้อง 4.5.pdf', rooms)
    expect(res5.isAutoDetected).toBe(true)
    expect(res5.roomId).toBe('4.5')
  })

  it('matches hyphen, slash, and underscore (e.g. 4-3, 4_15, 4/1)', () => {
    const resDash = detectRoomFromFilename('score-4-3-final.pdf', rooms)
    expect(resDash.isAutoDetected).toBe(true)
    expect(resDash.roomId).toBe('4.3')

    const resUnderscore = detectRoomFromFilename('sgs_4_15_signed.pdf', rooms)
    expect(resUnderscore.isAutoDetected).toBe(true)
    expect(resUnderscore.roomId).toBe('4.15')

    const resSlash = detectRoomFromFilename('ห้อง4/1.pdf', rooms)
    expect(resSlash.isAutoDetected).toBe(true)
    expect(resSlash.roomId).toBe('4.1')
  })

  it('matches 3-digit room code format (e.g. 401 for 4.1, 412 for 4.12)', () => {
    const res401 = detectRoomFromFilename('studentcare_401.pdf', rooms)
    expect(res401.isAutoDetected).toBe(true)
    expect(res401.roomId).toBe('4.1')

    const res412 = detectRoomFromFilename('sgs_export_412.pdf', rooms)
    expect(res412.isAutoDetected).toBe(true)
    expect(res412.roomId).toBe('4.12')
  })

  it('matches room number when only "ห้อง N" is in filename', () => {
    const res = detectRoomFromFilename('ใบรายชื่อห้อง 5.pdf', rooms)
    expect(res.isAutoDetected).toBe(true)
    expect(res.roomId).toBe('4.5')
  })

  it('matches "ALL" or "รวม" keywords', () => {
    const resAll = detectRoomFromFilename('attendance_ALL.pdf', rooms)
    expect(resAll.isAutoDetected).toBe(true)
    expect(resAll.roomId).toBe('ALL')

    const resThaiAll = detectRoomFromFilename('ผลการเรียนรวมทุกห้อง.pdf', rooms)
    expect(resThaiAll.isAutoDetected).toBe(true)
    expect(resThaiAll.roomId).toBe('ALL')
  })

  it('safely falls back to defaultRoom when no room is detected', () => {
    const resUnknown = detectRoomFromFilename('random_document_sample.pdf', rooms, '4.2')
    expect(resUnknown.isAutoDetected).toBe(false)
    expect(resUnknown.roomId).toBe('4.2')

    const resDefaultAll = detectRoomFromFilename('', rooms)
    expect(resDefaultAll.isAutoDetected).toBe(false)
    expect(resDefaultAll.roomId).toBe('ALL')
  })
})

describe('resolveCourseAttachmentUrl', () => {
  it('keeps authenticated /api/courses/ URLs unchanged', () => {
    const url = '/api/courses/abc-123/attachments/file?name=doc.pdf'
    expect(resolveCourseAttachmentUrl('abc-123', url)).toBe(url)
  })

  it('maps legacy /uploads/courses/ paths to authenticated endpoint', () => {
    expect(
      resolveCourseAttachmentUrl('abc-123', '/uploads/courses/abc-123/att_1.pdf')
    ).toBe('/api/courses/abc-123/attachments/file?name=att_1.pdf')
  })

  it('blocks unsafe javascript: and data: schemes', () => {
    expect(resolveCourseAttachmentUrl('abc-123', 'javascript:alert(1)')).toBe('')
    expect(resolveCourseAttachmentUrl('abc-123', 'data:text/html,<script>alert(1)</script>')).toBe('')
  })
})


