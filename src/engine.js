import { analyze } from './kinematics.js'
export const wait = (v, event, ms = 10000) =>
  new Promise((res, rej) => {
    let timeout = setTimeout(() => finish(false), ms)
    function finish(ok) {
      clearTimeout(timeout)
      v.removeEventListener(event, good)
      v.removeEventListener('error', bad)
      ok
        ? res()
        : rej(new Error('视频没有成功解码。可尝试换成 H.264 编码的 MP4，或用录制视频的手机打开。'))
    }
    function good() {
      finish(true)
    }
    function bad() {
      finish(false)
    }
    v.addEventListener(event, good)
    v.addEventListener('error', bad)
  })
async function seek(v, t) {
  if (!v.seeking && Math.abs(t - v.currentTime) < 0.001 && v.readyState >= 2) return
  let ready = wait(v, 'seeked')
  v.currentTime = t
  await ready
}
export async function runPose(v, start, end, ex, progress, signal) {
  let detector
  const check = () => {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError')
  }
  try {
    progress(0, '首次使用需要加载姿态模型')
    try {
      const base = new URL('./vendor/mp/', import.meta.url).href
      const { FilesetResolver, PoseLandmarker } = await import('./vendor/mp/vision_bundle.mjs')
      const wasm = await FilesetResolver.forVisionTasks(base + 'wasm')
      check()
      detector = await PoseLandmarker.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: base + 'pose.task', delegate: 'CPU' },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.5,
      })
    } catch (e) {
      check()
      console.warn(e)
      throw new Error(
        '姿态模型未能启动。请检查网络并启用浏览器硬件加速，或换用新版 Chrome / Safari。',
      )
    }
    check()
    const samples = [],
      canvas = document.createElement('canvas'),
      aspect = v.videoWidth / v.videoHeight
    const scale = Math.min(1, 864 / Math.max(v.videoHeight, v.videoWidth))
    canvas.width = Math.round(v.videoWidth * scale)
    canvas.height = Math.round(v.videoHeight * scale)
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true }),
      count = Math.ceil((end - start) * 10)
    for (let i = 0; i < count; i++) {
      check()
      let t = Math.min(start + i / 10, end - 0.005)
      await seek(v, t)
      check()
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
      let result = detector.detectForVideo(canvas, i * 100 + 1)
      const lm = result.landmarks[0],
        w = result.worldLandmarks[0]
      if (lm?.length === 33 && w?.length === 33 && w.every((p) => Number.isFinite(p.x + p.y + p.z)))
        samples.push({ lm, w, t, aspect })
      if (i % 3 === 0 || i === count - 1) {
        progress(
          (i + 1) / count,
          '已识别 ' + samples.length + ' 帧姿态 · 共采样 ' + (i + 1) + ' / ' + count + ' 帧',
        )
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    check()
    if (samples.length < 4)
      throw new Error('没有找到足够的连续人体画面。请缩短到训练片段，或换一段身体更清晰的视频。')
    const result = analyze(samples, ex)
    if (!result.frames.some((q) => q.quality > 0.3))
      throw new Error('选定动作的关键关节大多被挡住。请检查动作类型，或改用更清晰的片段。')
    return { ...result, start, end, method: 'auto', count }
  } finally {
    try {
      detector?.close()
    } catch {}
  }
}
function db() {
  return new Promise((resolve, reject) => {
    let r = indexedDB.open('motionlab-device', 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('list', { keyPath: 'id' })
      r.result.createObjectStore('takes')
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
export async function records(action, id, payload) {
  const con = await db()
  try {
    return await new Promise((res, rej) => {
      let tx = con.transaction(
          ['list', 'takes'],
          ['save', 'delete'].includes(action) ? 'readwrite' : 'readonly',
        ),
        list = tx.objectStore('list'),
        takes = tx.objectStore('takes'),
        r
      if (action === 'save') {
        list.put(payload.meta)
        takes.put(payload.take, id)
      }
      if (action === 'delete') {
        list.delete(id)
        takes.delete(id)
      }
      if (action === 'all') r = list.getAll()
      if (action === 'read') r = takes.get(id)
      tx.oncomplete = () => res(r?.result)
      tx.onabort = () => rej(tx.error)
      tx.onerror = () => rej(tx.error)
    })
  } finally {
    con.close()
  }
}
