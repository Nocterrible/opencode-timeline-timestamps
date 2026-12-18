# opencode-timeline-timestamps

Small muted wall-clock stamps beneath each **assistant turn** in [OpenCode](https://opencode.ai) Desktop's timeline — so you can see *when* a turn actually happened without opening a menu.

Works on the supported plugin surface: OpenCode Desktop 1.1.1 / CLI 2.6.3, **plugin contract 1.21**. The plugin is a folder with a `plugin.toml` manifest and zero-build CommonJS, and it contributes exactly one thing — the documented `session.message.footer` slot.

![Legacy 2.4.1 DOM build (superseded): stamps drawn beside every row type by patching the app's DOM. This is 0.1.0's look, not the 1.21 footer build, whose stamps sit right-aligned under assistant turns only.](docs/stamps.png)

- **Display-only.** One slot contribution, and it reads. No server hook is registered anywhere in this package. `test/options.test.cjs` fails the build when a host hook identifier appears in the four shipped files: the deny-list matches the dotted hook names in the 2.6.3 types (`chat.*`, `permission.ask`/`permission.update`, `execute.before`/`execute.after`, `create.before`, `model.request`, `http.request`/`http.response`, `experimental.*`) and — in a hooks-registration context only — the three bare hook keys (`evaluate`, `sdk`, `language`), because a bare word would otherwise fire on prose. The audit proves itself before its zero counts: it must fire on an injected fixture every run (`AUDIT POSITIVE CONTROL: …`). The model can never receive these timestamps.
- **Time source:** `Timeline.Turns()` — the timeline service's turn timestamp, epoch milliseconds (`0` when unknown). The plugin does not claim this datum is the same field the old DOM build read; it renders what the timeline reports, and renders the loud marker when the timeline reports nothing.
- **Zero dependencies, no build step.** Four small files: `plugin.toml`, `init.js`, `stamp-core.js`, `clock.js`, plus an inert server half.

> **Read this before you install: on OpenCode Desktop 1.1.x, your own messages get no stamp.** This is verified against the host source at `v2.6.3` (`af61279cc079a90a911258eea4d20790a4ad2ac7`), not inferred: the footer renders only under an assistant message — `packages/desktop/crates/session-view/src/timeline/tail.rs:70` returns `None` unless the row is `Message::Assistant(_)`, mounted at `tail.rs:354-355` and gated on `message_footer_version() != 0` (`packages/desktop/apps/desktop/src/plugin_host/ui/slots.rs:117-121`, whose own doc at `:306` reads *"Plugins' `session.message.footer` slot content beneath an assistant turn in the timeline."*). **No other slot renders a message row:** the 1.21 `SlotName` union is 15 entries (`@opencode/plugin` → `gui-experimental/opencode.d.ts:100`) and apart from `session.message.footer`/`session.message.menu` they are window, sidebar, panel, overlay, home and composer chrome. `session.message.menu` *is* reachable from user messages (`packages/desktop/crates/session-view/src/timeline/row_build.rs:118-122`, where the user row tracks a `user_menu_open_on` state), but it paints only inside a popup that is already open — the payload is captured *"when its menu opens"* (`packages/desktop/apps/desktop/src/shell/menus/popup/context.rs:33`) and cleared *"once the popup closes"* (`:49-50`) into `PopupHost::menu_footer` (`:21`) — so it is a click-gated popup, not a visible row. Stamps therefore sit **beneath each assistant turn** and never on a user bubble: not a setting, not a defect, and nothing this plugin can widen. Deep version with the predicate quoted: [below](#limitations--read-before-relying-on-this); if you came from the 0.1.x build that stamped both row types, see [Version mapping](#version-mapping). The honest half: this is a host implementation fact **at one ref**, not an upstream promise — a future contract could add a user-row surface, and this note (and the plugin) would then change.

## Version mapping

| Your Desktop | Plugin line | Mechanism | Where stamps appear |
| --- | --- | --- | --- |
| **2.4.x and earlier** | **0.1.x** | `gui-experimental.cjs` — global CSS plus decoration of the app's own timeline DOM | **user and assistant** rows |
| **1.1.x (contract 1.21) and later** | **0.2.x** (this tree) | `plugin.toml` + `init.js` on the documented `session.message.footer` slot | **beneath each assistant turn** |

The 0.1.x mechanism and its docs are preserved at the last pre-port commit `c35ada8`, tagged `v0.1.0`. Nothing was broken or lost in the move: 0.1.x used the surface its host provided, and that surface — `@opencode/plugin/gui`, the `Style` global-CSS primitive, and the `data-timeline-*` DOM attributes — was removed in 2.6.x. The current docs say so plainly: *"OpenCode Desktop no longer loads GUI plugins built with the earlier `@opencode/plugin/gui` SDK, where `./gui-experimental` pointed to a prebuilt `.cjs` bundle. The server ignores that bundle and logs a warning."* ([opencode.ai/docs/build/plugins/gui](https://opencode.ai/docs/build/plugins/gui)). 0.2.x therefore moved to the sanctioned slot rather than pretending the old coverage was still reachable. There is no upgrade path between the two lines and none is needed: different mechanism, different host — and 0.1.x keeps doing its job on the Desktop it was written for.

## Install

Point your **global** config at the folder — `%USERPROFILE%\.config\opencode\opencode.json` on Windows, `~/.config/opencode/opencode.json` elsewhere:

```jsonc
{
  "plugins": [
    {
      "package": "file:///C:/Users/you/plugins/opencode-timeline-timestamps",
      "options": { "format": "compact", "timezone": "local" }
    }
  ]
}
```

The entry has to be in the **global** config — verbatim: *"OpenCode Desktop loads GUI parts from the server it runs, so configure the plugin in your global `opencode.json(c)` to use it in every window."* ([opencode.ai/docs/build/plugins/gui](https://opencode.ai/docs/build/plugins/gui)). Absolute `file:///` paths without spaces are the least surprising on Windows.

After installing, get the app to load it: **Settings › Extensions › Plugins** lists the plugin with **Reload**, and that is the documented instruction — *"**Reload.** Saving a file reloads the plugin in place in a development build, or in any build started with `--plugin-hot`. Settings > Extensions > Plugins also has Reload, and a switch that turns the plugin off."* (`packages/desktop/crates/opencode-plugin-spec/docs/writing-a-plugin.md:217` at `v2.6.3`). Hot reload on save is real but conditional, so an app started without `--plugin-hot` will not pick up file edits by itself and **restarting Desktop** remains the fallback that always works. One caveat that bites: reloading an installed or `github:`/package plugin whose files changed re-triggers the trust prompt — *"The answer holds for the plugin's files as they are: the app remembers their SHA-256, and a changed file asks again, also when you reload the plugin after editing it."* (same file, `:216`).

**Editing `options` does not repaint existing stamps — measured on 1.1.1 (2026-12-17).** Change `timezone` in `opencode.json` and the app's own server takes the new value within minutes: `GET /api/plugin/gui?id=timeline-timestamps` reported `"options": {"format":"compact","timezone":"-08:00","source":"system"}` before any reload — yet the open window kept rendering the old reading (stamps read as pure UTC) until the plugin half was re-created. `POST /api/location/reload` returned 204 and recomputed `data.revision` (`a775cd37…` → `1fbfcdb…`) while `options` stayed identical, so two operational rules: **after any option edit, click Settings › Extensions › Plugins › Reload** (or restart Desktop), and **do not treat `revision` as a content fingerprint** — it is recomputed on reload, not hashed from your files. That the window half does not hot-apply option changes is our measurement of 1.1.1, not something upstream documents; the Reload mechanism itself is (`writing-a-plugin.md:217`, quoted above).

`github:` specs are still a valid package spec (`{ "package": "github:Nocterrible/opencode-timeline-timestamps" }`); that install form was verified on the 2.4.1 build, and is unverified on 1.1.1. Whether the GUI half is discovered from an arbitrary `plugins[]` package path or only from certain roots is also unproven — the `file://` global entry above is the shape this plugin is developed and run with.

### How to prove it loaded

Ask the app's own server, with HTTP Basic (user `opencode`, password from the app's `service.json`):

```
GET http://127.0.0.1:28894/api/plugin
```

Today, with the pre-port tree, this repo's entry reads:

```json
{"id":"timeline-timestamps","source":{"type":"local","path":"C:\\Users\\vatig\\repos\\opencode-timeline-timestamps"},"features":{"server":true},"state":{"status":"active"}}
```

`features: {"server": true}` with no `gui` is the signature of the old build: the legacy `gui-experimental.cjs` was ignored silently, with no error surfaced. **Success for this port is the same call later reporting `"features": {"server": true, "gui": true}`.** `index.ts` is an intentionally empty server half, so `server: true` is expected to stay.

Two more routes the app's own server exposes — `/api/plugin/gui`, `location/reload` and `PluginNotFoundError` are all present in the shipped 1.1.1 binary's string table, which is how they are known here:

```
GET  http://127.0.0.1:28894/api/plugin/gui?id=timeline-timestamps   # the active GUI manifest for one plugin id
POST http://127.0.0.1:28894/api/location/reload                     # re-read config after editing opencode.json
```

`GET /api/plugin/gui?id=<id>` is the precise check: `features.gui` in `/api/plugin` is a coarse flag, while the per-id route tells you *whether a GUI manifest is active at all*. The wave's measurement leg reports it returns `{directory, manifest, revision, options}` and answers 404 `PluginNotFoundError` when the id has no active `./gui-experimental` manifest — that response shape is that leg's observation, not something this repo verifies, because a build lane must not call the live server.

## Options

Set `options` on the plugin entry.

| Option | Default | Values |
| --- | --- | --- |
| `format` | `"compact"` | Preset `"compact"` → `[12-17 9:40 AM]`, `"time-only"` → `[9:40 AM]`, `"iso"` → `[2026-12-17 09:40:12]`, or a **token pattern**. Tokens: `YYYY MM DD HH hh h mm ss A`; every other character is literal (so `"MM/DD HH:mm"` and `"A h:mm"` do what you write). |
| `timezone` | `"local"` | **`"local"` (recommended)** — the *host's* OS zone, resolved per stamp through the host's `System.UtcOffset`, so it tracks DST on its own, including for historical stamps. **`"UTC"`**. **A fixed offset** `"+HH:MM"` / `"-HH:MM"` — sign required, 1–2 digit hour 0–14, colon, exactly two-digit minutes 00–59: `-08:00`, `+5:30`, `+0:00` are accepted; `-480`, `UTC-8`, `GMT-8`, `UTC+8`, `+0800`, `-8:0`, `-15:00` and abbreviations (`PST`, `EST`) are **not**. **IANA zone names are not supported** (`"America/Denver"`, `"Europe/Berlin"`, `"Etc/GMT+5"`, …) — the runtime has no `Intl`, see below. Any value the plugin cannot resolve renders `[time unavailable]` with one console error naming the reason and the supported set; it is **never** quietly rendered as some other zone. Wrong by a round number of hours? See [Troubleshooting](#troubleshooting). |
| `source` | `"system"` | `"system"` — stamp the turn timestamp as the host reports it. `"network"` — additionally calibrate an offset against an HTTP time endpoint before stamping. |
| `timeUrl` | `https://timeapi.io/api/time/current/zone?timeZone=UTC` | With `source: "network"`: any URL returning a parseable time — epoch seconds or ms (numbers or numeric strings), e.g. `epoch` / `epoch_ms` / `epochMs` / `unixtime` / `timestamp` fields, an ISO-8601 string (with or without a `Z`/`±HH:MM`/`±HHMM` suffix — naive ISO is assumed UTC) under `dateTime`/`utc`/`iso`, or a timeapi.io-style `{"year":…,"month":…,"day":…}` body. |
| `syncMinutes` | `60` | Resync period for the network calibration; values below 1 clamp to 1 minute (0 or unset means the 60-minute default). |

**`source: "network"` needs a manifest edit you have to make yourself.** Outbound HTTP in the window half goes through the host's `Http` service, which the `network` capability gates, and this plugin **ships no capabilities** (they are default-deny, and the default `"system"` source asks for nothing). If you set `source: "network"` on the shipped manifest, the request is refused: the plugin logs a console error naming the exact fix — add `capabilities = ["network"]` to `plugin.toml` — and stamps show `[time unavailable]` until you do. Errors follow **state transitions, not retries**: you see the first failure, a `(recovered)` marker when the clock finally answers, and another error only if a working clock fails again. A clock that never works says so once and then goes quiet while it keeps retrying. It will never quietly pretend to be calibrated.

A default `source: "system"` install never touches the `Http` service at all — it is acquired lazily, only when a network sync is actually attempted — so you will not see an `Http` message you did not ask for.

Notes on the choices:

- **`"local"` is the value that follows DST.** The plugin asks the host for the zone offset *at each stamp's instant* — `System.UtcOffset(ms)` is "The local time zone's offset from UTC in seconds, at that time" (`opencode.d.ts:10269-10270`, `api.md:407`) — so on a Pacific machine a January stamp resolves to −08:00 and a July stamp to −07:00 with nothing for you to manage. At setup it also compares that derived offset against the host's own rendering of its zone and logs the pair once (`[timeline-timestamps] local zone offset: -08:00 (host I18n: GMT-7)`); if the two disagree it stops stamping rather than show a plausible wrong hour.
- **A fixed offset does not track DST.** `"-08:00"` is correct for Pacific in winter and one hour wrong in summer, when Pacific is `-07:00`. Set it on purpose, or set `"local"`.
- **No IANA names, and no `Intl` anywhere.** The plugin runtime is Psychoscript, and *"Psychoscript does not expose a global Intl"* (`packages/cli-rs/crates/plugin/src/script/psychoscript.d.ts:326` at `v2.6.3`) — there is no zone database inside the sandbox, so a zone name cannot be resolved at all. 0.2.0 accepted those names, could not resolve them, caught the failure, and silently re-rendered as `local`, which in that runtime meant UTC — the bug 0.2.1 removes. `Etc/GMT±N` and its inverted sign are likewise unreachable here: write `"-05:00"` if you want a hard −5.
- Raw NTP (UDP/123) is unreachable from the app's plugin VM, so `"network"` is honestly an HTTP time check: it fetches `timeUrl`, records the offset against the host clock once, and adds that offset to every stamp until the next resync. Until the first success, stamps show `[time unavailable]`; after a success, a failed resync keeps the last known offset and logs it rather than blanking the timeline.

## Failure mode

A stamp whose time cannot be determined renders a loud **`[time unavailable]`** in the theme's warning token instead of a plausible wrong time — intentional: a silently-falling-back clock is the bug class this plugin cares about. It appears when the timeline has no timestamp for a finished turn, when the `Timeline` service cannot be reached, or when `source: "network"` has been configured but has not synced (including the capability refusal above). A *streaming* turn with no timestamp yet renders nothing at all, so the marker never spams mid-reply.

## LIMITATIONS — read before relying on this

- **Stamps appear under assistant turns only — never under your prompts.** That is host law, not a setting (and it is what the note at the top of this file summarises). The footer only mounts when `turn_footer_info` resolves. The predicate is the first thing that function does — `tail.rs:70-72`, doc comment above it at `:65-68` — verbatim: `if !matches!(t.messages.get(idx), Some(Message::Assistant(_))) { return None; }` (`packages/desktop/crates/session-view/src/timeline/tail.rs` at `v2.6.3` = `af61279cc079a90a911258eea4d20790a4ad2ac7`), and the call site is gated the same way: `let plugin_footer = if s.message_footer_version() != 0 { turn_footer_info(...)` (`tail.rs:354-355`). The same function pins `messageId` to the turn's *first* assistant message "so `messageId` stays stable across steps", which is why you get one stamp per turn, not per step. There is no other 1.21 surface that renders a user row: of the 15 `SlotName` entries (`opencode.d.ts:100`) only `session.message.footer` and `session.message.menu` are message-scoped, and the menu is popup-only — its snapshot exists *"when its menu opens"* and is cleared *"once the popup closes"* (`packages/desktop/apps/desktop/src/shell/menus/popup/context.rs:33`, `:49-50`), feeding `PopupHost::menu_footer` (`:21`). User messages do own such a menu (`packages/desktop/crates/session-view/src/timeline/row_build.rs:118-122`), so it is the one user-message-capable surface, and being click-gated it is not a visible row. All of the above was read out of the host source at `v2.6.3` = `af61279…`; it describes that implementation, not a guarantee for future contracts.
- **Stamps do not tick — and a late timestamp still gets drawn.** The host caches settled footers; the source is the slot version itself, *"`0` when no plugin registers that slot (so finished timeline footers stay cached)"* (`packages/desktop/apps/desktop/src/plugin_host/ui/slots.rs:117-121`, `message_footer_version`, at `af61279…`), and this plugin runs no timer, so a settled stamp is drawn once and stays. What re-runs it is the host's own event: `Timeline.Changed` ("Fires when the active session's turn list changes", `opencode.d.ts:10943`) calls `Contribution.Refresh()`, which re-invokes the render — so a `[time unavailable]` under a turn is replaced when the timeline learns that turn's timestamp. Subscription-driven: **no timer, no polling**. The cost, accepted and bounded: one timeline change re-renders every footer of this slot, and an unchanged memo is a documented no-op ("An unchanged frame costs no script call", `:430`), so the work tracks what actually changed. The subscription is also released on `ctx.Disposing`, though that is belt-and-braces: *"Every event source is a signal with `.Connect`, `.Once`, and `.Wait`. Connections end with the half."* ([docs](https://opencode.ai/docs/build/plugins/gui)).
- **The export is still named `-experimental`.** The types live at `@opencode/plugin/gui-experimental/opencode.d.ts`, and the contract header reads "OpenCode plugin contract 1.21: TypeScript ambient declarations for Psychoscript JS plugins." Experimental in name; documented and first-party in substance.
- **Contract rule, verbatim:** *"A host runs a plugin whose contract has the same major version. When the plugin targets a newer minor version than the host, the host still loads it and logs one warning in the console."* (`packages/desktop/crates/opencode-plugin-spec/docs/api.md:13` at `v2.6.3`), and the docs page adds *"A host runs any plugin with the same major version, and a 1.x contract only adds."* This manifest targets `contract = "1.21"`, so a 1.x host runs it. **What a 2.x host does is inference, not documentation:** those lines state only what a host *does* run, and no refusal path is documented anywhere we could find (searching the shipped docs and the binary's strings for `unsupported contract`, `same major version` and `targets contract` surfaced no refusal wording). Treat "a 2.x host will reject this" as unverified — the honest statement is that 1.x is covered and 2.x is undocumented.
- **We believe we are the first consumer of `session.message.footer`.** The first-party plugins shipped at `v2.6.3` do not use it: `packages/desktop/plugins/usage/init.js` (641 lines) contains no `AddSlot` at all, and the only one in `packages/desktop/plugins/debug/init.js` is `:281 ctx.AddSlot({` with `at: "window.bottom",` at `:283`. Upstream therefore owes this plugin no compatibility pass on that slot; if the slot's props shift, expect the stamps to fall to the marker rather than to lie.
- **`[time unavailable]` is a designed failure mode, not a defect** — see [Failure mode](#failure-mode).
- **No upstream endorsement.** "OpenCode" and its timeline layout belong to the OpenCode project; this is an independent plugin and nothing here reflects official roadmap.

## Uninstall

Delete the plugin entry from `opencode.json`. Stamps disappear on the next load; the plugin never wrote anything to your sessions.

## Troubleshooting

**Stamps are exactly N hours off, or they show UTC.** On Desktop 1.1.1 there are two separate causes, and both are host behaviour, not a wrong calculation. (1) The plugin runtime has no host timezone of its own — there is no `Intl` in it (`psychoscript.d.ts:326`) and `Date` is timezone-neutral (`:2420`) — so any zone the plugin cannot resolve is refused with `[time unavailable]` rather than guessed; set `timezone` to `"local"` (resolved per stamp from the host, DST-correct) or to an offset your zone actually holds right now (`-08:00` is Pacific winter, `-07:00` summer). (2) Editing `options` does **not** repaint an already-loaded window. So the fix is: set the value, then **Settings › Extensions › Plugins › Reload** — the click is required, not optional. The plugin's own console line, `[timeline-timestamps] runtime TZ claim: … | derived local offset: … | host I18n: …`, tells you which of the two you are looking at.

## Notes for maintainers

- **Why not `Date`/`Intl` — and what replaced them.** The sandbox's `Date` is timezone-neutral: *"Psychoscript difference: returns a deterministic ISO string rather than a host locale/timezone string"* (`psychoscript.d.ts:2420`), and there is no global `Intl` (`:326`). So a script-side `getHours()` reads a zone that is really UTC, and `new Intl.DateTimeFormat({ timeZone })` can only throw — which is exactly how 0.2.0 turned a UTC-8 user's 19:51 into `[12-16 3:51 AM]`. The plugin now shifts the **instant** by a host-supplied offset and reads **UTC getters**, which are zone-independent: `System.UtcOffset(ms)` — `(ms: number) => number`, "The local time zone's offset from UTC in seconds, at that time" (`opencode.d.ts:10269-10270`, `api.md:407`). The self-check's witness is `I18n.Date(ms, "timeZone")`, and `packages/desktop/crates/opencode-i18n/src/date.rs:226` shows that renderer emits *"The `shortOffset` zone: `GMT+0`, `GMT-7`, `GMT+5:30`"* — the same host path behind the app's own `Today, 10:05 AM` row, which is why agreement with it is worth checking. `stamp-core.js` exposes no local-getter path at all, and the suite sweeps the shipped half for one (`ZONE-SAFE: 0 …`, with its own injected-fixture control).
- **Do not add an `"exports"` field to `package.json`.** A local plugin directory *without* `exports` is the shape that loads the root `plugin.toml` — documented: *"A local plugin directory without `exports` loads the `plugin.toml` at its root."* ([opencode.ai/docs/build/plugins/gui](https://opencode.ai/docs/build/plugins/gui)). Measured on 2.4.1 with `file://` installs: with an `exports` map the app resolved through the package name and silently produced **no GUI** (`server: true` only). Nothing here proves that changed in 2.6.3, and the safe layout costs nothing.
- **Layout:** `init.js` is the window half (`module.exports = plugin.defineWindow(...)`); `stamp-core.js` holds the pure format/zone/decision logic and imports **nothing at all**, which is what keeps it unit-testable; `clock.js` holds the network clock. Sibling `require("./stamp-core")` is first-party house style — `packages/desktop/plugins/usage/init.js` does `require("./limits")`.
- **Tests:** `node test/options.test.cjs` (plain node, zero deps) prints `MODEL-BLIND: 0 hook identifiers` and ends with `PASS <n> assertions, 0 failed`. It never launches the app; it compiles the real files and gives them fake host modules, and it **throws on any host module id the 1.21 host would not hand out** — so a resurrected `solid-js` or `@opencode/plugin/gui` import fails here instead of in the field. Console noise from the deliberate failure tests above the `PASS` line is expected.
- **The audit leg is a class guard with a stated scope, not a formality.** It greps `init.js`, `stamp-core.js`, `clock.js` and `index.ts` for the dotted hook identifiers quoted in `@opencode/plugin@2.6.3`'s own types, plus the three bare hook keys (`evaluate` in `permission.d.ts`, `sdk`/`language` in `aisdk.d.ts`) **only on lines that also carry a hooks-registration context**, because a bare word would fire on prose. So it proves what those four files register; it proves nothing about a fifth file someone forgets to add to the list, and it is not a substitute for the fact that this plugin never receives a hook-registration API in its window half at all. Its positive control runs every time (`AUDIT POSITIVE CONTROL: fires on injected fixture …`) — a run that cannot make the instrument fire does not get to report `MODEL-BLIND: 0`. Any future hook that *reads or rewrites message text* must not touch stamps — keep the model blind to them.
- The `docs/stamps.png` screenshot is from the **legacy 2.4.1 DOM build**. A real 1.1.1 capture needs a running app, which this repo's test harness never starts.

## License

MIT — see [LICENSE](LICENSE).
