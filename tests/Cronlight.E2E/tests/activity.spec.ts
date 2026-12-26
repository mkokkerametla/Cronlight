import { expect, test } from './fixtures'
import { createJob, jobRow, jobTypes, openDashboard, uniqueName } from './helpers'

test('a pause shows on the Activity tab and in the job’s recent changes', async ({ page, request }) => {
  const name = uniqueName('audited')
  await createJob(request, { type: jobTypes.plain, name, triggers: [{ cronExpression: '0 0 6 * * ?' }] })
  await openDashboard(page)

  await jobRow(page, name).getByRole('button', { name: `Pause ${name}` }).click()
  await expect(jobRow(page, name)).toContainText('Paused')

  await page.getByRole('tab', { name: 'Activity' }).click()
  const change = page.getByRole('tabpanel').getByRole('row').filter({ hasText: name }).first()
  await expect(change).toContainText('paused')

  await change.getByRole('button', { name }).click()
  const details = page.getByRole('dialog', { name })
  const recent = details.locator('section').filter({ has: page.getByRole('heading', { name: 'Recent changes' }) })
  await expect(recent).toContainText('paused')
  await expect(recent).toContainText('created')

  await recent.getByRole('button', { name: /All changes/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByText(`DEFAULT.${name}`)).toBeVisible()
  // The job's own changes; earlier tests' pauses of every job may be listed too, as they changed it as well
  const changes = page.getByRole('tabpanel').getByRole('row')
  await expect(changes.filter({ hasText: 'created' })).toHaveCount(1)
  await expect(changes.filter({ hasText: 'paused' }).first()).toBeVisible()
})
