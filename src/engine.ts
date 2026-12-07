import type {
	Id,
	NodeOptions, NodeMods,NodeCreate,
	EdgeOptions, EdgeMods, EdgeCreate, EdgeId, EdgeTypeId,
	PhysicsOptions, PhysicsMods, ModelOptions,
	LayoutOptions, HierarchicalOptions,
	NetworkOptions,
	Events, EventId,
	dispose,
} from './render.js';

import {statistics1} from "@isopodlabs/maths/statistics";
import {real} from "@isopodlabs/maths/real";
import {float2, mid} from "@isopodlabs/maths/vector";
import {line2, circle, shape, bezier2, bezier3} from "@isopodlabs/maths/geometry";
export type {Events, EventId, Id, NodeCreate, NodeMods, EdgeCreate, EdgeMods, EdgeId, NetworkOptions} from './render.js';

//-----------------------------------------------------------------------------
//	random
//-----------------------------------------------------------------------------

type Mashable = number | string | boolean | object | bigint;

function mashSeed(...seed: Mashable[]) {
	let n = 0xefc8249d;
	const mash = (data: Mashable) => {
		const string = data.toString();
		for (let i = 0; i < string.length; i++) {
			n += string.charCodeAt(i);
			let h = 0.02519603282416938 * n;
			n = h >>> 0;
			h -= n;
			h *= n;
			n = h >>> 0;
			h -= n;
			n += h * 0x100000000; // 2^32
		}
		return (n >>> 0) * 2.3283064365386963e-10; // 2^-32
	};

	let s0 = mash(" "), s1 = mash(" "), s2 = mash(" ");
	for (const i of seed) {
		s0 -= mash(i);
		if (s0 < 0)
			s0 += 1;
		s1 -= mash(i);
		if (s1 < 0)
			s1 += 1;
		s2 -= mash(i);
		if (s2 < 0)
			s2 += 1;
	}
	return [s0, s1, s2];
}

export interface RNG {
	//seed:		Mashable[];
	next():		number;
	fract53():	number;
	uint32():	number;
}

class Alea implements RNG {
	s0; s1; s2;
	c	= 1;

	constructor(...seed: Mashable[]) {
		[this.s0, this.s1, this.s2] = mashSeed(seed.length ? seed : [Date.now()]);
	}

	next() {
		const t = 2091639 * this.s0 + this.c * 2.3283064365386963e-10; // 2^-32
		this.s0 = this.s1;
		this.s1 = this.s2;
		return (this.s2 = t - (this.c = t | 0));
	}

	fract53()	{ return this.next() + ((this.next() * 0x200000) | 0) * 1.1102230246251565e-16; } // 2^-53
	uint32()	{ return this.next() * 0x100000000; }
	uuid()		{ return `${this.uint32().toString(16).padStart(8, '0')}${this.uint32().toString(16).padStart(8, '0')}`; }
}

//-----------------------------------------------------------------------------
//	Node
//-----------------------------------------------------------------------------

export class Node implements dispose {
	id:			Id;
	centre:		float2;
	options:	NodeMods;
	edges:		Edge[] = [];
	level?:		number;
	radius		= 0;
	size		= float2.zero();
	vel			= float2.zero();
	//boundingBox	= new extent2;

	fixed		= {x: false, y: false};
	mass		= 1;
	physics		= false;

	constructor(options: NodeMods & {id: Id}, public parent?: ClusterNode) {
		this.options	= options;
		this.id			= options.id;
		this.centre		= options.pos ? float2(options.pos.x, options.pos.y) : float2.zero();
		if (parent)
			parent.children[this.id] = this;
	}
	dispose() {
		if (this.parent)
			delete this.parent.children[this.id];
		this.edges.forEach(edge => edge.detachFrom(this));
	}
	
	setOptions(options: NodeMods) {
		this.options 	= {...this.options, ...options} as NodeMods;
		if (options.pos)
			this.centre = float2(options.pos.x, options.pos.y);
		return false;
	}

	update(combined: NodeOptions) {
		this.mass	= combined.mass;
		this.fixed	= combined.fixed;
		this.physics = combined.physics;
	}
	
	findEdge(other: Node) {
		return this.edges.find(edge => edge.other(this) === other);
	}
	
	attachEdge(edge: Edge) {
		if (this.edges.indexOf(edge) === -1)
			this.edges.push(edge);
	}

	detachEdge(edge: Edge) {
		const index = this.edges.indexOf(edge);
		if (index != -1)
			this.edges.splice(index, 1);
	}
}

//-----------------------------------------------------------------------------
//	Edge
//-----------------------------------------------------------------------------

type EdgeConstruction = EdgeOptions & {id: Id, from: Id, to: Id};

export class Edge implements dispose {
	id:				Id;
	type:			EdgeType;
	parent?:		ClusterEdge;

	constructor(public from: Node | undefined, public to: Node | undefined, public options: EdgeConstruction, body: Network) {
		this.id		= options.id;
		if (to == from)
			this.options = {...options, type: 'selfref'};
		this.type	= EdgeType.create(this.options.type, this);
		if (from && to)
			this.type.update(body, this, this.options);
	}
	
	dispose() {
		if (this.parent)
			delete this.parent.children[this.id];
		this.from?.detachEdge(this);
		this.to?.detachEdge(this);
		this.type.dispose();
	}
	
	getCurve() {
		return this.type.getCurve(this.from!, this.to!, this.options);
	}

	// The control point of a quadratic edge's curve
	control() {
		return this.type.control(this.from!, this.to!, this.options);
	}

	setOptions(body: Network, options: EdgeMods) {
		const dataChanged = false;
		const currentType = this.type && this.options.type;
		this.options 	= {...this.options, ...options};

		if (options.type && currentType != options.type)
			this.type = EdgeType.create(options.type, this);
		if (this.from && this.to)
			this.type.update(body, this, this.options);

		return dataChanged;
	}

	detachFrom(node: Node): void {
		node.detachEdge(this);
	}

	connects(node: Node) {
		return this.from == node || this.to == node;
	}

	other(node: Node): Node | undefined {
		return this.from === node ? this.to : this.from;
	}

	endPointsValid(body: Network) {
		return body.validNode(this.from) && body.validNode(this.to);
	}
}

//-----------------------------------------------------------------------------
//	Network
//-----------------------------------------------------------------------------

function edgeId(options: EdgeId) {
	return 'id' in options
		? options.id
		: `${options.from}->${options.to}`;
}


const NodeDefault: NodeOptions = {
	color:				'#00ff00',
	opacity:			1,

	shape:				'box' as const,
	fixed:				{x: false, y: false},
	physics:			true,
	mass:				1,
	margins:			{bottom: 10, left: 10, right: 10, top: 10},
};

const EdgeDefault : EdgeOptions = {
	color:				"#000000",
	arrowStrikethrough:	false,
	opacity:			1,
	physics:			true,
	springLength:		150,
	selfReference:		{ angle:0, size:10, offset: 0},
	type:				"dynamic",
	roundness:			0,
	width:				1,
	hover:				{width:	0},
	selected:			{width: 0},
};

const HierarchicalDefault : HierarchicalOptions = {
	enabled: 				false,
	levelSeparation: 		150,
	nodeSpacing: 			100,
	treeSpacing: 			200,
	blockShifting: 			true,
	edgeMinimization: 		true,
	parentCentralization: 	true,
	vertical:				true,
	sortMethod: 			"hubsize", // hubsize, directedRoots,  directedLeafs
};

const LayoutDefault: LayoutOptions = {
	randomSeed: 		undefined,
	improvedLayout:		true,
	clusterThreshold:	150,
	hierarchical:		HierarchicalDefault,
	springLength:		150,
	springConstant:		0.05,
};

const NetworkDefault: NetworkOptions = {
	autoResize: 		true,
	edges:				{},//EdgeDefault,
	nodes:				{},//NodeDefault,
	groups:				{},
};

class ArrayRecord<T> {
	entries:	Record<string, T[]> = {};
	on(name: string, t: T): dispose {
		(this.entries[name] ??= []).push(t);
		return { dispose: () => this.off(name, t) };
	}
	off(name: string, t: T) {
		const i = this.entries[name]?.findIndex(i => i === t) ?? -1;
		if (i >= 0)
			this.entries[name].splice(i, 1);
	}
}
/*
export function isViaNode(node: Node) {
	return node.options.shape === 'none';
}
*/
export class Network {
	nodes:		Record<Id, Node> = {};
	edges:		Record<Id, Edge> = {};
	options:	NetworkOptions;

	events		= new ArrayRecord<(...args: any[])=>unknown>;
	physics:	PhysicsEngine;
	//layout:		LayoutEngine;

	constructor(options?: Partial<NetworkOptions>) {
		this.options	= {...NetworkDefault, ...options};
		this.physics	= new PhysicsEngine(this, options?.physics);
		//this.layout		= new LayoutEngine(this, options?.layout);
	}

	on<K extends EventId>(name: K, func: Events[K]): dispose;
	on(name: string, func: (...args: any[])=>void): dispose {
		return this.events.on(name, func);
	}
	once<K extends EventId>(name: K, func: Events[K]): void;
	once(name: string, func: (...args: any[])=>void) {
		const ret = this.events.on(name, (...args) => { func(...args); ret.dispose(); });
	}
	emit<K extends EventId>(name: K, ...args: Parameters<Events[K]>): void;
	emit(name: string, ...args: any[]) {
		this.events.entries[name]?.forEach(f => f(...args));
	}

	// The first truthy answer from a handler, or undefined if none answers (as when nothing is rendering this network)
	request<K extends EventId>(name: K, ...args: Parameters<Events[K]>): ReturnType<Events[K]> | undefined;
	request(name: string, ...args: any[]) {
		for (const f of this.events.entries[name] ?? []) {
			const resp = f(...args);
			if (resp)
				return resp;
		}
	}

	nodeOptions(node: Node): NodeOptions {
		return {
			...NodeDefault,
			...this.options?.nodes,
			...(node.options.group && this.options.groups[node.options.group]),
			...node.options
		} as NodeOptions;
	}

	addNode(options: NodeCreate) {
		if (this.nodes[options.id])
			throw new Error("duplicate node id");
		const node = new Node(options);
		this.nodes[options.id] = node;
		node.update(this.nodeOptions(node));
		return node;
	}
	addEdge(options: EdgeCreate) {
		const id = edgeId(options);
		if (this.edges[id])
			throw new Error("duplicate edge id");
		const from = this.nodes[options.from], to = this.nodes[options.to];
		const edge = new Edge(from, to, {id, ...EdgeDefault, ...this.options?.edges, ...options}, this);
		this.edges[id] = edge;
		from.attachEdge(edge);
		to.attachEdge(edge);
		return edge;
	}

	updateNode(options: NodeMods & {id: Id}) {
		const node = this.nodes[options.id];
		if (node) {
			node.setOptions(options);
			node.update(this.nodeOptions(node));
			return node;
		}
		return this.addNode(options);
	}
	updateEdge(options: EdgeMods & EdgeId) {
		const id	= edgeId(options);
		const edge	= this.edges[id];
		if (edge) {
			if (edge.setOptions(this, options))
				this.emit("_dataChanged");
		} else if (options.from && options.to) {
			//this.addEdge({id, ...options});
			this.addEdge({id, from: options.from!, to: options.to!, ...options});
		}
	}
	removeNode(id: Id) {
		const node = this.nodes[id];
		if (!node)
			throw new Error("Can't find node");

		for (const edge of [...node.edges])
			this.removeEdge(edge.id);
		delete this.nodes[id];
		node.dispose();
		this.emit("_dataChanged");
	}
	removeEdge(id: Id) {
		const edge = this.edges[id];
		if (!edge)
			throw new Error("Can't find edge");

		delete this.edges[id];
		edge.dispose();
		this.emit("_dataChanged");
	}

	cluster(nodes: Node[], options: ClusterOptions): ClusterNode {
		return makeClusterNode(this, Object.fromEntries(nodes.map(node => [node.id, node])), options);
	}

	// Return the active (i.e. visible) edges for this node
	getActiveEdges(node: Node) {
		return node.edges.filter(edge => this.edges[edge.id]);
	}

	deleteDeadEdges() {
		const deleteEdges = Object.values(this.edges).filter(edge => edge instanceof ClusterEdge && Object.values(edge.children).length == 0).map(edge => edge.id);
		deleteEdges.forEach(id => this.removeEdge(id));
		return deleteEdges;
	}

	deleteDeadNodes() {
		const deleteNodes = Object.values(this.nodes).filter(node => node.parent && !this.nodes[node.parent.id]).map(node => node.id);
		deleteNodes.forEach(id => this.removeNode(id));
		return deleteNodes;
	}

	async layoutNetwork() {
		const options = {...LayoutDefault, ...this.options.layout};

		const layout = async (nodes: Node[]) => {
			if (nodes.length) {
				if (options.hierarchical?.enabled) {
					layoutHierarchical(this, nodes, {...HierarchicalDefault, ...options.hierarchical});
	
				} else if (options.improvedLayout) {
					await layoutImproved(this, nodes, options);
				}
			}
		};

		// layout clusters
		for (const node of Object.values(this.nodes)) {
			if (node instanceof ClusterNode)
				await layout(Object.values(node.children));//.filter(node => !isViaNode(node)));
		}

		await layout(Object.values(this.nodes).filter(node => !node.parent));// && !isViaNode(node)));

		// remove dead edges
		for (const edge of Object.values(this.edges)) {
			if (!edge.from && !edge.to)
				delete this.edges[edge.id];
		}

		// reposition all bezier nodes
		this.emit("doneLayout");
	}

	validNode(node?: Node): boolean {
		return !!node && !!this.nodes[node.id];
	}
	validEdge(edge?: Edge): boolean {
		return !!edge && !!this.edges[edge.id];
	}
}

function centreOfMass(nodes: Node[]) {
	const totals	= nodes.reduce(
		(acc, i) => ({mass: acc.mass + i.mass, centre: acc.centre.add(i.centre.scale(i.mass))}),
		{mass: 0, centre: float2.zero()}
	);
	return totals.centre.scale(1 / totals.mass);
}

//-----------------------------------------------------------------------------
//	EdgeType
//-----------------------------------------------------------------------------

abstract class EdgeType implements dispose {
	static create(type: EdgeTypeId, edge: Edge) {
		return new EdgeTypes[type](edge);
	}

	update(_body: Network, _edge: Edge, _options: EdgeOptions) {}
	abstract getCurve(from: Node, to: Node, options: EdgeOptions): shape<float2>;
	control(_from: Node, _to: Node, _options: EdgeOptions): float2 | undefined { return undefined; }
	dispose() {}
}

class EdgeTypeStraight extends EdgeType {
	getCurve(from: Node, to: Node) {
		return new line2(from.centre, to.centre);
	}
}

class EdgeTypeSelfRef extends EdgeType {
	getCurve(from: Node, to: Node, options: EdgeOptions) {
		return new circle(from.centre, options.selfReference.size);
	}
}

abstract class EdgeTypeBezier2 extends EdgeType {
	protected abstract getVia(from: float2, to: float2, factor: number): float2;
	getCurve(from: Node, to: Node, options: EdgeOptions): shape<float2> {
		return new bezier2(from.centre, this.control(from, to, options), to.centre);
	}
	control(from: Node, to: Node, options: EdgeOptions) {
		return this.getVia(from.centre, to.centre, options.roundness);
	}
}

class EdgeTypeDiscrete extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2, factor: number): float2 {
		const d		= to.sub(from).abs();
		const d1	= Math.max(d.x, d.y);
		const step	= float2(from.x > to.x ? -d1 : d1, from.y >= to.y ? -d1: d1);
		const via	= from.add(step);

		if (d.x <= factor * d.y)
			via.x = from.x;
		else if (d.y < factor * d.x)
			via.y = from.y;
		return via;
	}
}

class EdgeTypeDiagonalCross extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2): float2 {
		const d		= to.sub(from).abs();
		const d1	= Math.max(d.x, d.y);
		const step	= float2(from.x > to.x ? -d1 : d1, from.y >= to.y ? -d1: d1);
		return from.add(step);
	}
}

class EdgeTypeStraightCross extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2, factor: number): float2 {
		const d0	= from.sub(to);
		return Math.abs(d0.x) <= Math.abs(d0.y)
			? float2(to.x, to.y + d0.y * (1 - factor))
			: float2(to.x + d0.x * (1 - factor), to.y);
	}
}

class EdgeTypeHorizontal extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2, factor: number): float2 {
		return float2(to.x + (1 - factor) * (from.x - to.x), from.y);
	}
}

class EdgeTypeVertical extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2, factor: number): float2 {
		return float2(from.x, to.y + (1 - factor) * (from.y - to.y));
	}
}

class EdgeTypeCurvedCW extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2, factor: number): float2 {
		const d0	= from.sub(to);
		const angle = d0.atan2();//-y

		const myAngle = (angle + (-factor * 0.5 + 0.5) * Math.PI) % (2 * Math.PI);
		return from.add(float2(Math.sin(myAngle), Math.cos(myAngle)).scale((factor * 0.5 + 0.5) * d0.len()));

	}
}

class EdgeTypeCurvedCCW extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2, factor: number): float2 {
		const d0	= from.sub(to);
		const angle = d0.atan2();//-y

		const myAngle = (angle + (-factor * 0.5 + 0.5) * Math.PI) % (2 * Math.PI);
		return from.add(float2(Math.sin(myAngle), Math.cos(myAngle)).scale((factor * 0.5 + 0.5) * d0.len()));

	}
}

class EdgeTypeContinuous extends EdgeTypeBezier2 {
	protected getVia(from: float2, to: float2): float2 {
		const d		= from.sub(to).abs();
		const d1	= Math.max(d.x, d.y);
		const via	= float2(from.x > to.x ? from.x - d1 : from.x + d1, from.y >= to.y ? from.y - d1: from.y + d1);

		if (d.x <= d.y) {
			via.x = from.x > to.x ? Math.max(from.x - d.y, to.x) : Math.min(from.x + d.y, to.x);
		} else {
			via.y = from.y >= to.y ? Math.max(from.y - d1, to.y): Math.min(from.y + d1, to.y);
		}

		return via;
	}
}

export class EdgeTypeDynamic extends EdgeTypeBezier2 {
	via	= float2.zero();
	protected getVia() {
		return this.via;
	}
	//getCurve(from: Node, to: Node) {
	//	return new bezier2(from.centre, this.via, to.centre);
	//}

	update(body: Network, edge: Edge): void {
		const positionBezierNode = ()=> this.via = mid(edge.from!.centre, edge.to!.centre);
		const reposition	= body.on("doneLayout", positionBezierNode);
		this.dispose		= () => reposition.dispose();

		positionBezierNode();
	}
}

export class EdgeTypeBezier3 extends EdgeType {
	getCurve(from: Node, to: Node, options: EdgeOptions) {
		const from1	= from.centre;
		const to1	= to.centre;
		const d		= to1.sub(from1);
		const bulge	= d.perp().scale(options.roundness);

		return new bezier3(from1, from1.add(d.scale(1/3)).add(bulge), from1.add(d.scale(2/3)).add(bulge), to1);
	}
}

const EdgeTypes: Record<EdgeTypeId, new (edge: Edge)=> EdgeType> = {
	straight:		EdgeTypeStraight,
	selfref:		EdgeTypeSelfRef,
	bezier3:		EdgeTypeBezier3,
	continuous:		EdgeTypeContinuous,
	discrete:		EdgeTypeDiscrete,
	diagonalCross:	EdgeTypeDiagonalCross,
	straightCross:	EdgeTypeStraightCross,
	horizontal:		EdgeTypeHorizontal,
	vertical:		EdgeTypeVertical,
	curvedCW:		EdgeTypeCurvedCW,
	curvedCCW:		EdgeTypeCurvedCCW,
	dynamic:		EdgeTypeDynamic,
};

//-----------------------------------------------------------------------------
// HIERARCHICAL LAYOUT
//-----------------------------------------------------------------------------
// Crawl over the entire network and use a callback on each node couple that is connected to each other
function crawlNetwork(startingNode: Node, body: Network, callback: (node: Node, child: Node, edge: Edge)=>void) {
	const progress: Record<Id, boolean> = {};

	const recurse = (node: Node) => {
		if (!progress[node.id]) {
			progress[node.id] = true;
			for (const edge of body.getActiveEdges(node)) {
				//if (edge.connected) {
					const childNode = edge.other(node);
					if (childNode && node.id != childNode.id) {
						callback(node, childNode, edge);
						recurse(childNode);
					}
				//}
			}
		}
	};

	recurse(startingNode);
}

class HierarchicalOrdering {
	levels:	Record<Id, number> = {};	// hierarchy level per node id
	ordering: Id[][] = [];				// The nodes per level, in the display order
	index:	Record<Id, number> = {};	// The position of the node in the level sorting order, per node id.

	setLevel(node: Id, level: number) {
		this.levels[node] = level;
	}
	setLevels(child: Id, parent: Id) {
		if (this.levels[child] === undefined) {
			this.levels[parent] ??= 0;
			this.levels[child] = this.levels[parent] + 1;
		}
	}

	addToOrdering(node: Id) {
		const level 	= this.levels[node];
		const ordering	= (this.ordering[level] ??= []);
		for (const n in ordering) {
			if (ordering[n] === node)
				return;
		}

		this.index[node] = ordering.length;
		ordering.push(node);
	}

	getMaxLevel(hierarchy: HierarchicalStatus, nodeId: Id) {
		const accumulator: Record<Id, number> = {};

		const recurse = (nodeId: Id) => {
			if (accumulator[nodeId] !== undefined)
				return accumulator[nodeId];

			let level = this.levels[nodeId];
			if (hierarchy.children[nodeId]) {
				for (const i of hierarchy.children[nodeId])
					level = Math.max(level, recurse(i));
			}
			accumulator[nodeId] = level;
			return level;
		};

		return recurse(nodeId);
	}

	// Assign levels to nodes according to their positions in the hierarchy.
	fillLevelsByDirection(roots: boolean, nodes: Node[]) {
		const limit			= Object.values(nodes).reduce((acc, node) => acc + 1 + node.edges.length, 0);
		const direction		= roots ? "to" : "from";
		const ids			= new Set(nodes.map(node => node.id));

		for (const entryNode of nodes) {
			const isEntryNode = roots
				? entryNode.edges.every(edge => edge.from === entryNode)
				: entryNode.edges.every(edge => edge.to === entryNode);
			if (!isEntryNode)
				continue;

			// Line up all the entry nodes on level 0.
			this.levels[entryNode.id] = 0;

			const stack: Node[] = [entryNode];
			let done = 0;
			let node: Node | undefined;
			while ((node = stack.pop())) {
				const newLevel = this.levels[node.id] + (roots ? 1 : -1);
				node.edges.forEach(edge => {
					if (edge.to && edge.from
						&& edge.to !== edge.from		// Ignore circular edges
						&& edge[direction] !== node		// Ignore edges leading to the node that's currently being processed
						&& ids.has(edge.to.id)			// Ignore edges connecting to an invisible node
						&& ids.has(edge.from.id)		// Ignore edges connecting from an invisible node
					) {
						const targetNode	= edge[direction]!;
						const oldLevel		= this.levels[targetNode.id];
						if (oldLevel == null || (newLevel < oldLevel) === roots) {
							this.levels[targetNode.id] = newLevel;
							stack.push(targetNode!);
						}
					}
				});

				if (done > limit)
					return false;				// This would run forever on a cyclic graph, so try to assign levels to nodes according to their positions in the cyclic “hierarchy”.
				++done;
			}
		}
		
		//set min level to 0
		let minLevel = 1e9;
		for (const level of Object.values(this.levels))
			minLevel = Math.min(level, minLevel);

		for (const id in this.levels)
			this.levels[id] -= minLevel;

		return true;
	}

	// Try to assign levels to nodes according to their positions in the cyclic “hierarchy”
	fillLevelsByHierarchy(nodes: Node[]) {
		const edges = new Set<Edge>();
		nodes.forEach(node => node.edges.forEach(edge => {
			if (edge.from && edge.to)
				edges.add(edge);
		}));
	
		edges.forEach(edge => {
			const fromId	= edge.from!.id;
			const toId		= edge.to!.id;
	
			this.levels[fromId] ??= 0;
			if (this.levels[toId] == null || this.levels[fromId] >= this.levels[toId])
				this.levels[toId] = this.levels[fromId] + 1;
		});
	}

	// This gives the space around the node. If a map is supplied, it will only check against nodes NOT in the map
	// This is used to only get the distances to nodes outside of a branch
	getSpaceAroundNode(node: Id, getPosition: (id: Id)=>number, branch?: Set<Id>) {
		const space		= {min: Infinity, max: Infinity};
		const index		= this.index[node];
		const level		= this.levels[node];
		const ordering	= this.ordering[level];
		const position	= getPosition(node);

		if (index !== 0) {
			const prevNode = ordering[index - 1];
			if (!branch || !branch.has(prevNode))
				space.min = position - getPosition(prevNode);
		}

		if (index != ordering.length - 1) {
			const nextNode = ordering[index + 1];
			if (!branch || !branch.has(nextNode))
				space.max = getPosition(nextNode) - position;
		}
		return space;
	}


		// get a min max width as well as the maximum movement space it has on either sides
	getBranchBoundary(branch: Set<Id>, getPosition: (id: Id)=>number, maxLevel = 1e9) {
		const space	= {min: Infinity, max: Infinity};
		const ext	= new real.extent;
		for (const branchNode in branch) {
			// get the space around the node.
			const spaceNode = this.getSpaceAroundNode(branchNode, getPosition, branch);
			space.min = Math.min(space.min, spaceNode.min);
			space.max = Math.min(space.max, spaceNode.max);

			// the width is only relevant for the levels two nodes have in common
			if (this.levels[branchNode] <= maxLevel)
				ext.add(getPosition(branchNode));
		}

		return {ext, space};
	}
}

class HierarchicalStatus {
	children:	Record<Id, Id[]> = {};		// child ids per node id
	parent:		Record<Id, Id[]> = {};		// parent ids per node id

	addRelation(parent: Id, child: Id) {
		(this.children[parent] ??= []).push(child);
		(this.parent[child] ??= []).push(parent);
	}

	checkIfTree() {
		for (const i of Object.values(this.parent)) {
			if (i.length > 1)
				return false;
		}
		return true;
	}

	hasSameParent(node1: Id, node2: Id) {
		const parents1 = this.parent[node1];
		const parents2 = this.parent[node2];
		if (parents1 && parents2) {
			const set = new Set(parents1);
			for (const j of parents2) {
				if (set.has(j))
					return true;
			}
		}
		return false;
	}

	findCommonParent(childA: Id, childB: Id): { foundParent: Id, withChild: Id } | undefined {
		const parents: Record<Id, boolean> = {};

		const iterateParents = (child: Id) => {
			const parentRef = this.parent[child];
			if (parentRef) {
				for (const parent of parentRef) {
					parents[parent] = true;
					iterateParents(parent);
				}
			}
		};
		const findParent = (child: Id): { foundParent: Id, withChild: Id } | undefined => {
			const parentRef = this.parent[child];
			if (parentRef) {
				for (const parent of parentRef) {
					if (parents[parent])
						return { foundParent: parent, withChild: child };
					const branch = findParent(parent);
					if (branch)
						return branch;
				}
			}
		};

		iterateParents(childA);
		return findParent(childB);
	}

	// get a set of all nodes in this branch
	getBranchNodes(source: Id) {
		const branch = new Set<Id>();
		const recurse = (node: Id) => {
			if (branch.has(node))
				return;
			branch.add(node);
			if (this.children[node]) {
				for (const i of this.children[node])
					recurse(i);
			}
		};
		recurse(source);
		return branch;
	}
}

function centerParent(
	hierarchy: HierarchicalStatus,
	node: Id, nodeSpacing: number,
	distribution: HierarchicalOrdering, getPosition: (id: Id)=>number, setPosition: (id: Id, pos: number)=>void
) {
	if (hierarchy.parent[node]) {
		for (const parent of hierarchy.parent[node]) {
			if (hierarchy.children[parent]) {
				const centre	= real.extent.from(hierarchy.children[parent].map(getPosition)).centre();
				const diff		= getPosition(node) - centre;
				const space		= distribution.getSpaceAroundNode(node, getPosition);
				if (Math.abs(diff) < (diff < 0 ? space.max : space.min) - nodeSpacing)
					setPosition(parent, centre);
			}
		}
	}
}

function shiftElementsCloser(hierarchy: HierarchicalStatus, node1: Id, node2: Id,
	nodeSpacing: number,
	distribution: HierarchicalOrdering, getPosition: (id: Id)=>number, setPosition: (id: Id, pos: number)=>void
) {
	if (hierarchy.hasSameParent(node1, node2)) {
		const diff = getPosition(node1) - getPosition(node2);

		if (Math.abs(diff) > nodeSpacing) {
			const branchNodes1		= hierarchy.getBranchNodes(node1);
			const branchNodes2		= hierarchy.getBranchNodes(node2);

			// check the largest distance between the branches
			const maxLevel			= Math.min(distribution.getMaxLevel(hierarchy, node1), distribution.getMaxLevel(hierarchy, node2));
			const branchBoundary1	= distribution.getBranchBoundary(branchNodes1, getPosition, maxLevel);
			const branchBoundary2	= distribution.getBranchBoundary(branchNodes2, getPosition, maxLevel);
			const diff				= branchBoundary1.ext.max - branchBoundary2.ext.min;

			if (Math.abs(diff) > nodeSpacing) {
				const offset = Math.max(diff + nodeSpacing, -branchBoundary2.space.min + nodeSpacing);
				if (offset < 0) {
					for (const i of branchNodes2.keys())
						setPosition(i, getPosition(i) + offset);
					return true;
				}
			}
		}
	}
	return false;
}

function minimizeEdgeLength(hierarchy: HierarchicalStatus, branches: Record<Id, Set<Id>>,
	nodeId: Id, adjacent: Id[], nodeSpacing: number, levelSeparation: number, iterations: number,
	distribution: HierarchicalOrdering, getPosition: (id: Id)=>number, setPosition: (id: Id, pos: number)=>void
) {
	const C2 = levelSeparation * levelSeparation;

	// Newton's method for optimization
	const getGuess = (iterations: number, refs: Id[]) => {
		const guessMap: Record<number, number> = {};
		let guess = getPosition(nodeId);
		for (let i = 0; i < iterations; i++) {
			let fx	= 0;	// differentiated sum of lengths based on only moving one node over one axis
			let dfx = 0;	// doubly differentiated sum of lengths based on only moving one node over one axis
			for (const ref of refs) {
				const a = getPosition(ref) - guess;
				const b = a * a + C2;
				fx	+= a / Math.sqrt(b);
				dfx	-= C2 * Math.pow(b, -1.5);
			}

			// we limit the movement to avoid instability.
			const limit = 40;
			const ratio = Math.max(-limit, Math.min(limit, Math.round(fx / dfx)));
			guess = guess - ratio;
			// reduce duplicates
			if (guessMap[guess] !== undefined)
				break;
			guessMap[guess] = i;
		}
		return guess;
	};

	branches[nodeId] ??= hierarchy.getBranchNodes(nodeId);

	//move Branch
	const nodeLevel 	= distribution.levels[nodeId];
	const guessBranch	= getGuess(iterations, adjacent.filter(ref => distribution.levels[ref] < nodeLevel));
	const spaceBranch	= distribution.getBranchBoundary(branches[nodeId], getPosition).space;
	let nodePosition	= getPosition(nodeId);
	const branchOffset	= guessBranch > nodePosition
		?  Math.min(guessBranch - nodePosition, spaceBranch.max - nodeSpacing)
		: -Math.min(nodePosition - guessBranch, spaceBranch.min - nodeSpacing);

	let didShift 		= branchOffset !== 0;
	if (didShift) {
		for (const i of branches[nodeId].keys())
			setPosition(i, getPosition(i) + branchOffset);
		nodePosition	+= branchOffset;
	}

	//move Node
	const guessNode		= getGuess(iterations, adjacent);
	const spaceNode		= distribution.getSpaceAroundNode(nodeId, getPosition);
	const newPosition	= guessNode > nodePosition
		? Math.min(nodePosition + (spaceNode.max - nodeSpacing), guessNode)
		: Math.max(nodePosition - (spaceNode.min - nodeSpacing), guessNode);

	if (newPosition !== nodePosition) {
		setPosition(nodeId, newPosition);
		didShift = true;
	}
	return didShift;
}

function layoutHierarchical(body: Network, nodes: Node[], options: HierarchicalOptions) {
	const distribution = new HierarchicalOrdering;

	// get the size of the largest hubs and check if the user has defined a level for a node.
	let definedLevel		= false;
	let undefinedLevel		= false;
	for (const node of nodes) {
		if (node.options.level) {
			definedLevel = true;
			distribution.setLevel(node.id, node.options.level);
		} else {
			undefinedLevel = true;
		}
	}

	// if the user defined some levels but not all, alert and run without hierarchical layout
	if (undefinedLevel && definedLevel)
		throw new Error("To use the hierarchical layout, nodes require either no predefined levels or levels have to be defined for all nodes.");

	// define levels if undefined by the users. Based on hubsize.
	if (undefinedLevel) {
		switch (options.sortMethod) {
			case "hubsize": {
				const hubSizes: Node[][] = [];
				nodes.forEach(node => (hubSizes[body.getActiveEdges(node).length] ??= []).push(node));
		
				for (let hubSize = hubSizes.length; --hubSize > 0; ) {
					if (hubSizes[hubSize]) {
						for (const node of hubSizes[hubSize])
							crawlNetwork(node, body, (parent, child) => distribution.setLevels(child.id, parent.id));
					}
				}
				break;
			}

			case "directedRoots":
				if (!distribution.fillLevelsByDirection(true, nodes))
					distribution.fillLevelsByHierarchy(nodes);
				break;

			case "directedLeafs":
				if (!distribution.fillLevelsByDirection(false, nodes))
					distribution.fillLevelsByHierarchy(nodes);
				break;
		}
	}

	// fallback for cases where there are nodes but no edges
	for (const node of nodes)
		distribution.levels[node.id] ??= 0;

	const hierarchical		= new HierarchicalStatus();
	const trees:	Record<Id, number> = {};	// tree id per node id; i.e. to which tree does given node id belong

	// Update the bookkeeping of parent and child, and assign trees
	let treeIndex = 0;
	for (const node of nodes) {
		if (trees[node.id] === undefined) {
			crawlNetwork(node, body, (parent: Node, child: Node) => {
				trees[parent.id]	= treeIndex;
				if (distribution.levels[child.id] > distribution.levels[parent.id])
					hierarchical.addRelation(parent.id, child.id);
			});
			++treeIndex;
		}
	}

	const isFormalTree		= hierarchical.checkIfTree();
	const positionedNodes	= new Set<Id>;
	const lastNodeOnLevel:	Id[] = [];

	const getPosition	= options.vertical
		? (node: Id) => body.nodes[node].centre.x
		: (node: Id) => body.nodes[node].centre.y;
	const setPosition	= options.vertical
		? (node: Id, pos: number) => body.nodes[node].centre.x = pos
		: (node: Id, pos: number) => body.nodes[node].centre.y = pos;

	const nodeSpacing	= options.nodeSpacing;

	// This method checks for overlap and if required shifts the branch. It also keeps records of positioned nodes.
	// Finally it will enumerate the branches from the largest hubs and place the nodes on a X position that ensures there will be no overlap.
	const validatePositionAndContinue = (parentId: Id, pos: number) => {
		const parentLevel	= distribution.levels[parentId];

		// if overlap has been detected, we shift the branch
		if (lastNodeOnLevel[parentLevel]) {
			const previousPos = getPosition(lastNodeOnLevel[parentLevel]);
			if (pos - previousPos < nodeSpacing) {
				const diff			= previousPos + nodeSpacing - pos;
				const sharedParent	= hierarchical.findCommonParent(lastNodeOnLevel[parentLevel], parentId);
				
				for (const i of hierarchical.getBranchNodes(sharedParent?.withChild ?? parentId).keys())
					setPosition(i, getPosition(i) + diff);
			}
		}

		lastNodeOnLevel[parentLevel] = parentId;
		positionedNodes.add(parentId);

		const childRef = hierarchical.children[parentId];
		if (!childRef)
			return;

		childRef.sort((a, b) => getPosition(a) - getPosition(b));

		// position the childNodes

		for (let i = 0; i < childRef.length; i++) {
			const childId 		= childRef[i];

			// check if the child node is below the parent node and if it has already been positioned.
			if (distribution.levels[childId] > parentLevel && !positionedNodes.has(childId)) {
				// get the amount of space required for this node. If parent the width is based on the number of children
				const pos = i === 0
					? getPosition(parentId)
					: getPosition(childRef[i - 1]) + nodeSpacing;
				distribution.addToOrdering(childId);
				setPosition(childId, pos);
				validatePositionAndContinue(childId, pos);
			} else {
				return;
			}
		}

		distribution.addToOrdering(parentId);
		// center the parent nodes
		setPosition(parentId, real.extent.from(childRef.map(i => getPosition(i))).centre());
	};

	// check the distribution of the nodes per level
	const levelNodes: Record<number, Id[]> = {};

	for (const node of nodes) {
		const level = distribution.levels[node.id];
		(levelNodes[level] ??= []).push(node.id);
		if (options.vertical) {
			node.centre.y = options.levelSeparation * level;
			node.fixed.y = true;
		} else {
			node.centre.x = options.levelSeparation * level;
			node.fixed.x = true;
		}
	}

	// start placing all the level 0 nodes first, then recursively position their branches

	for (const level in levelNodes) {
		// sort nodes in level by position:
		const nodes		= levelNodes[level];
		nodes.sort((a, b) => getPosition(a) - getPosition(b));
		let handledNodeCount = 0;

		for (let i = 0; i < nodes.length; i++) {
			const node = nodes[i];
			if (!positionedNodes.has(node)) {
				const pos	= handledNodeCount ? getPosition(nodes[i - 1]) + nodeSpacing : 0;
				distribution.addToOrdering(node);
				setPosition(node, pos);
				if (isFormalTree)
					validatePositionAndContinue(node, pos);

				handledNodeCount++;
			}
		}
	}

	// condense the whitespace
	if (options.blockShifting) {
		// method to remove whitespace between branches. Because we do bottom up, we can center the parents
		for (let i = 0, didShift = true; i < 5 && didShift; i++) {
			didShift = false;
			for (const ordering of distribution.ordering.reverse()) {
				for (let j = 0; j < ordering.length - 1; j++) {
					if (shiftElementsCloser(hierarchical, ordering[j], ordering[j + 1], nodeSpacing, distribution, getPosition, setPosition)) {
						centerParent(hierarchical, ordering[j + 1], nodeSpacing, distribution, getPosition, setPosition);
						didShift = true;
					}
				}
			}
		}
	}

	// minimize edge length
	if (options.edgeMinimization) {
		const branches: Record<Id, Set<Id>> = {};
		for (let i = 0, didShift = true; i < 20 && didShift; i++) {
			didShift = false;
			for (const ordering of distribution.ordering.reverse()) {
				for (const nodeId of ordering) {
					const node	= body.nodes[nodeId];
					const adjacent:	Id[] = node.edges.filter(edge => edge.to != edge.from).map(edge => edge.other(node)!.id);
					didShift = minimizeEdgeLength(hierarchical, branches, nodeId, adjacent, nodeSpacing, options.levelSeparation, 1000, distribution, getPosition, setPosition) || didShift;
				}
			}
		}
	}

	// center all parents
	if (options.parentCentralization) {
		for (const nodes of distribution.ordering.reverse()) {
			for (const node of nodes)
				centerParent(hierarchical, node, nodeSpacing, distribution, getPosition, setPosition);
		}
	}

	// shift the trees
	const treeSizes: real.extent[] = [];
	for (let i = 0; ; i++) {
		const extent = real.extent.from(Object.keys(trees).filter(nodeId => trees[nodeId] === i).map(id => getPosition(id)));
		if (extent.min === Infinity)
			break;
		treeSizes.push(extent);
	}

	for (let i = 0, offset = 0; i < treeSizes.length - 1; i++) {
		offset += treeSizes[i].max - treeSizes[i + 1].min + options.treeSpacing;
		for (const nodeId in trees) {
			if (trees[nodeId] === i + 1)
				setPosition(nodeId, getPosition(nodeId) + offset);
		}
	}
}

//-----------------------------------------------------------------------------
// IMPROVED (NON-HIERARCHICAL) LAYOUT
//-----------------------------------------------------------------------------

// Floyd–Warshall
// algorithm for finding shortest paths in a weighted graph with positive or negative edge weights (but with no negative cycles)
// https://en.wikipedia.org/wiki/Floyd–Warshall_algorithm

function FloydWarshall(nodes: Node[]): Record<Id, Record<Id, number>> {
	// prepare matrix with large numbers
	const D_matrix = Object.fromEntries(nodes.map(i => [i.id,
		Object.fromEntries(nodes.map(j => [j.id, i === j ? 0 : 1e9]))
	]));

	// put the weights for the edges in. This assumes unidirectionality.
	for (const node of nodes) {
		const D = D_matrix[node.id];
		for (const edge of node.edges) {
			const other = edge.other(node);
			if (other) {
				const D2 = D_matrix[other.id];
				if (D2)
					D[other.id] = D2[node.id] = 1;
			}
		}
	}


	// Adapted FloydWarshall based on unidirectionality to greatly reduce complexity.
	for (const k of nodes) {
		const Dk = D_matrix[k.id];
		for (const i of nodes) {
			if (i !== k) {
				const Di	= D_matrix[i.id];
				for (const j of nodes) {
					if (j === i)
						break;
					const Dj	= D_matrix[j.id];
					Di[j.id] = Dj[i.id] = Math.min(Di[j.id], Di[k.id] + Dk[j.id]);
				}
			}
		}
	}

	return D_matrix;
}

// Kamada-Kawai
// "AN ALGORITHM FOR DRAWING GENERAL UNDIRECTED GRAPHS" -- Tomihisa KAMADA and Satoru KAWAI in 1989

async function KamadaKawai(nodeArray: Node[], edgeLength: number, edgeStrength: number, progress?: () => Promise<void>) {
	const moveableNodes = nodeArray.filter(node =>
		!node.options.pos
		&& (!node.fixed || (!node.fixed.x || !node.fixed.y))
	);

	if (moveableNodes.length < 2)
		return;

	const E_sums:	Record<Id, float2>				= {};
	interface EKLentry {
		E: float2;	// energies between nodes
		K: number;	// spring constants times shortest path
		L: number;	// edge length times shortest path
	}

	function calcEnergy(entry: EKLentry, d: float2) {
		return d.scale(1 - entry.L / d.len()).scale(entry.K);
	}

	const EKL: Record<Id, Record<Id, EKLentry>> = {};

	// get distance matrix
	const D_matrix	= FloydWarshall(nodeArray); // distance matrix
	const nodes		= Object.fromEntries(nodeArray.map(node => [node.id, node]));
	const nodeIds	= Object.keys(nodes);

	for (const i of nodeIds) {
		EKL[i] = Object.fromEntries(nodeIds.map(j => [j, {
			E: float2.zero(),
			K: edgeStrength * D_matrix[i][j] ** -2,
			L: edgeLength * D_matrix[i][j]
		}]));
	}

	for (const m of nodeIds) {
		const posm 	= nodes[m].centre;
		const rowm	= EKL[m];

		for (const i of nodeIds) {
			if (i == m)
				break;
			rowm[i].E	= EKL[i][m].E = calcEnergy(rowm[i], posm.sub(nodes[i].centre));
		}
	}

	for (const m of nodeIds)
		E_sums[m] = nodeIds.reduce((acc, i) => i !== m ? acc.add(EKL[m][i].E) : acc, float2.zero());

	// move the node based on it's energy
	// the dx and dy are calculated from the linear system proposed by Kamada and Kawai
	function moveNode(m: Id) {
		const dE 	= E_sums[m];
		const posm	= nodes[m].centre;
		const rowm	= EKL[m];

		let dx2		= 0;
		let dxdy	= 0;
		let dy2		= 0;
		for (const i of nodeIds) {
			if (i != m) {
				const d		= posm.sub(nodes[i].centre);
				const kmat	= rowm[i].K;
				const factor = rowm[i].L * d.lensq() ** -1.5;
				dx2		+= kmat * (1 - d.y * d.y * factor);
				dy2		+= kmat * (1 - d.x * d.x * factor);
				dxdy	+= kmat * (d.x * d.y * factor);
			}
		}

		const dy = (dE.x * dxdy + dE.y * dx2) / (dxdy * dxdy - dy2 * dx2);
		const dx = -(dxdy * dy + dE.x) / dx2;

		// move the node
		posm.x += dx;
		posm.y += dy;

		// Update method, just doing single column (rows are auto-updated) (update all sums)
		dE.x = dE.y= 0;// 		= float2.zero();
		for (const i of nodeIds) {
			if (i != m) {
				// calc new energy
				const e		= calcEnergy(rowm[i], posm.sub(nodes[i].centre));
				const diff	= e.sub(rowm[i].E);
				rowm[i].E 	= e;
				dE.selfAdd(e);

				// add new energy to sum of each column
				E_sums[i].selfAdd(diff);
			}
		}
	}

	// calculate positions
	const threshold			= 0.01;
	const innerThreshold	= 1;//0.01;
	const maxIterations		= Math.max(1000, Math.min(10 * Object.keys(nodes).length, 6000));
	const maxInnerIterations = 5;


	let maxEnergy = 1e9;
	let prevId: Id	= 0;

	let i = 0;
	for (/*let i = 0*/; maxEnergy > threshold && i < maxIterations; ++i) {
		if (progress)
			await progress();

		// get highest energy node
		maxEnergy	= -1;
		
		let maxId: Id	= 0;
		for (const node of moveableNodes) {
			const dE		= E_sums[node.id];
			const dE_len	= dE.lensq();
			if (maxEnergy < dE_len && node.id !== prevId) {
				maxEnergy	= dE_len;
				maxId 		= node.id;
			}
		}

		prevId = maxId;
		const dE	= E_sums[maxId];
		for (let j = 0; j < maxInnerIterations; ++j) {
			moveNode(maxId);
			//await progress();
			if (dE.len() < innerThreshold)
				break;
		}

	}

	// shift to center so gravity does not have to do much
	const center = centreOfMass(Object.values(nodes));
//	const center = extent2.from(Object.values(nodes).map(i => i.centre)).centre();
	for (const node of Object.values(nodes))
		node.centre.selfSub(center);

	console.log(`maxEnergy=${maxEnergy} after ${i} iterations`);
}

async function wait(t: number) {
	return new Promise<void>(resolve => setTimeout(resolve, t * 1000));
}

function randomPositions(nodes: Node[], rng: RNG) {
	const	radius	= nodes.length + 50;
	for (const node of nodes) {
		const angle = 2 * Math.PI * rng.next();
		if (!node.options.pos)
			node.centre = float2.cossin(angle).scale(radius);
	}
}

async function layoutImproved(body: Network, nodes: Node[], options: LayoutOptions) {
	const springLength		= options.springLength;
	const springConstant	= options.springConstant;
	const rng				= new Alea(options.randomSeed);

	let 	havePos	= 0;
	const 	parent	= nodes[0].parent;
	for (const node of nodes) {
		if (node.parent !== parent)
			throw new Error("should all have same parent!");
		if (node.options.pos)
			++havePos;
	}

	// if more than half of the nodes didn't have a predefined position, try to position
	if (havePos < 0.5 * nodes.length) {
		const generatedClusters: ClusterNode[] = [];

		// if there are a lot of nodes, cluster before we run the algorithm
		if (nodes.length > options.clusterThreshold) {

			const clusterOptions = {
				nodes: {group: "cluster"},
				edges: {font: { multi: false }, width: 2 }	as EdgeMods,
			};

			// increase the size of the edges
			//springLength = Math.max(150, 2 * nodes.length);

			const MAX_LEVELS	= 10;
			let level			= 0;
			while (nodes.length > options.clusterThreshold && level <= MAX_LEVELS) {
				level += 1;
				const clusters = clusterByEdgeCount(body, nodes, level, clusterOptions);
				generatedClusters.push(...clusters);
				nodes = [...nodes.filter(node => node.parent === parent), ...clusters];

				//if (before === nodes.length && level % 3 !== 0) {
				//	console.info("This network could not be positioned by this version of the improved layout algorithm. Please disable improvedLayout for better performance.");
				//	springLength = 0;
				//	break;
				//}
			}

			if (level > MAX_LEVELS)
				console.info("The clustering didn't succeed within the number of interations allowed; progressing with partial result.");
		}

		// layout non-clustered nodes
		randomPositions(nodes, rng);
		await KamadaKawai(nodes, springLength, springConstant, async () => {
			body.emit('progress');
			wait(1/60);
		});

		// layout each generated cluster
		for (const c of generatedClusters) {
			randomPositions(Object.values(c.children), rng);
			KamadaKawai(Object.values(c.children), springLength, springConstant);
		}
/*
		// uncluster all clusters
		for (const c of generatedClusters)
			c.open(body);
		*/
	}
}

//-----------------------------------------------------------------------------
//	Cluster
//-----------------------------------------------------------------------------
type ClusterCondition = (node: Node, child?: Node)=>boolean;

export interface ClusterOptions {
	nodes?:			NodeMods,
	edges?:			EdgeMods,
	minCluster?: 	number,
	scale?:			number,
	condition?:		ClusterCondition,
}

class ClusterEdge extends Edge {
	children: Record<Id, Edge> = {};

	constructor(from: Node | undefined, to: Node | undefined, options: EdgeConstruction, body: Network) {
		if (!from || !to)
			console.log("disconnected");

		if (!(from instanceof ClusterNode) && !(to instanceof ClusterNode))
			console.log("bad cluster edge");

		const id = `clusterEdge:${from?.id}->${to?.id}`;
		super(from, to, {...options, id, from: from?.id ?? 0, to: to?.id ?? 0}, body);
		body.edges[id] = this;
	}

	addChild(child: Edge) {
		const oldparent = child.parent;
		if (oldparent)
			oldparent.removeChild(child);
		this.children[child.id] = child;
		child.parent = this;
	}

	removeChild(child: Edge) {
		if (child.parent !== this || this.children[child.id] !== child)
			return;
		delete child.parent;
		delete this.children[child.id];
		// handled by later remove
		//if (Object.keys(this.children).length == 0)
		//	this.dispose();
	}

	open(body: Network, cluster: Node) {
		console.log(`Open ${this.id}`);

		if (this.parent) {
			// Transfer cluster edges which are clustered
			const replacing	= this.parent.children;
			if (replacing[this.id]) {
				delete replacing[this.id];
				Object.values(this.children).forEach(edge => {
					replacing[edge.id] = edge;
					edge.parent = this.parent;
				});
			}

		} else {
			const otherNode		= this.other(cluster);
			const otherCluster	= otherNode instanceof ClusterNode ? otherNode : undefined;

			for (const edge of Object.values(this.children)) {
				// if the other node is in another cluster, we transfer ownership of edge to the other cluster
				if (otherCluster) {
					const other = edge.from?.parent == otherCluster ? edge.to : edge.from;
					let newEdge = otherCluster.findEdge(other!);
					if (!newEdge) {
						// create new clusterEdge from the otherCluster
						newEdge = new ClusterEdge(
							edge.from?.parent	== otherCluster ? otherCluster : edge.from,
							edge.to?.parent		== otherCluster ? otherCluster : edge.to,
							{...edge.options, ...otherCluster.edgeProperties},
							body
						);
						otherCluster.edges.push(newEdge);
					}
					newEdge.children[edge.id] = edge;
					edge.parent = newEdge;
				} else {
					delete edge.parent;
				}
			}
		}

		super.dispose();
	}

	dispose() {
		console.log('ClusterEdge dispose');
		super.dispose();
	}


	endPointsValid(body: Network) {
		return super.endPointsValid(body)
			&& Object.values(this.children).some(edge => edge.endPointsValid(body));
	}
}

export class ClusterNode extends Node {
	edges:		ClusterEdge[] = [];

	constructor(
		public options:			NodeMods & {id: Id, minNodes: number, scale: number},
		public children:		Record<Id, Node>,
		public edgeProperties?:	EdgeMods
	) {
		const parent	= Object.values(children)[0].parent;	// all must be the same
		super(options, parent);
		this.radius		= Math.ceil(Math.sqrt(Object.values(this.children).length)) * 150 / 2;

		for (const node of Object.values(this.children)) {
			if (node.parent)
				delete node.parent.children[node.id];
			node.parent = this;
		}
		this.centre = float2.extent.from(Object.values(children).map(node => node.centre)).centre();
	}

	findEdge(other: Node) {
		return this.edges.find(edge => edge.other(this) === other);
	}

	private createNodeEdge(body: Network, edge: Edge) {
		const from	= edge.from!;
		const to	= edge.to!;
		if (from.parent === this && to.parent === this)
			return;

		let other		= from.parent === this ? to : from;
		const parent	= edge.parent;

		if (parent) {
			if (other.parent)
				other = other.parent;

			let newEdge	= this.findEdge(other);
			if (!newEdge) {
				newEdge = new ClusterEdge(this, other, {...edge.options, ...this.edgeProperties}, body);
				if (other instanceof ClusterNode) {
					other.edges.push(newEdge);
					parent.addChild(newEdge);
					//other.createNodeEdge(body, newEdge);
				}
				this.edges.push(newEdge);
			}
			newEdge.addChild(edge);

		} else {
			let newEdge	= this.findEdge(other);
			if (!newEdge) {
				newEdge = new ClusterEdge(this, other, {...edge.options, ...this.edgeProperties}, body);
				this.edges.push(newEdge);
			}
			newEdge.addChild(edge);
		}
	}

	createEdges(body: Network) {
		for (const node of Object.values(this.children)) {
			for (const edge of node.edges)
				this.createNodeEdge(body, edge);
		}
	}

	open(body: Network) {
		console.log(`Open ${this.id}`);
		const parent	= this.parent;

		if (parent)
			delete parent.children[this.id];

		// Transfer nodes
		for (const node of Object.values(this.children)) {
			node.parent	= parent;
			if (parent)
				parent.children[node.id] = node;
			node.vel	= float2(this.vel.x, this.vel.y);
			node.centre = this.centre.add(node.centre.scale(this.options.scale));
		}

		// copy the edges because we cannot iterate over an object that we add or remove from
		for (const edge of [...this.edges]) {
			edge.open(body, this);
			delete body.edges[edge.id];
		}

		// remove me
		delete body.nodes[this.id];
		this.dispose();
	}
/*
	addNode(body: Network, node: Node) {
		if (node.parent)
			delete node.parent.children[node.id];
		node.parent = this;
		this.createNodeEdges(body, node);
	}
*/
	removeNode(body: Network, node: Node) {
		if (node.parent !== this || this.children[node.id] !== node)
			return;

		delete this.children[node.id];
		node.vel	= float2(this.vel.x, this.vel.y);
		node.centre = this.centre.add(node.centre.scale(this.options.scale));
		node.parent = this.parent;

		if (this.parent) {
			for (const edge of node.edges)
				this.parent.createNodeEdge(body, edge);
		} else {
			// remove cluster edges for unclustered-unclustered edges
			for (const edge of node.edges) {
				if (edge.parent && !edge.other(node)!.parent)
					edge.parent.removeChild(edge);
			}
		}

	}
}


let clusterCounter = 0;
function makeClusterNode(body: Network, childNodes: Record<Id, Node>, options: ClusterOptions): ClusterNode {
	const parent = Object.values(childNodes)[0].parent;
	if (Object.values(childNodes).some(node => node.parent !== parent))
		throw new Error("All nodes must have the same parent");
	const id		= options.nodes?.id ?? "cluster:" + clusterCounter++;
	//const pos		= extent2.from(Object.values(childNodes).map(node => node.centre)).centre();
	const cluster	= new ClusterNode({id, label: id as string, /*pos,*/ minNodes: options.minCluster ?? 2, scale: options.scale ?? 1 / 4, ...options.nodes}, childNodes, options.edges);
	
	body.nodes[cluster.id]	= cluster;

	cluster.update(body.nodeOptions(cluster));
	cluster.createEdges(body);
	return cluster;
}


export function clusterByHubsize(body: Network, nodes: Node[], hubsize: number, options: ClusterOptions): ClusterNode[] {
	if (!hubsize) {
		// how many connections denote an important hub
		const stats = new statistics1;
		for (const node of nodes)
			stats.add(node.edges.length);

		// always have at least one to cluster
		hubsize = Math.max(stats.max, Math.floor(stats.mean + 2 * stats.standardDeviation));
	}

	return nodes.filter(node => node.edges.length >= hubsize).map(i => clusterByConnection(body, i, options)).filter(i => !!i);
}

// suck all connected nodes of a node into the node
export function clusterByConnection(body: Network, node: Node, options: ClusterOptions): ClusterNode|undefined {
	options.nodes	= {pos: node.centre, fixed: node.fixed, ...options.nodes};

	const childNodes: Record<Id, Node> = {};
	//if (!node.parent)
		childNodes[node.id] = node;

	// collect the nodes that will be in the cluster
	for (const edge of node.edges) {
		if (!edge.parent) {
			const child = edge.other(node);
			//if (child && !child.parent && child !== node && (!options.condition || options.condition(node, child)))
			if (child && child !== node && (!options.condition || options.condition(node, child)))
				childNodes[child.id]	= child;
		}
	}

	return Object.keys(childNodes).length >= (options.minCluster ?? 2)
		? makeClusterNode(body, childNodes, options)
		: undefined;
}

// Cluster all nodes that have only X edges
export function clusterByEdgeCount(body: Network, nodes: Node[], edgeCount: number, options: ClusterOptions): ClusterNode[] {
	const clusters:  Record<Id, Node>[] = [];
	const usedNodes	= new Set<Id>;//(Object.keys(this.body.nodes).filter(id => this.isClusteredId(id)));
	const nodeIds	= new Set<Id>(nodes.map(node => node.id));

	// collect the nodes that will be in the cluster
	for (const node of nodes) {
		// if this node is already used in another cluster this session, we do not have to re-evaluate it
		if (!usedNodes.has(node.id)) {
			usedNodes.add(node.id);

			const edges	= node.edges.filter(edge => !edge.parent && nodeIds.has(edge.other(node)!.id));

			// this node qualifies, we collect its neighbours to start the clustering process
			if (edges.length === edgeCount) {
				let gatheringSuccessful = true;
				const childNodes: Record<Id, Node> = {};

				for (const edge of edges) {
					const child = edge.other(node);
					if (child && !usedNodes.has(child.id)) {
						if (options.condition && !options.condition(node, child)) {
							gatheringSuccessful = false;
							break;
						}
						childNodes[child.id] = child;
					}
				}

				// add to the cluster queue
				if (gatheringSuccessful && Object.keys(childNodes).length > 0) {
					for (const child of Object.values(childNodes))
						usedNodes.add(child.id);

					// If any of the found nodes is part of a cluster found in this method, add the current values to that cluster
					const foundCluster = clusters.find(cluster => {
						for (const m in childNodes) {
							if (cluster[m])
								return true;
						}
						return false;
					});
					if (foundCluster) {
						for (const m in childNodes)
							foundCluster[m] ??= childNodes[m];

					} else {
						// Create a new cluster group
						childNodes[node.id]	= node;
						clusters.push(childNodes);
					}
				}
			}
		}
	}

	const minNodes = options.minCluster ?? 2;
	return clusters.filter(i => Object.keys(i).length >= minNodes)
		.map(i => makeClusterNode(body, i, options));
}

// Scan all edges for changes in clustering and adjust this if necessary.
export function clusterUpdateState(body: Network) {
	for (let changed = true; changed; ) {
		// get all clusters
		const clusters = Object.values(body.nodes).filter(node => node instanceof ClusterNode);

		// delete bad edges
		for (const edge of Object.values(body.edges)) {
			if (!edge.endPointsValid(body))
				delete body.edges[edge.id];
		}

		// Remove edges from cluster nodes
		for (const cluster of clusters) {
			cluster.edges = cluster.edges.filter(edge => {
				if (!body.edges[edge.id])
					return false;
				// Remove edges from cluster edges
				edge.children = Object.fromEntries(Object.values(edge.children).filter(edge => !edge.endPointsValid(body)).map(edge => [edge.id, edge]));
				return Object.keys(edge.children).length > 0;
			});
		}

		// Check changed cluster state of edges

		// Iterating over keys here, because edges may be removed in the loop
		Object.keys(body.edges).forEach(edgeId => {
			const edge			= body.edges[edgeId];
			const clusterFrom	= edge.from?.parent;
			const clusterTo		= edge.to?.parent;
			const cluster		= clusterFrom || clusterTo;

			if (cluster) {
				if (!edge.parent) {
					// add edge to clustering
					const other		= clusterFrom ? edge.to : edge.from;
					const newEdge	= new ClusterEdge(
						edge.from	== other ? other : cluster,
						edge.to		== other ? other : cluster,
						{...edge.options, ...cluster.edgeProperties},
						body,
					);
					newEdge.addChild(edge);
				}
			} else if (edge.parent) {
				delete edge.parent;	// This should not be happening
			}
		});

		// Clusters may be nested to any level. Keep on opening until nothing to open
		changed		= false;
		for (;;) {
			// Determine the ids of clusters that need opening
			const clustersToOpen = clusters.filter(cluster => Object.keys(cluster.children).length < cluster.options.minNodes);
			if (!clustersToOpen.length)
				break;

			for (const cluster of clustersToOpen)
				cluster.open(body);

			changed = true;
		}
	}
}

//-----------------------------------------------------------------------------
//	Physics
//-----------------------------------------------------------------------------

abstract class PhysicsSolver {
	constructor(public engine: PhysicsEngine, protected options: ModelOptions) {}
	abstract solve(nodes: Node[], edges: Edge[], forces: Record<Id, float2>): void;
}

const ModelDefault: ModelOptions = {
	theta:				0.5,
	repulsionConstant:	0,
	centralGravity:		0,
	springLength:		0,
	springConstant:		0,
	damping:			0,
	nodeDistance:		0,
	avoidOverlap:		0,
};

const PhysicsDefault: PhysicsOptions = {
	maxVelocity:		50,
	minVelocity:		0.75, // px/s
	solver:				"barnesHut",
	stabilization: {
		iterations: 		1000, // maximum number of iteration to stabilize
		updateInterval:		10,
		adaptiveTimestep:	true,
	},
	timestep:			1,
	wind:				float2.zero(),
	centerOfGravity:	float2.zero(),
};


const ModelDefaults: Record<string, Partial<ModelOptions>> = {
	barnesHut: {
		theta: 0.5,
		repulsionConstant: -2000,
		centralGravity: 0.3,
		springLength: 95,
		springConstant: 0.04,
		damping: 0.09,
		avoidOverlap: 0,
	},
	forceAtlas2Based: {
		theta: 0.5,
		repulsionConstant: -1,
		centralGravity: 0.01,
		springConstant: -0.1,
		damping: 0.04,
		avoidOverlap: 0,
	},
	repulsion: {
		centralGravity: 0.2,
		springLength: 200,
		springConstant: 0.05,
		nodeDistance: 100,
		damping: 0.09,
		avoidOverlap: 0,
	},
	hierarchicalRepulsion: {
		centralGravity: 0.0,
		springLength: 100,
		springConstant: 0.01,
		nodeDistance: 120,
		damping: 0.09,
	},
};

class PhysicsEngine {
	options: PhysicsOptions	= PhysicsDefault;

	nodes1:			Node[] = [];
	edges1:			Edge[] = [];

	private nodes:	Node[] = [];
	private edges:	Edge[] = [];
	vias:			Record<Id, Node>	= {};
	private forces:	Record<Id, float2>	= {};

	stepcount			= 0;
	enabled				= true;
	ready				= false;
	runDoubleSpeed		= false;
	stabilizing			= false;
	damping				= 0;

	solvers:		PhysicsSolver[] = [];
	discards:		dispose[]		= [];

	constructor(public body: Network, options?: PhysicsMods) {
		if (typeof options === "boolean" && !options)
			return;

		this.setOptions(options);
		this.discards = [
			this.body.on("initPhysics",		async (id?: Id, stabilization = false) => {
				const scope		= id === undefined ? undefined : this.body.nodes[id];
				const cluster	= scope instanceof ClusterNode ? scope : undefined;
				this.setPhysicsData(cluster, cluster
					? Object.values(cluster.children).filter(node => node.physics)
					: Object.values(this.body.nodes).filter(node => !node.parent && node.physics)
				);

				if (this.enabled && this.nodes.length) {
					if (stabilization) {
						this.stabilizing	= true;
						this.body.emit("startStabilizing");
						const stable = await this.stabilize();
						this.ready	= true;

						if (this.stabilizing) {
							this.stabilizing	= false;
							this.body.emit("stabilized", stable);
						}
					} else {
						this.ready = true;
						this.body.emit("stabilized", false);
					}
				}
			}),

			//this.body.on("_dataChanged", 	() => this.updatePhysicsData()),
			this.body.on("resetPhysics",	() => this.ready = false),
			this.body.on("disablePhysics",	() => this.enabled = false),
			this.body.on("destroy", 		() => this.discards.forEach(d => d.dispose())),
			this.body.on("stepSimulation", ()=> {
				this.stabilizing = false;
				//const startTime		= Date.now();
				const {maxNodeSpeed} = this.physicsStep(this.options.timestep);
				//const physicsTime	= Date.now() - startTime;
		
				// check if the physics have settled
				if (maxNodeSpeed < this.options.minVelocity) {
					this.body.emit("stabilized", true);
					return;
				}
		
				// run double speed if it is a little graph
				//if (physicsTime < 0.4 * this.simulationInterval || this.runDoubleSpeed) {
				//	this.physicsStep(this.options.timestep);
				//	// this makes sure there is no jitter. The decision is taken once to run it at double speed.
				//	this.runDoubleSpeed = true;
				//}
				this.body.emit("stepDone");
			}),
		];
	}

	setOptions(options?: PhysicsMods) {
		this.options	= {...PhysicsDefault, ...options,
			stabilization: {...PhysicsDefault.stabilization, ...options?.stabilization},
		};

		const modelOptions = {...ModelDefault, ...ModelDefaults[this.options.solver], ...options?.modelOptions};

		switch (this.options.solver) {
			case "forceAtlas2Based":
				this.solvers = [
					new ForceAtlas2BasedRepulsionSolver(this, modelOptions),
					new ForceAtlas2BasedAttractionSolver(this, modelOptions),
					//new SpringSolver(this, modelOptions),
					//new ForceAtlas2BasedCentralGravitySolver(this, modelOptions),
					new GlobalSpringSolver(this, modelOptions),
				];
				break;

			case "repulsion":
				this.solvers = [
					new RepulsionSolver(this, modelOptions),
					new SpringSolver(this, modelOptions),
					new CentralGravitySolver(this, modelOptions),
				];
				break;

			case "hierarchicalRepulsion":
				this.solvers = [
					new HierarchicalRepulsion(this, modelOptions),
					new HierarchicalSpringSolver(this, modelOptions),
					new CentralGravitySolver(this, modelOptions),
				];
				break;

			case 'barnesHut':
				this.solvers = [
					new BarnesHutRepulsionSolver(this, modelOptions),
					new SpringSolver(this, modelOptions),
					//new GlobalSpringSolver(this, modelOptions),
					new CentralGravitySolver(this, modelOptions),
				];
				break;
		}

		//this.solvers.push(new GridAttraction(this, modelOptions));
		
		this.damping	= modelOptions.damping;
		this.enabled	= true;
	}

	// Simulate `nodes`, which are `cluster`'s children (or the top level); edges that leave the cluster pull towards fixed nodes where they cross its border
	setPhysicsData(cluster: ClusterNode | undefined, nodes: Node[]) {
		this.forces	= {};
		this.nodes1	= nodes;
		this.nodes	= [...nodes];
		this.vias	= {};

		const perimNodes: Record<Id, Node> = cluster ? Object.fromEntries(cluster.edges.map(edge => {
			const from	= edge.from === cluster;
			const pos	= this.body.request('edgePos', edge.id, from) ?? edge.getCurve().evaluate(from ? 0 : 1);
			return [edge.id, new Node({id: 'perimeter', pos: float2(pos.x, pos.y).sub(cluster.centre).scale(1 / cluster.options.scale), fixed: {x: true, y: true}})];
		})) : {};

		const edges:		Record<Id, Edge>	= {};
		const perimEdges:	Edge[]				= [];

		for (const node of nodes) {
			for (const edge of node.edges) {
				if (!edges[edge.id] && edge.options.physics) {
					if (!edge.parent) {
						edges[edge.id] = edge;
					} else if (cluster && edge.parent.connects(cluster)) {
						perimEdges.push(new Edge(node, perimNodes[edge.parent.id], edge.options, this.body));
					}
				}
			}
		}

		this.edges1 = Object.values(edges);
		this.edges = [...perimEdges, ...this.edges1];
		for (const edge of this.edges) {
			if (edge.type instanceof EdgeTypeDynamic) {
				const via = new Node({
					id:			"vianode:" + edge.id,
					//shape:		'none',
					pos:		edge.type.via,
				});
				via.mass	= 1;
				via.physics	= true;
				this.vias[edge.id] = via;
				this.nodes.push(via);
			}
		}

	}
	
	async stabilize(tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))): Promise<boolean> {

		const factor			= 1.2; 							// Factor for increasing/decreasing the timestep
		const adaptiveThreshold = this.options.stabilization.adaptiveTimestep ? this.nodes.length * 5 : 0;	// the velocity threshold (energy in the system) for the adaptivity toggle
		const adaptiveInterval	= 3;
		const updateInterval	= this.options.stabilization.updateInterval;

		let adaptive			= false;
		let timestep			= this.options.timestep;
		let stabilized			= false;

		for (let i = 0; !stabilized && this.stabilizing && i < this.options.stabilization.iterations; i++) {
			if (i % updateInterval === 0)
				this.body.emit("stabilizing", i);

			if (adaptive && i % adaptiveInterval === 0) {
				for (;;) {
					await tick();
					const pass = this.adaptiveTick(timestep, 0.3);
					if (pass) {
						timestep *= factor;
						break;
					}
					timestep = Math.max(this.options.timestep, timestep / factor);

					// keep checking adaptivity while the timestep is larger than 2 times the original
					if (timestep < this.options.timestep * 2)
						break;
				}

			} else {
				await tick();
				const {sumNodeSpeed, maxNodeSpeed} = this.physicsStep(timestep);
				adaptive	= sumNodeSpeed < adaptiveThreshold;
				stabilized	= maxNodeSpeed < this.options.minVelocity;
				if (!adaptive)
					timestep = this.options.timestep;
			}
		}

		return stabilized;
	}

	physicsStep(timestep: number) {
		++this.stepcount;

		for (const node of this.nodes)
			this.forces[node.id] = float2.zero();

		for (const solver of this.solvers)
			solver.solve(this.nodes, this.edges, this.forces);

		const maxV			= this.options.maxVelocity || 1e9;
		const damping		= this.damping;
		let maxNodeSpeed	= 0;
		let sumNodeSpeed	= 0;

		const calculateComponentVelocity = (v: number, f: number, m: number) => {
			v += (f - damping * v) / m * timestep;
			return v > maxV ? maxV : v < -maxV ? -maxV : v;
		};

		for (const node of this.nodes) {
			const force	= this.forces[node.id];

			if (this.options.wind) {
				force.x += this.options.wind.x;
				force.y += this.options.wind.y;
			}

			const velocity = node.vel;

			if (!node.fixed.x) {
				velocity.x = calculateComponentVelocity(velocity.x, force.x, node.mass);
				node.centre.x += velocity.x * timestep;
			} else {
				force.x = 0;
				velocity.x = 0;
			}

			if (!node.fixed.y) {
				velocity.y = calculateComponentVelocity(velocity.y, force.y, node.mass);
				node.centre.y += velocity.y * timestep;
			} else {
				force.y = 0;
				velocity.y = 0;
			}

			const nodeVelocity = velocity.len();

			maxNodeSpeed	= Math.max(maxNodeSpeed, nodeVelocity);
			sumNodeSpeed	+= nodeVelocity;
		}

		for (const id of Object.keys(this.vias)) {
			const via = this.vias[id];
			const edge = this.body.edges[id];
			(edge.type as EdgeTypeDynamic).via	= via.centre;
		}

		//const e = new extent2;
		//for (const node of this.nodes)
		//	e.combine(extent2.fromCentreSize(node.centre, node.size));
		//const translate = e.centre();

		return {sumNodeSpeed, maxNodeSpeed};
	}

	// The timestep is good if one double step lands close to two single steps; physicsStep moves centre/vel in place, so revert from copies.
	adaptiveTick(timestep: number, posThreshold: number) : boolean {
		const saved	= this.nodes.map(node => ({pos: node.centre.dup(), vel: node.vel.dup()}));
		this.physicsStep(2 * timestep);
		const big	= this.nodes.map((node, i) => {
			const pos	= node.centre;
			node.centre	= saved[i].pos;
			node.vel	= saved[i].vel;
			return pos;
		});
		this.physicsStep(timestep);
		this.physicsStep(timestep);
		return this.nodes.every((node, i) => node.centre.sub(big[i]).lensq() <= posThreshold * posThreshold);
	}
}

//-----------------------------------------------------------------------------
//	BarnesHutSolver
//-----------------------------------------------------------------------------

class BarnesHutBranch {
	centerOfMass	= float2.zero();
	mass			= 0;
	maxWidth		= 0;
	range: 			float2.extent;
	children?: 		BarnesHutBranch[];
	node?:			Node;

	constructor(min: float2, public size: number, public level: number) {
		this.range = new float2.extent(min, min.add(float2(size, size)));
	}

	split() {
		const childLevel = this.level + 1;
		const childSize = this.size * 0.5;
		const min		= this.range.min;
		const middle	= min.add(float2(childSize, childSize));

		this.children = [
			new BarnesHutBranch(min, childSize, childLevel),
			new BarnesHutBranch(float2(middle.x, min.y), childSize, childLevel),
			new BarnesHutBranch(float2(min.x, middle.y), childSize, childLevel),
			new BarnesHutBranch(middle, childSize, childLevel),
		];
	}

	placeInTree(node: Node) {
		if (!this.children)
			return;

		//update mass
		const totalMass		= this.mass + node.mass;
		this.centerOfMass	= this.centerOfMass.scale(this.mass).add(node.centre.scale(node.mass)).scale(1 / totalMass);
		this.mass			= totalMass;
		this.maxWidth 		= Math.max(this.maxWidth, Math.max(node.size.x, node.size.y));

		const middle	= this.children[0].range.max;
		const region	= (node.centre.x > middle.x ? 1 : 0) + (node.centre.y > middle.y ? 2 : 0);
		const child		= this.children[region];

		if (child.children) {
			child.placeInTree(node);

		} else if (child.node) {
			const childNode	= child.node;
			// if there are two nodes exactly overlapping we move one node a little bit and we do not put it in the tree
			if (childNode.centre.x === node.centre.x && childNode.centre.y === node.centre.y) {
				//node.centre.x += rng.next();
				//node.centre.y += rng.next();
			} else {
				// convert into children
				child.mass			= 0;
				child.centerOfMass	= float2.zero();
				child.node			= undefined;
				child.split();
				child.placeInTree(childNode);
				child.placeInTree(node);
			}
		} else {
			// place node here
			child.node			= node;
			child.centerOfMass	= node.centre;
			child.mass			= node.mass;
			child.maxWidth 		= Math.max(node.size.x, node.size.y);
		}
	}

}

class BarnesHut {
	root: BarnesHutBranch;

	constructor(nodes: Node[], private theta: number) {
		// get the range of the nodes
		const ext		= float2.extent.from(nodes.map(node => node.centre));
		const extext	= ext.size();
		const rootSize	= Math.max(extext.x, extext.y, 1e-5);

		this.root		= new BarnesHutBranch(ext.centre().sub(float2(0.5 * rootSize, 0.5 * rootSize)), rootSize, 0);
		this.root.split();

		// place the nodes one by one recursively
		for (const node of nodes) {
			if (node.mass > 0)
				this.root.placeInTree(node);
		}
	}

	traverse(node: Node, calculate:(distance: number, d: float2, node: Node, branchMass: number) => float2) {
		const theta = this.theta;
		const recurse = (branch: BarnesHutBranch, node: Node): float2 => {
			if (branch.children || branch.node) {
				// get the distance from the center of mass to the node
				const d			= branch.centerOfMass.sub(node.centre);
				const distance	= d.len();
	
				// BarnesHut condition: branch.size / distance < theta
				if (distance * theta > branch.size || (branch.node && branch.node.id !== node.id))
					return calculate(distance, d, node, branch.mass);
	
				if (branch.children) {
					return   recurse(branch.children[0], node)
						.add(recurse(branch.children[1], node))
						.add(recurse(branch.children[2], node))
						.add(recurse(branch.children[3], node));
				}
			}
			return float2.zero();
		};
		return recurse(this.root, node);

	}
}


class BarnesHutRepulsionSolver extends PhysicsSolver {
	tree?: BarnesHut;

	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		const repulsionConstant = this.options.repulsionConstant;
		const overlapAvoidanceFactor = this.options.avoidOverlap;

		if (repulsionConstant && nodes.length > 0) {
			this.tree = new BarnesHut(nodes, this.options.theta);

			// get forces
			//const total = float2.zero();
			for (const node of nodes) {
				if (node.mass > 0) {
					const force = this.tree.traverse(node, (distance, d, node, branchMass) => {
						//if (distance < 10)
						//	d.x = distance = 10;

						//if (this.overlapAvoidanceFactor < 1 && node.radius)
						//distance = Math.max(0.1 + overlapAvoidanceFactor * node.radius, distance);// - node.radius);
						//distance = Math.max(0.1, distance - overlapAvoidanceFactor * node.radius);// - node.radius);
						if (overlapAvoidanceFactor && distance < node.radius)
							distance /= 2;
						distance = Math.max(distance, 1);
						return d.scale(repulsionConstant * branchMass * node.mass / Math.pow(distance, 3));
					});
					forces[node.id].selfAdd(force);
					//total.selfAdd(force);
				}
			}

			// adjust so total is 0
			//const adjust = total.mul(1 / nodeIndices.length);
			//for (const id of nodeIndices)
			//	forces[id].selfSub(adjust);

		}
	}
}

//-----------------------------------------------------------------------------
//	Spring Solver
//-----------------------------------------------------------------------------

class SpringSolver extends PhysicsSolver {
	solve(_nodes: Node[], edges: Edge[], forces: Record<Id, float2>) {
		const vias = this.engine.vias;
		const springConstant = this.options.springConstant;

		const calculateForces = (node1: Node, node2: Node, edgeLength: number) => {
			const d			= node1.centre.sub(node2.centre);
			const distance	= Math.max(d.len(), 0.01);
			const force		= (springConstant * (edgeLength - distance)) / distance;
			return d.scale(force);
		};

		// forces caused by the edges, modelled as springs
		for (const edge of edges) {
			const to	= edge.to!;
			const from	= edge.from!;
			const via	= vias[edge.id];

			let	fromF, toF;
			//const springLength	= (edge.options.springLength ?? this.options.springLength);// + to.radius + from.radius;
			const springLength	= Math.max(edge.options.springLength/* ?? this.options.springLength*/, to.radius + from.radius);
			if (via) {
				fromF	= calculateForces(from, via, springLength / 2);
				toF		= calculateForces(via, to, springLength / 2);
				if (forces[via.id])
					forces[via.id] = forces[via.id].sub(fromF).add(toF);

			} else {
				// the * 1.5 is here so the edge looks as large as a smooth edge. It does not initially because the smooth edges use
				// the support nodes which exert a repulsive force on the to and from nodes, making the edge appear larger.
				fromF	= calculateForces(from, to, springLength);
				toF		= fromF;
			}

			if (forces[from.id])
				forces[from.id].selfAdd(fromF);
			if (forces[to.id])
				forces[to.id].selfSub(toF);
		}
	}
}
  
//-----------------------------------------------------------------------------
//	Central Gravity Solver
//-----------------------------------------------------------------------------
 
class CentralGravitySolver extends PhysicsSolver {
	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		const gravity = this.options.centralGravity / 100;
		if (gravity) {
			const centre	= float2(this.engine.options.centerOfGravity.x, this.engine.options.centerOfGravity.y);
			//centre.selfSub(extent2.from(nodes.map(node => node.centre)).centre());

			for (const node of nodes) {
				const d			= centre.sub(node.centre);
				const distance	= d.len();
				if (distance)
			//		forces[node.id].selfAdd(d.mul(gravity / distance));
					forces[node.id].selfAdd(d.scale(gravity));
			}
		}
	}
}

//-----------------------------------------------------------------------------
//	Global Spring Solver
//-----------------------------------------------------------------------------
 
class GlobalSpringSolver extends PhysicsSolver {
	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		const gravity			= this.options.centralGravity;
		const centerOfGravity	= float2(this.engine.options.centerOfGravity.x, this.engine.options.centerOfGravity.y);
		const centerOfBody		= centreOfMass(nodes);

		const d			= centerOfGravity.sub(centerOfBody);
		const force		= d.scale(gravity);
		for (const node of nodes)
			forces[node.id].selfAdd(force);
	}
}

//-----------------------------------------------------------------------------
//	RepulsionSolver
//-----------------------------------------------------------------------------
 
class RepulsionSolver extends PhysicsSolver {
	rng = new Alea("REPULSION SOLVER");

	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		// repulsing forces between nodes
		const nodeDistance = this.options.nodeDistance;

		// approximation constants
		const a = -2 / 3 / nodeDistance;
		const b = 4 / 3;

		for (const i of nodes) {
			for (const j of nodes) {
				if (j === i)
					break;

				const d = j.centre.sub(i.centre);
				let distance = d.len();
				if (distance === 0)
					distance = d.x = 0.1 * this.rng.next();

				if (distance < 2 * nodeDistance) {
					const repulsingForce = distance < 0.5 * nodeDistance ? 1.0 : a * distance + b; // linear approx of  1 / (1 + Math.exp((distance / nodeDistance - 1) * steepness))
					const f = d.scale(repulsingForce / distance);
					forces[i.id].selfSub(f);
					forces[j.id].selfAdd(f);
				}
			}
		}
	}
}

//-----------------------------------------------------------------------------
//	ForceAtlas2Based
//-----------------------------------------------------------------------------

class ForceAtlas2BasedRepulsionSolver extends PhysicsSolver {
	rng = new Alea("FORCE ATLAS 2 BASED REPULSION SOLVER");
	overlapAvoidanceFactor	= 0;

	constructor(engine: PhysicsEngine, options: ModelOptions) {
		super(engine, options);
		// if 1 then min distance = 0.5, if 0.5 then min distance = 0.5 + 0.5*node.shape.radius
		this.overlapAvoidanceFactor = 1 - Math.max(0, Math.min(1, this.options.avoidOverlap!));
	}

	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		if (this.options.repulsionConstant && nodes.length > 0) {
			const tree = new BarnesHut(nodes, this.options.theta);

			// get forces
			for (const node of nodes) {
				if (node.mass > 0) {
					const force = tree.traverse(node, (distance, d, node, branchMass) => {
						//if (distance === 0)
						//	distance = d.x = 0.1 * this.rng.next();
				
						//if (this.overlapAvoidanceFactor < 1 && node.radius)
						distance = Math.max(0.1 + this.overlapAvoidanceFactor * node.radius, distance - node.radius);
				
						const degree	= node.edges.length + 1;
						return d.scale((this.options.repulsionConstant * branchMass * node.mass * degree) / Math.pow(distance, 2));
					});
					forces[node.id].selfAdd(force);
				}
			}
		}
	}
}

class ForceAtlas2BasedAttractionSolver extends PhysicsSolver {
	solve(_nodes: Node[], edges: Edge[], forces: Record<Id, float2>) {
		const vias = this.engine.vias;

		const calculateForces = (node1: Node, node2: Node) => {
			const d		= node1.centre.sub(node2.centre);
			const f		= d.scale(this.options.springConstant);
			return f;
		};

		// forces caused by the edges, modelled as springs
		for (const edge of edges) {
			const to	= edge.to!;
			const from	= edge.from!;
			const via	= vias[edge.id];

			let	fromF, toF;
			if (via) {
				fromF	= calculateForces(from, via);
				toF		= calculateForces(via, to);
				if (forces[via.id])
					forces[via.id] = forces[via.id].sub(fromF).add(toF);

			} else {
				fromF	= calculateForces(from, to);
				toF		= fromF;
			}

			if (forces[from.id])
				forces[from.id].selfAdd(fromF);
			if (forces[to.id])
				forces[to.id].selfSub(toF);
		}
	}

}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
class ForceAtlas2BasedCentralGravitySolver extends PhysicsSolver {
	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		const gravity = this.options.centralGravity;
		if (gravity) {
			const centre	= float2(this.engine.options.centerOfGravity.x, this.engine.options.centerOfGravity.y);

			for (const node of nodes) {
				const d			= node.centre.sub(centre);
				const distance	= d.len();
				if (distance) {
					const degree	= node.edges.length + 1;
					forces[node.id].selfAdd(d.scale(this.options.centralGravity * degree * node.mass));
				}
			}
		}
	}
}

//-----------------------------------------------------------------------------
//	Hierarchical Solvers
//-----------------------------------------------------------------------------
 
class HierarchicalSpringSolver extends PhysicsSolver {
	solve(nodes: Node[], edges: Edge[], forces: Record<Id, float2>) {
		const springForces:	Record<Id, float2> = {};

		const factor = 0.5;

		// initialize the spring force counters
		for (const node of nodes)
			springForces[node.id] = float2.zero();

		// forces caused by the edges, modeled as springs
		for (const edge of edges) {
			const edgeLength = edge.options.springLength ?? this.options.springLength;
			const from		= edge.from!, to = edge.to!;
			const d			= from.centre.sub(to.centre);
			const distance	= d.len() || 0.01;
			const springForce = (this.options.springConstant * (edgeLength - distance)) / distance;

			const f = d.scale(springForce);
			if (to.level != from.level) {
				if (forces[to.id])
					springForces[to.id].selfSub(f);
				if (forces[from.id])
					springForces[from.id].selfAdd(f);
			} else {
				f.selfScale(factor);
				if (forces[to.id])
					springForces[to.id].selfSub(f);
				if (forces[from.id])
					springForces[from.id].selfAdd(f);
			}
		}

		// normalize spring forces
		const minSpringForce = float2(-1, -1);
		const maxSpringForce = float2(1, 1);
		const total = float2.zero();
		for (const node of nodes) {
			const spring = springForces[node.id].clamp(minSpringForce, maxSpringForce);
			forces[node.id].selfAdd(spring);
			total.selfAdd(spring);
		}

		const correction = total.scale(1 / nodes.length);
		for (const node of nodes)
			forces[node.id].selfSub(correction);
	}
}

class HierarchicalRepulsion extends PhysicsSolver {
	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		const nodeDistance	= this.options.nodeDistance;
		const overlapAvoidanceFactor = Math.max(0, Math.min(1, this.options.avoidOverlap || 0));

		for (const i of nodes) {
			for (const j of nodes) {
				if (j === i)
					break;

				// nodes only affect nodes on their level
				if (i.level === j.level) {
					const theseNodesDistance = nodeDistance + overlapAvoidanceFactor * (i.radius / 2 + j.radius / 2);
					const d = j.centre.sub(i.centre);
					const distance = d.len();

					const steepness = 0.05;
					if (distance && distance < theseNodesDistance) {
						const f = d.scale((theseNodesDistance * theseNodesDistance - distance * distance) * steepness * steepness / distance);
						forces[i.id].selfSub(f);
						forces[j.id].selfAdd(f);
					}
				}
			}
		}
	}
}


//-----------------------------------------------------------------------------
//	Grid Solvers
//-----------------------------------------------------------------------------

function frac(n: number) {
	return n - Math.floor(n);
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function mod(n: number, m: number) {
	return ((n % m) + m) % m;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
class GridAttraction extends PhysicsSolver {
	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		const centre = float2(this.engine.options.centerOfGravity.x, this.engine.options.centerOfGravity.y);
		const grid = float2(100, 100);
		const spring = this.options.springConstant * 20;
		for (const i of nodes) {
			if (i.options.shape !== 'none') {
				const offset = centre.sub(i.centre);
				//offset.x = mod(offset.x, grid.x) - grid.x / 2;
				//offset.y = mod(offset.y, grid.y) - grid.y / 2;

				offset.x = frac(offset.x / grid.x) - 0.5;
				offset.y = frac(offset.y / grid.y) - 0.5;

				const f = offset.scale(spring);
				forces[i.id].selfAdd(f);
			}
		}
	}
}
 