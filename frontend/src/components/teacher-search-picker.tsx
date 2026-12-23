'use client'

import * as React from 'react'
import { Check, Loader2, RefreshCw, Search, UserCheck, X } from 'lucide-react'
import { formatMsg, getDepartmentLabel, useT } from '@/lib/i18n'
import {
  extractCandidateDepartments,
  filterAndSortTeacherCandidates,
  type TeacherCandidate
} from '@/lib/teacher-search'

interface TeacherSearchPickerProps {
  candidates: TeacherCandidate[]
  selectedTeacherId: string
  onSelect: (teacherId: string) => void
  excludeUserIds: string[]
  courseDepartment?: string
  isLoading?: boolean
  error?: string | null
  onRetry?: () => void
}

const INITIAL_VISIBLE = 50

export function TeacherSearchPicker({
  candidates,
  selectedTeacherId,
  onSelect,
  excludeUserIds,
  courseDepartment = '',
  isLoading = false,
  error = null,
  onRetry
}: TeacherSearchPickerProps) {
  const { t, locale } = useT()
  const [query, setQuery] = React.useState('')
  const [sameDeptOnly, setSameDeptOnly] = React.useState(false)
  const [departmentFilter, setDepartmentFilter] = React.useState('')
  const [activeIndex, setActiveIndex] = React.useState(0)
  const [visibleLimit, setVisibleLimit] = React.useState(INITIAL_VISIBLE)
  const listRef = React.useRef<HTMLDivElement | null>(null)

  const trimmedCourseDept = courseDepartment.trim()

  const selectedCandidate = React.useMemo(
    () => candidates.find((c) => c.id === selectedTeacherId) || null,
    [candidates, selectedTeacherId]
  )

  const eligibleCandidates = React.useMemo(
    () => filterAndSortTeacherCandidates(candidates, { excludeUserIds, courseDepartment }),
    [candidates, excludeUserIds, courseDepartment]
  )

  const sameDeptCount = React.useMemo(() => {
    if (!trimmedCourseDept) return 0
    return eligibleCandidates.filter((c) => (c.department || '').trim() === trimmedCourseDept).length
  }, [eligibleCandidates, trimmedCourseDept])

  const availableDepartments = React.useMemo(
    () => extractCandidateDepartments(candidates, excludeUserIds),
    [candidates, excludeUserIds]
  )

  const filteredCandidates = React.useMemo(
    () =>
      filterAndSortTeacherCandidates(candidates, {
        query,
        departmentFilter,
        sameDeptOnly,
        courseDepartment,
        excludeUserIds
      }),
    [candidates, query, departmentFilter, sameDeptOnly, courseDepartment, excludeUserIds]
  )

  const visibleCandidates = filteredCandidates.slice(0, visibleLimit)
  const remainingCount = Math.max(0, filteredCandidates.length - visibleCandidates.length)

  const hasActiveFilters = Boolean(query.trim() || sameDeptOnly || departmentFilter)

  const handleClearFilters = () => {
    setQuery('')
    setSameDeptOnly(false)
    setDepartmentFilter('')
    setActiveIndex(0)
    setVisibleLimit(INITIAL_VISIBLE)
  }

  const handleSelectCandidate = (candidateId: string) => {
    onSelect(candidateId)
    setActiveIndex(0)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      if (visibleCandidates.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => Math.min(prev + 1, visibleCandidates.length - 1))
    } else if (e.key === 'ArrowUp') {
      if (visibleCandidates.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => Math.max(prev - 1, 0))
    } else if (e.key === 'Enter') {
      if (visibleCandidates.length > 0) {
        e.preventDefault()
        const safeIndex = Math.min(activeIndex, visibleCandidates.length - 1)
        const target = visibleCandidates[safeIndex]
        if (target) handleSelectCandidate(target.id)
      }
    } else if (e.key === 'Escape' && query) {
      e.preventDefault()
      setQuery('')
      setActiveIndex(0)
    }
  }

  React.useEffect(() => {
    if (!listRef.current) return
    const activeEl = listRef.current.querySelector(`[data-option-index="${activeIndex}"]`)
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  if (selectedCandidate) {
    const isSameDept =
      Boolean(trimmedCourseDept) && (selectedCandidate.department || '').trim() === trimmedCourseDept

    return (
      <div className="space-y-1.5">
        <label className="block text-muted-foreground font-medium">
          {t.courses.selectCoTeacherLabel}:
        </label>
        <div className="flex items-center justify-between gap-2 p-3 rounded-xl border border-brand-500 bg-brand-50/70 dark:bg-brand-950/40">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-brand-500 text-white flex items-center justify-center shrink-0 mt-0.5">
              <UserCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="font-bold text-foreground flex items-center gap-1.5 flex-wrap">
                <span className="truncate">{selectedCandidate.name}</span>
                {selectedCandidate.department && (
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                      isSameDept
                        ? 'bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {getDepartmentLabel(selectedCandidate.department, locale)}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                {selectedCandidate.email}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onSelect('')}
            className="px-2.5 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-[11px] font-semibold shrink-0 transition-all cursor-pointer"
          >
            {t.courses.changeSelectedTeacher}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-muted-foreground font-medium">
          {t.courses.selectCoTeacherLabel}:
        </label>
        {!isLoading && !error && (
          <span className="text-[11px] text-muted-foreground font-medium">
            {formatMsg(t.courses.teachersFoundCount, {
              count: filteredCandidates.length,
              total: eligibleCandidates.length
            })}
          </span>
        )}
      </div>

      {/* Search input */}
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
            setVisibleLimit(INITIAL_VISIBLE)
          }}
          onKeyDown={handleKeyDown}
          placeholder={t.courses.searchTeacherPlaceholder}
          disabled={isLoading}
          className="w-full pl-9 pr-8 py-2 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 transition-all disabled:opacity-60"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('')
              setActiveIndex(0)
            }}
            aria-label={t.courses.clearFilters}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Filter row */}
      {!isLoading && !error && eligibleCandidates.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {trimmedCourseDept && sameDeptCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSameDeptOnly((prev) => !prev)
                setDepartmentFilter('')
                setActiveIndex(0)
                setVisibleLimit(INITIAL_VISIBLE)
              }}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer flex items-center gap-1 ${
                sameDeptOnly
                  ? 'bg-brand-500 text-white border-brand-500 shadow-xs'
                  : 'bg-card border-border text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {sameDeptOnly && <Check className="w-3 h-3 shrink-0" />}
              <span>{t.courses.sameDeptOnly}</span>
              <span
                className={`px-1.5 py-0.2 rounded text-[10px] ${
                  sameDeptOnly ? 'bg-white/20 text-white' : 'bg-muted text-muted-foreground'
                }`}
              >
                {sameDeptCount}
              </span>
            </button>
          )}

          {availableDepartments.length > 1 && (
            <select
              value={sameDeptOnly ? trimmedCourseDept : departmentFilter}
              onChange={(e) => {
                const val = e.target.value
                setSameDeptOnly(false)
                setDepartmentFilter(val)
                setActiveIndex(0)
                setVisibleLimit(INITIAL_VISIBLE)
              }}
              className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-background border border-border text-foreground text-[11px] focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            >
              <option value="">{t.courses.allDepartmentsOption}</option>
              {availableDepartments.map((dept) => (
                <option key={dept} value={dept}>
                  {getDepartmentLabel(dept, locale)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Results list */}
      <div
        ref={listRef}
        role="listbox"
        className="max-h-52 overflow-y-auto divide-y divide-border rounded-xl border border-border bg-background"
      >
        {isLoading ? (
          <div className="p-5 flex items-center justify-center gap-2 text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
            <span>{t.courses.loadingTeachers}</span>
          </div>
        ) : error ? (
          <div className="p-4 text-center space-y-2">
            <div className="text-red-600 dark:text-red-400 font-medium">
              {error || t.courses.loadTeachersError}
            </div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-[11px] font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t.courses.retryLoad}</span>
              </button>
            )}
          </div>
        ) : eligibleCandidates.length === 0 ? (
          <div className="p-5 text-center text-muted-foreground">
            {t.courses.allTeachersAssigned}
          </div>
        ) : visibleCandidates.length === 0 ? (
          <div className="p-5 text-center space-y-2">
            <div className="text-muted-foreground">{t.courses.noMatchingTeachers}</div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="px-3 py-1 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-[11px] font-semibold cursor-pointer"
              >
                {t.courses.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <>
            {visibleCandidates.map((candidate, idx) => {
              const isActive = idx === activeIndex
              const isSameDept =
                Boolean(trimmedCourseDept) && (candidate.department || '').trim() === trimmedCourseDept

              return (
                <button
                  key={candidate.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-option-index={idx}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelectCandidate(candidate.id)}
                  className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer space-y-0.5 ${
                    isActive
                      ? 'bg-brand-50 dark:bg-brand-950/40'
                      : 'hover:bg-muted/60'
                  }`}
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-foreground">{candidate.name}</span>
                    {candidate.department && (
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${
                          isSameDept
                            ? 'bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {isSameDept
                          ? `${getDepartmentLabel(candidate.department, locale)} · ${t.courses.sameDeptBadge}`
                          : getDepartmentLabel(candidate.department, locale)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    {candidate.email}
                  </div>
                </button>
              )
            })}

            {remainingCount > 0 && (
              <button
                type="button"
                onClick={() => setVisibleLimit(filteredCandidates.length)}
                className="w-full py-2.5 text-center text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:bg-muted/50 transition-colors cursor-pointer"
              >
                {formatMsg(t.courses.showAllTeachers, { count: remainingCount })}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
