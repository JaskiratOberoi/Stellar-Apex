// End-to-end check of portal accounts made from an employee's profile.
//   node scripts/e2e-accounts.mjs [baseUrl]     (default http://localhost:8080/api)
// Needs a DEV stack with the seeded accounts and demo roster, ideally a fresh
// one: it makes accounts for the first three Noble employees and marks one of
// them as exited. Refuses to run against the prod port.
const BASE = process.argv[2] || 'http://localhost:8080/api'
if (/:8090\b/.test(BASE)) throw new Error('Refusing to run against the production stack')
const SEED_PW = 'Apex@1234'
const pw = (n) => `Tst-${n}-${Math.random().toString(36).slice(2, 10)}`

let failures = 0
const check = (label, cond, extra = '') => {
  if (!cond) failures++
  console.log(`${cond ? '  ok  ' : '  FAIL'} ${label}${cond ? '' : ' ' + extra}`)
}
async function call(token, method, path, body, entity) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(entity ? { 'X-Entity': entity } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}
const login = (email, password) => call(null, 'POST', '/auth/login', { email, password })
const st = (r) => `${r.status} ${JSON.stringify(r.data)}`

const admin = (await login('hr@noblediagnostics.in', SEED_PW)).data.token
const ares = (await login('hr@areshealthcare.in', SEED_PW)).data.token
const sup = (await login('admin@stellarapex.local', SEED_PW)).data.token
const N = (m, p, b) => call(admin, m, p, b)

const emps = (await N('GET', '/employees')).data.filter((e) => e.status !== 'exited')
const [e1, e2, e3] = emps
const acc = (e) => `/employees/${e.id}/account`

console.log('Reading')
let r = await N('GET', acc(e1))
check('no account to start with', r.status === 200 && r.data.account === null, st(r))
check('an Admin may hand out HR and Viewer only', JSON.stringify(r.data.roles) === '["entity_hr","viewer"]', st(r))
check('the admin is not offered their own login to attach', r.data.unlinked.length === 0, st(r))
r = await call(ares, 'GET', acc(e1))
check('another entity sees nothing', r.status === 404, st(r))
r = await call(sup, 'GET', acc(e1))
check('super admin must pick an entity', r.status === 400, st(r))

console.log('Creating')
const p1 = pw(1)
r = await N('POST', acc(e1), { role: 'entity_admin', password: p1 })
check('an Admin cannot make another Admin', r.status === 403, st(r))
r = await N('POST', acc(e1), { role: 'super_admin', password: p1 })
check('nobody makes a Super Admin here', r.status === 403, st(r))
r = await call(sup, 'POST', acc(e1), { role: 'super_admin', password: p1 }, 'noble')
check('not even a Super Admin', r.status === 403, st(r))
r = await N('POST', acc(e1), { role: 'viewer', password: 'short' })
check('short password refused', r.status === 422, st(r))
r = await N('POST', acc(e1), { role: 'viewer', password: e1.code })
check('password equal to the employee code refused', r.status === 422, st(r))
r = await N('POST', acc(e1), { role: 'viewer', password: p1, email: 'not-an-email' })
check('bad email refused', r.status === 422, st(r))
r = await N('POST', acc(e1), { role: 'viewer', password: p1, email: 'HR@noblediagnostics.in' })
check('email of another account refused', r.status === 409, st(r))
r = await N('POST', acc(e1), { role: 'viewer', password: p1 })
check('viewer account made without an email', r.status === 201 && r.data.account.role === 'viewer' && r.data.account.email === null, st(r))
check('it shows who made it', r.data.account.createdBy === 'Noble HR' && r.data.account.manageable === true, st(r))
r = await N('POST', acc(e1), { role: 'viewer', password: p1 })
check('a second account for the same employee refused', r.status === 409, st(r))

console.log('Signing in')
r = await login(e1.code.toLowerCase(), p1)
check('signs in with the employee code', r.status === 200 && r.data.user.role === 'viewer' && r.data.user.employeeId === e1.id, st(r))
let t1 = r.data.token
r = await call(t1, 'GET', '/me')
check('/me carries the employee', r.data.user.employeeId === e1.id && r.data.user.name === e1.name, st(r))
r = await call(t1, 'GET', acc(e2))
check('a viewer cannot look at accounts', r.status === 403, st(r))
r = await call(t1, 'POST', acc(e2), { role: 'viewer', password: pw(9) })
check('a viewer cannot make accounts', r.status === 403, st(r))
r = await login(e1.code, 'wrong-password')
check('wrong password refused', r.status === 401, st(r))

console.log('Managing')
r = await N('PUT', acc(e1), { role: 'entity_admin' })
check('an Admin cannot promote to Admin', r.status === 403, st(r))
r = await N('PUT', acc(e1), { role: 'entity_hr', email: 'E1.Test@example.test' })
check('role and email changed', r.status === 200 && r.data.account.role === 'entity_hr' && r.data.account.email === 'e1.test@example.test', st(r))
r = await call(t1, 'GET', '/me')
check('the open session picks up the new role', r.status === 200 && r.data.user.role === 'entity_hr', st(r))
r = await login('e1.test@example.test', p1)
check('signs in with the email too', r.status === 200, st(r))
const p1b = pw(2)
r = await N('PUT', acc(e1), { password: p1b })
check('password reset', r.status === 200, st(r))
r = await call(t1, 'GET', '/me')
check('a reset ends the open session', r.status === 401, st(r))
r = await login(e1.code, p1)
check('old password no longer works', r.status === 401, st(r))
r = await login(e1.code, p1b)
check('new password works', r.status === 200, st(r))
t1 = r.data.token
check('last sign-in is recorded', !!(await N('GET', acc(e1))).data.account.lastLoginAt)
r = await N('PUT', acc(e1), { isActive: false })
check('switched off', r.status === 200 && r.data.account.isActive === false, st(r))
check('switched off: session ends', (await call(t1, 'GET', '/me')).status === 401)
check('switched off: cannot sign in', (await login(e1.code, p1b)).status === 401)
r = await N('PUT', acc(e1), { isActive: true })
check('switched back on', r.data.account.isActive === true && (await login(e1.code, p1b)).status === 200, st(r))

console.log('Own password')
t1 = (await login(e1.code, p1b)).data.token
const p1c = pw(3)
r = await call(t1, 'POST', '/me/password', { current: 'nope', password: p1c })
check('wrong current password refused', r.status === 422, st(r))
r = await call(t1, 'POST', '/me/password', { current: p1b, password: p1b })
check('same password refused', r.status === 422, st(r))
r = await call(t1, 'POST', '/me/password', { current: p1b, password: p1c })
check('own password changed', r.status === 200 && !!r.data.token, st(r))
check('the old session ends', (await call(t1, 'GET', '/me')).status === 401)
check('the returned session carries on', (await call(r.data.token, 'GET', '/me')).status === 200)
check('signs in with the new one', (await login(e1.code, p1c)).status === 200)

console.log('Wrong-password limit')
for (let i = 0; i < 8; i++) await login(e1.code, 'wrong-' + i)
r = await login(e1.code, p1c)
check('locked after 8 wrong passwords', r.status === 429, st(r))
const p1d = pw(4)
await N('PUT', acc(e1), { password: p1d })
r = await login(e1.code, p1d)
check('an admin reset lifts the lock', r.status === 200, st(r))

console.log('Super admin, and your own account')
const p2 = pw(5)
r = await call(sup, 'POST', acc(e2), { role: 'entity_admin', password: p2, email: 'e2.test@example.test' }, 'noble')
check('super admin makes an Admin', r.status === 201 && r.data.account.role === 'entity_admin', st(r))
r = await N('GET', acc(e2))
check('an Admin sees it but cannot manage it', r.status === 200 && r.data.account.manageable === false, st(r))
r = await N('PUT', acc(e2), { isActive: false })
check('an Admin cannot switch off another Admin', r.status === 403, st(r))
r = await N('PUT', acc(e2), { password: pw(6) })
check('an Admin cannot reset another Admin', r.status === 403, st(r))
r = await call(sup, 'GET', acc(e3), null, 'noble')
const own = r.data.unlinked.find((u) => u.email === 'hr@noblediagnostics.in')
check('the hand-made Noble login is offered for attaching', !!own, st(r))
r = await call(ares, 'POST', `/employees/${e3.id}/account`, { linkUserId: own.id })
check('another entity cannot attach it', r.status === 404, st(r))
r = await call(sup, 'POST', acc(e3), { linkUserId: own.id }, 'noble')
check('attached to its employee', r.status === 201 && r.data.account.id === own.id, st(r))
r = await N('GET', acc(e3))
check('your own account is marked as yours', r.data.account.isSelf === true && r.data.account.manageable === false, st(r))
r = await N('PUT', acc(e3), { role: 'viewer' })
check('you cannot change your own account', r.status === 403, st(r))
check('still signed in after being attached', (await N('GET', '/me')).data.user.employeeId === e3.id)

console.log('When the employee leaves')
r = await N('DELETE', `/employees/${e1.id}`)
check('employee marked as exited', r.status < 300, st(r))
check('their sign-in stops', (await login(e1.code, p1d)).status === 401)
r = await N('PUT', acc(e1), { isActive: false })
r = await N('PUT', acc(e1), { isActive: true })
check('the account cannot be switched back on', r.status === 422, st(r))

console.log(failures ? `\n${failures} FAILED` : '\nall passed')
process.exit(failures ? 1 : 0)
