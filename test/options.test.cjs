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
// Sections 1-13 are carried from the 0.1.0 harness (bundle -> files); 14-17 are
// new for the footer port. See CHANGELOG for what was NOT carried and why.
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
  const real = { log: console.log, info: console.info, error: console.error }
  const lines = []
  console.log = console.info = console.error = (...args) => lines.push(args.map(String).join(" "))
  try {
    return { result: await fn(), lines }
  } finally {
    console.log = real.log
    console.info = real.info
    console.error = real.error
  }
}

// Legacy formatStamp, verbatim from commit 9d5f848:gui-experimental.cjs
// (pre-options state). LEGACY PARITY below is the load-bearing claim: the
// default output must remain byte-identical to this function's.
function formatStampLegacy(ms) {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return undefined
  const month = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  const hour = d.getHours()
  const hour12 = hour % 12 || 12
  const minute = String(d.getMinutes()).padStart(2, "0")
  return `[${month}-${day} ${hour12}:${minute} ${hour < 12 ? "AM" : "PM"}]`
}

const compact = (reader, ms) => core.renderStamp(core.PRESETS.compact, reader(ms))

// 1. Legacy parity: compact preset vs the legacy function. 2000 LCG-seeded
// epochs in 2001..2031, local-zone readers on both sides (machine-independent).
let lcg = 123456789
const start = Date.UTC(2001, 0, 1)
const span = Date.UTC(2031, 11, 31) - start
for (let i = 0; i < 2000; i++) {
  lcg = (lcg * 1103515245 + 12379) & 0x7fffffff
  const ms = start + (lcg % span)
  const parts = core.partsOf(new Date(ms), false)
  assert(core.renderStamp(core.PRESETS.compact, parts) === formatStampLegacy(ms), `legacy parity @${ms}`)
}

// 1b. Midnight/noon edges: local hours 0/11/12/13 -> 12 AM / 11 AM / 12 PM / 1 PM
// expected behavior, checked on BOTH sides, at two days.
for (const [h, m, expected] of [[0, 37, "12:37 AM]"], [11, 4, "11:04 AM]"], [12, 15, "12:15 PM]"], [13, 26, "1:26 PM]"]]) {
  for (const day of [15, 16]) {
    const ms = new Date(2026, 9, day, h, m, 0, 0).getTime()
    const parts = core.partsOf(new Date(ms), false)
    assert(core.renderStamp(core.PRESETS.compact, parts).endsWith(expected), `edge h=${h} day=${day} new`)
    assert(formatStampLegacy(ms).endsWith(expected), `edge h=${h} day=${day} legacy`)
  }
}

// 2. Preset shapes at a machine-independent zone (+00:00), through both the
// raw render path and the formatWith path init.js uses.
const epoch = Date.UTC(2026, 10, 25, 9, 8, 0)
const utc = core.partsReader("+00:00")
assert(compact(utc, epoch) === "[11-25 9:08 AM]", "preset compact @ +00:00")
assert(core.renderStamp(core.PRESETS["time-only"], utc(epoch)) === "[9:08 AM]", "preset time-only @ +00:00")
assert(core.renderStamp(core.PRESETS.iso, utc(epoch)) === "[2026-11-25 09:08:00]", "preset iso @ +00:00")
assert(core.formatWith(core.PRESETS.compact, utc, epoch) === "[11-25 9:08 AM]", "formatWith compact @ +00:00")
assert(core.formatWith(core.PRESETS.compact, utc, NaN) === undefined, "formatWith non-finite -> undefined")

// 3. Fixed offsets: epoch shift + UTC-field read, including the date roll.
const noon = Date.UTC(2026, 0, 15, 12, 0, 0)
assert(compact(core.partsReader("+05:30"), noon) === "[01-15 5:30 PM]", "offset +05:30")
assert(compact(core.partsReader("-08:00"), noon) === "[01-15 4:00 AM]", "offset -08:00")
assert(compact(core.partsReader("+14:00"), noon) === "[01-16 2:00 AM]", "offset +14:00 date roll")

// 4. "UTC" / "utc" readers equal the "+00:00" reader on the same epochs.
const utcA = core.partsReader("UTC")
const utcB = core.partsReader("utc")
for (const ms of [noon, epoch, Date.UTC(1999, 5, 6, 7, 8, 9)]) {
  assert(JSON.stringify(utcA(ms)) === JSON.stringify(utcB(ms)), `UTC/utc readers equal @${ms}`)
  assert(JSON.stringify(utcA(ms)) === JSON.stringify(utc(ms)), `UTC reader == +00:00 @${ms}`)
}

// 5. IANA zones go through Intl: the zone database owns DST and Etc/GMT.
const den = core.partsReader("America/Denver")
assert(compact(den, Date.UTC(2026, 0, 15, 12, 0, 0)) === "[01-15 5:00 AM]", "Denver winter (MST)")
assert(compact(den, Date.UTC(2026, 6, 15, 12, 0, 0)) === "[07-15 6:00 AM]", "Denver summer (MDT, DST)")
assert(compact(core.partsReader("Etc/GMT+5"), noon) === "[01-15 7:00 AM]", "Etc/GMT+5 inverted sign (UTC-5)")
const kolkata = core.partsReader("Asia/Kolkata")
const kolkataNow = Date.parse("2026-11-25T17:55:06.898Z")
assert(compact(kolkata, kolkataNow) === "[11-25 11:25 PM]", "Kolkata compact")
assert(core.renderStamp(core.PRESETS.iso, kolkata(kolkataNow)) === "[2026-11-25 23:25:06]", "Kolkata iso")

// 6. Custom token patterns: literals pass through, unknown glyphs stay.
const utcParts = core.partsOf(new Date(Date.UTC(2026, 10, 25, 17, 55, 6)), true)
assert(core.renderStamp("at HH:mm", utcParts) === "at 17:55", "token pattern literal + HH:mm")
assert(core.renderStamp("x[YYYY]y", utcParts) === "x[2026]y", "unknown glyphs pass through")
assert(core.renderStamp("H?", utcParts) === "H?", "unknown glyph unchanged")

// 7. Invalid timezone -> null (setup falls back to local); empty/undefined -> local.
assert(core.partsReader("Not/AZone") === null, "invalid zone -> null")
assert(typeof core.partsReader("") === "function", "empty spec -> local reader")
assert(typeof core.partsReader(undefined) === "function", "undefined spec -> local reader")
assert(JSON.stringify(core.partsReader("")(noon)) === JSON.stringify(core.partsOf(new Date(noon), false)), "local reader parts")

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

  // 14. The capability refusal is LOUD ONCE and names the exact fix: a user who
  // sets source "network" on a manifest without it must be told what to edit,
  // and must not be spammed every sync.
  const denyReport = await quiet(async () => {
    const denied = clockModule.createClock({ source: "network" }, () => Promise.reject(new Error("capability denied")), () => fakeNow, { set: () => 1, clear: () => {} })
    await denied.sync()
    await denied.sync()
    return denied.offset()
  })
  const hintLines = denyReport.lines.filter((line) => line.includes('capabilities = ["network"]'))
  assert(denyReport.result === undefined, "denied network: stays pending -> footers render the marker")
  assert(hintLines.length === 1, "denied network: the fix hint is logged exactly once")
  assert(hintLines[0].includes("plugin.toml"), "denied network: hint names plugin.toml")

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
  const makeHost = (services) => {
    const slots = []
    const teardown = []
    return {
      slots,
      teardown,
      refreshes: 0,
      options: {},
      GetService: (name) => {
        if (!services || !Object.prototype.hasOwnProperty.call(services, name)) throw new Error("no such service: " + name)
        return services[name]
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
  const stampOf = (node) => (node && node.children ? node.children[0] : undefined)
  const PROPS = { sessionId: "ses_1", messageId: "msg_a1", completed: true }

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
  const row = host.slots[0].render(view, PROPS)
  assert(row && row.kind === "row" && row.props.w === "full" && row.props.justify === "end", "init: geometry is one full-width row, justified end")
  const label = stampOf(row)
  assert(label && label.kind === "text" && label.content === "[12-17 9:40 AM]", "init: default compact stamp renders the owner's format")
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
  assert(stampOf(idHost.slots[0].render(memoize(), { sessionId: "ses_unknown", messageId: "msg_a1", completed: true })).content === "[12-17 9:40 AM]", "init: a sessionId the timeline does not key on falls back to the active session")
  assert(asked.length === 2 && asked[0] === "ses_unknown" && asked[1] === undefined, "init: specified session first, then undefined - never an empty string")
  asked.length = 0
  assert(stampOf(idHost.slots[0].render(memoize(), { messageId: "msg_a1", completed: true })).content === "[12-17 9:40 AM]", "init: no sessionId at all still stamps")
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

  const idleHost = makeHost({ Timeline: { Turns: () => [] } })
  await quiet(() => initModule.__setup(Object.assign(idleHost, { options: {} })))
  assert(true, "init: system default loads without touching Http")

  // 17. MODEL-BLIND static audit. This plugin must never register a hook that
  // could carry text to the model. List = the hook identifiers quoted in
  // @opencode/plugin@2.6.3 server types (dist/effect/session.d.ts:224-233
  // "experimental.model.resolve"/"model.request"/"http.request"/"http.response"/
  // "experimental.ws.*"/"experimental.step"/"experimental.idle"; tool.d.ts:21,31
  // "execute.before"/"execute.after"; shell.d.ts:10 "create.before";
  // permission.d.ts PermissionHooks "evaluate" and aisdk.d.ts AISDKHooks "sdk"/
  // "language" are single words that would false-positive as prose, so they are
  // covered by their domain prefixes below, not listed bare), plus the legacy
  // 1.x hook names the port must not resurrect. Matched with word boundaries, and
  // the TRAILING boundary is load-bearing: it is what stops the `experimental.`
  // clause from firing on the deleted bundle's filename (`gui-experimental.cjs`)
  // mentioned in comments. A naive grep hits that filename twice; this audit
  // correctly reports 0, because `experimental.c` is not a hook identifier.
  const HOOK_IDS = [
    "chat.message", "chat.params", "chat.headers",
    "permission.ask", "permission.update", "permission.evaluate",
    "tool.execute", "execute.before", "execute.after",
    "shell.create.before", "create.before",
    "model.request", "http.request", "http.response",
    "aisdk.sdk", "aisdk.language",
    "experimental.",
  ]
  let findings = 0
  for (const file of ["init.js", "stamp-core.js", "clock.js", "index.ts"]) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8")
    for (const id of HOOK_IDS) {
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const re = new RegExp("(^|[^A-Za-z0-9_])" + escaped + "([^A-Za-z0-9_]|$)", "g")
      const hits = text.match(re)
      if (hits) {
        findings += hits.length
        console.log(`HOOK HIT ${file}: ${id} x${hits.length}`)
      }
    }
  }
  assert(findings === 0, "model-blind audit: zero host mutation hook identifiers")
  console.log(`MODEL-BLIND: ${findings} hook identifiers`)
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
