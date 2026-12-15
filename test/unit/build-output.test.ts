import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { IMPORT_MAP_PLACEHOLDER, attributeValue, htmlTags, pageProblems, servedTreeEntries, servedTreeProblems, stylesheetProblems, withoutInlineImportMap, type ServedTreeEntry } from '../../scripts/served-tree.mjs'
import { BUILD_REMINDER, requireBuiltDist } from './built-dist.js'
import { repoRoot } from './repo-root.js'

const ROOT = repoRoot(import.meta.url)
const SRC_DIR = join(ROOT, 'src')
const VENDOR_DIR = join(ROOT, 'vendor')
const MODULE_SCRIPT_TYPE = 'module'
const STYLESHEET_REL = 'stylesheet'
// The two forms of a `sources` entry that name a machine rather than a path beside the map: a Windows drive (`C:\repo\src\main.ts`, which `isAbsolute` does not recognise off Windows) and any URL, `file:` included.
const WINDOWS_DRIVE = /^[a-zA-Z]:/
const URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/

type SourceMapContent = { readonly sources: readonly unknown[]; readonly sourcesContent: readonly unknown[] }
type BuiltTree = { readonly distDirectory: string; readonly entries: readonly ServedTreeEntry[] }

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFile(path: string): boolean {
	return existsSync(path) && statSync(path).isFile()
}

function servedPathExists(servedPath: string): boolean {
	return isFile(join(requireBuiltDist(import.meta.url), servedPath))
}

function filesUnder(directory: string): readonly string[] {
	return servedTreeEntries(directory).filter((entry) => !entry.isDirectory).map((entry) => entry.path)
}

// The bytes of a file, so the served copy is reconciled with the vendored file it was copied from by content: the manifest records a hash, and a check that compared names alone would pass on a copy one byte different from the file it came from.
function sha256File(path: string): string {
	return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function shortHash(hash: string): string {
	return hash.slice(0, 12)
}

// A missing or empty folder has to fail as the missing build it is, and before any walk reaches it: every assertion below reads files that a build wrote, so a raw ENOENT from the walk would name neither the folder's state nor the command that fills it.
function builtTree(): BuiltTree {
	const distDirectory = requireBuiltDist(import.meta.url)
	return { distDirectory, entries: servedTreeEntries(distDirectory) }
}

// The files under `vendor/` that describe the tree rather than belong to it, taken from the vendorer that writes them: a list spelled again here would let a third metadata file it starts writing reach the served folder without this reconciliation noticing.
async function vendoredMetadataFiles(): Promise<readonly string[]> {
	const module: unknown = await import(pathToFileURL(join(ROOT, 'scripts', 'vendor.mjs')).href)
	const names = isRecord(module) ? Reflect.get(module, 'VENDOR_METADATA_FILES') : null
	if (!Array.isArray(names) || !names.every((name): name is string => typeof name === 'string')) {
		throw new Error('scripts/vendor.mjs does not export VENDOR_METADATA_FILES as a list of file names')
	}
	return names
}

// A declaration file describes types and emits nothing the page can load, so it is not a compiled module path.
// The walk is the shared module's, so the names this reconciles against are the names `servedTreeEntries` gives the served tree.
function compiledModulePaths(): readonly string[] {
	return servedTreeEntries(SRC_DIR).filter((entry) => !entry.isDirectory && entry.path.endsWith('.ts') && !entry.path.endsWith('.d.ts')).map((entry) => entry.path.replace(/\.ts$/, '.js'))
}

function emittedModulePaths(entries: readonly ServedTreeEntry[]): readonly string[] {
	return entries.filter((entry) => !entry.isDirectory && entry.path.startsWith('src/') && entry.path.endsWith('.js')).map((entry) => entry.path.slice('src/'.length))
}

function emittedSourceMapPaths(entries: readonly ServedTreeEntry[]): readonly string[] {
	return entries.filter((entry) => !entry.isDirectory && entry.path.startsWith('src/') && entry.path.endsWith('.js.map')).map((entry) => entry.path.slice('src/'.length))
}

function servedVendorPaths(entries: readonly ServedTreeEntry[]): readonly string[] {
	return entries.filter((entry) => !entry.isDirectory && entry.path.startsWith('vendor/')).map((entry) => entry.path.slice('vendor/'.length))
}

function readSourceMap(mapPath: string): SourceMapContent | null {
	const parsed: unknown = JSON.parse(readFileSync(mapPath, 'utf8'))
	if (!isRecord(parsed)) return null
	const sources = parsed['sources']
	const contents = parsed['sourcesContent']
	if (!Array.isArray(sources) || !Array.isArray(contents)) return null
	return { sources, sourcesContent: contents }
}

// Why a `sources` entry is not a path beside the map, or null when it is: the map ships with the page, so an entry naming the build machine's absolute path, home directory, drive, or a `file:` URL is that machine's layout published to every reader, and one that happened to exist on the machine reading it would pass a check that only asked whether the file is there.
function sourcePathProblem(source: string): string | null {
	if (source.length === 0) return 'which is empty, so it names no file at all'
	if (isAbsolute(source) || WINDOWS_DRIVE.test(source)) return 'which is an absolute path naming a file on the machine that ran the build rather than one beside the map'
	if (source.startsWith('~')) return 'which is a home-directory path naming the build machine\'s own user directory'
	if (URL_SCHEME.test(source)) return 'which is a URL rather than a path inside the served tree'
	return null
}

// No `.ts` file is served, so the map beside a module is where that module's original TypeScript lives: a map with no embedded source, or one whose `sources` do not resolve into `src/`, is a production stack trace naming a line no reader can open.
// The embedded source is also the only thing that ties a served module to the source it was compiled from, and a timestamp cannot: the map's `sourcesContent` has to be the bytes `src/` holds now, so a `dist/` built before a source edit fails here rather than passing a suite that checked a page nobody has built.
function sourceMapProblems(distDirectory: string, modulePath: string): readonly string[] {
	const servedPath = `dist/src/${modulePath}`
	const mapPath = `${join(distDirectory, 'src', modulePath)}.map`
	const mapName = `${modulePath.slice(modulePath.lastIndexOf('/') + 1)}.map`
	if (!isFile(mapPath)) return [`${servedPath} has no ${mapName} beside it, so a stack trace from the deployed page names a line nothing can resolve`]

	const map = readSourceMap(mapPath)
	if (map === null) return [`${servedPath}.map carries no "sources" and "sourcesContent" arrays, so the map names no original file and a stack trace from the deployed page names a line nothing can resolve`]

	const problems: string[] = []
	if (map.sources.length === 0) problems.push(`${servedPath}.map names no source`)
	if (map.sourcesContent.length !== map.sources.length) problems.push(`${servedPath}.map carries ${map.sourcesContent.length} sourcesContent entries for ${map.sources.length} sources, so a stack trace from the deployed page names a line the map cannot show the source of`)
	for (let index = 0; index < map.sources.length; index += 1) {
		const source = map.sources[index]
		if (typeof source !== 'string') {
			problems.push(`${servedPath}.map lists a source that is not a string, so a stack trace from the deployed page names a file nothing can open`)
			continue
		}
		const sourceProblem = sourcePathProblem(source)
		if (sourceProblem !== null) {
			problems.push(`${servedPath}.map names "${source}", ${sourceProblem}`)
			continue
		}
		const resolvedPath = resolve(dirname(mapPath), source)
		const insideSourceTree = relative(SRC_DIR, resolvedPath)
		if (!isFile(resolvedPath)) {
			problems.push(`${servedPath}.map names "${source}", which resolves to ${resolvedPath}, and no file exists there`)
			continue
		}
		if (insideSourceTree === '' || insideSourceTree.startsWith('..') || isAbsolute(insideSourceTree)) {
			problems.push(`${servedPath}.map names "${source}", which resolves outside src/`)
			continue
		}
		const content = map.sourcesContent[index]
		if (typeof content !== 'string' || content.length === 0) {
			problems.push(`${servedPath}.map carries no sourcesContent for "${source}"`)
			continue
		}
		if (content !== readFileSync(resolvedPath, 'utf8')) {
			problems.push(`${servedPath}.map embeds sourcesContent for "${source}" that is not the text ${relative(ROOT, resolvedPath)} holds now, so dist/ was built from older sources and the page would run code no source here describes; ${BUILD_REMINDER}`)
		}
	}
	return problems
}

// The first line two pages disagree on, with the text on each side: a whole-page diff would bury the one edit the failure is about, and the line number is what a reader needs to find it.
function firstDifference(built: string, source: string): string {
	const builtLines = built.split('\n')
	const sourceLines = source.split('\n')
	const lineCount = Math.max(builtLines.length, sourceLines.length)
	for (let index = 0; index < lineCount; index += 1) {
		if (builtLines[index] === sourceLines[index]) continue
		return `line ${index + 1} reads ${JSON.stringify(builtLines[index] ?? null)} in dist/index.html and ${JSON.stringify(sourceLines[index] ?? null)} in src/index.html`
	}
	return ''
}

// The allowlist check alone would pass on a tree the build never wrote, so the walk has to see the page's main module before its verdict means anything.
// The walk here is what keeps the rule honest against a folder nobody built this run.
test('dist/ holds only the files the page is served from', () => {
	const tree = builtTree()
	assert.ok(isFile(join(tree.distDirectory, 'src', 'main.js')), `dist/src/main.js is missing, so the built tree does not carry the module the page loads; ${BUILD_REMINDER}`)

	const offenders = servedTreeProblems(tree.entries)
	assert.deepEqual(offenders, [], `dist/ is the single folder a user serves, so everything in it is published to the world and served to every visitor, and a file an earlier build left there is served for as long as nobody empties the folder: ${offenders.join('; ')}`)
})

// The suffix rule admits any `.js` under dist/vendor/, so a build step that started writing a script of its own into the served copy would ship with the allowlist green: the served folder is reconciled against the vendored tree it is copied from, minus the metadata files the build prunes, by name and by content.
// The content half is what a name comparison cannot see: `dist/` is the published artifact, so one byte changed in a served vendor file after the build ships code no manifest accounts for, and every check of `vendor/` stays green while it does.
test('dist/vendor/ carries exactly the vendored files the build copies, byte for byte', async () => {
	const tree = builtTree()
	const served = servedVendorPaths(tree.entries)
	const metadata = await vendoredMetadataFiles()
	const sources = filesUnder(VENDOR_DIR).filter((path) => !metadata.includes(path))
	assert.ok(sources.length > 0, 'vendor/ holds no vendored file, so there is nothing to reconcile the served copy against; run "bun run setup" and then "bun run build"')

	const problems: string[] = []
	for (const path of served) {
		if (!sources.includes(path)) {
			problems.push(`dist/vendor/${path} is served to every visitor with no source at vendor/${path}, so a build step wrote a file the vendored tree does not account for`)
			continue
		}
		const servedHash = sha256File(join(tree.distDirectory, 'vendor', path))
		const sourceHash = sha256File(join(VENDOR_DIR, path))
		if (servedHash !== sourceHash) {
			problems.push(`dist/vendor/${path} holds ${shortHash(servedHash)}, but vendor/${path} holds ${shortHash(sourceHash)}, so the bytes published to every visitor are not the vendored file the build copied and no manifest records them`)
		}
	}
	for (const path of sources) {
		if (served.includes(path)) continue
		problems.push(`vendor/${path} is vendored code the build copies into the served folder, and dist/vendor/${path} is missing, so the page asks for a file the build did not write`)
	}

	assert.deepEqual(problems.sort(), [], `dist/vendor/ is the third-party code the page loads, so it holds the vendored tree as it stands, minus the metadata files the build prunes: ${problems.join('; ')}`)
})

// Location and suffix are not enough: any `.js` under dist/src/ passes the suffix rule, so the emitted set is reconciled against the sources a build compiles.
// A module the build did not write is a file somebody else put there, and a module it failed to write is a page that 404s.
test('dist/src/ carries exactly the modules src/ compiles to', () => {
	const emitted = emittedModulePaths(builtTree().entries)
	const compiled = compiledModulePaths()
	assert.ok(compiled.length > 0, `src/ holds no TypeScript module, so this check has nothing to reconcile the served tree against`)

	const problems: string[] = []
	for (const modulePath of emitted) {
		if (compiled.includes(modulePath)) continue
		const isCompiledTest = modulePath.endsWith('.test.js')
		problems.push(isCompiledTest ? `dist/src/${modulePath} is a compiled test: nobody who serves the page runs one, and the build emits none` : `dist/src/${modulePath} has no source at src/${modulePath.replace(/\.js$/, '.ts')}, so the build did not write it and nothing in src/ produces it`)
	}
	for (const modulePath of compiled) {
		if (emitted.includes(modulePath)) continue
		problems.push(`src/${modulePath.replace(/\.js$/, '.ts')} compiles to dist/src/${modulePath}, and the served tree does not carry it`)
	}

	assert.deepEqual(problems.sort(), [], `dist/src/ is what the page imports, so it holds one compiled module per source file and nothing else: ${problems.join('; ')}`)
})

// The suffix rule admits any map and the module reconciliation above walks only `.js`, so a map left behind by a renamed module would pass both: a map is served beside the module it describes, and that module is what a file under `src/` compiles to.
test('dist/src/ carries a source map only beside a module src/ compiles to', () => {
	const entries = builtTree().entries
	const maps = emittedSourceMapPaths(entries)
	assert.ok(maps.length > 0, `dist/src/ holds no source map, so there is none to reconcile against the modules; ${BUILD_REMINDER}`)
	const modules = emittedModulePaths(entries)
	const compiled = compiledModulePaths()

	const problems: string[] = []
	for (const mapPath of maps) {
		const modulePath = mapPath.slice(0, -'.map'.length)
		if (!modules.includes(modulePath)) problems.push(`dist/src/${mapPath} has no dist/src/${modulePath} beside it, so nothing loads it and a map an earlier module left behind ships as a file the page never asks for`)
		if (!compiled.includes(modulePath)) problems.push(`dist/src/${mapPath} has no source at src/${modulePath.replace(/\.js$/, '.ts')}, so the build did not write it`)
	}

	assert.deepEqual(problems.sort(), [], `each map is the only copy of a served module's TypeScript, so a map with no module beside it or no source behind it describes a file the build did not produce: ${problems.join('; ')}`)
})

test('every emitted module carries a map whose embedded source is the source src/ holds now', () => {
	const tree = builtTree()
	const emitted = emittedModulePaths(tree.entries)
	assert.ok(emitted.length > 0, `dist/src/ holds no compiled module, so there is no source map to check; ${BUILD_REMINDER}`)

	const problems = emitted.flatMap((modulePath) => sourceMapProblems(tree.distDirectory, modulePath))
	assert.deepEqual(problems.sort(), [], `the served tree carries no .ts file, so each module's map is the only copy of the TypeScript a reader would debug from, and its embedded copy is the only thing tying the served module to the source it came from: ${problems.join('; ')}`)
})

// The stylesheet is a straight copy of `src/styles.css`, so the reference check below reads the served copy rather than the file it came from: a served stylesheet the source does not hold is a page styled by nobody's source, and no reference in it has to be wrong for that to be the published page.
test('the served stylesheet is exactly the stylesheet src/styles.css holds, byte for byte', () => {
	const servedPath = requireBuiltDist(import.meta.url, 'styles.css')
	const sourcePath = join(SRC_DIR, 'styles.css')
	assert.ok(isFile(sourcePath), `src/styles.css is missing, so there is no stylesheet for the build to copy`)

	const served = readFileSync(servedPath)
	const source = readFileSync(sourcePath)
	const problems = served.equals(source) ? [] : [`dist/styles.css is not the bytes src/styles.css holds (${served.length} bytes served, ${source.length} bytes in src/), and the build copies that file rather than generating one`]
	assert.deepEqual(problems, [], `dist/ is the folder a user serves, so its stylesheet is the stylesheet in src/: ${problems.join('; ')}`)
})

// The page is the one served file nothing else ties to its source: a module is tied to its `.ts` through its map's `sourcesContent`, the stylesheet by its bytes, and the two folders as sets, while the page is only checked for its own consistency.
// A `dist/` built before an edit to `src/index.html` — a changed title, a new `<meta>`, a different module `src` that still resolves — therefore passes every other check, the browser suite included, because that suite serves the same stale page.
// The import map is the build's one edit to the page, so removing it leaves exactly the source page with the placeholder it replaced.
test('dist/index.html is src/index.html with the import map injected at its placeholder', () => {
	const builtPage = readFileSync(requireBuiltDist(import.meta.url, 'index.html'), 'utf8')
	const sourcePagePath = join(SRC_DIR, 'index.html')
	assert.ok(isFile(sourcePagePath), 'src/index.html is missing, so there is no page for the build to inject the import map into')
	const sourcePage = readFileSync(sourcePagePath, 'utf8')
	assert.ok(sourcePage.includes(IMPORT_MAP_PLACEHOLDER), `src/index.html carries no ${IMPORT_MAP_PLACEHOLDER} placeholder, so the build has nowhere to inject the page's import map`)

	const difference = firstDifference(withoutInlineImportMap(builtPage), sourcePage.replace(IMPORT_MAP_PLACEHOLDER, ''))
	assert.equal(difference, '', `dist/index.html is not src/index.html with the import map injected at its placeholder (${difference}), so the served page is a page the source no longer describes and every visitor gets the older page; ${BUILD_REMINDER}`)
})

// Every local address the page makes, not just the two the page is built from: a reference the page gains without the build gaining a file is a 404 the moment the page is served, and this is the only check that sees it.
// The page is read by the parser the reference rule itself uses, so the two module-script and stylesheet counts below cannot come from a different reading of the same bytes: a parser that found no reference at all would leave every assertion after the counts passing.
test('every reference the page makes resolves to a file inside dist/', () => {
	const pagePath = requireBuiltDist(import.meta.url, 'index.html')
	const page = readFileSync(pagePath, 'utf8')
	const tags = htmlTags(page)

	const moduleScripts = tags.filter((tag) => tag.name === 'script' && attributeValue(tag, 'type') === MODULE_SCRIPT_TYPE)
	const stylesheets = tags.filter((tag) => tag.name === 'link' && attributeValue(tag, 'rel') === STYLESHEET_REL)
	assert.equal(moduleScripts.length, 1, `the built page carries ${moduleScripts.length} module scripts, and this check compares what it finds: read as it is, the page asks for none of them or for several, and every assertion below would pass while the real reference went unchecked`)
	assert.equal(stylesheets.length, 1, `the built page carries ${stylesheets.length} stylesheet links, and this check compares what it finds: read as it is, the page asks for none of them or for several, and every assertion below would pass while the real reference went unchecked`)
	assert.ok(moduleScripts.some((tag) => attributeValue(tag, 'src') !== null), 'the page carries a module script with no src, so it loads no module of its own')
	assert.ok(stylesheets.some((tag) => attributeValue(tag, 'href') !== null), 'the page carries a stylesheet link with no href, so it loads no stylesheet of its own')

	const problems = pageProblems(page, servedPathExists)
	assert.deepEqual(problems, [], `the folder the page is served from is the whole world it can read under 'self' in its policy, so a reference that leaves it or names a file the build did not put there is a page that loads part of itself, and every visitor sees that failure: ${problems.join('; ')}`)
})

// The stylesheet loads its own files, and the page's policy admits nothing but 'self' for them: a `url(...)` or `@import` the build put no file behind is a resource every visitor's browser asks for and does not get, and no attribute on the page names it.
test('every reference the served stylesheet makes resolves to a file inside dist/', () => {
	const stylesheetPath = requireBuiltDist(import.meta.url, 'styles.css')
	const problems = stylesheetProblems(readFileSync(stylesheetPath, 'utf8'), servedPathExists)
	assert.deepEqual(problems, [], `the folder the page is served from is the whole world it can read under 'self' in its policy, so a reference the stylesheet makes to a file the build did not put there is a page that loads part of itself: ${problems.join('; ')}`)
})
