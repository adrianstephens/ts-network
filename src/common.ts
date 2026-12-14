import type {
	Id,
	NodeOptions, NodeMods,NodeCreate, Arrangement,
	EdgeOptions, EdgeMods, EdgeCreate, EdgeId, EdgeTypeId,
	GroupOptions, InteractionOptions,
	Events, EventId,
	dispose,
} from './render.js';

import {statistics1} from "@isopodlabs/maths/statistics";
import {float2, mid} from "@isopodlabs/maths/vector";
import {line2, circle, shape, bezier2, bezier3} from "@isopodlabs/maths/geometry";

export type {Events, EventId, Id, NodeCreate, NodeMods, Arrangement, ClusterSettings, EdgeCreate, EdgeMods, EdgeId} from './render.js';

export interface NetworkOptions {
	autoResize:		boolean,
	edges:			EdgeMods,
	nodes:			NodeMods,
	groups:			Record<Id, GroupOptions>,
	interaction?:	Partial<InteractionOptions>,
}
export type { NetworkOptionsRun } from './run.js';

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

export class Alea implements RNG {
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
		this.edges = [];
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

	// The control point of a quadratic edge's curve between its ends, or between where they are drawn
	control(from = this.from!.centre, to = this.to!.centre) {
		return this.type.control(from, to, this.options);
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

	constructor(options: Partial<NetworkOptions>) {
		this.options	= {...NetworkDefault, ...options};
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

	// A node made with `parent` is put in that cluster, at `pos` in its space
	addNode(options: NodeCreate) {
		if (this.nodes[options.id])
			throw new Error("duplicate node id");
		const parent	= this.parentCluster(options.parent);
		const node		= options.cluster
			? new ClusterNode({minNodes: 0, scale: options.cluster.scale ?? 1, arrange: options.cluster.arrange, ...options}, {}, parent)
			: new Node(options, parent);
		this.nodes[options.id] = node;
		node.update(this.nodeOptions(node));
		return node;
	}

	private parentCluster(id: Id | undefined) {
		const parent = id === undefined ? undefined : this.nodes[id];
		if (parent && !(parent instanceof ClusterNode))
			throw new Error(`${id} is not a cluster`);
		return parent;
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
		if (from.parent || to.parent)
			this.updateClusterEdges();
		return edge;
	}

	// A node given a new `parent` moves into that cluster, keeping where it is drawn
	updateNode(options: NodeCreate) {
		const node = this.nodes[options.id];
		if (node) {
			const parent = 'parent' in options ? this.parentCluster(options.parent) : node.parent;
			if (parent !== node.parent) {
				node.centre = toSpace(parent, fromSpace(node.parent, node.centre));
				if (node.parent)
					delete node.parent.children[node.id];
				node.parent = parent;
				if (parent)
					parent.children[node.id] = node;
				this.updateClusterEdges();
			}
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
	// A node goes with its edges, and a cluster with everything in it
	removeNode(id: Id) {
		const node = this.nodes[id];
		if (!node)
			throw new Error("Can't find node");

		this.deleteNode(node);
		this.updateClusterEdges();
		this.emit("_dataChanged");
	}
	// A cluster edge goes with the edges it stands for
	removeEdge(id: Id) {
		const edge = this.edges[id];
		if (!edge)
			throw new Error("Can't find edge");

		this.deleteEdge(edge);
		this.updateClusterEdges();
		this.emit("_dataChanged");
	}

	private deleteNode(node: Node) {
		if (node instanceof ClusterNode) {
			for (const child of Object.values(node.children))
				this.deleteNode(child);
		}
		for (const edge of [...node.edges])
			this.deleteEdge(edge);
		delete this.nodes[node.id];
		node.dispose();
	}

	private deleteEdge(edge: Edge) {
		if (edge instanceof ClusterEdge) {
			for (const child of Object.values(edge.children))
				this.deleteEdge(child);
		}
		delete this.edges[edge.id];
		edge.dispose();
	}

	cluster(nodes: Node[], options: ClusterOptions): ClusterNode {
		return makeClusterNode(this, Object.fromEntries(nodes.map(node => [node.id, node])), options);
	}

	// Return the active (i.e. visible) edges for this node
	getActiveEdges(node: Node) {
		return node.edges.filter(edge => this.edges[edge.id]);
	}

	// Rebuild the cluster edges, which stand for edges that cross cluster borders: an edge whose ends are not siblings hangs from the
	// cluster edge between its ends lifted one level towards the innermost cluster containing both, and so on until the ends are siblings
	updateClusterEdges() {
		const old = new Map<string, ClusterEdge>();
		for (const edge of Object.values(this.edges)) {
			if (edge instanceof ClusterEdge) {
				old.set(ClusterEdge.key(edge.from!, edge.to!), edge);
				delete this.edges[edge.id];
			}
		}
		for (const node of Object.values(this.nodes)) {
			if (node instanceof ClusterNode)
				node.edges = [];
		}

		const made = new Map<string, ClusterEdge>();
		const hang = (edge: Edge) => {
			const from = edge.from!, to = edge.to!;
			if (from.parent === to.parent) {
				edge.parent = undefined;
				return;
			}
			const scope		= commonCluster(from, to);
			const lift		= (end: Node) => end.parent === scope ? end : end.parent!;
			const key		= ClusterEdge.key(lift(from), lift(to));
			let parent		= made.get(key);
			if (!parent) {
				// reused where the same two nodes had one, so it keeps its id, and what is drawn for it
				parent			= old.get(key) ?? new ClusterEdge(lift(from), lift(to), edge.options, this);
				parent.children	= {};
				made.set(key, parent);
				this.edges[parent.id] = parent;
				for (const end of [parent.from, parent.to]) {
					if (end instanceof ClusterNode)
						end.edges.push(parent);
				}
				hang(parent);
			}
			parent.children[edge.id] = edge;
			edge.parent = parent;
		};

		for (const edge of Object.values(this.edges))
			hang(edge);
		for (const [key, edge] of old) {
			if (!made.has(key))
				edge.type.dispose();
		}
	}

	deleteDeadNodes() {
		const deleteNodes = Object.values(this.nodes).filter(node => node.parent && !this.nodes[node.parent.id]).map(node => node.id);
		deleteNodes.forEach(id => this.removeNode(id));
		return deleteNodes;
	}


	validNode(node?: Node): boolean {
		return !!node && !!this.nodes[node.id];
	}
	validEdge(edge?: Edge): boolean {
		return !!edge && !!this.edges[edge.id];
	}
}

export function centreOfMass(nodes: Node[]) {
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
	control(_from: float2, _to: float2, _options: EdgeOptions): float2 | undefined { return undefined; }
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
		return new bezier2(from.centre, this.control(from.centre, to.centre, options), to.centre);
	}
	control(from: float2, to: float2, options: EdgeOptions) {
		return this.getVia(from, to, options.roundness);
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
	constructor(private edge: Edge) {
		super();
	}
	// Physics moves the bend of an edge it simulates; one that hangs from a cluster edge is not simulated itself
	protected getVia(from: float2, to: float2) {
		return this.edge.parent ? mid(from, to) : this.via;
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

// Stands for the edges between the nodes inside its ends; Network.updateClusterEdges makes them all
export class ClusterEdge extends Edge {
	children: Record<Id, Edge> = {};

	constructor(from: Node, to: Node, options: EdgeOptions, body: Network) {
		const {seeThrough: _seeThrough, fromAngle: _fromAngle, toAngle: _toAngle, ...shared} = options;	// they are about the ends of the edge it was made for
		super(from, to, {
			...shared,
			...[from, to].find(end => end instanceof ClusterNode)?.edgeProperties,
			id:		`clusterEdge:${from.id}->${to.id}`,
			from:	from.id,
			to:		to.id
		}, body);
	}

	// cluster edges are shared by the edges in both directions between two nodes
	static key(a: Node, b: Node) {
		return [String(a.id), String(b.id)].sort().join('\n');
	}
}

export class ClusterNode extends Node {
	edges:		ClusterEdge[] = [];

	// Any children, which must share `parent`, move into the cluster's space: centred on them, and enlarged by 1 / scale
	constructor(
		public options:			NodeMods & {id: Id, minNodes: number, scale: number, arrange?: Arrangement},
		public children:		Record<Id, Node>,
		parent:					ClusterNode | undefined,
		public edgeProperties?:	EdgeMods
	) {
		const nodes		= Object.values(children);
		super(options, parent);
		this.radius		= Math.ceil(Math.sqrt(nodes.length)) * 150 / 2;
		if (nodes.length)
			this.centre	= float2.extent.from(nodes.map(node => node.centre)).centre();

		for (const node of nodes) {
			if (node.parent)
				delete node.parent.children[node.id];
			node.parent	= this;
			node.centre	= node.centre.sub(this.centre).scale(1 / options.scale);
		}
	}

	// Put the children back in the cluster's place, and remove it
	open(body: Network) {
		for (const node of Object.values(this.children))
			this.release(node);
		delete body.nodes[this.id];
		this.dispose();
		body.updateClusterEdges();
	}

	// Move a child out to the cluster's parent
	removeNode(body: Network, node: Node) {
		this.release(node);
		body.updateClusterEdges();
	}

	// Stack the children as `options.arrange` says, by the sizes the renderer measured, centred on the cluster, and pin them
	arrange() {
		const arrange = this.options.arrange;
		if (arrange) {
			const	column	= arrange.type === 'column';
			const	along	= (v: float2) => column ? v.y : v.x;
			const	across	= (v: float2) => column ? v.x : v.y;
			const	nodes	= Object.values(this.children).sort((a, b) => (a.options.order ?? Number.MAX_VALUE) - (b.options.order ?? Number.MAX_VALUE));
			const	gap		= arrange.gap ?? 0;
			const	width	= Math.max(0, ...nodes.map(node => across(node.size)));
			let		at		= -(nodes.reduce((length, node) => length + along(node.size), 0) + gap * (nodes.length - 1)) / 2;
			for (const node of nodes) {
				const	side	= (across(node.size) - width) / 2;
				const	middle	= at + along(node.size) / 2;
				node.centre		= column ? float2(side, middle) : float2(middle, side);
				node.fixed		= {x: true, y: true};
				at += along(node.size) + gap;
			}
		}
	}

	private release(node: Node) {
		delete this.children[node.id];
		node.parent	= this.parent;
		if (this.parent)
			this.parent.children[node.id] = node;
		node.vel	= this.vel.dup();
		node.centre = this.centre.add(node.centre.scale(this.options.scale));
	}
}

// A position in `cluster`'s space, in the top level's
export function fromSpace(cluster: ClusterNode | undefined, pos: float2) {
	for (; cluster; cluster = cluster.parent)
		pos = cluster.centre.add(pos.scale(cluster.options.scale));
	return pos;
}

// A position in the top level's space, in `cluster`'s
export function toSpace(cluster: ClusterNode | undefined, pos: float2): float2 {
	return cluster ? toSpace(cluster.parent, pos).sub(cluster.centre).scale(1 / cluster.options.scale) : pos;
}

// The innermost cluster containing both nodes, or undefined for the top level
export function commonCluster(a: Node, b: Node) {
	const outer = new Set<Node>;
	for (let p = a.parent; p; p = p.parent)
		outer.add(p);
	for (let p = b.parent; p; p = p.parent) {
		if (outer.has(p))
			return p;
	}
}

let clusterCounter = 0;
function makeClusterNode(body: Network, childNodes: Record<Id, Node>, options: ClusterOptions): ClusterNode {
	const parent = Object.values(childNodes)[0].parent;
	if (Object.values(childNodes).some(node => node.parent !== parent))
		throw new Error("All nodes must have the same parent");
	const id		= options.nodes?.id ?? "cluster:" + clusterCounter++;
	const cluster	= new ClusterNode({id, label: String(id), minNodes: options.minCluster ?? 2, scale: options.scale ?? 1 / 4, ...options.nodes}, childNodes, parent, options.edges);

	body.nodes[cluster.id]	= cluster;
	cluster.update(body.nodeOptions(cluster));
	body.updateClusterEdges();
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

// Open clusters left with fewer than their minimum of children; opening one can leave its own cluster short
export function clusterUpdateState(body: Network) {
	for (;;) {
		const short = Object.values(body.nodes).filter(node => node instanceof ClusterNode).find(cluster => Object.keys(cluster.children).length < cluster.options.minNodes);
		if (!short)
			break;
		short.open(body);
	}
}
