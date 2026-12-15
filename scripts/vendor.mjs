import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const VENDOR_DIR = join(ROOT, 'vendor')
const SOURCE_DIR = join(ROOT, 'src')
const IMPORT_MAP_FILE = join(VENDOR_DIR, 'importmap.json')
const VENDORED_PACKAGES_FILE = join(VENDOR_DIR, 'packages.json')

const SEED_SPECIFIERS = ['hyperapp', 'micro-eth-signer/abi.js', '@adraffy/ens-normalize', '@noble/hashes/sha3.js']

const SCANNED_EXTENSIONS = ['.js', '.mjs']

// A `.mjs` entry is missing from many static file servers' MIME tables, and a module answered with anything but a JavaScript type never runs, so a vendored `.mjs` is served under `.js` with its bytes untouched.
const SERVED_EXTENSION_REWRITES = new Map([['.mjs', '.js']])

// Exported because the build prunes these from the served copy, so a list spelled twice would publish a third metadata file the vendoring step starts writing until somebody noticed the two copies disagreed.
export const VENDOR_METADATA_FILES = ['packages.json', 'importmap.json']

const SHA256_HEX = /^[0-9a-f]{64}$/

const STATEMENT_KEYWORDS = new Set(['import', 'export', 'const', 'let', 'var', 'function', 'class', 'return', 'if', 'for', 'while'])

function isBareSpecifier(specifier) {
	return specifier.length > 0 && !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('file:')
}

function toPosix(path) {
	return path.split(sep).join('/')
}

function servedPathOf(packageRelativePath) {
	for (const [from, to] of SERVED_EXTENSION_REWRITES) {
		if (packageRelativePath.endsWith(from)) return `${packageRelativePath.slice(0, -from.length)}${to}`
	}
	return packageRelativePath
}

// A small tokenizer rather than a regex: error messages and doc comments in vendored sources contain text like `from 'x', type: 'y'`, which a regex reads as an import and then tries to resolve.
export function scanSpecifiers(source) {
	const tokens = tokenize(source)
	const specifiers = []
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index]
		if (token === undefined || token.kind !== 'word') continue
		if (token.value !== 'import' && token.value !== 'export') continue
		const next = tokens[index + 1]
		if (next === undefined) continue
		if (next.kind === 'string') {
			specifiers.push(next.value)
			continue
		}
		if (next.kind === 'punct' && next.value === '(') {
			const argument = tokens[index + 2]
			if (argument !== undefined && argument.kind === 'string') specifiers.push(argument.value)
			continue
		}
		const limit = Math.min(tokens.length, index + 200)
		for (let lookahead = index + 1; lookahead < limit; lookahead += 1) {
			const candidate = tokens[lookahead]
			if (candidate === undefined) break
			if (candidate.kind === 'punct' && candidate.value === ';') break
			if (candidate.kind === 'word' && STATEMENT_KEYWORDS.has(candidate.value)) break
			if (candidate.kind === 'word' && candidate.value === 'from') {
				const literal = tokens[lookahead + 1]
				if (literal !== undefined && literal.kind === 'string') specifiers.push(literal.value)
				break
			}
		}
	}
	return specifiers
}

function tokenize(source) {
	const tokens = []
	let index = 0
	while (index < source.length) {
		const character = source[index]
		if (character === undefined) break
		if (character === ' ' || character === '\t' || character === '\n' || character === '\r') {
			index += 1
			continue
		}
		if (character === '/' && source[index + 1] === '/') {
			while (index < source.length && source[index] !== '\n') index += 1
			continue
		}
		if (character === '/' && source[index + 1] === '*') {
			index += 2
			while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1
			index += 2
			continue
		}
		if (character === "'" || character === '"') {
			const quote = character
			let value = ''
			index += 1
			while (index < source.length) {
				const inner = source[index]
				if (inner === '\\') {
					value += source[index + 1] ?? ''
					index += 2
					continue
				}
				if (inner === quote) {
					index += 1
					break
				}
				value += inner
				index += 1
			}
			tokens.push({ kind: 'string', value })
			continue
		}
		if (character === '`') {
			index += 1
			let depth = 0
			while (index < source.length) {
				const inner = source[index]
				if (inner === '\\') {
					index += 2
					continue
				}
				if (inner === '$' && source[index + 1] === '{') {
					depth += 1
					index += 2
					continue
				}
				if (inner === '}' && depth > 0) {
					depth -= 1
					index += 1
					continue
				}
				if (inner === '`' && depth === 0) {
					index += 1
					break
				}
				index += 1
			}
			continue
		}
		if (/[A-Za-z_$]/.test(character)) {
			let value = ''
			while (index < source.length) {
				const inner = source[index]
				if (inner === undefined || !/[A-Za-z0-9_$]/.test(inner)) break
				value += inner
				index += 1
			}
			tokens.push({ kind: 'word', value })
			continue
		}
		tokens.push({ kind: 'punct', value: character })
		index += 1
	}
	return tokens
}

function findPackageRoot(filePath) {
	let directory = dirname(filePath)
	for (;;) {
		const manifestPath = join(directory, 'package.json')
		if (existsSync(manifestPath)) {
			const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
			if (typeof manifest.name === 'string' && manifest.name.length > 0) {
				if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
					throw new Error(`the package.json of ${manifest.name} at ${relative(ROOT, manifestPath)} has no version, so the vendored copy cannot be checked against package.json`)
				}
				return { directory, name: manifest.name, version: manifest.version }
			}
		}
		const parent = dirname(directory)
		if (parent === directory) throw new Error(`no package.json with a name above ${filePath}`)
		directory = parent
	}
}

function resolveBare(specifier) {
	return fileURLToPath(import.meta.resolve(specifier))
}

function resolveRelative(specifier, importingFile) {
	return fileURLToPath(new URL(specifier, pathToFileURL(importingFile)))
}

function vendoredTarget(filePath) {
	const packageRoot = findPackageRoot(filePath)
	const sourceRelativePath = toPosix(relative(packageRoot.directory, filePath))
	const relativePath = servedPathOf(sourceRelativePath)
	return {
		packageName: packageRoot.name,
		version: packageRoot.version,
		sourceRelativePath,
		relativePath,
		mapTarget: `./vendor/${packageRoot.name}/${relativePath}`,
		destination: join(VENDOR_DIR, packageRoot.name, relativePath),
	}
}

export function collectClosure() {
	const importMap = new Map()
	const copied = new Map()
	const takenDestinations = new Map()
	const queue = []

	const enqueueSpecifier = (specifier, importingFile) => {
		if (specifier.length === 0) return
		let resolved
		if (isBareSpecifier(specifier)) {
			resolved = resolveBare(specifier)
			const target = vendoredTarget(resolved)
			importMap.set(specifier, target.mapTarget)
		} else {
			// A relative specifier is copied into the vendored file exactly as the package wrote it, so the file it names has to keep its name: one naming a `.mjs` file would be served as `.js` while the importing module still asked for `.mjs`, and the import would 404 in the browser.
			if (servedPathOf(specifier) !== specifier) {
				const where = importingFile === null ? 'a seed specifier' : relative(ROOT, importingFile)
				throw new Error(`the relative import "${specifier}" in ${where} names a .mjs file, and the served copy renames every .mjs file to .js, so that module would import a path the served tree does not carry`)
			}
			resolved = resolveRelative(specifier, importingFile)
		}
		if (!existsSync(resolved)) {
			throw new Error(`cannot resolve import specifier "${specifier}"${importingFile === null ? '' : ` from ${relative(ROOT, importingFile)}`}`)
		}
		if (copied.has(resolved)) return
		const target = vendoredTarget(resolved)
		// Two package files that differ only in an extension the served tree rewrites would land on one path, and the second copy would silently replace the first, leaving the page running one of the two while the import map names both.
		const taken = takenDestinations.get(target.destination)
		if (taken !== undefined && taken !== resolved) {
			throw new Error(`${relative(ROOT, taken)} and ${relative(ROOT, resolved)} are both vendored as ${toPosix(relative(VENDOR_DIR, target.destination))}, so one would replace the other in the served tree`)
		}
		takenDestinations.set(target.destination, resolved)
		mkdirSync(dirname(target.destination), { recursive: true })
		copyFileSync(resolved, target.destination)
		copied.set(resolved, target)
		queue.push(resolved)
	}

	for (const specifier of SEED_SPECIFIERS) enqueueSpecifier(specifier, null)

	while (queue.length > 0) {
		const filePath = queue.shift()
		if (filePath === undefined) continue
		if (!SCANNED_EXTENSIONS.some((extension) => filePath.endsWith(extension))) continue
		for (const specifier of scanSpecifiers(readFileSync(filePath, 'utf8'))) {
			if (specifier.startsWith('node:') || specifier.startsWith('#')) continue
			enqueueSpecifier(specifier, filePath)
		}
	}

	return { importMap, copied }
}

function listJavaScriptFiles(directory) {
	if (!existsSync(directory)) return []
	const files = []
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const entryPath = join(directory, entry.name)
		if (entry.isDirectory()) files.push(...listJavaScriptFiles(entryPath))
		else if (SCANNED_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) files.push(entryPath)
	}
	return files
}

// `targetRoot` is the directory the map's targets resolve against: they are written relative to the page root, so the vendoring step checks them where it writes them and the build checks them in the served copy it produced under `dist/`.
export function verifyImportMap(importMap, directories, targetRoot) {
	const problems = []
	for (const directory of directories) {
		for (const file of listJavaScriptFiles(directory)) {
			for (const specifier of scanSpecifiers(readFileSync(file, 'utf8'))) {
				if (specifier.startsWith('node:') || specifier.startsWith('#')) continue
				if (!isBareSpecifier(specifier)) continue
				if (!importMap.has(specifier)) problems.push(`uncovered specifier "${specifier}" in ${relative(ROOT, file)}`)
			}
		}
	}
	for (const [specifier, target] of importMap) {
		const resolved = join(targetRoot, target)
		if (!existsSync(resolved)) problems.push(`import map target missing for "${specifier}": ${toPosix(relative(ROOT, resolved))} does not exist`)
	}
	return problems
}

function sha256File(path) {
	return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function shortHash(hash) {
	return hash.slice(0, 12)
}

function isRecord(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readJsonFile(path) {
	try {
		return JSON.parse(readFileSync(path, 'utf8'))
	} catch {
		return undefined
	}
}

function readDeclaredDependencies(manifestPath, problems) {
	const manifest = readJsonFile(manifestPath)
	if (!isRecord(manifest) || !isRecord(manifest.dependencies)) {
		problems.push('package.json has no "dependencies" object, so there is nothing to check the vendored tree against')
		return {}
	}
	const declared = {}
	for (const [name, range] of Object.entries(manifest.dependencies)) {
		if (typeof range !== 'string' || range.length === 0) {
			problems.push(`package.json records no version for "${name}"`)
			continue
		}
		declared[name] = range
	}
	return declared
}

// A field the verification needs and cannot find is a problem, not a reason to skip the package: this file is read as untrusted input like any other.
function readVendoredManifest(manifestPath, problems) {
	const parsed = readJsonFile(manifestPath)
	if (!isRecord(parsed) || !isRecord(parsed.packages)) {
		problems.push('vendor/packages.json is missing or carries no "packages" object; run "bun run setup"')
		return {}
	}
	const manifest = {}
	for (const [name, entry] of Object.entries(parsed.packages)) {
		if (!isRecord(entry) || typeof entry.version !== 'string' || entry.version.length === 0 || !isRecord(entry.files)) {
			problems.push(`vendor/packages.json records no version and file list for "${name}"; run "bun run setup"`)
			continue
		}
		const files = {}
		for (const [relativePath, record] of Object.entries(entry.files)) {
			if (!isRecord(record) || typeof record.source !== 'string' || record.source.length === 0) {
				problems.push(`vendor/packages.json records no source path for "${name}/${relativePath}", so the served file cannot be traced back to the package file it was copied from; run "bun run setup"`)
				continue
			}
			if (typeof record.sha256 !== 'string' || !SHA256_HEX.test(record.sha256)) {
				problems.push(`vendor/packages.json records no sha256 for "${name}/${relativePath}"; run "bun run setup"`)
				continue
			}
			files[relativePath] = { source: record.source, sha256: record.sha256 }
		}
		if (Object.keys(files).length === 0) {
			problems.push(`vendor/packages.json records no files for "${name}"; run "bun run setup"`)
			continue
		}
		manifest[name] = { version: entry.version, files }
	}
	if (Object.keys(manifest).length === 0) problems.push('vendor/packages.json records no packages; run "bun run setup"')
	return manifest
}

function readInstalledVersion(root, name) {
	const manifest = readJsonFile(join(root, 'node_modules', name, 'package.json'))
	if (!isRecord(manifest) || typeof manifest.version !== 'string' || manifest.version.length === 0) return null
	return manifest.version
}

// A file that is neither metadata nor inside a package comes back with no package name, because the verification has to report it rather than skip it.
function listVendoredFiles(vendorDir) {
	const files = []
	if (!existsSync(vendorDir)) return files
	const walk = (directory, segments) => {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const path = join(directory, entry.name)
			const next = [...segments, entry.name]
			if (entry.isDirectory()) {
				walk(path, next)
				continue
			}
			const packageLength = next[0] !== undefined && next[0].startsWith('@') ? 2 : 1
			if (next.length <= packageLength) {
				if (!VENDOR_METADATA_FILES.includes(entry.name)) files.push({ packageName: null, relativePath: next.join('/'), path })
				continue
			}
			files.push({ packageName: next.slice(0, packageLength).join('/'), relativePath: next.slice(packageLength).join('/'), path })
		}
	}
	walk(vendorDir, [])
	return files
}

// The vendored tree is the code the page loads and it outlives a package.json bump, so every recorded hash is re-computed from the vendored file and compared with the installed file the manifest names as its source, which is the bytes the package ships even for a file the vendoring step renamed.
export function verifyVendoredTree(root) {
	const problems = []
	const declared = readDeclaredDependencies(join(root, 'package.json'), problems)
	const manifest = readVendoredManifest(join(root, 'vendor', 'packages.json'), problems)
	const expected = [...new Set([...Object.keys(declared), ...Object.keys(manifest)])].sort()

	for (const name of Object.keys(declared).sort()) {
		if (!Object.hasOwn(manifest, name)) {
			problems.push(`package.json declares "${name}", but vendor/packages.json has no entry for it, so nothing records that its code was vendored`)
		}
	}

	for (const name of expected) {
		const installedVersion = readInstalledVersion(root, name)
		if (installedVersion === null) {
			problems.push(`node_modules/${name} is missing, so the installed copy of "${name}" cannot be compared with the vendored one`)
			continue
		}
		if (!Object.hasOwn(manifest, name)) continue
		const vendoredVersion = manifest[name].version
		const pinned = declared[name]
		if (pinned !== undefined && pinned !== vendoredVersion) {
			problems.push(`package.json pins "${name}" at ${pinned}, but vendor/ holds ${vendoredVersion}`)
		}
		if (installedVersion !== vendoredVersion) {
			problems.push(`vendor/ holds ${vendoredVersion} of "${name}", but node_modules has ${installedVersion}`)
		}
	}

	const vendorDir = join(root, 'vendor')
	const files = listVendoredFiles(vendorDir)
	for (const file of files) {
		if (file.packageName === null) {
			problems.push(`vendor/${file.relativePath} is not inside a package directory, so nothing accounts for it`)
			continue
		}
		if (!Object.hasOwn(manifest, file.packageName)) {
			problems.push(`vendor/${file.packageName}/${file.relativePath} belongs to "${file.packageName}", which vendor/packages.json does not list`)
			continue
		}
		const entry = manifest[file.packageName]
		if (!Object.hasOwn(entry.files, file.relativePath)) {
			problems.push(`vendor/${file.packageName}/${file.relativePath} is in the vendored tree but not listed in vendor/packages.json, so nothing recorded that the vendoring step copied it`)
			continue
		}
		const recorded = entry.files[file.relativePath]
		const vendoredHash = sha256File(file.path)
		if (vendoredHash !== recorded.sha256) {
			problems.push(`vendor/${file.packageName}/${file.relativePath} holds ${shortHash(vendoredHash)}, but vendor/packages.json records ${shortHash(recorded.sha256)}`)
		}
		const installedPath = join(root, 'node_modules', file.packageName, recorded.source)
		if (!existsSync(installedPath)) {
			problems.push(`vendor/${file.packageName}/${file.relativePath} has no counterpart at node_modules/${file.packageName}/${recorded.source}, so it cannot be traced to an installed package`)
			continue
		}
		const installedHash = sha256File(installedPath)
		if (installedHash !== vendoredHash) {
			problems.push(`vendor/${file.packageName}/${file.relativePath} holds ${shortHash(vendoredHash)}, but node_modules/${file.packageName}/${recorded.source} holds ${shortHash(installedHash)}`)
		}
	}

	for (const [name, entry] of Object.entries(manifest)) {
		for (const relativePath of Object.keys(entry.files)) {
			if (!existsSync(join(vendorDir, name, relativePath))) {
				problems.push(`vendor/${name}/${relativePath} is listed in vendor/packages.json but missing from the vendored tree`)
			}
		}
	}

	return { problems, packages: expected.length, files: files.length }
}

export function verifyServedVendorTree(root, servedDir) {
	const problems = []
	const manifest = readVendoredManifest(join(root, 'vendor', 'packages.json'), problems)
	const files = listVendoredFiles(servedDir)

	for (const file of files) {
		if (file.packageName === null) {
			problems.push(`dist/vendor/${file.relativePath} is not inside a package directory, so nothing accounts for it`)
			continue
		}
		if (!Object.hasOwn(manifest, file.packageName)) {
			problems.push(`dist/vendor/${file.packageName}/${file.relativePath} belongs to "${file.packageName}", which vendor/packages.json does not list`)
			continue
		}
		const entry = manifest[file.packageName]
		if (!Object.hasOwn(entry.files, file.relativePath)) {
			problems.push(`dist/vendor/${file.packageName}/${file.relativePath} is in the served tree but not listed in vendor/packages.json, so nothing recorded that the vendoring step copied it`)
			continue
		}
		const servedHash = sha256File(file.path)
		const recorded = entry.files[file.relativePath]
		if (servedHash !== recorded.sha256) {
			problems.push(`dist/vendor/${file.packageName}/${file.relativePath} holds ${shortHash(servedHash)}, but vendor/packages.json records ${shortHash(recorded.sha256)}`)
		}
	}

	for (const [name, entry] of Object.entries(manifest)) {
		for (const relativePath of Object.keys(entry.files)) {
			if (!existsSync(join(servedDir, name, relativePath))) {
				problems.push(`dist/vendor/${name}/${relativePath} is listed in vendor/packages.json but missing from the served tree`)
			}
		}
	}

	return { problems, files: files.length }
}

function writeVendoredManifest(copied) {
	const packages = new Map()
	for (const target of copied.values()) {
		const entry = packages.get(target.packageName) ?? { version: target.version, files: new Map() }
		entry.files.set(target.relativePath, { source: target.sourceRelativePath, sha256: sha256File(target.destination) })
		packages.set(target.packageName, entry)
	}
	const sorted = {}
	for (const name of [...packages.keys()].sort((left, right) => left.localeCompare(right))) {
		const entry = packages.get(name)
		if (entry === undefined) continue
		const files = {}
		for (const relativePath of [...entry.files.keys()].sort((left, right) => left.localeCompare(right))) {
			const record = entry.files.get(relativePath)
			if (record === undefined) continue
			files[relativePath] = { source: record.source, sha256: record.sha256 }
		}
		sorted[name] = { version: entry.version, files }
	}
	writeFileSync(VENDORED_PACKAGES_FILE, `${JSON.stringify({ packages: sorted }, null, 2)}\n`)
	return Object.keys(sorted).length
}

function main() {
	rmSync(VENDOR_DIR, { recursive: true, force: true })
	mkdirSync(VENDOR_DIR, { recursive: true })

	const { importMap, copied } = collectClosure()
	const problems = verifyImportMap(importMap, [VENDOR_DIR, SOURCE_DIR], ROOT)
	if (problems.length > 0) {
		console.error('vendor: import map is incomplete')
		for (const problem of problems) console.error(`  ${problem}`)
		process.exit(1)
	}

	// The manifest is written before the import map, and the tree it describes is checked before the import map exists, so a vendored tree that disagrees with the installed packages leaves no import map behind for anything to load.
	const packageCount = writeVendoredManifest(copied)
	const verification = verifyVendoredTree(ROOT)
	if (verification.problems.length > 0) {
		rmSync(VENDORED_PACKAGES_FILE, { force: true })
		console.error('vendor: the vendored tree does not match package.json or node_modules, so no import map was written')
		for (const problem of verification.problems) console.error(`  ${problem}`)
		console.error('vendor: fix what is listed, then run "bun run setup" again')
		process.exit(1)
	}

	const sorted = Object.fromEntries([...importMap].sort(([left], [right]) => left.localeCompare(right)))
	writeFileSync(IMPORT_MAP_FILE, `${JSON.stringify({ imports: sorted }, null, 2)}\n`)

	const bytes = [...copied.values()].reduce((total, target) => total + statSync(target.destination).size, 0)
	console.log(`vendor: ${copied.size} files from ${packageCount} packages (${bytes} bytes)`)
	console.log(`vendor: import map has ${importMap.size} specifiers`)
	console.log(`vendor: ${verification.files} files and ${packageCount} package versions recorded in vendor/packages.json`)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main()
}
