// engine: runs headless in node (no DOM); a seeded layout is deterministic and puts every node somewhere finite and distinct;
// physics started with stabilization reports 'stabilized' and leaves positions finite.
//   npx ts-node -P test/tsconfig.json test/engine.ts
import { Network, Node, ClusterNode, ClusterEdge, fromSpace } from '../dist/engine';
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

function grid(n: number, m: number, seed = 1) {
	const	net = new Network({layout: {randomSeed: seed}});
	for (let i = 0; i < n * m; i++)
		net.addNode({id: i + 1});
	for (let i = 0; i < n * m; i++) {
		if (i % m)
			net.addEdge({from: i, to: i + 1});
		if (i >= m)
			net.addEdge({from: i - m + 1, to: i + 1});
	}
	return net;
}

const positions = (net: Network) => Object.values(net.nodes).map(node => [node.centre.x, node.centre.y]);

function checkPlaced(net: Network) {
	const	pos = positions(net);
	assert(pos.every(p => p.every(Number.isFinite)), 'non-finite position');
	assert(new Set(pos.map(p => p.join())).size === pos.length, 'two nodes share a position');
}

const ancestors = (node: Node) => {
	const list: Node[] = [];
	for (let p = node.parent; p; p = p.parent)
		list.push(p);
	return list;
};

// An edge whose ends are not siblings hangs from the cluster edge between its ends lifted one level towards the
// cluster containing both (an end already in that cluster stays put), and so on until the ends are siblings
function checkClusterEdges(net: Network) {
	for (const edge of Object.values(net.edges)) {
		const	from = edge.from!, to = edge.to!;
		assert(!!net.nodes[from.id] && !!net.nodes[to.id], `${edge.id} ends at a node not in the network`);
		assert(!ancestors(from).includes(to) && !ancestors(to).includes(from), `${edge.id} joins a node to its own cluster`);
		if (edge instanceof ClusterEdge) {
			assert(Object.keys(edge.children).length > 0, `${edge.id} stands for no edges`);
			for (const child of Object.values(edge.children))
				assert(child.parent === edge && net.edges[child.id] === child, `${edge.id} has a stray child ${child.id}`);
			for (const end of [from, to]) {
				if (end instanceof ClusterNode)
					assert(end.edges.includes(edge), `${end.id} does not list ${edge.id}`);
			}
		}
		if (from.parent === to.parent) {
			assert(!edge.parent, `${edge.id} joins siblings but has a parent`);
		} else {
			const	scope	= ancestors(from).find(p => ancestors(to).includes(p));
			const	lift	= (end: Node) => end.parent === scope ? end : end.parent!;
			const	parent	= edge.parent;
			assert(!!parent && net.edges[parent.id] === parent, `${edge.id} crosses a cluster border but has no parent`);
			assert(new Set([parent!.from, parent!.to]).size === 2 && [parent!.from, parent!.to].every(end => end === lift(from) || end === lift(to)),
				`${edge.id} hangs from ${parent!.id}, not from the edge between ${lift(from).id} and ${lift(to).id}`);
		}
	}
	for (const node of Object.values(net.nodes)) {
		if (node instanceof ClusterNode) {
			for (const child of Object.values(node.children))
				assert(child.parent === node && net.nodes[child.id] === child, `${node.id} has a stray child ${child.id}`);
		}
		if (node.parent)
			assert(node.parent.children[node.id] === node, `${node.id} is not among its cluster's children`);
	}
}

(async () => {
	await test('layout places every node', async () => {
		const	net = grid(5, 5);
		await net.layoutNetwork();
		checkPlaced(net);
	});

	await test('layout is deterministic for a seed', async () => {
		const	a = grid(5, 5), b = grid(5, 5);
		await a.layoutNetwork();
		await b.layoutNetwork();
		assert(JSON.stringify(positions(a)) === JSON.stringify(positions(b)), 'same seed, different layout');
	});

	await test('physics stabilizes', async () => {
		const	net = grid(4, 4);
		await net.layoutNetwork();
		const	stabilized = new Promise<boolean>(resolve => net.once('stabilized', resolve));
		net.emit('initPhysics', undefined, true);
		await stabilized;
		checkPlaced(net);
	});

	await test('removing a node removes its edges', async () => {
		const	net = grid(3, 3);
		net.removeNode(5);
		assert(Object.values(net.edges).every(edge => edge.from!.id !== 5 && edge.to!.id !== 5), 'an edge still ends at the removed node');
		assert(Object.values(net.nodes).every(node => node.edges.every(edge => net.edges[edge.id] === edge)), 'a node still holds a removed edge');
	});

	// with no renderer to answer 'edgePos', edges leaving the cluster are anchored where their curves end
	await test('physics runs inside a cluster headless', async () => {
		const	net = grid(3, 3);
		await net.layoutNetwork();
		const	cluster = net.cluster([1, 2, 4, 5].map(id => net.nodes[id]), {});
		const	stabilized = new Promise<boolean>(resolve => net.once('stabilized', resolve));
		net.emit('initPhysics', cluster.id, false);
		await stabilized;
		net.emit('stepSimulation');
		checkPlaced(net);
	});

	await test('nested clusters keep consistent cluster edges', async () => {
		const	net = grid(4, 4);
		const	n = (id: number) => net.nodes[id];
		const	a = net.cluster([n(1), n(2)], {});
		checkClusterEdges(net);
		const	b = net.cluster([a, n(3), n(5)], {});
		checkClusterEdges(net);
		net.cluster([b, n(6)], {});
		checkClusterEdges(net);
		net.cluster([n(11), n(12)], {});
		checkClusterEdges(net);
	});

	// opening keeps children where they are drawn, so only opening in the reverse order puts every node back where it was
	for (const order of ['inner first', 'reverse']) {
		await test(`opening nested clusters, ${order}, restores the graph`, async () => {
			const	net = grid(4, 4);
			await net.layoutNetwork();
			const	before = positions(net);
			const	n = (id: number) => net.nodes[id];
			const	a = net.cluster([n(1), n(2)], {});
			const	b = net.cluster([a, n(3), n(5)], {});
			const	c = net.cluster([b, n(6)], {});
			for (const cluster of order === 'reverse' ? [c, b, a] : [b, c, a]) {
				cluster.open(net);
				checkClusterEdges(net);
			}
			assert(Object.values(net.edges).every(edge => !(edge instanceof ClusterEdge) && !edge.parent), 'cluster edges remain');
			assert(Object.values(net.nodes).every(node => !node.parent), 'a node is still in a cluster');
			if (order === 'reverse') {
				const	after = positions(net);
				assert(before.every((p, i) => Math.hypot(p[0] - after[i][0], p[1] - after[i][1]) < 1e-9), 'positions moved');
			}
		});
	}

	await test('removing a node from a nested cluster', async () => {
		const	net = grid(4, 4);
		const	n = (id: number) => net.nodes[id];
		const	a = net.cluster([n(1), n(2), n(6)], {});
		net.cluster([a, n(3)], {});
		a.removeNode(net, n(2));
		checkClusterEdges(net);
		net.removeNode(6);
		checkClusterEdges(net);
	});

	await test('physics runs inside a nested cluster headless', async () => {
		const	net = grid(4, 4);
		await net.layoutNetwork();
		const	n = (id: number) => net.nodes[id];
		const	a = net.cluster([n(1), n(2), n(5), n(6)], {});
		net.cluster([a, n(3), n(7)], {});
		const	stabilized = new Promise<boolean>(resolve => net.once('stabilized', resolve));
		net.emit('initPhysics', a.id, false);
		await stabilized;
		net.emit('stepSimulation');
		checkPlaced(net);
	});

	await test('nodes made with a parent go in it, and a cluster made from data may start empty', async () => {
		const	net		= new Network({});
		const	list	= net.addNode({id: 'list', cluster: {arrange: {type: 'column'}}});
		assert(list instanceof ClusterNode && !Object.keys(list.children).length && list.options.scale === 1, 'the cluster is not empty and full size');
		const	row		= net.addNode({id: 'row', parent: 'list', pos: {x: 1, y: 2}});
		net.addNode({id: 'out'});
		net.addEdge({from: 'row', to: 'out'});
		assert(row.parent === list && (list as ClusterNode).children.row === row && row.centre.x === 1 && row.centre.y === 2, 'the row is not in the cluster where it was put');
		checkClusterEdges(net);
		assert(net.edges['row->out'].parent?.connects(list) === true, 'the edge leaving the cluster does not hang from its cluster edge');
	});

	await test('a node given a new parent moves into it, staying where it is drawn', async () => {
		const	net		= new Network({});
		const	outer	= net.addNode({id: 'outer', pos: {x: 100, y: 0}, cluster: {scale: 0.5}}) as ClusterNode;
		const	inner	= net.addNode({id: 'inner', parent: 'outer', pos: {x: 10, y: 10}, cluster: {scale: 0.5}}) as ClusterNode;
		const	node	= net.addNode({id: 'node', pos: {x: 110, y: 20}});
		net.addNode({id: 'other'});
		net.addEdge({from: 'node', to: 'other'});
		for (const parent of [inner, outer, undefined]) {
			net.updateNode({id: 'node', parent: parent?.id});
			const	drawn = fromSpace(node.parent, node.centre);
			assert(node.parent === parent && (!parent || parent.children.node === node), `node is not in ${parent?.id ?? 'the top level'}`);
			assert(drawn.sub(float2(110, 20)).len() < 1e-9, `node moved to ${drawn.x},${drawn.y} going into ${parent?.id ?? 'the top level'}`);
			checkClusterEdges(net);
		}
	});

	// b is first by order, a second, and c, with none, last; each child is measured as the renderer would
	await test('an arranged cluster stacks its children in order, aligned, and pins them', async () => {
		for (const type of ['column', 'row'] as const) {
			const	net		= new Network({});
			const	list	= net.addNode({id: 'list', cluster: {arrange: {type, gap: 5}}}) as ClusterNode;
			const	sizes	= {a: float2(40, 20), b: float2(60, 10), c: float2(20, 30)};
			for (const [id, size] of Object.entries(sizes))
				net.addNode({id, parent: 'list', order: {a: 2, b: 1}[id]}).size = size;
			list.arrange();
			const	[along, across] = type === 'column' ? ['y', 'x'] as const : ['x', 'y'] as const;
			const	nodes	= ['b', 'a', 'c'].map(id => list.children[id]);
			const	start	= (node: Node) => node.centre[along] - node.size[along] / 2;
			nodes.forEach((node, i) => i && assert(Math.abs(start(node) - (start(nodes[i - 1]) + nodes[i - 1].size[along] + 5)) < 1e-9, `${type}: ${node.id} does not follow ${nodes[i - 1].id}`));
			assert(Math.abs(start(nodes[0]) + (start(nodes[2]) + nodes[2].size[along])) < 1e-9, `${type}: the children are not centred`);
			const	width	= Math.max(...nodes.map(node => node.size[across]));
			assert(nodes.every(node => Math.abs(node.centre[across] - node.size[across] / 2 + width / 2) < 1e-9), `${type}: the children are not aligned`);
			assert(nodes.every(node => node.fixed.x && node.fixed.y), `${type}: a child is not pinned`);
		}
	});

	// two wide boxes, joined, start on top of each other
	await test('physics avoiding overlap pushes boxes apart', async () => {
		const	net = new Network({physics: {modelOptions: {avoidOverlap: 1}}});
		const	a	= net.addNode({id: 'a', pos: {x: 0, y: 0}});
		const	b	= net.addNode({id: 'b', pos: {x: 30, y: 5}});
		a.size		= float2(400, 60);
		b.size		= float2(300, 80);
		net.addEdge({from: 'a', to: 'b'});
		const	stabilized = new Promise<boolean>(resolve => net.once('stabilized', resolve));
		net.emit('initPhysics', undefined, true);
		await stabilized;
		const	gap = a.size.add(b.size).scale(0.5).sub(b.centre.sub(a.centre).abs());
		assert(gap.x <= 1 || gap.y <= 1, `they still overlap by ${gap.x},${gap.y}`);
	});

	async function settle(net: Network) {
		const	stabilized = new Promise<boolean>(resolve => net.once('stabilized', resolve));
		net.emit('initPhysics', undefined, true);
		await stabilized;
	}

	// each far end starts on the wrong side of where the angle says it goes
	await test('an edge\'s angles steer its ends that way', async () => {
		const	net = new Network({});
		const	a	= net.addNode({id: 'a', pos: {x: 0, y: 0}});
		const	b	= net.addNode({id: 'b', pos: {x: -150, y: 0}});
		const	c	= net.addNode({id: 'c', pos: {x: 0, y: 150}});
		a.size		= float2(100, 40);
		b.size		= float2(80, 40);
		net.addEdge({from: 'a', to: 'b', fromAngle: 0});
		net.addEdge({from: 'c', to: 'a', toAngle: 0.75});
		await settle(net);
		const	ab = b.centre.sub(a.centre);
		const	ac = c.centre.sub(a.centre);
		assert(ab.x > 90 && Math.abs(ab.y) < ab.x / 4, `b is ${ab.x},${ab.y} from a, not to its right`);
		assert(ac.y < -20 && Math.abs(ac.x) < -ac.y / 4, `c is ${ac.x},${ac.y} from a, not above it`);
	});

	// the edge leaves a row inside a list, so the list is what moves
	await test('an angle on an edge from inside a cluster steers the cluster', async () => {
		const	net = new Network({});
		const	list = net.addNode({id: 'L', cluster: {}, pos: {x: 0, y: 0}});
		net.addNode({id: 'r', parent: 'L', pos: {x: 0, y: 20}});
		const	t	= net.addNode({id: 'T', pos: {x: -150, y: 0}});
		net.addEdge({from: 'r', to: 'T', fromAngle: 0});
		await settle(net);
		const	lt = t.centre.sub(list.centre);
		assert(lt.x > 90 && Math.abs(lt.y - 20) < lt.x / 4, `T is ${lt.x},${lt.y} from L, not to the right of its row`);
	});

	if (failures)
		process.exit(1);
})();
