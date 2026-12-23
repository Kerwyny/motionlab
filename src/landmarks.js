// Times are seconds. Joint coordinates are fractions of the unpadded video.
const joints = [11, 23, 25, 27] // shoulder, hip, knee, ankle
const tolerance = 0.04 + 1e-9
const clamp = (n) => Math.min(1, Math.max(0, n))
const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1
const time = (t) => Number.isFinite(t) && t >= 0
const valid = (key) =>
  time(key?.t) &&
  Array.isArray(key.points) &&
  key.points.length === 4 &&
  joints.every((_, i) => {
    const p = key.points[i]
    return Array.isArray(p) && p.length === 2 && unit(p[0]) && unit(p[1])
  })
const byTime = (a, b) => a.t - b.t
const mix = (p, q, s) => p.map((v, i) => v + (q[i] - v) * s)
const distance = (p, q, aspect) => Math.hypot((p[0] - q[0]) * aspect, p[1] - q[1])
const quality = (k) => (unit(k.quality) ? k.quality : 1)

function observe(frame, side, aspect) {
  const points = joints.map((j) => frame.lm?.[j + side])
  if (!points.every((p) => unit(p?.x) && unit(p.y))) return null
  const confidence = points.map((p) => (Number.isFinite(p.visibility) ? clamp(p.visibility) : 0.65))
  const row = {
    t: frame.t,
    points: points.map((p) => [p.x, p.y]),
    source: 'auto',
    quality: Math.min(...confidence),
  }
  if (
    row.quality < 0.12 ||
    row.points.some((p, i) => i && distance(p, row.points[i - 1], aspect) < 0.005)
  )
    return null
  const score = 0.6 * row.quality + 0.1 * confidence.reduce((a, b) => a + b, 0)
  return { row, score }
}

// Use one anatomical side for the whole set, even when confidence flips at the
// bottom. Keep the detector's actual timestamps and gaps in the editable data.
export function autoTrack(frames, aspect = 1) {
  if (!Array.isArray(frames) || !Number.isFinite(aspect) || aspect <= 0) return []
  const rows = [[], []],
    votes = [0, 0]
  for (const f of frames) {
    if (!time(f?.t)) continue
    for (const side of [0, 1]) {
      const obs = observe(f, side, aspect)
      if (!obs || obs.row.t <= (rows[side].at(-1)?.t ?? -1)) continue
      votes[side] += obs.score
      rows[side].push(obs.row)
    }
  }
  const raw = rows[Number(votes[1] > votes[0])]
  // Symmetric filtering never crosses missing samples. Repair spikes before
  // smoothing so they cannot contaminate the adjacent observations.
  function filter(input, repair) {
    return input.map((k, i) => {
      const a = input[i - 1],
        b = input[i + 1]
      if (!a || !b || k.t - a.t > 0.16 || b.t - k.t > 0.16) return k
      const result = { ...k }
      result.points = k.points.map((p, j) => {
        const left = a.points[j],
          right = b.points[j]
        const pred = mix(left, right, (k.t - a.t) / (b.t - a.t))
        const error = distance(p, pred, aspect)
        if (repair) {
          if (
            error < 0.048 + distance(left, right, aspect) ||
            Math.min(a.quality, b.quality) < 0.25
          )
            return p
          result.quality = Math.min(k.quality, 0.3)
          return pred
        }
        // A small correction where the local curvature is high preserves a
        // sharp direction change. The detector output is already prefiltered.
        const blend = (0.28 * Math.min(a.quality, b.quality)) / (1 + (error / 0.015) ** 2)
        return mix(p, pred, blend)
      })
      return result
    })
  }
  return filter(filter(raw, true), false)
}

function lowerBound(track, t) {
  let lo = 0,
    hi = track.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (track[mid].t < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

function nearby(track, t) {
  const i = lowerBound(track, t)
  const a = track[i - 1],
    b = track[i]
  const k = !b || (a && t - a.t <= b.t - t) ? a : b
  return k && Math.abs(k.t - t) <= tolerance ? k : null
}

// For the editor only. Mark in-between frames explicitly as estimates.
export function atTime(track, t) {
  if (!time(t) || !Array.isArray(track) || !track.length) return null
  const match = nearby(track, t)
  if (match) return valid(match) ? match : null
  const i = lowerBound(track, t),
    a = track[i - 1],
    b = track[i]
  if (!valid(a) || !valid(b)) return null
  const points = a.points.map((p, j) => mix(p, b.points[j], (t - a.t) / (b.t - a.t)))
  return { t, points, source: 'interp', quality: Math.min(quality(a), quality(b)) }
}

// Within each source, a replacement wins over an earlier mark at the same
// timestamp. Hand annotations take precedence over model suggestions.
function unique(rows) {
  const out = []
  for (const k of rows.sort(byTime)) {
    if (out.length && k.t - out.at(-1).t <= tolerance) out.pop()
    out.push(k)
  }
  return out
}

export function combine(track, edits = [], pin = null) {
  const rows = mergeEdits(track, edits)
  if (!Array.isArray(pin) || pin.length !== 2 || !pin.every(unit)) return rows
  return rows.map((k) => ({ ...k, points: [...k.points.slice(0, 3), pin.slice()] }))
}

function mergeEdits(track, edits) {
  const base = unique(Array.isArray(track) ? track.filter(valid) : [])
  const changes = Array.isArray(edits) ? edits.filter(valid) : []
  const human = unique(changes.filter((k) => k.source !== 'gpt'))
  const ai = unique(changes.filter((k) => k.source === 'gpt' && !nearby(human, k.t)))
  const anchors = [...human, ...ai].sort(byTime)
  if (!anchors.length) return base
  const shifts = anchors.map((k) => {
    const orig = atTime(base, k.t)
    return orig && k.points.map((p, j) => p.map((v, c) => v - orig.points[j][c]))
  })
  // Each correction fades to zero within 0.55 s or at the next anchor.
  // Compact supports prevent one correction from moving an unrelated rep.
  const out = anchors.slice()
  for (const k of base) {
    if (nearby(anchors, k.t)) continue
    const i = lowerBound(anchors, k.t)
    let points = k.points
    for (const j of [i - 1, i]) {
      if (!shifts[j]) continue
      const other = anchors[j === i ? i - 1 : i]
      const radius = other ? Math.min(0.55, Math.abs(other.t - anchors[j].t)) : 0.55
      const f = 1 - Math.abs(k.t - anchors[j].t) / radius
      if (f <= 0) continue
      const weight = f * f * (3 - 2 * f)
      points = points.map((p, m) => p.map((v, c) => v + weight * shifts[j][m][c]))
    }
    out.push(points === k.points ? k : { ...k, points: points.map((p) => p.map(clamp)) })
  }
  return out.sort(byTime)
}

// Iterative simplification favors turning points where a straight chord
// misses the actual motion. On quiet clips visit uncertain and unseen spans.
export function highlights(track, limit = 10) {
  if (!Array.isArray(track) || !Number.isFinite(limit) || limit < 1) return []
  const rows = unique(track.filter(valid))
  limit = Math.floor(limit)
  if (rows.length <= limit || limit === 1) return rows.slice(0, limit)
  const duration = rows.at(-1).t - rows[0].t
  const selected = [rows[0], rows.at(-1)]
  // Favor the actual depth extremum over a nearby large chord residual.
  const turns = rows.map((k, i) => {
    const a = rows[Math.max(0, i - 3)],
      b = rows[Math.min(rows.length - 1, i + 3)]
    return Math.max(
      ...[0, 1].map((j) => {
        const l = k.points[j][1] - a.points[j][1],
          r = k.points[j][1] - b.points[j][1]
        return l * r > 0 ? Math.min(Math.abs(l), Math.abs(r), 0.05) : 0
      }),
    )
  })
  while (selected.length < limit) {
    let best = null,
      score = -1
    for (const [index, k] of rows.entries()) {
      const i = lowerBound(selected, k.t)
      if (selected[i] === k) continue
      const a = selected[i - 1],
        b = selected[i]
      const s = (k.t - a.t) / (b.t - a.t)
      const residual = Math.max(
        ...k.points.map((p, j) => distance(p, mix(a.points[j], b.points[j], s), 1)),
      )
      const d = Math.min(k.t - a.t, b.t - k.t)
      const priority =
        (residual + 1.4 * turns[index] + 0.09 * (1 - quality(k)) + (0.09 * d) / duration) *
        Math.min(1, d / 0.35)
      if (priority > score) {
        score = priority
        best = k
      }
    }
    selected.push(best)
    selected.sort(byTime)
  }
  return selected
}
