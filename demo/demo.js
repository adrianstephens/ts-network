// Runs the network in a page: makes a graph, lays it out and lets it settle, with the physics switchable while it runs.
// Served with the esm build by serve.mjs; reload after a rebuild to pick up changes.
import {ClusterNode} from '@isopodlabs/network';
import {NetworkRun} from '@isopodlabs/network/run';
import {NetworkView, MouseButtons} from '@isopodlabs/network/render';
import {float2} from '@isopodlabs/maths/vector';

const $ = id => document.getElementById(id);

// seeded, so a restart starts from the same place
function random(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6D2B79F5) >>> 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

//-----------------------------------------------------------------------------
//	graphs: each makes about n nodes, as {nodes, edges} in the form NetworkView.setGraph takes
//-----------------------------------------------------------------------------

function joined(nodes) {
	const edges	= [];
	const ids	= new Set();
	const join	= (from, to, options = {}) => {
		const id = `${from}-${to}`;
		if (from !== to && !ids.has(id) && !ids.has(`${to}-${from}`)) {
			ids.add(id);
			edges.push({id, from, to, ...options});
		}
	};
	return {nodes, edges, join};
}

const plain = (n, group) => Array.from({length: n}, (_, i) => ({id: i, label: `${i}`, group: group?.(i)}));

const graphs = {
	grid(n) {
		const cols = Math.ceil(Math.sqrt(n));
		const g = joined(plain(n));
		for (let i = 0; i < n; i++) {
			if ((i + 1) % cols && i + 1 < n)
				g.join(i, i + 1);
			if (i + cols < n)
				g.join(i, i + cols);
		}
		return g;
	},

	tree(n) {
		const g = joined(plain(n));
		for (let i = 1; i < n; i++)
			g.join(Math.floor((i - 1) / 3), i);
		return g;
	},

	// a random spanning tree, and a third as many edges again
	random(n, rnd) {
		const g = joined(plain(n));
		for (let i = 1; i < n; i++)
			g.join(Math.floor(rnd() * i), i);
		for (let i = 0; i < n / 3; i++)
			g.join(Math.floor(rnd() * n), Math.floor(rnd() * n));
		return g;
	},

	ring(n) {
		const g = joined(plain(n));
		for (let i = 0; i < n; i++)
			g.join(i, (i + 1) % n);
		return g;
	},

	// groups joined densely inside and by one edge to the next group
	communities(n, rnd) {
		const k		= Math.max(2, Math.round(Math.sqrt(n / 2)));
		const g		= joined(plain(n, i => `c${i % k}`));
		const of	= c => Array.from({length: Math.ceil((n - c) / k)}, (_, j) => c + j * k);
		for (let c = 0; c < k; c++) {
			const members = of(c);
			members.forEach((m, j) => {
				for (let e = 0; e < Math.min(j, 2); e++)
					g.join(members[Math.floor(rnd() * j)], m);
			});
			const next = of((c + 1) % k);
			g.join(members[0], next[Math.floor(rnd() * next.length)]);
		}
		return g;
	},

	// as the debugger's variables are drawn: each list a cluster of a header and fields stacked in a column, and a field that
	// refers to another list an edge leaving it to the right
	lists(n, rnd) {
		const count	= Math.max(2, Math.round(n / 5));
		const refs	= Array.from({length: count}, () => []);
		for (let l = 1; l < count; l++)
			refs[Math.floor(rnd() * l)].push(l);
		for (let l = 0; l < count; l++) {
			if (rnd() < 0.3)
				refs[l].push(Math.floor(rnd() * count));
		}

		const nodes = [], edges = [];
		refs.forEach((targets, l) => {
			const list = `L${l}`;
			nodes.push({id: list, cluster: {arrange: {type: 'column', align: 'stretch'}}, group: 'list'});
			nodes.push({id: `${list}#`, parent: list, order: 0, label: `list ${l}`, title: `list ${l}`, group: 'header'});
			const fields = targets.length + 1 + Math.floor(rnd() * 3);
			for (let f = 0; f < fields; f++) {
				const id = `${list}.${f}`;
				const to = targets[f];
				nodes.push({id, parent: list, order: f + 1, label: to === undefined ? `field ${f} = ${Math.floor(rnd() * 100)}` : `ref ${f}`, group: 'field'});
				if (to !== undefined)
					edges.push({id, from: id, to: `L${to}`, seeThrough: true, fromAngle: 0});
			}
		});
		return {nodes, edges};
	},
};

//-----------------------------------------------------------------------------
//	the network
//-----------------------------------------------------------------------------

function physicsMods() {
	return {
		motion:			$('motion').value,
		solver:			$('solver').value,
		maxVelocity:	+$('maxVelocity').value,
		minVelocity:	+$('minVelocity').value,
		modelOptions:	{avoidOverlap: $('overlap').checked ? 1 : 0},
		stabilization:	{updateInterval: 1, adaptiveTimestep: false},
	};
}

function networkOptions(seed) {
	return {
		autoResize:		true,
		nodes:			{shape: 'box', selected: {border: {color: 'blue', width: 2}}, hover: {shadow: {color: '#00ffff', size: 25, x: 0, y: 0}}},
		edges:			{toArrow: {type: 'vee', scale: 10}, hover: {shadow: {color: '#00ffff', size: 10, x: 0, y: 0}}},
		interaction:	{hover: true},
		layout:			{randomSeed: seed},
		physics:		physicsMods(),
		groups: {
			list:		{color: '#f3f3f3'},
			header:		{color: '#9fc5e8'},
			field:		{color: '#ffffff'},
			c0:			{color: '#cfe2f3'},
			c1:			{color: '#d9ead3'},
			c2:			{color: '#fff2cc'},
			c3:			{color: '#f4cccc'},
			c4:			{color: '#d9d2e9'},
			c5:			{color: '#fce5cd'},
		},
	};
}

let view;
let run = {steps: 0, time: 0};	// where the current settling started, in the engine's step count

function status(text) {
	$('status').textContent = text;
}

function watch(net) {
	const steps = () => net.physics.stepcount - run.steps;
	net.on('initPhysics', () => run = {steps: net.physics.stepcount, time: performance.now()});
	net.on('stabilizing', () => status(`settling: ${steps()} steps`));
	net.on('stepDone', () => status(`moving: ${steps()} steps`));
	net.on('stabilized', done => {
		if (done)
			status(`settled after ${steps()} steps, ${Math.round(performance.now() - run.time)} ms (${net.physics.options.motion}, ${net.physics.options.solver})`);
	});
	net.on('showPopup', (pos, id) => {
		const title = net.nodes[id]?.options.title;
		if (title) {
			const tip = $('tooltip');
			tip.textContent		= title;
			tip.style.left		= `${pos.x + 12}px`;
			tip.style.top		= `${pos.y + 12}px`;
			tip.style.display	= 'block';
		}
	});
	net.on('hidePopup', () => $('tooltip').style.display = 'none');
	net.on('dblclick', (_pos, id) => {
		const node = id === undefined ? undefined : net.nodes[id];
		if (node instanceof ClusterNode && !node.options.arrange)
			view.openCluster(node);
	});
}

async function build() {
	if (view) {
		view.model.emit('destroy');
		view.dispose();
	}
	const root	= $('root');
	root.replaceChildren();

	const seed	= +$('seed').value || 1;
	const rnd	= random(seed);
	const size	= Math.max(2, +$('size').value || 30);
	const {nodes, edges} = graphs[$('graph').value](size, rnd);
	const start	= $('start').value;

	const net	= new NetworkRun(networkOptions(seed));
	view		= new NetworkView(root, net);
	watch(net);

	switch (start) {
		case 'random': {
			const radius = 60 * Math.sqrt(size);
			await view.setGraph(nodes.map(node => node.parent ? node : {...node, pos: {x: (rnd() - 0.5) * 2 * radius, y: (rnd() - 0.5) * 2 * radius}}), edges);
			break;
		}
		case 'grow':
			await view.setGraph([], []);
			view.patch(nodes, [], edges, []);
			break;
		case 'kamada-kawai':
			for (const node of nodes)
				net.addNode(node);
			for (const edge of edges)
				net.addEdge(edge);
			status('laying out');
			await net.layoutNetwork();
			view.measure();
			net.emit('initPhysics', undefined, true);
			break;
	}
}

// Keep the positions and settle them again with the physics as the controls now say
function rephysics() {
	if (view) {
		view.model.physics.setOptions(physicsMods());
		view.model.emit('initPhysics', undefined, false);
	}
}

function shake() {
	if (view) {
		const rnd		= random(Date.now());
		const nodes		= Object.values(view.model.nodes).filter(node => !node.parent && !node.fixed.x && !node.fixed.y);
		const radius	= 60 * Math.sqrt(nodes.length);
		for (const node of nodes)
			node.centre = float2((rnd() - 0.5) * 2 * radius, (rnd() - 0.5) * 2 * radius);
		view.model.emit('initPhysics', undefined, false);
	}
}

//-----------------------------------------------------------------------------
//	controls and input
//-----------------------------------------------------------------------------

for (const id of ['graph', 'size', 'seed', 'start'])
	$(id).addEventListener('change', build);
for (const id of ['motion', 'solver', 'overlap', 'maxVelocity', 'minVelocity'])
	$(id).addEventListener('change', rephysics);

$('restart').addEventListener('click', build);
$('shake').addEventListener('click', shake);
$('cluster').addEventListener('click', () => view?.clusterSelected({nodes: {color: '#eeeeee'}}));
$('uncluster').addEventListener('click', () => view?.unclusterSelected());
$('delete').addEventListener('click', () => view?.deleteSelected());

// the view sees presses and releases as changes in the buttons held as the mouse moves, so it is told of all three
const root		= $('root');
const mouse		= e => view?.mousemove(e.clientX, e.clientY, new MouseButtons(e));
root.addEventListener('mousedown', mouse);
addEventListener('mousemove', mouse);
addEventListener('mouseup', mouse);
root.addEventListener('dblclick', e => view?.dblclick(e.clientX, e.clientY));
root.addEventListener('wheel', e => {
	e.preventDefault();
	view?.zoom(1 + e.deltaY / 100, e.clientX, e.clientY);
}, {passive: false});
addEventListener('keydown', e => {
	if ((e.code === 'Delete' || e.code === 'Backspace') && !(e.target instanceof HTMLInputElement))
		view?.deleteSelected();
});

build();
