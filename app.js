const chat = document.querySelector('#chat')
const next = document.querySelector('#next')
const track = document.querySelector('#demo-scroll')
const hero = track.querySelector('.hero')
const progressSteps = document.querySelectorAll('#demo-progress li')
const exchanges = [
  ['Hi, do you have the Linen Shirt in white?', 'Yes. The white Linen Shirt is ₹1,299 and comes in sizes S to XL.'],
  ['How long does delivery take?', 'Delivery takes 3–5 business days within India.'],
  ['Can you send me the checkout link?', 'You can choose your size and check out here: fieldsupply.example/linen-shirt'],
]
const steps = ['Ask about delivery', 'Ask for the checkout link', 'Replay conversation']
const scrollMotion = matchMedia('(prefers-reduced-motion: no-preference) and (min-height: 500px)')
let exchange = -1
let scrollStep = -1
let stickyTop = 0
let animationFrame = 0

function showExchange(step) {
  if (step === exchange) return
  while (chat.children.length > (step + 1) * 2) chat.lastElementChild.remove()
  for (const messages of exchanges.slice(chat.children.length / 2, step + 1)) {
    for (const [index, message] of messages.entries()) {
      const bubble = document.createElement('p')
      bubble.className = index === 0 ? 'bubble customer' : 'bubble assistant'
      bubble.textContent = message
      chat.append(bubble)
    }
  }
  exchange = step
  next.textContent = steps[step] + ' →'
  track.style.setProperty('--demo-progress', (step + 1) / exchanges.length * 100 + '%')
  for (const [index, item] of progressSteps.entries()) {
    if (index === step) item.setAttribute('aria-current', 'step')
    else item.removeAttribute('aria-current')
  }
  chat.scrollTop = chat.scrollHeight
}

function updateScrollDemo() {
  animationFrame = 0
  if (!scrollMotion.matches) return
  const travel = track.clientHeight - hero.offsetHeight
  if (travel <= 0) return
  const progress = (stickyTop - track.getBoundingClientRect().top) / travel
  const step = Math.min(exchanges.length - 1, Math.max(0, Math.floor(progress * exchanges.length)))
  if (step === scrollStep) return
  scrollStep = step
  showExchange(step)
}

function queueScrollUpdate() {
  if (!animationFrame) animationFrame = requestAnimationFrame(updateScrollDemo)
}

function measureDemo() {
  stickyTop = Math.min(0, innerHeight - hero.offsetHeight)
  track.style.setProperty('--demo-sticky-top', stickyTop + 'px')
  queueScrollUpdate()
}

function configureDemo() {
  track.toggleAttribute('data-scroll-demo', scrollMotion.matches)
  scrollStep = -1
  measureDemo()
}

next.addEventListener('click', () => showExchange((exchange + 1) % exchanges.length))
document.querySelector('#replay').addEventListener('click', () => showExchange(0))
for (const link of document.querySelectorAll('a[href="#demo"]')) {
  link.addEventListener('click', event => {
    if (!scrollMotion.matches || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (location.hash !== '#demo') history.pushState(null, '', '#demo')
    showExchange(0)
    window.scrollTo({ top: scrollY + track.getBoundingClientRect().top - stickyTop, behavior: 'smooth' })
  })
}
addEventListener('scroll', queueScrollUpdate, { passive: true })
addEventListener('resize', measureDemo)
new ResizeObserver(measureDemo).observe(hero)
scrollMotion.addEventListener('change', configureDemo)
showExchange(0)
configureDemo()

const authForm = document.querySelector('#auth-form')
const profileForm = document.querySelector('#profile')
const connectWhatsApp = document.querySelector('#connect-whatsapp')
const whatsappStatus = document.querySelector('#whatsapp-status')
const disconnectWhatsApp = document.querySelector('#disconnect-whatsapp')
const catalogForm = document.querySelector('#catalog')
const testForm = document.querySelector('#test')
const answer = document.querySelector('#answer')
const setup = document.querySelector('#setup')
let currentWorkspace = null

async function api(path, method = 'GET', data) {
  const options = { method }
  if (method === 'POST') {
    const csv = path === 'catalog'
    options.headers = { 'Content-Type': csv ? 'text/csv' : 'application/json' }
    options.body = csv ? data : JSON.stringify(data)
  }
  const response = await fetch('/api/' + path, options)
  const isJson = response.headers.get('content-type')?.includes('application/json')
  const value = isJson ? await response.json().catch(() => undefined) : undefined
  if (value === undefined) {
    throw new Error('Replyloom’s backend returned an unexpected response (HTTP ' + response.status + '). Check the deployment and try again.')
  }
  if (!response.ok) throw new Error(value?.error || 'The request failed. Try again.')
  return value
}

function renderCatalog(products) {
  document.querySelector('#catalog-details').hidden = !products.length
  document.querySelector('#catalog-count').textContent = products.length + (products.length === 1 ? ' product' : ' products') + ' in your catalog'
  const items = products.map(product => {
    const item = document.createElement('li')
    item.textContent = product.name + (product.price ? ' · ' + product.price : '')
    return item
  })
  document.querySelector('#catalog-list').replaceChildren(...items)
  testForm.elements.question.placeholder = products.length ? 'Show me the ' + products[0].name : 'Show me the Linen Shirt'
}

let metaSdk

function loadMetaSdk(config) {
  if (metaSdk) return metaSdk
  metaSdk = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://connect.facebook.net/en_US/sdk.js'
    script.async = true
    script.crossOrigin = 'anonymous'
    window.fbAsyncInit = () => {
      try {
        window.FB.init({ appId: config.appId, version: config.graphVersion })
        resolve()
      } catch {
        reject(new Error('Meta sign-in could not start. Refresh the page and try again.'))
      }
    }
    script.onerror = () => reject(new Error('Meta sign-in could not load. Refresh the page and try again.'))
    document.head.append(script)
  })
  return metaSdk
}

function renderWhatsApp(workspace) {
  const whatsapp = workspace?.whatsapp
  const config = workspace?.whatsappSignup
  const number = document.querySelector('#whatsapp-number')
  const businessPhone = workspace?.profile.businessPhone
  number.hidden = !businessPhone || Boolean(whatsapp)
  number.textContent = businessPhone ? 'Business number on file: ' + businessPhone : ''
  disconnectWhatsApp.hidden = !whatsapp
  connectWhatsApp.textContent = whatsapp ? 'Reconnect with Meta' : 'Connect with Meta'
  connectWhatsApp.disabled = true
  const state = document.querySelector('#whatsapp-state')
  const pending = !config ? 'WhatsApp setup is awaiting platform configuration.'
    : location.protocol !== 'https:' ? 'Connect from the secure HTTPS deployment.'
    : 'No WhatsApp number connected.'
  state.textContent = whatsapp
    ? 'Saved WhatsApp number: ' + [whatsapp.verifiedName, whatsapp.displayPhone].filter(Boolean).join(' · ')
    : workspace?.live ? 'This workspace has a server-managed WhatsApp connection.' : pending
  if (!config || location.protocol !== 'https:') return
  loadMetaSdk(config).then(() => {
    if (currentWorkspace === workspace) connectWhatsApp.disabled = false
  }).catch(error => {
    if (currentWorkspace === workspace) whatsappStatus.textContent = error.message
  })
}

function authorizeWhatsApp(config) {
  return new Promise((resolve, reject) => {
    let code
    let selection
    let finishTimeout
    let settled = false
    const expires = setTimeout(() => finish(new Error('Meta setup timed out. Try again.')), 10 * 60 * 1000)

    function finish(error) {
      if (settled) return
      settled = true
      clearTimeout(expires)
      clearTimeout(finishTimeout)
      removeEventListener('message', onMessage)
      if (error) reject(error)
      else resolve({ code, ...selection })
    }

    function onMessage(event) {
      if (!['https://www.facebook.com', 'https://web.facebook.com', 'https://business.facebook.com', 'https://facebook.com'].includes(event.origin)) return
      let message
      try {
        message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
      } catch {
        return
      }
      if (message?.type !== 'WA_EMBEDDED_SIGNUP') return
      if (message.event === 'CANCEL' || message.event === 'ERROR') {
        finish(new Error('Meta setup did not finish. You can try again.'))
        return
      }
      if (message.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
        finish(new Error('This connection does not yet support numbers shared with the WhatsApp Business mobile app.'))
        return
      }
      if (message.event !== 'FINISH' && message.event !== 'FINISH_GRANT_ONLY_API_ACCESS') return
      const { waba_id: waba, phone_number_id: phone } = message.data || {}
      if (!waba || !phone) return
      selection = { waba: String(waba), phone: String(phone) }
      if (code) finish()
    }

    addEventListener('message', onMessage)
    try {
      window.FB.login(response => {
        if (settled) return
        code = response?.authResponse?.code
        if (!code) finish(new Error('Meta authorization was cancelled. You can try again.'))
        else if (selection) finish()
        else finishTimeout = setTimeout(() => finish(new Error('Meta did not return a number. Select a business number and finish setup.')), 5000)
      }, {
        config_id: config.configId, response_type: 'code', override_default_response_type: true,
        extras: { setup: {} },
      })
    } catch {
      finish(new Error('Meta sign-in could not open. Try again.'))
    }
  })
}

const adminUsage = document.querySelector('#admin-usage')
const usageButton = document.querySelector('#refresh-usage')
const usageStatus = document.querySelector('#usage-status')
const usageValues = {
  registered: document.querySelector('#usage-registered'),
  active7d: document.querySelector('#usage-active'),
  connected: document.querySelector('#usage-connected'),
}

async function refreshUsage() {
  const workspace = currentWorkspace
  if (!workspace?.admin) return
  usageButton.disabled = true
  usageStatus.textContent = 'Loading counts…'
  try {
    const counts = await api('admin/usage')
    if (currentWorkspace !== workspace) return
    for (const [key, value] of Object.entries(usageValues)) {
      value.textContent = Number(counts[key]).toLocaleString()
    }
    usageStatus.textContent = 'Counts updated.'
  } catch (error) {
    if (currentWorkspace === workspace) usageStatus.textContent = error.message
  } finally {
    if (currentWorkspace === workspace) usageButton.disabled = false
  }
}

usageButton.addEventListener('click', refreshUsage)

function renderWorkspace(workspace) {
  currentWorkspace = workspace
  adminUsage.hidden = !workspace?.admin
  usageStatus.textContent = ''
  usageButton.disabled = false
  for (const value of Object.values(usageValues)) value.textContent = '—'
  if (workspace?.admin) refreshUsage()
  const signedIn = Boolean(workspace)
  document.querySelector('#auth').hidden = signedIn
  document.querySelector('#owner').hidden = !signedIn
  document.querySelector('#nav-signin').hidden = signedIn
  document.querySelector('#nav-signup').hidden = signedIn
  document.querySelector('#nav-workspace').hidden = !signedIn
  document.querySelector('#hero-setup').href = signedIn ? '#setup' : '#signup'
  document.querySelector('#workspace-title').textContent = signedIn ? workspace.profile.business : 'Make it yours.'
  document.querySelector('#workspace-intro').textContent = signedIn
    ? 'Manage your shop details and test what customers will receive.'
    : 'Create an account to save your business details, upload products, and test customer replies.'
  for (const form of [profileForm, catalogForm, testForm]) form.reset()
  for (const id of ['#saved', '#catalog-status', '#account-status', '#owner-email', '#connection', '#auth-status']) {
    document.querySelector(id).textContent = ''
  }
  answer.replaceChildren()
  answer.hidden = true
  whatsappStatus.textContent = ''
  renderCatalog(workspace?.catalog || [])
  renderWhatsApp(workspace)
  if (!signedIn) return
  document.querySelector('#owner-email').textContent = workspace.email
  document.querySelector('#connection').textContent = 'Test chat stays local and sends no WhatsApp messages.'
  for (const [name, value] of Object.entries(workspace.profile)) {
    const field = profileForm.elements.namedItem(name)
    if (field) field.value = value
  }
}

function showAuthFromHash() {
  const signin = location.hash === '#signin'
  const business = authForm.elements.business
  document.querySelector('#auth-business').hidden = signin
  business.disabled = signin
  document.querySelector('#auth-business-phone').hidden = signin
  authForm.elements.businessPhone.disabled = signin
  document.querySelector('#choose-signin').setAttribute('aria-current', signin ? 'true' : 'false')
  document.querySelector('#choose-signup').setAttribute('aria-current', signin ? 'false' : 'true')
  document.querySelector('#auth-title').textContent = signin ? 'Sign in to Replyloom' : 'Create your account'
  document.querySelector('#auth-submit').textContent = signin ? 'Sign in' : 'Create account'
  authForm.elements.password.autocomplete = signin ? 'current-password' : 'new-password'
  document.querySelector('#auth-status').textContent = ''
  if (['#signin', '#signup'].includes(location.hash)) setup.scrollIntoView()
}

function bindForm(form, status, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const button = form.querySelector('button[type="submit"], button:not([type])')
    button.disabled = true
    status.textContent = ''
    try {
      await action(Object.fromEntries(new FormData(form)))
    } catch (error) {
      status.hidden = false
      status.textContent = error.message
    } finally {
      button.disabled = false
    }
  })
}

bindForm(authForm, document.querySelector('#auth-status'), async fields => {
  const workspace = await api(location.hash === '#signin' ? 'signin' : 'signup', 'POST', fields)
  authForm.reset()
  renderWorkspace(workspace)
  location.hash = 'setup'
})

document.querySelector('#signout').addEventListener('click', async event => {
  const button = event.currentTarget
  button.disabled = true
  try {
    await api('signout', 'POST', {})
    renderWorkspace(null)
    location.hash = 'signin'
  } catch (error) {
    document.querySelector('#account-status').textContent = error.message
  } finally {
    button.disabled = false
  }
})

connectWhatsApp.addEventListener('click', async () => {
  const workspace = currentWorkspace
  if (!workspace?.whatsappSignup) return
  connectWhatsApp.disabled = true
  disconnectWhatsApp.disabled = true
  whatsappStatus.textContent = 'Complete the setup in Meta.'
  try {
    const authorization = await authorizeWhatsApp(workspace.whatsappSignup)
    if (currentWorkspace !== workspace) return
    whatsappStatus.textContent = 'Verifying and connecting your number…'
    const updated = await api('whatsapp/connect', 'POST', authorization)
    if (currentWorkspace !== workspace) return
    Object.assign(workspace, updated)
    renderWhatsApp(workspace)
    whatsappStatus.textContent = 'Number connected. Send it a WhatsApp message from another phone to test replies.'
  } catch (error) {
    if (currentWorkspace === workspace) whatsappStatus.textContent = error.message
  } finally {
    if (currentWorkspace === workspace) {
      connectWhatsApp.disabled = false
      disconnectWhatsApp.disabled = false
    }
  }
})

disconnectWhatsApp.addEventListener('click', async () => {
  disconnectWhatsApp.disabled = true
  try {
    const workspace = await api('whatsapp/disconnect', 'POST', {})
    Object.assign(currentWorkspace, workspace)
    renderWhatsApp(currentWorkspace)
    whatsappStatus.textContent = 'WhatsApp replies stopped for this workspace.'
  } catch (error) {
    whatsappStatus.textContent = error.message
  } finally {
    disconnectWhatsApp.disabled = false
  }
})

bindForm(profileForm, document.querySelector('#saved'), async fields => {
  const { profile } = await api('profile', 'POST', fields)
  currentWorkspace.profile = profile
  document.querySelector('#whatsapp-number').textContent = profile.businessPhone ? 'Business number on file: ' + profile.businessPhone : ''
  document.querySelector('#whatsapp-number').hidden = !profile.businessPhone || Boolean(currentWorkspace.whatsapp)
  document.querySelector('#workspace-title').textContent = profile.business
  document.querySelector('#saved').textContent = 'Business details saved.'
})

bindForm(catalogForm, document.querySelector('#catalog-status'), async ({ file }) => {
  if (file.size > 1024 * 1024) throw new Error('Choose a CSV under 1 MB.')
  if (!/\.csv$/i.test(file.name)) throw new Error('Choose a .csv file.')
  const { catalog } = await api('catalog', 'POST', await file.text())
  currentWorkspace.catalog = catalog
  renderCatalog(catalog)
  answer.replaceChildren()
  answer.hidden = true
  catalogForm.reset()
  document.querySelector('#catalog-status').textContent = 'Catalog saved. Try asking for ' + catalog[0].name + '.'
})

document.querySelector('#download-template').addEventListener('click', () => {
  const csv = 'name,price,description,image_url,payment_url\r\nLinen Shirt,₹1299,"Lightweight linen, available in white",,\r\n'
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const download = document.createElement('a')
  download.href = url
  download.download = 'replyloom-catalog-template.csv'
  download.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})

bindForm(testForm, answer, async fields => {
  const reply = await api('test', 'POST', fields)
  if (reply.imageUrl) {
    const image = document.createElement('img')
    image.src = reply.imageUrl
    image.alt = 'Catalog product photo'
    image.referrerPolicy = 'no-referrer'
    image.addEventListener('error', () => {
      const notice = document.createElement('small')
      notice.textContent = 'Photo could not load. Check the catalog image URL.'
      image.replaceWith(notice)
    })
    answer.append(image)
  }
  const text = document.createElement('p')
  text.textContent = reply.text
  answer.append(text)
  if (reply.paymentUrl) {
    const link = document.createElement('a')
    link.className = 'button primary'
    link.href = reply.paymentUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = 'Open payment link ↗'
    answer.append(link)
  }
  const source = document.createElement('small')
  source.textContent = reply.source
  answer.append(source)
  answer.hidden = false
})

addEventListener('hashchange', showAuthFromHash)
showAuthFromHash()
api('workspace').then(renderWorkspace).catch(error => {
  document.querySelector('#auth-status').textContent = error.message
})
