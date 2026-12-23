import test from 'node:test'
import assert from 'node:assert/strict'
import { bridge } from '../scripts/bridge.mjs'

function fakeStorage() {
  let version = 0
  const all = new Map()
  return {
    all,
    async list({ prefix, limit }) {
      return { objects: [...all.values()].filter((o) => o.key.startsWith(prefix)).slice(0, limit) }
    },
    async put(key, raw, { customMetadata, onlyIf } = {}) {
      if (onlyIf && all.get(key)?.etag !== onlyIf.etagMatches) return null
      const entry = {
        key,
        etag: String(++version),
        uploaded: new Date(),
        customMetadata,
        raw,
        json: async () => JSON.parse(raw),
      }
      all.set(key, entry)
      return entry
    },
    async get(key) {
      return all.get(key) ?? null
    },
    async head(key) {
      const o = all.get(key)
      return o ? { customMetadata: o.customMetadata } : null
    },
    async delete(key) {
      for (const k of [key].flat()) all.delete(k)
    },
  }
}

const jpeg = btoa('\xff\xd8\xff\xe0synthetic\xff\xd9')
const image = 'data:image/jpeg;base64,' + jpeg
const points = [
  [0.4, 0.2],
  [0.35, 0.4],
  [0.6, 0.78],
  [0.51, 0.91],
]
const batch = {
  exercise: 'squat',
  frames: [
    { id: 1, points, image },
    { id: 2, points: null, image },
  ],
}
const frames = [
  { id: 2, points: null },
  { id: 1, points },
]
const path = '/api/bridge'
function api(bucket, pathname, method = 'GET', payload, headers = {}) {
  return bridge(
    new Request('https://example.com' + pathname, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-MotionLab': '1', ...headers },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    }),
    bucket,
  )
}
async function create(bucket) {
  const res = await api(bucket, path, 'POST', batch)
  assert.equal(res.status, 200)
  const { ticket } = await res.json()
  assert.match(ticket, /^[0-9a-f]{32}$/)
  return ticket
}
async function rpc(bucket, method, params) {
  const res = await api(bucket, '/mcp', 'POST', { id: 123, jsonrpc: '2.0', method, params })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('cache-control'), /no-store/)
  const data = await res.json()
  assert.equal(data.id, 123)
  return data.result ?? data.error
}
const tool = (b, name, ticket, frames) =>
  rpc(b, 'tools/call', { name, arguments: { ticket, frames } })

test('discover, list and legacy initialize support with no storage or secrets', async () => {
  assert.deepEqual(await rpc(null, 'server/discover'), {
    supportedVersions: ['2026-07-28'],
    capabilities: { tools: {} },
  })
  assert.deepEqual(
    (await rpc(null, 'tools/list')).tools.map((t) => t.name),
    ['get_frames', 'submit_landmarks'],
  )
  assert.equal(
    (await rpc(null, 'initialize', { protocolVersion: '2025-06-18' })).protocolVersion,
    '2025-06-18',
  )
  assert.equal((await rpc(null, 'resources/list')).code, -32601)
  assert.equal(
    (await api(null, '/mcp', 'POST', { jsonrpc: '2.0', method: 'notifications/initialized' }))
      .status,
    202,
  )
  assert.equal((await api(null, '/mcp')).status, 405)
  assert.equal((await (await api(null, '/mcp', 'POST', '{')).json()).error.code, -32700)
})

test('ticket stays isolated, results replace images, deletion is idempotent', async () => {
  const b = fakeStorage()
  const ticket = await create(b),
    other = await create(b)
  assert.notEqual(other, ticket)
  const status = () => api(b, path + '/' + ticket)
  const get = b.get
  b.get = async () => {
    throw Error('pending polls should not download images')
  }
  assert.deepEqual(await (await status()).json(), { pending: true })
  b.get = get
  const { content } = await tool(b, 'get_frames', ticket)
  assert.equal(content.length, 5)
  assert.deepEqual(content[2], { type: 'image', mimeType: 'image/jpeg', data: jpeg })
  assert.equal(JSON.stringify(content).includes(other), false)
  assert.equal((await tool(b, 'submit_landmarks', ticket, frames)).isError, undefined)
  const received = await (await status()).json()
  assert.deepEqual(received, { frames: frames.slice().reverse() })
  assert.equal(
    [...b.all.values()].find((row) => row.key.endsWith(ticket)).raw.includes(jpeg),
    false,
  )
  assert.equal((await tool(b, 'get_frames', ticket)).isError, true)
  assert.equal((await tool(b, 'submit_landmarks', ticket, frames)).isError, true)
  assert.equal((await tool(b, 'get_frames', other)).content.length, 5)
  for (let i = 0; i < 2; i++)
    assert.equal((await api(b, path + '/' + ticket, 'DELETE')).status, 200)
  assert.equal((await status()).status, 404)
  assert.equal(b.all.size, 1)
})

test('bad uploads, oversized streams, unexpected origins and malformed submissions are rejected', async () => {
  const b = fakeStorage()
  for (const bad of [
    {},
    { ...batch, exercise: 'free' },
    { ...batch, frames: [] },
    { ...batch, frames: [...batch.frames, ...batch.frames] },
    { ...batch, frames: [{ id: 1, image: 'data:image/jpeg;base64,/9j/AAAA', points }] },
    { ...batch, frames: [{ id: '1', points, image }] },
    { ...batch, frames: [{ id: 1, points: [[1, 2]], image }] },
  ])
    assert.equal((await api(b, path, 'POST', bad)).status, 400)
  assert.equal((await api(b, path, 'POST', batch, { 'X-MotionLab': '0' })).status, 403)
  assert.equal((await api(b, path, 'POST', batch, { Origin: 'https://other.example' })).status, 403)
  assert.equal((await api(b, path, 'POST', ' '.repeat(3 * 1024 * 1024 + 1))).status, 413)
  assert.equal(b.all.size, 0)
  const ticket = await create(b)
  for (const bad of [
    [],
    frames.slice(0, 1),
    [frames[0], frames[0]],
    [frames[0], { id: 5, points }],
    [frames[0], { id: 1, points: [[2, 1], ...points.slice(1)] }],
    [frames[0], { id: 1, points: [['1', 1], ...points.slice(1)] }],
  ])
    assert.equal((await tool(b, 'submit_landmarks', ticket, bad)).isError, true)
  assert.equal((await tool(b, 'get_frames', '../../bad')).isError, true)
  assert.equal((await tool(b, 'list', ticket)).isError, true)
  assert.equal((await tool(b, 'get_frames', ticket)).content.length, 5)
})

test('expiry applies to pending and answered tickets, abandoned batches swept on new upload', async (t) => {
  const b = fakeStorage()
  let now = 1700000000000
  t.mock.method(Date, 'now', () => now)
  const a = await create(b),
    c = await create(b),
    d = await create(b),
    e = await create(b)
  now += 14 * 60 * 1000
  await tool(b, 'submit_landmarks', c, frames)
  now += 60 * 1000
  assert.equal((await tool(b, 'get_frames', a)).isError, true)
  assert.equal((await api(b, path + '/' + c)).status, 404)
  assert.equal((await tool(b, 'submit_landmarks', d, frames)).isError, true)
  assert.equal(b.all.size, 1)
  await create(b)
  assert.equal(b.all.size, 1)
  assert.equal((await api(b, path + '/' + e)).status, 404)
})

test('cancelled ticket never restored by concurrent submission', async () => {
  const b = fakeStorage()
  const ticket = await create(b)
  const put = b.put.bind(b)
  b.put = async (...args) => {
    await b.delete(args[0])
    return put(...args)
  }
  assert.equal((await tool(b, 'submit_landmarks', ticket, frames)).isError, true)
  assert.equal(b.all.size, 0)
})
