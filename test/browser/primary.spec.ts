import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { PRIMARY_FORWARD_NEEDED } from '../../src/app/state.js'
import { namehash } from '../../src/ens/names.js'
import { formatAddress } from '../../src/ui/address.js'
import { PRIMARY_CLEAR_LABEL, PRIMARY_CLEAR_SENDING } from '../../src/ui/primary-name.js'
import { DEFAULT_OWNER, etherscanLink, FIXTURE_ACCOUNT as ACCOUNT, FIXTURE_NAME as NAME, GWEI_NAME_NFT_ADDRESS, NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL, RESOLVER_ADDRESS, REVERSE_REGISTRAR_ADDRESS, installMockWallet, openTab, primaryRpcScript, readSentTransactions, releaseCalls, releaseSends, requestsFor, revealTabArea, scriptWallet, settledRequestLog, submitName, walletScript, watchForErrors } from './harness.js'
import type { MockSentTransaction, MockWalletScript, PrimaryFixture } from './harness.js'

const DAY = 86_400n
const NOW = 1_794_840_167n
// Both items open on this one word, so a case reaches a step's control through the item that holds it rather than by its name.
const STEP_LABEL = 'Point'
const CLEAR = PRIMARY_CLEAR_LABEL
// The same control while it runs: it is outside a step sentence, so it swaps its label for the wait rather than drawing a mark beside the word.
const CLEAR_SENDING = PRIMARY_CLEAR_SENDING
const CONNECTED_AS = 'Connected as'
// Every sentence and pattern these cases read off the page is written out here, except the copy `src/` exports.
const LEAD_IN = 'Setting a primary name is a two step process:'
const ADDRESS_ITEM = `Point ${NAME} at ${formatAddress(ACCOUNT)}.`
const REVERSE_ITEM = `Point ${formatAddress(ACCOUNT)} at ${NAME}.`
const LINE_GWEI_NONE = '.gwei primary name: -'
const LINE_ETH_NONE = '.eth primary name: -'
const LINE_ETH_INCOMPLETE = `.eth primary name: ${NAME} (incomplete)`
const LINE_GWEI_SET = '.gwei primary name: alice.gwei'
const LINE_GWEI_INCOMPLETE = '.gwei primary name: alice.gwei (incomplete)'
const LINE_GWEI_DISCONNECTED = '.gwei primary name: alice.gwei (disconnected)'
const LINE_ETH_SET = `.eth primary name: ${NAME}`
const LINE_ETH_DISCONNECTED = '.eth primary name: other.eth (disconnected)'
const PRIMARY_NAME_SET = 'Primary name confirmed.'
const PRIMARY_NAME_CLEARED = 'Primary name cleared.'
const ADDRESS_RECORD_SET = 'Ethereum address record confirmed.'
// The two sentences these cases match on part of, because the account in them is the case's own input.
const STALE_READ_REFUSAL = /changed since this tab read it, so nothing was sent/
const NO_WALLET_GATE = /there is nothing to read or sign/
const ENTRY_NOT_READ_WITH_CLEAR = 'The name in the name box has not been read. Press Read above the tabs. You can still clear the .gwei primary name, because that clears the name your account shows now.'
// The same refusal in a render that freezes both presses: the sentence names neither.
const ENTRY_NOT_READ_HELD = 'The name in the name box has not been read. The read cannot start while a send from this page has not settled.'
const GWEI_IN_GRACE = 'alice.gwei is inside its grace period, so you cannot set it as a primary name here. You can set it once it is active. Renew it in the Renew tab.'
const ENSV2_REFUSAL = `You cannot renew or change ${NAME}: it has moved to ENSv2 and is managed there. This app only reads and writes ENSv1 and .gwei names.`
// The whole refusal a click that finds the order unmet gets.
const FORWARD_FIRST = PRIMARY_FORWARD_NEEDED
// An item is its sentence and its control alone, so a satisfied step and one waiting on an earlier write are the same two strings a ready step renders.
const HOLDER_CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const MISMATCH_ETH = `The name's Ethereum address record points to ${HOLDER_CHECKSUMMED}, not your account.`
const GWEI_SET_PRIMARY_NAME = '0xa4f69657'
const REVERSE_REGISTRAR_SET_NAME = '0xc47f0027'
const RESOLVER_SET_ADDR = '0xd5fa2b00'
const ZERO = '0x0000000000000000000000000000000000000000'

function hexWord(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function utf8Hex(value: string): string {
	return Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// `setName(string)`: the offset of the dynamic string, its length, then its bytes.
function encodeSetName(name: string): string {
	const bytes = utf8Hex(name)
	return `0x${REVERSE_REGISTRAR_SET_NAME.slice(2)}${hexWord(0x20n)}${hexWord(BigInt(bytes.length / 2))}${bytes.padEnd(Math.ceil(bytes.length / 64) * 64, '0')}`
}

// `setAddr(bytes32,address)`: the node then the address, both static words.
function encodeSetAddr(name: string, address: string): string {
	return `${RESOLVER_SET_ADDR}${namehash(name).slice(2)}${address.slice(2).toLowerCase().padStart(64, '0')}`
}

function field(sent: MockSentTransaction, name: string): string {
	const value = sent.transaction[name]
	return typeof value === 'string' ? value : ''
}

function fixture(overrides: Partial<PrimaryFixture> = {}): PrimaryFixture {
	return { wallet: ACCOUNT, ...overrides }
}

// A step's control is reached through the item that holds it.
function stepControl(panel: Locator, step: 'address' | 'reverse'): Locator {
	return panel.getByRole('listitem').nth(step === 'address' ? 0 : 1).getByRole('button')
}

// The connect starts the account's own lookup in the wallet bar and writes nothing into the box.
async function open(page: Page, primary: PrimaryFixture, script: Partial<MockWalletScript> = {}, name = NAME): Promise<Locator> {
	await installMockWallet(page, { ...walletScript(primaryRpcScript(primary)), ...script })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText(CONNECTED_AS)).toBeVisible()
	await settledRequestLog(page)
	await submitName(page, name)
	return openTab(page, 'Reverse')
}

// The tab has no re-read control of its own: the page's one name submit starts every tab's read.
function statusLine(panel: Locator): Locator {
	return panel.locator('p.status[aria-live="polite"]')
}

// The two value lines are blocks inside the one region, so a case reads them as a pair in the order the page states the systems.
function valueLines(panel: Locator): Locator {
	return statusLine(panel).locator('.status__line')
}

// The panel's two refusal slots are on the page in every state.
function statedAlerts(panel: Locator): Locator {
	return panel.getByRole('alert').filter({ hasText: /\S/ })
}

function statedStatuses(panel: Locator): Locator {
	return panel.getByRole('status').filter({ hasText: /\S/ })
}

// The read answers for both systems at once, and the tab states the two answers as two lines rather than as one sentence.
test('the panel reads the primary name each system holds for the account, .gwei first', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await open(page, fixture({ ethName: NAME, gweiName: 'alice.gwei', ethTarget: { name: NAME } }))


	await expect(valueLines(panel)).toHaveText([LINE_GWEI_SET, LINE_ETH_SET])
	expect(failures).toEqual([])
})

// The whole body is on the page from the moment the read starts.
test('the two value lines appear with a spinner each while the read runs, and the two steps wait disabled', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, { ...walletScript(primaryRpcScript(fixture({ ethTarget: { name: NAME } }))), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()

	// The submit is what mounts the tab, and its reads are held, so the panel this case opens is the loading one.
	await submitName(page, NAME)
	const panel = await openTab(page, 'Reverse')

	const region = statusLine(panel)
	await expect(valueLines(panel)).toHaveText(['.gwei primary name:', '.eth primary name:'])
	await expect(region.getByRole('img', { name: 'Loading' })).toHaveCount(2)
	await expect(panel.getByRole('list')).toHaveCount(1)
	await expect(panel.getByRole('listitem')).toHaveCount(2)
	await expect(panel.getByRole('listitem').nth(0)).toHaveText(ADDRESS_ITEM)
	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	await expect(panel.getByRole('button', { name: CLEAR, exact: true })).toBeDisabled()

	await releaseCalls(page)

	await expect(region.getByRole('img', { name: 'Loading' })).toHaveCount(0)
	await expect(valueLines(panel)).toHaveText([LINE_GWEI_NONE, LINE_ETH_INCOMPLETE])
	await expect(panel.getByRole('list')).toHaveCount(1)
	await expect(panel.getByRole('listitem')).toHaveText([ADDRESS_ITEM, REVERSE_ITEM])
	expect(failures).toEqual([])
})

// A reverse answer is a string its setter chose, so a name the read did not confirm is printed only with the check that failed beside it.
test('a primary name the reverse record holds is printed as disconnected, never bare', async ({ page }) => {
	const panel = await open(page, fixture({ gweiName: 'alice.gwei', gweiOwner: DEFAULT_OWNER, ethTarget: { name: NAME } }))


	await expect(valueLines(panel)).toHaveText([LINE_GWEI_DISCONNECTED, LINE_ETH_INCOMPLETE])
	await expect(statusLine(panel).getByText('alice.gwei', { exact: true })).toHaveCount(0)
})

// A reverse record holding a name that resolves to another account is a record disconnected from this one.
test('a reverse record that resolves elsewhere states its own name as disconnected', async ({ page }) => {
	const panel = await open(page, fixture({ ethName: 'other.eth', ethForwardAddress: DEFAULT_OWNER, ethTarget: { name: NAME } }))


	await expect(valueLines(panel)).toHaveText([LINE_GWEI_NONE, LINE_ETH_DISCONNECTED])
	await expect(statusLine(panel).getByText(NAME)).toHaveCount(0)
})

// A reverse record naming a name whose forward answer is unset is the same disconnection as one naming another account's.
test('a reverse record whose name resolves to no address states its own name as disconnected', async ({ page }) => {
	const panel = await open(page, fixture({ ethName: 'other.eth', ethForwardAddress: ZERO, ethTarget: { name: NAME } }))


	await expect(valueLines(panel)).toHaveText([LINE_GWEI_NONE, LINE_ETH_DISCONNECTED])
	await expect(statusLine(panel).getByText(NAME)).toHaveCount(0)
})

// The first step's write leaves the name pointing at the account and the account showing nothing.
test('a name the chain answers forward but the account does not show back is incomplete', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }))


	await expect(valueLines(panel)).toHaveText([LINE_GWEI_NONE, LINE_ETH_INCOMPLETE])
})

// An account with no primary name in either system states the dash in the system the box does not name.
test('an account with no primary name in either system states a dash and the name the chain still answers', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }))


	await expect(valueLines(panel)).toHaveText([LINE_GWEI_NONE, LINE_ETH_INCOMPLETE])
	await expect(valueLines(panel).first()).toHaveText(LINE_GWEI_NONE)
})

// The process is a numbered list of the two writes, and both items stay on it for every read that answered a name.
test('the process is a numbered list of two items, each with its own control', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: ZERO } }))


	await expect(panel.getByText(LEAD_IN)).toBeVisible()
	const items = panel.getByRole('listitem')
	await expect(items).toHaveCount(2)
	await expect(items).toHaveText([ADDRESS_ITEM, REVERSE_ITEM])
	// Both items open on the same word, so each control is read from its own item: one button per item, and the two carry that word.
	await expect(items.nth(0).getByRole('button')).toHaveText(STEP_LABEL)
	await expect(items.nth(1).getByRole('button')).toHaveText(STEP_LABEL)
	await expect(panel.getByRole('button', { name: STEP_LABEL })).toHaveCount(2)
	// Both controls carry one word, so each one describes itself by its own item's sentence.
	await expect(items.nth(0).getByRole('button')).toHaveAccessibleDescription(ADDRESS_ITEM.slice(STEP_LABEL.length + 1))
	await expect(items.nth(1).getByRole('button')).toHaveAccessibleDescription(REVERSE_ITEM.slice(STEP_LABEL.length + 1))
	// The page's one Read above the tabs is this tab's only re-read, so the tab carries no re-read control of its own beside the two steps.
	await expect(panel.getByRole('button', { name: 'Read primary name' })).toHaveCount(0)
})

// The two transactions are ordered by the chain rather than by a step the page remembers.
test('the two steps are sent in order, and the reverse record waits for the mined address record', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: ZERO } }), { holdSends: true })

	await expect(stepControl(panel, 'address')).toBeEnabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	await expect(panel.getByRole('listitem')).toHaveCount(2)
	await expect(panel.locator('.spinner')).toHaveCount(0)

	await stepControl(panel, 'address').click()
	// The address write is in flight, so the control that started it carries the mark beside the item's own word and neither step can be sent again.
	const inFlight = stepControl(panel, 'address')
	await expect(inFlight).toBeDisabled()
	await expect(inFlight.locator('.spinner')).toHaveCount(1)
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])

	// The wallet is answered with the record the transaction wrote, so the re-read a settlement starts is what enables the second step.
	await scriptWallet(page, { calls: primaryRpcScript(fixture({ ethTarget: { name: NAME } })) })
	await releaseSends(page)

	await expect(panel.getByText(ADDRESS_RECORD_SET)).toBeVisible()
	// The mark belonged to the press that was waiting, so it went with that press: a settled step shows the item's own word and no spinner.
	await expect(panel.locator('.spinner')).toHaveCount(0)
	// The satisfied step keeps its sentence and its control, and only the click is gone.
	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await expect(panel.getByRole('listitem')).toHaveText([ADDRESS_ITEM, REVERSE_ITEM])

	await stepControl(panel, 'reverse').click()
	await expect(panel.getByText(PRIMARY_NAME_SET)).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(2)
	const address = sent[0]
	const reverse = sent[1]
	expect(address === undefined ? '' : field(address, 'to')).toBe(RESOLVER_ADDRESS)
	expect(address === undefined ? '' : field(address, 'value')).toBe('0x0')
	expect(address === undefined ? '' : field(address, 'data')).toBe(encodeSetAddr(NAME, ACCOUNT))
	expect(reverse === undefined ? '' : field(reverse, 'to')).toBe(REVERSE_REGISTRAR_ADDRESS)
	expect(reverse === undefined ? '' : field(reverse, 'data')).toBe(encodeSetName(NAME))
})

// The second press carries its mark the way the first one does, on its own control and nowhere else.
test('the reverse step press carries the spinner while its write is in flight and drops it once it settles', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }), { holdSends: true })

	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await expect(panel.locator('.spinner')).toHaveCount(0)

	await stepControl(panel, 'reverse').click()
	const sending = stepControl(panel, 'reverse')
	await expect(sending).toBeDisabled()
	await expect(sending.locator('.spinner')).toHaveCount(1)
	// The mark is decoration inside a control whose word is the step's own, so it adds nothing to what a reader hears.
	await expect(sending).toHaveAccessibleName(STEP_LABEL)
	await expect(panel.locator('.spinner')).toHaveCount(1)

	await releaseSends(page)

	await expect(panel.getByText(PRIMARY_NAME_SET)).toBeVisible()
	await expect(panel.locator('.spinner')).toHaveCount(0)
	// The control kept its word through the wait, so a settled step reads as the sentence it did before the press.
	await expect(stepControl(panel, 'reverse')).toHaveText(STEP_LABEL)
})

// The wallet's own cancellation is the reader's prompt answered rather than a transaction this page refused.
test('a second press on the address step sends nothing while the first write is pending', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: ZERO } }), { holdSends: true })

	await stepControl(panel, 'address').click()
	const inFlight = stepControl(panel, 'address')
	await expect(inFlight).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await inFlight.click({ force: true })
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await releaseSends(page)
	await expect(panel.getByText(ADDRESS_RECORD_SET)).toBeVisible()
	expect((await readSentTransactions(page)).length).toBe(1)
})

// An address record that already answers the account is a step with nothing to send.
test('a name whose address record already points at the account disables the first step and offers the second', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }))

	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await expect(panel.getByRole('listitem')).toHaveText([ADDRESS_ITEM, REVERSE_ITEM])

	await stepControl(panel, 'reverse').click()

	await expect(panel.getByText(PRIMARY_NAME_SET)).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	expect(sent[0] === undefined ? '' : field(sent[0], 'data')).toBe(encodeSetName(NAME))
})

// A `.gwei` name whose holder is the account the coin-60 getter falls back to is past the first step with no record written.
test('a .gwei name its holder already resolves leaves the reverse step alone live', async ({ page }) => {
	const panel = await open(page, fixture({ gweiTarget: { name: 'alice.gwei', expiry: NOW + 365n * DAY } }), {}, 'alice.gwei')

	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await expect(valueLines(panel)).toHaveText([LINE_GWEI_INCOMPLETE, LINE_ETH_NONE])
})

// A name whose address record already points at the account and whose reverse record already names it has nothing left to send.
test('a name that needs no transaction renders both steps with both controls disabled', async ({ page }) => {
	const panel = await open(page, fixture({ ethName: NAME, ethTarget: { name: NAME } }))

	await expect(valueLines(panel)).toHaveText([LINE_GWEI_NONE, LINE_ETH_SET])
	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	await expect(panel.getByRole('listitem')).toHaveText([ADDRESS_ITEM, REVERSE_ITEM])
})

// `setPrimaryName` reads token id 0 as a clear, and the ENSv1 registrar has no such path, so the clear is offered for `.gwei` alone.
test('clearing the .gwei primary name sends one token-id call with token id zero', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await open(page, fixture({ gweiName: 'alice.gwei', ethTarget: { name: NAME } }))
	await expect(valueLines(panel)).toHaveText([LINE_GWEI_SET, LINE_ETH_INCOMPLETE])

	await panel.getByRole('button', { name: CLEAR }).click()

	await expect(panel.getByText(PRIMARY_NAME_CLEARED)).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const transaction = sent[0]
	expect(transaction === undefined ? '' : field(transaction, 'to')).toBe(GWEI_NAME_NFT_ADDRESS)
	expect(transaction === undefined ? '' : field(transaction, 'data')).toBe(`${GWEI_SET_PRIMARY_NAME}${hexWord(0n)}`)
	expect(failures).toEqual([])
})

// The clear is about the `.gwei` primary name the account shows.
test('a name in the entry the tab has not read refuses the set and leaves the clear offered', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await open(page, fixture({ gweiName: 'alice.gwei', ethTarget: { name: NAME } }))
	await expect(valueLines(panel)).toHaveText([LINE_GWEI_SET, LINE_ETH_INCOMPLETE])

	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill('bob.gwei')

	await expect(panel.getByRole('alert')).toHaveText(ENTRY_NOT_READ_WITH_CLEAR)
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(panel.getByRole('button', { name: CLEAR })).toBeEnabled()

	await panel.getByRole('button', { name: CLEAR }).click()

	await expect(panel.getByText(PRIMARY_NAME_CLEARED)).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const transaction = sent[0]
	expect(transaction === undefined ? '' : field(transaction, 'data')).toBe(`${GWEI_SET_PRIMARY_NAME}${hexWord(0n)}`)
	expect(failures).toEqual([])
})

// The same refusal once a flow holds the send slot: the press it would name is frozen.
test('a name typed over a loaded read states the wait rather than a frozen press while a send holds the slot', async ({ page }) => {
	const panel = await open(page, fixture({ gweiName: 'alice.gwei', ethTarget: { name: NAME } }), { holdSends: true })
	await expect(valueLines(panel)).toHaveText([LINE_GWEI_SET, LINE_ETH_INCOMPLETE])

	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill('bob.gwei')
	await expect(panel.getByRole('alert')).toHaveText(ENTRY_NOT_READ_WITH_CLEAR)

	// The clear is the press still offered, and pressing it is what freezes both controls the sentence would otherwise name.
	await panel.getByRole('button', { name: CLEAR }).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await expect(panel.getByRole('button', { name: CLEAR_SENDING })).toBeDisabled()
	await expect(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })).toBeDisabled()
	await expect(panel.getByRole('alert')).toHaveText(ENTRY_NOT_READ_HELD)

	await releaseSends(page)
})

test('a .gwei name that is not active is refused with the renewal that still works', async ({ page }) => {
	const panel = await open(page, fixture({ gweiTarget: { name: 'alice.gwei', expiry: NOW - 1_000n } }), {}, 'alice.gwei')


	await expect(statedStatuses(panel).filter({ hasText: GWEI_IN_GRACE })).toBeVisible()
	await expect(statedAlerts(panel)).toHaveCount(0)
	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

test('a primary name the account set since the panel read it is not overwritten', async ({ page }) => {
	const panel = await open(page, fixture({ gweiName: 'alice.gwei', gweiTarget: { name: 'bob.gwei', expiry: NOW + 365n * DAY } }), {}, 'bob.gwei')
	await expect(valueLines(panel)).toHaveText([LINE_GWEI_SET, LINE_ETH_NONE])

	// The wallet answers with the name the account holds now, which is not the name the panel read.
	await scriptWallet(page, { calls: primaryRpcScript(fixture({ gweiName: 'carol.gwei', gweiTarget: { name: 'bob.gwei', expiry: NOW + 365n * DAY } })) })
	await stepControl(panel, 'reverse').click()

	await expect(panel.getByText(STALE_READ_REFUSAL)).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
})

// A disconnected answer still names the name the account's reverse record held.
test('a disconnected primary name the account replaced since the panel read it is not overwritten', async ({ page }) => {
	const panel = await open(page, fixture({ gweiName: 'alice.gwei', gweiOwner: DEFAULT_OWNER, gweiTarget: { name: 'bob.gwei', expiry: NOW + 365n * DAY } }), {}, 'bob.gwei')
	await expect(valueLines(panel)).toHaveText([LINE_GWEI_DISCONNECTED, LINE_ETH_NONE])

	// The wallet answers with another disconnected name, which is not the name the panel read.
	await scriptWallet(page, { calls: primaryRpcScript(fixture({ gweiName: 'carol.gwei', gweiOwner: DEFAULT_OWNER, gweiTarget: { name: 'bob.gwei', expiry: NOW + 365n * DAY } })) })
	await stepControl(panel, 'reverse').click()

	await expect(panel.getByText(STALE_READ_REFUSAL)).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
})

// The name migrates between the panel's read and the click.
test('a name that migrates after the panel read is refused at the click and nothing is sent', async ({ page }) => {
	const panel = await open(page, fixture({ ensV2Status: 1n, ethTarget: { name: NAME } }))
	await expect(stepControl(panel, 'reverse')).toBeEnabled()

	await scriptWallet(page, { calls: primaryRpcScript(fixture({ ensV2Status: 2n, ethTarget: { name: NAME } })) })
	await stepControl(panel, 'reverse').click()

	await expect(panel.getByText(ENSV2_REFUSAL)).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('a browser with no wallet has nothing to set a primary name with', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)

	const panel = await openTab(page, 'Reverse')
	await expect(panel.getByText(NO_WALLET_GATE)).toBeVisible()
	await expect(panel.getByRole('textbox')).toHaveCount(0)
	// The entry above the tabs is the page's one text field, and the tab it was typed into offers nothing to sign with it.
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toBeVisible()
	await expect(panel.getByRole('button')).toHaveCount(0)
})

test('a record pointing at another account is stated with that account and leaves the reverse step disabled', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: DEFAULT_OWNER } }))

	await expect(panel.getByText(MISMATCH_ETH)).toBeVisible()
	await expect(stepControl(panel, 'address')).toBeEnabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
})

// The panel's snapshot is not what the write is planned from.
test('the address step writes at the resolver the click\'s own read reports, not the one the panel read', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: ZERO } }))
	await expect(stepControl(panel, 'address')).toBeEnabled()

	// The registry answers a different resolver between the panel's read and the click.
	const replaced = '0x1111111111111111111111111111111111111111'
	await scriptWallet(page, { calls: primaryRpcScript(fixture({ ethTarget: { name: NAME, forward: ZERO, resolver: replaced } })) })
	await stepControl(panel, 'address').click()

	await expect(panel.getByText(ADDRESS_RECORD_SET)).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	expect(sent[0] === undefined ? '' : field(sent[0], 'to')).toBe(replaced)
	expect(sent[0] === undefined ? '' : field(sent[0], 'data')).toBe(encodeSetAddr(NAME, ACCOUNT))
})

// The reverse step re-checks its own precondition at the click for the same reason the first one does.
test('a forward record that moved since the round refuses the reverse step and sends nothing', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }))
	await expect(stepControl(panel, 'reverse')).toBeEnabled()

	await scriptWallet(page, { calls: primaryRpcScript(fixture({ ethTarget: { name: NAME, forward: DEFAULT_OWNER } })) })
	await stepControl(panel, 'reverse').click()

	await expect(statedAlerts(panel)).toHaveText(FORWARD_FIRST)
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

// The write permission is a fact about a transaction.
test('a refusing resolver leaves a satisfied address record a satisfied step', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, refusesWrite: true } }))

	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await expect(statedAlerts(panel)).toHaveCount(0)
	await expect(statedStatuses(panel)).toHaveCount(0)
	expect(await readSentTransactions(page)).toEqual([])
})

// A `.gwei` name another account holds answers the same way when its ETH address record points at this account.
test('a .gwei name another account holds offers the reverse step alone when its record points at the account', async ({ page }) => {
	const panel = await open(page, fixture({ gweiTarget: { name: 'alice.gwei', expiry: NOW + 365n * DAY, owner: DEFAULT_OWNER, forward: ACCOUNT } }), {}, 'alice.gwei')

	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await expect(statedAlerts(panel)).toHaveCount(0)
})

// A resolver that answers its getters and refuses the setter's dry run is refusing this account rather than unknown to this app.
test('a resolver that refuses the write refuses the first step with the fact it turns on', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: ZERO, refusesWrite: true } }))

	const refusal = statedStatuses(panel).filter({ hasText: `cannot set the Ethereum address record for ${NAME}` })
	await expect(refusal).toHaveText(`Your account cannot set the Ethereum address record for ${NAME}, because the name's resolver does not authorise your account.`)
	await expect(panel.getByText('Unknown resolver configured.')).toHaveCount(0)
	await expect(statedAlerts(panel)).toHaveCount(0)
	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	await expect(panel.getByRole('listitem')).toHaveCount(2)
	expect(await readSentTransactions(page)).toEqual([])
})

// A resolver whose forward getters answer with bytes this app cannot decode is not a resolver this tab can drive.
test('a resolver this app cannot drive shows the unknown sentence and offers no step', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, undriveableForward: true } }))

	await expect(panel.locator('p.status .status__line').first()).toHaveText('Unknown resolver configured.')
	await expect(panel.locator('p.status .status__line').last()).toHaveText('')
	await expect(statedStatuses(panel)).toHaveCount(0)
	await expect(statedAlerts(panel)).toContainText('The last read of the name failed.')
	// The list is the body's own shape, so the absence is the controls': both items stay stated and neither can be pressed.
	await expect(panel.getByRole('listitem')).toHaveCount(2)
	await expect(stepControl(panel, 'address')).toBeDisabled()
	await expect(stepControl(panel, 'reverse')).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// The click re-reads the target before it sends.
test('a resolver that stops answering at the click is reported in the panel and nothing is sent', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: ZERO } }))
	await expect(stepControl(panel, 'address')).toBeEnabled()

	await scriptWallet(page, { calls: primaryRpcScript(fixture({ ethTarget: { name: NAME, forward: ZERO, undriveableForward: true } })) })
	await stepControl(panel, 'address').click()

	await expect(statedStatuses(panel).filter({ hasText: 'Unknown resolver configured.' })).toHaveText('Unknown resolver configured.')
	await expect(statedAlerts(panel)).toHaveCount(0)
	await expect(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })).toBeEnabled()
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('setting a .gwei primary name sends one token-id call to the name contract', async ({ page }) => {
	const panel = await open(page, fixture({ gweiTarget: { name: 'alice.gwei', expiry: NOW + 365n * DAY } }), {}, 'alice.gwei')

	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await stepControl(panel, 'reverse').click()

	await expect(panel.getByText(PRIMARY_NAME_SET)).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const transaction = sent[0]
	expect(transaction === undefined ? '' : field(transaction, 'to')).toBe(GWEI_NAME_NFT_ADDRESS)
	expect(transaction === undefined ? '' : field(transaction, 'value')).toBe('0x0')
	expect(transaction === undefined ? '' : field(transaction, 'data')).toBe(`${GWEI_SET_PRIMARY_NAME}${hexWord(BigInt(namehash('alice.gwei')))}`)
})

test('setting an ENSv1 primary name sends one call to the reverse registrar with no value', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }))

	await expect(stepControl(panel, 'reverse')).toBeEnabled()
	await stepControl(panel, 'reverse').click()

	await expect(panel.getByText(PRIMARY_NAME_SET)).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const transaction = sent[0]
	expect(transaction === undefined ? '' : field(transaction, 'to')).toBe(REVERSE_REGISTRAR_ADDRESS)
	expect(transaction === undefined ? '' : field(transaction, 'value')).toBe('0x0')
	expect(transaction === undefined ? '' : field(transaction, 'data')).toBe(encodeSetName(NAME))
})

// The hash a settled write reports is the page's one external link.
test('a settled primary write links its transaction hash to Etherscan in a new tab', async ({ page }) => {
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }))
	await stepControl(panel, 'reverse').click()
	await expect(panel.getByText(PRIMARY_NAME_SET)).toBeVisible()

	const sent = await readSentTransactions(page)
	const hash = sent[0]?.hash ?? ''
	expect(hash).not.toBe('')
	const link = etherscanLink(panel, hash)
	await expect(link).toBeVisible()
	await expect(link).toHaveAttribute('href', `https://etherscan.io/tx/${hash}`)
	await expect(link).toHaveAttribute('target', '_blank')
	await expect(link).toHaveAttribute('rel', 'noreferrer noopener')
	// The icon adds nothing to the name, so the link is announced as the sentence alone, and it is drawn rather than left with no box.
	const icon = link.locator('svg[aria-hidden="true"]')
	await expect(icon).toHaveCount(1)
	await expect(icon).toBeVisible()
	// The page builds one href, and it is the hash's: the addresses this panel prints are not links.
	await expect(panel.getByRole('link')).toHaveCount(1)
})

// The hash is 66 characters with no break opportunity in it.
test('the hash sentence wraps at 360px and the page does not scroll sideways', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 640 })
	const panel = await open(page, fixture({ ethTarget: { name: NAME } }))
	await stepControl(panel, 'reverse').click()
	await expect(panel.getByText(PRIMARY_NAME_SET)).toBeVisible()

	const sent = await readSentTransactions(page)
	const hash = sent[0]?.hash ?? ''
	expect(hash).not.toBe('')
	await expect(etherscanLink(panel, hash)).toBeVisible()

	const metrics = await page.evaluate(() => {
		const root = document.scrollingElement ?? document.documentElement
		return { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth }
	})
	expect(metrics.scrollWidth, 'the hash sentence must not push the page sideways at 360px').toBeLessThanOrEqual(metrics.clientWidth)
})

// The step items are the one place the two writes are stated.
test('the two steps fit a 360px window without scrolling the page sideways', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 640 })
	const panel = await open(page, fixture({ ethTarget: { name: NAME, forward: ZERO } }))

	await expect(panel.getByRole('listitem')).toHaveText([ADDRESS_ITEM, REVERSE_ITEM])
	const metrics = await page.evaluate(() => {
		const root = document.scrollingElement ?? document.documentElement
		return { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth }
	})
	expect(metrics.scrollWidth, 'the steps must not push the page sideways at 360px').toBeLessThanOrEqual(metrics.clientWidth)
	const sentence = await panel.getByRole('listitem').first().boundingBox()
	expect(sentence === null ? 0 : sentence.width).toBeLessThanOrEqual(metrics.clientWidth)
})
