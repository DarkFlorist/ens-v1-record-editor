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
		fail('vendor/importmap.json has no "imports" object; run "bun run setup"')
	}
	for (const [specifier, target] of Object.entries(parsed.imports)) {
		if (typeof target !== 'string') fail(`vendor/importmap.json maps "${specifier}" to ${JSON.stringify(target)}, not a target string; run "bun run setup"`)
	}
	return parsed.imports
}

// The vendored tree outlives a package.json bump unless something compares it with node_modules: a copy that differs from the installed package is the page running old code under a manifest that names the new version.
function checkVendoredTree() {
	const { problems, packages, files } = verifyVendoredTree(ROOT)
	if (problems.length > 0) {
		throw new BuildFailure('the vendored code does not match package.json or node_modules; run "bun run setup", then build again', problems)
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
	if (tsc.status !== 0) fail(`tsc --project ${projectFile} exited with code ${tsc.status}; correct the compiler errors above, then build again`)
}

function writeServedTree() {
	compile('tsconfig.build.json')

	const imports = readImportMap()
	const html = readFileSync(join(SRC_DIR, 'index.html'), 'utf8')
	if (!html.includes(IMPORT_MAP_PLACEHOLDER)) fail(`src/index.html has no ${IMPORT_MAP_PLACEHOLDER} placeholder, so the built page would carry no import map`)
	const builtPage = html.replace(IMPORT_MAP_PLACEHOLDER, importMapTag(importMapText(imports)))
	writeFileSync(join(DIST_DIR, 'index.html'), builtPage)

	cpSync(join(SRC_DIR, 'styles.css'), join(DIST_DIR, 'styles.css'))
	mkdirSync(join(DIST_DIR, 'vendor'), { recursive: true })
	cpSync(VENDOR_DIR, join(DIST_DIR, 'vendor'), { recursive: true })
	// The page never loads these, so they are not served, and the list of names is the vendorer's, so a third metadata file the vendoring step starts writing cannot be published by a copy of the list nobody updated here.
	for (const name of VENDOR_METADATA_FILES) rmSync(join(DIST_DIR, 'vendor', name), { force: true })

	const servedVendored = verifyServedVendorTree(ROOT, join(DIST_DIR, 'vendor'))
	if (servedVendored.problems.length > 0) {
		throw new BuildFailure('the served vendor copy does not match vendor/packages.json; run "bun run setup", then build again', servedVendored.problems)
	}
	console.log(`build: served vendor copy matches vendor/packages.json (${servedVendored.files} files)`)

	// The import map is checked against the served copy the page resolves it in, so a target the build failed to copy fails here rather than resolving to nothing in the browser.
	const mapProblems = verifyImportMap(new Map(Object.entries(imports)), [DIST_DIR], DIST_DIR)
	if (mapProblems.length > 0) throw new BuildFailure('the import map does not cover dist/; run "bun run setup", then build again', mapProblems)

	const referenceProblems = [...pageProblems(builtPage, servedPathExists), ...stylesheetProblems(readFileSync(join(DIST_DIR, 'styles.css'), 'utf8'), servedPathExists)]
	if (referenceProblems.length > 0) throw new BuildFailure('the built page references files dist/ does not carry', referenceProblems)

	// The build applies the same served-tree rule to the tree it writes, so the publish path never produces what the walk in `test/unit/build-output.test.ts` rejects.
	const treeProblems = servedTreeProblems(servedTreeEntries(DIST_DIR))
	if (treeProblems.length > 0) throw new BuildFailure('dist/ holds files the page is never served from', treeProblems)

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
		if (writingServedTree) console.error('build: dist/ is empty until a build succeeds')
		process.exit(1)
	}
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main()
}
