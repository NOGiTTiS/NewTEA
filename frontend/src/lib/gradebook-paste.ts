const THAI_DIGIT_MAP: Record<string, string> = {
  '๐': '0',
  '๑': '1',
  '๒': '2',
  '๓': '3',
  '๔': '4',
  '๕': '5',
  '๖': '6',
  '๗': '7',
  '๘': '8',
  '๙': '9'
}

export function normalizeThaiDigits(input: string): string {
  return input.replace(/[๐-๙]/g, (ch) => THAI_DIGIT_MAP[ch] ?? ch)
}

export function parseClipboardGrid(rawText: string): string[][] {
  if (!rawText) return []

  let normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (normalized.endsWith('\n')) {
    normalized = normalized.slice(0, -1)
  }
  if (normalized === '') return []

  const rows: string[][] = []
  let currentRow: string[] = []
  let currentCell = ''
  let inQuotes = false
  let atCellStart = true

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < normalized.length && normalized[i + 1] === '"') {
          currentCell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        currentCell += ch
      }
      continue
    }

    if (atCellStart && ch === '"') {
      inQuotes = true
      atCellStart = false
      continue
    }

    if (ch === '\t') {
      currentRow.push(currentCell)
      currentCell = ''
      atCellStart = true
      continue
    }

    if (ch === '\n') {
      currentRow.push(currentCell)
      rows.push(currentRow)
      currentRow = []
      currentCell = ''
      atCellStart = true
      continue
    }

    currentCell += ch
    atCellStart = false
  }

  currentRow.push(currentCell)
  rows.push(currentRow)

  return rows
}

export function isMultiCellGrid(grid: string[][]): boolean {
  return grid.length > 1 || (grid.length === 1 && grid[0].length > 1)
}

export function isAbsentToken(raw: string): boolean {
  const trimmed = raw.trim()
  return trimmed === 'ข' || trimmed === 'x' || trimmed === 'X'
}

export function parseStrictNumber(raw: string): number | null {
  const normalized = normalizeThaiDigits(raw).trim()
  if (!normalized) return null
  const withoutThousands = normalized.replace(/,/g, '')
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(withoutThousands)) {
    return null
  }
  const num = Number(withoutThousands)
  return Number.isFinite(num) ? num : null
}

export function detectHeaderRow(grid: string[][], allowAbsentTokens: boolean): boolean {
  if (grid.length < 2) return false
  const nonEmptyCells = grid[0].map((c) => c.trim()).filter((c) => c !== '')
  if (nonEmptyCells.length === 0) return false

  return nonEmptyCells.every((cell) => {
    if (parseStrictNumber(cell) !== null) return false
    if (allowAbsentTokens && isAbsentToken(cell)) return false
    return true
  })
}

export type ParsedScoreCell =
  | { kind: 'empty' }
  | { kind: 'absent' }
  | { kind: 'value'; value: number; clamped: boolean }
  | { kind: 'invalid' }

export function parseScoreCellInput(raw: string, maxScore: number): ParsedScoreCell {
  const trimmed = raw.trim()
  if (trimmed === '') return { kind: 'empty' }
  if (isAbsentToken(trimmed)) return { kind: 'absent' }

  const num = parseStrictNumber(trimmed)
  if (num === null) return { kind: 'invalid' }

  if (num < 0) return { kind: 'value', value: 0, clamped: true }
  if (num > maxScore) return { kind: 'value', value: maxScore, clamped: true }
  return { kind: 'value', value: num, clamped: false }
}

export type ParsedNumericCell =
  | { kind: 'empty' }
  | { kind: 'value'; value: number; clamped: boolean }
  | { kind: 'invalid' }

export function parseAttendanceCellInput(raw: string, maxHours: number): ParsedNumericCell {
  const trimmed = raw.trim()
  if (trimmed === '') return { kind: 'empty' }

  const num = parseStrictNumber(trimmed)
  if (num === null) return { kind: 'invalid' }

  if (num < 0) return { kind: 'value', value: 0, clamped: true }
  if (num > maxHours) return { kind: 'value', value: maxHours, clamped: true }
  const rounded = Math.round(num * 100) / 100
  return { kind: 'value', value: rounded, clamped: false }
}

export function parseSubscoreCellInput(raw: string): ParsedNumericCell {
  const trimmed = raw.trim()
  if (trimmed === '') return { kind: 'empty' }

  const num = parseStrictNumber(trimmed)
  if (num === null) return { kind: 'invalid' }

  const rounded = Math.round(num)
  if (rounded < 0) return { kind: 'value', value: 0, clamped: true }
  if (rounded > 3) return { kind: 'value', value: 3, clamped: true }
  return { kind: 'value', value: rounded, clamped: rounded !== num }
}
