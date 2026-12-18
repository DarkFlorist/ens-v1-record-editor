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
// The two forms of a `sources` entry that name a machine rather than a path beside the map.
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

function sha256File(path: string): string {
	return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function shortHash(hash: string): string {
	return hash.slice(0, 12)
}

// A missing or empty folder has to fail as the missing build it is, and before any walk reaches it.
function builtTree(): BuiltTree {
	const distDirectory = requireBuiltDist(import.meta.url)
	return { distDirectory, entries: servedTreeEntries(distDirectory) }
}

// The files under `vendor/` that describe the tree rather than belong to it, taken from the vendorer that writes them.
async function vendoredMetadataFiles(): Promise<readonly string[]> {
	const module: unknown = await import(pathToFileURL(join(ROOT, 'scripts', 'vendor.mjs')).href)
	const names = isRecord(module) ? Reflect.get(module, 'VENDOR_METADATA_FILES') : null
	if (!Array.isArray(names) || !names.every((name): name is string => typeof name === 'string')) {
		throw new Error('scripts/vendor.mjs does not export VENDOR_METADATA_FILES as a list of file names')
	}
	return names
}

// A declaration file describes types and emits nothing the page can load, so it is not a compiled module path.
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

// Why a `sources` entry is not a path beside the map: the map ships with the page.
function sourcePathProblem(source: string): string | null {
	if (source.length === 0) return 'which is empty, so it names no file at all'
	if (isAbsolute(source) || WINDOWS_DRIVE.test(source)) return 'which is an absolute path naming a file on the machine that ran the build rather than one beside the map'
	if (source.startsWith('~')) return 'which is a home-directory path naming the build machine\'s own user directory'
	if (URL_SCHEME.test(source)) return 'which is a URL rather than a path inside the served tree'
	return null
}

// No `.ts` file is served, so the map beside a module is where that module's original TypeScript lives.
function sourceMapProblems(distDirectory: string, modulePath: string): readonly string[] {
	const servedPath = `dist/src/${modulePath}`
	const mapPath = `${join(distDirectory, 'src', modulePath)}.map`
	const mapName = `${modulePath.slice(modulePath.lastIndexOf('/') + 1)}.map`
	if (!isFile(mapPath)) return [`${servedPath} has no ${mapName} beside it`]

	const map = readSourceMap(mapPath)
	if (map === null) return [`${servedPath}.map carries no "sources" and "sourcesContent" arrays`]

	const problems: string[] = []
	if (map.sources.length === 0) problems.push(`${servedPath}.map names no source`)
	if (map.sourcesContent.length !== map.sources.length) problems.push(`${servedPath}.map carries ${map.sourcesContent.length} sourcesContent entries for ${map.sources.length} sources`)
	for (let index = 0; index < map.sources.length; index += 1) {
		const source = map.sources[index]
		if (typeof source !== 'string') {
			problems.push(`${servedPath}.map lists a source that is not a string`)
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
			problems.push(`${servedPath}.map embeds sourcesContent for "${source}" that is not the text ${relative(ROOT, resolvedPath)} holds now; ${BUILD_REMINDER}`)
		}
	}
	return problems
}

// The first line two pages disagree on, with the text on each side: a whole-page diff would bury the one edit the failure is about.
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
test('dist/ holds only the files the page is served from', () => {
	const tree = builtTree()
	assert.ok(isFile(join(tree.distDirectory, 'src', 'main.js')), `dist/src/main.js is missing, so the built tree does not carry the module the page loads; ${BUILD_REMINDER}`)

	const offenders = servedTreeProblems(tree.entries)
	assert.deepEqual(offenders, [], `dist/ is the one folder a user serves, so everything in it is published to every visitor: ${offenders.join('; ')}`)
})

// The suffix rule admits any `.js` under dist/vendor/, so the served folder is reconciled against the vendored tree it is copied from.
test('dist/vendor/ carries exactly the vendored files the build copies, byte for byte', async () => {
	const tree = builtTree()
	const served = servedVendorPaths(tree.entries)
	const metadata = await vendoredMetadataFiles()
	const sources = filesUnder(VENDOR_DIR).filter((path) => !metadata.includes(path))
	assert.ok(sources.length > 0, `vendor/ holds no vendored file, so there is nothing to reconcile the served copy against; ${BUILD_REMINDER}`)

	const problems: string[] = []
	for (const path of served) {
		if (!sources.includes(path)) {
			problems.push(`dist/vendor/${path} is served to every visitor with no source at vendor/${path}`)
			continue
		}
		const servedHash = sha256File(join(tree.distDirectory, 'vendor', path))
		const sourceHash = sha256File(join(VENDOR_DIR, path))
		if (servedHash !== sourceHash) {
			problems.push(`dist/vendor/${path} holds ${shortHash(servedHash)}, but vendor/${path} holds ${shortHash(sourceHash)}`)
		}
	}
	for (const path of sources) {
		if (served.includes(path)) continue
		problems.push(`vendor/${path} is vendored code the build copies into the served folder, and dist/vendor/${path} is missing`)
	}

	assert.deepEqual(problems.sort(), [], `dist/vendor/ holds the vendored tree as it stands, minus the metadata files the build prunes: ${problems.join('; ')}`)
})

// Location and suffix are not enough: any `.js` under dist/src/ passes the suffix rule.
test('dist/src/ carries exactly the modules src/ compiles to', () => {
	const emitted = emittedModulePaths(builtTree().entries)
	const compiled = compiledModulePaths()
	assert.ok(compiled.length > 0, 'src/ holds no TypeScript module, so this check has nothing to reconcile the served tree against')

	const problems: string[] = []
	for (const modulePath of emitted) {
		if (compiled.includes(modulePath)) continue
		const isCompiledTest = modulePath.endsWith('.test.js')
		problems.push(isCompiledTest ? `dist/src/${modulePath} is a compiled test, and the build emits none` : `dist/src/${modulePath} has no source at src/${modulePath.replace(/\.js$/, '.ts')}`)
	}
	for (const modulePath of compiled) {
		if (emitted.includes(modulePath)) continue
		problems.push(`src/${modulePath.replace(/\.js$/, '.ts')} compiles to dist/src/${modulePath}, and the served tree does not carry it`)
	}

	assert.deepEqual(problems.sort(), [], `dist/src/ holds one compiled module per source file and nothing else: ${problems.join('; ')}`)
})

// The suffix rule admits any map and the module reconciliation above walks only `.js`, so a map left behind by a renamed module would pass both.
test('dist/src/ carries a source map only beside a module src/ compiles to', () => {
	const entries = builtTree().entries
	const maps = emittedSourceMapPaths(entries)
	assert.ok(maps.length > 0, `dist/src/ holds no source map, so there is none to reconcile against the modules; ${BUILD_REMINDER}`)
	const modules = emittedModulePaths(entries)
	const compiled = compiledModulePaths()

	const problems: string[] = []
	for (const mapPath of maps) {
		const modulePath = mapPath.slice(0, -'.map'.length)
		if (!modules.includes(modulePath)) problems.push(`dist/src/${mapPath} has no dist/src/${modulePath} beside it`)
		if (!compiled.includes(modulePath)) problems.push(`dist/src/${mapPath} has no source at src/${modulePath.replace(/\.js$/, '.ts')}`)
	}

	assert.deepEqual(problems.sort(), [], `a map with no module beside it or no source behind it describes a file the build did not produce: ${problems.join('; ')}`)
})

test('every emitted module carries a map whose embedded source is the source src/ holds now', () => {
	const tree = builtTree()
	const emitted = emittedModulePaths(tree.entries)
	assert.ok(emitted.length > 0, `dist/src/ holds no compiled module, so there is no source map to check; ${BUILD_REMINDER}`)

	const problems = emitted.flatMap((modulePath) => sourceMapProblems(tree.distDirectory, modulePath))
	assert.deepEqual(problems.sort(), [], `each module's map is the only copy of the TypeScript a reader would debug from: ${problems.join('; ')}`)
})

// The stylesheet is a straight copy of `src/styles.css`, and the reference check below reads the served copy.
test('the served stylesheet is exactly the stylesheet src/styles.css holds, byte for byte', () => {
	const servedPath = requireBuiltDist(import.meta.url, 'styles.css')
	const sourcePath = join(SRC_DIR, 'styles.css')
	assert.ok(isFile(sourcePath), 'src/styles.css is missing, so there is no stylesheet for the build to copy')

	const served = readFileSync(servedPath)
	const source = readFileSync(sourcePath)
	const problems = served.equals(source) ? [] : [`dist/styles.css is not the bytes src/styles.css holds (${served.length} bytes served, ${source.length} bytes in src/)`]
	assert.deepEqual(problems, [], `the build copies that file rather than generating one: ${problems.join('; ')}`)
})

// The page is the one served file nothing else ties to its source.
test('dist/index.html is src/index.html with the import map injected at its placeholder', () => {
	const builtPage = readFileSync(requireBuiltDist(import.meta.url, 'index.html'), 'utf8')
	const sourcePagePath = join(SRC_DIR, 'index.html')
	assert.ok(isFile(sourcePagePath), 'src/index.html is missing, so there is no page for the build to inject the import map into')
	const sourcePage = readFileSync(sourcePagePath, 'utf8')
	assert.ok(sourcePage.includes(IMPORT_MAP_PLACEHOLDER), `src/index.html carries no ${IMPORT_MAP_PLACEHOLDER} placeholder, so the build has nowhere to inject the page's import map`)

	const difference = firstDifference(withoutInlineImportMap(builtPage), sourcePage.replace(IMPORT_MAP_PLACEHOLDER, ''))
	assert.equal(difference, '', `dist/index.html is not src/index.html with the import map injected at its placeholder (${difference}); ${BUILD_REMINDER}`)
})

// Every local address the page makes, read by the parser the reference rule itself uses.
test('every reference the page makes resolves to a file inside dist/', () => {
	const pagePath = requireBuiltDist(import.meta.url, 'index.html')
	const page = readFileSync(pagePath, 'utf8')
	const tags = htmlTags(page)

	const moduleScripts = tags.filter((tag) => tag.name === 'script' && attributeValue(tag, 'type') === MODULE_SCRIPT_TYPE)
	const stylesheets = tags.filter((tag) => tag.name === 'link' && attributeValue(tag, 'rel') === STYLESHEET_REL)
	assert.equal(moduleScripts.length, 1, `the built page carries ${moduleScripts.length} module scripts, and this check reads one`)
	assert.equal(stylesheets.length, 1, `the built page carries ${stylesheets.length} stylesheet links, and this check reads one`)
	assert.ok(moduleScripts.some((tag) => attributeValue(tag, 'src') !== null), 'the page carries a module script with no src, so it loads no module of its own')
	assert.ok(stylesheets.some((tag) => attributeValue(tag, 'href') !== null), 'the page carries a stylesheet link with no href, so it loads no stylesheet of its own')

	const problems = pageProblems(page, servedPathExists)
	assert.deepEqual(problems, [], `the folder the page is served from is the whole world it can read under 'self' in its policy: ${problems.join('; ')}`)
})

// The stylesheet loads its own files, and the page's policy admits nothing but 'self' for them.
test('every reference the served stylesheet makes resolves to a file inside dist/', () => {
	const stylesheetPath = requireBuiltDist(import.meta.url, 'styles.css')
	const problems = stylesheetProblems(readFileSync(stylesheetPath, 'utf8'), servedPathExists)
	assert.deepEqual(problems, [], `a url(...) or @import the build put no file behind is a resource every visitor's browser asks for and does not get: ${problems.join('; ')}`)
})
