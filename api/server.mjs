import { isIP } from 'node:net'
import { registerHooks } from 'node:module'
import { createServer } from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { env } from './bindings.mjs'
import { database, sessions } from './storage.mjs'

process.umask(0o077)
registerHooks({
  resolve(name, context, next) {
    if (name !== 'cloudflare:workers') return next(name, context)
    return {
      shortCircuit: true,
      url: new URL('./bindings.mjs', import.meta.url).href,
    }
  },
})
const dir = process.env.DATA_DIR
const file = join(dir, 'app.sqlite')
if (!existsSync(file)) throw new Error('Expected migrated database')
Object.assign(env, JSON.parse(readFileSync(process.env.CONFIG_FILE)), {
  DB: database(file),
})
const origin = new URL(env.BETTER_AUTH_URL)
const { default: app, ResumeAgentSession } =
  await import('../dist/server/index.js')
env.RESUME_AGENT = sessions(join(dir, 'sessions'), ResumeAgentSession, env)
const types = {
  bcmap: 'application/octet-stream',
  pfb: 'application/octet-stream',
  ttf: 'font/ttf',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  png: 'image/png',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
  txt: 'text/plain',
  xml: 'application/xml',
  html: 'text/html',
  json: 'application/json',
}

createServer(async (req, res) => {
  try {
    if (!req.url.startsWith('/') || /[\\\r\n]/.test(req.url))
      return res.writeHead(400).end()
    const url = new URL(origin.origin + req.url)
    const host = req.headers.host
    if (host === process.env.APEX_HOST && host)
      return res
        .writeHead(308, { Location: 'https://www.' + host + req.url })
        .end()
    if (host !== origin.host) return res.writeHead(404).end()
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.headers['x-forwarded-proto'] === 'http')
      return res.writeHead(308, { Location: url.href }).end()
    const safe = ['GET', 'HEAD'].includes(req.method)
    const type = types[url.pathname.split('.').pop()]
    if (
      safe &&
      typeof type === 'string' &&
      /^\/[\w/-][\w./-]*$/.test(url.pathname) &&
      !url.pathname.includes('..')
    ) {
      const asset = join('dist/client', url.pathname)
      if (statSync(asset, { throwIfNoEntry: false })?.isFile()) {
        res.writeHead(200, {
          'Content-Type': type,
          'Cache-Control': url.pathname.startsWith('/assets/')
            ? 'public,max-age=31536000,immutable'
            : 'no-cache',
        })
        if (req.method === 'HEAD') return res.end()
        return await pipeline(createReadStream(asset), res)
      }
    }
    const headers = new Headers(req.headers)
    if (Number(headers.get('content-length')) > 16000000)
      return res.writeHead(413).end()
    for (const name of [
      'connection',
      'transfer-encoding',
      'forwarded',
      'x-forwarded-host',
      'x-forwarded-for',
    ])
      headers.delete(name)
    headers.set('x-forwarded-proto', 'https')
    const client = headers.get('cf-connecting-ip')
    if (client && isIP(client)) headers.set('x-forwarded-for', client)
    headers.delete('x-real-ip')
    const response = await app.fetch(
      new Request(url, {
        method: req.method,
        headers,
        body: safe ? undefined : req,
        duplex: 'half',
      }),
      env,
    )
    for (const [key, value] of response.headers)
      if (key !== 'set-cookie') res.setHeader(key, value)
    const cookies = response.headers.getSetCookie()
    if (cookies.length) res.setHeader('set-cookie', cookies)
    res.writeHead(response.status)
    if (!response.body || req.method === 'HEAD') return res.end()
    await pipeline(Readable.fromWeb(response.body), res)
  } catch (error) {
    console.error('request failed', error.name)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }
}).listen(Number(process.env.PORT), '127.0.0.1')

async function reconcile() {
  const tasks = []
  try {
    app.scheduled({}, env, { waitUntil: (task) => tasks.push(task) })
    await Promise.all(tasks)
    console.log('alipay reconcile complete')
  } catch {
    console.error('alipay reconcile failed')
  } finally {
    setTimeout(reconcile, 60000)
  }
}
if (process.env.RECONCILE === '1') void reconcile()
