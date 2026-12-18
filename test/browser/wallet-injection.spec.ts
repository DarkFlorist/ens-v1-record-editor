import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// The scripted wallet the other specs install reaches the page through `addInitScript`.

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

// The page defines no `script-src-elem` directive.
const REFUSED_PROVIDER_DIRECTIVES = ['script-src', 'script-src-elem']
const REFUSED_PROVIDER_VIOLATIONS = REFUSED_PROVIDER_DIRECTIVES.map((directive) => `${directive} blocked ${REFUSED_PROVIDER_URL}`)

// The listener is an init script rather than an evaluation after `goto`.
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

// The control that follows is what turns that absence into a difference.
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
