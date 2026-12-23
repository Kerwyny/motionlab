import test from 'node:test'
import assert from 'node:assert/strict'
import { interior, sample } from '../src/poses.js'
import { playback } from '../src/playback.js'
import { backRack } from '../src/rig.js'

const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `expected ${a} near ${b}`)

// Ten upright frames, a squat, then ten more upright frames. Fill the unused
// face landmarks so the preview poses have the same shape as detector output.
function clip(edit = () => {}) {
  const raw = Array.from({ length: 61 }, (_, i) => {
    const pose = sample('squat', Math.max(0, Math.min(1, (i - 10) / 40)))
    edit(pose, i)
    return Array.from(pose, (point) => [...(point ?? pose[0])])
  })
  const frames = raw.map((p, i) => ({
    t: i / 10,
    w: p.map(([x, y, z]) => ({ x, y: -y, z: -z, visibility: 1 })),
    lm: p.map(([x, y]) => ({ x: 0.5 + x / 2, y: 1 - y / 2, visibility: 1 })),
    angle: interior(p[23], p[25], p[27]),
    quality: 1,
    source: 'world',
  }))
  return { raw, frames }
}

test('one set of bone lengths survives noisy knees without flattening the squat', () => {
  const { frames, raw } = clip((p, i) => {
    p[25][2] += 0.03 * (-1) ** i
  })
  const before = structuredClone({ frames, raw })
  const { stable, dim } = playback(frames, raw, 'squat')
  for (const p of stable) {
    for (const s of [0, 1]) {
      near(distance(p[23 + s], p[25 + s]), dim.thigh)
      near(distance(p[25 + s], p[27 + s]), dim.shin)
    }
  }
  assert.ok(stable[5][23][1] - stable[30][23][1] > 0.3)
  assert.deepEqual({ frames, raw }, before)
})

test('a single standing correction preserves the change in trunk angle', () => {
  const { frames, raw } = clip((p) => {
    for (const j of [11, 12]) p[j][2] -= 0.1
  })
  const result = playback(frames, raw, 'squat')
  const tilt = (p) => (Math.atan2(p[11][2] - p[23][2], p[11][1] - p[23][1]) * 180) / Math.PI
  assert.ok(result.bar.bias > 2)
  assert.ok(Math.abs(tilt(result.corrected[5])) < 1)
  for (const i of [5, 30, 55]) {
    near(tilt(result.corrected[i]) - tilt(result.stable[i]), result.bar.bias)
    assert.deepEqual(result.corrected[i].slice(23), result.stable[i].slice(23))
  }
})

test('the rack fits a shared grip behind the shoulders without editing the source', () => {
  const { frames, raw } = clip()
  const { stable, bar, dim } = playback(frames, raw, 'squat')
  assert.equal(bar.auto, true)
  const p = stable[30],
    original = structuredClone(p)
  const fitted = backRack(p, bar.mask[30], bar.grip, dim)
  near(distance(fitted[15], fitted[16]), 2 * bar.grip)
  for (const s of [0, 1]) {
    assert.ok(fitted[15 + s][2] < fitted[11 + s][2])
    near(distance(fitted[11 + s], fitted[13 + s]), dim.arm)
    near(distance(fitted[13 + s], fitted[15 + s]), dim.fore)
  }
  assert.deepEqual(p, original)
})

test('a wide grip alone does not trigger the squat rack or calibration', () => {
  const { frames, raw } = clip()
  const { bar } = playback(frames.slice(0, 10), raw.slice(0, 10), 'squat')
  assert.equal(bar.auto, false)
  assert.equal(bar.bias, 0)
  assert.ok(bar.mask.every((x) => x === 0))
})

test('lost detections split the motion and leave the missing interval blank', () => {
  const { frames, raw } = clip()
  frames.splice(20, 12)
  raw.splice(20, 12)
  const { at, groups } = playback(frames, raw, 'squat')
  assert.notEqual(groups[19], groups[20])
  assert.equal(at(2.5), null)
  assert.equal(at(1.9).idx, 19)
  assert.equal(at(3.2).idx, 20)
})

test('a raised foot releases the two-foot stance constraint', () => {
  const { frames, raw } = clip((p, i) => {
    if (i >= 18 && i <= 42) p[27][1] += 0.2
  })
  const { anchored } = playback(frames, raw, 'squat')
  assert.ok(anchored[6])
  assert.equal(anchored[30], null)
  assert.ok(anchored[54])
})
