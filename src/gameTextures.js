// Canvas painters for Tank Duels: arena tiles, track treads, smoke/fire puffs,
// scorch marks, track prints and the hull flag. All small (<= 256 px) so they
// stay cheap on phones; colours are white-ish where a material tint does the rest.
import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three'
import { mulberry32 } from './textures.js'

function canvas(w, h = w) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

export function tex(c, { repeat = false, srgb = true } = {}) {
  const t = new CanvasTexture(c)
  if (srgb) t.colorSpace = SRGBColorSpace
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping
  t.minFilter = LinearMipmapLinearFilter
  t.anisotropy = 4
  return t
}

// One arena tile: pale face, soft grout, a cross where four tiles meet
// (the reference's "studded grid" look). Tinted by the material colour.
export function paintArenaTile(size = 256) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const rand = mulberry32(77)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, size, size)
  // Faint mottling so big surfaces don't look like flat plastic.
  for (let i = 0; i < 260; i++) {
    const r = 6 + rand() * 26
    ctx.fillStyle = `rgba(${rand() < 0.5 ? '0,0,0' : '255,255,255'},${0.015 + rand() * 0.025})`
    ctx.beginPath()
    ctx.arc(rand() * size, rand() * size, r, 0, Math.PI * 2)
    ctx.fill()
  }
  // Grout along two edges (the tile repeats, so that frames every tile once).
  const g = Math.max(2, size / 96)
  ctx.fillStyle = 'rgba(70,64,60,0.2)'
  ctx.fillRect(0, 0, size, g)
  ctx.fillRect(0, 0, g, size)
  ctx.fillStyle = 'rgba(255,255,255,0.5)'
  ctx.fillRect(0, g, size, g * 0.6)
  ctx.fillRect(g, 0, g * 0.6, size)
  // The cross at the corner, drawn in all four corners so it wraps whole.
  const arm = size * 0.09
  const w = size * 0.028
  ctx.fillStyle = 'rgba(60,56,54,0.15)'
  for (const [cx, cy] of [
    [0, 0],
    [size, 0],
    [0, size],
    [size, size],
  ]) {
    ctx.fillRect(cx - arm, cy - w, arm * 2, w * 2)
    ctx.fillRect(cx - w, cy - arm, w * 2, arm * 2)
    ctx.beginPath()
    ctx.arc(cx, cy, w * 2.2, 0, Math.PI * 2)
    ctx.fill()
  }
  return c
}

// Track tread: rubber-dark belt with two steel grousers per repeat (V runs along the belt).
export function paintTread(w = 64, h = 64) {
  const c = canvas(w, h)
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#2a2d33'
  ctx.fillRect(0, 0, w, h)
  for (let i = 0; i < 2; i++) {
    const y = (i + 0.5) * (h / 2)
    ctx.fillStyle = '#4a4f58'
    ctx.fillRect(0, y - h * 0.11, w, h * 0.22)
    ctx.fillStyle = '#62686f'
    ctx.fillRect(0, y - h * 0.11, w, h * 0.05)
    ctx.fillStyle = '#1b1d21'
    ctx.fillRect(w * 0.46, y - h * 0.2, w * 0.08, h * 0.4) // centre guide horn gap
  }
  return c
}

// Soft lumpy smoke puff (white; tinted per particle). Several offset blobs make
// the outline cauliflower-like instead of a perfect disc.
export function paintPuff(size = 64, seed = 5) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const rand = mulberry32(seed)
  const blobs = 9
  for (let i = 0; i < blobs; i++) {
    const a = rand() * Math.PI * 2
    const d = rand() * size * 0.16
    const x = size / 2 + Math.cos(a) * d
    const y = size / 2 + Math.sin(a) * d
    const r = size * (0.22 + rand() * 0.14)
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'rgba(255,255,255,0.9)')
    g.addColorStop(0.55, 'rgba(255,255,255,0.55)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  }
  return c
}

// Hot glow for fire and sparks: white core, fast falloff.
export function paintGlow(size = 64) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.25, 'rgba(255,255,255,0.8)')
  g.addColorStop(0.6, 'rgba(255,255,255,0.2)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return c
}

// Muzzle flash: a bright star with a round core.
export function paintFlash(size = 128) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const m = size / 2
  ctx.translate(m, m)
  const spikes = 7
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.beginPath()
  for (let i = 0; i <= spikes * 2; i++) {
    const r = i % 2 === 0 ? m * 0.98 : m * 0.28
    const a = (i / (spikes * 2)) * Math.PI * 2
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  ctx.fill()
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, m * 0.55)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, m * 0.55, 0, Math.PI * 2)
  ctx.fill()
  return c
}

// Scorch: a soot blot with ragged edges and a darker centre.
export function paintScorch(size = 128) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const rand = mulberry32(31)
  const m = size / 2
  for (let i = 0; i < 40; i++) {
    const a = rand() * Math.PI * 2
    const d = rand() * m * 0.55
    const r = m * (0.12 + rand() * 0.3)
    const x = m + Math.cos(a) * d
    const y = m + Math.sin(a) * d
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'rgba(18,14,12,0.35)')
    g.addColorStop(1, 'rgba(18,14,12,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  }
  // Radial streaks thrown out by the blast.
  ctx.strokeStyle = 'rgba(25,20,18,0.25)'
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI * 2
    ctx.lineWidth = 1 + rand() * 3
    ctx.beginPath()
    ctx.moveTo(m + Math.cos(a) * m * 0.3, m + Math.sin(a) * m * 0.3)
    ctx.lineTo(m + Math.cos(a) * m * (0.7 + rand() * 0.28), m + Math.sin(a) * m * (0.7 + rand() * 0.28))
    ctx.stroke()
  }
  return c
}

// One track print: a row of grouser bars.
export function paintTrackPrint(w = 32, h = 64) {
  const c = canvas(w, h)
  const ctx = c.getContext('2d')
  ctx.clearRect(0, 0, w, h)
  for (let i = 0; i < 3; i++) {
    const y = (i + 0.5) * (h / 3)
    ctx.fillStyle = 'rgba(40,34,30,0.55)'
    ctx.fillRect(w * 0.06, y - h * 0.07, w * 0.88, h * 0.14)
  }
  return c
}

// Pennant on the antenna: team colour, a pale band and a star.
export function paintFlag(main = '#2f6b3a', band = '#f2c230', star = '#ffffff', w = 128, h = 80) {
  const c = canvas(w, h)
  const ctx = c.getContext('2d')
  ctx.fillStyle = main
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = band
  ctx.fillRect(0, 0, w * 0.22, h)
  ctx.fillStyle = star
  const cx = w * 0.6
  const cy = h / 2
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? h * 0.3 : h * 0.12
    const a = -Math.PI / 2 + (i / 10) * Math.PI * 2
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r)
  }
  ctx.fill()
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'
  ctx.lineWidth = 3
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3)
  return c
}

// Ring for shockwaves: a thin bright band, transparent inside and out.
export function paintRing(size = 128) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const m = size / 2
  const g = ctx.createRadialGradient(m, m, m * 0.55, m, m, m)
  g.addColorStop(0, 'rgba(255,255,255,0)')
  g.addColorStop(0.7, 'rgba(255,255,255,0.75)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return c
}

// Archery-style target face for the tutorial dummies.
export function paintTarget(size = 128) {
  const c = canvas(size)
  const ctx = c.getContext('2d')
  const m = size / 2
  const rings = ['#f4f1ea', '#d9342b', '#f4f1ea', '#d9342b', '#f4f1ea']
  rings.forEach((col, i) => {
    ctx.fillStyle = col
    ctx.beginPath()
    ctx.arc(m, m, m * (1 - i * 0.19), 0, Math.PI * 2)
    ctx.fill()
  })
  return c
}
