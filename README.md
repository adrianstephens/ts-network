# @isopodlabs/network

Networks of nodes and edges: automatic layout, force-directed physics, clustering, and a canvas renderer with interaction.
It began as a TypeScript port of the ideas in [vis-network](https://github.com/visjs/vis-network), restructured so that the
layout/physics engine and the renderer can run in different places (e.g. a VS Code extension host and its webview).

## Modules

### `@isopodlabs/network/engine`
DOM-free; runs in node or a worker.

- `Network`: the model. `addNode`, `addEdge`, `updateNode`, `updateEdge`, `removeNode`, `removeEdge`, `cluster`,
  `layoutNetwork()`, and an event bus (`on`, `once`, `emit`, `request`).
- Layout: Kamada–Kawai (`improvedLayout`) or hierarchical (`layout.hierarchical`), seeded by `layout.randomSeed`.
- Physics (`PhysicsEngine`, driven by the `initPhysics`, `stepSimulation`, `stabilized`, `stepDone` events): Barnes–Hut,
  repulsion, hierarchical repulsion and ForceAtlas2 solvers, with springs and central gravity.
- Clusters: `ClusterNode` and `ClusterEdge`, plus `clusterByHubsize`, `clusterByConnection`, `clusterByEdgeCount`.

### `@isopodlabs/network/render`
Needs a DOM. `Network` here is the drawing side: it renders nodes, edges, arrows and labels into a canvas, and handles
zoom, pan, hover, selection and dragging. It also defines the option, event and id types shared with the engine.

### `@isopodlabs/network/canvas`
Canvas helpers used by the renderer: shapes, SVG paths, shadows, fills and strokes, colours, and marked-up text layout.

## Using the two halves together

The engine and the renderer keep their own copies of the model and talk through events. The engine sends `update`
messages (changed/removed nodes and edges, including positions). The renderer answers requests that need a canvas:
`sizes` (measured node sizes), `edgePos` and `selected`. For a working wiring, see the `modules` VS Code extension
(`src/Visualizer.tsx` and `webview/Visualizer2.ts`).
