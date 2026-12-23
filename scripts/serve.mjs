// Local preview only. Restrict serving to build output, even for nested paths.
import { handleGPT } from './gpt.mjs'
import { createServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

const root = await realpath(new URL('../dist/', import.meta.url))
const port = Number(process.env.PORT || 4173)
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.task': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
}
const local = 'http://127.0.0.1:' + port
const server = createServer(async (req, res) => {
  if (req.url === '/api/landmarks') {
    const ctl = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) ctl.abort()
    })
    try {
      const request = new Request(local + req.url, {
        method: req.method,
        headers: req.headers,
        signal: ctl.signal,
        ...(req.method === 'POST' ? { body: req, duplex: 'half' } : {}),
      })
      const answer = await handleGPT(request, process.env)
      res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text())
    } catch {
      res.writeHead(400).end()
    }
    return
  }
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url, local).pathname)
    const path = await realpath(resolve(root, pathname === '/' ? 'index.html' : '.' + pathname))
    if (!path.startsWith(root + sep)) throw new Error()
    const file = await readFile(path)
    res.writeHead(200, {
      'Content-Type': mime[extname(path)] || 'text/plain; charset=utf-8',
      'Content-Length': file.length,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    })
    res.end(req.method === 'HEAD' ? undefined : file)
  } catch {
    res.writeHead(404).end('Not found')
  }
})
server.listen(port, '127.0.0.1', () => console.log('MotionLab is ready at ' + local))
