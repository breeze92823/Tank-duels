import { inputState } from './input.js'
import { segmentClear } from './physics.js'
import { CAMERA, TANK } from './config.js'

// Third-person chase camera on a target ({ renderPosition, velocity, facing }):
// it owns its own yaw/pitch (mouse / right-thumb drag) and orbits the target with
// ONE smoothing stage on the followed point, eased wheel zoom, a speed FOV, a
// gunner's zoom (right mouse) and a ray against static colliders that pulls the
// boom in so it never sits inside a wall. Shake is trauma-based: addShake(t)
// accumulates, the shake is trauma^2 of smooth noise, and trauma decays.
// Showcase (setShowcase): while a Hub shop is open the camera eases off the chase
// boom into a slow swing round the parked tank (drag turns it), framed beside the
// shop panel, then eases back.
const state = { yaw: 0, pitch: CAMERA.startPitch }
const TELEPORT_DISTANCE = 15
const TARGET_HEIGHT = 2 // m: the look-at point is TARGET_HEIGHT * CAMERA.targetHeight above the hull centre

let sensitivity = 1
export function setCameraSensitivity(value) {
  sensitivity = value
}
export const getCameraSensitivity = () => sensitivity

let target = null
export function setCameraTarget(t) {
  target = t
}

const followed = { x: 0, y: 0, z: 0 }
const lastPos = { x: 0, y: 0, z: 0 }
const look = { x: 0, y: 0, z: 0 }
let initialised = false
let zoomTarget = CAMERA.distance
let zoomEased = CAMERA.distance
let rush = 0
let aim = 0 // 0..1 gunner zoom
let clearance = 1
let trauma = 0
let shakeTime = 0

export const getYaw = () => state.yaw
export const getPitch = () => state.pitch
export const getAimZoom = () => aim

export function syncYawTo(facing) {
  state.yaw = facing + Math.PI
  state.pitch = CAMERA.startPitch
}

// --- Showcase ------------------------------------------------------------------------------
// opts: { facing (rad: the side the camera starts on), shiftX, shiftY (where the tank
// sits on screen: the look point is moved this many metres along the camera's right /
// up, so +shiftX puts the tank left of centre), distance, pitch } | null to leave.
let showcase = null
let lastShowcase = null // keeps framing while easing back out
let showK = 0 // 0 = chase, 1 = showcase (eased)
let showAngle = 0 // drag offset
let showTime = 0
export function setShowcase(opts) {
  if (opts) {
    if (!showcase) {
      showAngle = 0
      showTime = 0
    }
    showcase = { distance: 9.5, pitch: 0.3, shiftX: 0, shiftY: 0, ...opts }
  } else showcase = null
}
// Turn the showcase by a drag (pixels).
export function dragShowcase(dx) {
  showAngle = clamp(showAngle - dx * 0.006, -1.5, 1.5)
}
export const inShowcase = () => !!showcase

export function addShake(amount) {
  trauma = Math.min(1, trauma + amount)
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
// Cheap smooth noise: a few incommensurate sines.
const noise = (t, s) => Math.sin(t * 1.0 + s) * 0.5 + Math.sin(t * 2.31 + s * 1.7) * 0.3 + Math.sin(t * 4.77 + s * 2.9) * 0.2

const _sc = { x: 0, y: 0, z: 0 }
const _sl = { x: 0, y: 0, z: 0 }
export function update(camera, dt) {
  // A showcase eats the look input (the shop's own drag turns it instead).
  if (showcase) inputState.look.dx = inputState.look.dy = 0
  const aimSens = 1 - aim * (1 - CAMERA.aimSensitivity)
  state.yaw -= inputState.look.dx * CAMERA.lookSensitivity * sensitivity * aimSens
  state.pitch += inputState.look.dy * CAMERA.lookSensitivity * sensitivity * aimSens
  inputState.look.dx = 0
  inputState.look.dy = 0
  state.pitch = clamp(state.pitch, CAMERA.minPitch, CAMERA.maxPitch)

  if (inputState.zoom !== 0) {
    zoomTarget = clamp(zoomTarget + inputState.zoom * CAMERA.zoomStep, CAMERA.minDistance, CAMERA.maxDistance)
    inputState.zoom = 0
  }
  if (!target) return

  const p = target.renderPosition
  const jump = Math.hypot(p.x - lastPos.x, p.y - lastPos.y, p.z - lastPos.z)
  const teleported = initialised && jump > TELEPORT_DISTANCE
  lastPos.x = p.x
  lastPos.y = p.y
  lastPos.z = p.z
  if (!initialised || teleported) {
    followed.x = p.x
    followed.y = p.y
    followed.z = p.z
    clearance = 1
    initialised = true
  } else {
    const t = 1 - Math.exp(-CAMERA.followLerp * dt)
    followed.x += (p.x - followed.x) * t
    // Vertical follow is softer, so landings and bumps read as motion of the tank, not the camera.
    followed.y += (p.y - followed.y) * (1 - Math.exp(-CAMERA.followLerp * 0.55 * dt))
    followed.z += (p.z - followed.z) * t
  }

  // FOV: widens with speed, narrows for the gunner's zoom.
  const v = target.velocity
  const speed = Math.hypot(v.x, v.z)
  rush += (clamp((speed - 4) / ((target.stats?.maxSpeed ?? TANK.maxSpeed) * 1.5 - 4), 0, 1) - rush) * (1 - Math.exp(-CAMERA.speedEase * dt))
  aim += ((inputState.aimZoom ? 1 : 0) - aim) * (1 - Math.exp(-CAMERA.aimEase * dt))
  const fov = (CAMERA.fov + CAMERA.speedFov * rush) * (1 - aim) + CAMERA.aimFov * aim
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov
    camera.updateProjectionMatrix()
  }

  zoomEased += (zoomTarget - zoomEased) * (1 - Math.exp(-CAMERA.zoomEase * dt))
  // Tall (portrait) screens see less sideways: pull the boom back so the tank fits.
  const portrait = camera.aspect < 1 ? Math.min(1.45, 1 / camera.aspect ** 0.5) : 1
  const distance = Math.max(1, zoomEased * portrait * (1 - aim * 0.25))

  look.x = followed.x
  look.y = followed.y + TARGET_HEIGHT * CAMERA.targetHeight
  look.z = followed.z

  const cp = Math.cos(state.pitch)
  const px = look.x + Math.sin(state.yaw) * cp * distance
  const py = look.y + Math.sin(state.pitch) * distance
  const pz = look.z + Math.cos(state.yaw) * cp * distance

  const hit = segmentClear(look.x, look.y, look.z, px, py, pz)
  const want = hit < 1 ? Math.max(0.08, hit - 0.05) : 1
  clearance = want < clearance ? want : clearance + (want - clearance) * (1 - Math.exp(-CAMERA.clearEase * dt))

  camera.position.set(look.x + (px - look.x) * clearance, look.y + (py - look.y) * clearance, look.z + (pz - look.z) * clearance)

  // Showcase: blend toward a slow swing round the tank (never behind it, where the booth is).
  showK += ((showcase ? 1 : 0) - showK) * (1 - Math.exp(-4 * dt))
  if (showK > 0.001) {
    const S = showcase ?? lastShowcase
    if (showcase) lastShowcase = showcase
    showTime += dt
    const a = S.facing + Math.sin(showTime * 0.35) * 0.7 + showAngle
    const tp = target.renderPosition
    _sl.x = tp.x
    _sl.y = tp.y + 0.9
    _sl.z = tp.z
    const cp2 = Math.cos(S.pitch)
    let sx = _sl.x + Math.sin(a) * cp2 * S.distance
    let sy = _sl.y + Math.sin(S.pitch) * S.distance
    let sz = _sl.z + Math.cos(a) * cp2 * S.distance
    const h = segmentClear(_sl.x, _sl.y, _sl.z, sx, sy, sz)
    if (h < 1) {
      const k = Math.max(0.3, h - 0.05)
      sx = _sl.x + (sx - _sl.x) * k
      sy = _sl.y + (sy - _sl.y) * k
      sz = _sl.z + (sz - _sl.z) * k
    }
    // Frame: shift the look point along the camera's right/up so the tank sits off-centre.
    const fx = _sl.x - sx
    const fz = _sl.z - sz
    const fl = Math.hypot(fx, fz) || 1
    const rx = -fz / fl
    const rz = fx / fl
    _sc.x = _sl.x + rx * S.shiftX
    _sc.y = _sl.y + S.shiftY
    _sc.z = _sl.z + rz * S.shiftX
    const k = showK * showK * (3 - 2 * showK)
    camera.position.set(camera.position.x + (sx - camera.position.x) * k, camera.position.y + (sy - camera.position.y) * k, camera.position.z + (sz - camera.position.z) * k)
    camera.lookAt(look.x + (_sc.x - look.x) * k, look.y + (_sc.y - look.y) * k, look.z + (_sc.z - look.z) * k)
  } else camera.lookAt(look.x, look.y, look.z)

  // Shake on top (after lookAt): rotate + offset in camera space.
  trauma = Math.max(0, trauma - dt * 1.6)
  if (trauma > 0.001) {
    shakeTime += dt * CAMERA.shake.frequency
    const s = trauma * trauma
    const S = CAMERA.shake
    camera.rotateZ(noise(shakeTime, 1) * S.maxAngle * s)
    camera.rotateX(noise(shakeTime, 7) * S.maxAngle * s * 0.6)
    camera.translateX(noise(shakeTime, 13) * S.maxOffset * s)
    camera.translateY(noise(shakeTime, 21) * S.maxOffset * s)
  }
}
