import { readdirSync } from 'node:fs'
import { join, posix } from 'node:path'

// Only `servedTreeEntries` reads the filesystem, and every rule beside it takes the served folder's entries, or a does-this-served-path-exist predicate, from its caller.
// A rule therefore runs on a fixture with no file on disk, and reads no working directory or repository root of its own.
// The module is `.mts` so its callers can import it under the `.mjs` specifier Bun resolves to this source, and `tsconfig.json`'s `include` names it so the typecheck covers it.

export type ServedTreeEntry = { readonly path: string; readonly isDirectory: boolean }

export type ServedPathExists = (servedPath: string) => boolean

type HtmlAttribute = { readonly name: string; readonly value: string }

// `text` is the element's own content for a raw-text element, and empty for every other tag.
export type HtmlTag = {
	readonly name: string
	readonly attributes: readonly HtmlAttribute[]
	readonly text: string
}

const SERVED_TOP_LEVEL_FILES: readonly string[] = ['index.html', 'styles.css']
// `.mjs` is missing from many static file servers' MIME tables, and a module answered with anything but a JavaScript type never runs, so the served tree carries no `.mjs` and `scripts/vendor.mjs` serves each vendored module under a `.js` name instead.
const SERVED_TOP_LEVEL_DIRECTORIES: Readonly<Record<string, readonly string[]>> = {
	src: ['.js', '.js.map'],
	vendor: ['.js'],
}

function extensionOf(fileName: string): string {
	return fileName.slice(fileName.lastIndexOf('.'))
}

const SERVED_EXTENSIONS: readonly string[] = [...new Set([...SERVED_TOP_LEVEL_FILES, ...Object.values(SERVED_TOP_LEVEL_DIRECTORIES).flat()].map(extensionOf))]

export const CONTENT_TYPES: ReadonlyMap<string, string> = new Map<string, string>([
	['.html', 'text/html; charset=utf-8'],
	['.css', 'text/css; charset=utf-8'],
	['.js', 'text/javascript; charset=utf-8'],
	['.map', 'application/json; charset=utf-8'],
])

for (const extension of SERVED_EXTENSIONS) {
	if (!CONTENT_TYPES.has(extension)) throw new Error(`the served tree can hold a ${extension} file, and CONTENT_TYPES names no type for it`)
}
for (const extension of CONTENT_TYPES.keys()) {
	if (!SERVED_EXTENSIONS.includes(extension)) throw new Error(`CONTENT_TYPES names ${extension}, and no file the served tree can hold has that extension`)
}

const TAG = /<([a-zA-Z][a-zA-Z0-9-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g
const ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g
// A parser reads the content of these as text, so a `<` inside one is not a tag and its content has to be sliced by its closing tag instead.
const RAW_TEXT_ELEMENTS: readonly string[] = ['script', 'style']
const REFERENCE_ATTRIBUTES: readonly string[] = ['href', 'src']
const INLINE_IMPORT_MAP = /<script type="importmap">([\s\S]*?)<\/script>/
export const IMPORT_MAP_PLACEHOLDER = '<!--IMPORTMAP-->'
// An `@import url(...)` is matched by the first pattern inside the second, so it is one reference rather than two.
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)/g
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/g
const SCHEME_URL = /^[a-zA-Z][a-zA-Z0-9+.-]*:/

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function suffixesOf(top: string): readonly string[] | null {
	return Object.hasOwn(SERVED_TOP_LEVEL_DIRECTORIES, top) ? SERVED_TOP_LEVEL_DIRECTORIES[top] ?? null : null
}

// The dev server takes its root from a command-line argument, so a root of `.` would answer for `.git/config`, any `.env`, and every file under `node_modules/`: a segment beginning with `.` is a dotfile, a dot-directory or a `..` climb, and `node_modules` is a development folder the served tree never carries.
export function servedPathRefusal(requestPath: string): string | null {
	for (const segment of requestPath.split('/')) {
		if (segment.startsWith('.')) return `"${segment}" begins with a dot, so it names a dotfile, a dot-directory, or a climb, and the served tree carries none of those`
		if (segment === 'node_modules') return '"node_modules" is a development folder, which the served tree never carries'
	}
	return null
}

export function servedTreeEntries(directory: string, prefix = ''): readonly ServedTreeEntry[] {
	const entries: ServedTreeEntry[] = []
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
		entries.push({ path, isDirectory: entry.isDirectory() })
		if (entry.isDirectory()) entries.push(...servedTreeEntries(join(directory, entry.name), path))
	}
	return entries
}

// The allowlist is looked up with `Object.hasOwn` rather than by comparing against `undefined`, so a top-level entry named `constructor` or `toString` is reported like any other unlisted one instead of inheriting a suffixes list off the prototype chain.
function servedTreeProblem(entry: ServedTreeEntry): string | null {
	const segments = entry.path.split('/')
	const top = segments[0] ?? ''
	if (segments.length === 1) {
		if (!entry.isDirectory && SERVED_TOP_LEVEL_FILES.includes(top)) return null
		if (entry.isDirectory && Object.hasOwn(SERVED_TOP_LEVEL_DIRECTORIES, top)) return null
		return entry.isDirectory ? `dist/${top}/ is not one of the folders the page is served from (${Object.keys(SERVED_TOP_LEVEL_DIRECTORIES).join(', ')})` : `dist/${top} is not one of the files the page is served from (${SERVED_TOP_LEVEL_FILES.join(', ')})`
	}

	const suffixes = suffixesOf(top)
	if (suffixes === null) return `dist/${entry.path} sits under dist/${top}/, which the page never loads`
	if (entry.isDirectory) return null
	if (suffixes.some((suffix) => entry.path.endsWith(suffix))) return null
	if (entry.path.endsWith('.ts')) return `dist/${entry.path} is original source, which ships inside the .js.map files rather than as a file of its own`
	if (entry.path.endsWith('.json')) return `dist/${entry.path} is build metadata: the build reads it from the repository and the page never loads it`
	return `dist/${entry.path} ends in none of the suffixes ${top}/ serves (${suffixes.join(', ')})`
}

export function servedTreeProblems(entries: readonly ServedTreeEntry[]): readonly string[] {
	const problems: string[] = []
	for (const entry of entries) {
		const problem = servedTreeProblem(entry)
		if (problem !== null) problems.push(problem)
	}
	return problems
}

function attributesIn(attributeText: string): readonly HtmlAttribute[] {
	const attributes: HtmlAttribute[] = []
	for (const match of attributeText.matchAll(ATTRIBUTE)) {
		const name = match[1]
		if (name === undefined) continue
		attributes.push({ name: name.toLowerCase(), value: match[2] ?? match[3] ?? match[4] ?? '' })
	}
	return attributes
}

// A browser keeps the first of a repeated attribute, so the first is the value that decides what the page asks for.
export function attributeValue(tag: HtmlTag, name: string): string | null {
	for (const attribute of tag.attributes) {
		if (attribute.name === name) return attribute.value
	}
	return null
}

function rawTextAfter(html: string, name: string, from: number): string {
	if (!RAW_TEXT_ELEMENTS.includes(name)) return ''
	const closing = new RegExp(`</${name}\\s*>`, 'gi')
	closing.lastIndex = from
	const matched = closing.exec(html)
	return matched === null ? '' : html.slice(from, matched.index)
}

export function htmlTags(html: string): readonly HtmlTag[] {
	const tags: HtmlTag[] = []
	for (const match of html.matchAll(TAG)) {
		const name = (match[1] ?? '').toLowerCase()
		const attributes = attributesIn(match[2] ?? '')
		tags.push({ name, attributes, text: rawTextAfter(html, name, (match.index ?? 0) + (match[0] ?? '').length) })
	}
	return tags
}

export function withoutInlineImportMap(page: string): string {
	return page.replace(INLINE_IMPORT_MAP, '')
}

function isExternalAddress(reference: string): boolean {
	return reference.startsWith('#') || reference.startsWith('//') || SCHEME_URL.test(reference)
}

function servedPathOf(reference: string): string {
	return posix.normalize(reference.replace(/[?#].*$/, ''))
}

type PageReference = { readonly subject: string; readonly reference: string }
type PageScan = { readonly references: readonly PageReference[]; readonly problems: readonly string[] }

function referenceProblem({ subject, reference }: PageReference, servedPathExists: ServedPathExists): string | null {
	if (isExternalAddress(reference)) return null
	if (reference.length === 0) return `${subject} is empty, so the page names no file at all`
	if (reference.startsWith('/')) return `${subject} is "${reference}", an absolute path that leaves the folder the page is served from whenever a host mounts it under a subpath`
	if (reference.split('/').includes('..')) return `${subject} is "${reference}", which climbs out of the served folder`
	if (reference.includes('node_modules')) return `${subject} is "${reference}", which names a development folder that is never served`
	if (!servedPathExists(servedPathOf(reference))) return `${subject} is "${reference}", which is no file in dist/, so a file server answers 404 and the page loads without it`
	return null
}

// A map that cannot be read is reported rather than skipped, because every bare specifier the page imports resolves through it.
function readInlineImportMap(page: string): PageScan {
	const importMap = page.match(INLINE_IMPORT_MAP)
	if (importMap === null) return { references: [], problems: ['the built page carries no inline import map, so no bare specifier the page imports resolves at all'] }
	const contents = importMap[1] ?? ''
	if (contents.length === 0) return { references: [], problems: ['the inline import map is empty'] }

	let parsed: unknown
	try {
		parsed = JSON.parse(contents)
	} catch {
		return { references: [], problems: ['the inline import map is not JSON'] }
	}
	if (!isRecord(parsed) || !isRecord(parsed['imports'])) return { references: [], problems: ['the inline import map carries no "imports" object'] }

	const references: PageReference[] = []
	const problems: string[] = []
	for (const [specifier, target] of Object.entries(parsed['imports'])) {
		if (typeof target !== 'string') {
			problems.push(`the import map entry "${specifier}" is not a target string`)
			continue
		}
		references.push({ subject: `the import map's "${specifier}" target`, reference: target })
	}
	return { references, problems }
}

function pageReferences(page: string): PageScan {
	const references: PageReference[] = []
	for (const tag of htmlTags(page)) {
		for (const attribute of tag.attributes) {
			if (!REFERENCE_ATTRIBUTES.includes(attribute.name)) continue
			references.push({ subject: `the <${tag.name}> ${attribute.name} attribute`, reference: attribute.value })
		}
	}
	const importMap = readInlineImportMap(page)
	return { references: [...references, ...importMap.references], problems: importMap.problems }
}

function problemsFor(references: readonly PageReference[], servedPathExists: ServedPathExists): readonly string[] {
	const problems: string[] = []
	for (const reference of references) {
		const problem = referenceProblem(reference, servedPathExists)
		if (problem !== null) problems.push(problem)
	}
	return problems
}

export function pageProblems(page: string, servedPathExists: ServedPathExists): readonly string[] {
	const { references, problems } = pageReferences(page)
	return [...problems, ...problemsFor(references, servedPathExists)]
}

function stylesheetReferences(stylesheet: string): readonly PageReference[] {
	const references: PageReference[] = []
	for (const match of stylesheet.matchAll(CSS_URL)) {
		references.push({ subject: 'a url(...) reference in the stylesheet', reference: match[1] ?? match[2] ?? match[3] ?? '' })
	}
	for (const match of stylesheet.matchAll(CSS_IMPORT)) {
		references.push({ subject: 'an @import in the stylesheet', reference: match[1] ?? match[2] ?? '' })
	}
	return references
}

export function stylesheetProblems(stylesheet: string, servedPathExists: ServedPathExists): readonly string[] {
	return problemsFor(stylesheetReferences(stylesheet), servedPathExists)
}
