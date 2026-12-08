import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { catalogReply, parseCatalog } from './catalog.mjs'

import { supabase } from './supabase.mjs'

const db = supabase || process.env.VERCEL ? null : new DatabaseSync(process.env.REPLYLOOM_DB || fileURLToPath(new URL('replyloom.sqlite', import.meta.url)))
db?.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY, email TEXT UNIQUE, password TEXT,
    profile TEXT NOT NULL DEFAULT '{}', catalog TEXT NOT NULL DEFAULT '[]');
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account INTEGER REFERENCES accounts(id), expires INTEGER);
  CREATE TABLE IF NOT EXISTS whatsapp_connections (
    account INTEGER PRIMARY KEY REFERENCES accounts(id), phone TEXT NOT NULL UNIQUE,
    display_phone TEXT NOT NULL, verified_name TEXT NOT NULL, secret TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS deliveries (phone TEXT, message TEXT, state TEXT, PRIMARY KEY (phone, message));
`)

const routes = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
])
const port = Number(process.env.PORT || 3000)
const derive = promisify(scrypt)
const hash = value => createHash('sha256').update(value).digest('hex')
const lifetime = 7 * 24 * 60 * 60
const connections = JSON.parse(process.env.WHATSAPP_CONNECTIONS || '{}')
const graphVersion = process.env.WHATSAPP_GRAPH_VERSION || 'v27.0'
const keyFile = new URL('replyloom-whatsapp.key', import.meta.url)

async function connectionKey() {
  const configured = process.env.REPLYLOOM_WHATSAPP_KEY
  if (configured) {
    if (!/^[a-f0-9]{64}$/i.test(configured)) fail(503, 'WhatsApp credential storage is misconfigured.')
    return Buffer.from(configured, 'hex')
  }
  if (process.env.VERCEL) fail(503, 'Set the WhatsApp encryption key in the deployment environment.')
  try {
    return await readFile(keyFile)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  try {
    await writeFile(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return readFile(keyFile)
}

async function sealToken(token, accountId, phone) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', await connectionKey(), iv)
  cipher.setAAD(Buffer.from(accountId + ':' + phone))
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64')).join('.')
}

async function openToken(connection) {
  const [iv, tag, encrypted] = connection.secret.split('.').map(part => Buffer.from(part, 'base64'))
  const decipher = createDecipheriv('aes-256-gcm', await connectionKey(), iv)
  decipher.setAAD(Buffer.from(connection.account + ':' + connection.phone))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}

function whatsappSignupConfig() {
  const appId = process.env.WHATSAPP_APP_ID
  const configId = process.env.WHATSAPP_SIGNUP_CONFIG_ID
  if (!/^\d+$/.test(appId || '') || !/^\d+$/.test(configId || '') || !/^v\d+\.\d+$/.test(graphVersion) ||
      !process.env.WHATSAPP_APP_SECRET || !process.env.WHATSAPP_VERIFY_TOKEN ||
      (process.env.VERCEL && !/^[a-f0-9]{64}$/i.test(process.env.REPLYLOOM_WHATSAPP_KEY || ''))) return null
  return { appId, configId, graphVersion }
}

async function metaRequest(path, { query, token, method = 'GET', body, errorMessage } = {}) {
  const url = new URL('https://graph.facebook.com/' + graphVersion + '/' + path)
  url.search = new URLSearchParams(query).toString()
  const headers = {}
  if (token) {
    headers.Authorization = 'Bearer ' + token
    url.searchParams.set('appsecret_proof', createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(token).digest('hex'))
  }
  if (body) headers['Content-Type'] = 'application/json'
  let response
  try {
    response = await fetch(url, { method, headers, body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000) })
  } catch {
    fail(502, 'Could not reach Meta. Try connecting again.')
  }
  const data = await response.json().catch(() => null)
  if (response.status >= 500 || response.status === 429) fail(502, 'Meta is temporarily unavailable. Try connecting again.')
  if (!response.ok || !data || data.error) fail(400, errorMessage || 'Meta could not complete the connection.')
  return data
}

async function connectWhatsApp(request, response, account) {
  const config = whatsappSignupConfig()
  if (!config) fail(503, 'WhatsApp onboarding is awaiting platform setup.')
  const body = await readJson(request)
  const { code, waba, phone } = body || {}
  const isId = value => typeof value === 'string' && /^\d{5,30}$/.test(value)
  if (typeof code !== 'string' || !/^[\w.-]{10,4096}$/.test(code) || !isId(waba) || !isId(phone)) {
    fail(400, 'Meta did not return a complete connection. Select your number and finish setup in Meta.')
  }

  const existing = supabase ? await supabase.connection('phone', phone) :
    db.prepare('SELECT account FROM whatsapp_connections WHERE phone = ?').get(phone)
  if ((existing && existing.account !== account.id) ||
    (Object.hasOwn(connections, phone) && connections[phone].email !== account.email)) {
    fail(409, 'That number is already connected to another workspace.')
  }

  const exchange = await metaRequest('oauth/access_token', {
    query: { client_id: config.appId, client_secret: process.env.WHATSAPP_APP_SECRET, code },
    errorMessage: 'Meta did not accept this authorization. Open Connect with Meta and try again.',
  })
  const token = exchange.access_token
  if (typeof token !== 'string' || !token) fail(400, 'Meta did not grant Replyloom access.')

  let cursor
  let matched = false
  for (let page = 0; page < 10; page += 1) {
    const numbers = await metaRequest(waba + '/phone_numbers', {
      query: { fields: 'id', limit: '100', ...(cursor ? { after: cursor } : {}) }, token,
      errorMessage: 'Meta did not grant access to the selected WhatsApp account.',
    })
    matched = Array.isArray(numbers.data) && numbers.data.some(number => number.id === phone)
    cursor = numbers.paging?.next && numbers.paging.cursors?.after
    if (matched || !cursor) break
  }
  if (!matched) fail(400, 'Meta could not verify that the selected number belongs to this WhatsApp account.')

  const details = await metaRequest(phone, {
    query: { fields: 'id,display_phone_number,verified_name,status,is_on_biz_app' }, token,
  })
  if (details.id !== phone || typeof details.display_phone_number !== 'string') fail(400, 'Meta did not return the selected business number.')
  if (details.is_on_biz_app === true) {
    fail(400, 'This connection does not yet support numbers shared with the WhatsApp Business mobile app.')
  }

  const encrypted = await sealToken(token, account.id, phone)
  const subscription = await metaRequest(waba + '/subscribed_apps', {
    method: 'POST', token, errorMessage: 'Meta could not subscribe Replyloom to messages for this account.',
  })
  if (subscription.success !== true) fail(400, 'Meta did not confirm the message subscription.')
  if (details.status !== 'CONNECTED') {
    const digest = createHmac('sha256', await connectionKey()).update('whatsapp-registration:' + phone).digest()
    const pin = String(digest.readUInt32BE() % 1_000_000).padStart(6, '0')
    const registration = await metaRequest(phone + '/register', {
      method: 'POST', token, body: { messaging_product: 'whatsapp', pin },
      errorMessage: 'Meta could not register this number. Check its status in WhatsApp Manager and try again.',
    })
    if (registration.success !== true) fail(400, 'Meta did not confirm phone number registration.')
  }

  const displayPhone = details.display_phone_number
  const name = details.verified_name || ''
  if (supabase) {
    await supabase.saveConnection({ account: account.id, phone, display_phone: displayPhone, verified_name: name, secret: encrypted })
  } else {
    const saved = db.prepare(`
      INSERT OR IGNORE INTO whatsapp_connections (account, phone, display_phone, verified_name, secret) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(account) DO UPDATE SET phone=excluded.phone, display_phone=excluded.display_phone,
        verified_name=excluded.verified_name, secret=excluded.secret
      WHERE NOT EXISTS (SELECT 1 FROM whatsapp_connections WHERE phone=excluded.phone AND account<>excluded.account)
    `).run(account.id, phone, displayPhone, name, encrypted)
    if (!saved.changes) fail(409, 'That number is already connected to another workspace.')
  }
  return json(response, 200, await workspace(account))
}

function json(response, status, data, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  response.end(JSON.stringify(data))
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

async function readBody(request) {
  if (Number(request.headers['content-length']) > 1024 * 1024) fail(413, 'File is too large. Use a CSV under 1 MB.')
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 1024 * 1024) fail(413, 'File is too large. Use a CSV under 1 MB.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(request) {
  try {
    return JSON.parse((await readBody(request)).toString())
  } catch (error) {
    if (error.status) throw error
    fail(400, 'Invalid request data.')
  }
}

const tokenFrom = request => request.headers.cookie?.match(/(?:^|; )replyloom=([a-f0-9]{64})(?:;|$)/)?.[1]
const cookie = (token, age) => 'replyloom=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
  (process.env.VERCEL || process.env.REPLYLOOM_SECURE_COOKIE === '1' ? '; Secure' : '')

async function accountFor(request) {
  const token = tokenFrom(request)
  if (!token) return undefined
  if (supabase) return supabase.sessionAccount(hash(token))
  return db.prepare('SELECT accounts.* FROM sessions JOIN accounts ON accounts.id = sessions.account WHERE token = ? AND expires > ?')
    .get(hash(token), Date.now())
}

function businessData(account) {
  return supabase ? { profile: account.profile, catalog: account.catalog } : {
    profile: JSON.parse(account.profile), catalog: JSON.parse(account.catalog),
  }
}

async function workspace(account) {
  const whatsapp = supabase ? await supabase.connection('account', account.id, 'phone,displayPhone:display_phone,verifiedName:verified_name') : db.prepare('SELECT phone, display_phone AS displayPhone, verified_name AS verifiedName FROM whatsapp_connections WHERE account = ?').get(account.id)
  return {
    email: account.email,
    ...businessData(account),
    admin: supabase ? await supabase.isAdmin(account.id) : false,
    whatsapp: whatsapp || null,
    whatsappSignup: whatsappSignupConfig(),
    webhookConfigured: Boolean(process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_VERIFY_TOKEN),
    live: Boolean(graphVersion && process.env.WHATSAPP_APP_SECRET && Object.values(connections).some(item => item.email === account.email && item.token)),
  }
}

function normalizeBusinessPhone(value) {
  if (typeof value !== 'string' || value.length > 40) return ''
  const phone = value.trim().replace(/[ ().-]/g, '')
  return /^\+?\d{7,15}$/.test(phone) ? phone : ''
}

async function signIn(request, response, signup) {
  const body = await readJson(request)
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = body?.password
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
    typeof password !== 'string' || password.length < 8 || password.length > 128) {
    fail(400, 'Enter a valid email and a password with 8–128 characters.')
  }
  const business = typeof body.business === 'string' ? body.business.trim() : ''
  if (signup && (!business || business.length > 80)) fail(400, 'Enter a business name of up to 80 characters.')
  const businessPhone = signup ? normalizeBusinessPhone(body.businessPhone) : ''
  if (signup && !businessPhone) fail(400, 'Enter a valid business phone number, including the area or country code.')
  let account
  if (supabase) {
    account = await supabase.authenticate(email, password, signup, { business, businessPhone })
  } else if (signup) {
    const salt = randomBytes(16).toString('hex')
    const key = await derive(password, salt, 64)
    const inserted = db.prepare('INSERT OR IGNORE INTO accounts (email, password, profile) VALUES (?, ?, ?)')
      .run(email, salt + ':' + key.toString('hex'), JSON.stringify({ business, businessPhone }))
    if (!inserted.changes) fail(409, 'That email already has an account. Sign in to continue.')
    account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(inserted.lastInsertRowid)
  } else {
    account = db.prepare('SELECT * FROM accounts WHERE email = ?').get(email)
    const [salt, digest] = (account?.password || '0'.repeat(32) + ':' + '0'.repeat(128)).split(':')
    const key = await derive(password, salt, 64)
    if (!timingSafeEqual(key, Buffer.from(digest, 'hex')) || !account) fail(401, 'That email and password did not match.')
  }
  const token = randomBytes(32).toString('hex')
  const previous = tokenFrom(request)
  if (supabase) {
    if (previous) await supabase.removeSession(hash(previous))
    await supabase.createSession(hash(token), account.id, Date.now() + lifetime * 1000)
  } else {
    if (previous) db.prepare('DELETE FROM sessions WHERE token = ?').run(hash(previous))
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now())
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), account.id, Date.now() + lifetime * 1000)
  }
  json(response, 200, await workspace(account), { 'Set-Cookie': cookie(token, lifetime) })
}

async function webhook(request, response, url) {
  if (request.method === 'GET') {
    if (process.env.WHATSAPP_VERIFY_TOKEN && url.searchParams.get('hub.mode') === 'subscribe' &&
      url.searchParams.get('hub.verify_token') === process.env.WHATSAPP_VERIFY_TOKEN) {
      response.writeHead(200, { 'Content-Type': 'text/plain' }).end(url.searchParams.get('hub.challenge') || '')
      return
    }
    fail(403, 'Webhook verification failed.')
  }
  if (request.method !== 'POST') fail(405, 'Method unavailable.')
  const secret = process.env.WHATSAPP_APP_SECRET
  if (!secret || !/^v\d+\.\d+$/.test(graphVersion || '')) fail(503, 'WhatsApp is not configured.')
  const raw = await readBody(request)
  const actual = Buffer.from(request.headers['x-hub-signature-256'] || '')
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex'))
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) fail(403, 'Invalid webhook signature.')
  const payload = JSON.parse(raw)
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value
      const phone = value?.metadata?.phone_number_id
      if (!/^\d+$/.test(phone || '')) continue
      const savedConnection = supabase ? await supabase.connection('phone', phone) : db.prepare('SELECT * FROM whatsapp_connections WHERE phone = ?').get(phone)
      const legacyConnection = Object.hasOwn(connections, phone) ? connections[phone] : null
      if (!savedConnection && !legacyConnection) continue
      const field = savedConnection ? 'id' : 'email'
      const lookup = savedConnection ? savedConnection.account : legacyConnection.email
      const account = supabase ? await supabase.account(field, lookup) : db.prepare('SELECT * FROM accounts WHERE ' + field + ' = ?').get(lookup)
      if (!account) continue
      const token = savedConnection ? await openToken(savedConnection) : legacyConnection.token
      if (!token) continue
      for (const message of value.messages || []) {
        if (message.type !== 'text' || !message.id || !/^\d+$/.test(message.from || '') ||
          typeof message.text?.body !== 'string') continue
        const age = Date.now() / 1000 - Number(message.timestamp)
        if (!Number.isFinite(age) || age < -60 || age >= 86400) continue
        const claimed = supabase ? await supabase.claimDelivery(phone, message.id)
          : db.prepare("INSERT OR IGNORE INTO deliveries VALUES (?, ?, 'pending')").run(phone, message.id).changes
        if (!claimed) continue
        const reply = catalogReply(message.text.body, businessData(account))
        let state = 'unconfirmed'
        try {
          const payment = reply.paymentUrl ? '\nPayment link: ' + reply.paymentUrl : ''
          const body = reply.text.slice(0, 1024 - payment.length) + payment
          const media = reply.imageUrl
            ? { type: 'image', image: { link: reply.imageUrl, caption: body } }
            : { type: 'text', text: { body } }
          const endpoint = new URL('https://graph.facebook.com/' + graphVersion + '/' + phone + '/messages')
          endpoint.searchParams.set('appsecret_proof', createHmac('sha256', secret).update(token).digest('hex'))
          const result = await fetch(endpoint, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ messaging_product: 'whatsapp', to: message.from, ...media }),
            signal: AbortSignal.timeout(8000),
          })
          await result.body?.cancel()
          state = result.ok ? 'sent' : 'failed'
        } catch {
          // The provider might have accepted the message before the request failed.
        }
        if (supabase) await supabase.recordDelivery(phone, message.id, state)
        else db.prepare('UPDATE deliveries SET state = ? WHERE phone = ? AND message = ?').run(state, phone, message.id)
      }
    }
  }
  json(response, 200, { received: true })
}

export async function handleRequest(request, response, routedPath) {
  try {
    const url = new URL(request.url, 'http://localhost')
    const path = routedPath || url.pathname
    if (process.env.VERCEL && !supabase) fail(503, 'Configure the Supabase environment variables in Vercel and redeploy.')
    if (path === '/webhooks/whatsapp') return await webhook(request, response, url)
    const route = routes.get(path)
    if (request.method === 'GET' && route) {
      const [file, type] = route
      const content = await readFile(new URL(file, import.meta.url))
      response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Referrer-Policy': 'no-referrer' }).end(content)
      return
    }
    if (request.method === 'POST' && path.startsWith('/api/') &&
      !request.headers['content-type']?.startsWith('application/json') && path !== '/api/catalog') {
      fail(415, 'Expected JSON data.')
    }
    if (request.method === 'POST' && ['/api/signup', '/api/signin'].includes(path)) {
      return await signIn(request, response, path === '/api/signup')
    }
    if (request.method === 'GET' && path === '/api/workspace') {
      const account = await accountFor(request)
      return json(response, 200, account ? await workspace(account) : null)
    }
    const account = await accountFor(request)
    if (path.startsWith('/api/') && !account) fail(401, 'Sign in to open your workspace.')

    if (request.method === 'GET' && path === '/api/admin/usage') {
      if (!supabase || !await supabase.isAdmin(account.id)) fail(403, 'Admin access is required.')
      return json(response, 200, await supabase.usage())
    }
    if (request.method === 'POST' && path === '/api/signout') {
      if (supabase) await supabase.removeSession(hash(tokenFrom(request)))
      else db.prepare('DELETE FROM sessions WHERE token = ?').run(hash(tokenFrom(request)))
      return json(response, 200, {}, { 'Set-Cookie': cookie('', 0) })
    }
    if (request.method === 'POST' && path === '/api/whatsapp/connect') {
      return await connectWhatsApp(request, response, account)
    }
    if (request.method === 'POST' && path === '/api/whatsapp/disconnect') {
      if (supabase) await supabase.removeConnection(account.id)
      else db.prepare('DELETE FROM whatsapp_connections WHERE account = ?').run(account.id)
      return json(response, 200, await workspace(account))
    }
    if (request.method === 'POST' && path === '/api/profile') {
      const body = await readJson(request)
      const profile = {}
      for (const [key, limit] of Object.entries({ business: 80, brief: 400, product: 80, price: 40, delivery: 200 })) {
        profile[key] = typeof body?.[key] === 'string' ? body[key].trim().slice(0, limit) : ''
      }
      if (!profile.business) fail(400, 'Enter your business name.')
      const providedPhone = body?.businessPhone
      if (providedPhone === undefined) {
        profile.businessPhone = businessData(account).profile.businessPhone || ''
      } else {
        profile.businessPhone = normalizeBusinessPhone(providedPhone)
        if (!profile.businessPhone && (typeof providedPhone !== 'string' || providedPhone.trim())) {
          fail(400, 'Enter a valid business phone number.')
        }
      }
      if (supabase) await supabase.saveProfile(account.id, profile)
      else db.prepare('UPDATE accounts SET profile = ? WHERE id = ?').run(JSON.stringify(profile), account.id)
      return json(response, 200, { profile })
    }
    if (request.method === 'POST' && path === '/api/catalog') {
      if (!request.headers['content-type']?.startsWith('text/csv')) fail(415, 'Choose a CSV catalog.')
      const parsed = parseCatalog((await readBody(request)).toString())
      if (parsed.errors.length) return json(response, 400, { error: parsed.errors.join(' ') })
      if (supabase) await supabase.saveCatalog(account.id, parsed.products)
      else db.prepare('UPDATE accounts SET catalog = ? WHERE id = ?').run(JSON.stringify(parsed.products), account.id)
      return json(response, 200, { catalog: parsed.products })
    }
    if (request.method === 'POST' && path === '/api/test') {
      const { question } = await readJson(request) || {}
      if (typeof question !== 'string' || !question.trim() || question.length > 300) fail(400, 'Enter a question of up to 300 characters.')
      return json(response, 200, catalogReply(question, businessData(account)))
    }
    fail(404, 'Page unavailable.')
  } catch (error) {
    if (!error.status) console.error(error.message)
    if (!response.headersSent) json(response, error.status || 500, { error: error.status ? error.message : 'Something went wrong. Try again.' })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  createServer(handleRequest).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port))
}
