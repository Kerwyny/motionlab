import {
  picker,
  angles,
  caption,
  tilt,
  toSubject,
  projection,
  calibratedRotation,
} from './camera.js'
import { Studio } from './studio.js'
import {
  sample,
  fromFrame,
  types,
  currentFrame,
  clamp,
  lerp,
  squatSoles,
  groundedPose,
} from './poses.js'
import { playback } from './playback.js'
import { backRack } from './rig.js'
import { icons, exerciseIcon } from './icons.js'
import { wait, runPose, records } from './engine.js'
import { editor } from './editor.js'
import { reviewBodyPose, applyPoseCorrections } from './pose-review.js'
import { analyze } from './kinematics.js'
const $ = (id) => document.getElementById(id),
  all = (q) => [...document.querySelectorAll(q)],
  visible = (id, v) => ($(id).hidden = !v),
  write = (id, s) => ($(id).textContent = s),
  icon = (id, s) => ($(id).innerHTML = icons[s])
all('[data-i]').forEach((el) => (el.outerHTML = icons[el.dataset.i]))
const stage = new Studio($('model')),
  v = $('film'),
  ov = $('overlay'),
  pen = ov.getContext('2d'),
  scrub = $('timeline')
let camera = null,
  rotation = null,
  recordId = null,
  shotSpec = null,
  soleDirs = null
let series = null,
  filtered = true,
  barMode = 'auto'
const openPicker = picker()
const poseFor = (f) => fromFrame(f, kind, rotation)
const plainView = () => {
  stage.leaveShot()
  stage.reset()
  if (mode === 'review') stage.yaw += camYaw
  else if (['pushup', 'bench'].includes(kind)) stage.yaw = 1.17
}
stage.onLeaveShot = () => {
  $('shot').classList.remove('on')
  $('shot').setAttribute('aria-pressed', 'false')
  visible('shotWarning', false)
}
function setShootingView() {
  if (!camera && mode !== 'review') return
  const ori = angles(camera)
  stage.yaw = ori.yaw
  stage.elev = ori.elev
  stage.zoom = 1
  write('shotWarning', shotSpec?.warning || '')
  visible('shotWarning', !!shotSpec?.warning)
  stage.shot = shotSpec
  $('shot').classList.add('on')
  $('shot').setAttribute('aria-pressed', 'true')
  visible('views', false)
  stage.render()
}
function cameraSummary() {
  write(
    'cameraCaption',
    camera?.heading != null
      ? camera.az + '° · 朝向 ' + camera.heading + '° · ' + camera.height + ' cm'
      : caption(camera),
  )
  write(
    'reviewCamText',
    camera
      ? camera.az +
          '°' +
          (camera.heading != null ? ' · 朝向 ' + camera.heading + '°' : '') +
          ' · ' +
          camera.height +
          ' cm'
      : '自动',
  )
  $('cameraSetting').classList.toggle('configured', !!camera)
  $('reviewCam').title = camera ? caption(camera) + ' · ' + tilt(camera) : '设置拍摄机位'
  visible('shot', mode === 'review' || !!camera)
  visible('modelTag', mode === 'review' || (mode === 'demo' && !!camera))
  write('modelTag', camera ? '拍摄 · ' + caption(camera) + ' · ' + tilt(camera) : '3D 估算')
}
function settingsDialog() {
  if (busy() || mode === 'manual') return
  pause()
  visible('views', false)
  openPicker(camera, kind, analysis?.method === 'manual', (c) => {
    let changed = JSON.stringify(camera) !== JSON.stringify(c)
    camera = c
    if (mode === 'review') {
      if (changed) saved = false
      analysis.camera = c
      arrange()
    } else if (mode === 'demo') prepDemo()
    updateSurface()
    draw()
  })
}
$('cameraSetting').onclick = $('reviewCam').onclick = settingsDialog
$('shot').onclick = setShootingView
function prepDemo() {
  rotation = null
  camYaw = 0
  plainView()
  if (camera) {
    const poses = Array.from({ length: 31 }, (_, i) => sample(kind, i / 30))
    shotSpec = projection(camera, poses, kind, true)
    setShootingView()
  }
}
let kind = 'squat',
  mode = 'demo',
  file = null,
  url = '',
  job = null,
  analysis = null,
  saved = false,
  position = 1.32,
  rate = 1,
  loop = true,
  playing = false,
  tick = 0,
  request = 0,
  toastID,
  loadID = 0,
  side = 0,
  fit,
  camYaw = 0
let busy = () => !!job,
  span = () =>
    mode === 'demo'
      ? [0, 4]
      : mode === 'review'
        ? [analysis.start, analysis.end]
        : mode === 'manual'
          ? marks.range()
          : [0, v.duration || 1]
function toast(msg) {
  clearTimeout(toastID)
  write('snack', msg)
  visible('snack', true)
  toastID = setTimeout(() => visible('snack', false), 4800)
}
function clock(t) {
  let q = Math.max(0, Math.floor(t + 0.000001))
  return String(Math.floor(q / 60)).padStart(2, '0') + ':' + String(q % 60).padStart(2, '0')
}
function updateSurface() {
  const demo = mode === 'demo',
    review = mode === 'review',
    manual = mode === 'manual',
    clip = mode === 'clip'
  document.body.classList.toggle('review', review)
  document.body.classList.toggle('editing', manual)
  visible('refine', review && ['squat', 'deadlift'].includes(kind))
  visible('apiRefine', review && analysis?.method !== 'manual')
  visible('apiReset', review && !!analysis?.apiBaseline)
  document.querySelector('.actions').hidden = !review
  document.querySelector('.secure').hidden = review
  $('viewer').classList.toggle('marking', manual)
  $('viewer').classList.toggle('clipmode', clip)
  visible('settings', !review && !manual)
  visible('original', !demo)
  visible('modelBox', demo || review)
  visible('stats', review)
  visible('stable', review && analysis?.method !== 'manual')
  visible('rigInfo', review)
  if (review) rigSettings()
  visible('fitbar', review && kind === 'squat')
  visible('modes', demo || review)
  visible('manualPanel', manual)
  visible('modelTag', review)
  visible('origTag', !manual)
  visible('replace', clip)
  visible('drop', demo)
  visible('clip', !demo)
  visible('manualTools', clip && ['squat', 'deadlift'].includes(kind))
  visible('manual', clip)
  visible('processing', busy())
  visible('controls', !busy())
  write('hint', types[kind].hint)
  write('title', review ? '分析结果' : manual ? '侧拍标点' : '训练回放')
  write('exercise', types[kind].name)
  write(
    'tag',
    demo
      ? '动作示例'
      : review
        ? analysis.method === 'manual'
          ? '侧拍拟合'
          : '单机位估算'
        : manual
          ? '侧面校正'
          : '视频预览',
  )
  $('go').setAttribute('aria-disabled', String(manual || busy()))
  $('go').disabled = manual || busy()
  for (let b of all('#settings button,#settings input')) b.disabled = manual || busy()
  all('#types button').forEach((b) => {
    b.classList.toggle('active', b.dataset.ex === kind)
    b.setAttribute('aria-pressed', b.dataset.ex === kind)
  })
  $('save').disabled = saved
  $('save').innerHTML =
    icons[saved ? 'check' : 'save'] +
    (saved ? '已保存在本机' : recordId ? '更新本机记录' : '保存到本机')
  visible('muscle', stage.mode === 2)
  write('muscle', types[kind].muscle + ' · 示意')
  cameraSummary()

  requestAnimationFrame(() => {
    stage.resize()
    if (!busy()) draw()
  })
}
for (let k of Object.keys(types)) {
  let b = document.createElement('button')
  b.innerHTML = exerciseIcon(k) + types[k].name
  b.dataset.ex = k
  b.onclick = () => {
    if (mode === 'manual' || busy()) return
    kind = k
    if (mode === 'demo') {
      pause()
      position = k === 'press' ? 0.48 : 1.32
      prepDemo()
    }
    updateSurface()
    draw()
  }
  $('types').append(b)
}
function goView(theta, elev) {
  stage.leaveShot()
  stage.yaw = theta
  stage.elev = elev
  stage.zoom = 1
  stage.render()
  visible('views', false)
}
all('#modes button').forEach(
  (b) =>
    (b.onclick = () => {
      stage.mode = +b.dataset.mode
      all('#modes button').forEach((e) => {
        e.classList.toggle('chosen', b === e)
        e.setAttribute('aria-pressed', e === b)
      })
      visible('muscle', stage.mode === 2)
      stage.render()
    }),
)
$('view').onclick = () => visible('views', $('views').hidden)
all('#views button').forEach(
  (b) => (b.onclick = () => goView(+b.dataset.yaw + (mode === 'review' ? camYaw : 0), 0.04)),
)
$('reset').onclick = () => {
  plainView()
  stage.render()
  visible('views', false)
}
$('lines').onclick = () => {
  stage.trace = !stage.trace
  $('lines').classList.toggle('selected', stage.trace)
  $('lines').setAttribute('aria-pressed', stage.trace)
  draw()
}
function expand(value) {
  $('viewer').classList.toggle('big', value)
  icon('expand', value ? 'minimize' : 'maximize')
  $('expand').title = value ? '缩小查看' : '放大查看'
  $('expand').setAttribute('aria-label', $('expand').title)
}
$('expand').onclick = () => expand(!$('viewer').classList.contains('big'))
document.addEventListener('pointerdown', (e) => {
  if (!$('tools').contains(e.target)) visible('views', false)
})
function playIcon() {
  icon('play', playing ? 'pause' : 'play')
  $('play').setAttribute('aria-label', playing ? '暂停' : '播放')
}
function pause() {
  cancelAnimationFrame(request)
  playing = false
  v.pause()
  playIcon()
}
function seek(t, stop = true) {
  if (busy()) return
  if (stop) pause()
  const [min, max] = span()
  position = clamp(t, min, max)
  if (mode !== 'demo' && v.readyState > 0) {
    if (mode === 'manual') marks.clear()
    v.currentTime = position
  }
  draw()
}
function frame(now) {
  if (!playing) return
  const [min, max] = span()
  if (mode === 'demo') {
    position += (now - tick) * 0.001 * rate
    tick = now
  } else position = v.currentTime
  if (position >= max - 0.003 || (mode !== 'demo' && v.ended)) {
    if (!loop) {
      pause()
      seek(max)
      return
    }
    position = min
    if (mode !== 'demo') {
      v.currentTime = min
      if (v.paused) v.play().catch(() => pause())
    }
  }
  draw()
  request = requestAnimationFrame(frame)
}
async function play() {
  if (playing) {
    pause()
    return
  }
  if (busy() || mode === 'manual') return
  let [min, max] = span()
  if (position >= max - 0.02) seek(min)
  if (mode !== 'demo') {
    v.muted = true
    v.playbackRate = rate
    try {
      await v.play()
    } catch {
      toast('这段视频在当前浏览器无法播放，请尝试 H.264 MP4。')
      return
    }
  }
  tick = performance.now()
  playing = true
  playIcon()
  request = requestAnimationFrame(frame)
}
$('play').onclick = play
$('loop').onclick = () => {
  loop = !loop
  $('loop').classList.toggle('selected', loop)
  $('loop').setAttribute('aria-pressed', loop)
}
$('rate').onchange = (e) => {
  rate = +e.target.value
  v.playbackRate = rate
}
$('prev').onclick = () => seek(position - 0.1)
$('next').onclick = () => seek(position + 0.1)
scrub.oninput = () => seek(+scrub.value)
scrub.onpointerdown = pause
window.addEventListener('keydown', (e) => {
  if ($('cameraDialog').open || $('gptDialog').open) return
  if (!$('sheet').open && e.key === 'Escape') {
    expand(false)
    visible('views', false)
  }
  if (
    busy() ||
    $('sheet').open ||
    ['INPUT', 'SELECT'].includes(e.target.tagName) ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey
  )
    return
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    seek(position + (e.key === 'ArrowRight' ? 0.1 : -0.1))
  }
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') {
    e.preventDefault()
    play()
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause()
})
function draw() {
  if (busy()) return
  const [min, max] = span()
  scrub.min = min
  scrub.max = max
  scrub.value = position
  scrub.style.setProperty('--progress', clamp(((position - min) / (max - min)) * 100, 0, 100) + '%')
  write('time', clock(position))
  write('duration', clock(max))
  if (mode === 'demo') {
    stage.update(sample(kind, position / 4), kind, true)
    visible('missing', false)
    return
  }
  if (mode === 'review') {
    const f = currentFrame(analysis.frames, position),
      level = $('level').checked
    const display = f && series.at(position, filtered, level)
    const blocked = filtered && display && series.blocked[display.idx]
    const rendered = display && !blocked
    visible('missing', !rendered)
    if (!rendered)
      write('missing', blocked ? '关键部位被遮挡，暂停绘制 3D' : '这一帧未识别到完整姿态')
    let id = types[kind].axis[1] + side,
      trail = []
    const samples = !filtered ? series.raw : level ? series.corrected : series.stable
    if (rendered)
      for (let i = display.idx; i >= 0; i--) {
        const q = analysis.frames[i]
        if (q.t > position) continue
        if (
          q.t < position - 1.25 ||
          series.groups[i] !== series.groups[display.idx] ||
          (filtered && series.blocked[i])
        )
          break
        if (q.quality > 0.3) trail.push(samples[i][id])
      }
    trail.reverse()
    const feet = rendered && kind === 'squat' && $('plant').checked && filtered
    let pose = rendered ? (filtered ? display.pose : poseFor(f)) : null
    const mix =
      !pose || kind !== 'squat'
        ? 0
        : barMode === 'on'
          ? 1
          : barMode === 'auto' && filtered
            ? display.mix
            : 0
    stage.bar = mix > 0.5
    if (mix > 0) pose = backRack(pose, mix, series.bar.grip, series.dim)
    const fittedFeet = feet && Math.abs(pose[27][1] - pose[28][1]) < 0.115
    if (fittedFeet) pose = groundedPose(pose, soleDirs)
    stage.update(pose, kind, false, {
      side,
      angle: f?.angle,
      trail,
      fit,
      feet: fittedFeet,
      fitted: filtered,
      refYaw: camYaw,
    })
    const state = !rendered
      ? '3D 暂不可用'
      : filtered
        ? series.profile
          ? '侧拍拟合 · 远侧为镜像示意'
          : stage.bar
            ? '背杠与手臂按肩位拟合'
            : kind === 'squat' && series.anchored[display.idx]?.blend >= 0.99
              ? '双脚支撑 · 骨长固定'
              : '全程采用同一套骨长'
        : analysis.method === 'manual'
          ? '侧拍标点插值'
          : '原始姿态估算'
    if ($('poseStatus').textContent !== state) write('poseStatus', state)
    write('angle', f?.angle != null ? Math.round(f.angle) + '°' : '—')
    const axis = f && rotation ? poseFor(f) : null
    const turned = axis && axis[11][0] - axis[12][0] < 0.1
    write(
      'quality',
      analysis.method === 'manual'
        ? '侧面标点插值'
        : !f
          ? '未检测到姿态'
          : blocked
            ? '遮挡严重，请看原片'
            : turned
              ? '朝向变化较大，请对照原片'
              : f.quality < 0.52
                ? '遮挡或识别不稳'
                : f.source === 'image'
                  ? '画面投影估算'
                  : '三维姿态估算',
    )
    overlay(f)
    drawChart()
    ;[...$('reps').children].forEach((b, i) =>
      b.classList.toggle(
        'active',
        position >= analysis.reps[i].start && position <= analysis.reps[i].end,
      ),
    )
  } else {
    overlay(null)
  }
}
function rect() {
  let w = ov.clientWidth,
    h = ov.clientHeight,
    scale = Math.min(w / (v.videoWidth || 1), h / (v.videoHeight || 1)),
    x = v.videoWidth * scale,
    y = v.videoHeight * scale
  return [(w - x) / 2, (h - y) / 2, x, y]
}
function setCanvas(c, ctx) {
  let s = Math.min(devicePixelRatio, 2),
    w = c.clientWidth,
    h = c.clientHeight
  if (c.width !== Math.round(s * w) || c.height !== Math.round(s * h)) {
    c.width = Math.round(s * w)
    c.height = Math.round(s * h)
  }
  ctx.setTransform(s, 0, 0, s, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return [w, h]
}
function overlay(f) {
  setCanvas(ov, pen)
  if ((!f && mode !== 'manual') || (mode !== 'manual' && !stage.trace)) return
  const [l, t, w, h] = rect(),
    xy = (a) => [l + a.x * w, t + a.y * h],
    line = (a, b, color, sz) => {
      pen.lineWidth = sz
      pen.strokeStyle = color
      pen.beginPath()
      pen.moveTo(...a)
      pen.lineTo(...b)
      pen.stroke()
    },
    dot = (p, c, r) => {
      pen.beginPath()
      pen.arc(...p, r, 0, Math.PI * 2)
      pen.fillStyle = c
      pen.fill()
      pen.lineWidth = 1.4
      pen.strokeStyle = '#122118'
      pen.stroke()
    }
  if (mode === 'manual') {
    marks.screen()
    return
  }
  const indices = types[kind].axis.map((i) => i + side),
    id = indices[1]
  let last = null
  for (let q of analysis.frames) {
    if (q.t < position - 1.25 || q.t > position) continue
    if (last && q.t - last.t < 0.24 && q.quality > 0.35)
      line(xy(last.lm[id]), xy(q.lm[id]), '#d4ff7e', 2.4)
    last = q.quality > 0.35 ? q : null
  }
  for (let [a, b] of [
    [11, 12],
    [11, 23],
    [12, 24],
    [23, 24],
    [11, 13],
    [13, 15],
    [12, 14],
    [14, 16],
    [23, 25],
    [25, 27],
    [24, 26],
    [26, 28],
    [27, 31],
    [28, 32],
  ]) {
    if (Math.min(f.lm[a].visibility, f.lm[b].visibility) < 0.32) continue
    let high = indices.includes(a) && indices.includes(b),
      c = high ? '#c6fb6e' : '#79e2dfda'
    line(xy(f.lm[a]), xy(f.lm[b]), '#15232a60', 4.6)
    line(xy(f.lm[a]), xy(f.lm[b]), c, high ? 2.6 : 1.7)
    dot(xy(f.lm[a]), c, high ? 4.5 : 3)
    dot(xy(f.lm[b]), c, high ? 4.5 : 3)
  }
}
new ResizeObserver(() => {
  if (mode !== 'demo' && !busy()) draw()
}).observe($('original'))
const graph = $('chart'),
  gx = graph.getContext('2d')
function drawChart() {
  const [w, h] = setCanvas(graph, gx)
  if (!w) return
  const { frames, reps, start, end } = analysis,
    X = (t) => 33 + ((w - 43) * (t - start)) / (end - start),
    Y = (a) => h - 11 - ((h - 23) * a) / 180
  gx.font = '12px system-ui'
  gx.fillStyle = '#a3a9b1'
  for (let a of [0, 90, 180]) {
    gx.fillText(a + '°', 0, Y(a) + 4)
    gx.fillStyle = '#333a3f'
    gx.fillRect(33, Y(a), w - 43, 1)
    gx.fillStyle = '#a3a9b1'
  }
  for (let r of reps) {
    gx.fillStyle = '#c6ff600c'
    gx.fillRect(X(r.start), 8, X(r.end) - X(r.start), h - 16)
  }
  let last = -5
  gx.beginPath()
  for (let f of frames) {
    if (f.angle == null || f.quality < 0.33) continue
    let p = [X(f.t), Y(f.angle)]
    if (f.t - last > 0.27) gx.moveTo(...p)
    else gx.lineTo(...p)
    last = f.t
  }
  gx.strokeStyle = '#c1fa61'
  gx.lineWidth = 2
  gx.stroke()
  gx.fillStyle = 'white'
  gx.fillRect(X(position), 4, 1.4, h - 8)
}
function chartSeek(e) {
  let ratio = (e.clientX - graph.getBoundingClientRect().left - 33) / (graph.clientWidth - 43)
  seek(lerp(...span(), ratio))
}
graph.onpointerdown = (e) => {
  graph.setPointerCapture(e.pointerId)
  chartSeek(e)
}
graph.onpointermove = (e) => {
  if (graph.hasPointerCapture(e.pointerId)) chartSeek(e)
}
function rigSettings() {
  const manual = analysis.method === 'manual'
  const auto = barMode === 'auto' && series.bar.auto && filtered
  $('stable').setAttribute('aria-pressed', String(filtered))
  write('stable', filtered ? '稳定骨架' : '原始估算')
  $('fitbar').setAttribute('aria-pressed', String(barMode === 'on' || auto))
  write('fitbar', auto ? '自动背杠' : '背杠拟合')
  visible('plantRow', filtered && kind === 'squat')
  const correction = series.profile?.bias ?? series.bar.bias
  visible('levelRow', filtered && !!correction)
  write('levelName', '站姿校准 ' + (correction >= 0 ? '+' : '') + correction.toFixed(1) + '°')
  const notes = []
  if (filtered && series.profile)
    notes.push(
      '侧拍遮挡较多，用清晰侧的关节驱动双腿，不能判断左右差异。' +
        (correction && $('level').checked ? '以站立时肩踝连线为竖直参考。' : ''),
    )
  if (filtered && series.bar.bias > 0 && $('level').checked)
    notes.push('站姿校准假设站直时躯干接近竖直。')
  if (filtered && kind === 'squat' && $('plant').checked) notes.push('抬跟请对照原片。')
  if (auto) notes.push('背杠按握姿推测。')
  if (filtered) notes.push('点击「稳定骨架」对照原始估算。')
  if (manual)
    notes.push(
      analysis.marks?.pin ? '侧拍标点拟合 · 已固定踝点，无法判断脚部移动。' : '侧拍标点拟合。',
    )
  write('rigHelp', notes.join(''))
  visible('rigHelp', notes.length > 0)
}
$('stable').onclick = () => {
  filtered = !filtered
  if (!filtered && barMode === 'on') barMode = 'auto'
  rigSettings()
  draw()
}
$('level').onchange = () => {
  rigSettings()
  draw()
}
$('plant').onchange = () => {
  rigSettings()
  draw()
}
$('fitbar').onclick = () => {
  barMode = $('fitbar').getAttribute('aria-pressed') === 'true' ? 'off' : 'on'
  if (barMode === 'on') {
    if (analysis.method !== 'manual') filtered = true
    toast('按肩部位置拟合背杠与手臂，不改变原视频标点。')
  }
  rigSettings()
  draw()
}
function arrange() {
  const { frames, reps, method } = analysis
  const centered = frames.filter(
      (f) =>
        f.lm[11].visibility > 0.6 &&
        f.lm[12].visibility > 0.6 &&
        (!reps.length || (f.t >= reps[0].start && f.t <= reps.at(-1).end)),
    ),
    sum = centered.length ? centered : frames
  const automatic = Math.atan2(
    sum.reduce((a, f) => a + f.w[12].z - f.w[11].z, 0),
    sum.reduce((a, f) => a + f.w[11].x - f.w[12].x, 0),
  )
  // A manual trace is defined in a sagittal plane. First place it in the
  // subject frame using its visible side; do not apply the camera pitch twice.
  rotation = camera
    ? method === 'manual'
      ? toSubject({ yaw: -automatic, elev: 0 })
      : calibratedRotation(camera, sum)
    : null
  camYaw = camera ? 0 : automatic
  const quant = (a, r) => a.sort((a, b) => a - b)[Math.floor((a.length - 1) * r)]
  const poses = frames.map(poseFor)
  series = playback(
    frames,
    poses,
    kind,
    camYaw,
    method === 'manual',
    v.videoWidth / v.videoHeight || 1,
  )
  if (series.profile) side = series.profile.side
  const usable = series.corrected.filter((_, i) => !series.blocked[i])
  const viewPoses = usable.length ? usable : poses
  const range = viewPoses.map((p) => Math.max(...p.map((q) => q[1]))),
    min = viewPoses.map((p) => Math.min(...p.map((q) => q[1]))),
    r = viewPoses.map((p) => Math.max(...p.map((q) => Math.hypot(q[0], q[2]))))
  soleDirs = kind === 'squat' ? squatSoles(poses, camYaw) : null
  if (series.profile) {
    const d = soleDirs[series.profile.side]
    const toeOut = clamp(
      (Math.abs(Math.atan2(d[0], d[2]) + camYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI,
      -0.38,
      0.38,
    )
    soleDirs = [Math.abs(toeOut), -Math.abs(toeOut)].map((a) => [
      Math.sin(a - camYaw),
      0,
      Math.cos(a - camYaw),
    ])
  }
  const low = quant(min, 0.05),
    high = quant(range, 0.95)
  fit = {
    cy: (low + high) / 2,
    h: Math.max(1.2, high - low + 0.48),
    width: Math.max(1.36, quant(r, 0.93) * 2 + 0.42),
  }
  shotSpec = camera ? projection(camera, viewPoses, kind, false) : null
  if (camera) setShootingView()
  else plainView()
}
function result(data) {
  stage.bar = false
  barMode = 'auto'
  filtered = data.method !== 'manual'
  $('level').checked = true
  $('plant').checked = true
  analysis = data
  mode = 'review'
  pause()
  expand(false)
  let { frames, reps, label, method } = data
  let focus = types[kind].axis[1]
  let confidence = (s) => frames.reduce((a, f) => a + (f.lm[focus + s].visibility || 0), 0)
  side = confidence(1) > confidence(0) ? 1 : 0
  data.camera = camera
  arrange()
  write('label', label)
  write(
    'repsLabel',
    reps.length ? '估计 ' + reps.length + ' 次 · 点击定位' : '未识别出完整重复，可拖动曲线逐帧查看',
  )
  $('reps').replaceChildren()
  reps.forEach((q, i) => {
    let b = document.createElement('button')
    b.textContent = '第 ' + (i + 1) + ' 次'
    b.onclick = () => seek(q.peak)
    $('reps').append(b)
  })
  write(
    'note',
    method === 'manual'
      ? '按标点帧插值。另一侧肢体、前后深度和手臂均为示意。'
      : '识别到 ' +
          frames.length +
          ' / ' +
          data.count +
          ' 个采样帧。关节夹角取可见两侧的加权估计，伸直约为 180°。单机位的深度、遮挡处和计次可能有误。' +
          ' 肌群着色只标示部位，不代表实际发力。',
  )
  if (method !== 'manual')
    $('note').textContent += ' 图表沿用识别结果。模型旁显示拟合后单侧的夹角，两者可能不同。'
  if (data.apiBaseline)
    $('note').textContent += ' 已应用复核标点。三维仅按原估算的深度和投影比例近似调整；未测得新的深度。可恢复原始回放。'
  ov.style.pointerEvents = 'none'
  visible('play', true)
  updateSurface()
  seek(reps[0]?.start ?? frames[0].t)
  window.scrollTo(0, 0)
}
function clearVideo() {
  pause()
  marks.dispose()
  loadID++
  if (url) URL.revokeObjectURL(url)
  url = ''
  file = null
  analysis = null
  series = null
  saved = false
  recordId = null
  v.removeAttribute('src')
  v.load()
}
function reset() {
  if (busy()) return
  clearVideo()
  mode = 'demo'
  position = 1.32
  prepDemo()
  expand(false)
  updateSurface()
  draw()
}
async function openFile(blob, filename = blob?.name, prior = null) {
  if (!blob || busy()) return
  if (!blob.type.startsWith('video/') && !/\.(mp4|m4v|mov|webm)$/i.test(filename))
    return toast('请选择视频文件。')
  clearVideo()
  let id = loadID
  file = blob
  url = URL.createObjectURL(blob)
  try {
    const ready = wait(v, 'loadedmetadata', 18000)
    v.src = url
    v.muted = true
    v.load()
    await ready
    if (id !== loadID) return
    if (!Number.isFinite(v.duration) || !v.videoWidth || v.duration < 0.5)
      throw new Error('请使用长度至少 0.5 秒、能在浏览器中播放的视频。')
    write('filename', filename)
    $('start').value = 0
    $('end').value = $('start').max = $('end').max = +v.duration.toFixed(3)
    if (prior) {
      saved = true
      kind = prior.kind
      recordId = prior.id
      camera = prior.analysis.camera || null
      result(prior.analysis)
      return
    }
    mode = 'clip'
    position = 0
    updateSurface()
    seek(Math.min(0.12, v.duration * 0.1))
    if (innerWidth < 840) $('clip').scrollIntoView({ block: 'start', behavior: 'smooth' })
  } catch (e) {
    if (id === loadID) {
      reset()
      toast(e.message)
    }
  }
}
$('drop').onclick = $('replace').onclick = () => $('file').click()
$('file').onchange = (e) => {
  let f = e.target.files[0]
  e.target.value = ''
  openFile(f)
}
$('remove').onclick = reset
for (let event of ['dragover', 'dragenter', 'dragleave', 'drop'])
  $('drop').addEventListener(event, (e) => {
    e.preventDefault()
    $('drop').classList.toggle('drag', event === 'dragover' || event === 'dragenter')
    if (event === 'drop') openFile(e.dataTransfer.files[0])
  })
for (let id of ['start', 'end'])
  $(id).onchange = () => {
    if (!file) return
    let a = clamp(+$(id).value, 0, v.duration)
    $(id).value = +a.toFixed(3)
    seek(a)
  }
$('markA').onclick = () => ($('start').value = position.toFixed(2))
$('markB').onclick = () => ($('end').value = position.toFixed(2))
async function detect(sideView = false) {
  if (!file) {
    $('file').click()
    return
  }
  if (busy() || mode !== 'clip') return
  let start = +$('start').value,
    end = Math.min(+$('end').value, v.duration)
  if (!Number.isFinite(start + end) || start < 0 || end - start < 0.5)
    return toast('请检查起点和终点，至少保留 0.5 秒。')
  pause()
  let before = position
  job = new AbortController()
  const sig = job.signal
  updateSurface()
  if (innerWidth < 840) $('viewer').scrollIntoView({ block: 'center', behavior: 'smooth' })
  const update = (n, sub) => {
    write('phase', n ? '正在识别姿态  ' + Math.round(n * 100) + '%' : '正在准备模型')
    $('progress').value = n * 100
    write('detail', sub)
  }
  try {
    const data = await runPose(v, start, end, kind, update, sig)
    if (!sig.aborted) {
      job = null
      if (sideView) startMarks(data)
      else result(data)
      return
    }
  } catch (e) {
    if (!sig.aborted) {
      console.warn(e)
      toast(e.message.length < 105 ? e.message : '处理失败，请缩短视频后重试。')
    }
  }
  job = null
  if (sideView && !sig.aborted) {
    startMarks({ start, end })
    return
  }
  updateSurface()
  seek(before)
}
$('cancel').onclick = () => {
  job?.abort()
  write('phase', '正在停止')
}
$('go').onclick = () => detect()
$('manual').onclick = () => detect(true)
$('emptyMarks').onclick = () => {
  const start = +$('start').value,
    end = Math.min(v.duration, +$('end').value)
  if (!Number.isFinite(start + end) || start < 0 || end - start < 0.5)
    return toast('请至少保留 0.5 秒。')
  startMarks({ start, end })
}
$('refine').onclick = () => {
  if (mode === 'review') startMarks(analysis)
}
$('apiRefine').onclick = () => {
  if (mode !== 'review' || analysis.method === 'manual') return
  pause()
  const prior = analysis
  reviewBodyPose({ video: v, exercise: kind, frames: prior.frames, position, commit: (edits) => {
    if (analysis !== prior || mode !== 'review') return
    const aspect = v.videoWidth / v.videoHeight || 1
    const corrected = applyPoseCorrections(prior.frames, edits, aspect)
    if (!corrected.count) return toast('没有新的有效修正。')
    const at = position
    saved = false
    result({ ...prior, ...analyze(corrected.frames.map(f => ({ ...f, aspect })), kind, { prefiltered: true }),
      apiBaseline: prior.apiBaseline || { frames: prior.frames, reps: prior.reps, label: prior.label } })
    seek(at)
    toast('已应用 ' + corrected.count + ' 个关键帧关节点修正。' + (corrected.scale ? '' : '无法可靠估计投影比例，仅修正二维标点。'))
  } })
}
$('apiReset').onclick = () => {
  if (mode !== 'review' || !analysis.apiBaseline) return
  const { apiBaseline, ...rest } = analysis
  const at = position
  saved = false
  result({ ...rest, ...apiBaseline })
  seek(at)
  toast('已恢复原始姿态回放。')
}
let previous
const marks = editor({
  video: v,
  overlay: ov,
  rect,
  draw,
  seek,
  time: () => position,
  active: () => mode === 'manual',
  toast,
  finish: (data) => {
    const at = position
    saved = false
    result(data)
    seek(at)
  },
})
function startMarks(data) {
  pause()
  previous = { mode, position }
  mode = 'manual'
  let [start, end] = data.marks?.range || [data.start, data.end]
  marks.open({ kind, start, end, frames: data.frames, marks: data.marks })
  visible('play', false)
  updateSurface()
  seek(
    previous.mode === 'review' ? position : (data.reps?.[0]?.peak ?? data.frames?.[0]?.t ?? start),
  )
  $('viewer').scrollIntoView({ block: 'center' })
}
$('abort').onclick = () => {
  mode = previous.mode
  ov.style.pointerEvents = 'none'
  visible('play', true)
  marks.dispose()
  updateSurface()
  seek(previous.position)
}
function dialog(title, html) {
  pause()
  write('dialogTitle', title)
  $('content').innerHTML = html
  if (!$('sheet').open) $('sheet').showModal()
}
$('close').onclick = () => $('sheet').close()
$('help').onclick = () =>
  dialog(
    '用一部手机拍摄',
    '<p><strong>固定手机，拍到全身。</strong> 尽量用 1× 镜头，避开杠铃片、立柱和经过的人。每组单独拍，保留站稳和动作结束的画面。</p><p><strong>' +
      types[kind].name +
      '。</strong> ' +
      types[kind].hint +
      '</p><p><strong>拍摄机位。</strong> 你的正前方为 0°，右侧 90°，背后 180°，左侧 270°。卧推和俯卧撑以站立时的身体朝向为准。长凳或地面放置手机时，输入实际镜头离地高度和机位距离。拖动白色箭头可单独调整镜头朝向。例如，手机在左前方，镜头朝图上正下方，就选「南」或输入 180°。选「自动对准」可让镜头跟随位置指向人物。北代表你面朝的方向。模型按整组肩、髋的方向对齐，视野宽度自动适配。更改机位不影响关节夹角和计次。</p><p>选择原片后，拖动时间轴设定起点和终点。侧拍深蹲和硬拉可选「侧拍自动标点」。拖动关节点微调，或点「GPT 辅助标点」复核选定截图。</p><p>单个镜头会丢失深度信息。旋转后的视角、关节角和重复次数均为估计。肌群模式标示常见参与部位，不测量肌肉激活。自动分析追踪人体，深蹲的「背杠拟合」按肩部位置推算杠铃和手臂，仅用于展示。</p><p class="fine">自动追踪在本机完成。仅在你主动分享时，GPT 才能看到选定的画面与坐标。点击保存后，原视频与分析数据会留在这个浏览器的本机记录里。</p>',
  )
function fresh() {
  if (job || mode === 'demo') return
  if (mode !== 'review' || saved) {
    reset()
    return
  }
  dialog(
    '新建分析',
    '<p>当前结果还没有保存。新建分析会关闭这次回放，手机或电脑中的原视频不受影响。</p><button id="discard" class="small">关闭当前回放并继续</button>',
  )
  $('discard').onclick = () => {
    $('sheet').close()
    reset()
  }
}
$('home').onclick = () => {
  if (mode === 'manual') $('abort').click()
  else fresh()
}
$('fresh').onclick = fresh
$('save').onclick = async () => {
  if (!analysis || saved) return
  const id = recordId || String(Date.now()),
    data = analysis,
    camAtSave = camera
  $('save').disabled = true
  try {
    await records('save', id, {
      meta: {
        id,
        name: $('filename').textContent,
        kind,
        time: Date.now(),
        n: data.reps.length,
        camera,
      },
      take: { file, kind, analysis: data },
    })
    if (data === analysis) {
      recordId = id
      saved = camAtSave === camera
      updateSurface()
    }
    toast('已保存原视频和回放，可从「本机记录」重新打开。')
  } catch (e) {
    $('save').disabled = false
    toast('无法保存，请检查浏览器的本机存储权限或可用空间。')
  }
}
async function history() {
  if (job || mode === 'manual') return
  let recordsList
  try {
    recordsList = await records('all')
  } catch {
    return toast('浏览器无法读取本机存储，请检查隐私设置。')
  }
  dialog('本机记录', '<p>仅此设备的当前浏览器可见。清除网站数据会删除已保存的回放。</p>')
  if (!recordsList.length)
    $('content').insertAdjacentHTML(
      'beforeend',
      '<p><strong>还没有保存的回放</strong></p><p>分析结束后点击「保存到本机」，下次就能直接打开。</p>',
    )
  for (let meta of recordsList.reverse()) {
    let a = document.createElement('article')
    a.className = 'between'
    a.innerHTML =
      '<button class="record"><strong></strong><span></span></button><button class="icon" aria-label="删除记录">' +
      icons['trash-2'] +
      '</button>'
    a.querySelector('strong').textContent =
      types[meta.kind].name +
      ' · ' +
      meta.n +
      ' 次' +
      (meta.camera ? ' · ' + caption(meta.camera) : '')
    a.querySelector('span').textContent =
      new Date(meta.time).toLocaleDateString('zh-CN') + '   ' + meta.name
    const open = async () => {
      try {
        const data = await records('read', meta.id)
        $('sheet').close()
        if (!data) throw Error()
        await openFile(data.file, meta.name, { ...data, id: meta.id })
      } catch {
        toast('当前记录无法打开。')
      }
    }
    a.firstChild.onclick = () => {
      if (!saved && mode === 'review') {
        dialog(
          '打开记录',
          '<p>当前未保存的回放将被关闭。</p><button class="small" id="loadSaved">继续打开</button>',
        )
        $('loadSaved').onclick = open
      } else open()
    }
    a.lastChild.onclick = () => {
      dialog(
        '删除这条本机记录？',
        '<p>将删除此网站保存的视频副本和回放数据，设备上的原文件不受影响。</p><button id="confirmDel" class="small">确认删除</button>',
      )
      $('confirmDel').onclick = async () => {
        try {
          await records('delete', meta.id)
          if (recordId === meta.id) {
            recordId = null
            saved = false
            updateSurface()
          }
          history()
        } catch {
          $('sheet').close()
          toast('删除失败，请重试。')
        }
      }
    }
    $('content').append(a)
  }
}
$('history').onclick = history
updateSurface()
draw()
playIcon()
