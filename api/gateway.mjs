
import { handleRequest } from '../server.mjs'

export default function handler(request, response) {
  const url = new URL(request.url, 'http://localhost')
  const path = url.searchParams.get('__replyloom_route') || url.pathname
  if (!/^\/api\/[a-z]+(?:\/[a-z]+)?$/.test(path) && path !== '/webhooks/whatsapp') {
    response.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify({ error: 'Page unavailable.' }))
    return
  }
  return handleRequest(request, response, path)
}
