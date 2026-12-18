# Decisions

Newest entry at the bottom. One line per decision: `date | who | decided | rejected | because`.

2026-12-17 | architect+coder | ported GUI half to plugin.toml + Psychoscript session.message.footer | rejected keeping DOM-patch + global CSS | because Style/global-CSS and @opencode/plugin/gui were removed in 2.6.x and the footer slot is now first-party documented (contract 1.21)

2026-12-17 | coder | cited the removal that ruling rests on rather than asserting it: packages/gui-plugins/README.md is present at v2.5.1 (68,808 B) and 404 at v2.6.0 and at af61279cc079a90a911258eea4d20790a4ad2ac7, and the current docs state "OpenCode Desktop no longer loads GUI plugins built with the earlier @opencode/plugin/gui SDK, where ./gui-experimental pointed to a prebuilt .cjs bundle. The server ignores that bundle and logs a warning." | rejected leaving "upstream removed it" uncited, and rejected keeping the 2.x-refusal claim as fact | because an uncited removal is a rumour the next reader cannot check, and no refusal path is documented anywhere in the docs or the shipped binary's strings
