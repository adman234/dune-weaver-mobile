// Direct HTTP client for the FluidNC board. Native fetch -> no CORS, no proxy.
// Read routes return JSON; action routes (/sand_*) return plain text "ok"
// (do NOT JSON.parse them); /command?plain=... is fire-and-forget.

import { fetch as binaryFetch } from 'expo/fetch' // WinterCG fetch: typed-array bodies (RN's can't)
import type { RawStatus, RawTime } from './status'
import { demoBoard, isDemoBase } from './demoBoard'
import { log } from '../stores/useAppLog'
import { LED_PALETTE_LIST, type LedPalette } from '../lib/ledPalettes'
import { WLED_FX } from '../lib/wledfx/catalog'

/** Diagnostics trail for failed requests. The 1s status poll is excluded —
 * useStatus logs its connect/disconnect TRANSITIONS instead, so an offline
 * table doesn't flood the ring buffer once a second. */
function logHttpFail(path: string, e: unknown): void {
  if (path.startsWith('/sand_status')) return
  log.error('http', `${path.split('?')[0]}: ${(e as Error)?.message ?? String(e)}`)
}

/** GET/POST /updatefw response. "ready"/"busy" = probe (no file); "ok" =
 * flashed, board reboots ~1s later; "failed" = rejected or bad image. */
export interface UpdateFwResponse {
  status: 'ready' | 'busy' | 'ok' | 'failed'
  fw?: string
  /** Build target ("esp32" | "esp32s3") — which MCU-prefixed release image to
   * flash. Absent on firmware predating it (FirmwareCard then asks the user
   * which board it is before flashing). */
  mcu?: string
}

// ---- WiFi (firmware >= v0.1.8) ----
// The captive-portal routes are registered in EVERY mode, so the app can
// reconfigure a table over the LAN (STA) or while joined to its hotspot.

/** "sta" = on home Wi-Fi; "fallback" = setup hotspot after a failed/absent
 * home join; "standalone" = deliberate hotspot mode ($WiFi/Mode=AP). */
export type WifiMode = 'sta' | 'fallback' | 'standalone'

export interface WifiStatus {
  mode: WifiMode
  /** The saved home-network SSID ("" if none configured). */
  sta_ssid: string
  /** The hotspot name the table broadcasts when in AP/fallback mode. */
  ap_ssid: string
  /** This boot's STA join failure reason ("" if none). */
  fail: string
}

export interface WifiNetwork {
  ssid: string
  rssi: number
  secure: boolean
}

export type WifiScanResult = { status: 'scanning' } | { status: 'ok'; aps: WifiNetwork[] }

/** POST /wifi_save + /wifi_standalone reply. "busy" = the write is idle-gated
 * (boot auto-home / a running pattern) — retry shortly. `reboot` = the table
 * restarts ~0.5s after replying. */
export interface WifiWriteResult {
  status: 'ok' | 'busy' | 'error'
  reboot: boolean
  message?: string
}

/** Clear-before-run modes accepted by the firmware's $Sand/Run command. */
export type ClearMode = 'none' | 'adaptive' | 'in' | 'out' | 'sideway' | 'random'
// The app's ONE clear vocabulary — every picker/label reads these (default first).
// Standing alone (sheet title, toast) prefix them: "Clear from center/edge", "Clear sideways".
export const CLEAR_MODES: { mode: ClearMode; label: string }[] = [
  { mode: 'adaptive', label: 'Adaptive' },
  { mode: 'in', label: 'From center' },
  { mode: 'out', label: 'From edge' },
  { mode: 'sideway', label: 'Sideways' },
  { mode: 'random', label: 'Random' },
  { mode: 'none', label: 'None' },
]
/** One line on what each clear does — under the choice wherever it's picked (mirrors dw's preExecutionOptions copy). */
export const CLEAR_DESC: Record<ClearMode, string> = {
  none: 'Start drawing immediately without clearing the sand first',
  // Shape-neutral: true on round tables (spiral clears) and rectangular ones
  // (the G-code wipes their config names), where adaptive has no start radius
  // to go by and picks at random.
  adaptive: 'Picks from center or from edge to suit where the pattern starts (at random on a rectangular table)',
  in: 'Erases the current pattern from the center outward',
  out: 'Erases the current pattern from the edge inward',
  sideway: 'Sweeps side to side across the sand to erase the current pattern',
  random: 'Picks a random clear direction each run',
}

// ---- LED catalog (mirrors the firmware's Leds.cpp enum tables) ----
// `uses` drives the LED UI: show the Color / Color2 / Palette controls only for
// effects that actually read them. The auto-hue effects take a palette on every
// firmware; with WLED's palettes (firmware reporting LED/Palettes) a palette also
// replaces the first color of the color effects, as in WLED. A few take nothing.

/** What inputs an effect reads, so the UI can hide irrelevant controls. */
export interface LedInputs {
  color?: boolean
  color2?: boolean
  /** Reads $LED/Palette: true = on every firmware; 'wled' = only on firmware with
   *  WLED's palettes (older firmware draws its own colors and ignores it). */
  palette?: true | 'wled'
  /** ball effect: rotation direction (cw/ccw) and start alignment (0..359°). */
  direction?: boolean
  align?: boolean
  /** $LED/Intensity: WLED's label for this effect's second slider (what it
   *  controls); absent = WLED shows no intensity slider and the firmware ignores it. */
  intensity?: string
  /** $LED/Speed: WLED's label when it renames speed (e.g. 'Cooling'); false =
   *  WLED hides the speed slider for this effect; absent = 'Speed'. */
  speed?: string | false
}

export interface LedEffectDef {
  name: string
  label: string
  uses: LedInputs
  /** A ported WLED effect (lib/wledfx): only on firmware with WLED's palettes and
   *  effects (LED/Palettes in /sand_settings). Absent = one of our own. */
  wled?: true
  /** Speed/intensity that picking it resets to; absent = LED_DEFAULT_SPEED / _INTENSITY. */
  defaults?: { speed: number; intensity: number }
}

/** Our own LED effects, in the firmware's order (ids 0..38). */
const OWN_EFFECTS: LedEffectDef[] = [
  { name: 'off', label: 'Off', uses: { speed: false } },
  { name: 'static', label: 'Static', uses: { color: true, speed: false } },
  { name: 'rainbow', label: 'Rainbow', uses: { palette: true, intensity: 'Size' } },
  { name: 'breathe', label: 'Breathe', uses: { palette: 'wled', color: true } },
  { name: 'colorloop', label: 'Color loop', uses: { palette: true, intensity: 'Saturation' } },
  { name: 'theater', label: 'Theater', uses: { palette: 'wled', color: true, intensity: 'Gap size' } },
  { name: 'scan', label: 'Scan', uses: { palette: 'wled', color: true, intensity: '# of dots' } },
  { name: 'running', label: 'Running', uses: { palette: 'wled', color: true, intensity: 'Wave width' } },
  { name: 'sine', label: 'Sine', uses: { palette: 'wled', color: true, intensity: 'Scale' } },
  { name: 'gradient', label: 'Gradient', uses: { palette: 'wled', color: true, color2: true, intensity: 'Spread' } },
  { name: 'sinelon', label: 'Sinelon', uses: { palette: true, intensity: 'Trail' } },
  { name: 'twinkle', label: 'Twinkle', uses: { palette: true, intensity: 'Intensity' } },
  { name: 'sparkle', label: 'Sparkle', uses: { palette: 'wled', color: true } },
  { name: 'fire', label: 'Fire', uses: { palette: 'wled', speed: 'Cooling', intensity: 'Spark rate' } },
  { name: 'candle', label: 'Candle', uses: { palette: 'wled', color: true, intensity: 'Intensity' } },
  { name: 'meteor', label: 'Meteor', uses: { palette: 'wled', color: true, intensity: 'Trail' } },
  { name: 'bouncing', label: 'Bouncing', uses: { palette: 'wled', color: true, speed: 'Gravity', intensity: '# of balls' } },
  { name: 'wipe', label: 'Wipe', uses: { palette: 'wled', color: true, color2: true, intensity: 'Intensity' } },
  { name: 'dualscan', label: 'Dual scan', uses: { palette: 'wled', color: true, color2: true, intensity: '# of dots' } },
  { name: 'juggle', label: 'Juggle', uses: { palette: true, intensity: 'Trail' } },
  { name: 'multicomet', label: 'Multi-comet', uses: { palette: true, intensity: 'Fade' } },
  { name: 'glitter', label: 'Glitter', uses: { palette: true, intensity: 'Intensity' } },
  { name: 'dissolve', label: 'Dissolve', uses: { palette: 'wled', color: true, color2: true, speed: 'Repeat speed', intensity: 'Dissolve speed' } },
  { name: 'ripple', label: 'Ripple', uses: { palette: true, intensity: 'Wave #' } },
  { name: 'drip', label: 'Drip', uses: { palette: 'wled', color: true, speed: 'Gravity', intensity: '# of drips' } },
  { name: 'lightning', label: 'Lightning', uses: { palette: 'wled', intensity: 'Intensity' } },
  { name: 'fireworks', label: 'Fireworks', uses: { palette: true, speed: false, intensity: 'Frequency' } },
  { name: 'plasma', label: 'Plasma', uses: { palette: true, intensity: 'Intensity' } },
  { name: 'heartbeat', label: 'Heartbeat', uses: { palette: 'wled', color: true, intensity: 'Intensity' } },
  { name: 'strobe', label: 'Strobe', uses: { palette: 'wled', color: true } },
  { name: 'police', label: 'Police', uses: {} },
  { name: 'chase', label: 'Chase', uses: { palette: 'wled', color: true, color2: true, intensity: 'Width' } },
  { name: 'railway', label: 'Railway', uses: { palette: 'wled', color: true, color2: true, intensity: 'Smoothness' } },
  { name: 'pacifica', label: 'Pacifica', uses: { palette: 'wled', intensity: 'Angle' } },
  { name: 'aurora', label: 'Aurora', uses: { palette: 'wled', intensity: 'Intensity' } },
  { name: 'pride', label: 'Pride', uses: {} },
  { name: 'colorwaves', label: 'Color waves', uses: { palette: true, intensity: 'Hue' } },
  { name: 'bpm', label: 'BPM', uses: { palette: true } },
  { name: 'ball', label: 'Ball', uses: { color: true, direction: true, align: true } },
]

/** Every LED effect: ours, then the ported WLED ones (lib/wledfx/catalog.ts, generated). */
export const LED_EFFECTS: LedEffectDef[] = [
  ...OWN_EFFECTS,
  ...WLED_FX.map((d): LedEffectDef => ({ name: d.name, label: d.label, uses: d.uses, defaults: d.defaults, wled: true })),
]

/** The effects a table has: the WLED ones only on firmware that reports LED/Palettes. */
export const ledEffectsFor = (wled: boolean): LedEffectDef[] => (wled ? LED_EFFECTS : OWN_EFFECTS)

/** The firmware's $LED/Speed and $LED/Intensity defaults: each effect's designed
 *  look. Picking an effect resets the two sliders to these, like WLED. */
export const LED_DEFAULT_SPEED = 50
export const LED_DEFAULT_INTENSITY = 128
export interface LedSliderReset {
  speed: number
  intensity?: number
}
/** The slider values picking `name` resets to (WLED's per-effect defaults for its effects). */
export function ledEffectDefaults(name: string): { speed: number; intensity: number } {
  return LED_EFFECTS.find((e) => e.name === name)?.defaults ?? { speed: LED_DEFAULT_SPEED, intensity: LED_DEFAULT_INTENSITY }
}

/** $LED/Palette values a table offers, in firmware id order: its LED/Palettes
 *  count (WLED's set), else the original eight — whose id 0 was named 'rainbow'
 *  ('default' since; new firmware still accepts the old name). */
export function ledPalettes(count: number | null): LedPalette[] {
  if (count == null) return LED_PALETTE_LIST.slice(0, 8).map((p, i) => (i === 0 ? { ...p, name: 'rainbow', label: 'Rainbow' } : p))
  return LED_PALETTE_LIST.slice(0, count)
}

/** An effect's input requirements by name (defaults to none), for a table with
 *  (`wledPalettes`) or without WLED's palettes. */
export function ledEffectInputs(name: string, wledPalettes: boolean): LedInputs {
  const uses = LED_EFFECTS.find((e) => e.name === name)?.uses ?? {}
  return uses.palette === 'wled' && !wledPalettes ? { ...uses, palette: undefined } : uses
}

/** Normalize a hex color to bare RRGGBB (no leading '#'), as the firmware wants. */
function hexRRGGBB(hex: string): string {
  return hex.replace(/^#/, '').toUpperCase()
}

/** Clamp+round to the firmware's accepted integer range for a setting. */
function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

/** Normalize a user-entered host/URL into "http://host[:port]" (no trailing /). */
export function normalizeBase(input: string): string {
  let s = input.trim()
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  return s.replace(/\/+$/, '')
}

/** Percent-encode each path segment, preserving "/" (handles spaces/parens). */
function encodePath(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/')
}

// ---- API password ($Sand/Password, firmware ≥ v0.1.11) ----
// When a table is locked, control routes need the key on every request (reads
// stay open). The per-table key lives on the saved board entry; useBoards
// injects the lookup at module load (board.ts can't import useBoards — the
// store already imports normalizeBase from here).
let lookupKey: (base: string) => string | undefined = () => undefined
export function registerKeyLookup(fn: (base: string) => string | undefined): void {
  lookupKey = fn
}
/** X-Sand-Key header for a base; {} when no key is saved. The header is sent
 * on every request (open routes and unlocked tables simply ignore it). */
export function keyHeaders(base: string, override?: string): Record<string, string> {
  const k = override ?? lookupKey(base)
  return k ? { 'X-Sand-Key': k } : {}
}

function withTimeout(ms: number): { signal: AbortSignal; cancel: () => void } {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), ms)
  return { signal: c.signal, cancel: () => clearTimeout(t) }
}

/** Whether the table answers /sand_status: raw, past the gate and the receiving refusal
 * (patternHub's wait for a batch the system is still sending). */
export const tableAnswers = (base: string, timeoutMs: number): Promise<boolean> =>
  getJson(base, '/sand_status', timeoutMs).then(() => true, () => false)

async function getJson<T>(base: string, path: string, timeoutMs = 6000): Promise<T> {
  const { signal, cancel } = withTimeout(timeoutMs)
  try {
    const res = await fetch(`${base}${path}`, { signal, headers: keyHeaders(base) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as T
  } catch (e) {
    logHttpFail(path, e)
    throw e
  } finally {
    cancel()
  }
}

/** The firmware answers 503 when it's momentarily busy / low on heap. */
function isBusy503(e: unknown): boolean {
  return e instanceof Error && /HTTP 503/.test(e.message)
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Like getJson, but a good citizen about the board's transient 503 ("busy: low
 * memory"): instead of failing outright it backs off with jitter and retries a
 * couple of times, so a contended listing read (patterns/playlists during the
 * launch burst) loads a beat later rather than showing an error. Only 503 is
 * retried — real failures (404, network) throw immediately.
 */
async function getJsonRetry<T>(base: string, path: string, tries = 3, timeoutMs?: number): Promise<T> {
  let lastErr: unknown
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await getJson<T>(base, path, timeoutMs)
    } catch (e) {
      lastErr = e
      if (!isBusy503(e) || attempt === tries - 1) throw e
      // Exponential-ish backoff with jitter (~0.5s, ~1s, …) so app + HA + web
      // don't retry in lockstep against the single-threaded server.
      await sleep(500 * 2 ** attempt + Math.floor(Math.random() * 300))
    }
  }
  throw lastErr
}

/** Result of a conditional list GET: `notModified` means "keep your cache". */
export type ConditionalList =
  | { notModified: true }
  | { notModified: false; list: string[]; etag: string | null }

/**
 * Conditional GET of a JSON list route that supports ETag revalidation
 * (/sand_patterns). Sends `If-None-Match` when we hold an ETag; an unchanged
 * catalog comes back as a tiny 304 with no body, so a pull-to-refresh — even
 * with HA also polling the board — barely touches its heap. The full manifest
 * is re-streamed only when it actually changed (a new ETag). Retries the
 * transient 503 with jittered backoff like getJsonRetry.
 */
async function getListConditional(
  base: string,
  path: string,
  etag: string | null | undefined,
  tries = 3,
  timeoutMs = 8000
): Promise<ConditionalList> {
  let lastErr: unknown
  for (let attempt = 0; attempt < tries; attempt++) {
    const { signal, cancel } = withTimeout(timeoutMs)
    try {
      const headers = { ...keyHeaders(base), ...(etag ? { 'If-None-Match': etag } : {}) }
      const res = await fetch(`${base}${path}`, { signal, headers })
      if (res.status === 304) return { notModified: true }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const list = (await res.json()) as string[]
      return { notModified: false, list, etag: res.headers.get('etag') }
    } catch (e) {
      lastErr = e
      if (!isBusy503(e) || attempt === tries - 1) {
        logHttpFail(path, e)
        throw e
      }
      await sleep(500 * 2 ** attempt + Math.floor(Math.random() * 300))
    } finally {
      cancel()
    }
  }
  throw lastErr
}

/** Fetch a small text file streamed from the SD card (e.g. a playlist). */
async function getText(base: string, path: string, timeoutMs = 8000, tries = 3): Promise<string> {
  let lastErr: unknown
  for (let attempt = 0; attempt < tries; attempt++) {
    const { signal, cancel } = withTimeout(timeoutMs)
    try {
      const res = await fetch(`${base}${encodePath(path)}`, { signal, headers: keyHeaders(base) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.text()
    } catch (e) {
      lastErr = e
      if (!isBusy503(e) || attempt === tries - 1) {
        logHttpFail(path, e)
        throw e
      }
      await sleep(500 * 2 ** attempt + Math.floor(Math.random() * 300))
    } finally {
      cancel()
    }
  }
  throw lastErr
}

/**
 * Human-readable message from an error response. /upload failures carry a JSON
 * body with `error.message` (and a `status` string) buried in a full directory
 * listing — extract the message instead of dumping the listing into a toast.
 */
export function httpErrorMessage(status: number, text: string): string {
  try {
    const body = JSON.parse(text) as { status?: string; error?: { message?: string } }
    const msg = body.error?.message || body.status
    if (msg && msg !== 'Ok') return `HTTP ${status}: ${msg}`
  } catch {
    // not JSON — fall through to the raw text
  }
  return `HTTP ${status}: ${text.slice(0, 200)}`
}

/**
 * Fetch a binary file streamed from the SD card (e.g. a preview shard).
 * Callers should scale the timeout with the expected size — the board's
 * single-threaded server drains large files slowly.
 */
async function getBinary(base: string, path: string, timeoutMs = 30000): Promise<Uint8Array> {
  const { signal, cancel } = withTimeout(timeoutMs)
  try {
    const res = await fetch(`${base}${encodePath(path)}`, { signal, headers: keyHeaders(base) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  } finally {
    cancel()
  }
}

/** Fire an action/command route. Returns when the request succeeds; ignores body. */
async function hit(base: string, path: string, timeoutMs = 6000, headers?: Record<string, string>): Promise<void> {
  const { signal, cancel } = withTimeout(timeoutMs)
  try {
    const res = await fetch(`${base}${path}`, { signal, headers: { ...keyHeaders(base), ...headers } })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(httpErrorMessage(res.status, text))
    }
  } catch (e) {
    logHttpFail(path, e)
    throw e
  } finally {
    cancel()
  }
}

function command(base: string, plain: string): Promise<void> {
  return hit(base, `/command?plain=${encodeURIComponent(plain)}`)
}

/**
 * POST a WiFi write (form-encoded, like the captive portal page). The firmware
 * replies JSON on EVERY status (400 validation, 503 busy, 500 error), so parse
 * the body instead of throwing on !ok. Throws only on network/timeout failures
 * — which for these routes can mean the reboot beat the reply out the door;
 * callers decide how to treat that (the portal treats it as the success path).
 */
async function postWifi(base: string, path: string, form?: Record<string, string>, timeoutMs = 10000): Promise<WifiWriteResult> {
  const { signal, cancel } = withTimeout(timeoutMs)
  try {
    const body = form
      ? Object.entries(form)
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
          .join('&')
      : ''
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...keyHeaders(base) },
      body,
      signal,
    })
    const j = (await res.json()) as { status?: string; reboot?: number | string; message?: string }
    return {
      status: j.status === 'ok' ? 'ok' : j.status === 'busy' ? 'busy' : 'error',
      reboot: Number(j.reboot ?? 0) === 1,
      message: j.message,
    }
  } finally {
    cancel()
  }
}

/** UTF-8 byte length of a string (the firmware's `<path>S` size field). */
function utf8Len(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++ } // surrogate pair -> 4 bytes
    else n += 3
  }
  return n
}

/**
 * Upload TEXT content to the SD card — both .thr patterns and .txt playlists
 * (both are plain text). Builds the multipart/form-data body by hand and sends
 * it as a string — RN's FormData file part needs an `{uri}` object that throws
 * "unsupported formdata part implementation" on this RN version; inlining the
 * text avoids that entirely. Same shape the firmware expects: the "<sdPath>S"
 * size field precedes the file part, whose filename is the full SD destination
 * path.
 */
async function uploadTextFile(
  base: string,
  sdPath: string,
  content: string,
  timeoutMs?: number,
  onProgress?: (fraction: number) => void
): Promise<void> {
  const size = utf8Len(content)
  // The board drains uploads slowly (single-threaded server, per-chunk delay,
  // SD writes) — scale the abort timeout with size (~25 KB/s floor) so a
  // multi-MB full-res pattern isn't cancelled mid-transfer.
  const timeout = timeoutMs ?? 30000 + Math.round(size / 25)
  const boundary = `----dwform${Date.now().toString(16)}`
  const head =
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="${sdPath}S"\r\n\r\n` +
    `${size}\r\n` +
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="${sdPath}"\r\n` +
    `Content-Type: application/octet-stream\r\n\r\n`
  const body = `${head}${content}\r\n--${boundary}--\r\n`
  // XHR instead of fetch: RN's fetch cannot report upload progress, XHR's
  // upload.onprogress can — and a multi-MB push takes tens of seconds, so the
  // UI needs it. Behavior otherwise matches the old fetch path.
  const attempt = (): Promise<{ ok: boolean; status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      // dontlist=yes: the firmware otherwise answers every upload with a directory
      // listing nobody reads (an SD walk; measured ~2.6 s of a 1 MB upload on a DW Gold).
      xhr.open('POST', `${base}/upload?dontlist=yes`)
      xhr.timeout = timeout
      xhr.setRequestHeader('Content-Type', `multipart/form-data; boundary=${boundary}`)
      const sandKey = lookupKey(base)
      if (sandKey) xhr.setRequestHeader('X-Sand-Key', sandKey)
      if (onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total))
        }
      }
      xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text: xhr.responseText ?? '' })
      xhr.onerror = () => reject(new Error('network request failed'))
      xhr.ontimeout = () => reject(new Error('upload timed out'))
      xhr.send(body)
    })
  let r = await attempt()
  if (!r.ok) logHttpFail(`/upload ${sdPath}`, new Error(httpErrorMessage(r.status, r.text)))
  // Transient 503 (low heap / SD mount ESP_ERR_NO_MEM): back off and retry —
  // an unretried 503 here is how a delete's manifest update silently failed
  // and let the refetch resurrect the deleted pattern.
  for (let i = 0; !r.ok && r.status === 503 && i < 2; i++) {
    await sleep(600 * 2 ** i + Math.floor(Math.random() * 300))
    r = await attempt()
  }
  if (!r.ok && r.status !== 401 && r.status !== 409 && r.status !== 503 && r.status !== 507) {
    // Most likely a missing target folder (a fresh or computer-wiped SD card
    // has no /playlists or /patterns, and the firmware's fopen doesn't create
    // parents) — create the folders and retry once. Not on 409: v0.2.8+
    // refuses every upload while the table runs, and a resend there gets an
    // RST that reads as "didn't respond" instead of "busy".
    await ensureSdDirs(base, sdPath)
    r = await attempt()
  }
  if (!r.ok) throw new Error(httpErrorMessage(r.status, r.text))
}

/**
 * Delete a file on the SD card, e.g. dir "/playlists/", filename "Old.txt".
 * Idempotent: a manifest entry can outlive its file (a delete whose response
 * was lost — e.g. the pre-dontlist panic era — removed the file but the app
 * never learned), so when the board reports it cannot delete, probe the path:
 * if the file is already gone, treat the delete as done so the caller still
 * clears the ghost from the manifest instead of erroring on it forever.
 */
async function deleteSdFile(base: string, dir: string, filename: string, tries = 3): Promise<void> {
  // dontlist=yes is load-bearing: without it the firmware follows the delete
  // with a full JSON listing of `dir`, and building that in RAM for the
  // ~2000-entry /patterns tree exhausts the heap and panics the board.
  const q = `path=${encodeURIComponent(dir)}&action=delete&filename=${encodeURIComponent(filename)}&dontlist=yes`
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      await hit(base, `/upload?${q}`)
      return
    } catch (e) {
      // The board's first SD touch can bounce with a transient 503 ("No SD
      // card", ESP_ERR_NO_MEM mounting the card) — the immediate retry is
      // what users were doing by hand ("delete twice and it works").
      if (isBusy503(e) && attempt < tries - 1) {
        await sleep(500 * 2 ** attempt + Math.floor(Math.random() * 300))
        continue
      }
      if (await sdFileMissing(base, `${dir}${filename}`)) return
      throw e
    }
  }
}

/** True only when a 1-byte ranged read of the SD path answers 404 (no such file). */
async function sdFileMissing(base: string, sdPath: string): Promise<boolean> {
  const { signal, cancel } = withTimeout(6000)
  try {
    const enc = sdPath.split('/').map(encodeURIComponent).join('/')
    const res = await fetch(`${base}/sd${enc.startsWith('/') ? '' : '/'}${enc}`, {
      signal,
      headers: { ...keyHeaders(base), Range: 'bytes=0-0' },
    })
    return res.status === 404
  } catch {
    return false // can't tell — let the original delete error surface
  } finally {
    cancel()
  }
}

/**
 * Best-effort mkdir of every folder on sdPath's dirname ("/playlists/x.txt" ->
 * createdir "playlists" at "/"). Failures are ignored — including "already
 * exists", which the firmware reports as an HTTP 500 — because the retried
 * upload is the real test.
 */
async function ensureSdDirs(base: string, sdPath: string): Promise<void> {
  const segs = sdPath.split('/').filter(Boolean).slice(0, -1)
  let parent = '/'
  for (const seg of segs) {
    const q = `path=${encodeURIComponent(parent)}&action=createdir&filename=${encodeURIComponent(seg)}&dontlist=yes`
    await hit(base, `/upload?${q}`).catch(() => undefined)
    parent += `${seg}/`
  }
}

/**
 * Probe /updatefw without a file: is the board willing to take an OTA update
 * right now? The firmware answers 409 while a pattern runs, so parse the JSON
 * on any status rather than throwing on !ok.
 */
async function updateProbe(base: string, timeoutMs = 6000): Promise<UpdateFwResponse> {
  const { signal, cancel } = withTimeout(timeoutMs)
  try {
    const res = await fetch(`${base}/updatefw`, { signal, headers: keyHeaders(base) })
    return (await res.json()) as UpdateFwResponse
  } finally {
    cancel()
  }
}

/**
 * Flash a firmware image over OTA (POST /updatefw). Same multipart shape as
 * /upload — a "firmware.binS" size field, then the file part — but the body is
 * BINARY, so it's built as a Uint8Array and sent via expo/fetch (RN's own
 * fetch only takes string/FormData bodies). On "ok" the board reboots ~1s
 * later; the caller then polls /sand_status until it's back.
 */
async function uploadFirmware(base: string, image: Uint8Array, timeoutMs = 180000): Promise<UpdateFwResponse> {
  const boundary = `----dwfw${Date.now().toString(16)}`
  const enc = new TextEncoder()
  const head = enc.encode(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="firmware.binS"\r\n\r\n` +
      `${image.length}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="firmware.bin"; filename="firmware.bin"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`
  )
  const tail = enc.encode(`\r\n--${boundary}--\r\n`)
  const body = new Uint8Array(head.length + image.length + tail.length)
  body.set(head, 0)
  body.set(image, head.length)
  body.set(tail, head.length + image.length)

  const { signal, cancel } = withTimeout(timeoutMs)
  try {
    const res = await binaryFetch(`${base}/updatefw`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, ...keyHeaders(base) },
      body,
      signal,
    })
    return (await res.json()) as UpdateFwResponse
  } finally {
    cancel()
  }
}

const realBoard = {
  // ---- Reads ----
  status: (base: string, timeoutMs = 4000) => getJson<RawStatus>(base, '/sand_status', timeoutMs),
  patterns: (base: string) => getJsonRetry<string[]>(base, '/sand_patterns'),
  /** Conditional /sand_patterns: pass the last ETag to get a 304 when the
   * catalog is unchanged (see getListConditional). Used by the pull-to-refresh
   * path so a re-check is cheap and doesn't contend with HA for board heap. */
  patternsConditional: (base: string, etag: string | null | undefined) =>
    getListConditional(base, '/sand_patterns', etag),
  playlists: (base: string) => getJsonRetry<string[]>(base, '/sand_playlists'),
  settings: (base: string) => getJson<Record<string, string>>(base, '/sand_settings'),

  // ---- Pattern / machine actions ----
  home: (base: string) => hit(base, '/sand_home'),
  stop: (base: string) => hit(base, '/sand_stop'),
  pause: (base: string) => hit(base, '/sand_pause'),
  resume: (base: string) => hit(base, '/sand_resume'),
  /**
   * Run a pattern. `file` is a bare filename like "star.thr". With a clear mode
   * other than "none", uses $Sand/Run (sequences a clear first); otherwise the
   * plain $SD/Run (which works even on configs without a playlist: section).
   */
  runPattern: (base: string, file: string, clear: ClearMode = 'none') => {
    const p = file.startsWith('/') ? file : `/patterns/${file}`
    return clear && clear !== 'none'
      ? command(base, `$Sand/Run=${p} clear=${clear}`)
      : command(base, `$SD/Run=${p}`)
  },
  setFeed: (base: string, mmPerMin: number) => command(base, `$THR/Feed=${Math.round(mmPerMin)}`),
  feedAdjust: (base: string, dir: 'up' | 'down' | 'reset') => hit(base, `/sand_feed?d=${dir}`),
  /**
   * Set the absolute base feed rate (motor mm/min) live — works mid-pattern.
   * Idle persists to $THR/Feed; running is in-memory for the current pattern.
   */
  setFeedLive: (base: string, mmPerMin: number) => hit(base, `/sand_feed?mm=${clampInt(mmPerMin, 10, 500)}`),
  /** Speed as a percent override — the only speed a rectangular table has
   * (its G-code carries its own feeds; `mm=` answers 400 there). */
  setFeedPct: (base: string, pct: number) => hit(base, `/sand_feed?pct=${clampInt(pct, 10, 200)}`),

  // ---- Manual positioning (between patterns; needs Idle + homed, else HTTP 409) ----
  /** Jog the ball to the center (ρ=0). */
  moveToCenter: (base: string) => hit(base, '/sand_goto?rho=0'),
  /** Jog the ball to the perimeter (ρ=1). */
  moveToPerimeter: (base: string) => hit(base, '/sand_goto?rho=1'),
  /** Rectangular tables: jog to machine mm (the firmware clamps to its travel). */
  moveToXY: (base: string, x: number, y: number) => hit(base, `/sand_goto?x=${x.toFixed(1)}&y=${y.toFixed(1)}`),
  /** A rectangular table's size in mm — its configured X/Y travel, the same
   * envelope the firmware's soft limits and goto clamp use. */
  travel: async (base: string): Promise<[number, number]> => {
    const read = async (axis: 'x' | 'y') => {
      const text = await readConfig(base, `$/axes/${axis}/max_travel_mm`)
      const n = Number(/^\s*([\d.]+)/.exec(text)?.[1])
      if (!(n > 0)) throw new Error(`no ${axis} travel in "${text.trim()}"`)
      return n
    }
    return [await read('x'), await read('y')]
  },
  /** The table's config name ("Dune Weaver Gold ThetaRho"): which model a round table is (lib/tableSize.ts). */
  configName: async (base: string): Promise<string> => {
    const name = (await readConfig(base, '$/name')).trim()
    if (!name) throw new Error('no config name')
    return name
  },
  /** Rotate the arm to an absolute angle (radians, continuous — same frame as
   * status.theta), parking the ball at the perimeter. Powers the crash-homing
   * align-orientation nudges. 409 while a previous jog is still finishing. */
  rotateTo: (base: string, thetaRad: number) => hit(base, `/sand_goto?theta=${thetaRad.toFixed(4)}&rho=1`),

  // ---- Motor direction ($Config/FlipAxis) ----
  /** The motors' direction_pin polarity, or null on firmware without
   * $Config/FlipAxis (it answers HTTP 500). Network errors still throw. */
  axisPolarity: async (base: string): Promise<AxisPolarity | null> => {
    try {
      return parseAxisPolarity(await commandText(base, '$Config/FlipAxis'))
    } catch (e) {
      if (/HTTP 500/.test((e as Error)?.message ?? '')) return null
      throw e
    }
  },
  /** Reverse one motor's direction: toggles ":low" on its direction_pin in
   * config.yaml (the firmware keeps the old file as /config-backup.yaml).
   * Idle/Alarm only. Takes effect after reboot(). */
  flipAxis: async (base: string, axis: 'x' | 'y'): Promise<AxisPolarity | null> =>
    parseAxisPolarity(await commandText(base, `$Config/FlipAxis=${axis}`, 15000)),

  // ---- Playlists ----
  runPlaylist: (base: string, name: string) =>
    command(base, `$Playlist/Run=${name.replace(/\.txt$/i, '')}`),
  skip: (base: string) => command(base, '$Playlist/Skip'),
  stopPlaylist: (base: string) => command(base, '$Playlist/Stop'),
  /**
   * Raw text of a playlist file. Files are read from the SD card, which the
   * firmware now requires the explicit "/sd/" mount prefix for — a bare
   * "/playlists/..." resolves to the on-board flash filesystem instead.
   */
  playlistText: (base: string, filename: string) => getText(base, `/sd/playlists/${filename}`),
  /**
   * Raw text of the on-card pattern catalog (/patterns/index.json). Throws
   * "HTTP 404" when the card has none (firmware then live-lists /patterns).
   */
  patternManifest: (base: string) => getText(base, '/sd/patterns/index.json'),
  // ---- Diagnostics (all plain text / JSON, small) ----
  /** Rolling session log (last ~8 KB of runtime log lines; RAM-only). */
  sandLog: (base: string) => getText(base, '/sand_log'),
  /** Boot log; after a panic it still holds the PREVIOUS boot's log. */
  sandBootlog: (base: string) => getText(base, '/sand_bootlog'),
  /** Crash report from the coredump partition ({present:false} when clean). */
  sandCoredump: (base: string) => getJson<Record<string, unknown>>(base, '/sand_coredump'),

  /** The preview-bundle sidecar written by the SD Card Pattern Manager. */
  previewSidecar: (base: string) => getJson<unknown>(base, '/sd/patterns/previews/previews.json'),
  /** One preview-bundle shard (a STORE-mode zip of preview webps). */
  previewShard: (base: string, name: string, timeoutMs?: number) =>
    getBinary(base, `/sd/patterns/previews/${name}`, timeoutMs),
  setPlaylistMode: (base: string, mode: 'single' | 'loop') => command(base, `$Playlist/Mode=${mode}`),
  setPlaylistShuffle: (base: string, on: boolean) => command(base, `$Playlist/Shuffle=${on ? 'ON' : 'OFF'}`),
  setPlaylistPause: (base: string, seconds: number) => command(base, `$Playlist/PauseTime=${Math.round(seconds)}`),
  /** Measure the pause cadence from each pattern's start instead of its end. */
  setPlaylistPauseFromStart: (base: string, on: boolean) => command(base, `$Playlist/PauseFromStart=${on ? 'ON' : 'OFF'}`),
  /** Default clear sequenced before each pattern in a playlist. */
  setPlaylistClearPattern: (base: string, mode: ClearMode) => command(base, `$Playlist/ClearPattern=${mode}`),
  // ---- Custom clear patterns + speed ($Playlist/ClearIn|ClearOut|ClearSpeed, firmware ≥ v0.1.11) ----
  // Point the "from center" / "from edge" clears at any pattern file (full SD
  // path, e.g. "/patterns/spiral.thr"); "" restores the firmware's built-in
  // clear. Non-destructive — unlike the old web app, which overwrote the stock
  // clear files.
  setPlaylistClearIn: (base: string, sdPath: string) => command(base, `$Playlist/ClearIn=${sdPath}`),
  setPlaylistClearOut: (base: string, sdPath: string) => command(base, `$Playlist/ClearOut=${sdPath}`),
  /** Feed (motor mm/min) for clear moves; 0 = same as the pattern feed ($THR/Feed). */
  setPlaylistClearSpeed: (base: string, mmPerMin: number) => command(base, `$Playlist/ClearSpeed=${Math.max(0, Math.round(mmPerMin))}`),
  /** Re-home every n patterns while a playlist runs (0 = never). */
  setPlaylistAutoHome: (base: string, every: number) => command(base, `$Playlist/AutoHome=${Math.max(0, Math.round(every))}`),
  /** Homing mode: 'sensor' (homes both axes via sensors) or 'crash' (drives to a
   * physical stop, then zeroes theta/rho). Idle-gated by the firmware. */
  // ---- API password ($Sand/Password, firmware ≥ v0.1.11) ----
  /** Set (1–32 chars) or clear ('') the table's API password. Idle-gated; on a
   * locked table the request must carry the CURRENT key (attached from the
   * saved board entry automatically). */
  setSandPassword: (base: string, pw: string) => command(base, `$Sand/Password=${pw}`),
  /** Probe whether `key` unlocks a locked table — throws "HTTP 401" when it
   * doesn't. ($G is a harmless modal-state query; on an OPEN table any key
   * "works", which is fine — the caller saves it and it's simply unused.) */
  testKey: (base: string, key: string) => hit(base, `/command?plain=${encodeURIComponent('$G')}`, 6000, { 'X-Sand-Key': key }),

  setHomingMode: (base: string, mode: 'sensor' | 'crash') => command(base, `$Sand/HomingMode=${mode}`),
  /** Sensor-homing angular offset in degrees, so the radial arm points East.
   * Idle-gated by the firmware. */
  setThetaOffset: (base: string, deg: number) => command(base, `$Sand/ThetaOffset=${Math.round(deg)}`),
  /** Playlist to auto-run on boot once the table reaches Idle ("" = off).
   * `name` is the bare playlist name. */
  setPlaylistAutostart: (base: string, name: string) => command(base, `$Playlist/Autostart=${name}`),
  // Boot-run options — separate from the manual-run $Playlist/* settings (applied
  // only to the on-boot auto-play, so the two never bleed into each other).
  setPlaylistAutostartMode: (base: string, mode: 'single' | 'loop') => command(base, `$Playlist/AutostartMode=${mode}`),
  setPlaylistAutostartShuffle: (base: string, on: boolean) => command(base, `$Playlist/AutostartShuffle=${on ? 'ON' : 'OFF'}`),
  setPlaylistAutostartPause: (base: string, seconds: number) => command(base, `$Playlist/AutostartPause=${Math.max(0, Math.round(seconds))}`),
  setPlaylistAutostartPauseFromStart: (base: string, on: boolean) => command(base, `$Playlist/AutostartPauseFromStart=${on ? 'ON' : 'OFF'}`),
  setPlaylistAutostartClear: (base: string, mode: ClearMode) => command(base, `$Playlist/AutostartClear=${mode}`),

  // ---- LEDs (only effective if the table has `leds:` configured) ----
  // Use the LIVE setter ($Sand/Led=) rather than the persisted $LED/* settings:
  // when idle it persists to NVS just the same, but while a pattern is RUNNING it
  // applies as an in-memory override that beats the Run/Idle state hook (which
  // would otherwise mask $LED/Effect) and is committed to NVS on return to idle.
  // This is what lets the user actually turn the ring on/off / recolor mid-pattern.
  // `reset` restores the slider defaults in the SAME command, as WLED does when
  // an effect is picked. Leave `intensity` out for firmware without the key.
  setLedEffect: (base: string, effect: string, reset?: LedSliderReset) =>
    command(base, `$Sand/Led=effect=${effect}${reset ? ` speed=${reset.speed}` : ''}${reset?.intensity != null ? ` intensity=${reset.intensity}` : ''}`),
  setLedPalette: (base: string, palette: string) => command(base, `$Sand/Led=palette=${palette}`),
  setLedColor: (base: string, hex: string) => command(base, `$Sand/Led=color=${hexRRGGBB(hex)}`),
  setLedColor2: (base: string, hex: string) => command(base, `$Sand/Led=color2=${hexRRGGBB(hex)}`),
  setLedBrightness: (base: string, value: number) => command(base, `$Sand/Led=brightness=${clampInt(value, 0, 255)}`),
  setLedSpeed: (base: string, value: number) => command(base, `$Sand/Led=speed=${clampInt(value, 1, 255)}`),
  /** fw ≥ the release that adds `LED/Intensity` to /sand_settings (older rejects the key). */
  setLedIntensity: (base: string, value: number) => command(base, `$Sand/Led=intensity=${clampInt(value, 0, 255)}`),
  /** Strip length. A setting, not a live key: idle/paused only (IdleError while drawing). */
  setLedCount: (base: string, n: number) => command(base, `$LED/Count=${clampInt(n, 1, 400)}`),
  /** Wire color order (GRB, RGB, …, GRBW for RGBW strips) — firmware with $LED/Order
   * only (present in /sand_settings). A setting: idle/paused only, applies next frame. */
  setLedOrder: (base: string, order: string) => command(base, `$LED/Order=${order}`),
  /** Ball effect: rotation direction. */
  setLedDirection: (base: string, dir: 'cw' | 'ccw') => command(base, `$Sand/Led=direction=${dir}`),
  /** Ball effect: start alignment in degrees (0..359). */
  setLedAlign: (base: string, deg: number) => command(base, `$Sand/Led=align=${clampInt(deg, 0, 359)}`),
  /** Ball effect: glow size in LEDs (1..200). */
  setLedBallSize: (base: string, leds: number) => command(base, `$Sand/Led=size=${clampInt(leds, 1, 200)}`),
  /** Ball effect: tracking-blob brightness (0..255), independent of master + bg. */
  setLedBallBright: (base: string, value: number) => command(base, `$Sand/Led=fgbright=${clampInt(value, 0, 255)}`),
  /** Ball effect: background brightness (0..255), independent of master + blob. */
  setLedBallBgBright: (base: string, value: number) => command(base, `$Sand/Led=bgbright=${clampInt(value, 0, 255)}`),
  /** Ball effect: background mode — "static" (solid Color2), "off", or any effect name. */
  setLedBallBg: (base: string, bg: string) => command(base, `$Sand/Led=bg=${bg}`),
  /** Effect to force while the table is moving (Run/Jog/Home); "none" = don't override. */
  setLedRunEffect: (base: string, effect: string) => command(base, `$LED/RunEffect=${effect}`),
  /** Effect to force while the table is Idle/Hold; "none" = don't override. */
  setLedIdleEffect: (base: string, effect: string) => command(base, `$LED/IdleEffect=${effect}`),

  // ---- Quiet hours ("Still Sands"; needs a set clock on the table) ----
  setQuietEnabled: (base: string, on: boolean) => command(base, `$Sands/Enabled=${on ? 'ON' : 'OFF'}`),
  /** Slots string, e.g. "21:00-08:00@daily" or comma-separated "HH:MM-HH:MM@days". */
  setQuietSlots: (base: string, slots: string) => command(base, `$Sands/Slots=${slots}`),
  /** Turn LEDs off during quiet hours. */
  setQuietLedOff: (base: string, on: boolean) => command(base, `$Sands/LedOff=${on ? 'ON' : 'OFF'}`),
  /** ON: finish the current pattern before pausing; OFF: feed-hold mid-pattern. */
  setQuietFinishPattern: (base: string, on: boolean) => command(base, `$Sands/FinishPattern=${on ? 'ON' : 'OFF'}`),

  // ---- Clock / timezone (the wall clock the quiet-hours schedule runs against) ----
  /** Read the table's clock: {epoch, synced, local, tz}. */
  time: (base: string) => getJson<RawTime>(base, '/sand_time'),
  /** Push a unix epoch and/or POSIX TZ to the table (app clock sync). */
  syncTime: (base: string, opts: { epoch?: number; tz?: string }) => {
    const p: string[] = []
    if (opts.epoch != null) p.push(`epoch=${Math.round(opts.epoch)}`)
    if (opts.tz) p.push(`tz=${encodeURIComponent(opts.tz)}`)
    return hit(base, `/sand_time?${p.join('&')}`)
  },

  // ---- WiFi (firmware >= v0.1.8; older builds 404 these routes) ----
  wifiStatus: (base: string) => getJson<WifiStatus>(base, '/wifi_status'),
  /** Async network scan. Answers {status:"scanning"} until done — poll ~1.5s.
   * The firmware's JSONencoder emits numbers as strings; coerce here. */
  wifiScan: async (base: string, rescan = false): Promise<WifiScanResult> => {
    const raw = await getJson<{ status: string; aps?: { ssid: string; rssi: number | string; secure: number | string }[] }>(
      base,
      `/wifi_scan${rescan ? '?rescan=1' : ''}`
    )
    if (raw.status !== 'ok') return { status: 'scanning' }
    return {
      status: 'ok',
      aps: (raw.aps ?? []).map((a) => ({ ssid: a.ssid, rssi: Number(a.rssi), secure: Number(a.secure) === 1 })),
    }
  },
  /** Save home-network credentials. On "ok" the table reboots into STA>AP:
   * it either joins the network or the fallback hotspot returns with `fail`. */
  wifiSave: (base: string, ssid: string, password: string) => postWifi(base, '/wifi_save', { ssid, password }),
  /** Switch to standalone hotspot mode ($WiFi/Mode=AP). Applies live from the
   * hotspot (reboot:false); from home Wi-Fi the table reboots (reboot:true). */
  wifiStandalone: (base: string) => postWifi(base, '/wifi_standalone'),

  // ---- System ----
  /** Clear an Alarm without homing. A soft/hard-limit alarm is FluidNC's
   * Critical state, which only a reset (Ctrl-X) clears: `$X` answers Ok there
   * and changes nothing. So reset first (/restart_reload; it redirects to a 503
   * page, so its status means nothing), then `$X` for every other alarm. Only
   * offered in Alarm: a reset mid-move aborts it and loses position. */
  unlock: async (base: string) => {
    const { signal, cancel } = withTimeout(6000)
    try {
      await fetch(`${base}/restart_reload`, { signal, headers: keyHeaders(base) })
    } finally {
      cancel()
    }
    await command(base, '$X')
  },
  /** Reboot the controller ($Bye); it needs ~25-30s to rejoin Wi-Fi. */
  reboot: (base: string) => command(base, '$Bye'),
  /**
   * Rename the table on the network ($Hostname; firmware >= v0.1.18 — older
   * builds accept the write, answer Ok, and silently drop it, so callers MUST
   * version-gate; see lib/renameTable.ts). Applies live to /sand_status and
   * <name>.local; the router's DHCP name follows on the table's next reboot.
   * Letters/digits/"-" only, 1..32 chars — the firmware rejects anything else.
   * Idle-gated like every /command write (503 during motion).
   */
  setHostname: (base: string, hostname: string) => command(base, `$Hostname=${hostname}`),
  /** Ask whether an OTA firmware update can start ("ready" vs "busy"). */
  updateProbe,
  /** Flash a firmware image over OTA; the board reboots itself on success. */
  uploadFirmware,

  // ---- SD file ops (upload / delete) ----
  uploadTextFile,
  deleteSdFile,
}

// ---- Client-side concurrency gate (PER BOARD) ----
// The board runs a single-threaded web server with a tiny socket pool. Opening
// several TCP connections at once — the launch burst fires status + patterns +
// time + log almost simultaneously — can exhaust its sockets and wedge it (see
// the WiFi-scan socket-exhaustion history). Cap concurrent in-flight requests
// to the board so calls queue CLIENT-side instead of racing for sockets. Two
// (not one) so a slow listing read can't stall reachability detection: the poll
// still gets a slot.
//
// The gate is keyed BY BASE: the socket pool being protected belongs to one
// physical board, and each board has its own. A single global gate meant a
// hung/unreachable table (whose requests block until they time out, 4–8 s each)
// held both slots and starved EVERY other table — so switching away to a
// healthy table left the new table's requests queued behind the dead one's,
// making the hang appear to "carry over". Per-base gates isolate that: a wedged
// table can only ever stall itself. Demo base bypasses entirely (in-memory).
const MAX_CONCURRENCY = 2
interface Gate { inflight: number; waiters: Array<() => void> }
const gates = new Map<string, Gate>()

function gateFor(base: string): Gate {
  let g = gates.get(base)
  if (!g) {
    g = { inflight: 0, waiters: [] }
    gates.set(base, g)
  }
  return g
}

function acquire(base: string): Promise<void> {
  const g = gateFor(base)
  if (g.inflight < MAX_CONCURRENCY) {
    g.inflight++
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => g.waiters.push(resolve))
}

function release(base: string): void {
  const g = gateFor(base)
  const next = g.waiters.shift()
  if (next) next() // hand the slot straight to the next waiter (count unchanged)
  else {
    g.inflight--
    // Drop idle gates so the map can't grow unbounded as boards come and go
    // (DHCP relocations mint new base strings).
    if (g.inflight <= 0 && g.waiters.length === 0) gates.delete(base)
  }
}

/** A config value (`$/…`): the firmware answers in the body ("$/name=Dune Weaver Pro ThetaRho"), but 503 while moving. */
/**
 * Run a $ command and return its reply text, for commands that report
 * something (e.g. $Config/FlipAxis). The firmware answers a refused or unknown
 * command with HTTP 500 and an "Error: …" body. Not getText: its per-segment
 * path encoding would mangle the query.
 */
async function commandText(base: string, plain: string, timeoutMs = 8000): Promise<string> {
  const path = `/command?plain=${encodeURIComponent(plain)}`
  const { signal, cancel } = withTimeout(timeoutMs)
  try {
    const res = await fetch(`${base}${path}`, { signal, headers: keyHeaders(base) })
    const text = await res.text().catch(() => '')
    if (!res.ok) throw new Error(httpErrorMessage(res.status, text))
    return text
  } catch (e) {
    logHttpFail(path, e)
    throw e
  } finally {
    cancel()
  }
}

/** Polarity of each motor's direction_pin in config.yaml, as $Config/FlipAxis
 * reports it ("x=low y=normal"; on a round table x = θ, y = ρ). `low` only
 * means the pin is inverted, not that the motor is wrong. */
export interface AxisPolarity {
  x: 'low' | 'normal'
  y: 'low' | 'normal'
}

/** Parse $Config/FlipAxis's report. Null when either axis is missing. */
export function parseAxisPolarity(text: string): AxisPolarity | null {
  const read = (axis: 'x' | 'y') => {
    const m = new RegExp(`\\b${axis}=(low|normal)\\b`).exec(text)
    return m ? (m[1] as 'low' | 'normal') : null
  }
  const x = read('x')
  const y = read('y')
  return x && y ? { x, y } : null
}

async function readConfig(base: string, path: string): Promise<string> {
  // Not getText: its per-segment path encoding would mangle the query.
  const { signal, cancel } = withTimeout(5000)
  try {
    const res = await fetch(`${base}/command?plain=${encodeURIComponent(path)}`, { signal, headers: keyHeaders(base) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    const at = text.indexOf('=')
    if (at < 0) throw new Error(`no value in "${text.trim()}"`)
    return text.slice(at + 1).split(/\r?\n/)[0]
  } finally {
    cancel()
  }
}

/**
 * The board client used everywhere. Dispatches per-call by the FIRST argument
 * (the board base): a `DEMO_BASE` routes to the in-memory `demoBoard` simulator,
 * any real URL hits the firmware over HTTP. This keeps the demo table invisible
 * to every screen/store — they all just call `board.x(base, …)` as before.
 * Real-board calls pass through the concurrency gate above.
 */
/**
 * A Pattern Hub batch is sending to this table (lib/tableBatch.ts, through Expo's
 * UploadTask, not this client): its single-threaded server answers nothing else
 * until that request ends, so every call to it is refused at once instead of
 * timing out one by one (and the UI says why). Set by lib/patternHub.ts.
 */
let receivingBase: string | null = null
export function setTableReceiving(base: string | null): void {
  receivingBase = base
}
export function tableReceiving(): string | null {
  return receivingBase
}
export class TableReceivingError extends Error {
  constructor() {
    super('The table is receiving patterns. Try again when the sync is done.')
    this.name = 'TableReceivingError'
  }
}

export const board: typeof realBoard = new Proxy(realBoard, {
  get(target, prop, receiver) {
    const realValue = Reflect.get(target, prop, receiver)
    if (typeof realValue !== 'function') return realValue
    const demoFn = (demoBoard as Record<string, unknown>)[prop as string]
    return (...args: unknown[]) => {
      const base = args[0] as string
      if (isDemoBase(base)) {
        return typeof demoFn === 'function'
          ? (demoFn as (...a: unknown[]) => unknown)(...args)
          : Promise.resolve() // action with no demo impl -> silent success
      }
      if (receivingBase && base === receivingBase) return Promise.reject(new TableReceivingError())
      return acquire(base).then(() => {
        let out: unknown
        try {
          out = (realValue as (...a: unknown[]) => unknown).apply(target, args)
        } catch (e) {
          release(base) // synchronous throw before a promise existed
          throw e
        }
        return Promise.resolve(out).finally(() => release(base))
      })
    }
  },
})

/** Quick reachability test used when adding a board. */
export async function testBoard(base: string): Promise<boolean> {
  try {
    const s = await board.status(base, 4000)
    return typeof s?.state === 'string'
  } catch {
    return false
  }
}
