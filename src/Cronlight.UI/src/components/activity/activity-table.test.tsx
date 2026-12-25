import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api'
import { ActivityTable } from '@/components/activity/activity-table'
import { auditEntry } from '@/test/fixtures'
import type { ActivityFilter, AuditPage } from '@/types'

vi.mock('@/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api')>()),
  api: vi.fn(),
}))

let page: AuditPage
const onOpenJob = vi.fn()

function Harness({ initial }: { initial?: Partial<ActivityFilter> }) {
  const [filter, setFilter] = useState<ActivityFilter>({
    job: null,
    user: null,
    action: null,
    outcome: 'all',
    ...initial,
  })
  return <ActivityTable filter={filter} onFilterChange={setFilter} onOpenJob={onOpenJob} />
}

const asked = () => vi.mocked(api).mock.calls.map(([path]) => path)

describe('ActivityTable', () => {
  beforeEach(() => {
    vi.mocked(api).mockReset()
    onOpenJob.mockReset()
    page = {
      entries: [
        auditEntry(3, {
          action: 'update',
          changes: {
            description: { before: 'Weekly', after: 'Daily' },
            'data.region': { before: 'eu', after: 'us' },
          },
        }),
        auditEntry(2, { action: 'pause-group', jobName: '', user: 'bob', via: 'mcp' }),
        auditEntry(1, {
          action: 'create',
          changes: { description: { before: null, after: 'Weekly' } },
        }),
      ],
      nextBefore: null,
      includesRefused: false,
    }
    vi.mocked(api).mockImplementation(async () => page)
  })

  it('lists who changed what, newest first, with each change before and after', async () => {
    render(<Harness />)
    const rows = (await screen.findAllByRole('row')).slice(1)
    expect(rows).toHaveLength(3)

    const edit = within(rows[0])
    expect(edit.getByText('edited')).toBeInTheDocument()
    expect(edit.getByText('alice@contoso.com')).toBeInTheDocument()
    const changes = within(edit.getByRole('list', { name: 'What changed' }))
    expect(changes.getByText('description').closest('li')).toHaveTextContent(
      'description: Weekly → Daily'
    )
    expect(changes.getByText('region').closest('li')).toHaveTextContent('region: eu → us')

    expect(within(rows[1]).getByText('paused every job in')).toBeInTheDocument()
    expect(within(rows[1]).getByText('group billing')).toBeInTheDocument()
    expect(within(rows[1]).getByText('through an AI assistant')).toBeInTheDocument()
    expect(rows[2]).toHaveTextContent('description: Weekly')
    expect(rows[2]).not.toHaveTextContent('→')
    expect(asked()).toEqual(['audit?limit=50'])
  })

  it("opens a change's job, and filters by user and by change", async () => {
    render(<Harness />)
    await userEvent.click((await screen.findAllByRole('button', { name: 'invoices' }))[0])
    expect(onOpenJob).toHaveBeenCalledWith('billing', 'invoices')

    await userEvent.click(screen.getByRole('button', { name: 'bob' }))
    await waitFor(() => expect(asked()).toContain('audit?limit=50&user=bob'))
    expect(screen.getByText('by bob')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by change' }))
    await userEvent.click(screen.getByRole('option', { name: 'Paused' }))
    await waitFor(() => expect(asked()).toContain('audit?limit=50&user=bob&action=pause'))

    await userEvent.click(screen.getByRole('button', { name: "Show everyone's changes" }))
    await waitFor(() => expect(asked()).toContain('audit?limit=50&action=pause'))
  })

  it('offers the outcome filter only when refused attempts are kept, and shows why one was refused', async () => {
    const { unmount } = render(<Harness />)
    await screen.findAllByRole('row')
    expect(screen.queryByRole('combobox', { name: 'Filter by outcome' })).toBeNull()
    unmount()

    page = {
      entries: [
        auditEntry(4, {
          action: 'delete',
          succeeded: false,
          statusCode: 403,
          error: 'Cronlight is in read-only mode.',
        }),
      ],
      nextBefore: null,
      includesRefused: true,
    }
    render(<Harness />)
    expect(await screen.findByText('Refused')).toBeInTheDocument()
    expect(screen.getByText('tried to delete')).toBeInTheDocument()
    expect(screen.getByText('Cronlight is in read-only mode.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by outcome' }))
    await userEvent.click(screen.getByRole('option', { name: 'Refused' }))
    await waitFor(() => expect(asked()).toContain('audit?limit=50&outcome=refused'))
  })

  it("loads older changes after the last page's oldest", async () => {
    page = { entries: [auditEntry(9)], nextBefore: 9, includesRefused: false }
    render(<Harness initial={{ job: { group: 'billing', name: 'invoices' } }} />)
    expect(await screen.findByText('billing.invoices')).toBeInTheDocument()
    vi.mocked(api).mockImplementation(async () => ({
      entries: [auditEntry(8, { action: 'resume' })],
      nextBefore: null,
      includesRefused: false,
    }))
    await userEvent.click(screen.getByRole('button', { name: 'Load older changes' }))
    expect(await screen.findByText('resumed')).toBeInTheDocument()
    expect(asked()).toContain('audit?limit=50&group=billing&name=invoices&before=9')
    expect(screen.queryByRole('button', { name: 'Load older changes' })).toBeNull()
  })

  it('says when nothing has been changed yet, or nothing matches', async () => {
    page = { entries: [], nextBefore: null, includesRefused: false }
    const { unmount } = render(<Harness />)
    expect(await screen.findByText(/appear here/)).toBeInTheDocument()
    unmount()
    render(<Harness initial={{ user: 'carol' }} />)
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument()
  })

  it('shows what went wrong when the trail cannot be read', async () => {
    vi.mocked(api).mockRejectedValue(new Error('You do not have access to the audit trail.'))
    render(<Harness />)
    expect(
      await screen.findByText('You do not have access to the audit trail.')
    ).toBeInTheDocument()
  })
})
