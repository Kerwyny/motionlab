// All times are in seconds. Missing detections and joints are never filled in.
// An angle is the interior angle of the three landmarks, 180° at full extension.
const exercises = {
  squat: [[23, 25, 27], '膝关节夹角', 36],
  deadlift: [[11, 23, 25], '髋关节夹角', 32],
  bench: [[11, 13, 15], '肘关节夹角', 32],
  pushup: [[11, 13, 15], '肘关节夹角', 32],
  pullup: [[11, 13, 15], '肘关节夹角', 36],
  press: [[11, 13, 15], '肘关节夹角', 34],
  free: [[23, 25, 27], '膝关节夹角', 0],
}
const finite = Number.isFinite
const clamp = (x) => Math.min(1, Math.max(0, x))
const valid = (p, xyz = false) => p && finite(p.x) && finite(p.y) && (!xyz || finite(p.z))
const vis = (p) => (!p ? 0 : finite(p.visibility) ? clamp(p.visibility) : 0.65)
const aspect = (s) =>
  s.aspect > 0 && finite(s.aspect) ? s.aspect : s.width > 0 && s.height > 0 ? s.width / s.height : 1
function percentile(vals, q) {
  const a = vals.slice().sort((x, y) => x - y)
  return a.length ? a[Math.round(q * (a.length - 1))] : 0
}
function confidence(s, i, key) {
  const p = s[key]?.[i]
  if (!valid(p, key === 'w')) return 0
  const l = s.lm?.[i]
  if (key === 'lm' || !l) return vis(p)
  return finite(p.visibility) && finite(l.visibility)
    ? Math.min(vis(p), vis(l))
    : finite(l.visibility)
      ? vis(l)
      : vis(p)
}

// Remove isolated jumps only when the observations on either side agree.
// A second, short symmetric pass damps jitter without delaying playback.
function filterPose(samples, key, gap, dt) {
  const world = key === 'w'
  const clean = samples.map((s, i) => {
    const prev = samples[i - 1],
      next = samples[i + 1]
    const contiguous = prev && next && s.t - prev.t <= gap && next.t - s.t <= gap
    return s[key]?.map((p, j) => {
      if (!valid(p, world)) return p
      const q = { ...p }
      if (
        !contiguous ||
        confidence(s, j, key) < 0.18 ||
        confidence(prev, j, key) < 0.35 ||
        confidence(next, j, key) < 0.35
      )
        return q
      const before = prev[key][j],
        after = next[key][j]
      const f = (s.t - prev.t) / (next.t - prev.t)
      for (const k of ['x', 'y', 'z']) {
        if (![p[k], before[k], after[k]].every(finite)) continue
        const chord = after[k] - before[k],
          prediction = before[k] + f * chord
        const limit = (world ? 0.06 : 0.037) * (k === 'z' ? 1.55 : 1) * Math.max(0.9, dt * 10)
        if (Math.abs(p[k] - prediction) > limit + 1.15 * Math.abs(chord)) q[k] = prediction
      }
      return q
    })
  })
  return clean.map((pose, i) =>
    pose?.map((p, j) => {
      if (!valid(p, world) || confidence(samples[i], j, key) < 0.18) return p
      const q = { ...p }
      for (const k of ['x', 'y', 'z']) {
        if (!finite(p[k])) continue
        let sum = p[k],
          weight = 1
        for (const n of [i - 1, i + 1]) {
          const r = clean[n]?.[j]
          if (!r || !finite(r[k])) continue
          const d = Math.abs(samples[n].t - samples[i].t)
          if (d > gap) continue
          const w =
            0.48 *
            Math.exp(-0.5 * (d / dt) ** 2) *
            clamp((confidence(samples[n], j, key) - 0.18) / 0.52)
          sum += w * r[k]
          weight += w
        }
        q[k] = sum / weight
      }
      return q
    }),
  )
}

function joint(s, ids, side, key) {
  const indices = ids.map((i) => i + side)
  const quality = Math.min(...indices.map((i) => confidence(s, i, key)))
  if (quality < 0.24) return null
  const [a, b, c] = indices.map((i) => s[key][i])
  const world = key === 'w'
  const vector = (p) => [(p.x - b.x) * (world ? 1 : aspect(s)), p.y - b.y, world ? p.z - b.z : 0]
  const v = vector(a),
    u = vector(c)
  const m = Math.hypot(...v),
    n = Math.hypot(...u)
  if (Math.min(m, n) < (world ? 0.035 : 0.012)) return null
  const cos = v.reduce((sum, x, i) => sum + x * u[i], 0) / (m * n)
  const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
  return finite(angle) ? { angle, quality } : null
}

function measure(s, ids) {
  for (const key of ['w', 'lm']) {
    const sides = [joint(s, ids, 0, key), joint(s, ids, 1, key)].filter(Boolean)
    if (!sides.length) continue
    const sum = sides.reduce((a, b) => a + b.quality ** 3, 0)
    const angle = sides.reduce((a, b) => a + b.angle * b.quality ** 3, 0) / sum
    // Visibility is a heuristic. Penalize disagreement, not unilateral occlusion.
    const deviation =
      sides.reduce((a, b) => a + Math.abs(b.angle - angle) * b.quality ** 3, 0) / sum
    let quality = Math.max(...sides.map((a) => a.quality)) * (1 - 0.45 * clamp(deviation / 32))
    if (key === 'lm') quality *= 0.78
    return { angle, quality, source: key === 'w' ? 'world' : 'image' }
  }
  return { angle: null, quality: 0, source: null }
}

// Hysteresis requires a distinct excursion AND a return. A long hold at the
// working end stays one event. Time bounds omit holds at the resting end.
function detectCycle(run, minimum, press) {
  if (run.length < 5) return []
  const raw = run.map((f) => (press ? f.angle : 180 - f.angle))
  const y = raw.map((x, i) => {
    if (!i || i === raw.length - 1) return x
    const a = raw[i - 1],
      b = raw[i + 1]
    if (Math.abs(a - b) < 12 && Math.abs(x - (a + b) / 2) > 26) return (a + b) / 2
    return 0.16 * a + 0.68 * x + 0.16 * b
  })
  const low = Math.min(...y),
    high = Math.max(...y)
  if (high - low < minimum) return []
  const rest = Math.min(low + 9, percentile(y, 0.08))
  const span = Math.max(
    minimum,
    Math.min(high - rest, Math.max(0.6 * (high - rest), percentile(y, 0.92) - rest)),
  )
  const enter = rest + Math.max(0.68 * minimum, 0.46 * span)
  const reset = rest + Math.max(0.28 * minimum, 0.25 * span)
  const reps = []
  let armed = false,
    peak = -1,
    lastRest = 0
  for (let i = 0; i < run.length; i++) {
    if (peak < 0) {
      if (y[i] <= reset) {
        armed = true
        lastRest = i
      }
      if (armed && y[i] >= enter) peak = i
      continue
    }
    if (y[i] > y[peak]) peak = i
    if (y[i] > reset) continue
    let left = lastRest,
      right = i
    // Stop at the nearest resting plateau on each side.
    while (
      left > 0 &&
      y[left] > rest + 3 &&
      y[left - 1] < y[left] + 2 &&
      run[lastRest].t - run[left].t < 1.5
    )
      left--
    while (
      right < y.length - 1 &&
      y[right] > rest + 3 &&
      y[right + 1] < y[right] + 2 &&
      run[right].t - run[i].t < 1.5
    )
      right++
    const prominence = y[peak] - Math.max(y[left], y[right])
    if (prominence >= minimum && right - left >= 4 && run[right].t - run[left].t >= 0.4) {
      let a = peak,
        b = peak
      const band = Math.max(3, prominence * 0.045)
      while (a > left && y[a - 1] >= y[peak] - band) a--
      while (b < right && y[b + 1] >= y[peak] - band) b++
      const center = (run[a].t + run[b].t) / 2
      let mid = a
      for (let j = a + 1; j <= b; j++)
        if (Math.abs(run[j].t - center) < Math.abs(run[mid].t - center)) mid = j
      if (run[mid].t - run[left].t >= 0.14 && run[right].t - run[mid].t >= 0.14) {
        const start = Math.max(run[left].t, reps.at(-1)?.end ?? -Infinity)
        reps.push({ start, peak: run[mid].t, end: run[right].t })
      }
    }
    peak = -1
    lastRest = i
    armed = true
  }
  return reps
}

export function analyze(samples, exercise = 'free', { prefiltered = false } = {}) {
  if (!Object.hasOwn(exercises, exercise)) exercise = 'free'
  const [ids, label, minMove] = exercises[exercise]
  const data = []
  for (const s of samples) {
    if (!s || !finite(s.t) || s.t < 0 || s.t <= (data.at(-1)?.t ?? -Infinity)) continue
    data.push(s)
  }
  const dt = Math.max(
    0.05,
    Math.min(
      0.15,
      percentile(
        data.slice(1).map((s, i) => s.t - data[i].t),
        0.5,
      ) || 0.1,
    ),
  )
  const gap = dt * 1.85
  const lm = prefiltered ? data.map((f) => f.lm) : filterPose(data, 'lm', gap, dt)
  const w = prefiltered ? data.map((f) => f.w) : filterPose(data, 'w', gap, dt)
  const frames = data.map((s, i) => {
    const f = { t: s.t, lm: lm[i], w: w[i] }
    return { ...f, ...measure({ ...s, ...f }, ids) }
  })
  const reps = []
  if (minMove) {
    let run = []
    for (const f of frames) {
      if (f.quality < 0.38 || !finite(f.angle)) continue
      const prev = run.at(-1)
      if (prev && (f.t - prev.t > Math.max(0.3, 2.55 * dt) || f.source !== prev.source)) {
        reps.push(...detectCycle(run, minMove, exercise === 'press'))
        run = []
      }
      run.push(f)
    }
    reps.push(...detectCycle(run, minMove, exercise === 'press'))
  }
  // Ignore well-seen alternating steps while approaching or leaving a squat rack.
  if (exercise === 'squat') {
    const byTime = new Map(frames.map((f) => [f.t, f]))
    for (let i = reps.length - 1; i >= 0; i--) {
      const f = byTime.get(reps[i].peak)
      if (f?.source !== 'world') continue
      const a = joint(f, ids, 0, 'w'),
        b = joint(f, ids, 1, 'w')
      if (a?.quality >= 0.55 && b?.quality >= 0.55 && Math.abs(a.angle - b.angle) > 45)
        reps.splice(i, 1)
    }
  }
  return { frames, reps, label }
}
