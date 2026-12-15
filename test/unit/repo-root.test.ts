import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './repo-root.js'

function createFixture(context: TestContext): string {
	const root = mkdtempSync(join(tmpdir(), 'repo-root-'))
	context.after(() => rmSync(root, { recursive: true, force: true }))
	writeFileSync(join(root, 'package.json'), '{}\n')
	for (const marker of ['src', 'test']) mkdirSync(join(root, marker), { recursive: true })
	mkdirSync(join(root, 'one', 'two'), { recursive: true })
	return root
}

test('a module two directories below the root resolves the directory holding the root markers', (context) => {
	const root = createFixture(context)
	const moduleUrl = pathToFileURL(join(root, 'one', 'two', 'module.ts')).href

	assert.equal(repoRoot(moduleUrl), root)
})

test('a nearer package.json without the other markers does not re-root the walk', (context) => {
	const root = createFixture(context)
	writeFileSync(join(root, 'test', 'package.json'), '{}\n')
	mkdirSync(join(root, 'test', 'unit'), { recursive: true })
	const moduleUrl = pathToFileURL(join(root, 'test', 'unit', 'module.ts')).href

	assert.equal(repoRoot(moduleUrl), root, 'a package.json under test/ was taken for the repository root, so every test reading dist/ from there would look in a folder that never holds a build')
})

test('the root of this module holds package.json, src and test', () => {
	const root = repoRoot(import.meta.url)

	for (const entry of ['package.json', 'src', 'test']) {
		assert.ok(existsSync(join(root, entry)), `repoRoot(import.meta.url) is ${root}, which holds no ${entry}, so it is not the repository root`)
	}
})
