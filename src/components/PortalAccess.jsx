import { useCallback, useEffect, useState } from 'react'
import { ArrowsClockwise, Copy, Key, LinkSimple, Power, ShieldCheck, UserPlus, WarningCircle } from '@phosphor-icons/react'
import { apiFetch } from '../lib/api'
import { cx, fmtDate } from '../lib/utils'
import { SectionCard, FieldRow } from './ui'
import { Banner, Button, ConfirmDialog, Dialog, Field, Select, SkeletonRows, TextInput, useToast } from './kit'

/* What each role can do, in the words an admin would use. */
const ROLE_INFO = {
  employee: {
    label: 'Employee',
    can: 'Sees their own profile and the people who report up to them. Can update personal, ID and bank details and upload documents, giving a reason each time. No job details, no salary.',
  },
  entity_admin: {
    label: 'Admin',
    can: 'Everything in this company: employees, attendance, payroll, organisation set-up, and other people’s accounts.',
  },
  entity_hr: {
    label: 'HR',
    can: 'Adds and edits employees, opens Aadhaar / PAN / bank details, handles onboarding, attendance and payroll. Cannot manage accounts.',
  },
  viewer: {
    label: 'Viewer',
    can: 'Looks only: the whole employee directory (ID numbers masked), attendance and the org chart. No salary, no edits.',
  },
  super_admin: { label: 'Super Admin', can: 'Every company.' },
}

const PASSWORD_MIN = 8

/* Server time ('YYYY-MM-DD HH:MM:SS', UTC) as a local date and time. */
const fmtWhen = (ts) => {
  const d = new Date(String(ts).replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/* A password that is easy to read out and type: no 0/O, 1/l/I. */
function makePassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const pick = new Uint32Array(12)
  crypto.getRandomValues(pick)
  const chars = Array.from(pick, (n) => abc[n % abc.length])
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8).join('')}`
}

function PasswordField({ value, onChange, label = 'Password', error }) {
  return (
    <Field label={label} required error={error} hint={`At least ${PASSWORD_MIN} characters. It is shown here once so you can pass it on.`}>
      <div className="flex gap-2">
        <TextInput
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
          invalid={!!error}
          name="new-account-password"
        />
        <Button variant="secondary" icon={ArrowsClockwise} onClick={() => onChange(makePassword())} className="h-10 shrink-0">
          New
        </Button>
      </div>
    </Field>
  )
}

/* Shown once after an account is made or a password is reset. */
function HandOver({ details, onDone }) {
  const toast = useToast()
  const text = `Stellar Apex sign-in\nSign-in name: ${details.signIn}\nPassword: ${details.password}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Sign-in details copied')
    } catch {
      toast.error('Could not copy. Select the text and copy it by hand.')
    }
  }
  return (
    <Banner tone="mint" icon={ShieldCheck} className="mb-4">
      <p className="font-semibold">{details.title}</p>
      <p className="mt-0.5">Pass these on now. The password is not shown again; if it is lost, reset it here.</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-ink">
        <dt className="text-ink-soft">Sign-in name</dt>
        <dd className="font-mono font-semibold break-all">{details.signIn}</dd>
        <dt className="text-ink-soft">Password</dt>
        <dd className="font-mono font-semibold break-all">{details.password}</dd>
      </dl>
      <div className="mt-2.5 flex gap-2">
        <Button size="sm" variant="secondary" icon={Copy} onClick={copy}>
          Copy both
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Done
        </Button>
      </div>
    </Banner>
  )
}

function StatusBadge({ account, employee }) {
  const left = employee.status === 'exited'
  const on = account.isActive && !left
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold',
        on ? 'bg-mint-soft text-mint' : 'bg-slate-soft text-ink-soft',
      )}
    >
      <span className={cx('size-1.5 rounded-full', on ? 'bg-mint' : 'bg-ink-faint')} />
      {on ? 'Can sign in' : left ? 'Stopped: employee has left' : 'Switched off'}
    </span>
  )
}

/**
 * Portal access for one employee: make their sign-in, or manage the one they
 * have (role, email, password reset, on / off). Admins only; the server
 * decides what the person looking may change.
 */
export default function PortalAccess({ employee }) {
  const toast = useToast()
  const path = `/employees/${employee.id}/account`
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [handOver, setHandOver] = useState(null)

  // create form
  const [role, setRole] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState(makePassword)
  const [errors, setErrors] = useState({})
  const [linkId, setLinkId] = useState('')

  // manage
  const [emailDraft, setEmailDraft] = useState(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetPw, setResetPw] = useState('')
  const [resetError, setResetError] = useState('')
  const [confirmOff, setConfirmOff] = useState(false)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const d = await apiFetch(path)
      setData(d)
      // Every personal account starts as Employee (own profile only).
      setRole((r) => r || (d.roles.includes('employee') ? 'employee' : d.roles[0] || ''))
      setEmail((v) => v || d.suggestedEmail || '')
    } catch (err) {
      setLoadError(err.message || 'Could not load the account')
    }
  }, [path])
  useEffect(() => {
    load()
  }, [load])

  const run = async (fn, okMessage) => {
    setBusy(true)
    try {
      const d = await fn()
      setData(d)
      if (okMessage) toast.success(okMessage)
      return d
    } catch (err) {
      toast.error(err.message || 'That did not save')
      return null
    } finally {
      setBusy(false)
    }
  }

  if (loadError) {
    return (
      <SectionCard title="Portal access" className="lg:col-span-3">
        <Banner tone="rose" icon={WarningCircle} action={<Button size="sm" variant="secondary" onClick={load}>Try again</Button>}>
          {loadError}
        </Banner>
      </SectionCard>
    )
  }
  if (!data) {
    return (
      <SectionCard title="Portal access" className="lg:col-span-3">
        <SkeletonRows rows={3} />
      </SectionCard>
    )
  }

  const { account, roles, unlinked } = data
  // 'Dr. Aruna Nair' is Aruna, not Dr.
  const firstName = employee.name.replace(/^((dr|mr|mrs|ms|miss|prof)\.?\s+)+/i, '').split(' ')[0] || employee.name
  const left = employee.status === 'exited'

  /* ---------------- no account yet ---------------- */
  if (!account) {
    const create = async (ev) => {
      ev.preventDefault()
      const errs = {}
      if (password.length < PASSWORD_MIN) errs.password = `Use at least ${PASSWORD_MIN} characters`
      if (email && !/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = 'That does not look like an email address'
      setErrors(errs)
      if (Object.keys(errs).length) return
      const sent = password
      const d = await run(() => apiFetch(path, { method: 'POST', body: { role, email: email.trim(), password: sent } }))
      if (d) {
        setHandOver({ title: `Account made for ${employee.name}`, signIn: d.account.email || employee.code, password: sent })
        setPassword(makePassword())
        toast.success(`${firstName} can now sign in`)
      }
    }
    const attach = () =>
      run(() => apiFetch(path, { method: 'POST', body: { linkUserId: Number(linkId) } }), `Login attached to ${employee.name}`)

    return (
      <>
        <SectionCard title="Portal access" className="lg:col-span-2">
          {left ? (
            <Banner tone="amber" icon={WarningCircle}>
              {employee.name} has left, so no account can be made for them.
            </Banner>
          ) : !roles.length ? (
            <p className="text-[13px] text-ink-soft">You cannot make accounts.</p>
          ) : (
            <form onSubmit={create} className="space-y-4" autoComplete="off">
              <p className="text-[13px] text-ink-soft -mt-1">
                {firstName} has no sign-in for Stellar Apex yet. Make one here; they sign in with their employee code{' '}
                <span className="font-mono font-semibold text-ink">{employee.code}</span>
                {email ? ' or the email below' : ''}.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Role" required hint={role === 'employee' ? 'The usual choice. Pick a higher role only for HR and admin staff.' : ROLE_INFO[role]?.can}>
                  <Select value={role} onChange={(e) => setRole(e.target.value)} name="account-role">
                    {roles.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_INFO[r].label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Email for signing in" error={errors.email} hint="Optional. Leave it empty and the employee code is the only sign-in name.">
                  <TextInput
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.in"
                    invalid={!!errors.email}
                    autoComplete="off"
                    name="account-email"
                  />
                </Field>
              </div>
              <PasswordField value={password} onChange={setPassword} error={errors.password} />
              <div className="flex justify-end">
                <Button type="submit" icon={UserPlus} loading={busy}>
                  Create account
                </Button>
              </div>
            </form>
          )}
        </SectionCard>

        <div className="space-y-4">
          {!left && unlinked.length > 0 && (
            <SectionCard title="Already has a login?">
              <p className="text-[12.5px] text-ink-soft -mt-1 mb-3">
                These logins were made before accounts were tied to employees. If one of them is {firstName}’s, attach it
                instead of making a second one.
              </p>
              <Select value={linkId} onChange={(e) => setLinkId(e.target.value)} name="link-account">
                <option value="">Choose a login</option>
                {unlinked.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} · {u.email || 'no email'} · {ROLE_INFO[u.role]?.label}
                  </option>
                ))}
              </Select>
              <Button variant="secondary" icon={LinkSimple} className="mt-3" disabled={!linkId} loading={busy} onClick={attach}>
                Attach to {firstName}
              </Button>
            </SectionCard>
          )}
          <SectionCard title="What the roles can do">
            <dl className="space-y-2.5 -mt-1">
              {(roles.length ? roles : ['employee', 'viewer', 'entity_hr']).map((r) => (
                <div key={r}>
                  <dt className="text-[12.5px] font-semibold">{ROLE_INFO[r].label}</dt>
                  <dd className="text-[12px] text-ink-faint leading-relaxed">{ROLE_INFO[r].can}</dd>
                </div>
              ))}
            </dl>
          </SectionCard>
        </div>
      </>
    )
  }

  /* ---------------- has an account ---------------- */
  const canManage = account.manageable
  const saveRole = (r) => run(() => apiFetch(path, { method: 'PUT', body: { role: r } }), `${firstName} is now ${ROLE_INFO[r].label}`)
  const saveEmail = async () => {
    const d = await run(() => apiFetch(path, { method: 'PUT', body: { email: (emailDraft || '').trim() } }), 'Sign-in email saved')
    if (d) setEmailDraft(null)
  }
  const setActive = async (isActive) => {
    const d = await run(
      () => apiFetch(path, { method: 'PUT', body: { isActive } }),
      isActive ? `${firstName} can sign in again` : `${firstName} can no longer sign in`,
    )
    if (d) setConfirmOff(false)
  }
  const openReset = () => {
    setResetPw(makePassword())
    setResetError('')
    setResetOpen(true)
  }
  const doReset = async () => {
    if (resetPw.length < PASSWORD_MIN) return setResetError(`Use at least ${PASSWORD_MIN} characters`)
    const sent = resetPw
    const d = await run(() => apiFetch(path, { method: 'PUT', body: { password: sent } }))
    if (d) {
      setResetOpen(false)
      setHandOver({ title: `New password set for ${employee.name}`, signIn: d.account.email || employee.code, password: sent })
    }
  }

  return (
    <>
      <SectionCard title="Portal access" className="lg:col-span-2" action={<StatusBadge account={account} employee={employee} />}>
        {handOver && <HandOver details={handOver} onDone={() => setHandOver(null)} />}
        {account.isSelf && (
          <Banner tone="accent" icon={Key} className="mb-3">
            This is your own account. Change your password with the key button at the bottom of the menu. Another admin
            has to change the rest.
          </Banner>
        )}
        {!canManage && !account.isSelf && (
          <Banner tone="amber" icon={ShieldCheck} className="mb-3">
            {ROLE_INFO[account.role]?.label} accounts can only be changed by a Super Admin.
          </Banner>
        )}
        <dl>
          <FieldRow label="Signs in with">
            <span className="font-mono text-[12.5px]">{employee.code}</span>
            {account.email && (
              <>
                <span className="text-ink-faint"> or </span>
                <span className="break-all">{account.email}</span>
              </>
            )}
          </FieldRow>
          <FieldRow label="Role">
            {canManage ? (
              <select
                value={account.role}
                disabled={busy}
                onChange={(e) => saveRole(e.target.value)}
                aria-label="Role"
                className="h-8 rounded-lg border border-hairline bg-surface-high pl-2.5 pr-7 text-[13px] font-semibold outline-none cursor-pointer focus:border-accent focus:ring-2 focus:ring-accent/15"
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_INFO[r].label}
                  </option>
                ))}
              </select>
            ) : (
              ROLE_INFO[account.role]?.label
            )}
          </FieldRow>
          <FieldRow label="Last signed in">{account.lastLoginAt ? fmtWhen(account.lastLoginAt) : 'Never'}</FieldRow>
          <FieldRow label="Account made">
            {fmtDate(String(account.createdAt).slice(0, 10))}
            {account.createdBy && <span className="text-ink-faint"> by {account.createdBy}</span>}
          </FieldRow>
        </dl>
        <p className="text-[12px] text-ink-faint mt-3 leading-relaxed">{ROLE_INFO[account.role]?.can}</p>

        {canManage && (
          <div className="mt-4 pt-4 border-t border-hairline space-y-3">
            {emailDraft === null ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" icon={Key} onClick={openReset} disabled={busy}>
                  Reset password
                </Button>
                <Button variant="secondary" onClick={() => setEmailDraft(account.email || '')} disabled={busy}>
                  {account.email ? 'Change sign-in email' : 'Add a sign-in email'}
                </Button>
                {account.isActive ? (
                  <Button variant="danger-ghost" icon={Power} onClick={() => setConfirmOff(true)} disabled={busy}>
                    Switch off
                  </Button>
                ) : (
                  <Button variant="secondary" icon={Power} onClick={() => setActive(true)} disabled={busy || left}>
                    Switch back on
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Email for signing in" hint="Empty means the employee code only." className="flex-1 min-w-56">
                  <TextInput
                    type="email"
                    value={emailDraft}
                    onChange={(e) => setEmailDraft(e.target.value)}
                    placeholder="name@company.in"
                    autoComplete="off"
                    name="account-email"
                    data-autofocus
                  />
                </Field>
                <div className="flex gap-2 pb-[22px]">
                  <Button onClick={saveEmail} loading={busy}>
                    Save
                  </Button>
                  <Button variant="ghost" onClick={() => setEmailDraft(null)} disabled={busy}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            {left && !account.isActive && (
              <p className="text-[12px] text-ink-faint">{employee.name} has left, so this account stays off.</p>
            )}
          </div>
        )}
      </SectionCard>

      <SectionCard title="What the roles can do">
        <dl className="space-y-2.5 -mt-1">
          {[...new Set([account.role, ...roles])].map((r) => (
            <div key={r}>
              <dt className="text-[12.5px] font-semibold">
                {ROLE_INFO[r].label}
                {r === account.role && <span className="text-ink-faint font-normal"> · {firstName}’s role</span>}
              </dt>
              <dd className="text-[12px] text-ink-faint leading-relaxed">{ROLE_INFO[r].can}</dd>
            </div>
          ))}
        </dl>
      </SectionCard>

      <Dialog
        open={resetOpen}
        onClose={busy ? undefined : () => setResetOpen(false)}
        title={`Reset ${firstName}’s password`}
        description="They are signed out everywhere and must use the new password."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={doReset} loading={busy}>
              Set this password
            </Button>
          </>
        }
      >
        <PasswordField label="New password" value={resetPw} onChange={setResetPw} error={resetError} />
      </Dialog>

      <ConfirmDialog
        open={confirmOff}
        onClose={() => setConfirmOff(false)}
        onConfirm={() => setActive(false)}
        title={`Switch off ${firstName}’s account?`}
        confirmLabel="Switch off"
        danger
        busy={busy}
      >
        {employee.name} is signed out at once and cannot sign in until the account is switched back on. Nothing is
        deleted.
      </ConfirmDialog>
    </>
  )
}
