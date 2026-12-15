import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { htmlTags, type HtmlTag } from '../../scripts/served-tree.mjs'
import { requireBuiltDist } from './built-dist.js'
import { repoRoot } from './repo-root.js'

const ROOT = repoRoot(import.meta.url)
const SOURCE_PAGE_PATH = join(ROOT, 'src', 'index.html')

const COMMENT = /<!--[\s\S]*?-->/g
const INLINE_IMPORT_MAP = /<script type="importmap">([\s\S]*?)<\/script>/

const EXTENSION_SCHEMES = ['chrome-extension:', 'moz-extension:', 'safari-web-extension:']

// `script-src-elem` is why this list is pinned: it overrides `script-src` for script elements, so `'self'` there re-breaks every wallet and `*` or `https:` there admits remote script, while the pinned `script-src` line itself stays untouched.
// `script-src-attr` is a deliberate member rather than an accident of that rule: it governs inline event-handler attributes and never a `<script>` element, so `'none'` there refuses nothing a wallet needs and refuses the handler attributes that `'unsafe-inline'` in `script-src` made executable again.
const DIRECTIVE_NAMES = ['base-uri', 'connect-src', 'default-src', 'font-src', 'form-action', 'frame-src', 'img-src', 'manifest-src', 'media-src', 'object-src', 'script-src', 'script-src-attr', 'style-src', 'worker-src']

// The consequence the checks below protect, stated once so every failure message carries it: a contributor who reads only the failing assertion must see why the permissive directive is deliberate.
const WALLET_INJECTION = 'a wallet extension injects its EIP-1193 provider into this page as a script element, so a script-src that refuses that script leaves most users with no window.ethereum and no way to sign: the page still renders and looks fine, so the shape that matters is the silent one — a hash or a nonce that still admits the inline import map and, changing inline checks only, breaks every wallet that injects its provider inline while a wallet that serves its provider from its extension origin keeps working, and a script-src-elem that re-tightens script elements without touching this line. These assertions catch that shape from the directive alone, without a browser; a hash or a nonce that does not admit the import map is loud instead, because the browser then ignores \'unsafe-inline\', reports the blocked import map as a console error and a failed module resolution, and fails the appended inline provider script as well'

// The attribute names a browser and this file would resolve differently when a tag repeats them: the browser keeps the first, a map keeps the last.
const FIRST_WINS_ATTRIBUTES: ReadonlySet<string> = new Set(['content', 'http-equiv'])

function readBuiltPage(): string {
	return readFileSync(requireBuiltDist(import.meta.url, 'index.html'), 'utf8')
}

// The page's own comment block sits directly above the real policy meta, so a policy quoted in a comment would be read as the enforced one unless comments are removed first.
function withoutComments(html: string): string {
	return html.replace(COMMENT, '')
}

// One tag's attributes, by the name each carries: `http-equiv` is recognised whatever its case, wherever it sits in the tag, and however its value is quoted.
// A repeated `content` or `http-equiv` fails here instead of resolving: a browser keeps the first of the two, so a meta carrying a strict policy first and a permissive one second would have this file reading the permissive one while the browser enforced the strict one — exactly the re-tightening these checks exist to catch, read backwards.
function attributesOf(tag: HtmlTag): ReadonlyMap<string, string> {
	const attributes = new Map<string, string>()
	for (const attribute of tag.attributes) {
		if (FIRST_WINS_ATTRIBUTES.has(attribute.name) && attributes.has(attribute.name)) {
			assert.fail(`a tag carries ${attribute.name} twice, and a browser keeps the first of the two while this file would read the last, so a policy written that way is not the policy the browser enforces: <${tag.name} ${tag.attributes.map((named) => `${named.name}="${named.value}"`).join(' ')}>`)
		}
		attributes.set(attribute.name, attribute.value)
	}
	return attributes
}

// A browser enforces each policy meta it is given, including one written with its attributes in another order, in another case, or in single quotes.
function cspPolicies(html: string): readonly string[] {
	const policies: string[] = []
	for (const tag of htmlTags(withoutComments(html))) {
		if (tag.name !== 'meta') continue
		const attributes = attributesOf(tag)
		if ((attributes.get('http-equiv') ?? '').toLowerCase() !== 'content-security-policy') continue
		policies.push(attributes.get('content') ?? '')
	}
	return policies
}

// A script element carrying a `src` is fetched from another address rather than assembled from the page's bytes, so only a script with no `src` is code the page supplies.
function inlineScripts(html: string): readonly string[] {
	const scripts: string[] = []
	for (const tag of htmlTags(withoutComments(html))) {
		if (tag.name !== 'script') continue
		if (tag.attributes.some((attribute) => attribute.name === 'src')) continue
		scripts.push(tag.text)
	}
	return scripts
}

function readPolicy(html: string): string {
	const policy = cspPolicies(html)[0]
	assert.ok(policy !== undefined, 'the built page has no Content-Security-Policy meta')
	assert.ok(policy.length > 0, 'the Content-Security-Policy meta is empty')
	return policy
}

// Every policy meta the page carries, counted rather than read: `readPolicy` takes the first match, so a second policy would be enforced by the browser and invisible here.
function cspMetaCount(html: string): number {
	return cspPolicies(html).length
}

// The referrer meta's attributes, read the way every other meta here is read: a reordered or single-quoted tag is the same tag to a browser, so a literal spelling would report a missing meta for a page whose policy is fine, and a meta with no `content` is reported as such rather than as absent.
function referrerAttributes(html: string): ReadonlyMap<string, string> | null {
	for (const tag of htmlTags(withoutComments(html))) {
		if (tag.name !== 'meta') continue
		const attributes = attributesOf(tag)
		if ((attributes.get('name') ?? '').toLowerCase() === 'referrer') return attributes
	}
	return null
}

function directives(policy: string): readonly (readonly string[])[] {
	return policy.split(';').map((part) => part.trim().split(/\s+/).filter((token) => token.length > 0)).filter((tokens) => tokens.length > 0)
}

function directive(policy: string, name: string): readonly string[] | null {
	for (const tokens of directives(policy)) {
		if (tokens[0] === name) return tokens.slice(1)
	}
	return null
}

// The directive names the policy carries, sorted, because order between directives means nothing and the set decides which of them override which.
function directiveNames(policy: string): readonly string[] {
	return directives(policy).map((tokens) => tokens[0]).filter((name) => name !== undefined).sort()
}

function injectedImportMap(html: string): string {
	const importMap = html.match(INLINE_IMPORT_MAP)
	assert.ok(importMap !== null, 'the built page has no inline import map')
	const contents = importMap[1]
	assert.ok(contents !== undefined && contents.length > 0, 'the inline import map is empty')
	return contents
}

// The regression guard for the reported bug: wallets could not inject their provider, and adding the one hash from the console message would have fixed one extension and no other.
test('script-src is pinned to \'self\', \'unsafe-inline\', and the three extension schemes', () => {
	const sources = directive(readPolicy(readBuiltPage()), 'script-src')
	assert.ok(sources !== null, 'the built page has no script-src directive')

	assert.ok(sources.includes("'unsafe-inline'"), `script-src must carry 'unsafe-inline' so a wallet's inline provider script runs: ${WALLET_INJECTION}`)
	for (const source of sources) {
		assert.equal(/^'(sha256|sha384|sha512|nonce)-/.test(source), false, `script-src carries ${source}, and any hash or nonce in the directive makes the browser ignore 'unsafe-inline': ${WALLET_INJECTION}`)
	}
	assert.equal(sources.includes("'strict-dynamic'"), false, `script-src carries 'strict-dynamic', which also makes the browser ignore 'unsafe-inline': ${WALLET_INJECTION}`)
	for (const scheme of EXTENSION_SCHEMES) {
		assert.ok(sources.includes(scheme), `script-src must list ${scheme} for a wallet that serves its provider from its own extension origin: ${WALLET_INJECTION}`)
	}

	assert.deepEqual(sources, ["'self'", "'unsafe-inline'", ...EXTENSION_SCHEMES], `script-src is deliberately no wider than wallet injection requires and no narrower than it allows: ${WALLET_INJECTION}`)
})

// The tightening that accompanies the permissive `script-src` directive: under `'unsafe-inline'` an inline event-handler attribute is executable again, and this directive takes that back without touching a `<script>` element, which is the only thing a wallet's injection needs.
test('inline event-handler attributes are refused', () => {
	const policy = readPolicy(readBuiltPage())
	assert.deepEqual(directive(policy, 'script-src-attr'), ["'none'"], "script-src-attr must be 'none': it governs inline event-handler attributes only and never a <script> element, so it cannot refuse a wallet's provider script, and the app attaches every listener through addEventListener (hyperapp), so it needs no inline handler")
})

// The policy's shape, which no per-directive assertion above can see: a browser enforces every policy meta it is given, and a script directive other than `script-src` takes precedence over it for the elements it governs.
test('the page carries exactly one Content-Security-Policy meta', () => {
	const count = cspMetaCount(readBuiltPage())
	assert.equal(count, 1, `the built page carries ${count} Content-Security-Policy metas, and a browser enforces all of them at once, so a second and tighter policy re-breaks every wallet while the assertions here keep passing because they read the first meta only: ${WALLET_INJECTION}`)
})

// The count above reads the one real page, which writes its policy one way; this fixture is what proves the count sees the spellings a browser enforces and a literal string match missed, and that a policy quoted in a comment is not read as the enforced one.
test('a second policy is counted whatever its attribute order, case and quoting, and a commented policy is not', () => {
	const page = [
		"<!-- <meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'\"> -->",
		"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'\">",
		"<meta content=\"script-src 'none'\" HTTP-EQUIV='Content-Security-Policy'>",
	].join('\n')

	assert.equal(cspMetaCount(page), 2)
	assert.deepEqual(cspPolicies(page), ["default-src 'self'", "script-src 'none'"])
})

// The count and the policy are both read through `attributesOf`, so its two hazards are decided here rather than by whichever value happens to win.
test('a policy meta repeating content or http-equiv is rejected instead of read', () => {
	const repeatedContent = '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'" content="script-src \'self\' \'unsafe-inline\'">'
	const repeatedEquiv = '<meta http-equiv="Content-Security-Policy" http-equiv="Content-Security-Policy" content="script-src \'none\'">'

	assert.throws(() => cspPolicies(repeatedContent), /carries content twice/, 'a second content attribute is the policy this file would read and never the one the browser enforces, and a browser keeps the first of the two')
	assert.throws(() => cspPolicies(repeatedEquiv), /carries http-equiv twice/)
})

test('a quoted > inside an attribute value does not end the meta tag', () => {
	const page = "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'self' a>b\">"

	assert.deepEqual(cspPolicies(page), ["script-src 'self' a>b"], 'a tag truncated at the > inside a quoted value loses every attribute after it, and a lost content attribute reads as an empty policy')
})

// Pinned as a set because a directive is added or removed without touching any other line: `script-src-elem` is the dangerous addition, since it governs script elements in place of `script-src`.
test('the policy carries exactly the directives it pins, and no other', () => {
	const names = directiveNames(readPolicy(readBuiltPage()))
	assert.deepEqual(names, DIRECTIVE_NAMES, `the policy carries a directive this file does not know about, and a script directive other than script-src overrides it for the elements it names: script-src-elem as 'self' re-breaks every wallet, and as * or https: admits remote script, with the pinned script-src line still in place — a new directive has to be a deliberate change to this assertion and to docs/DESIGN.md ("Page policy"): ${WALLET_INJECTION}`)
})

// The build copies the page through, so the policy a reader edits in `src/` is the policy the browser enforces.
test('the built page carries the policy checked in at src/index.html', () => {
	assert.equal(readPolicy(readBuiltPage()), readPolicy(readFileSync(SOURCE_PAGE_PATH, 'utf8')))
})

test('the built page still carries the import map the build injects', () => {
	assert.ok(injectedImportMap(readBuiltPage()).includes('"imports"'))
})

// The one place a new inline script can appear without any directive changing: `'unsafe-inline'` puts nothing in front of a script written into the page's own bytes, and the old hash was what refused every inline script except the import map at runtime.
test('the built page carries the import map as its only inline script', () => {
	const page = readBuiltPage()
	const scripts = inlineScripts(page)
	assert.deepEqual(scripts, [injectedImportMap(page)], `the built page carries ${scripts.length} inline scripts and the import map the build injects is the only one it may carry, because script-src carries 'unsafe-inline' and the browser runs every other: an inline script has to be a deliberate change to this assertion and to docs/DESIGN.md ("Page policy")`)
})

test('src/index.html carries no inline script of its own', () => {
	const scripts = inlineScripts(readFileSync(SOURCE_PAGE_PATH, 'utf8'))
	assert.deepEqual(scripts, [], `src/index.html carries ${scripts.length} inline scripts, and script-src carries 'unsafe-inline', so the built page runs every one of them: the import map is the build's to inject at its placeholder, and no other inline script belongs on the page`)
})

test('the directives outside the wallet paths stay at self or none, and eval stays blocked', () => {
	const policy = readPolicy(readBuiltPage())

	assert.equal(/unsafe-eval/.test(policy), false)
	assert.deepEqual(directive(policy, 'default-src'), ["'self'"])
	assert.deepEqual(directive(policy, 'style-src'), ["'self'"])
	assert.deepEqual(directive(policy, 'img-src'), ["'self'"])
	assert.deepEqual(directive(policy, 'font-src'), ["'self'"])
	assert.deepEqual(directive(policy, 'manifest-src'), ["'none'"])
	assert.deepEqual(directive(policy, 'media-src'), ["'none'"])
	assert.deepEqual(directive(policy, 'object-src'), ["'none'"])
	assert.deepEqual(directive(policy, 'worker-src'), ["'none'"])
	assert.deepEqual(directive(policy, 'base-uri'), ["'none'"])
	assert.deepEqual(directive(policy, 'form-action'), ["'none'"])
})

// These two are intentionally wider than the rest: a provider script admitted into this page goes on to make the wallet's own network calls, and some wallets render a signing prompt in a frame the injected provider creates, over hosts the page cannot name in advance, so a policy that blocked either would break signing in wallets this app supports.
// `*` matches network schemes only, so neither directive admits an extension-origin URL.
// With `'unsafe-inline'` in `script-src`, a script that does run here can send what it can read to any host, so the ban on sinks is what keeps such a script from existing rather than anything about where its data could go.
test('the two wallet-facing directives are permissive, and no further', () => {
	const policy = readPolicy(readBuiltPage())

	assert.deepEqual(directive(policy, 'connect-src'), ['*'])
	assert.deepEqual(directive(policy, 'frame-src'), ['*'])
})

test('the page sends no referrer', () => {
	const attributes = referrerAttributes(readBuiltPage())
	assert.ok(attributes !== null, 'the built page has no referrer policy meta')
	assert.equal(attributes.get('content'), 'no-referrer', 'the referrer meta carries no content="no-referrer"')
})

// The page writes its referrer meta one way, so a reader that matched that spelling reported a missing meta for the same policy written another way; these fixtures are what prove the reader above resolves a browser's other spellings, and reports a meta with no content as one rather than as absent.
test('the referrer meta is read whatever its attribute order and quoting', () => {
	const reordered = '<meta content="no-referrer" name="referrer">'
	const singleQuoted = "<meta name='referrer' content='no-referrer'>"
	const absent = '<meta name="referrer">'

	assert.equal(referrerAttributes(reordered)?.get('content'), 'no-referrer')
	assert.equal(referrerAttributes(singleQuoted)?.get('content'), 'no-referrer')
	assert.equal(referrerAttributes(absent)?.get('content'), undefined)
})
