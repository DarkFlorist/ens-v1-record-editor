import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { servedTreeEntries } from '../../scripts/served-tree.mjs'
import { repoRoot } from './repo-root.js'

const ROOT = repoRoot(import.meta.url)
const SOURCE_DIRECTORY = 'src'

// The sinks the style guide bans, one pattern each; the page's policy refuses no inline script, so this scan is what keeps a string the page assembles out of its execution (docs/STYLE.md, section 12).
const BANNED_SINKS = [
	{ sink: 'innerHTML', pattern: /\binnerHTML\b/ },
	{ sink: 'outerHTML', pattern: /\bouterHTML\b/ },
	{ sink: 'insertAdjacentHTML', pattern: /\binsertAdjacentHTML\b/ },
	{ sink: 'document.write', pattern: /\bdocument\s*\.\s*(?:write|writeln)\s*\(/ },
	{ sink: 'eval', pattern: /\beval\s*\(/ },
	{ sink: 'new Function', pattern: /\bnew\s+Function\s*\(/ },
	{ sink: 'a string argument to setTimeout or setInterval', pattern: /\bset(?:Timeout|Interval)\s*\(\s*['"`]/ },
	{ sink: 'a script element from document.createElement', pattern: /\bdocument\s*\.\s*createElement\s*\(\s*['"`]script['"`]\s*\)/i },
] as const

// The element is inert until something fills it, and the string arrives with that assignment, so the fill is matched against the name the element was built into rather than every `.text`, `.textContent` and `.src` assignment in `src/`.
const SCRIPT_ELEMENT = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*document\s*\.\s*createElement\s*\(\s*['"`]script['"`]\s*\)/i

// An assignment to the element's own text or source, on an identifier matched whole so `const text = value.trim()` is not one of these, and `==` is not an assignment.
function fillsScriptElement(identifier: string, line: string): boolean {
	return new RegExp(`\\b${identifier.replaceAll('$', '\\$')}\\s*\\.\\s*(?:textContent|text|src)\\s*=(?!=)`).test(line)
}

function sourceFilesIn(relativeDirectory: string): readonly string[] {
	return servedTreeEntries(join(ROOT, relativeDirectory)).filter((entry) => !entry.isDirectory).map((entry) => `${relativeDirectory}/${entry.path}`)
}

function sinkUses(): readonly string[] {
	const uses: string[] = []
	for (const file of sourceFilesIn(SOURCE_DIRECTORY)) {
		const scriptElements = new Set<string>()
		readFileSync(join(ROOT, file), 'utf8').split('\n').forEach((line, index) => {
			const where = `${file}:${index + 1}`
			for (const { sink, pattern } of BANNED_SINKS) {
				if (pattern.test(line)) uses.push(`${where} uses ${sink}`)
			}
			const built = SCRIPT_ELEMENT.exec(line)
			const identifier = built?.[1]
			if (identifier !== undefined) scriptElements.add(identifier)
			for (const scriptElement of scriptElements) {
				if (fillsScriptElement(scriptElement, line)) uses.push(`${where} fills the script element ${scriptElement} through its textContent, text or src`)
			}
		})
	}
	return uses
}

// The scan is a floor rather than a proof: a multi-line `createElement` or `setAttribute`, a computed member access, and a script element that reaches the page through `importNode` and is filled there rather than built with `createElement` are false negatives it cannot see (docs/STYLE.md, section 12).
test('src/ uses none of the sinks that turn a string into markup, code, or an executable script element', () => {
	const uses = sinkUses()
	assert.deepEqual(uses, [], `${uses.join('; ')}, and script-src carries 'unsafe-inline', which makes an inline script executable: build the DOM with text nodes and hyperapp's text(), and pass a function to setTimeout or setInterval (docs/STYLE.md, section 12 bans the same sinks)`)
})
