import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { curatedRecordFields } from '../../src/ens/records.js'
import { formatAddress } from '../../src/ui/address.js'
import { DEFAULT_OWNER, FIXTURE_ACCOUNT, FIXTURE_NAME as NAME, NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL, NO_WALLET_SENTENCE, ethRecords, ethRenewal, everyTabsCalls, installMockWallet, openTab, primaryName, primaryRpcScript, releaseCalls, releaseSends, revealTabArea, submitName, tab, tabPanel, walletScript } from './harness.js'
import type { TabLabel } from './harness.js'

const WIDE = { width: 1600, height: 900 }
const TIGHT = { width: 1280, height: 800 }
const NARROW = { width: 360, height: 640 }
// The floor `body { min-width: 18.75rem }` declares at the root's 16px, which the sheet and docs/STYLE.md, section 9.9 both state as 300 CSS px.
const FLOOR = { width: 300, height: 640 }
const BELOW_FLOOR = { width: 250, height: 640 }
const TABS_IN_ORDER: readonly TabLabel[] = ['Renew', 'Reverse', 'Records']
// The marks the Records panel holds while its read runs: one in each curated row's value slot, which is every curated field, the coins the name holds no value for included, and none in the region above them, whose line would stop taking space when the answer landed.
const CURATED_VALUES = curatedRecordFields().length
// The floor `src/styles.css` declares for a control and `docs/STYLE.md` states for it: `min-height: 2.5rem` at a 16 CSS px root, so a sheet cut to a smaller figure fails here instead of passing because the smaller figure still clears the WCAG minimum below.
const DECLARED_CONTROL_FLOOR_PX = 40
// WCAG 2.2's target size (minimum): the separate bar the sheet's own floor has to clear, written here because it is the one figure no stylesheet declares.
const MIN_TARGET_PX = 24
// The size a browser sets when a page names none: the floor the page's own base text has to sit above, so a case states that the text grew rather than repeating the figure it grew to.
const BROWSER_DEFAULT_TEXT_PX = 16

const OWNER_CHECKSUMMED = formatAddress(DEFAULT_OWNER)
// The longest coin type the adder accepts: `parseCoinType` refuses anything above this, so it is the widest value the field's cap has to show.
const LONGEST_COIN_TYPE = '4294967295'
// The address a record holds when it was never set, which is the first step's own subject in the Reverse tab.
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
// One stored coin address per curated coin type, in the bytes its own format holds: a version byte and a 20-byte payload for base58check, and 32 bytes for Solana.
const BTC_BYTES = `0x00${'11'.repeat(20)}`
const SOL_BYTES = `0x${'11'.repeat(32)}`

type Box = {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
	readonly right: number
}

type ScrollMetrics = {
	readonly clientWidth: number
	readonly scrollWidth: number
}

type FrameMetrics = {
	readonly box: Box
	readonly clientWidth: number
	readonly paddingLeft: number
	readonly paddingRight: number
	readonly contentWidth: number
}

async function boxOf(locator: Locator, what: string): Promise<Box> {
	const box = await locator.boundingBox()
	if (box === null) throw new Error(`${what} is not on screen, so its geometry cannot be read`)
	return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.x + box.width }
}

async function scrollMetrics(page: Page): Promise<ScrollMetrics> {
	return page.evaluate(() => {
		const root = document.scrollingElement ?? document.documentElement
		return { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth }
	})
}

async function frameMetrics(page: Page, locator: Locator = page.locator('main.app'), what = 'the page frame'): Promise<FrameMetrics> {
	const box = await boxOf(locator, what)
	const measured = await locator.evaluate((element) => {
		const style = getComputedStyle(element)
		const root = document.scrollingElement ?? document.documentElement
		const paddingLeft = Number.parseFloat(style.paddingLeft)
		const paddingRight = Number.parseFloat(style.paddingRight)
		return { clientWidth: root.clientWidth, paddingLeft, paddingRight, contentWidth: element.clientWidth - paddingLeft - paddingRight }
	})
	return { box, ...measured }
}

// A wrapping row's items are read as boxes rather than as declared sizes, so a case states where the items ended up and never how wide a rule said they would be.
async function itemBoxes(locator: Locator): Promise<readonly Box[]> {
	return locator.evaluateAll((elements) =>
		elements.map((element) => {
			const rect = element.getBoundingClientRect()
			return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right }
		}),
	)
}

type ButtonTarget = {
	readonly height: number
	readonly minHeight: number
}

// A control's floor is read from the rendered control rather than restated here: the box a reader presses is measured against the minimum height the sheet gives it, so a change to that figure needs no change in this file.
async function buttonTargets(page: Page): Promise<readonly ButtonTarget[]> {
	return page.locator('button.button').evaluateAll((elements) =>
		elements.map((element) => ({ height: element.getBoundingClientRect().height, minHeight: Number.parseFloat(getComputedStyle(element).minHeight) })),
	)
}

async function fontSizeOf(locator: Locator, what: string): Promise<number> {
	const size = await locator.evaluate((element) => getComputedStyle(element).fontSize)
	const pixels = Number.parseFloat(size)
	if (Number.isNaN(pixels)) throw new Error(`${what} reports no font size, so its text cannot be measured`)
	return pixels
}

// A strip that renders as one row reports one top edge and a strip that wrapped reports more, which is the reading that says whether a set of boxes shares a line.
function rowCount(boxes: readonly Box[]): number {
	return new Set(boxes.map((box) => Math.round(box.y))).size
}

// Two boxes share a line when their vertical extents overlap: the entry's box and the button beside it are centred against each other, so they occupy one row without sharing a top edge.
function sharesLine(a: Box, b: Box): boolean {
	return a.y < b.y + b.height && b.y < a.y + a.height
}

function columnCount(boxes: readonly { readonly x: number }[]): number {
	return new Set(boxes.map((box) => Math.round(box.x))).size
}

// A tab is two runs of text, the name and the phrase under it, and the strip is drawn so that both stay on one line at every width at or above the page's floor: the size falls with the strip instead, which is the reading a wrap fails.
async function expectTabTextOneLine(page: Page, width: number): Promise<void> {
	for (const name of TABS_IN_ORDER) {
		expect(await lineCount(tab(page, name).locator('.tabs__name')), `the ${name} name is one line at ${width}px`).toBe(1)
		expect(await lineCount(tab(page, name).locator('.tabs__sublabel')), `the ${name} sub-label is one line at ${width}px`).toBe(1)
	}
}

async function tabBoxes(page: Page): Promise<readonly Box[]> {
	const boxes: Box[] = []
	for (const name of TABS_IN_ORDER) boxes.push(await boxOf(tab(page, name), `the ${name} tab`))
	return boxes
}

// The three tabs take an equal share of the strip, and a sub-pixel rounding difference is the only difference allowed: the widths are read from the rendered boxes rather than from the flex rule that sets them.
function expectEqualWidths(boxes: readonly Box[]): void {
	const widths = boxes.map((box) => box.width)
	expect(Math.max(...widths) - Math.min(...widths), 'the three tabs take an equal share of the strip').toBeLessThanOrEqual(1)
}

// A run of text reports one client rect per line box it occupies when the rects are taken from a `Range` over its contents, which is how a case reads whether a word was broken to fit its box rather than merely wrapped between two words: a tab carries `overflow-wrap: break-word`, so a name too wide for its tab breaks inside the word instead of overflowing it.
// The element's own rects cannot answer that: `getClientRects` counts line boxes for an inline element alone, and `.tabs__name` is blockified by the flex tab around it, so its box is one rect however many lines it holds.
async function lineCount(locator: Locator): Promise<number> {
	return locator.evaluate((element) => {
		const range = document.createRange()
		range.selectNodeContents(element)
		return range.getClientRects().length
	})
}

// A button may grow with its label, but its box never falls below the floor the sheet gives it: that floor is the 40 CSS px the sheet and `docs/STYLE.md` both state, it clears the 24 CSS px WCAG 2.2 minimum, and both figures are read from the rendered control rather than from the stylesheet's text.
function expectClickableTargets(targets: readonly ButtonTarget[]): void {
	expect(targets.length, 'the page renders the buttons this case measures').toBeGreaterThan(0)
	for (const target of targets) {
		expect(target.height, 'every control is at least as tall as the minimum height the sheet declares for it').toBeGreaterThanOrEqual(target.minHeight - 0.5)
		expect(Math.abs(target.minHeight - DECLARED_CONTROL_FLOOR_PX), 'the floor is the figure the sheet and the docs state, not merely one above the WCAG minimum').toBeLessThanOrEqual(0.5)
		expect(target.minHeight, 'the declared floor clears the 24 CSS px WCAG 2.2 target size').toBeGreaterThanOrEqual(MIN_TARGET_PX)
	}
}

// The frame is the page's whole width: its box starts at the viewport's own edge, no rule caps it, and the content area left inside its padding is what the strip and the entry lay themselves out in.
test('the frame spans the viewport at 1600px with the strip and the entry on one row each', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await page.goto('/')
	await revealTabArea(page)
	const frame = await frameMetrics(page)

	expect(frame.box.x).toBe(0)
	expect(frame.box.width).toBeGreaterThanOrEqual(frame.clientWidth - 1)
	expect(frame.box.width).toBeLessThanOrEqual(frame.clientWidth + 1)
	expect(frame.paddingLeft).toBeGreaterThan(0)
	expect(frame.contentWidth, 'the page column is not re-capped inside the frame').toBeGreaterThan(frame.clientWidth / 2)

	const tabs = await tabBoxes(page)
	expect(rowCount(tabs), 'at 1600px the three tabs share one row').toBe(1)
	expectEqualWidths(tabs)
	for (const box of tabs) {
		expect(box.width, 'each tab takes its share of the full-width strip').toBeGreaterThan(frame.box.width / 6)
		expect(box.right).toBeLessThanOrEqual(frame.clientWidth + 1)
	}
	// A tab's name and the phrase under it are one line each here, because the strip has the room for the base step: the falloff below is what keeps that true as the window narrows.
	await expectTabTextOneLine(page, 1600)

	const entryInput = await boxOf(page.getByLabel(NAME_ENTRY_LABEL, { exact: true }), 'the name box')
	const submit = await boxOf(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true }), 'the name entry button')
	expect(sharesLine(entryInput, submit), 'at 1600px the name box and its button share one row').toBe(true)
	expect(submit.right).toBeLessThanOrEqual(frame.clientWidth + 1)
	expectClickableTargets(await buttonTargets(page))
})

// At 360px the strip still holds all three tabs on one row, each an equal third of it with the text sized to the width it has, while the entry's own row has more in it than the window holds and wraps: everything stays inside the window and both controls still work.
test('at 360px the page does not scroll sideways, the strip stays one row and the entry wraps', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await page.goto('/')
	await revealTabArea(page)
	// The reference the narrow type size is read against: the same tab name on a window with the room for the base step.
	const wideName = await fontSizeOf(tab(page, 'Renew').locator('.tabs__name'), 'the Renew tab name at 1600px')

	await page.setViewportSize(NARROW)
	const scrolling = await scrollMetrics(page)
	expect(scrolling.scrollWidth, 'the page must not scroll horizontally at 360px').toBeLessThanOrEqual(scrolling.clientWidth)

	const frame = await frameMetrics(page)
	expect(frame.box.x).toBe(0)
	expect(frame.box.width).toBeLessThanOrEqual(frame.clientWidth + 1)
	expect(frame.paddingLeft).toBeGreaterThan(0)

	const tabs = await tabBoxes(page)
	expect(rowCount(tabs), 'at 360px the three tabs share one row').toBe(1)
	expectEqualWidths(tabs)
	for (const box of tabs) {
		expect(box.x).toBeGreaterThanOrEqual(0)
		expect(box.right).toBeLessThanOrEqual(frame.clientWidth + 1)
	}
	// The tab name falls with the strip rather than overflowing its tab: the same text is smaller here than on the wide window.
	const narrowName = await fontSizeOf(tab(page, 'Renew').locator('.tabs__name'), 'the Renew tab name at 360px')
	expect(narrowName, 'the tab name is smaller at 360px than at 1600px').toBeLessThan(wideName)
	// The type falling is what keeps the pair on one line each: the sub-label is the longest run of text in the strip, and a tab a third of 360px cannot hold it at the wide window's size.
	await expectTabTextOneLine(page, 360)

	const label = await boxOf(page.getByText(NAME_ENTRY_LABEL, { exact: true }), 'the entry label')
	const entryInput = await boxOf(page.getByLabel(NAME_ENTRY_LABEL, { exact: true }), 'the name box')
	const submit = await boxOf(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true }), 'the name entry button')
	expect(rowCount([label, entryInput, submit]), 'the entry wraps rather than clipping at 360px').toBeGreaterThan(1)
	expect(submit.y, 'the wrapped button sits below the box it submits').toBeGreaterThanOrEqual(entryInput.y + entryInput.height - 1)
	for (const box of [label, entryInput, submit]) {
		expect(box.x).toBeGreaterThanOrEqual(0)
		expect(box.right).toBeLessThanOrEqual(frame.clientWidth + 1)
	}
	expectClickableTargets(await buttonTargets(page))

	// What wrapped is still reachable: a tab switches its panel and the entry takes and keeps a name.
	await tab(page, 'Records').click()
	await expect(tabPanel(page, 'Records')).toBeVisible()
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await submitName(page, NAME)
	await expect(entry).toHaveValue(NAME)
})

// The page has a floor as well as no cap: 300 CSS px is the narrowest window the layout is drawn for, and below it the column keeps that width and the document scrolls sideways rather than squashing the strip past the point where its tabs can be read.
test('the page column keeps its 300px floor below the narrowest supported width', async ({ page }) => {
	await page.setViewportSize(FLOOR)
	await page.goto('/')
	await revealTabArea(page)
	const atFloor = await scrollMetrics(page)
	const floorFrame = await frameMetrics(page)
	expect(atFloor.scrollWidth, 'at 300px the page fits the window it is drawn in').toBeLessThanOrEqual(atFloor.clientWidth)
	expect(floorFrame.box.width, 'at 300px the frame is the window').toBeLessThanOrEqual(atFloor.clientWidth + 1)

	const floorTabs = await tabBoxes(page)
	expect(rowCount(floorTabs), 'at 300px the three tabs share one row').toBe(1)
	expectEqualWidths(floorTabs)

	// The floor is the narrowest window the three tabs and the page's own controls are laid out legibly in, which is what the column keeps below it rather than squashing the strip; the strip's type falls to the scale's lowest step there, and that is what keeps the pair on one line each at 300px, which is the width the step is chosen for.
	for (const [index, name] of TABS_IN_ORDER.entries()) {
		const box = floorTabs[index]
		if (box === undefined) throw new Error(`the ${name} tab is not on screen, so its geometry cannot be read`)
		const label = tab(page, name).locator('.tabs__name')
		const sublabel = tab(page, name).locator('.tabs__sublabel')
		const nameBox = await boxOf(label, `the ${name} tab name`)
		expect(await lineCount(label), `the ${name} name is one whole word at the floor`).toBe(1)
		expect(await lineCount(sublabel), `the ${name} sub-label is one line at the floor`).toBe(1)
		expect(nameBox.right, `the ${name} name stays inside its tab at 300px`).toBeLessThanOrEqual(box.right + 1)
		const sublabelBox = await boxOf(sublabel, `the ${name} tab sub-label`)
		expect(sublabelBox.right, `the ${name} sub-label stays inside its tab at 300px`).toBeLessThanOrEqual(box.right + 1)
	}

	// Below the floor nothing shrinks: the column keeps the width it had at 300px, and the window scrolls sideways to reach it.
	await page.setViewportSize(BELOW_FLOOR)
	const below = await scrollMetrics(page)
	const belowFrame = await frameMetrics(page)
	expect(below.scrollWidth, 'below the floor the document scrolls sideways rather than shrinking further').toBeGreaterThan(below.clientWidth)
	expect(belowFrame.box.width, 'the page column keeps the floor width rather than squashing to the window').toBeGreaterThanOrEqual(299)
	expect(belowFrame.box.width, 'the page column is the floor width and no wider').toBeLessThanOrEqual(301)
	expect(belowFrame.box.width, 'the column is the width it had at 300px').toBeCloseTo(floorFrame.box.width, 0)

	const belowTabs = await tabBoxes(page)
	expect(rowCount(belowTabs), 'the strip is still one row below the floor').toBe(1)
	expectEqualWidths(belowTabs)
	expect(belowTabs.map((box) => Math.round(box.width)), 'the tabs keep the width they had at 300px').toEqual(floorTabs.map((box) => Math.round(box.width)))
})

// The bar names the connected account whole, and an address is 42 characters with no break opportunity in it, so the line is measured at the floor: the address's own span wraps it there rather than widening the bar or the document.
test('the wallet bar keeps the whole address inside the bar at the 300px floor', async ({ page }) => {
	await page.setViewportSize(FLOOR)
	await installMockWallet(page, walletScript())
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()

	const bar = page.getByRole('region', { name: 'Wallet' })
	const line = bar.locator('.wallet-bar__account')
	const address = line.locator('.panel__address')
	const metrics = await scrollMetrics(page)
	const barBox = await boxOf(bar, 'the wallet bar')
	const lineBox = await boxOf(line, 'the wallet bar account line')
	const addressBox = await boxOf(address, 'the connected address')

	expect(metrics.scrollWidth, 'the whole address does not widen the page at the floor').toBeLessThanOrEqual(metrics.clientWidth)
	expect(lineBox.right, 'the account line stays inside the bar').toBeLessThanOrEqual(barBox.right + 1)
	expect(addressBox.right, 'the address stays inside the line that names it').toBeLessThanOrEqual(lineBox.right + 1)
	await expect(address).toHaveText(formatAddress(FIXTURE_ACCOUNT))
})

// A resolved name is prose on the same line as the account, and a single-label name has no break opportunity in it however long the label is: the line breaks it anywhere, so a 63-character label cannot widen the document at the floor either.
const LONG_LABEL = 'a'.repeat(63)
const LONG_NAME = `${LONG_LABEL}.eth`

test('the wallet bar keeps a long resolved name inside the bar at the 300px floor', async ({ page }) => {
	await page.setViewportSize(FLOOR)
	await installMockWallet(page, walletScript(primaryRpcScript(primaryName({ ethName: LONG_NAME }))))
	await page.goto('/')
	// A reader's own name in the box keeps the connect from filling it and starting three tab reads, so this case measures the bar's line alone.
	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill('bob.eth')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()

	const bar = page.getByRole('region', { name: 'Wallet' })
	const line = bar.locator('.wallet-bar__account')
	await expect(line).toHaveText(`Connected as ${LONG_NAME} on Ethereum mainnet.`)
	const metrics = await scrollMetrics(page)
	const barBox = await boxOf(bar, 'the wallet bar')
	const lineBox = await boxOf(line, 'the wallet bar account line')

	expect(metrics.scrollWidth, 'a long resolved name does not widen the page at the floor').toBeLessThanOrEqual(metrics.clientWidth)
	expect(lineBox.right, 'the account line stays inside the bar').toBeLessThanOrEqual(barBox.right + 1)
	expect(await lineCount(line), 'a 63-character label breaks across lines rather than running on one row').toBeGreaterThan(1)
})

// A record row is one value read down rather than a column beside its neighbours: the label names the box, the box holds what the reader would write, and the line under it states what the chain holds, so each row closes the line it is on and takes the group's whole content width at every window.
// That is what the width buys now: every row takes the group's full content width at 1600px, at 360px and at the floor, so the page never scrolls sideways there, and the label, the box and the value line stay stacked in that order inside every row.
test('every record row takes a line of its own at the group\'s full width, at 1600px, at 360px and at the floor', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords({ coinAnswers: { '0': BTC_BYTES, '501': SOL_BYTES } }), primaryName())))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	const records = await openTab(page, 'Records')
	await expect(records.getByText(`On chain: ${OWNER_CHECKSUMMED}`)).toBeVisible()
	// A record group and its rows are a structural grouping with no role or label of their own, so this case reads them by their class, which is what the layout rule under test is written against.
	const group = records.locator('.records__group').first()
	const rows = group.locator('.records__row')
	expect(await rows.count(), 'the record group holds more than one address row to lay out').toBeGreaterThan(1)

	await expectRowsTakeWholeLines(page, group, rows, WIDE.width)

	// The three parts keep their order inside the row at every width: the label above the box it names, and the line stating what the chain holds under that box.
	const label = await boxOf(rows.first().locator('.renew__label'), "a record row's label")
	const field = await boxOf(rows.first().locator('.renew__input'), "a record row's box")
	const hint = await boxOf(rows.first().locator('.renew__hint'), "a record row's value line")
	expect(field.y, 'the box sits below the label that names it').toBeGreaterThanOrEqual(label.y + label.height - 1)
	expect(hint.y, 'the value line sits below the box it describes').toBeGreaterThanOrEqual(field.y + field.height - 1)

	// The row is compressed rather than left at the height the page's other text box takes, and the box still clears the WCAG 2.2 target minimum: the 40 CSS px floor the sheet declares is `.button`'s, and no rule in this sheet gives an input one.
	const nameField = await boxOf(page.getByLabel(NAME_ENTRY_LABEL, { exact: true }), 'the name box')
	expect(field.height, "a record row's box is shorter than the page's other text box").toBeLessThan(nameField.height)
	expect(field.height, "a record row's box still clears the 24 CSS px WCAG 2.2 target minimum").toBeGreaterThanOrEqual(MIN_TARGET_PX)

	await page.setViewportSize(NARROW)
	await expectRowsTakeWholeLines(page, group, rows, NARROW.width)
	await page.setViewportSize(FLOOR)
	await expectRowsTakeWholeLines(page, group, rows, FLOOR.width)
})

// One row per line, each as wide as the line it is on: the rows are read as rendered boxes and compared with the group's own content width, so a rule that put two on a line, or one at a share of the group, fails here rather than passing on a width the case did not mean.
async function expectRowsTakeWholeLines(page: Page, group: Locator, rows: Locator, width: number): Promise<void> {
	const metrics = await scrollMetrics(page)
	const boxes = await itemBoxes(rows)
	const content = (await frameMetrics(page, group, 'the record group')).contentWidth
	expect(metrics.scrollWidth, `the record rows must not scroll the page sideways at ${width}px`).toBeLessThanOrEqual(metrics.clientWidth)
	expect(columnCount(boxes), `at ${width}px every record row starts at the group's one left edge`).toBe(1)
	expect(rowCount(boxes), `at ${width}px every record row takes a line of its own`).toBe(boxes.length)
	for (const box of boxes) {
		expect(Math.abs(box.width - content), `at ${width}px a record row is the width of the line it is on`).toBeLessThanOrEqual(0.5)
		expect(box.right, `at ${width}px a record row stays inside the window`).toBeLessThanOrEqual(metrics.clientWidth + 1)
	}
}

// The page's base text is a step above the browser's own default rather than the default itself, so the prose, the notices, the tab names, the inputs and every control label all grew together. The control labels the page sets below that step are the record editor's, a row's and its adder's, which are measured at the foot of this case.
test('the base text is above the browser default and the control labels take it too', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await page.goto('/')
	await revealTabArea(page)
	const prose = await fontSizeOf(page.getByRole('tabpanel').getByText(NO_WALLET_SENTENCE), 'the panel sentence')
	const button = await fontSizeOf(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true }), 'the name entry button')
	const tabName = await fontSizeOf(tab(page, 'Renew').locator('.tabs__name'), 'the Renew tab name')
	const input = await fontSizeOf(page.getByLabel(NAME_ENTRY_LABEL, { exact: true }), 'the name box')
	const entryLabel = await fontSizeOf(page.locator('.name-entry__label'), "the entry's own label")

	expect(prose, 'ordinary prose is larger than the size a browser sets when a page names none').toBeGreaterThan(BROWSER_DEFAULT_TEXT_PX)
	expect(button, "a control's label is on the base step rather than a smaller one").toBe(prose)
	// The tab names and the inputs take the base size rather than a step of their own, so the page-wide increase reached them too.
	expect(tabName, 'a tab name is on the base step').toBe(prose)
	expect(input, 'an input is on the base step').toBe(prose)
	expect(entryLabel, "the entry's label is a control label, so it is on the base step too").toBe(prose)

	// The labels the panels render are control labels as well, and a name has to be read before they are on screen: the period field's label, a record row's label and an adder's label are measured once the flow that renders them has answered.
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	const periodLabel = await fontSizeOf(page.locator('.renew__field .renew__label'), "the renewal period's label")
	expect(periodLabel, "the period field's label is on the base step").toBe(prose)
	const records = await openTab(page, 'Records')
	const rowLabel = await fontSizeOf(records.locator('.records__row .renew__label').first(), "a record row's label")
	const rowHint = await fontSizeOf(records.locator('.records__row .renew__hint').first(), "a record row's value line")
	const adderLabel = await fontSizeOf(records.locator('.records__adder .renew__label').first(), "a record adder's label")
	// A record row's label and its adder's are the control labels the page sets below the base step: each is the caption over a box that takes a line of its own, and each reads on the secondary step, one below the prose around it.
	expect(rowLabel, "a record row's label reads a step below the prose it stands among").toBeLessThan(prose)
	expect(rowLabel, "a record row's label and its value line take the one secondary step").toBe(rowHint)
	expect(adderLabel, "an adder's label takes the step a record row's label does, because an adder stands in the group it adds to").toBe(rowLabel)
})

// The mark a wait is drawn with stops turning when the reader asks for no motion, and it stays on screen: the ring keeps the box its type token gives it and is still named, so the wait is drawn and announced without moving.
test('the pending spinner stops turning under reduced motion and stays a visible, named mark', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	const records = await openTab(page, 'Records')
	// The region states no line of this panel's read in either state, so the marks below it are the whole of the wait, and the region that would announce them is never the one flagged busy.
	await expect(records.locator('p.status[aria-live="polite"]')).toHaveText('')
	// The wait is stated value by value: the marks are one per curated row, so a reader watching the panel reads which values are outstanding rather than a mark alone.
	const marks = records.getByRole('img', { name: 'Loading' })
	await expect(marks).toHaveCount(CURATED_VALUES)
	const spinner = marks.first()
	await expect(spinner).toBeVisible()

	const style = await spinner.evaluate((element) => {
		const computed = getComputedStyle(element)
		return {
			animationName: computed.animationName,
			width: Number.parseFloat(computed.width),
			height: Number.parseFloat(computed.height),
			fontSize: Number.parseFloat(computed.fontSize),
			borderTopWidth: Number.parseFloat(computed.borderTopWidth),
			borderTopColor: computed.borderTopColor,
		}
	})
	expect(style.animationName, 'reduced motion stops the ring turning').toBe('none')
	// The ring is still drawn rather than hidden: it keeps a box one type token square and its own border.
	expect(style.width).toBeGreaterThan(0)
	expect(Math.abs(style.width - style.fontSize), 'the mark is sized in em, so it follows the type token of the line it fills').toBeLessThanOrEqual(0.5)
	expect(Math.abs(style.width - style.height), 'the mark is a circle rather than a box of another shape').toBeLessThanOrEqual(0.5)
	expect(style.borderTopWidth).toBeGreaterThan(0)
	expect(style.borderTopColor, 'the ring is drawn in the text colour rather than left invisible').not.toBe('rgba(0, 0, 0, 0)')

	await releaseCalls(page)
	await expect(marks).toHaveCount(0)
})

// The polite region a panel reads through is on the page from the panel's first render, and an empty one is clipped out of the visual flow rather than removed: a region that is not on the page cannot announce what it is about to receive, and a region that takes a row of the panel's rhythm while it holds nothing is a dead block.
// The Records panel is the case that states it in both states, because the values it waits for all land in rows of their own: the region is empty while the read runs and after it lands, so it spends none of the panel's spacing at either moment and nothing under it moves when the answer arrives.
test('an empty read region is on the page and out of the visual flow', async ({ page }) => {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)
	const records = await openTab(page, 'Records')

	const region = records.locator('p.status[aria-live="polite"]')
	// The wait on this tab is drawn in the rows, so the region is empty while the answer is outstanding as well as after it lands: it is the panel's channel for a line of its own, and this panel has none.
	await expect(records.getByRole('img', { name: 'Loading' }).first()).toBeVisible()
	await expect(region).toHaveCount(1)
	await expect(region).toHaveText('')
	await releaseCalls(page)
	await expect(records.getByRole('img', { name: 'Loading' })).toHaveCount(0)
	await expect(region).toHaveText('')
	const style = await region.evaluate((element) => {
		const computed = getComputedStyle(element)
		return { position: computed.position, clipPath: computed.clipPath, marginTop: computed.marginTop }
	})
	expect(style.position, 'an empty region is taken out of the flow rather than removed').toBe('absolute')
	expect(style.clipPath).toBe('inset(50%)')
	expect(style.marginTop, 'an empty region spends none of the panel\'s spacing').toBe('0px')
})

// Each adder is a label above a row that holds its field and its button: at 1600px the pair shares one line, and at 360px the button may wrap under the field but neither item leaves the window.
test('the record adders hold each entry field and its button on one line at 1600px', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	const records = await openTab(page, 'Records')
	await expect(records.getByRole('button', { name: 'Add coin record' })).toBeVisible()
	const adders = records.locator('.records__adder')
	await expect(adders).toHaveCount(2)

	for (const adder of await adders.all()) {
		const label = await boxOf(adder.locator('.renew__label'), 'the adder label')
		const input = await boxOf(adder.getByRole('textbox'), 'the adder field')
		const button = await boxOf(adder.getByRole('button'), 'the adder button')
		expect(input.y, 'the field sits below its label').toBeGreaterThanOrEqual(label.y + label.height - 1)
		expect(sharesLine(input, button), 'at 1600px the adder field and its button share one line').toBe(true)
		expect(button.right).toBeLessThanOrEqual((await scrollMetrics(page)).clientWidth + 1)
	}

	await page.setViewportSize(NARROW)
	for (const adder of await adders.all()) {
		const input = await boxOf(adder.getByRole('textbox'), 'the adder field')
		const button = await boxOf(adder.getByRole('button'), 'the adder button')
		const metrics = await scrollMetrics(page)
		expect(metrics.scrollWidth, 'the records tab must not scroll horizontally at 360px').toBeLessThanOrEqual(metrics.clientWidth)
		expect(input.right).toBeLessThanOrEqual(metrics.clientWidth + 1)
		expect(button.right).toBeLessThanOrEqual(metrics.clientWidth + 1)
		// A narrow row may put the button under its field rather than clipping either one.
		expect(input.y < button.y || sharesLine(input, button)).toBe(true)
	}
})

// The cap on the two bounded fields is a `ch` figure on the box's outer width, and the sheet sets `box-sizing: border-box`, so the cap has to hold the longest value either field accepts after its padding and border are taken out of it: ten digits of a SLIP-44 coin type.
// A field that scrolled its own value would hide the tail of what the reader typed, so the value is read back off the rendered box rather than off the stylesheet.
test('the coin type field holds the longest coin type it accepts without scrolling it', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	const records = await openTab(page, 'Records')
	const field = records.getByRole('textbox', { name: 'Add a coin by SLIP-44 type' })
	await field.fill(LONGEST_COIN_TYPE)
	const metrics = await field.evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }))

	expect(metrics.clientWidth, 'the field is measured at the width the sheet gives it').toBeGreaterThan(0)
	expect(metrics.scrollWidth, 'the longest coin type fits the field rather than scrolling inside it').toBeLessThanOrEqual(metrics.clientWidth)
})

// The two steps of the Reverse tab are one item each, and each item opens on the control that sends it: the control is inline content in the item's own flow, so the sentence follows it and wraps onto the next line when it fills the line it is on, and neither the item nor its control leaves the window at either width.
test('the two steps keep one item per step and hold each control inside it at 1600px and at 360px', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName({ ethTarget: { name: NAME, forward: ZERO_ADDRESS } }))))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	const reverse = await openTab(page, 'Reverse')
	const items = reverse.getByRole('listitem')
	await expect(items).toHaveCount(2)
	await expectControlsInsideItems(page, items)

	await page.setViewportSize(NARROW)
	const narrowMetrics = await scrollMetrics(page)
	expect(narrowMetrics.scrollWidth, 'the steps must not scroll the page sideways at 360px').toBeLessThanOrEqual(narrowMetrics.clientWidth)
	await expectControlsInsideItems(page, items)
})

// The Renew tab's list is the same shape as the Reverse tab's: one item per transaction, each opening on its own control, and neither the item nor its control leaves the window at either width.
test('the renewal steps hold their controls inside the items at 1600px and at 360px', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	const renew = tabPanel(page, 'Renew')
	const items = renew.getByRole('listitem')
	await expect(items).toHaveCount(2)
	await expectControlsInsideItems(page, items)

	await page.setViewportSize(NARROW)
	const narrowMetrics = await scrollMetrics(page)
	expect(narrowMetrics.scrollWidth, 'the renewal steps must not scroll the page sideways at 360px').toBeLessThanOrEqual(narrowMetrics.clientWidth)
	await expectControlsInsideItems(page, items)
})

// An item's control belongs to that item rather than to the row above it: its box lies inside the item's box, and the item's box lies inside the window.
async function expectControlsInsideItems(page: Page, items: Locator): Promise<void> {
	const metrics = await scrollMetrics(page)
	const boxes = await itemBoxes(items)
	expect(rowCount(boxes), 'each step takes a line of its own').toBe(2)
	for (const [index, box] of boxes.entries()) {
		expect(box.right, 'the item stays inside the window').toBeLessThanOrEqual(metrics.clientWidth + 1)
		const control = await boxOf(items.nth(index).getByRole('button'), 'a step control')
		expect(control.y, 'the control sits on the item\'s own line').toBeGreaterThanOrEqual(box.y - 1)
		expect(control.right, 'the control stays inside its item').toBeLessThanOrEqual(box.right + 1)
		expect(control.x, 'the control does not sit left of the item it belongs to').toBeGreaterThanOrEqual(box.x - 1)
	}
}

// The document's own accent pair, read from the custom properties it declares rather than written here as hex figures: a token's text and the notation a computed style reports are two spellings of one colour, so both are parsed to channels before they are compared.
function colourChannels(colour: string): readonly number[] {
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour)
	if (hex !== null) {
		const digits = hex[1] ?? ''
		const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits
		return [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16))
	}
	const rgb = /^rgba?\(([^)]+)\)$/.exec(colour)
	const parts = (rgb?.[1] ?? '').split(',').map((part) => Number.parseFloat(part.trim()))
	if (rgb === null || parts.length < 3) throw new Error(`${colour} is not a colour this case can read, so the paint cannot be compared`)
	return parts.slice(0, 3)
}

async function documentColour(page: Page, property: string): Promise<readonly number[]> {
	const value = await page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), property)
	if (value === '') throw new Error(`the page declares no ${property}, so the accent pair cannot be resolved from the document`)
	return colourChannels(value)
}

// Every step control of a list is painted by the sheet's accent pair and by nothing else: the fill and the label are the two colours the document declares, read off the rendered inline controls, so a more specific rule or a cascade reorder that outranks `.steps__button` fails here where a case reading the sheet's text cannot.
// No control carries a `style` attribute either, which is the page's own policy rather than a preference.
async function expectStepControlPaints(page: Page, panel: Locator, what: string): Promise<void> {
	const accent = await documentColour(page, '--colour-accent')
	const onAccent = await documentColour(page, '--colour-surface')
	const items = panel.getByRole('listitem')
	await expect(items, `${what} renders one item per step`).toHaveCount(2)
	for (let index = 0; index < 2; index += 1) {
		const control = items.nth(index).getByRole('button')
		await expect(control, `step ${index + 1} of ${what} holds one control`).toHaveCount(1)
		const paint = await control.evaluate((element) => {
			const style = getComputedStyle(element)
			return { background: style.backgroundColor, colour: style.color, cursor: style.cursor, disabled: element.hasAttribute('disabled'), style: element.getAttribute('style') }
		})
		expect(colourChannels(paint.background), `step ${index + 1} of ${what} fills with the document's accent`).toEqual([...accent])
		expect(colourChannels(paint.colour), `step ${index + 1} of ${what} is labelled in the document's on-accent colour`).toEqual([...onAccent])
		expect(paint.cursor, `step ${index + 1} of ${what} carries the cursor its own state takes`).toBe(paint.disabled ? 'not-allowed' : 'pointer')
		expect(paint.style, `step ${index + 1} of ${what} carries no inline style`).toBeNull()
	}
}

// The disabled pair is one rule with two selectors, and the inline control's own class is exactly the case that pair has to keep reaching: a step waiting on another renders `disabled`, and `.button[disabled], .steps__button[disabled]` is what dims it and refuses the pointer.
async function expectDisabledStepPaint(panel: Locator, what: string): Promise<void> {
	const disabled = panel.getByRole('listitem').getByRole('button', { disabled: true })
	await expect(disabled, `${what} renders the one disabled step this case measures`).toHaveCount(1)
	const paint = await disabled.evaluate((element) => {
		const style = getComputedStyle(element)
		return { opacity: style.opacity, cursor: style.cursor }
	})
	expect(paint.opacity, `${what}'s disabled control takes the opacity of the shared disabled rule`).toBe('0.6')
	expect(paint.cursor, `${what}'s disabled control refuses the pointer the enabled one offers`).toBe('not-allowed')
}

// Both step lists are painted by the inline step class rather than by the page's `.button`, so both are read on the loaded page: the Renew list's two controls and the Reverse list's two are the four step controls the page renders.
test('every step control of the Renew and Reverse lists is painted by the accent pair and carries no inline style', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName({ ethTarget: { name: NAME, forward: ZERO_ADDRESS } }))))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	await expectStepControlPaints(page, tabPanel(page, 'Renew'), 'the Renew list')
	const reverse = await openTab(page, 'Reverse')
	await expectStepControlPaints(page, reverse, 'the Reverse list')
	// The forward record is unset here, so the Reverse list's second step is the waiting one and the only disabled control on the page.
	await expectDisabledStepPaint(reverse, 'the Reverse list')
})

// The inline step controls leave the `button.button` sweep deliberately: a step's verb opens the sentence that names it, so the control carries none of `.button`'s 40 CSS px floor, spacing-step padding, accent border or radius, which would drop the word out of the sentence it opens.
// What holds the control instead is the user agent's own box at the page's type: the sheet declares `font: inherit` and `line-height: 1em` and no height at all, so the rendered control is 23 CSS px tall — a 17 px label in a 17 px line box, one pixel of padding and a 2 px border a side — and a bare `<button>` given the same two declarations, measured in the same item, is the reference this case compares it to. That reference is why no target figure is asserted here: the page's own defaults decide the box, and WCAG 2.2's target-size minimum exempts a control that sits in a sentence, which is exactly what a step's control is.
// The load-bearing property is the one this case proves by removing the control: the sentence's line height is unchanged by it. The item's box is a whole number of its own line boxes both with the control in place and with it hidden, and the figure it is a multiple of is the 25.5 CSS px the item's `line-height: 1.5` declares at the base step's 17 px — so a control that made the line taller would leave a fraction over.
// The probe is inserted twice for that reason: with `font: inherit` alone it renders a 31.5 CSS px box, one line box grown past the 25.5 px the sentence is set in, and with `line-height: 1em` added it renders the 23 CSS px box the control itself renders inside that 25.5 px line — so both halves of the pair the sheet declares are measured on every control at every width, rather than described. The growth is read off the probe's own box and never off the item's, because the item's height is the whole lines the sheet reserves: a reservation that covered the taller control keeps the item still, which `test/browser/skeleton.spec.ts` is the case that requires, and one that did not would leave the fraction over a line box this case used to read there.
type InlineStepControl = {
	readonly tag: string
	readonly classes: readonly string[]
	readonly height: number
	readonly width: number
	readonly labelWidth: number
	readonly labelFits: boolean
	readonly lineHeight: number
	readonly itemHeight: number
	readonly itemHeightWithoutControl: number
	readonly userAgentHeight: number
	readonly inheritedHeight: number
	readonly inheritedItemHeight: number
	readonly insideItem: boolean
}

// The control and the line box are read from the rendered page together, so a sheet that changed either one is measured rather than restated: the item's computed line height is the line box the sentence is set in, the label is the run of its own text rather than the control's padding, the user agent's own box is a bare button carrying the two declarations the sheet gives this one, and the item is measured again with the control out of the flow.
// Hiding the control rather than deleting it keeps the page's own state untouched, and it is the only comparison that answers the question: the same sentence, in the same item, at the same width, with and without the word the control stands in for.
async function inlineStepControls(items: Locator, what: string): Promise<readonly InlineStepControl[]> {
	await expect(items, `${what} renders one item per step`).toHaveCount(2)
	const controls: InlineStepControl[] = []
	for (const item of await items.all()) {
		const control = item.getByRole('button')
		await expect(control, `${what} holds one control per item`).toHaveCount(1)
		controls.push(
			await control.evaluate((element) => {
				if (!(element instanceof HTMLElement)) throw new Error('a step control is not an HTML element, so its box cannot be measured')
				const rect = element.getBoundingClientRect()
				const range = document.createRange()
				range.selectNodeContents(element)
				const label = range.getBoundingClientRect()
				const listItem = element.closest('li')
				const itemRect = listItem?.getBoundingClientRect()
				const probe = document.createElement('button')
				probe.type = 'button'
				probe.textContent = element.textContent ?? ''
				probe.style.font = 'inherit'
				element.parentElement?.insertBefore(probe, element)
				const inheritedHeight = probe.getBoundingClientRect().height
				const inheritedItemHeight = listItem?.getBoundingClientRect().height ?? 0
				probe.style.lineHeight = '1em'
				const userAgentHeight = probe.getBoundingClientRect().height
				probe.remove()
				const shown = element.style.display
				element.style.display = 'none'
				const itemHeightWithoutControl = listItem?.getBoundingClientRect().height ?? 0
				element.style.display = shown
				return {
					tag: element.tagName.toLowerCase(),
					classes: [...element.classList],
					height: rect.height,
					width: rect.width,
					labelWidth: label.width,
					labelFits: label.left >= rect.left - 0.5 && label.right <= rect.right + 0.5 && label.top >= rect.top - 0.5 && label.bottom <= rect.bottom + 0.5,
					lineHeight: Number.parseFloat(getComputedStyle(listItem ?? element).lineHeight),
					itemHeight: itemRect?.height ?? 0,
					itemHeightWithoutControl,
					userAgentHeight,
					inheritedHeight,
					inheritedItemHeight,
					insideItem: itemRect !== undefined && rect.left >= itemRect.left - 1 && rect.right <= itemRect.right + 1 && rect.top >= itemRect.top - 1 && rect.bottom <= itemRect.bottom + 1,
				}
			}),
		)
	}
	return controls
}

// A half-pixel is the rounding a line box and a border-box can differ by at the same figure; anything larger is the control setting the line instead of sitting in it.
const LINE_BOX_EPSILON_PX = 0.5

// An item whose box is a whole number of its own line boxes is an item whose lines are the height the sheet declares, so a fraction over is a line that grew.
function expectWholeLineBoxes(height: number, lineHeight: number, why: string): void {
	const lines = height / lineHeight
	expect(Math.abs(lines - Math.round(lines)), why).toBeLessThanOrEqual(LINE_BOX_EPSILON_PX / lineHeight)
}

function expectInlineStepControls(controls: readonly InlineStepControl[], width: number): void {
	for (const [index, control] of controls.entries()) {
		expect(control.tag, `control ${index + 1} at ${width}px is a real button`).toBe('button')
		expect(control.classes, `control ${index + 1} at ${width}px carries the inline step class`).toContain('steps__button')
		expect(control.classes, `control ${index + 1} at ${width}px is never painted as the page's .button`).not.toContain('button')
		expect(control.insideItem, `control ${index + 1} at ${width}px sits inside its own list item`).toBe(true)
		expect(control.labelFits, `control ${index + 1} at ${width}px draws its whole label inside its own box rather than clipping it`).toBe(true)
		expect(control.height, `control ${index + 1} at ${width}px has a box to press`).toBeGreaterThan(0)
		expect(control.height, `control ${index + 1} at ${width}px renders the box a bare button gets at the page's own type, so the sheet adds no height of its own`).toBeCloseTo(control.userAgentHeight, 0)
		expect(control.height, `control ${index + 1} at ${width}px is no taller than the line box of its sentence, so it cannot grow that line`).toBeLessThanOrEqual(control.lineHeight + LINE_BOX_EPSILON_PX)
		expect(control.inheritedHeight, `the same button with \`font: inherit\` alone at ${width}px is taller than the line it would sit in, so the second half of the pair is what holds the sentence`).toBeGreaterThan(control.lineHeight + LINE_BOX_EPSILON_PX)
		// The growth is stated on the probe's own box, because the item's height is the whole lines the sheet reserves: the taller control may not take the item below those lines, and it may only add to them where they are shorter than it.
		expect(control.inheritedItemHeight, `the item of control ${index + 1} at ${width}px is at least the height the control's own line box gives it, because the reserved lines and that line are what decide the item's height`).toBeGreaterThanOrEqual(control.itemHeight - LINE_BOX_EPSILON_PX)
		expect(control.width, `control ${index + 1} at ${width}px is comfortably wider than it is tall`).toBeGreaterThanOrEqual(control.height * 1.5)
		expect(control.width, `control ${index + 1} at ${width}px is at least as wide as its own label`).toBeGreaterThanOrEqual(control.labelWidth)
		expectWholeLineBoxes(control.itemHeight, control.lineHeight, `control ${index + 1} at ${width}px leaves its item a whole number of line boxes tall`)
		expectWholeLineBoxes(control.itemHeightWithoutControl, control.lineHeight, `the item of control ${index + 1} at ${width}px is a whole number of line boxes tall without the control, so its line height is the same with it`)
	}
}

// Both lists' four controls, read on whichever panel is mounted: only one panel is in the DOM at a time, so each list is opened before it is measured.
async function stepControlsAt(page: Page): Promise<readonly InlineStepControl[]> {
	const renew = await openTab(page, 'Renew')
	const renewControls = await inlineStepControls(renew.getByRole('listitem'), 'the Renew list')
	const reverse = await openTab(page, 'Reverse')
	const reverseControls = await inlineStepControls(reverse.getByRole('listitem'), 'the Reverse list')
	const controls = [...renewControls, ...reverseControls]
	expect(controls, 'the loaded lists render the four inline step controls this case measures').toHaveLength(4)
	return controls
}

// The four inline controls are the two on the loaded Renew list and the two on the Reverse list, read at three window widths: the geometry the design rests on is the same at all of them, because the control travels with the word it stands in for instead of being sized like a block.
// The first Renew step is then reached by the keyboard — focused, then activated with Enter — so the control that carries the running mark is measured against the same floor and the same line box, and against the box it had while it was idle.
test('the inline step controls stay within their sentence line and their item at 1280px, 1600px and 360px', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName({ ethTarget: { name: NAME, forward: ZERO_ADDRESS } }))), holdSends: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	expectInlineStepControls(await stepControlsAt(page), WIDE.width)

	await page.setViewportSize(TIGHT)
	expectInlineStepControls(await stepControlsAt(page), TIGHT.width)

	await page.setViewportSize(NARROW)
	const metrics = await scrollMetrics(page)
	expect(metrics.scrollWidth, 'the inline step controls must not scroll the page sideways at 360px').toBeLessThanOrEqual(metrics.clientWidth)
	const narrow = await stepControlsAt(page)
	expectInlineStepControls(narrow, NARROW.width)

	const renew = await openTab(page, 'Renew')
	const approve = renew.getByRole('button', { name: 'Approve', exact: true })
	await approve.focus()
	await expect(approve, 'a step control takes the keyboard focus').toBeFocused()
	await page.keyboard.press('Enter')
	await expect(renew.locator('.steps .spinner')).toHaveCount(1)
	const running = await inlineStepControls(renew.getByRole('listitem'), 'the Renew list while its first step runs')
	const idleFirst = narrow[0]
	const runningBox = running[0]
	if (idleFirst === undefined || runningBox === undefined) throw new Error('the Renew list has no first step to measure')
	expectInlineStepControls(running, NARROW.width)
	expect(runningBox.height, 'the running control keeps the idle control\'s box rather than growing mid-run').toBeCloseTo(idleFirst.height, 0)
	expect(runningBox.itemHeight, 'the item keeps its own height while the mark is on screen').toBeCloseTo(idleFirst.itemHeight, 0)
	await releaseSends(page)
	await expect(renew.getByText('USDC approval confirmed.')).toBeVisible()
})

// The page's controls fall into three classes and no more: the inline controls inside the two step lists, the strip's three tabs, and `.button` for every control that sits beside its text rather than in a sentence. This case walks the three tabs so each panel's controls are mounted, and holds every rendered button that is neither a step control nor a tab to the page's `.button` class.
test('every control outside a step sentence and the tab strip carries the page\'s .button', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName({ ethTarget: { name: NAME, forward: ZERO_ADDRESS } }))))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, NAME)

	for (const name of TABS_IN_ORDER) {
		await openTab(page, name)
		const classes = await page.locator('button').evaluateAll((elements) =>
			elements.filter((element) => !element.classList.contains('steps__button') && element.getAttribute('role') !== 'tab').map((element) => element.className),
		)
		expect(classes.length, `the page renders its own controls beside the ${name} tab's steps`).toBeGreaterThan(0)
		for (const className of classes) {
			expect(className.split(' '), `the ${name} tab's ${className} control keeps the page's .button`).toContain('button')
		}
	}
	const tabs = await page.getByRole('tab').evaluateAll((elements) => elements.map((element) => element.className))
	expect(tabs, 'the strip renders its three tabs').toHaveLength(3)
	for (const className of tabs) expect(className, 'a tab carries the strip\'s own class and not the page\'s control class').toBe('tabs__tab')
})
