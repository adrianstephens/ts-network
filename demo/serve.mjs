// Serves this package to a browser for demo/index.html: the esm build, its source maps and sources, and @isopodlabs/maths
// through node_modules (a link is followed). Nothing is cached, so a reload picks up what `tsc -w` has just rebuilt.
//   node demo/serve.mjs [port]
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import url from 'node:url';

const root	= path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const port	= +(process.argv[2] ?? process.env.PORT ?? 5178);

const types = {
	'.html':	'text/html; charset=utf-8',
	'.js':		'text/javascript; charset=utf-8',
	'.mjs':		'text/javascript; charset=utf-8',
	'.css':		'text/css; charset=utf-8',
	'.json':	'application/json; charset=utf-8',
	'.map':		'application/json; charset=utf-8',
	'.ts':		'text/plain; charset=utf-8',
	'.svg':		'image/svg+xml',
	'.png':		'image/png',
};

const server = http.createServer(async (req, res) => {
	const pathname	= decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
	if (pathname === '/') {
		res.writeHead(302, {location: '/demo/'});
		res.end();
		return;
	}

	// only what is under the package (by name: node_modules may link outside it)
	let file = path.join(root, path.normalize(pathname));
	if (file !== root && !file.startsWith(root + path.sep)) {
		res.writeHead(403);
		res.end();
		return;
	}
	if (pathname.endsWith('/'))
		file = path.join(file, 'index.html');

	try {
		const body = await fs.readFile(file);
		res.writeHead(200, {'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store'});
		res.end(body);
	} catch {
		res.writeHead(404, {'content-type': 'text/plain'});
		res.end(`not found: ${pathname}`);
	}
});

// The launch configuration waits for one of these lines; a server left running by an earlier launch serves the same files
console.log('network demo: starting');
server.on('error', err => {
	if (err.code === 'EADDRINUSE') {
		console.log(`network demo: already serving on port ${port}`);
		process.exit(0);
	}
	throw err;
});
server.listen(port, 'localhost', () => console.log(`network demo: serving http://localhost:${port}/demo/`));
