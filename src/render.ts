import {
	point, makeFloat2,
	Transform2D,
	Style,
	Canvas, FontMod, Markup,
	FontValues,
	FillOptions, StrokeOptions,
	ShadowOptions,
	CachedImage,
	overrideOpacityStyle,
	TextSplitter, Line,
	MeasuringPath2D,
	setShadow, performFill, /*performStroke,*/ performStroke2,
	getShapeDrawer, Shape,
	drawGrid, setLineWidth,
	drawPolygon, drawRoundRect, drawRoundPolygon, drawCircle, drawEllipse,
	drawStar,
	drawSVGPathTransform, distanceToSVGPath,
	parseStyle
} from "./canvas.js";

import {float2, normalise, mid} from "@isopodlabs/maths/vector";
import {shape, line2, bezier2, bezier3, circle, ellipseArc, distanceToPoint, distanceToT} from "@isopodlabs/maths/geometry";
import { Network, Node, Edge, ClusterNode, ClusterEdge, ClusterOptions, commonCluster } from "./common.js";
import { heading } from "./physics.js";
export {Shape} from "./canvas.js";

export interface dispose {
	dispose(): void;
}


export type Id = string | number;

type ScalingFunction  = (min: number, max: number, total: number, value: number) => number;

export interface FontOptions {
	face:			string;
	mod?:			string;	//bold, italic, etc
	size:			number;
	color:			string;
	strokeWidth: 	number;
	strokeColor: 	string,
	vadjust:		number;
}

export interface LabelOptions {
	label:			string;
	markup?:		Markup;

	font:			FontOptions;
	bold?: 			Partial<FontOptions>;
	ital?:			Partial<FontOptions>;
	boldital?:		Partial<FontOptions>;
	mono?:			Partial<FontOptions>;

	align: 			"horizontal"|"vertical"|"top"|"bottom"|"middle"|"center"|"right";
	valign?: 		"top"|"bottom";
	maxWidth?:		number;
	minWidth?:		number;
	minHeight?:		number;

	background?:	string;
	highlightBold:	boolean;

	scaling: {
		min:			number,
		max:			number,
		maxVisible: 	number,
		drawThreshold:	number,
		customScalingFunction?: ScalingFunction;
	}
}

const FontDefault : FontOptions = {
	color:				"#343434",
	size:				14, // px
	face:				"arial",
	strokeWidth:		2, // px
	strokeColor:		"#ffffff",
	vadjust:			0,
};

export const LabelDefault : LabelOptions = {
	label:				"Label",
	font:				FontDefault,
	align: 				"horizontal",
	highlightBold:		true,
	scaling: {
		min:			14,
		max:			30,
		maxVisible: 	30,
		drawThreshold:	5,
		customScalingFunction: (min: number, max: number, total: number, value: number) => {
			return max === min
				? 0.5
				: Math.max(0, (value - min) * (max - min));
		},
	}
};


export interface ShapeParameters {
	none:			{ size?: point },
	box:			{ size?: point; cornerRadius?: number },
	circle:			{ size?: number },
	ellipse:		{ size?: point },
	text:			{ unused: number },
	dot:			{ size?: point },
	square:			{ size?: point },
	star:			{ points?: number, radius?: number, ratio?: number },
	polygon:		{ vertices: point[]; size?: number; cornerRadius?: number },
	path:			{ size?: number, path: string },
}

type NodeShapeId	= keyof ShapeParameters;
type ShapeOptions	= {[K in NodeShapeId]: ShapeParameters[K] & { shape: K }}[NodeShapeId];
type MaybeShape		= { shape?: never } | ShapeOptions;

interface Margins {bottom: number, left: number, right: number, top: number}

type NodeFormattingValues = FillOptions;

export interface BaseGroupOptions extends NodeFormattingValues {
	fixed:				{x: boolean, y: boolean};
	physics:			boolean;
	mass:				number;
	scaling?: {
		customScalingFunction: ScalingFunction;
	},
	margins:			Margins;
	selected?:			Partial<NodeFormattingValues>;
	hover?:				Partial<NodeFormattingValues>;
}

export interface BaseNodeOptions extends BaseGroupOptions {
	id?:				Id;
	parent?:			Id;
	pos?:				point;
	group?:				string;// | Partial<NodeFormattingValues>;
	level?:				number;
	order?:				number;		// its place among its siblings, when its cluster arranges them
	title?:				string;		// for a tooltip
	label?:				string | Partial<LabelOptions>;
}

export type NodeOptions	= BaseNodeOptions & ShapeOptions;
// Children stacked in `order`, then as added, `gap` apart and aligned on their left (column) or top (row) edges; stretched,
// those that are not clusters are made as wide (column) or tall (row) as the widest or tallest
export interface Arrangement {
	type:	'column' | 'row';
	gap?:	number;
	align?:	'start' | 'stretch';
}

// A cluster made from data, which may start empty; its children are the nodes made with it as their `parent`
export interface ClusterSettings {
	scale?:		number;
	arrange?:	Arrangement;
}

export type NodeMods	= Partial<BaseNodeOptions> & MaybeShape;
export type NodeCreate	= NodeMods & {id: Id, cluster?: ClusterSettings};

export type GroupOptions = Partial<BaseGroupOptions> & MaybeShape;

export type EndPointType = 'image'|'circle'|'semicircle'|'box'|'curve'|'diamond'|'triangle'|'bar'|'vee'|'arrow';
interface EndPointOptions {
	scale: 				number;
	type: 				EndPointType;
	color?:				string;
	image?:				CachedImage;
	imageWidth?:		number;
	imageHeight?:		number;
}

interface EdgeFormattingValues extends StrokeOptions {
	opacity:			number;
	shadow?:			ShadowOptions;
	toArrow?:			EndPointOptions;
	middleArrow?:		EndPointOptions;
	fromArrow?:			EndPointOptions;
	
	inheritsColor?:		boolean | "both" | "from" | "to";
	arrowStrikethrough: boolean,
	drawControl?:		boolean,
}

export type EdgeTypeId = 'straight' | 'selfref' | 'bezier3' | 'continuous' | 'discrete' | 'diagonalCross' | 'straightCross' | 'horizontal' | 'vertical' | 'curvedCW' | 'curvedCCW' | 'dynamic';
export interface EdgeOptions extends EdgeFormattingValues {
	id?:				Id;
	parent?:			Id;
	from?:				Id;
	to?:				Id;
	type:				EdgeTypeId,//string,
	roundness:			number;
	label?:				string | Partial<LabelOptions>;
	physics:			boolean;
	springLength:		number;
	selfReference:		{ angle: number, size: number, offset: number},
	forceDirection?:	'vertical'|'horizontal';
	seeThrough?:		boolean;	// drawn whole from end to end, across cluster borders, rather than through the cluster edges it hangs from
	fromAngle?:			number;		// leaves its start this way, in turns (0 to 1, from +x), from where that way meets the border
	toAngle?:			number;		// arrives at its end from this way, in turns, likewise

	selected?:			Partial<EdgeFormattingValues>;
	hover?:				Partial<EdgeFormattingValues>;
}
export type EdgeId		= {id: Id} | {from: Id, to: Id};
export type EdgeMods	= Partial<EdgeOptions>;
export type EdgeCreate	= EdgeMods & {from: Id; to: Id};

// turning by this spreads directions evenly however many there are
const goldenAngle = Math.PI * (3 - Math.sqrt(5));

const InteractionDefault = {
	dragNodes:				true,	// the nodes that are not fixed can be dragged by the user
	dragView:				true,	// the view can be dragged around by the user
	rectSelect:				true,
	hideEdgesOnDrag:		false,	// the edges are not drawn when dragging the view
	hideEdgesOnZoom:		false,	// the edges are not drawn when zooming the view
	hideNodesOnDrag:		false,	// the nodes are not drawn when dragging the view
	hover:					false,	// the nodes use their hover colors when the mouse moves over them
	hoverConnectedEdges:	true,	// on hovering over a node, it's connecting edges are highlighted
	multiselect:			false,	// a longheld click (or touch) as well as a control-click will add to the selection
	selectable:				true,	// the nodes and edges can be selected by the user
	selectConnectedEdges:	true,	// on selecting a node, its connecting edges are highlighted
	tooltipDelay:			300,	// When nodes or edges have a defined 'title' field, this can be shown as a pop-up tooltip. The tooltip itself is an HTML element that can be fully styled using CSS. The delay is the amount of time in milliseconds it takes before the tooltip is shown.
	zoomView:				true,	// the user can zoom in
};

export type InteractionOptions = typeof InteractionDefault;

export class ButtonModifiers {
	static readonly SHIFT		= 16;
	static readonly CTRL 		= 17;
	static readonly ALT			= 18;
	static readonly META		= 19;

	buttons: number;

	constructor(e?: MouseEvent|KeyboardEvent) {
		this.buttons = e ? (0
			| (e.shiftKey	? (1 << MouseButtons.SHIFT)	: 0)
			| (e.ctrlKey	? (1 << MouseButtons.CTRL)	: 0)
			| (e.altKey		? (1 << MouseButtons.ALT)	: 0)
			| (e.metaKey	? (1 << MouseButtons.META)	: 0)
		) : 0;
	}
	test(bit: number) {
		return !!(this.buttons & (1 << bit));
	}
}
export class MouseButtons extends ButtonModifiers {
	static readonly PRIMARY		= 0; //usually the left button
	static readonly SECONDARY	= 1; //usually the right button
	static readonly AUXILIARY	= 2; //usually the mouse wheel button or middle button
	static readonly BACK		= 3; //typically the "Browser Back" button
	static readonly FORWARD		= 4; //typically the "Browser Forward" button

	constructor(e?: MouseEvent) {
		super(e);
		if (e)
			this.buttons |= e.buttons;
	}
}

export interface Events {
	click:					(pos: point, id?: Id) => void,
	dblclick:				(pos: point, id?: Id) => void,
	selection:				(items: Id[]) => void,
	select:					(item: Id) => void,
	deselect:				(item: Id) => void,
	dragStart:				(pos: point, item?: Id) => void,
	dragging:				(delta: point, item?: Id) => void,
	dragEnd:				(item?: Id) => void,
	hover:					(item: Id) => void,
	dehover:				(item: Id) => void,
	showPopup:				(pos: point, item: Id) => void,
	hidePopup:				(item: Id) => void,
	//beforeDrawing:		(ctx: CanvasRenderingContext2D) => void,
	//afterDrawing:			(ctx: CanvasRenderingContext2D) => void,

	//internal
	_dataChanged:			() => void,
	doneLayout:				() => void,

	initPhysics:			(cluster?: Id, stabilization?: boolean) => void,
	stepDone:				() => void,
	stepSimulation:			() => void,
	resetPhysics:			() => void,
	disablePhysics:			() => void,
	startStabilizing:		() => void,
	stabilizing:			(i: number) => void,
	stabilized:				(done: boolean) => void,

	progress:				() => void,
	destroy:				() => void,

// requests
	edgePos:				(edge: Id, from: boolean) => point,	// where a cluster's edge crosses its border
}

export type EventId = keyof Events;

//-----------------------------------------------------------------------------
//	Views: what drawing the engine's nodes and edges needs on top of the model
//-----------------------------------------------------------------------------

class NodeView {
	shape:			NodeShape;
	boundingBox		= new float2.extent;
	borderColor		= '#000000';
	transform?:		Transform2D;	// from a cluster's centre to its children's space

	constructor(public source: NodeMods, options: NodeOptions) {
		this.shape	= NodeShape.create(options.shape, options);
	}

	draw(ctx: CanvasRenderingContext2D, centre: float2, scale: number, values: NodeFormattingValues, selected: boolean, hover: boolean) {
		this.borderColor = values.border?.color ?? '#000000';
		if (typeof values.color === 'string') {
			values.color = parseStyle(ctx, values.color);
			if (typeof values.color === 'string')
				values.color = overrideOpacityStyle(ctx, values.color, values.opacity ?? 1);
		}
		return this.shape.draw(ctx, centre, scale, selected, hover, values);
	}
}

class EdgeView {
	type:		EdgeType;
	label?:		Label;

	constructor(public source: EdgeOptions, private view: NetworkView, private edge: Edge) {
		if (source.label)
			this.label	= new Label({...LabelDefault, ...(typeof source.label === 'string' ? {label: source.label} : source.label)});
		this.type	= edge.from !== edge.to && (source.fromAngle !== undefined || source.toAngle !== undefined)
			? new EdgeTypeAngled(view, edge)
			: EdgeType.create(source.type, view, edge);
	}

	draw(ctx: CanvasRenderingContext2D, scale: number, cluster: Node|undefined, selected: boolean, hover: boolean): (()=>void) | undefined {
		const values = {...this.source};
		if (selected && this.source.selected)
			Object.assign(values, this.source.selected);
		else if (hover && this.source.hover)
			Object.assign(values, this.source.hover);
		values.color	= this.getColor(ctx, values);

		const shape		= this.type.getCurve(cluster);
		const fromT 	= values.fromArrow && !values.arrowStrikethrough ? distanceToT(shape,  Math.abs(values.fromArrow.scale))	: 0;
		const toT		= values.toArrow   && !values.arrowStrikethrough ? distanceToT(shape, -Math.abs(values.toArrow.scale))		: 0;
		this.type.draw(ctx, shape, fromT, toT, values);

		if (this.label) {
			const {pos, dir} = shape.evaluateWithDir(0.5);
			const x = normalise(dir);
			if (x.x < 0) {
				x.x = -x.x;
				x.y = -x.y;
			}
			const y = x.perp();

			ctx.transform(x.x, x.y, y.x, y.y, pos.x, pos.y);
			this.label.draw(ctx, scale, selected, hover);
		}

		return values.fromArrow || values.toArrow || values.middleArrow ? () => {

			const endpoint = (arrow: EndPointOptions, t: number, flip: boolean) => {
				const {pos, dir} = shape.evaluateWithDir(t);
				const x = normalise(dir).scale(arrow.scale);
				const y = arrow.scale < 0 ? x.perp().neg() : x.perp();
				if ((arrow.scale > 0) === flip)
					pos.selfAdd(x);

				ctx.save();
				ctx.transform(x.x, x.y, y.x, y.y, pos.x, pos.y);
				ctx.lineWidth	= values.width / Math.abs(arrow.scale);
				ctx.strokeStyle	= ctx.fillStyle	= arrow.color ?? values.color;
				drawEndPoint(ctx, arrow);
				ctx.restore();
			};

			ctx.lineCap		= 'butt';
			ctx.lineJoin	= 'miter';
			setShadow(ctx, values.shadow);

			if (values.fromArrow)
				endpoint(values.fromArrow, 0, true);
			if (values.toArrow)
				endpoint(values.toArrow, 1, false);
			if (values.middleArrow)
				endpoint(values.middleArrow, 0.5, false);

		} : undefined;
	}

	getColor(ctx: CanvasRenderingContext2D, values: EdgeFormattingValues): Style {
		if (!values.inheritsColor)
			return typeof values.color === 'string' ? overrideOpacityStyle(ctx, values.color, values.opacity) : values.color;

		const from	= this.edge.from!;
		const to	= this.edge.to!;
		if (values.inheritsColor === "both" && from !== to) {
			const grd = ctx.createLinearGradient(from.centre.x, from.centre.y, to.centre.x, to.centre.y);
			grd.addColorStop(0, this.view.nodeView(from).borderColor);
			grd.addColorStop(1, this.view.nodeView(to).borderColor);
			return grd;
		}
		return overrideOpacityStyle(ctx, this.view.nodeView(values.inheritsColor === "to" ? to : from).borderColor, values.opacity);
	}
}

//-----------------------------------------------------------------------------
//	NetworkView
//-----------------------------------------------------------------------------

// The edges drawn inside a cluster: those between its children, and those that cross its border
export function getClusterEdges(cluster: ClusterNode): Edge[] {
	const used = new Set<Edge>;
	for (const child of Object.values(cluster.children)) {
		for (const edge of child.edges) {
			if (edge.parent ? edge.parent.connects(cluster) : cluster.children[edge.other(child)!.id])
				used.add(edge);
		}
	}
	return [...used].filter(throughBorders);
}

// An edge that sees through clusters is drawn whole instead of through the cluster edges it hangs from, which are drawn
// only for the edges that do not
function throughBorders(edge: Edge): boolean {
	return edge instanceof ClusterEdge ? Object.values(edge.children).some(throughBorders) : !(edge.options.seeThrough && edge.parent);
}

// Draws an engine Network on a canvas and lets the user work with it: hover, select, drag, zoom, and the physics loop that animates it
export class NetworkView extends Canvas {
	interaction:	InteractionOptions;
	transform		= new Transform2D;
	zooming 		= false;
	dragging 		= false;
	dragNode?:		Node;
	popup			= false;
	prevMouse		= float2.zero();
	prevButtons		= new MouseButtons;

	zoomTimeoutId?:		number;
	dragTimeoutId?:		number;
	hoverTimeoutId?:	number;
	stepRequest?:		number;
	over:			Node | Edge | undefined;
	selected		= new Map<Id, Node | Edge>();
	selectRect		= new float2.extent;
	selectScope?:	ClusterNode;
	cleanups:		dispose[];

	private nodeViews	= new WeakMap<Node, NodeView>;
	private edgeViews	= new WeakMap<Edge, EdgeView>;

	canvasToDOM(pos: float2) {
		return this.transform.transform(pos);
	}

	DOMtoCanvas(pos: float2) {
		return this.transform.untransform(pos);
	}

	ViewtoCanvas(pos: float2) {
		const rect = this.canvas.getBoundingClientRect();
		return this.DOMtoCanvas(pos.sub(float2(rect.left, rect.top)));
	}

	constructor(container: HTMLElement, public model: Network) {
		super(container);
		this.interaction	= {...InteractionDefault, ...model.options.interaction};
		this.transform.translation = float2(
			0.5 * this.canvas.clientWidth,
			0.5 * this.canvas.clientHeight
		);

		this.cleanups = [
			model.on('edgePos',		(id, from) => {
				const edge		= model.edges[id];
				const cluster	= from ? edge.from! : edge.to!;
				const outer		= this.crossing(edge, cluster);
				return this.edgeView(outer).type.getCurve(cluster.parent).evaluate(outer.from === cluster ? 0 : 1);
			}),
			model.on('doneLayout',	() => this.requestRedraw()),
			model.on('stabilizing',	() => this.requestRedraw()),
			model.on('stabilized',	stable => {
				this.requestRedraw();
				if (!stable)
					this.scheduleStep();
			}),
			model.on('stepDone',	() => {
				this.requestRedraw();
				this.scheduleStep();
			}),
		];

		// Adapt to changes in the size of the container element and the window
		if (model.options.autoResize) {
			const observer	= new ResizeObserver(() => {
				if (this.updateSize())
					this.requestRedraw();
			});
			const resize	= () => this.requestRedraw();
			observer.observe(container);
			window.addEventListener("resize", resize);
			this.cleanups.push(
				{dispose: () => observer.disconnect()},
				{dispose: () => window.removeEventListener("resize", resize)},
			);
		}
	}

	dispose() {
		if (this.stepRequest)
			window.cancelAnimationFrame(this.stepRequest);
		for (const cleanup of this.cleanups.splice(0).reverse())
			cleanup.dispose();
		super.dispose();
	}

// views of the model

	// Built from the node's options, and rebuilt when the engine replaces them
	nodeView(node: Node) {
		let view = this.nodeViews.get(node);
		if (view?.source !== node.options) {
			view = new NodeView(node.options, this.model.nodeOptions(node));
			this.nodeViews.set(node, view);
		}
		return view;
	}

	edgeView(edge: Edge) {
		let view = this.edgeViews.get(edge);
		if (view?.source !== edge.options) {
			view = new EdgeView(edge.options, this, edge);
			this.edgeViews.set(edge, view);
		}
		return view;
	}

	distanceToBorder(node: Node, dir: float2) {
		return this.nodeView(node).shape.distanceToBorder(dir);
	}

	// The edge drawn beside `cluster` (in its parent's space) for an edge that leaves it: up the parents while they still leave
	// it, as an end deeper inside another cluster is lifted a level at a time
	crossing(edge: Edge, cluster: Node) {
		while (edge.parent?.connects(cluster))
			edge = edge.parent;
		return edge;
	}

	topNodes() {
		return Object.values(this.model.nodes).filter(node => !node.parent);
	}

	topEdges() {
		return Object.values(this.model.edges).filter(edge => edge.from && edge.to && !edge.from.parent && !edge.to.parent && throughBorders(edge));
	}

	// The edges that see through clusters, by the innermost cluster holding both their ends, where they are drawn
	seeThroughEdges() {
		const edges = new Map<ClusterNode | undefined, Edge[]>();
		for (const edge of Object.values(this.model.edges)) {
			if (edge.options.seeThrough && edge.parent) {
				const scope = commonCluster(edge.from!, edge.to!);
				edges.set(scope, [...edges.get(scope) ?? [], edge]);
			}
		}
		return edges;
	}

	// Also tells the engine each node's size, which its physics keeps apart
	// A cluster arranges its children once they are measured, and is sized to hold them
	private updateBounds(ctx: CanvasRenderingContext2D, node: Node, selected: boolean, hover: boolean, stretch = float2.zero()): float2.extent {
		const view = this.nodeView(node);
		view.shape.stretch = stretch;
		if (node instanceof ClusterNode) {
			const scale		= node.options.scale;
			const children	= Object.values(node.children);
			for (const child of children)
				this.updateBounds(ctx, child, false, false);
			if (node.options.arrange?.align === 'stretch')
				this.stretch(ctx, children, node.options.arrange.type === 'column');
			node.arrange();

			const e			= new float2.extent;
			for (const child of children)
				e.combine(this.placeBounds(child));
			view.transform	= new Transform2D(scale, float2.zero());
			const ext		= e.max.max(e.min.neg()).scale(scale).max(view.shape.labelSize(ctx, selected, hover).scale(0.5));
			view.shape.setExtent(new float2.extent(ext.neg(), ext));
		}
		node.size			= view.shape.getSize(ctx, selected, hover).scale(2);
		node.radius			= view.shape.radius;
		return this.placeBounds(node);
	}

	// Measured as they are, then again at the size of the largest across the arrangement
	private stretch(ctx: CanvasRenderingContext2D, children: Node[], column: boolean) {
		const	rows	= children.filter(child => !(child instanceof ClusterNode));
		const	width	= Math.max(...rows.map(row => column ? row.size.x : row.size.y));
		for (const row of rows)
			this.updateBounds(ctx, row, false, false, column ? float2(width, 0) : float2(0, width));
	}

	private placeBounds(node: Node) {
		const box	= this.nodeView(node).boundingBox;
		box.min		= node.centre.sub(node.size.scale(0.5));
		box.max		= node.centre.add(node.size.scale(0.5));
		return box;
	}

	private updateAllBounds(ctx: CanvasRenderingContext2D) {
		ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
		this.transform.apply(ctx);
		for (const node of this.topNodes())
			this.updateBounds(ctx, node, this.selected.has(node.id), node === this.over);
	}

	// Size every node as it will be drawn, before the engine lays it out or simulates it
	measure() {
		const ctx = this.canvas.getContext("2d");
		if (ctx) {
			ctx.save();
			this.updateAllBounds(ctx);
			ctx.restore();
		}
	}

	private findItemIn(cluster: ClusterNode|undefined, nodes: Node[], edges: Edge[], through: Map<ClusterNode | undefined, Edge[]>, pos: float2): Node | Edge | undefined {
		for (const node of nodes) {
			const view = this.nodeView(node);
			if (view.boundingBox.contains(pos)) {
				const d		= pos.sub(node.centre);
				const len	= d.len();
				if (len === 0 || len < view.shape.distanceToBorder(d.scale(1 / len))) {
					if (node instanceof ClusterNode) {
						const child = this.findItemIn(node, Object.values(node.children), getClusterEdges(node), through, view.transform!.untransform(d));
						if (child)
							return child;
					}
					return node;
				}
			}
		}
		return [...edges, ...through.get(cluster) ?? []].find(edge => distanceToPoint(this.edgeView(edge).type.getCurve(cluster), pos) < edge.options.width / 2);
	}

// changing the model

	// Lay out a new graph and let it settle
	async setGraph(nodes: NodeCreate[], edges: EdgeCreate[]) {
		for (const node of nodes)
			this.model.addNode(node);
		for (const edge of edges)
			this.model.addEdge(edge);
		//await this.model.layoutNetwork();
		this.measure();
		this.model.emit('initPhysics', undefined, true);
	}

	patch(changed: NodeCreate[], removed: Id[], changedEdges: (EdgeMods & EdgeId)[], removedEdges: Id[]) {
		const unplaced = changed.filter(node => !node.pos && !this.model.nodes[node.id]);
		for (const id of removedEdges)
			this.model.removeEdge(id);
		// removing a cluster removes what is in it, which may be listed too
		for (const id of removed) {
			if (this.model.nodes[id])
				this.model.removeNode(id);
		}
		for (const node of changed)
			this.model.updateNode(node);
		for (const edge of changedEdges)
			this.model.updateEdge(edge);
		this.place(unplaced.map(node => this.model.nodes[node.id]));
		this.restart(undefined);
	}

	// Each new node starts an edge's length from a placed neighbour in its space (or the neighbour's cluster there), the way the
	// edge's angles say or else in a new direction, so physics grows the graph out from what is there; one with none starts by the origin
	private place(nodes: Node[]) {
		const	placed	= new Set(Object.values(this.model.nodes).filter(node => !nodes.includes(node)));
		const	sibling	= (node: Node, other: Node | undefined) => {
			while (other && other.parent !== node.parent)
				other = other.parent;
			return other;
		};
		let		turn	= 0;
		while (nodes.length) {
			const	pending = nodes.filter(node => {
				for (const edge of node.edges) {
					const	anchor = sibling(node, edge.other(node));
					if (anchor && placed.has(anchor)) {
						const	turns = heading(edge, node);
						node.centre	= anchor.centre.add(float2.cossin(turns === undefined ? turn++ * goldenAngle : turns * Math.PI * 2).scale(edge.options.springLength));
						placed.add(node);
						return false;
					}
				}
				return true;
			});
			if (pending.length === nodes.length) {
				pending[0].centre = float2.cossin(turn++ * goldenAngle).scale(turn);
				placed.add(pending.shift()!);
			}
			nodes = pending;
		}
	}

	// Only the selected nodes at the level of the first one selected, as a cluster's children are siblings
	clusterSelected(options: ClusterOptions) {
		const nodes = [...this.selected.values()].filter(item => item instanceof Node);
		if (nodes.length) {
			const cluster = this.model.cluster(nodes.filter(node => node.parent === nodes[0].parent), options);
			this.clearSelection();
			this.restart(cluster);
		}
	}

	unclusterSelected() {
		let scope: ClusterNode | undefined;
		for (const item of this.selected.values()) {
			if (item instanceof Node && item.parent) {
				scope ??= item.parent.parent;
				item.parent.removeNode(this.model, item);
			}
		}
		this.restart(scope);
	}

	openCluster(cluster: ClusterNode) {
		cluster.open(this.model);
		this.restart(cluster.parent);
	}

	deleteSelected() {
		const items = [...this.selected.values()];
		const scope = items.find(item => item instanceof Node)?.parent;
		for (const item of items.filter(item => this.live(item))) {
			if (item instanceof Node)
				this.model.removeNode(item.id);
			else
				this.model.removeEdge(item.id);
		}
		this.restart(scope);
	}

	// Whether the item is still in the model: removing a node takes its edges with it, and opening a cluster takes the cluster
	private live(item: Node | Edge) {
		return this.model.nodes[item.id] === item || this.model.edges[item.id] === item;
	}

	// After the model changes: forget what has gone, and run physics among the nodes in `scope` (or the top level)
	private restart(scope: ClusterNode | undefined) {
		this.selected = new Map([...this.selected].filter(([, item]) => this.live(item)));
		if (this.over && !this.live(this.over))
			this.over = undefined;
		this.measure();
		this.requestRedraw();
		this.model.emit('initPhysics', scope?.id, false);
	}

	private scheduleStep() {
		this.stepRequest ??= window.requestAnimationFrame(() => {
			this.stepRequest = undefined;
			this.model.emit('stepSimulation');
		});
	}

// interaction

	clearSelection() {
		this.selected.clear();
		this.model.emit("selection", []);
	}

	select(id: Id) {
		this.selected.set(id, this.model.nodes[id] ?? this.model.edges[id]);
		this.model.emit("select", id);
	}
	deselect(id: Id) {
		this.selected.delete(id);
		this.model.emit("deselect", id);
	}

	// Pin the node and the clusters it is in while it is dragged, and simulate its siblings around it; a node its cluster
	// arranges takes the cluster with it
	private startDrag(pos: float2) {
		this.dragging	= true;
		this.model.emit("dragStart", pos, this.over?.id);
		if (this.interaction.dragNodes && this.over instanceof Node) {
			let		dragged = this.over;
			while (dragged.parent?.options.arrange)
				dragged = dragged.parent;
			this.dragNode = dragged;
			for (let node: Node | undefined = dragged; node; node = node.parent)
				node.fixed = {x: true, y: true};
			this.model.emit('initPhysics', dragged.parent?.id, false);
		}
	}

	private endDrag() {
		window.clearTimeout(this.dragTimeoutId);
		this.dragging	= false;
		for (let node = this.dragNode; node; node = node.parent)
			node.update(this.model.nodeOptions(node));
		this.dragNode	= undefined;
		this.model.emit("dragEnd", this.over?.id);
	}

	mousemove(x: number, y: number, buttons: MouseButtons) {
		const mousepos	= float2(x, y);
		const pos		= this.ViewtoCanvas(mousepos);
		const wasOver	= this.over;
		const delta		= mousepos.sub(this.prevMouse);
		const moved		= !mousepos.eq(this.prevMouse);
		const click		= buttons.buttons & ~this.prevButtons.buttons;

		if (moved && !this.dragging) {
			this.over	= this.findItemIn(undefined, this.topNodes(), this.topEdges(), this.seeThroughEdges(), pos);

			// hover
			if (this.interaction.hover && wasOver?.id !== this.over?.id) {
				window.clearTimeout(this.hoverTimeoutId);
				if (wasOver) {
					this.model.emit("dehover", wasOver.id);
					if (this.popup) {
						this.popup = false;
						this.model.emit("hidePopup", wasOver.id);
					}
				}
				if (this.over) {
					const id = this.over.id;
					this.model.emit("hover", id);
					this.hoverTimeoutId = window.setTimeout(() => {
						this.popup = true;
						this.model.emit("showPopup", mousepos, id);
					}, this.interaction.tooltipDelay);
				}
				this.requestRedraw();
			}
		}

		if (!buttons.test(MouseButtons.PRIMARY)) {
			if (this.dragging)
				this.endDrag();

		} else if (click & (1 << MouseButtons.PRIMARY)) {
			this.model.emit("click", pos, this.over?.id);

			this.selectRect.min.x = Infinity;
			this.selectScope	= this.over instanceof ClusterNode ? this.over : undefined;

			// selection
			if (this.interaction.selectable) {
				if (this.over) {
					const id = this.over.id;
					if (buttons.test(MouseButtons.SHIFT)) {
						if (this.selected.has(id))
							this.deselect(id);
						else
							this.select(id);
					} else if (!this.selected.has(id)) {
						this.clearSelection();
						this.select(id);
					}
				} else {
					this.clearSelection();
				}
				this.requestRedraw();
			}

		} else if (moved) {
			if (this.interaction.rectSelect && buttons.test(MouseButtons.SHIFT)) {
				// rectangle selection, of the top level or of the children of the cluster it started in
				if (!this.dragging) {
					this.dragging	= true;
					this.selectRect.min	= this.ViewtoCanvas(this.prevMouse);
					if (this.selectScope)
						this.deselect(this.selectScope.id);
				}
				this.selectRect.max	= pos;

				// into the scope's space, through each cluster from the outermost in
				const scopes: ClusterNode[] = [];
				for (let parent = this.selectScope; parent; parent = parent.parent)
					scopes.unshift(parent);
				let rect = this.selectRect;
				for (const scope of scopes) {
					const transform = this.nodeView(scope).transform!.translated(scope.centre);
					rect = new float2.extent(transform.untransform(rect.min), transform.untransform(rect.max));
				}

				for (const node of this.selectScope ? Object.values(this.selectScope.children) : this.topNodes()) {
					if (rect.encompasses(this.nodeView(node).boundingBox))
						this.selected.set(node.id, node);
				}
				this.requestRedraw();

			} else if (this.interaction.dragView || this.interaction.dragNodes) {
				if (!this.dragging)
					this.startDrag(pos);
				window.clearTimeout(this.dragTimeoutId);

				if (this.dragNode) {
					// into the node's own space, through the scale of each cluster it is in
					delta.selfScale(1 / this.transform.scale);
					for (let node = this.dragNode; node.parent; node = node.parent)
						delta.selfScale(1 / node.parent.options.scale);
					this.dragNode.centre.selfAdd(delta);
					this.scheduleStep();

				} else {
					this.transform = this.transform.translated(delta);
					this.dragTimeoutId = window.setTimeout(() => this.endDrag(), 250);
				}
				this.requestRedraw();
				this.model.emit("dragging", delta, this.over?.id);
			}
		}

		this.prevButtons	= buttons;
		this.prevMouse		= mousepos;
	}

	dblclick(x: number, y: number) {
		this.model.emit("dblclick", this.ViewtoCanvas(float2(x, y)), this.over?.id);
	}

	zoom(scaleFrac: number, viewX = this.canvas.clientWidth / 2, viewY = this.canvas.clientHeight / 2) {
		if (this.interaction.zoomView) {
			this.zooming = true;
			window.clearTimeout(this.zoomTimeoutId);

			const rect = this.canvas.getBoundingClientRect();
			this.transform.zoom(scaleFrac, float2(viewX - rect.left, viewY - rect.top));

			this.requestRedraw();
			this.zoomTimeoutId = window.setTimeout(() => {
				this.zooming = false;
				this.requestRedraw();
			}, 250);
		}
	}

// drawing

	// Edges that see through clusters start inside them, so go over the nodes
	private draw(ctx: CanvasRenderingContext2D, trans: Transform2D, cluster: ClusterNode|undefined, nodes: Node[], edges: Edge[], through: Map<ClusterNode | undefined, Edge[]>) {
		const drawLaters: (()=>void)[] = [];
		const transform = trans.toCanvasTransform();
		const scale		= trans.scale;

		const drawEdge = (edge: Edge) => {
			ctx.setTransform(transform);
			const drawLater = this.edgeView(edge).draw(ctx, scale, cluster, this.selected.has(edge.id), edge === this.over);
			if (drawLater)
				drawLaters.push(drawLater);
		};
		edges.forEach(drawEdge);

		const drawNode = (node: Node, values: NodeOptions, selected: boolean, hover: boolean) => {
			ctx.setTransform(transform);
			const view		= this.nodeView(node);
			const drawLater = view.draw(ctx, node.centre, scale, values, selected, hover);
			if (drawLater)
				drawLaters.push(drawLater);

			if (node instanceof ClusterNode)
				this.draw(ctx, trans.combined(view.transform!.translated(node.centre)), node, Object.values(node.children), getClusterEdges(node), through);
		};

		// selected and hovered nodes go on top
		const selected:	Node[] = [];
		const hovered:	Node[] = [];

		for (const node of nodes) {
			if (node === this.over)
				hovered.push(node);
			else if (this.selected.has(node.id))
				selected.push(node);
			else
				drawNode(node, this.model.nodeOptions(node), false, false);
		}

		for (const node of selected) {
			const values	= this.model.nodeOptions(node);
			if (values.selected)
				Object.assign(values, values.selected);
			drawNode(node, values, true, false);
		}

		for (const node of hovered) {
			const values	= this.model.nodeOptions(node);
			if (this.selected.has(node.id) && values.selected)
				Object.assign(values, values.selected);
			Object.assign(values, values.hover);
			drawNode(node, values, false, true);
		}

		through.get(cluster)?.forEach(drawEdge);

		for (const draw of drawLaters) {
			ctx.setTransform(transform);
			draw();
		}
	}

	requestRedraw() {
		super.requestRedraw(ctx => {
			ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);

			const w = this.canvas.clientWidth;
			const h = this.canvas.clientHeight;
			ctx.clearRect(0, 0, w, h);
			if (!this.container.clientWidth)
				return;

			this.updateAllBounds(ctx);

			ctx.setTransform(this.transform.scaled(this.pixelRatio).toCanvasTransform());
			ctx.beginPath();
			drawGrid(ctx, w, h, 100, 100);
			setLineWidth(ctx, 1, '#ccc');
			ctx.stroke();
			ctx.beginPath();
			drawCircle(ctx, 0, 0, 4);
			performFill(ctx, {color: '#000'});

			const drawEdges = (!this.dragging || !this.interaction.hideEdgesOnDrag) && (!this.zooming || !this.interaction.hideEdgesOnZoom);
			const drawNodes = !this.dragging || !this.interaction.hideNodesOnDrag;

			this.draw(ctx,
				this.transform.scaled(this.pixelRatio),
				undefined,
				drawNodes ? this.topNodes() : [],
				drawEdges ? this.topEdges() : [],
				drawEdges ? this.seeThroughEdges() : new Map
			);

			if (this.selectRect.min.x !== Infinity) {
				ctx.setTransform(this.transform.scaled(this.pixelRatio).toCanvasTransform());
				setLineWidth(ctx, 1, '#00f');
				ctx.strokeRect(this.selectRect.min.x, this.selectRect.min.y, this.selectRect.max.x - this.selectRect.min.x, this.selectRect.max.y - this.selectRect.min.y);
			}
		});
	}
}

//-----------------------------------------------------------------------------
//	NodeShape
//-----------------------------------------------------------------------------

function addMargins(size: float2, margins?: Margins) {
	return margins
		? size.add(float2(margins.left + margins.right, margins.top + margins.bottom))
		: size;
}

abstract class NodeShape {
	static create(shape: NodeShapeId, options: NodeOptions) {
		return new NodeShapes[shape](options);
	}

	label?:		Label;
	fixed_size	= false;
	radius		= 0;
	stretch		= float2.zero();	// the least size its label is given, set by each measure, as its cluster stretches it

	constructor(public options: NodeOptions) {
		if (options.label)
			this.label	= new Label({...LabelDefault, ...(typeof options.label === 'string' ? {label: options.label} : options.label)});
	}

	labelSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean): float2 {
		return addMargins(this.label ? this.label.getSize(ctx, selected, hover) : float2.zero(), this.options.margins).max(this.stretch);
	}

	abstract setExtent(ext: float2.extent): float2;
	abstract getSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean): float2;
	abstract draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions): (() => void) | undefined;
	abstract distanceToBorder(dir: float2): number;
}

//prototypical 'round' shape - radius
abstract class NodeShapeRound extends NodeShape {
	constructor(public options: NodeOptions) {
		super(options);
		const options2	= options as NodeOptions & {shape: 'circle'};
		this.fixed_size	= !!options2.size;
		this.radius		= options2.size ?? 0;
	}
	protected setRadius(radius: number) {
		this.radius	= radius;
		return float2(this.radius, this.radius);
	}
	getSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean) {
		return !this.fixed_size ? this.setRadius(this.labelSize(ctx, selected, hover).len() / 2) : float2(this.radius, this.radius);
	}
	setExtent(ext: float2.extent) {
		this.fixed_size	= true;
		return this.setRadius(ext.max.max(ext.min.neg()).len());
	}
	distanceToBorder(_dir: float2) {
		return this.radius;
	}
}

//prototypical 'rectangular' shape - separate (half-) width & height
abstract class NodeShapeRect extends NodeShape {
	size!: 	float2;

	constructor(public options: NodeOptions) {
		super(options);
		const options2	= options as NodeOptions & {shape: 'square'};
		this.fixed_size	= !!options2.size;
		this.setSize(options2.size ? makeFloat2(options2.size) : float2.zero());
	}
	protected setSize(size: float2) {
		this.size	= size;
		this.radius	= this.size.len();
		return size;
	}
	getSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean) {
		return !this.fixed_size ? this.setSize(this.labelSize(ctx, selected, hover).scale(0.5)) : this.size;
	}
	setExtent(ext: float2.extent) {
		this.fixed_size = true;
		return this.setSize(ext.max.max(ext.min.neg()));
	}
	distanceToBorder(dir: float2) {
		return Math.min(
			Math.abs(this.size.x / dir.x),
			Math.abs(this.size.y / dir.y)
		);
	}
}

function MakeNodeShape(shape: Shape) {
	return class extends NodeShapeRect {
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions) {
			ctx.beginPath();
			getShapeDrawer(shape)(ctx, pos.x, pos.y, this.size.x, this.size.y);
			performFill(ctx, values);
			return this.label && (() => this.label!.drawWithMargins(ctx, this.options.margins, float2(pos.x, pos.y + this.size.y), scale, selected, hover));
		}
	};
}

const NodeShapes: Record<NodeShapeId, new (options: NodeOptions) => NodeShape> = {
	none:			class extends NodeShape {
		setExtent()			{ return float2.zero(); }
		getSize()			{ return float2.zero(); }
		//draw(): undefined	{}
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions): undefined {
			ctx.beginPath();
			drawCircle(ctx, pos.x, pos.y, 10);
			performFill(ctx, values);
		}
		distanceToBorder()	{ return 0; }
	},
	box:			class extends NodeShapeRect {
		cornerRadius:	number;
		constructor(options: NodeOptions) {
			super(options);
			const options2		= options as NodeOptions & {shape: 'box'};
			this.cornerRadius	= options2.cornerRadius ?? 0;
		}
		getSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean) {
			return !this.fixed_size ? this.setSize(this.labelSize(ctx, selected, hover).scale(0.5).add(float2(this.cornerRadius, this.cornerRadius))) : this.size;
		}
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions): undefined {
			const left	= pos.x - this.size.x;
			const top 	= pos.y - this.size.y;
	
			ctx.beginPath();
			drawRoundRect(ctx,
				left,				top,
				this.size.x * 2,	this.size.y * 2,
				this.cornerRadius
			);
			performFill(ctx, values);
	
			if (this.label)
				this.label.drawWithMargins(ctx, this.options.margins, pos, scale, selected, hover);
		}
		distanceToBorder(dir: float2) {
			return Math.min(
				Math.abs((this.size.x - this.cornerRadius) / dir.x),
				Math.abs((this.size.y - this.cornerRadius) / dir.y)
			) + this.cornerRadius;
		}
	},

	circle:			class extends NodeShapeRound {
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions): undefined {
			ctx.beginPath();
			drawCircle(ctx, pos.x, pos.y, this.radius);
			performFill(ctx, values);
			if (this.label)
				this.label.drawWithMargins(ctx, this.options.margins, pos, scale, selected, hover);
		}
	},

	ellipse:		class extends NodeShapeRect {
		setExtent(ext: float2.extent) {
			this.fixed_size = true;
			return this.setSize(ext.max.max(ext.min.neg()).scale(Math.sqrt(2)));
		}
		getSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean) {
			return !this.fixed_size ? this.setSize(this.labelSize(ctx, selected, hover).scale(Math.sqrt(2) / 2)) : this.size;
		}
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions) {
			ctx.beginPath();
			drawEllipse(ctx, pos.x, pos.y, this.size.x, this.size.y);
			performFill(ctx, values);
			return this.label && (() => this.label!.drawWithMargins(ctx, this.options.margins, pos, scale, selected, hover));
			//if (this.label)
			//	this.label.drawWithMargins(ctx, this.options.margins, pos, scale, selected, hover);
		}
		distanceToBorder(dir: float2) {
			const t = float2(dir.x * this.size.y, dir.y * this.size.x);//vmul(this.size);
			return this.size.x * this.size.y / t.len();
		}
	},
	
	text:			class extends NodeShapeRect {
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions): undefined {
			if (this.label) {
				setShadow(ctx, values.shadow);
				this.label.drawWithMargins(ctx, this.options.margins, pos, scale, selected, hover);
			}
			return undefined;
		}
	},

	dot:			MakeNodeShape("circle"),
	square:			MakeNodeShape("square"),

	star:			class extends NodeShapeRound {
		points:			number;
		ratio:			number;
		B:				number;

		constructor(public options: NodeOptions) {
			super(options);
			const options2	= options as NodeOptions & {shape: 'star'};
			this.points		= options2.points ?? 5;
			this.ratio		= options2.ratio ?? 0.5;

			const cs		= float2.cossin(Math.PI / this.points);
			this.B			= (1 / this.ratio - cs.x) / cs.y;
		}
		setExtent(ext: float2.extent) {
			this.fixed_size = true;
			return this.setRadius(ext.max.max(ext.min.neg()).len() / this.ratio);
		}
		getSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean) {
			return !this.fixed_size ? this.setRadius(this.labelSize(ctx, selected, hover).len() / (2 * this.ratio)) : float2(this.radius, this.radius);
		}
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions): undefined {
			ctx.beginPath();
			drawStar(ctx, pos.x, pos.y, this.points, this.radius, this.radius * this.ratio);
			performFill(ctx, values);
			if (this.label)
				this.label.drawWithMargins(ctx, this.options.margins, pos, scale, selected, hover);
			return undefined;
		}
		distanceToBorder(dir: float2) {
			const a		= ((dir.atan2() / Math.PI + 2.5) * this.points) % 2;
			const cs	= float2.cossin((a < 1 ? a : 2 - a) * Math.PI / this.points);
			return this.radius / (cs.x + this.B * cs.y);
		}
	},

	polygon:		class extends NodeShapeRound {
		cornerRadius:	number;
		vertices:		float2[];

		constructor(public options: NodeOptions) {
			super(options);
			const options2		= options as NodeOptions & {shape: 'polygon'};
			this.vertices		= options2.vertices.map(p => makeFloat2(p));
			this.cornerRadius	= options2.cornerRadius ?? 0;
		}
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions) {
			ctx.beginPath();
			drawRoundPolygon(ctx, pos.x, pos.y, this.radius, this.vertices, this.cornerRadius);
			performFill(ctx, values);
			return this.label && (() => this.label!.drawWithMargins(ctx, this.options.margins, this.fixed_size ? float2(pos.x, pos.y + this.radius) : pos, scale, selected, hover));
		}
		distanceToBorder(dir: float2) {
			let dmin	= 1e9;
			let v0		= this.vertices.at(-1)!;
			for (const v of this.vertices) {
				const n = normalise(v0.sub(v)).perp();
				const d = dir.dot(n);
				if (d > 0) {
					const dist = v.dot(n) / d;
					if (dist < dmin)
						dmin = dist;
				}
				v0 = v;
			}
			return this.cornerRadius
				? dmin * (this.radius - this.cornerRadius) + this.cornerRadius
				: dmin * this.radius;
		}
	},

	path:		class extends NodeShapeRound {
		path:			string;

		constructor(public options: NodeOptions) {
			super(options);
			const options2	= options as NodeOptions & {shape: 'path'};
			this.path		= options2.path;
		}
		draw(ctx: CanvasRenderingContext2D, pos: float2, scale: number, selected: boolean, hover: boolean, values: FillOptions): undefined {
			ctx.beginPath();
			drawSVGPathTransform(ctx, pos.x, pos.y, this.radius, this.path);
			performFill(ctx, values);
			if (this.label)
				this.label.drawWithMargins(ctx, this.options.margins, pos, scale, selected, hover);
		}
		distanceToBorder(dir: float2) {
			return distanceToSVGPath(this.path, dir) * this.radius;
		}
	},

};

//-----------------------------------------------------------------------------
//	EdgeType
//-----------------------------------------------------------------------------

// An edge's end where it is drawn: the node, its centre in the space the edge is drawn in, and the scale it is drawn at there
interface End {
	node:	Node;
	centre:	float2;
	scale:	number;
}

function findBorderPosition(view: NetworkView, end: End, s: shape<float2>, low: number, high: number, flip: boolean, endPointOffset: number, maxIterations: number, threshold: number): number {
	let middle	= (low + high) * 0.5;

	for (let iteration = 0; iteration < maxIterations; ++iteration) {
		const pos	= s.evaluate(middle);
		const dir	= pos.sub(end.centre);
		const len	= dir.len();
		const distanceToBorder = view.distanceToBorder(end.node, dir.scale(1 / len)) * end.scale + endPointOffset;
		const difference = len - distanceToBorder;

		if (Math.abs(difference) < threshold)
			break; // found

		if ((difference < 0) == flip)
			high = middle;
		else
			low = middle;

		middle	= (low + high) * 0.5;
	}

	return middle;
}

abstract class EdgeType {
	static create(type: EdgeTypeId, view: NetworkView, edge: Edge) {
		return new EdgeTypes[type](view, edge);
	}

	constructor(protected view: NetworkView, protected edge: Edge) {}

	// only edges with both ends are drawn
	get from()	{ return this.edge.from!; }
	get to()	{ return this.edge.to!; }

	// An end is in the space the edge is drawn in, `scope`'s, unless the edge sees through the clusters around the end
	protected end(node: Node, scope: Node | undefined): End {
		let		centre	= node.centre;
		let		scale	= 1;
		if (this.edge.options.seeThrough) {
			for (let cluster = node.parent; cluster && cluster !== scope; cluster = cluster.parent) {
				centre	= cluster.centre.add(centre.scale(cluster.options.scale));
				scale	*= cluster.options.scale;
			}
		}
		return {node, centre, scale};
	}

	protected toBorder(end: End, dir: float2) {
		return this.view.distanceToBorder(end.node, dir) * end.scale;
	}

	protected borderT(end: End, shape: shape<float2>, flip: boolean) {
		return findBorderPosition(this.view, end, shape, 0, 1, flip, 0, 10, 0.2);
	}

	// Inside `cluster`, an edge that leaves it, but does not see through it, ends where its cluster edge crosses the border,
	// and continues that edge, heading `inward` there; `atTo` says which of its ends that is
	protected border(cluster: Node | undefined) {
		const parent = this.edge.parent;
		if (parent && cluster && !this.edge.options.seeThrough) {
			const	outer		= this.view.crossing(parent, cluster);
			const	curve		= this.view.edgeView(outer).type.getCurve(cluster.parent);
			const	leaves		= outer.from === cluster;
			const	transform	= this.view.nodeView(cluster).transform!.translated(cluster.centre);
			return {
				pos:	transform.untransform(curve.evaluate(leaves ? 0 : 1)),
				inward:	normalise(curve.tangent(leaves ? 0 : 1)).scale(leaves ? -1 : 1),
				atTo:	this.from.parent === cluster,
			};
		}
	}

	abstract getCurve(scope: Node|undefined): shape<float2>;	// curve from node boundary to node boundary, in `scope`'s space
	abstract draw(ctx: CanvasRenderingContext2D, shape: shape<float2>, fromT: number, toT: number, values: EdgeFormattingValues): void;
}

class EdgeTypeStraight extends EdgeType {
	getCurve(scope: Node|undefined) {
		const from		= this.end(this.from, scope);
		const to		= this.end(this.to, scope);
		const shape		= new line2(from.centre, to.centre);
		const dir		= shape.dir();
		const len		= dir.len();
		const borderT	= (end: End) => this.toBorder(end, dir.scale(1 / len)) / len;
		return new line2(shape.evaluate(borderT(from)), shape.evaluate(1 - borderT(to)));
	}

	draw(ctx: CanvasRenderingContext2D, shape: shape<float2>, fromT: number, toT: number, values: EdgeFormattingValues) {
		const path	= new MeasuringPath2D();
		const from	= shape.evaluate(fromT);
		const to	= shape.evaluate(toT);

		path.moveTo(from.x, from.y);
		path.lineTo(to.x, to.y);
		performStroke2(ctx, values, path);
	}

}

class EdgeTypeSelfRef extends EdgeType {
	getCurve(scope: Node|undefined) {
		const node		= this.end(this.from, scope);
		const options	= this.edge.options.selfReference;
		const dir		= float2.cossin(options.angle);
		const centre	= node.centre.add(dir.scale(this.toBorder(node, dir) + (options.size - options.offset)));
		const offset	= options.angle / (Math.PI * 2) + 0.5;
		const shape		= new circle(centre, options.size).slice(offset, offset + 1);
		return shape.slice(this.borderT(node, shape, false), this.borderT(node, shape, true));
	}
	draw(ctx: CanvasRenderingContext2D, shape: ellipseArc, fromT: number, toT: number, values: EdgeFormattingValues) {
		const path = new MeasuringPath2D();
		path.arc(shape.frame.z.x, shape.frame.z.y, shape.frame.x.len(), shape.theta0 + fromT * shape.sweep, shape.theta0 + toT * shape.sweep, false);
		performStroke2(ctx, values, path);
	}
	
}

class EdgeTypeBezier2 extends EdgeType {
	// Cut at the borders: moving the ends onto them but keeping the control point bends the curve back on itself
	getCurve(scope: Node|undefined) {
		const from		= this.end(this.from, scope);
		const to		= this.end(this.to, scope);
		const border	= this.border(scope);

		if (border) {
			const	via		= border.pos.add(border.inward.scale(border.pos.sub((border.atTo ? from : to).centre).len() / 2));
			const	shape	= border.atTo ? new bezier2(from.centre, via, border.pos) : new bezier2(border.pos, via, to.centre);
			return border.atTo ? shape.slice(this.borderT(from, shape, false), 1) : shape.slice(0, this.borderT(to, shape, true));
		}

		// the control point of the engine's curve for the edge's type, which physics may be moving
		const	shape	= new bezier2(from.centre, this.edge.control(from.centre, to.centre) ?? mid(from.centre, to.centre), to.centre);
		return shape.slice(this.borderT(from, shape, false), this.borderT(to, shape, true));
	}

	draw(ctx: CanvasRenderingContext2D, shape: bezier2<float2>, fromT: number, toT: number, values: EdgeFormattingValues) {
		if (values.drawControl) {
			ctx.beginPath();
			ctx.ellipse(shape.c1.x, shape.c1.y, 1, 1, 0, 0, Math.PI * 2);
			ctx.fillStyle = values.color;
			ctx.fill();
		}
		const shape2	= shape.slice(fromT, toT);
		const path		= new MeasuringPath2D();
		path.moveTo(shape2.c0.x, shape2.c0.y);
		path.quadraticCurveTo(
			shape2.c1.x, shape2.c1.y,
			shape2.c2.x, shape2.c2.y
		);
		performStroke2(ctx, values, path);
	}
}

class EdgeTypeBezier3 extends EdgeType {
	getCurve(scope: Node|undefined) {
		const from	= this.end(this.from, scope);
		const to	= this.end(this.to, scope);
		const d		= to.centre.sub(from.centre);
		const bulge	= d.perp().scale(this.edge.options.roundness);
		const shape	= new bezier3(from.centre, from.centre.add(d.scale(1/3)).add(bulge), from.centre.add(d.scale(2/3)).add(bulge), to.centre);
		return shape.slice(this.borderT(from, shape, false), this.borderT(to, shape, true));
	}

	draw(ctx: CanvasRenderingContext2D, shape: bezier3<float2>, fromT: number, toT: number, values: EdgeFormattingValues) {
		const shape2	= shape.slice(fromT, toT);
		const path		= new MeasuringPath2D();
		path.moveTo(shape2.c0.x, shape2.c0.y);
		path.bezierCurveTo(
			shape2.c1.x, shape2.c1.y,
			shape2.c2.x, shape2.c2.y,
			shape2.c3.x, shape2.c3.y
		);
		performStroke2(ctx, values, path);
	}
}

// Leaves its start and arrives at its end along the angles it is given, from where they meet the borders; an end without
// an angle is aimed at, and one on a cluster's border continues the cluster edge crossing it
class EdgeTypeAngled extends EdgeTypeBezier3 {
	getCurve(scope: Node|undefined) {
		const	options	= this.edge.options;
		const	from	= this.end(this.from, scope);
		const	to		= this.end(this.to, scope);
		const	border	= this.border(scope);
		const	along	= (end: End, angle: number | undefined) => {
			if (angle !== undefined) {
				const dir = float2.cossin(angle * Math.PI * 2);
				return {pos: end.centre.add(dir.scale(this.toBorder(end, dir))), dir};
			}
		};

		// each control point is out from its end, along the way the curve goes there
		const	start	= border && !border.atTo ? {pos: border.pos, dir: border.inward} : along(from, options.fromAngle);
		const	finish	= border?.atTo ? {pos: border.pos, dir: border.inward} : along(to, options.toAngle);
		const	p0		= start?.pos ?? from.centre;
		const	p3		= finish?.pos ?? to.centre;
		const	reach	= p3.sub(p0).len() / 3;
		const	shape	= new bezier3(p0, start ? p0.add(start.dir.scale(reach)) : p0, finish ? p3.add(finish.dir.scale(reach)) : p3, p3);
		return shape.slice(start ? 0 : this.borderT(from, shape, false), finish ? 1 : this.borderT(to, shape, true));
	}
}

const EdgeTypes: Record<EdgeTypeId, new (view: NetworkView, edge: Edge)=> EdgeType> = {
	straight:		EdgeTypeStraight,
	selfref:		EdgeTypeSelfRef,
	bezier3:		EdgeTypeBezier3,
	continuous:		EdgeTypeBezier2,
	discrete:		EdgeTypeBezier2,
	diagonalCross:	EdgeTypeBezier2,
	straightCross:	EdgeTypeBezier2,
	horizontal:		EdgeTypeBezier2,
	vertical:		EdgeTypeBezier2,
	curvedCW:		EdgeTypeBezier2,
	curvedCCW:		EdgeTypeBezier2,
	dynamic:		EdgeTypeBezier2,
};

interface EndPointData {
	type:			EndPointType;
	image?:			CachedImage;
	imageHeight?:	number;
	imageWidth?: 	number;
}

const EndPoints: Record<string, (ctx: CanvasRenderingContext2D, data: EndPointData)=>void> = {
	image:			(ctx: CanvasRenderingContext2D, data: EndPointData) => {
		if (data.image) {
			const width		= data.imageWidth ?? data.image.width;
			const height	= data.imageHeight ?? data.image.height;
			data.image.drawImageAtPosition(ctx, 1, -width / 2, 0, width, height);
		}
	},
	circle:			(ctx: CanvasRenderingContext2D) => {
		ctx.beginPath();
		ctx.arc(-.5, 0, 0.45, 0, 2 * Math.PI, false);
		ctx.closePath();
		ctx.fill();
	},
	semicircle:		(ctx: CanvasRenderingContext2D) => {
		ctx.beginPath();
		ctx.arc(-.9, 0, 0.9, -Math.PI / 2, Math.PI / 2, false);
		ctx.closePath();
		ctx.fill();
	},
	curve:			(ctx: CanvasRenderingContext2D) => {
		ctx.beginPath();
		ctx.arc(-0.9, 0, 0.9,-Math.PI / 2, Math.PI / 2, false);
		ctx.stroke();
	},
	box:			(ctx: CanvasRenderingContext2D) => {
		drawPolygon(ctx, [
			{x: 0,		y: 0.45},
			{x: 0,		y: -0.45},
			{x: -0.9,	y: -0.45},
			{x: -0.9,	y: 0.45},
		]);
		ctx.fill();
	},
	diamond:		(ctx: CanvasRenderingContext2D) => {
		drawPolygon(ctx, [
			{x: 0,		y: 0},
			{x: -0.5,	y: -0.5},
			{x: -1,		y: 0},
			{x: -0.5,	y: 0.5},
		]);
		ctx.fill();
	},
	triangle:		(ctx: CanvasRenderingContext2D) => {
		drawPolygon(ctx, [
			{x: 0.02,	y: 0},
			{x: -1,		y: 0.3},
			{x: -1,		y: -0.3},
		]);
		ctx.fill();
	},
	bar:			(ctx: CanvasRenderingContext2D) => {
		drawPolygon(ctx, [
			{x: -0.4,	y: 0.5},
			{x: -0.4,	y: -0.5},
			{x: -0.6,	y: -0.5},
			{x: -0.6,	y: 0.5},
		]);
		ctx.fill();
	},
	vee:			(ctx: CanvasRenderingContext2D) => {
		//drawSVGPath(ctx, "M-1,0.3L-0.5,0L-1,-0.3L0,0Z");
		drawPolygon(ctx, [
			{x: -1,		y: 0.3},
			{x: -.5,	y: 0},
			{x: -1,		y: -0.3},
			{x: 0,		y: 0},
		]);
		ctx.fill();
	},
	arrow:			(ctx: CanvasRenderingContext2D) => {
		drawPolygon(ctx, [
			{x: 0, 		y: 0},
			{x: -1, 	y: 0.3},
			{x: -0.9, 	y: 0},
			{x: -1,		y: -0.3},
		]);
		ctx.fill();
	},
};


function drawEndPoint(ctx: CanvasRenderingContext2D, data: EndPointData) {
	ctx.beginPath();
	EndPoints[data.type as keyof typeof EndPoints](ctx, data);
}

//-----------------------------------------------------------------------------
//	Label
//-----------------------------------------------------------------------------

class Label {
	margins		= new float2.extent(float2.zero(), float2.zero());
	size		= float2.zero();
	selected	= false;
	hover		= false;
	height		= 0;
	labelDirty	= true;

	lines:	Line[] = [];

	constructor(public options: LabelOptions) {}

	setOptions(options: Partial<LabelOptions>) {
		this.options = {...this.options, ...options};
		this.labelDirty = true;
	}

	drawWithMargins(ctx: CanvasRenderingContext2D, margins: Margins, pos: float2, scale: number, selected: boolean, hover: boolean) {
		ctx.translate(
			pos.x + (margins ? (margins.left - margins.right) / 2 : 0),
			pos.y + (margins ? (margins.top - margins.bottom) / 2 : 0),
		);
		this.draw(ctx, scale, selected, hover);
	}

	draw(ctx: CanvasRenderingContext2D, scale: number, selected: boolean, hover: boolean) {
		if (!this.options.label)
			return;

		let viewFontSize = this.options.font.size * scale;
		if (viewFontSize < this.options.scaling.drawThreshold - 1)
			return;

		if (viewFontSize >= this.options.scaling.maxVisible)
			viewFontSize = this.options.scaling.maxVisible / scale;

		let baseline: CanvasTextBaseline = "middle";

		const size		= this.getSize(ctx, selected, hover);
		const left		= -size.x * 0.5;
		let		top		= -size.y * 0.5;
		let		y		= (1 - this.lines.length) * 0.5 * this.options.font.size;

		if (this.options.valign && size.y > this.height) {
			if (this.options.valign === "top") {
				baseline = "alphabetic";
				y		-= (this.size.y - this.height) / 2 - 4;
			} else {
				baseline = "hanging";
				y		+= (this.size.y - this.height) / 2 + 4;
				top		+= 0.5 * this.options.font.size + 4;
			}
		}

		const textOpacity = viewFontSize <= this.options.scaling.drawThreshold
			? Math.max(0, Math.min(1, 1 - (this.options.scaling.drawThreshold - viewFontSize)))
			: 1;

		if (this.options.background) {
			ctx.fillStyle = this.options.background;
			ctx.fillRect(left, top, size.x, size.y);
		}

		ctx.textBaseline	= baseline;
		ctx.textAlign		= "left";
		setShadow(ctx);

		for (const line of this.lines) {
			if (line && line.blocks) {
				let x = this.options.align === "center" ? (this.size.x - line.width) / 2
					:	this.options.align === "right" ? this.size.x - line.width
					:	0;

				for (const block of line.blocks) {
					ctx.font		= block.font;
					ctx.fillStyle	= overrideOpacityStyle(ctx, block.color, textOpacity);

					if (block.strokeWidth) {
						ctx.lineWidth	= block.strokeWidth;
						ctx.strokeStyle = overrideOpacityStyle(ctx, block.strokeColor, textOpacity);
						ctx.lineJoin	= "round";
						ctx.strokeText(block.text, left + x, y + block.vadjust);
					}
					ctx.fillText(block.text, left + x, y + block.vadjust);
					x += block.width;
				}
				y += line.height;
			}
		}

	}

	getSize(ctx: CanvasRenderingContext2D, selected = false, hover = false) {
		if (this.labelDirty || selected !== this.selected || hover !== this.hover) {
			this.selected	= selected;
			this.hover		= hover;
			this.labelDirty = false;

			const splitter = new TextSplitter(
				(mod: FontMod) => this.setFont(ctx, mod),
				(text: string) => text ? ctx.measureText(text).width : 0
			);

			const state		= splitter.process(this.options.label, this.options.markup, this.options.maxWidth);
	
			this.height 	= state.height;
			this.lines		= state.lines;
			this.size		= float2(
				this.options.minWidth  && state.width  < this.options.minWidth  ? this.options.minWidth  : state.width,
				this.options.minHeight && state.height < this.options.minHeight ? this.options.minHeight : state.height
			);
		}
		return this.size;
	}

	setFont(ctx: CanvasRenderingContext2D, mod: FontMod): FontValues {
		let options = {...this.options.font};
		if (mod !== "normal") {
			options = {...options, ...this.options[mod]};
		} else if ((this.selected || this.hover) && this.options.highlightBold) {
			options.mod = "bold";
		}

		const font = (options.mod ? options.mod + ' ' : '') + options.size + "px " + options.face;
		ctx.font = font;
		return {
			font,
			height: 		options.size,
			color:			options.color,
			strokeWidth:	options.strokeWidth,
			strokeColor:	options.strokeColor,
			vadjust:		options.vadjust
		};
	}

	visible(scale: number) {
		return this.size.x && this.size.y && this.options.label && this.options.font.size * scale >= this.options.scaling.drawThreshold - 1;
	}
}
