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
// 0.2.2 attribution label; 21 is the 0.2.3 turn-end rule.
// SIZE - 1552 lines: more than double the fleet's 450 target and past the ~900
// split threshold, so this is the required justification, not a silent number. It
// grew by section 21 (0.2.3's graded rule legs, +367 lines) and the same reasoning
// that keeps sections 1-20 in one file keeps 21 here - see the sentence below. It
// stays one file because of the fleet's own trap, "green over an unnamed subset": the
// runner is one command printing one PASS line and `n` is the assertion count, so a
// split across modules makes a silently-unloaded file look like a smaller pass - and a
// behaviour fix is the wrong moment to discover that. OWED DEBT, in its own change,
// at this seam: test/harness.cjs (loadCjs/assert/quiet/sweeps/helpers), core legs 1-10,
// static sweep 18, host legs 11-17 and 19-20; split against a pinned count and assert
// the pinned number, not merely that the run is green.
// Pinned count: 4376. If you add or remove an assertion, change this number in the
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
  // 0.2.3 canned message rows for the base Server fake - the shape the 2.6.3
  // wire carries ({ id, type, time: { created, completed } }), deliberately
  // in WIRE ORDER (newest first, order=desc) so the host legs exercise the
  // rule's orientation independence too. The anchor's (msg_a1) own completed
  // sits 45 s BEFORE the turn's true end (msg_a2's completed = TURN_MS), which
  // the compact format prints as a different minute: 9:39 vs 9:40. Every leg
  // that asserts "9:40 AM" is therefore also a positive control against an
  // implementation that returns the anchor's own completed - the whole 0.2.2
  // design - and the idle row between anchor and end is a control against an
  // idle-STOPS-the-walk rule, which would print 9:39 too. u2 is the next user
  // row that bounds the turn; u0 opened it.
  const END_ROWS = [
    { id: "u2", type: "user", time: { created: TURN_MS + 60000 } },
    { id: "msg_a2", type: "assistant", time: { created: TURN_MS - 20000, completed: TURN_MS } },
    { id: "i1", type: "idle", time: { created: TURN_MS - 30000, completed: TURN_MS - 25000 } },
    { id: "msg_a1", type: "assistant", time: { created: TURN_MS - 90000, completed: TURN_MS - 45000 } },
    { id: "u0", type: "user", time: { created: TURN_MS - 120000 } },
  ]
  const endPage = (rows, cursorNext) => ({
    status: "ready",
    generation: 1,
    json: { data: rows || END_ROWS, cursor: { previous: null, next: cursorNext || null } },
  })
  const baseServices = () => ({
    System: { UtcOffset: (ms) => pacificOffset(ms), Now: () => Date.UTC(2026, 0, 15, 19, 51, 0) },
    I18n: { Date: (ms, style) => (style === "timeZone" ? (pacificOffset(ms) === -25200 ? "GMT-7" : "GMT-8") : "") },
    // 0.2.3: the END data source (Server.Resource GET of /api/session/{sid}/
    // message) and the sessionId fallback (Sessions.Routed().id). Tests that
    // need the failure branches override with Server: null (makeHost throws
    // for null - that is how the host reports an absent service), or a
    // Resource that answers status:"error" or throws outright.
    Server: { Resource: () => endPage() },
    Sessions: { Routed: () => ({ id: "ses_1" }) },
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
  // TURNED and the per-test Timeline.Turns() fakes are INERT since 0.2.3 -
  // Timeline is no longer a data source, only the repaint signal. They are
  // kept deliberately: a host that still answers Turns() must not move the
  // stamp, and leg 21.9 asserts exactly that with a Turns() list that LIES.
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
  assert(label && label.kind === "text" && label.content === "assistant turn end: 12-17 9:40 AM", "init: default compact stamp renders the labelled end (the anchor's own completed would format 9:39)")
  assert(label.props.color === "text-weaker" && label.props.size === 11 && label.props.mono === true && label.props.tabular === true && label.props.noWrap === true, "init: muted mono tabular 11px text-weaker")
  assert(view.calls.length === 1 && view.calls[0].key === "stamp" && view.calls[0].version.startsWith("end|1|stamp|"), "init: one memo, one key, version = end branch, Resource generation 1, stamp branch (generation is the rebuild trigger)")

  // 16b. Streaming turn: draw nothing. The same null as 16c's unreadable end,
  // but the two are distinguishable by memo version - asserted at 16c.
  const liveView = memoize()
  const live = host.slots[0].render(liveView, { sessionId: "ses_1", messageId: "msg_a2", completed: false })
  assert(live === null, "init: no timestamp while streaming -> null, no noise")

  // 16c. Settled footer whose end cannot be read (no row carries the anchor,
  // no further page): renders NOTHING. Deliberate - under a label that says
  // "end", printing the marker would put a failure word where 0.2.2 printed a
  // hedge; the once-per-cause console line is the only signal (README failure
  // modes), so the two nulls MUST stay distinguishable by memo version.
  const lateView = memoize()
  const late = host.slots[0].render(lateView, { sessionId: "ses_1", messageId: "msg_gone", completed: true })
  assert(late === null, "init: settled with no readable end -> renders nothing, not the marker")
  assert(lateView.calls[0].version === "unknown|anchor-not-in-rows", "init: the unreadable-end memo version names its reason")
  assert(liveView.calls[0].version === "live" && liveView.calls[0].version !== lateView.calls[0].version, "init: the streaming null and the unreadable-end null are distinguishable by version")

  // 16d. Timeline service absent (GetService throws): the END still renders -
  // Timeline is no longer a data source, only the repaint subscription - with
  // exactly one setup error and nothing else.
  const noTimeline = makeHost({ Http: { FetchAsync: () => Promise.reject(new Error("unused")) } })
  const noTlReport = await quiet(() => initModule.__setup(Object.assign(noTimeline, { options: {} })))
  const noTlRow = stampOf(noTimeline.slots[0].render(memoize(), PROPS))
  assert(noTlRow && noTlRow.content === "assistant turn end: 12-17 1:40 AM", "init: no Timeline service -> the end still renders from the message rows")
  assert(noTlReport.lines.filter((line) => line.includes("Timeline")).length === 1, "init: Timeline failure is logged once at setup, not per render")
  assert(noTlRow.props.color === "text-weaker", "init: a stamp drawn without the Timeline service is not demoted to the marker")

  // 16e. The END read reports status "error": renders nothing, the host's OWN
  // Resource.error string is logged verbatim exactly ONCE across renders, and
  // a still-listed (and still throwing) Timeline.Turns is never called - 0
  // hits for its error is the observable proof the 0.2.2 scan is gone.
  const throws = makeHost({
    Timeline: { Turns: () => { throw new Error("timeline exploded") } },
    Server: { Resource: () => ({ status: "error", error: "end read exploded", generation: 1 }) },
    Http: { FetchAsync: () => Promise.reject(new Error("unused")) },
  })
  const throwsReport = await quiet(async () => {
    initModule.__setup(throws)
    const first = throws.slots[0].render(memoize(), PROPS)
    const second = throws.slots[0].render(memoize(), PROPS)
    return [first, second]
  })
  assert(throwsReport.result[0] === null && throwsReport.result[1] === null, "init: an end read reporting status error renders nothing - render never throws")
  assert(throwsReport.lines.filter((line) => line.includes("end read exploded")).length === 1, "init: the host's own Resource.error string is logged once, not per render")
  assert(throwsReport.lines.filter((line) => line.includes("timeline exploded")).length === 0, "init: Timeline.Turns is never called - the deleted scan is gone, observably")

  // 16e1b. And the throwing-Resource variant: a host call that EXPLODES
  // degrades to blank + one error, never to a footer killed until reload
  // (README:129 - a throwing render is permanent damage).
  const boom = makeHost({ Server: { Resource: () => { throw new Error("resource exploded") } } })
  const boomReport = await quiet(async () => {
    initModule.__setup(boom)
    const first = boom.slots[0].render(memoize(), PROPS)
    const second = boom.slots[0].render(memoize(), PROPS)
    return [first, second]
  })
  assert(boomReport.result[0] === null && boomReport.result[1] === null, "init: a throwing Resource degrades to nothing and the footer stays alive")
  assert(boomReport.lines.filter((line) => line.includes("resource exploded")).length === 1, "init: a throwing Resource is logged once, not per render")

  // 16e2. sessionId law (0.2.3): props.sessionId builds the path verbatim;
  // when the slot prop is absent, the path is built from Sessions.Routed().id
  // - which PRESERVES the 0.2.2 "no sessionId at all still stamps" coverage
  // rather than regressing it; when BOTH are absent nothing renders, one cause
  // line fires, and no read is issued at all.
  const asked = []
  const idHost = makeHost({
    Server: { Resource: (path) => { asked.push(path); return endPage() } },
    Http: { FetchAsync: () => Promise.reject(new Error("unused")) },
  })
  await quiet(() => initModule.__setup(Object.assign(idHost, { options: { timezone: "+00:00" } })))
  assert(stampOf(idHost.slots[0].render(memoize(), { sessionId: "ses_unknown", messageId: "msg_a1", completed: true })).content === "assistant turn end: 12-17 9:40 AM", "init: a sessionId the first page does not mention still stamps once its anchor lands - the path is built from it verbatim")
  assert(asked.length === 1 && asked[0].includes("/api/session/ses_unknown/message") && asked[0].includes("limit=200") && asked[0].includes("order=desc"), "init: the first page request carries limit AND order=desc - the spec states neither default")
  asked.length = 0
  assert(stampOf(idHost.slots[0].render(memoize(), { messageId: "msg_a1", completed: true })).content === "assistant turn end: 12-17 9:40 AM", "init: no sessionId at all still stamps - via Sessions.Routed()")
  assert(asked.length === 1 && asked[0].includes("/api/session/ses_1/message"), "init: the missing sessionId reads the routed session - never an empty-string sid")
  let sidlessReads = 0
  const sidless = makeHost({ Sessions: { Routed: () => null }, Server: { Resource: () => { sidlessReads += 1; return endPage() } } })
  const sidlessReport = await quiet(async () => {
    initModule.__setup(sidless)
    const first = sidless.slots[0].render(memoize(), { messageId: "msg_a1", completed: true })
    const second = sidless.slots[0].render(memoize(), { messageId: "msg_a1", completed: true })
    return [first, second]
  })
  assert(sidlessReport.result[0] === null && sidlessReport.result[1] === null, "init: no sessionId AND no routed session -> renders nothing")
  assert(sidlessReport.lines.filter((line) => line.includes("no sessionId in slot props and no routed session")).length === 1, "init: the both-absent cause is logged once across renders")
  assert(sidlessReads === 0, "init: without a session id no end read is issued at all")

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
  assert(noHttpReport.result === "assistant turn end: 12-17 1:40 AM", "F4: a silent system install stamps from the end read (the old marker came from missing Turns data - that data path is gone)")
  // The marker's clock-pending branch, re-expressed with the END in hand: an
  // unsynced network clock shows the marker even though the number is known,
  // because there the number is real and the READING is what waits.
  const pendingClock = makeHost({ Http: { FetchAsync: () => Promise.reject(new Error("clock refused")) } })
  const pendingReport = await quiet(async () => {
    initModule.__setup(Object.assign(pendingClock, { options: { source: "network", timeUrl: "https://example.test/time", timezone: "+00:00" } }))
    const first = stampOf(pendingClock.slots[0].render(memoize(), PROPS))
    const second = stampOf(pendingClock.slots[0].render(memoize(), PROPS))
    return [first.content, second.content, first.props.color]
  })
  assert(pendingReport.result[0] === core.MISSING && pendingReport.result[1] === core.MISSING, "clock pending with the end in hand -> still the marker, never a guess")
  assert(pendingReport.result[2] === "status-warning", "the clock-pending marker keeps the warning token")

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

  // 16h (F1, re-expressed for 0.2.3): the page that carries the end ARRIVES
  // LATE - Resource is loading on the first render, and Timeline.Changed ->
  // Refresh re-runs the render after it lands. (The host redraws on its own
  // too - "window redraws when the answer lands", opencode.d.ts:9856-9862 -
  // and the subscription stays the belt-and-braces repaint.) The memo key is
  // stable and the version moves off "pending", so the settled footer
  // rebuilds; Disposing releases the connection. Turns() THROWS here on
  // purpose: the repaint flow must never call it either.
  let rowsLate = null
  let fireChanged = null
  let dropped = 0
  let refreshesLate = 0
  const lateHost = makeHost({
    Timeline: {
      Turns: () => { throw new Error("Timeline.Turns must not be called") },
      Changed: { Connect: (cb) => { fireChanged = cb; return { Connected: true, Disconnect: () => { dropped += 1 } } } },
    },
    Server: { Resource: () => (rowsLate ? endPage(rowsLate) : { status: "loading", generation: 1 }) },
  })
  lateHost.AddSlot = (spec) => {
    lateHost.slots.push(spec)
    return { Withdraw: () => {}, Refresh: () => { refreshesLate += 1 } }
  }
  await quiet(() => initModule.__setup(Object.assign(lateHost, { options: { timezone: "+00:00" } })))
  assert(typeof fireChanged === "function", "F1: init subscribes to Timeline.Changed")
  const viewLate = memoize()
  assert(lateHost.slots[0].render(viewLate, PROPS) === null, "F1: settled with the page still loading -> nothing renders")
  assert(viewLate.calls[0].version === "pending", "F1: the pending memo version waits so the landing page rebuilds")
  rowsLate = END_ROWS
  await quiet(() => fireChanged())
  assert(refreshesLate === 1, "F1: a timeline change calls Contribution.Refresh()")
  const viewCaught = memoize()
  const caught = stampOf(lateHost.slots[0].render(viewCaught, PROPS))
  assert(caught.content === "assistant turn end: 12-17 9:40 AM" && caught.props.color === "text-weaker", "F1: the late page's end replaces the blank footer")
  assert(viewCaught.calls[0].key === "stamp" && viewCaught.calls[0].version.startsWith("end|1|stamp|"), "F1: same memo key, version moved off 'pending' to the landed page's generation, so the memo rebuilds")
  assert(lateHost.teardown.length === 1, "F1: one teardown registered")
  await quiet(() => lateHost.teardown[0]())
  assert(dropped === 1, "F1: Disposing disconnects the Timeline.Changed connection")

  // 16i. `local` with no System service: the marker + exactly one error naming the
  // service. The pre-fix code rendered UTC here and called it local.
  // 0.2.3 NOTE (considered, not forgotten): the zone/System/disagreement legs
  // 16i-16n and the ALIGN marker below KEEP the loud marker. Their end value
  // IS in hand (the base Server fake carries it); what failed is the READING -
  // the zone verdict - and the marker is the honest word for a real number
  // that cannot be placed on a clock face. Only an unreadable END renders
  // nothing (16c), and the two never mix in one render.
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
  assert(localReport.result[0] === "assistant turn end: 12-17 1:40 AM", '"local" renders the host zone, not the UTC instant')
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
  assert(claimReport.result[0] === "assistant turn end: 12-17 1:40 AM", "the info note does not change the render - the host offset still decides")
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
  const shipped = ["init.js", "stamp-core.js", "clock.js", "turn-end.js", "index.ts"].map((name) => ({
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
  assert(clean.findings === 0, "model-blind audit: zero host mutation hook identifiers in the five shipped files")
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
  const zoneFiles = shipped.filter((file) => file.name === "stamp-core.js" || file.name === "init.js" || file.name === "turn-end.js")
  assert(zoneFiles.length === 3, "the zone-safety sweep sees stamp-core.js, init.js and turn-end.js")
  const seededSafety = sweepZoneSafety(zoneFiles.map((file) => (file.name === "stamp-core.js" ? { name: file.name, text: file.text + "\nconst bad = new Date(0).getHours()\n" } : file)))
  assert(seededSafety.length === 1, "ZONE-SAFE control: the sweep FIRES on an injected script-side local getter")
  const seededIntl = sweepZoneSafety(zoneFiles.map((file) => (file.name === "init.js" ? { name: file.name, text: file.text + "\nconst alsoBad = Intl.DateTimeFormat('en')\n" } : file)))
  assert(seededIntl.length === 1, "ZONE-SAFE control: the sweep FIRES on an injected Intl use")
  // Proves the widened pattern really widened - getDay is the member that was
  // missing before, so a control that only used getHours would pass either way.
  const seededDay = sweepZoneSafety(zoneFiles.map((file) => (file.name === "stamp-core.js" ? { name: file.name, text: file.text + "\nconst dayless = new Date(0).getDay()\n" } : file)))
  assert(seededDay.length === 1, "ZONE-SAFE control: the sweep FIRES on an injected getDay (the widened member)")
  // The widened SET is proved file by file, not merely widened: a control
  // seeded into turn-end.js must fire THERE, or its zero means nothing - the
  // audit's own README note ("it proves nothing about a fifth file nobody
  // adds") closes that hole for the audit by naming the list; a per-file
  // control is what closes the sweep's.
  const seededTurnEnd = sweepZoneSafety(zoneFiles.map((file) => (file.name === "turn-end.js" ? { name: file.name, text: file.text + "\nconst bad = new Date(0).getHours()\n" } : file)))
  assert(seededTurnEnd.length === 1, "ZONE-SAFE control: the sweep FIRES inside turn-end.js (the widened set is real)")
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

  // Every renderable footer state, rendered for real. 0.2.3: "no turn data" is
  // NOT a renderable marker state any more (it renders nothing - leg 16c), so
  // the marker path in this sweep is the pending network clock with the end
  // already in hand.
  const alignStampHost = makeHost({ Timeline: { Turns: () => TURNED } })
  const alignMarkerHost = makeHost({ Http: { FetchAsync: () => Promise.reject(new Error("clock refused")) } })
  const alignZoneHost = makeHost({ Timeline: { Turns: () => TURNED } })
  // Setup AND render inside quiet(): the Denver host legitimately raises its refusal
  // at render time, and a stray console.error escaping the capture would read as a
  // real defect in an otherwise green run.
  const alignRun = await quiet(async () => {
    initModule.__setup(Object.assign(alignStampHost, { options: { timezone: "+00:00" } }))
    initModule.__setup(Object.assign(alignMarkerHost, { options: { timezone: "+00:00", source: "network", timeUrl: "https://example.test/time" } }))
    initModule.__setup(Object.assign(alignZoneHost, { options: { timezone: "America/Denver" } }))
    return [
      alignStampHost.slots[0].render(memoize(), PROPS),
      alignMarkerHost.slots[0].render(memoize(), PROPS),
      alignZoneHost.slots[0].render(memoize(), PROPS),
      alignStampHost.slots[0].render(memoize(), { sessionId: "ses_1", messageId: "msg_live", completed: false }),
    ]
  })
  const alignTrees = alignRun.result
  assert(alignTrees[0].kind === "text" && alignTrees[0].content === "assistant turn end: 12-17 9:40 AM", "ALIGN: the stamp path renders a bare labelled text node")
  assert(alignTrees[1].kind === "text" && alignTrees[1].content === core.MISSING, "ALIGN: the marker path (clock pending, end in hand) renders a bare text node")
  assert(alignTrees[2].kind === "text" && alignTrees[2].props.color === "status-warning", "ALIGN: the unresolved-zone marker is bare text too")
  assert(alignTrees[3] === null, "ALIGN: a streaming turn renders nothing at all")
  assert(alignRun.lines.filter((line) => line.includes("America/Denver")).length === 1, "ALIGN: the bare-text change did not disturb the once-only zone refusal")
  const cleanAlign = sweepAlign(alignTrees)
  for (const hit of cleanAlign) console.log(`ALIGN HIT ${hit}`)
  assert(cleanAlign.length === 0, "ALIGN-SAFE: footer render emits no push-right prop, no spacer, and no compensation length")
  console.log(`ALIGN-SAFE: ${cleanAlign.length} right-push props in footer render`)

  // 20. ATTRIBUTION LABEL. An unlabeled time on the line above a right-aligned user
  // bubble reads as the reader's own message, so every stamp carries one fixed
  // literal prefix. Since 0.2.3 the wording is a CLAIM, not decoration: the
  // number is the computed turn end (rule in turn-end.js, legs in 21), and the
  // label legs below carry a Server fake whose anchor completed is a minute
  // EARLIER than the turn's end - so every format leg is simultaneously proof
  // that the printed value is the max, not the anchor.
  const labelTurns = () => [{ id: "t1", messageId: "msg_a1", role: "assistant", text: "hi", timestamp: Date.UTC(2026, 11, 17, 20, 13, 45), steps: 1, completed: true }]
  const LABEL_END = Date.UTC(2026, 11, 17, 20, 13, 45)
  const labelRows = () => ([
    { id: "u2", type: "user", time: { created: LABEL_END + 5000 } },
    { id: "msg_a2", type: "assistant", time: { created: LABEL_END - 3000, completed: LABEL_END } },
    { id: "msg_a1", type: "assistant", time: { created: LABEL_END - 9000, completed: LABEL_END - 60000 } },
    { id: "u0", type: "user", time: { created: LABEL_END - 30000 } },
  ])
  const labelServer = () => ({ Resource: () => endPage(labelRows()) })
  const labelRun = await quiet(async () => {
    const stamps = {}
    for (const fmt of ["compact", "time-only", "iso", "[MM-DD h:mm A]"]) {
      const h = makeHost({ Timeline: { Turns: labelTurns }, Server: labelServer() })
      initModule.__setup(Object.assign(h, { options: { timezone: "+00:00", format: fmt } }))
      const node = stampOf(h.slots[0].render(memoize(), PROPS))
      stamps[fmt] = { text: node.content, props: node.props }
    }
    // every marker path, rendered for real (0.2.3): clock not synced, no host
    // zone service, bad zone. "no turn data" left this trio when that state
    // became renders-nothing; leg 16c owns it now.
    const clockPending = makeHost({ Http: { FetchAsync: () => Promise.reject(new Error("clock refused")) } })
    const noSystem = makeHost({ Timeline: { Turns: labelTurns }, System: null })
    const badZone = makeHost({ Timeline: { Turns: labelTurns } })
    initModule.__setup(Object.assign(clockPending, { options: { timezone: "+00:00", source: "network", timeUrl: "https://example.test/time" } }))
    initModule.__setup(Object.assign(noSystem, { options: {} }))
    initModule.__setup(Object.assign(badZone, { options: { timezone: "Etc/GMT+5" } }))
    const markers = [clockPending, noSystem, badZone].map((h) => stampOf(h.slots[0].render(memoize(), PROPS)).content)
    return { stamps, markers }
  })
  const stampText = (f) => labelRun.result.stamps[f].text
  assert(stampText("compact") === "assistant turn end: 12-17 8:13 PM", "label: default renders exactly `assistant turn end: 12-17 8:13 PM`")
  assert(stampText("time-only") === "assistant turn end: 8:13 PM", "label: time-only renders `assistant turn end: 8:13 PM`")
  assert(stampText("iso") === "assistant turn end: 2026-12-17 20:13:45", "label: iso renders the full stamp, prefixed once")
  assert(stampText("[MM-DD h:mm A]") === "assistant turn end: [12-17 8:13 PM]", "label: the bracketed option still yields the 0.2.1 shape, prefixed once (no-loss path)")
  for (const fmt of ["compact", "time-only", "iso", "[MM-DD h:mm A]"]) {
    assert(stampText(fmt).split("assistant turn end:").length - 1 === 1, `label appears exactly once in the ${fmt} stamp`)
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
  // The forbidden-token list keeps ALL THREE tokens on purpose: `reply` and
  // the dead `assistant turn start:` stay banned words, and `assistant turn
  // end:` must never ride a marker either. Do not "tidy" this list.

  // 21. TURN-END RULE - pure legs on turn-end.js, loaded via loadCjs exactly
  // as the host resolves it (the file imports NOTHING, so the fake host is an
  // empty object). These legs are the graded core of 0.2.3: every failure
  // branch names its own reason, and 21.1 is the positive control that the
  // 0.2.2 design would fail.
  const turnEnd = loadCjs("turn-end.js", {})

  // 21.1 POSITIVE CONTROL on the owner's fixture numbers (CHANGELOG 0.2.2:
  // first assistant created 2026-12-18T01:53:57.883Z, last assistant completed
  // 2026-12-18T02:26:49.495Z - 1971.6 s apart, "33 minutes early"). An
  // implementation returning the anchor's own completed - which is what 0.2.2
  // printed - fails the first assertion.
  const fixAnchorCreated = Date.parse("2026-12-18T01:53:57.883Z")
  const fixEnd = Date.parse("2026-12-18T02:26:49.495Z")
  const fixtureRows = [
    { id: "u0", type: "user", time: { created: fixAnchorCreated - 37 } },
    { id: "msg_anchor", type: "assistant", time: { created: fixAnchorCreated, completed: fixAnchorCreated + 61000 } },
    { id: "i1", type: "idle", time: { created: fixAnchorCreated + 900000, completed: fixAnchorCreated + 900500 } },
    { id: "msg_last", type: "assistant", time: { created: fixEnd - 400, completed: fixEnd } },
    { id: "u1", type: "user", time: { created: fixEnd + 24 } },
  ]
  const fixture = turnEnd.turnEndFrom(fixtureRows, "msg_anchor")
  assert(fixture.kind === "end" && fixture.ms === fixEnd, "rule 1: positive control - the true end 2026-12-18T02:26:49.495Z, 1971.6 s after the anchor")
  assert(fixture.ms !== fixAnchorCreated + 61000, "rule 1: the anchor's own completed is NOT the answer - the 0.2.2 design fails this leg")
  assert(fixture.bounded === true && fixture.walked === 4, "rule 1: bounded by the next user row; walked counts anchor..terminator inclusive")

  // 21.2 idle rows do NOT stop the walk (the openapi turn semantics allow many
  // inside one turn - a live session showed 14). The asserted value must
  // differ both from what an idle-STOP rule would return (anchor's completed)
  // and from an idle-completed SUBSTITUTION (the idle row's own time).
  const idleRows = [
    { id: "u0", type: "user", time: { created: 1000 } },
    { id: "a1", type: "assistant", time: { created: 2000, completed: 3000 } },
    { id: "i1", type: "idle", time: { created: 4000, completed: 4500 } },
    { id: "a2", type: "assistant", time: { created: 5000, completed: 9000 } },
    { id: "u1", type: "user", time: { created: 10000 } },
  ]
  const idleVerdict = turnEnd.turnEndFrom(idleRows, "a1")
  assert(idleVerdict.kind === "end" && idleVerdict.ms === 9000, "rule 2: idle mid-turn does not terminate the walk - the end sits past it")
  assert(idleVerdict.ms !== 3000 && idleVerdict.ms !== 4500, "rule 2: neither an idle-stop answer (3000) nor an idle-completed substitution (4500) survives")

  // 21.3 the terminating user row BOUNDS the max: a LATER assistant completed
  // sitting after the next user row belongs to the next turn and is ignored.
  const boundRows = [
    { id: "u0", type: "user", time: { created: 100 } },
    { id: "a1", type: "assistant", time: { created: 200, completed: 300 } },
    { id: "a2", type: "assistant", time: { created: 400, completed: 500 } },
    { id: "u1", type: "user", time: { created: 600 } },
    { id: "a3", type: "assistant", time: { created: 700, completed: 999999 } },
  ]
  const boundVerdict = turnEnd.turnEndFrom(boundRows, "a1")
  assert(boundVerdict.kind === "end" && boundVerdict.ms === 500 && boundVerdict.bounded === true, "rule 3: an assistant completed after the next user row is ignored - it is the next turn's")

  // 21.4 newest turn: no user row after the anchor. There is no next prompt
  // yet, so the max over what exists IS the end - bounded:false is the
  // legitimate newest-turn verdict, not a failure.
  const newestRows = [
    { id: "u0", type: "user", time: { created: 10 } },
    { id: "a1", type: "assistant", time: { created: 20, completed: 30 } },
    { id: "a2", type: "assistant", time: { created: 40, completed: 55 } },
  ]
  const newestVerdict = turnEnd.turnEndFrom(newestRows, "a1")
  assert(newestVerdict.kind === "end" && newestVerdict.ms === 55 && newestVerdict.bounded === false, "rule 4: newest turn, no terminating user row -> end with bounded:false")

  // 21.5 every unknown names its reason and NEVER carries a number.
  const missingAnchor = turnEnd.turnEndFrom([{ id: "other", type: "assistant", time: { created: 1, completed: 2 } }], "a1")
  assert(missingAnchor.kind === "unknown" && missingAnchor.reason === "anchor-not-in-rows" && missingAnchor.ms === undefined, "rule 5a: anchor absent -> unknown/anchor-not-in-rows, never a number")
  const bareRows = [
    { id: "u0", type: "user", time: { created: 1 } },
    { id: "a1", type: "assistant", time: { created: 2 } },
    { id: "i1", type: "idle", time: { created: 3, completed: 9 } },
  ]
  const bareVerdict = turnEnd.turnEndFrom(bareRows, "a1")
  assert(bareVerdict.kind === "unknown" && bareVerdict.reason === "no-completed" && bareVerdict.ms === undefined, "rule 5b: assistant rows without completed -> unknown/no-completed; the idle row's completed is never substituted")
  const deepRows = [{ id: "u0", type: "user", time: { created: 0 } }, { id: "a1", type: "assistant", time: { created: 1, completed: 2 } }]
  for (let i = 0; i < turnEnd.MAX_WALK_ROWS + 5; i++) deepRows.push({ id: "x" + i, type: "assistant", time: { created: 2 + i } })
  const deepVerdict = turnEnd.turnEndFrom(deepRows, "a1")
  assert(deepVerdict.kind === "unknown" && deepVerdict.reason === "capped" && deepVerdict.ms === undefined, "rule 5c: a walk past MAX_WALK_ROWS -> unknown/capped, never a partial number")

  // 21.6 orientation independence: the wire returns newest-first (order=desc)
  // and the rule must not care - the same rows both ways produce the
  // IDENTICAL verdict.
  const wireA = JSON.stringify(turnEnd.turnEndFrom(fixtureRows, "msg_anchor"))
  const wireB = JSON.stringify(turnEnd.turnEndFrom(fixtureRows.slice().reverse(), "msg_anchor"))
  assert(wireA === wireB && JSON.parse(wireA).ms === fixEnd, "rule 6: newest-first and oldest-first inputs produce the identical verdict")

  // 21.7 walk idempotence: the same cached page is re-observed on every
  // redraw, so addPage REPLACES per token - three observations advance
  // nothing and duplicate nothing; caps flip overLimit/done.
  const w1 = turnEnd.createWalk()
  const page1 = { data: [fixtureRows[0], fixtureRows[1]], cursor: { next: "c2" } }
  w1.addPage("first", page1)
  w1.addPage("first", page1)
  w1.addPage("first", page1)
  assert(w1.pages() === 1 && w1.rows().length === 2, "rule 7a: three observations of one cached page are one page - replaced, never appended")
  w1.addPage("c2", { data: [fixtureRows[1], fixtureRows[2]], cursor: {} })
  assert(w1.rows().length === 3 && w1.pages() === 2, "rule 7b: the second page merges and dedupes the row both pages carry, by id")
  const w2 = turnEnd.createWalk()
  for (let p = 0; p <= turnEnd.MAX_PAGES; p++) w2.addPage("tok" + p, { data: [], cursor: {} })
  assert(w2.overLimit() === true && w2.done() === true, "rule 7c: past MAX_PAGES the walk reports overLimit and done")
  const w3 = turnEnd.createWalk()
  const fat = []
  for (let i = 0; i < turnEnd.MAX_ROWS + 1; i++) fat.push({ id: "r" + i, type: "assistant", time: { created: i } })
  w3.addPage("first", { data: fat, cursor: {} })
  assert(w3.overLimit() === true, "rule 7d: past MAX_ROWS merged rows the walk reports overLimit")
  const w4 = turnEnd.createWalk()
  w4.addPage("first", { data: fixtureRows, cursor: {} })
  assert(w4.overLimit() === false && w4.done() === false && w4.pages() === 1, "rule 7e: an ordinary walk is neither overLimit nor done")
  const w5 = turnEnd.createWalk()
  assert(w5.addPage("first", page1) === 2, "rule 7f: addPage returns the count of NEW unique row ids it contributed")
  assert(w5.addPage("c2", { data: [fixtureRows[0], fixtureRows[1]], cursor: { next: "c3" } }) === 0, "rule 7f: a page redelivering known ids returns 0 - the no-progress signal init.js stops on")
  assert(w5.sawToken("first") === true && w5.sawToken("c3") === false, "rule 7g: sawToken knows stored pages - a cursor repeating a page already read is detectable")
  // limit=200 is a REQUEST, not a page size: the census saw real pages of 8,
  // 10 and 12 rows. The rule must still find the end through tiny chunks.
  const w6 = turnEnd.createWalk()
  w6.addPage("first", { data: [END_ROWS[0], END_ROWS[1], END_ROWS[2]], cursor: { next: "c2" } })
  w6.addPage("c2", { data: [END_ROWS[3], END_ROWS[4]], cursor: {} })
  const chunkVerdict = turnEnd.turnEndFrom(w6.rows(), "msg_a1")
  assert(chunkVerdict.kind === "end" && chunkVerdict.ms === TURN_MS && w6.pages() === 2, "rule 7h: 8-rows-per-page chunking (here 3+2) still finds the end across pages")

  // 21.8 path builders: the first page sends limit AND order (the spec states
  // neither default); a cursor page carries the cursor and NO order - "Do not
  // combine with order", verbatim from the 2.6.3 openapi.
  assert(turnEnd.firstPagePath("ses_1") === "/api/session/ses_1/message?limit=200&order=desc", "rule 8a: the first page carries limit=200 AND order=desc")
  assert(turnEnd.firstPagePath("a b/c").includes("a%20b%2Fc"), "rule 8b: the session id is URI-encoded")
  const nx = turnEnd.nextPagePath("ses_1", "cur+1")
  assert(nx.includes("cursor=cur%2B1") && !nx.includes("order="), "rule 8c: a cursor page carries the cursor and NO order - the spec forbids combining them")
  assert(nx.includes("limit=200") && turnEnd.PAGE_LIMIT === 200 && turnEnd.MAX_PAGES === 40 && turnEnd.MAX_ROWS === 1000, "rule 8d: cursor pages keep the limit; caps are 200 measured / 40 runaway-guard / 1000 binding")

  const rule9Rows = [
    { id: "u0", type: "user", time: { created: 1 }, content: [{ type: "text", time: { created: 1, completed: 2 } }] },
    { id: "a1", type: "assistant", time: { created: 10, completed: 20 } },
    {
      id: "x1", type: "assistant", time: { created: 30, completed: 40 },
      content: [{ type: "user", time: { completed: 888888 } }, { type: "tool", time: { created: 31, completed: 999999, ran: 5 } }],
    },
    { id: "u1", type: "user", time: { created: 50 } },
  ]
  const rule9Verdict = turnEnd.turnEndFrom(rule9Rows, "a1")
  assert(rule9Verdict.kind === "end" && rule9Verdict.ms === 40, "rule 9a: nested content[].time.completed (888888/999999) never enters the max - only row.time.completed (census trap 2)")
  assert(rule9Verdict.bounded === true && rule9Verdict.walked === 3, "rule 9b: a nested content[].type 'user' never terminates the walk - the row-level user at 50 does (census trap 1)")
  const synRows = [
    { id: "u0", type: "user", time: { created: 1 } },
    { id: "a1", type: "assistant", time: { created: 2, completed: 3 } },
    { id: "s1", type: "synthetic", time: { created: 4 } },
    { id: "i1", type: "idle", time: { created: 5 } },
    { id: "a2", type: "assistant", time: { created: 6, completed: 77 } },
    { id: "u1", type: "user", time: { created: 90 } },
  ]
  const synVerdict = turnEnd.turnEndFrom(synRows, "a1")
  assert(synVerdict.kind === "end" && synVerdict.ms === 77, "rule 9c: synthetic and idle rows both sit INSIDE the turn - only type 'user' terminates (observed row types: assistant/user/idle/synthetic)")

  // 21.9 integration: Timeline.Turns() no longer feeds the stamp. A host whose
  // Turns() LIES (01:00) while the message rows say 9:40 prints the rows'
  // answer - the deleted scan cannot resurrect quietly.
  const staleTurnsHost = makeHost({ Timeline: { Turns: () => [{ id: "t", messageId: "msg_a1", role: "assistant", timestamp: Date.UTC(2026, 11, 17, 1, 0, 0), steps: 1, completed: true }] } })
  const staleTurnsRun = await quiet(async () => {
    initModule.__setup(Object.assign(staleTurnsHost, { options: { timezone: "+00:00" } }))
    return stampOf(staleTurnsHost.slots[0].render(memoize(), PROPS)).content
  })
  assert(staleTurnsRun.result === "assistant turn end: 12-17 9:40 AM", "integration: the stamp follows the message rows even when Timeline.Turns() carries a different instant")

  // 21.10 paging across redraws: page 1 is loading, then lands WITHOUT the
  // anchor and WITH a cursor; the next render issues exactly one new read -
  // the cursor page, without order - and stamps once the anchor arrives.
  const pagesAsked = []
  let deepLanded = false
  const deepHost = makeHost({
    Server: {
      Resource: (path) => {
        pagesAsked.push(path)
        if (path.includes("cursor=")) {
          return endPage([
            { id: "u9", type: "user", time: { created: TURN_MS + 1000 } },
            { id: "msg_a1", type: "assistant", time: { created: TURN_MS - 1000, completed: TURN_MS } },
            { id: "u8", type: "user", time: { created: TURN_MS - 20000 } },
          ])
        }
        // A real page, small like the census saw (8-12 rows): it advances the
        // walk WITHOUT carrying the anchor. An empty page would be the
        // no-progress verdict, not this paging path.
        return deepLanded
          ? endPage([
              { id: "u8", type: "user", time: { created: TURN_MS - 20000 } },
              { id: "x1", type: "assistant", time: { created: TURN_MS - 19000, completed: TURN_MS - 18000 } },
            ], "c2")
          : { status: "loading", generation: 1 }
      },
    },
  })
  const deepRun = await quiet(async () => {
    initModule.__setup(Object.assign(deepHost, { options: { timezone: "+00:00" } }))
    const first = deepHost.slots[0].render(memoize(), PROPS)
    deepLanded = true
    const second = deepHost.slots[0].render(memoize(), PROPS)
    const third = stampOf(deepHost.slots[0].render(memoize(), PROPS))
    return [first === null, second === null, third.content]
  })
  assert(deepRun.result[0] === true && deepRun.result[1] === true, "paging: loading and anchor-beyond-page-1 both render nothing - one new read per render")
  assert(pagesAsked.length === 3 && !pagesAsked[0].includes("cursor=") && pagesAsked[2].includes("cursor=c2") && !pagesAsked[2].includes("order="), "paging: the next read carries cursor=c2 and NO order (the spec forbids combining them)")
  assert(deepRun.result[2] === "assistant turn end: 12-17 9:40 AM", "paging: the page carrying the anchor lands, the verdict is final, the footer stamps")

  // 21.11 no-progress, shape 1 (census: cursor.next was non-null on EVERY
  // observed page, so a cursor is not evidence of progress - only new rows
  // are). A wire that redelivers the same rows keeps the footer blank, stops
  // after the first repeat, and says so ONCE - no infinite once-per-redraw
  // read loop.
  let loopReads = 0
  const loopRowsFixed = [
    { id: "u0", type: "user", time: { created: 5 } },
    { id: "a9", type: "assistant", time: { created: 6, completed: 7 } },
  ]
  const loopHost = makeHost({ Server: { Resource: () => { loopReads += 1; return endPage(loopRowsFixed, "c" + loopReads) } } })
  const loopRun = await quiet(async () => {
    initModule.__setup(Object.assign(loopHost, { options: { timezone: "+00:00" } }))
    const view1 = memoize()
    const first = loopHost.slots[0].render(view1, PROPS)
    const view2 = memoize()
    const second = loopHost.slots[0].render(view2, PROPS)
    const view3 = memoize()
    const third = loopHost.slots[0].render(view3, PROPS)
    return [first === null, view1.calls[0].version, view2.calls[0].version, third === null, view3.calls[0].version, loopReads]
  })
  assert(loopRun.result[0] === true && loopRun.result[1] === "pending", "no-progress 1: the first page advances (rows are new) and the render still waits")
  assert(loopRun.result[2] === "unknown|no-progress", "no-progress 1: a redelivered page -> unknown/no-progress, rendered as nothing")
  assert(loopRun.result[3] === true && loopRun.result[4] === "unknown|no-progress" && loopRun.result[5] === 2, "no-progress 1: the walk stops there - 2 reads total, no once-per-redraw loop")
  assert(loopRun.lines.filter((line) => line.includes("made no progress")).length === 1, "no-progress 1: the stop is logged once, not per render")
  // 21.12 no-progress, shape 2: the cursor repeats a token already stored. The
  // repeat is caught BEFORE the request is issued - a repeated token is never
  // asked for.
  let repeatReads = 0
  const repeatHost = makeHost({
    Server: {
      Resource: () => {
        repeatReads += 1
        return endPage([
          { id: "u0", type: "user", time: { created: 1 } },
          { id: "a9", type: "assistant", time: { created: 2, completed: 3 } },
        ], "first")
      },
    },
  })
  const repeatRun = await quiet(async () => {
    initModule.__setup(Object.assign(repeatHost, { options: { timezone: "+00:00" } }))
    const view = memoize()
    const first = repeatHost.slots[0].render(view, PROPS)
    return [first === null, view.calls[0].version, repeatReads]
  })
  assert(repeatRun.result[0] === true && repeatRun.result[1] === "unknown|no-progress", "no-progress 2: a cursor naming a page already read -> unknown/no-progress in the SAME render that stored it")
  assert(repeatRun.result[2] === 1, "no-progress 2: the repeated token is never requested - exactly one read was issued")

  // 21.13 ZERO-GLOBAL ENCODER (gate F1): `encodeURIComponent` appears nowhere
  // in the shipped half - Psychoscript builtins are unproven from a plugin
  // file (the same bar as Map/Set), and a ReferenceError escaping render would
  // permanently kill that message's footer (README:129). percentEncode is the
  // total fallback; the host's documented Server.EncodeUri ("Percent-encodes
  // text for a path or query", opencode.d.ts:9865-9866) is preferred when
  // present. These unit legs pin byte-correctness without any global.
  assert(turnEnd.percentEncode("aZ09-_.!~*'()") === "aZ09-_.!~*'()", "enc 1: the unreserved charset passes through byte-identical")
  assert(turnEnd.percentEncode("ses_1") === "ses_1", "enc 2: real session ids are unchanged")
  assert(
    turnEnd.percentEncode("a b") === "a%20b" && turnEnd.percentEncode("a/b") === "a%2Fb" &&
      turnEnd.percentEncode("a%b") === "a%25b" && turnEnd.percentEncode("a&b") === "a%26b",
    "enc 3: space, slash, percent and ampersand encode byte-correct (%20 %2F %25 %26)",
  )
  assert(turnEnd.percentEncode("é") === "%C3%A9", "enc 4: é becomes its two UTF-8 bytes via explicit bit arithmetic - no global touched")
  assert(
    turnEnd.percentEncode("") === "" && turnEnd.percentEncode(42) === "" && turnEnd.percentEncode(null) === "" && turnEnd.percentEncode(undefined) === "",
    "enc 5: empty string and every non-string yield '' - total function, never a throw",
  )
  const longId = "ses_" + "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
  assert(turnEnd.percentEncode(longId) === longId, "enc 6: a long id passes the safe set intact")
  assert(turnEnd.firstPagePath("a b/c") === "/api/session/a%20b%2Fc/message?limit=200&order=desc", "enc 7: builders default to the pure encoder when none is injected")
  assert(
    turnEnd.firstPagePath("s", (t) => "E(" + t + ")") === "/api/session/E(s)/message?limit=200&order=desc" &&
      turnEnd.nextPagePath("s", "c1", (t) => "E(" + t + ")") === "/api/session/E(s)/message?limit=200&cursor=E(c1)",
    "enc 8: an injected encoder is used verbatim for both the sid and the cursor",
  )
  // Host legs: EncodeUri preferred; a THROWING EncodeUri falls back and says
  // so once; a LYING (non-string) EncodeUri is discarded silently; and under
  // every shape render returns a node or null - never an exception.
  const encAsked = []
  const encHost = makeHost({ Server: { EncodeUri: (t) => "HOST[" + t + "]", Resource: (path) => { encAsked.push(path); return endPage() } } })
  const encRun = await quiet(async () => {
    initModule.__setup(Object.assign(encHost, { options: { timezone: "+00:00" } }))
    return stampOf(encHost.slots[0].render(memoize(), PROPS)).content
  })
  assert(encRun.result === "assistant turn end: 12-17 9:40 AM" && encAsked.length === 1 && encAsked[0].includes("/api/session/HOST[ses_1]/message"), "enc 9: the host's documented Server.EncodeUri is the encoder that actually runs when present")
  assert(encRun.lines.filter((line) => line.includes("EncodeUri")).length === 0, "enc 10: the healthy EncodeUri path says nothing")
  const encBoomHost = makeHost({ Server: { EncodeUri: () => { throw new Error("encode exploded") }, Resource: () => endPage() } })
  const encBoomRun = await quiet(async () => {
    initModule.__setup(Object.assign(encBoomHost, { options: { timezone: "+00:00" } }))
    return [
      stampOf(encBoomHost.slots[0].render(memoize(), PROPS)).content,
      stampOf(encBoomHost.slots[0].render(memoize(), PROPS)).content,
    ]
  })
  assert(encBoomRun.result[0] === "assistant turn end: 12-17 9:40 AM" && encBoomRun.result[1] === "assistant turn end: 12-17 9:40 AM", "enc 11: a throwing EncodeUri falls back to the pure encoder - the footer stamps and render never threw")
  assert(encBoomRun.lines.filter((line) => line.includes("encode exploded")).length === 1, "enc 12: the EncodeUri throw is named once, not per render")
  const encLiarHost = makeHost({ Server: { EncodeUri: () => 42, Resource: () => endPage() } })
  const encLiarRun = await quiet(async () => {
    initModule.__setup(Object.assign(encLiarHost, { options: { timezone: "+00:00" } }))
    return stampOf(encLiarHost.slots[0].render(memoize(), PROPS)).content
  })
  assert(encLiarRun.result === "assistant turn end: 12-17 9:40 AM", "enc 13: a non-string EncodeUri answer is discarded silently - the pure encoder produced the path")
  // CESU-8 DIVERGENCE, pinned in code so it is not rediscovered as a bug: above
  // the BMP this fallback emits one %XX triplet per UTF-16 code unit (CESU-8),
  // for WELL-FORMED PAIRS included, where the JS global emits a single correct
  // 4-byte sequence (or throws on a lone surrogate). Byte-exact `===` on purpose
  // - a `contains` leg would not see a swapped triplet. Behaviour is unchanged
  // by design: total beats exact, and every input this fallback is handed on the
  // wire (session id, opaque cursor token) is ASCII.
  assert(
    turnEnd.percentEncode("\u{1F600}") === "%ED%A0%BD%ED%B8%80",
    "enc 14: U+1F600 encodes CESU-8-style as a code-unit triplet pair, not the global's 4-byte %F0%9F%98%80",
  )
  assert(
    turnEnd.percentEncode("\u{10000}") === "%ED%A0%80%ED%B0%80",
    "enc 15: U+10000, the first astral code point, encodes the same way",
  )
  assert(
    turnEnd.percentEncode("\u{10FFFF}") === "%ED%AF%BF%ED%BF%BF",
    "enc 16: U+10FFFF, the last, encodes the same way - the class is 4-byte characters, not strays",
  )
  assert(
    turnEnd.percentEncode("\uD83D") === "%ED%A0%BD" && turnEnd.percentEncode("\uDE00") === "%ED%B8%80",
    "enc 17: a lone high and a lone low surrogate each yield one triplet and never a throw, where the global raises URIError",
  )

  // 21.14 (F5): Server absent (GetService throws): blank footer, the cause
  // named exactly once across renders, no-server verdict cached so the second
  // render issues no further attempts, and render still never throws.
  const noServerHost = makeHost({ Server: null })
  const noServerRun = await quiet(async () => {
    initModule.__setup(Object.assign(noServerHost, { options: { timezone: "+00:00" } }))
    const view1 = memoize()
    const first = noServerHost.slots[0].render(view1, PROPS)
    const view2 = memoize()
    const second = noServerHost.slots[0].render(view2, PROPS)
    return [first, second, view1.calls[0].version, view2.calls[0].version]
  })
  assert(noServerRun.result[0] === null && noServerRun.result[1] === null, "F5: Server absent -> renders nothing, render never throws")
  assert(noServerRun.lines.filter((line) => line.includes("Server service unavailable")).length === 1, "F5: the missing Server is named once across renders - and no read ever happened, because there is no service to read through")
  assert(noServerRun.result[2] === "unknown|no-server" && noServerRun.result[3] === "unknown|no-server", "F5: the memo version names no-server, and the verdict is cached - the second render re-attempts nothing")

  // 21.15 (gate NOT-COVERED): the no-message branch - absent, empty-string and
  // non-string messageId all render nothing, issue no read, and the cause
  // speaks at most once per half (three shapes, one line).
  let msglessReads = 0
  const msglessHost = makeHost({ Server: { Resource: () => { msglessReads += 1; return endPage() } } })
  const msglessRun = await quiet(async () => {
    initModule.__setup(Object.assign(msglessHost, { options: { timezone: "+00:00" } }))
    const views = []
    const nodes = [undefined, "", 42].map((mid) => {
      const view = memoize()
      views.push(view)
      return msglessHost.slots[0].render(view, { sessionId: "ses_1", messageId: mid, completed: true })
    })
    return nodes.map((node, i) => (node === null ? views[i].calls[0].version : "NODE")).join(",")
  })
  assert(msglessRun.result === "no-message,no-message,no-message", "no-anchor: absent, '' and non-string messageId all render nothing under the no-message version")
  assert(msglessReads === 0, "no-anchor: no end read is issued without an anchor to search for")
  assert(msglessRun.lines.filter((line) => line.includes("without a messageId")).length === 1, "no-anchor: the cause is logged at most once per half - three renders, one line")
  // 21.16 (gate NOT-COVERED): Sessions absent. With NO sessionId the fallback
  // fails visibly (one Sessions line, one both-absent line, zero reads); with
  // a sessionId supplied, the missing service must change NOTHING - which is
  // what proves the acquisition is genuinely lazy and an Sessions-less host is
  // not penalised for a prop it did supply.
  let sessReads = 0
  const sesslessHost = makeHost({ Sessions: null, Server: { Resource: () => { sessReads += 1; return endPage() } } })
  const sesslessRun = await quiet(async () => {
    initModule.__setup(Object.assign(sesslessHost, { options: { timezone: "+00:00" } }))
    const first = sesslessHost.slots[0].render(memoize(), { messageId: "msg_a1", completed: true })
    const second = sesslessHost.slots[0].render(memoize(), { messageId: "msg_a1", completed: true })
    return [first, second]
  })
  assert(sesslessRun.result[0] === null && sesslessRun.result[1] === null, "sessless: Sessions absent AND no sessionId -> renders nothing")
  assert(sesslessRun.lines.filter((line) => line.includes("Sessions service unavailable")).length === 1, "sessless: the missing Sessions is named exactly once across renders")
  assert(sesslessRun.lines.filter((line) => line.includes("no sessionId in slot props and no routed session")).length === 1, "sessless: the both-absent cause still speaks once")
  assert(sessReads === 0, "sessless: zero reads - without a session id there is no path to build")
  const sessLazyHost = makeHost({ Sessions: null })
  const sessLazyRun = await quiet(async () => {
    initModule.__setup(Object.assign(sessLazyHost, { options: { timezone: "+00:00" } }))
    return stampOf(sessLazyHost.slots[0].render(memoize(), PROPS)).content
  })
  assert(sessLazyRun.result === "assistant turn end: 12-17 9:40 AM", "sessless: with props.sessionId present, a missing Sessions changes NOTHING - the footer stamps")
  assert(sessLazyRun.lines.filter((line) => line.includes("Sessions")).length === 0, "sessless: lazy proved - no Sessions acquisition was even attempted when the prop was supplied")

  // 22. CITATION DRIFT GUARD (gate F2/F3; TWO-DIRECTIONAL since the re-gate,
  // re-anchored against the docs state of the re-gate fix commit). This wave
  // produced stale citations of its own - docs moved under the comments that
  // cited them - so every registered citation is re-read from disk each run in
  // both directions:
  //   cited side:  the cited line still carries the marker that was there when
  //     the citation was anchored (the doc moved under the citation);
  //   citing side: the citing line still contains the `file:NNN` reference it is
  //     registered as (the citing file repointed while the doc line kept its
  //     marker - the hole the re-gate fell into, and the shape the
  //     README -> turn-end row-cap citation slipped through).
  // SCOPE, stated honestly: this guards ONLY the citations registered in the
  // table below - this wave's set plus the row the re-gate registered when it
  // fixed it. A citation that is ADDED and never registered cannot be caught by
  // a table of registered ones, and this guard does not pretend otherwise; green
  // here means the registered pairs have not drifted, nothing more.
  // Coordinates live in the data and are printed by interpolation, never baked
  // into an assertion name, so the anti-stale guard mints no stale names of its
  // own; the names below name FILES.
  const citedDoc = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").split(/\r?\n/)
  const CITATIONS = [
    // cited line + its marker  <---  citing line + the reference it carries
    { cited: "README.md", at: 129, marker: "render` must never throw",
      from: "init.js", fromAt: 280, ref: "README:129", what: "the render-safety law" },
    { cited: "README.md", at: 129, marker: "wiped above 256 entries",
      from: "init.js", fromAt: 357, ref: "README:129", what: "the cache-wipe fact behind MAX_CACHE_ENTRIES" },
    { cited: "README.md", at: 137, marker: "console.*` diagnostics are invisible",
      from: "init.js", fromAt: 300, ref: "README:137", what: "the console-only diagnostics channel" },
    { cited: "CHANGELOG.md", at: 141, marker: "01:53:57.846Z",
      from: "README.md", fromAt: 109, ref: "CHANGELOG.md:141-143", what: "the fixture prompt instant (full 0.2.2 record)" },
    { cited: "CHANGELOG.md", at: 142, marker: "02:26:49.495Z",
      from: "README.md", fromAt: 109, ref: "CHANGELOG.md:141-143", what: "the fixture end instant (full 0.2.2 record)" },
    { cited: "CHANGELOG.md", at: 11, marker: "1797560809495",
      from: "README.md", fromAt: 109, ref: "CHANGELOG.md:10-12", what: "the fixture end epoch ms (0.2.3 restatement)" },
    // Registered by the re-gate: this pair WAS the drift it caught (the
    // accepted-residue bullet cited the row-cap declaration one line off) and it
    // was in no table at all - hence the note above on unregistered citations.
    { cited: "turn-end.js", at: 70, marker: "MAX_ROWS = 1000",
      from: "README.md", fromAt: 109, ref: "turn-end.js:70", what: "the accepted-residue row cap" },
  ]
  const citedFileCache = {}
  const linesOf = (rel) => (citedFileCache[rel] = citedFileCache[rel] || citedDoc(rel))
  const lineHas = (rel, oneBased, needle) => (linesOf(rel)[oneBased - 1] || "").includes(needle)
  for (const c of CITATIONS) {
    assert(
      lineHas(c.cited, c.at, c.marker),
      `citation guard (cited side): ${c.what} - the cited line of ${c.cited} must still read "${c.marker}"`,
    )
    assert(
      lineHas(c.from, c.fromAt, c.ref),
      `citation guard (citing side): ${c.what} - ${c.from} must still carry the ${c.cited} reference it is registered as`,
    )
  }
  // The guard must be seen to say no, or its yes is worth nothing. Control 1
  // (cited side): the same probe aimed one line off its anchor MUST miss, and
  // hold at the anchored line. Control 2 (citing side): a COPY of the citing
  // line with its reference repointed at a phantom line MUST fail the probe
  // while the real line passes it - the direction the one-way guard could not
  // see, so its control is the one that has to be new.
  assert(
    lineHas("README.md", 130, "render` must never throw") === false &&
      lineHas("README.md", 129, "render` must never throw") === true,
    "citation guard positive control: the cited-side probe FIRES a failure when aimed one line off, and holds at the anchored line",
  )
  const capRow = CITATIONS[CITATIONS.length - 1]
  const citingCopy = linesOf(capRow.from).slice()
  citingCopy[capRow.fromAt - 1] = citingCopy[capRow.fromAt - 1].replace(capRow.ref, capRow.ref.replace(/:\d+$/, ":9999"))
  assert(
    citingCopy[capRow.fromAt - 1].includes(capRow.ref) === false &&
      lineHas(capRow.from, capRow.fromAt, capRow.ref) === true,
    "citation guard positive control: the citing-side probe FIRES on a copy whose reference is repointed at a phantom line, and holds on the real one",
  )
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
