import type {
	Id,
	EdgeMods,
} from './render.js';

import {type Network, Node, ClusterNode, Alea, centreOfMass, RNG, clusterByEdgeCount} from './common.js';
import { float2 } from "@isopodlabs/maths/vector";

export interface LayoutOptions {
	randomSeed: 			any,
	improvedLayout: 		boolean,
	clusterThreshold:		number,
	springLength:			number,
	springConstant:			number,
}

export const LayoutDefault: LayoutOptions = {
	randomSeed: 		undefined,
	improvedLayout:		true,
	clusterThreshold:	150,
	springLength:		150,
	springConstant:		0.05,
};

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

export async function layoutImproved(body: Network, nodes: Node[], options: LayoutOptions) {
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
