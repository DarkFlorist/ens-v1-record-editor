import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from './repo-root.js'

const ROOT = repoRoot(import.meta.url)
const PACKAGE_JSON_PATH = join(ROOT, 'package.json')
const BUNFIG_PATH = join(ROOT, 'bunfig.toml')
const LOCKFILE_PATH = join(ROOT, 'bun.lock')
const SCOPED_UNIT_COMMAND = 'bun test ./test/unit/'
const UNIT_TEST_ROOT = './test/unit'
const BROWSER_SPECS = 'test/browser'
const BROWSER_COMMAND = 'playwright test'
const TYPECHECK_COMMAND = 'tsc -p tsconfig.json --noEmit'
// `bun x` resolves a package from the registry when the local install is missing or partial and runs it.
const REGISTRY_FALLBACK = /\bbun x\b/
// An exact pin is one version and nothing a resolver may widen.
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/
const SCOPING_TRAPS = `the "test" script must be "${SCOPED_UNIT_COMMAND}" and bunfig.toml must root it at "${UNIT_TEST_ROOT}", because the specs under "${BROWSER_SPECS}/" are Playwright's and a "bun test" that collects them fails with "Playwright Test did not expect test() to be called here"`

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringsOf(value: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
	const entries: Record<string, string> = {}
	for (const [name, entry] of Object.entries(value)) {
		if (typeof entry === 'string') entries[name] = entry
	}
	return entries
}

function readPackageField(name: string): Readonly<Record<string, unknown>> {
	const parsed: unknown = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8'))
	assert.ok(isRecord(parsed), 'package.json is not an object')
	const field = parsed[name]
	assert.ok(isRecord(field), `package.json has no "${name}" object`)
	return field
}

function scriptStages(script: string): readonly (readonly string[])[] {
	return script.split('&&').map((stage) => stage.trim().split(/\s+/)).filter((tokens) => tokens.length > 1 || (tokens[0] ?? '').length > 0)
}

// One section of `bunfig.toml`, line by line and trimmed, because bunfig holds flat sections.
function sectionOf(bunfig: string, name: string): readonly string[] | null {
	const lines = bunfig.split('\n').map((line) => line.trim())
	const start = lines.indexOf(`[${name}]`)
	if (start === -1) return null
	const section: string[] = []
	for (const line of lines.slice(start + 1)) {
		if (line.startsWith('[')) break
		section.push(line)
	}
	return section
}

// One `name = value` line, with the spacing a TOML writer may choose and either quote character.
function settingOf(section: readonly string[], name: string): string | null {
	const line = new RegExp(`^${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s#]*))\\s*$`)
	for (const entry of section) {
		const matched = line.exec(entry)
		if (matched !== null) return matched[1] ?? matched[2] ?? matched[3] ?? ''
	}
	return null
}

function installSetting(bunfig: string, name: string): string | null {
	const section = sectionOf(bunfig, 'install')
	return section === null ? null : settingOf(section, name)
}

// The value a `[test]` section gives `root`: a file that declares no test root fails here, as the missing declaration it is.
function testRootOf(bunfig: string): string {
	const section = sectionOf(bunfig, 'test')
	assert.ok(section !== null, `bunfig.toml declares no [test] section, so a bare "bun test" has no root scoped to "${UNIT_TEST_ROOT}"`)
	const root = settingOf(section, 'root')
	assert.ok(root !== null, `bunfig.toml's [test] section declares no root, so a bare "bun test" has no folder scoped to "${UNIT_TEST_ROOT}"`)
	return root
}

test('the test script is bun test scoped to ./test/unit, and bunfig.toml roots a bare bun test on that same folder', () => {
	const scripts = stringsOf(readPackageField('scripts'))
	const script = scripts['test']
	assert.ok(script !== undefined, 'package.json has no "test" script')
	const stages = scriptStages(script)
	assert.equal(stages.length, 1, `the "test" script runs ${stages.length} commands, but a unit run is one: ${script}`)
	const command = (stages[0] ?? []).join(' ')
	assert.equal(command, SCOPED_UNIT_COMMAND, `the "test" script runs "${command}"; ${SCOPING_TRAPS}`)
	assert.equal(script.includes(BROWSER_SPECS), false, `the "test" script names "${BROWSER_SPECS}"; ${SCOPING_TRAPS}`)
	assert.equal(script.includes('playwright'), false, `the "test" script names Playwright, which "test:browser" owns: ${script}`)
	assert.equal(testRootOf(readFileSync(BUNFIG_PATH, 'utf8')), UNIT_TEST_ROOT, `bunfig.toml roots a bare "bun test" elsewhere; ${SCOPING_TRAPS}`)
})

// The reader above is what a reformatted bunfig.toml meets first, so both of its outcomes are decided here.
test('the bunfig test root is read whatever its spacing and quoting, and a file without one says so', () => {
	const declared = [
		'[test]\nroot = "./test/unit"\n',
		"[test]\nroot='./test/unit'\n",
		'[install]\nexact = true\n\n[test]\nroot   =   "./test/unit"\n',
		'[test]\n# the unit suite\nroot = "./test/unit"\n[install]\nexact = true\n',
	]
	for (const bunfig of declared) assert.equal(testRootOf(bunfig), UNIT_TEST_ROOT, `bunfig.toml read as ${JSON.stringify(bunfig)}`)

	assert.throws(() => testRootOf('[install]\nexact = true\n'), /declares no \[test\] section/)
	assert.throws(() => testRootOf('[test]\nexact = true\n'), /\[test\] section declares no root/)
})

test('the check script runs the setup check, typecheck, build, scoped unit run and browser suite in that order, and test:browser runs playwright test', () => {
	const scripts = stringsOf(readPackageField('scripts'))
	const check = scripts['check']
	const browser = scripts['test:browser']
	assert.ok(check !== undefined, 'package.json has no "check" script')
	assert.ok(browser !== undefined, 'package.json has no "test:browser" script')
	assert.equal(browser, BROWSER_COMMAND, `the "test:browser" script runs "${browser}" rather than "${BROWSER_COMMAND}"`)

	const stages = scriptStages(check).map((tokens) => tokens.join(' '))
	const expected = ['bun scripts/setup.mjs --ci-check', 'bun run typecheck', 'bun run build', SCOPED_UNIT_COMMAND, BROWSER_COMMAND]
	assert.deepEqual(stages, expected, `the "check" script runs ${stages.join(' && ')}, so a full check would pass while skipping whatever stage it leaves out`)
})

// The scan covers every declared script, and the typecheck stage has to name the tsc the install carries rather than one fetched for it.
test('no script reaches the registry for a tool, and the typecheck is the installed tsc', () => {
	const scripts = stringsOf(readPackageField('scripts'))
	const offenders = Object.entries(scripts).filter(([, script]) => REGISTRY_FALLBACK.test(script)).map(([name, script]) => `"${name}" runs ${script}`)
	assert.deepEqual(offenders, [], `a script that runs "bun x" may download and execute a package from the registry instead of the installed one, which bypasses bun.lock and the integrity hash it records: ${offenders.join('; ')}`)
	assert.equal(scripts['typecheck'], TYPECHECK_COMMAND, `the "typecheck" script runs "${scripts['typecheck']}" rather than "${TYPECHECK_COMMAND}", which is the installed tsc`)
})

// The integrity story is the lockfile plus exact pins, so a clean checkout installs the tree that was reviewed.
test('every dependency is pinned to one exact version and bun.lock records the tree', () => {
	assert.ok(existsSync(LOCKFILE_PATH), 'bun.lock is missing, so an install resolves every dependency name afresh instead of installing the tree that was reviewed and committed')
	const lock = readFileSync(LOCKFILE_PATH, 'utf8')
	assert.ok(lock.trim().length > 0, 'bun.lock is empty, so it records no resolved tree for an install to reproduce')

	const problems: string[] = []
	for (const field of ['dependencies', 'devDependencies']) {
		const declared = stringsOf(readPackageField(field))
		assert.ok(Object.keys(declared).length > 0, `package.json carries no "${field}", so this check would pass without reading a single pin`)
		for (const [name, version] of Object.entries(declared)) {
			if (EXACT_VERSION.test(version)) continue
			problems.push(`package.json declares "${name}": "${version}" in ${field}, which a resolver may widen to another version`)
		}
	}

	assert.deepEqual(problems.sort(), [], `every dependency is one exact version and bun.lock records it: ${problems.join('; ')}`)
})

// `exact` and `frozenLockfile` are the two settings that make the pins hold, so clearing either turns the next install back into a resolution.
test('bunfig.toml keeps installs exact and frozen', () => {
	const bunfig = readFileSync(BUNFIG_PATH, 'utf8')
	assert.ok(sectionOf(bunfig, 'install') !== null, 'bunfig.toml declares no [install] section, so neither exact nor frozenLockfile is set')
	assert.equal(installSetting(bunfig, 'exact'), 'true', `bunfig.toml sets [install] exact to ${JSON.stringify(installSetting(bunfig, 'exact'))} rather than "true", so a dependency added here would be written as a range`)
	assert.equal(installSetting(bunfig, 'frozenLockfile'), 'true', `bunfig.toml sets [install] frozenLockfile to ${JSON.stringify(installSetting(bunfig, 'frozenLockfile'))} rather than "true", so an install would rewrite bun.lock rather than fail when it disagrees with package.json`)
})

// A Bun version in engines that the scripts fail on is a contributor who meets a refusal at the first command.
test('the declared runtime requirement is Bun, with no engines.node beside it', () => {
	const engines = stringsOf(readPackageField('engines'))
	assert.equal(engines['node'], undefined, `package.json still declares engines.node "${engines['node']}", but no script or test in this project runs under Node`)
	const requirement = engines['bun']
	assert.ok(requirement !== undefined, 'package.json declares no engines.bun requirement')
})
