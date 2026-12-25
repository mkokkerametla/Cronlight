import { ClipboardList, X } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { AuditChanges } from '@/components/activity/audit-changes'
import { useAudit } from '@/hooks/use-audit'
import { useRefreshInterval } from '@/hooks/use-polling'
import { actionLabel, actionText, auditActions, auditTarget } from '@/lib/audit'
import { everySeconds, formatDateTime, formatRelative } from '@/lib/format'
import type { ActivityFilter, AuditEntry } from '@/types'

interface Props {
  filter: ActivityFilter
  onFilterChange: (filter: ActivityFilter) => void
  onOpenJob: (group: string, name: string) => void
}

/** A filter that is on, as a badge that turns it off */
function FilterBadge({
  text,
  clear,
  onClear,
}: {
  text: string
  clear: string
  onClear: () => void
}) {
  return (
    <Badge variant="secondary" className="gap-1 py-1">
      {text}
      <button
        type="button"
        aria-label={clear}
        className="rounded-sm hover:text-foreground"
        onClick={onClear}
      >
        <X className="size-3" />
      </button>
    </Badge>
  )
}

/** Who changed what, newest first: every change made through the dashboard, its API and MCP clients. */
export function ActivityTable({ filter, onFilterChange, onOpenJob }: Props) {
  const { entries, hasMore, loadMore, includesRefused, error, loaded } = useAudit(filter)
  const refreshMs = useRefreshInterval()
  const filtered =
    filter.job !== null ||
    filter.user !== null ||
    filter.action !== null ||
    filter.outcome !== 'all'

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={filter.action ?? 'all'}
          onValueChange={v => onFilterChange({ ...filter, action: v === 'all' ? null : v })}
        >
          <SelectTrigger className="w-44" aria-label="Filter by change">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All changes</SelectItem>
            {auditActions.map(a => (
              <SelectItem key={a} value={a}>
                {actionLabel(a)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* Only refused attempts the host keeps can be told apart */}
        {(includesRefused || filter.outcome !== 'all') && (
          <Select
            value={filter.outcome}
            onValueChange={v =>
              onFilterChange({ ...filter, outcome: v as ActivityFilter['outcome'] })
            }
          >
            <SelectTrigger className="w-40" aria-label="Filter by outcome">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All outcomes</SelectItem>
              <SelectItem value="succeeded">Made</SelectItem>
              <SelectItem value="refused">Refused</SelectItem>
            </SelectContent>
          </Select>
        )}
        {filter.job && (
          <FilterBadge
            text={`${filter.job.group}.${filter.job.name}`}
            clear="Show every job's changes"
            onClear={() => onFilterChange({ ...filter, job: null })}
          />
        )}
        {filter.user && (
          <FilterBadge
            text={`by ${filter.user}`}
            clear="Show everyone's changes"
            onClear={() => onFilterChange({ ...filter, user: null })}
          />
        )}
        <span className="ml-auto text-sm text-muted-foreground">
          Newest first · refreshes {everySeconds(refreshMs / 1000)}
        </span>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="overflow-hidden rounded-lg border">
        {!loaded ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <ClipboardList className="size-8 text-muted-foreground" />
            <p className="font-medium">No changes recorded</p>
            <p className="text-sm text-muted-foreground">
              {filtered
                ? 'Nothing matches these filters.'
                : 'Changes made in the dashboard, its API or by AI assistants appear here.'}
            </p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Change</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map(e => (
                <TableRow key={e.id} className="align-top">
                  <TableCell title={formatDateTime(e.timeUtc)} className="whitespace-nowrap">
                    {formatRelative(e.timeUtc)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <button
                      type="button"
                      className="text-left hover:underline"
                      title={`Show only ${e.user}'s changes`}
                      onClick={() => onFilterChange({ ...filter, user: e.user })}
                    >
                      {e.user}
                    </button>
                    {e.via === 'mcp' && (
                      <div className="text-xs text-muted-foreground">through an AI assistant</div>
                    )}
                  </TableCell>
                  <TableCell className="max-w-xl space-y-1 whitespace-normal">
                    <EntrySummary entry={e} onOpenJob={onOpenJob} />
                    <AuditChanges entry={e} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {hasMore && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore}>
            Load older changes
          </Button>
        </div>
      )}
    </div>
  )
}

/** What was done to what, and why it was refused when it was */
export function EntrySummary({
  entry,
  onOpenJob,
}: {
  entry: AuditEntry
  onOpenJob?: (group: string, name: string) => void
}) {
  const target = auditTarget(entry)
  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-center gap-x-1.5">
        {!entry.succeeded && <Badge variant="destructive">Refused</Badge>}
        <span>{actionText(entry)}</span>
        {target.kind === 'job' && onOpenJob ? (
          <button
            type="button"
            className="font-medium hover:underline"
            onClick={() => onOpenJob(entry.jobGroup, entry.jobName)}
          >
            {target.text}
          </button>
        ) : (
          target.text && <span className="font-medium">{target.text}</span>
        )}
        {target.kind === 'job' && onOpenJob && (
          <span className="text-xs text-muted-foreground">in {entry.jobGroup}</span>
        )}
      </div>
      {entry.error && <p className="text-xs break-words text-destructive">{entry.error}</p>}
    </div>
  )
}
