import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { VENDOR_METADATA_FILES, verifyImportMap, verifyServedVendorTree, verifyVendoredTree } from './vendor.mjs'
import { IMPORT_MAP_PLACEHOLDER, pageProblems, servedTreeEntries, servedTreeProblems, stylesheetProblems } from './served-tree.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DIST_DIR = join(ROOT, 'dist')
const VENDOR_DIR = join(ROOT, 'vendor')
const SRC_DIR = join(ROOT, 'src')
const IMPORT_MAP_FILE = join(VENDOR_DIR, 'importmap.json')

class BuildFailure extends Error {
	constructor(message, problems = []) {
		super(message)
		this.problems = problems
	}
}

function fail(message) {
	throw new BuildFailure(message)
}

function readJson(path) {
	return JSON.parse(readFileSync(path, 'utf8'))
}

function isRecord(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFile(path) {
	return existsSync(path) && statSync(path).isFile()
}

// The scans judge the page and the stylesheet this build wrote, so the check passed to them reads `DIST_DIR` rather than anything the scans open themselves.
const servedPathExists = (servedPath) => isFile(join(DIST_DIR, servedPath))

// Every target is checked here rather than where it is used: a target that is not a string reaches `path.join` as a TypeError that names no key, which reads as a build bug instead of the malformed import map it is.
function readImportMap() {
	const parsed = readJson(IMPORT_MAP_FILE)
	if (!isRecord(parsed) || !isRecord(parsed.imports)) {
		fail('vendor/importmap.json has no "imports" object; run "bun run setup" first')
	}
	for (const [specifier, target] of Object.entries(parsed.imports)) {
		if (typeof target !== 'string') fail(`vendor/importmap.json maps "${specifier}" to ${JSON.stringify(target)} rather than to a target string; run "bun run setup" to regenerate it`)
	}
	return parsed.imports
}

// The vendored tree outlives a package.json bump unless something compares it with node_modules: a copy that differs from the installed package is the page running old code under a manifest that names the new version.
function checkVendoredTree() {
	const { problems, packages, files } = verifyVendoredTree(ROOT)
	if (problems.length > 0) {
		throw new BuildFailure('the vendored code does not match package.json or node_modules, so this build would ship code the manifest does not name; run "bun run setup" to vendor the pinned versions, then build again', problems)
	}
	console.log(`build: vendored tree matches package.json and node_modules (${files} files from ${packages} packages)`)
}

// `<` is escaped so no import map entry can close the script element it is injected into.
function importMapText(imports) {
	return `\n${JSON.stringify({ imports }, null, 2).replaceAll('<', '\\u003c')}\n`
}

function importMapTag(text) {
	return `<script type="importmap">${text}</script>`
}

function compile(projectFile) {
	const tsc = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--project', projectFile], { cwd: ROOT, stdio: 'inherit' })
	if (tsc.status !== 0) fail(`tsc --project ${projectFile} exited with code ${tsc.status}; the build deleted dist/ before it compiled, so this failure leaves no served tree at all — correct the compiler errors above, then run "bun run build" again`)
}

function writeServedTree() {
	compile('tsconfig.build.json')

	const imports = readImportMap()
	const html = readFileSync(join(SRC_DIR, 'index.html'), 'utf8')
	if (!html.includes(IMPORT_MAP_PLACEHOLDER)) fail(`src/index.html is missing the ${IMPORT_MAP_PLACEHOLDER} placeholder, so the page this build writes would carry no import map and every bare specifier it imports would resolve to nothing in the browser; this build removed dist/ when it failed, so nothing is served until a build succeeds — restore the placeholder in src/index.html, then run "bun run build" again`)
	const builtPage = html.replace(IMPORT_MAP_PLACEHOLDER, importMapTag(importMapText(imports)))
	writeFileSync(join(DIST_DIR, 'index.html'), builtPage)

	cpSync(join(SRC_DIR, 'styles.css'), join(DIST_DIR, 'styles.css'))
	mkdirSync(join(DIST_DIR, 'vendor'), { recursive: true })
	cpSync(VENDOR_DIR, join(DIST_DIR, 'vendor'), { recursive: true })
	// The page never loads these, so they are not served, and the list of names is the vendorer's, so a third metadata file the vendoring step starts writing cannot be published by a copy of the list nobody updated here.
	for (const name of VENDOR_METADATA_FILES) rmSync(join(DIST_DIR, 'vendor', name), { force: true })

	const servedVendored = verifyServedVendorTree(ROOT, join(DIST_DIR, 'vendor'))
	if (servedVendored.problems.length > 0) {
		throw new BuildFailure('the served copy of the vendored tree does not match vendor/packages.json, so this build would publish code the manifest does not record — run "bun run setup" to re-vendor the pinned tree, then "bun run build" again', servedVendored.problems)
	}
	console.log(`build: served vendor copy matches vendor/packages.json (${servedVendored.files} files)`)

	// The import map is checked against the served copy the page resolves it in, so a target the build failed to copy fails here rather than resolving to nothing in the browser.
	const mapProblems = verifyImportMap(new Map(Object.entries(imports)), [DIST_DIR], DIST_DIR)
	if (mapProblems.length > 0) throw new BuildFailure('import map does not cover the built output, so a specifier the page imports would resolve to nothing in the browser and the page would never run; this build removed dist/ when it failed, so nothing is served until a build succeeds — run "bun run setup" to regenerate the map and the vendored tree, then "bun run build" again', mapProblems)

	const referenceProblems = [...pageProblems(builtPage, servedPathExists), ...stylesheetProblems(readFileSync(join(DIST_DIR, 'styles.css'), 'utf8'), servedPathExists)]
	if (referenceProblems.length > 0) throw new BuildFailure('the built page references files the dist/ tree does not carry, so every visitor loads a page that 404s on part of itself; this build removed dist/ when it failed, so nothing is served until a build succeeds — fix the address printed below, or the step that should have written the file it names, then run "bun run build" again', referenceProblems)

	// The build applies the same served-tree rule to the tree it writes, so the publish path never produces what the walk in `test/unit/build-output.test.ts` rejects (docs/DESIGN.md, "Build and packaging").
	const treeProblems = servedTreeProblems(servedTreeEntries(DIST_DIR))
	if (treeProblems.length > 0) throw new BuildFailure('the built dist/ holds files the page is never served from, so they would be published in the folder every visitor is served; this build removed dist/ when it failed, so nothing is served until a build succeeds — fix the step that writes them, then run "bun run build" again', treeProblems)

	return Object.keys(imports).length
}

function main() {
	// A build that stops before the wipe must leave the dist/ an earlier build wrote as it was.
	let writingServedTree = false
	try {
		checkVendoredTree()

		rmSync(DIST_DIR, { recursive: true, force: true })
		writingServedTree = true

		const specifierCount = writeServedTree()
		console.log(`build: dist/ ready (${specifierCount} import map specifiers)`)
	} catch (error) {
		if (writingServedTree) rmSync(DIST_DIR, { recursive: true, force: true })
		if (!(error instanceof BuildFailure)) throw error
		console.error(`build: ${error.message}`)
		for (const problem of error.problems) console.error(`  ${problem}`)
		process.exit(1)
	}
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main()
}
