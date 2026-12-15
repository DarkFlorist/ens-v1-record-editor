import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { servedTreeEntries } from '../../scripts/served-tree.mjs'
import { BUILD_REMINDER, requireBuiltDist } from './built-dist.js'

// A quoted string anywhere else is a message rather than a specifier, so this scan reads only the position the syntax fixes: the `from` of an import or re-export, a side-effect import, and a dynamic import.
// tsc copies comments into `dist/src/` as well, so a comment there that names a relative import without `.js` fails this test exactly as a real import would.
const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"]+)\1/g

type BuiltModule = { readonly path: string; readonly source: string }

function listJavaScriptFiles(directory: string): readonly string[] {
	return servedTreeEntries(directory).filter((entry) => !entry.isDirectory && entry.path.endsWith('.js')).map((entry) => join(directory, entry.path))
}

// tsc copies an import specifier verbatim, so the built output is the only place the specifiers the browser resolves can be read.
function builtModules(): readonly BuiltModule[] {
	const sourceDirectory = requireBuiltDist(import.meta.url, 'src')
	return listJavaScriptFiles(sourceDirectory).map((path) => ({ path, source: readFileSync(path, 'utf8') }))
}

function specifiersIn({ source }: BuiltModule): readonly string[] {
	const specifiers: string[] = []
	for (const match of source.matchAll(IMPORT_SPECIFIER)) {
		const specifier = match[2]
		if (specifier !== undefined) specifiers.push(specifier)
	}
	return specifiers
}

// A relative import without a .js extension compiles and then 404s in the browser, so this walks the built output rather than the sources.
test('every relative import specifier in the built output ends with .js', () => {
	const modules = builtModules()
	assert.ok(modules.length > 1, `expected several built modules to scan; ${BUILD_REMINDER}`)

	const problems: string[] = []
	let relativeSpecifiers = 0
	for (const module of modules) {
		for (const specifier of specifiersIn(module)) {
			if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue
			relativeSpecifiers += 1
			if (!specifier.endsWith('.js')) problems.push(`${module.path}: ${specifier}`)
		}
	}

	assert.deepEqual(problems, [])
	assert.ok(relativeSpecifiers > 0, 'expected the built output to import sibling modules')
})

// A `node:` builtin is a specifier the typecheck config admits, because it carries `types: ["node"]`, and tsc copies it into the served tree, where the browser resolves nothing and the module naming it never loads.
// `verifyImportMap` skips `node:` specifiers rather than reporting them, so nothing else refuses one.
test('no built module imports a node: builtin', () => {
	const problems: string[] = []
	for (const module of builtModules()) {
		for (const specifier of specifiersIn(module)) {
			if (specifier.startsWith('node:')) problems.push(`${module.path}: ${specifier}`)
		}
	}

	assert.deepEqual(problems, [], `the served tree runs in a browser, where a node: builtin resolves to nothing and the module that imports it never loads, so every import in it has to name a file the page is served: ${problems.join('; ')}`)
})
