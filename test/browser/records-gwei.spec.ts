import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { curatedRecordFields } from '../../src/ens/records.js'
import { DEFAULT_OWNER, etherscanLink, FIXTURE_ACCOUNT as ACCOUNT, FIXTURE_URL_TEXT, GWEI_NAME_NFT_ADDRESS, installMockWallet, openTab, RESOLVER_ADDRESS, readRequestLog, readSentTransactions, gweiRecordsRpcScript, submitName, watchForErrors } from './harness.js'
import type { GweiRecordsFixture, MockRequest, MockSentTransaction } from './harness.js'

// A `.gwei` name's records live in the contract that holds the name, so every read and write here is keyed by the token id and answered by `NameNFT` alone: the scripted wallet has no registry and no resolver answer at all, which is what makes a stray lookup fail this file rather than pass it.

const OWNER_CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const GWEI_NAME = 'ens.gwei'
// uint256(namehash('ens.gwei')), derived in test/unit/names.test.ts from the EIP-137 construction.
const TOKEN_ID = BigInt('0x3d79608187e540a4d69cc8e2fe0f28e6c68bcc26870d3984f53abe30188a5dba')
const DAY = 86_400n
const NOW = 1_795_840_839n
const SAVE = 'Save changed records'
// The rows the panel lists before its read has answered, which are every curated field the `.gwei` form can edit: the five coins, every text key and the content hash, the coins the token holds no value for included.
const CURATED_ROWS = curatedRecordFields().length
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
// A published IPFS CID as a reader copies it out of another client, the ENSIP-7 bytes the token stores for it, and the text form those bytes name.
const BARE_CID = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const IPFS_BYTES = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
const IPFS_DISPLAY = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const NOT_OWNER = /ens\.gwei is owned by/
// A refusal whose `ownerOf` answer is the zero address names no account and stops on that fact, because the account it could ask the reader to connect is the one it says the app cannot identify.
const NO_HOLDER = /^ens\.gwei is not owned by your account\. This app cannot tell which account holds ens\.gwei\.$/
const IN_GRACE = /ens\.gwei is inside its grace period, so you cannot change its records here/
const PAST_GRACE = /ens\.gwei is past its grace period, so you cannot renew it or change its records here\. This app does not register \.gwei names, so the name cannot be registered here\./
const NOT_REGISTERED = /ens\.gwei is not registered, so you cannot change its records here\. This app does not register \.gwei names, so the name cannot be registered here\./
// The getters `NameNFT` answers: the expiry, the holder, and the three record surfaces. Every one of them is a `uint256`-keyed call, so no `.eth` read can produce one.
const GWEI_GETTERS = ['0x17c95709', '0x6352211e', '0x724474cd', '0x308e3386', '0xcb323d76']

function hexWord(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function utf8Hex(value: string): string {
	return Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function padded(hex: string): string {
	return hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
}

// `setText(uint256,string,string)`: the token id, then the two dynamic offsets, then both strings.
function encodeSetText(id: bigint, key: string, value: string): string {
	const keyHex = utf8Hex(key)
	const valueHex = utf8Hex(value)
	const valueOffset = 0x60 + 32 + padded(keyHex).length / 2
	return `0x3fb24782${hexWord(id)}${hexWord(0x60n)}${hexWord(BigInt(valueOffset))}${hexWord(BigInt(keyHex.length / 2))}${padded(keyHex)}${hexWord(BigInt(valueHex.length / 2))}${padded(valueHex)}`
}

function encodeSetAddr(id: bigint, address: string): string {
	return `0xeba36dbd${hexWord(id)}${address.slice(2).toLowerCase().padStart(64, '0')}`
}

// `setContenthash(uint256,bytes)`: the token id, the offset of the bytes, then their length and value.
function encodeSetContenthash(id: bigint, bytes: string): string {
	const hex = bytes.replace(/^0x/, '')
	return `0x88f97a67${hexWord(id)}${hexWord(0x40n)}${hexWord(BigInt(hex.length / 2))}${padded(hex)}`
}

function fixture(overrides: Partial<GweiRecordsFixture> = {}): GweiRecordsFixture {
	return {
		tokenId: TOKEN_ID,
		expiry: NOW + 400n * DAY,
		owner: ACCOUNT,
		ethAddress: DEFAULT_OWNER,
		texts: { url: FIXTURE_URL_TEXT },
		...overrides,
	}
}

function field(sent: MockSentTransaction, name: string): string {
	const value = sent.transaction[name]
	return typeof value === 'string' ? value : ''
}

function selectorOf(request: MockRequest): string {
	const transaction = request.params[0]
	if (typeof transaction !== 'object' || transaction === null) return ''
	const data: unknown = Reflect.get(transaction, 'data')
	return typeof data === 'string' ? data.slice(0, 10) : ''
}

function targetOf(request: MockRequest): string {
	const transaction = request.params[0]
	if (typeof transaction !== 'object' || transaction === null) return ''
	const to: unknown = Reflect.get(transaction, 'to')
	return typeof to === 'string' ? to.toLowerCase() : ''
}

async function openRecords(page: Page, records: GweiRecordsFixture, options: { readonly receiptStatus?: string } = {}): Promise<Locator> {
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: `0x${NOW.toString(16)}`,
		receiptStatus: options.receiptStatus ?? '0x1',
		calls: gweiRecordsRpcScript(records),
	})
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, GWEI_NAME)
	return openTab(page, 'Records')
}

test('a .gwei name is read from the contract that holds it, with no resolver anywhere', async ({ page }) => {
	const failures = watchForErrors(page)
	const panel = await openRecords(page, fixture())

	await expect(panel.getByText(`On chain: ${OWNER_CHECKSUMMED}`)).toBeVisible()
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
	// The editable rows are the statement that the account may write, so the status region itself holds no permission sentence.
	await expect(panel.locator('p.status[aria-live="polite"]')).toHaveText('')
	// One submit starts all three tabs' reads, so the log belongs to the page: every read of this name, the Renew tab's status read included, is a `uint256`-keyed call to the contract that holds it, and no resolver answered one of them.
	const reads = (await readRequestLog(page)).filter((request) => request.method === 'eth_call')
	const recordReads = reads.filter((request) => GWEI_GETTERS.includes(selectorOf(request)))
	expect(recordReads.length).toBeGreaterThan(0)
	expect(recordReads.every((request) => targetOf(request) === GWEI_NAME_NFT_ADDRESS)).toBe(true)
	expect(reads.filter((request) => targetOf(request) === RESOLVER_ADDRESS)).toEqual([])
	expect(failures).toEqual([])
})

// `NameNFT` answers the ETH address with the token owner when no address record is set, so an answer equal to the holder is shown as unset: the row holds an empty draft and writes nothing unless the user types a value (docs/RESEARCH.md, section 13.2).
test('an ETH address that reads back as the token owner is shown as unset and never written back', async ({ page }) => {
	const panel = await openRecords(page, fixture({ owner: ACCOUNT, ethAddress: ACCOUNT }))

	await expect(panel.getByLabel('Ethereum address')).toHaveValue('')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Nothing has changed, so there is no transaction to send.')).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])

	await panel.getByLabel('Ethereum address').fill('0x1111111111111111111111111111111111111111')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()
	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(GWEI_NAME_NFT_ADDRESS)
	expect(field(write, 'data')).toBe(encodeSetAddr(TOKEN_ID, '0x1111111111111111111111111111111111111111'))
})

test('one changed record is one transaction to the token contract', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(GWEI_NAME_NFT_ADDRESS)
	expect(field(write, 'value')).toBe('0x0')
	expect(field(write, 'data')).toBe(encodeSetText(TOKEN_ID, 'url', 'https://example.org'))
})

// The token holds the bytes, and the row shows the CID they name, so a `.gwei` content hash reads in the same form as a `.eth` one.
test('a content hash the token holds is shown as its CID in the box', async ({ page }) => {
	const panel = await openRecords(page, fixture({ contenthash: IPFS_BYTES }))

	await expect(panel.getByLabel('Content hash')).toHaveValue(IPFS_DISPLAY)
	await expect(panel.getByText(/^On chain: ipfs:\/\//)).toHaveCount(0)
})

test('a bare CID typed into a .gwei content hash row is written through the token', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Content hash').fill(BARE_CID)
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(GWEI_NAME_NFT_ADDRESS)
	expect(field(write, 'value')).toBe('0x0')
	expect(field(write, 'data')).toBe(encodeSetContenthash(TOKEN_ID, IPFS_BYTES))
})

// One record is one transaction in both systems, and the `.gwei` setters carry the token id where the resolver's carry a node.
test('two changed records become two token-id setters, in the order the rows are diffed', async ({ page }) => {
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
	expect(field(addressWrite, 'to')).toBe(GWEI_NAME_NFT_ADDRESS)
	expect(field(addressWrite, 'value')).toBe('0x0')
	expect(field(addressWrite, 'data')).toBe(encodeSetAddr(TOKEN_ID, '0x1111111111111111111111111111111111111111'))
	expect(field(textWrite, 'to')).toBe(GWEI_NAME_NFT_ADDRESS)
	expect(field(textWrite, 'data')).toBe(encodeSetText(TOKEN_ID, 'url', 'https://example.org'))
	for (const transaction of sent) await expect(etherscanLink(panel, transaction.hash)).toBeVisible()
})

test('an account that does not hold the .gwei name is refused and sends nothing', async ({ page }) => {
	const panel = await openRecords(page, fixture({ owner: DEFAULT_OWNER }))

	await expect(panel.getByText(NOT_OWNER)).toBeVisible()
	// The holder is printed as its whole checksummed address twice, once as the fact and once as the account to reconnect, because a fragment behind a tooltip is not an address to connect.
	const holder = panel.locator('.banner span.panel__address')
	await expect(holder).toHaveCount(2)
	await expect(holder.first()).toHaveText(OWNER_CHECKSUMMED)
	await expect(holder.last()).toHaveText(OWNER_CHECKSUMMED)
	await expect(holder.first()).not.toHaveAttribute('title')
	await expect(panel.getByText(`ens.gwei is owned by ${OWNER_CHECKSUMMED}. Reconnect with ${OWNER_CHECKSUMMED} to change these records.`)).toBeVisible()
	// The refusal and its remedy are the whole sentence: which contract rule granted the write is the module's fact, not a clause the reader has to get past.
	await expect(panel.getByText(/a \.gwei record write comes from the owner alone/)).toHaveCount(0)
	// The refusal fills the form's banner slot and the form stays: the values the name holds are still the reader's to see, and every control the write would use is disabled rather than gone.
	// The two rows the token answered a value for state it under the box, and the box holds the value the reader would edit.
	await expect(panel.getByText(/On chain:/)).toHaveCount(2)
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue(FIXTURE_URL_TEXT)
	await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
	await expect(panel.locator('.records__row')).toHaveCount(CURATED_ROWS)
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// An `ownerOf` answer of the zero address leaves the refusal no account to name: it states that gap rather than printing a contract address as though it held the name, and it still ends on the only remedy a `.gwei` name has.
test('an account that does not hold a .gwei name with no recorded holder is told the holder cannot be determined', async ({ page }) => {
	const panel = await openRecords(page, fixture({ owner: ZERO_ADDRESS }))

	await expect(panel.getByText(NO_HOLDER)).toBeVisible()
	await expect(panel.locator('.banner span.panel__address')).toHaveCount(0)
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// The grace window is the one state of the three with a remedy on this page, so it is the only one whose refusal names the renewal.
test('a .gwei name inside its grace period is refused as inactive and names the renewal that still works', async ({ page }) => {
	const panel = await openRecords(page, fixture({ expiry: NOW - 10n * DAY }))

	await expect(panel.getByText(IN_GRACE)).toBeVisible()
	await expect(panel.getByText('You can change its records once it is active. Renew it in the Renew tab.')).toBeVisible()
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// A released name cannot be renewed, so the grace window's sentence would be false here: the state is the whole of what the panel says.
test('a .gwei name past its grace period is refused as released and promises no renewal', async ({ page }) => {
	const panel = await openRecords(page, fixture({ expiry: NOW - 400n * DAY }))

	await expect(panel.getByText(PAST_GRACE)).toBeVisible()
	await expect(panel.getByText(/Renew it in the Renew tab/)).toHaveCount(0)
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

// A name that was never registered has no expiry at all: there is no renewal for it to be inside, so the grace sentence would be false here too.
test('a .gwei name that was never registered is refused as not registered, with no renewal promised', async ({ page }) => {
	const panel = await openRecords(page, fixture({ expiry: 0n, ethAddress: undefined, texts: {} }))

	await expect(panel.getByText(NOT_REGISTERED)).toBeVisible()
	await expect(panel.getByText(/Renew it in the Renew tab/)).toHaveCount(0)
	await expect(panel.getByRole('button', { name: SAVE })).toBeDisabled()
	expect(await readSentTransactions(page)).toEqual([])
})

test('a reverted .gwei record write is readable and the panel re-reads the records', async ({ page }) => {
	const panel = await openRecords(page, fixture({ writeRevertReason: 'Expired()' }), { receiptStatus: '0x0' })

	await panel.getByLabel('url', { exact: true }).fill('https://example.org')
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText(/The write to the url text record reverted on chain: Expired\(\)/)).toBeVisible()
	await expect(panel.getByText(/no further record of this save was left to send/)).toBeVisible()
	await expect(panel.getByText(`On chain: ${FIXTURE_URL_TEXT}`)).toBeVisible()
})
