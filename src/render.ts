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
export {Shape} from "./canvas.js";

export interface dispose {
	dispose(): void;
}

type PartialRecurse<T, K extends keyof T> = {
    [P in keyof T]?: P extends K ? Partial<T[P]> : T[P];
};

export type Id = string | number;
export interface size {x: number, y: number, r: number}
export interface transform {x: number, y: number, s: number}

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
	label?:				string | Partial<LabelOptions>;
}

export type NodeOptions	= BaseNodeOptions & ShapeOptions;
export type NodeMods	= Partial<BaseNodeOptions> & MaybeShape;
export type NodeCreate	= NodeMods & {id: Id};

export type GroupOptions = Partial<BaseGroupOptions> & MaybeShape;

export const NodeDefault: NodeOptions = {
	//FormattingValues
	color:				'#00ff00',
	opacity:			1,

	//group
	shape:				'box' as const,
	fixed:				{x: false, y: false},
	physics:			true,
	mass:				1,
	margins:			{bottom: 10, left: 10, right: 10, top: 10},
};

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
	via?:				float2;
	physics:			boolean;
	springLength:		number;
	selfReference:		{ angle: number, size: number, offset: number},
	forceDirection?:	'vertical'|'horizontal';

	selected?:			Partial<EdgeFormattingValues>;
	hover?:				Partial<EdgeFormattingValues>;
}
export type EdgeId		= {id: Id} | {from: Id, to: Id};
export type EdgeMods	= Partial<EdgeOptions>;
export type EdgeCreate	= EdgeMods & {from: Id; to: Id};

export const EdgeDefault : EdgeOptions = {
	color:				"#000000",
	arrowStrikethrough:	false,
	opacity:			1,
	physics:			true,
	springLength:		150,
	selfReference:		{ angle:0, size:10, offset: 0},
	type:				"continuous",
	roundness:			0,
	width:				1,
	hover:				{width:	0},
	selected:			{width: 0},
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

export interface PhysicsOptions {
	maxVelocity:			number,
	minVelocity:			number,
	solver:					string,
	stabilization:			Stabilization,
	timestep:				number,
	wind:					point,
	centerOfGravity:		point,
}
export type PhysicsMods = PartialRecurse<PhysicsOptions, 'stabilization'> & {modelOptions?: Partial<ModelOptions>};

export interface HierarchicalOptions {
	enabled: 				boolean,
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

export interface LayoutOptions {
	randomSeed: 			any,
	improvedLayout: 		boolean,
	clusterThreshold:		number,
	hierarchical:			HierarchicalOptions,
	springLength:			number,
	springConstant:			number,
}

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

export interface NetworkOptions {
	autoResize:		boolean,
	edges:			EdgeMods,
	nodes:			NodeMods,
	groups:			Record<Id, GroupOptions>,
	interaction?:	Partial<InteractionOptions>,
	layout?:		Partial<LayoutOptions>,
//	physics?:		Partial<PhysicsOptions>,
	physics?:		PhysicsMods,
}

const NetworkDefault: NetworkOptions = {
	autoResize: 	true,
	edges:			EdgeDefault,
	nodes:			NodeDefault,
	groups:			{},
	interaction:	InteractionDefault,
};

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
	_dataLoaded:			() => void,
	doneLayout:				() => void,
	refresh:				(enable?: boolean) => void,
	_resetData:				() => void,
	_requestRedraw:			() => void,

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

	update:					(changed: (NodeMods & {id: Id})[], removed: Id[], changed_edges: (EdgeMods & EdgeId)[], removed_edges: Id[]) => void;

// requests
	sizes:					() => Record<string, size>,
	edgePos:				(edge: Id, from: boolean) => point,
	selected:				() => Id[],
	clusterTransform:		(cluster: Id) => transform,
}

export type EventId = keyof Events;

//-----------------------------------------------------------------------------
//	Node
//-----------------------------------------------------------------------------

class Node implements dispose {
	id:			Id;
	centre:		float2;
	options:	NodeMods;
	shape?:		NodeShape;
	parent?:	Node;
	edges:		Record<Id, Edge> = {};
	boundingBox	= new float2.extent;
	borderColor = '#000000';

	children?:	Record<Id, Node>;
	transform?:	Transform2D;	// transform from node centre to child space

	get radius() { return this.shape?.radius ?? 0; }

	constructor(options: NodeCreate) {
		this.options	= options;
		this.id			= options.id;
		this.centre 	= options.pos ? float2(options.pos.x, options.pos.y) : float2.zero();
	}
	dispose() {
		if (this.parent)
			delete this.parent.children?.[this.id];
	}

	setOptions(options: NodeMods) {
		this.options	= {...this.options, ...options} as NodeMods;
		if (options.pos)
			this.centre = float2(options.pos.x, options.pos.y);
	}

	update(combined: NodeOptions) {
		if (!this.shape)// || combined.shape)
			this.shape	= NodeShape.create(combined.shape, combined);
	}

	distanceToBorder(dir: float2): number {
		return this.shape?.distanceToBorder(dir) ?? 0;
	}

	updateBounds(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean) {
		if (this.children) {
			const scale = (this.options as any).scale;
			const e = new float2.extent;
			for (const child of Object.values(this.children))
				e.combine(child.updateBounds(ctx, false, false));

			//this.transform = new Transform2D(scale, e.centre().mul(-scale));
			//const ext = e.extent().mul(scale / 2);
			this.transform = new Transform2D(scale, float2.zero());
			let ext = e.max.max(e.min.neg()).mul(scale);
	
			if (!this.shape)
				return this.boundingBox = float2.extent.fromCentreExtent(this.centre, ext.scale(2));

			ext = ext.max(this.shape.labelSize(ctx, selected, hover).scale(0.5));

			this.shape.setExtent(new float2.extent(ext.neg(), ext));

		}
		const size		= this.shape?.getSize(ctx, selected, hover) ?? float2.zero();
		this.boundingBox.min = this.centre.sub(size);
		this.boundingBox.max = this.centre.add(size);
		return this.boundingBox;
	}

	draw(ctx: CanvasRenderingContext2D, scale: number, values: NodeFormattingValues, selected: boolean, hover: boolean) {
		this.borderColor = values.border?.color ?? '#000000';
		if (this.shape) {
			if (typeof values.color === 'string') {
				values.color = parseStyle(ctx, values.color);
				if (typeof values.color === 'string')
					values.color = overrideOpacityStyle(ctx, values.color, values.opacity ?? 1);
			}
			return this.shape.draw(ctx, this.centre, scale, selected, hover, values);
		}
	}
}

//-----------------------------------------------------------------------------
//	Edge
//-----------------------------------------------------------------------------

class Edge implements dispose {
	type:		EdgeType;
	label?:		Label;
	parent?:	Edge;

	get id() { return this.options.id!; }

	public constructor(public from: Node, public to: Node, public options: EdgeOptions & {via2?: float2}) {
		if (options.label)
			this.label	= new Label({...LabelDefault, ...(typeof options.label === 'string' ? {label: options.label} : options.label)});
		this.type	= EdgeType.create(this.options.type, this);

		//this.from.edges[this.options.id!] = this;
		//this.to.edges[this.options.id!] = this;
	}

	dispose() {
		delete this.from.edges[this.options.id!];
		delete this.to.edges[this.options.id!];
	}

	setOptions(options: EdgeMods) {
		this.options 	= {...this.options, ...options};
	}

	connects(node: Node) {
		return this.from == node || this.to == node;
	}

	other(node: Node): Node {
		return this.from === node ? this.to : this.from;
	}

	draw(ctx: CanvasRenderingContext2D, scale: number, cluster: Node|undefined, selected: boolean, hover: boolean): (()=>void) | undefined {
		if (!this.from || !this.to)
			return;

		const values = {...this.options};

		if (selected || hover) {
			if (selected && this.options.selected)
				Object.assign(values, this.options.selected);
			else if (hover && this.options.hover)
				Object.assign(values, this.options.hover);
		}
		//values.width = Math.max(values.width, 0.3 / scale);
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

		if (values.inheritsColor === "both" && this.from.id !== this.to.id) {
			const grd = ctx.createLinearGradient(
				this.from.centre.x,	this.from.centre.y,
				this.to.centre.x,	this.to.centre.y
			);

			grd.addColorStop(0, this.from.borderColor);
			grd.addColorStop(1, this.to.borderColor);

			return grd;
		}
		return overrideOpacityStyle(ctx, (values.inheritsColor === "to" ? this.to : this.from).borderColor, values.opacity);
	}
}

//-----------------------------------------------------------------------------
//	Network
//-----------------------------------------------------------------------------

class ArrayRecord<T> {
	entries:	Record<string, T[]> = {};
	add(name: string, t: T): dispose {
		(this.entries[name] ??= []).push(t);
		return { dispose: () => this.remove(name, t) };
	}
	remove(name: string, t: T) {
		const i = this.entries[name]?.findIndex(i => i === t) ?? -1;
		if (i >= 0)
			this.entries[name].splice(i, 1);
	}
}

export function edgeId(options: EdgeId) {
	return 'id' in options
		? options.id
		: `${options.from}->${options.to}`;
}

function getClusterEdges(node: Node) : Edge[] {
	const nodes = node.children!;
	const usedEdges:	Record<Id, Edge>	= {};

	for (const child of Object.values(nodes)) {
		for (const edge of Object.values(child.edges)) {
			const parent = edge.parent;
			if (parent) {
				if (parent.connects(node))
					usedEdges[edge.id!] = edge;
			} else {
				if (nodes[edge.other(child).id])
					usedEdges[edge.id!] = edge;
			}
		}
	}

	return Object.values(usedEdges);
}

function findItemIn(cluster: Node|undefined, nodes: Node[], edges: Edge[], pos: float2): Node | Edge | undefined {
	for (const node of nodes) {
		if (node.boundingBox.contains(pos)) {
			const d		= pos.sub(node.centre);
			const len	= d.len();
			if (len < node.distanceToBorder(d.scale(1 / len))) {
				if (node.children) {
					const edges = getClusterEdges(node);
					const child = findItemIn(node, Object.values(node.children), edges, node.transform!.untransform(d));
					if (child)
						return child;
				}
				return node;
			}
		}
	}
	for (const edge of edges) {
		const shape = edge.type.getCurve(cluster);
		const d = distanceToPoint(shape, pos);
		if (d < edge.options.width / 2)
			return edge;
	}

}
export class Network extends Canvas {
	options: NetworkOptions = NetworkDefault;
	interaction		= InteractionDefault;
	events			= new ArrayRecord<(...args: any[])=>unknown>;
	nodes:			Record<Id, Node>	= {};
	edges:			Record<Id, Edge>	= {};

	transform		= new Transform2D;
	initialized		= false;
	zooming 		= false;
	dragging 		= false;
	popup			= false;
	prevMouse		= float2.zero();
	prevButtons		= new MouseButtons;

	zoomTimeoutId?:		number;
	dragTimeoutId?:		number;
	hoverTimeoutId?:	number;
	over:			Node | Edge | undefined;
	selected:		Record<Id, Node | Edge> = {};
	selectRect		= new float2.extent;
	selectScope?:	Node;
	cleanups:		dispose[] = [];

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

	constructor(container: HTMLElement, options: Partial<NetworkOptions>) {
		super(container);

		this.transform.translation = float2(
			0.5 * this.canvas.clientWidth,
			0.5 * this.canvas.clientHeight
		);

		this.setOptions(options);

		this.on('update', (changed, removed, changed_edges, removed_edges) => this.update(changed, removed, changed_edges, removed_edges));
		this.on('_requestRedraw', () => this.requestRedraw());

		this.on('sizes', () => {
			const ctx = this.canvas.getContext("2d");
			if (ctx) {
				ctx.save();
				ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
				this.transform.apply(ctx);

				for (const node of Object.values(this.nodes)) {
					if (!node.parent)
						node.updateBounds(ctx, !!this.selected[node.id], node === this.over);
				}
				ctx.restore();
			}
			return Object.fromEntries(Object.entries(this.nodes).map(([k, v]) => {
				const ext = v.boundingBox.size();
				return [k, {x: ext.x, y: ext.y, r: v.radius}];
			}));
		});
		this.on('selected', () => {
			return Object.keys(this.selected);
		});
		this.on('edgePos', (e, from) => {
			const edge	= this.edges[e];
			const shape	= edge.type.getCurve(undefined);//TBD
			const endT	= from ? 0 : 1;
				//? findBorderPosition(edge.from, shape, 0, 1, false, 0, 10, 0.2)
				//: findBorderPosition(edge.to, shape, 0, 1, true, 0, 10, 0.2);
			return shape.evaluate(endT);
		});
		this.on('clusterTransform', cluster => {
			const node	= this.nodes[cluster];
			return node.transform
				? {x: node.transform.translation.x, y: node.transform.translation.y, s: node.transform.scale}
				: {x: 0, y: 0, s: 0};
		});
	}

	dispose() {
		if (this.redrawRequest)
			window.cancelAnimationFrame(this.redrawRequest);

		this.cleanups.splice(0).reverse().forEach(i => {
			try {
				i.dispose();
			} catch (error) {
				console.error(error);
			}
		});
		super.dispose();
	}

	setOptions(options: Partial<NetworkOptions>) {
		this.options  		= {...this.options, ...options};
		this.interaction	= {...this.interaction, ...options.interaction};

		// Automatically adapt to changing size of the container element
		this.dispose();
		if (this.options.autoResize) {
			const observer = new ResizeObserver(() => {
				if (this.updateSize())
					this.requestRedraw();
			});
			observer.observe(this.container);
			this.cleanups.push({dispose: () => observer.unobserve(this.container)});

			// Automatically adapt to changing size of the browser
			const resizeFunction = () => this.requestRedraw();
			window.addEventListener("resize", resizeFunction);
			this.cleanups.push({dispose: () => window.removeEventListener("resize", resizeFunction)});
		}
	}

	update(changed: (NodeMods & {id: Id})[] = [], removed: Id[] = [], changed_edges: (EdgeMods & EdgeId)[] = [], removed_edges: Id[] =[]) {
		for (const n of removed)
			this.removeNode(n);

		for (const e of removed_edges)
			this.removeEdge(e);

		for (const n of changed)
			this.updateNode(n);

		for (const n of changed) {
			if ('parent' in n) {
				const node		= this.nodes[n.id];
				if (node.parent)
					delete node.parent.children![node.id];
				if (n.parent) {
					const parent	= this.nodes[n.parent];
					node.parent		= parent;
					parent.children	= {...parent.children, [node.id]: node};
				} else {
					node.parent 	= undefined;
				}
			}
		}

		for (const e of changed_edges)
			this.updateEdge(e);

		for (const e of changed_edges) {
			if ('parent' in e) {
				const edge		= this.edges[edgeId(e)];
				if (e.parent) {
					edge.parent		= this.edges[e.parent];
					delete edge.from.edges[e.parent];
					delete edge.to.edges[e.parent];
				} else {
					edge.parent		= undefined;
				}
			}
		}
	}

// events
	on<K extends EventId>(name: K, func: Events[K]): dispose;
	on(name: string, func: (...args: any[])=>void): dispose {
		return this.events.add(name, func);
	}
	once<K extends EventId>(name: K, func: Events[K]): void;
	once(name: string, func: (...args: any[])=>void) {
		const ret = this.events.add(name, (...args) => {
			func(...args);
			ret.dispose();
		});
	}
	emit<K extends EventId>(name: K, ...args: Parameters<Events[K]>): void;
	emit(name: string, ...args: any[]) {
		this.events.entries[name]?.forEach(f => f(...args));
	}

	request<K extends EventId>(name: K, ...args: Parameters<Events[K]>): ReturnType<Events[K]>;
	request(name: string, ...args: any[]) {
		for (const f of this.events.entries[name]) {
			const resp = f(...args);
			if (resp)
				return resp;
		}
	}


// nodes
	nodeOptions(node: Node) {
		return {
			...NodeDefault,
			...this.options?.nodes,
			...(node.options.group && this.options.groups[node.options.group]),
			...node.options
		} as NodeOptions;
	}

	addNode(options: NodeCreate) {
		const node = new Node(options);
		this.nodes[options.id] = node;
		node.update(this.nodeOptions(node));
		return node;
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

	removeNode(id: Id) {
		const node = this.nodes[id];
		if (!node)
			throw new Error("Can't find node");

		node.dispose();
		delete this.nodes[id];
	}

// edges

	addEdge(options: EdgeCreate) {
		const id	= edgeId(options);
		const from	= this.nodes[options.from], to = this.nodes[options.to];
		const edge	= new Edge(from, to, {id, ...EdgeDefault, ...this.options?.edges, ...options});
		this.edges[id] = from.edges[id] = to.edges[id] = edge;
		return edge;
	}

	updateEdge(options: EdgeMods & EdgeId) {
		const id	= edgeId(options);
		const edge	= this.edges[id];
		if (edge) {
			edge.setOptions(options);
			return edge;
		}
		return options.from && options.to && this.addEdge({id, from: options.from, to: options.to, ...options});
	}

	removeEdge(id: Id) {
		const edge = this.edges[id];
		if (!edge)
			throw new Error("Can't find edge");

		edge.dispose();
		delete this.edges[id];
	}

// interaction

	clearSelection() {
		this.selected		= {};
		this.emit("selection", []);
	}

	select(id: Id) {
		this.selected[id] = this.nodes[id] ?? this.edges[id];
		this.emit("select", id);
	}
	deselect(id: Id) {
		delete this.selected[id];
		this.emit("deselect", id);
	}

	mousemove(x: number, y: number, buttons: MouseButtons) {
		//console.log('mousemove', x, y, buttons);
		const mousepos	= float2(x, y);
		const pos		= this.ViewtoCanvas(mousepos);
		const wasOver	= this.over;
		const delta		= mousepos.sub(this.prevMouse);
		const moved		= !mousepos.eq(this.prevMouse);
		const click		= buttons.buttons & ~this.prevButtons.buttons;

		if (moved && !this.dragging) {

			this.over	= findItemIn(
				undefined,
				Object.values(this.nodes).filter(node => !node.parent),
				Object.values(this.edges).filter(edge => !edge.from.parent && !edge.to.parent),
				pos
			);

			// hover
			if (this.interaction.hover && wasOver?.id !== this.over?.id) {
				window.clearTimeout(this.hoverTimeoutId);
				if (wasOver) {
					this.emit("dehover", wasOver.id);
					if (this.popup) {
						this.popup = false;
						this.emit("hidePopup", wasOver.id);
					}
				}
				if (this.over) {
					const id = this.over.id;
					this.emit("hover", id);
					this.hoverTimeoutId = window.setTimeout(() => {
						this.popup = true;
						this.emit("showPopup", mousepos, id);
					}, this.interaction.tooltipDelay);
				}
				this.requestRedraw();
			}
		}

		if (!buttons.test(MouseButtons.PRIMARY)) {
			// dragEnd
			if (this.dragging) {
				window.clearTimeout(this.dragTimeoutId);
				this.emit("dragEnd", this.over?.id);
				this.dragging	= false;
			}

		} else if (click & (1 << MouseButtons.PRIMARY)) {
			this.emit("click", pos, this.over?.id);

			this.selectRect.min.x = Infinity;
			this.selectScope	= this.over instanceof Node ? this.over : undefined;
			
			// selection
			if (this.interaction.selectable) {
				if (this.over) {
					const id = this.over.id;
					if (buttons.test(MouseButtons.SHIFT)) {
						if (this.selected[id])
							this.deselect(id);
						else
							this.select(id);
					} else {
						if (!this.selected[id]) {
							this.clearSelection();
							this.select(id);
						}
					}
				} else {
					this.clearSelection();//+clear rect
				}
				this.requestRedraw();
			}

		} else if (moved) {
			if (this.interaction.rectSelect && buttons.test(MouseButtons.SHIFT)) {
				// rectangle section

				if (!this.dragging) {
					this.dragging	= true;
					this.selectRect.min	= this.ViewtoCanvas(this.prevMouse);
					if (this.selectScope)
						this.deselect(this.selectScope.id);
				}
				this.selectRect.max	= pos;

				let rect = this.selectRect;
				for (let parent = this.selectScope; parent; parent = parent.parent) {
					const transform = parent.transform!.translated(parent.centre);
					rect = new float2.extent(transform.untransform(rect.min), transform.untransform(rect.max));
				}

				(this.selectScope ? Object.values(this.selectScope.children!) : Object.values(this.nodes).filter(node => !node.parent)).filter(
					node => rect.encompasses(node.boundingBox)
				).forEach(node => this.selected[node.id] = node);

				this.requestRedraw();

			} else if (this.interaction.dragView || this.interaction.dragNodes) {
				// dragging

				if (!this.dragging) {
					this.emit("dragStart", pos, this.over?.id);
					this.dragging	= true;
				}
				window.clearTimeout(this.dragTimeoutId);

				if (this.interaction.dragNodes && this.over instanceof Node) {
					delta.selfScale(1 / this.transform.scale);
					for (let over = this.over; over.parent; over = over.parent)
						delta.selfScale(1 / over.parent.transform!.scale);

				} else {
					this.transform = this.transform.translated(delta);
					this.requestRedraw();
					this.dragTimeoutId = window.setTimeout(() => {
						this.dragging = false;
						this.emit("dragEnd", this.over?.id);
					}, 250);
				}

				this.emit("dragging", delta, this.over?.id);
			}
		}

		this.prevButtons	= buttons;
		this.prevMouse		= mousepos;
	}

	dblclick(x: number, y: number) {
		const pos		= this.ViewtoCanvas(float2(x, y));
		this.emit("dblclick", pos, this.over?.id);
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

	private draw(ctx: CanvasRenderingContext2D, viewableArea: float2.extent, trans: Transform2D, cluster: Node|undefined, nodes: Node[], edges: Edge[]) {
		const drawLaters: (()=>void)[] = [];

		const transform = trans.toCanvasTransform();
		const scale		= trans.scale;

		// draw edges

		for (const edge of Object.values(edges)) {
			ctx.setTransform(transform);
			const drawLater = edge.draw(ctx, scale, cluster, false, Boolean(this.over && edge.id === this.over.id));
			if (drawLater)
				drawLaters.push(drawLater);
		}

		// draw nodes
		const selected:	Node[] = [];
		const hovered:	Node[] = [];

		const drawNode = (node: Node, values: any, selected: boolean, hover: boolean) => {
			ctx.setTransform(transform);
			const drawLater = node.draw(ctx, scale, values, selected, hover);
			if (drawLater)
				drawLaters.push(drawLater);

			if (node.children) {
				const childTransform = node.transform!.translated(node.centre);
				this.draw(ctx, viewableArea, trans.combined(childTransform), node, Object.values(node.children), getClusterEdges(node));//, childTransform));
			}
		};

		for (const node of Object.values(nodes)) {
			//if (viewableArea.overlaps(node.boundingBox)) {
				// set selected and hovered nodes aside
				if (node === this.over) {
					hovered.push(node);
				} else if (this.selected[node.id]) {
					selected.push(node);
				} else {
					drawNode(node, this.nodeOptions(node), false, false);
				}
			//}
		}
		for (const node of selected) {
			const values	= this.nodeOptions(node);
			if (values.selected)
				Object.assign(values, values.selected);
			drawNode(node, values, true, false);
		}

		for (const node of hovered) {
			const values	= this.nodeOptions(node);
			if (this.selected[node.id] && values.selected)
				Object.assign(values, values.selected);
			Object.assign(values, values.hover);
			drawNode(node, values, false, true);
		}

		for (const draw of drawLaters) {
			ctx.setTransform(transform);
			draw();
		}

	}

	requestRedraw() {
		super.requestRedraw(ctx => {
			ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
			
			// clear the canvas
			const w = this.canvas.clientWidth;
			const h = this.canvas.clientHeight;
			ctx.clearRect(0, 0, w, h);
			if (!this.container.clientWidth)
				return;

			this.transform.apply(ctx);

			for (const node of Object.values(this.nodes)) {
				if (!node.parent)
					node.updateBounds(ctx, !!this.selected[node.id], node === this.over);
			}

			ctx.setTransform(this.transform.scaled(this.pixelRatio).toCanvasTransform());
			ctx.beginPath();
			drawGrid(ctx, w, h, 100, 100);
			setLineWidth(ctx, 1, '#000');
			ctx.stroke();
			ctx.beginPath();
			drawCircle(ctx, 0, 0, 4);
			performFill(ctx, {color: '#000'});


			const drawEdges = (!this.dragging || !this.interaction.hideEdgesOnDrag) && (!this.zooming || !this.interaction.hideEdgesOnZoom);
			const drawNodes =!this.dragging || !this.interaction.hideNodesOnDrag;

			const margin		= 20;
			const viewableArea	= new float2.extent(
				makeFloat2(this.DOMtoCanvas(float2(-margin, -margin))),
				makeFloat2(this.DOMtoCanvas(float2(w + margin, h + margin)))
			);

			const nodes = Object.values(this.nodes).filter(node => !node.parent);

			this.draw(ctx, viewableArea,
				this.transform.scaled(this.pixelRatio),
				undefined,
				drawNodes ? nodes : [],
				drawEdges ? Object.values(this.edges).filter(edge => !edge.from.parent && !edge.to.parent) : []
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

	constructor(public options: NodeOptions) {
		if (options.label)
			this.label	= new Label({...LabelDefault, ...(typeof options.label === 'string' ? {label: options.label} : options.label)});
	}

	labelSize(ctx: CanvasRenderingContext2D, selected: boolean, hover: boolean): float2 {
		return addMargins(this.label ? this.label.getSize(ctx, selected, hover) : float2.zero(), this.options.margins);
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

function findBorderPosition(node: Node, s: shape<float2>, low: number, high: number, flip: boolean, endPointOffset: number, maxIterations: number, threshold: number): number {
	let middle	= (low + high) * 0.5;

	for (let iteration = 0; iteration < maxIterations; ++iteration) {
		const pos	= s.evaluate(middle);
		const dir	= pos.sub(node.centre);
		const len	= dir.len();
		const distanceToBorder = node.distanceToBorder(dir.scale(1 / len)) + endPointOffset;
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
	static create(type: EdgeTypeId, edge: Edge) {
		return new EdgeTypes[type](edge);
	}

	constructor(public edge: Edge) {}
	abstract getCurve(cluster: Node|undefined): shape<float2>;	// curve from node boundary to node boundary
	abstract draw(ctx: CanvasRenderingContext2D, shape: shape<float2>, fromT: number, toT: number, values: EdgeFormattingValues): void;
}

class EdgeTypeStraight extends EdgeType {
	getCurve() {
		const from	= this.edge.from;
		const to	= this.edge.to;
		const shape = new line2(from.centre, to.centre);

		const findBorderPosition = (node: Node) => {
			const dir	= shape.dir();
			const len	= dir.len();
			return node.distanceToBorder(dir.scale(1 / len)) / len;
		};

		const fromT		= findBorderPosition(from);
		const toT		= 1 - findBorderPosition(to);
		return new line2(
			shape.evaluate(fromT).sub(from.centre),
			shape.evaluate(toT).sub(to.centre)
		);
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
	constructor(public edge: Edge) {
		super(edge);
	}

	getCurve() {
		const options	= this.edge.options.selfReference;
		const dir		= float2.cossin(options.angle);
		const dist		= this.edge.from.distanceToBorder(dir);
		const centre	= this.edge.from.centre.add(dir.scale(dist + (options.size - options.offset)));
		const offset	= options.angle / (Math.PI * 2) + 0.5;
		const shape		= new circle(centre, options.size).slice(offset, offset + 1);

		const fromT		= findBorderPosition(this.edge.from, shape, 0, 1, false, 0, 10, 0.2);
		const toT		= findBorderPosition(this.edge.to, shape, 0, 1, true, 0, 10, 0.2);
		return shape.slice(fromT, toT);
	}
	draw(ctx: CanvasRenderingContext2D, shape: ellipseArc, fromT: number, toT: number, values: EdgeFormattingValues) {
		const path = new MeasuringPath2D();
		path.arc(shape.frame.z.x, shape.frame.z.y, shape.frame.x.len(), shape.theta0 + fromT * shape.sweep, shape.theta0 + toT * shape.sweep, false);
		performStroke2(ctx, values, path);
	}
	
}

class EdgeTypeBezier2 extends EdgeType {
	via!:			float2;

	getCurve(cluster: Node|undefined) {
		const from	= this.edge.from;
		const to	= this.edge.to;

		let via:	float2|undefined;
		let fpos:	float2|undefined;
		let tpos:	float2|undefined;

		const parent = this.edge.parent;
		if (parent && cluster) {
			const pcurve	= parent.type.getCurve(undefined);//TBD
			const transform	= cluster.transform!.translated(cluster.centre);

			if (parent.from === cluster) {
				const end	= transform.untransform(pcurve.evaluate(0));
				const dir	= normalise(pcurve.tangent(0));

				if (from.parent === cluster) {
					tpos	= end;
					via		= end.sub(dir.scale(end.sub(from.centre).len() / 2));
				} else {
					fpos	= end;
					via		= end.sub(dir.scale(end.sub(to.centre).len() / 2));
				}
			}
			if (parent.to === cluster) {
				const end	= transform.untransform(pcurve.evaluate(1));
				const dir	= normalise(pcurve.tangent(1));

				if (to.parent === cluster) {
					fpos	= end;
					via		= end.add(dir.scale(end.sub(to.centre).len() / 2));
				} else {
					tpos	= end;
					via		= end.add(dir.scale(end.sub(from.centre).len() / 2));
				}
			}
		}

		if (!via)
			via	= this.edge.options.via ? makeFloat2(this.edge.options.via) : mid(from.centre, to.centre);

		const shape	= new bezier2(fpos ?? from.centre, via, tpos ?? to.centre);

		return new bezier2(
			fpos ?? shape.evaluate(findBorderPosition(from, shape, 0, 1, false, 0, 10, 0.2)),
			via,
			tpos ?? shape.evaluate(findBorderPosition(to, shape, 0, 1, true, 0, 10, 0.2))
		);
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
	private _getCurve() {
		const from	= this.edge.from.centre;
		const to	= this.edge.to.centre;
		const d		= to.sub(from);
		const bulge	= d.perp().scale(this.edge.options.roundness);
		return new bezier3(from, from.add(d.scale(1/3)).add(bulge), from.add(d.scale(2/3)).add(bulge), to);
	}

	getCurve() {
		const from	= this.edge.from;
		const to	= this.edge.to;

		const shape = this._getCurve();
		const fromT	= findBorderPosition(from, shape, 0, 1, false, 0, 10, 0.2);
		const toT	= findBorderPosition(to, shape, 0, 1, true, 0, 10, 0.2);
		return shape.slice(fromT, toT);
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

const EdgeTypes: Record<EdgeTypeId, new (edge: Edge)=> EdgeType> = {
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
