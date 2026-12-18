import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './repo-root.js'

// The vendored tree is the code the page loads, so `scripts/vendor.mjs` checks it against `package.json` and `node_modules` before every build.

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

// The script is plain JavaScript tooling rather than part of the app's TypeScript program.
async function problemsFrom(name: string, args: readonly unknown[]): Promise<Verdict> {
	const module: unknown = await import(VENDOR_SCRIPT_URL)
	const check = isRecord(module) ? Reflect.get(module, name) : null
	if (typeof check !== 'function') throw new Error(`scripts/vendor.mjs does not export ${name}`)
	const verdict: unknown = check(...args)
	const problems = Array.isArray(verdict) ? verdict : isRecord(verdict) ? verdict['problems'] : null
	if (!Array.isArray(problems) || !problems.every((problem): problem is string => typeof problem === 'string')) {
		throw new Error(`${name} did not answer with the problems it found`)
	}
	return problems
}

function verifyVendoredTree(root: string): Promise<Verdict> {
	return problemsFrom('verifyVendoredTree', [root])
}

// The map's targets are resolved against the root the caller names rather than the repository the script lives in.
function verifyMapTargets(importMap: ReadonlyMap<string, string>, targetRoot: string): Promise<Verdict> {
	return problemsFrom('verifyImportMap', [importMap, [], targetRoot])
}

// The served copy is checked against the same manifest `verifyVendoredTree` checks `vendor/` against.
function verifyServedVendorTree(root: string, servedDir: string): Promise<Verdict> {
	return problemsFrom('verifyServedVendorTree', [root, servedDir])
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

// The manifest the vendoring step writes: per served file, the path inside its package the bytes came from and the sha256 of those bytes.
function manifestEntry(version: string, files: Readonly<Record<string, { readonly source: string; readonly sha256: string }>>): unknown {
	return { packages: { [PACKAGE_NAME]: { version, files } } }
}

function recorded(sha256: string, source = VENDORED_FILE): { readonly source: string; readonly sha256: string } {
	return { source, sha256 }
}

// A tree that agrees with itself in every way the verification checks.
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

// The served copy the build writes: `dist/vendor/` holds the vendored tree with the metadata files pruned.
function serveVendoredCopy(root: string, body = VENDORED_BODY): string {
	write(root, `dist/vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, body)
	return join(root, 'dist', 'vendor')
}

// A package file the vendoring step renames: the served name is `index.js`.
function renameSourceToMjs(root: string): void {
	rmSync(join(root, 'node_modules', PACKAGE_NAME, VENDORED_FILE))
	write(root, `node_modules/${PACKAGE_NAME}/index.mjs`, VENDORED_BODY)
	writeJson(root, 'vendor/packages.json', manifestEntry(PACKAGE_VERSION, { [VENDORED_FILE]: recorded(sha256(VENDORED_BODY), 'index.mjs') }))
}

function reported(problems: Verdict): string {
	return problems.join('\n')
}

test('a vendored tree that matches package.json and node_modules passes', async (context) => {
	assert.deepEqual(await verifyVendoredTree(createFixture(context)), [])
})

// One edited byte is the tampering a stale copy of a vendored module looks like.
test('a vendored file whose bytes were edited is reported', async (context) => {
	const root = createFixture(context)
	write(root, `vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, 'export const answer = 2\n')

	const problems = await verifyVendoredTree(root)
	assert.match(reported(problems), /vendor\/alpha\/index\.js holds [0-9a-f]{12}, but vendor\/packages\.json records [0-9a-f]{12}/)
	assert.match(reported(problems), /vendor\/alpha\/index\.js holds [0-9a-f]{12}, but node_modules\/alpha\/index\.js holds [0-9a-f]{12}/)
})

// A vendored file served under a renamed extension is still compared with the bytes that package ships.
test('a vendored file served under a renamed extension is compared with the package file it came from', async (context) => {
	const root = createFixture(context)
	rmSync(join(root, 'vendor', PACKAGE_NAME, VENDORED_FILE))
	rmSync(join(root, 'node_modules', PACKAGE_NAME, VENDORED_FILE))
	write(root, `node_modules/${PACKAGE_NAME}/index.mjs`, VENDORED_BODY)
	write(root, `vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, VENDORED_BODY)
	writeJson(root, 'vendor/packages.json', manifestEntry(PACKAGE_VERSION, { [VENDORED_FILE]: recorded(sha256(VENDORED_BODY), 'index.mjs') }))

	assert.deepEqual(await verifyVendoredTree(root), [])
})

// The source path is what ties a served file to its package, so one that names no installed file is reported rather than trusted.
test('a manifest source path with no installed file is reported', async (context) => {
	const root = createFixture(context)
	writeJson(root, 'vendor/packages.json', manifestEntry(PACKAGE_VERSION, { [VENDORED_FILE]: recorded(sha256(VENDORED_BODY), 'index.mjs') }))

	assert.match(reported(await verifyVendoredTree(root)), /vendor\/alpha\/index\.js has no counterpart at node_modules\/alpha\/index\.mjs/)
})

// A renamed file is compared by the bytes rather than by the name it is served under.
test('a renamed vendored file whose bytes disagree with its package file is reported', async (context) => {
	const root = createFixture(context)
	renameSourceToMjs(root)
	write(root, `vendor/${PACKAGE_NAME}/${VENDORED_FILE}`, 'export const answer = 2\n')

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

// A dependency the app declares but never vendored is code the page would fail to import.
test('a declared package with no vendored entry is reported', async (context) => {
	const root = createFixture(context)
	writeJson(root, 'package.json', { dependencies: { [PACKAGE_NAME]: PACKAGE_VERSION, beta: PACKAGE_VERSION } })

	assert.match(reported(await verifyVendoredTree(root)), /package\.json declares "beta", but vendor\/packages\.json has no entry for it/)
})

// A vendored copy from an older version than the installed one is the stale tree this check exists for.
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

// The same map passes against a tree holding the file and fails against one that does not, which is what makes the root the half that decides it.
test('an import map target missing from the tree it is verified against is reported', async (context) => {
	const root = createFixture(context)
	const importMap = new Map([['alpha', `./vendor/${PACKAGE_NAME}/${VENDORED_FILE}`]])

	assert.deepEqual(await verifyMapTargets(importMap, root), [])

	const problems = await verifyMapTargets(importMap, join(root, 'served'))
	assert.equal(problems.length, 1)
	assert.match(reported(problems), /import map target missing for "alpha"/)
})

// A served copy that agrees with the manifest in every way is the tree a build publishes.
test('a served vendor copy that matches vendor/packages.json passes', async (context) => {
	const root = createFixture(context)
	assert.deepEqual(await verifyServedVendorTree(root, serveVendoredCopy(root)), [])
})

// One edited byte under `dist/vendor/` after the copy is the tampering this check exists for.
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

// The scan reads the keyword where the code wrote it and the specifier from the quoted string that follows.
async function specifiersFound(source: string): Promise<readonly string[]> {
	const module: unknown = await import(VENDOR_SCRIPT_URL)
	const scan = isRecord(module) ? Reflect.get(module, 'scanSpecifiers') : null
	if (typeof scan !== 'function') throw new Error('scripts/vendor.mjs does not export scanSpecifiers')
	const found: unknown = scan(source)
	if (!Array.isArray(found) || !found.every((specifier): specifier is string => typeof specifier === 'string')) {
		throw new Error('scanSpecifiers did not answer with the specifiers it found')
	}
	return found
}

// A message that spells an import is text rather than a module the vendoring step would try to resolve and copy.
test('a string literal that spells an import yields no specifier', async () => {
	assert.deepEqual(await specifiersFound(`const message = "use import 'x' instead"`), [])
})

// A quoted module export name is the ES2022 spelling of a re-export, so the specifier after it is reported like any other.
test('a quoted module export name yields the specifier that follows it', async () => {
	assert.deepEqual(await specifiersFound('export { "a" as b } from "./x.js"'), ['./x.js'])
})

// A backtick inside a string inside an interpolation ends that string rather than the template around it.
test('a template whose interpolation holds a backtick hides no later specifier', async () => {
	assert.deepEqual(await specifiersFound('const t = `a ${"`"} b`\nconst s = "has ` tick"\nimport \'hidden\'\n'), ['hidden'])
})
