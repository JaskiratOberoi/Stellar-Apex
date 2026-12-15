import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Bank,
  PencilSimple,
  Wallet,
  EnvelopeSimple,
  FileText,
  Key,
  MapPin,
  Money,
  Phone,
  SealCheck,
  ShieldCheck,
  User,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react'
import { DOCUMENT_TYPES } from '../data/seed'
import { useEmployees } from '../store/EmployeeStore'
import { useEntity } from '../store/EntityContext'
import {
  age,
  completeness,
  cx,
  fmtDate,
  groupAadhaar,
  tenure,
} from '../lib/utils'
import {
  Avatar,
  FieldRow,
  MaskedValue,
  ProgressRing,
  SectionCard,
  StatusPill,
} from '../components/ui'
import OrgRelations from '../components/OrgRelations'
import { Compensation } from '../components/SalaryStructure'
import PortalAccess from '../components/PortalAccess'
import SelfEdit from '../components/SelfEdit'
import EmployeeDocuments from '../components/EmployeeDocuments'
import { Button, SkeletonRows, Tabs } from '../components/kit'
import { useReference } from '../store/ReferenceStore'
import { useAuth } from '../store/AuthContext'
import { canEdit, isAdmin, isSelfOnly } from '../lib/utils'
import { fadeUp } from '../lib/motion'

const TABS = [
  { id: 'overview', label: 'Overview', icon: User },
  { id: 'job', label: 'Job & Org', icon: UsersThree },
  { id: 'statutory', label: 'Statutory & Bank', icon: Bank },
  { id: 'compensation', label: 'Compensation', icon: Wallet, staff: true },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'access', label: 'Portal access', icon: Key, admin: true },
]

/* Which checklist documents the record itself can vouch for. The rest have
   no upload yet, so they are shown as not tracked rather than guessed. */
const DOC_ON_RECORD = {
  pan: (e) => !!e.pan,
  aadhaar: (e) => !!e.aadhaar,
  photo: (e) => !!e.photo,
  bank: (e) => !!e.bank?.accountNumber,
}

/* ---------------- Timeline ---------------- */
function Timeline({ e }) {
  const events = useMemo(() => {
    const list = [{ date: e.joiningDate, label: 'Joined', detail: `as ${e.designation}` }]
    if (e.confirmationDate)
      list.push({ date: e.confirmationDate, label: 'Confirmed', detail: 'Probation completed' })
    if (e.status === 'notice')
      list.push({
        date: e.lastWorkingDay,
        label: 'Notice period',
        detail: `Last working day ${fmtDate(e.lastWorkingDay)}`,
        tone: 'rose',
      })
    if (e.exitDate) list.push({ date: e.exitDate, label: 'Exited', detail: 'Employment ended', tone: 'slate' })
    return list.filter((ev) => ev.date).sort((a, b) => (a.date < b.date ? 1 : -1))
  }, [e])

  return (
    <ol className="relative ml-1.5 border-l-2 border-hairline space-y-4 py-1">
      {events.map((ev, i) => (
        <li key={i} className="relative pl-5">
          <span
            className={cx(
              'absolute -left-[7px] top-1 size-3 rounded-full border-2 border-surface',
              ev.tone === 'rose' ? 'bg-rose-ink' : ev.tone === 'slate' ? 'bg-ink-faint' : 'bg-accent',
            )}
          />
          <p className="text-[13px] font-semibold leading-tight">{ev.label}</p>
          <p className="text-[12px] text-ink-faint">{ev.detail}</p>
          <p className="text-[11px] text-ink-faint mt-0.5 font-mono">{fmtDate(ev.date)}</p>
        </li>
      ))}
    </ol>
  )
}

/* ---------------- Statutory checklist row ---------------- */
function ComplianceRow({ label, ok, children }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-hairline last:border-0">
      <div className="flex items-center gap-2.5 min-w-0">
        {ok ? (
          <SealCheck size={16} weight="fill" className="text-mint shrink-0" />
        ) : (
          <WarningCircle size={16} weight="fill" className="text-amber-ink shrink-0" />
        )}
        <span className="text-[13px] font-medium">{label}</span>
      </div>
      <div className="text-[13px] text-right">{children}</div>
    </div>
  )
}

/* ---------------- Page ---------------- */
export default function Profile() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { byId, reveal, loading } = useEmployees()
  const { entity } = useEntity()
  const { headOffice } = useReference()
  const { user } = useAuth()
  const [tab, setTab] = useState('overview')
  const [editing, setEditing] = useState(false)
  const staff = canEdit(user)
  const admin = isAdmin(user)
  const selfOnly = isSelfOnly(user)
  // An Employee account looking at its own record, or at someone in its team.
  const own = selfOnly && id === user.employeeId
  const selfService = !!user?.selfService

  const e = byId(id)

  // Roster still loading (e.g. hard refresh) — don't flash "not found".
  if (!e && loading) {
    return (
      <div className="max-w-6xl mx-auto">
        <div className="bg-surface rounded-2xl border border-hairline shadow-card p-6 mt-9">
          <SkeletonRows rows={3} />
        </div>
      </div>
    )
  }

  /* Entity isolation: a record from another portal is indistinguishable
     from a missing one — never confirm it exists. */
  if (!e || e.company !== entity.id) {
    return (
      <div className="max-w-3xl mx-auto text-center py-20">
        <p className="font-display text-lg font-bold tracking-tight">
          {own ? 'Your profile is not set up yet' : 'Employee not found'}
        </p>
        {own ? (
          <p className="text-[13px] text-ink-faint mt-2">Ask HR to check that your login is attached to your employee record.</p>
        ) : selfOnly ? (
          <Link to="/team" className="text-accent-text text-[13px] font-medium mt-2 inline-block">
            ← Back to My team
          </Link>
        ) : (
          <Link to="/people" className="text-accent-text text-[13px] font-medium mt-2 inline-block">
            ← Back to People
          </Link>
        )}
      </div>
    )
  }

  const comp = completeness(e)
  const isHQ = e.branch === headOffice

  return (
    <div className="max-w-6xl mx-auto">
      {!own && (
        <button
          onClick={() => navigate(selfOnly ? '/team' : '/people')}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-faint hover:text-ink transition-colors mb-4 cursor-pointer"
        >
          <ArrowLeft size={14} /> {selfOnly ? 'My team' : 'People'}
        </button>
      )}

      {/* ---- Header card ---- */}
      <motion.div {...fadeUp} className="bg-surface rounded-2xl border border-hairline shadow-card px-6 pt-6">
        <div className="flex flex-wrap items-start gap-5">
          <Avatar name={e.name} photo={e.photo} size={76} />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="font-display text-[26px] font-bold tracking-tight">{e.name}</h1>
              <StatusPill status={e.status} />
            </div>
            <p className="text-[14px] text-ink-soft mt-0.5">
              {e.designation} · {e.department}
            </p>
            <div className="flex items-center gap-2 mt-2.5 flex-wrap text-[12.5px] text-ink-faint">
              <span className="inline-flex items-center gap-1">
                <MapPin size={12} /> {e.branch}
              </span>
              {isHQ && (
                <span className="text-[9.5px] font-bold uppercase tracking-wider text-accent-text bg-accent-soft rounded px-1.5 py-0.5">
                  HQ
                </span>
              )}
              <span className="font-mono text-[11.5px]">{e.code}</span>
              <span>· {tenure(e.joiningDate, e.exitDate)} tenure</span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* Completeness — payroll readiness */}
            <div
              className="flex items-center gap-2.5"
              title={comp.missing.length ? `Missing: ${comp.missing.join(', ')}` : 'Profile complete'}
            >
              <ProgressRing pct={comp.pct} />
              <div className="leading-tight hidden sm:block">
                <p className="text-[12px] font-semibold">Profile</p>
                <p className="text-[11px] text-ink-faint">
                  {comp.missing.length ? `${comp.missing.length} missing` : 'Complete'}
                </p>
              </div>
            </div>

            <div className="flex gap-1.5">
              <a
                href={`mailto:${e.email}`}
                className="p-2.5 rounded-[10px] border border-hairline text-ink-soft hover:text-accent hover:border-accent/40 active:scale-95 transition-all"
                title={e.email}
              >
                <EnvelopeSimple size={16} />
              </a>
              <a
                href={`tel:${e.mobile}`}
                className="p-2.5 rounded-[10px] border border-hairline text-ink-soft hover:text-accent hover:border-accent/40 active:scale-95 transition-all"
                title={e.mobile}
              >
                <Phone size={16} />
              </a>
              {staff && (
                <Button variant="secondary" icon={PencilSimple} onClick={() => navigate(`/people/${e.id}/edit`)} className="h-[38px]">
                  Edit
                </Button>
              )}
              {selfOnly && selfService && (
                <Button variant="secondary" icon={PencilSimple} onClick={() => setEditing(true)} className="h-[38px]">
                  {own ? 'Update details' : 'Update'}
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Tabs — the underline slides between them */}
        <Tabs className="mt-5 border-b-0" tabs={TABS.filter((t) => (!t.staff || staff) && (!t.admin || admin))} value={tab} onChange={setTab} />
      </motion.div>

      {/* ---- Tab content ---- */}
      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} {...fadeUp} className="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-4">
        {tab === 'overview' && (
          <>
            <SectionCard title="Personal" className="lg:col-span-1">
              <dl>
                <FieldRow label="Date of birth">
                  {fmtDate(e.dob)} {age(e.dob) && <span className="text-ink-faint">({age(e.dob)})</span>}
                </FieldRow>
                <FieldRow label="Gender">{e.gender}</FieldRow>
                <FieldRow label="Blood group">
                  <span className="font-semibold text-rose-ink">{e.bloodGroup}</span>
                </FieldRow>
                <FieldRow label="Marital status">{e.maritalStatus}</FieldRow>
              </dl>
            </SectionCard>

            <SectionCard title="Contact" className="lg:col-span-1">
              <dl>
                <FieldRow label="Work email">{e.email}</FieldRow>
                <FieldRow label="Personal email">{e.personalEmail}</FieldRow>
                <FieldRow label="Mobile" mono>{e.mobile}</FieldRow>
                <FieldRow label="Address">
                  {e.address ? (
                    <span className="block max-w-52 text-right">
                      {[e.address.line, e.address.city, [e.address.state, e.address.pincode].filter(Boolean).join(' ')].filter(Boolean).join(', ')}
                    </span>
                  ) : (
                    '—'
                  )}
                </FieldRow>
              </dl>
            </SectionCard>

            <div className="space-y-4">
              <SectionCard title="Emergency contact">
                <dl>
                  <FieldRow label="Name">{e.emergencyContact?.name}</FieldRow>
                  <FieldRow label="Relation">{e.emergencyContact?.relation}</FieldRow>
                  <FieldRow label="Phone" mono>{e.emergencyContact?.phone}</FieldRow>
                </dl>
              </SectionCard>

              <SectionCard title="Timeline">
                <Timeline e={e} />
              </SectionCard>
            </div>
          </>
        )}

        {tab === 'job' && (
          <>
            <SectionCard title="Employment" className="lg:col-span-1">
              <dl>
                <FieldRow label="Employee code" mono>{e.code}</FieldRow>
                <FieldRow label="Company">{entity.legalName}</FieldRow>
                <FieldRow label="Branch / Lab">
                  {e.branch}
                  {isHQ && <span className="text-ink-faint"> (Head Office)</span>}
                </FieldRow>
                <FieldRow label="Department">{e.department}</FieldRow>
                <FieldRow label="Designation">{e.designation}</FieldRow>
                <FieldRow label="Employment type">{e.employmentType}</FieldRow>
                <FieldRow label="Work mode">{e.workMode}</FieldRow>
              </dl>
            </SectionCard>

            <SectionCard title="Key dates" className="lg:col-span-1">
              <dl>
                <FieldRow label="Joining date">{fmtDate(e.joiningDate)}</FieldRow>
                <FieldRow label="Confirmation date">
                  {e.confirmationDate ? fmtDate(e.confirmationDate) : e.status === 'probation' ? (
                    <span className="text-amber-ink font-semibold">On probation</span>
                  ) : '—'}
                </FieldRow>
                {e.lastWorkingDay && (
                  <FieldRow label="Last working day">
                    <span className="text-rose-ink font-semibold">{fmtDate(e.lastWorkingDay)}</span>
                  </FieldRow>
                )}
                {e.exitDate && <FieldRow label="Exit date">{fmtDate(e.exitDate)}</FieldRow>}
                <FieldRow label="Tenure">{tenure(e.joiningDate, e.exitDate)}</FieldRow>
              </dl>
            </SectionCard>

            {/* Editable reporting relationships (reports-to + manages) */}
            {selfOnly ? (
              <SectionCard title="Reporting" className="lg:col-span-1">
                <dl>
                  <FieldRow label="Reports to">{e.reportsToName || 'No manager on record'}</FieldRow>
                  {e.reportsToDesignation && <FieldRow label="Their designation">{e.reportsToDesignation}</FieldRow>}
                </dl>
              </SectionCard>
            ) : (
              <OrgRelations employee={e} />
            )}
          </>
        )}

        {tab === 'statutory' && (
          <>
            <SectionCard title="Statutory & compliance" className="lg:col-span-2">
              <p className="text-[12px] text-ink-faint -mt-1 mb-2 flex items-center gap-1.5">
                <ShieldCheck size={13} /> Sensitive fields are masked. Reveals auto-hide after 10s.
              </p>
              <ComplianceRow label="PAN" ok={!!e.pan}>
                <MaskedValue masked={e.pan} onReveal={() => reveal(e.id, 'pan')} />
              </ComplianceRow>
              <ComplianceRow label="Aadhaar" ok={!!e.aadhaar}>
                <MaskedValue masked={e.aadhaar} onReveal={async () => groupAadhaar(await reveal(e.id, 'aadhaar'))} />
              </ComplianceRow>
              <ComplianceRow label="PF · UAN" ok={!!e.uan || ['Consultant', 'Intern'].includes(e.employmentType)}>
                {e.uan ? (
                  <MaskedValue masked={`••••••${e.uan.slice(-4)}`} revealed={e.uan} />
                ) : ['Consultant', 'Intern'].includes(e.employmentType) ? (
                  <span className="text-ink-faint text-[12px]">Not applicable · {e.employmentType}</span>
                ) : (
                  <span className="text-amber-ink text-[12px] font-medium">Missing</span>
                )}
              </ComplianceRow>
              <ComplianceRow label="ESI" ok={!!e.esiNumber}>
                {e.esiNumber ? (
                  <MaskedValue masked={`••••••${e.esiNumber.slice(-4)}`} revealed={e.esiNumber} />
                ) : (
                  <span className="text-ink-faint text-[12px]">No ESI number on file</span>
                )}
              </ComplianceRow>
            </SectionCard>

            <SectionCard title="Bank & payment">
              <p className="text-[12px] text-ink-faint -mt-1 mb-2 flex items-center gap-1.5">
                <Money size={13} /> Salary account
              </p>
              <dl>
                <FieldRow label="Account name">{e.bank?.accountName}</FieldRow>
                <FieldRow label="Account no.">
                  <MaskedValue masked={e.bank?.accountNumber} onReveal={() => reveal(e.id, 'bank')} />
                </FieldRow>
                <FieldRow label="Bank">{e.bank?.bankName}</FieldRow>
                <FieldRow label="IFSC" mono>{e.bank?.ifsc}</FieldRow>
              </dl>
            </SectionCard>
          </>
        )}

        {tab === 'compensation' && staff && <Compensation employee={e} />}

        {tab === 'access' && admin && <PortalAccess key={e.id} employee={e} />}

        {tab === 'documents' && selfService && (
          <EmployeeDocuments key={e.id} employee={e} canUpload={staff || selfOnly} needReason={selfOnly} />
        )}

        {tab === 'documents' && !selfService && (
          <SectionCard title="Document checklist" className="lg:col-span-3">
            <p className="text-[12px] text-ink-faint -mt-1 mb-3">
              Identity and bank details are read from this record. Other documents have no upload yet, so they are not tracked.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {DOCUMENT_TYPES.map((d) => {
                const check = DOC_ON_RECORD[d.id]
                const state = !check ? 'untracked' : check(e) ? 'collected' : 'pending'
                return (
                  <div key={d.id} className="flex items-center gap-3 rounded-xl border border-hairline p-3.5">
                    <div
                      className={cx(
                        'size-9 rounded-[10px] grid place-items-center shrink-0',
                        state === 'collected' ? 'bg-mint-soft text-mint' : state === 'pending' ? 'bg-amber-soft text-amber-ink' : 'bg-slate-soft text-ink-faint',
                      )}
                    >
                      <FileText size={16} weight={state === 'collected' ? 'fill' : 'regular'} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium truncate">{d.label}</p>
                      <p className={cx('text-[11.5px]', state === 'collected' ? 'text-mint' : state === 'pending' ? 'text-amber-ink' : 'text-ink-faint')}>
                        {state === 'collected' ? 'On record' : state === 'pending' ? 'Missing' : 'Not tracked yet'}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          </SectionCard>
        )}
      </motion.div>
      </AnimatePresence>

      {selfOnly && selfService && <SelfEdit open={editing} employee={e} own={own} onClose={() => setEditing(false)} />}
    </div>
  )
}
