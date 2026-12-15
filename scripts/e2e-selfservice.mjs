// End-to-end check of Employee self-service: editing personal details on your
// own record and your team's (with a reason), documents, and the audit trail.
//   node scripts/e2e-selfservice.mjs [baseUrl]   (default http://localhost:8080/api)
// Needs a DEV stack with the seeded accounts, the demo roster and migration 13.
// It builds a three-level reporting line out of the first three Noble
// employees and gives the top two an Employee account. Refuses the prod port.
const BASE = process.argv[2] || 'http://localhost:8080/api'
if (/:8090\b/.test(BASE) || /stellarinfomatica/.test(BASE)) throw new Error('Refusing to run against production')
const SEED_PW = 'Apex@1234'
const pw = (n) => `Tst-${n}-${Math.random().toString(36).slice(2, 10)}`

let failures = 0
const check = (label, cond, extra = '') => {
  if (!cond) failures++
  console.log(`${cond ? '  ok  ' : '  FAIL'} ${label}${cond ? '' : ' ' + extra}`)
}
async function call(token, method, path, body, entity) {
  const form = body instanceof FormData
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(form ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(entity ? { 'X-Entity': entity } : {}),
    },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  })
  const type = res.headers.get('content-type') || ''
  if (!type.includes('json')) return { status: res.status, type, bytes: new Uint8Array(await res.arrayBuffer()) }
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}
const login = (email, password) => call(null, 'POST', '/auth/login', { email, password })
const st = (r) => `${r.status} ${JSON.stringify(r.data)}`

// Smallest valid files of each kind.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')
const upload = (fields, bytes, name, mime) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.append(k, v)
  if (bytes) f.append('file', new Blob([bytes], { type: mime }), name)
  return f
}

const admin = (await login('hr@noblediagnostics.in', SEED_PW)).data.token
const ares = (await login('hr@areshealthcare.in', SEED_PW)).data.token
const sup = (await login('admin@stellarapex.local', SEED_PW)).data.token
const N = (m, p, b) => call(admin, m, p, b)

// top -> mid -> low, and one person outside the line.
const roster = (await N('GET', '/employees')).data.filter((e) => e.status !== 'exited')
const [top, mid, out, low] = roster
if (!low) throw new Error('Need four active Noble employees on the dev stack')
for (const e of [top, mid, out, low]) await N('PUT', `/employees/${e.id}`, { reportsTo: null })
await N('PUT', `/employees/${mid.id}`, { reportsTo: top.id })
await N('PUT', `/employees/${low.id}`, { reportsTo: mid.id })

const account = async (e, n) => {
  const p = pw(n)
  let r = await N('GET', `/employees/${e.id}/account`)
  if (r.data.account) await N('DELETE', `/employees/${e.id}/account`)
  r = await N('POST', `/employees/${e.id}/account`, { password: p })
  if (r.status !== 201) throw new Error('Could not make an account: ' + st(r))
  r = await login(e.code, p)
  return r.data.token
}
const T = await account(top, 1)
const M = await account(mid, 2)
const L = await account(low, 3)
const as = (t) => (m, p, b) => call(t, m, p, b)
const [Top, Mid, Low] = [as(T), as(M), as(L)]
const why = 'Corrected after checking with the employee'

console.log('Who an Employee account can see')
let r = await Top('GET', '/me')
check('/me says self-service is on', r.data.user.selfService === true, st(r))
r = await Top('GET', '/employees')
check('the top of the line sees itself and everyone below', r.status === 200 && r.data.map((e) => e.id).sort().join() === [top.id, mid.id, low.id].sort().join(), st(r))
r = await Mid('GET', '/employees')
check('the middle sees itself and its report, not its manager', r.data.map((e) => e.id).sort().join() === [mid.id, low.id].sort().join(), st(r))
r = await Low('GET', '/employees')
check('someone with no reports sees only themselves', r.data.length === 1 && r.data[0].id === low.id, st(r))
check('a report two levels down opens', (await Top('GET', `/employees/${low.id}`)).status === 200)
check('your manager reads as missing', (await Mid('GET', `/employees/${top.id}`)).status === 404)
check('someone outside your line reads as missing', (await Top('GET', `/employees/${out.id}`)).status === 404)

console.log('Editing')
r = await Low('PUT', `/employees/${low.id}`, { mobile: '9812345670' })
check('an edit without a reason is refused', r.status === 422 && /reason/i.test(r.data.error), st(r))
r = await Low('PUT', `/employees/${low.id}`, { mobile: '9812345670', reason: 'ok' })
check('a two-letter reason is refused', r.status === 422, st(r))
r = await Low('PUT', `/employees/${low.id}`, { mobile: '9812345670', reason: 'New phone number since last month' })
check('own mobile changes with a reason', r.status === 200 && r.data.mobile === '9812345670', st(r))
r = await Low('PUT', `/employees/${low.id}`, { mobile: '9812345670', reason: why })
check('saving the same value again is refused as no change', r.status === 422, st(r))
for (const [field, value] of [['designation', 'Director'], ['department', 'Finance'], ['branch', 'X'], ['status', 'active'], ['joiningDate', '2020-01-01'], ['reportsTo', top.id], ['email', 'boss@example.com'], ['code', 'NBL1'], ['photo', 'x.png']]) {
  r = await Low('PUT', `/employees/${low.id}`, { [field]: value, reason: why })
  check(`cannot change ${field}`, r.status === 422 && /cannot change/i.test(r.data.error), st(r))
}
r = await Low('PUT', `/employees/${low.id}`, { mobile: '9812345671', designation: 'Director', reason: why })
check('one forbidden field refuses the whole edit', r.status === 422 && (await N('GET', `/employees/${low.id}`)).data.mobile === '9812345670', st(r))
for (const [body, label] of [[{ pan: 'BAD' }, 'PAN'], [{ aadhaar: '123' }, 'Aadhaar'], [{ bank: { ifsc: 'NOPE' } }, 'IFSC'], [{ personalEmail: 'nope' }, 'email'], [{ address: { pincode: '12' } }, 'pincode'], [{ dob: '12/01/1990' }, 'date of birth'], [{ name: '' }, 'empty name']]) {
  r = await Low('PUT', `/employees/${low.id}`, { ...body, reason: why })
  check(`a bad ${label} is refused`, r.status === 422, st(r))
}
r = await Top('PUT', `/employees/${low.id}`, { pan: 'ABCPK1234F', bank: { accountNumber: '123456789012', ifsc: 'sbin0001234', bankName: 'State Bank of India' }, address: { city: 'Rohtak' }, reason: 'Collected from the employee at joining' })
check('a manager two levels up edits a report', r.status === 200 && r.data.bank.ifsc === 'SBIN0001234' && r.data.address.city === 'Rohtak', st(r))
check('the PAN and account come back masked', !/ABCPK1234F/.test(JSON.stringify(r.data)) && !/123456789012/.test(JSON.stringify(r.data)), st(r))
r = await Top('POST', `/employees/${low.id}/reveal`, { field: 'pan' })
check('a manager can reveal a report’s PAN', r.status === 200 && r.data.value === 'ABCPK1234F', st(r))
r = await N('GET', `/employees/${low.id}`)
check('the rest of the record is untouched', r.data.mobile === '9812345670' && r.data.reportsTo === mid.id && r.data.designation === low.designation, st(r))
check('cannot edit your manager', (await Mid('PUT', `/employees/${top.id}`, { mobile: '9000000001', reason: why })).status === 403)
check('cannot edit someone outside your line', (await Top('PUT', `/employees/${out.id}`, { mobile: '9000000001', reason: why })).status === 403)
check('cannot reveal outside your line', (await Top('POST', `/employees/${out.id}/reveal`, { field: 'pan' })).status === 403)
for (const p of [`/employees/${low.id}/salary`, `/employees/${low.id}/account`, '/salary-structures', '/payroll/runs', '/audit', '/onboarding']) {
  check(`still no way into ${p}`, (await Top('GET', p)).status === 403)
}
check('cannot add or remove people', (await Top('POST', '/employees', { name: 'X' })).status === 403 && (await Top('DELETE', `/employees/${low.id}`)).status === 403)
r = await N('PUT', `/employees/${low.id}`, { maritalStatus: 'Married' })
check('HR still edits without a reason', r.status === 200 && r.data.maritalStatus === 'Married', st(r))

console.log('Documents')
const docs = (e) => `/employees/${e.id}/documents`
r = await Low('GET', docs(low))
check('the list opens with the document kinds', r.status === 200 && r.data.types.some((t) => t.id === 'salary_slip') && Array.isArray(r.data.documents), st(r))
r = await Low('POST', docs(low), upload({ type: 'pan' }, PNG, 'pan.png', 'image/png'))
check('an upload without a reason is refused', r.status === 422 && /reason/i.test(r.data.error), st(r))
r = await Low('POST', docs(low), upload({ type: 'passport', reason: why }, PNG, 'p.png', 'image/png'))
check('an unknown kind is refused', r.status === 422, st(r))
r = await Low('POST', docs(low), upload({ type: 'pan', reason: why }))
check('an upload with no file is refused', r.status === 422, st(r))
r = await Low('POST', docs(low), upload({ type: 'pan', reason: why }, new TextEncoder().encode('<?php echo 1;'), 'pan.pdf', 'application/pdf'))
check('a script dressed as a PDF is refused', r.status === 422, st(r))
r = await Low('POST', docs(low), upload({ type: 'pan', reason: why }, new Uint8Array(5 * 1024 * 1024 + 10).fill(1), 'big.pdf', 'application/pdf'))
check('a file over 5 MB is refused', r.status === 422, st(r))
r = await Low('POST', docs(low), upload({ type: 'pan', reason: 'First copy of my PAN card' }, PNG, '../../pan card.png', 'image/png'))
check('a PAN card image uploads', r.status === 201 && r.data.documents.length === 1 && r.data.documents[0].current && r.data.documents[0].name === 'pan card.png', st(r))
const first = r.data.documents[0]
r = await Low('POST', docs(low), upload({ type: 'pan', reason: 'Clearer scan of the same card' }, PDF, 'pan.pdf', 'application/pdf'))
const cur = r.data.documents.filter((d) => d.current)
check('a second PAN upload replaces the first and keeps it', r.status === 201 && r.data.documents.length === 2 && cur.length === 1 && cur[0].mime === 'application/pdf', st(r))
r = await Top('POST', docs(low), upload({ type: 'edu', title: 'B.Sc. degree', reason: 'Uploaded on behalf of the employee' }, PDF, 'degree.pdf', 'application/pdf'))
check('a manager uploads a certificate for a report', r.status === 201, st(r))
r = await Top('POST', docs(low), upload({ type: 'edu', title: 'Class XII marksheet', reason: 'Uploaded on behalf of the employee' }, PDF, 'xii.pdf', 'application/pdf'))
check('a second certificate sits beside the first', r.status === 201 && r.data.documents.filter((d) => d.type === 'edu' && d.current).length === 2, st(r))
const degree = r.data.documents.find((d) => d.title === 'B.Sc. degree')
r = await Low('POST', docs(low), upload({ type: 'edu', title: 'B.Sc. degree', replaces: degree.id, reason: 'Corrected copy' }, PDF, 'degree2.pdf', 'application/pdf'))
check('one certificate can be replaced on its own', r.status === 201 && r.data.documents.filter((d) => d.type === 'edu' && d.current).length === 2 && !r.data.documents.find((d) => d.id === degree.id).current, st(r))
r = await Low('GET', `${docs(low)}/${first.id}/file`)
check('the file comes back as uploaded', r.status === 200 && r.type === 'image/png' && r.bytes.length === PNG.length, `${r.status} ${r.type}`)
check('a manager opens a report’s file', (await Top('GET', `${docs(low)}/${first.id}/file`)).status === 200)
check('a document id under the wrong person reads as missing', (await Top('GET', `${docs(mid)}/${first.id}/file`)).status === 404)
check('cannot list your manager’s documents', (await Mid('GET', docs(top))).status === 403)
check('cannot upload to someone outside your line', (await Top('POST', docs(out), upload({ type: 'pan', reason: why }, PNG, 'p.png', 'image/png'))).status === 403)
check('another entity sees no such person', (await call(ares, 'GET', docs(low))).status === 404)
r = await N('POST', docs(out), upload({ type: 'photo' }, PNG, 'me.png', 'image/png'))
check('HR uploads without a reason', r.status === 201, st(r))

console.log('Audit trail')
check('an Employee cannot read it', (await Top('GET', '/audit')).status === 403)
check('an entity Admin cannot read it', (await N('GET', '/audit')).status === 403)
check('it needs a sign-in', (await call(null, 'GET', '/audit')).status === 401)
r = await call(sup, 'GET', `/audit?per=200&q=${encodeURIComponent(low.code)}`)
check('the Super Admin reads it', r.status === 200 && r.data.total > 0 && r.data.rows.length > 0, st(r).slice(0, 200))
const rows = r.data.rows
const text = JSON.stringify(rows)
const upd = rows.find((x) => x.action === 'update' && x.detail?.by === 'manager')
check('a manager’s edit shows who, whom, why and what', !!upd && upd.actor?.name === top.name && upd.employee?.code === low.code && upd.detail.reason === 'Collected from the employee at joining' && upd.detail.changes['address.city']?.[1] === 'Rohtak', JSON.stringify(upd))
check('a self edit shows before and after', rows.some((x) => x.action === 'update' && x.detail?.by === 'self' && x.detail.changes?.mobile?.[1] === '9812345670'))
check('PAN and account numbers never appear', !text.includes('ABCPK1234F') && !text.includes('123456789012') && upd.detail.changes.pan?.[1] === '(hidden)', JSON.stringify(upd))
for (const a of ['document_upload', 'document_replace', 'document_view', 'reveal_pan', 'profile_view']) {
  check(`${a} is recorded`, rows.some((x) => x.action === a), a)
}
check('an upload carries its reason', rows.some((x) => x.action === 'document_upload' && x.detail?.reason === 'First copy of my PAN card'))
r = await call(sup, 'GET', '/audit?action=document_replace&per=10')
check('filtering by action works', r.status === 200 && r.data.rows.length > 0 && r.data.rows.every((x) => x.action === 'document_replace') && r.data.actions.includes('update'), st(r).slice(0, 200))
r = await call(sup, 'GET', '/audit?per=10&page=2')
check('paging works', r.status === 200 && r.data.page === 2 && r.data.rows.length <= 10, st(r).slice(0, 120))

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
