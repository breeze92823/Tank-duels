// Touch controls, shown on coarse-pointer devices (and whenever a finger touches
// the screen; a mouse click hides them again, so hybrid devices get whichever
// they are using). Everything feeds inputState via input.js:
//   left zone   - floating joystick (appears under the thumb) -> move, analog
//   right zone  - one-finger drag -> look, two-finger pinch -> zoom
//   buttons     - fire (hold, drag to aim), jump, dash, zoom (toggle)
import './touch.css'
import { COARSE_POINTER, TOUCH } from './config.js'
import { inputState, requestLock, setTouchMove } from './input.js'

function el(tag, className, html = '') {
  const e = document.createElement(tag)
  e.className = className
  e.innerHTML = html
  return e
}

// A pointerdown that fires `fn` (no click delay, no focus, no emulated mouse).
function button(className, html, fn) {
  const b = el('button', `touch-btn ${className}`, html)
  b.type = 'button'
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    fn(b)
  })
  return b
}

const isFinger = (e) => e.pointerType === 'touch' || e.pointerType === 'pen'

// Keeps a finger's moves on its zone even when it slides off. Throws if the
// pointer is already gone; the zone still works without capture.
function capture(zone, id) {
  try {
    zone.setPointerCapture(id)
  } catch {
    // Ignore.
  }
}

function setVisible(on) {
  document.body.classList.toggle('touch-ui', on)
  if (!on) setTouchMove(0, 0)
}

function installJoystick(zone) {
  const base = el('div', 'joy-base')
  const knob = el('div', 'joy-knob')
  base.appendChild(knob)
  zone.appendChild(base)

  let id = null
  let cx = 0
  let cy = 0
  let radius = 1

  const release = () => {
    id = null
    base.classList.remove('active')
    base.style.left = base.style.top = '' // back to its resting spot
    knob.style.transform = ''
    setTouchMove(0, 0)
  }

  zone.addEventListener('pointerdown', (e) => {
    if (!isFinger(e)) return requestLock()
    if (id !== null) return
    e.preventDefault()
    id = e.pointerId
    capture(zone, id)
    const zr = zone.getBoundingClientRect()
    radius = base.offsetWidth / 2
    cx = e.clientX
    cy = e.clientY
    base.style.left = `${cx - zr.left}px`
    base.style.top = `${cy - zr.top}px`
    base.classList.add('active')
  })
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return
    let dx = e.clientX - cx
    let dy = e.clientY - cy
    const len = Math.hypot(dx, dy)
    if (len > radius) {
      dx *= radius / len
      dy *= radius / len
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`
    const mag = Math.min(len / radius, 1)
    const live = mag < TOUCH.deadZone ? 0 : (mag - TOUCH.deadZone) / (1 - TOUCH.deadZone)
    const k = len > 0 ? live / Math.min(len, radius) : 0
    setTouchMove(dx * k, -dy * k)
  })
  zone.addEventListener('pointerup', (e) => e.pointerId === id && release())
  zone.addEventListener('pointercancel', (e) => e.pointerId === id && release())
}

function installLook(zone) {
  const fingers = new Map() // pointerId -> { x, y }
  let pinch = 0 // finger spread last frame, 0 = not pinching

  const spread = () => {
    const [a, b] = fingers.values()
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  const lift = (e) => {
    fingers.delete(e.pointerId)
    pinch = fingers.size >= 2 ? spread() : 0
  }

  zone.addEventListener('pointerdown', (e) => {
    if (!isFinger(e)) return requestLock()
    e.preventDefault()
    capture(zone, e.pointerId)
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (fingers.size >= 2) pinch = spread()
  })
  zone.addEventListener('pointermove', (e) => {
    const f = fingers.get(e.pointerId)
    if (!f) return
    const dx = e.clientX - f.x
    const dy = e.clientY - f.y
    f.x = e.clientX
    f.y = e.clientY
    if (fingers.size === 1) {
      inputState.look.dx += dx * TOUCH.lookScale
      inputState.look.dy += dy * TOUCH.lookScale
    } else {
      // Fingers apart = zoom in (negative notches), together = out.
      const now = spread()
      inputState.zoom -= (now - pinch) / TOUCH.pinchPixelsPerNotch
      pinch = now
    }
  })
  zone.addEventListener('pointerup', lift)
  zone.addEventListener('pointercancel', lift)
}

// Right-thumb cluster: FIRE (hold; dragging on it also aims, like a gun trigger
// you can steer with), JUMP, DASH and a ZOOM toggle for the gunner's sight.
export function installTouch() {
  const root = el('div', 'touch-root')
  const left = el('div', 'touch-zone touch-left')
  const right = el('div', 'touch-zone touch-right')
  installJoystick(left)
  installLook(right)

  const cluster = el('div', 'touch-cluster')
  const fire = el('button', 'touch-btn fire', 'FIRE')
  fire.type = 'button'
  let fireId = null
  let fx = 0
  let fy = 0
  fire.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (fireId !== null) return
    fireId = e.pointerId
    capture(fire, fireId)
    fx = e.clientX
    fy = e.clientY
    inputState.fire = true
    fire.classList.add('on')
  })
  fire.addEventListener('pointermove', (e) => {
    if (e.pointerId !== fireId) return
    inputState.look.dx += (e.clientX - fx) * TOUCH.lookScale
    inputState.look.dy += (e.clientY - fy) * TOUCH.lookScale
    fx = e.clientX
    fy = e.clientY
  })
  const releaseFire = (e) => {
    if (e.pointerId !== fireId) return
    fireId = null
    inputState.fire = false
    fire.classList.remove('on')
  }
  fire.addEventListener('pointerup', releaseFire)
  fire.addEventListener('pointercancel', releaseFire)

  let zoomed = false
  cluster.append(
    fire,
    button('jump', 'JUMP', () => {
      inputState.jump = true
    }),
    button('dash', 'DASH', () => {
      inputState.dash = true
    }),
    button('zoom', 'ZOOM', (b) => {
      zoomed = !zoomed
      b.classList.toggle('on', zoomed)
      inputState.aimZoom = zoomed
    }),
  )

  root.append(left, right, cluster)
  document.body.appendChild(root)

  setVisible(COARSE_POINTER)
  // Whatever the player last used decides which controls are on screen.
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (isFinger(e)) setVisible(true)
      else if (e.pointerType === 'mouse') setVisible(false)
    },
    { capture: true },
  )
}

export const isTouchUi = () => document.body.classList.contains('touch-ui')
