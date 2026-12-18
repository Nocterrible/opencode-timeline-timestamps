// Pure stamp logic. Deliberately imports NOTHING - not the host, not a sibling -
// so the node test harness loads this exact file unchanged and the host VM can
// require it as a local plugin module (opencode.d.ts:11796: "…or a local plugin
// module (`@self/*`, `./...`)").
//
// WHY THIS FILE USES NEITHER `Intl` NOR A LOCAL DATE GETTER (the 0.2.1 fix):
// the plugin runtime is Psychoscript, and "Psychoscript does not expose a global
// Intl" (packages/cli-rs/crates/plugin/src/script/psychoscript.d.ts:326 at
// v2.6.3). Date's own string form is "a deterministic ISO string rather than a
// host locale/timezone string" (same file :2420) - the sandbox has no host
// timezone to read. So a script-side local getter silently yields UTC (the bug a
// UTC-8 user saw: 19:51 PST rendered as 03:51), and an IANA name can never
// resolve. Everything here therefore shifts the INSTANT by an offset handed in as
// data and reads UTC getters, which are zone-independent. Do not reintroduce
// getHours()/Intl.DateTimeFormat here; the fix is only real while they are absent.
//
// Options live in README; the two that matter to this file are `format` (tokens
// YYYY MM DD HH hh h mm ss A, everything else literal) and `timezone`, whose
// accepted values are "local" | "UTC" | "+HH:MM"/"-HH:MM" - and nothing else.
// A spec this function cannot resolve is returned as a tagged failure so the
// footer renders the loud marker; a zone we cannot resolve is never quietly
// rendered as some other zone.

const MISSING = "[time unavailable]"

// Presets carry no brackets since 0.2.2: the brackets existed to visually fence a
// bare, unlabeled stamp, and init now prefixes the fixed label - "assistant turn
// end: " as of 0.2.3, from LABEL in init.js - so the brackets are noise. Nothing
// is lost:
// brackets are literal characters in the token grammar, so
// "format": "[MM-DD h:mm A]" reproduces 0.2.1 byte for byte, and the suite asserts
// that rather than arguing it.
const PRESETS = {
  compact: "MM-DD h:mm A",
  "time-only": "h:mm A",
  iso: "YYYY-MM-DD HH:mm:ss",
}
const TOKEN = /YYYY|MM|DD|HH|hh|h|mm|ss|A/g

function renderStamp(pattern, parts) {
  return pattern.replace(TOKEN, (token) => (parts[token] === undefined ? "?" : parts[token]))
}

function pad2(value) {
  return String(value).padStart(2, "0")
}

// Wall-clock fields of an instant that has ALREADY been shifted into the target
// zone. UTC getters only, on purpose: they are the only zone-independent read a
// Psychoscript sandbox has (see the header). The old second parameter that
// selected local getters is gone with the bug it enabled.
function utcParts(date) {
  if (Number.isNaN(date.getTime())) return undefined
  const hour = date.getUTCHours()
  const hour12 = hour % 12 || 12
  return {
    YYYY: String(date.getUTCFullYear()),
    MM: pad2(date.getUTCMonth() + 1),
    DD: pad2(date.getUTCDate()),
    HH: pad2(hour),
    h: String(hour12),
    hh: pad2(hour12),
    mm: pad2(date.getUTCMinutes()),
    ss: pad2(date.getUTCSeconds()),
    A: hour < 12 ? "AM" : "PM",
  }
}

// -8h  -> "-08:00" (for logs and the self-check, never for rendering).
function offsetToText(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "?"
  const sign = seconds < 0 ? "-" : "+"
  const abs = Math.abs(Math.trunc(seconds))
  return sign + pad2(Math.floor(abs / 3600)) + ":" + pad2(Math.floor((abs % 3600) / 60))
}

// The zone decision, as pure data. `zoneAt(instantMs) -> seconds | undefined` is
// the caller's bridge to the host's System.UtcOffset; this file never looks it up.
//   { kind: "zone", offsetSec, label }          -> render at ms + offsetSec * 1000
//   { kind: "unsupported", spec, reason }       -> loud marker, one error
//   { kind: "no-host", spec }                   -> loud marker, one error
// `spec === undefined` means "the caller engages no zone system" and shifts by 0;
// only the pure tests take that path - init.js always passes a timezone string.
function resolveZone(spec, instantMs, zoneAt) {
  if (spec === undefined) return { kind: "zone", offsetSec: 0, label: "unspecified" }
  if (typeof spec !== "string") return { kind: "unsupported", spec: String(spec), reason: "the option is not a string" }
  const name = spec.trim()
  if (name === "") return { kind: "unsupported", spec: name, reason: "the option is empty" }
  if (name.toLowerCase() === "local") {
    if (typeof zoneAt !== "function") return { kind: "no-host", spec: name }
    let seconds
    try {
      seconds = zoneAt(Number.isFinite(instantMs) ? instantMs : 0)
    } catch (error) {
      return { kind: "no-host", spec: name, detail: String((error && error.message) || error) }
    }
    if (typeof seconds !== "number" || !Number.isFinite(seconds)) return { kind: "no-host", spec: name }
    return { kind: "zone", offsetSec: seconds, label: name }
  }
  if (name.toUpperCase() === "UTC") return { kind: "zone", offsetSec: 0, label: "UTC" }
  const fixed = /^([+-])(\d{1,2}):([0-5]\d)$/.exec(name)
  if (fixed) {
    if (Number(fixed[2]) > 14) return { kind: "unsupported", spec: name, reason: "the offset is beyond ±14:00" }
    const minutes = Number(fixed[2]) * 60 + Number(fixed[3])
    return { kind: "zone", offsetSec: (fixed[1] === "-" ? -minutes : minutes) * 60, label: name }
  }
  return { kind: "unsupported", spec: name, reason: "it is a named zone (IANA, Etc/GMT±N, UTC±N or GMT±N)" }
}

// One sentence that names the reason AND the supported set. Loud on purpose: the
// 0.2.0 bug was a quiet wrong time, so no zone failure may print nothing.
function zoneErrorText(zone) {
  if (zone && zone.kind === "no-host") {
    return (
      '[timeline-timestamps] timezone "' + (zone.spec || "local") + '" needs the host System.UtcOffset service and it is unavailable' +
      (zone.detail ? " (" + zone.detail + ")" : "") + "; stamps show " + MISSING + ". Use \"UTC\" or a fixed offset like \"-08:00\"."
    )
  }
  return (
    '[timeline-timestamps] timezone "' + (zone && zone.spec ? zone.spec : "?") + '" is not supported' +
    (zone && zone.reason ? ": " + zone.reason : "") +
    " (the plugin runtime has no Intl - psychoscript.d.ts:326 at v2.6.3); use \"local\", \"UTC\", or a fixed offset like \"-08:00\"."
  )
}

// A FIXED-zone reader (offset spec or "UTC") for tests and for a caller that has
// already settled on a constant zone. It deliberately takes NO zone bridge: it can
// only resolve at instant 0, so it could never answer DST correctly, and a "local"
// spec passed here comes back null rather than a reader that would shift every
// stamp by the 1970 offset. Per-instant zones go through decideStamp, which queries
// the host at the stamped instant - that is the only local path.
function partsReader(spec) {
  const zone = resolveZone(spec, 0)
  if (zone.kind !== "zone") return null
  const shift = zone.offsetSec * 1000
  return (ms) => utcParts(new Date(ms + shift))
}

// parts | undefined -> rendered string | undefined. A moment nothing can read
// yields undefined, never a plausible time; the caller escalates to the marker.
function formatWith(pattern, read, ms) {
  if (typeof read !== "function" || !Number.isFinite(ms)) return undefined
  const parts = read(ms)
  return parts === undefined ? undefined : renderStamp(pattern, parts)
}

// The single decision point for one footer. Data in, verdict out - no host.
//   turnMs        TurnSummary.timestamp ("Epoch timestamp in milliseconds, or 0
//                 when unknown" - opencode.d.ts:9053).
//   offset        the NETWORK clock's calibration in ms: a number once synced,
//                 undefined while a sync is pending. Applied FIRST.
//   timezone      the resolved option (init always passes one).
//   zoneAt        bridge to System.UtcOffset(seconds at an instant). Applied
//                 SECOND, queried at the stamped instant so a historical stamp
//                 lands on the right side of a DST boundary.
//   stamp        -> render decided.ms; the version carries the turn instant, the
//                   clock offset and the zone offset, so any of them moving
//                   rebuilds the memo (the host memoizes settled footers).
//   blank        -> streaming turn, nothing listed yet: draw nothing.
//   unavailable  -> settled and unresolvable ("late"), a pending clock, or a zone
//                   that cannot be resolved. Never a guessed wall clock.
function decideStamp(input) {
  const turnMs = Number(input && input.turnMs)
  const completed = !!(input && input.completed)
  const offset = input ? input.offset : undefined
  if (Number.isFinite(turnMs) && turnMs > 0) {
    if (typeof offset !== "number" || !Number.isFinite(offset)) {
      return { kind: "unavailable", ms: 0, version: "clock-pending" }
    }
    const stampedMs = turnMs + offset
    const zone = resolveZone(input ? input.timezone : undefined, stampedMs, input ? input.zoneAt : undefined)
    if (zone.kind !== "zone") {
      return { kind: "unavailable", ms: 0, version: "zone-" + zone.kind + ":" + String(zone.spec || ""), zone }
    }
    const version = turnMs + "|" + offset + (zone.offsetSec === 0 ? "" : "|z" + zone.offsetSec)
    return { kind: "stamp", ms: stampedMs + zone.offsetSec * 1000, stampedMs, zone, version }
  }
  if (!completed) return { kind: "blank", ms: 0, version: "live" }
  return { kind: "unavailable", ms: 0, version: "late" }
}

// The 0.2.1 self-check, as pure data: the offset we derived from the host must
// agree with how the host itself renders its zone (I18n.Date(ms, "timeZone"),
// e.g. "GMT-7"). Returns { ok, derived, host, parsed } - `parsed` false means the
// host string was unreadable, which degrades the check to a note, not a verdict.
function checkZoneAgreement(derivedSec, hostText) {
  const derived = { seconds: derivedSec, text: offsetToText(derivedSec) }
  if (typeof hostText !== "string" || !hostText) return { ok: null, derived, host: hostText, parsed: false }
  const match = /GMT(?:([+-])(\d{1,2})(?::?(\d{2}))?)?/i.exec(hostText)
  if (!match) return { ok: null, derived, host: hostText, parsed: false }
  let seconds = 0
  if (match[1]) {
    seconds = (Number(match[2]) * 3600 + Number(match[3] || 0) * 60) * (match[1] === "-" ? -1 : 1)
  }
  return { ok: seconds === derivedSec, derived, host: hostText, parsed: true, hostSeconds: seconds }
}

// ---------------------------------------------------------------------------
// Network time payload parsing (transport lives in clock.js). The payload is an
// INSTANT, so nothing here is zone-dependent: epoch seconds or ms (number or
// numeric string), fields epoch_ms|epochMs|epoch|unixtime|timestamp, a
// dateTime|utc|iso string (naive ISO is UTC), or a timeapi.io-style
// year+month+day(+hour,minute,seconds,milliSeconds) body.
// ---------------------------------------------------------------------------
const DEFAULT_TIME_URL = "https://timeapi.io/api/time/current/zone?timeZone=UTC"

function toEpoch(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.abs(value) < 1e11 ? value * 1000 : value
  if (typeof value === "string") {
    const text = value.trim()
    if (/^-?\d+(\.\d+)?$/.test(text)) return Math.abs(Number(text)) < 1e11 ? Number(text) * 1000 : Number(text)
    // Already zoned (Z, +HH:MM, +HHMM, -HH)? Leave it to Date.parse. Naive ISO gets UTC.
    const withZone = /(\d)(Z|[+-]\d{2}(?::?\d{2})?)$/i.test(text) ? text : text + "Z"
    const parsed = Date.parse(withZone)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  return undefined
}

function parseTimePayload(text) {
  if (typeof text !== "string" || !text) return undefined
  const direct = toEpoch(text)
  if (direct !== undefined) return direct
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined
  for (const key of ["epoch_ms", "epochMs", "epoch", "unixtime", "timestamp"]) {
    if (body[key] !== undefined) {
      const ms = toEpoch(body[key])
      if (ms !== undefined) return ms
    }
  }
  for (const key of ["dateTime", "utc", "iso"]) {
    if (body[key] !== undefined) {
      const ms = toEpoch(body[key])
      if (ms !== undefined) return ms
    }
  }
  if (typeof body.year === "number" && typeof body.month === "number" && typeof body.day === "number") {
    return Date.UTC(
      body.year,
      body.month - 1,
      body.day,
      body.hour || 0,
      body.minute || 0,
      body.seconds ?? body.second ?? 0,
      body.milliSeconds ?? body.milliseconds ?? 0,
    )
  }
  return undefined
}

module.exports = {
  MISSING,
  PRESETS,
  renderStamp,
  utcParts,
  offsetToText,
  resolveZone,
  zoneErrorText,
  partsReader,
  formatWith,
  decideStamp,
  checkZoneAgreement,
  toEpoch,
  parseTimePayload,
  DEFAULT_TIME_URL,
}
