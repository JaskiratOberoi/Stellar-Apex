import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { CaretRight, MagnifyingGlass, UsersThree } from '@phosphor-icons/react'
import { useEmployees } from '../store/EmployeeStore'
import { useAuth } from '../store/AuthContext'
import { completeness, cx } from '../lib/utils'
import { Avatar, EmptyState, StatusPill } from '../components/ui'
import { SkeletonRows, inputCls } from '../components/kit'
import { fadeUp } from '../lib/motion'

/* An Employee account's team: everyone who reports up to them, directly or
   through someone else. The server decides who that is. */
export default function Team() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { employees, loading } = useEmployees()
  const [q, setQ] = useState('')

  const team = useMemo(() => employees.filter((e) => e.id !== user.employeeId), [employees, user.employeeId])
  const nameOf = useMemo(() => Object.fromEntries(employees.map((e) => [e.id, e.name])), [employees])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return team
    return team.filter((e) => [e.name, e.code, e.designation, e.branch, e.mobile].filter(Boolean).some((v) => v.toLowerCase().includes(needle)))
  }, [team, q])
  const direct = team.filter((e) => e.reportsTo === user.employeeId).length

  return (
    <div className="max-w-5xl mx-auto">
      <h1 className="font-display text-[28px] font-bold tracking-tight">My team</h1>
      <p className="text-[13px] text-ink-faint mt-0.5 max-w-2xl">
        {team.length
          ? `${team.length} ${team.length === 1 ? 'person reports' : 'people report'} up to you, ${direct} directly. Open someone to update their personal details or documents.`
          : 'Everyone who reports up to you appears here.'}
      </p>

      {team.length > 6 && (
        <div className="relative mt-5 max-w-sm">
          <MagnifyingGlass size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
          <input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Search name, code, branch" aria-label="Search my team" className={cx(inputCls, 'pl-9')} />
        </div>
      )}

      <motion.div {...fadeUp} className="bg-surface rounded-2xl border border-hairline shadow-card mt-5 overflow-x-auto">
        {loading && !employees.length ? (
          <div className="p-5"><SkeletonRows rows={4} /></div>
        ) : !team.length ? (
          <EmptyState icon={UsersThree} title="Nobody reports to you yet" hint="If that is wrong, ask HR to check the reporting line." />
        ) : !shown.length ? (
          <EmptyState icon={MagnifyingGlass} title="No one matches" hint="Try a shorter search." />
        ) : (
          <table className="w-full text-left border-collapse min-w-[520px]">
            <thead>
              <tr className="text-[10.5px] uppercase tracking-[0.1em] text-ink-faint border-b border-hairline">
                <th className="py-2.5 pl-4 pr-3 font-semibold">Employee</th>
                <th className="px-3 font-semibold hidden md:table-cell">Code</th>
                <th className="px-3 font-semibold hidden sm:table-cell">Branch</th>
                <th className="px-3 font-semibold hidden lg:table-cell">Reports to</th>
                <th className="px-3 font-semibold hidden sm:table-cell">Profile</th>
                <th className="px-3 font-semibold">Status</th>
                <th className="pr-4" />
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const open = () => navigate(`/people/${e.id}`)
                const comp = completeness(e)
                return (
                  <tr
                    key={e.id}
                    onClick={open}
                    tabIndex={0}
                    onKeyDown={(ev) => ev.key === 'Enter' && open()}
                    className="group cursor-pointer border-b border-hairline last:border-0 hover:bg-accent-soft/40 focus-visible:bg-accent-soft/40 transition-colors outline-none"
                  >
                    <td className="py-3 pl-4 pr-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={e.name} photo={e.photo} size={38} />
                        <div className="min-w-0">
                          <p className="text-[13.5px] font-semibold truncate group-hover:text-accent-text">{e.name}</p>
                          <p className="text-[12px] text-ink-faint truncate">{e.designation}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 hidden md:table-cell">
                      <span className="font-mono text-[11.5px] text-ink-soft">{e.code}</span>
                    </td>
                    <td className="px-3 text-[13px] text-ink-soft hidden sm:table-cell">{e.branch}</td>
                    <td className="px-3 text-[12.5px] text-ink-soft hidden lg:table-cell">
                      {e.reportsTo === user.employeeId ? 'You' : nameOf[e.reportsTo] || e.reportsToName || '—'}
                    </td>
                    <td className="px-3 hidden sm:table-cell">
                      <span
                        className={cx('text-[12px] font-medium tabular-nums', comp.missing.length ? 'text-amber-ink' : 'text-mint')}
                        title={comp.missing.length ? `Missing: ${comp.missing.join(', ')}` : 'Complete'}
                      >
                        {comp.missing.length ? `${comp.missing.length} missing` : 'Complete'}
                      </span>
                    </td>
                    <td className="px-3"><StatusPill status={e.status} /></td>
                    <td className="pr-4 text-ink-faint"><CaretRight size={14} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </motion.div>
    </div>
  )
}
