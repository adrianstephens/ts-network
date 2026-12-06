import {float2, float2x2, normalise} from "@isopodlabs/maths/vector";

export type Style	=
	| string			// A string parsed as CSS <color> value.
	| CanvasGradient	// a linear or radial gradient
	| CanvasPattern;	// a repeating image

export type FontMod =  'bold'|'ital'|'boldital'|'mono'|'normal';
export type Markup	= 'html'|'markdown';

export type Dashes = boolean | number[];

export interface point {
	x: number;
	y: number;
}
export function makeFloat2(p: point) { return float2(p.x, p.y); }
export interface ShadowOptions {
	color: 			string;
	size: 			number;
	x: 				number;
	y: 				number;
}
/*
export interface BackgroundOptions {
	color: 			string;
	size:			number;
	dashes:			Dashes;
}
*/
export interface StrokeOptions {
	color:			Style;
	dashes?: 		Dashes;
	width:			number;
	cap?:			'butt'|'round'|'square';
	join?:			'round'|'bevel'|'miter';
}

interface BorderOptions {
	color:			string;
	dashes?: 		Dashes;
	width:			number;
}

export interface FillOptions {
	color:			Style;
	opacity?:		number;
	shadow?:		ShadowOptions;
	border?:		BorderOptions;
}


export interface FontValues {
	font:			string;
	color:			string;
	strokeWidth:	number;
	strokeColor:	string;
	vadjust:		number;
	height:			number;
}

export interface CachedImage {
	width:	number;
	height:	number;
	drawImageAtPosition(ctx: CanvasRenderingContext2D, factor: number, left: number, top: number, width?: number, height?: number): void;
}
export class Transform2D {
	constructor(public scale = 1, public translation = float2(0, 0)) {
	}

	transform(pos: float2) {
		return pos.scale(this.scale).add(this.translation);
	}

	untransform(pos: float2) {
		return pos.sub(this.translation).scale(1 / this.scale);
	}

	zoom(scale: number, pos: float2) {
		this.scale *= scale;
		this.translation = pos.scale( 1 - scale).add(this.translation.scale(scale));
	}

	scaled(scale: number) {
		return new Transform2D(this.scale * scale, this.translation.scale(scale));
	}
	translated(translation: float2) {
		return new Transform2D(this.scale, this.translation.add(translation));
	}
	combined(b: Transform2D) {
		return new Transform2D(this.scale * b.scale, this.translation.add(b.translation.scale(this.scale)));
	}

	apply(ctx: CanvasRenderingContext2D) {
		ctx.translate(this.translation.x, this.translation.y);
		ctx.scale(this.scale, this.scale);
	}

	toCanvasTransform() {
		return {
			a: this.scale,
			d: this.scale,
			e: this.translation.x, f: this.translation.y
		};
	}
}

//-----------------------------------------------------------------------------
//	Intersection
//-----------------------------------------------------------------------------

type Intersection = [number, number]; // [t, s]

function lineIntersection(p1: float2, d1: float2, p2: float2, d2: float2): float2 {
    const t = p2.sub(p1).cross(d2) / d1.cross(d2);
    return p1.add(d1.scale(t));
}

function rayLineIntersection(p0: float2, p1: float2, dir:float2): number {
	const d = p1.sub(p0);
	const t = dir.cross( d);
	return t > 0 ? p0.cross( d) / t : Infinity;
}

function NewtonRaphson(F: (s: number) => number, F_prime: (s: number) => number, initialGuesses: number[], maxIter: number, tol: number) {
    const roots: number[] = [];

    for (const s0 of initialGuesses) {
        for (let i = 0, s = s0; i < maxIter; i++) {
            const f = F(s);
            if (Math.abs(f) < tol) {
                if (0 <= s && s <= 1)
                    roots.push(s);
                break;
            }
            const f_prime = F_prime(s);
            if (Math.abs(f_prime) < tol)
                break; // Avoid division by zero
            s = Math.min(Math.max(s - f / f_prime, 0), 1);
        }
    }

	return Array.from(new Set(
        roots.map(s => Number(s.toFixed(6)))
    )).sort();
}

function rayQuadraticBezierIntersection(p0: float2, p1: float2, p2: float2, dir: float2, maxIter = 20, tol = 1e-6): Intersection[] {
	//so dir becomes [1,0]
	p0 = float2(dir.dot(p0), dir.cross(p0));
	p1 = float2(dir.dot(p1), dir.cross(p1));
	p2 = float2(dir.dot(p2), dir.cross(p2));

	// Bézier coefficients (for F(s) and F'(s))
	const ax = p0.x,					ay = p0.y;
	const bx = -2 * p0.x + 2 * p1.x,	by = -2 * p0.y + 2 * p1.y;
	const cx = p0.x - 2 * p1.x + p2.x, 	cy = p0.y - 2 * p1.y + p2.y;

	// Find roots for s in [0, 1]
	const roots = NewtonRaphson(
		s => -((cy * s + by) * s + ay),
		s => -(2 * cy * s + by),
		[0.0, 0.5, 1.0], maxIter, tol
	);

	const intersections: Intersection[] = [];
	for (const s of roots) {
		const t = (cx * s + bx) * s + ax;
		if (t >= 0)
			intersections.push([t, s]);
	}

	return intersections.sort((a, b) => a[0] - b[0]); // Sort by t (closest first)
}

function rayCubicBezierIntersection(p0: float2, p1: float2, p2: float2, p3: float2, dir: float2, maxIter = 20, tol = 1e-6): Intersection[] {
	//so dir becomes [1,0]
	p0 = float2(dir.dot( p0), dir.cross( p0));
	p1 = float2(dir.dot( p1), dir.cross( p1));
	p2 = float2(dir.dot( p2), dir.cross( p2));
	p3 = float2(dir.dot( p3), dir.cross( p3));

	// Bézier coefficients (for F(s) and F'(s))
	const cx = -p0.x + 3 * p1.x - 3 * p2.x + p3.x,	cy = -p0.y + 3 * p1.y - 3 * p2.y + p3.y;
	const bx = 3 * p0.x - 6 * p1.x + 3 * p2.x, 		by = 3 * p0.y - 6 * p1.y + 3 * p2.y;
	const ax = -3 * p0.x + 3 * p1.x, 				ay = -3 * p0.y + 3 * p1.y;
	const dx = p0.x, 								dy = p0.y;

	// Find roots for s in [0, 1]
	const roots = NewtonRaphson(
		s => -(((cy * s + by) * s + ay) * s + dy),
		s => -((3 * cy * s + 2 * by) * s + ay),
		[0.0, 0.25, 0.5, 0.75, 1.0], maxIter, tol
	);
	const intersections: Intersection[] = [];
	for (const s of roots) {
		const t = ((cx * s + bx) * s + ax) * s + dx;
		if (t >= 0)
			intersections.push([t, s]);
	}

	return intersections.sort((a, b) => a[0] - b[0]); // Sort by t (closest first)
}

function rayEllipseIntersection(center: float2, radius: float2, phi: number, dir: float2) {
	const rx2 = radius.x * radius.x;
	const ry2 = radius.y * radius.y;

	const rot = float2.cossin(phi);
	const inverse_mat = float2x2(
		float2(rot.x, -rot.y),
		float2(rot.y, rot.x),
	);

	dir		= inverse_mat.mul(dir);
	center	= inverse_mat.mul(center);

	// Compute the coefficients of the quadratic equation: A*t² + B*t + C = 0
	const A = dir.x * dir.x / rx2 + dir.y * dir.y / ry2;
	const B = -2 * (center.x * dir.x / rx2 + center.y * dir.y / ry2);
	const C = center.x * center.x / rx2 + center.y * center.y / ry2 - 1;

	// Compute discriminant
	const discriminant = B * B - 4 * A * C;
	if (discriminant >= 0) {
		const sqrtDiscriminant = Math.sqrt(discriminant);
		const t1 = (-B + sqrtDiscriminant) / (2 * A);
		const t2 = (-B - sqrtDiscriminant) / (2 * A);

		// Find the smallest positive solution (if any)
		if (t1 > 0 && t2 > 0)
			return Math.min(t1, t2);
		if (t1 > 0)
			return t1;
		if (t2 > 0)
			return t2;
	}
	return Infinity;
}

//-----------------------------------------------------------------------------
//	Colour
//-----------------------------------------------------------------------------

const reStyle	= /^(?:LinearGradient\((.*),(.*),(.*),(.*)\)|ConicGradient\((.*),(.*),(.*)\)|RadialGradient\((.*),(.*),(.*),(.*),(.*),(.*)\)):/;
const reCol		= /\w+|#[\da-fA-F]{6}|#[\da-fA-F]{3}/;
const reStop	= new RegExp(`\\s*(${reCol.source})@(\\d+)[,;]?`, 'g');

export function parseStyle(ctx: CanvasRenderingContext2D, style: string): Style {
	const match = reStyle.exec(style);
	if (match) {
		const gradient
			= match[1] ? ctx.createLinearGradient(+match[1], +match[2], +match[3], +match[4])
			: match[5] ? ctx.createConicGradient(+match[5], +match[6], +match[7])
			: ctx.createRadialGradient(+match[8], +match[9], +match[10], +match[11], +match[12], +match[13]);

		style.substring(match[0].length).replaceAll(reStop, (s: string, col: string, offset: string) => {
			gradient.addColorStop(+offset / 100, col);
			return s;
		});
		return gradient;
	}
	return style;
}

export interface HSV {
	h: number;
	s: number;
	v: number;
}

const rgbaRegex	= /^rgba?\(\s*(\d{1,3}%?|\d*\.\d+%?)\s*,\s*(\d{1,3}%?|\d*\.\d+%?)\s*,\s*(\d{1,3}%?|\d*\.\d+%?)\s*(?:,\s*(\d*\.\d+|\d{1,3}%?)\s*)?\)$/i;
const rgbRegex	= /^rgb?\(\s*(\d{1,3}%?|\d*\.\d+%?)\s*,\s*(\d{1,3}%?|\d*\.\d+%?)\s*,\s*(\d{1,3}%?|\d*\.\d+%?)\s*\)$/i;

export class RGBA {
	static parse(s: string) : RGBA | undefined {
		if (s[0] == "#") {
			const val = parseInt(s.substring(1), 16);
			return s.length < 7
				? new RGBA((val >> 8) / 15, ((val >> 4) & 15) / 15, (val & 15) / 15)
				: new RGBA((val >> 16) / 255, ((val >> 8) & 255) / 255, (val & 255) / 255);
		}
		const match		= s.match(rgbaRegex) ?? s.match(rgbRegex);
		if (match) {
			const parseValue = (val: string): number => {
				const num = parseFloat(val);
				return val.includes('%') ? num / 100 : val.includes('.') ? num : num / 255;
			};
			return new RGBA(parseValue(match[1]), parseValue(match[2]), parseValue(match[3]), match[4] ? parseValue(match[4]) : undefined);
		}
	}

	constructor(public r: number, public g: number, public b: number, public a?: number) {}
	toString() {
		const r = Math.round(this.r * 255), g = Math.round(this.g * 255), b = Math.round(this.b * 255);
		return this.a == undefined
			? "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)
			: `rgba(${r},${g},${b},${this.a})`;
	}
}


export function overrideOpacity(ctx: CanvasRenderingContext2D, color: string, opacity: number): string {
	if (opacity !== 1 && !color.includes("rgba")) {
		let col = RGBA.parse(color);
		if (!col) {
			ctx.fillStyle = color;
			col = RGBA.parse(ctx.fillStyle);
		}
		if (col) {
			col.a = opacity;
			return col.toString();
		}
	}
	return color;
}

export function overrideOpacityStyle(ctx: CanvasRenderingContext2D, color: string, opacity: number): Style {
	if (opacity !== 1 && !color.includes("rgba")) {
		let col = RGBA.parse(color);
		if (!col) {
			ctx.fillStyle = color;
			col = RGBA.parse(ctx.fillStyle);
		}
		if (col) {
			col.a = opacity;
			return col.toString();
		}
	}
	return parseStyle(ctx, color);
}

//-----------------------------------------------------------------------------
//	Canvas
//-----------------------------------------------------------------------------

export class Canvas {
	canvas:		HTMLCanvasElement;

	pixelRatio			= 1;
	redrawRequest?:		number;

	// Create the HTML
	constructor(public container: HTMLElement) {
		this.canvas = document.createElement("canvas");
		this.canvas.style.width = "100%";
		this.canvas.style.height = "100%";

		container.appendChild(this.canvas);

		this.updateSize();
	}

	dispose() {
		if (this.redrawRequest)
			window.cancelAnimationFrame(this.redrawRequest);
	}

	updateSize() {
		this.pixelRatio = window.devicePixelRatio;
		const newWidth	= Math.round(this.canvas.clientWidth * this.pixelRatio);
		const newHeight	= Math.round(this.canvas.clientHeight * this.pixelRatio);

		const changed = this.canvas.width !== newWidth || this.canvas.height !== newHeight;
		if (changed) {
			this.canvas.width	= newWidth;
			this.canvas.height	= newHeight;
		}
		return changed;
	}

	requestRedraw(func: (ctx: CanvasRenderingContext2D)=>void) {
		if (!this.redrawRequest) {
			this.redrawRequest = window.requestAnimationFrame(() => {
				this.redrawRequest = undefined;
				const ctx = this.canvas.getContext("2d");
				if (ctx)
					func(ctx);
			});
		}
	}

	getShapeDrawer(name: keyof CanvasRenderingContext2D | keyof typeof shapeMap): (ctx: CanvasRenderingContext2D, ...args: any[]) => void {
		return name in shapeMap
			? shapeMap[name as keyof typeof shapeMap]
			: (ctx: CanvasRenderingContext2D, ...args: any[]) => (CanvasRenderingContext2D.prototype as any)[name].call(ctx, args);
	}
}

function doubleSidedShadow(
	ctx: CanvasRenderingContext2D,
	path: Path2D,
	p1:	float2, d1: float2,	// ray from start of path
	p2: float2, d2: float2,	// ray from end of path

	leftShadow: ShadowOptions = {
		color: 'rgba(0,255,255,1)',
		size: 10,
		x: 0, y: 0
	},
	rightShadow: ShadowOptions = {
		color: 'rgba(0,255,255,1)',
		//color: 'rgba(255,0,0,1)',
		size: 10,
		x: 0, y: 0
	},
) {
	const trans = ctx.getTransform();
	const border = Math.max(leftShadow.size, rightShadow.size) / trans.a;
	const p1e	= p1.add(d1.scale(border));
	const p2e	= p2.add(d2.scale(border));

	ctx.save();

	if (d1.dot( d2) < 0) {
		d1 = d1.perp();
		d2 = d2.perp();
		if (d1.cross( d2) < 1e-9)
			d2 = d2.sub(normalise(p2.sub(p1)).scale(1/100));
	}
	const int 	= lineIntersection(p1, d1, p2, d2);
	const p1f	= p1.add(normalise(p1.sub(int)).scale(border));
	const p2f	= p2.add(normalise(p2.sub(int)).scale(border));
	const intf 	= lineIntersection(p1f, d1.perp(), p2f, d2.perp());

	ctx.beginPath();
	ctx.moveTo(int.x, int.y);
	ctx.lineTo(p1f.x, p1f.y);
	ctx.lineTo(intf.x, intf.y);
	ctx.lineTo(p2f.x, p2f.y);
	ctx.clip();

	const inte = lineIntersection(p1e, d1, p2e, d2);
	const left = new Path2D(path);
	left.lineTo(p2e.x, p2e.y);
	left.lineTo(inte.x, inte.y);
	left.lineTo(p1e.x, p1e.y);
	left.closePath();
	const clipleft = new Path2D(left);
	clipleft.rect(-1e9, -1e9, 2e9, 2e9);

	ctx.fillStyle = 'rgba(255,0,0,1)';

	ctx.save();
	ctx.clip(clipleft, 'evenodd');
	setShadow(ctx, leftShadow);
	ctx.fill(left);
	ctx.restore();

	setShadow(ctx, rightShadow);
	ctx.clip(left);
	ctx.fill(clipleft, 'evenodd');

	// Draw the actual thin line
	ctx.restore();
	ctx.stroke(path);
}

//-----------------------------------------------------------------------------
//	fills
//-----------------------------------------------------------------------------

export function setShadow(ctx: CanvasRenderingContext2D, shadow?: ShadowOptions) {
	if (shadow) {
		ctx.shadowColor		= shadow.color;
		ctx.shadowBlur 		= shadow.size;
		ctx.shadowOffsetX	= shadow.x;
		ctx.shadowOffsetY	= shadow.y;
	} else {
		ctx.shadowColor		= "rgba(0,0,0,0)";
	}
}

function enableDashes(ctx: CanvasRenderingContext2D, dashes?: Dashes) {
	if (dashes)
		ctx.setLineDash(dashes === true ? [5, 15]: dashes);
}
function disableDashes(ctx: CanvasRenderingContext2D, dashes?: Dashes) {
	if (dashes)
		ctx.setLineDash([0]);
}

export function performStroke(ctx: CanvasRenderingContext2D, stroke: StrokeOptions, path?: Path2D) {
	enableDashes(ctx, stroke.dashes);
	ctx.strokeStyle = stroke.color;
	ctx.lineWidth	= stroke.width;
	if (stroke.cap)
		ctx.lineCap		= stroke.cap;
	if (stroke.join)
		ctx.lineJoin	= stroke.join;
	if (path) {
		ctx.stroke(path);
	} else {
		ctx.stroke();
	}
	disableDashes(ctx, stroke.dashes);
}

export function performStroke2(ctx: CanvasRenderingContext2D, stroke: StrokeOptions & {shadow?: ShadowOptions}, path?: Path2D) {
	enableDashes(ctx, stroke.dashes);
	ctx.strokeStyle = stroke.color;
	ctx.lineWidth	= stroke.width;
	if (stroke.cap)
		ctx.lineCap		= stroke.cap;
	if (stroke.join)
		ctx.lineJoin	= stroke.join;
	setShadow(ctx, stroke.shadow);
	if (path) {
		if (path instanceof MeasuringPath2D && stroke.shadow && stroke.width * ctx.getTransform().a * 2 < stroke.shadow.size) {
			doubleSidedShadow(ctx, path, 
				path.start, normalise(path.dir0).scale(-1),
				path.end, normalise(path.dir1),
				stroke.shadow,
				stroke.shadow
			);
		} else {
			ctx.stroke(path);
		}
	} else {
		ctx.stroke();
	}
	disableDashes(ctx, stroke.dashes);
}

export function performFill(ctx: CanvasRenderingContext2D, fill: FillOptions) {
	setShadow(ctx, fill.shadow);
	
	ctx.fillStyle = fill.color;
	ctx.fill();

	if (fill.border) {
		ctx.shadowColor		= "rgba(0,0,0,0)";
		performStroke(ctx, fill.border);
	}
}

/*
export function drawBackground(ctx: CanvasRenderingContext2D, background: BackgroundOptions) {
	ctx.strokeStyle = background.color;
	ctx.lineWidth	= background.size;
	enableDashes(ctx, background.dashes);
	ctx.stroke();
	disableDashes(ctx, background.dashes);
}
*/

export function minLineWidth(ctx: CanvasRenderingContext2D): number {
	const transform = ctx.getTransform();
	const scaleX = Math.sqrt(transform.a * transform.a + transform.b * transform.b);
	const scaleY = Math.sqrt(transform.c * transform.c + transform.d * transform.d);
	
	// Clamp to ensure visibility
	return 1 / (scaleX + scaleY);
}

export function setLineWidth(ctx: CanvasRenderingContext2D, width: number, color: string) {
	const min = minLineWidth(ctx);
	if (width < min) {
		color = overrideOpacity(ctx, color, width / min);
		width = min;
	}
	ctx.strokeStyle = color;
	ctx.lineWidth = width;
}

//-----------------------------------------------------------------------------
//	shapes
//-----------------------------------------------------------------------------

type Drawer<T> = {
	moveTo(p: float2): T;
	lineTo(p: float2): T;
	quadraticCurveTo(p1: float2, p2: float2): T;
	bezierCurveTo(p1: float2, p2: float2, p3: float2): T;
	arcTo(p1: float2, p2: float2, r: number): T;
	closePath(): T;
} & ({
		ellipse(c: float2, r: float2, phi: number, startAngle: number, endAngle: number, ccw: boolean): T;
	} | {
		ellipseTo(r: float2, phi: number, largeArc: boolean, sweep: boolean, end: float2): T;
});

function ctxDrawer(ctx: CanvasRenderingContext2D): Drawer<void> {
	//ctx.beginPath();
	return {
		moveTo:				(p) => ctx.moveTo(p.x, p.y),
		lineTo:				(p) => ctx.lineTo(p.x, p.y),
		quadraticCurveTo:	(p1, p2) => ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y),
		bezierCurveTo:		(p1, p2, p3) => ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y),
		arcTo:				(p1, p2, r) => {ctx.arcTo(p1.x, p1.y, p2.x, p2.y, r); ctx.lineTo(p2.x, p2.y); },
		ellipse:			(c, r, phi, startAngle, endAngle, ccw) => ctx.ellipse(c.x, c.y, r.x, r.y, phi, startAngle, endAngle, ccw),
		closePath:			() => ctx.closePath(),
	};
}

export function transformDrawer<T>(drawer: Drawer<T>, tx: number, ty: number, scale: number): Drawer<T|void> {
	const T		= (p: float2) => float2(p.x * scale + tx, p.y * scale + ty);
	return {
		moveTo:				p => drawer.moveTo(T(p)),
		lineTo:				p => drawer.lineTo(T(p)),
		quadraticCurveTo:	(p1, p2) => drawer.quadraticCurveTo(T(p1), T(p2)),
		bezierCurveTo:		(p1, p2, p3) => drawer.bezierCurveTo(T(p1), T(p2), T(p3)),
		arcTo:				(p1, p2, r) => drawer.arcTo(T(p1), T(p2), r * scale),
		closePath:			drawer.closePath,
		...('ellipse' in drawer
			? {ellipse:		(c, r, phi, startAngle, endAngle, ccw) => drawer.ellipse(T(c), r.scale(scale), phi, startAngle, endAngle, ccw)}
			: {ellipseTo:	(r, phi, largeArc, sweep, end) => drawer.ellipseTo(r.scale(scale), phi, largeArc, sweep, T(end))}
		)
	};
}

function parseSVGPath<T>(drawer: Drawer<T>, path: string): T | void {
	let prev2	= float2(0, 0);
	let prev	= float2(0, 0);

	const process = (command: string, p: number[]) => {
		switch (command) {
			//absolute
			case 'M': return drawer.moveTo(prev = float2(p[0], p[1]));
			case 'L': return drawer.lineTo(prev = float2(p[0], p[1]));
			case 'H': prev.x = p[0]; return drawer.lineTo(prev);
			case 'V': prev.y = p[0]; return drawer.lineTo(prev);
			case 'Q': prev2 = float2(p[0], p[1]); return drawer.quadraticCurveTo(prev2, prev = float2(p[2], p[3]));
			case 'T': drawer.moveTo(prev2); prev2 = prev; return drawer.quadraticCurveTo(prev2, prev = float2(p[0], p[1]));
			case 'C': prev2 = float2(p[2], p[3]); return drawer.bezierCurveTo(float2(p[0], p[1]), prev2, prev = float2(p[4], p[5]));
			case 'S':
				drawer.moveTo(prev2);
				return drawer.bezierCurveTo(prev, prev2 = float2(p[0], p[1]), prev = float2(p[2], p[3]));
			case 'A': {
				const r = float2(p[0], p[1]), phi = p[2] * Math.PI / 180, largeArc = !!p[3], sweep = !!p[4];
				if ('ellipse' in drawer) {
					const { center, startAngle, endAngle } = getArcCenter(prev, r, phi, largeArc, sweep, prev = float2(p[5], p[6]));
					return drawer.ellipse(center, r, phi, startAngle, endAngle, !sweep);
				}
				return drawer.ellipseTo!(r, phi, largeArc, sweep, prev = float2(p[5], p[6]));
			}

			//relative
			case 'm': return drawer.moveTo(prev = float2(prev.x + p[0], prev.y + p[1]));
			case 'l': return drawer.lineTo(prev = float2(prev.x + p[0], prev.y + p[1]));
			case 'h': prev.x += p[0]; return drawer.lineTo(prev);
			case 'v': prev.y += p[0]; return drawer.lineTo(prev);
			case 'q': prev2 = float2(prev.x + p[0], prev.y + p[1]); return drawer.quadraticCurveTo(prev2, prev = float2(prev.x + p[2], prev.y + p[3]));
			case 't': drawer.moveTo(prev2); prev2 = prev; return drawer.quadraticCurveTo(prev2, prev = float2(prev.x + p[0], prev.y + p[1]));
			case 'c': prev2 = float2(prev.x + p[2], prev.y + p[3]); return drawer.bezierCurveTo(float2(prev.x + p[0], prev.y + p[1]), prev2, prev = float2(prev.x + p[4], prev.y + p[5]));
			case 's':
				drawer.moveTo(prev2);
				return drawer.bezierCurveTo(prev, prev2 = float2(prev.x + p[0], prev.y + p[1]), prev = float2(prev.x + p[2], prev.y + p[3]));
			case 'a': {
				const r = float2(p[0], p[1]), phi = p[2] * Math.PI / 180, largeArc = !!p[3], sweep = !!p[4];
				if ('ellipse' in drawer) {
					const { center, startAngle, endAngle } = getArcCenter(prev, r, phi, !!p[3], sweep, prev = float2(prev.x + p[5], prev.y + p[6]));
					return drawer.ellipse(center, r, phi, startAngle, endAngle, !sweep);
				}
				return drawer.ellipseTo!(r, phi, largeArc, sweep, prev = float2(prev.x + p[5], prev.y + p[6]));
			}

			//extension
			case 'R': return drawer.arcTo(float2(p[0], p[1]), float2(prev.x = p[2], prev.y = p[3]), p[4]);
			case 'r': return drawer.arcTo(float2(prev.x + p[0], prev.y + p[1]), prev = float2(prev.x + p[2], prev.y + p[3]), p[4]);

			case 'Z':
			case 'z':
				return drawer.closePath();
		}
	};

	const commands = path.split(/(?=[a-zA-Z])/);
	for (const i of commands) {
		const result = process(i[0], i.slice(1).trim().split(/[ ,]/).map(j => parseFloat(j)));
		if (result)
			return result;
	}
}


export function distanceToSVGPath(path: string, dir: float2): number {
	let dmin	= 1e9;
	let start	= float2(0, 0);
	let prev	= float2(0, 0);

	const drawer : Drawer<void> = {
		moveTo:				(p) => {prev = start = p; },
		lineTo:				(p) => {
			dmin = Math.min(dmin, rayLineIntersection(prev, p, dir));
			prev = p;
		},
		quadraticCurveTo:	(p1, p2) => {
			const ints = rayQuadraticBezierIntersection(prev, p1, p2, dir);
			if (ints.length)
				dmin = Math.min(dmin, ints[0][0]);
			prev = p2;
		},
		bezierCurveTo:		(p1, p2, p3) => {
			const ints = rayCubicBezierIntersection(prev, p1, p2, p3, dir);
			if (ints.length)
				dmin = Math.min(dmin, ints[0][0]);
			prev = p3;
		},
		arcTo:				(p1, p2, r) => {
			const d1 = p1.sub(prev);
			const d2 = p2.sub(p1);
			const t1 = dir.cross( d1);
			const t2 = dir.cross( d2);

			if (t1 > 0 && t2 > 0) {
				// Compute arc center
				const off1	= p1.add(normalise(d1.perp()).scale(r));
				const off2	= p1.add(normalise(d2.perp()).scale(r));
				const center = lineIntersection(off1, d1, off2, d2);

				const b		= dir.dot( center);
				const dist	= b + Math.sqrt(b * b - center.dot( center) + r * r);
				dmin = Math.min(dmin, dist);

			} else if (t1 > 0) {
				dmin = Math.min(dmin, p1.cross( d1) / t1);

			} else if (t2 > 0) {
				dmin = Math.min(dmin, p2.cross( d2) / t2);
			}
			prev = p2;
		},
		ellipse:			(c, r, phi, _startAngle, _endAngle, _ccw) => {
			const x = rayEllipseIntersection(c, r, phi, dir);
			dmin = Math.min(dmin, x);
			//TBD
		},
		closePath:			() => {
			dmin = Math.min(dmin, rayLineIntersection(prev, start, dir));
		},
	};
	parseSVGPath(drawer, path);
	return dmin;
}

export class MeasuringPath2D extends Path2D {
	index	= 0;
	start	= float2(0, 0);
	end		= float2(0, 0);
	min		= float2(Infinity, Infinity);
	max		= float2(-Infinity, -Infinity);
	dir0	= float2(0, 0);
	dir1	= float2(0, 0);

	private addp0(p: float2) {
		this.min = float2(Math.min(this.min.x, this.end.x, p.x), Math.min(this.min.y, this.end.y, p.y));
		this.max = float2(Math.max(this.max.x, this.end.x, p.x), Math.max(this.max.y, this.end.y, p.y));
	}
	private addp(p: float2) {
		this.addp0(p);
		this.dir1 = p.sub(this.end);
		if (this.index++ === 0) {
			this.start	= this.end;
			this.dir0	= this.dir1;
		}
		this.end = p;
	}

	arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void {
		const centre = float2(x, y);
		this.end = float2(x - radius, y - radius);
		this.addp0(float2(x + radius, y + radius));
		if (this.index++ === 0) {
			const cs0 = float2.cossin(startAngle);
			this.dir0 = cs0.perp();
			this.start = centre.add(cs0.scale(radius));
		}
		const cs1 = float2.cossin(endAngle);
		this.dir1 = cs1.perp();
		this.end  = centre.add(cs1.scale(radius));
		super.arc(x, y, radius, startAngle, endAngle, counterclockwise);
	}
	arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
		this.addp(float2(x1, y1));
		this.addp(float2(x2, y2));
		super.arcTo(x1, y1, x2, y2, radius);
	}
	bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
		const p1 = float2(cp1x, cp1y);
		const p2 = float2(cp2x, cp2y);
		const p3 = float2(x, y);
		this.addp(p1);
		this.addp(p2);
		this.addp(p3);
		super.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y);
	}
	closePath(): void {
		super.closePath();
	}
	ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void {
		super.ellipse(x, y, radiusX, radiusY, rotation, startAngle, endAngle, counterclockwise);
	}
	lineTo(x: number, y: number): void {
		const p = float2(x, y);
		this.addp(p);
		super.lineTo(x, y);
	}
	moveTo(x: number, y: number): void {
		this.end = float2(x, y);
		super.moveTo(x, y);
	}
	quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
		const p1 = float2(cpx, cpy);
		const p2 = float2(x, y);
		this.addp(p1);
		this.addp(p2);
		super.quadraticCurveTo(cpx, cpy, x, y);
	}
	rect(x: number, y: number, w: number, h: number): void {
		this.addp(float2(x, y));
		this.addp(float2(x + w, y + h));
		super.rect(x, y, w, h);
	}
	roundRect(x: number, y: number, w: number, h: number, radii?: number | DOMPointInit | (number | DOMPointInit)[]): void {
		this.addp(float2(x, y));
		this.addp(float2(x + w, y + h));
		super.roundRect(x, y, w, h, radii);
	}
}

export function drawGrid(ctx: CanvasRenderingContext2D, width:number, height:number, cellWidth: number, cellHeight: number): void {
  // Get current transform matrix
  const transform = ctx.getTransform();
  
  // Calculate the visible area in world coordinates
  const invTransform = transform.inverse();
  
  // Transform canvas corners to world coordinates
  const corners = [
    invTransform.transformPoint(new DOMPoint(0, 0)),
    invTransform.transformPoint(new DOMPoint(width, 0)),
    invTransform.transformPoint(new DOMPoint(width, height)),
    invTransform.transformPoint(new DOMPoint(0, height))
  ];
  
  // Find world coordinate bounds
  const minX = Math.min(...corners.map(p => p.x));
  const maxX = Math.max(...corners.map(p => p.x));
  const minY = Math.min(...corners.map(p => p.y));
  const maxY = Math.max(...corners.map(p => p.y));

  // Draw vertical lines in world coordinates
  for (let x = Math.floor(minX / cellWidth) * cellWidth; x <= maxX; x += cellWidth) {
    ctx.moveTo(x, minY);
    ctx.lineTo(x, maxY);
  }

  // Draw horizontal lines in world coordinates
  for (let y = Math.floor(minY / cellHeight) * cellHeight; y <= maxY; y += cellHeight) {
    ctx.moveTo(minX, y);
    ctx.lineTo(maxX, y);
  }
}

export function drawCircle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
//	ctx.beginPath();
	ctx.arc(x, y, r, 0, 2 * Math.PI, false);
	ctx.closePath();
}

export function drawEllipse(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
//	ctx.beginPath();
	ctx.ellipse(x, y, Math.abs(w), Math.abs(h), 0, 0, 2 * Math.PI, false);
	ctx.closePath();
}

export function drawSquare(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
//	ctx.beginPath();
	ctx.rect(x - r, y - r, r * 2, r * 2);
	ctx.closePath();
}

export function drawRegularPolygon(ctx: CanvasRenderingContext2D, x: number, y: number, n: number, r: number, angle = 0): void {
//	ctx.beginPath();

	const angleDelta	= Math.PI * 2 / n;
	const cosDelta		= Math.cos(angleDelta);
	const sinDelta		= Math.sin(angleDelta);

	for (let i = 0, sin = Math.sin(angle), cos = Math.cos(angle); i < n; i++) {
		ctx.lineTo(
			x + r * sin,
			y - r * cos
		);

		const cos0 = cos;
		cos	= cos * cosDelta - sin * sinDelta;
		sin	= sin * cosDelta + cos0 * sinDelta;
	}

	ctx.closePath();
}

export function drawPolygon(ctx: CanvasRenderingContext2D, points: {x: number, y: number}[]): void {
//	ctx.beginPath();
	ctx.moveTo(points[0].x, points[0].y);
	for (let i = 1; i < points.length; ++i)
		ctx.lineTo(points[i].x, points[i].y);
	ctx.closePath();
}

export function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, n: number, r0: number, r1: number, angle = 0): void {
//	ctx.beginPath();

	const angleDelta	= Math.PI / n;
	const cosDelta		= Math.cos(angleDelta);
	const sinDelta		= Math.sin(angleDelta);

	for (let i = 0, sin = Math.sin(angle), cos = Math.cos(angle); i < n * 2; i++) {
		const radius = i % 2 === 0 ? r0 : r1;
		ctx.lineTo(
			x + radius * sin,
			y - radius * cos
		);

		const cos0 = cos;
		cos	= cos * cosDelta - sin * sinDelta;
		sin	= sin * cosDelta + cos0 * sinDelta;
	}

	ctx.closePath();
}

export function drawRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
//	ctx.beginPath();
	if (r) {
		ctx.moveTo(x + w / 2, y);
		ctx.arcTo(
			x + w, y,
			x + w, y + h / 2,
			r
		);
		ctx.arcTo(
			x + w, y + h,
			x + w / 2, y + h,
			r
		);
		ctx.arcTo(
			x, y + h,
			x, y + h / 2,
			r
		);
		ctx.arcTo(
			x, y,
			x + w / 2, y,
			r
		);
	} else {
		ctx.moveTo(x, y);
		ctx.lineTo(x + w, y);
		ctx.lineTo(x + w, y + h);
		ctx.lineTo(x, y + h);
	}
	ctx.closePath();
}

export function drawOuterRoundPolygon(ctx: CanvasRenderingContext2D, tx: number, ty: number, scale: number, vertices: float2[], r: number): void {
//	ctx.beginPath();
	if (r) {
		const normDir = (p0: float2, p1: float2)=> {
			const dx	= p1.x - p0.x, dy = p1.y - p0.y;
			const rlen	= 1 / Math.sqrt(dx * dx + dy * dy);
			return {x: dx * rlen, y: dy * rlen};
		};

		const	v00		= vertices.at(-2)!;
		let		v0		= vertices.at(-1)!;
		let		dir0	= normDir(v00, v0);
		
		ctx.moveTo(tx + (v00.x + v0.x) * scale / 2 + dir0.y * r,	ty + (v00.y + v0.y) * scale / 2 - dir0.x * r);

		for (const v of vertices) {
			const dir	= normDir(v0, v);
			const det	= dir0.x * dir.y - dir0.y * dir.x;
			const corner = {x: (dir0.x - dir.x) * r / det, y: (dir0.y - dir.y) * r / det};
			ctx.arcTo(
				tx + v0.x * scale + corner.x,	ty + v0.y * scale + corner.y,
				tx + (v0.x + v.x) * scale / 2 + dir.y * r,	ty + (v0.y + v.y) * scale / 2 - dir.x * r,
				r
			);
			v0		= v;
			dir0	= dir;
		}

	} else {
		ctx.moveTo(tx + vertices[0].x * scale, ty + vertices[0].y * scale);
		for (let i = 1; i < vertices.length; ++i)
			ctx.lineTo(tx + vertices[i].x * scale, ty + vertices[i].y * scale);
	}
	ctx.closePath();
}

export function drawRoundPolygon(ctx: CanvasRenderingContext2D, tx: number, ty: number, scale: number, vertices: float2[], r: number): void {
//	ctx.beginPath();
	if (r) {
		const	v00		= vertices.at(-2)!;
		let		v0		= vertices.at(-1)!;
		
		ctx.moveTo(tx + (v00.x + v0.x) * scale / 2,	ty + (v00.y + v0.y) * scale / 2);

		for (const v of vertices) {
			ctx.arcTo(
				tx + v0.x * scale,	ty + v0.y * scale,
				tx + (v0.x + v.x) * scale / 2,	ty + (v0.y + v.y) * scale / 2,
				r
			);
			v0		= v;
		}

	} else {
		ctx.moveTo(tx + vertices[0].x * scale, ty + vertices[0].y * scale);
		for (let i = 1; i < vertices.length; ++i)
			ctx.lineTo(tx + vertices[i].x * scale, ty + vertices[i].y * scale);
	}
	ctx.closePath();
}

export function drawDashedLine(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, pattern: number[]): void {
//	ctx.beginPath();
	ctx.moveTo(x1, y1);

	if (ctx.setLineDash) {
		ctx.setLineDash(pattern);
		ctx.lineDashOffset = 0;
		ctx.lineTo(x2, y2);
		ctx.setLineDash([0]);
		ctx.lineDashOffset = 0;

	} else {

		const dx = x2 - x1;
		const dy = y2 - y1;
		const len = Math.sqrt(dx * dx + dy * dy);
		let patternIndex = 0;
		let draw = true;

		for (let t = 0; t < len; draw = !draw) {
			t = Math.min(t + pattern[patternIndex++ % pattern.length], len);
			const x = x1 + (t / len) * dx;
			const y = y1 + (t / len) * dy;
			if (draw)
				ctx.lineTo(x, y);
			else
				ctx.moveTo(x, y);
		}
	}
}

// Convert from endpoint parameterization to center parameterization
function getArcCenter(
	p1: float2,	// Start float2
	r: float2,	// Radii
	phi: number,   			// X-axis rotation in radians
	largeArc: boolean,		// Large arc flag
	sweep: boolean,			// Sweep flag
	p2: float2	// End float2
) {
	const d		= p1.sub(p2).scale(0.5);

	if (d.x === 0 && d.y === 0) {
		return {
			center: float2(p1.x + r.x, p1.y),
			startAngle: 0,
			endAngle: largeArc ? Math.PI * 2 : 0,
		};
	}

	const matx	= float2.cossin(phi);
	const p1p	= float2(matx.dot( d), matx.cross( d));

	// Step 2: Compute (cx′, cy′)
	const rx2	= r.x * r.x;
	const ry2	= r.y * r.y;
	const x1p2	= p1p.x * p1p.x;
	const y1p2	= p1p.y * p1p.y;

	// Check if radii are large enough
	const radiiCheck = x1p2 / rx2 + y1p2 / ry2;
	if (radiiCheck > 1)
		r = r.scale(Math.sqrt(radiiCheck));

	const sq	= (rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2) / (rx2 * y1p2 + ry2 * x1p2);
	const coef	= Math.sqrt(Math.max(0, sq)) * (largeArc === sweep ? -1 : 1);
	const cxp	= coef *  r.x * p1p.y / r.y;
	const cyp	= coef * -r.y * p1p.x / r.x;

	return {
		center: float2(
			matx.x * cxp - matx.y * cyp + (p1.x + p2.x) / 2,
			matx.y * cxp + matx.x * cyp + (p1.y + p2.y) / 2
		),
		startAngle:	Math.atan2(( p1p.y - cyp) / r.y, ( p1p.x - cxp) / r.x),
		endAngle:	Math.atan2((-p1p.y - cyp) / r.y, (-p1p.x - cxp) / r.x)
	};
}
/*
// Convert ellipses to cubic bezier curves
function ellipseToBeziers(ctx: CanvasRenderingContext2D,
	cx: number, cy: number,		// Start float2
	rx: number, ry: number,		// Radii
	phi: number,   				// X-axis rotation in radians
	startAngle: number, endAngle: number
) {
	// Number of curves to use for the arc
	const numCurves		= Math.ceil(Math.abs(endAngle - startAngle) / (Math.PI / 2));
	const angleDelta	= (endAngle - startAngle) / numCurves;

	// Constants for bezier approximation
	const kappa		= 4 * (Math.sqrt(2) - 1) / 3;
	const cosDelta	= Math.cos(angleDelta);
	const sinDelta	= Math.sin(angleDelta);
	const cosPhi	= Math.cos(phi);
    const sinPhi	= Math.sin(phi);
	const	m00 = cosPhi * rx, m01 = -sinPhi * ry,
			m10 = sinPhi * rx, m11 = cosPhi * ry;

	const transform = (x: number, y: number) => ({
		x: cx + x * m00 + y * m01,
		y: cy + x * m10 + y * m11,
	});

	for (let i = 0, cos = Math.cos(startAngle), sin = Math.sin(startAngle); i < numCurves; i++) {
		const x1 = cos - kappa * sin, y1 = sin + kappa * cos;

		const cos0 = cos;
		cos	= cos * cosDelta - sin * sinDelta;	//cos(A+B)=cosAcosB-sinAsinB
		sin	= sin * cosDelta + cos0 * sinDelta;	//sin(A+B)=sinAcosB+cosAsinB

		const p0 = transform(x1, y1);
		const p1 = transform(cos + kappa * sin, sin - kappa * cos);
		const p2 = transform(cos, sin);

		ctx.bezierCurveTo(
			p0.x, p0.y,
			p1.x, p1.y,
			p2.x, p2.y,
		);

	}
}
*/
export function drawSVGPath(ctx: CanvasRenderingContext2D, path: string): void {
	parseSVGPath(ctxDrawer(ctx), path);
}

export function drawSVGPathTransform(ctx: CanvasRenderingContext2D, tx: number, ty: number, scale: number, path: string): void {
	parseSVGPath(transformDrawer(ctxDrawer(ctx), tx, ty, scale), path);
}

const shapeMap = {
	circle: 		drawCircle,
	ellipse: 		drawEllipse,
	square: 		drawSquare,
	regularPolygon: drawRegularPolygon,
	polygon:		drawPolygon,
	star: 			drawStar,
	roundRect: 		drawRoundRect,
	roundPolygon:	drawRoundPolygon,
	svgPath:		drawSVGPath,
};

export type Shape = keyof CanvasRenderingContext2D | keyof typeof shapeMap;

export function getShapeDrawer(name: keyof CanvasRenderingContext2D | keyof typeof shapeMap): (ctx: CanvasRenderingContext2D, ...args: any[]) => void {
	return name in shapeMap
		? shapeMap[name as keyof typeof shapeMap]
		: (ctx: CanvasRenderingContext2D, ...args: any[]) => (CanvasRenderingContext2D.prototype as any)[name].call(ctx, args);
}

//-----------------------------------------------------------------------------
//	Text
//-----------------------------------------------------------------------------

export interface Block extends FontValues {
	width:			number;
	height:			number;
	text:			string;
}
export interface Line {
	width:			number;
	height:			number;
	blocks:			Block[];
}

export class TextSplitter {
	lines: Line[] = [{width: 0, height: 0, blocks: []}];

	constructor(public setFont: (mod: FontMod) => FontValues, public measureText: (text: string)=>number) {}

	append(text: string, values: FontValues) {
		const line = this.lines.at(-1)!;

		// Determine width and get the font properties
		const width = text ? this.measureText(text) : 0;
		const block = {...values, width, text};

		line.blocks.push(block);
		line.width += block.width;
	}

	newLine(text: string, values: FontValues) {
		this.append(text, values);
		this.lines.push({
			width:	0,
			height: 0,
			blocks: [],
		});
	}

	finalize() {
		const tmpLines = [];
		let total_width = 0;
		let total_height = 0;

		for (const line of this.lines) {
			total_width = Math.max(total_width, line.width);

			if (line.blocks.length) {
				let firstEmptyBlock;
				let height = 0;
				const blocks = [];

				for (const block of line.blocks) {
					height = Math.max(height, block.height ?? 0);
					if (block.width)
						blocks.push(block);
					else if (!firstEmptyBlock)
						firstEmptyBlock = block;
				}

				// Ensure that there is *some* text present
				if (!blocks.length && firstEmptyBlock)
					blocks.push(firstEmptyBlock);

				tmpLines.push({...line, height, blocks});
				total_height += height;
			}
		}

		if (tmpLines.at(-1)?.width === 0)
			tmpLines.pop();


		return {
			width: total_width,
			height: total_height,
			lines: tmpLines,
		};
	}


	process(text: string, markup?: Markup, maxWidth?: number) {
		if (text) {
			text = text.replace(/\r\n/g, "\n");	// Dos EOL's
			text = text.replace(/\r/g, "\n");	// Mac EOL's

			const lines		= String(text).split("\n");
			const normal	= this.setFont('normal');

			if (markup) {
				for (const i of lines) {
					const blocks = markup === 'html' ? this.splitHtmlBlocks(i) : this.splitMarkdownBlocks(i);
					if (maxWidth) {
						for (const b of blocks)
							this.splitStringIntoLines(b.text, this.setFont(b.mod), maxWidth, true);
					} else {
						for (const b of blocks)
							this.append(b.text, this.setFont(b.mod));
					}
					this.newLine("", normal);
				}
			} else {
				if (maxWidth) {
					for (const i of lines)
						this.splitStringIntoLines(i, normal, maxWidth, false);
				} else {
					for (const i of lines)
						this.newLine(i, normal);
				}
			}
		}
		return this.finalize();
	}

	splitHtmlBlocks(text: string) {
		const s = new MarkupAccumulator(text);

		const parseEntities = (ch: string) => {
			if (/&/.test(ch)) {
				const parsed = s.replace("&lt;", "<") || s.replace("&amp;", "&");
				if (!parsed)
					s.add("&");
				return true;
			}
			return false;
		};

		while (s.position < s.text.length) {
			const ch		= s.text.charAt(s.position);
			const parsed	= s.parseWS(ch) || (/</.test(ch) && (
					s.parseStartTag("bold", "<b>")
				||	s.parseStartTag("ital", "<i>")
				||	s.parseStartTag("mono", "<code>")
				||	s.parseEndTag("bold", "</b>")
				||	s.parseEndTag("ital", "</i>")
				||	s.parseEndTag("mono", "</code>")
			)) || parseEntities(ch);

			if (!parsed)
				s.add(ch);
			s.position++;
		}
		s.emitBlock();
		return s.blocks;
	}

	splitMarkdownBlocks(text: string) {
		const s = new MarkupAccumulator(text);
		let beginable = true;

		const parseOverride = (ch: string) => {
			if (/\\/.test(ch)) {
				if (s.position < s.text.length + 1) {
					s.position++;
					ch = s.text.charAt(s.position);
					if (/ \t/.test(ch)) {
						s.spacing = true;
					} else {
						s.add(ch);
						beginable = false;
					}
				}

				return true;
			}

			return false;
		};

		while (s.position < s.text.length) {
			const ch = s.text.charAt(s.position);

			const parsed = s.parseWS(ch) || parseOverride(ch) || (
				(beginable || s.spacing) && (
					s.parseStartTag("bold", "*")
				||	s.parseStartTag("ital", "_")
				||	s.parseStartTag("mono", "`")
				)
			)
			|| s.parseEndTag("bold", "*", "afterBold")
			|| s.parseEndTag("ital", "_", "afterItal")
			|| s.parseEndTag("mono", "`", "afterMono");

			if (!parsed) {
				s.add(ch);
				beginable = false;
			}
			s.position++;
		}
		s.emitBlock();
		return s.blocks;
	}

	splitStringIntoLines(str: string, values: FontValues, maxWidth: number, appendLast: boolean) {
		const overMaxWidth = (text: string) => {
			const width = this.measureText(text);
			const curWidth = this.lines.at(-1)?.width ?? 0;
			return curWidth + width > maxWidth;
		};

		// Still-present spaces are relevant, retain them
		str = str.replace(/^( +)/g, "$1\r");
		str = str.replace(/([^\r][^ ]*)( +)/g, "$1\r$2\r");
		let words = str.split("\r");

		while (words.length > 0) {
			let text	= words[0];

			if (overMaxWidth(text)) {
				let x = 0;
				while (x < text.length && !overMaxWidth(text.slice(0, x)))
					x++;

				this.newLine(text.slice(0, x), values);
				words[0] = text.slice(x);
				
			} else {
				let w		= 1;
				while (w < words.length) {
					const newText	= text + ' ' + words[w];
					if (overMaxWidth(newText))
						break;
					text = newText;
					w++;
				}

				if (w == words.length && appendLast)
					this.append(text, values);
				else
					this.newLine(text, values);

				words = words.slice(w);
			}
		}
	}
}

// Hash of prepared regexp's for tags
const tagPattern: Record<string, RegExp> = {
	// HTML
	"<b>": /<b>/,
	"<i>": /<i>/,
	"<code>": /<code>/,
	"</b>": /<\/b>/,
	"</i>": /<\/i>/,
	"</code>": /<\/code>/,
	// Markdown
	"*": /\*/, // bold
	_: /_/, // ital
	"`": /`/, // mono
	afterBold: /[^*]/,
	afterItal: /[^_]/,
	afterMono: /[^`]/,
};

class MarkupAccumulator {
	bold 		= false;
	ital 		= false;
	mono 		= false;
	spacing 	= false;
	position 	= 0;
	buffer 		= "";
	modStack:	string[] 	= [];
	tags:		Record<string, boolean> = {};

	blocks: {text: string, mod: FontMod}[] = [];

	constructor(public text: string) {
	}

	mod() {
		return this.modStack.length === 0 ? "normal" : this.modStack[0];
	}

	modName(): FontMod {
		return this.modStack.length === 0 ? "normal"
			:	this.modStack[0] === "mono" ? "mono"
			:	this.bold && this.ital		? "boldital"
			:	this.bold					? "bold"
			:	this.ital					? "ital"
			:	'normal';
	}

	emitBlock() {
		if (this.spacing) {
			this.add(" ");
			this.spacing = false;
		}
		if (this.buffer.length > 0) {
			this.blocks.push({ text: this.buffer, mod: this.modName() });
			this.buffer = "";
		}
	}


	add(text: string) {
		if (text === " ")
			this.spacing = true;
		if (this.spacing) {
			this.buffer += " ";
			this.spacing = false;
		}
		if (text != " ")
			this.buffer += text;
	}

	parseWS(ch: string) {
		if (/[ \t]/.test(ch)) {
			if (!this.mono)
				this.spacing = true;
			else
				this.add(ch);
			return true;
		}
		return false;
	}

	setTag(tagName: string) {
		this.emitBlock();
		this.tags[tagName] = true;
		this.modStack.unshift(tagName);
	}

	unsetTag(tagName: string) {
		this.emitBlock();
		this.tags[tagName] = false;
		this.modStack.shift();
	}

	parseStartTag(tagName: string, tag: string) {
		// Note: if 'mono' passed as tagName, there is a double check here. This is OK
		if (!this.mono && !this.tags[tagName] && this.match(tag)) {
			this.setTag(tagName);
			return true;
		}
		return false;
	}

	match(tag: string, advance = true) {
		const [regExp, length] = this.prepareRegExp(tag);
		const matched = regExp.test(this.text.substring(this.position, length));

		if (matched && advance)
			this.position += length - 1;

		return matched;
	}

	parseEndTag(tagName: string, tag: string, nextTag?: string) {
		let checkTag = this.mod() === tagName;
		if (tagName === "mono") {
			// special handling for 'mono'
			checkTag = checkTag && this.mono;
		} else {
			checkTag = checkTag && !this.mono;
		}

		if (checkTag && this.match(tag)) {
			if (nextTag) {
				if (this.position === this.text.length - 1 || this.match(nextTag, false))
					this.unsetTag(tagName);
			} else {
				this.unsetTag(tagName);
			}
			return true;
		}

		return false;
	}

	replace(tag: string, value: string) {
		if (this.match(tag)) {
			this.add(value);
			this.position += length - 1;
			return true;
		}

		return false;
	}

	prepareRegExp(tag: string|RegExp): [RegExp, number] {
		return tag instanceof RegExp
			? [tag, 1]
			: [tagPattern[tag] ?? new RegExp(tag), tag.length];
	}
}
