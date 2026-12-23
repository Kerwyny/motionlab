import { autoTrack, highlights, combine, atTime } from './landmarks.js'
import { askGPT } from './suggest.js'
import { manualSamples } from './manual.js'
import { analyze } from './kinematics.js'

const $ = (id) => document.getElementById(id)
const names = ['肩', '髋', '膝', '踝']
const color = { auto: '#74e8df', manual: '#c1fa61', gpt: '#d4abff', interp: '#ffd181' }
const origin = { auto: '本机追踪', manual: '手动修正', gpt: 'GPT 建议', interp: '帧间估计' }
const near = (a, b) => Math.abs(a - b) <= 0.04000001
const inside = (n) => Math.min(1, Math.max(0, n))

// Keep a pristine observation track. The review can be reopened and edited
// without running the detector again, including after an IndexedDB reload.
export function editor({ video, overlay, rect, draw, seek, time, active, toast, finish }) {
  let pin = null,
    base = [],
    edits = [],
    merged = [],
    undo = [],
    partial = [],
    drag = null,
    redraw = false,
    range,
    exercise,
    focus = [],
    original = false
  const aspect = () => video.videoWidth / video.videoHeight
  const current = () => atTime(merged, time())
  function clear() {
    partial = []
    drag = null
    redraw = false
    original = false
  }
  function changed() {
    merged = combine(base, edits, pin)
    focus = highlights(base, 10)
      .filter((k) => !edits.some((e) => near(e.t, k.t)))
      .concat(edits)
      .sort((a, b) => a.t - b.t)
    $('keys').replaceChildren(
      ...focus.map((k) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.textContent = k.t.toFixed(1) + ' s'
        b.style.setProperty('--mark', color[k.source])
        b.title = origin[k.source] + ' · ' + k.t.toFixed(2) + ' 秒'
        b.onclick = () => seek(k.t)
        return b
      }),
    )
    clear()
  }
  function open({ frames = [], marks, start, end, kind }) {
    range = [start, end]
    pin = marks?.pin || null
    exercise = kind
    base = marks?.base ?? autoTrack(frames, aspect())
    edits = marks?.edits?.slice() || []
    undo = []
    changed()
    overlay.style.pointerEvents = 'auto'
    overlay.style.cursor = 'crosshair'
    if (!base.length && !edits.length)
      toast('可以用 GPT 辅助，或在几个关键帧上依次点肩、髋、膝、踝。')
    return base.length
  }
  function remember() {
    undo.push({ edits, pin, t: time() })
    if (undo.length > 60) undo.shift()
  }
  function commit(add) {
    const rows = add.filter(
      (k) => k.source !== 'gpt' || !edits.some((e) => e.source === 'manual' && near(e.t, k.t)),
    )
    if (!rows.length) return toast('已保留你的手动修正。')
    remember()
    edits = edits.filter((k) => !rows.some((p) => near(k.t, p.t))).concat(rows)
    changed()
    seek(rows[0].t)
  }
  function screen() {
    const frame = current()
    const pts = drag?.points || (redraw || partial.length ? partial : frame?.points || [])
    const source = drag || redraw || partial.length ? 'manual' : frame?.source
    const reference = atTime(base, time())
    const [l, t, w, h] = rect(),
      ctx = overlay.getContext('2d')
    function paint(points, c, ref = false) {
      ctx.save()
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      const pixels = points.map(([x, y]) => [l + x * w, t + y * h])
      ctx.beginPath()
      pixels.forEach((p) => ctx.lineTo(...p))
      if (ref) ctx.setLineDash([4, 5])
      ctx.strokeStyle = '#091017bb'
      ctx.lineWidth = 5
      ctx.stroke()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = c
      ctx.stroke()
      ctx.setLineDash([])
      pixels.forEach(([x, y], i) => {
        ctx.beginPath()
        ctx.arc(x, y, ref ? 4 : drag?.index === i ? 9 : 6, 0, Math.PI * 2)
        ctx.fillStyle = c
        ctx.fill()
        ctx.strokeStyle = '#141a1b'
        ctx.lineWidth = 1.7
        ctx.stroke()
        if (!ref) {
          const labelX = x > w + l - 46 ? x - 33 : x + 11
          const labelY = Math.max(10, Math.min(t + h - 11, y))
          ctx.font = 'bold 13px sans-serif'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = '#081115d9'
          ctx.fillRect(labelX - 4, labelY - 10, 21, 20)
          ctx.fillStyle = c
          ctx.fillText(names[i], labelX, labelY + 1)
        }
      })
      ctx.restore()
    }
    if (original && reference) paint(reference.points, color.auto, true)
    paint(pts, color[source] || color.manual)
    const ready = pts.length === 4
    $('pointStep').textContent = ready
      ? origin[source] + ' · ' + time().toFixed(2) + ' s'
      : '点同一侧的' + names[pts.length] + '关节'
    $('pointStep').style.color = color[source] || color.manual
    $('markCount').textContent = '自动 ' + base.length + ' 帧 · 已校正 ' + edits.length + ' 帧'
    $('undo').disabled = !undo.length && !partial.length && !redraw
    $('resetMarks').disabled = !edits.some((k) => near(k.t, time())) && !partial.length && !redraw
    $('pinAnkle').disabled = !ready && !pin
    $('pinAnkle').setAttribute('aria-pressed', String(!!pin))
    $('pinAnkle').textContent = pin ? '踝点已固定' : '固定踝点'
    $('replaceMarks').disabled = !ready
    $('originalMarks').disabled = !reference
    $('originalMarks').setAttribute('aria-pressed', String(original))
    $('apply').disabled =
      merged.length < 3 || merged.at(-1).t - merged[0].t < 0.29 || !!partial.length || redraw
    $('suggest').disabled = !!partial.length || redraw
    $('keyStrip').hidden = !focus.length
    for (let i = 0; i < focus.length; i++)
      $('keys').children[i].classList.toggle('current', near(focus[i].t, time()))
  }
  function coords(e) {
    const [l, t, w, h] = rect(),
      b = overlay.getBoundingClientRect()
    return [(e.clientX - b.left - l) / w, (e.clientY - b.top - t) / h]
  }
  overlay.onpointerdown = (e) => {
    if (!active() || drag || !e.isPrimary || e.button !== 0) return
    const p = coords(e),
      frame = current()
    if (!redraw && !partial.length && frame) {
      const [, , w, h] = rect()
      const d = frame.points.map(([x, y]) => Math.hypot((p[0] - x) * w, (p[1] - y) * h))
      const i = d.indexOf(Math.min(...d))
      if (d[i] > (e.pointerType === 'mouse' ? 19 : 31))
        return toast('拖动关节点可微调位置，重标整帧请点「重标」。')
      if (pin && i === 3) return toast('踝点已固定。先点「踝点已固定」解除，再拖动调整。')
      drag = { points: frame.points.map((q) => q.slice()), index: i, p, id: e.pointerId }
      overlay.setPointerCapture(e.pointerId)
      draw()
      return
    }
    if (p.some((n) => n < 0 || n > 1)) return
    if (partial.length && Math.hypot(partial.at(-1)[0] - p[0], partial.at(-1)[1] - p[1]) < 0.008)
      return toast('两个关节太近，请重新点选。')
    partial.push(p)
    if (pin && partial.length === 3) partial.push(pin.slice())
    if (partial.length === 4) commit([{ t: time(), points: partial, source: 'manual' }])
    else draw()
  }
  overlay.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const p = coords(e)
    // Use the change in position to prevent jumps under a fingertip.
    drag.points[drag.index] = current().points[drag.index].map((x, i) =>
      inside(x + p[i] - drag.p[i]),
    )
    drag.moved = true
    draw()
  }
  overlay.onpointerup = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    const done = drag
    drag = null
    if (done.moved) commit([{ t: time(), points: done.points, source: 'manual' }])
    else draw()
  }
  overlay.onpointercancel = overlay.onlostpointercapture = () => {
    if (drag) {
      drag = null
      draw()
    }
  }
  $('undo').onclick = () => {
    if (partial.length) {
      partial.pop()
      draw()
    } else if (redraw) {
      clear()
      draw()
    } else if (undo.length) {
      const last = undo.pop()
      pin = last.pin
      edits = last.edits
      changed()
      seek(last.t)
    }
  }
  $('pinAnkle').onclick = () => {
    if (!pin && !current()) return
    remember()
    pin = pin ? null : current().points[3].slice()
    changed()
    draw()
    toast(pin ? '已将此踝点用于整段。再次点击可解除。' : '已恢复各帧踝点。')
  }
  $('replaceMarks').onclick = () => {
    clear()
    redraw = true
    draw()
  }
  $('resetMarks').onclick = () => {
    if (!redraw && !partial.length) {
      remember()
      edits = edits.filter((k) => !near(k.t, time()))
      changed()
    }
    clear()
    draw()
  }
  $('originalMarks').onclick = () => {
    original = !original
    draw()
  }
  $('suggest').onclick = () => {
    const times = highlights(merged, 6).map((k) => k.t)
    if (times.length < 3) {
      const [a, b] = range
      for (let i = 0; i < 5; i++) times.push(a + ((b - a - 0.02) * i) / 4)
    }
    const candidates = [time(), ...times.filter((t) => Math.abs(time() - t) > 0.08)]
      .filter((t, i, all) => !all.slice(0, i).some((v) => near(t, v)))
      .slice(0, 7)
    askGPT({
      video,
      exercise,
      items: candidates.map((t) => ({
        t,
        points: atTime(merged, t)?.points || null,
        locked: edits.some((e) => near(e.t, t) && e.source === 'manual'),
      })),
      commit,
    })
  }
  $('apply').onclick = () => {
    let samples = manualSamples(merged, aspect(), exercise)
    if (base.length) {
      // Leave long tracking losses blank. An explicit pair of hand-drawn
      // anchors can still define a deliberate interpolation over that span.
      let i = 0
      samples = samples.filter((s) => {
        while (i + 1 < merged.length && merged[i + 1].t <= s.t + 1e-7) i++
        const a = merged[i],
          b = merged[i + 1]
        return (
          !b ||
          b.t - a.t < 0.55 ||
          near(a.t, s.t) ||
          near(b.t, s.t) ||
          (a.source !== 'auto' && b.source !== 'auto')
        )
      })
    }
    if (samples.length < 4) return toast('有效标点不足，请再选择几个相隔较远的动作时刻。')
    const data = analyze(samples, exercise, { prefiltered: true })
    finish({
      ...data,
      start: samples[0].t,
      end: samples.at(-1).t,
      method: 'manual',
      count: samples.length,
      marks: { base, edits, range, pin },
    })
  }
  return {
    open,
    screen,
    clear,
    range: () => range,
    dispose() {
      base = []
      edits = []
      merged = []
      focus = []
      undo = []
      $('keys').replaceChildren()
      clear()
    },
  }
}
