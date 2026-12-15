import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageProblems, servedPathRefusal, servedTreeProblems, stylesheetProblems, type ServedPathExists, type ServedTreeEntry } from '../../scripts/served-tree.mjs'

// A served folder that exists only here: the rules take the "does this served path exist" check from their caller, so each rejection below is driven on a fixture with no file on disk, and no assertion in this file reads the `dist/` a build happens to have left.
function servedTreeOf(servedPaths: readonly string[]): ServedPathExists {
	return (servedPath) => servedPaths.includes(servedPath)
}

function entry(path: string, isDirectory: boolean): ServedTreeEntry {
	return { path, isDirectory }
}

// The tree the allowlist admits, so the rejections below are read against a rule that says yes to the served folder as it stands.
test('the served-tree rule admits the two files and the two folders the page is served from', () => {
	const entries = [
		entry('index.html', false),
		entry('styles.css', false),
		entry('src', true),
		entry('src/app', true),
		entry('src/app/state.js', false),
		entry('src/main.js.map', false),
		entry('vendor', true),
		entry('vendor/hyperapp.js', false),
		entry('vendor/@adraffy/ens-normalize/dist/index.js', false),
	]

	assert.deepEqual(servedTreeProblems(entries), [])
})

// The published folder is everything a visitor can reach, so a file or a folder the page is never served from is named with what the page actually is.
test('a top-level entry the page is not served from is named with what it may be', () => {
	const problems = servedTreeProblems([entry('extra.txt', false), entry('test', true), entry('src', false)])

	assert.deepEqual(problems, [
		'dist/extra.txt is not one of the files the page is served from (index.html, styles.css)',
		'dist/test/ is not one of the folders the page is served from (src, vendor)',
		'dist/src is not one of the files the page is served from (index.html, styles.css)',
	])
})

// The allowlist admits two folders with a suffix set each, so a file inside one is judged by that folder's suffixes and by what it is: a declaration file, a build-metadata sidecar and any other stray artifact are fixed differently, and the message says which one it found.
test('a file whose suffix the served folder does not carry is reported with what it is', () => {
	const problems = servedTreeProblems([
		entry('src', true),
		entry('src/main.ts', false),
		entry('vendor', true),
		entry('vendor/packages.json', false),
		entry('src/notes.md', false),
		entry('vendor/@adraffy/ens-normalize/dist/index.mjs', false),
	])

	assert.deepEqual(problems, [
		'dist/src/main.ts is original source, which ships inside the .js.map files rather than as a file of its own',
		'dist/vendor/packages.json is build metadata: the build reads it from the repository and the page never loads it',
		'dist/src/notes.md ends in none of the suffixes src/ serves (.js, .js.map)',
		'dist/vendor/@adraffy/ens-normalize/dist/index.mjs ends in none of the suffixes vendor/ serves (.js)',
	])
})

// A compiled test is the case that matters most: `dist/test/unit/x.test.js` carries a suffix `src/` admits, so only the top-level segment says it is published to nobody's benefit.
test('an entry under a folder the page never loads is named with that folder', () => {
	const problems = servedTreeProblems([entry('test', true), entry('test/unit/x.test.js', false)])

	assert.deepEqual(problems, [
		'dist/test/ is not one of the folders the page is served from (src, vendor)',
		'dist/test/unit/x.test.js sits under dist/test/, which the page never loads',
	])
})

// The dev server takes its root from a command-line argument, so the request path is what decides whether it reads the repository, a `.env`, or an installed package rather than the served tree: a dot segment and a `node_modules` segment are refused before the path reaches the disk, and a file the page itself loads is served as before.
test('a request path with a dot segment or a node_modules segment is refused, and an asset path is not', () => {
	assert.notEqual(servedPathRefusal('/.git/config'), null, 'a request for /.git/config was accepted, so a server rooted at the repository would answer with the repository history')
	assert.match(servedPathRefusal('/.env') ?? '', /begins with a dot/, 'a request for /.env was accepted, so a checkout holding one would serve it')
	assert.match(servedPathRefusal('/node_modules/typescript/package.json') ?? '', /node_modules/, 'a request under node_modules was accepted, so a server rooted at the repository would serve every installed package')
	assert.equal(servedPathRefusal('/src/main.js'), null, 'a request for a file the served tree carries was refused, so the page would load without its own module')
	assert.equal(servedPathRefusal('/'), null, 'a request for the served root was refused, so serve would answer nothing for the page itself')
})

// Every address the page asks a file server for, whatever the element: a `src`, an `href` and an import map target the served folder does not carry are three references with no file behind them, and each is named by the element or the specifier it came from.
test('a page reference to a file the served folder does not carry is reported', () => {
	const page = [
		'<script type="module" src="./src/missing.js"></script>',
		'<link rel="stylesheet" href="./styles.css">',
		'<script type="importmap">{"imports":{"hyperapp":"./vendor/hyperapp.js"}}</script>',
	].join('\n')

	const problems = pageProblems(page, servedTreeOf(['src/main.js']))

	assert.deepEqual(problems, [
		'the <script> src attribute is "./src/missing.js", which is no file in dist/, so a file server answers 404 and the page loads without it',
		'the <link> href attribute is "./styles.css", which is no file in dist/, so a file server answers 404 and the page loads without it',
		'the import map\'s "hyperapp" target is "./vendor/hyperapp.js", which is no file in dist/, so a file server answers 404 and the page loads without it',
	])
})

// `dist/` is served from its own root and from any subpath a static host mounts it under, so a reference that leaves it works at one address and 404s at the others, and each way of leaving it is reported as the way it leaves.
test('a page reference that leaves the served folder is reported as such', () => {
	const page = [
		'<script type="module" src="/src/main.js"></script>',
		'<img src="../logo.png">',
		'<link rel="icon" href="./node_modules/x/y.svg">',
		'<script type="importmap">{"imports":{"hyperapp":"./vendor/hyperapp.js"}}</script>',
	].join('\n')

	const problems = pageProblems(page, servedTreeOf(['vendor/hyperapp.js']))

	assert.deepEqual(problems, [
		'the <script> src attribute is "/src/main.js", an absolute path that leaves the folder the page is served from whenever a host mounts it under a subpath',
		'the <img> src attribute is "../logo.png", which climbs out of the served folder',
		'the <link> href attribute is "./node_modules/x/y.svg", which names a development folder that is never served',
	])
})

// The other side of the rule: a file the served folder carries is accepted however its reference is spelled, and an address naming somebody else's file is not the served folder's to answer.
// The query and the fragment are the reason the accepted reference is not spelled the obvious way: a file server reads neither.
test('a page whose references all name files in the served folder passes', () => {
	const page = [
		'<link rel="stylesheet" href="./styles.css?v=2#top">',
		'<script type="module" src="src/main.js"></script>',
		'<img src="https://example.com/logo.png">',
		'<img src="//cdn.example.com/logo.png">',
		'<a href="#app">the app</a>',
		'<script type="importmap">{"imports":{"hyperapp":"./vendor/hyperapp.js"}}</script>',
	].join('\n')

	assert.deepEqual(pageProblems(page, servedTreeOf(['styles.css', 'src/main.js', 'vendor/hyperapp.js'])), [])
})

// The import map is where every bare specifier the page imports resolves, so a page carrying none is reported once rather than read as a page with no reference to check.
test('a page with no inline import map is reported', () => {
	const page = '<script type="module" src="./src/main.js"></script>'

	assert.deepEqual(pageProblems(page, servedTreeOf(['src/main.js'])), ['the built page carries no inline import map, so no bare specifier the page imports resolves at all'])
})

// A stylesheet loads files of its own in two spellings, and no attribute on the page names either, so each one is named by the form it was written in.
test('a stylesheet reference to a file the served folder does not carry is reported', () => {
	const stylesheet = ['body { background: url(./images/bg.png); }', '@import "./theme.css";'].join('\n')

	assert.deepEqual(stylesheetProblems(stylesheet, servedTreeOf([])), [
		'a url(...) reference in the stylesheet is "./images/bg.png", which is no file in dist/, so a file server answers 404 and the page loads without it',
		'an @import in the stylesheet is "./theme.css", which is no file in dist/, so a file server answers 404 and the page loads without it',
	])
})

// The other side of the rule: a data URL carries its own bytes and is nobody's file to serve, and an `@import url(...)` is the `url(...)` form read once rather than a second, unresolvable reference.
test('a stylesheet whose references all name files in the served folder passes', () => {
	const stylesheet = ['body { background: url(data:image/png;base64,AAAA); }', '@import url("./theme.css");'].join('\n')

	assert.deepEqual(stylesheetProblems(stylesheet, servedTreeOf(['theme.css'])), [])
})
