import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTENT_TYPES, servedPathRefusal } from './served-tree.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DIST_DIR = resolve(ROOT, process.argv[2] ?? 'dist')
// The browser suite passes the port it drives the page on; this fallback is what a bare `bun run serve` listens on.
const PORT = Number.parseInt(process.env.PORT ?? '4173', 10)
const HOST = process.env.HOST ?? '127.0.0.1'

if (!existsSync(DIST_DIR)) {
	console.error(`serve: ${DIST_DIR} does not exist; run "bun run build" first`)
	process.exit(1)
}

// `decodeURIComponent` throws on an escape the URL cannot carry (`GET /%`), and a request is the client's to fix, so that answer is a 400 rather than an exception that ends the dev server.
// A dotfile or `node_modules` segment is refused with the same 403 the containment check gives, because the root is a command-line argument and a root of `.` would otherwise answer for `.git/config` and every installed package.
function resolveRequestPath(url) {
	let pathname
	try {
		pathname = decodeURIComponent(new URL(url, 'http://localhost').pathname)
	} catch {
		return { status: 400, message: 'bad request' }
	}
	if (servedPathRefusal(pathname) !== null) return { status: 403, message: 'forbidden' }
	const requested = pathname === '/' ? '/index.html' : pathname
	const target = normalize(join(DIST_DIR, requested))
	if (target !== DIST_DIR && !target.startsWith(DIST_DIR + sep)) return { status: 403, message: 'forbidden' }
	return { status: 200, target }
}

// A failure after the request line is answered here rather than thrown: an unhandled error ends the dev server, and a 500 appended to the bytes of a file is a file with an error page after it.
function failResponse(response) {
	if (response.headersSent) {
		response.destroy()
		return
	}
	response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
	response.end('internal error')
}

const server = createServer((request, response) => {
	// A request that fails mid-read is the client's connection going away, and with no listener here the error is unhandled and ends the server.
	request.on('error', () => failResponse(response))
	const resolved = resolveRequestPath(request.url ?? '/')
	if (resolved.status !== 200) {
		response.writeHead(resolved.status, { 'content-type': 'text/plain; charset=utf-8' })
		response.end(resolved.message)
		return
	}
	const { target } = resolved
	if (!existsSync(target) || !statSync(target).isFile()) {
		response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
		response.end('not found')
		return
	}
	const contentType = CONTENT_TYPES.get(extname(target)) ?? 'application/octet-stream'
	// A read stream with no `'error'` listener raises an unhandled error that ends this process, so one unreadable file would otherwise kill the dev server under the browser suite.
	const file = createReadStream(target)
	file.on('error', () => failResponse(response))
	file.on('open', () => {
		// A request that failed while the file was opening has already been answered or torn down, and writing a status line to that response throws instead of serving anything.
		if (response.headersSent || response.destroyed) {
			file.destroy()
			return
		}
		response.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-store' })
		file.pipe(response)
	})
})

server.listen(PORT, HOST, () => {
	console.log(`serve: http://${HOST}:${PORT}/ (from ${DIST_DIR})`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => {
		server.close(() => process.exit(0))
	})
}
