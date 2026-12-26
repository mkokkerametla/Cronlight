import type { AuditEntry } from '@/types'

/** Every action the audit trail names, in the order the Activity tab's filter lists them */
export const auditActions = [
  'create',
  'update',
  'pause',
  'resume',
  'trigger',
  'cancel',
  'cancel-retry',
  'delete',
  'pause-group',
  'resume-group',
  'pause-all',
  'resume-all',
  'import',
  'import-dry-run',
] as const

/** What each action did, what it tried to do when refused, and how the filter names it */
const actions: Record<string, { did: string; tried: string; label: string }> = {
  create: { did: 'created', tried: 'create', label: 'Created' },
  update: { did: 'edited', tried: 'edit', label: 'Edited' },
  pause: { did: 'paused', tried: 'pause', label: 'Paused' },
  resume: { did: 'resumed', tried: 'resume', label: 'Resumed' },
  trigger: { did: 'ran', tried: 'run', label: 'Run now' },
  cancel: { did: 'cancelled a run of', tried: 'cancel a run of', label: 'Run cancelled' },
  'cancel-retry': {
    did: 'cancelled a retry of',
    tried: 'cancel a retry of',
    label: 'Retry cancelled',
  },
  delete: { did: 'deleted', tried: 'delete', label: 'Deleted' },
  'pause-group': { did: 'paused every job in', tried: 'pause every job in', label: 'Group paused' },
  'resume-group': {
    did: 'resumed every job in',
    tried: 'resume every job in',
    label: 'Group resumed',
  },
  'pause-all': { did: 'paused every job', tried: 'pause every job', label: 'Everything paused' },
  'resume-all': {
    did: 'resumed every job',
    tried: 'resume every job',
    label: 'Everything resumed',
  },
  import: { did: 'imported jobs', tried: 'import jobs', label: 'Jobs imported' },
  'import-dry-run': {
    did: 'checked a file of jobs',
    tried: 'check a file of jobs',
    label: 'Import checked',
  },
}

export const actionLabel = (action: string) => actions[action]?.label ?? action

/** What the user did, or tried to do when it was refused: "paused", "tried to delete" */
export function actionText(entry: AuditEntry) {
  const action = actions[entry.action]
  return entry.succeeded
    ? (action?.did ?? entry.action)
    : `tried to ${action?.tried ?? entry.action}`
}

/** What the change was to: a job, a whole group, or nothing more to name (the whole scheduler, a file of jobs) */
export function auditTarget(entry: AuditEntry): { kind: 'job' | 'group' | 'none'; text: string } {
  if (entry.jobName) return { kind: 'job', text: entry.jobName }
  if (entry.jobGroup && entry.action.endsWith('-group'))
    return { kind: 'group', text: `group ${entry.jobGroup}` }
  return { kind: 'none', text: '' }
}

/** A changed value as it reads in a list: empty for one not set */
export const changeValue = (value: string | null) =>
  value === null || value === '' ? 'none' : value

/** How a field of a change reads: data.region as "region" */
export function fieldLabel(field: string) {
  if (field === 'retryOf') return 'repeats run'
  if (field === 'jobs') return 'jobs'
  return field.startsWith('data.') ? field.slice(5) : field
}

/**
 * Which fields a change set, in a line for a job's panel, without their values: "Changed description, triggers", or for
 * a run, "With its own data: region" and "Repeats a failed run". Null when it names none, or for a create.
 */
export function changedFields(entry: AuditEntry): string | null {
  const fields = Object.keys(entry.changes)
  if (entry.action === 'create' || fields.length === 0) return null
  if (entry.action !== 'trigger') return `Changed ${fields.map(fieldLabel).join(', ')}`
  const data = fields.filter(f => f.startsWith('data.')).map(fieldLabel)
  const parts = [
    ...(fields.includes('retryOf') ? ['Repeats a failed run'] : []),
    ...(data.length > 0 ? [`With its own data: ${data.join(', ')}`] : []),
  ]
  return parts.length > 0 ? parts.join('. ') : null
}
