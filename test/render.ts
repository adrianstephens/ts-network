// render: NetworkView over nested clusters, in a stub DOM (test/dom.ts). It draws without throwing; every edge drawn in
// every cluster has a finite curve, and one leaving a cluster continues an edge drawn beside the cluster in its parent;
// hovering finds nodes clusters deep; physics inside a nested cluster asks the view where its edges leave.
//   npx ts-node -P test/tsconfig.json test/render.ts
import { container, runFrames } from './dom';
import { Network, Node, ClusterNode } from '../dist/engine';
import { NetworkView, MouseButtons, getClusterEdges, EdgeTypeId } from '../dist/render';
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
async function nested(type: EdgeTypeId = 'dynamic') {
	const	net = new Network({layout: {randomSeed: 1}, edges: {type}});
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

	// An end not on a node drawn in the cluster is on its border, so heads in, toward its centre: the origin of its space
	await test('edges head away from the nodes they join, and into the clusters they leave', async () => {
		for (const type of ['dynamic', 'continuous', 'curvedCW', 'straightCross'] as const) {
			const	{view, clusters} = await nested(type);
			for (const scope of [undefined, ...clusters]) {
				for (const edge of scope ? getClusterEdges(scope) : view.topEdges()) {
					const	curve	= view.edgeView(edge).type.getCurve(scope);
					const	away	= (end: Node, pos: float2, dir: float2) => end.parent === scope ? dir.dot(pos.sub(end.centre)) : -dir.dot(pos);
					assert(away(edge.from!, curve.evaluate(0), curve.tangent(0)) > 0, `${type} ${edge.id} in ${scope?.id ?? 'top'} turns back at its start`);
					assert(away(edge.to!, curve.evaluate(1), curve.tangent(1).neg()) > 0, `${type} ${edge.id} in ${scope?.id ?? 'top'} turns back at its end`);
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

	await test('clustering a selection takes only the nodes at the level of the first selected', async () => {
		// 3 and 5 are in b, 1 is in a, 15 and 16 are at the top
		for (const [ids, children, inB] of [[[3, 1, 16, 5], '3,5', true], [[16, 3, 15, 1], '15,16', false]] as const) {
			const	{net, view, clusters: [, b]} = await nested();
			for (const id of ids)
				view.select(id);
			view.clusterSelected({});
			const	cluster = net.nodes[ids[0]].parent!;
			assert(cluster.parent === (inB ? b : undefined), `the cluster of ${ids} is in ${cluster.parent?.id ?? 'top'}`);
			assert(Object.keys(cluster.children).join() === children, `the cluster of ${ids} holds ${Object.keys(cluster.children)}`);
			view.dispose();
		}
	});

	// 20 joins 16, 21 joins 20, 22 joins 1, which is in c (through b and a), and 23 joins nothing
	await test('patched-in nodes start beside the neighbours they join', async () => {
		const	{net, view, clusters: [, , c]} = await nested();
		view.patch([{id: 20}, {id: 21}, {id: 22}, {id: 23}], [], [{from: 16, to: 20}, {from: 20, to: 21}, {from: 1, to: 22}], []);
		for (const [id, anchor] of [[20, net.nodes[16]], [21, net.nodes[20]], [22, c]] as const) {
			const	gap = net.nodes[id].centre.sub(anchor.centre).len();
			assert(Math.abs(gap - 150) < 1e-6, `${id} starts ${gap} from ${anchor.id}`);
		}
		const	tops = view.topNodes().map(node => node.centre);
		assert(tops.every(finite) && tops.every((p, i) => tops.every((q, j) => i === j || p.sub(q).len() > 0)), 'two nodes start in one place');
		view.dispose();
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
