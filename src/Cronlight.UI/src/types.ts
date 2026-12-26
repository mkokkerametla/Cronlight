// Mirrors the DTOs in src/Cronlight/DashboardApi.cs and RunningJobsReader.cs

export type TriggerState = 'None' | 'Normal' | 'Paused' | 'Complete' | 'Error' | 'Blocked'

/** The kinds the dashboard edits */
export type EditableTriggerKind = 'Cron' | 'Once' | 'Interval'

export interface Trigger {
  name: string
  group: string
  /** Retry is a waiting retry and RunNow a manual run waiting to start; other kinds (by class name) are shown but not edited */
  kind: EditableTriggerKind | 'Retry' | string
  cronExpression: string | null
  timeZone: string | null
  state: TriggerState
  nextFireTimeUtc: string | null
  previousFireTimeUtc: string | null
  /** What Quartz does when the trigger misses a fire time, e.g. FireOnceNow or DoNothing */
  misfireInstruction?: string
  /** For a waiting retry (kind Retry), the attempt it will be: 2 for the first retry */
  attempt?: number | null
  /** Once and Interval: when it runs, or first runs */
  startTimeUtc?: string | null
  /** Interval: the time between runs */
  intervalSeconds?: number | null
  /** Interval: how many runs follow the first; null repeats forever */
  repeatCount?: number | null
  /** A missed fire time is skipped rather than run as soon as the scheduler can */
  skipsMissed?: boolean
  /** The Quartz calendar whose excluded times (holidays, say) the trigger skips; set in code, kept on edit */
  calendarName?: string | null
}

/** A trigger's next fire times, from api/jobs/{group}/{name}/fire-times */
export interface TriggerFireTimes {
  group: string
  name: string
  fireTimesUtc: string[]
}

/** How often, and how long apart, a failed run is retried */
export interface JobRetryPolicy {
  /** Retries after the first attempt; 0 means none */
  maxRetries: number
  /** Wait before the first retry */
  delaySeconds: number
  /** Double the wait before each further retry */
  exponential: boolean
  /** Retry only failures with these exception types (full or short names, or base types); null retries all */
  retryOn?: string[] | null
}

export interface Job {
  name: string
  group: string
  description: string | null
  jobType: string | null
  displayName: string | null
  durable: boolean
  loadable: boolean
  loadError: string | null
  data: Record<string, string | null>
  triggers: Trigger[]
  /** The policy the job runs with, its own or its type's; null when failed runs are not retried */
  retry: JobRetryPolicy | null
  /**
   * From jobs/search with history on: the job's last runs, newest first, each by its final outcome. Null or missing when
   * history could not be read.
   */
  recentRuns?: RecentRun[] | null
}

/** One of a job's last runs, as the job list shows it */
export interface RecentRun {
  id: number
  status: ExecutionStatus
  firedTimeUtc: string
  durationMs: number | null
  /** Above 1 when the run's earlier attempts failed and were retried */
  attempt: number
}

export type JobParameterType = 'String' | 'Int' | 'Bool' | 'Url' | 'Text' | 'Secret'

export interface JobParameter {
  key: string
  type: JobParameterType
  required: boolean
  description: string | null
  defaultValue: string | null
  choices: string[] | null
}

export interface JobType {
  typeName: string
  displayName: string
  description: string | null
  hidden: boolean
  parameters: JobParameter[]
  /** From [CronlightRetry]: what new jobs of this type start with */
  retry: JobRetryPolicy | null
}

/** A node of a clustered scheduler, as it last checked in */
export interface ClusterNode {
  instanceId: string
  lastCheckinUtc: string
  checkinIntervalMs: number
  /** By the server's clock */
  secondsSinceCheckin: number
  alive: boolean
  /** This process's scheduler instance */
  thisNode: boolean
}

export interface SchedulerInfo {
  schedulerName: string
  schedulerInstanceId: string
  version: string
  started: boolean
  inStandbyMode: boolean
  jobStore: string
  jobStoreClustered: boolean
  jobStoreSupportsPersistence: boolean
  threadPoolSize: number
  numberOfJobsExecuted: number
  runningSince: string | null
  /** A clustered scheduler's nodes; null when it is not clustered or they cannot be read */
  clusterNodes: ClusterNode[] | null
  canManage: boolean
  historyEnabled: boolean
  secretReferences: boolean
  /** How often the dashboard refreshes, in seconds */
  refreshSeconds: number
  /** Every scheduler the dashboard serves, the host's own first */
  schedulers: string[]
  /** Areas the app's add-on packages turn on, such as assistant */
  features: string[]
  /** The server's time zone, which new cron triggers start in; null (or missing, before 0.6) when it is UTC */
  timeZone?: string | null
}

/** A message of a conversation with the assistant */
export interface AssistantMessage {
  role: 'user' | 'assistant'
  text: string
}

/**
 * What the assistant's answer stream says, one event at a time: a tool starting and finishing, the answer's text as
 * it is written, then done, or an error if the model call failed.
 */
export type AssistantEvent =
  | { type: 'tool'; id: number; name: string; arguments: Record<string, unknown> }
  | { type: 'tool-done'; id: number; name: string; error?: string }
  | { type: 'text'; text: string }
  | { type: 'error'; error: string; traceId?: string }
  /** cutOff: the answer stopped at the model's output limit rather than its end */
  | { type: 'done'; cutOff?: boolean }

/** Counts over every job, whatever the search and filters */
export interface JobCounts {
  all: number
  active: number
  paused: number
  unloadable: number
  /** Jobs Quartz stopped because it could not create them to run (a trigger in its Error state) */
  error: number
}

/** One page of the job list, from jobs/search */
export interface JobPage {
  jobs: Job[]
  /** Jobs matching the search and filters, on every page */
  total: number
  page: number
  pageSize: number
  counts: JobCounts
  /** Every job type label in the scheduler, for the type filter */
  types: string[]
}

export type JobStatus = 'Active' | 'Paused' | 'Unloadable' | 'Error'

export interface JobQuery {
  search: string
  type: string | null
  status: JobStatus | null
  page: number
}

export interface RunningJob {
  name: string
  group: string
  jobType: string | null
  triggerName: string
  triggerGroup: string
  fireInstanceId: string
  instanceName: string
  firedTimeUtc: string
  runningForMs: number
}

export interface RunningJobs {
  source: 'cluster' | 'local'
  jobs: RunningJob[]
}

export interface CronPreview {
  isValid: boolean
  expression: string
  description: string | null
  nextFireTimes: string[]
  errorMessage: string | null
}

export interface TriggerRequest {
  name: string | null
  /** Cron when left out */
  kind?: EditableTriggerKind
  /** Cron */
  cronExpression?: string
  /** Cron; UTC when null */
  timeZone?: string | null
  /** Once: when it runs. Interval: its first run, now when left out */
  startAtUtc?: string
  /** Interval */
  intervalSeconds?: number
  /** Interval: runs after the first; left out repeats forever */
  repeatCount?: number
  /** Skip a missed fire time instead of running once as soon as the scheduler can */
  skipMissed?: boolean
}

export interface CreateJobRequest {
  type: string
  name: string
  group: string | null
  description: string | null
  data: Record<string, string>
  triggers: TriggerRequest[]
  retry: JobRetryPolicy
}

/** What to change in a job; anything left out stays as it is */
export interface UpdateJobRequest {
  description?: string
  /** Keys to set, or to remove (null); keys left out are kept */
  data?: Record<string, string | null>
  triggers?: TriggerRequest[]
  /** The kinds triggers replaces; left out, cron and the kinds it holds */
  triggerKinds?: EditableTriggerKind[]
  /** maxRetries 0 turns retries off, even when the job type has a policy */
  retry?: JobRetryPolicy
}

/** Runs a job now; data replaces saved values for this run and its retries only */
export interface RunJobRequest {
  data: Record<string, string>
  /** The failed run this one retries, for the audit log */
  retryOf?: string
}

/** A field's value before and after a change, as the audit log records it: secrets masked */
export interface FieldChange {
  before: string | null
  after: string | null
}

/** What importing a file does, or would do, to one job (api/jobs/import) */
export interface ImportedJob {
  group: string
  name: string
  action: 'create' | 'update' | 'unchanged' | 'error'
  error: string | null
  /** By field: description, triggers, retry, or data.<key> */
  changes: Record<string, FieldChange>
}

export interface ImportResult {
  dryRun: boolean
  created: number
  updated: number
  unchanged: number
  jobs: ImportedJob[]
}

export type JobAction = 'trigger' | 'pause' | 'resume'

/** Pausing or resuming every job in a group, or in the scheduler */
export type BulkAction = 'pause' | 'resume'

export type ExecutionStatus =
  | 'Running'
  | 'Succeeded'
  | 'Failed'
  | 'Vetoed'
  | 'Cancelled'
  /** Failed, and another attempt is scheduled */
  | 'Retried'
  /** Not a run: the trigger missed its fire time (scheduledFireTimeUtc); error says what Quartz did */
  | 'Misfired'

export interface ExecutionRecord {
  id: number
  schedulerName: string
  fireInstanceId: string
  instanceName: string
  jobName: string
  jobGroup: string
  jobType: string | null
  triggerName: string | null
  triggerGroup: string | null
  scheduledFireTimeUtc: string | null
  firedTimeUtc: string
  finishedTimeUtc: string | null
  durationMs: number | null
  status: ExecutionStatus
  error: string | null
  refireCount: number
  /** 1 for a first attempt, 2 for its first automatic retry, and so on */
  attempt: number
  /** The run's own data (e.g. from a run with different data), secrets masked; null when it used the saved data */
  data?: Record<string, string> | null
  /** What the job logged while it ran was kept; read it from history/{id}/log */
  hasLog?: boolean
}

/** One line a job logged while it ran */
export interface RunLogEntry {
  timeUtc: string
  level: 'Trace' | 'Debug' | 'Information' | 'Warning' | 'Error' | 'Critical'
  category: string
  message: string
}

export interface HistoryPage {
  records: ExecutionRecord[]
  nextBefore: number | null
}

export interface HistorySummary {
  sinceUtc: string
  succeeded: number
  failed: number
  vetoed: number
  running: number
}

/** Runs counted by outcome, with durations and late starts (api/history/stats) */
export interface RunStatistics {
  /** Runs that came to an end: succeeded, failed, blocked or cancelled; retried attempts are not runs of their own */
  runs: number
  succeeded: number
  failed: number
  vetoed: number
  cancelled: number
  /** Attempts that failed and were retried */
  retries: number
  misfires: number
  running: number
  /** Succeeded out of succeeded, failed and blocked, from 0 to 1; null without any */
  successRate: number | null
  /** Over attempts that ran: succeeded, failed, retried and cancelled */
  averageDurationMs: number | null
  medianDurationMs: number | null
  p95DurationMs: number | null
  maxDurationMs: number | null
  /** Attempts that started 5 seconds or more after their scheduled time */
  lateStarts: number
  maxLateMs: number | null
  /** The store read only the newest 20,000 runs, so the figures cover those */
  truncated?: boolean
}

export interface HistoryStats {
  fromUtc: string
  toUtc: string
  stats: RunStatistics
}

export interface HistoryFilter {
  status: ExecutionStatus | 'all'
  job: { group: string; name: string } | null
}

/** A field's value before and after a change; null where it was not set */
export interface AuditChange {
  before: string | null
  after: string | null
}

/** A change made through the dashboard, its API or an MCP client, from api/audit (AuditEntryDto in Cronlight.History) */
export interface AuditEntry {
  id: number
  timeUtc: string
  user: string
  /** create, update, pause, resume, trigger, cancel, cancel-retry, delete, pause-group, resume-group, pause-all, resume-all, import, import-dry-run */
  action: string
  /** The job's group, or the group a whole group's change was to; empty for the whole scheduler */
  jobGroup: string
  /** Empty for a change to a whole group, the whole scheduler or a file of jobs */
  jobName: string
  succeeded: boolean
  statusCode: number
  /** Why it was refused or failed */
  error: string | null
  changes: Record<string, AuditChange>
  /** mcp for an MCP client's tool call; null for the dashboard or its API */
  via: string | null
}

export interface AuditPage {
  entries: AuditEntry[]
  nextBefore: number | null
  /** Refused attempts are kept too, so the outcome filter means something */
  includesRefused: boolean
}

/** What the Activity tab shows. A job picks its own changes, with its group's and the scheduler's pauses and resumes. */
export interface ActivityFilter {
  job: { group: string; name: string } | null
  user: string | null
  action: string | null
  outcome: 'all' | 'succeeded' | 'refused'
}
