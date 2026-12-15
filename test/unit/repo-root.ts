import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Counting `../` segments encodes where a test file sits, and the count is wrong the moment a file moves one level: the path then resolves outside the repository and the read either fails or, worse, succeeds against an unrelated file.
// Walking up to the repository's own markers names the repository itself, so no test carries a depth assumption.
// The markers are the set rather than `package.json` alone, because a `package.json` under `test/` would otherwise re-root every test that reads `dist/` and point it at a folder that never holds a build.
const ROOT_MARKERS: readonly string[] = ['package.json', 'src', 'test']

export function repoRoot(fromModuleUrl: string): string {
	const start = dirname(fileURLToPath(fromModuleUrl))
	let directory = start
	for (;;) {
		if (ROOT_MARKERS.every((marker) => existsSync(join(directory, marker)))) return directory
		const parent = dirname(directory)
		if (parent === directory) throw new Error(`${fromModuleUrl} has no ancestor directory holding ${ROOT_MARKERS.join(', ')} above ${start}, so the repository root cannot be found from it`)
		directory = parent
	}
}
