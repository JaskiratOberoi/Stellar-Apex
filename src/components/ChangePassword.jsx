import { useState } from 'react'
import { apiFetch, setToken } from '../lib/api'
import { Button, Dialog, Field, TextInput, useToast } from './kit'

/* Change your own password. Every other session of the account ends; this
   one carries on with the fresh token the server hands back. */
export default function ChangePassword({ open, onClose }) {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  const close = () => {
    setCurrent('')
    setNext('')
    setAgain('')
    setErrors({})
    onClose()
  }

  const submit = async (ev) => {
    ev.preventDefault()
    const errs = {}
    if (!current) errs.current = 'Enter your current password'
    if (next.length < 8) errs.next = 'Use at least 8 characters'
    else if (next !== again) errs.again = 'The two new passwords are not the same'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    try {
      const { token } = await apiFetch('/me/password', { method: 'POST', body: { current, password: next } })
      setToken(token)
      toast.success('Password changed')
      close()
    } catch (err) {
      const msg = err.message || 'Could not change the password'
      setErrors(/current/i.test(msg) && !/same as the current/i.test(msg) ? { current: msg } : { next: msg })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : close}
      title="Change your password"
      description="You stay signed in here. Anywhere else you are signed in is signed out."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="change-password-form" loading={busy}>
            Change password
          </Button>
        </>
      }
    >
      <form id="change-password-form" onSubmit={submit} className="space-y-3.5">
        <Field label="Current password" error={errors.current}>
          <TextInput type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" invalid={!!errors.current} data-autofocus />
        </Field>
        <Field label="New password" error={errors.next} hint="At least 8 characters.">
          <TextInput type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" invalid={!!errors.next} />
        </Field>
        <Field label="New password again" error={errors.again}>
          <TextInput type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" invalid={!!errors.again} />
        </Field>
      </form>
    </Dialog>
  )
}
