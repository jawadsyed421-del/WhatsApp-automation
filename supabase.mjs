const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY } = process.env
const configured = [SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY].filter(Boolean).length
if (configured && configured !== 3) throw new Error('Set all three Supabase connection variables.')
const base = configured ? new URL(SUPABASE_URL) : null
if (base && (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash)) {
  throw new Error('SUPABASE_URL must be the HTTPS project origin.')
}

function serviceError(status, message) {
  return Object.assign(new Error(message), { status })
}

async function call(path, { method = 'GET', body, prefer, auth = false } = {}) {
  const key = auth ? SUPABASE_PUBLISHABLE_KEY : SUPABASE_SECRET_KEY
  const headers = { apikey: key, 'Content-Type': 'application/json' }
  if (!auth && key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key
  if (prefer) headers.Prefer = prefer
  let response
  try {
    response = await fetch(new URL(path, base), {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw serviceError(503, 'Supabase is temporarily unavailable.')
  }
  return { response, data: await response.json().catch(() => null) }
}

async function query(table, params = {}, options = {}) {
  const { response, data } = await call('/rest/v1/' + table + '?' + new URLSearchParams(params), options)
  if (!response.ok) {
    if (data?.code === 'PGRST205' || data?.code === 'PGRST202') throw serviceError(503, 'The Replyloom Supabase migration has not been applied. Run it in the project SQL Editor.')
    if (data?.code === '23505') throw serviceError(409, 'That phone number is already connected to another workspace.')
    throw serviceError(503, 'Supabase storage is unavailable. Check the project setup.')
  }
  return data
}

const eq = value => 'eq.' + value
const first = async request => (await request)?.[0] ?? null
const filter = (column, value) => ({ [column]: eq(value), limit: 1 })
const put = (table, params, body) => query(table, params, { method: 'PATCH', body })
const remove = (table, params) => query(table, params, { method: 'DELETE' })
const insert = (table, body, onConflict, resolution = 'ignore') =>
  query(table, onConflict ? { on_conflict: onConflict } : {}, {
    method: 'POST', body, prefer: onConflict ? 'resolution=' + resolution + '-duplicates,return=representation' : 'return=minimal',
  })

async function authenticate(email, password, signup, profile) {
  if (signup) {
    const { response, data } = await call('/auth/v1/settings', { auth: true })
    if (!response.ok) throw serviceError(503, 'Supabase sign-up settings could not be checked. Try again shortly.')
    if (data?.mailer_autoconfirm !== true) {
      throw serviceError(503, 'Instant sign-up is unavailable. The project owner needs to turn off Confirm email in Supabase.')
    }
    await query('replyloom_accounts', { select: 'id', limit: 0 })
  }
  const route = signup ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password'
  const body = signup ? { email, password, data: profile } : { email, password }
  const { response, data } = await call(route, { method: 'POST', body, auth: true })
  if (!response.ok) {
    if (response.status === 429) throw serviceError(429, 'Too many attempts. Please try again shortly.')
    if (response.status >= 500) throw serviceError(503, 'Supabase sign-in is temporarily unavailable.')
    if (data?.error_code === 'email_not_confirmed') throw serviceError(401, 'Confirm your email first, then sign in.')
    if (signup) {
      if (data?.error_code === 'user_already_exists' || data?.error_code === 'email_exists') {
        throw serviceError(409, 'That email already has an account. Sign in to continue.')
      }
      throw serviceError(400, 'Could not create your account. Check the email and password and try again.')
    }
    throw serviceError(401, 'That email and password did not match.')
  }
  if (signup && !data?.access_token) throw serviceError(503, 'Supabase did not start a session. Check that Confirm email is off.')
  const user = data?.user
  if (!user?.id || !user.email) throw serviceError(503, 'Supabase did not return a valid account.')
  const name = typeof user.user_metadata?.business === 'string' ? user.user_metadata.business.slice(0, 80) : ''
  const phone = user.user_metadata?.businessPhone
  await insert('replyloom_accounts', {
    id: user.id, email: user.email.toLowerCase(),
    profile: {
      business: name || profile.business || 'My business',
      businessPhone: typeof phone === 'string' && /^\+?\d{7,15}$/.test(phone) ? phone : profile.businessPhone,
    },
  }, 'id')
  return supabase.account('id', user.id)
}

export const supabase = !base ? null : {
  authenticate,
  account: (key, value) => first(query('replyloom_accounts', filter(key, value))),
  async sessionAccount(token) {
    const session = await first(query('replyloom_sessions', { ...filter('token', token), expires: 'gt.' + new Date().toISOString() }))
    if (!session) return null
    const account = await this.account('id', session.account)
    if (account && Date.now() - Date.parse(account.last_seen) >= 15 * 60 * 1000) await this.recordActivity(account.id)
    return account
  },
  recordActivity: account => put('replyloom_accounts', { id: eq(account) }, { last_seen: new Date().toISOString() }),
  async createSession(token, account, expires) {
    await remove('replyloom_sessions', { account: eq(account), expires: 'lte.' + new Date().toISOString() })
    await insert('replyloom_sessions', { token, account, expires: new Date(expires).toISOString() })
    await this.recordActivity(account)
  },
  removeSession: token => remove('replyloom_sessions', { token: eq(token) }),
  saveProfile: (account, profile) => put('replyloom_accounts', { id: eq(account) }, { profile }),
  saveCatalog: (account, catalog) => put('replyloom_accounts', { id: eq(account) }, { catalog }),
  connection: (key, value, select = '*') => first(query('replyloom_connections', { ...filter(key, value), select })),
  saveConnection: body => insert('replyloom_connections', body, 'account', 'merge'),
  removeConnection: account => remove('replyloom_connections', { account: eq(account) }),
  async claimDelivery(phone, message) {
    return Boolean((await insert('replyloom_deliveries', { phone, message, state: 'pending' }, 'phone,message')).length)
  },
  recordDelivery: (phone, message, state) => put('replyloom_deliveries', { phone: eq(phone), message: eq(message) }, { state }),
  async isAdmin(account) {
    return Boolean(await first(query('replyloom_admins', filter('account', account))))
  },
  usage: () => query('rpc/replyloom_usage', {}, { method: 'POST', body: {} }),
}
