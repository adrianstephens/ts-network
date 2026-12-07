// Just enough of a browser for NetworkView to measure, hit-test and draw, into a context that draws nothing.
// Import before render, whose MeasuringPath2D extends Path2D as it loads.
const noop = () => {};

class DOMPoint {
	constructor(public x = 0, public y = 0) {}
}

const identity = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse: () => identity, transformPoint: (p: DOMPoint) => p};

const methods: Record<string | symbol, unknown> = {
	measureText:			(text: string) => ({width: 7 * text.length, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3, fontBoundingBoxAscent: 10, fontBoundingBoxDescent: 3}),
	getTransform:			() => identity,
	createLinearGradient:	() => ({addColorStop: noop}),
	createRadialGradient:	() => ({addColorStop: noop}),
	createPattern:			() => ({}),
	isPointInPath:			() => false,
};

const context = new Proxy<Record<string | symbol, unknown>>({}, {
	get: (target, key) => key in target ? target[key] : methods[key] ?? noop,
});

const size = {clientWidth: 800, clientHeight: 600};

const canvas = {
	...size,
	style:					{},
	width:					0,
	height:					0,
	getContext:				() => context,
	getBoundingClientRect:	() => ({left: 0, top: 0, width: size.clientWidth, height: size.clientHeight}),
};

export const container = {...size, appendChild: noop};

// animation frames run when the test says
export const frames: (() => void)[] = [];
export function runFrames(count = 1) {
	for (let i = 0; i < count; i++) {
		for (const frame of frames.splice(0))
			frame();
	}
}

class Path2D {
	constructor(_path?: unknown) {}
	moveTo() {}
	lineTo() {}
	bezierCurveTo() {}
	quadraticCurveTo() {}
	arc() {}
	arcTo() {}
	ellipse() {}
	rect() {}
	roundRect() {}
	closePath() {}
	addPath() {}
}

class ResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}

Object.assign(globalThis, {
	window:					globalThis,
	document:				{createElement: () => canvas},
	devicePixelRatio:		1,
	requestAnimationFrame:	(frame: () => void) => frames.push(frame),
	cancelAnimationFrame:	noop,
	addEventListener:		noop,
	removeEventListener:	noop,
	Path2D,
	DOMPoint,
	ResizeObserver,
});
