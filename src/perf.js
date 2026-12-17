// Performance governor: fits the game to the device it runs on.
//
// 1. Device profile (`detectDevice`, before the renderer exists): the GPU's name, CPU cores and memory
//    pick the 'Auto' preset (and so whether the canvas gets MSAA, which can only be chosen once).
// 2. Start-up benchmark (`governor.benchmark`, on the loading screen): real frames of the real scene,
//    timed with a GPU sync. Auto moves up a preset when there is plenty to spare; anything too slow
//    is stepped down before the first frame is shown (shader recompiles happen here, not mid-game).
// 3. While playing: every PERF.window s the frames are judged (average and 95th percentile against the
//    frame budget). A slow window steps ONE setting down: the next one in STEPS that relieves the side
//    that is the limit (GPU time from EXT_disjoint_timer_query_webgl2 where the browser has it, else
//    guessed from the CPU's share of the frame). Headroom held for a while undoes the last step (a
//    stack); a step that had to come back at once waits longer before the next try. A slow upward
//    drift over minutes (a phone heating up) steps down early. A frame rate stuck under the target
//    whatever is lowered (iOS Low Power Mode, a 30 Hz screen) is taken as the device's limit.
//
// The player's graphics preset (or Auto's) is the ceiling: nothing goes above it. Render resolution is
// only lowered once every other step is used up. Nothing is stored in the browser (project rule): the
// profile and the benchmark run again on each visit.
//
// Live knobs for the rest of the game are in `quality` (read every frame by fx, tanks, remote players,
// audio, main's HUD); renderer-side knobs go to main.js through the `apply` callback.

import { COARSE_POINTER, PERF, PRESET_ORDER } from './config.js'

// Read by other modules every frame. 1 = as the preset has it.
export const quality = {
  particles: 1, // share of particle / debris spawns kept (fx.js)
  overdraw: 1, // scales the biggest particle sprite on screen (fx.js)
  lod: 1, // scales the distances where tanks drop detail (tank.js, remotePlayers.js)
  remotes: 1, // share of the preset's other Hub tanks drawn (remotePlayers.js)
  animStep: 0, // s between pose updates of other players' crews (0 = every frame)
  hudEvery: 1, // frames between enemy tag / gun reticle updates (main.js)
  voices: 40, // positioned sounds playing at once before quiet ones are dropped (audio.js)
}

// One setting lowered. side: what it relieves ('gpu' | 'cpu' | 'both'); heavy: recompiles shaders
// (applied with a longer cooldown); when(preset): only offered if the preset has the thing at all.
// `set` values are merged with the preset's and the other active steps' (the cheapest wins).
const STEPS = [
  { id: 'bloom off', side: 'gpu', set: { bloom: false }, when: (p) => p.bloom },
  { id: 'fewer particles', side: 'cpu', set: { particles: 0.7 } },
  { id: 'shadows every 2nd frame', side: 'gpu', set: { shadowEvery: 2 }, when: (p) => p.shadows },
  { id: 'smaller smoke', side: 'gpu', set: { overdraw: 0.6 } },
  { id: 'fewer Hub tanks', side: 'cpu', set: { remotes: 0.6, lod: 0.75 } },
  { id: 'smaller shadow map', side: 'gpu', set: { shadowMapK: 0.5, shadowRange: 0.75 }, when: (p) => p.shadows && p.shadowMap > 512 },
  { id: 'HUD at 30 Hz', side: 'cpu', set: { hudEvery: 2, animStep: 1 / 15 } },
  { id: 'shorter view', side: 'both', set: { view: 0.75 } },
  { id: 'hard shadows', side: 'gpu', heavy: true, set: { softShadows: false }, when: (p) => p.shadows && !COARSE_POINTER },
  { id: 'fewest particles', side: 'cpu', set: { particles: 0.45, voices: 16 } },
  { id: 'simple shading', side: 'gpu', heavy: true, set: { lite: true } },
  { id: 'near detail only', side: 'cpu', set: { lod: 0.5, remotes: 0.35, hudEvery: 3, animStep: 1 / 10 } },
  { id: 'shadows every 3rd frame', side: 'gpu', set: { shadowEvery: 3, shadowMapK: 0.25, shadowRange: 0.6 }, when: (p) => p.shadows },
  { id: 'shortest view', side: 'both', set: { view: 0.55 } },
  { id: 'no shadows', side: 'gpu', heavy: true, set: { shadows: false }, when: (p) => p.shadows },
  { id: '30 fps cap', side: 'both', set: { fpsCap: 30 } },
  // The last resort: fewer pixels.
  { id: 'resolution 90%', side: 'gpu', set: { scale: 0.9 } },
  { id: 'resolution 80%', side: 'gpu', set: { scale: 0.8 } },
  { id: `resolution ${Math.round(PERF.minScale * 100)}%`, side: 'gpu', set: { scale: PERF.minScale } },
]
const BY_ID = new Map(STEPS.map((s) => [s.id, s]))
// How two values of one knob combine: the cheaper one wins.
const AND = new Set(['bloom', 'shadows', 'softShadows'])
const OR = new Set(['lite'])
const MAX = new Set(['shadowEvery', 'hudEvery', 'animStep', 'fpsCap'])

// --- 1. Device profile ---------------------------------------------------------------------------
// Tier 0..3 = Low..Ultra. Known GPU names first, then what the browser says about cores and memory.
export function detectDevice() {
  const info = { gpu: '', cores: navigator.hardwareConcurrency || 0, memory: navigator.deviceMemory || 0, coarse: COARSE_POINTER, tier: 1, preset: 'Medium' }
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2') || c.getContext('webgl')
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      info.gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '')
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  } catch {
    // no name: the hints and the benchmark decide
  }
  const g = info.gpu
  let tier
  if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(g)) tier = 0
  else if (/rtx|radeon rx ?[5-9]\d{3}|rx ?[67]\d{3}|gtx 1[0-9][6-9]0|apple m\d (pro|max|ultra)|arc\(tm\) a[57]/i.test(g)) tier = 3
  else if (/geforce|nvidia|radeon(?!.*vega [38]\b)|apple m\d|iris\(r\) xe|arc/i.test(g)) tier = 2
  else if (/adreno[^\d]*(7\d\d|8\d\d)|mali-g7[1-9]|mali-g[6-9]\d\d|immortalis|xclipse|apple gpu/i.test(g)) tier = 2 // recent phones (the mobile cap still applies)
  else if (/adreno[^\d]*6[4-9]\d|mali-g(5[27]|68|7[0-9])|intel|radeon/i.test(g)) tier = 1
  else if (/adreno|mali|powervr|videocore|gma/i.test(g)) tier = 0
  else tier = COARSE_POINTER ? 1 : 2 // unknown name: the benchmark will tell
  if (info.memory && info.memory <= 2) tier = Math.min(tier, 0)
  else if (info.memory && info.memory <= 4) tier = Math.min(tier, 1)
  if (info.cores && info.cores <= 2) tier = Math.min(tier, 0)
  else if (info.cores && info.cores <= 4) tier = Math.min(tier, 1)
  if (COARSE_POINTER) tier = Math.min(tier, 2)
  info.tier = tier
  info.preset = PRESET_ORDER[tier]
  return info
}

// --- GPU time per frame (where the browser allows it) ---------------------------------------------
function createGpuTimer(gl) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  if (!ext) return null
  const pending = []
  let open = null
  let last = null
  return {
    begin() {
      if (open || pending.length >= 4) return
      open = gl.createQuery()
      gl.beginQuery(ext.TIME_ELAPSED_EXT, open)
    },
    end() {
      if (!open) return
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      pending.push(open)
      open = null
    },
    // The newest finished measurement in ms (results arrive a frame or two late), or null.
    poll() {
      while (pending.length) {
        const q = pending[0]
        if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) last = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6
        gl.deleteQuery(q)
        pending.shift()
      }
      return last
    },
  }
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()))
const avgOf = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0)

// renderer: the WebGLRenderer. apply(knobs, force): main.js pushes the renderer-side knobs
// (bloom, shadows, shading, view distance, resolution) to the scene.
export function createGovernor({ renderer, apply }) {
  const gl = renderer.getContext()
  const timer = createGpuTimer(gl)
  let preset = null
  let auto = false
  let knobs = {}
  const stack = [] // active step ids, oldest first
  const waits = new Map() // step id -> s of headroom needed before it is undone
  let target = PERF.target // lowered when the device turns out to be capped below it
  let clock = 0
  let cooldown = 2
  let headroomT = 0
  let lastUp = null // { id, at }: the last undone step, to spot one that had to come back
  let lastDown = null // { avg }: to spot steps that change nothing
  let useless = 0
  const frames = []
  const cpus = []
  const gpus = []
  let winT = 0
  let cpuStart = 0
  let shadowFrame = 0
  let lastShown = 0
  const thermal = { base: 0, sum: 0, n: 0, t: 0 }
  const last = { avg: 0, p95: 0, cpu: 0, gpu: null, side: '' }

  function recompute(force = false) {
    const k = {
      bloom: !!preset.bloom,
      aa: !!preset.antialias,
      shadows: !!preset.shadows,
      shadowMap: preset.shadowMap,
      shadowMapK: 1,
      shadowRange: 1,
      shadowEvery: 1,
      softShadows: !COARSE_POINTER,
      lite: false,
      view: 1,
      fpsCap: 0,
      scale: 1,
      dpr: preset.dpr,
      particles: 1,
      overdraw: 1,
      lod: 1,
      remotes: 1,
      animStep: 0,
      hudEvery: 1,
      voices: 40,
    }
    for (const id of stack) {
      for (const [key, v] of Object.entries(BY_ID.get(id).set)) {
        if (AND.has(key)) k[key] = k[key] && v
        else if (OR.has(key)) k[key] = k[key] || v
        else if (MAX.has(key)) k[key] = Math.max(k[key], v)
        else k[key] = Math.min(k[key], v)
      }
    }
    k.shadowMap = Math.max(256, Math.round(preset.shadowMap * k.shadowMapK))
    knobs = k
    for (const key of Object.keys(quality)) quality[key] = k[key]
    renderer.shadowMap.autoUpdate = k.shadowEvery <= 1
    if (k.shadowEvery <= 1) renderer.shadowMap.needsUpdate = false
    apply(k, force)
  }

  const offered = (s) => !stack.includes(s.id) && (!s.when || s.when(preset))

  function resetWindow() {
    frames.length = cpus.length = gpus.length = 0
    winT = 0
    headroomT = 0
    thermal.base = thermal.sum = thermal.n = thermal.t = 0
  }

  // One setting down, chosen for the side that is slow. Returns the step or null.
  function stepDown(side, avg = 0) {
    const pool = STEPS.filter(offered)
    const s = pool.find((x) => x.side === side || x.side === 'both') ?? pool[0]
    if (!s) return null
    stack.push(s.id)
    if (lastUp && clock - lastUp.at < PERF.failWindow) waits.set(lastUp.id, Math.min(PERF.maxWait, (waits.get(lastUp.id) ?? PERF.upWait) * 2))
    lastUp = null
    lastDown = { avg, capped: !!s.set.fpsCap }
    cooldown = s.heavy ? PERF.heavyCooldown : PERF.cooldown
    recompute()
    resetWindow()
    return s
  }

  function stepUp() {
    const id = stack.pop()
    if (!id) return
    lastUp = { id, at: clock }
    lastDown = null
    useless = 0
    cooldown = BY_ID.get(id).heavy ? PERF.heavyCooldown : PERF.cooldown
    recompute()
    resetWindow()
  }

  function judge() {
    const budget = 1 / (knobs.fpsCap || target)
    const sorted = [...frames].sort((a, b) => a - b)
    const avg = avgOf(frames)
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
    const cpu = avgOf(cpus) / 1000
    const gpu = gpus.length ? avgOf(gpus) / 1000 : null
    // Which side is the limit: measured, or guessed (a frame much longer than its JS = the GPU).
    const side = gpu != null ? (gpu > cpu ? 'gpu' : 'cpu') : cpu > avg * 0.6 ? 'cpu' : 'gpu'
    frames.length = cpus.length = gpus.length = 0

    // Slow frames while the measured work is small: something else holds the frame (vsync on a slow
    // screen, a throttled or hidden page, power saving). Lowering settings would not help.
    const external = gpu != null && Math.max(cpu, gpu) < budget * 0.45
    Object.assign(last, { avg, p95, cpu, gpu, side: external && avg > budget * PERF.downAvg ? 'frame-held' : side })
    // Did the last step down change anything? Three in a row that did not = the device's own limit.
    // (A device found capped earlier that now runs at the full rate gets its target back.)
    if (target < PERF.target && avg < (1 / PERF.target) * 1.1) target = PERF.target
    if (lastDown && !lastDown.capped) {
      useless = avg > lastDown.avg * 0.97 ? useless + 1 : 0
      lastDown = null
      if (useless >= 3) {
        target = Math.max(20, Math.min(target, Math.round(1 / avg)))
        for (let i = 0; i < 3 && stack.length; i++) stack.pop()
        useless = 0
        cooldown = PERF.heavyCooldown
        recompute()
        resetWindow()
        return
      }
    }
    lastDown = null

    if (!external && (avg > budget * PERF.downAvg || p95 > budget * PERF.downP95)) {
      stepDown(side, avg)
      return
    }

    // Thermal drift: the 10 s average creeping up over the one measured after the last change.
    thermal.sum += avg
    thermal.n++
    thermal.t += PERF.window
    if (thermal.t >= PERF.thermalWindow) {
      const mean = thermal.sum / thermal.n
      if (!thermal.base) thermal.base = mean
      else if (!external && mean > thermal.base * PERF.thermalDrift && mean > budget * 0.9) {
        stepDown(side, avg)
        return
      }
      thermal.sum = thermal.n = thermal.t = 0
    }

    // Headroom: fast frames, and (where known) work well inside the budget.
    if (!stack.length) return
    const top = BY_ID.get(stack[stack.length - 1])
    const fast = external || (avg <= budget * PERF.upAvg && p95 <= budget * PERF.upP95)
    let spare
    if (top.set.fpsCap) spare = gpu != null ? Math.max(cpu, gpu) < (1 / target) * PERF.upWork : cpu < (1 / target) * PERF.upWorkCpuOnly
    else if (gpu != null) spare = Math.max(cpu, gpu) < budget * PERF.upWork
    else spare = top.side === 'cpu' ? cpu < budget * PERF.upWorkCpuOnly : true // GPU unknown: probe, and back off if it fails
    headroomT = fast && spare ? headroomT + PERF.window : 0
    if (headroomT >= (waits.get(top.id) ?? PERF.upWait)) stepUp()
  }

  return {
    get knobs() {
      return knobs
    },
    get preset() {
      return preset
    },
    get hasGpuTimer() {
      return !!timer
    },
    // A new ceiling (the setting changed, or Auto was re-picked): keep the steps it still has.
    setPreset(p, isAuto = auto, force = false) {
      preset = p
      auto = isAuto
      for (let i = stack.length - 1; i >= 0; i--) if (!offered({ ...BY_ID.get(stack[i]), id: '' })) stack.splice(i, 1)
      recompute(force)
      cooldown = PERF.heavyCooldown
      resetWindow()
    },
    reapply() {
      recompute(true)
    },
    // The 30 fps cap: true = skip this animation frame (the loop's clock keeps the time).
    skipFrame(time) {
      if (!knobs.fpsCap) return false
      if (time - lastShown < 1000 / knobs.fpsCap - 2) return true
      lastShown = time
      return false
    },
    beginFrame() {
      cpuStart = performance.now()
    },
    // Around the render call: GPU timing and the shadow map's refresh rate.
    beginRender() {
      if (knobs.shadows && knobs.shadowEvery > 1 && ++shadowFrame % knobs.shadowEvery === 0) renderer.shadowMap.needsUpdate = true
      timer?.begin()
    },
    endRender() {
      timer?.end()
    },
    // dt: this frame's real length (s). paused: an ad, a hidden tab: not judged.
    endFrame(dt, paused = false) {
      const cpu = performance.now() - cpuStart
      const gpu = timer?.poll()
      if (paused || document.hidden) {
        resetWindow()
        return
      }
      clock += dt
      if (cooldown > 0) {
        cooldown -= dt
        frames.length = cpus.length = gpus.length = 0
        winT = 0
        return
      }
      frames.push(dt)
      cpus.push(cpu)
      if (gpu != null) gpus.push(gpu)
      winT += dt
      if (winT >= PERF.window && frames.length >= 20) {
        winT = 0
        judge()
      }
    },
    // Loading screen: time `renderFrame()` (one full frame, synced), step down until it fits, and
    // let Auto move up while there is plenty to spare. onAuto(name) switches Auto's preset.
    async benchmark(renderFrame, onAuto) {
      const px = new Uint8Array(4)
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      const measure = () => {
        renderFrame() // warm-up (compiles whatever just changed)
        sync()
        const t0 = performance.now()
        for (let i = 0; i < PERF.benchFrames; i++) {
          renderFrame()
          sync()
        }
        return (performance.now() - t0) / PERF.benchFrames
      }
      const start = performance.now()
      const budget = (1000 / PERF.target) * PERF.benchBudget
      let ms = measure()
      const report = [`${preset.name}: ${ms.toFixed(1)} ms`]
      // Auto: room for a preset more? (Ultra = bloom, desktop only; phones keep their cap.)
      const top = COARSE_POINTER ? 2 : 3
      while (auto && ms < budget * 0.35 && PRESET_ORDER.indexOf(preset.name) < top && performance.now() - start < PERF.benchMaxMs) {
        const from = preset.name
        onAuto(PRESET_ORDER[PRESET_ORDER.indexOf(from) + 1])
        await nextFrame()
        const next = measure()
        report.push(`${preset.name}: ${next.toFixed(1)} ms`)
        if (next > budget * 0.6) {
          onAuto(from)
          break
        }
        ms = next
      }
      // Too slow: step down (GPU-side steps first: this is a render-only measurement).
      while (ms > budget && performance.now() - start < PERF.benchMaxMs) {
        const s = stepDown('gpu', 0)
        if (!s) break
        await nextFrame()
        ms = measure()
        report.push(`-${s.id}: ${ms.toFixed(1)} ms`)
      }
      lastDown = null
      cooldown = 2
      resetWindow()
      return report
    },
    // The ?perf readout.
    status() {
      const g = last.gpu != null ? ` · GPU ${(last.gpu * 1000).toFixed(1)} ms` : ''
      const steps = stack.length ? stack.join(', ') : 'full quality'
      const cap = target < PERF.target ? ` · device limit ${target} fps` : ''
      return `CPU ${(last.cpu * 1000).toFixed(1)} ms${g} · ${last.side === 'frame-held' ? 'held by the browser' : `${last.side || '-'}-bound`} · ${auto ? 'Auto ' : ''}${preset.name}${cap} · ${steps}`
    },
  }
}
