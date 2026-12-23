import { DEPARTMENTS } from '@/lib/constants'

export interface TeacherCandidate {
  id: string
  name: string
  email: string
  department?: string
}

export interface FilterTeacherOptions {
  query?: string
  departmentFilter?: string
  sameDeptOnly?: boolean
  courseDepartment?: string
  excludeUserIds?: string[]
}

export function filterAndSortTeacherCandidates(
  candidates: TeacherCandidate[],
  options: FilterTeacherOptions = {}
): TeacherCandidate[] {
  const {
    query = '',
    departmentFilter = '',
    sameDeptOnly = false,
    courseDepartment = '',
    excludeUserIds = []
  } = options

  const excluded = new Set(excludeUserIds)
  const trimmedCourseDept = courseDepartment.trim()
  const trimmedDeptFilter = departmentFilter.trim()
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

  const filtered = candidates.filter((candidate) => {
    if (excluded.has(candidate.id)) return false

    const dept = (candidate.department || '').trim()
    if (sameDeptOnly && trimmedCourseDept) {
      if (dept !== trimmedCourseDept) return false
    } else if (trimmedDeptFilter) {
      if (dept !== trimmedDeptFilter) return false
    }

    if (tokens.length > 0) {
      const haystack = `${candidate.name} ${candidate.email} ${dept}`.toLowerCase()
      for (const token of tokens) {
        if (!haystack.includes(token)) return false
      }
    }

    return true
  })

  return filtered.sort((a, b) => {
    if (trimmedCourseDept) {
      const aSame = (a.department || '').trim() === trimmedCourseDept
      const bSame = (b.department || '').trim() === trimmedCourseDept
      if (aSame !== bSame) {
        return aSame ? -1 : 1
      }
    }
    return a.name.localeCompare(b.name, 'th')
  })
}

export function extractCandidateDepartments(
  candidates: TeacherCandidate[],
  excludeUserIds: string[] = []
): string[] {
  const excluded = new Set(excludeUserIds)
  const deptSet = new Set<string>()
  for (const candidate of candidates) {
    if (excluded.has(candidate.id)) continue
    const dept = (candidate.department || '').trim()
    if (dept) {
      deptSet.add(dept)
    }
  }

  const standardOrder = new Map(DEPARTMENTS.map((dept, index) => [dept, index]))
  return Array.from(deptSet).sort((a, b) => {
    const aIdx = standardOrder.get(a)
    const bIdx = standardOrder.get(b)
    if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx
    if (aIdx !== undefined) return -1
    if (bIdx !== undefined) return 1
    return a.localeCompare(b, 'th')
  })
}
