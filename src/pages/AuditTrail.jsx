import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CaretLeft, CaretRight, ListMagnifyingGlass, MagnifyingGlass } from '@phosphor-icons/react'
import { apiFetch } from '../lib/api'
import { COMPANIES } from '../data/seed'
import { useEntity } from '../store/EntityContext'
import { cx, fmtWhen } from '../lib/utils'
import { EmptyState } from '../components/ui'
import { Banner, Button, Segmented, Select, SkeletonRows, TextInput, inputCls } from '../components/kit'

/* The audit trail: who did what, to whose record, when and why.
   Super Admin only; the server refuses everyone else. */

const ACTION = {
  create: ['Added employee', 'mint'],
  update: ['Edited record', 'accent'],
  delete: ['Marked as exited', 'rose'],
  login: ['Signed in', 'slate'],
  login_failed: ['Failed sign-in', 'rose'],
  reveal_aadhaar: ['Opened Aadhaar', 'amber'],
  reveal_pan: ['Opened PAN', 'amber'],
  reveal_bank: ['Opened bank account', 'amber'],
  profile_view: ['Opened a team member’s profile', 'slate'],
  document_upload: ['Uploaded document', 'mint'],
  document_replace: ['Replaced document', 'accent'],
  document_view: ['Opened document', 'slate'],
  salary_structure_set: ['Set salary', 'accent'],
  attendance_mark: ['Marked attendance', 'slate'],
  attendance_lock: ['Locked attendance', 'slate'],
  attendance_unlock: ['Unlocked attendance', 'amber'],
  account_create: ['Made a portal account', 'mint'],
  account_role: ['Changed an account’s role', 'accent'],
  account_password: ['Reset a password', 'amber'],
  onboard_submit: ['Onboarding form sent in', 'slate'],
  onboard_invite: ['Sent onboarding invite', 'slate'],
  onboard_invite_failed: ['Onboarding invite failed', 'rose'],
  onboard_processed: ['Processed onboarding form', 'mint'],
  onboard_photo_view: ['Opened onboarding photo', 'slate'],
  onboard_ids_view: ['Opened onboarding ID numbers', 'amber'],
  settings_update: ['Changed settings', 'accent'],
  payroll_run_create: ['Started a payroll run', 'mint'],
  payroll_run_delete: ['Deleted a payroll run', 'rose'],
  payroll_finalise: ['Finalised payroll', 'accent'],
  payroll_reopen: ['Reopened payroll', 'amber'],
}
// Detail keys the row already shows in its own words.
const SHOWN = ['by', 'fields', 'changes', 'reason', 'document', 'replaced', 'title', 'file', 'submission', 'account']
const plain = (v) => (Array.isArray(v) ? `${v.length} item${v.length === 1 ? '' : 's'}` : typeof v === 'object' && v !== null ? null : String(v))
const TONE = {
  mint: 'bg-mint-soft text-mint',
  accent: 'bg-accent-soft text-accent-text',
  rose: 'bg-rose-soft text-rose-ink',
  amber: 'bg-amber-soft text-amber-ink',
  slate: 'bg-slate-soft text-ink-soft',
}
const actionLabel = (a) => ACTION[a]?.[0] || a.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

const FIELD = {
  name: 'Name', gender: 'Gender', dob: 'Date of birth', bloodGroup: 'Blood group', maritalStatus: 'Marital status',
  mobile: 'Mobile', email: 'Work email', personalEmail: 'Personal email', aadhaar: 'Aadhaar', pan: 'PAN', uan: 'UAN',
  esiNumber: 'ESI number', photo: 'Photo', designation: 'Designation', department: 'Department', branch: 'Branch',
  employmentType: 'Employment type', workMode: 'Work mode', reportsTo: 'Reports to', status: 'Status',
  joiningDate: 'Joining date', confirmationDate: 'Confirmation date', lastWorkingDay: 'Last working day', exitDate: 'Exit date',
  'address.line': 'Address', 'address.city': 'City', 'address.state': 'State', 'address.pincode': 'Pincode',
  'emergencyContact.name': 'Emergency contact', 'emergencyContact.relation': 'Emergency relation', 'emergencyContact.phone': 'Emergency phone',
  'bank.accountName': 'Account holder', 'bank.accountNumber': 'Account number', 'bank.bankName': 'Bank', 'bank.ifsc': 'IFSC',
}
const DOC = {
  photo: 'Passport photo', aadhaar: 'Aadhaar card', pan: 'PAN card', bank: 'Cancelled cheque / passbook', edu: 'Educational certificate',
  reg: 'Registration certificate', experience: 'Experience letter', salary_slip: 'Salary slip', offer: 'Offer letter',
  appointment: 'Appointment letter', other: 'Other document',
}
const BY = { self: 'on their own record', manager: 'as the manager', staff: null }
const ROLE = { super_admin: 'Super Admin', entity_admin: 'Admin', entity_hr: 'HR', viewer: 'Viewer', employee: 'Employee' }

function Detail({ row }) {
  const d = row.detail || {}
  const changes = d.changes && Object.entries(d.changes)
  const isDoc = row.action.startsWith('document_')
  const bits = []
  if (isDoc) bits.push([DOC[row.field] || row.field, d.title, d.file].filter(Boolean).join(' · '))
  if (!changes?.length && Array.isArray(d.fields) && d.fields.length) bits.push(d.fields.map((f) => FIELD[f] || f).join(', '))
  // Anything else an action noted, as it was written down.
  for (const [k, v] of Object.entries(d)) {
    if (SHOWN.includes(k) || v === null || v === '') continue
    const text = plain(v)
    if (text) bits.push(`${k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}: ${text}`)
  }
  return (
    <div className="text-[12.5px] leading-relaxed min-w-0">
      {bits.map((b, i) => (
        <p key={i} className="text-ink-soft">{b}</p>
      ))}
      {changes?.length > 0 && (
        <ul className="space-y-0.5">
          {changes.map(([field, [before, after]]) => (
            <li key={field} className="text-ink-soft">
              <span className="font-medium text-ink">{FIELD[field] || field}</span>
              {before === '(hidden)' || before === '(changed)' ? (
                <span className="text-ink-faint"> changed{before === '(hidden)' && ' (value not recorded)'}</span>
              ) : (
                <>
                  : <span className="text-ink-faint line-through decoration-ink-faint/50">{before ?? 'empty'}</span>
                  {' → '}
                  <span>{after ?? 'empty'}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {d.reason && <p className="mt-1 text-ink">“{d.reason}”</p>}
      {!bits.length && !changes?.length && !d.reason && <span className="text-ink-faint">—</span>}
    </div>
  )
}

const PER = 50

export default function AuditTrail() {
  const { entity } = useEntity()
  const [scope, setScope] = useState('entity')
  const [action, setAction] = useState('')
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  // Search as typed, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const p = new URLSearchParams({ page: String(page), per: String(PER) })
    if (scope === 'entity') p.set('entity', entity.id)
    if (action) p.set('action', action)
    if (search) p.set('q', search)
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    try {
      setData(await apiFetch(`/audit?${p}`))
    } catch (ex) {
      setError(ex.message)
    } finally {
      setLoading(false)
    }
  }, [page, scope, entity.id, action, search, from, to])

  useEffect(() => {
    load()
  }, [load])

  const reset = (fn) => (v) => {
    fn(v)
    setPage(1)
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / PER)) : 1
  const filtered = !!(action || search || from || to)

  return (
    <div className="max-w-6xl mx-auto">
      <h1 className="font-display text-[28px] font-bold tracking-tight">Audit trail</h1>
      <p className="text-[13px] text-ink-faint mt-0.5 max-w-2xl">
        Every sign-in, edit, upload and opened ID number, with who did it and the reason they gave. Only Super Admins can see this page.
      </p>

      <div className="flex flex-wrap items-end gap-2.5 mt-5">
        <Segmented
          value={scope}
          onChange={reset(setScope)}
          options={[
            { id: 'entity', label: entity.brand || entity.name },
            { id: 'all', label: 'All companies' },
          ]}
        />
        <div className="relative flex-1 min-w-52 max-w-xs">
          <MagnifyingGlass size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
          <input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Person, employee code or sign-in" aria-label="Search the audit trail" className={cx(inputCls, 'pl-9')} />
        </div>
        <Select value={action} onChange={(ev) => reset(setAction)(ev.target.value)} aria-label="Kind of action" className="w-auto max-w-56">
          <option value="">All actions</option>
          {(data?.actions || []).map((a) => (
            <option key={a} value={a}>{actionLabel(a)}</option>
          ))}
        </Select>
        <label className="flex items-center gap-1.5 text-[12px] text-ink-faint">
          From
          <TextInput type="date" value={from} max={to || undefined} onChange={(ev) => reset(setFrom)(ev.target.value)} className="w-auto" />
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-ink-faint">
          To
          <TextInput type="date" value={to} min={from || undefined} onChange={(ev) => reset(setTo)(ev.target.value)} className="w-auto" />
        </label>
        {filtered && (
          <Button variant="ghost" onClick={() => { setAction(''); setQ(''); setFrom(''); setTo(''); setPage(1) }}>
            Clear
          </Button>
        )}
      </div>

      {error && (
        <Banner tone="rose" className="mt-4" action={<Button variant="ghost" size="sm" onClick={load}>Try again</Button>}>
          Could not load the audit trail. {error}
        </Banner>
      )}

      <div className={cx('bg-surface rounded-2xl border border-hairline shadow-card mt-4 overflow-x-auto transition-opacity', loading && data && 'opacity-60')}>
        {!data && !error ? (
          <div className="p-5"><SkeletonRows rows={8} /></div>
        ) : data && !data.rows.length ? (
          <EmptyState
            icon={ListMagnifyingGlass}
            title={filtered ? 'Nothing matches these filters' : 'Nothing recorded yet'}
            hint={filtered ? 'Widen the dates or clear a filter.' : 'Actions appear here as people use the portal.'}
          />
        ) : data ? (
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="text-[10.5px] uppercase tracking-[0.1em] text-ink-faint border-b border-hairline">
                <th className="py-2.5 pl-4 pr-3 font-semibold w-40">When</th>
                <th className="px-3 font-semibold w-48">Who</th>
                <th className="px-3 font-semibold w-52">Action</th>
                <th className="px-3 font-semibold w-44">Whose record</th>
                <th className="pl-3 pr-4 font-semibold">What and why</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const by = BY[r.detail?.by]
                return (
                  <tr key={r.id} className="border-b border-hairline last:border-0 align-top">
                    <td className="py-3 pl-4 pr-3 text-[12.5px] text-ink-soft whitespace-nowrap tabular-nums">
                      {fmtWhen(r.at)}
                      {scope === 'all' && r.entity && <span className="block text-[11px] text-ink-faint">{COMPANIES[r.entity]?.brand || COMPANIES[r.entity]?.name || r.entity}</span>}
                    </td>
                    <td className="py-3 px-3">
                      {r.actor ? (
                        <>
                          <p className="text-[13px] font-medium truncate max-w-44">{r.actor.name || r.actor.email}</p>
                          <p className="text-[11.5px] text-ink-faint">{ROLE[r.actor.role] || r.actor.role}</p>
                        </>
                      ) : (
                        <span className="text-[12.5px] text-ink-faint">{r.action === 'login_failed' ? 'Not signed in' : 'System'}</span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span className={cx('inline-block rounded-md px-2 py-0.5 text-[11.5px] font-semibold', TONE[ACTION[r.action]?.[1] || 'slate'])}>
                        {actionLabel(r.action)}
                      </span>
                      {by && <p className="text-[11.5px] text-ink-faint mt-1">{by}</p>}
                    </td>
                    <td className="py-3 px-3">
                      {r.employee ? (
                        r.entity === entity.id ? (
                          <Link to={`/people/${r.employee.id}`} className="text-[13px] font-medium hover:text-accent-text">
                            {r.employee.name}
                          </Link>
                        ) : (
                          <span className="text-[13px] font-medium">{r.employee.name}</span>
                        )
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                      {r.employee && <p className="font-mono text-[11px] text-ink-faint">{r.employee.code}</p>}
                    </td>
                    <td className="py-3 pl-3 pr-4"><Detail row={r} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : null}
      </div>

      {data && data.total > 0 && (
        <div className="flex items-center justify-between gap-3 mt-3 text-[12.5px] text-ink-faint">
          <span className="tabular-nums">
            {(page - 1) * PER + 1}–{Math.min(page * PER, data.total)} of {data.total.toLocaleString('en-IN')}
          </span>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" icon={CaretLeft} disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
              Newer
            </Button>
            <span className="tabular-nums px-1">Page {page} of {pages}</span>
            <Button variant="secondary" size="sm" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
              Older <CaretRight size={13} weight="bold" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
