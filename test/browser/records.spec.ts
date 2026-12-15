import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { RECORDS_REREAD_LABEL } from '../../src/app/state.js'
import { namehash } from '../../src/ens/names.js'
import { curatedRecordFields } from '../../src/ens/records.js'
import { formatAddress } from '../../src/ui/address.js'
import { NAME_ENTRY_SUBMIT_LABEL } from '../../src/ui/name-entry.js'
import { TX_NOTHING_SENT } from '../../src/ui/tx-status.js'
import { DEFAULT_OWNER, emitWalletEvent, etherscanLink, ethRenewal, everyTabsCalls, FIXTURE_ACCOUNT as ACCOUNT, FIXTURE_URL_TEXT, NAME_ENTRY_LABEL, NAME_WRAPPER_ADDRESS, primaryName, RESOLVER_ADDRESS, installMockWallet, openTab, readRequestLog, readSentTransactions, recordsRpcScript, releaseCalls, releaseSends, requestsFor, scriptWallet, settledRequestLog, submitName, watchForErrors } from './harness.js'
import type { MockSentTransaction, RecordsFixture, ScriptedRejection } from './harness.js'

const OWNER_CHECKSUMMED = formatAddress(DEFAULT_OWNER)
const ZERO = '0x0000000000000000000000000000000000000000'
const PARENT_RESOLVER = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const VITALIK_NAME = 'vitalik.eth'
const VITALIK_NODE = '0xee6c4522aab0003e8d14cd40a6af439055fd2577951148c14b6cea9a53475835'
const SUB_NODE = '0x02db957db5283c30c2859ec435b7e24e687166eddf333b9615ed3b91bd063359'
const SAVE = 'Save changed records'
// The account a wallet move announces, and the name that account reads: any account but the connected one is another wallet as far as every read is concerned, and the rows the panel shows are the name's it read.
const NEW_ACCOUNT = '0x1111111111111111111111111111111111111111'
const SECOND_NAME = 'bob.eth'
const SECOND_URL = 'https://bob.example'
// The rows the panel lists before its read has answered: every curated field, the coins the name holds no value for included, because the set of rows is decided by the curated list and never by the answer.
const CURATED_ROWS = curatedRecordFields().length
const UNCHANGED = 'Nothing has changed, so there is no transaction to send.'
const OTHER_NAME_SAVE_REFUSAL = "The name in the name box has not been read for vitalik.eth's records, and this save writes them. Press Read above the tabs."

function hexWord(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function utf8Hex(value: string): string {
	return Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function padded(hex: string): string {
	return hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
}

// `setText(bytes32,string,string)`: the node, then the two dynamic offsets, then both strings.
function encodeSetText(node: string, key: string, value: string): string {
	const keyHex = utf8Hex(key)
	const valueHex = utf8Hex(value)
	const valueOffset = 0x60 + 32 + padded(keyHex).length / 2
	return `0x10f13a8c${node.slice(2)}${hexWord(0x60n)}${hexWord(BigInt(valueOffset))}${hexWord(BigInt(keyHex.length / 2))}${padded(keyHex)}${hexWord(BigInt(valueHex.length / 2))}${padded(valueHex)}`
}

function encodeSetAddr(node: string, address: string): string {
	return `0xd5fa2b00${node.slice(2)}${address.slice(2).toLowerCase().padStart(64, '0')}`
}

function fixture(overrides: Partial<RecordsFixture> = {}): RecordsFixture {
	return {
		node: VITALIK_NODE,
		resolver: RESOLVER_ADDRESS,
		ethAddress: DEFAULT_OWNER,
		texts: { url: FIXTURE_URL_TEXT },
		canWrite: true,
		...overrides,
	}
}

function field(sent: MockSentTransaction, name: string): string {
	const value = sent.transaction[name]
	return typeof value === 'string' ? value : ''
}

// The connect also starts the account's own reverse lookup, so the wait for the wallet's log to stop growing puts that round behind the case before it submits the name it asserts on.
async function connect(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await settledRequestLog(page)
}

// The one submit is what reads the name for every tab, so a case opens the tab it asserts on once the name is in: nothing about the records read depends on which tab is on screen while it runs.
async function openRecords(page: Page, records: RecordsFixture, name = 'vitalik.eth', options: { readonly receiptStatus?: string; readonly holdSends?: boolean; readonly holdCalls?: boolean; readonly rejections?: readonly ScriptedRejection[] } = {}): Promise<Locator> {
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		holdSends: options.holdSends === true,
		holdCalls: options.holdCalls === true,
		blockNumber: '0x1900000',
		blockTimestamp: '0x6b0a5b47',
		receiptStatus: options.receiptStatus ?? '0x1',
		...(options.rejections === undefined ? {} : { rejections: options.rejections }),
		calls: recordsRpcScript(records),
	})
	await page.goto('/')
	await connect(page)
	await submitName(page, name)
	return openTab(page, 'Records')
}

test('an unchanged form sends no transaction at all', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await openRecords(page, fixture())

	await expect(panel.getByText(`On chain: ${OWNER_CHECKSUMMED}`)).toBeVisible()
	// The stored address carries the face and the wrap rule every other account on the page carries, because the row prints it through the one helper that prints an account.
	await expect(panel.locator('.renew__hint span.panel__address')).toHaveText(OWNER_CHECKSUMMED)
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText(UNCHANGED)).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
	expect(failures).toEqual([])
})

// The read-pending state is the form with every value outstanding: the region above it holds no line of its own, in this state or the loaded one, the three groups and their curated rows are on the panel with a mark in each row's stored-value line, and the controls that would write wait for the answer.
// A read the panel is not running states nothing there either, and a round that failed is the one state of this read that does: its fault is a sentence rather than a value, so it takes the region that no landing ever fills.
// The landing changes no element and no box: the values fill the boxes and the lines that are already there, and a row whose landed line has nothing to add keeps that line's height rather than losing it.
test('the records read pending state is the form with a mark in every value slot', async ({ page }) => {
	const panel = await openRecords(page, fixture(), 'vitalik.eth', { holdCalls: true })
	const region = panel.locator('p.status[aria-live="polite"]')
	await expect(region).toHaveText('')
	await expect(region.getByRole('img', { name: 'Loading' })).toHaveCount(0)
	// Every mark the panel holds while its read runs is a row's own, so the count is the rows' and the region contributes none.
	await expect(panel.getByRole('img', { name: 'Loading' })).toHaveCount(CURATED_ROWS)

	await expect(panel.getByRole('heading', { name: 'Addresses' })).toBeVisible()
	await expect(panel.getByRole('heading', { name: 'Text records' })).toBeVisible()
	await expect(panel.getByRole('heading', { name: 'Content hash' })).toBeVisible()
	await expect(panel.locator('.records__row')).toHaveCount(CURATED_ROWS)
	await expect(panel.locator('.records__adder')).toHaveCount(2)
	// The Ethereum row's mark stands inside the address's own span, which is the element the account lands in.
	await expect(panel.locator('#record-address-60-current span.panel__address .spinner')).toHaveCount(1)
	await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue('')
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	await expect(panel.getByRole('button', { name: 'Add text record' })).toBeDisabled()

	await releaseCalls(page)
	await expect(panel.getByRole('img', { name: 'Loading' })).toHaveCount(0)
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
	// The value landed in the box that was already on the panel, and every control it fills became usable.
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue(FIXTURE_URL_TEXT)
	await expect(panel.getByLabel('url', { exact: true })).toBeEnabled()
	await expect(panel.getByRole('button', { name: SAVE })).toBeEnabled()
	await expect(panel.locator('.records__row')).toHaveCount(CURATED_ROWS)
})

// The editor asks ENSv2 about an `.eth` name before it reads a single record, so a name that registry holds is refused with the one sentence the page words and no row of it is filled: without that read the resolver would answer for a name ENSv1 no longer describes.
// The refusal is the read's answer, so it is stated in the region the panel mounted before the round and the form stands under it with every box shut and nothing written.
test('a name ENSv2 holds is refused before a record is read and the form stays shut', async ({ page }) => {
	const panel = await openRecords(page, fixture({ ensV2Status: 2n }))

	await expect(panel.locator('p.status')).toHaveText('You cannot renew or change vitalik.eth: it has moved to ENSv2 and is managed there. This app only reads and writes ENSv1 and .gwei names.')
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toHaveCount(0)
	await expect(panel.locator('.records__group')).toHaveCount(3)
	await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

test('one changed field writes a lone setter to the node resolver', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(write, 'value')).toBe('0x0')
	expect(field(write, 'data')).toBe(encodeSetText(VITALIK_NODE, 'url', 'https://example.org'))
})

// The rows on screen are the loaded name's, and the shared entry above the tabs does not move that read: the editable rows state no loaded name of their own, and a draft naming another name disables the save with the reason beside it.
test('a name draft that names another name disables the save and says what it would write', async ({ page }) => {
	const panel = await openRecords(page, fixture())
	await expect(panel.getByText('vitalik.eth')).toHaveCount(0)

	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill('other.eth')
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	await expect(panel.getByText(OTHER_NAME_SAVE_REFUSAL)).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
})

// One record is one transaction, so two changed rows are two prompts and two transactions, in the order the rows are rendered.
test('two changed fields become one transaction each, in the order the rows are diffed', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Ethereum address').fill('0x1111111111111111111111111111111111111111')
	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('All 2 records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(2)
	const [addressWrite, textWrite] = sent
	expect(addressWrite === undefined || textWrite === undefined).toBe(false)
	if (addressWrite === undefined || textWrite === undefined) return
	expect(field(addressWrite, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(addressWrite, 'value')).toBe('0x0')
	expect(field(addressWrite, 'data')).toBe(encodeSetAddr(VITALIK_NODE, '0x1111111111111111111111111111111111111111'))
	expect(field(textWrite, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(textWrite, 'data')).toBe(encodeSetText(VITALIK_NODE, 'url', 'https://example.org'))
	for (const transaction of sent) await expect(etherscanLink(panel, transaction.hash)).toBeVisible()
})

test('a wallet without permission is explained and sends nothing', async ({ page }) => {
	const panel = await openRecords(page, fixture({ canWrite: false }))

	await expect(panel.getByText(/vitalik.eth is owned by/)).toBeVisible()
	await expect(panel.getByText('Unknown resolver configured.')).toHaveCount(0)
	// The banner names the holder twice, once as the fact and once as the account to reconnect, and no resolver address, because the dry run answers whether this account may write and never names the resolver.
	await expect(panel.locator('.banner span.panel__address')).toHaveCount(2)
	// The remedy is the account that holds the name, named by its whole checksummed address as visible text: a truncated form behind a `title` is neither readable nor copyable on a touch screen, and this sentence is what the reader takes to their wallet.
	const refusedHolder = panel.locator('.banner span.panel__address').first()
	await expect(refusedHolder).toHaveText(OWNER_CHECKSUMMED)
	await expect(refusedHolder).not.toHaveAttribute('title')
	// The form is the panel the refusal lands in: the values the read answered are in the boxes that would edit them, and every control the write would use is disabled rather than removed.
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue(FIXTURE_URL_TEXT)
	await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	await expect(panel.getByRole('button', { name: 'Add text record' })).toBeDisabled()
	// The rows are the curated ones the form lists: every coin and every text key, the coins the answer carried no value for included, each holding an empty box rather than leaving the panel.
	const onChain = panel.locator('.records__group')
	await expect(onChain.getByText('Ethereum address')).toHaveCount(1)
	await expect(onChain.getByText('Bitcoin address')).toHaveCount(1)
	await expect(onChain.getByText('Litecoin address')).toHaveCount(1)
	await expect(panel.locator('#record-address-0-current')).toHaveText('')
	await expect(panel.locator('.records__row')).toHaveCount(CURATED_ROWS)
	expect(await readSentTransactions(page)).toEqual([])
})

// The `.eth` refusal is a dry run, which answers whether this account may write and never names another account: the holder the ownership read recorded is the account the sentence can name, and it is the one the reader connects.
test('a refused account is told which account to connect', async ({ page }) => {
	const panel = await openRecords(page, fixture({ canWrite: false }))

	// The holder is printed as its whole checksummed address: the remedy is to connect that account, and a fragment behind a tooltip is not an address to connect on a touch screen.
	const holder = panel.locator('.banner span.panel__address').last()
	await expect(holder).toHaveText(OWNER_CHECKSUMMED)
	await expect(holder).not.toHaveAttribute('title')
	await expect(panel.getByText(`vitalik.eth is owned by ${OWNER_CHECKSUMMED}. Reconnect with ${OWNER_CHECKSUMMED} to change these records.`)).toBeVisible()
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// A name whose ownership read determined no holder leaves the refusal with no account to name, and it states that gap rather than naming the wrapper or the resolver as though it held the name. That branch asks for no account either, because the one it could name is the one the sentence says this app cannot identify.
test('a refused account of a name with no recorded holder is told the owner cannot be determined', async ({ page }) => {
	const panel = await openRecords(page, fixture({ canWrite: false, registryOwner: ZERO }))

	await expect(panel.getByText('vitalik.eth is not owned by your account. This app cannot tell which account holds vitalik.eth.')).toBeVisible()
	await expect(panel.locator('.banner span.panel__address')).toHaveCount(0)
})

// A name with no resolver is a dead end on this page: this app does not set a resolver, the refusal says so in its last clause, and the rows it could not read stay visible with no control beside them.
test('a name with no resolver is refused with the fact and offered no control', async ({ page }) => {
	const panel = await openRecords(page, fixture({ resolver: ZERO, ethAddress: undefined, texts: {} }))

	await expect(panel.getByRole('status')).toHaveText('vitalik.eth has no resolver, so it has nowhere to keep records and you cannot change them here. This app does not set a resolver.')
	await expect(panel.getByRole('heading', { name: 'Addresses' })).toBeVisible()
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// A resolver this app cannot drive answers its record getters with bytes the read cannot decode, so the panel names the unknown resolver in the region its read answers in: the failure is the resolver's, not a row's, and the form under it keeps every box shut rather than leaving the page.
test('a resolver this app cannot drive states the unknown sentence in its region and leaves the form shut', async ({ page }) => {
	const panel = await openRecords(page, fixture({ undriveableResolver: true }))

	await expect(panel.locator('p.status')).toHaveText('Unknown resolver configured.')
	// The sentence names no resolver address, so no span of the panel prints one and the banner slot states nothing beside it.
	await expect(panel.locator('span.panel__address').filter({ hasText: /\S/ })).toHaveCount(0)
	await expect(panel.locator('p.banner.panel__slot')).toHaveText('')
	await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	await expect(panel.getByRole('button', { name: RECORDS_REREAD_LABEL })).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
})

// The parent's resolver is the fact the reader decides on, so it is printed whole in a span of its own between the brackets that name it, and the sentence ends on the fact that this app does not set a resolver.
test('a subname resolved through a parent resolver is explained rather than failed', async ({ page }) => {
	const panel = await openRecords(page, fixture({ node: SUB_NODE, resolver: ZERO, ethAddress: undefined, texts: {}, ancestorResolver: { node: VITALIK_NODE, resolver: PARENT_RESOLVER } }), 'sub.vitalik.eth')

	const banner = panel.getByRole('status')
	await expect(banner).toHaveText(`sub.vitalik.eth has no resolver of its own, so you cannot change its records here. Its parent vitalik.eth has one (${formatAddress(PARENT_RESOLVER)}). This app does not set a resolver.`)
	await expect(banner.locator('span.panel__address')).toHaveText(formatAddress(PARENT_RESOLVER))
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

test('a subname with its own resolver is editable, through its own node', async ({ page }) => {
	const panel = await openRecords(page, fixture({ node: SUB_NODE, ethAddress: undefined, texts: { url: 'https://sub.example' } }), 'sub.vitalik.eth')

	await panel.getByLabel('url', { exact: true }).fill('https://sub.example/new')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(write, 'data')).toBe(encodeSetText(SUB_NODE, 'url', 'https://sub.example/new'))
})

// A wrapped name's registry answer is the `NameWrapper` contract rather than an account, so the ownership read goes on to ask the wrapper for the node's holder — the account a refusal names — and a record write still goes to the resolver the registry points at, because the wrapper's setters are not record writes.
test('a wrapped name writes to its resolver after the wrapper names the holder', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await openRecords(page, fixture({ registryOwner: NAME_WRAPPER_ADDRESS, wrappedOwner: DEFAULT_OWNER }))

	await panel.getByLabel('url', { exact: true }).fill('https://wrapped.example')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(write, 'data')).toBe(encodeSetText(VITALIK_NODE, 'url', 'https://wrapped.example'))

	// Both halves of the ownership read are made, and neither is a write target: `Registry.owner` names the wrapper and the wrapper's `ownerOf` names the holder behind it.
	// The log is the whole page's, because one submit starts all three tabs' reads: the Renew and Reverse reads fail on the first answer this fixture does not script.
	const log = await readRequestLog(page)
	const selectors = log.filter((request) => request.method === 'eth_call').map((request) => {
		const transaction = request.params[0]
		const data = typeof transaction === 'object' && transaction !== null ? Reflect.get(transaction, 'data') : undefined
		return typeof data === 'string' ? data.slice(0, 10) : ''
	})
	expect(selectors).toContain('0x02571be3')
	expect(selectors).toContain('0x6352211e')
	expect(failures).toEqual([])
})

test('an invalid address is rejected in the panel before anything is sent', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Ethereum address').fill('not-an-address')
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText(/Ethereum address record: Type an Ethereum address as 0x followed by 40 hex characters/)).toBeVisible()
	await expect(panel.getByLabel('Ethereum address')).toHaveAttribute('aria-invalid', 'true')
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('a coin address typed as wrong-length hex is refused beside its row', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	// The name holds no Bitcoin address, so the row that is refused is one the user added by number.
	await panel.getByLabel('Add a coin by SLIP-44 type').fill('0')
	await panel.getByRole('button', { name: 'Add coin record' }).click()
	// Hex bytes are the stored form, so the canonicaliser accepts them; four bytes is no hash and no segwit program, and the refusal names the row rather than reaching the resolver.
	await panel.getByLabel('Bitcoin address').fill('0xdeadbeef')
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText(/Type a 20-byte hash or a segwit program\. This value is 4 bytes/)).toBeVisible()
	await expect(panel.getByLabel('Bitcoin address')).toHaveAttribute('aria-invalid', 'true')
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
	expect(await readSentTransactions(page)).toEqual([])
})

test('a reverted write is readable and the panel re-reads the records', async ({ page }) => {
	const panel = await openRecords(page, fixture({ writeRevertReason: 'Unauthorised()' }), 'vitalik.eth', { receiptStatus: '0x0' })

	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText(/The write to the url text record reverted on chain: Unauthorised\(\)/)).toBeVisible()
	await expect(panel.getByText(/no further record of this save was left to send/)).toBeVisible()
	// The re-read replaced the stored value with the chain's answer, and the draft the user typed is still there because nothing was written: a failed save does not discard the text it was about.
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue('https://example.org')
})

test('a second save cannot start while one is pending, so the pending line is marked busy', async ({ page }) => {
	const panel = await openRecords(page, fixture(), 'vitalik.eth', { holdSends: true })

	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()
	const pendingLine = panel.locator('p[aria-live="polite"][aria-busy="true"]')
	await expect(pendingLine).toHaveCount(1)
	await expect(pendingLine).toHaveText('Saving the url text record, the last record in the queue…')

	const pending = panel.getByRole('button', { name: 'Saving the records…' })
	await expect(pending).toBeDisabled()
	// The mark is decoration beside the button's own label, so it is read by its class rather than by a role it does not carry.
	await expect(pending.locator('.spinner')).toHaveCount(1)
	// The rows are signed from the values the queue was planned from, so they stop taking edits while it runs.
	await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await pending.click({ force: true })
	expect((await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	await releaseSends(page)
	await expect(panel.getByText('Records saved.')).toBeVisible()
	await expect(panel.getByRole('button', { name: SAVE }).locator('.spinner')).toHaveCount(0)
	expect((await readSentTransactions(page)).length).toBe(1)
})

// A save queue is planned from the name the rows belong to, so the one box the row refusals are derived from is frozen for the whole of it: everything that would move the save's subject waits, and no refusal about the entry appears beside a queue that is already writing.
test('the name entry is frozen while a save is pending, so the outcome belongs to the name in flight', async ({ page }) => {
	const panel = await openRecords(page, fixture(), 'vitalik.eth', { holdSends: true })

	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByRole('button', { name: 'Saving the records…' })).toBeDisabled()
	await expect.poll(async () => (await requestsFor(page, 'eth_sendTransaction')).length).toBe(1)

	// The box, the one submit that reads it and the two adders each wait for the send to settle, and the box keeps the name the queue was planned from.
	// The frozen submit draws the wait before the label it keeps, so it is still the control called `Read`.
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await expect(entry).toBeDisabled()
	await expect(entry).toHaveValue('vitalik.eth')
	const read = page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true })
	await expect(read).toBeDisabled()
	await expect(read).toHaveText(NAME_ENTRY_SUBMIT_LABEL)
	await expect(read.locator('.spinner')).toHaveCount(1)
	await expect(panel.getByRole('button', { name: 'Add text record' })).toBeDisabled()
	await expect(panel.getByRole('button', { name: 'Add coin record' })).toBeDisabled()

	// The rows stay the ones in flight, with no refusal about the entry standing beside the queue that is running.
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
	await expect(panel.getByText(OTHER_NAME_SAVE_REFUSAL)).toHaveCount(0)

	await releaseSends(page)
	await expect(panel.getByText('Records saved.')).toBeVisible()
	await expect(entry).toBeEnabled()
	await expect(entry).toHaveValue('vitalik.eth')
	await expect(read).toBeEnabled()
	await expect(read.locator('.spinner')).toHaveCount(0)

	// The one transaction the frozen box sent writes the name it froze with: the setter names vitalik.eth's own node, so a save planned from another name would carry another one.
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(write, 'data')).toBe(encodeSetText(VITALIK_NODE, 'url', 'https://example.org'))
})

test('a cancel in the wallet leaves the drafts in place and sends nothing further', async ({ page }) => {
	const failures = watchForErrors(page)
	await page.setViewportSize({ width: 1600, height: 900 })
	const panel = await openRecords(page, fixture(), 'vitalik.eth', {
		rejections: [{ method: 'eth_sendTransaction', code: 4001, message: 'User rejected the request.' }],
	})

	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()

	// The cancellation is drawn as the warning it is rather than as a line of prose: the sentence keeps its words, the mark before it adds nothing the page says, and the frame takes the panel's whole width.
	const warning = panel.locator('.notice--warning')
	await expect(warning).toBeVisible()
	await expect(warning.locator('.notice__mark')).toHaveCount(1)
	await expect(warning).toContainText(TX_NOTHING_SENT)
	// The warning claims the panel's width rather than a share of it, so the figure it is held to is the panel's content box, read at the wide window this case opened on and at the narrow one the page is driven at.
	for (const viewport of [{ width: 1600, height: 900 }, { width: 360, height: 640 }]) {
		await page.setViewportSize(viewport)
		const widths = await panel.evaluate((element) => {
			const style = getComputedStyle(element)
			const frame = element.getBoundingClientRect()
			const box = element.querySelector('.notice--warning')
			const horizontalInsets = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight) + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.borderRightWidth)
			return {
				content: frame.width - horizontalInsets,
				warning: box === null ? 0 : box.getBoundingClientRect().width,
			}
		})
		expect(Math.round(widths.warning), `the warning spans the panel's content box at ${viewport.width}px`).toBe(Math.round(widths.content))
	}

	await expect(panel.getByLabel('url', { exact: true })).toHaveValue('https://example.org')
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

test('a failed read is retried from the panel without retyping the name', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: '0x6b0a5b47',
		rejections: [{ method: 'eth_call', code: -32000, message: 'the node is unreachable' }],
	})
	await page.goto('/')
	await connect(page)
	await submitName(page, VITALIK_NAME)
	const panel = await openTab(page, 'Records')
	// The provider's own wording stays out of the panel: the sentence says what did not come back and what to do, and the re-read control beside it is the way back.
	await expect(panel.getByText(/The read did not come back from your wallet/)).toBeVisible()

	// The re-read control stays in the panel with the failure beside it, and it reads the name the slice still holds: the way back from a failed read is one click, not retyping what the entry already knows.
	await scriptWallet(page, { rejections: [], calls: recordsRpcScript(fixture()) })
	await panel.getByRole('button', { name: RECORDS_REREAD_LABEL }).click()
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue(FIXTURE_URL_TEXT)
	expect(failures).toEqual([])
})

// Both systems are editable, so the one name the page refuses is a name in neither: the refusal says what the entry accepts rather than what it does not, it sits under the box that holds the name, and nothing is read for it.
test('a name outside the two systems is refused where it is typed and nothing is read', async ({ page }) => {
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: '0x6b0a5b47',
		calls: recordsRpcScript(fixture()),
	})
	await page.goto('/')
	await connect(page)
	const connectCalls = (await settledRequestLog(page)).length
	await submitName(page, 'example.com')

	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await expect(entry).toHaveAttribute('aria-invalid', 'true')
	await expect(entry).toHaveAccessibleDescription('This page reads .gwei and .eth names, so example.com cannot be read here.')
	// The strip carries an alert region of its own, empty until another tab's flow has something to report, so the entry's refusal is pinned by its own id.
	await expect(page.locator('#name-entry-error')).toHaveText('This page reads .gwei and .eth names, so example.com cannot be read here.')

	// The refusal is the entry's, so the name it was typed for starts no read: no name was submitted, so the tab area it would have mounted is not on the page at all, and the connect's own reads are the whole log.
	await expect(page.getByRole('tabpanel')).toHaveCount(0)
	await expect(page.getByRole('tablist')).toHaveCount(0)
	expect((await readRequestLog(page)).length, 'a refused name starts no read beyond the connect').toBe(connectCalls)
	expect(await readSentTransactions(page)).toEqual([])
})

test('a resolver that moved after the read stops the write before anything is sent', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await openRecords(page, fixture())
	await panel.getByLabel('url', { exact: true }).fill('https://example.org')

	// The name's resolver moves under the panel, so the rows on screen belong to a resolver this write would no longer reach.
	await scriptWallet(page, { calls: recordsRpcScript(fixture({ resolver: PARENT_RESOLVER })) })
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText(/The resolver this name reports changed since these values were read/)).toBeVisible()
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

test('a typed value survives adding a custom field, which re-reads the records', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Ethereum address').fill('0x1111111111111111111111111111111111111111')
	await panel.getByLabel('Add a text record').fill('com.discord')
	await panel.getByRole('button', { name: 'Add text record' }).click()

	// Adding the field asks the chain again, which replaces every stored value; the typed draft is still in its row, so the next save is planned from what the user meant rather than from what the chain said.
	await expect(panel.getByLabel('com.discord', { exact: true })).toBeVisible()
	await expect(panel.getByLabel('Ethereum address')).toHaveValue('0x1111111111111111111111111111111111111111')
	expect(failures).toEqual([])
})

test('re-reading the records keeps the drafts and takes the chain values again', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('url', { exact: true }).fill('https://typed.example')
	await panel.getByRole('button', { name: RECORDS_REREAD_LABEL }).click()

	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue('https://typed.example')
})

// A wallet move clears the name the page was reading and empties the box with it, so the account that arrives reads its own name from the entry again: the panel that opens is that name's, and none of the rows the previous account was looking at are on it.
// Without this the flow the move starts would be covered only by the store's own unit cases, and a view that kept the previous answer while the new round ran would pass them.
test('a wallet move clears the read and the next read shows the new name rows', async ({ page }) => {
	const failures = watchForErrors(page)
	const before = fixture()
	const after = fixture({ node: namehash(SECOND_NAME), ethAddress: NEW_ACCOUNT, texts: { url: SECOND_URL } })
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: '0x6b0a5b47',
		calls: everyTabsCalls(ethRenewal(), before, primaryName()),
	})
	await page.goto('/')
	await connect(page)
	await submitName(page, VITALIK_NAME)
	const panel = await openTab(page, 'Records')
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()

	// The move takes the panel off the page, because the name it was read for belongs to the account that has gone.
	await emitWalletEvent(page, 'accountsChanged', [NEW_ACCOUNT])
	await expect(page.getByRole('tabpanel')).toHaveCount(0)
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toHaveValue('')

	// The account that arrived reads its own name from the entry, and the rows that land are that name's.
	await scriptWallet(page, {
		accounts: [NEW_ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: '0x6b0a5b47',
		calls: everyTabsCalls(ethRenewal(), after, primaryName()),
	})
	await submitName(page, SECOND_NAME)
	const reread = await openTab(page, 'Records')
	await expect(reread.locator('#record-address-60-current')).toHaveText(`On chain: ${formatAddress(NEW_ACCOUNT)}`)
	await expect(reread.getByText(`On chain: ${SECOND_URL}`)).toBeVisible()
	await expect(reread.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toHaveCount(0)
	await expect(reread.locator('.records__group')).toHaveCount(3)
	expect(failures).toEqual([])
})

test('a resolver read that fails before sending reports the failure instead of doing nothing', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await openRecords(page, fixture())
	await panel.getByLabel('url', { exact: true }).fill('https://example.org')

	// The node stops answering reads after the panel has its snapshot, so the resolver the write is checked against cannot be read at all.
	// The save has to say what stopped it: a failure on the panel's error channel is not a field error, and it is still the only thing that tells the user nothing was sent.
	await scriptWallet(page, { rejections: [{ method: 'eth_call', code: -32000, message: 'the node dropped the connection' }] })
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText(/The read did not come back from your wallet, so nothing was shown/)).toBeVisible()
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
	expect(await readSentTransactions(page)).toEqual([])
	expect(failures).toEqual([])
})

test('an adder error is described by the input it is about', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	const textKey = panel.getByLabel('Add a text record')
	await panel.getByRole('button', { name: 'Add text record' }).click()
	await expect(textKey).toHaveAttribute('aria-invalid', 'true')
	await expect(textKey).toHaveAccessibleDescription('Type a text record key, such as com.discord.')

	const coinType = panel.getByLabel('Add a coin by SLIP-44 type')
	await coinType.fill('abc')
	await panel.getByRole('button', { name: 'Add coin record' }).click()
	await expect(coinType).toHaveAttribute('aria-invalid', 'true')
	await expect(coinType).toHaveAccessibleDescription(/Type the coin type as a whole number/)
	expect(await readSentTransactions(page)).toEqual([])
})

test('the read status region is empty and holds no form controls', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	// A live region containing the rows, the adders, and the save button would announce every control on each edit, so the live region stays empty and wraps no control; the editable fields are the statement that the account may write.
	const liveRegion = panel.locator('p.status[aria-live="polite"]')
	await expect(liveRegion).toHaveCount(1)
	await expect(liveRegion).toHaveText('')
	await expect(liveRegion.getByRole('textbox')).toHaveCount(0)
	await expect(liveRegion.getByRole('button')).toHaveCount(0)
	await expect(liveRegion.getByRole('checkbox')).toHaveCount(0)
})

// The record editor states the same `unsupported` answer in the region its read answers in, so a wrong chain does not read as a field error here either, and the form under the sentence stays the form it was.
test('a wrong-chain read failure is stated in the record read region too', async ({ page }) => {
	const panel = await openRecords(page, fixture())
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()

	await page.evaluate(() => {
		window.__mockWallet.setChainId('0xaa36a7')
	})
	await panel.getByRole('button', { name: RECORDS_REREAD_LABEL }).click()

	await expect(panel.locator('p.status')).toContainText('Your wallet is on chain 11155111')
	await expect(panel.getByRole('alert').filter({ hasText: 'Your wallet is on chain' })).toHaveCount(0)
	await expect(panel.locator('p.banner.panel__slot')).toHaveText('')
})
