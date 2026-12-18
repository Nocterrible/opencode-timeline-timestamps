import { Plugin } from "@opencode/plugin"

// Server half. This plugin is display-only: the window half contributes the
// session.message.footer slot and the model never sees the stamps. The server
// half exists so the desktop app lists the plugin and loads its GUI half.
export default Plugin.define({
  id: "timeline-timestamps",
  async setup() {},
})