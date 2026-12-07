// engine: runs headless in node (no DOM); a seeded layout is deterministic and puts every node somewhere finite and distinct;
// physics started with stabilization reports 'stabilized' and leaves positions finite.
//   npx ts-node -P test/tsconfig.json test/engine.ts
import { Network, Node, ClusterNode, ClusterEdge } from '../dist/engine';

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

	if (failures)
		process.exit(1);
})();
