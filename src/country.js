// The player's country, for the national flag on their tank's antenna (tankKits.js setCountry).
// The Bloxity SDK has no country / geo API (docs.bloxity.io#html5; its user object carries no such
// field today), so this goes, in order:
//   1. a `country` / `countryCode` on the Bloxity user or guest, should Boxity ever send one;
//   2. the device's time zone (Intl), mapped to its country (countries-and-timezones);
//   3. the region of the browser language ("en-GB" -> gb).
// Result: an ISO 3166-1 alpha-2 code in lower case ("lk", "us"), '' when nothing is known (the paint's
// own pennant stays). Nothing here touches the network or throws.
import { getCountryForTimezone } from 'countries-and-timezones'
import { authState } from './bloxity.js'

const CODE = /^[a-z]{2}$/

// Flag SVGs from flag-icons (MIT): one lazily fetched file per country, only the ones shown are loaded.
const FLAG_URLS = import.meta.glob('../node_modules/flag-icons/flags/4x3/*.svg', { query: '?url', import: 'default' })
const flagUrl = (code) => FLAG_URLS[`../node_modules/flag-icons/flags/4x3/${code}.svg`]

// A code we have a flag for, else ''.
export function normCountry(v) {
  const c = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return CODE.test(c) && flagUrl(c) ? c : ''
}

function fromBloxity() {
  for (const who of [authState.user, authState.guest]) {
    const c = normCountry(who?.countryCode || who?.country)
    if (c) return c
  }
  return ''
}

function fromTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return tz ? normCountry(getCountryForTimezone(tz)?.id) : ''
  } catch {
    return ''
  }
}

function fromLanguage() {
  try {
    for (const lang of navigator.languages?.length ? navigator.languages : [navigator.language]) {
      const region = new Intl.Locale(lang).maximize().region
      const c = normCountry(region)
      if (c) return c
    }
  } catch {
    // Old browser: no Intl.Locale.
  }
  return ''
}

// `?country=xx` in the URL overrides everything (testing).
function fromUrl() {
  try {
    return normCountry(new URLSearchParams(location.search).get('country'))
  } catch {
    return ''
  }
}

export function detectCountry() {
  return fromUrl() || fromBloxity() || fromTimeZone() || fromLanguage()
}

// This player's country (detected once, again after a sign-in: refreshMyCountry() says if it changed).
let mine = null
export function myCountry() {
  if (mine === null) mine = detectCountry()
  return mine
}
export function refreshMyCountry() {
  const c = detectCountry()
  const changed = c !== mine
  mine = c
  return changed
}

// The flag drawn onto a canvas the size of the antenna pennant (cached per code). Rejects if the
// SVG can't be loaded; callers keep the paint's pennant then.
const canvases = new Map()
export function countryFlagCanvas(code, w = 128, h = 80) {
  const key = `${code}:${w}x${h}`
  if (!canvases.has(key)) {
    const p = (async () => {
      const load = flagUrl(code)
      if (!load) throw new Error(`no flag for "${code}"`)
      const img = new Image()
      img.decoding = 'async'
      img.src = await load()
      await img.decode()
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0, w, h)
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'
      ctx.lineWidth = 3
      ctx.strokeRect(1.5, 1.5, w - 3, h - 3)
      return c
    })()
    p.catch(() => canvases.delete(key)) // allow a retry later
    canvases.set(key, p)
  }
  return canvases.get(key)
}
