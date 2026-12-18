# Decisions

Newest entry at the bottom. One line per decision: `date | who | decided | rejected | because`.

2026-12-17 | architect+coder | ported GUI half to plugin.toml + Psychoscript session.message.footer | rejected keeping DOM-patch + global CSS | because Style/global-CSS and @opencode/plugin/gui were removed in 2.6.x and the footer slot is now first-party documented (contract 1.21)

2026-12-17 | coder | cited the removal that ruling rests on rather than asserting it: packages/gui-plugins/README.md is present at v2.5.1 (68,808 B) and 404 at v2.6.0 and at af61279cc079a90a911258eea4d20790a4ad2ac7, and the current docs state "OpenCode Desktop no longer loads GUI plugins built with the earlier @opencode/plugin/gui SDK, where ./gui-experimental pointed to a prebuilt .cjs bundle. The server ignores that bundle and logs a warning." | rejected leaving "upstream removed it" uncited, and rejected keeping the 2.x-refusal claim as fact | because an uncited removal is a rumour the next reader cannot check, and no refusal path is documented anywhere in the docs or the shipped binary's strings

2026-12-17 | architect+coder | render local time by shifting the instant with host System.UtcOffset and reading UTC getters | rejected Intl/IANA and script-side Date getters | because Psychoscript exposes no Intl (psychoscript.d.ts:326) and the sandbox Date is TZ-neutral, which made "local" silently render UTC

2026-12-17 | coder | refused every unresolvable timezone with the loud marker and one console.error, deleting the partsReader-null-falls-back-to-local path | rejected keeping IANA names as accepted-but-degraded, and rejected carrying the legacy-parity sweep whose baseline was the script-local getter | because the bug was a silent substitution of another zone, and a test baseline built on the falsified mechanism would have pinned the bug into the suite

2026-12-17 | coder | documented that options changes do not hot-apply to the window half on 1.1.1 (server took the new value, window kept the old reader; /api/location/reload recomputes revision without fingerprinting content) | rejected keeping the 0.1.x comment claiming the host reloads the plugin when options change | because the comment was measured false today, and an ops instruction a user cannot rely on costs them a debugging session we already paid for

2026-12-17 | architect+coder | left-align the footer stamp as a bare ui.text (own line under host meta) | rejected inline placement and rejected padding compensation | because the footer slot is a sibling column with the lane height fixed before plugin content exists (tail.rs:132-135,347-349) and lengths are host-scaled logical points

2026-12-17 | architect+owner | label the footer stamp with a fixed literal prefix (shipped as "assistant turn end: ") and left-align it | rejected a bare timestamp and rejected a configurable label | because an unlabeled time above a right-aligned user bubble is read as the user's, and one label keeps the option surface honest

2026-12-17 | owner | label wording assistant turn end: replaces reply | rejected a configurable label | owner's wording choice

2026-12-17 | docs-lane | corrected README/CHANGELOG placement, citation, console-visibility and history wording (D1-D6: placement is host-layout-derived and not pixel-verified, full repo paths, live-verified log lines, unreleased-version history, dated screenshots) | rejected restating placement as measured fact and rejected citing short paths | because a doc that cites a snapshot or overstates a measurement teaches the next reader a fiction

2026-12-17 | owner | relabel the footer "assistant turn start:" and document the anchor as the turn's first assistant message | rejected computing a true turn end from message data | because a per-session fetch costs every user forever for one word, and start is the more useful number when scanning an overnight session

2026-12-18 | owner | label the footer "assistant turn end:" backed by a computed end read from message rows (max assistant time.completed from the anchor to the next user row, via the host Server service; renders nothing when the end cannot be read) | rejected keeping "assistant turn start:" as the anchor hedge (reverses the 2026-12-17 line above, which stays as written) | because on his own fixture the hedge was 33 minutes (1971.6 s) from the truth

2026-12-18 | architect+reviewer | accepted render-nothing caching and the 1000-row cap as documented residue | rejected a bounded retry this wave | because a retry loop against a permanently failing read is worse than a missing stamp

2026-12-18 | architect+coder | the turn-end path encoder is total by design: the host's `Server.EncodeUri` is preferred, and the hand-rolled fallback emits CESU-8-style `%XX` triplets for every above-BMP character, well-formed surrogate pairs included | rejected exact 4-byte UTF-8 in the fallback, and rejected letting it throw on a stray surrogate | because the only inputs are host ids and opaque cursor tokens, the fallback runs only where the host lacks `EncodeUri`, and a throw on the render path permanently kills that message's footer until the plugin reloads

2026-12-18 | architect+reviewer | the citation drift guard checks both sides of every registered pair - the cited line still carries its marker AND the citing line still carries the reference | rejected a repo-wide citation sweep, and rejected claiming the guard catches citations nobody registered | because an unregistered citation cannot be caught by a table of registered ones, and a guard that reports coverage it does not have is worse than no guard at all

2026-12-18 | architect | shipped 0.2.3 after two SHIP-WITH-FIXES gates with no third gate | re-reviewing the final unit (citations, counts, comments, and assertions pinning existing behaviour) | under the fleet's consolidated-packet rule a re-gate fires for behavioural change, and that unit changed no behaviour; the waiver is recorded here rather than left looking like a skipped step
