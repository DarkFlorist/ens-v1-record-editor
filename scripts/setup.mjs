import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const CI_CHECK = process.argv.includes('--ci-check')
const PACKAGE_FILE = join(ROOT, 'package.json')

function fail(message) {
	console.error(`setup: ${message}`)
	process.exit(1)
}

function isRecord(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readJson(path) {
	try {
		return JSON.parse(readFileSync(path, 'utf8'))
	} catch (error) {
		fail(`${path} could not be read as JSON (${String(error)}), and a checkout whose package.json does not parse cannot be set up`)
	}
}

// `engines.bun` is the one home of the version floor: a package manager reads it and this check enforces it, so an older Bun is refused here rather than at the first script whose syntax it cannot run.
function bunFloor(packageJson) {
	const engines = isRecord(packageJson) && isRecord(packageJson.engines) ? packageJson.engines : null
	const requirement = engines === null ? undefined : engines.bun
	if (typeof requirement !== 'string') fail('package.json declares no "engines.bun" requirement, so this script has no version floor to enforce')
	const matched = /^>=\s*(\d+\.\d+\.\d+)$/.exec(requirement.trim())
	if (matched === null) fail(`package.json declares "engines.bun": "${requirement}", which this check reads only as ">=<major>.<minor>.<patch>"`)
	const text = matched[1]
	return { text, fields: text.split('.').map(Number) }
}

function versionFields(version) {
	const matched = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
	return matched === null ? null : [Number(matched[1]), Number(matched[2]), Number(matched[3])]
}

// Field by field numerically, because comparing the strings would call `1.3.9` newer than `1.3.14`.
function isOlderThan(found, floor) {
	for (let index = 0; index < floor.length; index += 1) {
		if (found[index] !== floor[index]) return found[index] < floor[index]
	}
	return false
}

const bunVersion = process.versions.bun
if (bunVersion === undefined) {
	fail('this project requires the Bun runtime and this script is running under a different one; install Bun, whose version floor package.json "engines.bun" states, then run "bun run setup"')
}

const minimum = bunFloor(readJson(PACKAGE_FILE))
const installed = versionFields(bunVersion)
if (installed === null) fail(`this Bun reports its version as "${bunVersion}", which this check cannot compare with "engines.bun"`)
if (isOlderThan(installed, minimum.fields)) {
	fail(`this project needs Bun ${minimum.text} or newer and this is Bun ${bunVersion}; upgrade Bun and run "bun run setup" again`)
}

if (CI_CHECK) {
	const verification = spawnSync(process.execPath, ['install', '--frozen-lockfile', '--dry-run'], { cwd: ROOT, stdio: 'inherit' })
	if (verification.status !== 0) {
		fail(`"bun install --frozen-lockfile --dry-run" exited with ${verification.status}: package.json and bun.lock disagree, so run "bun install --no-frozen-lockfile" and commit the updated lockfile`)
	}
	console.log('setup: package.json and bun.lock agree, and nothing was installed (--ci-check)')
} else {
	// `process.execPath` is the Bun binary already running this script, so the install below is the runtime `engines.bun` names rather than whichever `bun` a PATH lookup finds first.
	const install = spawnSync(process.execPath, ['install', '--frozen-lockfile'], { cwd: ROOT, stdio: 'inherit' })
	if (install.status !== 0) {
		fail(`"bun install --frozen-lockfile" exited with ${install.status}; fix what is listed above, where a lockfile that disagrees with package.json is repaired by "bun install --no-frozen-lockfile"`)
	}
}

if (!existsSync(join(ROOT, 'node_modules'))) {
	fail('node_modules/ is missing, so the vendored tree cannot be compared with the installed packages; run "bun install --frozen-lockfile" or "bun run setup" first')
}

const vendor = spawnSync(process.execPath, [join(ROOT, 'scripts', 'vendor.mjs')], { cwd: ROOT, stdio: 'inherit' })
if (vendor.status !== 0) {
	fail(`"scripts/vendor.mjs" exited with ${vendor.status}; fix what is listed above, then run "bun run setup" again`)
}

console.log(`setup: ready (bun ${bunVersion}, needing ${minimum.text} or newer)`)
