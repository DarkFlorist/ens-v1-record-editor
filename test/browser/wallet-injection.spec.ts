import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// A wallet extension puts its EIP-1193 provider in the page's main world, and the usual way is a script element the extension creates and appends.
// The scripted wallet the other specs install reaches the page through `addInitScript`, which runs outside the page's policy, so these two cases are the only ones that exercise the path a real extension must take.
// The provider script here sets one global instead of a provider: what is under test is the page's policy, not the provider.

declare global {
	interface Window {
		__injected?: boolean
		__policyViolations?: string[]
	}
}

const INLINE_PROVIDER = 'window.__injected = true'
const INLINE_REFUSAL = 'The page blocked the inline provider script a wallet extension injects, so window.ethereum is never set and the app cannot connect to any wallet'
const EXTENSION_PROVIDER_URL = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/provider.js'
const EXTENSION_REFUSAL = 'The policy reported a violation for the provider script a wallet serves from its own extension URL, so a wallet whose provider is a file rather than an inline script cannot connect'
const REFUSED_PROVIDER_URL = 'https://example.invalid/provider.js'
const CONTROL_REFUSAL = 'The same page did not report exactly one script-src or script-src-elem violation for the https: script it refuses, so the record of violations is not live and the empty list for the extension URL proves nothing'

// The page defines no `script-src-elem` directive, so which name a browser reports here depends on whether it names the effective directive or the operative one; either name means the script element was refused.
// The claim the control makes is therefore about there being one violation naming this URL rather than none, which is the difference the extension case depends on.
const REFUSED_PROVIDER_DIRECTIVES = ['script-src', 'script-src-elem']
const REFUSED_PROVIDER_VIOLATIONS = REFUSED_PROVIDER_DIRECTIVES.map((directive) => `${directive} blocked ${REFUSED_PROVIDER_URL}`)

// Every refusal the page reports, readable from the test afterwards, so a failure names the directive that blocked the injection instead of only a missing global.
// The listener is an init script rather than an evaluation after `goto`, because it has to be in place before the document's own scripts run: a violation the page's load produces is refused by the browser before a later evaluation could record it, and it would otherwise leave the assertions below passing over a policy that had already refused something.
async function recordPolicyViolations(page: Page): Promise<void> {
	await page.addInitScript(() => {
		window.__policyViolations = []
		document.addEventListener('securitypolicyviolation', (event) => {
			window.__policyViolations?.push(`${event.violatedDirective} blocked ${event.blockedURI}`)
		})
	})
}

async function readPolicyViolations(page: Page): Promise<readonly string[]> {
	return page.evaluate(() => window.__policyViolations ?? [])
}

function appendExternalScript(page: Page, src: string): Promise<'load' | 'error'> {
	return page.evaluate((url) => new Promise<'load' | 'error'>((resolve) => {
		const script = document.createElement('script')
		script.src = url
		script.addEventListener('load', () => resolve('load'))
		script.addEventListener('error', () => resolve('error'))
		document.head.append(script)
	}), src)
}

test('a wallet that injects its provider as an inline script reaches the page', async ({ page }) => {
	await recordPolicyViolations(page)
	await page.goto('/')

	const injected = await page.evaluate((source) => {
		const script = document.createElement('script')
		script.textContent = source
		document.head.append(script)
		return window.__injected === true
	}, INLINE_PROVIDER)

	const violations = await readPolicyViolations(page)
	expect(injected, `${INLINE_REFUSAL}: ${violations.join('; ') || 'no violation was reported'}`).toBe(true)
	expect(violations).toEqual([])
})

// The extension named here is not installed, so its load fails whether the URL is admitted or refused, and the assertion records only that the browser reported no `securitypolicyviolation`.
// The control that follows is what turns that absence into a difference: the same page loads a `https:` script the policy refuses, and the browser must report exactly one violation, reported as `script-src` or `script-src-elem` and naming the refused URL, so a page whose violation record is dead fails the control rather than passing this case vacuously.
test('a script element from an extension URL reports no policy violation', async ({ page }) => {
	await recordPolicyViolations(page)
	await page.goto('/')

	const extensionOutcome = await appendExternalScript(page, EXTENSION_PROVIDER_URL)
	const extensionViolations = await readPolicyViolations(page)
	expect(extensionOutcome).toBe('error')
	expect(extensionViolations, EXTENSION_REFUSAL).toEqual([])

	const refusedOutcome = await appendExternalScript(page, REFUSED_PROVIDER_URL)
	const refusedViolations = await readPolicyViolations(page)
	expect(refusedOutcome).toBe('error')
	expect(refusedViolations, CONTROL_REFUSAL).toHaveLength(1)
	expect(REFUSED_PROVIDER_VIOLATIONS, CONTROL_REFUSAL).toContain(refusedViolations[0] ?? '')
})
