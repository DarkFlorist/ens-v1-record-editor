import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './repo-root.js'

// The vendored tree is the code the page actually loads, so `scripts/vendor.mjs` checks it against `package.json` and `node_modules` before every build, and each way it can disagree is a separate check that has to keep catching its own kind of tampering.
// Those routes are exercised here on a throwaway tree built under the system temp directory: nothing reads or writes the repository's own `vendor/` or `node_modules`, so a case cannot be confused by a real dependency, and the fixture is removed when its test ends.
// The script is plain JavaScript tooling rather than part of the app's TypeScript program, so it is loaded through its file URL in the repository root rather than an import a caller could follow, and the one export the cases use is narrowed rather than assumed.

const ROOT = repoRoot(import.meta.url)
const VENDOR_SCRIPT_URL = pathToFileURL(join(ROOT, 'scripts', 'vendor.mjs')).href

const PACKAGE_NAME = 'alpha'
const PACKAGE_VERSION = '1.0.0'
const VENDORED_FILE = 'index.js'
const VENDORED_BODY = 'export const answer = 1\n'

type Verdict = readonly string[]

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function verifyVendoredTree(root: string): Promise<Verdict> {
	const module: unknown = await import(VENDOR_SCRIPT_URL)
	const check = isRecord(module) ? Reflect.get(module, 'verifyVendoredTree') : null
	if (typeof check !== 'function') throw new Error('scripts/vendor.mjs does not export verifyVendoredTree')
	const verdict: unknown = check(root)
	if (!isRecord(verdict)) throw new Error('verifyVendoredTree did not answer with a verdict')
	const problems = verdict['problems']
	if (!Array.isArray(problems) || !problems.every((problem): problem is string => typeof problem === 'string')) {
		throw new Error('verifyVendoredTree did not answer with the problems it found')
	}
	return problems
}

// The map's targets are resolved against the root the caller names rather than the repository the script lives in, which is what lets the build check them against the served tree it just wrote.
async function verifyMapTargets(importMap: ReadonlyMap<string, string>, targetRoot: string): Promise<Verdict> {
	const module: unknown = await import(VENDOR_SCRIPT_URL)
	const check = isRecord(module) ? Reflect.get(module, 'verifyImportMap') : null
	if (typeof check !== 'function') throw new Error('scripts/vendor.mjs does not export verifyImportMap')
	const verdict: unknown = check(importMap, [], targetRoot)
	if (!Array.isArray(verdict) || !verdict.every((problem): problem is string => typeof problem === 'string')) {
		throw new Error('verifyImportMap did not answer with the problems it found')
	}
	return verdict
}

// The served copy is checked against the same manifest `verifyVendoredTree` checks `vendor/` against, because `dist/vendor/` is the tree a deployer publishes: the build writes it after the vendored tree was verified, so the copy is what has to be re-hashed.
async function verifyServedVendorTree(root: string, servedDir: string): Promise<Verdict> {
	const module: unknown = await import(VENDOR_SCRIPT_URL)
	const check = isRecord(module) ? Reflect.get(module, 'verifyServedVendorTree') : null
	if (typeof check !== 'function') throw new Error('scripts/vendor.mjs does not export verifyServedVendorTree')
	const verdict: unknown = check(root, servedDir)
	if (!isRecord(verdict)) throw new Error('verifyServedVendorTree did not answer with a verdict')
	const problems = verdict['problems']
	if (!Array.isArray(problems) || !problems.every((problem): problem is string => typeof problem === 'string')) {
		throw new Error('verifyServedVendorTree did not answer with the problems it found')
	}
	return problems
}

function sha256(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex')
}

function write(root: string, relativePath: string, body: string): void {
	const path = join(root, relativePath)
	mkdirSync(dirname(path), { recursive: true })
	writeFileSync(path, body)
}

function writeJson(root: string, relativePath: string, value: unknown): void {
	write(root, relativePath, `${JSON.stringify(value, null, 2)}\n`)
}

// The manifest the vendoring step writes: per served file, the path inside its package the bytes came from and the sha256 of those bytes, and a served file whose name its package shares records the same path on both sides.
function manifestEntry(version: string, files: Readonly<Record<string, { readonly source: string; readonly sha256: string }>>): unknown {
	return { packages: { [PACKAGE_NAME]: { version, files } } }
}

function recorded(sha256: string, source = VENDORED_FILE): { readonly source: string; readonly sha256: string } {
	return { source, sha256 }
}

// A tree that agrees with itself in every way the verification checks: one declared dependency, its installed copy, the vendored copy, and a manifest recording the version and the hash of the file that was copied.
function createFixture(context: TestContext): string {
	const root = mkdtempSync(join(tmpdir(), 'vendored-tree-'))
	context.after(() => rmSync(root, { recursive: true, force: true }))
	writeJson(root, 'package.json', { dependencies: { [PACKAGE_NAME]: PACKAGE_VERSION } })
	writeJson(root, `node_modules/${PACKAGE_NAME}/package.json`, { name: PACKAGE_NAME, version: PACKAGE_VERSION })
	write(root, `node_modules/${PACKAGE_NAME}/${VENDORED_FILE}`, VENDORED_BODY)
	write(root, `vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, VENDORED_BODY)
	writeJson(root, 'vendor/packages.json', manifestEntry(PACKAGE_VERSION, { [VENDORED_FILE]: recorded(sha256(VENDORED_BODY)) }))
	return root
}

// The served copy the build writes: `dist/vendor/` holds the vendored tree with the metadata files pruned, so it is the vendored files and no manifest of its own.
function serveVendoredCopy(root: string, body = VENDORED_BODY): string {
	write(root, `dist/vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, body)
	return join(root, 'dist', 'vendor')
}

function reported(problems: Verdict): string {
	return problems.join('\n')
}

test('a vendored tree that matches package.json and node_modules passes', async (context) => {
	assert.deepEqual(await verifyVendoredTree(createFixture(context)), [])
})

// One edited byte is the tampering a stale copy of a vendored module looks like: the hash the manifest recorded no longer matches the file, and the file no longer matches the installed package it came from.
test('a vendored file whose bytes were edited is reported', async (context) => {
	const root = createFixture(context)
	write(root, `vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, 'export const answer = 2\n')

	const problems = await verifyVendoredTree(root)
	assert.match(reported(problems), /vendor\/alpha\/index\.js holds [0-9a-f]{12}, but vendor\/packages\.json records [0-9a-f]{12}/)
	assert.match(reported(problems), /vendor\/alpha\/index\.js holds [0-9a-f]{12}, but node_modules\/alpha\/index\.js holds [0-9a-f]{12}/)
})

// A package file the vendoring step renames is still compared with the bytes that package ships: the served name is `index.js`, because a `.mjs` answer is missing from many a host's MIME table, and the installed file it came from is the `index.mjs` the manifest records as its source.
test('a vendored file served under a renamed extension is compared with the package file it came from', async (context) => {
	const root = createFixture(context)
	rmSync(join(root, 'vendor', PACKAGE_NAME, VENDORED_FILE))
	rmSync(join(root, 'node_modules', PACKAGE_NAME, VENDORED_FILE))
	write(root, `node_modules/${PACKAGE_NAME}/index.mjs`, VENDORED_BODY)
	write(root, `vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, VENDORED_BODY)
	writeJson(root, 'vendor/packages.json', manifestEntry(PACKAGE_VERSION, { [VENDORED_FILE]: recorded(sha256(VENDORED_BODY), 'index.mjs') }))

	assert.deepEqual(await verifyVendoredTree(root), [])
})

// The source path is what ties a served file to its package, so one that names no installed file is reported rather than trusted: the copy cannot be traced to the code it claims to be.
test('a manifest source path with no installed file is reported', async (context) => {
	const root = createFixture(context)
	writeJson(root, 'vendor/packages.json', manifestEntry(PACKAGE_VERSION, { [VENDORED_FILE]: recorded(sha256(VENDORED_BODY), 'index.mjs') }))

	assert.match(reported(await verifyVendoredTree(root)), /vendor\/alpha\/index\.js has no counterpart at node_modules\/alpha\/index\.mjs, so it cannot be traced to an installed package/)
})

// A served file whose bytes were swapped for a second copy of another package file is the tampering the hash exists for, and a renamed file is compared by the bytes rather than by the name it is served under.
test('a renamed vendored file whose bytes disagree with its package file is reported', async (context) => {
	const root = createFixture(context)
	rmSync(join(root, 'node_modules', PACKAGE_NAME, VENDORED_FILE))
	write(root, `node_modules/${PACKAGE_NAME}/index.mjs`, VENDORED_BODY)
	write(root, `vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, 'export const answer = 2\n')
	writeJson(root, 'vendor/packages.json', manifestEntry(PACKAGE_VERSION, { [VENDORED_FILE]: recorded(sha256(VENDORED_BODY), 'index.mjs') }))

	const problems = await verifyVendoredTree(root)
	assert.match(reported(problems), /vendor\/alpha\/index\.js holds [0-9a-f]{12}, but vendor\/packages\.json records [0-9a-f]{12}/)
	assert.match(reported(problems), /vendor\/alpha\/index\.js holds [0-9a-f]{12}, but node_modules\/alpha\/index\.mjs holds [0-9a-f]{12}/)
})

// A manifest entry with no source path is a served file nothing can be compared against, which is the one thing the manifest exists to prevent.
test('a manifest entry with no source path is reported', async (context) => {
	const root = createFixture(context)
	writeJson(root, 'vendor/packages.json', { packages: { [PACKAGE_NAME]: { version: PACKAGE_VERSION, files: { [VENDORED_FILE]: { sha256: sha256(VENDORED_BODY) } } } } })

	assert.match(reported(await verifyVendoredTree(root)), /vendor\/packages\.json records no source path for "alpha\/index\.js"/)
})

// A file the manifest does not list is code the build would ship with nothing recording where it came from.
test('an extra file in the vendored tree is reported', async (context) => {
	const root = createFixture(context)
	write(root, `vendor/${PACKAGE_NAME}/extra.js`, 'export const extra = true\n')

	assert.match(reported(await verifyVendoredTree(root)), /vendor\/alpha\/extra\.js is in the vendored tree but not listed in vendor\/packages\.json/)
})

// A manifest entry with no file behind it is a promise about code that is not there, which would surface as a blank page rather than a build failure.
test('a manifest entry with no vendored file is reported', async (context) => {
	const root = createFixture(context)
	rmSync(join(root, 'vendor', PACKAGE_NAME, VENDORED_FILE))

	assert.match(reported(await verifyVendoredTree(root)), /vendor\/alpha\/index\.js is listed in vendor\/packages\.json but missing from the vendored tree/)
})

// Without the manifest there is nothing to check the tree against, so the verification reports it instead of treating every file as unrecorded.
test('a missing vendor/packages.json is reported', async (context) => {
	const root = createFixture(context)
	rmSync(join(root, 'vendor', 'packages.json'))

	assert.match(reported(await verifyVendoredTree(root)), /vendor\/packages\.json is missing or carries no "packages" object/)
})

// A dependency the app declares but never vendored is code the page would fail to import, so the package is reported even though no vendored file names it.
test('a declared package with no vendored entry is reported', async (context) => {
	const root = createFixture(context)
	writeJson(root, 'package.json', { dependencies: { [PACKAGE_NAME]: PACKAGE_VERSION, beta: PACKAGE_VERSION } })

	assert.match(reported(await verifyVendoredTree(root)), /package\.json declares "beta", but vendor\/packages\.json has no entry for it, so nothing records that its code was vendored/)
})

// A vendored copy from an older version than the installed one is exactly the stale tree this check exists for: the page would run code the manifest does not name.
test('a vendored version that disagrees with node_modules is reported', async (context) => {
	const root = createFixture(context)
	writeJson(root, `node_modules/${PACKAGE_NAME}/package.json`, { name: PACKAGE_NAME, version: '1.1.0' })

	assert.match(reported(await verifyVendoredTree(root)), /vendor\/ holds 1\.0\.0 of "alpha", but node_modules has 1\.1\.0/)
})

// A vendored version the pinned dependency no longer names is the same disagreement seen from package.json.
test('a vendored version that disagrees with the pinned dependency is reported', async (context) => {
	const root = createFixture(context)
	writeJson(root, 'package.json', { dependencies: { [PACKAGE_NAME]: '1.1.0' } })
	writeJson(root, `node_modules/${PACKAGE_NAME}/package.json`, { name: PACKAGE_NAME, version: '1.1.0' })

	assert.match(reported(await verifyVendoredTree(root)), /package\.json pins "alpha" at 1\.1\.0, but vendor\/ holds 1\.0\.0/)
})

// A target the tree it is verified against does not carry is a specifier that resolves to nothing in the browser, and the root is the half that decides it: the same map passes against a tree holding the file and fails against one that does not.
test('an import map target missing from the tree it is verified against is reported', async (context) => {
	const root = createFixture(context)
	const importMap = new Map([['alpha', `./vendor/${PACKAGE_NAME}/${VENDORED_FILE}`]])

	assert.deepEqual(await verifyMapTargets(importMap, root), [])

	const problems = await verifyMapTargets(importMap, join(root, 'served'))
	assert.equal(problems.length, 1)
	assert.match(reported(problems), /import map target missing for "alpha"/)
})

// A served copy that agrees with the manifest in every way is the tree a build publishes, so the check has to pass on it rather than report every file as unrecorded.
test('a served vendor copy that matches vendor/packages.json passes', async (context) => {
	const root = createFixture(context)
	assert.deepEqual(await verifyServedVendorTree(root, serveVendoredCopy(root)), [])
})

// One edited byte under `dist/vendor/` after the copy is exactly the tampering this check exists for: the published tree runs code the manifest does not record, and every check of `vendor/` stays green while it does.
test('a served vendor file whose bytes were edited is reported', async (context) => {
	const root = createFixture(context)
	const servedDir = serveVendoredCopy(root, 'export const answer = 2\n')

	assert.match(reported(await verifyServedVendorTree(root, servedDir)), /dist\/vendor\/alpha\/index\.js holds [0-9a-f]{12}, but vendor\/packages\.json records [0-9a-f]{12}/)
})

// A file written into the served copy that the manifest does not list is code the deployer publishes with nothing recording where it came from.
test('an extra file in the served vendor copy is reported', async (context) => {
	const root = createFixture(context)
	const servedDir = serveVendoredCopy(root)
	write(root, `dist/vendor/${PACKAGE_NAME}/extra.js`, 'export const extra = true\n')

	assert.match(reported(await verifyServedVendorTree(root, servedDir)), /dist\/vendor\/alpha\/extra\.js is in the served tree but not listed in vendor\/packages\.json/)
})

// A vendored file the copy did not carry is a page that 404s on the module it imports, and the manifest is what says the file belongs there.
test('a vendored file missing from the served copy is reported', async (context) => {
	const root = createFixture(context)
	const servedDir = serveVendoredCopy(root)
	rmSync(join(servedDir, PACKAGE_NAME, VENDORED_FILE))

	assert.match(reported(await verifyServedVendorTree(root, servedDir)), /dist\/vendor\/alpha\/index\.js is listed in vendor\/packages\.json but missing from the served tree/)
})
