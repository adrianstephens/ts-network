// engine: runs headless in node (no DOM); a seeded layout is deterministic and puts every node somewhere finite and distinct;
// physics started with stabilization reports 'stabilized' and leaves positions finite.
//   npx ts-node -P test/tsconfig.json test/engine.ts
import { Network } from '../dist/engine';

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

	if (failures)
		process.exit(1);
})();
