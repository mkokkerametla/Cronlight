import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  History,
  ListRestart,
  Lock,
  OctagonAlert,
  Pause,
  Pencil,
  Play,
  PlayCircle,
  Trash2,
} from 'lucide-react'
import { api, jobPath } from '@/api'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { RecentChanges } from '@/components/activity/recent-changes'
import { useDirtyReport, useDiscardGuard } from '@/components/discard-changes'
import { JobRunStats } from '@/components/history/run-stats'
import { DataEditor } from '@/components/jobs/data-editor'
import {
  ExecutionStatusBadge,
  StatusBadge,
  TriggerStateBadge,
} from '@/components/jobs/status-badge'
import { RetryEditor } from '@/components/jobs/retry-editor'
import { TriggersEditor } from '@/components/jobs/triggers-editor'
import {
  changedData,
  dataChanges,
  dataRows,
  draftsFromTriggers,
  draftsToRequest,
  draftToRetry,
  editableKinds,
  isEditable,
  retryDraft,
} from '@/lib/job-form'
import type { DashboardActions } from '@/hooks/use-dashboard'
import { useHistory } from '@/hooks/use-history'
import {
  canResume,
  describeMisfire,
  describeRetry,
  describeSchedule,
  errorTone,
  formatDateTime,
  formatDuration,
  formatRelative,
  isStopped,
  nextFireText,
  recordTime,
  shortType,
  startedLate,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Job, JobType, Trigger, TriggerFireTimes, UpdateJobRequest } from '@/types'

interface Props {
  job: Job | null
  jobType: JobType | undefined
  canManage: boolean
  historyEnabled: boolean
  /** The app keeps the audit trail, and this user may see it: the panel lists the job's recent changes */
  auditEnabled?: boolean
  secretReferences: boolean
  /** The server's time zone, which added triggers start in; empty for UTC */
  timeZone?: string
  actions: DashboardActions
  onClose: () => void
  onViewHistory: (group: string, name: string) => void
  /** Shows the job's changes on the Activity tab */
  onViewChanges?: (group: string, name: string) => void
}

export function JobSheet({
  job,
  jobType,
  canManage,
  historyEnabled,
  auditEnabled = false,
  secretReferences,
  timeZone,
  actions,
  onClose,
  onViewHistory,
  onViewChanges,
}: Props) {
  // Editing the job, or choosing the data for one run
  const [mode, setMode] = useState<'view' | 'edit' | 'run'>('view')
  const guard = useDiscardGuard(
    () => {
      setMode('view')
      onClose()
    },
    mode === 'run'
      ? 'The data you changed is not used, and the job does not run.'
      : 'Your changes to this job are not saved.'
  )

  return (
    <Sheet open={job !== null} onOpenChange={guard.onOpenChange}>
      <SheetContent className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {guard.dialog}
        {job && (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-center gap-2 pr-8">
                <SheetTitle className="truncate">{job.name}</SheetTitle>
                <StatusBadge job={job} />
              </div>
              <SheetDescription>
                {job.group} ·{' '}
                {job.loadable ? (job.displayName ?? shortType(job.jobType)) : 'type not loaded'}
              </SheetDescription>
              {canManage && job.loadable && mode === 'view' && (
                <JobActions
                  job={job}
                  actions={actions}
                  onEdit={() => setMode('edit')}
                  onRunWithData={() => setMode('run')}
                  onDeleted={onClose}
                />
              )}
            </SheetHeader>
            {mode === 'edit' ? (
              <EditJobForm
                key={`${job.group}.${job.name}`}
                job={job}
                secretReferences={secretReferences}
                timeZone={timeZone}
                jobType={jobType}
                onDirtyChange={guard.setDirty}
                onCancel={() => setMode('view')}
                onSave={async request => {
                  if (await actions.update(job, request)) setMode('view')
                }}
              />
            ) : mode === 'run' ? (
              <RunWithDataForm
                key={`${job.group}.${job.name}`}
                job={job}
                jobType={jobType}
                secretReferences={secretReferences}
                onDirtyChange={guard.setDirty}
                onCancel={() => setMode('view')}
                onRun={async data => {
                  if (await actions.runWithData(job, data)) setMode('view')
                }}
              />
            ) : (
              <JobDetails
                job={job}
                onCancelRetry={
                  canManage && job.loadable
                    ? trigger => actions.cancelRetry(job, trigger)
                    : undefined
                }
              >
                {historyEnabled && (
                  <RecentRuns
                    key={`${job.group}.${job.name}`}
                    group={job.group}
                    name={job.name}
                    onViewAll={() => onViewHistory(job.group, job.name)}
                  />
                )}
                {auditEnabled && (
                  <RecentChanges
                    key={`changes-${job.group}.${job.name}`}
                    group={job.group}
                    name={job.name}
                    onViewAll={() => onViewChanges?.(job.group, job.name)}
                  />
                )}
              </JobDetails>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function JobActions({
  job,
  actions,
  onEdit,
  onRunWithData,
  onDeleted,
}: {
  job: Job
  actions: DashboardActions
  onEdit: () => void
  onRunWithData: () => void
  onDeleted: () => void
}) {
  // A job Quartz stopped is resumed too
  const paused = canResume(job)
  return (
    <div className="flex flex-wrap gap-2 pt-2">
      <Button size="sm" onClick={() => actions.run(job, 'trigger')}>
        <Play /> Run now
      </Button>
      <Button size="sm" variant="outline" onClick={onRunWithData}>
        <ListRestart /> Run with different data
      </Button>
      {paused ? (
        <Button size="sm" variant="outline" onClick={() => actions.run(job, 'resume')}>
          <PlayCircle /> Resume
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => actions.run(job, 'pause')}
          disabled={job.triggers.length === 0}
        >
          <Pause /> Pause
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={onEdit}>
        <Pencil /> Edit
      </Button>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button size="sm" variant="destructive" className="ml-auto">
            <Trash2 /> Delete
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {job.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteText(job)} This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                if (await actions.remove(job)) onDeleted()
              }}
            >
              Delete job
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function JobDetails({
  job,
  onCancelRetry,
  children,
}: {
  job: Job
  onCancelRetry?: (trigger: Trigger) => void
  children?: ReactNode
}) {
  const data = Object.entries(job.data)

  return (
    <div className="flex-1 space-y-5 overflow-y-auto p-4 [scrollbar-gutter:stable]">
      {!job.loadable && (
        <Alert variant="destructive">
          <Lock />
          <AlertTitle>Read-only in this dashboard</AlertTitle>
          <AlertDescription>
            <p>
              This job&apos;s type cannot be loaded in this application. It most likely belongs to
              another app that shares the scheduler.
            </p>
            <p className="font-mono text-xs">{job.loadError}</p>
          </AlertDescription>
        </Alert>
      )}
      {job.loadable && isStopped(job) && (
        <Alert variant="destructive">
          <OctagonAlert />
          <AlertTitle>Stopped by Quartz</AlertTitle>
          <AlertDescription>
            <p>
              Quartz could not run this job, usually because it could not create it (a dependency
              that is not registered, or a constructor that throws), and stopped its triggers. It
              does not run again until it is resumed. History and the app&apos;s log say why; fix
              the cause, then choose Resume.
            </p>
          </AlertDescription>
        </Alert>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <Field label="Type">
          <span title={job.jobType ?? undefined}>{job.displayName ?? shortType(job.jobType)}</span>
        </Field>
        <Field label="Durable">{job.durable ? 'Yes' : 'No'}</Field>
        {job.loadable && (
          <Field label="Retries" className="col-span-2">
            {describeRetry(job.retry)}
          </Field>
        )}
        {job.description && (
          <Field label="Description" className="col-span-2">
            {job.description}
          </Field>
        )}
      </dl>

      {children}

      <Separator />
      <section className="space-y-2">
        <h3 className="text-base font-semibold">Triggers ({job.triggers.length})</h3>
        {job.triggers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No triggers. This job only runs when triggered manually.
          </p>
        ) : (
          <div className="space-y-2">
            {job.triggers.map(t => (
              <div key={`${t.group}.${t.name}`} className="space-y-2 rounded-lg border p-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">
                    {t.kind === 'Retry' && t.attempt ? `Retry, attempt ${t.attempt}` : t.name}
                  </span>
                  <TriggerStateBadge state={t.state} />
                  <Badge variant="outline" className="ml-auto">
                    {kindLabel(t.kind)}
                  </Badge>
                  {t.kind === 'Retry' && onCancelRetry && (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Cancel retry ${t.name}`}
                      onClick={() => onCancelRetry(t)}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
                {t.cronExpression && (
                  <code className="block rounded bg-muted px-2 py-1 font-mono text-xs">
                    {t.cronExpression}
                  </code>
                )}
                {describeSchedule(t) && (
                  <p className="rounded bg-muted px-2 py-1 text-xs">{describeSchedule(t)}</p>
                )}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                  <Field label="Next fire">
                    <NextFire trigger={t} />
                  </Field>
                  <Field label="Previous fire">
                    <FireTime iso={t.previousFireTimeUtc} empty="Never" />
                  </Field>
                  {t.timeZone && <Field label="Time zone">{t.timeZone}</Field>}
                  {t.calendarName && (
                    <Field label="Skips times excluded by">{t.calendarName}</Field>
                  )}
                  {describeMisfire(t.misfireInstruction) && (
                    <Field label="If a fire time is missed">
                      <span title={t.misfireInstruction}>
                        {describeMisfire(t.misfireInstruction)}
                      </span>
                    </Field>
                  )}
                </dl>
                {(t.kind === 'Cron' || t.kind === 'Interval') &&
                  t.nextFireTimeUtc &&
                  t.state !== 'Paused' &&
                  t.state !== 'Error' && <UpcomingFireTimes job={job} trigger={t} />}
              </div>
            ))}
          </div>
        )}
      </section>

      {data.length > 0 && (
        <>
          <Separator />
          <section className="space-y-2">
            <h3 className="text-base font-semibold">Job data</h3>
            <dl className="divide-y rounded-lg border text-sm">
              {data.map(([key, value]) => (
                <div key={key} className="flex gap-4 px-3 py-2">
                  <dt
                    className="w-2/5 shrink-0 truncate font-mono text-xs text-muted-foreground"
                    title={key}
                  >
                    {key}
                  </dt>
                  <dd className="min-w-0 break-words">{value || '-'}</dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}
    </div>
  )
}

function EditJobForm({
  job,
  jobType,
  secretReferences,
  timeZone,
  onDirtyChange,
  onSave,
  onCancel,
}: {
  job: Job
  jobType: JobType | undefined
  secretReferences: boolean
  timeZone?: string
  /** Told whether saving would change anything, so closing can ask first */
  onDirtyChange: (dirty: boolean) => void
  onSave: (request: UpdateJobRequest) => Promise<void>
  onCancel: () => void
}) {
  // The job as the form opened, which polling does not change. Only what differs from it is saved, so a change made
  // meanwhile, by someone else or by the job itself, is not undone.
  const [opened] = useState(() => ({
    description: job.description ?? '',
    saved: job.data,
    data: dataRows(jobType, job.data),
    triggers: JSON.stringify(draftsToRequest(draftsFromTriggers(job.triggers))),
    retry: JSON.stringify(draftToRetry(retryDraft(job.retry))),
  }))
  const [description, setDescription] = useState(opened.description)
  const [data, setData] = useState(opened.data)
  const [triggers, setTriggers] = useState(() => draftsFromTriggers(job.triggers))
  const [retry, setRetry] = useState(() => retryDraft(job.retry))
  const [saving, setSaving] = useState(false)
  const [cronInvalid, setCronInvalid] = useState(false)
  // Waiting retries, and kinds the editor does not handle, are kept as they are
  const otherTriggers = job.triggers.filter(t => !isEditable(t)).length

  // What saving sends: only what differs from the job as the form opened
  const request: UpdateJobRequest = {}
  if (description !== opened.description) request.description = description
  const changes = dataChanges(data, opened.data, opened.saved)
  if (Object.keys(changes).length > 0) request.data = changes
  const triggerRequest = draftsToRequest(triggers)
  if (JSON.stringify(triggerRequest) !== opened.triggers) {
    request.triggers = triggerRequest
    // Every kind the editor shows, so a trigger removed here is removed from the job
    request.triggerKinds = editableKinds
  }
  const retryPolicy = draftToRetry(retry)
  if (JSON.stringify(retryPolicy) !== opened.retry) request.retry = retryPolicy
  useDirtyReport(Object.keys(request).length > 0, onDirtyChange)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    await onSave(request)
    setSaving(false)
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-5 overflow-y-auto p-4 [scrollbar-gutter:stable]">
        <div className="space-y-1.5">
          <Label htmlFor="edit-description">Description</Label>
          <Input
            id="edit-description"
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Optional: what it does, for whoever reads this next"
          />
        </div>

        <Separator />
        <section className="space-y-2">
          <h3 className="text-base font-semibold">Triggers</h3>
          <TriggersEditor
            triggers={triggers}
            onChange={setTriggers}
            onInvalidChange={setCronInvalid}
            timeZone={timeZone}
          />
          {otherTriggers > 0 && (
            <p className="text-xs text-muted-foreground">
              {otherTriggers} other trigger(s), such as waiting retries, are left unchanged.
            </p>
          )}
        </section>

        <Separator />
        <section className="space-y-2">
          <h3 className="text-base font-semibold">When a run fails</h3>
          <RetryEditor value={retry} onChange={setRetry} />
        </section>

        <Separator />
        <section className="space-y-2">
          <h3 className="text-base font-semibold">Job data</h3>
          <DataEditor rows={data} onChange={setData} secretReferences={secretReferences} />
        </section>
      </div>

      <SheetFooter className="flex-row justify-end border-t">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || cronInvalid}>
          {saving ? 'Saving…' : 'Save changes'}
        </Button>
      </SheetFooter>
    </form>
  )
}

/** Runs the job once with some of its data changed. The saved job is not changed. */
function RunWithDataForm({
  job,
  jobType,
  secretReferences,
  onDirtyChange,
  onRun,
  onCancel,
}: {
  job: Job
  jobType: JobType | undefined
  secretReferences: boolean
  /** Told whether any data was changed, so closing can ask first */
  onDirtyChange: (dirty: boolean) => void
  onRun: (data: Record<string, string>) => Promise<void>
  onCancel: () => void
}) {
  // Compared with the data as the form opened: a value the job saved since is not a change made here
  const [saved] = useState(() => job.data)
  const [data, setData] = useState(() => dataRows(jobType, saved))
  const [running, setRunning] = useState(false)
  const changed = Object.keys(changedData(data, saved)).length
  useDirtyReport(changed > 0, onDirtyChange)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setRunning(true)
    await onRun(changedData(data, saved))
    setRunning(false)
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        <h3 className="text-base font-semibold">Data for this run</h3>
        <p className="text-sm text-muted-foreground">
          Changes apply to this run and its retries only. The saved job keeps its data, and the
          audit log records what was changed.
        </p>
        <DataEditor rows={data} onChange={setData} secretReferences={secretReferences} />
      </div>

      <SheetFooter className="flex-row items-center justify-end border-t">
        <span className="mr-auto text-xs text-muted-foreground">
          {changed === 0 ? 'Nothing changed' : `${changed} changed`}
        </span>
        <Button type="button" variant="outline" onClick={onCancel} disabled={running}>
          Cancel
        </Button>
        <Button type="submit" disabled={running}>
          <Play /> {running ? 'Starting…' : 'Run now'}
        </Button>
      </SheetFooter>
    </form>
  )
}

function RecentRuns({
  group,
  name,
  onViewAll,
}: {
  group: string
  name: string
  onViewAll: () => void
}) {
  // More runs than are listed, for the chart of their durations
  const { records, loaded, error } = useHistory({ status: 'all', job: { group, name } }, 30)

  return (
    <>
      <Separator />
      <section className="space-y-2">
        <h3 className="text-base font-semibold">Run statistics</h3>
        <JobRunStats group={group} name={name} records={records} />
      </section>
      <Separator />
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold">Recent runs</h3>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={onViewAll}>
            <History /> All runs
          </Button>
        </div>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !loaded ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : records.length === 0 ? (
          <p className="text-sm text-muted-foreground">No runs recorded yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {records.slice(0, 5).map(r => (
              <li key={r.id} className="space-y-1 px-3 py-2">
                <div className="flex items-center gap-2">
                  <ExecutionStatusBadge status={r.status} />
                  <span title={formatDateTime(recordTime(r))}>
                    {r.status === 'Misfired' && 'missed '}
                    {formatRelative(recordTime(r))}
                  </span>
                  {r.attempt > 1 && (
                    <span className="text-xs text-muted-foreground">attempt {r.attempt}</span>
                  )}
                  {startedLate(r) && (
                    <span className="text-xs text-amber-700 dark:text-amber-400">
                      started {startedLate(r)} late
                    </span>
                  )}
                  <span className="ml-auto text-muted-foreground tabular-nums">
                    {formatDuration(r.durationMs)}
                  </span>
                </div>
                {r.error && (
                  <p
                    className={cn('line-clamp-2 text-xs break-words text-pretty', errorTone(r))}
                    title={r.error}
                  >
                    {r.error}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

const kindLabels: Record<string, string> = { Once: 'One time', RunNow: 'Run now (waiting)' }
const kindLabel = (kind: string) => kindLabels[kind] ?? kind

/** A term and its value: a div straight inside a dl, as definition lists allow, so it can span the grid itself */
function Field({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn('min-w-0 space-y-0.5', className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{children}</dd>
    </div>
  )
}

/** A schedule's next fire times, asked for when opened: the server skips the times its calendar excludes */
function UpcomingFireTimes({ job, trigger }: { job: Job; trigger: Trigger }) {
  const [open, setOpen] = useState(false)
  const [times, setTimes] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // An answer for an earlier opening is dropped
  const request = useRef(0)

  const toggle = () => {
    const id = ++request.current
    setOpen(!open)
    if (open) return
    setTimes(null)
    setError(null)
    api<TriggerFireTimes[]>(`${jobPath(job)}/fire-times`)
      .then(all => {
        if (id !== request.current) return
        const own = all.find(t => t.group === trigger.group && t.name === trigger.name)
        setTimes(own?.fireTimesUtc ?? [])
      })
      .catch((err: Error) => {
        if (id === request.current) setError(err.message)
      })
  }

  return (
    <div className="text-xs">
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0 text-xs"
        aria-expanded={open}
        onClick={toggle}
      >
        {open ? <ChevronDown /> : <ChevronRight />}
        Next 5
      </Button>
      {open &&
        (error ? (
          <p className="text-destructive">Could not list the fire times: {error}</p>
        ) : !times ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : times.length === 0 ? (
          <p className="text-muted-foreground">It does not fire again</p>
        ) : (
          <ol aria-label={`Next 5 fire times of ${trigger.name}`} className="mt-1 space-y-0.5">
            {times.map(time => (
              <li key={time} className="flex justify-between gap-4 tabular-nums">
                <span>{formatDateTime(time)}</span>
                <span className="text-muted-foreground">{formatRelative(time)}</span>
              </li>
            ))}
          </ol>
        ))}
    </div>
  )
}

function NextFire({ trigger }: { trigger: Trigger }) {
  const text = nextFireText(trigger)
  if (!text) return <span className="text-muted-foreground">Not scheduled</span>
  const waiting = trigger.state === 'Paused' || trigger.state === 'Error'
  return (
    <span
      className={cn(waiting && 'text-muted-foreground')}
      title={trigger.nextFireTimeUtc ? formatDateTime(trigger.nextFireTimeUtc) : undefined}
    >
      {text}
    </span>
  )
}

/** What deleting the job removes, with its triggers counted */
function deleteText(job: Job) {
  const count = job.triggers.length
  const name = `${job.group}.${job.name}`
  return count === 0
    ? `The job ${name} is removed from the scheduler.`
    : count === 1
      ? `The job ${name} and its trigger are removed from the scheduler.`
      : `The job ${name} and all ${count} of its triggers are removed from the scheduler.`
}

function FireTime({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>
  return <span title={formatDateTime(iso)}>{formatRelative(iso)}</span>
}
