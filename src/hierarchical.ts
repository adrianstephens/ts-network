import type {
	Id,
} from './render.js';

import {type Network, Edge, Node } from './common.js';
import {real} from "@isopodlabs/maths/real";

export interface HierarchicalOptions {
	levelSeparation: 		number,
	nodeSpacing: 			number,
	treeSpacing: 			number,
	blockShifting: 			boolean,
	edgeMinimization: 		boolean,
	parentCentralization: 	boolean,
	vertical:				boolean,
	sortMethod: 			'hubsize'|'directedRoots'|'directedLeafs',
//	shakeTowardsRoots: 		boolean,
}

export const HierarchicalDefault : HierarchicalOptions = {
	levelSeparation: 		150,
	nodeSpacing: 			100,
	treeSpacing: 			200,
	blockShifting: 			true,
	edgeMinimization: 		true,
	parentCentralization: 	true,
	vertical:				true,
	sortMethod: 			"hubsize", // hubsize, directedRoots,  directedLeafs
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

export function layoutHierarchical(body: Network, nodes: Node[], options: HierarchicalOptions) {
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
