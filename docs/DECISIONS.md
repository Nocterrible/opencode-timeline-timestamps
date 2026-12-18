# Decisions

Newest entry at the bottom. One line per decision: `date | who | decided | rejected | because`.

2026-12-17 | architect+coder | ported GUI half to plugin.toml + Psychoscript session.message.footer | rejected keeping DOM-patch + global CSS | because Style/global-CSS and @opencode/plugin/gui were removed in 2.6.x and the footer slot is now first-party documented (contract 1.21)
