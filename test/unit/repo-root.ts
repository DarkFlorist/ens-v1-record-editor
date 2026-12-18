import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Counting `../` segments encodes where a test file sits, and the count is wrong the moment a file moves one level.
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
