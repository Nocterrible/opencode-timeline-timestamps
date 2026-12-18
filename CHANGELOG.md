# Changelog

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
  capability-refusal hint, and a **MODEL-BLIND static audit** asserting zero host
  mutation-hook identifiers in the shipped files.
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
