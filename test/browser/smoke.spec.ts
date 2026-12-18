import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { PORT } from '../../playwright.config.js'
import { FIXTURE_NAME, submitName, watchForErrors } from './harness.js'

// The embedding document's origin: a second port on the same host.
const EMBEDDING_ORIGIN = `http://127.0.0.1:${PORT + 1}`
const EMBEDDING_URL = `${EMBEDDING_ORIGIN}/`
const FRAMED_HEADING = 'GWEI and ENSv1 renewer and record editor'

test('the page loads with no console or page errors and renders the heading', async ({ page }) => {
	const failures = watchForErrors(page)
	page.on('requestfailed', (request) => {
		failures.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`)
	})

	await page.goto('/')

	await expect(page.locator('h1')).toHaveText(FRAMED_HEADING)
	await expect(page.locator('main.app')).toBeVisible()

	expect(failures).toEqual([])
})

// The tabbed shell's structure in one place: the whole tabbed area is off the page until a name is submitted.
test('the tabbed shell appears on a submitted name with one strip, three tabs in order and one selected panel', async ({ page }) => {
	const failures = watchForErrors(page)

	await page.goto('/')

	// No name has been read, so there is no strip, no panel and no notice to show: the page is its heading, its wallet bar and its name box.
	await expect(page.getByRole('tablist')).toHaveCount(0)
	await expect(page.getByRole('tabpanel')).toHaveCount(0)
	await expect(page.locator('.tabs')).toHaveCount(0)

	// No wallet is installed, so the submit starts no read and each panel renders its gate.
	await submitName(page, FIXTURE_NAME)

	const strip = page.getByRole('tablist')
	await expect(strip).toHaveCount(1)
	const tabs = strip.getByRole('tab')
	await expect(tabs).toHaveCount(3)
	await expect(tabs.nth(0)).toHaveAccessibleName(/^Renew\b/)
	await expect(tabs.nth(1)).toHaveAccessibleName(/^Reverse\b/)
	await expect(tabs.nth(2)).toHaveAccessibleName(/^Records\b/)
	await expect(strip.getByRole('tab', { selected: true })).toHaveCount(1)
	await expect(page.getByRole('tabpanel')).toHaveCount(1)

	// The frame takes the width the viewport gives it: a max-width would re-cap the page column the full-width layout removed.
	await expect(page.locator('main.app')).toHaveCSS('max-width', 'none')

	expect(failures).toEqual([])
})

function embeddingDocument(framedUrl: string): string {
	return `<!doctype html>\n<html lang="en">\n  <head><meta charset="utf-8"><title>embedding document</title></head>\n  <body><iframe id="served" src="${framedUrl}" title="the served page"></iframe></body>\n</html>\n`
}

// The frame's own response is answered by a route with the document the dev server just returned.
async function serveEmbeddingDocument(page: Page, framedUrl: string, framedDocument: string): Promise<void> {
	await page.route((url) => url.href === framedUrl, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: framedDocument }))
	await page.route((url) => url.origin === EMBEDDING_ORIGIN, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: embeddingDocument(framedUrl) }))
	await page.goto(EMBEDDING_URL)
}

// Both origins are read back from the documents themselves rather than assumed.
test('the served page sends no framing header and renders inside a frame from another origin', async ({ page }) => {
	const response = await page.goto('/')
	const headers = response?.headers()

	expect(headers?.['content-security-policy']).toBeUndefined()
	expect(headers?.['x-frame-options']).toBeUndefined()

	const servedUrl = page.url()
	const servedOrigin = new URL(servedUrl).origin
	const servedDocument = await page.request.get(servedUrl)
	expect(servedDocument.ok(), `the dev server answered ${servedUrl} with ${servedDocument.status()}, so there is no served page to embed`).toBe(true)
	await serveEmbeddingDocument(page, servedUrl, await servedDocument.text())

	const embeddingOrigin = await page.evaluate(() => location.origin)
	expect(embeddingOrigin, `the embedding document is on ${embeddingOrigin}, the served page's own origin, so the frame it holds is same-origin and this case proves nothing about being embedded by another origin`).not.toBe(servedOrigin)

	await expect(page.frameLocator('#served').locator('h1')).toHaveText(FRAMED_HEADING)

	const framed = page.frames().find((frame) => frame.url() === servedUrl)
	if (framed === undefined) throw new Error(`no frame in the embedding document is on ${servedUrl}, so the page was not framed at all`)
	expect(await framed.evaluate(() => location.origin)).toBe(servedOrigin)
})
