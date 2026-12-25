import { useState } from 'react'
import { changeValue, fieldLabel } from '@/lib/audit'
import type { AuditEntry } from '@/types'

/** How many changed fields show before the rest is folded away */
const SHOWN = 3

/** What a change set, by field: a value before and after, or the value set when there was none before */
export function AuditChanges({ entry }: { entry: AuditEntry }) {
  const [all, setAll] = useState(false)
  const fields = Object.entries(entry.changes)
  if (fields.length === 0) return null
  const shown = all ? fields : fields.slice(0, SHOWN)

  return (
    <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="What changed">
      {shown.map(([field, { before, after }]) => (
        <li key={field} className="break-words">
          <span className="font-medium text-foreground/80">{fieldLabel(field)}</span>
          {': '}
          {entry.action === 'create' || before === null ? (
            <span title={after ?? undefined}>{changeValue(after)}</span>
          ) : (
            <>
              <span className="line-through decoration-muted-foreground/60" title={before}>
                {changeValue(before)}
              </span>
              <span aria-label="changed to"> → </span>
              <span title={after ?? undefined}>{changeValue(after)}</span>
            </>
          )}
        </li>
      ))}
      {fields.length > SHOWN && (
        <li>
          <button
            type="button"
            className="text-link hover:underline"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? 'Show fewer' : `Show ${fields.length - SHOWN} more`}
          </button>
        </li>
      )}
    </ul>
  )
}
