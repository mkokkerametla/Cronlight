import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import { usePolling, useRefreshInterval } from '@/hooks/use-polling'
import type { ActivityFilter, AuditEntry, AuditPage } from '@/types'

const PAGE_SIZE = 50

export function auditQuery(filter: ActivityFilter, before: number | null, limit: number) {
  const params = new URLSearchParams({ limit: String(limit) })
  if (filter.job) {
    params.set('group', filter.job.group)
    params.set('name', filter.job.name)
  }
  if (filter.user) params.set('user', filter.user)
  if (filter.action) params.set('action', filter.action)
  if (filter.outcome !== 'all') params.set('outcome', filter.outcome)
  if (before !== null) params.set('before', String(before))
  return `audit?${params}`
}

/**
 * The audit trail, newest first, with keyset "load more". The first page refreshes while it is the only page, so
 * older changes loaded below it never move.
 */
export function useAudit(filter: ActivityFilter, limit = PAGE_SIZE) {
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [nextBefore, setNextBefore] = useState<number | null>(null)
  const [includesRefused, setIncludesRefused] = useState(false)
  const [pages, setPages] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const refreshMs = useRefreshInterval()
  const firstPage = auditQuery(filter, null, limit)

  // Each load applies its answer only if no newer load started meanwhile, so a slow answer for an old filter, or a
  // poll racing "load more", cannot overwrite newer state
  const generation = useRef(0)
  const loadingMore = useRef(false)
  const shown = useRef<AuditEntry[]>([])

  const showFirstPage = useCallback((page: AuditPage) => {
    shown.current = page.entries
    setEntries(page.entries)
    setNextBefore(page.nextBefore)
    setIncludesRefused(page.includesRefused)
    setPages(1)
    setError(null)
  }, [])

  const loadFirstPage = useCallback(() => {
    const current = ++generation.current
    const latest = () => current === generation.current
    return api<AuditPage>(firstPage)
      .then(page => {
        if (latest()) showFirstPage(page)
      })
      .catch((err: Error) => {
        if (latest()) setError(err.message)
      })
      .finally(() => {
        if (latest()) setLoaded(true)
      })
  }, [firstPage, showFirstPage])

  useEffect(() => {
    void loadFirstPage()
  }, [loadFirstPage])

  usePolling(
    () => {
      if (!loadingMore.current) void loadFirstPage()
    },
    refreshMs,
    pages === 1
  )

  const loadMore = useCallback(async () => {
    if (nextBefore === null || loadingMore.current) return
    const current = ++generation.current
    loadingMore.current = true
    try {
      const page = await api<AuditPage>(auditQuery(filter, nextBefore, limit))
      if (current !== generation.current) return
      shown.current = [...shown.current, ...page.entries]
      setEntries(shown.current)
      setNextBefore(page.nextBefore)
      setPages(p => p + 1)
    } catch (err) {
      if (current === generation.current) setError((err as Error).message)
    } finally {
      loadingMore.current = false
    }
  }, [filter, nextBefore, limit])

  return { entries, hasMore: nextBefore !== null, loadMore, includesRefused, error, loaded }
}
