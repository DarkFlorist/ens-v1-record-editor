import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageProblems, servedPathRefusal, servedTreeProblems, stylesheetProblems, type ServedPathExists, type ServedTreeEntry } from '../../scripts/served-tree.mjs'

// A served folder that exists only here: the rules take the "does this served path exist" check from their caller.
function servedTreeOf(servedPaths: readonly string[]): ServedPathExists {
	return (servedPath) => servedPaths.includes(servedPath)
}

function entry(path: string, isDirectory: boolean): ServedTreeEntry {
	return { path, isDirectory }
}

// Each rejection is asserted by the phrase that names the check that fired.
function assertRejections(problems: readonly string[], phrases: readonly string[]): void {
	assert.equal(problems.length, phrases.length, `expected ${phrases.length} rejections, read:\n${problems.join('\n')}`)
	problems.forEach((problem, index) => {
		const phrase = phrases[index] ?? ''
		assert.ok(problem.includes(phrase), `expected a rejection naming "${phrase}", read "${problem}"`)
	})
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
	assertRejections(servedTreeProblems([entry('extra.txt', false), entry('test', true), entry('src', false)]), [
		'dist/extra.txt is not one of the served files',
		'dist/test/ is not one of the served folders',
		'dist/src is not one of the served files',
	])
})

// The allowlist admits two folders with a suffix set each.
test('a file whose suffix the served folder does not carry is reported with what it is', () => {
	assertRejections(
		servedTreeProblems([
			entry('src', true),
			entry('src/main.ts', false),
			entry('vendor', true),
			entry('vendor/packages.json', false),
			entry('src/notes.md', false),
			entry('vendor/@adraffy/ens-normalize/dist/index.mjs', false),
		]),
		[
			'dist/src/main.ts is original source',
			'dist/vendor/packages.json is build metadata',
			'dist/src/notes.md ends in none of the suffixes src/ serves',
			'dist/vendor/@adraffy/ens-normalize/dist/index.mjs ends in none of the suffixes vendor/ serves',
		],
	)
})

// A compiled test is the case that matters most: `dist/test/unit/x.test.js` carries a suffix `src/` admits.
test('an entry under a folder the page never loads is named with that folder', () => {
	assertRejections(servedTreeProblems([entry('test', true), entry('test/unit/x.test.js', false)]), [
		'dist/test/ is not one of the served folders',
		'dist/test/unit/x.test.js sits under dist/test/',
	])
})

// The dev server takes its root from a command-line argument.
test('a request path with a dot segment or a node_modules segment is refused, and an asset path is not', () => {
	assert.match(servedPathRefusal('/.git/config') ?? '', /dot segment/)
	assert.match(servedPathRefusal('/.env') ?? '', /dot segment/)
	assert.match(servedPathRefusal('/node_modules/typescript/package.json') ?? '', /development folder/)
	assert.equal(servedPathRefusal('/src/main.js'), null)
	assert.equal(servedPathRefusal('/'), null)
})

// Every address the page asks a file server for, whatever the element.
test('a page reference to a file the served folder does not carry is reported', () => {
	const page = [
		'<script type="module" src="./src/missing.js"></script>',
		'<link rel="stylesheet" href="./styles.css">',
		'<script type="importmap">{"imports":{"hyperapp":"./vendor/hyperapp.js"}}</script>',
	].join('\n')

	assertRejections(pageProblems(page, servedTreeOf(['src/main.js'])), [
		'the <script> src attribute is "./src/missing.js", which is no file in dist/',
		'the <link> href attribute is "./styles.css", which is no file in dist/',
		'the import map\'s "hyperapp" target is "./vendor/hyperapp.js", which is no file in dist/',
	])
})

// `dist/` is served from its own root and from any subpath a static host mounts it under.
test('a page reference that leaves the served folder is reported as such', () => {
	const page = [
		'<script type="module" src="/src/main.js"></script>',
		'<img src="../logo.png">',
		'<link rel="icon" href="./node_modules/x/y.svg">',
		'<script type="importmap">{"imports":{"hyperapp":"./vendor/hyperapp.js"}}</script>',
	].join('\n')

	assertRejections(pageProblems(page, servedTreeOf(['vendor/hyperapp.js'])), [
		'the <script> src attribute is "/src/main.js", an absolute path',
		'the <img> src attribute is "../logo.png", which climbs out of the served folder',
		'the <link> href attribute is "./node_modules/x/y.svg", which names a development folder',
	])
})

// The other side of the rule: a file the served folder carries is accepted however its reference is spelled.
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

// The import map is where every bare specifier the page imports resolves.
test('a page with no inline import map is reported', () => {
	const page = '<script type="module" src="./src/main.js"></script>'

	assertRejections(pageProblems(page, servedTreeOf(['src/main.js'])), ['carries no inline import map'])
})

// A stylesheet loads files of its own in two spellings, and no attribute on the page names either.
test('a stylesheet reference to a file the served folder does not carry is reported', () => {
	const stylesheet = ['body { background: url(./images/bg.png); }', '@import "./theme.css";'].join('\n')

	assertRejections(stylesheetProblems(stylesheet, servedTreeOf([])), [
		'a url(...) reference in the stylesheet is "./images/bg.png", which is no file in dist/',
		'an @import in the stylesheet is "./theme.css", which is no file in dist/',
	])
})

// The other side of the rule: a data URL carries its own bytes.
test('a stylesheet whose references all name files in the served folder passes', () => {
	const stylesheet = ['body { background: url(data:image/png;base64,AAAA); }', '@import url("./theme.css");'].join('\n')

	assert.deepEqual(stylesheetProblems(stylesheet, servedTreeOf(['theme.css'])), [])
})
