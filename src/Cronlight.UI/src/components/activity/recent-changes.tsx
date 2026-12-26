import { ClipboardList } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { useAudit } from '@/hooks/use-audit'
import { actionText, auditTarget, changedFields } from '@/lib/audit'
import { formatDateTime, formatRelative } from '@/lib/format'

/** How many of a job's last changes its panel lists */
export const RECENT_CHANGES = 5

/**
 * A job's last changes, under its recent runs: who paused or edited it and when, with its group's and the whole
 * scheduler's pauses and resumes, which change it too. It names the fields an edit changed; the Activity tab has
 * their values before and after.
 */
export function RecentChanges({
  group,
  name,
  onViewAll,
}: {
  group: string
  name: string
  onViewAll: () => void
}) {
  const { entries, loaded, error } = useAudit(
    { job: { group, name }, user: null, action: null, outcome: 'all' },
    RECENT_CHANGES
  )

  return (
    <>
      <Separator />
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold">Recent changes</h3>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={onViewAll}>
            <ClipboardList /> All changes
          </Button>
        </div>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !loaded ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No changes recorded yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {entries.map(e => {
              // The job is the panel's own; a group's or the whole scheduler's change says which it was
              const target = auditTarget(e)
              return (
                <li key={e.id} className="space-y-1 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-1.5">
                    {!e.succeeded && <Badge variant="destructive">Refused</Badge>}
                    <span className="font-medium">{e.user}</span>
                    <span>
                      {actionText(e)}
                      {target.kind === 'group' && ` ${target.text}`}
                      {e.via === 'mcp' && ' through an AI assistant'}
                    </span>
                    <span
                      className="ml-auto text-muted-foreground"
                      title={formatDateTime(e.timeUtc)}
                    >
                      {formatRelative(e.timeUtc)}
                    </span>
                  </div>
                  {e.error && <p className="text-xs break-words text-destructive">{e.error}</p>}
                  {/* Only which fields: the panel shows their values now, and Activity what they were */}
                  {changedFields(e) && (
                    <p className="text-xs text-muted-foreground">{changedFields(e)}</p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}
