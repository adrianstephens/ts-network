import type {
	Id,
	dispose,
} from './render.js';

import {type Network, Edge, Node, EdgeTypeDynamic, ClusterEdge, ClusterNode, Alea, centreOfMass} from './common.js';
import {float2, mid} from "@isopodlabs/maths/vector";

type PartialRecurse<T, K extends keyof T> = {
    [P in keyof T]?: P extends K ? Partial<T[P]> : T[P];
};

export interface ModelOptions {
	theta:					number,
	repulsionConstant: 		number,
	centralGravity:			number,
	springLength:			number,
	springConstant:			number,
	damping:				number,
	nodeDistance:			number,
	avoidOverlap:			number,
}

interface Stabilization {
	iterations: 			number,
	updateInterval:			number,
	adaptiveTimestep:		boolean,
}

// How 'minimise' steps: each node moves its rate times its force (over its mass); the rate starts at `rate`, shrinks when
// the node's force turns back and grows back while it keeps its direction
interface Minimise {
	rate:					number,	// a node's highest rate; 0 for timestep / damping, the simulation's speed per unit force once damping balances it
	grow:					number,
	shrink:					number,
}

export interface PhysicsOptions {
	maxVelocity:			number,
	minVelocity:			number,
	solver:					string,
	motion:					'simulate' | 'minimise',	// 'simulate' integrates velocity with damping; 'minimise' steps straight downhill in the energy the solvers' forces come from
	minimise:				Minimise,
	stabilization:			Stabilization,
	timestep:				number,
	wind:					float2,
	centerOfGravity:		float2,
}

export type PhysicsMods = PartialRecurse<PhysicsOptions, 'stabilization' | 'minimise'> & {modelOptions?: Partial<ModelOptions>};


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
	motion:				'simulate',
	minimise: {
		rate:				0,
		grow:				1.2,
		shrink:				0.5,
	},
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

export class PhysicsEngine {
	options: PhysicsOptions	= PhysicsDefault;

	nodes1:			Node[] = [];
	edges1:			Edge[] = [];

	private nodes:	Node[] = [];
	private edges:	Edge[] = [];
	vias:			Record<Id, Node>	= {};
	private forces:	Record<Id, float2>	= {};
	private descent	= new Map<Node, {rate: number, force: float2}>();	// for 'minimise': each node's rate and its last force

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
			minimise:		{...PhysicsDefault.minimise, ...options?.minimise},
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

		if (modelOptions.avoidOverlap)
			this.solvers.push(new OverlapSolver(this, modelOptions));
		//this.solvers.push(new GridAttraction(this, modelOptions));
		
		this.damping	= modelOptions.damping;
		this.enabled	= true;
	}

	// Simulate `nodes`, which are `cluster`'s children (or the top level); edges that leave the cluster pull towards fixed nodes where they cross its border
	setPhysicsData(cluster: ClusterNode | undefined, nodes: Node[]) {
		this.forces	= {};
		this.descent.clear();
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
						// here it only reaches the border, so its angles, which are about its real ends, don't steer it
						const {fromAngle: _fromAngle, toAngle: _toAngle, ...options} = edge.options;
						perimEdges.push(new Edge(node, perimNodes[edge.parent.id], options, this.body));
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
		const adaptiveThreshold = this.options.stabilization.adaptiveTimestep && this.options.motion === 'simulate' ? this.nodes.length * 5 : 0;	// the velocity threshold (energy in the system) for the adaptivity toggle; 'minimise' adapts its own steps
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

		const wind = this.options.wind;
		if (wind && (wind.x || wind.y)) {
			for (const node of this.nodes)
				this.forces[node.id].selfAdd(wind);
		}

		const speeds = this.options.motion === 'minimise' ? this.descend(timestep) : this.integrate(timestep);

		for (const id of Object.keys(this.vias)) {
			const via = this.vias[id];
			const edge = this.body.edges[id];
			(edge.type as EdgeTypeDynamic).via	= via.centre;
		}

		//const e = new extent2;
		//for (const node of this.nodes)
		//	e.combine(extent2.fromCentreSize(node.centre, node.size));
		//const translate = e.centre();

		return speeds;
	}

	// Accelerate each node by its force against damping, and move it by its velocity
	private integrate(timestep: number) {
		const maxV			= this.options.maxVelocity || 1e9;
		const damping		= this.damping;
		let maxNodeSpeed	= 0;
		let sumNodeSpeed	= 0;

		const calculateComponentVelocity = (v: number, f: number, m: number) => {
			v += (f - damping * v) / m * timestep;
			return v > maxV ? maxV : v < -maxV ? -maxV : v;
		};

		for (const node of this.nodes) {
			const force		= this.forces[node.id];
			const velocity	= node.vel;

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

		return {sumNodeSpeed, maxNodeSpeed};
	}

	// Move each node downhill by its force, which is the energy's negative gradient, times a rate of its own: there's no
	// velocity, so nothing carries a node past a minimum. A node's rate shrinks when its force turns back (it stepped over
	// a minimum) and grows back while the force keeps its direction, but never past the rate it started with, nor past
	// what moves it maxVelocity in a timestep: forces that come from no energy (the hierarchical springs are clamped) can
	// turn nodes in circles, which a rate allowed to grow would speed up for ever. Speeds are distances moved per timestep,
	// so minVelocity ends both motions alike.
	private descend(timestep: number) {
		const {rate, grow, shrink} = this.options.minimise;
		const initial		= rate || timestep / (this.damping || 1);
		const maxStep		= (this.options.maxVelocity || 1e9) * timestep;
		let maxNodeSpeed	= 0;
		let sumNodeSpeed	= 0;

		for (const node of this.nodes) {
			const force = this.forces[node.id];
			if (node.fixed.x)
				force.x = 0;
			if (node.fixed.y)
				force.y = 0;

			const prev	= this.descent.get(node);
			const dot	= prev ? force.dot(prev.force) : 0;
			const state	= {rate: prev ? Math.min(prev.rate * (dot > 0 ? grow : dot < 0 ? shrink : 1), initial) : initial, force};

			const len	= force.len() / node.mass;
			if (len * state.rate > maxStep)
				state.rate = maxStep / len;
			this.descent.set(node, state);

			const step	= force.scale(state.rate / node.mass);
			node.centre.selfAdd(step);
			node.vel	= step.scale(1 / timestep);

			const nodeSpeed = node.vel.len();
			maxNodeSpeed	= Math.max(maxNodeSpeed, nodeSpeed);
			sumNodeSpeed	+= nodeSpeed;
		}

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

// Pushes apart nodes whose boxes overlap, along the axis they overlap least, by the overlap times `avoidOverlap`; nodes
// with no size, such as the bends of dynamic edges, take no part
class OverlapSolver extends PhysicsSolver {
	solve(nodes: Node[], _edges: Edge[], forces: Record<Id, float2>) {
		const	stiffness	= this.options.avoidOverlap / 2;
		const	boxes		= nodes.filter(node => node.size.x && node.size.y);
		boxes.forEach((a, i) => {
			for (const b of boxes.slice(i + 1)) {
				const	d		= b.centre.sub(a.centre);
				const	overlap	= a.size.add(b.size).scale(0.5).sub(d.abs());
				if (overlap.x > 0 && overlap.y > 0) {
					const	push = overlap.x < overlap.y ? float2((d.x < 0 ? -overlap.x : overlap.x) * stiffness, 0) : float2(0, (d.y < 0 ? -overlap.y : overlap.y) * stiffness);
					forces[a.id].selfSub(push);
					forces[b.id].selfAdd(push);
				}
			}
		});
	}
}

// The edges an edge stands for, or the edge itself, that have an angle at either end
function angled(edge: Edge): Edge[] {
	return edge instanceof ClusterEdge
		? Object.values(edge.children).flatMap(angled)
		: edge.options.fromAngle !== undefined || edge.options.toAngle !== undefined ? [edge] : [];
}

// The way, in turns, that an edge's angles put `node`, or the node it holds the end in, from the other end
export function heading(edge: Edge, node: Node) {
	const	holds = (end: Node | undefined): boolean => end !== undefined && (end === node || holds(end.parent));
	for (const leaf of angled(edge)) {
		const	turns = holds(leaf.to) ? leaf.options.fromAngle : holds(leaf.from) ? leaf.options.toAngle : undefined;
		if (turns !== undefined)
			return turns;
	}
}

// Where a node somewhere inside `level` is in `level`'s space, how big it is there, and the node in `level` that holds it
function endIn(level: ClusterNode | undefined, node: Node) {
	let		top		= node;
	let		centre	= node.centre;
	let		size	= node.size;
	for (let cluster = node.parent; cluster && cluster !== level; cluster = cluster.parent) {
		top		= cluster;
		centre	= cluster.centre.add(centre.scale(cluster.options.scale));
		size	= size.scale(cluster.options.scale);
	}
	return {top, centre, size};
}

// Pull each end of `edge` that has an angle at the other towards where that angle puts it: its spring length beyond the other
// along the angle, with the boxes of both ends clear of the gap; the force moves the nodes of `level` that hold the ends
function anglePulls(level: ClusterNode | undefined, edge: Edge, stiffness: number, forces: Record<Id, float2>) {
	const	extent	= (size: float2, dir: float2) => (Math.abs(dir.x) * size.x + Math.abs(dir.y) * size.y) / 2;
	const	pull	= (anchor: ReturnType<typeof endIn>, end: ReturnType<typeof endIn>, turns: number) => {
		const	dir		= float2.cossin(turns * Math.PI * 2);
		const	force	= anchor.centre.add(dir.scale(extent(anchor.size, dir) + edge.options.springLength + extent(end.size, dir))).sub(end.centre).scale(stiffness);
		forces[end.top.id].selfAdd(force);
		forces[anchor.top.id].selfSub(force);
	};
	const	from	= endIn(level, edge.from!);
	const	to		= endIn(level, edge.to!);
	if (edge.options.fromAngle !== undefined)
		pull(from, to, edge.options.fromAngle);
	if (edge.options.toAngle !== undefined)
		pull(to, from, edge.options.toAngle);
}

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
			const steer	= angled(edge);

			// the edges it stands for that say which way they leave their ends pull the ends that way instead, sharing its stiffness
			if (steer.length) {
				for (const leaf of steer)
					anglePulls(from.parent, leaf, springConstant / steer.length, forces);
				if (via)
					forces[via.id].selfAdd(mid(from.centre, to.centre).sub(via.centre).scale(springConstant));
				continue;
			}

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
 