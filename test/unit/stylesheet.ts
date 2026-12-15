import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot } from './repo-root.js'

// The sheet is read as text rather than parsed, because the question a case asks of it is which declarations one rule carries: a sheet that gains a rule above the one a case names, or a rule whose declarations are reordered, is not the fact such a case is about.
const STYLESHEET_PATH = join(repoRoot(import.meta.url), 'src', 'styles.css')

// One rule's declarations, found by the selector the sheet writes and read to the rule's closing brace.
// A selector the sheet does not declare is an error rather than an empty string, because a case that read nothing would pass every `includes` below it.
export function declaredBy(selector: string): string {
	const sheet = readFileSync(STYLESHEET_PATH, 'utf8')
	const start = sheet.indexOf(`\n${selector} {`)
	if (start < 0) throw new Error(`src/styles.css declares no ${selector} rule, so a case reading its declarations reads nothing`)
	const end = sheet.indexOf('}', start)
	if (end < 0) throw new Error(`the ${selector} rule in src/styles.css is not closed, so its declarations cannot be read`)
	return sheet.slice(start, end)
}
