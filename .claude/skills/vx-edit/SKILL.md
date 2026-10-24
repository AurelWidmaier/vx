---
name: vx-edit
description: Edit or create a video in VX Studio (the user's own video editor) through the vx-studio MCP tools – cutting clips, captions, titles, transitions, music, motion graphics. Use whenever the user asks to cut, edit, assemble, caption or add motion graphics to a video in VX Studio.
---

# Editing in VX Studio

VX Studio runs on the user's computer and exposes its editor through the **vx-studio** MCP server
(Menu → "Connect Claude" in the app). All edits happen live in the open project and stay editable.

1. Call `vx_editing_guide` first. It contains the full workflow, craft rules for short-form and 16:9 video,
   motion graphic design rules and the user's saved style preferences. Follow it.
2. If the vx-studio tools are missing, tell the user to start VX Studio, switch on "Claude access" and connect
   it (`claude mcp add … vx-studio …`, see the app dialog), then start a new session.
3. For motion graphics read `vx_motion_api` and look at `vx_motion_templates` before writing a script.

The guide itself lives in the app repository at `src/ai/editing-guide.md`; keep this skill short so the guide
stays the single source of truth.
