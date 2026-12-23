import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze } from '../src/kinematics.js'
import { autoTrack, atTime, combine, highlights } from '../src/landmarks.js'
import { sample } from '../src/poses.js'

const key = (t, x = 0.4, source = 'auto', quality = 1) => ({
  t,
  points: [0.15, 0.4, 0.65, 0.9].map((y) => [x, y]),
  source,
  quality,
})
const idle = () => Array.from({ length: 41 }, (_, i) => key(i / 10))

test('side selection is clip-wide, with no swaps or halo around a single bad joint', () => {
  const frames = idle().map(({ t }) => {
    const lm = []
    for (const [i, j] of [11, 23, 25, 27].entries()) {
      const y = key(t).points[i][1]
      lm[j] = { x: 0.2, y, visibility: t === 2 ? 1 : 0.3 }
      lm[j + 1] = { x: 0.6, y, visibility: t === 2 ? 0.45 : 0.96 }
    }
    if (t === 2) lm[26].x = 0.1
    return { t, lm }
  })
  const track = autoTrack(frames, 9 / 16)
  assert.equal(track.length, 41)
  assert.ok(track.every((k) => k.points.every((p) => p[0] === 0.6)))
  assert.equal(track[20].source, 'auto')
  assert.ok(track[20].quality < 0.4)
  assert.equal(frames[20].lm[26].x, 0.1)
})

test('the generated squat keeps both reversals and the bottom times at 10 Hz', () => {
  const samples = Array.from({ length: 41 }, (_, i) => ({
    t: i / 10,
    lm: sample('squat', i / 20).map(([, y, z], j) => ({
      x: 0.5 + z / 2,
      y: 1 - y / 2,
      visibility: j % 2 ? 0.9 : 0.3,
    })),
  }))
  const frames = analyze(samples, 'squat').frames
  const track = autoTrack(frames, 1)
  assert.deepEqual(
    highlights(track, 5).map((k) => k.t),
    [0, 1, 2, 3, 4],
  )
  assert.ok(Math.abs(track[10].points[1][1] - frames[10].lm[23].y) < 0.005)
})

test('highlights cover a static clip and prioritize doubtful observations', () => {
  const track = idle()
  track[13].quality = 0.21
  assert.deepEqual(
    highlights(track, 3).map((k) => k.t),
    [0, 1.3, 4],
  )
  assert.deepEqual(
    highlights(idle(), 5).map((k) => k.t),
    [0, 1, 2, 3, 4],
  )
  assert.deepEqual(highlights(track, 1), [track[0]])
  assert.deepEqual(highlights(track, 0), [])
})

test('manual anchors take precedence, remain exact, and influence nearby automatic frames only', () => {
  const base = idle(),
    human = key(2.03, 0.55, 'manual'),
    ai = key(2.3, 0.33, 'gpt')
  const merged = combine(base, [key(2, 0.6, 'gpt'), human, ai, key(2.05, 0.11, 'gpt')])
  assert.equal(merged.length, base.length)
  assert.deepEqual(atTime(merged, 2), human)
  assert.deepEqual(atTime(merged, 2.3), ai)
  const x = (t) => atTime(merged, t).points[0][0]
  assert.ok(0.4 < x(1.9) && x(1.9) < 0.55)
  assert.ok(0.55 > x(2.1) && x(2.1) > x(2.2) && x(2.2) > 0.33)
  assert.equal(x(1), 0.4)
  assert.equal(x(3), 0.4)
  assert.deepEqual(base, idle())
})

test('interpolation respects ordered timestamps, clip bounds and malformed inputs', () => {
  const start = key(1, 0.4, 'manual'),
    end = key(2, 0.6, 'gpt')
  const track = combine([], [key(-1), key(1.4, NaN), key(1.8, 1.1), end, start])
  assert.deepEqual(track, [start, end])
  assert.equal(atTime(track, 0.9), null)
  assert.equal(atTime(track, 2.1), null)
  assert.equal(atTime(track, 1.5).source, 'interp')
  assert.equal(atTime(track, 1.5).points[1][0], 0.5)
  assert.equal(atTime([], 1), null)
  assert.deepEqual(autoTrack([{ t: 0, lm: [] }, { t: 1, lm: [] }, null]), [])
  assert.deepEqual(highlights([]), [])
})

test('an optional fixed ankle can be removed without altering any observation', () => {
  const base = [0, 1, 2].map((t) => ({
    t,
    source: 'auto',
    points: [
      [0.32, 0.2],
      [0.45, 0.5],
      [0.4, 0.7],
      [0.38, 0.8 + t * 0.05],
    ],
  }))
  const before = structuredClone(base)
  const pinned = combine(base, [], [0.3, 0.87])
  for (const row of pinned) assert.deepEqual(row.points[3], [0.3, 0.87])
  assert.deepEqual(combine(base, []), before)
  assert.deepEqual(base, before)
})
