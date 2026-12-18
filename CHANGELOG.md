# Changelog

## 0.2.3 - 2026-12-18

### Changed — the label now means what it says: the footer prints the turn's computed end
0.2.2 shipped `assistant turn start: ` and defended the hedge in writing: *"A
literally true `end` would need a per-session message fetch; this plugin
deliberately does not do that for one word."* **The owner reversed that decision
on 2026-12-18** — on his own fixture the hedge sat **1971.6 s** (≈33 minutes)
from the truth (`msg_286db2246001JHl2Am1XyFfsQ8`: first assistant created
`2026-12-18T01:53:57.883Z`, last assistant completed `1797560809495` =
`2026-12-18T02:26:49.495Z`; a live read recorded in the 0.2.2 section below).
The footer now reads **`assistant turn end: `** and prints a number it actually
read.

**The rule (new pure module `turn-end.js`, imports nothing at all, like
`stamp-core.js`):** from the anchor row (the footer's `messageId` — the turn's
first assistant message) walk forward in `time.created` and stop **before** the
next `user` row; the end is the maximum finite `time.completed` over the
assistant rows in that span. `idle` rows do **not** stop the walk (the openapi
allows many idle markers inside one turn — one live session shows 14), neither
do `synthetic` rows, and a row is bounded by `row.type` only — `content[].type`
and `content[].time.completed` are part-level fields and never decide anything
(both traps pinned by legs, found by a 30-file census of live page bodies:
8–200 rows per page, `cursor.next` non-null on **every** page). No usable
completed, no anchor, or a capped walk returns a tagged `unknown`, and **an
unknown renders nothing** — never the marker.

**The cost, corrected from what this mission first dictated:** "one page read
per settled turn, host-cached" is the *best case*. Honest statement: **one read
for a turn whose anchor is on the first page, more for deep turns, bounded by
1000 merged rows** (40 pages is a runaway guard, not a budget — real pages run
as small as 8 rows); a settled turn's rows do not change, so the host's
version-0 cache holds each page for the life of the half. Because
`cursor.next` never came back null on the observed wire, paging stops on
**progress**: a page delivering no new row ids, or a repeated cursor token,
ends the walk (`no-progress`) rather than re-reading once per redraw forever.
Caps: `limit=200` (measured HTTP 400 at 1000), `MAX_ROWS` 1000 → `capped`,
`MAX_PAGES` 40, `MAX_WALK_ROWS` 1000. Deep turns past the caps render nothing.

**Zero capabilities, zero manifest change:** the `Capability` enum
(`opencode.d.ts:316`) is 12 members and none gates a read; api.md at `dbcbf8dc`
scopes `server-write` to "`Server.RequestAsync` non-GET/HEAD,
`Server.PairAsync`, `Server.RpcAsync`, `Composer.SendAttachment`" — the GET of
`/api/session/{sid}/message` needs nothing. The honest limit: the suite asserts
our *reading* of the contract; runtime enforcement on Desktop 1.1.1 is proved
only by the first boot's log line.

### Added — how the end is read, and what stays invisible
`init.js` acquires `Server` (and `Sessions`, for the session-id fallback —
`props.sessionId` is optional and never census-proven to be populated, so the
fallback is `Sessions.Routed().id`, with `interface Session.id` confirmed at
`opencode.d.ts:6046/:6048`) **lazily, beside `Http`**, each logging one console
error on first failure only. Verdicts cache per `(sessionId, anchorId)` in a
plain object plus insertion-order key array (no `Map` — Psychoscript builtins
unproven), capped at **512** entries oldest-first because the host itself wipes
its footer surface above 256; completed entries store the verdict only, never
rows. `Server.IsLive()` is a **diagnostic only** — a read is never gated on it.
Every host call in the render path is individually guarded; the suite proves a
throwing `Resource` degrades to blank, not to a footer killed until reload.
The memo version carries the end branch, the `Resource` generation ("put it in
a memo's version") and the existing decided-version, so a landing page rebuilds
a blank footer on its own; `Timeline.Changed → Refresh` is carried unchanged as
the belt-and-braces repaint, with `Timeline.Turns()` now provably never called
(legs 16e/21.9).

### Changed — the marker's scope, stated as an exception, not a drift
Every failure path drew a visible marker in 0.2.2. Since 0.2.3 there is **one
stated exception**: a settled turn whose end cannot be read draws **nothing**.
Under a label that says "end", printing `[time unavailable]` would be this
plugin attributing a time it never read; the marker stays reserved for the
clock/zone failures where a real instant exists but cannot be placed on a clock
face (legs 16i-16n, 19, 20 keep them, with a comment saying they were
considered, not forgotten). The console line is the only signal for the
exception (measured 0 hits in every structured log, README), so each cause
speaks exactly once per window half, and the `Resource.error` string verbatim.

### Named risks (both stated, neither hidden)
1. **`props.sessionId` optionality.** If the host populates neither the slot
   prop nor a routed session, settled footers render blank with one console
   line; no fixture on this box proves which way Desktop populates it.
2. **Renders-nothing replaced the marker** for unreadable ends. A user in a
   zone/clock failure still sees the loud marker; a user whose end-read failed
   sees a blank line and must open DevTools. That is the deliberate trade the
   "end" label forces.

### Test accounting — converted, not deleted (4283 → 4331)
No assertion was deleted. Marker legs **converted** to renders-nothing legs,
each named: settled-with-no-data (`:524/:525/:526` — now null + reason-named
memo version, distinguishable from the streaming null); end-read error
(`:544/:545` — now `status:"error"` → nothing + the host's own string once,
plus a new throwing-Resource leg); no-sessionId (`:563/:564/:566/:567` — now
path-from-props / path-from-`Routed()` coverage **preserved**, plus a new
both-absent leg); silent system install (`:600` — now stamps, and the
clock-pending marker moved to its own leg with the end in hand); F1 late marker
(`:634/:635/:641/:642` — now loading → landed page); ALIGN and label marker
trios (`:910`, the no-turn marker hosts — replaced by the clock-pending marker
host, since "no turn data" is no longer a marker state). Label strings
re-anchored `start → end` at `:511, :563, :566, :641, :694, :741, :909, :945-
:950` (+ partners). New section **21** carries the graded rule legs — the
owner's-fixture positive control (an implementation printing the anchor's own
completed *fails* it), idle/synthetic non-termination, user-row bounding,
newest-turn `bounded:false`, the three `unknown` reasons with no number,
orientation independence, page-walk idempotence and caps, path builders
(`limit`+`order` on page 1, `cursor` without `order` after), the nested
`content[].type`/`content[].time` traps, small-page (8–12 row) chunking, and
both `no-progress` shapes. Static legs widened to the **five** shipped files,
with a per-file ZONE-SAFE control firing inside `turn-end.js` itself. The
forbidden-token list keeps all three tokens — `reply`, the dead
`assistant turn start:`, and `assistant turn end:` (no label on a marker).

Versions move to `0.2.3` in both `package.json` and `plugin.toml`; the host
displays the **manifest** version, and the two sites stay equal.

## 0.2.2 - 2026-12-17

### Fixed — the stamp was attributed to the wrong message
Owner's live session, and the sentence is the bug report: *"which makes them appear
to be tied to my bubble rather than the turn above."* A bare bracketed time on the
line directly above a right-aligned user bubble is read as the reader's own message.
Coverage was re-checked first and was **not** the problem: one footer per assistant
block, at the block end, ~32 units above the next user message; the earlier "only the
newest turn is stamped" report was a scrolled-view artifact (see the paging note in
README LIMITATIONS — Desktop projects a 20-message page per approach of the top).

**Fix:** every stamp now carries one fixed literal prefix in the same single
`ui.text` node — default render `assistant turn start: 12-17 8:13 PM`. The prefix is
hardcoded, **not** an option: a configurable label is a second surface (docs,
validation, locale) bought for no stated need, and one label keeps that honest.
Failure markers (`[time unavailable]`, the unsupported-zone marker) stay **unlabelled**
— they are already loud and self-describing, and `assistant turn start: [time
unavailable]` would attribute a time to a turn that produced none. The suite asserts
the label appears exactly once on every stamp format and appears in **no** marker.

**Label history inside this one unreleased version: `reply` → `assistant turn end:` →
`assistant turn start:`.** 0.2.2 was never published, so the wording changed in place
rather than burning a release on a word. The last change is a correctness call, not a
taste call: the footer is keyed to the turn's **first assistant message** (the host
uses that id so it stays stable across steps), so the value it prints is that anchor's
instant — in the owner's fixture, 33 minutes before the turn completed
(`msg_286db2246001JHl2Am1XyFfsQ8`: prompt `01:53:57.846Z`, first assistant created
`01:53:57.883Z`, last assistant completed `02:26:49.495Z`, host `idle` marker
`02:26:49.519Z`; start and end 1971.6 s apart).

**What we can cite, and what we cannot.** Upstream documents `TurnSummary.timestamp`
only as *"Epoch timestamp in milliseconds, or 0 when unknown"* (`opencode.d.ts:9053`,
field `:9056`) and keeps `completed` as a separate field (*"Whether this turn has
finished"*, `:9066`) — no start/end semantics. There is also **no turn-level HTTP
surface** to verify against: the host's own `openapi.json` lists 175 paths with zero
`turn`/`timeline` entries, so `Timeline.Turns()` is a window-half client service and
the value cannot be checked outside the app. So **`start` is the best-supported
reading, not a proven measurement**: the only footer attributable to a single turn (a
19-second one) matches start and end equally and does not discriminate; the live read
on the long fixture turn is the discriminator and is pending. Nothing in this repo
claims "we measured that this is the turn's start".

**A true end was refused, not overlooked:** the footer shows the turn's start instant;
a true end would require a per-session message fetch, which this plugin deliberately
does not do. One word is not worth a fetch every user pays forever, and start is the
more useful number when scanning an overnight session.

### Fixed — presets dropped their brackets (no loss)
`compact` → `MM-DD h:mm A`, `time-only` → `h:mm A`, `iso` → `YYYY-MM-DD HH:mm:ss`. The
brackets existed to visually fence a bare, unlabeled stamp; with a label word in front
they are noise. Nothing is lost, and this is asserted rather than argued: brackets are
literal characters in the token grammar, so `"format": "[MM-DD h:mm A]"` reproduces
0.2.1 byte for byte — checked for all three presets at both the core-format level and
the rendered level.

### Fixed — the stamp read as attached to the reader's own message
A live user reported it from his pixels, and the sentence is the bug report:
*"which makes them appear to be tied to my bubble rather than the turn above."*
The stamp sat at the **right** edge of the footer line, one line above his own
right-aligned user bubble, while the turn's own meta
(`DeepSeek V4.1 Flash 1017 · 25m 12s · 319.0 tok/s`) is left-anchored.

**Cause:** `ui.row({ w: "full", justify: "end" })` in the footer render. That
justification was correct for the 0.1.x plugin, which stamped **user** rows, and it
came across with the styling during the port. Timezone, format and the timestamp
source were never involved and did not change.

**Fix:** the footer render returns a bare
`ui.text(stamp, { color: "text-weaker", size: 11, mono, tabular, noWrap })` — no
wrapper, no `w`, no `justify`, no `grow`, no spacer, no margins — and the same bare
shape for the loud `[time unavailable]` marker. The host wraps plugin footer content
in `col().key("plugin-message-footer").w_full()`
(`packages/desktop/crates/session-view/src/timeline/tail.rs:132-135` at `v2.6.3`),
whose cross-axis default is `start`, so the text lands flush left on its own line
immediately under the turn's meta row (`tail/settled.rs:107-108`, where `:107` is the
`meta_row` declaration and `:108` is `row().key("meta")`). That landing is derived from
the host's column layout, not yet pixel-verified on a running build.
`text-weaker` is kept deliberately: its own d.ts line (`:23`) reads "Tertiary text:
hints, placeholders and timestamps."

### Found while fixing it — inline placement is not reachable
Placing the stamp *beside* the meta text is not available to any contribution point.
Our node is a **sibling** of the lane, appended by `wrap_tail`
(`tail.rs:132-135`), and the lane's height is decided before plugin content exists
(`lane_h` at `tail.rs:348`, applied at `:351`). Own-line-under-meta is therefore the
honest ceiling, not a half-measure — and the host's `mt(4.0)`/`gap(4.0)` on that
column is its own "belongs to the block above" rhythm, with the next prompt separated
by L-class space (`packages/desktop/crates/session-view/src/timeline/rhythm.rs:30,32,35`:
`S=16`, `M=20`, `L=32`).

### Added — ALIGN-SAFE sweep
A new suite leg walks the **rendered** node tree from the fake host for the stamp,
marker, unresolved-zone and streaming paths and asserts no push-right prop
(`justify`/`w`/`grow`/`flex`/`alignSelf`/`justifyContent`), no `spacer`, and no
compensation length (`mt/mb/pt/pb/pad/h/gap/…`) — structural, because a runtime-computed
prop would pass a source grep and still push the stamp right. Three seeded controls
fire first: the 0.2.1 `row({w:"full", justify:"end"})` wrapper, a spacer, and
`mt/h` padding. Prints `ALIGN-SAFE: 0 right-push props in footer render`. README's
`docs/stamps.png` caption is corrected too — it had begun claiming 0.2.x stamps sit
right-aligned, and it is a 2.4.1 DOM-build screenshot that shows neither that
placement nor assistant-only coverage.

Versions move to `0.2.2` in both `package.json` and `plugin.toml`, since the host
displays the manifest version.

## 0.2.1 - 2026-12-17

### Fixed — stamps showed UTC to a local-time user
A Pacific (UTC-8) user's 19:51 turn rendered as `[12-16 3:51 AM]`: the instant
`03:51 UTC` was read through script-side `getHours()`, which in this runtime reads
a zone that is UTC. The cause is the sandbox, not the arithmetic —
*"Psychoscript does not expose a global Intl"*
(`packages/cli-rs/crates/plugin/src/script/psychoscript.d.ts:326` at `v2.6.3`), and
`Date`'s string form is *"a deterministic ISO string rather than a host
locale/timezone string"* (`:2420`). So `timezone: "local"` had no host zone to read,
and `timezone: "America/Denver"` threw inside `Intl.DateTimeFormat`, whose `catch`
fell back to `local` — a second silent wrong time stacked on the first.

`resolveZone(spec, instantMs, zoneAt)` replaces both paths: every zone is now an
offset in **seconds** applied to the instant, then read with UTC getters.
`System.UtcOffset(ms)` ("The local time zone's offset from UTC in seconds, at that
time", `opencode.d.ts:10269-10270`, `api.md:407`) supplies it per stamp, so DST is
correct for historical stamps without a table. Ordering is fixed:
`stampedMs = turnMs + clockOffset`, then `+ zoneOffset`, never one mixed figure, and
the memo version carries both so a fresh calibration or a DST crossing rebuilds.

### Removed — `timezone` no longer accepts IANA zone names
`"America/Denver"`, `"Etc/GMT+5"`, `"UTC+8"`, `"GMT-8"`, `"-480"`, `"+0800"`,
`"PST"`, an empty value, a non-string: all now render the loud
`[time unavailable]` and log one `console.error` naming the reason, the
`psychoscript.d.ts:326` citation and the supported set. Accepted values are
`"local"`, `"UTC"`, and `±HH:MM`. They are refused rather than reinterpreted
because the bug being fixed was precisely a silent substitution of another zone;
`partsReader → null → fall back to local` is deleted, not merely unreachable.

### Added — self-check, so the class cannot hide again
At setup one diagnostic line reports three fields: what the runtime claims its zone
is (`Date.prototype.getTimezoneOffset()`, declared at `psychoscript.d.ts:2469` with
no sandbox caveat, which is what made it look trustworthy), what was derived from the
host, and how the host renders its own zone —
`runtime TZ claim: 480 | derived local offset: -08:00 | host I18n: GMT-8`. The
witness is `I18n.Date(ms, "timeZone")`, and
`packages/desktop/crates/opencode-i18n/src/date.rs:226` shows that renderer emits
`GMT+0` / `GMT-7` / `GMT+5:30`. If the sandbox answers 0 while the host answers
non-zero — today's bug signature — one `console.warn` says the runtime reports UTC
and that the host's `System.UtcOffset` is being used instead. The claim is a witness
only: nothing in the render path reads it. Agreement logs once; disagreement logs an
error and switches to the marker instead of printing a plausible hour. With no
`I18n` acquirable the check degrades to logging what it has and says so.

### Changed — tests re-anchored, and what that deleted (named, not silent)
- **Legacy-parity sweep re-anchored.** Its baseline was `formatStampLegacy`, which
  read the *script's* local zone — the very mechanism falsified above, so carrying
  it would have pinned the bug into the suite. It is replaced by a 2000-epoch
  host-offset sweep against an expected string computed independently in the test.
- **Deleted outright**: `legacy parity` (2000 assertions, replaced as above);
  `edge h=… legacy` (8) — same baseline; `Denver winter (MST)`,
  `Denver summer (MT)`, `Etc/GMT+5 inverted sign (UTC-5)`, `Kolkata compact`,
  `Kolkata iso` (5) — they asserted a capability the runtime does not have;
  `empty spec -> local reader` and `local reader parts` (2) — replaced by
  "empty refuses" and "local-via-host equals the shifted UTC read".
- **Re-scoped, not weakened**: the F2/F4 "a system install does not touch `Http`"
  legs asserted `lines.length === 0` over the whole log
  (`assert(noHttpReport.lines.length === 0, …)`, `assert(idleReport.lines.length === 0, …)`).
  A healthy setup now legitimately logs its zone diagnostic, so those two became
  `httpLines(…)`/`complaintLines(…)` — the claim is about `Http`, and asking it of the
  Http lines is both narrower and honest. The complaint matcher deliberately does not
  key on the bare token `System.UtcOffset`, because the informational sandbox note
  names that service and would otherwise make the assertion depend on the machine's
  zone. Replaced by two stronger assertions: zero `Http` lines, and zero error/warn
  lines on a healthy install.
- **Carried unchanged**: fixed-offset maths and its gate rejections, UTC/utc
  equivalence, token-pattern literals, every `toEpoch`/`parseTimePayload` shape, the
  whole network-clock state machine, the footer branches, the `sessionId` fallback,
  F1's `Timeline.Changed → Refresh`, the model-blind audit and its positive control.
- **New**: DST per-instant (winter/summer differ by an hour; a pair straddling the
  switch lands on the right side), the rejection vocabulary end-to-end, `local`
  rendering `01:40` for a `09:40 UTC` turn at −08:00, self-check agreement and
  disagreement, clock-then-zone ordering with version sensitivity, and a `ZONE-SAFE`
  sweep proving no local getter or `Intl` use survives — itself proved by injected
  fixtures before its zero counts.

### Measured today, and what it changed in this repo (DONE-CHANGED)
- **Options do not hot-apply to the window half.** The server held the new
  `timezone` while the open window kept the old reader; `POST /api/location/reload`
  returned 204 and changed `data.revision` with `options` unchanged. So the
  falsified "the host reloads the plugin when the options change" comment is
  rewritten to the truth, README gained a Reload instruction, and `revision` is
  documented as not a content fingerprint. Marked as measured-at-1.1.1, since no
  upstream doc states it.
- **The rendered stamps were read from the accessibility tree** (`[12-18 12:48 AM]`,
  `[12-18 3:52 AM]` where `local`/`-08:00` both require `[12-17 7:52 PM]`), which is
  what turned "probably a zone bug" into a located failure in the reader, not the
  parser.
- **The parser's vocabulary is now documented as measured** (sign required, hour
  0–14, colon, two-digit minutes), which is why README lists the rejected forms
  explicitly instead of saying "a fixed offset".

## 0.2.0 - 2026-12-17

Ported the GUI half to OpenCode Desktop 1.1.1 / CLI 2.6.3 — **plugin contract
1.21**. The 0.1.0 mechanism is gone from the platform, not merely deprecated:
`@opencode/plugin/gui` is no longer a package export, the global-CSS `Style`
primitive no longer exists, and `gui-experimental.cjs` survives in the shipped
binary only inside the loader's own error string (one occurrence in 192 MB), so
the bundle was deleted rather than adapted.

### Added
- `plugin.toml` — root manifest for the 1.21 host: `id`, `name`, `version`,
  `contract = "1.21"`, `description`, `entry = "init.js"`. **No `capabilities`**:
  the default `"system"` source asks for nothing, and capabilities are
  default-deny.
- `init.js` — the window half: `module.exports = plugin.defineWindow((ctx) => …)`,
  `ctx.AddSlot({ at: "session.message.footer" })`, turn lookup through
  `ctx.GetService("Timeline").Turns()`, one `view.Memo` per render, teardown on
  `ctx.Disposing`.
- `decideStamp()` in `stamp-core.js` — the footer state machine as pure data, so
  all branches are testable without a host: `stamp` (timestamp known), `blank`
  (streaming, nothing listed yet → render nothing), `unavailable` (settled and
  unresolvable, or clock still pending → the loud marker).
- `clock.js` — the network clock, now riding `Http.FetchAsync({url, timeout: 5})`
  instead of `fetch`. A refused `source: "network"` (missing capability) logs one
  error naming the fix — add `capabilities = ["network"]` to `plugin.toml` — and
  falls to `[time unavailable]`. Loud, never silent, never spammy.
- `test/options.test.cjs` legs for: the three footer branches, the loud marker on
  `timestamp === 0` and on a missing turn, preset rendering for a fixed epoch,
  the `sessionId` specified→active fallback, the once-only error paths, the
  capability-refusal hint, and a **MODEL-BLIND deny-list grep** over the four
  shipped files: dotted hook ids at word boundaries, plus the bare keys `evaluate`
  / `sdk` / `language` counted only inside a hooks-registration context, with a
  standing positive control that must fire on an injected fixture before its zero
  counts. It proves those four files register no hook under those names; it is a
  grep over a named file list, not a proof that the model could not see a stamp by
  some other route.
- `docs/DECISIONS.md`.

### Removed
- `gui-experimental.cjs`. Its logic is carried, not rewritten: `PRESETS`, `TOKEN`,
  `renderStamp`, `pad2`, `partsOf`, `partsReader`, `toEpoch`, `parseTimePayload`,
  `DEFAULT_TIME_URL` and the `MISSING` marker moved to `stamp-core.js` verbatim;
  the `createClock` state machine moved to `clock.js` with its transitions
  unchanged; format/timezone parsing moved to `init.js`. What was **not** carried:
  the CSS block, the rAF/`MutationObserver`/heartbeat paint loop, the `data-*`
  DOM selectors, `solid-js` reactivity, and the per-row stamp dedupe — all of them
  existed to patch the app's DOM, and the host now mounts the footer once per
  assistant turn, so there is nothing left to observe or dedupe.
- README's "Status: unsupported, knowingly outside the contract" admission and its
  DOM-fragility limitation. Both are now false: `session.message.footer` is
  first-party documented (`opencode-plugin-spec/docs/api.md` at `v2.6.3`), and no
  DOM, CSS or internal attribute is touched any more.

### Changed
- Stamps now appear **beneath each assistant turn**, right-aligned, in
  `text-weaker` 11px mono tabular text — instead of beside every row type. User
  prompts get no footer by host law (`turn_footer_info` returns `None` unless the
  message is `Message::Assistant`).
- `Timeline.Turns` is called as `Turns(sessionId || undefined)` and, when a
  specified-session list does not carry the message, retried against the active
  session: the slot documents `sessionId`, but its population is unproven and
  `Turns` is specified as "the active or specified session".
- The clock exposes `offset()` instead of `stampMs()`; the stamp arithmetic moved
  into `decideStamp` so it can be tested as data.

### Citation re-anchor (independent pass over this delta)
Every upstream citation in the shipped files was re-checked against `v2.6.3` =
`af61279cc079a90a911258eea4d20790a4ad2ac7`. Fifteen resolved verbatim and stayed as
they were (`tail.rs:65-72`/`:354-358`, `api.md:1031`, `api.md:1822`, the d.ts
spot-checks). Fixed:
- **DOC-1** README cited a file that does not exist (`debug_init.js`). Real path
  `packages/desktop/plugins/debug/init.js`: its only `ctx.AddSlot({` is at `:281`,
  `at: "window.bottom",` at `:283`. `packages/desktop/plugins/usage/init.js`
  (641 lines) contains no `AddSlot` at all, which the prose now states instead of
  implying otherwise.
- **DOC-2** dropped the `:11621-ish` hedge in `init.js` — `:11621` is `defineApp`'s
  doc; the require declarations were already cited correctly at `:11797-11798`.
- **DOC-3** supplied citations three asserted-as-fact claims lacked: the contract
  rule at `api.md:13`; the footer cache at
  `packages/desktop/apps/desktop/src/plugin_host/ui/slots.rs:117-121`
  (`message_footer_version`, "`0` when no plugin registers that slot (so finished
  timeline footers stay cached)") — the load-bearing source for F1's failure mode,
  previously cited nowhere; the global-config instruction, quoted from
  opencode.ai/docs/build/plugins/gui; and the removal this whole port rests on:
  `packages/gui-plugins/README.md` exists at `v2.5.1` (68,808 B) and is **404 at
  `v2.6.0` and at `af61279…`**, next to the docs' own warning that the app "no
  longer loads GUI plugins built with the earlier `@opencode/plugin/gui` SDK … The
  server ignores that bundle and logs a warning".
- **DOC-4** downgraded "a 2.x host will not run this" to labelled inference — no
  refusal path is documented or present in the binary's strings.
- **DOC-5** replaced "restart; hot reload unproven" with what is documented
  (`writing-a-plugin.md:217`: Reload, `--plugin-hot`, Settings > Extensions >
  Plugins), kept restart as the fallback, added the SHA-256 trust-prompt caveat
  (`:216`), and documented `GET /api/plugin/gui?id=<id>` and
  `POST /api/location/reload` with their provenance stated honestly: the route
  strings are in the shipped 1.1.1 binary, the response shape is the measurement
  leg's observation and is labelled as such.
- **DOC-6** stated the citation convention once, at the top of `init.js`: `:NNNN`
  points at the declaration line, so quoted prose may sit one line earlier
  (`View.Memo` :431 / "unchanged frame" :430; `Refresh` :403 / its sentence :402).
- **DOC-7** moved the assistant-turns-only limitation to the top of the README —
  where a reader decides whether to install — keeping the deep, quoted version in
  LIMITATIONS and adding the `menu` clarification. Once the measurement leg
  returned, that first-screen statement was upgraded from paraphrase to host source
  read at `af61279…`: predicate `tail.rs:70-72`, mount `:354-355`, host-side doc
  `plugin_host/ui/slots.rs:306`, the popup-only nature of `session.message.menu`
  from `shell/menus/popup/context.rs:33` / `:49-50` / `:21`, the fact that user
  messages do own that menu from `session-view/src/timeline/row_build.rs:118-122`,
  and the closure argument from the 15-entry `SlotName` union at `opencode.d.ts:100`
  (only two entries are message-scoped). The hedge is gone; the honest half stayed -
  this is one ref's implementation, not an upstream promise.
- Path corrections found while quoting the measurement leg's findings: the
  plugin-host file is `packages/desktop/apps/desktop/src/...` (the shortened
  `apps/desktop/...` prefix 404s), `SlotName` sits at `opencode.d.ts:100` in the npm
  copy (the embedded DLL copy carries it at `:86`), and `clear_message_menu_snapshot`
  is the declaration at `context.rs:50` with its doc sentence at `:49`. Per DOC-6,
  citations point at declarations.
- **DOC-8** added the version mapping: Desktop 2.4.x → plugin 0.1.x (DOM
  mechanism, stamps on user *and* assistant rows, preserved at the
  pre-port commit `c35ada8`, tagged `v0.1.0`); Desktop 1.1.x / contract 1.21 → 0.2.x (footer slot,
  assistant turns only). Framed as a host-surface fact, not a regression, and with
  no upgrade path promised.

### Gate fixes (foreign-eyes review of this port, same day)
- **F1, behavioural — a late timestamp now replaces the marker.** A footer that
  settled before the timeline carried its timestamp kept `[time unavailable]`
  forever: the host memoizes settled footers and nothing re-invoked `render`, so
  the timestamp was never read again. `init.js` now connects `Timeline.Changed`
  to `Contribution.Refresh()` and `Disconnect()`s that connection on
  `ctx.Disposing` (no reliance on the host dropping it). No timer, no polling; one
  timeline change re-renders this slot's footers and unchanged memos no-op.
- **F4 — a default install never touches `Http`.** The service was acquired, and
  its absence logged as an error, even for `source: "system"`. Acquisition is now
  lazy and confined to the network path.
- **F2 — one assertion removed, and it was the one that could not fail**:
  `assert(true, "init: system default loads without touching Http")`. Its label was
  also false — the old code did touch `Http`, and `quiet()` swallowed the error it
  logged. It is replaced by four assertions that can fail (zero `FetchAsync` calls;
  zero log lines with `Http` present; zero log lines with no `Http` service to
  find; the marker still renders). Nothing else was deleted, and no previously
  meaningful assertion was traded for a cleaner-looking run.
- **F5 — network errors log on state transitions** (first failure, `(recovered)`,
  renewed failure) instead of once per retry, which is what the docs already said.
- **F3 — model-blind audit scope corrected.** Three deny-list entries
  (`permission.evaluate`, `aisdk.sdk`, `aisdk.language`) exist nowhere in the
  shipped types: the real keys are bare `evaluate` / `sdk` / `language`
  (`dist/effect/permission.d.ts:20`, `dist/effect/aisdk.d.ts:5,11`), so those three
  domains were claimed and not covered. They are now matched as bare keys inside a
  hooks-registration context, README states the grep's real scope, and the audit
  carries a positive control that fires on an injected fixture every run.
- **F6** — the test asserts against `clock.js`'s exported `FIX_HINT` instead of
  duplicating the fix string. **F7** — `index.ts` comment now describes the footer
  slot; the file is otherwise deliberately unchanged.

### Test-assertion accounting (so "green" names its scope)
Carried **verbatim** from 0.1.0: the 2000-epoch legacy-parity sweep against
`formatStampLegacy`, the midnight/noon edge cases, all zone math (UTC, fixed
offsets with the date roll, `America/Denver` DST, the `Etc/GMT+5` sign inversion,
Kolkata), the custom token-pattern cases, the invalid-timezone gates, and every
`toEpoch` / `parseTimePayload` accepted-shape case.

Re-expressed, not dropped (the API they named no longer exists) — **three**:
- `system: stampMs passthrough` and `system: large value` → `offset() === 0` plus
  `decide: offset 0 keeps the epoch`. `stampMs` was removed from the clock.
- `system: NaN -> undefined` → `decide: NaN timestamp -> unavailable`. The NaN
  guard moved with the arithmetic into `decideStamp`.
- The network-clock scenarios (initial pending → sync → offset, failure keeps the
  last offset, 60 s pre-first-sync retry, 404-must-not-seed, `syncMinutes`
  cadence, stop-during-in-flight teardown, default vs override `timeUrl`) are all
  still asserted, now against `offset()` and against an `HttpResponse`-shaped fake
  (`text` is a string property, not `response.text()`).

Deliberately **not** carried — **one**: the harness's `Module._load` patch that
faked `@opencode/plugin/gui` and `solid-js`. Those modules are gone; the new
loader *throws* on any host module id outside what 1.21 declares, which is a
stricter guard than faking them. No behavioral scenario was lost: nothing was
deleted to make a run look clean.

## 0.1.0

DOM-decoration build for OpenCode Desktop 2.4.1: global CSS plus a
`MutationObserver` painting stamps onto the app's timeline rows via internal
`data-*` attributes. Superseded by 0.2.0.
