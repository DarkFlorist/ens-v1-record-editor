import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from './repo-root.js'

const ROOT = repoRoot(import.meta.url)
const PACKAGE_JSON_PATH = join(ROOT, 'package.json')
const README_PATH = join(ROOT, 'README.md')
const BUNFIG_PATH = join(ROOT, 'bunfig.toml')
const LOCKFILE_PATH = join(ROOT, 'bun.lock')
const SCOPED_UNIT_COMMAND = 'bun test ./test/unit/'
const UNIT_TEST_ROOT = './test/unit'
const BROWSER_SPECS = 'test/browser'
const PLAYWRIGHT = 'playwright'
const BROWSER_COMMAND = 'playwright test'
const TYPECHECK_COMMAND = 'tsc -p tsconfig.json --noEmit'
// `bun x` resolves a package from the registry when the local install is missing or partial and runs it, so it executes code that no lockfile pinned and no integrity hash covers; Bun puts `node_modules/.bin` on `PATH` for a package script, so a script names the installed tool directly.
const REGISTRY_FALLBACK = /\bbun x\b/
// An exact pin is one version and nothing a resolver may widen: no `^`, `~`, range, wildcard, or dist-tag, with a prerelease or build suffix allowed because it is still one version.
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

// The regression guard for a unit command that stops covering the suite, or that starts collecting the wrong one: the script has to name the unit folder itself, and the bunfig test root has to leave a bare `bun test` on that same folder.
const SCOPING_TRAPS = `the test script must be "${SCOPED_UNIT_COMMAND}", and bunfig.toml must set the test root to "${UNIT_TEST_ROOT}", because the specs under "${BROWSER_SPECS}/" are Playwright's and a "bun test" that collected them fails with "Playwright Test did not expect test() to be called here"`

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

// One section of `bunfig.toml`, line by line and trimmed, because bunfig holds flat sections: a key belongs to the section heading above it and to no other, and the project carries no TOML parser to say so.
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

// One `name = value` line, with the spacing a TOML writer may choose and either quote character, because a reformatted file is the same file to a TOML parser and only the value decides what the setting is.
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

// The value a `[test]` section gives `root`: a file that declares no test root fails here, as the missing declaration it is, rather than through the scoping message a wrong value produces, because the two are different problems for whoever reads the failure.
function testRootOf(bunfig: string): string {
	const section = sectionOf(bunfig, 'test')
	assert.ok(section !== null, `bunfig.toml declares no [test] section, so a bare "bun test" has no root scoped to "${UNIT_TEST_ROOT}" and collects whatever sits under the repository root instead`)
	const root = settingOf(section, 'root')
	assert.ok(root !== null, `bunfig.toml's [test] section declares no root, so a bare "bun test" has no folder scoped to "${UNIT_TEST_ROOT}" and collects whatever sits under the repository root instead`)
	return root
}

function bunfigTestRoot(): string {
	return testRootOf(readFileSync(BUNFIG_PATH, 'utf8'))
}

test('the test script is bun test scoped to ./test/unit, and bunfig.toml roots a bare bun test on that same folder', () => {
	const scripts = stringsOf(readPackageField('scripts'))
	const script = scripts['test']
	assert.ok(script !== undefined, 'package.json has no "test" script')
	const stages = scriptStages(script)
	assert.equal(stages.length, 1, `the "test" script runs ${stages.length} commands, but a unit run is one: ${script}`)
	const command = (stages[0] ?? []).join(' ')
	assert.equal(command, SCOPED_UNIT_COMMAND, `the "test" script runs "${command}" rather than "${SCOPED_UNIT_COMMAND}"; ${SCOPING_TRAPS}`)
	assert.equal(script.includes(BROWSER_SPECS), false, `the "test" script names "${BROWSER_SPECS}", so a unit run would try to collect the browser specs; ${SCOPING_TRAPS}`)
	assert.equal(script.includes(PLAYWRIGHT), false, `the "test" script names Playwright, which "test:browser" owns: ${script}`)
	assert.equal(bunfigTestRoot(), UNIT_TEST_ROOT, `bunfig.toml sets the bun test root to ${JSON.stringify(bunfigTestRoot())} rather than "${UNIT_TEST_ROOT}", so a bare "bun test" no longer runs the scope the "test" script names; ${SCOPING_TRAPS}`)
})

// The reader above is what a reformatted bunfig.toml meets first, so both of its outcomes are decided here: the spacing and the quoting a TOML writer may choose are the same declaration, and a file that declares no root says so instead of reporting a wrong value.
test('the bunfig test root is read whatever its spacing and quoting, and a file without one says so', () => {
	assert.equal(testRootOf('[test]\nroot = "./test/unit"\n'), UNIT_TEST_ROOT)
	assert.equal(testRootOf("[test]\nroot='./test/unit'\n"), UNIT_TEST_ROOT)
	assert.equal(testRootOf('[install]\nexact = true\n\n[test]\nroot   =   "./test/unit"\n'), UNIT_TEST_ROOT)
	assert.equal(testRootOf('[test]\n# the unit suite\nroot = "./test/unit"\n[install]\nexact = true\n'), UNIT_TEST_ROOT)

	assert.throws(() => testRootOf('[install]\nexact = true\n'), /declares no \[test\] section/, 'a bunfig.toml with no [test] section has no root at all, and reporting it as a wrong value would send a reader looking for a setting that is not there')
	assert.throws(() => testRootOf('[test]\nexact = true\n'), /\[test\] section declares no root/, 'a [test] section that declares no root is a missing declaration rather than a wrong one')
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
	assert.deepEqual(stages, expected, `the "check" script runs ${stages.join(' && ')}, so a full check would pass while skipping whatever stage it leaves out; it must run ${expected.join(' && ')}`)
})

// The scan covers every declared script, and the typecheck stage has to name the tsc the install carries rather than one fetched for it.
test('no script reaches the registry for a tool, and the typecheck is the installed tsc', () => {
	const scripts = stringsOf(readPackageField('scripts'))
	const offenders = Object.entries(scripts).filter(([, script]) => REGISTRY_FALLBACK.test(script)).map(([name, script]) => `"${name}" runs ${script}`)
	assert.deepEqual(offenders, [], `a script that runs "bun x" may download and execute a package from the registry instead of the installed one, which bypasses bun.lock and the integrity hash it records: ${offenders.join('; ')}`)
	assert.equal(scripts['typecheck'], TYPECHECK_COMMAND, `the "typecheck" script runs "${scripts['typecheck']}" rather than "${TYPECHECK_COMMAND}", which is the installed tsc`)
})

// The integrity story is the lockfile plus exact pins: `bun.lock` records the resolved tree with an integrity hash per entry, and an exact version gives a resolver nothing to widen, so a clean checkout installs the tree that was reviewed.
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
			problems.push(`package.json declares "${name}": "${version}" in ${field}, which a resolver may widen to another version, so the lockfile pin is not what a fresh install gets`)
		}
	}

	assert.deepEqual(problems.sort(), [], `an install here is meant to reproduce one reviewed tree, so every dependency is one exact version and bun.lock records it: ${problems.join('; ')}`)
})

// `exact` and `frozenLockfile` are the two settings that make the pins hold: `exact` writes a new dependency as one version rather than a range, and `frozenLockfile` makes an install fail instead of rewriting `bun.lock`, so clearing either turns the next install back into a resolution.
test('bunfig.toml keeps installs exact and frozen', () => {
	const bunfig = readFileSync(BUNFIG_PATH, 'utf8')
	assert.ok(sectionOf(bunfig, 'install') !== null, 'bunfig.toml declares no [install] section, so neither exact nor frozenLockfile is set and an install may resolve versions of its own and rewrite bun.lock')
	assert.equal(installSetting(bunfig, 'exact'), 'true', `bunfig.toml sets [install] exact to ${JSON.stringify(installSetting(bunfig, 'exact'))} rather than "true", so a dependency added here would be written as a range`)
	assert.equal(installSetting(bunfig, 'frozenLockfile'), 'true', `bunfig.toml sets [install] frozenLockfile to ${JSON.stringify(installSetting(bunfig, 'frozenLockfile'))} rather than "true", so an install would rewrite bun.lock rather than fail when it disagrees with package.json`)
})

// A Bun version in engines that the scripts fail on is a contributor who follows the README into a failing command, and a leftover engines.node names a runtime nothing here uses.
test('the declared runtime requirement is Bun at the version the README states, with no engines.node beside it', () => {
	const engines = stringsOf(readPackageField('engines'))
	assert.equal(engines['node'], undefined, `package.json still declares engines.node "${engines['node']}", but no script or test in this project runs under Node`)
	const requirement = engines['bun']
	assert.ok(requirement !== undefined, 'package.json declares no engines.bun requirement')
	const required = requirement.match(/^>=\s*(\d+\.\d+\.\d+)/)
	assert.ok(required !== null, `engines.bun is "${requirement}", which this check cannot read as ">=<major>.<minor>.<patch>"`)

	const requirements = readFileSync(README_PATH, 'utf8').split('\n').find((line) => line.startsWith('Requirements:'))
	assert.ok(requirements !== undefined, 'README.md has no "Requirements:" line')
	const stated = requirements.match(/Bun (\d+\.\d+\.\d+)/)
	assert.ok(stated !== null, `README.md states "${requirements}", with no Bun version for this check to compare against engines.bun`)
	assert.equal(stated[1], required[1], `README.md requires "${requirements}" while package.json engines.bun allows "${requirement}"`)
})
