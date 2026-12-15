import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { RECORDS_REREAD_LABEL } from '../../src/app/state.js'
import { DUPLICATE_RECORD_ROW_TEXT } from '../../src/ens/records.js'
import { DEFAULT_OWNER, FIXTURE_ACCOUNT as ACCOUNT, RESOLVER_ADDRESS, installMockWallet, openTab, readSentTransactions, recordsRpcScript, requestsFor, submitName } from './harness.js'
import type { MockSentTransaction, RecordsFixture } from './harness.js'

// The assertions decode the recorded calldata, so an address written through the wrong overload fails here.

const VITALIK_NODE = '0xee6c4522aab0003e8d14cd40a6af439055fd2577951148c14b6cea9a53475835'
const SAVE = 'Save changed records'
const SOL_ADDRESS = '1'.repeat(32)
const SOL_BYTES = `0x${'00'.repeat(32)}`
// A published Bitcoin P2PKH address and the 20-byte hash a resolver stores for it: the two forms of one record.
const BITCOIN_ADDRESS = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'
const BITCOIN_BYTES = '0x77bff20c60e522dfaa3350c39b030a5d004e839a'
// The bytes ENSIP-7 stores for the CIDv0 below, upgraded to a dag-pb CIDv1 under the two-byte ipfs namespace.
const IPFS_CID_V0 = 'ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const BARE_CID = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const IPFS_BYTES = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
// The text form those bytes name, which is what the row's box shows: the upgraded CIDv1 rather than the bytes or the CIDv0 that names the same content.
const IPFS_DISPLAY = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
// A second file CID and the ENSIP-7 bytes it names, so a case can tell a change of content apart from the same content typed in another form.
const OTHER_CID = 'ipfs://bafybeia5eyombgegdwmvfzwisveadaaok2vdjkv5rklfdmcljysjrjc4km'
const OTHER_CID_BYTES = '0xe301017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'

function hexWord(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function padded(hex: string): string {
	return hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
}

// `setAddr(bytes32,uint256,bytes)`: the node, the coin type, then the address bytes.
function encodeSetAddrCoin(node: string, coinType: bigint, bytes: string): string {
	const hex = bytes.replace(/^0x/, '')
	return `0x8b95dd71${node.slice(2)}${hexWord(coinType)}${hexWord(0x60n)}${hexWord(BigInt(hex.length / 2))}${padded(hex)}`
}

function encodeSetContenthash(node: string, bytes: string): string {
	const hex = bytes.replace(/^0x/, '')
	return `0x304e6ade${node.slice(2)}${hexWord(0x40n)}${hexWord(BigInt(hex.length / 2))}${padded(hex)}`
}

function fixture(overrides: Partial<RecordsFixture> = {}): RecordsFixture {
	return {
		node: VITALIK_NODE,
		resolver: RESOLVER_ADDRESS,
		ethAddress: DEFAULT_OWNER,
		texts: {},
		canWrite: true,
		...overrides,
	}
}

function field(sent: MockSentTransaction, name: string): string {
	const value = sent.transaction[name]
	return typeof value === 'string' ? value : ''
}

async function openRecords(page: Page, records: RecordsFixture): Promise<Locator> {
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: '0x6b0a5b47',
		calls: recordsRpcScript(records),
	})
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, 'vitalik.eth')
	return openTab(page, 'Records')
}

// Every curated coin is a row from the first paint, and the Ethereum row is the one every name has a box for: a coin the read answered nothing for keeps its row holding nothing rather than arriving with the answer.
test('every curated coin row is listed, and a coin the read answered nothing for holds nothing', async ({ page }) => {
	const panel = await openRecords(page, fixture({ coinAnswers: { '501': SOL_BYTES } }))

	await expect(panel.getByLabel('Ethereum address')).toHaveCount(1)
	await expect(panel.getByLabel('Solana address')).toHaveCount(1)
	await expect(panel.getByLabel('Bitcoin address')).toHaveCount(1)
	await expect(panel.getByLabel('Litecoin address')).toHaveCount(1)
	await expect(panel.getByLabel('Dogecoin address')).toHaveCount(1)
	// The coin the read answered nothing for holds an empty box and states no sentence, and the one it answered holds the value it gave.
	await expect(panel.getByLabel('Bitcoin address')).toHaveValue('')
	await expect(panel.locator('#record-address-0-current')).toHaveText('')
	await expect(panel.getByLabel('Solana address')).toHaveValue(SOL_ADDRESS)
})

test('a curated coin number is refused while a coin the table does not know is added by number', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await expect(panel.getByLabel('Bitcoin address')).toHaveCount(1)
	await panel.getByLabel('Add a coin by SLIP-44 type').fill('0')
	await panel.getByRole('button', { name: 'Add coin record' }).click()

	// The row the reader asked for is already on the panel, so the adder refuses a second one for the same record.
	await expect(panel.getByText(DUPLICATE_RECORD_ROW_TEXT)).toBeVisible()
	await expect(panel.getByLabel('Bitcoin address')).toHaveCount(1)
	await expect(panel.getByLabel('Bitcoin address')).toHaveValue('')

	await panel.getByLabel('Add a coin by SLIP-44 type').fill('1234')
	await panel.getByRole('button', { name: 'Add coin record' }).click()
	await expect(panel.getByLabel('Coin type 1234 address')).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
})

// The row is what the user asked for, so the re-read that replaces every stored value keeps it and the value typed into it.
test('a coin row keeps the value typed into it across a re-read of the same name', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Bitcoin address').fill(BITCOIN_ADDRESS)
	await panel.getByRole('button', { name: RECORDS_REREAD_LABEL }).click()

	await expect(panel.getByLabel('Bitcoin address')).toHaveValue(BITCOIN_ADDRESS)
})

test('a Solana address is written through the coin overload, not the ETH one', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Solana address').fill(SOL_ADDRESS)
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(write, 'data')).toBe(encodeSetAddrCoin(VITALIK_NODE, 501n, `0x${'00'.repeat(32)}`))
})

test('a Bitcoin address typed into the editor reads back as that same address text', async ({ page }) => {
	const panel = await openRecords(page, fixture({ coinAnswers: { '0': BITCOIN_BYTES } }))
	const row = panel.getByLabel('Bitcoin address')

	await expect(row).toHaveValue(BITCOIN_ADDRESS)
	await expect(panel.getByText(`On chain: ${BITCOIN_ADDRESS}`)).toBeVisible()

	await row.fill(BITCOIN_ADDRESS)
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Nothing has changed, so there is no transaction to send.')).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
})

// The row was listed because the name holds a Bitcoin address, and emptying it is the clear: the row stays under the cursor and the empty bytes are what reaches the resolver.
test('emptying a coin row the name holds a value for writes the clear', async ({ page }) => {
	const panel = await openRecords(page, fixture({ coinAnswers: { '0': BITCOIN_BYTES } }))

	await panel.getByLabel('Bitcoin address').fill('')
	await expect(panel.getByLabel('Bitcoin address')).toHaveCount(1)
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'data')).toBe(encodeSetAddrCoin(VITALIK_NODE, 0n, '0x'))
})

test('a coin type the table does not know is written as raw bytes under that type', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Add a coin by SLIP-44 type').fill('1234')
	await panel.getByRole('button', { name: 'Add coin record' }).click()
	const row = panel.getByLabel('Coin type 1234 address')
	await expect(row).toBeVisible()
	await row.fill('0xdeadbeef')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'data')).toBe(encodeSetAddrCoin(VITALIK_NODE, 1234n, '0xdeadbeef'))
})

test('an ipfs URI is normalised to the bytes a resolver stores', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Content hash').fill(IPFS_CID_V0)
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'data')).toBe(encodeSetContenthash(VITALIK_NODE, IPFS_BYTES))
})

// The box holds the CID the stored bytes name, so a reader recognises the value without decoding it, and the hint below it would be that same text twice.
test('a stored content hash is shown as its CID in the box and not repeated beneath it', async ({ page }) => {
	const panel = await openRecords(page, fixture({ contenthash: IPFS_BYTES }))

	await expect(panel.getByLabel('Content hash')).toHaveValue(IPFS_DISPLAY)
	await expect(panel.getByText(/^On chain: ipfs:\/\//)).toHaveCount(0)
})

test('the same content hash typed as a CIDv0 is not a change', async ({ page }) => {
	const panel = await openRecords(page, fixture({ contenthash: IPFS_BYTES }))

	await panel.getByLabel('Content hash').fill(IPFS_CID_V0)
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText('Nothing has changed, so there is no transaction to send.')).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
})

// A different CID names different content, so the row registers the typed value as a change and the save writes the bytes that CID names rather than the ones the box showed.
test('a different CID in the content hash row is a change and is written as its own bytes', async ({ page }) => {
	const panel = await openRecords(page, fixture({ contenthash: IPFS_BYTES }))

	await panel.getByLabel('Content hash').fill(OTHER_CID)
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'data')).toBe(encodeSetContenthash(VITALIK_NODE, OTHER_CID_BYTES))
})

// A bare CID is what a reader copies out of another client, so the box takes it without a scheme and the stored value is still the ENSIP-7 bytes.
test('a bare CID typed into the content hash row is written as the bytes it names', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Content hash').fill(BARE_CID)
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'to')).toBe(RESOLVER_ADDRESS)
	expect(field(write, 'data')).toBe(encodeSetContenthash(VITALIK_NODE, IPFS_BYTES))
})

test('clearing a content hash writes empty bytes', async ({ page }) => {
	const panel = await openRecords(page, fixture({ contenthash: IPFS_BYTES }))

	await panel.getByLabel('Content hash').fill('')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'data')).toBe(encodeSetContenthash(VITALIK_NODE, ''))
})

test('a malformed content hash is rejected with a readable message and no request', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Content hash').fill('ipfs://nope')
	await panel.getByRole('button', { name: SAVE }).click()

	await expect(panel.getByText('Content hash record: That is not a CID. Type a CID such as bafy…, or a URI carrying one.')).toBeVisible()
	expect(await readSentTransactions(page)).toEqual([])
	expect(await requestsFor(page, 'eth_sendTransaction')).toEqual([])
})

test('a coin type that is not a number is refused before any read', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Add a coin by SLIP-44 type').fill('abc')
	await panel.getByRole('button', { name: 'Add coin record' }).click()

	await expect(panel.getByText('Type the coin type as a whole number, such as 60 for ETH.')).toBeVisible()
	await expect(panel.getByLabel('Coin type abc address')).toHaveCount(0)
	expect(await readSentTransactions(page)).toEqual([])
})

test('a custom text key becomes an editable row of its own', async ({ page }) => {
	const panel = await openRecords(page, fixture())

	await panel.getByLabel('Add a text record').fill('com.discord')
	await panel.getByRole('button', { name: 'Add text record' }).click()
	const row = panel.getByLabel('com.discord', { exact: true })
	await expect(row).toBeVisible()
	await row.fill('alice#0001')
	await panel.getByRole('button', { name: SAVE }).click()
	await expect(panel.getByText('Records saved.')).toBeVisible()

	const sent = await readSentTransactions(page)
	expect(sent.length).toBe(1)
	const write = sent[0]
	expect(write).toBeDefined()
	if (write === undefined) return
	expect(field(write, 'data').slice(0, 10)).toBe('0x10f13a8c')
	expect(field(write, 'data')).toContain(Buffer.from('com.discord', 'utf8').toString('hex'))
})
