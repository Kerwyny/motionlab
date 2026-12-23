// Display-only processing. Do not modify saved samples, 2D overlays, angles or reps.
import { clamp, lerp } from './poses.js'
import { rig, profileFit } from './rig.js'
const rad = Math.PI / 180
const mid = (p, i) => p[i].map((x, k) => (x + p[i + 1][k]) / 2)
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const vis = (f, j) => Math.min(f.lm[j].visibility ?? 0.6, f.w[j].visibility ?? 0.6)
const quant = (values, v = 0.5) =>
  values.slice().sort((a, b) => a - b)[Math.floor((values.length - 1) * v)]
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
const gap = 0.215
// Avoid crossfades between subjects, across lost detections or scene cuts.
function segments(frames) {
  const group = [0]
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1],
      b = frames[i]
    let jump = 0
    for (const j of [11, 12, 23, 24]) {
      if (Math.hypot(a.lm[j].x - b.lm[j].x, a.lm[j].y - b.lm[j].y) > 0.19) jump++
    }
    group.push(group[i - 1] + Number(b.t - a.t > gap || jump >= 3))
  }
  return group
}
// A wide grip at shoulder height, elbows below wrists, seen over time.
// This detects a pose compatible with a back squat, not the bar itself.
function gripEvidence(f) {
  const l = f.lm,
    w = f.w
  const height = 0.5 * Math.abs(l[23].y + l[24].y - l[11].y - l[12].y)
  const s = l[11].x - l[12].x
  if (height < 0.055 || Math.abs(s) < 0.04 || Math.abs(w[11].x - w[12].x) < 0.17) return false
  if (Math.abs((l[15].x - l[16].x) / s) < 1.28) return false
  for (let i = 0; i < 2; i++) {
    if (vis(f, 11 + i) < 0.5 || vis(f, 15 + i) < 0.36) return false
    if (
      ((l[15 + i].x - l[11 + i].x) * (i ? -1 : 1)) / s < 0.052 ||
      Math.abs(l[15 + i].y - l[11 + i].y) > 0.3 * height ||
      l[13 + i].y - l[15 + i].y < 0.075 * height
    )
      return false
  }
  return true
}
function detectBar(frames, poses, groups, yaw) {
  const hits = frames.map(gripEvidence),
    mask = frames.map(() => 0),
    grips = []
  for (let i = 0; i < frames.length; ) {
    if (!hits[i]) {
      i++
      continue
    }
    let j = i,
      n = 1
    for (
      let k = i + 1;
      k < frames.length && groups[i] === groups[k] && frames[k].t - frames[j].t < 0.76;
      k++
    ) {
      if (hits[k]) {
        j = k
        n++
      }
    }
    if (n >= 6 && frames[j].t - frames[i].t >= 0.49 && n / (j - i + 1) >= 0.56) {
      for (let k = i; k <= j; k++) {
        mask[k] = 1
        if (!hits[k]) continue
        const l = frames[k].lm,
          p = poses[k]
        grips.push(dist(p[11], p[12]) * 0.5 * Math.abs((l[15].x - l[16].x) / (l[11].x - l[12].x)))
      }
      for (const [idx, step] of [
        [i, -1],
        [j, 1],
      ]) {
        for (let k = idx + step; frames[k] && groups[k] === groups[idx]; k += step) {
          const dt = Math.abs(frames[k].t - frames[idx].t)
          if (dt >= 0.35) break
          mask[k] = Math.max(mask[k], ease(1 - dt / 0.35))
        }
      }
    }
    i = j + 1
  }
  const grip = clamp(quant(grips) || 0.365, 0.32, 0.475)
  const bent = frames.filter(
    (f, i) => mask[i] > 0.5 && f.quality > 0.48 && f.angle != null && f.angle < 125,
  )
  if (bent.length < 3) return { auto: false, bias: 0, grip, mask: frames.map(() => 0) }
  // Estimate ONE constant torso offset from repeatable erect frames only.
  // Single front views poorly constrain depth. Do not use camera pitch as
  // a gravity measurement or normalize each frame to a vertical torso.
  const tops = []
  for (let i = 0; i < frames.length; i++) {
    let f = frames[i],
      p = poses[i]
    if (!hits[i] || mask[i] < 1 || f.quality < 0.62 || f.angle < 150 || f.source !== 'world')
      continue
    if ([11, 12, 23, 24, 27, 28].some((j) => vis(f, j) < 0.52)) continue
    let shoulder = mid(p, 11),
      hip = mid(p, 23),
      ankle = mid(p, 27)
    const forward = (q) => -Math.sin(yaw) * q[0] + Math.cos(yaw) * q[2]
    if (
      shoulder[1] - hip[1] < 0.29 ||
      hip[1] - ankle[1] < 0.5 ||
      Math.abs(forward(shoulder) - forward(ankle)) > 0.15
    )
      continue
    if (Math.abs(f.w[11].z - f.w[12].z) > 0.6 * Math.abs(f.w[11].x - f.w[12].x)) continue
    tops.push({
      knee: f.angle,
      tilt: Math.atan2(forward(shoulder) - forward(hip), shoulder[1] - hip[1]) / rad,
      t: f.t,
    })
  }
  let bias = 0
  if (tops.length >= 8) {
    let top = Math.max(
      150,
      quant(
        tops.map((p) => p.knee),
        0.85,
      ) - 4,
    )
    let reliable = tops.filter((p) => p.knee >= top),
      angles = reliable.map((p) => p.tilt)
    if (angles.length >= 7 && reliable.at(-1).t - reliable[0].t >= 0.6) {
      const m = quant(angles),
        spread = quant(angles.map((a) => Math.abs(a - m)))
      if (spread < 3.5 && m < -2 && m > -15) bias = Math.min(-m, 10)
    }
  }
  return { mask, grip, bias, auto: grips.length > 0 }
}
// A short centered fit removes jumps without adding playback lag. Keep the
// measured curvature at genuine turnarounds using a local quadratic term.
function smooth(frames, poses, groups, kind) {
  const reliability = poses.map((p, i) =>
    p.map((v, j) => {
      const confidence = vis(frames[i], j)
      let w = 0.15 + 0.85 * ease((confidence - 0.08) / 0.76)
      if (i && i + 1 < poses.length && groups[i - 1] === groups[i + 1]) {
        const a = poses[i - 1][j],
          b = poses[i + 1][j]
        const u = (frames[i].t - frames[i - 1].t) / (frames[i + 1].t - frames[i - 1].t)
        const residual = dist(
          v,
          a.map((x, d) => lerp(x, b[d], u)),
        )
        const limit = 0.043 + 0.65 * dist(a, b)
        if (residual > limit) w *= Math.max(0.025, (limit / residual) ** 3)
      }
      return w
    }),
  )
  return poses.map((p, i) => {
    const ids = []
    for (let a = Math.max(0, i - 5); a <= Math.min(frames.length - 1, i + 5); a++) {
      if (groups[a] === groups[i]) ids.push(a)
    }
    if (ids.length < 3) return p
    const out = p.map((point, j) => {
      const ankle = kind === 'squat' && j >= 27
      const s = ankle ? 0.19 : j <= 10 ? 0.135 : 0.115
      let a = 0,
        b = 0,
        c = 0,
        d = 0,
        e = 0
      const weights = [],
        times = []
      for (let idx of ids) {
        const u = (frames[idx].t - frames[i].t) / s
        const w = reliability[idx][j] * Math.exp(-0.5 * u * u)
        a += w
        b += w * u
        c += w * u * u
        d += w * u ** 3
        e += w * u ** 4
        weights.push(w)
        times.push(u)
      }
      const lin = a * c - b * b,
        det = a * (c * e - d * d) - b * (b * e - c * d) + c * (b * d - c * c)
      if (lin < 1e-7) return point
      const result = [0, 0, 0]
      for (let h = 0; h < ids.length; h++) {
        const u = times[h],
          w = weights[h],
          idx = ids[h]
        const k1 = (c - b * u) / lin,
          k2 =
            det <= 0.001 || ids.length < 5
              ? k1
              : (c * e - d * d + (c * d - b * e) * u + (b * d - c * c) * u * u) / det
        for (let axis = 0; axis < 3; axis++) {
          const curvature = ankle ? 0.08 : j <= 10 ? 0.28 : axis === 1 ? 0.68 : 0.35
          result[axis] += poses[idx][j][axis] * w * lerp(k1, k2, curvature)
        }
      }
      return result
    })
    // A rigid translation preserves the moving hip, instead of making the
    // pelvis the pivot. Reference the filtered pair of anchors, not one foot.
    if (kind !== 'bench' && kind !== 'pushup') {
      const base = mid(out, kind === 'pullup' ? 15 : 27)
      base[1] -= kind === 'pullup' ? 2.19 : 0.095
      for (const q of out) for (let k = 0; k < 3; k++) q[k] -= base[k]
    }
    return out
  })
}
function torsoOffset(p, angle, yaw) {
  if (!angle) return p
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad),
    x = -Math.sin(yaw),
    z = Math.cos(yaw),
    h = mid(p, 23)
  return p.map((q, j) => {
    if (j >= 23) return q
    let y = q[1] - h[1],
      depth = (q[0] - h[0]) * x + (q[2] - h[2]) * z,
      delta = s * y + (c - 1) * depth
    return [q[0] + x * delta, h[1] + c * y - s * depth, q[2] + z * delta]
  })
}
// Monotone cubic interpolation between 10 Hz samples. No overshoot.
function cubic(prev, a, b, next, u) {
  const delta = b - a
  if (Math.abs(delta) < 1e-9) return a
  const slope = (v) => (v * delta > 0 ? (2 * v * delta) / (v + delta) : 0)
  const m = prev == null ? delta : slope(a - prev),
    n = next == null ? delta : slope(next - b)
  return lerp(a, b, u) + u * (1 - u) * ((1 - u) * (m - delta) - u * (n - delta))
}
export function playback(frames, raw, kind, yaw = 0, manual = false, aspect = 1) {
  const groups = segments(frames)
  const bad = frames.map((f, i) => {
    if (manual) return false
    const p = raw[i],
      spine = mid(p, 11)[1] - mid(p, 23)[1]
    if (kind === 'squat' || kind === 'press' || kind === 'pullup') {
      if (spine < 0.105 || dist(mid(p, 11), mid(p, 23)) < 0.22) return true
    }
    if (kind === 'squat' || kind === 'deadlift') {
      const support = Math.max(
        ...[0, 1].map((s) => Math.min(vis(f, 23 + s), vis(f, 25 + s), vis(f, 27 + s))),
      )
      return support < 0.24 && f.quality < 0.27
    }
    return f.quality < 0.16
  })
  // Suppress runs of implausible/occluded poses instead of flashing a
  // different person for a single frame amid a long loss of tracking.
  const blocked = bad.map((x, i) => {
    if (manual) return false
    const local = bad.slice(Math.max(0, i - 2), i + 3)
    return (
      (x && local.filter(Boolean).length * 2 >= local.length) || local.filter(Boolean).length >= 4
    )
  })
  for (let i = 1, extra = 0; i < frames.length; i++) {
    if (blocked[i] !== blocked[i - 1]) extra++
    groups[i] += extra
  }
  const bar =
    kind === 'squat' && !manual
      ? detectBar(frames, raw, groups, yaw)
      : { auto: false, bias: 0, grip: 0.365, mask: frames.map(() => 0) }
  const initial = manual ? raw : smooth(frames, raw, groups, kind)
  const {
    poses: free,
    dim,
    anchored,
  } = manual
    ? { poses: raw, dim: { arm: 0.245, fore: 0.23 }, anchored: frames.map(() => null) }
    : rig(frames, raw, initial, groups, kind, yaw)
  const profile =
    !manual && kind === 'squat' && !bar.auto
      ? profileFit(frames, initial, groups, free, dim, yaw, aspect)
      : null
  const stable = profile?.stable ?? free
  const corrected =
    profile?.corrected ??
    (bar.bias ? stable.map((p, i) => torsoOffset(p, bar.bias * bar.mask[i], yaw)) : stable)
  function at(t, filtered = true, calibrate = true) {
    let lo = 0,
      hi = frames.length - 1
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (frames[m].t < t) lo = m + 1
      else hi = m
    }
    const b = lo,
      a = Math.max(b - 1, 0),
      dt = frames[b].t - frames[a].t
    const samples = !filtered ? raw : calibrate ? corrected : stable
    if (a === b || groups[a] !== groups[b] || t >= frames[b].t) {
      const idx = Math.abs(t - frames[a].t) < Math.abs(t - frames[b].t) ? a : b
      if (Math.abs(t - frames[idx].t) > (filtered ? 0.125 : 0.28)) return null
      return { pose: samples[idx], mix: bar.mask[idx], idx }
    }
    const u = clamp((t - frames[a].t) / dt, 0, 1)
    const prev = groups[a - 1] === groups[a] ? samples[a - 1] : null,
      next = groups[b + 1] === groups[b] ? samples[b + 1] : null
    const pose = samples[a].map((v, j) =>
      v.map((x, k) =>
        filtered && !manual
          ? cubic(prev?.[j][k], x, samples[b][j][k], next?.[j][k], u)
          : lerp(x, samples[b][j][k], u),
      ),
    )
    return { pose, mix: lerp(bar.mask[a], bar.mask[b], u), idx: u < 0.5 ? a : b }
  }
  return { raw, stable, corrected, groups, bar, at, dim, anchored, blocked, profile }
}
