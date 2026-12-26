import { describe, expect, it } from 'vitest'
import { actionText, auditTarget, changedFields } from '@/lib/audit'
import { auditEntry } from '@/test/fixtures'

describe('audit', () => {
  it('says what was done, or tried when refused', () => {
    expect(actionText(auditEntry(1, { action: 'update' }))).toBe('edited')
    expect(actionText(auditEntry(1, { action: 'delete', succeeded: false }))).toBe(
      'tried to delete'
    )
    expect(actionText(auditEntry(1, { action: 'something-new' }))).toBe('something-new')
  })

  it('names what a change was to', () => {
    expect(auditTarget(auditEntry(1))).toEqual({ kind: 'job', text: 'invoices' })
    expect(auditTarget(auditEntry(1, { action: 'pause-group', jobName: '' }))).toEqual({
      kind: 'group',
      text: 'group billing',
    })
    expect(auditTarget(auditEntry(1, { action: 'pause-all', jobGroup: '', jobName: '' }))).toEqual({
      kind: 'none',
      text: '',
    })
  })

  it('names the fields a change set, without their values', () => {
    const change = { before: 'a', after: 'b' }
    expect(
      changedFields(
        auditEntry(1, { action: 'update', changes: { description: change, 'data.region': change } })
      )
    ).toBe('Changed description, region')
    expect(
      changedFields(auditEntry(1, { action: 'create', changes: { description: change } }))
    ).toBeNull()
    expect(
      changedFields(
        auditEntry(1, { action: 'trigger', changes: { retryOf: change, 'data.region': change } })
      )
    ).toBe('Repeats a failed run. With its own data: region')
    expect(changedFields(auditEntry(1, { action: 'pause' }))).toBeNull()
  })
})
