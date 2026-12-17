// Every sound is synthesised with WebAudio (no files to download).
// Signal chain: voices -> (dry + arena reverb send) -> master -> compressor -> out.
// The compressor lets the cannon hit hard without clipping when explosions stack.
// World sounds are placed relative to the listener: gain falls with distance,
// far sounds lose their highs (air absorption) and arrive late (speed of sound),
// and they are panned left/right by their bearing from the camera.
let ctx = null
let master = null
let sfxBus = null
let reverbSend = null
let noiseBuffer = null
let unlocked = false
const listener = { x: 0, y: 0, z: 0, yaw: 0 }

const SPEED_OF_SOUND = 343

function makeNoise(seconds = 2) {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
  return buf
}

// A short generated room response: the arena's tall walls give booms a tail.
function makeImpulse(seconds = 1.6, decay = 3.2) {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    for (let i = 0; i < len; i++) {
      const t = i / len
      // Early reflections (sparse) then a smooth tail.
      const early = i < ctx.sampleRate * 0.08 && Math.random() < 0.004 ? 1.5 : 0
      d[i] = ((Math.random() * 2 - 1) + early) * Math.pow(1 - t, decay)
    }
  }
  return buf
}

function init() {
  if (ctx) return
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return
  ctx = new AC({ latencyHint: 'interactive' })
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -14
  comp.knee.value = 10
  comp.ratio.value = 5
  comp.attack.value = 0.003
  comp.release.value = 0.25
  master = ctx.createGain()
  master.gain.value = 0.8
  master.connect(comp)
  comp.connect(ctx.destination)
  sfxBus = ctx.createGain()
  sfxBus.connect(master)
  const convolver = ctx.createConvolver()
  convolver.buffer = makeImpulse()
  reverbSend = ctx.createGain()
  reverbSend.gain.value = 0.32
  reverbSend.connect(convolver)
  convolver.connect(master)
  noiseBuffer = makeNoise()
}

// Ad breaks (Boxity): silence everything while an ad plays over the game.
let adMuted = false
export function setMuted(on) {
  adMuted = on
  if (!ctx) return
  if (on) ctx.suspend()
  else if (unlocked && !document.hidden) ctx.resume()
}

// Browsers only start audio after a user gesture.
export function installAudioUnlock() {
  const unlock = () => {
    init()
    if (!ctx) return
    if (ctx.state === 'suspended' && !adMuted) ctx.resume()
    unlocked = true
  }
  for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, unlock, { capture: true })
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return
    if (document.hidden) ctx.suspend()
    else if (unlocked && !adMuted) ctx.resume()
  })
}

export function setListener(x, y, z, yaw) {
  listener.x = x
  listener.y = y
  listener.z = z
  listener.yaw = yaw
}

const ready = () => ctx && unlocked && ctx.state === 'running'

// --- Building blocks ----------------------------------------------------------------
// Output node for one sound: optional world position -> distance gain, air
// lowpass, stereo pan, delay. Returns { input, time } (time = when it starts).
function voice(pos, { gain = 1, reverb = 1, range = 120 } = {}) {
  let t = ctx.currentTime + 0.005
  const g = ctx.createGain()
  let node = g
  let level = gain
  if (pos) {
    const dx = pos.x - listener.x
    const dy = pos.y - listener.y
    const dz = pos.z - listener.z
    const d = Math.hypot(dx, dy, dz)
    level *= 1 / (1 + (d / (range * 0.18)) ** 1.6)
    if (level < 0.004) return null
    t += Math.min(0.35, d / SPEED_OF_SOUND)
    const air = ctx.createBiquadFilter()
    air.type = 'lowpass'
    air.frequency.value = Math.max(700, 20000 / (1 + d / 18))
    const pan = ctx.createStereoPanner()
    // Bearing relative to where the camera looks (camera yaw: forward = (-sin, -cos)).
    const rx = Math.cos(listener.yaw)
    const rz = -Math.sin(listener.yaw)
    const side = d > 0.5 ? (dx * rx + dz * rz) / Math.max(1, Math.hypot(dx, dz)) : 0
    pan.pan.value = Math.max(-0.85, Math.min(0.85, side * 0.85))
    g.connect(air)
    air.connect(pan)
    node = pan
  }
  g.gain.value = level
  node.connect(sfxBus)
  if (reverb > 0) {
    const send = ctx.createGain()
    send.gain.value = reverb * (pos ? Math.min(1.6, 0.6 + Math.hypot(pos.x - listener.x, pos.z - listener.z) / 60) : 1)
    node.connect(send)
    send.connect(reverbSend)
  }
  return { input: g, time: t }
}

function noiseSrc(t, dur, rate = 1) {
  const s = ctx.createBufferSource()
  s.buffer = noiseBuffer
  s.playbackRate.value = rate
  s.loop = true
  s.start(t, Math.random() * 1.5)
  s.stop(t + dur + 0.05)
  return s
}

function env(param, t, peak, attack, decay, curve = 'exp') {
  param.cancelScheduledValues(t)
  param.setValueAtTime(0.0001, t)
  param.linearRampToValueAtTime(peak, t + attack)
  if (curve === 'exp') param.exponentialRampToValueAtTime(0.0001, t + attack + decay)
  else param.linearRampToValueAtTime(0, t + attack + decay)
}

function filtered(src, type, freq, q = 0.8) {
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  src.connect(f)
  return f
}

// A filter that feeds `dest` (for coloring a voice before its output).
function into(dest, type, freq, q = 0.8) {
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  f.connect(dest)
  return f
}

function osc(type, t, dur, f0, f1 = f0, glide = dur) {
  const o = ctx.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(f0, t)
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + glide)
  o.start(t)
  o.stop(t + dur + 0.05)
  return o
}

function amp(src, out, t, peak, attack, decay) {
  const g = ctx.createGain()
  env(g.gain, t, peak, attack, decay)
  src.connect(g)
  g.connect(out)
  return g
}

// --- Sound effects --------------------------------------------------------------------
// The tank gun: sub thump + sharp crack + rolling body + a ringing breech.
export function cannonFire(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: own ? 1 : 1.2, reverb: 1.2, range: 220 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.6, 140, 38, 0.35), out, t, 1.1, 0.004, 0.55)
  amp(osc('triangle', t, 0.25, 260, 70, 0.2), out, t, 0.35, 0.002, 0.22)
  amp(filtered(noiseSrc(t, 0.12), 'highpass', 1800), out, t, 0.7, 0.001, 0.09)
  amp(filtered(noiseSrc(t, 1.2, 0.7), 'lowpass', 900, 0.5), out, t, 0.9, 0.006, 1.1)
  amp(filtered(noiseSrc(t, 0.5), 'bandpass', 3200, 6), out, t + 0.02, 0.08, 0.005, 0.4)
}

// --- Main-gun sidegrades (Phase 2 milestone 3) -------------------------------------------
// Twin Autocannon: a short punchy thud with a metallic clack (10 a second, so it is brief).
export function autocannonFire(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: own ? 0.5 : 0.6, reverb: 0.5, range: 160 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.12, 180, 70, 0.1), out, t, 0.9, 0.002, 0.1)
  amp(filtered(noiseSrc(t, 0.06), 'bandpass', 2400, 1.5), out, t, 0.6, 0.001, 0.05)
  amp(filtered(noiseSrc(t, 0.25, 0.8), 'lowpass', 1400), out, t, 0.35, 0.003, 0.2)
}

// Railgun: a sharp electric crack, a falling zap and a deep thump.
export function railFire(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: own ? 0.9 : 1.1, reverb: 1.1, range: 260 })
  if (!v) return
  const { input: out, time: t } = v
  amp(filtered(noiseSrc(t, 0.15, 1.5), 'highpass', 3000), out, t, 0.9, 0.001, 0.12)
  amp(osc('sawtooth', t, 0.35, 2400, 90, 0.3), into(out, 'lowpass', 5000), t, 0.35, 0.002, 0.32)
  amp(osc('sine', t, 0.5, 110, 40, 0.4), out, t, 0.9, 0.003, 0.45)
}

// Railgun charge: a rising whine over `seconds`. Returns { stop() } to cut it short.
export function railCharge(pos, own = false, seconds = 0.8) {
  if (!ready()) return null
  const v = voice(own ? null : pos, { gain: own ? 0.35 : 0.4, reverb: 0.4, range: 120 })
  if (!v) return null
  const { input: out, time: t } = v
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.6, t + seconds)
  g.connect(out)
  const o = osc('sawtooth', t, seconds + 0.1, 180, 1600, seconds)
  const f = filtered(o, 'lowpass', 2200, 4)
  f.connect(g)
  return {
    stop() {
      const now = ctx.currentTime
      g.gain.cancelScheduledValues(now)
      g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now)
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06)
    },
  }
}

// Flak Shotgun: a big wide blast with a rattle of pellets.
export function flakFire(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: own ? 0.95 : 1.1, reverb: 1, range: 200 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.4, 120, 45, 0.3), out, t, 1, 0.003, 0.38)
  amp(filtered(noiseSrc(t, 0.4), 'bandpass', 700, 0.8), out, t, 0.9, 0.002, 0.35)
  for (let i = 0; i < 4; i++) amp(filtered(noiseSrc(t + 0.04 + i * 0.025, 0.03, 1.6), 'highpass', 2500), out, t + 0.04 + i * 0.025, 0.25, 0.001, 0.03)
}

// --- Secondary sidegrades (Phase 2 milestone 4) --------------------------------------------
// Rocket: a short hissing whoosh off the rail.
export function rocketLaunch(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: own ? 0.55 : 0.65, reverb: 0.6, range: 160 })
  if (!v) return
  const { input: out, time: t } = v
  const n = filtered(noiseSrc(t, 0.5, 1.2), 'bandpass', 1800, 0.9)
  amp(n, out, t, 0.7, 0.01, 0.45)
  amp(osc('sawtooth', t, 0.3, 320, 140, 0.25), into(out, 'lowpass', 1200), t, 0.15, 0.005, 0.25)
}

// Missile: a heavier whoosh with a rising seeker tone.
export function missileLaunch(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: own ? 0.7 : 0.8, reverb: 0.7, range: 180 })
  if (!v) return
  const { input: out, time: t } = v
  amp(filtered(noiseSrc(t, 0.8, 0.9), 'bandpass', 1100, 0.7), out, t, 0.8, 0.02, 0.7)
  amp(osc('sine', t, 0.5, 900, 1500, 0.4), out, t, 0.12, 0.01, 0.45)
}

// Lock-on: quickening beeps over `seconds`, then a steady tone. Returns { stop() }.
export function lockOn(pos, own = false, seconds = 0.8) {
  if (!ready()) return null
  const v = voice(own ? null : pos, { gain: own ? 0.25 : 0.2, reverb: 0, range: 90 })
  if (!v) return null
  const { input: out, time: t } = v
  const g = ctx.createGain()
  g.gain.value = 1
  g.connect(out)
  const beeps = [0, 0.3, 0.52, 0.66, 0.76]
  for (const b of beeps) if (b < seconds) amp(osc('square', t + b, 0.05, 1500), into(g, 'lowpass', 3000), t + b, 0.5, 0.002, 0.05)
  amp(osc('square', t + seconds, 0.25, 2000), into(g, 'lowpass', 3000), t + seconds, 0.5, 0.005, 0.22)
  return {
    stop() {
      const now = ctx.currentTime
      g.gain.cancelScheduledValues(now)
      g.gain.setValueAtTime(g.gain.value, now)
      g.gain.linearRampToValueAtTime(0, now + 0.03)
    },
  }
}

// A mine dropping onto the ground: a dull clunk and an arming chirp a second later.
export function mineDrop(pos, own = false) {
  if (!ready()) return
  const v = voice(pos, { gain: own ? 0.5 : 0.45, reverb: 0.3, range: 80 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.15, 160, 90, 0.1), out, t, 0.8, 0.002, 0.12)
  amp(filtered(noiseSrc(t, 0.06), 'bandpass', 900, 2), out, t, 0.5, 0.001, 0.05)
  amp(osc('square', t + 1, 0.06, 1800), into(out, 'lowpass', 2500), t + 1, 0.18, 0.002, 0.05)
}

// The boss enrages: a low, rising growl with a grinding edge.
export function bossRoar(pos) {
  if (!ready()) return
  const v = voice(pos, { gain: 0.6, reverb: 0.9, range: 200 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sawtooth', t, 1.1, 55, 90, 0.9), into(out, 'lowpass', 600), t, 0.9, 0.05, 1)
  amp(osc('square', t, 1.0, 82, 130, 0.9), into(out, 'lowpass', 900), t, 0.35, 0.08, 0.9)
  amp(filtered(noiseSrc(t, 1.1), 'bandpass', 300, 1.5), out, t, 0.5, 0.1, 1)
}

// --- Support (Phase 2 milestone 5) ---------------------------------------------------------
// Attack drone: a small bright pew.
let zapAt = 0
export function droneZap(pos, own = false) {
  if (!ready()) return
  if (ctx.currentTime - zapAt < 0.04) return
  zapAt = ctx.currentTime
  const v = voice(own ? null : pos, { gain: own ? 0.22 : 0.25, reverb: 0.3, range: 90 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('square', t, 0.09, 1900, 700, 0.08), into(out, 'lowpass', 4000), t, 0.5, 0.001, 0.08)
}
// Attack drone overdrive: a rising double chirp.
export function droneBoost(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.3, reverb: 0.5, range: 100 })
  if (!v) return
  const { input: out, time: t } = v
  for (const [i, f] of [900, 1400].entries()) amp(osc('square', t + i * 0.08, 0.1, f, f * 1.5, 0.1), into(out, 'lowpass', 4000), t + i * 0.08, 0.4, 0.002, 0.1)
}
// Repair: a warm rising chime over a soft hum.
export function repairStart(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.32, reverb: 0.8, range: 100 })
  if (!v) return
  const { input: out, time: t } = v
  ;[523, 659, 784].forEach((f, i) => amp(osc('triangle', t + i * 0.09, 0.5, f), out, t + i * 0.09, 0.35, 0.01, 0.45))
  amp(osc('sine', t, 1.2, 160, 220, 1), out, t, 0.25, 0.1, 1.1)
}
// Shield up: a deep whoomp and a glassy shimmer.
export function shieldUp(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.45, reverb: 0.9, range: 120 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.5, 90, 160, 0.4), out, t, 0.8, 0.01, 0.45)
  amp(filtered(noiseSrc(t, 0.6), 'bandpass', 5200, 6), out, t, 0.2, 0.05, 0.5)
}
// A hit soaked by the bubble: a short ping.
export function shieldHit(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.3, reverb: 0.4, range: 100 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.2, 1800, 1200, 0.15), out, t, 0.5, 0.001, 0.18)
}
// The bubble breaks: a glassy shatter.
export function shieldBreak(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.45, reverb: 0.8, range: 120 })
  if (!v) return
  const { input: out, time: t } = v
  amp(filtered(noiseSrc(t, 0.5, 1.3), 'highpass', 3500), out, t, 0.7, 0.001, 0.45)
  for (let i = 0; i < 4; i++) amp(osc('sine', t + i * 0.03, 0.15, 2600 - i * 300), out, t + i * 0.03, 0.18, 0.001, 0.14)
}

// A small round hitting the ground or a wall (throttled: a burst is a patter, not a roar).
let smallImpactAt = 0
export function smallImpact(pos) {
  if (!ready()) return
  const now = ctx.currentTime
  if (now - smallImpactAt < 0.05) return
  smallImpactAt = now
  const v = voice(pos, { gain: 0.35, reverb: 0.5, range: 90 })
  if (!v) return
  const { input: out, time: t } = v
  amp(filtered(noiseSrc(t, 0.08, 0.9), 'bandpass', 1200, 1.2), out, t, 0.6, 0.001, 0.07)
}

// An explosion: low roar, crackle tail, sub boom. Big = tank kill.
export function explosion(pos, big = false) {
  if (!ready()) return
  const v = voice(pos, { gain: big ? 1.5 : 1.1, reverb: 1.4, range: big ? 280 : 200 })
  if (!v) return
  const { input: out, time: t } = v
  const dur = big ? 2.6 : 1.8
  const lp = filtered(noiseSrc(t, dur, 0.6), 'lowpass', 1400, 0.4)
  lp.frequency.setValueAtTime(1600, t)
  lp.frequency.exponentialRampToValueAtTime(180, t + dur)
  amp(lp, out, t, 1.2, 0.004, dur)
  amp(osc('sine', t, 1, 90, 28, 0.8), out, t, big ? 1.3 : 0.9, 0.003, 0.9)
  // Crackle: a run of tiny bursts.
  const n = big ? 14 : 8
  for (let i = 0; i < n; i++) {
    const tt = t + 0.05 + Math.random() * (big ? 1.2 : 0.7)
    amp(filtered(noiseSrc(tt, 0.05), 'bandpass', 1500 + Math.random() * 2500, 2), out, tt, 0.25 * Math.random() + 0.1, 0.001, 0.04)
  }
  if (big) amp(filtered(noiseSrc(t + 0.15, 0.6), 'bandpass', 600, 1.5), out, t + 0.15, 0.6, 0.01, 0.6) // secondary cook-off
}

// Metal-on-metal: shell hitting armour.
export function armourHit(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.9, reverb: 0.8 })
  if (!v) return
  const { input: out, time: t } = v
  for (const [f, g, d] of [
    [523, 0.35, 0.8],
    [1231, 0.22, 0.55],
    [1977, 0.16, 0.4],
    [2870, 0.1, 0.25],
  ]) {
    amp(osc('sine', t, d, f * (0.97 + Math.random() * 0.06)), out, t, g, 0.001, d)
  }
  amp(filtered(noiseSrc(t, 0.08), 'highpass', 2500), out, t, 0.5, 0.001, 0.07)
}

// A round glancing off sloped armour: a sharp clank, then the classic falling whine
// of the shell skipping away.
export function ricochet(pos, own = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.8, reverb: 0.9 })
  if (!v) return
  const { input: out, time: t } = v
  amp(filtered(noiseSrc(t, 0.05), 'highpass', 3000), out, t, 0.6, 0.001, 0.05)
  amp(osc('sine', t, 0.25, 1650 * (0.95 + Math.random() * 0.1)), out, t, 0.18, 0.001, 0.22)
  const f = 3200 + Math.random() * 900
  amp(osc('sine', t + 0.02, 0.55, f, f * 0.42, 0.5), out, t + 0.02, 0.22, 0.01, 0.5)
  amp(filtered(noiseSrc(t + 0.02, 0.4), 'bandpass', 2400, 3), out, t + 0.02, 0.12, 0.02, 0.35)
}

// A fitting or a road wheel torn off: a heavy clang and a rattle of bits.
export function partBreak(pos, own = false, heavy = false) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: heavy ? 0.85 : 0.6, reverb: 0.7, range: 80 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('triangle', t, 0.3, heavy ? 180 : 320, heavy ? 90 : 160, 0.3), out, t, 0.4, 0.002, 0.28)
  for (let i = 0; i < (heavy ? 5 : 3); i++) {
    const tt = t + 0.05 + i * (0.06 + Math.random() * 0.07)
    amp(filtered(noiseSrc(tt, 0.05), 'bandpass', 1500 + Math.random() * 2500, 6), out, tt, 0.35 - i * 0.05, 0.001, 0.05)
  }
}

// Hit confirmation (you hit an enemy): a bright tick.
export function hitConfirm(kill = false) {
  if (!ready()) return
  const v = voice(null, { gain: 0.35, reverb: 0.2 })
  const { input: out, time: t } = v
  amp(osc('square', t, 0.1, kill ? 1320 : 1760), into(out, 'lowpass', 5000), t, 0.25, 0.001, 0.08)
  if (kill) amp(osc('triangle', t + 0.08, 0.35, 1760, 2640, 0.2), out, t + 0.08, 0.35, 0.002, 0.3)
}

// Breech reloading: latch, slide, lock.
export function reload(pos, own = true) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.55, reverb: 0.3, range: 50 })
  if (!v) return
  const { input: out, time: t } = v
  const clank = (tt, f, g) => {
    amp(filtered(noiseSrc(tt, 0.06), 'bandpass', f, 8), out, tt, g, 0.001, 0.06)
    amp(osc('square', tt, 0.05, f * 0.5), into(out, 'lowpass', 2500), tt, g * 0.3, 0.001, 0.04)
  }
  clank(t, 2200, 0.6)
  amp(filtered(noiseSrc(t + 0.07, 0.18), 'bandpass', 900, 2), out, t + 0.07, 0.25, 0.03, 0.12)
  clank(t + 0.26, 3100, 0.8)
}

export function jump(pos, own = true) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.7, reverb: 0.4 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.3, 90, 50, 0.25), out, t, 0.9, 0.003, 0.28) // hydraulic thump
  const sweep = filtered(noiseSrc(t, 0.45), 'bandpass', 400, 1.5)
  sweep.frequency.setValueAtTime(400, t)
  sweep.frequency.exponentialRampToValueAtTime(2400, t + 0.35)
  amp(sweep, out, t, 0.45, 0.04, 0.38)
}

// Landing: thud + suspension rattle, scaled by impact speed (0..1).
export function land(pos, strength, own = true) {
  if (!ready() || strength < 0.08) return
  const v = voice(own ? null : pos, { gain: 0.4 + strength * 0.8, reverb: 0.5 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.35, 75, 35, 0.3), out, t, 1, 0.002, 0.3)
  amp(filtered(noiseSrc(t, 0.25), 'lowpass', 700), out, t, 0.6, 0.002, 0.22)
  for (let i = 0; i < 3; i++) {
    const tt = t + 0.03 + i * 0.05
    amp(filtered(noiseSrc(tt, 0.05), 'bandpass', 1800 + i * 500, 6), out, tt, 0.12 * strength + 0.05, 0.001, 0.04)
  }
}

export function dash(pos, own = true) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.6, reverb: 0.3 })
  if (!v) return
  const { input: out, time: t } = v
  const sweep = filtered(noiseSrc(t, 0.4), 'bandpass', 1800, 1.2)
  sweep.frequency.setValueAtTime(2600, t)
  sweep.frequency.exponentialRampToValueAtTime(500, t + 0.35)
  amp(sweep, out, t, 0.8, 0.01, 0.35)
  amp(osc('sawtooth', t, 0.25, 110, 70, 0.2), into(out, 'lowpass', 600), t, 0.35, 0.005, 0.22)
}

export function napalmLaunch(pos, own = true) {
  if (!ready()) return
  const v = voice(own ? null : pos, { gain: 0.8, reverb: 0.7, range: 150 })
  if (!v) return
  const { input: out, time: t } = v
  amp(osc('sine', t, 0.4, 220, 70, 0.3), out, t, 0.9, 0.003, 0.35)
  amp(filtered(noiseSrc(t, 0.6), 'highpass', 900), out, t, 0.35, 0.01, 0.55)
}

export function napalmBurst(pos) {
  if (!ready()) return
  const v = voice(pos, { gain: 1.1, reverb: 1, range: 160 })
  if (!v) return
  const { input: out, time: t } = v
  const whoomph = filtered(noiseSrc(t, 1.5, 0.5), 'lowpass', 300, 0.7)
  whoomph.frequency.setValueAtTime(200, t)
  whoomph.frequency.linearRampToValueAtTime(1200, t + 0.25)
  whoomph.frequency.exponentialRampToValueAtTime(250, t + 1.4)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(1.2, t + 0.18)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.45)
  whoomph.connect(g)
  g.connect(out)
}

export function boost(own = true) {
  if (!ready()) return
  const v = voice(null, { gain: own ? 0.55 : 0.3, reverb: 0.4 })
  const { input: out, time: t } = v
  amp(osc('sawtooth', t, 0.8, 160, 900, 0.6), into(out, 'lowpass', 2200), t, 0.3, 0.02, 0.75)
  amp(filtered(noiseSrc(t, 1), 'bandpass', 1200, 0.8), out, t, 0.6, 0.05, 0.9)
}

export function empty() {
  if (!ready()) return
  const v = voice(null, { gain: 0.3, reverb: 0 })
  amp(osc('square', v.time, 0.05, 220), into(v.input, 'lowpass', 1500), v.time, 0.25, 0.001, 0.04)
}

// Tutorial step done / UI confirm: a rising major arpeggio.
export function chime(big = false) {
  if (!ready()) return
  const v = voice(null, { gain: 0.32, reverb: 0.8 })
  const notes = big ? [523, 659, 784, 1047, 1319] : [659, 784, 1047]
  notes.forEach((f, i) => {
    const tt = v.time + i * 0.075
    amp(osc('triangle', tt, 0.5, f), v.input, tt, 0.45, 0.005, 0.45)
    amp(osc('sine', tt, 0.5, f * 2), v.input, tt, 0.12, 0.005, 0.3)
  })
}

export function defeat() {
  if (!ready()) return
  const v = voice(null, { gain: 0.35, reverb: 0.9 })
  ;[392, 330, 262].forEach((f, i) => {
    const tt = v.time + i * 0.18
    amp(osc('triangle', tt, 0.6, f), v.input, tt, 0.4, 0.01, 0.55)
  })
}

// --- Shop (hub stalls) -------------------------------------------------------------------
// A purchase: a ratchet of the wrench + two bright "ka-ching" bells.
export function purchase() {
  if (!ready()) return
  const v = voice(null, { gain: 0.34, reverb: 0.4 })
  const t = v.time
  for (let i = 0; i < 3; i++) amp(filtered(noiseSrc(t + i * 0.045, 0.03, 1.4), 'bandpass', 3200, 2), v.input, t + i * 0.045, 0.35, 0.001, 0.03)
  ;[1319, 1760].forEach((f, i) => {
    const tt = t + 0.13 + i * 0.07
    amp(osc('triangle', tt, 0.35, f), v.input, tt, 0.42, 0.003, 0.32)
    amp(osc('sine', tt, 0.35, f * 2.01), v.input, tt, 0.14, 0.003, 0.2)
  })
}

// A new Mk tier: a rising brass-ish fanfare over a low boom.
export function tierUp() {
  if (!ready()) return
  const v = voice(null, { gain: 0.38, reverb: 1 })
  const t = v.time
  amp(osc('sine', t, 0.6, 110, 55, 0.5), v.input, t, 0.7, 0.005, 0.55)
  ;[392, 523, 659, 784, 1047].forEach((f, i) => {
    const tt = t + 0.05 + i * 0.08
    const last = i === 4
    amp(filtered(osc('sawtooth', tt, last ? 0.9 : 0.25, f), 'lowpass', 2600), v.input, tt, last ? 0.32 : 0.24, 0.01, last ? 0.85 : 0.22)
    amp(osc('triangle', tt, last ? 0.9 : 0.25, f * 2), v.input, tt, 0.1, 0.01, last ? 0.7 : 0.2)
  })
}

// A shop panel sliding open / shut.
export function panel(open = true) {
  if (!ready()) return
  const v = voice(null, { gain: 0.22, reverb: 0.2 })
  amp(filtered(noiseSrc(v.time, 0.18, 1), 'bandpass', open ? 1400 : 900, 1.2), v.input, v.time, 0.5, 0.01, 0.16)
  amp(osc('sine', v.time, 0.12, open ? 520 : 700, open ? 780 : 460, 0.1), v.input, v.time, 0.25, 0.005, 0.11)
}

// Can't buy that (locked tier / short of coins).
export function denied() {
  if (!ready()) return
  const v = voice(null, { gain: 0.25, reverb: 0 })
  amp(filtered(osc('square', v.time, 0.22, 150, 120, 0.2), 'lowpass', 900), v.input, v.time, 0.35, 0.005, 0.2)
}

export function click() {
  if (!ready()) return
  const v = voice(null, { gain: 0.25, reverb: 0 })
  amp(osc('sine', v.time, 0.06, 900, 600, 0.05), v.input, v.time, 0.4, 0.001, 0.05)
}

// --- Engine: one continuous voice per tank ------------------------------------------------
// Two detuned saws + a sub square through a lowpass that opens with RPM, a noise
// rumble, and a track clatter (noise gated at a rate that follows ground speed).
export function createEngine(own) {
  let nodes = null
  let rpm = 0
  function build() {
    if (!ready() || nodes) return
    const t = ctx.currentTime
    const out = ctx.createGain()
    out.gain.value = 0
    const pan = ctx.createStereoPanner()
    const air = ctx.createBiquadFilter()
    air.type = 'lowpass'
    air.frequency.value = 20000
    out.connect(air)
    air.connect(pan)
    pan.connect(sfxBus)
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 300
    lp.Q.value = 2
    lp.connect(out)
    const o1 = ctx.createOscillator()
    o1.type = 'sawtooth'
    const o2 = ctx.createOscillator()
    o2.type = 'sawtooth'
    o2.detune.value = 18
    const sub = ctx.createOscillator()
    sub.type = 'square'
    const og = ctx.createGain()
    og.gain.value = 0.35
    const sg = ctx.createGain()
    sg.gain.value = 0.25
    o1.connect(og)
    o2.connect(og)
    sub.connect(sg)
    og.connect(lp)
    sg.connect(lp)
    // Firing-order lumpiness: AM at the firing frequency.
    const lfo = ctx.createOscillator()
    lfo.type = 'sine'
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.25
    lfo.connect(lfoGain)
    lfoGain.connect(og.gain)
    const rumble = ctx.createBufferSource()
    rumble.buffer = noiseBuffer
    rumble.loop = true
    const rlp = ctx.createBiquadFilter()
    rlp.type = 'lowpass'
    rlp.frequency.value = 160
    const rg = ctx.createGain()
    rg.gain.value = 0.35
    rumble.connect(rlp)
    rlp.connect(rg)
    rg.connect(out)
    // Track clatter.
    const clat = ctx.createBufferSource()
    clat.buffer = noiseBuffer
    clat.loop = true
    const cbp = ctx.createBiquadFilter()
    cbp.type = 'bandpass'
    cbp.frequency.value = 1400
    cbp.Q.value = 1.2
    const cg = ctx.createGain()
    cg.gain.value = 0
    const gate = ctx.createOscillator()
    gate.type = 'square'
    const gateGain = ctx.createGain()
    gateGain.gain.value = 0
    gate.connect(gateGain)
    gateGain.connect(cg.gain)
    clat.connect(cbp)
    cbp.connect(cg)
    cg.connect(out)
    for (const s of [o1, o2, sub, lfo, rumble, clat, gate]) s.start(t)
    nodes = { out, pan, air, lp, o1, o2, sub, lfo, gate, gateGain, cg, rg }
  }
  return {
    // throttle 0..1, speed m/s, boost bool, pos (null = own tank, centred)
    update(dt, throttle, speed, boosting, pos, alive = true) {
      if (!nodes) build()
      if (!nodes) return
      if (!Number.isFinite(throttle + speed)) return
      const target = alive ? Math.min(1, 0.12 + Math.abs(throttle) * 0.45 + speed / 16) * (boosting ? 1.25 : 1) : 0
      rpm += (target - rpm) * Math.min(1, dt * (target > rpm ? 3 : 1.6))
      const t = ctx.currentTime
      const f = 34 + rpm * 70
      const n = nodes
      n.o1.frequency.setTargetAtTime(f, t, 0.05)
      n.o2.frequency.setTargetAtTime(f * 1.01, t, 0.05)
      n.sub.frequency.setTargetAtTime(f * 0.5, t, 0.05)
      n.lfo.frequency.setTargetAtTime(f * 0.5, t, 0.05)
      n.lp.frequency.setTargetAtTime(220 + rpm * 1100, t, 0.08)
      n.gate.frequency.setTargetAtTime(2 + speed * 1.6, t, 0.05)
      n.gateGain.gain.setTargetAtTime(Math.min(0.35, speed * 0.03), t, 0.08)
      let level = alive ? (own ? 0.16 : 0.22) * (0.55 + rpm * 0.6) : 0
      if (pos) {
        const dx = pos.x - listener.x
        const dz = pos.z - listener.z
        const d = Math.hypot(dx, dz)
        level *= 1 / (1 + (d / 14) ** 1.5)
        n.air.frequency.setTargetAtTime(Math.max(500, 16000 / (1 + d / 12)), t, 0.1)
        const rx = Math.cos(listener.yaw)
        const rz = -Math.sin(listener.yaw)
        n.pan.pan.setTargetAtTime(d > 0.5 ? Math.max(-0.8, Math.min(0.8, ((dx * rx + dz * rz) / Math.max(1, d)) * 0.8)) : 0, t, 0.1)
      }
      n.out.gain.setTargetAtTime(level, t, 0.08)
    },
    silence() {
      if (nodes) nodes.out.gain.setTargetAtTime(0, ctx.currentTime, 0.1)
    },
  }
}

// Napalm pools crackling: one shared loop whose level follows the nearest fire.
let fireLoop = null
export function setFireLevel(level) {
  if (!ready()) return
  if (!fireLoop) {
    const src = ctx.createBufferSource()
    src.buffer = noiseBuffer
    src.loop = true
    const bp = ctx.createBiquadFilter()
    bp.type = 'lowpass'
    bp.frequency.value = 900
    const g = ctx.createGain()
    g.gain.value = 0
    // Crackle: random-ish AM from a fast square.
    const am = ctx.createOscillator()
    am.type = 'square'
    am.frequency.value = 13
    const amg = ctx.createGain()
    amg.gain.value = 0
    am.connect(amg)
    amg.connect(g.gain)
    src.connect(bp)
    bp.connect(g)
    g.connect(sfxBus)
    src.start()
    am.start()
    fireLoop = { g, amg }
  }
  const t = ctx.currentTime
  fireLoop.g.gain.setTargetAtTime(level * 0.35, t, 0.2)
  fireLoop.amg.gain.setTargetAtTime(level * 0.12, t, 0.2)
}
