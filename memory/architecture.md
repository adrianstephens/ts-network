---
name: architecture
description: Where this package came from, how the engine/renderer split works now, and the agreed plan to change it
metadata:
  type: project
---

Extracted on 2026-12-06 from `vscode-extensions/modules` (branch `baseline-cleanup`, after commit 2e50ad4):
`src/Network.ts` became `src/engine.ts`, `webview/Network.ts` became `src/render.ts`, and `webview/Canvas.ts`
became `src/canvas.ts`. Only import paths changed; the extraction was agreed as "move as-is first, restructure second".

Current shape: the engine (model, layout, physics, clusters) ran in the VS Code extension host, and the renderer ran
in the webview. Each side keeps its own Node/Edge/Network model, synced by `update` events. Physics stepped at 60Hz in
the host and posted every position to the webview each frame. Canvas-only facts reach the engine through `request`
round trips (`sizes`, `edgePos`, `selected`).

**Why change it:** the extension host is shared by all extensions, the per-frame postMessage traffic scales with
node count, and the duplicated model has to be kept in sync by hand.

**How to apply:** the agreed next step (the user's "step 2") is to run the engine in the webview (optionally in a
Web Worker) and delete the duplicate model. The extension host then sends only graph data (setGraph/patch/options)
and receives meaningful events (activate, expand, delete, selectionChanged). Keep `engine` DOM-free so
`test/engine.ts` can run it headless.

Known issues at extraction: `request()` throws if no handler is registered (both sides). In the modules extension,
the `edgePos` RPC drops its `(edge, from)` arguments, which breaks physics inside a cluster.
