
import { Network, NetworkOptions, Node, Edge, ClusterNode, ClusterEdge, ClusterOptions, commonCluster } from "./common.js";
import { PhysicsEngine, PhysicsMods} from './physics.js';
import { LayoutDefault, layoutImproved, LayoutOptions } from './layout.js';
import { layoutHierarchical, HierarchicalDefault, HierarchicalOptions } from './hierarchical.js';


export interface LayoutEngine {
	layout(nodes: Node[]): Promise<void>;
}

export interface NetworkOptionsRun extends NetworkOptions {
	layout?:		{hierarchical: true} & Partial<HierarchicalOptions> | {hierarchical?: false} & Partial<LayoutOptions>,
	physics?:		PhysicsMods,
}

export class NetworkRun extends Network {
	physics: PhysicsEngine;
	layout: LayoutEngine;

	constructor(options: Partial<NetworkOptionsRun>) {
		super(options);
		this.physics	= new PhysicsEngine(this, options.physics);

		this.layout		= options.layout?.hierarchical
			? {layout: async (nodes: Node[]) => layoutHierarchical(this, nodes, {...HierarchicalDefault, ...options.layout})}
			: {layout: async (nodes: Node[]) => layoutImproved(this, nodes, {...LayoutDefault, ...options.layout})};
	}

	async layoutNetwork() {
		// layout clusters
		for (const node of Object.values(this.nodes)) {
			if (node instanceof ClusterNode)
				await this.layout?.layout(Object.values(node.children));//.filter(node => !isViaNode(node)));
		}

		await this.layout?.layout(Object.values(this.nodes).filter(node => !node.parent));// && !isViaNode(node)));

		// remove dead edges
		for (const edge of Object.values(this.edges)) {
			if (!edge.from && !edge.to)
				delete this.edges[edge.id];
		}

		// reposition all bezier nodes
		this.emit("doneLayout");
	}
	
}

