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
// The rows the record form lists before any answer: one per curated field, which is the set the panel renders in every state of a read that has not failed.
const CURATED_ROWS = curatedRecordFields().length
const WRONG_NETWORK_SENTENCE = 'Wrong network: your wallet is on another chain. Switch your wallet to Ethereum mainnet to unblock this page.'
// The account a wallet move announces: any account but the connected one is another wallet as far as every tab's reads are concerned.
const OTHER_ACCOUNT = '0x1111111111111111111111111111111111111111'
const FOREIGN_NAME_REFUSAL = 'This page reads .gwei and .eth names, so alice.com cannot be read here.'
// The `.gwei` primary name the second fixture has set, so the clear is offered, and the name typed over the read that freezes the controls those sentences name.
const GWEI_NAME = 'alice.gwei'
const UNREAD_NAME = 'bob.gwei'
const CLEAR = PRIMARY_CLEAR_LABEL
const SUBNAME_REFUSAL = 'sub.vitalik.eth is a subname, and renewal works on a second-level name such as alice.gwei or alice.eth.'
const PRIMARY_LINES = ['.gwei primary name: -', '.eth primary name: -']
// The sentences the store writes for a name the page does not hold, which is what the emptied box of a wallet move leaves every panel that carries a disabled control saying: the Reverse tab asks for the account's primary name and the Renew tab asks for the name to renew, because those are two subjects rather than one.
const ASK_FOR_A_NAME = 'Type the name you want your account to show as its primary name.'
const RENEW_ASK_FOR_A_NAME = 'Type the name you want to renew.'
// The three pairs are written out here rather than taken from `TABS`, so a regression in either rendered string fails instead of agreeing with itself: the sub-label is what the tab prints under its R name, and the phrase its panel answers to as well.
const PAIRS: readonly (readonly [TabLabel, string])[] = [
	['Renew', 'Renew a name'],
	['Reverse', 'Primary name'],
	['Records', 'Edit records'],
]
const WIDE = { width: 1280, height: 900 }
const NARROW = { width: 360, height: 640 }
const MID = { width: 520, height: 800 }
// The page's own floor, `body { min-width: 18.75rem }` at the root's 16px: the narrowest window the strip is drawn for, and the width the tab's smallest type step is chosen at.
const FLOOR = { width: 300, height: 640 }

function otherTabs(name: TabLabel): readonly TabLabel[] {
	return TABS_IN_ORDER.filter((entry) => entry !== name)
}

// The connect also starts the account's own reverse lookup, and a fixture that configures a record fills the box from it and reads every tab: the wait for the wallet's log to stop growing is what puts that round behind the case, so the name a case submits is the one it asserts on.
async function connect(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await settledRequestLog(page)
}

// The state every panel answers in its own words, and the one no flow in this page can leave on its own: a wallet that moves during a send drops every read and empties the box, while the flow it superseded keeps the page's send slot until its executor reports.
async function installWalletHoldingSends(page: Page): Promise<void> {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdSends: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	await tabPanel(page, 'Renew').getByRole('button', { name: APPROVE, exact: true }).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])
}

// The other state a send holds the slot in, and the one a wallet move cannot reach: every read has landed, the box holds a name none of them read, and the flow that holds the slot is one this page started — so the refusals that name a press are on screen beside the frozen controls they name at once.
// The clear is that flow, because it is the one press the Reverse tab offers beside that refusal: a `.gwei` name is set, so the tab states the clause about its clear, and clicking it freezes the box's `Read` and that clear together.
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

// The state a busy line of the flow's own is read in, and the one no send of this page can leave on its own: the wallet reported a hash, its receipt never arrived, and a wallet move stopped the flow — so the panel's line is about a transaction that may still be mined, and the box's `Read` is frozen by the flow that line is about.
async function installWalletMovingAfterSending(page: Page): Promise<void> {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdReceipts: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	await tabPanel(page, 'Renew').getByRole('button', { name: APPROVE, exact: true }).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_getTransactionReceipt')).length).toBe(1)
	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])
}

// The strip is one tab stop and one panel: this case pins the order left to right, the selected state, the roving `tabindex`, and that `aria-controls` names the one panel the page mounted.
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
		// Only the selected panel is in the DOM, so only the selected tab names one: an `aria-controls` on a tab whose panel is unmounted would resolve to nothing.
		for (const other of otherTabs(name)) expect(await tab(page, other).getAttribute('aria-controls'), `the ${other} tab is not selected, so it must name no panel`).toBeNull()
	}
})

// The strip renders the pair, not only the data it is built from: the visible name of every tab is the R name alone, the line under it is the phrase that tab's panel answers to, and the two together are the tab's accessible name.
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

// A panel opens straight into its body: the phrase the strip's sub-label carries is the panel's accessible name as well, and the heading that carries it is clipped to a pixel rather than drawn under the tab that has just said it.
// The heading stays in the DOM, because `aria-labelledby` points at its id and every case here reaches a panel by that name.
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

		// The clipping is read from computed style and from the box, because a clipped element is still on the page and still in the accessibility tree: it is the drawn title that is gone.
		const clipped = await heading.evaluate((element) => {
			const rect = element.getBoundingClientRect()
			return { width: rect.width, height: rect.height, clipPath: getComputedStyle(element).clipPath }
		})
		expect(Math.round(clipped.width), `the ${name} panel's heading is clipped rather than drawn`).toBeLessThanOrEqual(1)
		expect(Math.round(clipped.height), `the ${name} panel's heading takes no line of the panel`).toBeLessThanOrEqual(1)
		expect(clipped.clipPath, `the ${name} panel's heading is hidden by the sheet's clip technique`).toBe('inset(50%)')

		// The heading is absolute, so it spends no line of the panel above its body: the body starts where the clipped heading sits, which is the panel's own content top.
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

// Each modified key is dispatched rather than pressed, because Chromium answers some Alt-modified arrows itself and this case is about what the page's own handler does with them.
// The flags are read at the window, after the strip's handler has had the event: `false` is a key the page left to the browser, and the arrow pressed at the end is the same observation of a key it does consume.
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
	// The record read this tab shares with the editor answers another account for the address record, so the first of the two steps is what it offers, and its item names the two subjects that step joins.
	await expect(reverse.getByRole('listitem').first()).toHaveText(`Point ${NAME} at ${formatAddress(ACCOUNT)}.`)
	await expect(reverse.getByRole('listitem').first().getByRole('button')).toHaveText(STEP_LABEL)
	await expect(reverse.getByRole('listitem').first().getByRole('button')).toBeEnabled()
	await expect(entry).toHaveValue(NAME)

	const records = await openTab(page, 'Records')
	await expect(records.getByText(`On chain: ${OWNER_CHECKSUMMED}`)).toBeVisible()
	await expect(records.getByText(`On chain: ${URL_TEXT}`)).toBeVisible()
	await expect(entry).toHaveValue(NAME)

	// One click is one read round per tab and no second round, so every figure above came from the submission that was made once — and the connect's own round is not one of them.
	expect((await requestsFor(page, 'eth_getBlockByNumber')).length - roundsAfterConnect, 'one submit should start exactly one read round per tab').toBe(3)
	expect(failures).toEqual([])
})

// The frozen name box draws its wait on the control a send freezes, whichever control started the send: the mark comes before the label the control keeps, so the control is still reached by the name `Read`, and the settlement's own render answers the same flag the disabled state does.
test('the frozen name box draws the wait on its one control and clears it when the send settles', async ({ page }) => {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdSends: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)

	// Nothing is in flight yet, so the control is its plain label and draws no mark.
	const read = page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })
	await expect(read).toBeEnabled()
	await expect(read.locator('.spinner')).toHaveCount(0)

	// The press freezes the box and draws the wait on the control in the same render.
	await tabPanel(page, 'Renew').getByRole('button', { name: APPROVE, exact: true }).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	await expect(read).toBeDisabled()
	await expect(read).toHaveText(NAME_ENTRY_SUBMIT_LABEL)
	await expect(read.locator('.spinner')).toHaveCount(1)

	// The mark goes with the send it was drawn for, in the render that settles it.
	await releaseSends(page)
	await expect(read).toBeEnabled()
	await expect(read.locator('.spinner')).toHaveCount(0)
})

// The sentences a state of the page is stated in, which is every notice, error, banner and total paragraph, the `aria-busy` progress line included: a busy line is still read on screen, so the rule below holds for it too — a sentence names no control the same render disables.
// The Renew tab's price line is one of them because the refusal a decision answers takes that line's place, so the sentence naming the Read button above the tabs is read from there.
const STATE_SENTENCES = 'p.notice, p.error, p.banner, p.quote__total'

// The two controls whose own label changes while a send runs, so a sentence naming one of them while it is frozen names the word the button is not showing: each label a send renders maps back to the label the same view renders when nothing holds the control, and both come from the constants the views build them from rather than from a copy here.
const IDLE_LABELS: Readonly<Record<string, string>> = {
	[RECORDS_SAVE_SENDING]: RECORDS_SAVE_LABEL,
	[PRIMARY_CLEAR_SENDING]: PRIMARY_CLEAR_LABEL,
}

type NamedControl = {
	readonly index: number
	readonly name: string
}

// Every control on the page whose own accessible name a sentence carries, which is what makes the cases below catch an instance nobody listed rather than the ones they were written for.
// A control a send has frozen is matched against the label it carries when idle as well as the one it shows, because that idle label is the word a sentence names while the control is mid-send: matching the shown text alone lets such a sentence pass for want of a button carrying its word.
async function controlsNamedBy(page: Page, sentences: readonly string[]): Promise<readonly NamedControl[]> {
	const shown = await page.getByRole('button').evaluateAll((buttons) => buttons.map((button) => (button.textContent ?? '').trim()))
	return shown.flatMap((text, index) => {
		const idle = IDLE_LABELS[text]
		const names = idle === undefined ? [text] : [text, idle]
		const name = names.find((candidate) => candidate.length > 0 && sentences.some((sentence) => sentence.includes(candidate)))
		return name === undefined ? [] : [{ index, name }]
	})
}

// The guard, stated once for any state of the page: every control a visible notice, error or banner names is enabled in that same render, because a sentence that names a frozen control tells the reader to press something and leaves it dead a few pixels away.
async function expectNamedControlsEnabled(page: Page): Promise<void> {
	const sentences = await page.locator(STATE_SENTENCES).allTextContents()
	for (const control of await controlsNamedBy(page, sentences)) {
		await expect(page.getByRole('button').nth(control.index), `a visible sentence names the ${control.name} control, which this render freezes`).toBeEnabled()
	}
}

// The same guard in the state every panel answers in its own words: a wallet that moved during a send dropped all three reads and emptied the box, while the flow it superseded holds the send slot until its executor reports, so the box's submit and the Records tab's re-read are frozen together.
test('no notice in the wallet-move state names a control that render disables', async ({ page }) => {
	await installWalletHoldingSends(page)

	// The state leaves sentences on the page — the Renew tab's own line about the flow it stopped and the Reverse tab's ask for a name — so the guard has something to read rather than passing on a page that states nothing.
	await expect(page.locator(STATE_SENTENCES).first()).toBeVisible()
	for (const name of TABS_IN_ORDER) {
		await openTab(page, name)
		await expectNamedControlsEnabled(page)
	}

	await releaseSends(page)
})

// The guard in the state a wallet move cannot reach, which is the one that names presses most: every read landed, the box holds a name none of them read, and a send this page started holds the slot — so `Read`, the Records save, the Records re-read and the Reverse tab's clear are all frozen while their refusals are on screen.
// It is the second fixture rather than a second guard, because one state cannot make the rule impossible to break: the sentences differ with the reads, and this one states a refusal the empty-box state has no read to make.
test('no notice in the typed-over-a-read state names a control that render disables', async ({ page }) => {
	await installSendsHeldOverTypedName(page)

	for (const name of TABS_IN_ORDER) {
		const panel = await openTab(page, name)
		await expect(panel.locator(STATE_SENTENCES).first()).toBeVisible()
		await expectNamedControlsEnabled(page)
	}

	await releaseSends(page)
})

// The guard on the sentence a stopped flow leaves, which is the paragraph the two states above never reach: it names the transaction that may still be mined and the one way out, and while that flow holds the send slot the box's `Read` is frozen — so the sentence states the wait rather than a press the reader would find dead a few pixels away.
test('no sentence in the state a stopped send leaves names a control that render disables', async ({ page }) => {
	await installWalletMovingAfterSending(page)

	// The panel's own line about the stopped flow is on screen in this state, so the guard cannot pass by finding no sentence to read, and that line carries no busy flag: the page has stopped waiting on the flow, so nothing withholds it.
	const stoppedLine = tabPanel(page, 'Renew').locator('p.notice').filter({ hasText: 'A transaction it already sent may still be mined' })
	await expect(stoppedLine).toBeVisible()
	expect(await stoppedLine.getAttribute('aria-busy')).toBeNull()
	for (const name of TABS_IN_ORDER) {
		await openTab(page, name)
		await expectNamedControlsEnabled(page)
	}

	await releaseReceipts(page)
})

// The state a wallet move leaves mid-send, pinned as what it renders: the entry's marker is cleared with the draft the move emptied, and the tab area stays on the page only because the flow the move stopped is not idle.
// No read of the emptied box is running, so every tab renders the body the dropped read laid out with nothing in its value slots — no round is outstanding, so no slot marks a wait that could never end — and each panel that shows a disabled control states the store's wording for the name the page does not hold, in its own tab's words: the Reverse tab asks for the account's primary name in its alert slot and the Renew tab asks for the name to renew in its region, while the Records tab renders the same form it renders in every state of a read that has not failed, with every value empty and every control disabled.
test('a wallet move during a send keeps the tab area and leaves each panel as the dropped read left it', async ({ page }) => {
	await installWalletHoldingSends(page)

	// The area stays and the box it was submitted from is empty, which is the pair this state is: the marker is gone and the flow still holds the page.
	await expect(page.getByRole('tablist', { name: TAB_LIST_LABEL })).toHaveCount(1)
	await expect(page.getByRole('tabpanel')).toHaveCount(1)
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toHaveValue('')
	// The tab that owns the flow states it in its own panel and says nothing in the strip, so the strip's region is empty here.
	await expect(page.locator('p.tabs__notice[role="status"]')).toHaveText('')

	// The Renew tab keeps the flow's own line beside the body its read was laid out in: the owner row and all four price lines are still there with nothing in their slots, because the read that would have filled them was dropped, and both steps are frozen by the held send slot.
	const renew = tabPanel(page, 'Renew')
	await expect(renew.locator('p.notice').filter({ hasText: 'changed account while this transaction was in progress' })).toHaveText(/^Your wallet changed account while this transaction was in progress/)
	await expect(renew.getByLabel('Renewal period in years')).toBeDisabled()
	// The figures are absent and every control in the body is disabled, so the region states the name the page does not hold rather than a mark: nothing is outstanding for a read that never started, and the ask is the Renew tab's own.
	await expect(renew.locator('p.status')).toHaveText(RENEW_ASK_FOR_A_NAME)
	await expect(renew.locator('.quote__line, .quote__total')).toHaveCount(4)
	await expect(renew.locator('.quote .spinner')).toHaveCount(0)
	await expect(renew.locator('p.panel__meta').first()).toHaveText('')
	// The row's address slot is the element the answer lands in, so it is still on the panel holding nothing rather than gone with the label.
	await expect(renew.locator('p.panel__meta').first().locator('span.panel__address')).toHaveCount(1)
	// No mark is left anywhere in the panel, the running step control's included: the flow a wallet move stopped will never settle, so a ring on that control would be the same false signal as one on the frozen `Read`, and the line above is what states the hold while each item keeps its own word and its disabled control.
	await expect(renew.locator('.spinner')).toHaveCount(0)
	for (const item of await renew.getByRole('listitem').all()) await expect(item.getByRole('button')).toBeDisabled()

	// The Reverse tab states no value for either system and asks for the name the move emptied; its two steps name the account alone, because a name the page does not have would leave a hole in the sentence, and the clear is offered nothing to clear.
	const reverse = await openTab(page, 'Reverse')
	// The flow the move stopped will send nothing more, so the strip says that rather than promising a finish it cannot deliver, and it names the same reload the Renew panel's own line ends on.
	await expect(page.locator('p.tabs__notice[role="status"]')).toHaveText(/^This page has stopped waiting on another transaction in the Renew tab, so these controls stay disabled\. Reload this page to start again\.$/)
	await expect(reverse.locator('p.status .status__line')).toHaveText(['', ''])
	// The region is never `:empty` on this tab, because its two lines are on the panel in every state: the sheet's clipping rule also covers a region whose every line states nothing, so this panel spends none of its spacing while it states no value.
	const regionStyle = await reverse.locator('p.status').evaluate((element) => {
		const computed = getComputedStyle(element)
		return { position: computed.position, clipPath: computed.clipPath, marginTop: computed.marginTop }
	})
	expect(regionStyle.position, 'an empty region is taken out of the flow rather than removed').toBe('absolute')
	expect(regionStyle.clipPath).toBe('inset(50%)')
	expect(regionStyle.marginTop, 'a region whose every line states nothing spends none of the panel\'s spacing').toBe('0px')
	// The alert slot is on the page from the first render, and it holds this state's sentence: the box the move emptied has no name for either step, so the disabled controls above it state that rather than nothing.
	await expect(reverse.getByRole('alert')).toHaveText(ASK_FOR_A_NAME)
	const items = reverse.getByRole('listitem')
	await expect(items).toHaveCount(2)
	await expect(items.nth(0)).toHaveText(`Point ${formatAddress(OTHER_ACCOUNT)}.`)
	await expect(items.nth(1)).toHaveText(`Point ${formatAddress(OTHER_ACCOUNT)}.`)
	for (const item of await items.all()) await expect(item.getByRole('button')).toBeDisabled()
	await expect(reverse.getByRole('button', { name: CLEAR, exact: true })).toBeDisabled()

	// The Records tab is the body this state is pinned for: a read that never ran leaves the form on the panel with every value empty and every control shut, and the region that would announce a read holds nothing — no round is outstanding, so no mark stands in a value's place.
	// The rows are the curated list's, so this state and the one a read lands in render the same three groups, both adders and the save beside the re-read; only the values and the controls' `disabled` differ.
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

// The tab area leaves the page when a wallet move clears the name it was showing, and a browser answers a focus whose element is removed by putting it on the page body: a keyboard reader would land at the top of the document with the control they were on gone.
// The name box is where the next name is typed, so that is where focus goes, and the box is reached by the id the entry renders rather than by an index into the page.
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

// The move takes no focus the reader still holds: the tab area is the only thing that leaves the page, so a reader who is on a control outside it stays there.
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

// The other way a wallet move takes the focused control off the page: the area stays, because a settled flow keeps it there, and the wallet can no longer read, so every panel replaces its body with its gate sentence and the control the reader was on goes with it.
// The loss is the same one the case above pins, so the same seam answers it: the name box takes the focus the browser would otherwise drop on the page body.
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
	// It is the page's only alert, and it sits below the box it is about rather than in a tab that never read anything: no name was submitted, so the strip's own alert region is not on the page either.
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

// A refusal one tab owns stays in that tab while the other tabs read the same name: the subname is renewal's own limit, and the Records tab answers for the subname itself.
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

	// The refusal has no control of its own in the entry, so the entry carries neither the sentence nor a link to it: the panel states it, and the strip's own alert region follows it in the document and stays empty.
	await expect(page.locator(`#${NAME_ENTRY_ERROR_ID}`)).toHaveCount(0)
	const alerts = page.getByRole('alert')
	await expect(alerts).toHaveCount(2)
	await expect(alerts.nth(0)).toHaveText(SUBNAME_REFUSAL)
	await expect(alerts.nth(1)).toHaveText('')
	await expect(entry).toHaveAttribute('aria-invalid', 'false')
	await expect(entry).not.toHaveAttribute('aria-describedby', NAME_ENTRY_ERROR_ID)

	const records = await openTab(page, 'Records')
	await expect(records.getByText(/sub.vitalik.eth has no resolver of its own/)).toBeVisible()
	await expect(records.getByText(/Its parent vitalik.eth has one/)).toBeVisible()
	await expect(records.getByRole('alert')).toHaveCount(0)
	await expect(entry).toHaveValue(SUBNAME)
})

// A live region announces a change to text it already holds, so a notice cannot be created together with the panel a tab switch mounts: the regions belong to the strip, one per role, and a tab switch replaces the panel and leaves them where they are.
test('the notice regions are the strip\'s own, one per role, and outside the panel', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)

	// Nothing has happened yet, so the strip's two regions are the page's only ones of their role.
	const status = page.getByRole('status')
	const alert = page.getByRole('alert')
	await expect(status).toHaveCount(1)
	await expect(alert).toHaveCount(1)
	// With nothing to say both are on the page and empty, so the first sentence is a change to text a region already holds.
	await expect(status).toHaveText('')
	await expect(alert).toHaveText('')

	for (const name of TABS_IN_ORDER) {
		const panel = await openTab(page, name)
		await expect(status).toHaveCount(1)
		await expect(alert).toHaveCount(1)
		// The notices stay identified by their class here, because the fact is structural: they belong to the strip, so no strip notice is inside the panel a tab mounts.
		await expect(panel.locator('.tabs__notice')).toHaveCount(0)
	}
})

// With nothing to say, a region carries no child and asks for no room: the shell ends at the panel's bottom edge rather than one blank line below it, so the gap a reader could get depends on an element that is empty by construction rather than on how a browser counts an empty text node.
test('an empty notice region leaves no gap below the panel', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)
	const shellBox = await boxOf(page.locator('.tabs'), 'the tabbed shell')
	const panelBox = await boxOf(page.getByRole('tabpanel'), 'the panel')
	const notices = page.locator('p.tabs__notice')
	await expect(notices).toHaveCount(2)

	for (const role of ['status', 'alert']) {
		const notice = page.locator(`p.tabs__notice[role="${role}"]`)
		await expect(notice).toHaveText('')
		expect(pixels(await styleOf(notice, 'margin-top')), `the empty ${role} region asks for no space`).toBe(0)
		expect(Math.round((await rectOf(notice)).height), `the empty ${role} region takes no height`).toBe(0)
	}
	expect(Math.abs(shellBox.bottom - panelBox.bottom), 'the shell ends at the panel rather than at a reserved gap').toBeLessThanOrEqual(1)

	// The two roles are one notice in one size: both paragraphs take the page's base text step, so a settlement's sentence does not change size when its role changes.
	const noticeSizes = await notices.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).fontSize))
	const proseSize = await styleOf(page.getByRole('tabpanel').getByText(NO_WALLET_SENTENCE), 'font-size')
	for (const size of noticeSizes) expect(size, "a notice is on the page's base text step, whichever role it carries").toBe(proseSize)
})

// The case that produces a notice is exactly a flow settling while the reader is on another tab, so a notice appearing or clearing may not move the tab row the reader is about to press: the strip keeps the position it had whether the sentence is there or not.
test('a notice appearing and clearing again moves neither the strip nor the panel', async ({ page }) => {
	await installMockWallet(page, { ...walletScript(primaryRpcScript({ wallet: ACCOUNT, ethTarget: { name: NAME } })), holdSends: true })
	await page.goto('/')
	await connect(page)
	await submitName(page, NAME)
	const reverse = await openTab(page, 'Reverse')
	await reverse.getByRole('listitem').nth(1).getByRole('button').click()
	const records = await openTab(page, 'Records')
	await releaseSends(page)

	// The settlement is announced on the tab the reader is on, and no send is in flight any more, so nothing above the strip can change from here on: only the notice does.
	const strip = page.getByRole('tablist', { name: TAB_LIST_LABEL })
	const notice = page.locator('p.tabs__notice[role="status"]')
	await expect(notice).toHaveText(/The primary name write in the Reverse tab was confirmed on chain/)
	// The boxes are read from the top of the document rather than from the top of the window, because a page that grows can scroll under the reader and that is not the notice moving anything.
	const shown = await documentLayoutOf(strip, 'the strip')
	const panelShown = await documentLayoutOf(records, 'the panel')

	// The sentence stands below the panel and not inside it, which is the direction the owning tab's copy points in: the wallet gate it names is the panel's own paragraph, so it is above the notice rather than below it.
	const noticeBox = await rectOf(notice)
	const noticePanel = await rectOf(records)
	expect(noticeBox.height, 'the region carrying a sentence has a height to see').toBeGreaterThan(0)
	expect(noticeBox.top, 'the notice sits below the panel rather than inside it').toBeGreaterThan(noticePanel.bottom)
	expect(Math.round((await rectOf(page.locator('p.tabs__notice[role="alert"]'))).height), 'the region with nothing to say still reserves no space').toBe(0)

	await openTab(page, 'Reverse')
	await expect(notice).toHaveText('')
	expect(Math.round((await rectOf(notice)).height), 'clearing the notice leaves no reserved gap under the panel').toBe(0)
	const cleared = await documentLayoutOf(strip, 'the strip')

	await openTab(page, 'Records')
	await expect(notice).toHaveText(/The primary name write in the Reverse tab was confirmed on chain/)
	const shownAgain = await documentLayoutOf(strip, 'the strip')
	const panelAgain = await documentLayoutOf(records, 'the panel')

	expect(cleared.top, 'clearing the notice moves no part of the strip').toBeCloseTo(shown.top, 0)
	expect(shownAgain.top, 'showing the notice again moves no part of the strip').toBeCloseTo(shown.top, 0)
	expect(shownAgain.left).toBeCloseTo(shown.left, 0)
	expect(panelAgain.top, 'the notice moves no part of the panel').toBeCloseTo(panelShown.top, 0)
})

// There is no wallet at all in this case, so the entry is the one control that still works: it takes the name, keeps it, and no tab starts a read with it.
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

// The same box measured from the document's own origin, so a page that grew and scrolled does not read as a layout move.
async function documentLayoutOf(locator: Locator, what: string): Promise<{ readonly top: number; readonly left: number }> {
	const layout = await locator.evaluate((element) => {
		const rect = element.getBoundingClientRect()
		return { top: rect.top + window.scrollY, left: rect.left + window.scrollX }
	})
	if (layout.top === 0) throw new Error(`${what} reports no position, so its layout cannot be compared`)
	return layout
}

async function boxOf(locator: Locator, what: string): Promise<Box> {
	const box = await locator.boundingBox()
	if (box === null) throw new Error(`${what} is not on screen, so its geometry cannot be read`)
	return { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.y + box.height, right: box.x + box.width }
}

// A box read from the element itself rather than from a handle's bounding box, because an element with nothing in it has a box of no height and that is exactly the geometry an empty region has to be measured by.
async function rectOf(locator: Locator): Promise<{ readonly top: number; readonly bottom: number; readonly height: number }> {
	return locator.evaluate((element) => {
		const rect = element.getBoundingClientRect()
		return { top: rect.top, bottom: rect.bottom, height: rect.height }
	})
}

function boxAt(boxes: readonly Box[], index: number, what: string): Box {
	const box = boxes[index]
	if (box === undefined) throw new Error(`${what} is not on screen, so its geometry cannot be read`)
	return box
}

// A computed style is read as the browser resolved it, so a case states a relation between two elements and never a token's value: editing a token must not require editing a test.
async function styleOf(locator: Locator, property: string): Promise<string> {
	return locator.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)
}

function pixels(value: string): number {
	return Number.parseFloat(value)
}

// A border colour is absent when it draws nothing, which the browser resolves to a colour with no alpha: the case reads that rather than the word the sheet spells it with.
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

// The line two tabs share is read where a reader sees it: each tab's padding is painted with its own surface, so the paint at the join is the band between one tab's content edge and the next tab's, less both of those paddings.
// Measuring the band is what catches a join drawn twice: two 1px edges meeting paint 2px, and a case that asked each tab for the panel's own weight would pass at both.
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

// The frame is one weight all the way round: every join between two tabs is the panel's own border and never the two tabs' edges added together, at whatever width the strip is measured.
async function expectSharedTabLines(page: Page, borderWidth: number): Promise<void> {
	for (let index = 1; index < TABS_IN_ORDER.length; index += 1) {
		const left = TABS_IN_ORDER[index - 1]
		const right = TABS_IN_ORDER[index]
		if (left === undefined || right === undefined) throw new Error('the strip is not the three tabs this case reads')
		expect(await sharedTabLine(page, left, right), `the line between the ${left} and ${right} tabs is the panel's own weight`).toBeCloseTo(borderWidth, 1)
	}
}

// The corners the joins meet at are read the same way the band is: the corner where two tabs meet is square, and only the frame's two outer top corners turn, at the radius the panel's own bottom corners carry.
// The band is blind to this: two facing curves leave the band's width exactly as it was and still cut a notch out of the frame's top line at every join, so a case reading only the paint between content edges passes a strip whose top line is broken twice.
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

// The three tabs take an equal share of the strip, and a sub-pixel rounding difference is the only difference allowed: the widths are read from the rendered boxes rather than from the flex rule that sets them.
function expectEqualWidths(boxes: readonly Box[]): void {
	const widths = boxes.map((box) => box.width)
	expect(Math.max(...widths) - Math.min(...widths), 'the three tabs take an equal share of the strip').toBeLessThanOrEqual(1)
}

// A run of text reports one client rect per line box it occupies when the rects are taken from a `Range` over its contents, which is how a case reads whether a word was broken to fit its box rather than merely wrapped between two words.
// The element's own rects cannot answer that: `getClientRects` counts line boxes for an inline element alone, and `.tabs__name` is blockified by the flex tab around it, so its box is one rect however many lines it holds.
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

// The strip and the panel are one frame: every unselected tab owns the line along its own bottom edge at the panel's border weight and colour, the panel draws no top border of its own, and the selected tab drops that edge's width so its surface runs on into the panel.
// The selected tab's box still reaches the panel's top edge, because the bottom padding it takes back in the dropped width's place keeps its height the same as every other tab's: the join is the surface reaching the panel, not a gap of page under the selected tab.
// The strip is one row at every width, so that line is the whole of the frame's bottom edge and no second row has to close itself.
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

	// The line under the strip is the tabs' own: a line drawn by the strip alone would sit beside the tabs' bottom borders rather than closing the frame at their boxes.
	expect(pixels(await styleOf(strip, 'border-bottom-width')), 'the strip draws no join line of its own').toBe(0)

	const boxes = await tabBoxes(page)
	expect(new Set(boxes.map((box) => Math.round(box.y))).size, 'at 1280px the three tabs share one row').toBe(1)
	for (const [index, name] of TABS_IN_ORDER.entries()) {
		expect(Math.abs(boxAt(boxes, index, `the ${name} tab`).bottom - panelBox.y), `the ${name} tab's bottom edge meets the panel's top edge`).toBeLessThanOrEqual(1)
	}

	// Every tab but the selected one closes the frame along its own bottom edge, at the panel's weight and colour; the selected tab draws no edge there at all, so the strip paints no line across the join.
	const selected = tab(page, 'Renew')
	for (const name of otherTabs('Renew')) {
		expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab owns a bottom edge`).toBe(borderWidth)
		expect(await styleOf(tab(page, name), 'border-bottom-color'), `the ${name} tab draws the join in the panel's own border colour`).toBe(panelBorder)
		expect(await styleOf(tab(page, name), 'box-shadow'), `the ${name} tab paints no shadow`).toBe('none')
	}
	expect(pixels(await styleOf(selected, 'border-bottom-width')), 'the selected tab draws no edge along the join, so the surface carries it').toBe(0)
	expect(await styleOf(selected, 'box-shadow'), 'the join is a border and never a shadow').toBe('none')

	// The width the selected tab drops from its bottom edge is padding instead, so its box is the height of the tabs beside it and its bottom edge still lands on the panel's top edge rather than a pixel short of it.
	const selectedBox = boxAt(boxes, TABS_IN_ORDER.indexOf('Renew'), 'the Renew tab')
	for (const name of otherTabs('Renew')) expect(selectedBox.height, `the selected tab is the height the ${name} tab is, so selection moves no box`).toBeCloseTo(boxAt(boxes, TABS_IN_ORDER.indexOf(name), `the ${name} tab`).height, 1)
	expect(Math.abs(selectedBox.bottom - panelBox.y), "the selected tab's surface reaches the panel's top edge").toBeLessThanOrEqual(1)
	expect(pixels(await styleOf(selected, 'padding-bottom')), 'the selected tab takes the dropped border width back as padding').toBeGreaterThan(pixels(await styleOf(tab(page, 'Reverse'), 'padding-bottom')))

	// The selected tab's surface is the panel's, which is what makes the two read as one frame rather than as two blocks with a rule between them.
	const surface = await styleOf(panel, 'background-color')
	expect(await styleOf(selected, 'background-color'), 'the selected tab carries the panel surface').toBe(surface)
	expect(isTransparent(surface), 'the surface the selected tab shares is a colour and not nothing').toBe(false)

	// The tabs sit adjacent rather than apart: each tab's right edge is the next tab's left edge, and the strip's outer edges are the panel's own, so the frame runs on from one tab to the next with no gutter between them.
	for (let index = 1; index < boxes.length; index += 1) {
		expect(Math.abs(boxAt(boxes, index - 1, 'a tab').right - boxAt(boxes, index, 'the next tab').x), 'each tab meets the next one rather than leaving a gutter between them').toBeLessThanOrEqual(1)
	}
	expect(Math.abs(boxAt(boxes, 0, 'the Renew tab').x - panelBox.x), "the strip's left edge is the panel's left edge").toBeLessThanOrEqual(1)
	expect(Math.abs(boxAt(boxes, boxes.length - 1, 'the Records tab').right - panelBox.right), "the strip's right edge is the panel's right edge").toBeLessThanOrEqual(1)
	// Adjacent tabs at the panel's weight: the two edges that meet draw one line, not two, so the frame is no heavier at a join than along its own side.
	await expectSharedTabLines(page, borderWidth)
	// Adjacent tabs with square facing corners: the frame's top line runs across each join instead of turning back on itself twice.
	await expectSquareJoins(page, panel)

	// Selection is the surface and the text colour alone: the selected tab's frame is the frame its neighbours and the panel draw, so what lifts it out of the strip is the paint inside its border rather than an accent line around it.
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

// Selection moves the surface and the text colour, never the box: a tab keeps its height, its width and its text where it was, so the strip does not jump as the reader walks it.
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

	// The ring follows the selection, and no ancestor clips it, which is the part the join could have broken: a strip that scrolled or hid its overflow would cut the ring off at the panel's edge.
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

// A window narrow enough that three tabs of their natural width would not fit is the band this case measures: the strip still holds all three on one row, each taking an equal third of it, and nothing leaves the window.
test('the strip holds three equal tabs on one row at 520px', async ({ page }) => {
	await page.setViewportSize(MID)
	await page.goto('/')
	await revealTabArea(page)
	const panel = page.getByRole('tabpanel')
	const panelBox = await boxOf(panel, 'the panel')
	const metrics = await scrollMetrics(page)
	expect(metrics.scrollWidth, 'the page must not scroll sideways in this band').toBeLessThanOrEqual(metrics.clientWidth)

	const boxes = await tabBoxes(page)
	expect(new Set(boxes.map((box) => Math.round(box.y))).size, 'at 520px the three tabs share one row').toBe(1)
	expectEqualWidths(boxes)
	for (const box of boxes) {
		expect(box.x).toBeGreaterThanOrEqual(0)
		expect(box.right).toBeLessThanOrEqual(metrics.clientWidth + 1)
	}

	// Both runs of text in every tab are one line in this band: the size the clamp has fallen to is what holds them, so a tab that stopped falling would wrap here instead of failing a width.
	for (const name of TABS_IN_ORDER) {
		expect(await lineCount(tab(page, name).locator('.tabs__name')), `the ${name} name is one line at 520px`).toBe(1)
		expect(await lineCount(tab(page, name).locator('.tabs__sublabel')), `the ${name} sub-label is one line at 520px`).toBe(1)
	}

	// Every tab on the row meets the panel's top edge, so the frame closes across the whole of it rather than at the last tab alone; the two unselected tabs own the line there and the selected one drops it.
	const borderWidth = pixels(await styleOf(panel, 'border-left-width'))
	for (const name of TABS_IN_ORDER) {
		expect(Math.abs(boxAt(boxes, TABS_IN_ORDER.indexOf(name), `the ${name} tab`).bottom - panelBox.y), `the ${name} tab's bottom edge meets the panel's top edge`).toBeLessThanOrEqual(1)
	}
	for (const name of otherTabs('Renew')) expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab keeps a bottom edge`).toBe(borderWidth)

	// The selected tab is on this one row, and the width it drops from its bottom edge is what runs its surface into the panel.
	expect(pixels(await styleOf(tab(page, 'Renew'), 'border-bottom-width')), 'the selected tab draws no line of its own').toBe(0)
})

// The same one-row strip with its rightmost tab selected: that tab's missing bottom edge is the strip's right end and the panel's top edge at once, so the join is that tab's own surface and the two tabs beside it still draw the line.
test('the strip joins the panel from its rightmost tab at 520px', async ({ page }) => {
	await page.setViewportSize(MID)
	await page.goto('/')
	await revealTabArea(page)
	const panel = await openTab(page, 'Records')
	const panelBox = await boxOf(panel, 'the panel')
	const metrics = await scrollMetrics(page)
	expect(metrics.scrollWidth, 'the page must not scroll sideways in this band').toBeLessThanOrEqual(metrics.clientWidth)

	const boxes = await tabBoxes(page)
	expect(new Set(boxes.map((box) => Math.round(box.y))).size, 'at 520px the three tabs share one row').toBe(1)
	expectEqualWidths(boxes)

	const selected = tab(page, 'Records')
	const selectedBox = boxAt(boxes, boxes.length - 1, 'the Records tab')
	expect(Math.abs(selectedBox.bottom - panelBox.y), "the selected tab's bottom edge meets the panel's top edge").toBeLessThanOrEqual(1)

	// Selection drops the bottom edge's width and keeps every other edge's, and the padding taken back in its place keeps the box the height the tabs beside it have, so the join costs no line of text its position; a border is the only paint there, because a shadow would draw its own line whatever the panel does.
	const borderWidth = pixels(await styleOf(panel, 'border-left-width'))
	expect(pixels(await styleOf(selected, 'border-bottom-width')), 'the selected tab draws no line at the join').toBe(0)
	for (const name of otherTabs('Records')) expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab keeps the border weight the join is measured by`).toBe(borderWidth)
	expect(await styleOf(selected, 'box-shadow'), 'the join is a border and never a shadow').toBe('none')
	expect(await styleOf(selected, 'background-color'), 'the selected tab carries the panel surface across the join').toBe(await styleOf(panel, 'background-color'))
	expect(selectedBox.height, 'the selected tab is the height of the tabs beside it, so the dropped edge moves no box').toBeCloseTo(boxAt(boxes, 0, 'the Renew tab').height, 1)

	// The two tabs beside it are not selected, so each still draws its bottom edge in the panel's colour: the frame closes there whatever the selection is.
	const panelBorder = await styleOf(panel, 'border-left-color')
	for (const name of otherTabs('Records')) {
		expect(await styleOf(tab(page, name), 'border-bottom-color'), `the ${name} tab draws the join in the panel's own border colour`).toBe(panelBorder)
	}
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

// At 360px the strip is still one row of three equal tabs rather than a row per tab: each tab takes a third of the width, what keeps a label inside its tab is the tab's own min-width and wrapping, and no tab leaves the window.
test('the strip holds three equal tabs on one row at 360px, with the text inside them', async ({ page }) => {
	await page.setViewportSize(NARROW)
	await page.goto('/')
	await revealTabArea(page)
	const panel = page.getByRole('tabpanel')
	const panelBox = await boxOf(panel, 'the panel')
	const metrics = await scrollMetrics(page)
	expect(metrics.scrollWidth, 'the page must not scroll sideways at 360px').toBeLessThanOrEqual(metrics.clientWidth)

	const borderWidth = pixels(await styleOf(panel, 'border-left-width'))
	const panelBorder = await styleOf(panel, 'border-left-color')
	const boxes = await tabBoxes(page)
	expect(new Set(boxes.map((box) => Math.round(box.y))).size, 'the three tabs share one row at 360px').toBe(1)
	expectEqualWidths(boxes)
	for (const [index, name] of TABS_IN_ORDER.entries()) {
		const box = boxAt(boxes, index, `the ${name} tab`)
		expect(box.right, `the ${name} tab stays inside the window`).toBeLessThanOrEqual(metrics.clientWidth + 1)
		if (name === 'Renew') expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), 'the selected tab draws no line at the join').toBe(0)
		else expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab keeps a bottom edge`).toBe(borderWidth)

		// Both runs of text are on one line each: the name is what the tab's own `min-width: 0` keeps inside its box, and the sub-label — twelve characters of it — is what the type's fall further down the scale keeps whole here.
		const nameBox = await boxOf(tab(page, name).locator('.tabs__name'), `the ${name} tab name`)
		const sublabelBox = await boxOf(tab(page, name).locator('.tabs__sublabel'), `the ${name} tab sub-label`)
		expect(nameBox.right, `the ${name} name stays inside its tab`).toBeLessThanOrEqual(box.right + 1)
		expect(sublabelBox.right, `the ${name} sub-label stays inside its tab`).toBeLessThanOrEqual(box.right + 1)
		expect(await lineCount(tab(page, name).locator('.tabs__name')), `the ${name} name is not broken across lines`).toBe(1)
		expect(await lineCount(tab(page, name).locator('.tabs__sublabel')), `the ${name} sub-label is not broken across lines`).toBe(1)
	}

	// The strip's outer edges are the panel's, and its bottom edge is the panel's top edge, so the frame is one box at this width as well.
	await expectSharedTabLines(page, borderWidth)
	expect(Math.abs(boxAt(boxes, 0, 'the Renew tab').x - panelBox.x), "the strip's left edge is the panel's left edge").toBeLessThanOrEqual(1)
	expect(Math.abs(boxAt(boxes, boxes.length - 1, 'the Records tab').right - panelBox.right), "the strip's right edge is the panel's right edge").toBeLessThanOrEqual(1)
	const lastRow = boxes.reduce((lowest, box) => (box.bottom > lowest.bottom ? box : lowest))
	expect(Math.abs(lastRow.bottom - panelBox.y), "the strip's bottom edge meets the panel's top edge").toBeLessThanOrEqual(1)

	// The selected tab is on the one row, so the edge it drops is the join, and the other two tabs close the frame in the panel's own colour.
	expect(pixels(await styleOf(tab(page, 'Renew'), 'border-bottom-width')), 'the selected tab draws no line of its own').toBe(0)
	expect(await styleOf(tab(page, 'Renew'), 'box-shadow'), 'no shadow paints a surface-coloured line over the page').toBe('none')
	for (const name of otherTabs('Renew')) {
		expect(await styleOf(tab(page, name), 'border-bottom-color'), `the ${name} tab closes the frame in the panel's own border colour`).toBe(panelBorder)
	}

	// No row is left open by a line only the last row would reach: the strip itself draws none.
	expect(pixels(await styleOf(page.getByRole('tablist', { name: TAB_LIST_LABEL }), 'border-bottom-width')), 'the strip draws no join line of its own at 360px').toBe(0)
})

// The page's floor is the width the smallest type step is chosen for, so the strip is still one frame there: three equal tabs of 89px, the selected one carrying the panel's surface onto the panel's top edge by dropping its bottom edge's width, and the two others closing the frame in the border colour.
test('the strip joins the panel and lifts the selected tab at the 300px floor', async ({ page }) => {
	await page.setViewportSize(FLOOR)
	await page.goto('/')
	await revealTabArea(page)
	const panel = page.getByRole('tabpanel')
	const panelBox = await boxOf(panel, 'the panel')
	const selected = tab(page, 'Renew')
	const selectedBox = await boxOf(selected, 'the Renew tab')
	const borderWidth = pixels(await styleOf(panel, 'border-left-width'))

	expect(pixels(await styleOf(selected, 'border-bottom-width')), 'the selected tab draws no line at the join').toBe(0)
	expect(await styleOf(selected, 'background-color'), 'the selected tab carries the panel surface across the join').toBe(await styleOf(panel, 'background-color'))
	expect(Math.abs(selectedBox.bottom - panelBox.y), "the selected tab's surface reaches the panel's top edge").toBeLessThanOrEqual(1)
	for (const name of otherTabs('Renew')) {
		expect(pixels(await styleOf(tab(page, name), 'border-bottom-width')), `the ${name} tab keeps the border weight the join is measured by`).toBe(borderWidth)
		expect(await styleOf(tab(page, name), 'color'), `the ${name} tab's text colour differs from the selected tab's`).not.toBe(await styleOf(selected, 'color'))
	}
})
