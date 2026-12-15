import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from './repo-root.js'

const ROOT = repoRoot(import.meta.url)
const IMPORT_MAP_PATH = join(ROOT, 'vendor', 'importmap.json')

// These four are the seeds `scripts/vendor.mjs` starts its walk from, not every bare specifier `src/` imports: the walk adds the rest, and whole-map coverage belongs to `verifyImportMap`.
// A missing entry here is a blank page in the browser, not a build error.
const REQUIRED_SPECIFIERS = ['hyperapp', 'micro-eth-signer/abi.js', '@adraffy/ens-normalize', '@noble/hashes/sha3.js']

type ImportMap = Readonly<Record<string, string>>

function readImportMap(): ImportMap {
	const parsed: unknown = JSON.parse(readFileSync(IMPORT_MAP_PATH, 'utf8'))
	assert.ok(typeof parsed === 'object' && parsed !== null, 'vendor/importmap.json is not an object')
	const candidate = parsed as { imports?: unknown }
	assert.ok(typeof candidate.imports === 'object' && candidate.imports !== null, 'vendor/importmap.json has no imports object')
	const imports: Record<string, string> = {}
	for (const [specifier, target] of Object.entries(candidate.imports as Record<string, unknown>)) {
		assert.ok(typeof target === 'string', `import map entry "${specifier}" is not a string`)
		imports[specifier] = target
	}
	return imports
}

test('vendor/importmap.json exists and carries the specifiers the vendoring walk is seeded with', () => {
	assert.ok(existsSync(IMPORT_MAP_PATH), 'vendor/importmap.json is missing; run "bun run setup"')

	const imports = readImportMap()
	for (const specifier of REQUIRED_SPECIFIERS) {
		assert.ok(typeof imports[specifier] === 'string', `import map is missing "${specifier}"`)
	}
})

test('every import map target exists on disk', () => {
	const imports = readImportMap()
	for (const [specifier, target] of Object.entries(imports)) {
		const targetPath = join(ROOT, target.replace(/^\.\//, ''))
		assert.ok(existsSync(targetPath), `import map entry "${specifier}" points at missing ${target}`)
	}
})
