import assert from 'node:assert/strict'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot } from './repo-root.js'

export const BUILD_REMINDER = 'run "bun run build" before the unit suite'

export function requireBuiltDist(fromModuleUrl: string, entry?: string): string {
	const distDirectory = join(repoRoot(fromModuleUrl), 'dist')
	assert.ok(existsSync(distDirectory) && statSync(distDirectory).isDirectory(), `dist/ does not exist, so there is no built tree to check; ${BUILD_REMINDER}`)
	assert.ok(readdirSync(distDirectory).length > 0, `dist/ is empty, so there is no built tree to check; ${BUILD_REMINDER}`)
	if (entry === undefined) return distDirectory
	const entryPath = join(distDirectory, entry)
	assert.ok(existsSync(entryPath), `dist/${entry} is missing, so the built tree does not carry what this check reads; ${BUILD_REMINDER}`)
	return entryPath
}
