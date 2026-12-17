// Keyboard + mouse. WASD/arrows drive (camera-relative, consumed by main.js),
// left mouse fires (held = fire again when reloaded), right mouse zooms the gun sight,
// mouse look while pointer-locked (click grabs, Esc releases; drag where it is
// refused or not yet granted) and wheel
// zoom (consumed by camera.js), edge-triggered actions cleared by their consumer.
// Touch controls (touch.js) write look/zoom/jump directly and move/sprint via
// setTouchMove/setTouchSprint, which are merged with the keys here.
import { SLOTS } from './config.js'

export const inputState = {
  move: { x: 0, z: 0 }, // x = strafe (+ right), z = forward (+ forward)
  look: { dx: 0, dy: 0 }, // raw pixels since the camera last read them
  zoom: 0, // wheel notches since the camera last read them (+ = away)
  sprint: false,
  jump: false, // edge: cleared by the consumer
  dash: false, // edge
  boost: false, // edge
  fire: false, // held
  fireTap: false, // edge: a click where pointer lock is refused
  aimZoom: false, // held (right mouse / touch toggle)
  slot: null, // 'main' | 'secondary' (config SLOTS) when a slot key was pressed (edge)
  interact: false, // edge: E (hub stalls / Launch Pad)
  support: false, // edge: R / the Support hotbar slot
}

// One wheel notch per WheelEvent.deltaMode (pixels, lines, pages), so a trackpad
// and a mouse zoom at the same rate.
const NOTCH_PER_DELTA = [1 / 100, 1 / 3, 1]

const held = new Set()
const keyActions = new Map() // code -> fn, for one-shot keys (mode toggle, day/night...)
let orbiting = false // right-drag fallback where pointer lock is refused
let canvas = null
const touch = { x: 0, z: 0, sprint: false }

export const isLocked = () => !!canvas && document.pointerLockElement === canvas
// Pointer lock can reject (sandboxed frame, post-Escape cooldown); that is not a fault.
export function requestLock() {
  if (!canvas || isLocked()) return
  const r = canvas.requestPointerLock?.()
  if (r instanceof Promise) r.catch(() => {})
}

// Registers a one-shot key (fires on keydown, never on auto-repeat).
export function onKey(code, fn) {
  keyActions.set(code, fn)
}

function recomputeMove() {
  let x = 0
  let z = 0
  if (held.has('KeyW') || held.has('ArrowUp')) z += 1
  if (held.has('KeyS') || held.has('ArrowDown')) z -= 1
  if (held.has('KeyD') || held.has('ArrowRight')) x += 1
  if (held.has('KeyA') || held.has('ArrowLeft')) x -= 1
  inputState.move.x = Math.max(-1, Math.min(1, x + touch.x))
  inputState.move.z = Math.max(-1, Math.min(1, z + touch.z))
  inputState.sprint = held.has('ShiftLeft') || held.has('ShiftRight') || touch.sprint
}

// Joystick vector, each axis -1..1 (analog: a half tilt walks at half speed).
export function setTouchMove(x, z) {
  touch.x = x
  touch.z = z
  recomputeMove()
}

export function setTouchSprint(on) {
  touch.sprint = on
  recomputeMove()
}

export function install(showMenu, canvasEl) {
  canvas = canvasEl
  document.addEventListener('pointerlockchange', () => {
    if (isLocked()) orbiting = false
  })
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
    if (e.repeat) return
    if (e.code === 'Escape') {
      showMenu()
      return
    }
    held.add(e.code)
    if (e.code === 'Space') inputState.jump = true
    if (e.code === 'KeyQ' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') inputState.dash = true
    if (e.code === 'Digit1' || e.code === 'Numpad1') inputState.slot = SLOTS[0]
    if (e.code === 'Digit2' || e.code === 'Numpad2') inputState.slot = SLOTS[1]
    if (e.code === 'Digit3' || e.code === 'Numpad3' || e.code === 'KeyE') inputState.boost = true
    if (e.code === 'KeyF') inputState.fire = true
    if (e.code === 'KeyE') inputState.interact = true // hub: use the stall / Launch Pad (flow.js)
    if (e.code === 'KeyR') inputState.support = true // the Support item's active part (support.js)
    keyActions.get(e.code)?.()
    recomputeMove()
  })
  window.addEventListener('keyup', (e) => {
    held.delete(e.code)
    if (e.code === 'KeyF') inputState.fire = false
    recomputeMove()
  })
  let press = null // where an unlocked left click started (a short click there = fire)
  window.addEventListener('pointerdown', (e) => {
    const onWorld = e.target === canvas
    if (e.pointerType !== 'mouse') return
    if (e.button === 2 && onWorld) {
      inputState.aimZoom = true
      if (!isLocked()) orbiting = true
    }
    if (e.button === 0 && onWorld) {
      if (isLocked()) {
        inputState.fire = true
        return
      }
      // A click on the world takes the cursor (Esc gives it back; never on touch: there is no
      // cursor). Until the lock lands (or where it is refused) a drag turns the camera and a
      // short click fires.
      requestLock()
      orbiting = true
      press = { x: e.clientX, y: e.clientY, t: performance.now() }
    }
  })
  window.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse') return
    if (e.button === 0) {
      inputState.fire = false
      if (press && !isLocked() && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6 && performance.now() - press.t < 350) inputState.fireTap = true
      press = null
    }
    if (e.button === 2) inputState.aimZoom = false
    if (e.button === 0 || e.button === 2) orbiting = false
  })
  window.addEventListener('pointermove', (e) => {
    if (!orbiting && !isLocked()) return
    inputState.look.dx += e.movementX || 0
    inputState.look.dy += e.movementY || 0
  })
  // Only the game world zooms: a wheel over a HUD panel must not also move the camera.
  window.addEventListener(
    'wheel',
    (e) => {
      if (e.target !== canvas) return
      e.preventDefault()
      inputState.zoom += e.deltaY * (NOTCH_PER_DELTA[e.deltaMode] ?? NOTCH_PER_DELTA[0])
    },
    { passive: false },
  )
  window.addEventListener('contextmenu', (e) => e.preventDefault())
  window.addEventListener('blur', () => {
    held.clear()
    orbiting = false
    inputState.jump = false
    inputState.fire = false
    inputState.aimZoom = false
    recomputeMove()
  })
}
