import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { namehash } from '../../src/ens/names.js'
import { curatedRecordFields } from '../../src/ens/records.js'
import { formatAddress } from '../../src/ui/address.js'
import { NAME_ENTRY_ERROR_ID, NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL } from '../../src/ui/name-entry.js'
import { PRIMARY_CLEAR_LABEL, PRIMARY_CLEAR_SENDING } from '../../src/ui/primary-name.js'
import { RECORDS_SAVE_LABEL, RECORDS_SAVE_SENDING } from '../../src/ui/records.js'
import { TAB_LIST_LABEL } from '../../src/ui/tabs.js'
import { DEFAULT_OWNER, emitWalletEvent, FIXTURE_ACCOUNT as ACCOUNT, FIXTURE_NAME as NAME, FIXTURE_URL_TEXT as URL_TEXT, NO_WALLET_SENTENCE, ethRecords, ethRenewal, everyTabsCalls, installMockWallet, openTab, primaryName, primaryRpcScript, readRequestLog, releaseReceipts, releaseSends, requestsFor, revealTabArea, settledRequestLog, submitName, tab, tabPanel, walletScript, watchForErrors } from './harness.js'
import type { TabLabel } from './harness.js'

const OWNER_CHECKSUMMED = formatAddress(DEFAULT_OWNER)
const SEPOLIA_CHAIN_ID = '0xaa36a7'
const ZERO = '0x0000000000000000000000000000000000000000'
const PARENT_RESOLVER = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const SUBNAME = 'sub.vitalik.eth'
const APPROVE = 'Approve'
// Both items of the Reverse tab open on this one word, so a case reaches a step's control through the item that holds it.
const STEP_LABEL = 'Point'
const TABS_IN_ORDER: readonly TabLabel[] = ['Renew', 'Reverse', 'Records']
// The rows the record form lists before any answer: one per curated field.
const CURATED_ROWS = curatedRecordFields().length
const WRONG_NETWORK_SENTENCE = 'Wrong network: your wallet is on another chain. Switch your wallet to Ethereum mainnet to unblock this page.'
// The account a wallet move announces: any account but the connected one is another wallet as far as every tab's reads are concerned.
const OTHER_ACCOUNT = '0x1111111111111111111111111111111111111111'
const FOREIGN_NAME_REFUSAL = 'This page reads .gwei and .eth names, so alice.com cannot be read here.'
// The `.gwei` primary name the second fixture has set, so the clear is offered.
const GWEI_NAME = 'alice.gwei'
const UNREAD_NAME = 'bob.gwei'
const CLEAR = PRIMARY_CLEAR_LABEL
const SUBNAME_REFUSAL = 'sub.vitalik.eth is a subname, and renewal works on a second-level name such as alice.gwei or alice.eth.'
const PRIMARY_LINES = ['.gwei primary name: -', '.eth primary name: -']
// The sentences the store writes for a name the page does not hold.
const ASK_FOR_A_NAME = 'Type the name you want your account to show as its primary name.'
const RENEW_ASK_FOR_A_NAME = 'Type the name you want to renew.'
// The three pairs are written out here rather than taken from `TABS`.
const PAIRS: readonly (readonly [TabLabel, string])[] = [
	['Renew', 'Renew a name'],
	['Reverse', 'Primary name'],
	['Records', 'Edit records'],
]
const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 360, height: 640 }
const MID = { width: 520, height: 800 }
// The page's own floor, `body { min-width: 18.75rem }` at the root's 16px.
const FLOOR = { width: 300, height: 640 }

function otherTabs(name: TabLabel): readonly TabLabel[] {
	return TABS_IN_ORDER.filter((entry) => entry !== name)
}

// The connect also starts the account's own reverse lookup.
async function connect(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await settledRequestLog(page)
}

// The state every panel answers in its own words, and the one no flow in this page can leave on its own.
async function installWalletHoldingSends(page: Page): Promise<void> {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdSends: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	await tabPanel(page, 'Renew').getByRole('button', { name: APPROVE, exact: true }).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])
}

// The other state a send holds the slot in, and the one a wallet move cannot reach.
async function installSendsHeldOverTypedName(page: Page): Promise<void> {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName({ gweiName: GWEI_NAME, ethTarget: { name: NAME } }))), holdSends: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	const reverse = await openTab(page, 'Reverse')
	await expect(reverse.getByRole('listitem').first()).toBeVisible()
	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill(UNREAD_NAME)
	await expect(reverse.getByRole('alert')).toBeVisible()
	await reverse.getByRole('button', { name: CLEAR, exact: true }).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
}

// The state a busy line of the flow's own is read in, and the one no send of this page can leave on its own.
async function installWalletMovingAfterSending(page: Page): Promise<void> {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdReceipts: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	await tabPanel(page, 'Renew').getByRole('button', { name: APPROVE, exact: true }).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_getTransactionReceipt')).length).toBe(1)
	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])
}

// The strip is one tab stop and one panel: this case pins the order left to right, the selected state, the roving `tabindex`.
test('each tab mounts only its own panel, and the selected state, the tab stop and the panel id follow the click', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	const strip = page.getByRole('tablist', { name: TAB_LIST_LABEL })

	await expect(strip.getByRole('tab')).toHaveCount(3)
	await expect(strip.getByRole('tab').nth(0)).toHaveAccessibleName(/^Renew\b/)
	await expect(strip.getByRole('tab').nth(1)).toHaveAccessibleName(/^Reverse\b/)
	await expect(strip.getByRole('tab').nth(2)).toHaveAccessibleName(/^Records\b/)

	for (const name of TABS_IN_ORDER) {
		const panel = await openTab(page, name)
		await expect(panel).toBeVisible()
		await expect(page.getByRole('tabpanel')).toHaveCount(1)
		await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
		await expect(tab(page, name)).toHaveAttribute('tabindex', '0')
		for (const other of otherTabs(name)) {
			await expect(tab(page, other)).toHaveAttribute('aria-selected', 'false')
			await expect(tab(page, other)).toHaveAttribute('tabindex', '-1')
			await expect(tabPanel(page, other)).toHaveCount(0)
		}

		const controls = await tab(page, name).getAttribute('aria-controls')
		if (controls === null) throw new Error(`the ${name} tab carries no aria-controls, so nothing says which panel it shows`)
		await expect(panel).toHaveAttribute('id', controls)
		// Only the selected panel is in the DOM, so only the selected tab names one.
		for (const other of otherTabs(name)) expect(await tab(page, other).getAttribute('aria-controls'), `the ${other} tab is not selected, so it must name no panel`).toBeNull()
	}
})

// The strip renders the pair, not only the data it is built from.
test('each tab shows its name and its own sub-label, and the visible names are exactly the three', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	const strip = page.getByRole('tablist', { name: TAB_LIST_LABEL })
	const tabs = strip.getByRole('tab')
	await expect(tabs).toHaveCount(3)

	for (const [index, [label, sublabel]] of PAIRS.entries()) {
		const entry = tabs.nth(index)
		await expect(entry.locator('.tabs__name')).toHaveText(label)
		await expect(entry.locator('.tabs__sublabel')).toHaveText(sublabel)
		await expect(entry).toHaveAccessibleName(`${label} ${sublabel}`)
	}

	// One span of each class per tab, in the order the pairs are read, so no tab carries a second name or loses its sub-label.
	await expect(strip.locator('.tabs__name')).toHaveText(['Renew', 'Reverse', 'Records'])
	await expect(strip.locator('.tabs__sublabel')).toHaveText(['Renew a name', 'Primary name', 'Edit records'])
})

// A panel opens straight into its body: the phrase the strip's sub-label carries is the panel's accessible name as well.
test('each panel is named by a hidden heading rather than by a visible title', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	for (const [name, phrase] of PAIRS) {
		const panel = await openTab(page, name)
		const headings = panel.locator('h2')
		await expect(headings).toHaveCount(1)
		await expect(headings).toHaveText(phrase)
		const heading = headings.first()
		await expect(heading).toHaveAccessibleName(phrase)

		// The clipping is read from computed style and from the box.
		const clipped = await heading.evaluate((element) => {
			const rect = element.getBoundingClientRect()
			return { width: rect.width, height: rect.height, clipPath: getComputedStyle(element).clipPath }
		})
		expect(Math.round(clipped.width), `the ${name} panel's heading is clipped rather than drawn`).toBeLessThanOrEqual(1)
		expect(Math.round(clipped.height), `the ${name} panel's heading takes no line of the panel`).toBeLessThanOrEqual(1)
		expect(clipped.clipPath, `the ${name} panel's heading is hidden by the sheet's clip technique`).toBe('inset(50%)')

		// The heading is absolute, so it spends no line of the panel above its body.
		const tops = await panel.evaluate((element) => {
			const heading = element.querySelector('h2')
			if (heading === null) throw new Error('the panel carries no heading')
			const body = heading.nextElementSibling
			if (body === null) throw new Error('the panel renders no body under its heading')
			return { heading: heading.getBoundingClientRect().top, body: body.getBoundingClientRect().top }
		})
		expect(Math.abs(tops.heading - tops.body), `the ${name} panel opens at its body rather than under a title`).toBeLessThanOrEqual(1)
	}
})

test('the arrow keys select and focus the neighbouring tab, wrapping at either end', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	await tab(page, 'Renew').focus()

	await page.keyboard.press('ArrowRight')
	await expect(tab(page, 'Reverse')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Reverse')).toBeFocused()
	await expect(tabPanel(page, 'Reverse')).toBeVisible()

	await page.keyboard.press('ArrowDown')
	await expect(tab(page, 'Records')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Records')).toBeFocused()
	await expect(tabPanel(page, 'Records')).toBeVisible()

	// The last tab's right-hand neighbour is the first tab, and the first tab's left-hand neighbour is the last.
	await page.keyboard.press('ArrowRight')
	await expect(tab(page, 'Renew')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Renew')).toBeFocused()
	await page.keyboard.press('ArrowLeft')
	await expect(tab(page, 'Records')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Records')).toBeFocused()

	await page.keyboard.press('ArrowUp')
	await expect(tab(page, 'Reverse')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Reverse')).toBeFocused()
	await expect(tab(page, 'Reverse')).toHaveAttribute('tabindex', '0')
	for (const other of otherTabs('Reverse')) await expect(tab(page, other)).toHaveAttribute('tabindex', '-1')
})

test('Home and End select the first and last tabs and put the focus there', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	await tab(page, 'Reverse').focus()

	await page.keyboard.press('Home')
	await expect(tab(page, 'Renew')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Renew')).toBeFocused()
	await expect(tabPanel(page, 'Renew')).toBeVisible()

	await page.keyboard.press('End')
	await expect(tab(page, 'Records')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Records')).toBeFocused()
	await expect(tabPanel(page, 'Records')).toBeVisible()
})

// The flags are read at the window, after the strip's handler has had the event.
async function watchKeyConsumption(page: Page): Promise<void> {
	await page.evaluate(() => {
		Reflect.set(window, '__tabKeysPrevented', [])
		window.addEventListener('keydown', (event) => {
			const seen: unknown = Reflect.get(window, '__tabKeysPrevented')
			if (Array.isArray(seen)) seen.push(event.defaultPrevented)
		})
	})
}

async function consumedKeys(page: Page): Promise<readonly boolean[]> {
	const seen: unknown = await page.evaluate(() => Reflect.get(window, '__tabKeysPrevented'))
	if (!Array.isArray(seen)) throw new Error('the page recorded none of the keys this case watched for')
	return seen.map((flag) => flag === true)
}

test('a modified arrow key is left to the browser and moves no tab', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	await watchKeyConsumption(page)
	const renew = tab(page, 'Renew')
	await renew.focus()

	await renew.dispatchEvent('keydown', { key: 'ArrowRight', ctrlKey: true })
	await renew.dispatchEvent('keydown', { key: 'ArrowRight', altKey: true })
	await renew.dispatchEvent('keydown', { key: 'ArrowRight', metaKey: true })

	await expect(tab(page, 'Renew')).toHaveAttribute('aria-selected', 'true')
	await expect(tab(page, 'Renew')).toBeFocused()
	expect(await consumedKeys(page)).toEqual([false, false, false])

	await page.keyboard.press('ArrowRight')
	expect(await consumedKeys(page)).toEqual([false, false, false, true])
})

test('one submit fills all three tabs with the reads for that name and leaves it in the entry', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await connect(page)
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	// The connect reads the account's own reverse name on a round of its own, so the count below starts after that lookup has reported.
	await settledRequestLog(page)
	const roundsAfterConnect = (await requestsFor(page, 'eth_getBlockByNumber')).length

	await submitName(page, NAME)

	// The name stays in the box the submit came from, and the tab that was already selected holds the renewal read for it.
	await expect(entry).toHaveValue(NAME)
	const renew = tabPanel(page, 'Renew')
	await expect(renew.getByRole('button', { name: APPROVE, exact: true })).toBeEnabled()
	await expect(renew.getByText(`Owner: Someone else (${OWNER_CHECKSUMMED}).`, { exact: true })).toBeVisible()

	// The other two tabs were not on screen while their reads ran, and each holds its own answer for the same name.
	const reverse = await openTab(page, 'Reverse')
	await expect(reverse.locator('p.status[aria-live="polite"] .status__line')).toHaveText(PRIMARY_LINES)
	// The record read this tab shares with the editor answers another account for the address record.
	await expect(reverse.getByRole('listitem').first()).toHaveText(`Point ${NAME} at ${formatAddress(ACCOUNT)}.`)
	await expect(reverse.getByRole('listitem').first().getByRole('button')).toHaveText(STEP_LABEL)
	await expect(reverse.getByRole('listitem').first().getByRole('button')).toBeEnabled()
	await expect(entry).toHaveValue(NAME)

	const records = await openTab(page, 'Records')
	await expect(records.getByText(`On chain: ${OWNER_CHECKSUMMED}`)).toBeVisible()
	await expect(records.getByText(`On chain: ${URL_TEXT}`)).toBeVisible()
	await expect(entry).toHaveValue(NAME)

	// One click is one read round per tab and no second round.
	expect((await requestsFor(page, 'eth_getBlockByNumber')).length - roundsAfterConnect, 'one submit should start exactly one read round per tab').toBe(3)
	expect(failures).toEqual([])
})

// The sentences a state of the page is stated in, which is every notice, error, banner and total paragraph, the `aria-busy` progress line included.
const STATE_SENTENCES = 'p.notice, p.error, p.banner, p.quote__total'

// The two controls whose own label changes while a send runs.
const IDLE_LABELS: Readonly<Record<string, string>> = {
	[RECORDS_SAVE_SENDING]: RECORDS_SAVE_LABEL,
	[PRIMARY_CLEAR_SENDING]: PRIMARY_CLEAR_LABEL,
}

type NamedControl = {
	readonly index: number
	readonly name: string
}

// A control a send has frozen is matched against the label it carries when idle as well as the one it shows.
async function controlsNamedBy(page: Page, sentences: readonly string[]): Promise<readonly NamedControl[]> {
	const shown = await page.getByRole('button').evaluateAll((buttons) => buttons.map((button) => (button.textContent ?? '').trim()))
	return shown.flatMap((text, index) => {
		const idle = IDLE_LABELS[text]
		const names = idle === undefined ? [text] : [text, idle]
		const name = names.find((candidate) => candidate.length > 0 && sentences.some((sentence) => sentence.includes(candidate)))
		return name === undefined ? [] : [{ index, name }]
	})
}

// The guard, stated once for any state of the page: every control a visible notice, error or banner names is enabled in that same render.
async function expectNamedControlsEnabled(page: Page): Promise<void> {
	const sentences = await page.locator(STATE_SENTENCES).allTextContents()
	for (const control of await controlsNamedBy(page, sentences)) {
		await expect(page.getByRole('button').nth(control.index), `a visible sentence names the ${control.name} control, which this render freezes`).toBeEnabled()
	}
}

// The same guard in the state every panel answers in its own words.
test('no notice in the wallet-move state names a control that render disables', async ({ page }) => {
	await installWalletHoldingSends(page)

	// The state leaves sentences on the page — the Renew tab's own line about the flow it stopped and the Reverse tab's ask for a name.
	await expect(page.locator(STATE_SENTENCES).filter({ hasText: /\S/ }).first()).toBeVisible()
	for (const name of TABS_IN_ORDER) {
		await openTab(page, name)
		await expectNamedControlsEnabled(page)
	}

	await releaseSends(page)
})

// The guard in the state a wallet move cannot reach, which is the one that names presses most.
test('no notice in the typed-over-a-read state names a control that render disables', async ({ page }) => {
	await installSendsHeldOverTypedName(page)

	for (const name of TABS_IN_ORDER) {
		const panel = await openTab(page, name)
		// A state sentence is the text a paragraph carries: an empty line of the price block matches the selector too and states nothing.
		await expect(panel.locator(STATE_SENTENCES).filter({ hasText: /\S/ }).first(), `the ${name} panel states a sentence this guard can read`).toBeVisible()
		await expectNamedControlsEnabled(page)
	}

	await releaseSends(page)
})

// The guard on the sentence a stopped flow leaves, which is the paragraph the two states above never reach.
test('no sentence in the state a stopped send leaves names a control that render disables', async ({ page }) => {
	await installWalletMovingAfterSending(page)

	// The panel's own line about the stopped flow is on screen in this state.
	const stoppedLine = tabPanel(page, 'Renew').locator('p.notice').filter({ hasText: 'A transaction it already sent may still be mined' })
	await expect(stoppedLine).toBeVisible()
	expect(await stoppedLine.getAttribute('aria-busy')).toBeNull()
	for (const name of TABS_IN_ORDER) {
		await openTab(page, name)
		await expectNamedControlsEnabled(page)
	}

	await releaseReceipts(page)
})

// No read of the emptied box is running, so every tab renders the body the dropped read laid out with nothing in its value slots.
test('a wallet move during a send keeps the tab area and leaves each panel as the dropped read left it', async ({ page }) => {
	await installWalletHoldingSends(page)

	// The area stays and the box it was submitted from is empty, which is the pair this state is: the marker is gone and the flow still holds the page.
	await expect(page.getByRole('tablist', { name: TAB_LIST_LABEL })).toHaveCount(1)
	await expect(page.getByRole('tabpanel')).toHaveCount(1)
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toHaveValue('')
	// The Renew tab keeps the flow's own line beside the body its read was laid out in.
	const renew = tabPanel(page, 'Renew')
	await expect(renew.locator('p.notice').filter({ hasText: 'changed account while this transaction was in progress' })).toHaveText(/^Your wallet changed account while this transaction was in progress/)
	await expect(renew.getByLabel('Renewal period in years')).toBeDisabled()
	// The figures are absent and every control in the body is disabled.
	await expect(renew.locator('p.status')).toHaveText(RENEW_ASK_FOR_A_NAME)
	await expect(renew.locator('.quote__line, .quote__total')).toHaveCount(4)
	await expect(renew.locator('.quote .spinner')).toHaveCount(0)
	await expect(renew.locator('p.panel__meta').first()).toHaveText('')
	// The row's address slot is the element the answer lands in, so it is still on the panel holding nothing rather than gone with the label.
	await expect(renew.locator('p.panel__meta').first().locator('span.panel__address')).toHaveCount(1)
	// No mark is left anywhere in the panel, the running step control's included.
	await expect(renew.locator('.spinner')).toHaveCount(0)
	for (const item of await renew.getByRole('listitem').all()) await expect(item.getByRole('button')).toBeDisabled()

	// The Reverse tab states no value for either system and asks for the name the move emptied.
	const reverse = await openTab(page, 'Reverse')
	await expect(reverse.locator('p.status .status__line')).toHaveText(['', ''])
	// The region is never `:empty` on this tab, because its two lines are on the panel in every state.
	const regionStyle = await reverse.locator('p.status').evaluate((element) => {
		const computed = getComputedStyle(element)
		return { position: computed.position, clipPath: computed.clipPath, marginTop: computed.marginTop }
	})
	expect(regionStyle.position, 'an empty region is taken out of the flow rather than removed').toBe('absolute')
	expect(regionStyle.clipPath).toBe('inset(50%)')
	expect(regionStyle.marginTop, 'a region whose every line states nothing spends none of the panel\'s spacing').toBe('0px')
	// The alert slot is on the page from the first render, and it holds this state's sentence.
	await expect(reverse.getByRole('alert')).toHaveText(ASK_FOR_A_NAME)
	const items = reverse.getByRole('listitem')
	await expect(items).toHaveCount(2)
	await expect(items.nth(0)).toHaveText(`Point ${formatAddress(OTHER_ACCOUNT)}.`)
	await expect(items.nth(1)).toHaveText(`Point ${formatAddress(OTHER_ACCOUNT)}.`)
	for (const item of await items.all()) await expect(item.getByRole('button')).toBeDisabled()
	await expect(reverse.getByRole('button', { name: CLEAR, exact: true })).toBeDisabled()

	// A read that never ran leaves the form with every value empty and every control shut.
	const records = await openTab(page, 'Records')
	await expect(records.locator('.tabs__body > *')).toHaveCount(2)
	await expect(records.locator('p.status')).toHaveText('')
	await expect(records.locator('.records__group')).toHaveCount(3)
	await expect(records.locator('.records__row')).toHaveCount(CURATED_ROWS)
	await expect(records.locator('.records__adder')).toHaveCount(2)
	await expect(records.getByRole('textbox')).toHaveCount(CURATED_ROWS + 2)
	for (const box of await records.getByRole('textbox').all()) await expect(box).toBeDisabled()
	await expect(records.getByRole('button', { name: 'Re-read the records' })).toBeDisabled()
	await expect(records.getByRole('button', { name: RECORDS_SAVE_LABEL })).toBeDisabled()
	await expect(records.getByRole('button')).toHaveCount(4)

	await releaseSends(page)
})

// The tab area leaves the page when a wallet move clears the name it was showing.
test('a wallet move that hides the tab area moves the focus it would otherwise drop to the page body', async ({ page }) => {
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	await page.getByRole('tablist', { name: TAB_LIST_LABEL }).getByRole('tab').first().focus()
	await expect(page.getByRole('tablist', { name: TAB_LIST_LABEL })).toHaveCount(1)

	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])

	await expect(page.getByRole('tablist', { name: TAB_LIST_LABEL })).toHaveCount(0)
	await expect(page.getByRole('tabpanel')).toHaveCount(0)
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toBeFocused()
})

// The move takes no focus the reader still holds: the tab area is the only thing that leaves the page.
test('a wallet move leaves a focus outside the tab area where the reader put it', async ({ page }) => {
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	const disconnect = page.getByRole('button', { name: 'Disconnect wallet' })
	await disconnect.focus()

	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])

	await expect(page.getByRole('tablist', { name: TAB_LIST_LABEL })).toHaveCount(0)
	await expect(disconnect).toBeFocused()
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).not.toBeFocused()
})

// The other way a wallet move takes the focused control off the page.
test('a wallet move that leaves the area but gates every panel moves the focus to the name box', async ({ page }) => {
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	const records = await openTab(page, 'Records')
	const url = records.getByLabel('url', { exact: true })
	await expect(url).toBeEnabled()

	// One press settles, and a settled flow is what keeps the area on the page after the move below clears the name it was submitted for.
	await openTab(page, 'Renew')
	await tabPanel(page, 'Renew').getByRole('button', { name: APPROVE, exact: true }).click()
	await expect(page.getByText('USDC approval confirmed.')).toBeVisible()
	await openTab(page, 'Records')
	await expect(url).toBeEnabled()
	await url.focus()
	await expect(url).toBeFocused()

	await emitWalletEvent(page, 'chainChanged', SEPOLIA_CHAIN_ID)

	await expect(page.getByRole('tablist', { name: TAB_LIST_LABEL })).toHaveCount(1)
	await expect(records.locator('p.notice')).toHaveText(WRONG_NETWORK_SENTENCE)
	await expect(url).toHaveCount(0)
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toBeFocused()
})

test('a name the page cannot read is refused once beside the entry and in no tab', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await connect(page)
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	const connectCalls = (await settledRequestLog(page)).length

	await submitName(page, 'alice.com')

	const refusal = page.locator(`#${NAME_ENTRY_ERROR_ID}`)
	await expect(refusal).toHaveCount(1)
	await expect(refusal).toHaveAttribute('role', 'alert')
	await expect(refusal).toHaveText(FOREIGN_NAME_REFUSAL)
	// It is the page's only alert, and it sits below the box it is about rather than in a tab that never read anything.
	const alerts = page.getByRole('alert')
	await expect(alerts).toHaveCount(1)
	await expect(alerts.nth(0)).toHaveText(FOREIGN_NAME_REFUSAL)
	await expect(entry).toHaveAttribute('aria-invalid', 'true')
	await expect(entry).toHaveAttribute('aria-describedby', NAME_ENTRY_ERROR_ID)
	const inputBox = await entry.boundingBox()
	const errorBox = await refusal.boundingBox()
	if (inputBox === null || errorBox === null) throw new Error('the entry box or its refusal is not on screen, so their order cannot be read')
	expect(errorBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height)

	// The refusal is the entry's, so the name starts no read and no tab area is mounted to hold one: the sentence stands under the box and nowhere else.
	await expect(page.getByRole('tabpanel')).toHaveCount(0)
	await expect(page.getByRole('tablist')).toHaveCount(0)

	// The refusal is the entry's own, so it asks the wallet nothing: the connect's own reads are the whole log.
	expect((await readRequestLog(page)).length, 'a refused name starts no read beyond the connect').toBe(connectCalls)
	expect(failures).toEqual([])
})

// A refusal one tab owns stays in that tab while the other tabs read the same name.
test('a subname is refused inside the Renew tab while the Records tab reads it', async ({ page }) => {
	const calls = everyTabsCalls(
		ethRenewal(),
		ethRecords({ node: namehash(SUBNAME), resolver: ZERO, ethAddress: undefined, texts: {}, ancestorResolver: { node: namehash('vitalik.eth'), resolver: PARENT_RESOLVER } }),
		primaryName(),
	)
	await installMockWallet(page, walletScript(calls))
	await page.goto('/')
	await connect(page)
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })

	await submitName(page, SUBNAME)

	const renew = tabPanel(page, 'Renew')
	await expect(renew.getByRole('alert')).toHaveCount(1)
	await expect(renew.getByRole('alert')).toHaveText(SUBNAME_REFUSAL)

	// The refusal has no control of its own in the entry, so the entry carries neither the sentence nor a link to it.
	await expect(page.locator(`#${NAME_ENTRY_ERROR_ID}`)).toHaveCount(0)
	const alerts = page.getByRole('alert')
	await expect(alerts).toHaveCount(1)
	await expect(alerts.first()).toHaveText(SUBNAME_REFUSAL)
	await expect(entry).toHaveAttribute('aria-invalid', 'false')
	await expect(entry).not.toHaveAttribute('aria-describedby', NAME_ENTRY_ERROR_ID)

	const records = await openTab(page, 'Records')
	await expect(records.getByText(/sub.vitalik.eth has no resolver of its own/)).toBeVisible()
	await expect(records.getByText(/Its parent vitalik.eth has one/)).toBeVisible()
	await expect(records.getByRole('alert')).toHaveCount(0)
	await expect(entry).toHaveValue(SUBNAME)
})

// The strip is the tab list and the panel, and nothing else.
test('the strip carries no notice element in any state', async ({ page }) => {
	await installMockWallet(page, { ...walletScript(primaryRpcScript({ wallet: ACCOUNT, ethTarget: { name: NAME } })), holdSends: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)

	// Nothing has been sent yet, so the panel holds the read's own lines and the strip holds its two elements.
	await expect(page.locator('.tabs > *')).toHaveCount(2)

	const reverse = await openTab(page, 'Reverse')
	await reverse.getByRole('listitem').nth(1).getByRole('button').click()
	// A send in flight, on another tab than the one the reader is on: the strip still holds its two elements.
	for (const name of TABS_IN_ORDER) {
		await openTab(page, name)
		await expect(page.locator('.tabs > *')).toHaveCount(2)
	}

	await releaseSends(page)
})

// There is no wallet at all in this case, so the entry is the one control that still works.
test('a browser with no wallet keeps the name and starts no read', async ({ page }) => {
	await page.goto('/')
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await expect(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })).toBeEnabled()

	await submitName(page, NAME)

	await expect(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })).toBeEnabled()
	await expect(entry).toHaveValue(NAME)
	await expect(page.locator(`#${NAME_ENTRY_ERROR_ID}`)).toHaveCount(0)
	await expect(tabPanel(page, 'Renew').getByText(NO_WALLET_SENTENCE)).toBeVisible()
	expect(await page.evaluate(() => window.ethereum === undefined)).toBe(true)
})

// A wallet on another chain is the same page with a read that cannot start: the entry still takes and keeps the name, and nothing reaches the chain.
test('a wallet on another chain keeps the name and starts no read', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: SEPOLIA_CHAIN_ID })
	await page.goto('/')
	await connect(page)
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await expect(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })).toBeEnabled()

	await submitName(page, NAME)

	await expect(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })).toBeEnabled()
	await expect(entry).toHaveValue(NAME)
	await expect(page.locator(`#${NAME_ENTRY_ERROR_ID}`)).toHaveCount(0)
	for (const name of TABS_IN_ORDER) {
		const panel = await openTab(page, name)
		await expect(panel.getByText(WRONG_NETWORK_SENTENCE)).toBeVisible()
	}
	expect(await requestsFor(page, 'eth_call')).toEqual([])
	expect(await requestsFor(page, 'eth_getBlockByNumber')).toEqual([])
})

type Box = {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
	readonly bottom: number
	readonly right: number
}

type ScrollMetrics = {
	readonly clientWidth: number
	readonly scrollWidth: number
}

async function boxOf(locator: Locator, what: string): Promise<Box> {
	const box = await locator.boundingBox()
	if (box === null) throw new Error(`${what} is not on screen, so its geometry cannot be read`)
	return { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.y + box.height, right: box.x + box.width }
}

function boxAt(boxes: readonly Box[], index: number, what: string): Box {
	const box = boxes[index]
	if (box === undefined) throw new Error(`${what} is not on screen, so its geometry cannot be read`)
	return box
}

// A computed style is read as the browser resolved it, so a case states a relation between two elements and never a token's value.
async function styleOf(locator: Locator, property: string): Promise<string> {
	return locator.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)
}

function pixels(value: string): number {
	return Number.parseFloat(value)
}

// A border colour is absent when it draws nothing, which the browser resolves to a colour with no alpha.
function isTransparent(colour: string): boolean {
	const parts = /^rgba?\(([^)]+)\)$/.exec(colour)
	if (parts === null) return colour === 'transparent'
	const channels = (parts[1] ?? '').split(',').map((channel) => Number.parseFloat(channel.trim()))
	return channels.length === 4 && channels[3] === 0
}

async function tabBoxes(page: Page): Promise<readonly Box[]> {
	const boxes: Box[] = []
	for (const name of TABS_IN_ORDER) boxes.push(await boxOf(tab(page, name), `the ${name} tab`))
	return boxes
}

// The line two tabs share is read where a reader sees it: each tab's padding is painted with its own surface.
type TabBand = {
	readonly contentLeft: number
	readonly contentRight: number
	readonly paddingLeft: number
	readonly paddingRight: number
}

async function tabBand(locator: Locator): Promise<TabBand> {
	return locator.evaluate((element) => {
		const rect = element.getBoundingClientRect()
		const style = getComputedStyle(element)
		const paddingLeft = Number.parseFloat(style.paddingLeft)
		const paddingRight = Number.parseFloat(style.paddingRight)
		return {
			contentLeft: rect.left + Number.parseFloat(style.borderLeftWidth) + paddingLeft,
			contentRight: rect.right - Number.parseFloat(style.borderRightWidth) - paddingRight,
			paddingLeft,
			paddingRight,
		}
	})
}

async function sharedTabLine(page: Page, left: TabLabel, right: TabLabel): Promise<number> {
	const first = await tabBand(tab(page, left))
	const second = await tabBand(tab(page, right))
	return second.contentLeft - first.contentRight - first.paddingRight - second.paddingLeft
}

// The frame is one weight all the way round: every join between two tabs is the panel's own border and never the two tabs' edges added together.
async function expectSharedTabLines(page: Page, borderWidth: number): Promise<void> {
	for (let index = 1; index < TABS_IN_ORDER.length; index += 1) {
		const left = TABS_IN_ORDER[index - 1]
		const right = TABS_IN_ORDER[index]
		if (left === undefined || right === undefined) throw new Error('the strip is not the three tabs this case reads')
		expect(await sharedTabLine(page, left, right), `the line between the ${left} and ${right} tabs is the panel's own weight`).toBeCloseTo(borderWidth, 1)
	}
}

// The band is blind to this: two facing curves leave the band's width exactly as it was and still cut a notch out of the frame's top line at every join.
async function tabCornerRadii(locator: Locator): Promise<readonly [number, number]> {
	const corners = await locator.evaluate((element) => {
		const style = getComputedStyle(element)
		return [style.borderTopLeftRadius, style.borderTopRightRadius]
	})
	const [topLeft, topRight] = corners
	if (topLeft === undefined || topRight === undefined) throw new Error('the tab reports no top corner, so its join cannot be read')
	return [pixels(topLeft), pixels(topRight)]
}

async function expectSquareJoins(page: Page, panel: Locator): Promise<void> {
	const outer = pixels(await styleOf(panel, 'border-bottom-left-radius'))
	expect(outer, 'the frame turns its bottom corners, so the strip has a radius to carry at its own').toBeGreaterThan(0)
	for (const [index, name] of TABS_IN_ORDER.entries()) {
		const isFirst = index === 0
		const isLast = index === TABS_IN_ORDER.length - 1
		const [topLeft, topRight] = await tabCornerRadii(tab(page, name))
		expect(topLeft, `the ${name} tab's top-left corner is ${isFirst ? 'the frame radius the panel carries' : 'square, so the join above it is flush'}`).toBe(isFirst ? outer : 0)
		expect(topRight, `the ${name} tab's top-right corner is ${isLast ? 'the frame radius the panel carries' : 'square, so the join after it is flush'}`).toBe(isLast ? outer : 0)
	}
}

// The three tabs take an equal share of the strip, and a sub-pixel rounding difference is the only difference allowed.
function expectEqualWidths(boxes: readonly Box[]): void {
	const widths = boxes.map((box) => box.width)
	expect(Math.max(...widths) - Math.min(...widths), 'the three tabs take an equal share of the strip').toBeLessThanOrEqual(1)
}

// A run of text reports one client rect per line box it occupies when the rects are taken from a `Range` over its contents.
async function lineCount(locator: Locator): Promise<number> {
	return locator.evaluate((element) => {
		const range = document.createRange()
		range.selectNodeContents(element)
		return range.getClientRects().length
	})
}

async function scrollMetrics(page: Page): Promise<ScrollMetrics> {
	return page.evaluate(() => {
		const root = document.scrollingElement ?? document.documentElement
		return { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth }
	})
}

// The strip and the panel are one frame: every unselected tab owns the line along its own bottom edge at the panel's border weight and colour.
test('every tab draws the join on its own bottom edge, and the selected tab joins the panel instead', async ({ page }) => {
	await page.setViewportSize(WIDE)
	await page.goto('/')
	await revealTabArea(page)
	const panel = page.getByRole('tabpanel')
	const panelBox = await boxOf(panel, 'the panel')
	const strip = page.getByRole('tablist', { name: TAB_LIST_LABEL })
	expect(pixels(await styleOf(panel, 'border-top-width')), 'the panel draws no top border of its own').toBe(0)
	const panelBorder = await styleOf(panel, 'border-left-color')
	const borderWidth = pixels(await styleOf(panel, 'border-left-width'))
	expect(borderWidth, 'the panel draws the side border the strip meets').toBeGreaterThan(0)

	// The line under the strip is the tabs' own.
	expect(pixels(await styleOf(strip, 'border-bottom-width')), 'the strip draws no join line of its own').toBe(0)

	const boxes = await tabBoxes(page)
	expect(new Set(boxes.map((box) => Math.round(box.y))).size, 'at 1280px the three tabs share one row').toBe(1)
	for (const [index, name] of TABS_IN_ORDER.entries()) {
		expect(Math.abs(boxAt(boxes, index, `the ${name} tab`).bottom - panelBox.y), `the ${name} tab's bottom edge meets the panel's top edge`).toBeLessThanOrEqual(1)
	}

	// Every tab but the selected one closes the frame along its own bottom edge, at the panel's weight and colour.
	const selected = tab(page, 'Renew')
	for (const name of otherTabs('Renew')) {
		expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab owns a bottom edge`).toBe(borderWidth)
		expect(await styleOf(tab(page, name), 'border-bottom-color'), `the ${name} tab draws the join in the panel's own border colour`).toBe(panelBorder)
		expect(await styleOf(tab(page, name), 'box-shadow'), `the ${name} tab paints no shadow`).toBe('none')
	}
	expect(pixels(await styleOf(selected, 'border-bottom-width')), 'the selected tab draws no edge along the join, so the surface carries it').toBe(0)
	expect(await styleOf(selected, 'box-shadow'), 'the join is a border and never a shadow').toBe('none')

	// The width the selected tab drops from its bottom edge is padding instead.
	const selectedBox = boxAt(boxes, TABS_IN_ORDER.indexOf('Renew'), 'the Renew tab')
	for (const name of otherTabs('Renew')) expect(selectedBox.height, `the selected tab is the height the ${name} tab is, so selection moves no box`).toBeCloseTo(boxAt(boxes, TABS_IN_ORDER.indexOf(name), `the ${name} tab`).height, 1)
	expect(Math.abs(selectedBox.bottom - panelBox.y), "the selected tab's surface reaches the panel's top edge").toBeLessThanOrEqual(1)
	expect(pixels(await styleOf(selected, 'padding-bottom')), 'the selected tab takes the dropped border width back as padding').toBeGreaterThan(pixels(await styleOf(tab(page, 'Reverse'), 'padding-bottom')))

	// The selected tab's surface is the panel's, which is what makes the two read as one frame rather than as two blocks with a rule between them.
	const surface = await styleOf(panel, 'background-color')
	expect(await styleOf(selected, 'background-color'), 'the selected tab carries the panel surface').toBe(surface)
	expect(isTransparent(surface), 'the surface the selected tab shares is a colour and not nothing').toBe(false)

	// The tabs sit adjacent rather than apart: each tab's right edge is the next tab's left edge.
	for (let index = 1; index < boxes.length; index += 1) {
		expect(Math.abs(boxAt(boxes, index - 1, 'a tab').right - boxAt(boxes, index, 'the next tab').x), 'each tab meets the next one rather than leaving a gutter between them').toBeLessThanOrEqual(1)
	}
	expect(Math.abs(boxAt(boxes, 0, 'the Renew tab').x - panelBox.x), "the strip's left edge is the panel's left edge").toBeLessThanOrEqual(1)
	expect(Math.abs(boxAt(boxes, boxes.length - 1, 'the Records tab').right - panelBox.right), "the strip's right edge is the panel's right edge").toBeLessThanOrEqual(1)
	// Adjacent tabs at the panel's weight: the two edges that meet draw one line, not two, so the frame is no heavier at a join than along its own side.
	await expectSharedTabLines(page, borderWidth)
	// Adjacent tabs with square facing corners: the frame's top line runs across each join instead of turning back on itself twice.
	await expectSquareJoins(page, panel)

	// Selection is the surface and the text colour alone: the selected tab's frame is the frame its neighbours and the panel draw.
	for (const side of ['top', 'left', 'right']) {
		expect(await styleOf(selected, `border-${side}-color`), `the selected tab's ${side} edge is the frame's own colour`).toBe(panelBorder)
		for (const name of otherTabs('Renew')) expect(await styleOf(tab(page, name), `border-${side}-color`), `the ${name} tab's ${side} edge is the same colour`).toBe(panelBorder)
	}
	const selectedSurface = await styleOf(selected, 'background-color')
	const selectedText = await styleOf(selected, 'color')
	for (const name of otherTabs('Renew')) {
		expect(await styleOf(tab(page, name), 'background-color'), `the ${name} tab's surface differs from the selected tab's`).not.toBe(selectedSurface)
		expect(await styleOf(tab(page, name), 'color'), `the ${name} tab's text colour differs from the selected tab's`).not.toBe(selectedText)
	}
})

// Selection moves the surface and the text colour, never the box.
test('selecting another tab moves no text, and the focus ring is drawn around the tab', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	const renew = tab(page, 'Renew')
	const renewName = renew.locator('.tabs__name')
	const before = { tab: await boxOf(renew, 'the Renew tab'), name: await boxOf(renewName, 'the Renew name') }

	await openTab(page, 'Records')

	const after = { tab: await boxOf(renew, 'the Renew tab'), name: await boxOf(renewName, 'the Renew name') }
	expect(after.tab.height).toBeCloseTo(before.tab.height, 0)
	expect(after.tab.width).toBeCloseTo(before.tab.width, 0)
	expect(after.name.y).toBeCloseTo(before.name.y, 0)

	// The ring follows the selection, and no ancestor clips it.
	await tab(page, 'Renew').click()
	await page.keyboard.press('ArrowRight')
	const focused = tab(page, 'Reverse')
	await expect(focused).toBeFocused()
	expect(await styleOf(focused, 'outline-style'), 'the focused tab keeps a focus ring').not.toBe('none')
	expect(pixels(await styleOf(focused, 'outline-width')), 'the focus ring has a width to see').toBeGreaterThan(0)
	const clipped = await focused.evaluate((element) => {
		for (let node = element.parentElement; node !== null; node = node.parentElement) {
			const style = getComputedStyle(node)
			if (style.overflow !== 'visible' || style.overflowX !== 'visible' || style.overflowY !== 'visible') return true
		}
		return false
	})
	expect(clipped, 'no ancestor clips the focus ring').toBe(false)
})

// The tab's size is a clamp whose middle term only decides the size inside a band of strip widths: above that band the ceiling is the base step and below it the floor is the scale's lowest step, so a case in the band is what proves the falloff engages rather than staying clamped at one token.
// The band is a strip of about 408px to 578px, which is a window of about 440px to 610px, so 560px sits inside it and 1280px and 300px sit outside it on either side.
test('the tab text follows the strip inside the clamp band and stops at a token outside it', async ({ page }) => {
	const fontSizeAt = async (width: number): Promise<number> => {
		await page.setViewportSize({ width, height: 800 })
		await page.goto('/')
		await revealTabArea(page)
		return pixels(await styleOf(tab(page, 'Renew'), 'font-size'))
	}

	const wide = await fontSizeAt(1280)
	const middle = await fontSizeAt(560)
	const narrow = await fontSizeAt(360)

	expect(middle, 'a strip at 560px is inside the band, so its size is above the floor the narrow strip is clamped to').toBeGreaterThan(narrow)
	expect(middle, 'and that size is still below the ceiling the wide strip is clamped to').toBeLessThan(wide)
})

// The strip is drawn from the 520px band down to the 300px floor with one rule at every width in between: three equal tabs on one row, every tab's box inside the window, the row's bottom edge on the panel's top edge, and nothing the strip carries scrolling the page sideways.
// The type falls with the strip rather than at a breakpoint, so both runs of text are measured at each width: each is one line and each stays inside the tab that holds it, which is what the clamp and the tab's own `min-width: 0` are for.
const STRIP_BANDS: readonly (readonly [{ readonly width: number; readonly height: number }, string])[] = [
	[MID, '520px'],
	[NARROW, '360px'],
	[FLOOR, '300px'],
]

// Selection drops the bottom edge's width and takes it back as padding, so the join is the selected tab's own surface reaching the panel: its box stays the height of the tabs beside it, and those still close the frame at the panel's own weight and colour.
// The last block of each band reads the same strip again with its rightmost tab selected, where the dropped edge is the strip's right end and the panel's top edge at once.
test('the strip holds three equal tabs on one row and joins the panel at 520px, 360px and 300px', async ({ page }) => {
	for (const [viewport, band] of STRIP_BANDS) {
		await page.setViewportSize(viewport)
		await page.goto('/')
		await revealTabArea(page)

		const panel = page.getByRole('tabpanel')
		const panelBox = await boxOf(panel, 'the panel')
		const panelBorder = await styleOf(panel, 'border-left-color')
		const borderWidth = pixels(await styleOf(panel, 'border-left-width'))
		const metrics = await scrollMetrics(page)
		const boxes = await tabBoxes(page)
		const selected = tab(page, 'Renew')

		expect(metrics.scrollWidth, `the page must not scroll sideways at ${band}`).toBeLessThanOrEqual(metrics.clientWidth)
		expect(new Set(boxes.map((box) => Math.round(box.y))).size, `the three tabs share one row at ${band}`).toBe(1)
		expectEqualWidths(boxes)

		for (const [index, name] of TABS_IN_ORDER.entries()) {
			const box = boxAt(boxes, index, `the ${name} tab`)
			expect(box.x, `the ${name} tab starts inside the window at ${band}`).toBeGreaterThanOrEqual(0)
			expect(box.right, `the ${name} tab stays inside the window at ${band}`).toBeLessThanOrEqual(metrics.clientWidth + 1)
			expect(Math.abs(box.bottom - panelBox.y), `the ${name} tab's bottom edge meets the panel's top edge at ${band}`).toBeLessThanOrEqual(1)

			const nameRun = tab(page, name).locator('.tabs__name')
			const sublabelRun = tab(page, name).locator('.tabs__sublabel')
			expect((await boxOf(nameRun, `the ${name} tab name`)).right, `the ${name} name stays inside its tab at ${band}`).toBeLessThanOrEqual(box.right + 1)
			expect((await boxOf(sublabelRun, `the ${name} tab sub-label`)).right, `the ${name} sub-label stays inside its tab at ${band}`).toBeLessThanOrEqual(box.right + 1)
			expect(await lineCount(nameRun), `the ${name} name is one line at ${band}`).toBe(1)
			expect(await lineCount(sublabelRun), `the ${name} sub-label is one line at ${band}`).toBe(1)
		}

		// The strip's own edges are the panel's, so the frame is one box at this width as well, and every join between two tabs draws the panel's weight once rather than twice.
		expect(Math.abs(boxAt(boxes, 0, 'the Renew tab').x - panelBox.x), `the strip's left edge is the panel's left edge at ${band}`).toBeLessThanOrEqual(1)
		expect(Math.abs(boxAt(boxes, boxes.length - 1, 'the Records tab').right - panelBox.right), `the strip's right edge is the panel's right edge at ${band}`).toBeLessThanOrEqual(1)
		await expectSharedTabLines(page, borderWidth)

		const selectedBox = boxAt(boxes, TABS_IN_ORDER.indexOf('Renew'), 'the Renew tab')
		expect(pixels(await styleOf(selected, 'border-bottom-width')), `the selected tab draws no line at the join at ${band}`).toBe(0)
		expect(await styleOf(selected, 'box-shadow'), `the join at ${band} is a border and never a shadow`).toBe('none')
		expect(await styleOf(selected, 'background-color'), `the selected tab carries the panel surface across the join at ${band}`).toBe(await styleOf(panel, 'background-color'))
		for (const name of otherTabs('Renew')) {
			expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab keeps the border weight the join is measured by at ${band}`).toBe(borderWidth)
			expect(await styleOf(tab(page, name), 'border-bottom-color'), `the ${name} tab closes the frame in the panel's own border colour at ${band}`).toBe(panelBorder)
			expect(await styleOf(tab(page, name), 'color'), `the ${name} tab's text colour differs from the selected tab's at ${band}`).not.toBe(await styleOf(selected, 'color'))
			expect(selectedBox.height, `the selected tab is the height the ${name} tab is, so the dropped edge moves no box at ${band}`).toBeCloseTo(boxAt(boxes, TABS_IN_ORDER.indexOf(name), `the ${name} tab`).height, 1)
		}
		expect(pixels(await styleOf(page.getByRole('tablist', { name: TAB_LIST_LABEL }), 'border-bottom-width')), `the strip draws no join line of its own at ${band}`).toBe(0)

		const recordsPanel = await openTab(page, 'Records')
		const recordsBox = await boxOf(recordsPanel, 'the panel')
		const recordsSelected = tab(page, 'Records')
		const recordsSelectedBox = await boxOf(recordsSelected, 'the Records tab')
		const afterMetrics = await scrollMetrics(page)
		const afterBoxes = await tabBoxes(page)
		const recordsBorder = await styleOf(recordsPanel, 'border-left-color')
		expect(afterMetrics.scrollWidth, `the Records panel must not scroll sideways at ${band}`).toBeLessThanOrEqual(afterMetrics.clientWidth)
		expect(new Set(afterBoxes.map((box) => Math.round(box.y))).size, `the three tabs share one row at ${band} with the rightmost one selected`).toBe(1)
		expectEqualWidths(afterBoxes)
		expect(Math.abs(recordsSelectedBox.bottom - recordsBox.y), `the rightmost tab's bottom edge meets the panel's top edge at ${band}`).toBeLessThanOrEqual(1)
		expect(pixels(await styleOf(recordsSelected, 'border-bottom-width')), `the rightmost selected tab draws no line at the join at ${band}`).toBe(0)
		expect(await styleOf(recordsSelected, 'box-shadow'), `the join at ${band} is a border and never a shadow`).toBe('none')
		expect(await styleOf(recordsSelected, 'background-color'), `the rightmost selected tab carries the panel surface across the join at ${band}`).toBe(await styleOf(recordsPanel, 'background-color'))
		expect(recordsSelectedBox.height, `the rightmost selected tab is the height the tabs beside it are at ${band}`).toBeCloseTo(boxAt(afterBoxes, 0, 'the Renew tab').height, 1)
		for (const name of otherTabs('Records')) {
			expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab keeps the border weight the join is measured by at ${band}`).toBe(borderWidth)
			expect(await styleOf(tab(page, name), 'border-bottom-color'), `the ${name} tab draws the join in the panel's own border colour at ${band}`).toBe(recordsBorder)
		}
	}
})
