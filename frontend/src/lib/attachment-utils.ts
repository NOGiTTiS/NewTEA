export interface CourseAttachmentItem {
  url: string
  type: 'pdf' | 'image'
  name: string
  roomId?: string
}

export function parseAttachmentFiles(
  raw: unknown,
  legacyPath?: string,
  legacyType?: string
): CourseAttachmentItem[] {
  if (Array.isArray(raw)) {
    return raw as CourseAttachmentItem[]
  }
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as CourseAttachmentItem[]
      }
    } catch {
      // fallback
    }
  }
  if (legacyPath) {
    return [
      {
        url: legacyPath,
        type: (legacyType === 'pdf' ? 'pdf' : 'image') as 'pdf' | 'image',
        name: legacyPath.split('/').pop() || 'ไฟล์แนบ',
        roomId: 'ALL'
      }
    ]
  }
  return []
}

export function getAttachmentsForRoom(
  attachments: CourseAttachmentItem[],
  room: string,
  totalRoomsCount: number = 1,
  selectedScope: string = 'ALL'
): CourseAttachmentItem[] {
  const roomSpecific = attachments.filter((a) => a.roomId === room)
  if (roomSpecific.length > 0) {
    return roomSpecific
  }
  const general = attachments.filter((a) => !a.roomId || a.roomId === 'ALL')
  if (general.length > 0) {
    if (totalRoomsCount <= 1 || selectedScope !== 'ALL') {
      return general
    }
  }
  return []
}

export function getGeneralAttachments(
  attachments: CourseAttachmentItem[]
): CourseAttachmentItem[] {
  return attachments.filter((a) => !a.roomId || a.roomId === 'ALL')
}

export interface RoomDetectionResult {
  roomId: string
  isAutoDetected: boolean
}

export function detectRoomFromFilename(
  filename: string,
  availableRooms: string[],
  defaultRoom: string = 'ALL'
): RoomDetectionResult {
  if (!filename) {
    return { roomId: defaultRoom, isAutoDetected: false }
  }

  // Remove extension
  const nameWithoutExt = filename.replace(/\.[^/.]+$/, '')
  const lowerName = nameWithoutExt.toLowerCase()

  // Sort available rooms by length descending to match e.g. "4.12" before "4.1"
  const sortedRooms = [...availableRooms].sort((a, b) => b.length - a.length)

  // 1. Direct or delimiter variations: e.g. 4.1, 4-1, 4_1, 4/1, ม.4.1, ห้อง 4.1
  for (const room of sortedRooms) {
    const escapedDot = room.replace('.', '\\.')
    const [grade, roomNum] = room.split('.')

    // Pattern A: dot, dash, underscore, slash e.g. 4.1, 4-1, 4_1, 4/1
    const patternSeparators = new RegExp(`(^|[^0-9])(${escapedDot}|${grade}[-_/]${roomNum})([^0-9]|$)`, 'i')
    if (patternSeparators.test(nameWithoutExt)) {
      return { roomId: room, isAutoDetected: true }
    }

    // Pattern B: Thai prefixes: ม.4.1, ม4.1, ห้อง 4.1, ห้อง 4-1
    const patternThaiPrefix = new RegExp(`(ม\\.?\\s*|ห้อง\\s*)(${escapedDot}|${grade}[-_/]?${roomNum})([^0-9]|$)`, 'i')
    if (patternThaiPrefix.test(nameWithoutExt)) {
      return { roomId: room, isAutoDetected: true }
    }

    // Pattern C: 3-digit room code: e.g. 401 for 4.1, 412 for 4.12, 605 for 6.5
    if (grade && roomNum) {
      const roomNumInt = parseInt(roomNum, 10)
      const paddedNum = roomNumInt < 10 ? `0${roomNumInt}` : `${roomNumInt}`
      const threeDigit = `${grade}${paddedNum}`
      const threeDigitRegex = new RegExp(`(^|[^0-9])${threeDigit}([^0-9]|$)`)
      if (threeDigitRegex.test(nameWithoutExt)) {
        return { roomId: room, isAutoDetected: true }
      }
    }
  }

  // 2. Check for "ห้อง N" or "room N" when room number matches an available room
  for (const room of sortedRooms) {
    const [, roomNum] = room.split('.')
    if (roomNum) {
      const roomNumOnlyRegex = new RegExp(`(ห้อง|room)\\s*0?${roomNum}([^0-9]|$)`, 'i')
      if (roomNumOnlyRegex.test(nameWithoutExt)) {
        return { roomId: room, isAutoDetected: true }
      }
    }
  }

  // 3. Check for ALL or รวม
  if (/(^|[^a-zA-Z])all([^a-zA-Z]|$)|รวม/i.test(lowerName)) {
    return { roomId: 'ALL', isAutoDetected: true }
  }

  return { roomId: defaultRoom, isAutoDetected: false }
}

/**
 * Resolves a course attachment URL through the authenticated download endpoint
 * and blocks unsafe schemes such as javascript: or data:.
 */
export function resolveCourseAttachmentUrl(courseId: string, rawUrl?: string): string {
  const url = (rawUrl || '').trim()
  if (!url) return ''

  if (url.startsWith('/api/courses/')) {
    return url
  }

  const legacyMatch = url.match(/^\/uploads\/courses\/[^/]+\/([^/?#]+)$/)
  if (legacyMatch && legacyMatch[1]) {
    return `/api/courses/${encodeURIComponent(courseId)}/attachments/file?name=${encodeURIComponent(legacyMatch[1])}`
  }

  if (url.startsWith('https://') || url.startsWith('http://')) {
    return url
  }

  return ''
}

