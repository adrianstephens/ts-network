// render: NetworkView over nested clusters, in a stub DOM (test/dom.ts). It draws without throwing; every edge drawn in
// every cluster has a finite curve, and one leaving a cluster continues an edge drawn beside the cluster in its parent;
// hovering finds nodes clusters deep; physics inside a nested cluster asks the view where its edges leave.
//   npx ts-node -P test/tsconfig.json test/render.ts
import { container, runFrames } from './dom';
import { Network, Node, ClusterNode } from '../dist/engine';
import { NetworkView, MouseButtons, getClusterEdges } from '../dist/render';
import { float2 } from '@isopodlabs/maths/vector';

let		failures = 0;
function assert(cond: boolean, msg: string) {
	if (!cond)
		throw new Error(msg);
}
async function test(name: string, fn: () => Promise<void>) {
	try {
		await fn();
		console.log('ok  ', name);
	} catch (e) {
		++failures;
		console.log('FAIL', name, (e as Error).message);
	}
}

const finite = (p: float2) => Number.isFinite(p.x) && Number.isFinite(p.y);

// a 4x4 grid; a = {1, 2} inside b = {a, 3, 5} inside c = {b, 6}, and d = {11, 12}, so edges leave clusters at different depths
async function nested() {
	const	net = new Network({layout: {randomSeed: 1}});
	for (let i = 1; i <= 16; i++)
		net.addNode({id: i, label: String(i)});
	for (let i = 0; i < 16; i++) {
		if (i % 4)
			net.addEdge({from: i, to: i + 1});
		if (i >= 4)
			net.addEdge({from: i - 3, to: i + 1});
	}
	await net.layoutNetwork();
	const	n = (id: number) => net.nodes[id];
	const	a = net.cluster([n(1), n(2)], {});
	const	b = net.cluster([a, n(3), n(5)], {});
	const	c = net.cluster([b, n(6)], {});
	const	d = net.cluster([n(11), n(12)], {});
	const	view = new NetworkView(container as unknown as HTMLElement, net);
	view.requestRedraw();
	runFrames();
	return {net, view, n, clusters: [a, b, c, d]};
}

// where the view draws a node, in the canvas element's coordinates
function drawnAt(view: NetworkView, node: Node) {
	let	pos = node.centre;
	for (let cluster = node.parent; cluster; cluster = cluster.parent)
		pos = view.nodeView(cluster).transform!.translated(cluster.centre).transform(pos);
	return view.canvasToDOM(pos);
}

(async () => {
	await test('edges leaving nested clusters join the edges drawn beside them', async () => {
		const	{view, clusters} = await nested();
		for (const scope of [undefined, ...clusters]) {
			for (const edge of scope ? getClusterEdges(scope) : view.topEdges()) {
				const	curve = view.edgeView(edge).type.getCurve(scope);
				assert([0, 0.5, 1].every(t => finite(curve.evaluate(t))), `${edge.id} in ${scope?.id ?? 'top'} is not finite`);

				// the end outside the cluster is drawn where an edge drawn beside the cluster, in its parent, meets it
				if (scope && edge.parent?.connects(scope)) {
					const	end		= view.nodeView(scope).transform!.translated(scope.centre).transform(curve.evaluate(edge.from!.parent === scope ? 1 : 0));
					const	beside	= (scope.parent ? getClusterEdges(scope.parent) : view.topEdges()).filter(other => other.connects(scope)).map(other =>
						view.edgeView(other).type.getCurve(scope.parent).evaluate(other.from === scope ? 0 : 1)
					);
					assert(beside.some(p => p.sub(end).len() < 1e-6), `${edge.id} leaves ${scope.id} at ${end.x},${end.y}, where no edge beside it does`);
				}
			}
		}
	});

	await test('hovering finds nodes inside nested clusters', async () => {
		const	{view, n} = await nested();
		for (const id of [1, 3, 6, 11, 16]) {
			const	pos = drawnAt(view, n(id));
			view.mousemove(pos.x, pos.y, new MouseButtons);
			assert(view.over === n(id), `found ${view.over?.id} at node ${id}`);
		}
	});

	await test('physics inside a nested cluster', async () => {
		const	{net, view, clusters: [a]} = await nested();
		net.emit('initPhysics', a.id, false);
		runFrames(20);
		assert(Object.values(net.nodes).every(node => finite(node.centre)), 'a node moved to a non-finite position');
		assert(Object.values(a.children).every(node => !(node instanceof ClusterNode) || finite(node.centre)), 'a child is not finite');
		view.dispose();
	});

	if (failures)
		process.exit(1);
})();
