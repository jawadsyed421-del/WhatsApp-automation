function readRows(csv) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  let closed = false
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index]
    if (quoted) {
      if (character !== '"') field += character
      else if (csv[index + 1] === '"') {
        field += '"'
        index += 1
      } else {
        quoted = false
        closed = true
      }
      continue
    }
    if (character === ',' || character === '\r' || character === '\n') {
      row.push(field.trim())
      field = ''
      closed = false
      if (character !== ',') {
        rows.push(row)
        row = []
        if (character === '\r' && csv[index + 1] === '\n') index += 1
      }
    } else if (character === '"' && !field && !closed) {
      quoted = true
    } else if (character === '"' || closed) {
      throw new Error('Check the quotes in CSV record ' + (rows.length + 1) + '.')
    } else {
      field += character
    }
  }
  if (quoted) throw new Error('Close the quoted field in CSV record ' + (rows.length + 1) + '.')
  rows.push([...row, field.trim()])
  return rows
}

function validUrl(value) {
  if (!value) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && value.length <= 500
  } catch {
    return false
  }
}

export function parseCatalog(csv) {
  const products = []
  const errors = []
  let rows
  try {
    rows = readRows(csv.replace(/^\uFEFF/, ''))
  } catch (error) {
    return { products, errors: [error.message] }
  }
  const headers = rows.shift().map(name => name.toLowerCase())
  if (!headers.includes('name') || new Set(headers).size !== headers.length) {
    return { products, errors: ['Use a name column and unique column headers.'] }
  }
  if (rows.length > 1001) return { products, errors: ['Import up to 1,000 products at a time.'] }
  const names = new Set()
  for (const [index, row] of rows.entries()) {
    if (!row.some(Boolean)) continue
    const values = Object.fromEntries(headers.map((name, position) => [name, row[position] || '']))
    const { name, price = '', description = '', image_url: imageUrl = '', payment_url: paymentUrl = '' } = values
    if (!name || name.length > 120 || price.length > 40 || description.length > 400 ||
      row.length > headers.length || !validUrl(imageUrl) || !validUrl(paymentUrl) || names.has(normalize(name))) {
      errors.push('Record ' + (index + 2) + ' needs a unique product name, valid HTTPS links, and values within the column limits.')
      if (errors.length === 5) break
      continue
    }
    names.add(normalize(name))
    products.push({ name, price, description, imageUrl, paymentUrl })
  }
  if (!products.length && !errors.length) errors.push('Add at least one product row.')
  return { products, errors }
}

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function catalogReply(question, { catalog, profile }) {
  const query = normalize(question)
  const delivery = /\b(delivery|shipping|ship|pickup)\b/i.test(question)
  if (delivery && profile.delivery) return { text: profile.delivery, source: 'Business delivery details' }
  const products = catalog.filter(product => {
    const name = normalize(product.name)
    return name && (' ' + query + ' ').includes(' ' + name + ' ')
  }).sort((a, b) => b.name.length - a.name.length)
  const top = products[0]
  const matches = top ? products.filter(product => product === top ||
    !(' ' + normalize(top.name) + ' ').includes(' ' + normalize(product.name) + ' ')) : []
  if (matches.length > 1) return { text: 'Which product would you like to see first?', source: 'Catalog clarification' }
  if (top) {
    return {
      text: [top.name + (top.price ? ' · ' + top.price : ''), top.description].filter(Boolean).join('\n'),
      source: 'Uploaded catalog',
      imageUrl: top.imageUrl,
      paymentUrl: top.paymentUrl,
    }
  }
  if (/\b(price|cost|how much)\b/.test(query) && profile.price && profile.product &&
    (' ' + query + ' ').includes(' ' + normalize(profile.product) + ' ')) {
    return { text: profile.product + ' costs ' + profile.price + '.', source: 'Business product details' }
  }
  if (/\b(what do you do|about your business|what do you sell)\b/.test(query) && profile.brief) {
    return { text: profile.brief, source: 'Business brief' }
  }
  return { text: 'Could you tell me the product name or a little more about what you’re looking for?', source: 'Needs more detail' }
}
