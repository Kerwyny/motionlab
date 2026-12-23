import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestions } from '../src/suggest.js'
const points = [
  [0.31, 0.22],
  [0.43, 0.41],
  [0.26, 0.56],
  [0.4, 0.8],
]
test('GPT responses match by id, preserve user locks, skip null and unknown ids', () => {
  const packets = [
    { id: 1, t: 1.9, locked: true },
    { id: 4, t: 2.25 },
    { id: 6, t: 8 },
  ]
  const frames = [
    { id: 4, points },
    { id: 1, points },
    { id: 5, points },
    { id: 6, points: null },
  ]
  assert.deepEqual(suggestions({ frames }, packets), [{ t: 2.25, points, source: 'gpt' }])
})
test('Malformed or duplicated landmarks cannot overwrite a frame', () => {
  const row = { id: 1, points }
  for (const frames of [
    [row, row],
    [],
    [{ id: 1, points: [[2, 0.5], ...points.slice(1)] }],
    [{ id: 1, points: [points[1], ...points.slice(1)] }],
    [{ id: 1, points: 'x' }],
  ]) {
    assert.throws(() => suggestions({ frames }, [{ id: 1, t: 3 }]))
  }
})
