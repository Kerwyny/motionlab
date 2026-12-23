import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleGPT } from '../scripts/gpt.mjs'

const origin = 'http://127.0.0.1:4173'
const url = origin + '/api/landmarks'
const env = { OPENAI_API_KEY: 'mock-server-credential' }
const points = [
  [0.4, 0.2],
  [0.38, 0.42],
  [0.6, 0.65],
  [0.5, 0.9],
]
// A synthetic marker sequence is enough for our adapter tests. No real images are sent.
const image = 'data:image/jpeg;base64,' + btoa('\xff\xd8\xffmock\xff\xd9')
const frame = { id: 1, image, points }
const batch = { exercise: 'squat', frames: [frame] }
function post(input = batch, headers = {}) {
  return new Request(url, {
    method: 'POST',
    headers: { Origin: origin, 'X-MotionLab': '1', 'Content-Type': 'application/json', ...headers },
    body: typeof input === 'string' ? input : JSON.stringify(input),
  })
}
function answer(frames) {
  return Response.json({
    status: 'completed',
    output: [
      { type: 'reasoning' },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ frames }) }] },
    ],
  })
}

test('capability discloses only a boolean and never sends data without a key', async () => {
  let sent = 0
  const unexpected = () => {
    sent++
  }
  for (const settings of [{}, { OPENAI_API_KEY: ' ' }, env]) {
    const response = await handleGPT(new Request(url), settings, unexpected)
    assert.deepEqual(await response.json(), { enabled: settings === env })
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
  }
  assert.equal((await handleGPT(post(), {}, unexpected)).status, 503)
  assert.equal(sent, 0)
})

test('only same-origin JSON batches of 1–6 local JPEG data URLs are accepted', async () => {
  let sent = 0
  for (const [request, expected] of [
    [post(batch, { Origin: 'https://other.invalid' }), 403],
    [post(batch, { Host: 'other.invalid' }), 403],
    [post(batch, { 'X-MotionLab': '' }), 403],
    [post(batch, { 'Content-Type': 'text/plain' }), 415],
    [post('['), 400],
    [post({ ...batch, exercise: 'run' }), 400],
    ...[
      [],
      [frame, frame],
      Array.from({ length: 7 }, (_, id) => ({ ...frame, id })),
      [{ ...frame, image: 'https://example.invalid/pic.jpg' }],
      [{ ...frame, points: [[-1, 1], ...points.slice(1)] }],
      [{ ...frame, id: 'surprise' }],
      [null],
    ].map((frames) => [post({ ...batch, frames }), 400]),
    [post(batch, { 'Content-Length': String(4 * 1024 * 1024 + 1) }), 413],
    [post(' '.repeat(4 * 1024 * 1024) + '{}'), 413],
  ]) {
    const result = await handleGPT(request, env, () => {
      sent++
    })
    assert.equal(result.status, expected)
  }
  assert.equal(sent, 0)
})

test('server fixes model, destination, store flag, output shape and submitted fields', async () => {
  let target, options
  const request = post(
    {
      exercise: 'deadlift',
      frames: [
        { ...frame, filename: 'omitted' },
        { id: 2, image },
      ],
      model: 'omitted',
    },
    { Cookie: 'omitted' },
  )
  const reply = await handleGPT(request, env, async (endpoint, init) => {
    target = endpoint
    options = init
    return answer([
      { id: 2, points: null },
      { id: 1, points, extra: 'omitted' },
    ])
  })
  assert.equal(target, 'https://api.openai.com/v1/responses')
  assert.equal(options.headers.Authorization, 'Bearer ' + env.OPENAI_API_KEY)
  assert.equal(JSON.stringify(options).includes('omitted'), false)
  assert.equal(options.body.includes(env.OPENAI_API_KEY), false)
  const payload = JSON.parse(options.body)
  assert.equal(payload.model, 'gpt-5.4-mini')
  assert.equal(payload.store, false)
  assert.equal(payload.text.format.type, 'json_schema')
  assert.equal(payload.text.format.strict, true)
  assert.deepEqual(
    payload.input[0].content.filter((c) => c.type === 'input_image').map((c) => c.image_url),
    [image, image],
  )
  assert.deepEqual(await reply.json(), {
    frames: [
      { id: 1, points },
      { id: 2, points: null },
    ],
  })
})

test('missing, duplicated, or out-of-bounds model estimates are never applied', async () => {
  const request = post({ ...batch, frames: [1, 2, 3, 4].map((id) => ({ ...frame, id })) })
  let model
  const reply = await handleGPT(
    request,
    { ...env, MOTIONLAB_GPT_MODEL: 'custom' },
    async (_, options) => {
      model = JSON.parse(options.body).model
      return answer([
        { id: 1, points },
        { id: 1, points },
        { id: 2, points: [[0, 2], ...points.slice(1)] },
        { id: 4, points },
        { id: 77, points },
      ])
    },
  )
  assert.equal(model, 'custom')
  assert.deepEqual(await reply.json(), {
    frames: [1, 2, 3, 4].map((id) => ({ id, points: id === 4 ? points : null })),
  })
})

test('upstream refusal, errors and incomplete output never leak raw content', async () => {
  const detail = env.OPENAI_API_KEY
  for (const [send, status] of [
    [
      () => {
        throw new Error(detail)
      },
      502,
    ],
    [() => new Response(detail, { status: 429 }), 429],
    [() => new Response(detail, { status: 401 }), 502],
    [() => Response.json({ status: 'incomplete', detail }), 502],
    [
      () =>
        Response.json({
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'refusal', refusal: detail }] }],
        }),
      502,
    ],
  ]) {
    const reply = await handleGPT(post(), env, send)
    assert.equal(reply.status, status)
    assert.equal((await reply.text()).includes(detail), false)
  }
})
