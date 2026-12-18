// Window half: a small muted stamp under each assistant turn in the session
// timeline. Display-only by design - the plugin contributes one slot and reads;
// it registers no server hook, so the model can never receive these times.
//
// Contract 1.21 (OpenCode Desktop 1.1.1 / CLI 2.6.3). Every host call below is
// quoted from @opencode/plugin@2.6.3 gui-experimental/opencode.d.ts or from the
// first-party plugins at ref v2.6.3 (repo paths under packages/desktop/plugins/).
// CITATION CONVENTION (DOC-6): a bare `:NNNN` points at the DECLARATION line, not
// at the doc comment sitting above it. Prose quoted from a declaration's comment
// therefore sits one line earlier - View.Memo is :431 and the "unchanged frame"
// sentence is :430; Contribution.Refresh is :403 and its sentence is :402. The
// number follows the symbol we call; the sentence is quoted where it matters.
//   const plugin = require("@opencode/plugin")   // opencode.d.ts:11616 PluginLibrary
//   module.exports = plugin.defineWindow((ctx) => {...})  // :11620, house style:
//       packages/desktop/plugins/usage/init.js:17 (same line, same shape)
//   const ui = require("@opencode/ui")           // require decl :11798;
//       packages/desktop/plugins/debug/init.js:8 does exactly this (ui is required, not global)
//   ctx.options                                  // :11123 readonly options, @since 1.20
//   ctx.AddSlot({id, at, order, render})         // :11267 AddSlot(spec: SlotSpec): Contribution
//   ctx.GetService("Timeline").Changed           // :10943, window half only (:10935); since 0.2.3 a repaint signal only, not a data source
//   ctx.GetService("Server").Resource(path, ver) // ServerService :9856-9862: "A GET of `path`, cached until `version` changes. Safe in a render: synchronous, window redraws when the answer lands."
//   ctx.GetService("Sessions").Routed()          // SessionsService :9822-9823 "The session this window shows."; Session.id at :6046/:6048
//   ctx.GetService("System").UtcOffset(ms)       // SystemService :10255, :10269-10270
//       "The local time zone's offset from UTC in seconds, at that time." (also
//       api.md:407); the GetService overload's name string is `GetService(name:
//       "System")` at :11174. `.Now()` is :10267-10268, "The wall clock in
//       milliseconds since the Unix epoch."
//   ctx.GetService("I18n").Date(ms, "timeZone")  // I18nService :10813, :10826-10827
//       "The moment `ms` (milliseconds since the Unix epoch) in local time, in
//       `style`."; "timeZone" is a member of DateStyle (:259); GetService at :11210.
// The runtime has NO Intl: packages/cli-rs/crates/plugin/src/script/
// psychoscript.d.ts:326 (v2.6.3) "Psychoscript does not expose a global Intl", and
// Date's string form is host-timezone-free (:2420). Hence the two services above.
//   view.Memo(key, version, build)               // :431 "calls `build` again only when
//                                                    `version` changes ... Keep `key` unique"
//   ctx.Disposing.Connect(...)                   // :11286 readonly Disposing: Signal<[DisposeReason]>
// The slot itself: "session.message.footer ... Rendered beneath each assistant
// turn in the session timeline" (crates/opencode-plugin-spec/docs/api.md:1031),
// and the host mounts it only under assistant messages - turn_footer_info in
// session-view/src/timeline/tail.rs returns None unless the message is
// Message::Assistant, and uses the first assistant message id of the turn so
// `messageId` stays stable across steps. User prompts get no footer by host law.

const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const core = require("./stamp-core")
const network = require("./clock")
const turnEnd = require("./turn-end")

// SIZE (0.2.3): 716 lines after the gate's F1 fix - past the 450 target, under
// the 900 line where a split or a justification becomes mandatory; this
// paragraph is the justification. The
// growth is one seam deep - lazy Server/Sessions acquisition, the verdict cache,
// and the advanceWalk observer - and all three close over ctx and the once-per-
// cause log flags, so extracting them into a sibling would trade the number for
// indirection without moving a single testable line (the testable half, the rule,
// already lives pure in turn-end.js, imports NOTHING, and is 305 lines). Split
// this file when it next grows, at exactly those three seams.
// Ascending order among contributions on this slot. No first-party plugin uses
// it: the only ctx.AddSlot in the shipped plugins is
// packages/desktop/plugins/debug/init.js:281 (`at: "window.bottom"`, :283), and
// packages/desktop/plugins/usage/init.js has none at all. Any positive number
// therefore leaves room on both sides.
const SLOT_ORDER = 100

// The attribution prefix, owner's wording. A fixed literal, deliberately NOT an
// option: a configurable label buys a second surface (docs, validation, locale) that
// nobody asked for, and one string is what the misreading needs.
// Why "end" is TRUE (0.2.3, owner reversal of the 0.2.2 hedge): the printed number
// is the turn's computed END, read from message rows through the host's own Server
// service. Server.Resource(path, 0) is "A GET of `path`, cached until `version`
// changes. Safe in a render: synchronous, window redraws when the answer lands."
// (opencode.d.ts:9856-9862). The rule (turn-end.js): from the anchor - the turn's
// FIRST assistant message, which the host keys the footer to (:35-40 above) - walk
// forward in time and take the maximum finite assistant time.completed, stopping
// before the next user row; idle rows do NOT stop the walk, because the 2.6.3
// openapi turn semantics ("A turn runs from the first prompt after the session was
// last idle until its next idle marker") allow many idle rows inside one turn - a
// live session showed 14. The 0.2.2 comment here called "start" the best-supported
// reading; on the owner's fixture that anchor sat 1971.6 s before the turn's last
// assistant completion (CHANGELOG 0.2.2), so the hedge was reversed, not refined.
// No capability is required or declared: the Capability enum (opencode.d.ts:316) is
// 12 members and none gates a read - api.md at dbcbf8dc scopes `server-write`
// verbatim to "`Server.RequestAsync` non-GET/HEAD, `Server.PairAsync`,
// `Server.RpcAsync`, `Composer.SendAttachment`" - so plugin.toml gains nothing.
const LABEL = "assistant turn end: "

module.exports = plugin.defineWindow((ctx) => {
  // Options are read ONCE, here, at setup. A change to this plugin's `options` in
  // opencode.json does reach the app's own server promptly, but the WINDOW half
  // re-reads them only when the host re-creates the half - Settings > Extensions >
  // Plugins > Reload, or an app restart. Measured on 1.1.1 (2026-12-17): the server
  // held the new value while this half kept rendering with the old reader. So an
  // option edit needs a Reload to take effect; nothing here is reactive.
  const options = ctx.options || {}

  const rawFormat = typeof options.format === "string" ? options.format.trim() : ""
  const pattern = Object.prototype.hasOwnProperty.call(core.PRESETS, rawFormat)
    ? core.PRESETS[rawFormat]
    : rawFormat || core.PRESETS.compact
  // The timezone option as the user wrote it. init ALWAYS hands the core a string,
  // so every zone verdict comes from resolveZone: an unsupported name or a missing
  // host offset becomes the loud marker, never a quiet re-render in another zone.
  // An explicit "" is a config mistake and is treated as unsupported, not "local".
  // The timezone option as the user wrote it. An ABSENT option means "local";
  // anything the user actually wrote is handed to resolveZone verbatim - including
  // a number or a typo like "PST" - so it refuses loudly instead of being quietly
  // reinterpreted as some other zone. init never passes undefined.
  const timezone = options.timezone === undefined ? "local" : options.timezone

  // The host's zone, queried per instant. `UtcOffset(ms)` is "The local time zone's
  // offset from UTC in seconds, at that time" (opencode.d.ts:10269-10270;
  // api.md:407) - per-instant is what lands a historical stamp on the correct DST
  // side. Acquired ONCE at setup; the core receives it as data and never touches a
  // service. If it is missing or answers non-finitely, resolveZone says "no-host"
  // and settled footers render the marker. There is deliberately no script-side
  // fallback: the script-side fallback was the bug (a UTC-8 user got UTC).
  let System = null
  try {
    System = ctx.GetService("System")
  } catch (error) {
    console.error("[timeline-timestamps] System service unavailable:", error)
  }
  const zoneAt = (instantMs) => (System && System.UtcOffset ? System.UtcOffset(instantMs) : undefined)

  // SELF-CHECK, once, so this bug class cannot hide again. One line, three fields:
  // what the RUNTIME claims its zone is, what we derived from the host, and how the
  // host renders its own zone.
  //   - `Date.prototype.getTimezoneOffset()` is declared in the sandbox - "Gets the
  //     difference in minutes between Universal Coordinated Time (UTC) and the time
  //     on the local computer." (psychoscript.d.ts:2469) - and unlike toString it
  //     carries no "Psychoscript difference" caveat, which is what made it look
  //     trustworthy. The sandbox has no host zone to report (:326, :2420), so when it
  //     answers 0 while the host answers something else, that is today's bug
  //     signature; the warn says so plainly.
  //   - `I18n.Date(ms, style)` is "The moment `ms` … in local time, in `style`"
  //     (opencode.d.ts:10826-10827), "timeZone" is a DateStyle member (:259), and the
  //     renderer emits `GMT-7`-style offsets (opencode-i18n/src/date.rs:226) - the
  //     same path behind the app's own "Today, 10:05 AM" row.
  // DIAGNOSTIC ONLY, deliberately: the render path stays System.UtcOffset + UTC
  // getters, and the disagreement gate stays between the derived offset and I18n.
  // getTimezoneOffset is never consulted for a stamp; it is a witness, not an input.
  let zoneTrusted = true
  const nowMs = () => (System && System.Now ? System.Now() : Date.now())
  const sandboxClaim = () => {
    try {
      const probe = new Date(nowMs())
      return typeof probe.getTimezoneOffset === "function" ? probe.getTimezoneOffset() : null
    } catch (error) {
      return null
    }
  }
  // The sandbox answering 0 here is its DOCUMENTED normal state (no Intl, a
  // TZ-neutral Date - psychoscript.d.ts:326 and :2420), so this is info, not a warn:
  // a healthy non-UTC install would otherwise raise a warning on every launch, and a
  // delta whose own rule is "a resolved zone emits no error or warn" must not break
  // that rule. The fact stays on the log because it is exactly how a future user
  // diagnoses this class - worded as a fact, not an alarm.
  const noteSandboxClaimsUtc = (claim, derived) => {
    if (claim === 0 && derived !== 0) {
      console.info(
        "[timeline-timestamps] sandbox reports UTC (getTimezoneOffset 0); using the host's System.UtcOffset value (" +
          core.offsetToText(derived) + ") for stamps",
      )
    }
  }
  try {
    const I18n = ctx.GetService("I18n")
    const derived = zoneAt(nowMs())
    const claim = sandboxClaim()
    if (typeof derived !== "number" || !Number.isFinite(derived)) {
      console.info("[timeline-timestamps] runtime TZ claim: " + claim + " | derived local offset: unavailable from the host")
    } else {
      const check = core.checkZoneAgreement(derived, I18n && I18n.Date ? I18n.Date(nowMs(), "timeZone") : "")
      if (check.parsed && check.ok === false) {
        zoneTrusted = false
        console.error(
          "[timeline-timestamps] zone disagreement - runtime TZ claim: " + claim + " | derived local offset: " +
            check.derived.text + " | host I18n: " + check.host + "; stamps show " + core.MISSING + " until this is resolved",
        )
      } else if (check.parsed) {
        console.info("[timeline-timestamps] runtime TZ claim: " + claim + " | derived local offset: " + check.derived.text + " | host I18n: " + check.host)
        noteSandboxClaimsUtc(claim, derived)
      } else {
        // The host string was unreadable, so the check has no verdict - it must not
        // veto stamps it cannot judge. The offset itself still came from the host.
        console.info("[timeline-timestamps] runtime TZ claim: " + claim + " | derived local offset: " + check.derived.text + " | host I18n: unreadable, agreement check skipped")
        noteSandboxClaimsUtc(claim, derived)
      }
    }
  } catch (error) {
    // No I18n is not a reason to refuse stamps - the offset came from System.
    // Degrade the check to logging the derived offset, and say that out loud.
    const degraded = zoneAt(nowMs())
    const claim = sandboxClaim()
    console.info(
      "[timeline-timestamps] runtime TZ claim: " + claim + " | derived local offset: " + core.offsetToText(degraded) +
        " | host I18n: unavailable, agreement check skipped (" + String((error && error.message) || error) + ")",
    )
    if (typeof degraded === "number") noteSandboxClaimsUtc(claim, degraded)
  }

  // Timeline is no longer a DATA source since 0.2.3 - the end comes from the
  // Server read below - but its Changed signal stays the belt-and-braces repaint
  // (see the F1 note at the subscription). A missing Timeline therefore costs
  // repaints, not stamps; the acquisition failure is still logged once, at
  // setup, never per render.
  let Timeline = null
  try {
    Timeline = ctx.GetService("Timeline")
  } catch (error) {
    console.error("[timeline-timestamps] Timeline service unavailable:", error)
  }
  // F4 (gate): Http is acquired lazily, inside the request the network clock is
  // the only caller of. A default `source: "system"` install therefore never
  // touches this path and can never read an error about a service it never asked
  // for. A failed acquisition is logged once, not per retry.
  let Http = null
  let httpFailed = false
  const request = (url) => {
    if (!Http) {
      try {
        Http = ctx.GetService("Http")
      } catch (error) {
        if (!httpFailed) {
          httpFailed = true
          console.error("[timeline-timestamps] Http service unavailable:", error)
        }
        return Promise.reject(new Error("Http service unavailable"))
      }
    }
    // HttpRequest.timeout is seconds (opencode.d.ts:6318-6319); the response
    // carries `text` as a string. FetchAsync refuses when the `network`
    // capability is not declared, and clock.js logs that refusal on the failure
    // transition with the exact manifest fix.
    return Http && Http.FetchAsync
      ? Http.FetchAsync({ url, timeout: 5 })
      : Promise.reject(new Error("Http service unavailable"))
  }
  // F4 (gate) law governs the 0.2.3 services too: Server and Sessions are
  // acquired lazily, inside the paths that need them, and each failure is
  // logged ONCE, never per render - a default install must never see a service
  // message it did not ask for (the reason the Http block above exists).
  let Server = null
  let serverFailed = false
  const acquireServer = () => {
    if (!Server) {
      try {
        Server = ctx.GetService("Server")
      } catch (error) {
        if (!serverFailed) {
          serverFailed = true
          console.error("[timeline-timestamps] Server service unavailable; turn-end stamps render blank:", error)
        }
        return null
      }
    }
    if (!Server || typeof Server.Resource !== "function") {
      if (!serverFailed) {
        serverFailed = true
        console.error("[timeline-timestamps] Server service has no Resource; turn-end stamps render blank")
      }
      return null
    }
    return Server
  }
  const endResource = (path) => {
    const service = acquireServer()
    return service ? service.Resource(path, 0) : null
  }
  // Path building must not depend on an unproven global (gate F1): where the
  // host offers Server.EncodeUri - "Percent-encodes text for a path or query"
  // (opencode.d.ts:9865-9866) - it is the documented primitive and runs; when
  // it is absent, THROWS, or answers a non-string, turn-end.js's pure,
  // zero-global percentEncode takes over. acquireServer() is reached only from
  // settled-footer renders, so F4's law stands: an install that never settles
  // a footer never acquires Server at all. Neither branch may throw - and the
  // two CALL SITES (entry path, next-page path) are additionally wrapped, so
  // even a pathological failure cannot let an exception escape render and
  // permanently kill that message's footer (README:129).
  let encodeLogged = false
  const pathEncode = (text) => {
    try {
      const service = acquireServer()
      if (service && typeof service.EncodeUri === "function") {
        const encoded = service.EncodeUri(String(text))
        if (typeof encoded === "string") return encoded
      }
    } catch (error) {
      if (!encodeLogged) {
        encodeLogged = true
        console.error("[timeline-timestamps] Server.EncodeUri threw; using the plugin's own zero-global encoder:", error)
      }
    }
    return turnEnd.percentEncode(text)
  }
  // Server.IsLive() is "The window works with a live server rather than an
  // offline fixture" (opencode.d.ts:9875) - DIAGNOSTIC ONLY, never a gate: no
  // read is ever suppressed for it. A blank footer has no on-screen signal
  // (console.* is the only channel, README:137), so when an end-read fails on
  // a window that is not attached to a live server, the cause line says so.
  const liveNote = () => {
    try {
      if (Server && typeof Server.IsLive === "function" && !Server.IsLive()) {
        return " (the window is not attached to a live server)"
      }
    } catch (error) {
      // the witness itself failed; nothing to append
    }
    return ""
  }
  // SlotProps.sessionId is OPTIONAL (opencode.d.ts:7810-7901) and no census has
  // ever proved the host populates it for this slot (README LIMITATIONS), so
  // the fallback is the documented accessor: Sessions.Routed() - "The session
  // this window shows" (:9822-9823) - whose Session.id is the session id
  // (interface Session :6046, id :6048). There is no other fallback; if neither
  // answers, the footer renders nothing and names the cause once.
  let Sessions = null
  let sessionsFailed = false
  const routedSessionId = () => {
    if (!Sessions) {
      try {
        Sessions = ctx.GetService("Sessions")
      } catch (error) {
        if (!sessionsFailed) {
          sessionsFailed = true
          console.error("[timeline-timestamps] Sessions service unavailable; no routed session to fall back to:", error)
        }
        return ""
      }
    }
    try {
      const routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : null
      return routed && typeof routed.id === "string" ? routed.id : ""
    } catch (error) {
      return ""
    }
  }

  let footer = null
  const clock = network.createClock(options, request, nowMs, undefined, () => {
    // The offset moved. The host memoizes settled footers, so the only way a
    // stamp there can change is to be asked again: Contribution.Refresh()
    // "Asks the host to call the contribution's `show`, `list` or `render`
    // again" (opencode.d.ts:403).
    if (footer) footer.Refresh()
  })
  clock.start()

  // Per-(session, anchor) turn-end verdicts in a plain object plus an
  // insertion-order key array - no Map, whose Psychoscript builtin is unproven
  // from any file on this box. A COMPLETED entry stores ONLY the verdict, never
  // the rows; an in-flight walk holds rows and is bounded by turn-end.js's
  // MAX_ROWS.
  const MAX_CACHE_ENTRIES = 512
  // 512, and the reason: the host itself wipes its footer-surface cache above
  // 256 entries (README:129), so a long session must not grow the window
  // process's heap one turn at a time. Eviction costs at most a replay: every
  // page is host-cached at version 0, so a re-walk of an evicted turn reads no
  // network twice.
  const verdicts = {}
  const verdictKeys = []
  // Once per cause, per half (clock.js:84-88 law): a blank footer must be
  // triageable, and console.* is this plugin's only channel - measured 0 hits
  // in every structured log (README:137). The causes: no session id, Server
  // unavailable (in endResource), the host's own Resource error string, a
  // throwing Resource, an unreadable payload, a capped walk.
  let noSessionLogged = false
  let noMessageLogged = false
  let endErrorLogged = false
  let threwLogged = false
  let payloadLogged = false
  let capLogged = false
  let progressLogged = false
  let pathErrLogged = false

  const cacheVerdict = (key, entry) => {
    if (!Object.prototype.hasOwnProperty.call(verdicts, key)) verdictKeys.push(key)
    verdicts[key] = entry
    while (verdictKeys.length > MAX_CACHE_ENTRIES) {
      delete verdicts[verdictKeys.shift()]
    }
    return entry
  }

  const finishWalk = (entry, verdict) => {
    entry.walk = null // completed entries carry the verdict ONLY - never rows
    entry.done = true
    entry.kind = verdict.kind
    entry.reason = verdict.reason
    entry.ms = verdict.ms
    return entry
  }

  const finiteNumber = (value) => {
    const n = Number(value)
    return Number.isFinite(n) ? n : undefined
  }

  // Observe the walk's current page once and decide what THIS render does. At
  // most one new read per render: Resource(path, 0) is "synchronous, window
  // redraws when the answer lands" (:9856-9862), so a loading page just returns
  // and the host's own redraw drives the next observation. Every host call here
  // is guarded in the file's existing per-call style - render must never throw
  // (README:129: a throwing render kills that message's footer until reload).
  const advanceWalk = (entry) => {
    let resource = null
    try {
      resource = endResource(entry.path)
    } catch (error) {
      if (!threwLogged) {
        threwLogged = true
        console.error("[timeline-timestamps] turn-end read threw; footers render blank until it works" + liveNote() + ":", error)
      }
      return finishWalk(entry, { kind: "unknown", reason: "resource-error" })
    }
    if (!resource) return finishWalk(entry, { kind: "unknown", reason: "no-server" })
    const generation = finiteNumber(resource.generation)
    if (generation !== undefined) entry.generation = generation
    if (resource.status === "loading") return entry
    if (resource.status !== "ready") {
      if (!endErrorLogged) {
        endErrorLogged = true
        // The host's own Resource.error string goes in VERBATIM - paraphrasing
        // loses the cause. And no capability fix is suggested on purpose: a GET
        // is not capability-gated in 1.21 (Capability :316 has no read member;
        // api.md@dbcbf8dc scopes server-write to non-GET calls), so telling a
        // user to add `network` would be a wrong hint, which is worse than none.
        console.error(
          "[timeline-timestamps] turn-end read reported status " + String(resource.status) + ": " + String(resource.error) +
            "; footers render blank" + liveNote() +
            " (a GET is not capability-gated in contract 1.21 - Capability enum :316, server-write scoped to non-GET - so this is not a missing-capability problem)",
        )
      }
      return finishWalk(entry, { kind: "unknown", reason: "resource-error" })
    }
    let payload = null
    let cursor
    try {
      const json = resource.json
      if (json && Array.isArray(json.data)) payload = json
      cursor = json && json.cursor ? json.cursor.next : undefined
    } catch (error) {
      payload = null
    }
    if (!payload) {
      if (!payloadLogged) {
        payloadLogged = true
        console.error("[timeline-timestamps] turn-end read returned no data array; footers render blank" + liveNote())
      }
      return finishWalk(entry, { kind: "unknown", reason: "bad-payload" })
    }
    const grew = entry.walk.addPage(entry.token, payload)
    const rows = entry.walk.rows()
    if (entry.walk.overLimit()) {
      if (!capLogged) {
        capLogged = true
        console.error(
          "[timeline-timestamps] turn-end walk capped (" + entry.walk.pages() + " pages / " + rows.length +
            " rows; limits " + turnEnd.MAX_PAGES + " pages, " + turnEnd.MAX_ROWS + " rows); this footer renders blank rather than a partial number",
        )
      }
      return finishWalk(entry, { kind: "unknown", reason: "capped" })
    }
    const verdict = turnEnd.turnEndFrom(rows, entry.anchorId)
    // Once the anchor is seen the verdict is FINAL: page 1 is the newest
    // (order=desc) and the walk only ever examines rows NEWER than the anchor,
    // which are therefore all already held; older pages cannot contain a row it
    // would examine, because the anchor is the turn's FIRST assistant message.
    if (verdict.kind !== "unknown" || verdict.reason !== "anchor-not-in-rows") return finishWalk(entry, verdict)
    // The anchor is beyond the newest edge - keep paging ONLY while the wire
    // is making progress. Census 2026-12-18 (scratch/fixture-023c, 30 real
    // pages): cursor.next was NON-NULL on every page, so the loop's stop
    // conditions are progress-based, never cursor-absence-based: a page that
    // contributed no new row ids, or a cursor pointing at a page already
    // stored, ends the walk with unknown/no-progress rather than requesting
    // once per redraw forever.
    if (grew === 0) {
      if (!progressLogged) {
        progressLogged = true
        console.error("[timeline-timestamps] turn-end walk made no progress (a page delivered no new rows); this footer renders blank rather than re-reading the same page forever")
      }
      return finishWalk(entry, { kind: "unknown", reason: "no-progress" })
    }
    if (typeof cursor !== "string" || cursor === "") return finishWalk(entry, verdict) // cursorless answer: no further page exists to ask
    if (entry.walk.sawToken(cursor)) {
      if (!progressLogged) {
        progressLogged = true
        console.error("[timeline-timestamps] turn-end walk made no progress (the cursor repeated a page already read); this footer renders blank rather than looping")
      }
      return finishWalk(entry, { kind: "unknown", reason: "no-progress" })
    }
    entry.token = cursor
    try {
      entry.path = turnEnd.nextPagePath(entry.sid, cursor, pathEncode)
    } catch (error) {
      if (!pathErrLogged) {
        pathErrLogged = true
        console.error("[timeline-timestamps] turn-end path building threw; turn-end stamps render blank:", error)
      }
      return finishWalk(entry, { kind: "unknown", reason: "path-error" })
    }
    return entry
  }

  // The reader is UTC-only by construction: decideStamp has already shifted the
  // instant into the resolved zone, so a zone-independent read is exactly right.
  const utcRead = (ms) => core.utcParts(new Date(ms))
  let zoneLogged = false

  const render = (view, props) => {
    // The 0.2.3 decision order. Under the word "end" we print a number we READ,
    // or nothing: the marker stays reserved for the clock/zone failures that
    // already use it, and every cannot-read-the-end path renders nothing.
    // 1. Streaming: draw nothing (0.2.2's live branch already drew nothing, and
    //    a streaming turn has no completed times to read anyway).
    if (props.completed !== true) return view.Memo("stamp", "live", () => null)
    // 2. No anchor, no turn to locate. A slot spec that mounts footers without
    // a messageId is a host contract break, and a silently-blank timeline is
    // not triageable - so the cause speaks once per half, like the others.
    if (typeof props.messageId !== "string" || !props.messageId) {
      if (!noMessageLogged) {
        noMessageLogged = true
        console.error("[timeline-timestamps] turn footer rendered without a messageId to anchor the turn; footers render blank (the console line is the only signal - see README failure modes)")
      }
      return view.Memo("stamp", "no-message", () => null)
    }
    // 3. Session id: the slot prop when present, else the routed session; both
    //    are optional (SlotProps :7810-7901, Routed :9822-9823) and their joint
    //    absence renders nothing, naming the cause ONCE.
    let sid = typeof props.sessionId === "string" ? props.sessionId : ""
    if (!sid) sid = routedSessionId()
    if (!sid) {
      if (!noSessionLogged) {
        noSessionLogged = true
        console.error("[timeline-timestamps] no sessionId in slot props and no routed session; turn-end stamps render blank (the console line is the only signal - see README failure modes)")
      }
      return view.Memo("stamp", "no-session", () => null)
    }
    // 4. Verdict cache: one walk per (session, anchor), at most one new read
    //    per render; the host "redraws when the answer lands" (:9856-9862), so
    //    a loading page simply renders nothing until that redraw.
    const key = sid + "|" + props.messageId
    let entry = Object.prototype.hasOwnProperty.call(verdicts, key) ? verdicts[key] : null
    let firstPath = ""
    if (!entry) {
      try {
        firstPath = turnEnd.firstPagePath(sid, pathEncode)
      } catch (error) {
        // Defensive beyond pathEncode's own totality: a path-build throw must
        // degrade this footer, never escape render (README:129).
        if (!pathErrLogged) {
          pathErrLogged = true
          console.error("[timeline-timestamps] turn-end path building threw; turn-end stamps render blank:", error)
        }
        firstPath = ""
      }
      if (firstPath === "") {
        entry = cacheVerdict(key, finishWalk(
          { done: false, walk: null, sid, anchorId: props.messageId, token: "first", path: "", generation: 0 },
          { kind: "unknown", reason: "path-error" },
        ))
      } else {
        entry = cacheVerdict(key, {
          done: false,
          walk: turnEnd.createWalk(),
          sid,
          anchorId: props.messageId,
          token: "first",
          // The version argument passed to Server.Resource is the constant 0 (see
          // endResource): the rows of a settled turn do not change, so "cached
          // until `version` changes" is exactly the per-turn-once read we want.
          path: firstPath,
          generation: 0,
        })
      }
    }
    if (!entry.done) entry = advanceWalk(entry)
    if (!entry.done) return view.Memo("stamp", "pending", () => null)
    // 5. An unreadable end renders NOTHING, never the marker. Reasons:
    //    anchor-not-in-rows, no-completed, capped, no-progress, resource-error,
    //    no-server, bad-payload - each blank footer stays triageable through
    //    the once-per-cause console lines above.
    if (entry.kind !== "end") return view.Memo("stamp", "unknown|" + String(entry.reason), () => null)
    // 6. The end is in hand: the existing memo/format/marker path decides the
    //    rest exactly as 0.2.2 did - a pending clock or an unresolved zone
    //    still draws the loud marker, because there the number is real and the
    //    READING is what failed.
    const decided = zoneTrusted
      ? core.decideStamp({
          turnMs: entry.ms, // the turn's true END - rule in turn-end.js
          completed: true,
          offset: clock.offset(), // network calibration - applied FIRST
          timezone, // init always supplies it: every zone verdict comes from resolveZone
          zoneAt, // host UtcOffset at the stamped instant -> DST-correct historical stamps
        })
      : { kind: "unavailable", ms: 0, version: "zone-disagreement" }
    // A zone that CANNOT be resolved is announced once, not per footer per render.
    // Note the guard is on the failure kind, not on `decided.zone` being present:
    // a successful stamp also carries its resolved zone, and logging that would
    // print "timezone not supported" on a perfectly healthy install.
    if (decided.kind === "unavailable" && decided.zone && decided.zone.kind !== "zone" && !zoneLogged) {
      zoneLogged = true
      console.error(core.zoneErrorText(decided.zone))
    }
    // One memo, one key. The version carries the end branch, the Resource
    // generation ("Changes with every new answer: put it in a memo's version",
    // opencode.d.ts:6187-6200) so a page landing rebuilds the memo, and the
    // existing decided.version - turn instant, clock offset, zone offset - so a
    // fresh calibration or a DST crossing can each rebuild it on its own.
    return view.Memo("stamp", "end|" + entry.generation + "|" + decided.kind + "|" + decided.version, () => {
      if (decided.kind === "blank") return null
      const text = decided.kind === "stamp" ? core.formatWith(pattern, utcRead, decided.ms) : undefined
      const missing = text === undefined
      // A BARE ui.text: no row wrapper, no w, no justify, no margins, no spacer.
      // The host puts our node in col().key("plugin-message-footer").w_full()
      // (tail.rs:132-135), whose cross-axis default is start, so this lands flush
      // left on its own line, directly under the turn's own meta row - "Model ·
      // 1s · tok/s", settled.rs:107 row().key("meta"). Placement therefore comes
      // from the host's layout, not from anything we emit.
      // True INLINE placement beside that meta text is not reachable from a
      // contribution: our node is a SIBLING of the lane, appended by wrap_tail
      // (tail.rs:132-135), and the lane's height is decided before plugin content
      // exists (lane_h at tail.rs:348, applied at :351). So own-line-under-meta is
      // the honest best, and the host's own mt(4.0)/gap(4.0) on that column is the
      // "belongs to the block above" rhythm (timeline gaps S=16/M=20/L=32,
      // rhythm.rs:30-35) keep the next prompt clearly separated.
      // 0.2.1 wrapped this in ui.row({w:"full", justify:"end"}) - correct for the
      // 0.1.x plugin's USER rows, wrong for an assistant-turn stamp: right-aligned
      // above a right-aligned user bubble it read as attached to the reader's own
      // message. Do not reintroduce a justify here; the suite sweeps for it.
      // Lengths are logical points scaled by the host (UiSize, opencode.d.ts:354-
      // 355; api.md:1862), so we emit no padding at all - nothing drifts at 100%
      // or 150% display scale, and alignment is never bought with compensation.
      // The label is the attribution fix. An unlabeled time on the line above a
      // right-aligned user bubble is read as the reader's own message - the owner's
      // words: "which makes them appear to be tied to my bubble rather than the turn
      // above." One fixed literal prefix, NOT an option: a configurable label is a
      // second surface to document, validate and get wrong.
      // SEMANTIC HONESTY (0.2.3 reversal, owner's call): the 0.2.2 text here
      // called "start" the best-supported reading and refused the message fetch;
      // on the owner's own fixture that hedge sat 1971.6 s from the truth
      // (CHANGELOG 0.2.2: anchor created 01:53:57.883Z vs last assistant
      // completed 02:26:49.495Z). The fetch is now made - one host-cached page
      // per settled turn - and the number is the computed END: the max assistant
      // time.completed from the anchor to the next user row (rule in
      // turn-end.js). Under this label a number prints ONLY when it was read: an
      // unreadable end renders nothing, and the marker below stays reserved for
      // the clock/zone failures that already use it.
      // Failure paths are deliberately NOT labelled: [time unavailable] and the
      // unsupported-zone marker are already self-describing and loud, and
      // "assistant turn end: [time unavailable]" would attribute a time to a
      // turn whose clock or zone we could not read.
      // noWrap + truncate (UiTextProps:1419-1420, "Ends with an ellipsis when it does
      // not fit"; api.md:2214): the label is longer than the timestamp, so at narrow
      // widths the stamp clips instead of wrapping to a second line. Deliberate: we
      // emit no width, maxW or padding, and cannot disturb the host meta row anyway -
      // our node lives in col().key("plugin-message-footer"), a SIBLING of the lane
      // holding that row, whose height is computed before plugin content exists
      // (tail.rs:132-135, lane_h :348 applied :351).
      // "text-weaker // Tertiary text: hints, placeholders and timestamps." and
      // "status-warning // Needs attention." - verbatim SemanticToken entries
      // (opencode.d.ts:23 and :42). A literal hex would not follow the theme.
      return ui.text(missing ? core.MISSING : LABEL + text, {
        color: missing ? "status-warning" : "text-weaker",
        size: 11,
        mono: true,
        tabular: true,
        noWrap: true,
        truncate: true,
      })
    })
  }

  footer = ctx.AddSlot({ id: "assistant-timestamp", at: "session.message.footer", order: SLOT_ORDER, render })

  // F1 (gate): a settled footer is memoized, so a turn whose timestamp the
  // timeline learned AFTER the turn settled kept [time unavailable] forever -
  // nothing called `render` again, and a memo version can only rebuild a render
  // that happens. The fix is the host's own signal: Timeline.Changed "Fires when
  // the active session's turn list changes" (opencode.d.ts:10943-10944), and
  // Contribution.Refresh() "Asks the host to call the contribution's `show`,
  // `list` or `render` again" (:403). Once render runs again, the memo version
  // already carries the timestamp, so the rebuild is automatic.
  // `Signal.Connect(callback): Connection` (interface Signal :367, :369) returns
  // a handle, so we keep it and call Connection.Disconnect() (:391, :395) in the
  // teardown. The host does end connections with the half - "Every event source is
  // a signal with `.Connect`, `.Once`, and `.Wait`. Connections end with the half."
  // (opencode.ai/docs/build/plugins/gui; api.md:114 withdraws Add* handles the same
  // way) - so the explicit Disconnect is determinism, not rescue: it closes the
  // window where a refresh could arrive at an already-withdrawn slot.
  // COST, accepted, stated honestly: Refresh() forces `render` for every footer of
  // this slot on every Timeline.Changed fire, and render is not free - since 0.2.3
  // it consults the verdict cache, and only a turn whose walk is still PENDING
  // touches the host: one Server.Resource call, host-cached at version 0 and
  // synchronous (:9856-9862). Settled verdicts make no host call at all. What the
  // memo skips is the `build`, not the render; the promise at :430
  // is exactly "An unchanged frame costs no script call", and the frame is what the
  // build returns. So this is bounded and loop-free - render is a pure read, it
  // never mutates the turn list, so a refresh cannot schedule another refresh - but
  // it is NOT zero work. Accepted because timeline changes are turn-granular (a turn
  // starting or settling), not frame-granular. No timer, no polling.
  const timelineChanged =
    Timeline && Timeline.Changed
      ? Timeline.Changed.Connect(() => {
          if (footer) footer.Refresh()
        })
      : null

  // A pending timer outliving the half would resync a dead clock, and a live
  // signal connection would refresh a withdrawn slot; both go in the same breath.
  ctx.Disposing.Connect(() => {
    clock.stop()
    if (timelineChanged) timelineChanged.Disconnect()
  })
})
