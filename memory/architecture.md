---
name: architecture
description: Where this package came from, and how the engine (model) and NetworkView (canvas) divide the work
metadata:
  type: project
---

Extracted on 2026-12-06 from `vscode-extensions/modules`: `src/Network.ts` became `src/engine.ts`, `webview/Network.ts`
became `src/render.ts`, `webview/Canvas.ts` became `src/canvas.ts`. It was then restructured (the user's "step 2"):
the engine used to run in the extension host with a duplicate model in the webview, synced per physics frame.

**Now:** one model. `engine.Network` (DOM-free, tested headless by `test/engine.ts`) holds nodes, edges, clusters,
layout and physics. `render.NetworkView` draws a `Network` and handles interaction, keeping only drawing state per
engine object in WeakMaps (`NodeView`, `EdgeView`), rebuilt when the engine replaces a node's or edge's `options`.
The view writes each node's measured `size`/`radius` onto the engine node during bounds updates, answers the
engine's synchronous `edgePos` request (border crossing of cluster edges; the engine falls back to the curve end),
and runs the physics loop on requestAnimationFrame from `stabilized`/`stepDone`. Both share the engine's event bus.

**Why:** the extension host is shared by all extensions, per-frame postMessage traffic scaled with node count, and
the duplicated model had to be kept in sync by hand.

**How to apply:** a host (e.g. the modules extension) sends graph data (`setGraph`, `patch`) and commands
(`clusterSelected`, `unclusterSelected`, `deleteSelected`) to a `NetworkView`; nothing per-frame crosses. Keep the
engine DOM-free at runtime (type-only imports from render). A Web Worker for physics was optional and not done.
Only `setGraph` lays out; `patch` places each new node without a `pos` an edge's spring length from a neighbour
already placed in its space (or that neighbour's cluster there), so a host may start from an empty graph and grow it by patches.

Clusters can come from data (`NodeCreate.cluster`, possibly empty, scale 1 by default; `parent` puts a node in one).
`arrange` stacks children by `order` from their measured sizes; the view calls `ClusterNode.arrange()` in every
bounds update, so it overrides layout, physics and drags (dragging an arranged child drags the cluster). Per-edge
`seeThrough` draws an edge whole in the innermost common cluster instead of via its cluster edges (which still carry
physics, and are drawn only if some leaf below them doesn't see through); `fromAngle`/`toAngle` are in turns (0..1),
chosen by the user so they can later express ordering. ClusterEdges drop these per-end options.
Angles also steer layout: SpringSolver gives a simulated edge (or the leaves under a ClusterEdge) that has angles a
directional spring instead of the isotropic one, pulling the far end's box a spring length beyond the near end's box
along the angle, applied to the nodes at that level holding the ends; patch placement starts a node along the angle
too (`heading`). Perimeter edges drop angles. Only SpringSolver (barnesHut, repulsion) does this, not the others.
`arrange.align: 'stretch'` widens rows via `NodeShape.stretch`, which every measure sets (so it can't go stale).
Repulsion treats nodes as points; `modelOptions.avoidOverlap > 0` adds an OverlapSolver pushing boxes (node.size) apart.
Headless checks: `setGraph` stabilises on timers, not animation frames, so await 'stabilized' before inspecting.

Option and event types still live in `render.ts`, imported type-only by the engine.

**Clusters nest.** A cluster's children live in its own space (centred on it, scaled up by 1 / `scale`), so nesting
shrinks a whole subtree; opening keeps children where they are drawn, which restores original positions only when
clusters are opened in the reverse order of creation. Cluster edges are never maintained incrementally:
`Network.updateClusterEdges` rebuilds them all after any change (cluster, open, remove, add across a border). An edge
whose ends are not siblings hangs from the cluster edge between its ends lifted one level towards their innermost
common cluster, recursively; one cluster edge per unordered pair, reused so ids and views survive. Ends can be lifted
unevenly, so the edge drawn beside a cluster for an edge leaving it may be several parents up (`NetworkView.crossing`).
`test/render.ts` checks drawing in a stub DOM (`test/dom.ts`); `npm run build` is incremental, so a hand-edited `dist`
survives it.
