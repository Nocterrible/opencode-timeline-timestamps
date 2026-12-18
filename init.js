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
//   ctx.GetService("Timeline").Turns(sessionId?) // :10938, window half only (:10935)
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

// Ascending order among contributions on this slot. No first-party plugin uses
// it: the only ctx.AddSlot in the shipped plugins is
// packages/desktop/plugins/debug/init.js:281 (`at: "window.bottom"`, :283), and
// packages/desktop/plugins/usage/init.js has none at all. Any positive number
// therefore leaves room on both sides.
const SLOT_ORDER = 100

// The attribution prefix, owner's wording. A fixed literal, deliberately NOT an
// option: a configurable label buys a second surface (docs, validation, locale) that
// nobody asked for, and one string is what the misreading needs.
// Why "start": our footer is keyed to the turn's FIRST assistant message (the host
// uses that id so it stays stable across steps), so the datum is that anchor's
// instant. Upstream documents no semantics for it - "Epoch timestamp in
// milliseconds, or 0 when unknown" (opencode.d.ts:9053, field :9056) with `completed`
// as a separate field (:9066) - and there is no turn-level HTTP surface to check
// against (host openapi.json: 175 paths, zero turn/timeline entries). A literally
// true "end" would need a per-session message fetch; this plugin deliberately does
// not do that for one word. "start" is the best-supported reading, NOT a proven
// measurement - README LIMITATIONS carries the honest status and the pending check.
const LABEL = "assistant turn start: "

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

  // A service this half cannot live without is logged once, at setup, never per
  // render. Without Timeline nothing is resolvable, so every settled footer
  // shows the loud marker - a visible absence, not a plausible guess.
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

  let footer = null
  const clock = network.createClock(options, request, nowMs, undefined, () => {
    // The offset moved. The host memoizes settled footers, so the only way a
    // stamp there can change is to be asked again: Contribution.Refresh()
    // "Asks the host to call the contribution's `show`, `list` or `render`
    // again" (opencode.d.ts:403).
    if (footer) footer.Refresh()
  })
  clock.start()

  // Turns' own contract is "the active or specified session"
  // (opencode.d.ts:10937). `sessionId` is documented on this slot but the
  // artifact census could not prove the host populates it, so a specified-session
  // list that does not carry the message is retried against the active session -
  // a footer only ever mounts inside that timeline. Never pass "": pass the id or
  // undefined.
  const scan = (turns, messageId) => {
    for (const turn of turns) {
      if (turn && turn.messageId === messageId) return Number(turn.timestamp) || 0
    }
    return undefined
  }

  let turnFailed = false
  const turnMs = (sessionId, messageId) => {
    if (!Timeline || typeof messageId !== "string" || !messageId) return 0
    try {
      const wanted = sessionId || undefined
      const found = scan(Timeline.Turns(wanted) || [], messageId)
      if (found !== undefined) return found
      if (wanted === undefined) return 0
      const active = scan(Timeline.Turns(undefined) || [], messageId)
      return active === undefined ? 0 : active
    } catch (error) {
      // Once, not per render: a host that cannot answer will not answer twice.
      if (!turnFailed) {
        turnFailed = true
        console.error("[timeline-timestamps] Timeline.Turns failed; stamps show " + core.MISSING + ":", error)
      }
      return 0
    }
  }

  // The reader is UTC-only by construction: decideStamp has already shifted the
  // instant into the resolved zone, so a zone-independent read is exactly right.
  const utcRead = (ms) => core.utcParts(new Date(ms))
  let zoneLogged = false

  const render = (view, props) => {
    const decided = zoneTrusted
      ? core.decideStamp({
          turnMs: turnMs(props.sessionId, props.messageId),
          completed: props.completed,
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
    // One memo, one key, version = the whole reason the text is what it is: the
    // turn instant, the clock offset AND the zone offset, so a late timestamp, a
    // fresh calibration or a DST crossing can each replace the marker on its own.
    return view.Memo("stamp", decided.kind + "|" + decided.version, () => {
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
      // SEMANTIC HONESTY: "start" is the best-supported reading of this value, not a
      // measurement-proven fact. The datum is the turn's FIRST ASSISTANT MESSAGE
      // instant (the footer is keyed to that id so it stays stable across steps);
      // upstream documents the field only as "Epoch timestamp in milliseconds, or 0
      // when unknown" (opencode.d.ts:9053) with `completed` kept separately (:9066),
      // and no turn-level HTTP surface exists to check against. Do NOT write in docs
      // that we measured this to be the turn's start, and do not "fix" the label by
      // adding a per-session message fetch - that cost was refused on purpose. The
      // honest status and the pending live check live in README LIMITATIONS.
      // Failure paths are deliberately NOT labelled: [time unavailable] and the
      // unsupported-zone marker are already self-describing and loud, and
      // "assistant turn start: [time unavailable]" would attribute a time to a turn that
      // produced none.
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
  // this slot on every Timeline.Changed fire, and render is not free - it re-runs
  // the turn scan (Timeline.Turns(), twice on the specified -> active fallback
  // path). What the memo skips is the `build`, not the render; the promise at :430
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
