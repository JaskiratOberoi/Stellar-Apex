import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowsClockwise, CaretDown, Eye, FilePdf, FileText, Image as ImageIcon, Plus, ShieldCheck, UploadSimple } from '@phosphor-icons/react'
import { apiBlob, apiFetch, apiUpload } from '../lib/api'
import { REASON_MIN, cx, fmtBytes, fmtWhen } from '../lib/utils'
import { SectionCard } from './ui'
import { Banner, Button, Dialog, Field, SkeletonRows, TextInput, inputCls, useToast } from './kit'

/* Documents on one person's record: what is on file for each kind, with
   upload and replace. Nothing is deleted: a replaced file moves to "earlier
   versions". `canUpload` is false for a Viewer; `needReason` is true for an
   Employee account, whose every upload carries a line of reasoning. */

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp'

function UploadDialog({ target, employee, needReason, maxBytes, onClose, onDone }) {
  const toast = useToast()
  const { type, replaces } = target
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState(replaces?.title || '')
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState(null)
  const inputRef = useRef(null)

  const fileError = !file
    ? 'Choose a file'
    : file.size > maxBytes
      ? `That file is ${fmtBytes(file.size)}. The limit is ${fmtBytes(maxBytes)}.`
      : null
  const titleError = type.multiple && !title.trim() ? 'Say what this document is' : null
  const reasonError = needReason && reason.trim().length < REASON_MIN ? 'Say in a line why you are adding this' : null
  // A file that is too big is worth saying straight away, not only on Save.
  const showFileError = file ? fileError : tried ? fileError : null

  const submit = async () => {
    setTried(true)
    setServerError(null)
    if (fileError || titleError || reasonError) return
    const form = new FormData()
    form.append('type', type.id)
    form.append('file', file)
    if (title.trim()) form.append('title', title.trim())
    if (reason.trim()) form.append('reason', reason.trim())
    if (type.multiple && replaces) form.append('replaces', replaces.id)
    setBusy(true)
    try {
      const { documents } = await apiUpload(`/employees/${employee.id}/documents`, form)
      toast.success(replaces ? `${type.label} replaced` : `${type.label} uploaded`)
      onDone(documents)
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
      title={replaces ? `Replace: ${replaces.title || type.label}` : `Upload: ${type.label}`}
      description={replaces ? 'The file on record now is kept under earlier versions.' : `For ${employee.name}`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button icon={UploadSimple} onClick={submit} loading={busy}>
            {replaces ? 'Replace' : 'Upload'}
          </Button>
        </>
      }
    >
      <div className="space-y-3.5">
        <Field label="File" required error={showFileError} hint={`A photo (JPG, PNG, WebP) or a PDF, up to ${fmtBytes(maxBytes)}.`}>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            onChange={(ev) => setFile(ev.target.files?.[0] || null)}
            className="sr-only"
            tabIndex={-1}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            aria-invalid={!!showFileError || undefined}
            className={cx(
              'w-full flex items-center gap-3 rounded-[10px] border border-dashed px-3 py-3 text-left cursor-pointer',
              'transition-colors hover:border-accent hover:bg-accent-soft/40',
              showFileError ? 'border-rose-ink' : 'border-hairline-strong',
            )}
          >
            <span className="size-9 rounded-[10px] bg-slate-soft text-ink-soft grid place-items-center shrink-0">
              <UploadSimple size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] font-medium truncate">{file ? file.name : 'Choose a file'}</span>
              <span className="block text-[11.5px] text-ink-faint">{file ? fmtBytes(file.size) : 'From this device'}</span>
            </span>
          </button>
        </Field>

        {type.multiple && (
          <Field label="What is it?" required error={tried ? titleError : null}>
            <TextInput value={title} onChange={(ev) => setTitle(ev.target.value)} maxLength={120} placeholder="e.g. B.Sc. degree certificate" invalid={tried && !!titleError} />
          </Field>
        )}

        <Field
          label={needReason ? 'Reason' : 'Note (optional)'}
          required={needReason}
          error={tried ? reasonError : null}
          hint={needReason ? 'One line is enough. It is saved with the upload.' : null}
        >
          <textarea
            value={reason}
            onChange={(ev) => setReason(ev.target.value)}
            rows={2}
            maxLength={255}
            aria-invalid={(tried && !!reasonError) || undefined}
            placeholder={replaces ? 'e.g. Clearer scan of the same card' : 'e.g. Asked for by HR at joining'}
            className={cx(inputCls, 'h-auto py-2 resize-none leading-relaxed')}
          />
        </Field>

        {serverError && <Banner tone="rose">{serverError}</Banner>}
      </div>
    </Dialog>
  )
}

function FileRow({ doc, old, onView, onReplace, viewing }) {
  const Icon = doc.mime === 'application/pdf' ? FilePdf : ImageIcon
  return (
    <div className={cx('flex items-center gap-3 py-2', old && 'opacity-70')}>
      <Icon size={18} className="text-ink-faint shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium truncate">{doc.title || doc.name || 'Document'}</p>
        <p className="text-[11.5px] text-ink-faint truncate">
          {fmtBytes(doc.size)} · {fmtWhen(doc.uploadedAt)}
          {doc.uploadedBy && ` · ${doc.uploadedBy}`}
        </p>
        {doc.reason && <p className="text-[11.5px] text-ink-soft mt-0.5 line-clamp-2">“{doc.reason}”</p>}
      </div>
      <div className="flex gap-1 shrink-0">
        <Button variant="ghost" size="sm" icon={Eye} onClick={() => onView(doc)} loading={viewing === doc.id}>
          View
        </Button>
        {onReplace && (
          <Button variant="ghost" size="sm" icon={ArrowsClockwise} onClick={() => onReplace(doc)}>
            Replace
          </Button>
        )}
      </div>
    </div>
  )
}

function TypeCard({ type, docs, canUpload, onUpload, onView, viewing }) {
  const [showOld, setShowOld] = useState(false)
  const current = docs.filter((d) => d.current)
  const old = docs.filter((d) => !d.current)
  const has = current.length > 0
  return (
    <div className="rounded-xl border border-hairline p-3.5">
      <div className="flex items-center gap-3">
        <div className={cx('size-9 rounded-[10px] grid place-items-center shrink-0', has ? 'bg-mint-soft text-mint' : 'bg-slate-soft text-ink-faint')}>
          <FileText size={16} weight={has ? 'fill' : 'regular'} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold truncate">{type.label}</p>
          <p className={cx('text-[11.5px]', has ? 'text-mint' : 'text-ink-faint')}>
            {has ? (type.multiple ? `${current.length} on file` : 'On file') : 'Nothing uploaded'}
          </p>
        </div>
        {canUpload && (type.multiple || !has) && (
          <Button variant="secondary" size="sm" icon={type.multiple && has ? Plus : UploadSimple} onClick={() => onUpload(type, null)}>
            {type.multiple && has ? 'Add' : 'Upload'}
          </Button>
        )}
      </div>

      {has && (
        <div className="mt-2 pt-1 border-t border-hairline divide-y divide-hairline">
          {current.map((d) => (
            <FileRow key={d.id} doc={d} onView={onView} viewing={viewing} onReplace={canUpload ? (doc) => onUpload(type, doc) : null} />
          ))}
        </div>
      )}

      {old.length > 0 && (
        <div className="mt-1">
          <button
            type="button"
            onClick={() => setShowOld((v) => !v)}
            aria-expanded={showOld}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-ink-faint hover:text-ink cursor-pointer py-1"
          >
            <CaretDown size={11} className={cx('transition-transform', showOld && 'rotate-180')} />
            {old.length} earlier version{old.length > 1 ? 's' : ''}
          </button>
          {showOld && (
            <div className="divide-y divide-hairline">
              {old.map((d) => (
                <FileRow key={d.id} doc={d} old onView={onView} viewing={viewing} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function EmployeeDocuments({ employee, canUpload, needReason }) {
  const toast = useToast()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [target, setTarget] = useState(null)
  const [viewing, setViewing] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      setData(await apiFetch(`/employees/${employee.id}/documents`))
    } catch (ex) {
      setError(ex.message)
    }
  }, [employee.id])

  useEffect(() => {
    load()
  }, [load])

  // Files sit behind the sign-in, so they are fetched and then shown from memory.
  const view = async (doc) => {
    setViewing(doc.id)
    // Opened now, inside the click, so the browser does not treat it as a pop-up.
    const tab = window.open('', '_blank')
    try {
      const blob = await apiBlob(`/employees/${employee.id}/documents/${doc.id}/file`)
      const url = URL.createObjectURL(blob)
      if (tab) tab.location.href = url
      else window.location.assign(url)
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (ex) {
      tab?.close()
      toast.error(ex.message)
    } finally {
      setViewing(null)
    }
  }

  if (error) {
    return (
      <SectionCard title="Documents" className="lg:col-span-3">
        <Banner tone="rose" action={<Button variant="ghost" size="sm" onClick={load}>Try again</Button>}>
          Could not load the documents. {error}
        </Banner>
      </SectionCard>
    )
  }
  if (!data) {
    return (
      <SectionCard title="Documents" className="lg:col-span-3">
        <SkeletonRows rows={4} />
      </SectionCard>
    )
  }

  const byType = (id) => data.documents.filter((d) => d.type === id)
  const onFile = data.types.filter((t) => byType(t.id).some((d) => d.current)).length

  return (
    <SectionCard
      title="Documents"
      className="lg:col-span-3"
      action={<span className="text-[12px] text-ink-faint">{onFile} of {data.types.length} kinds on file</span>}
    >
      <p className="text-[12px] text-ink-faint -mt-1 mb-3 flex items-center gap-1.5">
        <ShieldCheck size={13} className="shrink-0" />
        {canUpload ? 'Every upload and every time a file is opened is recorded.' : 'Every time a file is opened is recorded.'}
      </p>
      <div className="lg:columns-2 gap-2.5 [&>*]:break-inside-avoid [&>*]:mb-2.5">
        {data.types.map((t) => (
          <TypeCard
            key={t.id}
            type={t}
            docs={byType(t.id)}
            canUpload={canUpload}
            onUpload={(type, replaces) => setTarget({ type, replaces })}
            onView={view}
            viewing={viewing}
          />
        ))}
      </div>

      {target && (
        <UploadDialog
          target={target}
          employee={employee}
          needReason={needReason}
          maxBytes={data.maxBytes}
          onClose={() => setTarget(null)}
          onDone={(documents) => {
            setData((d) => ({ ...d, documents }))
            setTarget(null)
          }}
        />
      )}
    </SectionCard>
  )
}
