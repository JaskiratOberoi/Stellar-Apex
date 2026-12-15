import { useMemo, useState } from 'react'
import { ShieldCheck } from '@phosphor-icons/react'
import { BLOOD_GROUPS } from '../data/seed'
import { useEmployees } from '../store/EmployeeStore'
import { REASON_MIN, cx } from '../lib/utils'
import { Banner, Button, Dialog, Field, Select, TextInput, inputCls, useToast } from './kit'

/* What an Employee account may change, on its own record or a team member's.
   The server holds the same list and refuses anything else. */
const blank = (e) => ({
  name: e.name || '',
  gender: e.gender || '',
  dob: e.dob || '',
  bloodGroup: e.bloodGroup || '',
  maritalStatus: e.maritalStatus || '',
  mobile: e.mobile || '',
  personalEmail: e.personalEmail || '',
  'address.line': e.address?.line || '',
  'address.city': e.address?.city || '',
  'address.state': e.address?.state || '',
  'address.pincode': e.address?.pincode || '',
  'emergencyContact.name': e.emergencyContact?.name || '',
  'emergencyContact.relation': e.emergencyContact?.relation || '',
  'emergencyContact.phone': e.emergencyContact?.phone || '',
  uan: e.uan || '',
  esiNumber: e.esiNumber || '',
  'bank.accountName': e.bank?.accountName || '',
  'bank.bankName': e.bank?.bankName || '',
  'bank.ifsc': e.bank?.ifsc || '',
  // Masked on the record, so these start empty: typing a value replaces it.
  aadhaar: '',
  pan: '',
  'bank.accountNumber': '',
})

const RULES = {
  name: (v) => v.trim().length < 2 && 'Name is required',
  mobile: (v) => v && !/^\+?[0-9][0-9 -]{8,16}$/.test(v) && 'Enter a valid mobile number',
  personalEmail: (v) => v && !/^\S+@\S+\.\S+$/.test(v) && 'Enter a valid email address',
  'address.pincode': (v) => v && !/^\d{6}$/.test(v) && 'Pincode is 6 digits',
  'emergencyContact.phone': (v) => v && !/^\+?[0-9][0-9 -]{8,16}$/.test(v) && 'Enter a valid phone number',
  aadhaar: (v) => v && !/^[2-9]\d{11}$/.test(v.replace(/[\s-]/g, '')) && 'Aadhaar is 12 digits',
  pan: (v) => v && !/^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(v) && 'PAN looks like ABCDE1234F',
  uan: (v) => v && !/^\d{12}$/.test(v) && 'UAN is 12 digits',
  esiNumber: (v) => v && !/^\d{10,17}$/.test(v) && 'ESI number is 10 to 17 digits',
  'bank.accountNumber': (v) => v && !/^\d{6,20}$/.test(v.replace(/\s/g, '')) && 'Account number is 6 to 20 digits',
  'bank.ifsc': (v) => v && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(v) && 'IFSC looks like SBIN0001234',
}

function Group({ title, children }) {
  return (
    <fieldset className="mt-5 first:mt-0">
      <legend className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-faint mb-2.5">{title}</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-3.5">{children}</div>
    </fieldset>
  )
}

/* The form lives only while the dialog is open, so it always starts from the
   record as it is now. */
function SelfEditForm({ employee: e, own, onClose }) {
  const { patchEmployee } = useEmployees()
  const toast = useToast()
  const start = useMemo(() => blank(e), [e])
  const [f, setF] = useState(start)
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState(null)

  const set = (k) => (ev) => setF((p) => ({ ...p, [k]: ev.target.value }))
  const changed = Object.keys(f).filter((k) => f[k].trim() !== start[k])
  const errors = {}
  for (const k of changed) {
    const msg = RULES[k]?.(f[k].trim())
    if (msg) errors[k] = msg
  }
  const reasonError = reason.trim().length < REASON_MIN ? 'Say in a line why this is changing' : null
  const err = (k) => (tried ? errors[k] : null)

  const save = async () => {
    setTried(true)
    setServerError(null)
    if (!changed.length) return setServerError('Nothing has been changed yet.')
    if (Object.keys(errors).length || reasonError) return
    // Only what changed is sent; grouped fields travel as their group.
    const body = { reason: reason.trim() }
    for (const k of changed) {
      const v = f[k].trim()
      const [group, sub] = k.split('.')
      if (sub) body[group] = { ...body[group], [sub]: v }
      else body[k] = v
    }
    setBusy(true)
    try {
      await patchEmployee(e.id, body)
      toast.success(own ? 'Your details are updated' : `${e.name.split(' ')[0]}’s details are updated`)
      onClose()
    } catch (ex) {
      setServerError(ex.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      title={own ? 'Update my details' : `Update ${e.name}’s details`}
      description="Job details and salary are kept by HR. Ask them to change those."
      size="lg"
      footer={
        <>
          <span className="mr-auto text-[12px] text-ink-faint hidden sm:block">
            {changed.length ? `${changed.length} field${changed.length > 1 ? 's' : ''} changed` : 'No changes yet'}
          </span>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Save changes
          </Button>
        </>
      }
    >
      <Group title="Personal">
        <Field label="Full name" required error={err('name')} className="sm:col-span-2">
          <TextInput value={f.name} onChange={set('name')} invalid={!!err('name')} />
        </Field>
        <Field label="Date of birth">
          <TextInput type="date" value={f.dob} onChange={set('dob')} max={new Date().toISOString().slice(0, 10)} />
        </Field>
        <Field label="Gender">
          <Select value={f.gender} onChange={set('gender')}>
            <option value="">Select</option>
            {['Female', 'Male', 'Other', 'Prefer not to say'].map((o) => <option key={o}>{o}</option>)}
          </Select>
        </Field>
        <Field label="Blood group">
          <Select value={f.bloodGroup} onChange={set('bloodGroup')}>
            <option value="">Select</option>
            {BLOOD_GROUPS.map((o) => <option key={o}>{o}</option>)}
          </Select>
        </Field>
        <Field label="Marital status">
          <Select value={f.maritalStatus} onChange={set('maritalStatus')}>
            <option value="">Select</option>
            {['Single', 'Married', 'Other'].map((o) => <option key={o}>{o}</option>)}
          </Select>
        </Field>
      </Group>

      <Group title="Contact">
        <Field label="Mobile" error={err('mobile')}>
          <TextInput value={f.mobile} onChange={set('mobile')} inputMode="tel" invalid={!!err('mobile')} />
        </Field>
        <Field label="Personal email" error={err('personalEmail')}>
          <TextInput type="email" value={f.personalEmail} onChange={set('personalEmail')} invalid={!!err('personalEmail')} />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <TextInput value={f['address.line']} onChange={set('address.line')} placeholder="House, street, area" />
        </Field>
        <Field label="City">
          <TextInput value={f['address.city']} onChange={set('address.city')} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="State">
            <TextInput value={f['address.state']} onChange={set('address.state')} />
          </Field>
          <Field label="Pincode" error={err('address.pincode')}>
            <TextInput value={f['address.pincode']} onChange={set('address.pincode')} inputMode="numeric" invalid={!!err('address.pincode')} />
          </Field>
        </div>
      </Group>

      <Group title="Emergency contact">
        <Field label="Name">
          <TextInput value={f['emergencyContact.name']} onChange={set('emergencyContact.name')} />
        </Field>
        <Field label="Relation">
          <TextInput value={f['emergencyContact.relation']} onChange={set('emergencyContact.relation')} />
        </Field>
        <Field label="Phone" error={err('emergencyContact.phone')}>
          <TextInput value={f['emergencyContact.phone']} onChange={set('emergencyContact.phone')} inputMode="tel" invalid={!!err('emergencyContact.phone')} />
        </Field>
      </Group>

      <Group title="Identity and statutory">
        <Field label="Aadhaar" error={err('aadhaar')} hint={e.aadhaar ? `On record: ${e.aadhaar}. Leave empty to keep it.` : 'Not on record yet'}>
          <TextInput value={f.aadhaar} onChange={set('aadhaar')} inputMode="numeric" autoComplete="off" className="font-mono" placeholder="12 digits" invalid={!!err('aadhaar')} />
        </Field>
        <Field label="PAN" error={err('pan')} hint={e.pan ? `On record: ${e.pan}. Leave empty to keep it.` : 'Not on record yet'}>
          <TextInput value={f.pan} onChange={set('pan')} autoComplete="off" className="font-mono uppercase" placeholder="ABCDE1234F" invalid={!!err('pan')} />
        </Field>
        <Field label="PF · UAN" error={err('uan')}>
          <TextInput value={f.uan} onChange={set('uan')} inputMode="numeric" className="font-mono" invalid={!!err('uan')} />
        </Field>
        <Field label="ESI number" error={err('esiNumber')}>
          <TextInput value={f.esiNumber} onChange={set('esiNumber')} inputMode="numeric" className="font-mono" invalid={!!err('esiNumber')} />
        </Field>
      </Group>

      <Group title="Salary bank account">
        <Field label="Account holder’s name">
          <TextInput value={f['bank.accountName']} onChange={set('bank.accountName')} />
        </Field>
        <Field
          label="Account number"
          error={err('bank.accountNumber')}
          hint={e.bank?.accountNumber ? `On record: ${e.bank.accountNumber}. Leave empty to keep it.` : 'Not on record yet'}
        >
          <TextInput value={f['bank.accountNumber']} onChange={set('bank.accountNumber')} inputMode="numeric" autoComplete="off" className="font-mono" invalid={!!err('bank.accountNumber')} />
        </Field>
        <Field label="Bank">
          <TextInput value={f['bank.bankName']} onChange={set('bank.bankName')} />
        </Field>
        <Field label="IFSC" error={err('bank.ifsc')}>
          <TextInput value={f['bank.ifsc']} onChange={set('bank.ifsc')} className="font-mono uppercase" invalid={!!err('bank.ifsc')} />
        </Field>
      </Group>

      <div className="mt-5 pt-4 border-t border-hairline">
        <Field label="Reason for this change" required error={tried ? reasonError : null} hint="One line is enough. It is saved with the change.">
          <textarea
            value={reason}
            onChange={(ev) => setReason(ev.target.value)}
            rows={2}
            maxLength={255}
            aria-invalid={(tried && !!reasonError) || undefined}
            placeholder={own ? 'e.g. Moved to a new address in June' : 'e.g. Bank account changed, confirmed with the employee'}
            className={cx(inputCls, 'h-auto py-2 resize-none leading-relaxed')}
          />
        </Field>
        <p className="text-[11.5px] text-ink-faint mt-2 flex items-center gap-1.5">
          <ShieldCheck size={13} className="shrink-0" /> Every change is recorded with your name, the time and this reason.
        </p>
      </div>

      {serverError && (
        <Banner tone="rose" className="mt-3">
          {serverError}
        </Banner>
      )}
    </Dialog>
  )
}

export default function SelfEdit({ open, ...rest }) {
  return open ? <SelfEditForm {...rest} /> : null
}
