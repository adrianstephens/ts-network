// render: NetworkView over nested clusters, in a stub DOM (test/dom.ts). It draws without throwing; every edge drawn in
// every cluster has a finite curve, and one leaving a cluster continues an edge drawn beside the cluster in its parent;
// hovering finds nodes clusters deep; physics inside a nested cluster asks the view where its edges leave.
//   npx ts-node -P test/tsconfig.json test/render.ts
import { container, runFrames } from './dom';
import { Network, Node, Edge, ClusterNode } from '../dist/engine';
import { NetworkView, MouseButtons, getClusterEdges, EdgeTypeId } from '../dist/render';
import { float2, normalise } from '@isopodlabs/maths/vector';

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

// Lists L = [a, b, c] and M = [m, x], and T alone. a, b and x see through the lists to T, M and a, leaving to the right;
// c does not see through L
async function lists() {
	const	net = new Network({layout: {randomSeed: 1}, nodes: {shape: 'box'}});
	net.addNode({id: 'L', pos: {x: 0, y: 0}, cluster: {arrange: {type: 'column'}}});
	net.addNode({id: 'M', pos: {x: 300, y: -100}, cluster: {arrange: {type: 'column'}}});
	for (const [id, parent, order] of [['c', 'L', 2], ['a', 'L', 0], ['b', 'L', 1], ['m', 'M', 0], ['x', 'M', 1]] as const)
		net.addNode({id, parent, order, label: `row ${id}`});
	net.addNode({id: 'T', pos: {x: 200, y: 200}, label: 'T'});
	net.addEdge({from: 'a', to: 'T', seeThrough: true, fromAngle: 0});
	net.addEdge({from: 'b', to: 'M', seeThrough: true, fromAngle: 0});
	net.addEdge({from: 'c', to: 'T'});
	net.addEdge({from: 'x', to: 'a', seeThrough: true, fromAngle: 0});
	const	view = new NetworkView(container as unknown as HTMLElement, net);
	view.measure();
	return {net, view};
}

// where a curve in the top level's space meets `node`'s border, it is the node's border distance from its drawn centre
function onBorder(view: NetworkView, node: Node, pos: float2) {
	const	d = pos.sub(drawn(node));
	return Math.abs(d.len() - view.distanceToBorder(node, d.scale(1 / d.len())) * drawnScale(node)) < 0.5;
}

function drawn(node: Node) {
	let	pos = node.centre;
	for (let cluster = node.parent; cluster; cluster = cluster.parent)
		pos = cluster.centre.add(pos.scale(cluster.options.scale));
	return pos;
}

function drawnScale(node: Node) {
	let	scale = 1;
	for (let cluster = node.parent; cluster; cluster = cluster.parent)
		scale *= cluster.options.scale;
	return scale;
}

const ids = (edges: Edge[]) => edges.map(edge => edge.id).sort().join();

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

	await test('an arranged cluster stacks its children in order, by their measured sizes, inside it', async () => {
		const	{net, view} = await lists();
		const	[a, b, c] = ['a', 'b', 'c'].map(id => net.nodes[id]);
		const	box = (node: Node) => view.nodeView(node).boundingBox;
		assert(box(a).max.y <= box(b).min.y + 1e-9 && box(b).max.y <= box(c).min.y + 1e-9, 'the rows are not stacked a, b, c');
		const	list = view.nodeView(net.nodes.L).boundingBox;
		assert([a, b, c].every(row => list.encompasses(new float2.extent(drawn(row).sub(row.size.scale(0.5)), drawn(row).add(row.size.scale(0.5))))), 'a row is outside its list');
	});

	await test('a stretching arrangement makes its rows as wide as the widest', async () => {
		const	{net, view} = await lists();
		(net.nodes.L as ClusterNode).options.arrange = {type: 'column', align: 'stretch'};
		view.measure();
		const	widths = ['a', 'b', 'c'].map(id => net.nodes[id].size.x);
		assert(widths.every(width => width === widths[0]), `the rows are ${widths} wide`);
		net.updateNode({id: 'c', label: 'row c, now longer'});
		view.measure();
		assert(net.nodes.a.size.x === net.nodes.c.size.x && net.nodes.a.size.x > widths[0], 'the rows do not follow the widest');
		(net.nodes.L as ClusterNode).options.arrange = {type: 'column'};
		view.measure();
		assert(net.nodes.a.size.x === widths[0], 'unstretched, a row stays stretched');
		view.dispose();
	});

	await test('edges that see through clusters are drawn whole, from where they leave at their angle', async () => {
		const	{net, view} = await lists();
		const	through	= view.seeThroughEdges();
		assert(ids(through.get(undefined) ?? []) === 'a->T,b->M,x->a', `the top level draws ${ids(through.get(undefined) ?? [])} whole`);
		assert(ids(getClusterEdges(net.nodes.L as ClusterNode)) === 'c->T', `L draws ${ids(getClusterEdges(net.nodes.L as ClusterNode))}`);
		assert(ids(view.topEdges()) === 'clusterEdge:L->T', `the top level draws ${ids(view.topEdges())} through borders`);

		for (const edge of through.get(undefined)!) {
			const	curve	= view.edgeView(edge).type.getCurve(undefined);
			const	from	= edge.from!, to = edge.to!;
			assert(Math.abs(curve.evaluate(0).y - drawn(from).y) < 1e-9 && onBorder(view, from, curve.evaluate(0)), `${edge.id} does not leave ${from.id} to the right`);
			assert(normalise(curve.tangent(0)).sub(float2(1, 0)).len() < 1e-9, `${edge.id} does not head right`);
			assert(onBorder(view, to, curve.evaluate(1)), `${edge.id} does not end on ${to.id}'s border`);
		}
		view.requestRedraw();
		runFrames();
		view.dispose();
	});

	// leaves A downwards (a quarter turn), and arrives at B from its left (half a turn)
	await test('edges leave and arrive along their angles', async () => {
		const	net = new Network({nodes: {shape: 'box'}});
		const	a	= net.addNode({id: 'A', label: 'A'});
		const	b	= net.addNode({id: 'B', pos: {x: 200, y: 150}, label: 'B'});
		const	edge = net.addEdge({from: 'A', to: 'B', fromAngle: 0.25, toAngle: 0.5});
		const	view = new NetworkView(container as unknown as HTMLElement, net);
		view.measure();
		const	curve = view.edgeView(edge).type.getCurve(undefined);
		assert(Math.abs(curve.evaluate(0).x - a.centre.x) < 1e-9 && onBorder(view, a, curve.evaluate(0)), 'it does not leave below A');
		assert(normalise(curve.tangent(0)).sub(float2(0, 1)).len() < 1e-9, 'it does not leave downwards');
		assert(Math.abs(curve.evaluate(1).y - b.centre.y) < 1e-9 && onBorder(view, b, curve.evaluate(1)) && curve.evaluate(1).x < b.centre.x, 'it does not arrive at the left of B');
		assert(normalise(curve.tangent(1)).sub(float2(1, 0)).len() < 1e-9, 'it does not arrive heading right');
		view.dispose();
	});

	await test('a patch may remove a cluster with the nodes in it', async () => {
		const	{net, view} = await lists();
		view.patch([], ['L', 'a', 'b', 'c'], [], []);
		assert(!['L', 'a', 'b', 'c'].some(id => net.nodes[id]) && !Object.values(net.edges).some(edge => !net.nodes[edge.from!.id] || !net.nodes[edge.to!.id]), 'something of L is left');
		view.dispose();
	});

	await test('dragging a node its cluster arranges moves the cluster', async () => {
		const	{net, view} = await lists();
		const	row		= net.nodes.a;
		const	list	= net.nodes.L.centre.dup(), local = row.centre.dup();
		const	pos		= view.canvasToDOM(drawn(row));
		const	held	= new MouseButtons;
		held.buttons	= 1 << MouseButtons.PRIMARY;
		view.mousemove(pos.x, pos.y, new MouseButtons);
		view.mousemove(pos.x, pos.y, held);
		view.mousemove(pos.x + 20, pos.y + 10, held);
		const	moved	= net.nodes.L.centre.sub(list).scale(view.transform.scale);
		assert(moved.sub(float2(20, 10)).len() < 1e-9, `the list moved ${moved.x},${moved.y}`);
		assert(row.centre.sub(local).len() < 1e-9, 'the row moved in its list');
		view.dispose();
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

	// 24 leaves 1, in c, downwards; 25 is reached from the left of 16
	await test('patched-in nodes start the way their edge\'s angles say', async () => {
		const	{net, view, clusters: [, , c]} = await nested();
		view.patch([{id: 24}, {id: 25}], [], [{from: 1, to: 24, fromAngle: 0.25}, {from: 25, to: 16, toAngle: 0.5}], []);
		for (const [id, anchor, way] of [[24, c, float2(0, 150)], [25, net.nodes[16], float2(-150, 0)]] as const) {
			const	off = net.nodes[id].centre.sub(anchor.centre).sub(way).len();
			assert(off < 1e-6, `${id} starts ${off} from ${way.x},${way.y} off ${anchor.id}`);
		}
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
