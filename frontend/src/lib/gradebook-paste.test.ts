import { describe, expect, it } from 'bun:test'
import {
  detectHeaderRow,
  isAbsentToken,
  isMultiCellGrid,
  normalizeThaiDigits,
  parseAttendanceCellInput,
  parseClipboardGrid,
  parseScoreCellInput,
  parseStrictNumber,
  parseSubscoreCellInput
} from './gradebook-paste'

describe('Gradebook Excel Paste Utilities', () => {
  describe('normalizeThaiDigits', () => {
    it('converts Thai numerals to ASCII digits', () => {
      expect(normalizeThaiDigits('๑๘.๕')).toBe('18.5')
      expect(normalizeThaiDigits('๐๑๒๓๔๕๖๗๘๙')).toBe('0123456789')
    })
  })

  describe('parseClipboardGrid & isMultiCellGrid', () => {
    it('handles single-cell Windows Excel clipboard with trailing CRLF', () => {
      const grid = parseClipboardGrid('18\r\n')
      expect(grid).toEqual([['18']])
      expect(isMultiCellGrid(grid)).toBe(false)
    })

    it('preserves trailing blank cell in vertical multi-row paste', () => {
      const grid = parseClipboardGrid('15\r\n\r\n')
      expect(grid).toEqual([['15'], ['']])
      expect(isMultiCellGrid(grid)).toBe(true)
    })

    it('preserves leading blank cell in vertical paste', () => {
      const grid = parseClipboardGrid('\r\n15\r\n')
      expect(grid).toEqual([[''], ['15']])
      expect(isMultiCellGrid(grid)).toBe(true)
    })

    it('parses 2D TSV matrix from Windows Excel and Google Sheets', () => {
      const grid = parseClipboardGrid('10\t8.5\tข\r\n9\t\t7\r\n')
      expect(grid).toEqual([
        ['10', '8.5', 'ข'],
        ['9', '', '7']
      ])
      expect(isMultiCellGrid(grid)).toBe(true)

      const gsGrid = parseClipboardGrid('10\t9\n8\t7\n')
      expect(gsGrid).toEqual([
        ['10', '9'],
        ['8', '7']
      ])
    })

    it('parses RFC-4180 double-quoted cells with escaped quotes', () => {
      const grid = parseClipboardGrid('"คะแนน ""ดี"""\t10\r\n')
      expect(grid).toEqual([['คะแนน "ดี"', '10']])
      expect(isMultiCellGrid(grid)).toBe(true)
    })

    it('returns empty array for empty input', () => {
      expect(parseClipboardGrid('')).toEqual([])
      expect(isMultiCellGrid([])).toBe(false)
    })
  })

  describe('detectHeaderRow', () => {
    it('detects non-numeric header row when 2+ rows exist', () => {
      expect(
        detectHeaderRow(
          [
            ['เก็บ 1', 'กลางภาค'],
            ['10', '18']
          ],
          true
        )
      ).toBe(true)
    })

    it('does not treat numeric first row as header', () => {
      expect(
        detectHeaderRow(
          [
            ['10', '18'],
            ['9', '17']
          ],
          true
        )
      ).toBe(false)
    })

    it('does not treat absent token in first row as header in SCORES mode', () => {
      expect(
        detectHeaderRow(
          [
            ['ข', '18'],
            ['9', '17']
          ],
          true
        )
      ).toBe(false)
    })

    it('returns false for single-row paste or all-empty first row', () => {
      expect(detectHeaderRow([['เก็บ 1', 'กลางภาค']], true)).toBe(false)
      expect(
        detectHeaderRow(
          [
            ['', ''],
            ['10', '18']
          ],
          true
        )
      ).toBe(false)
    })
  })

  describe('parseScoreCellInput', () => {
    it('parses numbers, Thai digits, absent tokens, empty cells, and clamps bounds', () => {
      expect(isAbsentToken('ข')).toBe(true)
      expect(isAbsentToken(' X ')).toBe(true)
      expect(parseStrictNumber('๑๗.๕')).toBe(17.5)
      expect(parseStrictNumber('abc')).toBeNull()

      expect(parseScoreCellInput('', 20)).toEqual({ kind: 'empty' })
      expect(parseScoreCellInput('ข', 20)).toEqual({ kind: 'absent' })
      expect(parseScoreCellInput('x', 20)).toEqual({ kind: 'absent' })
      expect(parseScoreCellInput('๑๘.๕', 20)).toEqual({ kind: 'value', value: 18.5, clamped: false })
      expect(parseScoreCellInput('-3', 20)).toEqual({ kind: 'value', value: 0, clamped: true })
      expect(parseScoreCellInput('25', 20)).toEqual({ kind: 'value', value: 20, clamped: true })
      expect(parseScoreCellInput('ไม่ทราบ', 20)).toEqual({ kind: 'invalid' })
    })
  })

  describe('parseAttendanceCellInput & parseSubscoreCellInput', () => {
    it('parses and clamps attendance hours', () => {
      expect(parseAttendanceCellInput('', 20)).toEqual({ kind: 'empty' })
      expect(parseAttendanceCellInput('18.5', 20)).toEqual({ kind: 'value', value: 18.5, clamped: false })
      expect(parseAttendanceCellInput('24', 20)).toEqual({ kind: 'value', value: 20, clamped: true })
      expect(parseAttendanceCellInput('-1', 20)).toEqual({ kind: 'value', value: 0, clamped: true })
      expect(parseAttendanceCellInput('bad', 20)).toEqual({ kind: 'invalid' })
    })

    it('parses and clamps 0-3 assessment subscores', () => {
      expect(parseSubscoreCellInput('')).toEqual({ kind: 'empty' })
      expect(parseSubscoreCellInput('3')).toEqual({ kind: 'value', value: 3, clamped: false })
      expect(parseSubscoreCellInput('5')).toEqual({ kind: 'value', value: 3, clamped: true })
      expect(parseSubscoreCellInput('-2')).toEqual({ kind: 'value', value: 0, clamped: true })
      expect(parseSubscoreCellInput('2.6')).toEqual({ kind: 'value', value: 3, clamped: true })
      expect(parseSubscoreCellInput('text')).toEqual({ kind: 'invalid' })
    })
  })
})
