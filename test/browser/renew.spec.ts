import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { DEFAULT_OWNER, etherscanLink, ETH_RENEWER_ADDRESS, FIXTURE_ACCOUNT as ACCOUNT, GWEI_NAME_NFT_ADDRESS, MULTICALL3_ADDRESS, NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL, RESOLVER_ADDRESS, USDC_ADDRESS, emitWalletEvent, gweiRpcScript, installMockWallet, readSentTransactions, releaseCalls, releaseReceipts, releaseSends, renewalRpcScript, requestsFor, revealTabArea, scriptWallet, submitName, tab, tabPanel, watchForErrors } from './harness.js'
import { SEND_SLOT_HELD_CLAUSE } from '../../src/app/state.js'
import { formatAddress } from '../../src/ui/address.js'
import { panelElementId, TAB_LIST_LABEL } from '../../src/ui/tabs.js'
import type { EthRenewalFixture, GweiRenewalFixture, MockSentTransaction, ScriptedRejection, TabLabel } from './harness.js'

// The holder the renewal fixtures leave in place, printed the way the page prints it.
const OWNER_CHECKSUMMED = formatAddress(DEFAULT_OWNER)
const ZERO = '0x0000000000000000000000000000000000000000'
const DAY = 86_400n
const NOW = 1_794_840_167n
const ONE_YEAR = 31_536_000n
const QUOTE_UNITS = 1_000_000n
const BALANCE_UNITS = 20_000_000n
const SHORTFALL_TEXT = 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.'
const LABEL = 'alice'
const GWEI_LABEL = 'ens'
const FEE_WEI = 50_000_000_000_000_000n
const BALANCE_WEI = 1_000_000_000_000_000_000n
// uint256(namehash('ens.gwei')), derived in test/unit/names.test.ts from the EIP-137 construction.
const TOKEN_ID = '3d79608187e540a4d69cc8e2fe0f28e6c68bcc26870d3984f53abe30188a5dba'
const OTHER_TABS: readonly TabLabel[] = ['Reverse', 'Records']
// The user's wording for the process, written out here rather than imported.
const STEPS_LEAD_IN = 'Renewing a name is a two step process:'
const APPROVE_SENTENCE = 'Approve ENS to withdraw 1 USDC.'
const RENEW_SENTENCE = 'Renew the name for 1 year.'

type DecodedCall = {
	readonly target: string
	readonly allowFailure: boolean
	readonly valueWei: bigint
	readonly callData: string
}

type OpenOptions = {
	readonly holdSends?: boolean
	readonly holdReceipts?: boolean
	readonly rejections?: readonly ScriptedRejection[]
	readonly cancelSendsAfter?: number
	readonly unhashedSendsAfter?: number
	readonly receiptStatus?: string
	readonly receiptStatuses?: readonly string[]
}

function panel(page: Page) {
	return tabPanel(page, 'Renew')
}

// The list the panel renders its transactions as: both items of an `.eth` renewal, and the one item of a `.gwei` one.
function steps(page: Page) {
	return panel(page).getByRole('list')
}

function approveButton(page: Page) {
	return steps(page).getByRole('button', { name: 'Approve', exact: true })
}

function renewButton(page: Page) {
	return steps(page).getByRole('button', { name: 'Renew', exact: true })
}

function hexWord(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function hexAddressWord(address: string): string {
	return address.slice(2).toLowerCase().padStart(64, '0')
}

function word(value: bigint): string {
	return `0x${hexWord(value)}`
}

function addressWord(address: string): string {
	return `0x${hexAddressWord(address)}`
}

function splitWords(data: string): readonly string[] {
	const body = data.slice(10)
	const words: string[] = []
	for (let index = 0; index + 64 <= body.length; index += 64) words.push(`0x${body.slice(index, index + 64)}`)
	return words
}

function isoDate(timestampSeconds: bigint): string {
	return new Date(Number(timestampSeconds) * 1000).toISOString().slice(0, 10)
}

function field(sent: MockSentTransaction, name: string): string {
	const value = sent.transaction[name]
	return typeof value === 'string' ? value : ''
}

function ethFixture(overrides: Partial<EthRenewalFixture> = {}): EthRenewalFixture {
	return {
		expiry: NOW + 400n * DAY,
		blockTimestampSeconds: NOW,
		quoteUnits: QUOTE_UNITS,
		balanceUnits: BALANCE_UNITS,
		allowanceUnits: 0n,
		owner: DEFAULT_OWNER,
		resolver: RESOLVER_ADDRESS,
		...overrides,
	}
}

function gweiFixture(overrides: Partial<GweiRenewalFixture> = {}): GweiRenewalFixture {
	return {
		expiry: NOW + 400n * DAY,
		blockTimestampSeconds: NOW,
		feeWei: FEE_WEI,
		balanceWei: BALANCE_WEI,
		owner: DEFAULT_OWNER,
		...overrides,
	}
}

// `getRenewPrice(string,uint64,address)`: the label's offset, the duration, the payment token, then the label's length and its bytes.
function encodeGetRenewPrice(label: string, durationSeconds: bigint, paymentToken: string): string {
	const labelHex = Buffer.from(label, 'utf8').toString('hex')
	return `0xddf0effc${hexWord(0x60n)}${hexWord(durationSeconds)}${hexAddressWord(paymentToken)}${hexWord(BigInt(label.length))}${labelHex.padEnd(Math.ceil(labelHex.length / 64) * 64, '0')}`
}

// The `aggregate3Value((address,bool,uint256,bytes)[])` payload, decoded by hand.
function decodeAggregate3Value(data: string): readonly DecodedCall[] {
	const body = data.slice(10)
	const at = (index: number): string => body.slice(index * 64, (index + 1) * 64)
	const count = Number(BigInt(`0x${at(1)}`))
	const calls: DecodedCall[] = []
	for (let index = 0; index < count; index += 1) {
		const tupleWord = 2 + Number(BigInt(`0x${at(2 + index)}`)) / 32
		const bytesWord = tupleWord + Number(BigInt(`0x${at(tupleWord + 3)}`)) / 32
		const bytesLength = Number(BigInt(`0x${at(bytesWord)}`))
		calls.push({
			target: `0x${at(tupleWord).slice(24)}`,
			allowFailure: BigInt(`0x${at(tupleWord + 1)}`) === 1n,
			valueWei: BigInt(`0x${at(tupleWord + 2)}`),
			callData: `0x${body.slice((bytesWord + 1) * 64, (bytesWord + 1) * 64 + bytesLength * 2)}`,
		})
	}
	return calls
}

async function connect(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
}

// The panel's read has settled once the mark is out of its status region.
async function readName(page: Page, name: string): Promise<void> {
	await submitName(page, name)
	await expect(panel(page).locator('p.status[aria-live="polite"]').getByRole('img', { name: 'Loading' })).toHaveCount(0)
}

// The top `Read` button is the page's one re-read, so a case that moves the chain under the panel presses it rather than a control inside the panel.
async function reRead(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Read', exact: true }).click()
	await expect(panel(page).locator('p.status[aria-live="polite"]').getByRole('img', { name: 'Loading' })).toHaveCount(0)
}

function ethWalletScript(renewal: EthRenewalFixture, options: OpenOptions = {}) {
	return {
		accounts: [ACCOUNT],
		chainId: '0x1',
		holdSends: options.holdSends === true,
		holdReceipts: options.holdReceipts === true,
		...(options.rejections === undefined ? {} : { rejections: options.rejections }),
		...(options.cancelSendsAfter === undefined ? {} : { cancelSendsAfter: options.cancelSendsAfter }),
		...(options.unhashedSendsAfter === undefined ? {} : { unhashedSendsAfter: options.unhashedSendsAfter }),
		blockNumber: '0x1900000',
		blockTimestamp: `0x${renewal.blockTimestampSeconds.toString(16)}`,
		receiptStatus: options.receiptStatus ?? '0x1',
		...(options.receiptStatuses === undefined ? {} : { receiptStatuses: options.receiptStatuses }),
		calls: renewalRpcScript(renewal),
	}
}

// One install for the whole flow: the wallet answers the reads (every chain request goes through it) and signs the transactions.
async function openEthWallet(page: Page, renewal: EthRenewalFixture, options: OpenOptions = {}): Promise<void> {
	await installMockWallet(page, ethWalletScript(renewal, options))
	await page.goto('/')
	await connect(page)
}

async function openEthRenewal(page: Page, renewal: EthRenewalFixture, options: OpenOptions = {}): Promise<void> {
	await openEthWallet(page, renewal, options)
	await readName(page, `${LABEL}.eth`)
}

async function openGweiRenewal(page: Page, renewal: GweiRenewalFixture, options: OpenOptions = {}): Promise<void> {
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		holdSends: options.holdSends === true,
		holdReceipts: options.holdReceipts === true,
		...(options.rejections === undefined ? {} : { rejections: options.rejections }),
		...(options.cancelSendsAfter === undefined ? {} : { cancelSendsAfter: options.cancelSendsAfter }),
		...(options.unhashedSendsAfter === undefined ? {} : { unhashedSendsAfter: options.unhashedSendsAfter }),
		blockNumber: '0x1900000',
		blockTimestamp: `0x${renewal.blockTimestampSeconds.toString(16)}`,
		balanceWei: `0x${renewal.balanceWei.toString(16)}`,
		receiptStatus: options.receiptStatus ?? '0x1',
		...(options.receiptStatuses === undefined ? {} : { receiptStatuses: options.receiptStatuses }),
		calls: gweiRpcScript(renewal),
	})
	await page.goto('/')
	await connect(page)
	await readName(page, `${GWEI_LABEL}.gwei`)
}

// The chain answering the allowance the approval grants, which is the only thing that enables the renewal.
async function landAllowance(page: Page, renewal: EthRenewalFixture, options: OpenOptions = {}): Promise<void> {
	await scriptWallet(page, ethWalletScript({ ...renewal, allowanceUnits: renewal.quoteUnits }, options))
}

// The three tabs are the page's only navigation and they are read left to right.
test('the tablist holds the three tabs in order and mounts the Renew panel first', async ({ page }) => {
	await page.goto('/')
	await revealTabArea(page)

	await expect(page.getByRole('tablist', { name: TAB_LIST_LABEL })).toHaveCount(1)
	for (const name of ['Renew', 'Reverse', 'Records'] as const) {
		await expect(tab(page, name)).toHaveCount(1)
	}
	await expect(tab(page, 'Renew')).toHaveAttribute('aria-selected', 'true')
	for (const name of OTHER_TABS) await expect(tab(page, name)).toHaveAttribute('aria-selected', 'false')

	// Only the selected tab's panel is in the DOM, so the one panel mounted is the one the selected tab controls.
	await expect(page.getByRole('tabpanel')).toHaveCount(1)
	await expect(tabPanel(page, 'Renew')).toBeVisible()
	await expect(tab(page, 'Renew')).toHaveAttribute('aria-controls', panelElementId('renew'))
	for (const name of OTHER_TABS) await expect(tabPanel(page, name)).toHaveCount(0)
})

// The wait is a spinner and no sentence: the region is the mark alone, and it lands on the state sentence.
test('a read in flight is a spinner in a region that is not flagged busy', async ({ page }) => {
	await installMockWallet(page, {
		...ethWalletScript(ethFixture()),
		holdCalls: true,
	})
	await page.goto('/')
	await connect(page)

	await submitName(page, `${LABEL}.eth`)

	const form = panel(page)
	const region = form.locator('p.status[aria-live="polite"]')
	await expect(region.getByRole('img', { name: 'Loading' })).toHaveCount(1)
	await expect(region).toHaveText('')

	await releaseCalls(page)
	await expect(region.getByRole('img', { name: 'Loading' })).toHaveCount(0)
	await expect(region).toHaveText(/^Active: expires/)
})

// The list is the panel's whole offer, and it states its count once above two items whose sentences are the user's wording.
test('a priced .eth read lists both steps with the approval pressable and the renewal waiting', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture())
	const form = panel(page)

	await expect(form.getByText(STEPS_LEAD_IN)).toBeVisible()
	const items = steps(page).getByRole('listitem')
	await expect(items).toHaveCount(2)
	await expect(items.nth(0)).toHaveText(APPROVE_SENTENCE)
	await expect(items.nth(1)).toHaveText(RENEW_SENTENCE)
	await expect(approveButton(page)).toBeEnabled()
	await expect(renewButton(page)).toBeDisabled()
	// The panel carries no re-read of its own: the page's one submit above the tabs is what reads the name again.
	await expect(form.getByRole('button', { name: 'Refresh the name' })).toHaveCount(0)
	expect(failures).toEqual([])
})

// The first press sends one transaction — the approval — and nothing behind it, and the renewal its own press sends is still on the list afterwards.
test('the approval is its own transaction and sends no renewal', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture())

	await approveButton(page).click()
	await expect(panel(page).getByText('USDC approval confirmed.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length, 'the approval press sends exactly one transaction').toBe(1)
	const approve = sent[0]
	expect(approve).toBeDefined()
	if (approve === undefined) return
	expect(field(approve, 'to')).toBe(USDC_ADDRESS)
	expect(field(approve, 'value')).toBe('0x0')
	expect(field(approve, 'data')).toBe(`0x095ea7b3${hexAddressWord(ETH_RENEWER_ADDRESS)}${hexWord(QUOTE_UNITS)}`)
	await expect(etherscanLink(panel(page), approve.hash)).toBeVisible()
	expect(failures).toEqual([])
})

// The renewal is enabled by the allowance the chain answers, never by the press.
test('the renewal waits while the chain still answers an allowance short of the quote', async ({ page }) => {
	await openEthRenewal(page, ethFixture(), { holdSends: true })

	const approving = approveButton(page)
	await approving.click()
	// The pressed step carries the wait and both controls are held behind the page-wide send slot.
	await expect(steps(page).locator('.spinner')).toHaveCount(1)
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeDisabled()

	await releaseSends(page)
	await expect(panel(page).getByText('USDC approval confirmed.')).toBeVisible()
	await expect(panel(page).locator('p.status[aria-live="polite"]').getByRole('img', { name: 'Loading' })).toHaveCount(0)

	// The re-read answered the same standing allowance, so the chain does not hold the grant this page was told about.
	await expect(steps(page).locator('.spinner')).toHaveCount(0)
	await expect(approveButton(page)).toBeEnabled()
	await expect(renewButton(page)).toBeDisabled()
	await renewButton(page).click({ force: true })
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
})

// The other side of the same rule: the settlement's re-read is what flips the pair.
test('a landed approval disables its own step and enables the renewal from the re-read', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture(), { holdSends: true })

	await approveButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	// The allowance the approval grants is the one the chain answers from here.
	await landAllowance(page, ethFixture())
	await releaseSends(page)

	await expect(panel(page).getByText('USDC approval confirmed.')).toBeVisible()
	await expect(panel(page).locator('p.status[aria-live="polite"]').getByRole('img', { name: 'Loading' })).toHaveCount(0)
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeEnabled()
	await expect(steps(page).locator('.spinner')).toHaveCount(0)
	expect(failures).toEqual([])
})

// A reader who reloads the page after the first press finds the same two items with the first one disabled.
test('an allowance that already covers the price disables the approval and enables the renewal', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }))
	const form = panel(page)

	await expect(form.getByText(STEPS_LEAD_IN)).toBeVisible()
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
	// The satisfied step keeps its sentence and its control, and only the click is gone.
	await expect(steps(page).getByRole('listitem')).toHaveText([APPROVE_SENTENCE, RENEW_SENTENCE])
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeEnabled()

	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const renew = sent[0]
	expect(renew).toBeDefined()
	if (renew === undefined) return
	expect(field(renew, 'to')).toBe(ETH_RENEWER_ADDRESS)
	expect(field(renew, 'value')).toBe('0x0')
	expect(field(renew, 'data').slice(0, 10)).toBe('0x2d06649b')
	expect(failures).toEqual([])
})

// The row states the holder in words and prints it whole: when the connected account holds the name it reads `Owner: You (...)`.
test('a renewal of an .eth name this account owns states the owner as you, with the whole address', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ owner: ACCOUNT }))
	const whole = formatAddress(ACCOUNT)
	expect(whole.length, 'the address the page prints is the whole forty-two characters').toBe(42)

	const row = panel(page).getByText(`Owner: You (${whole}).`, { exact: true })
	await expect(row).toBeVisible()
	await expect(row).toHaveText(`Owner: You (${whole}).`)
	await expect(row).not.toHaveAttribute('title')
	await expect(panel(page).locator('.panel__address').first()).toHaveText(whole)
	await expect(panel(page).getByText('Someone else')).toHaveCount(0)
})

// Two presses, two transactions, and each one carries the calldata its own item promised.
test('a renewal of an .eth name owned by another account approves the price and then renews it', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture(), { holdSends: true })

	// A fee paid on a name this account does not own buys the expiry alone, so the row states the owner the renewal leaves in place and nothing after it.
	await expect(panel(page).getByText(`Owner: Someone else (${OWNER_CHECKSUMMED}).`, { exact: true })).toBeVisible()

	await approveButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	await landAllowance(page, ethFixture())
	await releaseSends(page)
	await expect(panel(page).getByText('USDC approval confirmed.')).toBeVisible()
	await expect(renewButton(page)).toBeEnabled()

	await scriptWallet(page, ethWalletScript(ethFixture({ allowanceUnits: QUOTE_UNITS })))
	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(2)
	const approve = sent[0]
	const renew = sent[1]
	expect(approve).toBeDefined()
	expect(renew).toBeDefined()
	if (approve === undefined || renew === undefined) return

	expect(field(approve, 'to')).toBe(USDC_ADDRESS)
	expect(field(approve, 'value')).toBe('0x0')
	expect(field(approve, 'data')).toBe(`0x095ea7b3${hexAddressWord(ETH_RENEWER_ADDRESS)}${hexWord(QUOTE_UNITS)}`)

	expect(field(renew, 'to')).toBe(ETH_RENEWER_ADDRESS)
	expect(field(renew, 'value')).toBe('0x0')
	const data = field(renew, 'data')
	expect(data.slice(0, 10)).toBe('0x2d06649b')
	const words = splitWords(data)
	expect(words[0]).toBe(word(0x40n))
	expect(words[1]).toBe(addressWord(USDC_ADDRESS))
	expect(words[2]).toBe(word(0x60n))
	expect(words[3]).toBe(word(ONE_YEAR))
	expect(words[4]).toBe(word(0n))
	expect(words[5]).toBe(word(BigInt(LABEL.length)))
	expect(words[6]?.slice(0, 2 + LABEL.length * 2)).toBe(`0x${Buffer.from(LABEL, 'utf8').toString('hex')}`)
	// `renew((string,uint64,bytes32),address)`: `0x` and the four-byte selector, then the two head words.
	expect(data.length).toBe(2 + 8 + 7 * 64)
	expect(failures).toEqual([])
})

test('a USDC balance below the price disables both steps and sends nothing', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ balanceUnits: QUOTE_UNITS - 1n }))
	await expect(panel(page).getByText(SHORTFALL_TEXT).first()).toBeVisible()
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeDisabled()
	// The amount the approval would withdraw is the quote's, and a shortfall does not make it unknown.
	await expect(steps(page).getByRole('listitem')).toHaveText([APPROVE_SENTENCE, RENEW_SENTENCE])

	await approveButton(page).click({ force: true })
	await renewButton(page).click({ force: true })
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('a balance above the price renews with the approval still equal to that price', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ balanceUnits: QUOTE_UNITS + 1n, allowanceUnits: QUOTE_UNITS }))

	await expect(panel(page).getByText(/Total: 1 USDC for 1 year/)).toBeVisible()
	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const renew = sent[0]
	expect(renew).toBeDefined()
	if (renew === undefined) return
	expect(field(renew, 'to')).toBe(ETH_RENEWER_ADDRESS)
	expect(field(renew, 'data').slice(0, 10)).toBe('0x2d06649b')
	expect(failures).toEqual([])
})

test('a wallet holding exactly the quoted price and allowance completes the renewal', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ balanceUnits: QUOTE_UNITS, allowanceUnits: QUOTE_UNITS }))

	await expect(panel(page).getByText(/Total: 1 USDC for 1 year/)).toBeVisible()
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeEnabled()

	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()
	expect((await readSentTransactions(page)).length).toBe(1)
	expect(failures).toEqual([])
})

// The balance is the one figure the `.eth` renewal's send path reads again.
test('a balance that fell below the quoted price refuses the renewal before anything is signed', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ balanceUnits: QUOTE_UNITS, allowanceUnits: QUOTE_UNITS }))
	await expect(panel(page).getByText(/Total: 1 USDC for 1 year/)).toBeVisible()

	const thinned = ethFixture({ balanceUnits: QUOTE_UNITS - 1n, allowanceUnits: QUOTE_UNITS })
	await scriptWallet(page, ethWalletScript(thinned))

	await renewButton(page).click()
	await expect(panel(page).getByText(SHORTFALL_TEXT).first()).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])

	// The snapshot the refusal read is the one on screen, so the balance line agrees with the sentence above it.
	await expect(panel(page).getByText('Your USDC balance: 0.999999 USDC.')).toBeVisible()
	await expect(panel(page).getByText(/Total:/)).toHaveCount(0)
	await expect(renewButton(page)).toBeDisabled()
	expect(failures).toEqual([])
})

test('a cancel in the wallet is a warning rather than an alert and leaves the approval pressable', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture(), {
		rejections: [{ method: 'eth_sendTransaction', code: 4001, message: 'User rejected the request.' }],
	})

	await approveButton(page).click()
	await expect(panel(page).getByText('Transaction cancelled in your wallet. Nothing was sent, and nothing was charged.')).toBeVisible()
	// The sentence is painted as the warning it is, and it is still the notice it was rather than an alert: the frame is what changed.
	const warning = panel(page).locator('.notice--warning')
	await expect(warning).toHaveCount(1)
	await expect(warning).not.toHaveAttribute('role', 'alert')

	// Nothing left the app, so the step is the reader's again and the renewal behind it is still waiting on the allowance.
	await expect(approveButton(page)).toBeEnabled()
	await expect(renewButton(page)).toBeDisabled()
	await approveButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(2)
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

// The approval and the renewal are separate presses, so a refusal at the second one leaves the first exactly as the chain reported it.
test('a cancelled renewal sends nothing and offers the renewal again', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }), {
		rejections: [{ method: 'eth_sendTransaction', code: 4001, message: 'User rejected the request.' }],
	})

	// The allowance this read answers already covers the price, so the renewal is the only transaction this case can send.
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeEnabled()

	await renewButton(page).click()

	await expect(panel(page).getByText('Transaction cancelled in your wallet. Nothing was sent, and nothing was charged.')).toBeVisible()
	await expect(panel(page).getByText(/standing for your next renewal/)).toHaveCount(0)
	await expect(renewButton(page)).toBeEnabled()
	await expect(approveButton(page)).toBeDisabled()
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
	await expect(steps(page).locator('.spinner')).toHaveCount(0)
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

test('a reverted .eth renewal says the gas was consumed and names no .gwei renewal', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS, renewRevertReason: 'ERC20: transfer amount exceeds allowance' }), { receiptStatus: '0x0' })

	await renewButton(page).click()
	await expect(panel(page).getByText(/The renewal reverted on chain: ERC20: transfer amount exceeds allowance/)).toBeVisible()
	await expect(panel(page).getByText(/its gas was consumed and no renewal took effect/)).toBeVisible()
	// The panel renders only the status copy of the flow that ran, so a `.gwei` sentence never lands over an `.eth` transaction.
	await expect(panel(page).getByText(/no \.gwei renewal took effect/)).toHaveCount(0)
	// The renewal's own press plans no approval, so no sentence may attribute this revert to one.
	await expect(panel(page).getByText(/The USDC approval reverted on chain/)).toHaveCount(0)
})

// With the allowance short the approval is the press that sends.
test('a reverted approval is named as the approval, not as a renewal', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ allowanceUnits: 0n, approveRevertReason: 'ERC20: approve failed' }), { receiptStatus: '0x0' })

	await approveButton(page).click()
	await expect(panel(page).getByText(/The USDC approval reverted on chain: ERC20: approve failed/)).toBeVisible()
	await expect(panel(page).getByText(/its gas was consumed and no allowance was granted/)).toBeVisible()
	await expect(panel(page).getByText(/The renewal reverted on chain/)).toHaveCount(0)
	await expect(panel(page).getByText(/standing for your next renewal/)).toHaveCount(0)

	expect((await readSentTransactions(page)).length).toBe(1)
})

// One name is one read, so a price the chain refuses is the panel's failure rather than a row's.
test('a price read the chain refuses states the failure in its region and leaves both controls shut', async ({ page }) => {
	await installMockWallet(page, {
		...ethWalletScript(ethFixture()),
		calls: [...renewalRpcScript(ethFixture()), { match: 'data', value: encodeGetRenewPrice(LABEL, ONE_YEAR, USDC_ADDRESS), revert: { code: 3, data: '0x' } }],
	})
	await page.goto('/')
	await connect(page)
	const form = panel(page)

	await submitName(page, `${LABEL}.eth`)

	await expect(form.locator('p.status')).toHaveText(/^The call reverted/)
	await expect(form.getByText(/Total: /)).toHaveCount(0)
	// The block and the two items are the panel's shape rather than the answer's, so the frame stands with every figure empty and no control offered.
	await expect(form.locator('section.quote')).toHaveCount(1)
	await expect(form.locator('p.quote__total')).toHaveText('')
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
	await expect(form.getByRole('button', { name: 'Renew', exact: true })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

test('an .eth name in its grace period says when it expired and prices a renewal from its expiry', async ({ page }) => {
	const expiry = NOW - 10n * DAY
	// The fixture's one-second shortfall is what a real grace read reports; an exact match is a figure the contract never gives.
	await openEthRenewal(page, ethFixture({ expiry, remainingGracePeriodSeconds: 7_776_001n - 10n * DAY - 1n }))

	await expect(panel(page).getByText(new RegExp(`In its grace period: it expired ${isoDate(expiry)}`))).toBeVisible()
	await expect(panel(page).getByText(new RegExp(`can be renewed until ${isoDate(expiry + 7_776_001n)}`))).toBeVisible()
	// The days left are the read layer's remaining-grace answer, not a second subtraction in the panel.
	await expect(panel(page).getByText(/with 80 days left\./)).toBeVisible()
	// The renewal adds to the expiry the name already has, not to the current block time.
	await expect(panel(page).getByText(new RegExp(`New expiry: ${isoDate(expiry + ONE_YEAR)}\\.`))).toBeVisible()
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
})

// A grace window the contract and the expiry disagree on is a fault instead of a price.
test('a grace window the contract and the expiry disagree on is stated in the read region', async ({ page }) => {
	const expiry = NOW - 10n * DAY
	// The contract claims the full 90-day window while the expiry says ten days of it are gone.
	await openEthWallet(page, ethFixture({ expiry, remainingGracePeriodSeconds: 7_776_001n }))
	const form = panel(page)
	// A refused read leaves no price block for the helper to wait on, so the banner is what this case waits for.
	await submitName(page, `${LABEL}.eth`)

	await expect(form.locator('p.status')).toContainText(/expiry leaves 80 days of grace, but the renewal contract reports 90 days left/)
	await expect(form.locator('p.status')).toContainText(/Nothing is shown for this name until the two agree, so you cannot renew it here\./)
	// Reported instead of shown: the name's grace sentence and a total for it are both absent, because the read refused to classify the name.
	await expect(form.getByText(/In its grace period: it expired/)).toHaveCount(0)
	await expect(form.getByText(/Total: /)).toHaveCount(0)
	// The fault is the read's, and the read answers in its own region.
	await expect(form.getByRole('alert').filter({ hasText: 'the renewal contract reports' })).toHaveCount(0)
	await expect(form.locator('p.banner')).toHaveCount(0)
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
	await expect(renewButton(page)).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// A node that answers on another chain is `unsupported`.
test('a wrong-chain read failure is stated in the read region and never as an alert, in either system', async ({ page }) => {
	await installMockWallet(page, {
		...ethWalletScript(ethFixture()),
		balanceWei: `0x${BALANCE_WEI.toString(16)}`,
		calls: [...renewalRpcScript(ethFixture()), ...gweiRpcScript(gweiFixture())],
	})
	await page.goto('/')
	await connect(page)
	const form = panel(page)
	await readName(page, `${LABEL}.eth`)
	await expect(form.getByText('Total: 1 USDC for 1 year.')).toBeVisible()

	// The wallet moves chain without announcing it, so the page still believes it is connected to mainnet and the next read is what discovers the move.
	await page.evaluate(() => {
		window.__mockWallet.setChainId('0xaa36a7')
	})
	await reRead(page)

	await expect(form.locator('p.status')).toContainText('Your wallet is on chain 11155111')
	await expect(form.getByRole('alert').filter({ hasText: 'Your wallet is on chain' })).toHaveCount(0)
	await expect(form.locator('p.banner')).toHaveCount(0)

	// The `.gwei` read answers the same round with the same chain check, so the same region is what a `.gwei` read that discovers the move states.
	await page.evaluate(() => {
		window.__mockWallet.setChainId('0x1')
	})
	await readName(page, `${GWEI_LABEL}.gwei`)
	await expect(form.getByText('Total: 0.05 ETH for 1 year.')).toBeVisible()
	await page.evaluate(() => {
		window.__mockWallet.setChainId('0xaa36a7')
	})
	await reRead(page)
	await expect(form.locator('p.status')).toContainText('Your wallet is on chain 11155111')
})

// A released or never-registered name has no path back here.
test('an .eth name past its grace period cannot be renewed and says so', async ({ page }) => {
	const expiry = NOW - 200n * DAY
	await openEthRenewal(page, ethFixture({ expiry, isRenewable: false }))
	const form = panel(page)

	await expect(form.getByText(new RegExp(`Released: it expired ${isoDate(expiry)}`))).toBeVisible()
	await expect(form.getByText(/ENSv1 registration is permanently closed, so the name cannot be registered\./)).toBeVisible()
	await expect(form.getByText(/It has to be registered again/)).toHaveCount(0)
	await expect(form.getByText(/is past its grace period, so it cannot be renewed/)).toBeVisible()
	// The state sentence is the one line about the release, so the block's own lines stay empty rather than refusing in a second sentence under it.
	await expect(form.locator('section.quote')).toHaveCount(1)
	await expect(form.locator('.quote__total')).toHaveText('')
	await expect(form.getByText(/^New expiry/)).toHaveCount(0)
	await expect(form.getByText(/^Total: /)).toHaveCount(0)
	// The two steps of an `.eth` renewal are stated for the name the tab read, and neither can be pressed for a name that cannot be renewed.
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

test('an unregistered .eth name has nothing to renew', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ expiry: 0n, isRenewable: false, owner: ZERO, resolver: ZERO }))
	const form = panel(page)

	await expect(form.getByText(/Not registered: there is nothing to renew/)).toBeVisible()
	await expect(form.getByText(/ENSv1 registration is permanently closed, so the name cannot be registered\./)).toBeVisible()
	await expect(form.getByText(/Register the name first/)).toHaveCount(0)
	await expect(form.locator('section.quote')).toHaveCount(1)
	await expect(form.getByText(/^Total: /)).toHaveCount(0)
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// The page approves the price it showed once.
test('a price that moved between the quote and the send fails the transaction instead of changing the amount', async ({ page }) => {
	const failures = watchForErrors(page)
	// The allowance already covers the 1 USDC the page quotes, so the renewal is the only transaction this flow sends.
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }), { receiptStatus: '0x0' })
	await expect(panel(page).getByText(/Total: 1 USDC for 1 year/)).toBeVisible()

	// The chain now quotes 1.1 USDC while the allowance stays at the 1 USDC the page showed, so the contract's own transfer fails inside the renewal.
	const moved = ethFixture({ quoteUnits: 1_100_000n, allowanceUnits: QUOTE_UNITS, renewRevertReason: 'ERC20: transfer amount exceeds allowance' })
	await scriptWallet(page, {
		blockNumber: '0x1900000',
		blockTimestamp: `0x${moved.blockTimestampSeconds.toString(16)}`,
		receiptStatus: '0x0',
		calls: renewalRpcScript(moved),
	})

	await renewButton(page).click()
	await expect(panel(page).getByText(/The renewal reverted on chain: ERC20: transfer amount exceeds allowance/)).toBeVisible()
	await expect(panel(page).getByText(/its gas was consumed and no renewal took effect/)).toBeVisible()

	// One transaction was sent, and it is the renewal: no approval went out for the higher price.
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const renew = sent[0]
	expect(renew).toBeDefined()
	if (renew === undefined) return
	expect(field(renew, 'to')).toBe(ETH_RENEWER_ADDRESS)
	expect(field(renew, 'value')).toBe('0x0')
	expect(field(renew, 'data').slice(0, 10)).toBe('0x2d06649b')
	expect(failures).toEqual([])
})

// A `.gwei` renewal has no allowance to grant, so its list is the renewal alone and carries no lead-in that would claim a second step.
test('a .gwei renewal lists one step and sends one transaction', async ({ page }) => {
	const failures = watchForErrors(page)
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)

	await expect(steps(page).getByRole('listitem')).toHaveCount(1)
	await expect(steps(page).getByRole('listitem').first()).toHaveText(RENEW_SENTENCE)
	await expect(form.getByText(STEPS_LEAD_IN)).toHaveCount(0)
	await expect(form.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
	await expect(renewButton(page)).toBeEnabled()

	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()
	expect((await readSentTransactions(page)).length).toBe(1)
	expect(failures).toEqual([])
})

// `getFee` is `pure`, so the fee the panel read is the fee the contract charges when the batch lands.
test('a .gwei renewal sends the fee the page showed, once per year', async ({ page }) => {
	const failures = watchForErrors(page)
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)

	await form.locator('#renew-years').fill('2')
	await expect(form.getByText('Total: 0.1 ETH for 2 years.')).toBeVisible()
	await expect(steps(page).getByRole('listitem').first()).toHaveText('Renew the name for 2 years.')
	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const batch = sent[0]
	expect(batch).toBeDefined()
	if (batch === undefined) return
	expect(field(batch, 'to')).toBe(MULTICALL3_ADDRESS)
	expect(field(batch, 'value')).toBe(`0x${(FEE_WEI * 2n).toString(16)}`)
	const calls = decodeAggregate3Value(field(batch, 'data'))
	expect(calls.length).toBe(2)
	for (const call of calls) expect(call.valueWei).toBe(FEE_WEI)
	expect(failures).toEqual([])
})

// A cancellation is the one send failure that proves nothing left the app.
test('a cancelled approval says nothing was sent and re-reads no allowance', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture(), { cancelSendsAfter: 0 })

	await approveButton(page).click()
	await expect(panel(page).getByText('Transaction cancelled in your wallet. Nothing was sent, and nothing was charged.')).toBeVisible()
	await expect(panel(page).getByText(/standing for your next renewal/)).toHaveCount(0)
	await expect(approveButton(page)).toBeEnabled()
	await expect(renewButton(page)).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

test('a wallet switch during a pending approval still reports the approval the chain confirmed', async ({ page }) => {
	await openEthRenewal(page, ethFixture(), { holdSends: true })

	await approveButton(page).click()
	await expect(approveButton(page)).toBeDisabled()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await emitWalletEvent(page, 'accountsChanged', ['0x1111111111111111111111111111111111111111'])
	await releaseSends(page)

	// The wallet moves after the transaction reached it, and the flow has no transaction left to withhold.
	await expect(panel(page).getByText('USDC approval confirmed.')).toBeVisible()
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const approve = sent[0]
	expect(approve).toBeDefined()
	if (approve === undefined) return
	await expect(etherscanLink(panel(page), approve.hash)).toBeVisible()
	// The move cleared the read the list was decided from.
	await expect(renewButton(page)).toBeDisabled()
})

test('a wallet switch after the send returned keeps the hash and blocks a new send until the flow reports', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }), { holdReceipts: true })

	await renewButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	const sent = await readSentTransactions(page)
	const renew = sent[0]
	expect(renew).toBeDefined()
	if (renew === undefined) return

	await emitWalletEvent(page, 'accountsChanged', ['0x1111111111111111111111111111111111111111'])

	// The flow is out of date, but a transaction it sent may still be mined.
	await expect(panel(page).getByText(/A transaction it already sent may still be mined/)).toBeVisible()
	// The line that says the flow has stopped is a live region that is not flagged busy.
	const stoppedLine = page.getByRole('status').filter({ hasText: 'A transaction it already sent may still be mined' })
	await expect(stoppedLine).toBeVisible()
	expect(await stoppedLine.getAttribute('aria-busy')).toBeNull()
	await expect(panel(page).getByText('Transaction cancelled in your wallet. Nothing was sent, and nothing was charged.')).toHaveCount(0)
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	// Releasing the receipt is not a receipt that arrives: the transaction stays in the mempool.
	await releaseReceipts(page)
	await expect(etherscanLink(panel(page), renew.hash)).toBeVisible()
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
})

// The entry shows one name and the panel one period, so a send in flight is what both are held against.
test('a name and a period cannot move the form while a renewal is pending', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }), { holdSends: true })
	const form = panel(page)

	await renewButton(page).click()
	await expect(renewButton(page)).toBeDisabled()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await expect(page.getByRole('button', { name: 'Read', exact: true })).toBeDisabled()
	await expect(form.getByLabel('Renewal period in years')).toBeDisabled()
	await expect(form.getByText('Total: 1 USDC for 1 year.')).toBeVisible()

	await releaseSends(page)
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()
})

test('a renewal whose receipt never arrives reports the transaction it sent instead of an approval it never had', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }), {
		holdReceipts: true,
		rejections: [{ method: 'eth_getTransactionByHash', code: -32000, message: 'the node cannot answer that' }],
	})

	await renewButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const renew = sent[0]
	expect(renew).toBeDefined()
	if (renew === undefined) return

	// The receipt never arrives and the node cannot answer the nonce lookup.
	await releaseReceipts(page)
	await expect(panel(page).getByText(/The renewal was sent without a confirmed receipt, so it may still be mined/)).toBeVisible()
	await expect(panel(page).getByText(/The USDC approval/)).toHaveCount(0)
	await expect(etherscanLink(panel(page), renew.hash)).toBeVisible()
	expect(failures).toEqual([])
})

// A same-nonce transaction taking this one's place is not a receipt that has not arrived yet.
test('a replaced transaction says it did not land', async ({ page }) => {
	await page.clock.install()
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }), { holdReceipts: true })

	await renewButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	const sent = await readSentTransactions(page)
	const renew = sent[0]
	expect(renew).toBeDefined()
	if (renew === undefined) return

	// The receipt stays in the mempool until the wallet's own account has mined a transaction at its nonce.
	await releaseReceipts(page)
	for (let attempt = 0; attempt < 20; attempt += 1) {
		await page.waitForTimeout(50)
		await page.clock.runFor(1_000)
		if ((await panel(page).getByText(/took the place of the transaction this flow sent last/).count()) > 0) break
	}

	await expect(panel(page).getByText(/took the place of the transaction this flow sent last, so it did not land/)).toBeVisible()
	await expect(panel(page).getByText(/Before it,/)).toHaveCount(0)
	// The unconfirmed sentence is anchored by its opening words rather than by the figure it carries.
	await expect(panel(page).getByText(/No confirmed receipt within/)).toHaveCount(0)
	await expect(etherscanLink(panel(page), renew.hash)).toBeVisible()
})

// A draft error belongs to the control it is about, and the control has to point at the element that actually renders it.
test('a draft error is described by the field it is about', async ({ page }) => {
	await openEthRenewal(page, ethFixture())
	const form = panel(page)

	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await submitName(page, 'alice.xyz')
	await expect(entry).toHaveAttribute('aria-invalid', 'true')
	await expect(entry).toHaveAccessibleDescription(/This page reads \.gwei and \.eth names/)

	const period = form.getByLabel('Renewal period in years')
	await period.fill('99')
	await expect(period).toHaveAttribute('aria-invalid', 'true')
	await expect(period).toHaveAccessibleDescription(/Type a whole number of years from 1 to 10/)
	// The panel's own refusal does not move the entry's: each control keeps the error its own value earned.
	await expect(entry).toHaveAttribute('aria-invalid', 'true')
})

// The period is the other half of the draft the renewal guard reads.
test('a refused period leaves the renewal unpressable and withholds the new expiry', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)
	const period = form.locator('#renew-years')

	await period.fill('3')
	await expect(renewButton(page)).toBeEnabled()
	await expect(form.getByText(/New expiry:/).first()).toBeVisible()

	await period.fill('99')
	await expect(form.getByText('The period in the field is not one this app renews for.').first()).toBeVisible()
	await expect(renewButton(page)).toBeDisabled()
	await expect(form.getByText(/New expiry:/)).toHaveCount(0)

	await renewButton(page).click({ force: true })
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

// The approval's own receipt could not be read: the panel has a hash and nothing that says what happened to it.
test('an approval whose receipt could not be read states an approval sent with an unknown outcome', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture(), {
		holdReceipts: true,
		rejections: [{ method: 'eth_getTransactionByHash', code: -32000, message: 'the node cannot answer that' }],
	})

	await approveButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const approve = sent[0]
	expect(approve).toBeDefined()
	if (approve === undefined) return
	expect(field(approve, 'data').slice(0, 10)).toBe('0x095ea7b3')

	await releaseReceipts(page)
	await expect(panel(page).getByText(/The USDC approval was sent and whether it was mined is not known here/)).toBeVisible()
	await expect(panel(page).getByText(/If it was mined and did not revert, an allowance for the quoted amount is standing for your next renewal/)).toBeVisible()
	await expect(panel(page).getByText(/No USDC moved\./)).toBeVisible()
	await expect(panel(page).getByText(/is now standing for your next renewal/)).toHaveCount(0)
	await expect(etherscanLink(panel(page), approve.hash)).toBeVisible()
	expect(failures).toEqual([])
})

// The renewal's own dry run refuses before anything is signed.
test('a renewal the dry run refuses sends nothing and says nothing was charged', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS, renewDryRunRevertReason: 'the renewal contract would revert this renewal' }))

	await renewButton(page).click()
	await expect(panel(page).getByText('Nothing was sent, and nothing was charged.')).toBeVisible()
	await expect(panel(page).getByText(/would revert this renewal/)).toBeVisible()
	await expect(panel(page).getByText(/no transaction hash reported/)).toHaveCount(0)
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

// A send that fails for a reason other than a cancellation may already have been broadcast.
test('an approval send that fails with no hash says the transaction may have reached the chain', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture(), {
		rejections: [{ method: 'eth_sendTransaction', code: -32603, message: 'Internal JSON-RPC error' }],
	})

	await approveButton(page).click()
	await expect(panel(page).getByText(/did not report a transaction hash for this transaction, so it may have reached the chain/)).toBeVisible()
	await expect(panel(page).getByText(/Check your wallet for it before trying again/)).toBeVisible()
	await expect(panel(page).getByText(/The transaction is the USDC approval of this renewal, so an allowance for the quoted amount may now be standing for your next renewal/)).toBeVisible()

	// The states this one is not: a cancellation, which is the one send failure that proves nothing left the app.
	await expect(panel(page).getByText(/nothing was sent or changed/)).toHaveCount(0)
	await expect(panel(page).getByText(/Your wallet refused the request/)).toHaveCount(0)
	await expect(panel(page).getByText('Transaction cancelled in your wallet. Nothing was sent, and nothing was charged.')).toHaveCount(0)
	await expect(panel(page).getByText(/No USDC moved/)).toHaveCount(0)
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

// A wallet that takes the approval's request and answers with no hash may still have broadcast it.
test('an approval the wallet answered with no hash may still be mined and says so', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture(), { unhashedSendsAfter: 0 })

	await approveButton(page).click()
	await expect(panel(page).getByText(/The transaction is the USDC approval of this renewal, so an allowance for the quoted amount may now be standing/)).toBeVisible()
	await expect(panel(page).getByText(/Check your wallet for it before trying again/)).toBeVisible()
	await expect(panel(page).getByText(/is now standing for your next renewal/)).toHaveCount(0)
	await expect(panel(page).getByText(/No USDC moved/)).toHaveCount(0)

	// One request reached the wallet and it reported no hash, so the page has no hash to follow and none to list.
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	await expect(panel(page).getByRole('link', { name: /on Etherscan/ })).toHaveCount(0)
	expect(failures).toEqual([])
})

test('a three-year .gwei renewal sends one Multicall3 transaction with three ordered renew calls', async ({ page }) => {
	const failures = watchForErrors(page)
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)

	await expect(form.getByText(/Active: expires/)).toBeVisible()
	await expect(form.getByText('Fee per year: 0.05 ETH.')).toBeVisible()
	await expect(form.getByText('Your ETH balance: 1 ETH.')).toBeVisible()

	await form.locator('#renew-years').fill('3')
	await expect(form.getByText('Total: 0.15 ETH for 3 years.')).toBeVisible()
	await expect(renewButton(page)).toBeEnabled()
	await expect(form.getByText(new RegExp(`New expiry: ${isoDate(NOW + 400n * DAY + ONE_YEAR * 3n)}\\.`))).toBeVisible()

	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const batch = sent[0]
	expect(batch).toBeDefined()
	if (batch === undefined) return
	expect(field(batch, 'to')).toBe(MULTICALL3_ADDRESS)
	expect(field(batch, 'value')).toBe(`0x${(FEE_WEI * 3n).toString(16)}`)
	const data = field(batch, 'data')
	expect(data.slice(0, 10)).toBe('0x174dea71')

	const calls = decodeAggregate3Value(data)
	expect(calls.length).toBe(3)
	const renewCalldata = `0x5baa7509${TOKEN_ID}`
	for (const call of calls) {
		expect(call.target).toBe(GWEI_NAME_NFT_ADDRESS)
		expect(call.allowFailure).toBe(false)
		expect(call.valueWei).toBe(FEE_WEI)
		expect(call.callData).toBe(renewCalldata)
	}
	expect(field(batch, 'value')).toBe(`0x${(calls.reduce((total, call) => total + call.valueWei, 0n)).toString(16)}`)
	expect(failures).toEqual([])
})

test('a balance below the .gwei batch value blocks the renewal with the plan refusal and a disabled button', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture({ balanceWei: FEE_WEI * 3n - 1n }))
	const form = panel(page)
	await form.locator('#renew-years').fill('3')

	// The fee and the balance the refusal is about are still stated.
	await expect(form.getByText('Fee per year: 0.05 ETH.')).toBeVisible()
	await expect(form.getByText('Your wallet holds less ETH than this renewal costs, so it would revert. Add ETH to your account first.')).toBeVisible()
	await expect(form.getByText(/Total: /)).toHaveCount(0)
	await expect(renewButton(page)).toBeDisabled()

	await renewButton(page).click({ force: true })
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('the read status region holds the state sentence and no form control or total', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)

	// The region is scoped to the sentence the read answers with.
	const liveRegion = form.locator('[aria-live="polite"]')
	await expect(liveRegion).toHaveCount(1)
	await expect(liveRegion).toHaveText(/^Active: expires \d{4}-\d{2}-\d{2}, in \d+ days\.$/)
	await expect(liveRegion.getByRole('textbox')).toHaveCount(0)
	await expect(liveRegion.getByRole('button')).toHaveCount(0)
	await expect(liveRegion.getByText(/Total: /)).toHaveCount(0)
	await expect(liveRegion.getByRole('list')).toHaveCount(0)
})

// The state sentence above the list says a released name cannot be renewed and what changes that.
test('a .gwei name past its grace period states the release once and offers no pressable button', async ({ page }) => {
	const expiry = NOW - 200n * DAY
	await openGweiRenewal(page, gweiFixture({ expiry }))
	const form = panel(page)

	await expect(form.getByText(new RegExp(`Released: it expired ${isoDate(expiry)}`))).toBeVisible()
	await expect(form.getByText(/This app does not register \.gwei names, so the name cannot be registered here\./)).toBeVisible()
	// The block is the frame every state of this panel renders, and its own lines stay empty under the sentence that already states the release.
	await expect(form.locator('section.quote')).toHaveCount(1)
	await expect(form.getByText(/^Total: /)).toHaveCount(0)
	await expect(form.getByText(/^New expiry/)).toHaveCount(0)

	await expect(renewButton(page)).toBeDisabled()
	await renewButton(page).click({ force: true })
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('an unregistered .gwei name states the missing registration once and sends nothing', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture({ expiry: 0n }))
	const form = panel(page)

	// One sentence states the state and the action: the block repeats nothing, and no date is printed for a name whose expiry the chain answers as zero.
	await expect(form.getByText(/Not registered: there is nothing to renew\./)).toBeVisible()
	await expect(form.locator('section.quote')).toHaveCount(1)
	await expect(form.getByText(/^Total: /)).toHaveCount(0)

	await expect(renewButton(page)).toBeDisabled()
	await renewButton(page).click({ force: true })
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('a .gwei name in its grace period shows the 90-day window and prices a renewal from its expiry', async ({ page }) => {
	const expiry = NOW - 10n * DAY
	await openGweiRenewal(page, gweiFixture({ expiry }))
	const form = panel(page)

	await expect(form.getByText(new RegExp(`In its grace period: it expired ${isoDate(expiry)}`))).toBeVisible()
	// The window comes from the read layer's `gracePeriodSeconds`.
	await expect(form.getByText(new RegExp(`can be renewed until ${isoDate(expiry + 90n * DAY)}`))).toBeVisible()
	await expect(form.getByText(new RegExp(`New expiry: ${isoDate(expiry + ONE_YEAR)}\\.`))).toBeVisible()
})

// The default renewal is one year, and the item states that period with the phrase the total uses.
test('a one-year .gwei step is named in the singular', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)

	await expect(form.getByText('Total: 0.05 ETH for 1 year.')).toBeVisible()
	await expect(steps(page).getByRole('listitem').first()).toHaveText('Renew the name for 1 year.')
	await expect(form.getByText(/1 years/)).toHaveCount(0)
})

test('the owner of a .gwei name is a warning, not a gate', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)
	// The row names the owner the renewal leaves in place, in either system.
	await expect(form.getByText(`Owner: Someone else (${OWNER_CHECKSUMMED}).`, { exact: true })).toBeVisible()

	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()
	expect((await readSentTransactions(page)).length).toBe(1)
})

test('a reverted .gwei batch says the gas was consumed and names no .eth renewal', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture({ renewRevertReason: 'InsufficientFee()' }), { receiptStatus: '0x0' })
	const form = panel(page)

	await renewButton(page).click()
	await expect(form.getByText(/The renewal reverted on chain: InsufficientFee\(\)/)).toBeVisible()
	await expect(form.getByText(/its gas was consumed and no \.gwei renewal took effect/)).toBeVisible()
	// The `.eth` renewal's own tail never lands over a `.gwei` transaction.
	await expect(form.getByText(/its gas was consumed and no renewal took effect/)).toHaveCount(0)
})

// A wallet that never answers its signature prompt may still send what it was asked for.
test('an unanswered wallet prompt holds the send slot and says reloading the page is how to start again', async ({ page }) => {
	await page.clock.install()
	await openGweiRenewal(page, gweiFixture(), { holdSends: true })
	const form = panel(page)
	const inProgress = renewButton(page)

	await renewButton(page).click()
	await expect(inProgress).toBeDisabled()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	// While the page is waiting on that send the wait is drawn twice in one render.
	await expect(inProgress.locator('.spinner')).toHaveCount(1)
	await expect(page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true }).locator('.spinner')).toHaveCount(1)

	await page.clock.runFor(16_000)

	await expect(form.getByText(/has not answered the confirmation prompt/)).toBeVisible()
	await expect(form.getByText(/whether it sent a transaction is unknown/)).toBeVisible()
	await expect(form.getByText(/whether it sent a transaction is unknown and nothing else can start/)).toBeVisible()
	await expect(form.getByText(/Check your wallet for that transaction\. Reload this page to start again\./)).toBeVisible()
	// The line is an alert because it interrupts, and it is not flagged busy.
	const unansweredLine = form.getByRole('alert').filter({ hasText: 'has not answered the confirmation prompt' })
	await expect(unansweredLine).toBeVisible()
	expect(await unansweredLine.getAttribute('aria-busy')).toBeNull()

	// A hold the page has stopped waiting on draws no mark anywhere.
	await expect(inProgress).toBeDisabled()
	await expect(inProgress).toHaveText('Renew')
	await expect(page.locator('.spinner')).toHaveCount(0)
	await inProgress.click({ force: true })
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await releaseSends(page)
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()
	expect((await readSentTransactions(page)).length).toBe(1)
})

// From that moment the page must not keep saying the wallet has not answered.
test('a wallet that answers after the prompt timed out says it answered late', async ({ page }) => {
	await page.clock.install()
	await openGweiRenewal(page, gweiFixture(), { holdSends: true, holdReceipts: true })
	const form = panel(page)

	await renewButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await page.clock.runFor(16_000)
	await expect(form.getByText(/has not answered the confirmation prompt/)).toBeVisible()

	await releaseSends(page)
	await expect(form.getByText(/Your wallet answered the confirmation prompt after this page had stopped waiting for it/)).toBeVisible()
	await expect(form.getByText(/The transaction carrying this renewal already went to your wallet/)).toBeVisible()
	// The late answer moved the flow on to a receipt wait the page is still running.
	const answeredLateLine = form.getByRole('alert').filter({ hasText: 'answered the confirmation prompt after this page had stopped waiting' })
	await expect(answeredLateLine).toHaveAttribute('aria-busy', 'true')
	// The flow is still waiting for that transaction's receipt.
	await expect(form.getByText('The read cannot start while a send from this page is in progress.')).toBeVisible()
	await expect(form.getByText(`The read cannot start ${SEND_SLOT_HELD_CLAUSE}.`)).toHaveCount(0)
	// The wait this render states names the send alone, so what this case forbids is the unanswered sentence.
	await expect(form.getByText(/has not answered the confirmation prompt, so whether it sent a transaction is unknown/)).toHaveCount(0)
	// The flow is waiting for that receipt, so the page is still progressing on it and the frozen box's control draws the wait.
	const frozenRead = page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })
	await expect(frozenRead).toBeDisabled()
	await expect(frozenRead.locator('.spinner')).toHaveCount(1)
	await expect(form.getByText(/may still be mined/)).toHaveCount(0)

	const inProgress = renewButton(page)
	await expect(inProgress).toBeDisabled()
	await inProgress.click({ force: true })
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
})

// The same unanswered prompt with the wallet moving under it.
test('a wallet move while the prompt is unanswered never claims a transaction may be mined', async ({ page }) => {
	await page.clock.install()
	await openGweiRenewal(page, gweiFixture(), { holdSends: true })
	const form = panel(page)

	await renewButton(page).click()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
	await page.clock.runFor(16_000)
	await expect(form.getByText(/has not answered the confirmation prompt/)).toBeVisible()

	await emitWalletEvent(page, 'accountsChanged', ['0x1111111111111111111111111111111111111111'])

	await expect(form.getByText(/so whether it will still send that transaction is unknown\. Reload this page to start again/)).toBeVisible()
	await expect(form.getByText(/may still be mined/)).toHaveCount(0)
	// The move cleared the read, so no step can be pressed until a read answers the new account.
	await expect(steps(page).getByRole('listitem')).toHaveCount(1)
	await expect(renewButton(page)).toBeDisabled()
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)
})

test('a .gwei fee read is the contract answer, not a hardcoded tier', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture({ feeWei: 10_000_000_000_000_000n }))
	const form = panel(page)
	await expect(form.getByText('Fee per year: 0.01 ETH.')).toBeVisible()
	await form.locator('#renew-years').fill('2')
	await expect(form.getByText('Total: 0.02 ETH for 2 years.')).toBeVisible()
})

// A name whose fee was read from the script must not be confused with a cached price.
test('the form never quotes a .gwei fee the contract did not give', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture({ feeWei: 7n }))
	const form = panel(page)
	await expect(form.getByText('Fee per year: <0.000001 ETH.')).toBeVisible()
})

// The panel keeps no re-read of its own, so the page's one `Read` button is what reads the name again.
test('the top Read button re-reads the name and keeps the period in the form', async ({ page }) => {
	await openGweiRenewal(page, gweiFixture())
	const form = panel(page)
	await form.locator('#renew-years').fill('2')

	const moved = gweiFixture({ expiry: NOW + 800n * DAY })
	await scriptWallet(page, {
		blockNumber: '0x1900000',
		blockTimestamp: `0x${moved.blockTimestampSeconds.toString(16)}`,
		balanceWei: `0x${moved.balanceWei.toString(16)}`,
		calls: gweiRpcScript(moved),
	})
	await reRead(page)
	await expect(form.getByText(new RegExp(`Active: expires ${isoDate(NOW + 800n * DAY)}`))).toBeVisible()
	await expect(steps(page).getByRole('listitem').first()).toHaveText('Renew the name for 2 years.')
})

// The one form answers whichever system the typed name belongs to.
test('the one form reads a .eth name in USDC and then a .gwei name in ETH', async ({ page }) => {
	await installMockWallet(page, {
		...ethWalletScript(ethFixture()),
		balanceWei: `0x${BALANCE_WEI.toString(16)}`,
		calls: [...renewalRpcScript(ethFixture()), ...gweiRpcScript(gweiFixture())],
	})
	await page.goto('/')
	await connect(page)
	const form = panel(page)

	await readName(page, `${LABEL}.eth`)
	await expect(form.getByText('Total: 1 USDC for 1 year.')).toBeVisible()
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)

	await readName(page, `${GWEI_LABEL}.gwei`)
	await expect(form.getByText('Fee per year: 0.05 ETH.')).toBeVisible()
	await expect(form.getByText('Total: 0.05 ETH for 1 year.')).toBeVisible()
	await expect(form.getByText(/USDC/)).toHaveCount(0)
	await expect(steps(page).getByRole('listitem')).toHaveCount(1)

	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.map((entry) => String(entry.transaction['to']))).toEqual([MULTICALL3_ADDRESS])
})

// The figures on screen are the name the read loaded, and the entry above the tabs does not move that read.
test('a name typed into the entry after a read disables both steps of the name already read', async ({ page }) => {
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS }))
	const form = panel(page)

	await expect(renewButton(page)).toBeEnabled()

	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill('bob.eth')
	await expect(form.getByText('The name in the name box has not been read, so there is no renewal for it. Press Read above the tabs.').first()).toBeVisible()
	await expect(steps(page).getByRole('listitem')).toHaveCount(2)
	await expect(approveButton(page)).toBeDisabled()
	await expect(renewButton(page)).toBeDisabled()
	await renewButton(page).click({ force: true })
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])

	// The empty entry a read leaves behind is the normal path: clearing it makes the step the panel already read pressable again.
	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill('')
	await expect(form.getByText('The name in the name box has not been read, so there is no renewal for it. Press Read above the tabs.')).toHaveCount(0)
	await expect(renewButton(page)).toBeEnabled()
})

// The check is advisory, so a registry that cannot answer leaves the renewal exactly as it was before ENSv2 was read at all.
test('a migration status read that reverts changes nothing about the renewal', async ({ page }) => {
	const failures = watchForErrors(page)
	await openEthRenewal(page, ethFixture({ allowanceUnits: QUOTE_UNITS, ensV2Status: 'revert' }))

	await expect(panel(page).getByText(/Total: 1 USDC for 1 year/)).toBeVisible()
	// The block's refusal slot is on the page in every priced state, so a priced renewal states nothing in it rather than stating no element at all.
	await expect(panel(page).getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0)
	await renewButton(page).click()
	await expect(page.getByText('Renewal confirmed.')).toBeVisible()
	expect((await readSentTransactions(page)).length).toBe(1)
	expect(failures).toEqual([])
})
