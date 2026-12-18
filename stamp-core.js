// Pure stamp logic. Deliberately imports NOTHING - not the host, not a sibling
// - so the node test harness loads this exact file and the host VM can require
// it as a local plugin module (gui-experimental/opencode.d.ts:11796: "Loads a
// built-in host module (`@opencode/*`, `@rune/*`) or a local plugin module
// (`@self/*`, `./...`)"). Format, zone and decision math carried verbatim from
// the deleted gui-experimental.cjs.
//
// Format options (read once in setup; the host reloads the plugin when the
// entry's options change, so nothing here is reactive):
//   format:   "compact" (default) | "time-only" | "iso" | a token pattern.
//             Tokens: YYYY MM DD HH hh h mm ss A. Every other character -
//             brackets, dashes, colons, spaces - is literal.
//   timezone: "local" (default) | "UTC" | "+HH:MM"/"-HH:MM" fixed offset |
//             an IANA zone name ("Europe/Berlin"). Invalid names fall back
//             to local with a console error. Etc/GMT+N keeps its inverted
//             sign because it goes through Intl, not string math.

const MISSING = "[time unavailable]"

const PRESETS = {
  compact: "[MM-DD h:mm A]",
  "time-only": "[h:mm A]",
  iso: "[YYYY-MM-DD HH:mm:ss]",
}
const TOKEN = /YYYY|MM|DD|HH|hh|h|mm|ss|A/g

function renderStamp(pattern, parts) {
  return pattern.replace(TOKEN, (token) => (parts[token] === undefined ? "?" : parts[token]))
}

function pad2(value) {
  return String(value).padStart(2, "0")
}

// Pull stamp parts out of a Date already in the target zone. `utc` selects the
// getUTC* accessors (fixed-offset paths); false uses the host's local zone.
function partsOf(date, utc) {
  if (Number.isNaN(date.getTime())) return undefined
  const get = (name) => (utc ? date["getUTC" + name]() : date["get" + name]())
  const hour = get("Hours")
  const hour12 = hour % 12 || 12
  return {
    YYYY: String(get("FullYear")),
    MM: pad2(get("Month") + 1),
    DD: pad2(get("Date")),
    HH: pad2(hour),
    h: String(hour12),
    hh: pad2(hour12),
    mm: pad2(get("Minutes")),
    ss: pad2(get("Seconds")),
    A: hour < 12 ? "AM" : "PM",
  }
}

// zone spec -> (ms) -> parts | undefined; NULL for an invalid spec.
function partsReader(spec) {
  if (spec !== undefined && typeof spec !== "string") return null
  const name = spec === undefined ? "" : spec.trim()
  if (name === "" || name.toLowerCase() === "local") return (ms) => partsOf(new Date(ms), false)
  if (name.toUpperCase() === "UTC") return (ms) => partsOf(new Date(ms), true)
  const fixed = /^([+-])(\d{1,2}):([0-5]\d)$/.exec(name)
  if (fixed) {
    if (Number(fixed[2]) > 14) return null
    const minutes = Number(fixed[2]) * 60 + Number(fixed[3])
    const offset = (fixed[1] === "-" ? -minutes : minutes) * 60000
    return (ms) => partsOf(new Date(ms + offset), true)
  }
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: name,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h12",
    })
    return (ms) => {
      const date = new Date(ms)
      if (Number.isNaN(date.getTime())) return undefined
      const fields = {}
      for (const part of fmt.formatToParts(date)) fields[part.type] = part.value
      const hour12 = Number(fields.hour)
      if (!Number.isFinite(hour12)) return undefined
      const pm = String(fields.dayPeriod || "").toUpperCase().includes("P")
      return {
        YYYY: fields.year,
        MM: fields.month,
        DD: fields.day,
        HH: pad2((hour12 % 12) + (pm ? 12 : 0)),
        h: String(hour12),
        hh: pad2(hour12),
        mm: fields.minute,
        ss: fields.second,
        A: pm ? "PM" : "AM",
      }
    }
  } catch (error) {
    return null
  }
}

// parts | undefined -> rendered string | undefined. A zone that cannot read the
// moment yields undefined, never a plausible wrong time; the caller escalates.
function formatWith(pattern, read, ms) {
  if (typeof read !== "function" || !Number.isFinite(ms)) return undefined
  const parts = read(ms)
  return parts === undefined ? undefined : renderStamp(pattern, parts)
}

// The footer state machine, as data so the test can drive all branches without
// a host. `turnMs` is TurnSummary.timestamp ("Epoch timestamp in milliseconds,
// or 0 when unknown" - opencode.d.ts:9053); 0 means the turn is not resolvable.
// `offset` is the clock's ms offset: a number once the clock is ready, undefined
// while a network sync is still pending.
//   stamp       -> render it; the version carries both figures so either moving
//                 re-renders (the host memoizes settled footers).
//   blank       -> streaming turn with no timestamp yet: draw nothing, no noise.
//   unavailable -> settled and still unresolvable: the loud marker, version
//                 "late", so a timeline that catches up can replace it.
function decideStamp(input) {
  const turnMs = Number(input && input.turnMs)
  const completed = !!(input && input.completed)
  const offset = input ? input.offset : undefined
  if (Number.isFinite(turnMs) && turnMs > 0) {
    if (typeof offset !== "number" || !Number.isFinite(offset)) {
      return { kind: "unavailable", ms: 0, version: "clock-pending" }
    }
    return { kind: "stamp", ms: turnMs + offset, version: turnMs + "|" + offset }
  }
  if (!completed) return { kind: "blank", ms: 0, version: "live" }
  return { kind: "unavailable", ms: 0, version: "late" }
}

// ---------------------------------------------------------------------------
// Network time payload parsing (transport lives in clock.js).
// Accepts: a bare number (seconds if < 1e11, else milliseconds), an object field
// epoch_ms|epochMs|epoch|unixtime|timestamp, an object field dateTime|utc|iso
// holding an ISO string (naive ISO assumed UTC), or a timeapi.io-style body with
// year+month+day(+hour,minute,seconds,milliSeconds).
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
  partsOf,
  partsReader,
  formatWith,
  decideStamp,
  toEpoch,
  parseTimePayload,
  DEFAULT_TIME_URL,
}
