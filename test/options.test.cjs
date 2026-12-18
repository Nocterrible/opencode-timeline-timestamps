// Node harness for the timeline-timestamps plugin. Plain node, zero deps.
// Run: node test/options.test.cjs  ->  "PASS <n> assertions, 0 failed", exit 0.
//
// The host (OpenCode Desktop 1.1.1, contract 1.21) evaluates the plugin inside
// its own VM, where `require` resolves host modules (@opencode/plugin,
// @opencode/ui) and local sibling modules (./stamp-core, ./clock) - and nothing
// else. We mirror that: loadCjs compiles the real files and resolves relative
// ids against them, while host ids come from the fakes below. An id the host
// would not hand out throws, so an accidental `solid-js`/`@opencode/plugin/gui`
// import fails here instead of shipping.
//
// Sections 1-13 carried from 0.1.0; 14-17 from the 0.2.0 footer port; 3b/5b/5c/9b/
// 16i-16m/18 are the 0.2.1 timezone fix; 19 is the 0.2.2 alignment sweep; 20 is the
// 0.2.2 attribution label.
// SIZE - 973 lines: more than double the fleet's 450 target and well past the ~900
// split threshold, so this is the required justification, not a silent number. It
// stays one file because of the fleet's own trap, "green over an unnamed subset": the
// runner is one command printing one PASS line and `n` is the assertion count, so a
// split across modules makes a silently-unloaded file look like a smaller pass - and a
// behaviour fix is the wrong moment to discover that. OWED DEBT, in its own change,
// at this seam: test/harness.cjs (loadCjs/assert/quiet/sweeps/helpers), core legs 1-10,
// static sweep 18, host legs 11-17 and 19-20; split against a pinned count and assert
// the pinned number, not merely that the run is green.
// Pinned count: 4283. If you add or remove an assertion, change this number in the
// same commit - the header and the printed PASS must agree.
const fs = require("fs")
const path = require("path")

const ROOT = path.join(__dirname, "..")

function loadCjs(rel, host) {
  const source = fs.readFileSync(path.join(ROOT, rel), "utf8")
  const mod = { exports: {} }
  const requireLocal = (id) => {
    if (host && Object.prototype.hasOwnProperty.call(host, id)) return host[id]
    if (id.startsWith("./") || id.startsWith("../") || id.startsWith("@self/")) {
      const bare = id.startsWith("@self/") ? id.slice(6) : id
      const joined = path.posix
        .normalize(path.posix.dirname(rel.split(path.sep).join("/")) + "/" + bare)
        .replace(/^\.\//, "")
      return loadCjs(joined.endsWith(".js") ? joined : joined + ".js", host)
    }
    throw new Error("unexpected host module required by " + rel + ": " + id)
  }
  new Function("module", "exports", "require", source)(mod, mod.exports, requireLocal)
  return mod.exports
}

const core = loadCjs("stamp-core.js", {})
const clockModule = loadCjs("clock.js", { "./stamp-core": core })
const initModule = loadCjs("init.js", {
  "@opencode/plugin": { defineWindow: (setup) => ({ __setup: setup }) },
  "@opencode/ui": {
    row: (props, children) => ({ kind: "row", props, children }),
    text: (content, props) => ({ kind: "text", props, content }),
    spacer: (props) => ({ kind: "spacer", props }),
  },
})

const fails = []
let n = 0
function assert(cond, name) {
  n++
  if (!cond) fails.push(name)
}
const quiet = async (fn) => {
  const real = { log: console.log, info: console.info, warn: console.warn, error: console.error }
  const lines = []
  const warns = []
  const errors = []
  // Every level is captured, and warn/error are kept in their own buckets: "a healthy
  // install stays quiet" is a claim about LEVELS, and a flat log array cannot express
  // it - an informational diagnostic and a warning would look identical to the
  // assertions, which is how a noisy install passes a quiet-install test.
  const capture = (bucket) => (...args) => {
    const text = args.map(String).join(" ")
    lines.push(text)
    if (bucket) bucket.push(text)
  }
  console.log = capture(null)
  console.info = capture(null)
  console.warn = capture(warns)
  console.error = capture(errors)
  try {
    return { result: await fn(), lines, warns, errors }
  } finally {
    console.log = real.log
    console.info = real.info
    console.warn = real.warn
    console.error = real.error
  }
}

// 0.2.1 RE-ANCHOR of the parity baseline. The old sweep compared against
// formatStampLegacy, whose baseline was the SCRIPT's local zone - exactly the
// thing the plugin runtime does not have ("Psychoscript does not expose a global
// Intl", packages/cli-rs/crates/plugin/src/script/psychoscript.d.ts:326 at v2.6.3;
// Date.toString is host-timezone-free, :2420). Carrying that baseline would have
// pinned the bug into the suite. The sweep now pins the arithmetic against an
// EXPLICIT host offset, and the expected string is computed here by the test's own
// UTC-getter math, so a wrong core cannot agree with itself. The deleted legacy
// assertions are listed in CHANGELOG.
const HOST_OFFSET_SEC = -28800 // the fake host's zone: UTC-8, no DST (the owner's case)
const hostOffsetAt = () => HOST_OFFSET_SEC
const zeroOffsetAt = () => 0
const utcRead = (ms) => core.utcParts(new Date(ms))

// Independent renderer for the expected string. Deliberately duplicates no
// stamp-core code path: its own pad, its own getUTC* reads, its own token pass.
function expectStampAtOffset(ms, offsetSec, pattern) {
  const d = new Date(ms + offsetSec * 1000)
  if (Number.isNaN(d.getTime())) return undefined
  const p = (v) => String(v).padStart(2, "0")
  const hour = d.getUTCHours()
  const hour12 = hour % 12 || 12
  const parts = {
    YYYY: String(d.getUTCFullYear()),
    MM: p(d.getUTCMonth() + 1),
    DD: p(d.getUTCDate()),
    HH: p(hour),
    h: String(hour12),
    hh: p(hour12),
    mm: p(d.getUTCMinutes()),
    ss: p(d.getUTCSeconds()),
    A: hour < 12 ? "AM" : "PM",
  }
  return pattern.replace(/YYYY|MM|DD|HH|hh|h|mm|ss|A/g, (token) => (parts[token] === undefined ? "?" : parts[token]))
}

const compact = (reader, ms) => core.renderStamp(core.PRESETS.compact, reader(ms))

// 1. Host-offset parity: the compact preset must equal the independently computed
// wall clock at a fixed -08:00 host offset. 2000 LCG-seeded epochs in 2001..2031.
let lcg = 123456789
const start = Date.UTC(2001, 0, 1)
const span = Date.UTC(2031, 11, 31) - start
for (let i = 0; i < 2000; i++) {
  lcg = (lcg * 1103515245 + 12379) & 0x7fffffff
  const ms = start + (lcg % span)
  const decided = core.decideStamp({ turnMs: ms, completed: true, offset: 0, timezone: "local", zoneAt: hostOffsetAt })
  assert(decided.kind === "stamp", `parity: host zone resolved @${ms}`)
  assert(
    core.formatWith(core.PRESETS.compact, utcRead, decided.ms) === expectStampAtOffset(ms, HOST_OFFSET_SEC, core.PRESETS.compact),
    `host-offset parity @${ms}`,
  )
}

// 1b. Midnight/noon edges: local hours 0/11/12/13 -> 12 AM / 11 AM / 12 PM / 1 PM.
// Instants are built with Date.UTC at a ZERO host offset, so "local" is UTC and the
// expected string is a literal - no dependence on the machine running the test.
for (const [h, m, expected] of [[0, 37, "12:37 AM"], [11, 4, "11:04 AM"], [12, 15, "12:15 PM"], [13, 26, "1:26 PM"]]) {
  for (const day of [15, 16]) {
    const ms = Date.UTC(2026, 9, day, h, m, 0, 0)
    const decided = core.decideStamp({ turnMs: ms, completed: true, offset: 0, timezone: "local", zoneAt: zeroOffsetAt })
    assert(core.formatWith(core.PRESETS.compact, utcRead, decided.ms).endsWith(expected), `edge h=${h} day=${day} local-via-host`)
    assert(core.formatWith(core.PRESETS.compact, core.partsReader("UTC"), ms).endsWith(expected), `edge h=${h} day=${day} explicit UTC`)
  }
}

// 2. Preset shapes at a machine-independent zone (+00:00), through both the
// raw render path and the formatWith path init.js uses.
const epoch = Date.UTC(2026, 10, 25, 9, 8, 0)
const utc = core.partsReader("+00:00")
assert(compact(utc, epoch) === "11-25 9:08 AM", "preset compact @ +00:00 (brackets dropped in 0.2.2; label is added at render)")
assert(core.renderStamp(core.PRESETS["time-only"], utc(epoch)) === "9:08 AM", "preset time-only @ +00:00")
assert(core.renderStamp(core.PRESETS.iso, utc(epoch)) === "2026-11-25 09:08:00", "preset iso @ +00:00")
assert(core.formatWith(core.PRESETS.compact, utc, epoch) === "11-25 9:08 AM", "formatWith compact @ +00:00")
// The no-loss argument for dropping the brackets, asserted rather than argued:
// brackets are literal characters in the token grammar, so the 0.2.1 shape is one
// option value away, byte for byte.
assert(core.renderStamp("[MM-DD h:mm A]", utc(epoch)) === "[11-25 9:08 AM]", "literal bracketed pattern reproduces 0.2.1 compact exactly")
assert(core.renderStamp("[h:mm A]", utc(epoch)) === "[9:08 AM]", "literal bracketed pattern reproduces 0.2.1 time-only exactly")
assert(core.renderStamp("[YYYY-MM-DD HH:mm:ss]", utc(epoch)) === "[2026-11-25 09:08:00]", "literal bracketed pattern reproduces 0.2.1 iso exactly")
assert(core.formatWith(core.PRESETS.compact, utc, NaN) === undefined, "formatWith non-finite -> undefined")

// 3. Fixed offsets: epoch shift + UTC-field read, including the date roll.
const noon = Date.UTC(2026, 0, 15, 12, 0, 0)
assert(compact(core.partsReader("+05:30"), noon) === "01-15 5:30 PM", "offset +05:30")
assert(compact(core.partsReader("-08:00"), noon) === "01-15 4:00 AM", "offset -08:00")
assert(compact(core.partsReader("+14:00"), noon) === "01-16 2:00 AM", "offset +14:00 date roll")

// 3b. Fixed-offset regression - the branch the owner relies on tonight. Output must
// match 535e733 exactly and must NOT be perturbed by whatever the host zone is:
// resolveZone's fixed branch never consults the host bridge.
for (const hostBridge of [() => -28800, () => 0, () => 45900]) {
  for (const [spec, expected] of [["-08:00", "01-15 4:00 AM"], ["+05:30", "01-15 5:30 PM"], ["-8:00", "01-15 4:00 AM"]]) {
    const viaDecide = core.decideStamp({ turnMs: noon, completed: true, offset: 0, timezone: spec, zoneAt: hostBridge })
    assert(core.formatWith(core.PRESETS.compact, utcRead, viaDecide.ms) === expected, `fixed ${spec} is immune to the host zone (render path)`)
    assert(core.formatWith(core.PRESETS.compact, core.partsReader(spec), noon) === expected, `fixed ${spec} is immune to the host zone (helper path)`)
  }
}
assert(core.partsReader("+0:00") !== null, "+0:00 is a valid fixed offset")
assert(core.partsReader("+0800") === null, "+0800 (no colon) is rejected, not guessed")
assert(core.partsReader("-8:0") === null, "-8:0 (one-digit minutes) is rejected")
assert(core.partsReader("PST") === null, "abbreviations are rejected, never looked up")
assert(core.resolveZone("-08:00", noon, () => { throw new Error("must not be consulted") }).offsetSec === -28800, "a fixed offset never asks the host")

// 4. "UTC" / "utc" readers equal the "+00:00" reader on the same epochs.
const utcA = core.partsReader("UTC")
const utcB = core.partsReader("utc")
for (const ms of [noon, epoch, Date.UTC(1999, 5, 6, 7, 8, 9)]) {
  assert(JSON.stringify(utcA(ms)) === JSON.stringify(utcB(ms)), `UTC/utc readers equal @${ms}`)
  assert(JSON.stringify(utcA(ms)) === JSON.stringify(utc(ms)), `UTC reader == +00:00 @${ms}`)
}

// 5. NAMED ZONES ARE REMOVED. 0.1.0/0.2.0 resolved these through Intl.DateTimeFormat,
// which this runtime does not have, and the catch turned the failure into "local" =
// UTC. The old assertions (Denver winter/summer, the Etc/GMT+5 sign inversion,
// Kolkata compact + iso) are deleted, not carried: they asserted a capability the
// plugin never had at runtime. What replaces them is 5b - every named form must
// refuse, and must refuse loudly.
//
// 5b. Unsupported zone forms -> tagged failure, no reader, no silent local.
for (const spec of ["America/Denver", "Etc/GMT+5", "UTC+8", "UTC-8", "-480", "GMT-8", "Not/AZone", "Asia/Kolkata", "", 5, null]) {
  const zone = core.resolveZone(spec, noon, hostOffsetAt)
  assert(zone.kind === "unsupported", `named/invalid zone refused: ${JSON.stringify(spec)}`)
  assert(core.partsReader(spec) === null, `named/invalid zone has no reader: ${JSON.stringify(spec)}`)
  const decided = core.decideStamp({ turnMs: noon, completed: true, offset: 0, timezone: spec, zoneAt: hostOffsetAt })
  assert(decided.kind === "unavailable" && decided.ms === 0, `unsupported zone renders the marker, never a time: ${JSON.stringify(spec)}`)
  assert(typeof decided.version === "string" && decided.version.indexOf("zone-") === 0, `marker version names the zone failure: ${JSON.stringify(spec)}`)
}
// The refusal sentence must carry the reason, the citation and the supported set,
// because the 0.2.0 bug was a wrong time that said nothing.
const denZone = core.resolveZone("America/Denver", noon, hostOffsetAt)
const denText = core.zoneErrorText(denZone)
assert(denText.includes('"America/Denver"') && denText.includes("psychoscript.d.ts:326"), "zone error names the spec and the no-Intl citation")
assert(denText.includes('"local"') && denText.includes('"UTC"') && denText.includes('"-08:00"'), "zone error names the supported set")
assert(core.zoneErrorText({ kind: "no-host", spec: "local" }).includes("System.UtcOffset"), "no-host error names the service that is missing")

// 5c. DST is the HOST's, per stamp: the fake host answers -28800 in January and
// -25200 in July, so the two stamps must differ by exactly one hour, and a stamp
// pair straddling the switch must land on the correct side of it.
const dstOffsetAt = (ms) => (new Date(ms).getUTCMonth() < 6 ? -28800 : -25200)
const janStamp = core.decideStamp({ turnMs: Date.UTC(2026, 0, 15, 12, 0, 0), completed: true, offset: 0, timezone: "local", zoneAt: dstOffsetAt })
const julStamp = core.decideStamp({ turnMs: Date.UTC(2026, 6, 15, 12, 0, 0), completed: true, offset: 0, timezone: "local", zoneAt: dstOffsetAt })
assert(core.formatWith(core.PRESETS["time-only"], utcRead, janStamp.ms) === "4:00 AM", "DST: January stamp resolves to the -08:00 side")
assert(core.formatWith(core.PRESETS["time-only"], utcRead, julStamp.ms) === "5:00 AM", "DST: July stamp resolves to the -07:00 side")
assert(janStamp.version.endsWith("|z-28800") && julStamp.version.endsWith("|z-25200"), "DST: the memo version carries the per-instant zone offset")
const switchAt = Date.UTC(2026, 2, 8, 9, 0, 0) // the fake host flips its answer here
const beforeSwitch = core.decideStamp({ turnMs: switchAt - 60000, completed: true, offset: 0, timezone: "local", zoneAt: (ms) => (ms < switchAt ? -28800 : -25200) })
const afterSwitch = core.decideStamp({ turnMs: switchAt + 60000, completed: true, offset: 0, timezone: "local", zoneAt: (ms) => (ms < switchAt ? -28800 : -25200) })
assert(
  afterSwitch.ms - beforeSwitch.ms === 3600000 + 120000,
  "DST boundary: two instants one minute apart land one hour plus two minutes apart, i.e. on the right side of the switch",
)

// 6. Custom token patterns: literals pass through, unknown glyphs stay.
const utcParts = core.utcParts(new Date(Date.UTC(2026, 10, 25, 17, 55, 6)))
assert(core.renderStamp("at HH:mm", utcParts) === "at 17:55", "token pattern literal + HH:mm")
assert(core.renderStamp("x[YYYY]y", utcParts) === "x[2026]y", "unknown glyphs pass through")
assert(core.renderStamp("H?", utcParts) === "H?", "unknown glyph unchanged")

// 7. Zone resolution contracts. `undefined` (the option absent) means the caller
// engages no zone system and shifts by 0 - init always passes a string, so this is
// the pure-API path only. An explicit "" is a config mistake and REFUSES.
assert(core.partsReader("Not/AZone") === null, "invalid zone -> null reader")
assert(core.partsReader("") === null, "empty spec -> refused, NOT local")
assert(typeof core.partsReader(undefined) === "function", "undefined spec (option absent) -> zero-shift reader")
assert(core.partsReader("local") === null, '"local" cannot be obtained from the fixed-zone helper (FIX-7): no 1970-offset trap')
const localViaHost = core.decideStamp({ turnMs: noon, completed: true, offset: 0, timezone: "local", zoneAt: hostOffsetAt })
assert(
  JSON.stringify(core.utcParts(new Date(localViaHost.ms))) === JSON.stringify(core.utcParts(new Date(noon + HOST_OFFSET_SEC * 1000))),
  "local-via-host renders the shifted UTC read",
)
// FIX-8, the gate's ruling, pinned: an empty string is a config mistake and REFUSES;
// only an absent option means "local", and init supplies that default itself.
assert(core.resolveZone("", noon, hostOffsetAt).kind === "unsupported", 'timezone "" is refused, not read as local')
assert(core.decideStamp({ turnMs: noon, completed: true, offset: 0, timezone: "", zoneAt: hostOffsetAt }).kind === "unavailable", '"" renders the marker, never a guessed zone')
assert(core.resolveZone(undefined, noon, hostOffsetAt).kind === "zone", "an absent option is the pure-API zero-shift path; init maps it to \"local\"")

// 8. parseTimePayload: every accepted payload shape.
const apiBody = JSON.stringify({
  year: 2026, month: 11, day: 25, hour: 17, minute: 55, seconds: 6, milliSeconds: 898,
  dateTime: "2026-11-25T17:55:06.898818", date: "11/25/2026", time: "17:55",
  timeZone: "UTC", dayOfWeek: "Wednesday", dstActive: false,
})
assert(core.parseTimePayload(apiBody) === Date.UTC(2026, 10, 25, 17, 55, 6, 898), "timeapi.io body")
assert(core.parseTimePayload(JSON.stringify({ unixtime: 1000000000 })) === 1e12, "unixtime seconds")
assert(core.parseTimePayload(JSON.stringify({ epoch: 1700000000000 })) === 1700000000000, "epoch ms")
assert(core.parseTimePayload(JSON.stringify({ dateTime: "2026-11-25T17:55:06" })) === Date.UTC(2026, 10, 25, 17, 55, 6), "naive ISO assumed UTC")
assert(core.parseTimePayload(JSON.stringify({ dateTime: "2026-11-25T17:55:06+02:00" })) === Date.UTC(2026, 10, 25, 15, 55, 6), "colon-offset ISO honored")
assert(core.parseTimePayload(JSON.stringify({ dateTime: "2026-11-25T17:55:06+0200" })) === Date.UTC(2026, 10, 25, 15, 55, 6), "compact-offset ISO honored (gate #2)")
assert(core.parseTimePayload("1000000000") === 1e12, "bare numeric string (seconds)")
assert(core.parseTimePayload("not a time") === undefined, "garbage text")
assert(core.parseTimePayload("") === undefined, "empty text")
assert(core.parseTimePayload(JSON.stringify([1, 2, 3])) === undefined, "JSON array")
assert(core.toEpoch(1e11) === 1e11, "toEpoch passes ms through")
assert(core.toEpoch("1e9-ish") === undefined, "toEpoch rejects prose")
assert(core.partsReader("+99:00") === null, "impossible fixed offset rejected (gate #6)")
assert(core.partsReader("+02:75") === null, "impossible offset minutes rejected (gate #6)")
assert(core.partsReader("+15:00") === null, "offset beyond ±14 rejected (gate #6)")
assert(core.partsReader(5) === null, "non-string timezone rejected (gate #5)")

// 9. decideStamp: the footer state machine as data. Three branches the packet
// names, plus the two derived ones (clock pending, turn absent while streaming).
assert(JSON.stringify(core.decideStamp({ turnMs: 0, completed: false, offset: 0 })) === JSON.stringify({ kind: "blank", ms: 0, version: "live" }), "decide: streaming with no timestamp -> blank")
assert(core.decideStamp({ turnMs: 5e12, completed: false, offset: 0 }).kind === "stamp", "decide: streaming turn already in the timeline -> stamp")
assert(core.decideStamp({ turnMs: 5e12, completed: true, offset: 0 }).ms === 5e12, "decide: offset 0 keeps the epoch")
assert(core.decideStamp({ turnMs: 5e12, completed: true, offset: 6 * 3600000 }).ms === 5e12 + 6 * 3600000, "decide: clock offset applied")
assert(core.decideStamp({ turnMs: 5e12, completed: true, offset: 1 }).version === "5000000000000|1", "decide: version carries epoch AND offset")
assert(core.decideStamp({ turnMs: 5e12, completed: true, offset: undefined }).kind === "unavailable", "decide: pending clock -> unavailable, never a guess")
assert(core.decideStamp({ turnMs: 0, completed: true, offset: 0 }).version === "late", "decide: settled with no turn -> loud marker, version late")
assert(core.decideStamp({ turnMs: NaN, completed: true, offset: 0 }).kind === "unavailable", "decide: NaN timestamp -> unavailable")
assert(core.MISSING === "[time unavailable]", "MISSING text is the loud marker")

// 9b. Ordering and version sensitivity. The network clock calibrates the INSTANT;
// the zone shifts the READING. The two must never be folded into one figure.
const ORDER_MS = 1000000
const ordered = core.decideStamp({ turnMs: ORDER_MS, completed: true, offset: 6 * 3600000, timezone: "local", zoneAt: () => -28800 })
assert(ordered.stampedMs === ORDER_MS + 6 * 3600000, "ordering: the clock offset is applied to the instant, first")
assert(ordered.ms === ORDER_MS + 6 * 3600000 - 28800 * 1000, "ordering: then the zone shift produces the rendered instant")
assert(ordered.version === ORDER_MS + "|21600000|z-28800", "version carries the clock offset AND the zone offset")
const movedClock = core.decideStamp({ turnMs: ORDER_MS, completed: true, offset: 7 * 3600000, timezone: "local", zoneAt: () => -28800 })
const movedZone = core.decideStamp({ turnMs: ORDER_MS, completed: true, offset: 6 * 3600000, timezone: "local", zoneAt: () => -25200 })
assert(movedClock.version !== ordered.version, "a fresh calibration moves the version (the memo rebuilds)")
assert(movedZone.version !== ordered.version, "a zone-offset change - a DST crossing - moves the version too")

// 10. system source: no request, offset 0.
const sys = clockModule.createClock({ source: "system" }, () => { throw new Error("no request in system mode") }, () => 5e12, { set: () => 1, clear: () => {} })
assert(sys.offset() === 0, "system: offset 0, stamps render")

// 11-15. Async sections: the fake timers never fire - the test drives sync()
// directly and inspects the scheduled delays.
async function run() {
  const fakeNow = Date.UTC(2026, 0, 1, 12, 0, 0)
  const body = JSON.stringify({ year: 2026, month: 1, day: 1, hour: 18, minute: 0, seconds: 0, milliSeconds: 0 })

  // 11. network source: pending before the first sync; a fake HttpResponse pins
  // the offset; the timeUrl override is recorded by the fake.
  const calls = []
  const net = clockModule.createClock(
    { source: "network", timeUrl: "https://example.test/time", syncMinutes: 2 },
    (url) => { calls.push(url); return Promise.resolve({ ok: true, status: 200, text: body }) },
    () => fakeNow,
    { set: () => 1, clear: () => {} },
  )
  assert(net.offset() === undefined, "network: pending before first sync")
  await quiet(() => net.sync())
  assert(net.offset() === Date.parse("2026-01-01T18:00:00Z") - fakeNow, "network: offset applied")
  assert(net.offset() === 6 * 3600000, "network: offset is 6h")
  assert(calls.length === 1 && calls[0] === "https://example.test/time", "timeUrl override recorded")

  // 12. Retry state machine through the timers seam: failure before first sync
  // retries in 60s and stays pending; success applies the offset and reschedules
  // at syncMinutes; a later failure keeps the last offset.
  const calls2 = []
  const scripted = []
  const seen = []
  const net2 = await quiet(() => clockModule.createClock({ source: "network", syncMinutes: 2 }, (url) => {
    calls2.push(url)
    const next = scripted.shift()
    if (next === "fail") return Promise.reject(new Error("network down"))
    if (next === "http404") return Promise.resolve({ ok: false, status: 404, text: JSON.stringify({ timestamp: 1000000000 }) })
    return Promise.resolve({ ok: true, status: 200, text: body })
  }, () => fakeNow, { set: (fn, ms) => seen.push(ms), clear: () => {} })).then((r) => r.result)
  assert(net2.offset() === undefined, "retry: pending before first sync")
  scripted.push("fail")
  await quiet(() => net2.sync())
  assert(net2.offset() === undefined, "retry: still pending after failed first sync")
  assert(seen.length === 1 && seen[0] === 60000, "retry: 60s retry scheduled")
  scripted.push("http404")
  await quiet(() => net2.sync())
  assert(net2.offset() === undefined, "404 body with timestamp must NOT seed the offset (gate #4)")
  scripted.push("ok")
  await quiet(() => net2.sync())
  assert(net2.offset() === 6 * 3600000, "retry: offset applied after success")
  assert(seen.length === 3 && seen[2] === 120000, "retry: next sync at syncMinutes*60000")
  scripted.push("fail")
  await quiet(() => net2.sync())
  assert(net2.offset() === 6 * 3600000, "retry: failed resync keeps last offset")
  assert(seen.length === 4 && seen[3] === 120000, "retry: resync failure back to syncMinutes cadence")
  assert(calls2.length === 4 && calls2.every((u) => u === core.DEFAULT_TIME_URL), "default URL used when timeUrl omitted")

  // 13. Unknown source: behaves as system, with one console.error warning.
  const ntpReport = await quiet(() => clockModule.createClock({ source: "ntp" }, () => { throw new Error("no request") }, () => 5e12, { set: () => 1, clear: () => {} }))
  assert(ntpReport.result.offset() === 0, "ntp: behaves as system")
  assert(ntpReport.lines.length === 1 && ntpReport.lines[0].includes("ntp"), "ntp: one console.error warning")

  // 14. F5/F6: the refusal names the exact fix (asserted against clock.js's own
  // FIX_HINT, not a copy-pasted literal), and afterwards errors are logged on
  // state TRANSITIONS only - first failure, failure -> recovered, recovered ->
  // failure - never once per retry. Four syncs: fail, fail, ok, fail.
  const seq14 = await quiet(async () => {
    let step = 0
    const c = clockModule.createClock({ source: "network" }, () => {
      step += 1
      if (step === 3) return Promise.resolve({ ok: true, status: 200, text: body })
      return Promise.reject(new Error("capability denied"))
    }, () => fakeNow, { set: () => 1, clear: () => {} })
    await c.sync() // ok -> fail : logs, with the capability fix
    await c.sync() // fail -> fail : silent, nothing new to say
    const pending = c.offset()
    await c.sync() // fail -> ok : the synced line, marked recovered
    const recovered = c.offset()
    await c.sync() // ok -> fail : logs again, because the state changed
    return { pending, recovered }
  })
  const failLines = seq14.lines.filter((line) => line.includes("network clock failed"))
  const hintLines = seq14.lines.filter((line) => line.includes(clockModule.FIX_HINT))
  assert(seq14.result.pending === undefined, "denied network: stays pending -> footers render the marker")
  assert(seq14.result.recovered === 6 * 3600000, "denied network: recovery applies the offset")
  assert(hintLines.length === 1, "F6: the fix hint (clock.js FIX_HINT) is logged exactly once")
  assert(hintLines[0].includes("plugin.toml"), "denied network: hint names plugin.toml")
  assert(failLines.length === 2, "F5: 3 failures produce 2 error lines - only the transitions speak")
  assert(seq14.lines.filter((line) => line.includes("failed again")).length === 1, "F5: the renewed failure names itself as a renewal")
  assert(seq14.lines.filter((line) => line.includes("recovered")).length === 1, "F5: failure -> recovery is announced once")

  // 15. stop() while a sync is in flight must not resurrect the chain (gate #3).
  const seen15 = []
  let release
  const net15 = clockModule.createClock({ source: "network" }, () => new Promise((resolve) => {
    release = () => resolve({ ok: true, status: 200, text: body })
  }), () => fakeNow, { set: (fn, ms) => { seen15.push(ms); return 1 }, clear: () => {} })
  net15.start()
  net15.stop()
  release()
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
  assert(seen15.length === 0, "stop: in-flight sync schedules no resync")
  assert(net15.offset() === undefined, "stop: discarded late success leaves the clock pending")

  // 16. init.js against a fake host: the slot it declares, and the three render
  // branches the footer state machine has. This is the port's real contract.
  const TURN_MS = Date.UTC(2026, 11, 17, 9, 40, 0)
  // Services init legitimately acquires. System supplies the zone offset (and the
  // instant the self-check runs against); I18n supplies the host's own rendering of
  // its zone, which is what the self-check compares the derived offset with. A test
  // removes one by passing it as null, and GetService then throws the way the host
  // throws for a service that is not there.
  // A fake America/Los_Angeles: -08:00 in winter, -07:00 from March through October.
  // UtcOffset and the I18n rendering are derived from the SAME rule, so the
  // self-check agrees unless a test deliberately lies about one of them.
  const pacificOffset = (ms) => {
    const month = new Date(ms).getUTCMonth()
    return month >= 2 && month <= 9 ? -25200 : -28800
  }
  const baseServices = () => ({
    System: { UtcOffset: (ms) => pacificOffset(ms), Now: () => Date.UTC(2026, 0, 15, 19, 51, 0) },
    I18n: { Date: (ms, style) => (style === "timeZone" ? (pacificOffset(ms) === -25200 ? "GMT-7" : "GMT-8") : "") },
  })
  const makeHost = (services) => {
    const base = baseServices()
    const slots = []
    const teardown = []
    return {
      slots,
      teardown,
      refreshes: 0,
      options: {},
      GetService: (name) => {
        const value = Object.prototype.hasOwnProperty.call(services || {}, name) ? services[name] : base[name]
        if (value === undefined || value === null) throw new Error("no such service: " + name)
        return value
      },
      CreateSignal: () => ({ Connect() {}, Once() {}, Wait() {}, Fire() {}, Version: () => 0 }),
      AddSlot: (spec) => {
        slots.push(spec)
        const contribution = { Withdraw: () => {}, Refresh: () => { self.refreshes++ } }
        const self = contribution
        return contribution
      },
      Disposing: { Connect: (cb) => { teardown.push(cb); return { Connected: true, Disconnect: () => {} } } },
    }
  }
  const memoize = () => ({
    calls: [],
    Memo(key, version, build) {
      const node = build()
      this.calls.push({ key, version, blank: node === null })
      return node
    },
  })
  // Since 0.2.2 the footer render returns a BARE ui.text node, so the stamp IS the
  // rendered node - no wrapper to unwrap. Identity on purpose: if a wrapper ever
  // comes back, .kind will not be "text" and the assertions below fail loudly
  // rather than quietly reading the wrapper's props.
  const stampOf = (node) => node
  const PROPS = { sessionId: "ses_1", messageId: "msg_a1", completed: true }
  const TURNED = [{ id: "t1", messageId: "msg_a1", role: "assistant", text: "hi", timestamp: TURN_MS, steps: 1, completed: true }]
  // A healthy setup logs its zone line, so "did it touch Http?" has to be asked of
  // the Http lines rather than of the whole log.
  const httpLines = (lines) => lines.filter((line) => line.includes("Http"))
  // Complaint = a refusal or a disagreement, worded by core.zoneErrorText / the
  // disagreement error. Deliberately NOT matched on the bare token "System.UtcOffset",
  // because the sandbox-UTC diagnostic (a warn, legal on a healthy install) also
  // names that service - matching it here would make 16l depend on the machine's zone.
  const complaintLines = (lines) =>
    lines.filter(
      (line) =>
        line.includes("is not supported") ||
        line.includes("zone disagreement") ||
        line.includes("needs the host System.UtcOffset service"),
    )
  const selfCheckLines = (lines) => lines.filter((line) => line.includes("runtime TZ claim:"))

  // 16a. A turn the timeline knows: one row, right-aligned, muted mono text.
  const host = makeHost({
    Timeline: { Turns: (id) => [{ id: "t1", messageId: "msg_a1", role: "assistant", text: "hi", timestamp: TURN_MS, steps: 2, completed: true }] },
    Http: { FetchAsync: () => Promise.reject(new Error("no network wanted")) },
  })
  await quiet(() => initModule.__setup(Object.assign(host, { options: { timezone: "+00:00" } })))
  assert(host.slots.length === 1, "init: declares exactly one contribution")
  assert(host.slots[0].at === "session.message.footer", "init: contributes at session.message.footer")
  assert(typeof host.slots[0].id === "string" && typeof host.slots[0].render === "function", "init: slot spec carries id + render")
  assert(host.teardown.length === 1, "init: connects to ctx.Disposing for clock teardown")

  const view = memoize()
  const stampNode = host.slots[0].render(view, PROPS)
  const label = stampOf(stampNode)
  assert(label.kind === "text" && !label.children, "init: the stamp is a bare ui.text, not a wrapper node")
  assert(label && label.kind === "text" && label.content === "assistant turn start: 12-17 9:40 AM", "init: default compact stamp renders the labelled owner format")
  assert(label.props.color === "text-weaker" && label.props.size === 11 && label.props.mono === true && label.props.tabular === true && label.props.noWrap === true, "init: muted mono tabular 11px text-weaker")
  assert(view.calls.length === 1 && view.calls[0].key === "stamp" && view.calls[0].version.startsWith("stamp|"), "init: one memo, one key, version names the branch")

  // 16b. Streaming turn the timeline has not listed yet: draw nothing.
  const live = host.slots[0].render(memoize(), { sessionId: "ses_1", messageId: "msg_a2", completed: false })
  assert(live === null, "init: no timestamp while streaming -> null, no noise")

  // 16c. Settled footer, turn gone from the timeline: the loud marker, in the
  // warning token, never a plausible time.
  const lateView = memoize()
  const late = host.slots[0].render(lateView, { sessionId: "ses_1", messageId: "msg_gone", completed: true })
  const lateLabel = stampOf(late)
  assert(lateLabel && lateLabel.content === "[time unavailable]", "init: settled with no turn -> loud marker")
  assert(lateLabel.props.color === "status-warning", "init: marker uses the warning token")
  assert(lateView.calls[0].version === "unavailable|late", "init: marker memo version is 'late' so a catching-up timeline replaces it")

  // 16d. Timeline service absent (GetService throws): marker + exactly one error.
  const noTimeline = makeHost({ Http: { FetchAsync: () => Promise.reject(new Error("unused")) } })
  const noTlReport = await quiet(() => initModule.__setup(Object.assign(noTimeline, { options: {} })))
  const noTlRow = stampOf(noTimeline.slots[0].render(memoize(), PROPS))
  assert(noTlRow && noTlRow.content === "[time unavailable]", "init: no Timeline service -> marker, not a guess")
  assert(noTlReport.lines.filter((line) => line.includes("Timeline")).length === 1, "init: Timeline failure is logged once at setup, not per render")

  // 16e. Timeline.Turns throwing mid-render is contained, still a marker, and the
  // reason is logged ONCE across renders, not per render.
  const throws = makeHost({ Timeline: { Turns: () => { throw new Error("timeline exploded") } }, Http: { FetchAsync: () => Promise.reject(new Error("unused")) } })
  const throwsReport = await quiet(async () => {
    initModule.__setup(throws)
    const first = stampOf(throws.slots[0].render(memoize(), PROPS))
    const second = stampOf(throws.slots[0].render(memoize(), PROPS))
    return [first.content, second.content]
  })
  assert(throwsReport.result[0] === "[time unavailable]" && throwsReport.result[1] === "[time unavailable]", "init: a throwing Turns call degrades to the marker")
  assert(throwsReport.lines.filter((line) => line.includes("timeline exploded")).length === 1, "init: a throwing Turns call is logged once, not per render")

  // 16e2. sessionId law: ask for the specified session, fall back to the active
  // one, never pass an empty string (the census could not prove the host
  // populates SlotProps.sessionId for this slot).
  const asked = []
  const idHost = makeHost({
    Timeline: {
      Turns: (id) => {
        asked.push(id)
        return id === undefined
          ? [{ id: "t1", messageId: "msg_a1", role: "assistant", text: "hi", timestamp: TURN_MS, steps: 1, completed: true }]
          : []
      },
    },
    Http: { FetchAsync: () => Promise.reject(new Error("unused")) },
  })
  await quiet(() => initModule.__setup(Object.assign(idHost, { options: { timezone: "+00:00" } })))
  assert(stampOf(idHost.slots[0].render(memoize(), { sessionId: "ses_unknown", messageId: "msg_a1", completed: true })).content === "assistant turn start: 12-17 9:40 AM", "init: a sessionId the timeline does not key on falls back to the active session")
  assert(asked.length === 2 && asked[0] === "ses_unknown" && asked[1] === undefined, "init: specified session first, then undefined - never an empty string")
  asked.length = 0
  assert(stampOf(idHost.slots[0].render(memoize(), { messageId: "msg_a1", completed: true })).content === "assistant turn start: 12-17 9:40 AM", "init: no sessionId at all still stamps")
  assert(asked.length === 1 && asked[0] === undefined, "init: missing sessionId calls Turns(undefined) once")

  // 16f. source "system" (default) makes NO request at all; the shape sent when
  // network IS wanted is HttpRequest {url, timeout} and the reply is read as
  // HttpResponse.text, and a successful sync asks the host to re-render.
  const wanted = []
  let refreshes = 0
  const netHost = makeHost({
    Timeline: { Turns: () => [{ id: "t1", messageId: "msg_a1", role: "assistant", text: "hi", timestamp: TURN_MS, steps: 1, completed: true }] },
    Http: { FetchAsync: (req) => { wanted.push(req); return Promise.resolve({ ok: true, status: 200, text: body }) } },
  })
  netHost.AddSlot = (spec) => {
    netHost.slots.push(spec)
    return { Withdraw: () => {}, Refresh: () => { refreshes++ } }
  }
  await quiet(() => initModule.__setup(Object.assign(netHost, { options: { source: "network", timeUrl: "https://example.test/time" } })))
  await new Promise((resolve) => setImmediate(resolve))
  assert(wanted.length === 1 && wanted[0].url === "https://example.test/time" && wanted[0].timeout === 5, "init: network request is HttpRequest {url, timeout: 5}")
  assert(refreshes === 1, "init: a clock sync asks the memoized contribution to Refresh")
  assert(stampOf(netHost.slots[0].render(memoize(), PROPS)).props.color === "text-weaker", "init: synced clock stamps again (offset in hand)")

  // 16g (F4/F2): a default `system` install must not touch Http at all. The leg
  // this replaces was `assert(true, "…without touching Http")` - it could not
  // fail, and its label was false, because init.js really did call
  // GetService("Http") and quiet() swallowed the error it logged. Both halves are
  // now real: nothing asked for, nothing requested, nothing logged.
  const noHttpHost = makeHost({ Timeline: { Turns: () => [] } }) // no Http: GetService would throw
  const noHttpReport = await quiet(async () => {
    initModule.__setup(Object.assign(noHttpHost, { options: {} }))
    return stampOf(noHttpHost.slots[0].render(memoize(), PROPS)).content
  })
  assert(httpLines(noHttpReport.lines).length === 0, "F4: source system never touches or mentions Http")
  assert(complaintLines(noHttpReport.lines).length === 0, "F4: a healthy host zone raises no complaint")
  assert(noHttpReport.result === "[time unavailable]", "F4: a silent system install still renders the marker, not a guess")

  let idleFetches = 0
  const idleHost = makeHost({
    Timeline: { Turns: () => [] },
    Http: { FetchAsync: () => { idleFetches += 1; return Promise.resolve({ ok: true, status: 200, text: body }) } },
  })
  const idleReport = await quiet(async () => {
    initModule.__setup(Object.assign(idleHost, { options: { syncMinutes: 1 } }))
    await new Promise((resolve) => setImmediate(resolve))
    return idleFetches
  })
  assert(idleReport.result === 0, "F4: source system never calls Http.FetchAsync")
  assert(httpLines(idleReport.lines).length === 0, "F2: source system says nothing about Http even when Http is present")

  // 16h (F1): Timeline.Changed drives Refresh, so a timestamp that arrives AFTER
  // the turn settled replaces the marker; Disposing releases the connection.
  let turnsLate = []
  let fireChanged = null
  let dropped = 0
  let refreshesLate = 0
  const lateHost = makeHost({
    Timeline: {
      Turns: () => turnsLate,
      Changed: { Connect: (cb) => { fireChanged = cb; return { Connected: true, Disconnect: () => { dropped += 1 } } } },
    },
  })
  lateHost.AddSlot = (spec) => {
    lateHost.slots.push(spec)
    return { Withdraw: () => {}, Refresh: () => { refreshesLate += 1 } }
  }
  await quiet(() => initModule.__setup(Object.assign(lateHost, { options: { timezone: "+00:00" } })))
  assert(typeof fireChanged === "function", "F1: init subscribes to Timeline.Changed")
  const viewLate = memoize()
  assert(stampOf(lateHost.slots[0].render(viewLate, PROPS)).content === "[time unavailable]", "F1: settled with no timestamp yet -> the marker")
  assert(viewLate.calls[0].version === "unavailable|late", "F1: the marker memo waits on version 'late'")
  turnsLate = [{ id: "t1", messageId: "msg_a1", role: "assistant", text: "hi", timestamp: TURN_MS, steps: 1, completed: true }]
  await quiet(() => fireChanged())
  assert(refreshesLate === 1, "F1: a timeline change calls Contribution.Refresh()")
  const viewCaught = memoize()
  const caught = stampOf(lateHost.slots[0].render(viewCaught, PROPS))
  assert(caught.content === "assistant turn start: 12-17 9:40 AM" && caught.props.color === "text-weaker", "F1: the late timestamp replaces the marker after the change")
  assert(viewCaught.calls[0].key === "stamp" && viewCaught.calls[0].version.startsWith("stamp|"), "F1: same memo key, version moved off 'late', so the memo rebuilds")
  assert(lateHost.teardown.length === 1, "F1: one teardown registered")
  await quiet(() => lateHost.teardown[0]())
  assert(dropped === 1, "F1: Disposing disconnects the Timeline.Changed connection")

  // 16i. `local` with no System service: the marker + exactly one error naming the
  // service. The pre-fix code rendered UTC here and called it local.
  const noSys = makeHost({ Timeline: { Turns: () => TURNED }, System: null })
  const noSysReport = await quiet(async () => {
    initModule.__setup(noSys)
    const first = stampOf(noSys.slots[0].render(memoize(), PROPS))
    const second = stampOf(noSys.slots[0].render(memoize(), PROPS))
    return [first.content, second.content, first.props.color]
  })
  assert(noSysReport.result[0] === "[time unavailable]" && noSysReport.result[1] === "[time unavailable]", "local without System.UtcOffset -> marker, never a UTC guess")
  assert(noSysReport.result[2] === "status-warning", "the unresolved marker keeps the warning treatment")
  assert(noSysReport.lines.filter((line) => line.includes("needs the host System.UtcOffset service")).length === 1, "the missing-offset error is logged once, not per footer")

  // 16j. A named zone, end to end: marker + one error naming the spec, the no-Intl
  // citation and the supported set.
  const ianaHost = makeHost({ Timeline: { Turns: () => TURNED } })
  const ianaReport = await quiet(async () => {
    initModule.__setup(Object.assign(ianaHost, { options: { timezone: "America/Denver" } }))
    return stampOf(ianaHost.slots[0].render(memoize(), PROPS)).content
  })
  assert(ianaReport.result === "[time unavailable]", 'timezone "America/Denver" -> the loud marker, not a plausible hour')
  const ianaError = ianaReport.lines.filter((line) => line.includes("America/Denver"))
  assert(ianaError.length === 1, "an unsupported zone is announced once per setup")
  assert(ianaError[0].includes("psychoscript.d.ts:326") && ianaError[0].includes('"-08:00"'), "and it names the reason, the citation and the fix")

  // 16k. The self-check: the derived offset against the host's own rendering. On
  // disagreement the plugin stops rendering rather than print a plausible wrong hour.
  const lyingHost = makeHost({
    Timeline: { Turns: () => TURNED },
    System: { UtcOffset: () => -28800, Now: () => Date.UTC(2026, 0, 15, 19, 51, 0) },
    I18n: { Date: () => "GMT-7" },
  })
  const lyingReport = await quiet(async () => {
    initModule.__setup(lyingHost)
    return stampOf(lyingHost.slots[0].render(memoize(), PROPS)).content
  })
  assert(lyingReport.result === "[time unavailable]", "self-check disagreement -> marker, not a plausible hour")
  assert(lyingReport.lines.filter((line) => line.includes("disagreement")).length === 1, "the disagreement is reported once")

  // 16l. The agreed path, and the bug's own numbers: TURN_MS is 09:40 UTC, so a
  // UTC-8 host must read 01:40. 0.2.0 rendered 09:40 and labelled it local.
  const localHost = makeHost({ Timeline: { Turns: () => TURNED } })
  const localReport = await quiet(async () => {
    initModule.__setup(Object.assign(localHost, { options: {} }))
    const label = stampOf(localHost.slots[0].render(memoize(), PROPS))
    return [label.content, label.props.color]
  })
  assert(localReport.result[0] === "assistant turn start: 12-17 1:40 AM", '"local" renders the host zone, not the UTC instant')
  assert(localReport.result[1] === "text-weaker", "a resolved stamp keeps the muted treatment, not the warning")
  assert(selfCheckLines(localReport.lines).length === 1, "the self-check emits exactly one diagnostic line per setup")
  const triple = selfCheckLines(localReport.lines)[0] || ""
  assert(
    triple.includes("runtime TZ claim:") && triple.includes("derived local offset: -08:00") && triple.includes("host I18n: GMT-8"),
    "the one diagnostic carries the runtime claim, the derived offset and the host rendering",
  )
  // A HEALTHY install must raise no complaint at all. This is the assertion that
  // catches a zone error logged on the success path - which is a false alarm in a
  // user's console, not a diagnostic.
  assert(complaintLines(localReport.lines).length === 0, "a resolved zone produces no complaint lines")
  // FIX-5: levels, not just lines. "Quiet" has to mean zero error AND zero warn;
  // an info diagnostic is expected and allowed.
  assert(localReport.errors.length === 0 && localReport.warns.length === 0, "a healthy resolved zone emits zero error AND zero warn lines")

  // 16m. The rejection vocabulary, measured against the parser: each form must
  // refuse loudly and none may produce a stamp.
  for (const spec of ["-480", "UTC-8", "PST", "+0800", "-15:00", "Europe/Berlin", 42, null]) {
    const rejectHost = makeHost({ Timeline: { Turns: () => TURNED } })
    const rejectReport = await quiet(async () => {
      initModule.__setup(Object.assign(rejectHost, { options: { timezone: spec } }))
      return stampOf(rejectHost.slots[0].render(memoize(), PROPS)).content
    })
    assert(rejectReport.result === "[time unavailable]", "rejected zone form " + JSON.stringify(spec) + " -> the marker")
    assert(complaintLines(rejectReport.lines).length === 1, "rejected zone form " + JSON.stringify(spec) + " -> exactly one error")
  }

  // 16n. The sandbox's own TZ claim is a witness, never an input. Force it to 0 -
  // today's bug signature next to a host that is not UTC - and require the warning,
  // while the stamp itself keeps coming from the host offset.
  const realOffset = Date.prototype.getTimezoneOffset
  const claimHost = makeHost({ Timeline: { Turns: () => TURNED } })
  let claimReport = null
  try {
    Date.prototype.getTimezoneOffset = () => 0
    claimReport = await quiet(async () => {
      initModule.__setup(claimHost)
      const label = stampOf(claimHost.slots[0].render(memoize(), PROPS))
      return [label.content, label.props.color]
    })
  } finally {
    Date.prototype.getTimezoneOffset = realOffset
  }
  assert(claimReport.lines.filter((line) => line.includes("runtime TZ claim: 0")).length === 1, "the diagnostic carries the runtime's own claim")
  assert(claimReport.warns.length === 0 && claimReport.errors.length === 0, "FIX-5: a UTC-claiming sandbox on a healthy install raises NO warn and NO error")
  assert(claimReport.lines.filter((line) => line.includes("sandbox reports UTC (getTimezoneOffset 0)")).length === 1, "the fact is still logged once, as info")
  assert(claimReport.result[0] === "assistant turn start: 12-17 1:40 AM", "the info note does not change the render - the host offset still decides")
  assert(claimReport.result[1] === "text-weaker", "and the stamp is not demoted to the marker")

  // 17. MODEL-BLIND static audit, and its own positive control (F3, gate).
  // The real hook keys come in two shapes, so the audit has two classes.
  //  (a) DOTTED names, quoted in @opencode/plugin@2.6.3's server types:
  //      dist/effect/session.d.ts:224-233 "experimental.model.resolve",
  //      "model.request", "http.request", "http.response", "experimental.ws.*",
  //      "experimental.step", "experimental.idle"; tool.d.ts:21,31
  //      "execute.before"/"execute.after"; shell.d.ts:10 "create.before". Plus the
  //      legacy 1.x names this port must not resurrect (chat.message/params/
  //      headers, permission.ask/update) and the "experimental." prefix, which
  //      covers every experimental.* hook in one clause.
  //  (b) BARE keys, which the types also use: permission.d.ts:20 `evaluate`,
  //      aisdk.d.ts:5,11 `sdk` and `language`. A bare word would fire on ordinary
  //      prose, so it counts ONLY on a line that also carries a hooks-registration
  //      context (hooks / ctx.hooks / .hook( / Plugin.define( / registerHook).
  //      F3 correction: an earlier list claimed permission.evaluate, aisdk.sdk and
  //      aisdk.language - identifiers that exist nowhere - so those three domains
  //      were asserted and not covered. They are covered properly now.
  // The TRAILING word boundary on class (a) is load-bearing: it is what stops
  // "experimental." from matching the deleted bundle's filename
  // (`gui-experimental.cjs`) named in comments. A naive grep hits that twice; this
  // audit reports 0, because `experimental.c` is not a hook identifier.
  const DOTTED_HOOK_IDS = [
    "chat.message", "chat.params", "chat.headers",
    "permission.ask", "permission.update",
    "tool.execute", "execute.before", "execute.after",
    "shell.create.before", "create.before",
    "model.request", "http.request", "http.response",
    "experimental.",
  ]
  const BARE_HOOK_KEYS = ["evaluate", "sdk", "language"]
  const HOOK_CONTEXT = /(?:hooks|ctx\.hooks|\.hook\(|Plugin\.define\(|registerHook)/

  const boundaryOf = (id) => new RegExp("(^|[^A-Za-z0-9_])" + id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^A-Za-z0-9_]|$)", "g")

  function audit(files) {
    const out = { findings: 0, dotted: 0, bare: 0, hits: [] }
    for (const file of files) {
      for (const id of DOTTED_HOOK_IDS) {
        const hits = file.text.match(boundaryOf(id))
        if (hits) {
          out.findings += hits.length
          out.dotted += hits.length
          out.hits.push(`${file.name}:${id} x${hits.length}`)
        }
      }
      file.text.split("\n").forEach((line, index) => {
        if (!HOOK_CONTEXT.test(line)) return
        for (const key of BARE_HOOK_KEYS) {
          if (new RegExp("\\b" + key + "\\b").test(line)) {
            out.findings += 1
            out.bare += 1
            out.hits.push(`${file.name}:${index + 1} bare "${key}" in hooks context`)
          }
        }
      })
    }
    return out
  }

  // An audit that has never been seen to fire is a control that has never been
  // seen to pass, so it is proved every run on a fixture the shipped files do not
  // contain - and the reads are proved non-trivial so a 0 cannot be an empty read.
  const shipped = ["init.js", "stamp-core.js", "clock.js", "index.ts"].map((name) => ({
    name,
    text: fs.readFileSync(path.join(ROOT, name), "utf8"),
  }))
  for (const file of shipped) {
    assert(file.text.length > 300 && file.text.includes("\n"), `audit can read ${file.name} (non-trivial content, so its 0 is not an empty read)`)
  }
  const seeded = audit(shipped.map((file) => (file.name === "init.js"
    ? { name: file.name, text: file.text + '\nconst h = ctx.hooks; h("evaluate", fn); session.hook("chat.message", fn)\n' }
    : file)))
  assert(seeded.dotted > 0, "audit positive control: the dotted class FIRES on an injected hook identifier")
  assert(seeded.bare > 0, "audit positive control: the bare-key class FIRES on evaluate in a hooks context")
  console.log(`AUDIT POSITIVE CONTROL: fires on injected fixture (${seeded.findings} hits: ${seeded.dotted} dotted, ${seeded.bare} bare-key) -> ${seeded.hits.join(" | ")}`)

  const clean = audit(shipped)
  for (const hit of clean.hits) console.log(`HOOK HIT ${hit}`)
  assert(clean.findings === 0, "model-blind audit: zero host mutation hook identifiers in the four shipped files")
  console.log(`MODEL-BLIND: ${clean.findings} hook identifiers`)

  // 18. ZONE-SAFE sweep. The 0.2.0 bug could only exist because a script-side local
  // getter was reachable and its failure path fell back to it. Both must stay gone,
  // so this is swept like the hook audit is - and, same discipline, the instrument
  // is proved on an injected fixture before its zero is believed.
  // getDay is in the set; getTimezoneOffset is deliberately NOT - the setup
  // diagnostic legitimately reads it, and leg 16n proves it cannot reach a render.
  const LOCAL_GETTER = /\.get(Hours|Minutes|Seconds|Date|Day|Month|FullYear)\(/
  const INTL_USE = /\bIntl\s*[.{]/
  function sweepZoneSafety(files) {
    const hits = []
    for (const file of files) {
      file.text.split("\n").forEach((line, index) => {
        if (line.trimStart().startsWith("//")) return // prose may name the API it forbids
        if (LOCAL_GETTER.test(line) || INTL_USE.test(line)) hits.push(`${file.name}:${index + 1} ${line.trim()}`)
      })
    }
    return hits
  }
  const zoneFiles = shipped.filter((file) => file.name === "stamp-core.js" || file.name === "init.js")
  assert(zoneFiles.length === 2, "the zone-safety sweep sees stamp-core.js and init.js")
  const seededSafety = sweepZoneSafety(zoneFiles.map((file) => (file.name === "stamp-core.js" ? { name: file.name, text: file.text + "\nconst bad = new Date(0).getHours()\n" } : file)))
  assert(seededSafety.length === 1, "ZONE-SAFE control: the sweep FIRES on an injected script-side local getter")
  const seededIntl = sweepZoneSafety(zoneFiles.map((file) => (file.name === "init.js" ? { name: file.name, text: file.text + "\nconst alsoBad = Intl.DateTimeFormat('en')\n" } : file)))
  assert(seededIntl.length === 1, "ZONE-SAFE control: the sweep FIRES on an injected Intl use")
  // Proves the widened pattern really widened - getDay is the member that was
  // missing before, so a control that only used getHours would pass either way.
  const seededDay = sweepZoneSafety(zoneFiles.map((file) => (file.name === "stamp-core.js" ? { name: file.name, text: file.text + "\nconst dayless = new Date(0).getDay()\n" } : file)))
  assert(seededDay.length === 1, "ZONE-SAFE control: the sweep FIRES on an injected getDay (the widened member)")
  const cleanSafety = sweepZoneSafety(zoneFiles)
  for (const hit of cleanSafety) console.log(`ZONE-SAFE HIT ${hit}`)
  assert(cleanSafety.length === 0, "no script-side local getter and no Intl use survive in the shipped half")
  console.log(`ZONE-SAFE: ${cleanSafety.length} local getters or Intl uses in the shipped half`)

  // 19. ALIGN-SAFE. 0.2.1 pushed the stamp to the right edge (ui.row({w:"full",
  // justify:"end"})) - right for the 0.1.x USER-row mechanism it came from, wrong
  // for an assistant-turn stamp, where it read as attached to the reader's own
  // right-aligned bubble. The footer must be a bare text node that the host's own
  // start-aligned column places flush left. Swept on the RENDERED tree the fake host
  // captures, not on source text: a prop computed at runtime would pass a grep and
  // still push the stamp right.
  const PUSH_PROPS = ["justify", "w", "grow", "flex", "alignSelf", "justifyContent"]
  const LENGTH_PROPS = ["mt", "mb", "ml", "mr", "pt", "pb", "pl", "pr", "pad", "px", "py", "h", "minW", "maxW", "gap"]
  function sweepAlign(nodes) {
    const hits = []
    const walk = (node) => {
      if (!node || typeof node !== "object") return
      if (node.kind === "spacer") hits.push("spacer node")
      const props = node.props || {}
      for (const key of PUSH_PROPS) if (props[key] !== undefined) hits.push(`${key}=${JSON.stringify(props[key])}`)
      for (const key of LENGTH_PROPS) if (props[key] !== undefined) hits.push(`length ${key}=${JSON.stringify(props[key])}`)
      if (Array.isArray(node.children)) node.children.forEach(walk)
    }
    nodes.forEach(walk)
    return hits
  }

  // Seeded controls first: the 0.2.1 wrapper and a spacer must both be caught, or a
  // clean 0 below means nothing.
  const seededWrap = sweepAlign([{ kind: "row", props: { w: "full", justify: "end" }, children: [{ kind: "text", props: { color: "text-weaker" } }] }])
  assert(seededWrap.length >= 2, "ALIGN-SAFE control: the sweep FIRES on the 0.2.1 row({w:\"full\", justify:\"end\"}) wrapper")
  const seededSpacer = sweepAlign([{ kind: "spacer", props: {} }])
  assert(seededSpacer.length === 1, "ALIGN-SAFE control: the sweep FIRES on a spacer node")
  const seededPad = sweepAlign([{ kind: "text", props: { mt: 4, h: 13 } }])
  assert(seededPad.length === 2, "ALIGN-SAFE control: the sweep FIRES on compensation lengths (mt/h)")

  // Every renderable footer state, rendered for real.
  const alignStampHost = makeHost({ Timeline: { Turns: () => TURNED } })
  const alignMarkerHost = makeHost({ Timeline: { Turns: () => [] } })
  const alignZoneHost = makeHost({ Timeline: { Turns: () => TURNED } })
  // Setup AND render inside quiet(): the Denver host legitimately raises its refusal
  // at render time, and a stray console.error escaping the capture would read as a
  // real defect in an otherwise green run.
  const alignRun = await quiet(async () => {
    initModule.__setup(Object.assign(alignStampHost, { options: { timezone: "+00:00" } }))
    initModule.__setup(Object.assign(alignMarkerHost, { options: { timezone: "+00:00" } }))
    initModule.__setup(Object.assign(alignZoneHost, { options: { timezone: "America/Denver" } }))
    return [
      alignStampHost.slots[0].render(memoize(), PROPS),
      alignMarkerHost.slots[0].render(memoize(), PROPS),
      alignZoneHost.slots[0].render(memoize(), PROPS),
      alignStampHost.slots[0].render(memoize(), { sessionId: "ses_1", messageId: "msg_live", completed: false }),
    ]
  })
  const alignTrees = alignRun.result
  assert(alignTrees[0].kind === "text" && alignTrees[0].content === "assistant turn start: 12-17 9:40 AM", "ALIGN: the stamp path renders a bare labelled text node")
  assert(alignTrees[1].kind === "text" && alignTrees[1].content === core.MISSING, "ALIGN: the marker path renders a bare text node")
  assert(alignTrees[2].kind === "text" && alignTrees[2].props.color === "status-warning", "ALIGN: the unresolved-zone marker is bare text too")
  assert(alignTrees[3] === null, "ALIGN: a streaming turn renders nothing at all")
  assert(alignRun.lines.filter((line) => line.includes("America/Denver")).length === 1, "ALIGN: the bare-text change did not disturb the once-only zone refusal")
  const cleanAlign = sweepAlign(alignTrees)
  for (const hit of cleanAlign) console.log(`ALIGN HIT ${hit}`)
  assert(cleanAlign.length === 0, "ALIGN-SAFE: footer render emits no push-right prop, no spacer, and no compensation length")
  console.log(`ALIGN-SAFE: ${cleanAlign.length} right-push props in footer render`)

  // 20. ATTRIBUTION LABEL. An unlabeled time on the line above a right-aligned user
  // bubble reads as the reader's own message, so every stamp carries one fixed
  // literal prefix. The wording is a DISPLAY choice, not a claim about what the
  // number marks: TurnSummary.timestamp is documented only as "Epoch timestamp in
  // milliseconds, or 0 when unknown" (opencode.d.ts:9053) with `completed` kept as a
  // separate field, so nothing here asserts start-versus-end.
  const labelTurns = () => [{ id: "t1", messageId: "msg_a1", role: "assistant", text: "hi", timestamp: Date.UTC(2026, 11, 17, 20, 13, 45), steps: 1, completed: true }]
  const labelRun = await quiet(async () => {
    const stamps = {}
    for (const fmt of ["compact", "time-only", "iso", "[MM-DD h:mm A]"]) {
      const h = makeHost({ Timeline: { Turns: labelTurns } })
      initModule.__setup(Object.assign(h, { options: { timezone: "+00:00", format: fmt } }))
      const node = stampOf(h.slots[0].render(memoize(), PROPS))
      stamps[fmt] = { text: node.content, props: node.props }
    }
    // every failure path, rendered for real: no turn, no host zone service, bad zone
    const noTurn = makeHost({ Timeline: { Turns: () => [] } })
    const noSystem = makeHost({ Timeline: { Turns: labelTurns }, System: null })
    const badZone = makeHost({ Timeline: { Turns: labelTurns } })
    initModule.__setup(Object.assign(noTurn, { options: { timezone: "+00:00" } }))
    initModule.__setup(Object.assign(noSystem, { options: {} }))
    initModule.__setup(Object.assign(badZone, { options: { timezone: "Etc/GMT+5" } }))
    const markers = [noTurn, noSystem, badZone].map((h) => stampOf(h.slots[0].render(memoize(), PROPS)).content)
    return { stamps, markers }
  })
  const stampText = (f) => labelRun.result.stamps[f].text
  assert(stampText("compact") === "assistant turn start: 12-17 8:13 PM", "label: default renders exactly `assistant turn start: 12-17 8:13 PM`")
  assert(stampText("time-only") === "assistant turn start: 8:13 PM", "label: time-only renders `assistant turn start: 8:13 PM`")
  assert(stampText("iso") === "assistant turn start: 2026-12-17 20:13:45", "label: iso renders the full stamp, prefixed once")
  assert(stampText("[MM-DD h:mm A]") === "assistant turn start: [12-17 8:13 PM]", "label: the bracketed option still yields the 0.2.1 shape, prefixed once (no-loss path)")
  for (const fmt of ["compact", "time-only", "iso", "[MM-DD h:mm A]"]) {
    assert(stampText(fmt).split("assistant turn start:").length - 1 === 1, `label appears exactly once in the ${fmt} stamp`)
    const props = labelRun.result.stamps[fmt].props
    assert(
      props.color === "text-weaker" && props.size === 11 && props.mono === true && props.tabular === true && props.noWrap === true && props.truncate === true,
      `label: ${fmt} keeps the bare-text props incl. truncate (UiTextProps:1419-1420)`,
    )
  }
  labelRun.result.markers.forEach((text, i) => {
    assert(text === core.MISSING, `marker path ${i} still renders the loud marker text, unchanged`)
    assert(!text.includes("assistant turn start:") && !text.includes("assistant turn end:") && !text.includes("reply"), `marker path ${i} carries no label`)
  })
}

run()
  .then(() => {
    console.log(fails.length === 0 ? `PASS ${n} assertions, 0 failed` : `FAIL ${n} assertions, ${fails.length} failed`)
    for (const name of fails) console.log(`FAIL: ${name}`)
    process.exit(fails.length === 0 ? 0 : 1)
  })
  .catch((err) => {
    console.error("test harness crashed:", err)
    for (const name of fails) console.log(`FAIL: ${name}`)
    process.exit(1)
  })
