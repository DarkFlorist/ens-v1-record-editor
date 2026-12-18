import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { namehash } from '../../src/ens/names.js'
import { FIXTURE_ACCOUNT as ACCOUNT, FIXTURE_NAME as NAME, DEFAULT_OWNER, GWEI_NAME_NFT_ADDRESS, NAME_ENTRY_LABEL, REGISTRY_ADDRESS, emitWalletEvent, ethRecords, ethRenewal, everyTabsCalls, gweiRecordsRpcScript, gweiRpcScript, installMockWallet, openTab, primaryName, primaryRpcScript, readRequestLog, releaseCalls, releaseConnect, revealTabArea, scriptWallet, settledRequestLog, submitName, watchForErrors, walletScript } from './harness.js'
import type { MockRequest, PrimaryFixture, ScriptedRpcCall, TabLabel } from './harness.js'
import { formatAddress } from '../../src/ui/address.js'

// The bar prints the whole checksummed address, so the display form is the formatter's and no case here pins a fragment of one.
const ACCOUNT_DISPLAY = formatAddress(ACCOUNT)
const OTHER_ACCOUNT = '0x1111111111111111111111111111111111111111'
const SEPOLIA_CHAIN_ID = '0xaa36a7'
const SEPOLIA_DECIMAL = '11155111'
const TAB_NAMES: readonly TabLabel[] = ['Renew', 'Reverse', 'Records']
const UNREACHABLE_SENTENCE = 'Your wallet could not be reached. Press Connect wallet to try again.'
const WRONG_NETWORK_SENTENCE = 'Wrong network: your wallet is on another chain. Switch your wallet to Ethereum mainnet to unblock this page.'
const NOT_CONNECTED_SENTENCE = 'Connect your wallet to read and sign.'
const CONNECTING_SENTENCE = 'Waiting for your wallet to connect.'
const NO_WALLET_SENTENCE = 'No wallet detected, so there is nothing to read or sign. Install a browser wallet such as MetaMask. Then reload this page.'
const WALLET_REFUSED_SENTENCE = 'Your wallet refused the request'
// The two reverse names these cases script, and the `.gwei` facts a filled `.gwei` name reads on the tabs.
const ETH_NAME = NAME
const GWEI_NAME = 'alice.gwei'
const GWEI_EXPIRY = 2_000_000_000n
const BLOCK_TIMESTAMP_SECONDS = 1_794_840_167n
const GWEI_FEE_WEI = 50_000_000_000_000_000n
const GWEI_BALANCE_WEI = 1_000_000_000_000_000_000n
const TYPED_NAME = 'bob.eth'
// The name the wallet reports once the reverse write has landed, which is what a refresh answers where the box still holds the name the reader read.
const OTHER_NAME = 'other.eth'
const PRIMARY_NAME_CONFIRMED = 'Primary name confirmed.'

// The page mounts one tab at a time, so a sentence every tab states is read in each tab in turn rather than counted across three regions.
async function expectEveryTabStates(page: Page, sentence: string, pageWideCount: number): Promise<void> {
	for (const name of TAB_NAMES) {
		const panel = await openTab(page, name)
		await expect(panel.getByText(sentence)).toBeVisible()
		await expect(page.getByText(sentence)).toHaveCount(pageWideCount)
	}
}

// A `.gwei` name the lookup resolves is stated in the bar alone.
function gweiAccountCalls(): readonly ScriptedRpcCall[] {
	return [
		...gweiRpcScript({ expiry: GWEI_EXPIRY, blockTimestampSeconds: BLOCK_TIMESTAMP_SECONDS, feeWei: GWEI_FEE_WEI, balanceWei: GWEI_BALANCE_WEI }),
		...gweiRecordsRpcScript({ tokenId: BigInt(namehash(GWEI_NAME)), expiry: GWEI_EXPIRY, ethAddress: DEFAULT_OWNER }),
		...primaryRpcScript(primaryName({ ethName: ETH_NAME, gweiName: GWEI_NAME })),
	]
}

// The block number the mock answers `eth_getBlockByNumber` with, which is the tag every read of that round is pinned by.
const FIXTURE_BLOCK_TAG = '0x1900000'

// The `to` address and the block tag of a logged `eth_call`.
function targetOf(request: MockRequest): string {
	const transaction = request.params[0]
	const to = typeof transaction === 'object' && transaction !== null ? Reflect.get(transaction, 'to') : undefined
	if (typeof to !== 'string') throw new Error('an eth_call was logged without a target address')
	return to
}

function blockTagOf(request: MockRequest): string {
	const tag = request.params[1]
	if (typeof tag !== 'string') throw new Error('an eth_call was logged without a block tag')
	return tag
}

// The page a `.gwei` write is driven on, with the primary-name answers a case chooses.
function gweiWriteCalls(primary: PrimaryFixture): readonly ScriptedRpcCall[] {
	return [
		...primaryRpcScript(primary),
		...gweiRpcScript({ expiry: GWEI_EXPIRY, blockTimestampSeconds: BLOCK_TIMESTAMP_SECONDS, feeWei: GWEI_FEE_WEI, balanceWei: GWEI_BALANCE_WEI }),
		...gweiRecordsRpcScript({ tokenId: BigInt(namehash(GWEI_NAME)), expiry: GWEI_EXPIRY }),
	]
}

// The account line is the bar's own sentence.
function accountLine(page: Page): Locator {
	return page.locator('.wallet-bar__account')
}

// The block reads the page has made, counted once the log has stopped growing.
async function settledRounds(page: Page): Promise<number> {
	const log = await settledRequestLog(page)
	return log.filter((request) => request.method === 'eth_getBlockByNumber').length
}

test('a browser with no wallet says so and offers nothing to sign', async ({ page }) => {
	const failures = watchForErrors(page)
	await page.goto('/')

	await expect(page.getByRole('region', { name: 'Wallet' }).getByText(NO_WALLET_SENTENCE)).toBeVisible()
	await expect(page.getByRole('button', { name: 'Connect wallet' })).toHaveCount(0)
	// A submitted name is what puts the tab area on the page, and with no wallet each panel is the gate that says so.
	await revealTabArea(page)
	const panel = await openTab(page, 'Renew')
	await expect(panel.getByRole('button')).toHaveCount(0)
	expect(failures).toEqual([])
})

test('connecting shows the checksummed account on Ethereum mainnet', async ({ page }) => {
	const failures = watchForErrors(page)
	// The lookup the connect starts is scripted to fail rather than left without an answer the mock would throw for.
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: '0x1', rejections: [{ method: 'eth_call', code: -32000, message: 'the provider did not answer' }] })
	await page.goto('/')

	await page.getByRole('button', { name: 'Connect wallet' }).click()

	// The account line states the account whole and the chain it is on, in one sentence.
	await expect(accountLine(page)).toHaveText(`Connected as ${ACCOUNT_DISPLAY} on Ethereum mainnet.`)
	await expect(page.getByText(ACCOUNT_DISPLAY)).toBeVisible()
	// The bar's account line names the account and the chain it is on, so the page adds no second statement of either beside it.
	await expect(page.getByText(WRONG_NETWORK_SENTENCE)).toHaveCount(0)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)

	// The connect is the first two calls, and the account's own reverse name is read once after it for the bar's line.
	const log = await settledRequestLog(page)
	expect(log.map((request) => request.method)).toEqual(['eth_requestAccounts', 'eth_chainId', 'eth_chainId', 'eth_getBlockByNumber', 'eth_call', 'eth_call'])
	expect(failures).toEqual([])
})

// The `.gwei` reverse record outranks the `.eth` one when both are properly configured.
test('the account line states the .gwei name when both reverse records are configured', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(gweiAccountCalls()))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await settledRequestLog(page)

	await expect(accountLine(page)).toHaveText(`Connected as ${GWEI_NAME} on Ethereum mainnet.`)
	await expect(page.getByText(ETH_NAME)).toHaveCount(0)
	// The lookup states the name in the bar alone: the box stays empty and no tab has read anything.
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toHaveValue('')
	await expect(page.getByRole('tablist')).toHaveCount(0)
	expect(failures).toEqual([])
})

// With no `.gwei` reverse record configured the `.eth` one is what the account shows, and the line states it in place of the address.
test('the account line states the .eth name when only the .eth reverse record is configured', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName({ ethName: ETH_NAME }))))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await settledRequestLog(page)

	await expect(accountLine(page)).toHaveText(`Connected as ${ETH_NAME} on Ethereum mainnet.`)
	await expect(page.getByText(GWEI_NAME)).toHaveCount(0)
	expect(failures).toEqual([])
})

// An account whose two reverse records are both unset is still the account the reader connected.
test('an account with neither reverse record configured is stated by its whole address', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(primaryRpcScript(primaryName())))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	// The connect is the whole log here, because a lookup that answers no name fills nothing and starts no tab read.
	const log = await settledRequestLog(page)

	await expect(accountLine(page)).toHaveText(`Connected as ${ACCOUNT_DISPLAY} on Ethereum mainnet.`)
	expect(log.map((request) => request.method)).toEqual(['eth_requestAccounts', 'eth_chainId', 'eth_chainId', 'eth_getBlockByNumber', 'eth_call', 'eth_call'])
	// The two systems' reverse records are the round's whole work and both were asked before either answered.
	const calls = log.filter((request) => request.method === 'eth_call')
	expect(calls.map((request) => targetOf(request))).toEqual([GWEI_NAME_NFT_ADDRESS, REGISTRY_ADDRESS])
	expect(new Set(calls.map((request) => blockTagOf(request)))).toEqual(new Set([FIXTURE_BLOCK_TAG]))
	expect(failures).toEqual([])
})

// A reverse record is only a name when it resolves forward to this account.
test('a reverse name that does not resolve back is not shown, and the address is', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(primaryRpcScript(primaryName({ ethName: ETH_NAME, ethForwardAddress: OTHER_ACCOUNT }))))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await settledRequestLog(page)

	await expect(accountLine(page)).toHaveText(`Connected as ${ACCOUNT_DISPLAY} on Ethereum mainnet.`)
	await expect(page.getByText(ETH_NAME)).toHaveCount(0)
	expect(failures).toEqual([])
})

// The line states the account from the moment it connects and the name only once that name has been confirmed.
test('the account line states the whole address while the lookup is still running, and the name once it lands', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, { ...walletScript(primaryRpcScript(primaryName({ ethName: ETH_NAME }))), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()

	// The lookup's own reads are held, so the account is the whole answer the bar has and the name is nowhere on the page.
	await expect(accountLine(page)).toHaveText(`Connected as ${ACCOUNT_DISPLAY} on Ethereum mainnet.`)
	await expect(page.getByText(ETH_NAME)).toHaveCount(0)

	await releaseCalls(page)
	await settledRequestLog(page)

	await expect(accountLine(page)).toHaveText(`Connected as ${ETH_NAME} on Ethereum mainnet.`)
	expect(failures).toEqual([])
})

// The connect states the account's own name in the wallet bar and writes nothing into the name box.
test('the name the lookup resolves goes in the bar and never in the box', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName({ ethName: ETH_NAME }))))
	await page.goto('/')
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await expect(entry).toHaveValue('')

	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await settledRequestLog(page)

	await expect(entry).toHaveValue('')
	await expect(accountLine(page)).toHaveText(`Connected as ${ETH_NAME} on Ethereum mainnet.`)
	// Nothing has been submitted, so no tab is on the page and no panel has read anything.
	await expect(page.getByRole('tablist')).toHaveCount(0)
	await expect(page.getByRole('tabpanel')).toHaveCount(0)
	expect(failures).toEqual([])
})

// A name the reader typed is theirs from the moment it is in the box.
test('a name typed before the wallet connects stays in the box when the account name lands', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(primaryRpcScript(primaryName({ ethName: ETH_NAME }))))
	await page.goto('/')
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await entry.fill(TYPED_NAME)

	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await settledRequestLog(page)

	await expect(entry).toHaveValue(TYPED_NAME)
	await expect(accountLine(page)).toHaveText(`Connected as ${ETH_NAME} on Ethereum mainnet.`)
	expect(failures).toEqual([])
})

// A reverse record naming a system this page does not read is a fact the bar states and nothing more.
test('a reverse name outside both systems is stated by the bar and never written into the box', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, walletScript(primaryRpcScript(primaryName({ ethName: 'alice.xyz' }))))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await settledRequestLog(page)

	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await expect(accountLine(page)).toHaveText('Connected as alice.xyz on Ethereum mainnet.')
	await expect(entry).toHaveValue('')
	await expect(page.locator('.name-entry .error')).toHaveCount(0)
	// The connect and the header's one round are the whole log: a name the page does not read starts no tab read.
	const calls = (await readRequestLog(page)).filter((request) => request.method === 'eth_call' || request.method === 'eth_getBlockByNumber')
	expect(calls.filter((request) => request.method === 'eth_getBlockByNumber')).toHaveLength(1)
	expect(calls.filter((request) => request.method === 'eth_call')).toHaveLength(5)
	expect(failures).toEqual([])
})

// The wrong-network fact is one notice in the bar plus the gate beside each tab's disabled controls.
test('a wallet on another chain is reported as wrong network with its chain id', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: SEPOLIA_CHAIN_ID })
	await page.goto('/')

	await page.getByRole('button', { name: 'Connect wallet' }).click()

	// The bar carries the condition with the chain id on it, and each tab's gate states the same condition beside its disabled controls.
	const banner = page.getByRole('region', { name: 'Wallet' }).getByText(/Wrong network/)
	await expect(banner).toBeVisible()
	await expect(banner).toContainText(`chain ${SEPOLIA_DECIMAL}`)
	await expect(banner).toContainText('only works on Ethereum mainnet (1)')
	await expect(banner).toContainText('primary name write')
	// The wrong-network bar states the account too, whole and with nothing after it but its period.
	await expect(accountLine(page)).toHaveText(`Connected as ${ACCOUNT_DISPLAY}.`)

	// A submitted name is what puts the tab area on the page, and a wallet on another chain starts no read, so each panel is the gate.
	await submitName(page, NAME)
	await expectEveryTabStates(page, WRONG_NETWORK_SENTENCE, 1)
	await expect(page.getByText(CONNECTING_SENTENCE)).toHaveCount(0)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)
})

test('switching chain in the wallet moves the app to wrong network, and back again', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: '0x1' })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText(ACCOUNT_DISPLAY)).toBeVisible()

	await emitWalletEvent(page, 'chainChanged', SEPOLIA_CHAIN_ID)
	await expect(page.getByRole('region', { name: 'Wallet' }).getByText(/Wrong network/)).toContainText(`chain ${SEPOLIA_DECIMAL}`)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)

	await emitWalletEvent(page, 'chainChanged', '0x1')
	await expect(accountLine(page)).toHaveText(`Connected as ${ACCOUNT_DISPLAY} on Ethereum mainnet.`)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)
})

test('an account change in the wallet replaces the connected account', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: '0x1' })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText(ACCOUNT_DISPLAY)).toBeVisible()

	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])
	await expect(accountLine(page)).toHaveText(`Connected as ${formatAddress(OTHER_ACCOUNT)} on Ethereum mainnet.`)
	await expect(page.getByText(ACCOUNT_DISPLAY)).toHaveCount(0)
})

test('a cancel in the wallet returns to idle with a neutral notice and no crash', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		rejections: [{ method: 'eth_requestAccounts', code: 4001, message: 'User rejected the request.' }],
	})
	await page.goto('/')

	await page.getByRole('button', { name: 'Connect wallet' }).click()

	await expect(page.getByText('Your wallet cancelled the request.')).toBeVisible()
	await expect(page.getByRole('button', { name: 'Connect wallet' })).toBeVisible()
	await expect(page.getByText(ACCOUNT_DISPLAY)).toHaveCount(0)
	expect(failures).toEqual([])
})

test('a wallet that disconnects drops the account', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: '0x1' })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText(ACCOUNT_DISPLAY)).toBeVisible()

	await emitWalletEvent(page, 'disconnect', undefined)
	await expect(page.getByRole('button', { name: 'Connect wallet' })).toBeVisible()
	await expect(page.getByText(ACCOUNT_DISPLAY)).toHaveCount(0)
})

// The no-wallet fact is one sentence on this screen: the wallet bar's notice and the gate of whichever tab is selected render it word for word.
test('a browser with no wallet reads nothing and every tab says so in the same sentence', async ({ page }) => {
	await page.goto('/')
	await submitName(page, NAME)

	await expectEveryTabStates(page, NO_WALLET_SENTENCE, 2)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)
	// There is no provider on this page at all, so a read has nothing to go through.
	expect(await page.evaluate(() => window.ethereum === undefined)).toBe(true)

	// The entry is the page's one text field, and the name it holds stays in it while the tabs say what is missing.
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toHaveValue(NAME)
})

// A wallet that failed to connect is one sentence on this screen for the same reason.
test('a wallet that could not be reached says so once per tab', async ({ page }) => {
	await installMockWallet(page, {
		accounts: [ACCOUNT],
		chainId: '0x1',
		rejections: [{ method: 'eth_requestAccounts', code: -32000, message: 'the provider did not answer' }],
	})
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()

	// The bar is the one place this failure is stated; the strip's own alert region is present and empty.
	await expect(page.locator('.wallet-bar [role="alert"]')).toContainText(WALLET_REFUSED_SENTENCE)
	// A submitted name is what puts the tab area on the page, and a wallet that never answered starts no read, so each panel is the gate.
	await submitName(page, NAME)
	await expectEveryTabStates(page, UNREACHABLE_SENTENCE, 1)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)
})

// The not-connected fact is the gate of each tab and nothing else.
test('a wallet that is not connected reads nothing and each gate states it in the same sentence', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: '0x1' })
	await page.goto('/')
	await submitName(page, NAME)

	await expectEveryTabStates(page, NOT_CONNECTED_SENTENCE, 1)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)
	expect(await readRequestLog(page)).toEqual([])
})

// A connection in progress is stated by the bar's own line and by the gate each tab renders in place of its body, and by nothing else on the page.
test('a connection in progress is announced by the bar and by every tab gate', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: '0x1', holdConnect: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()

	await expect(page.getByRole('button', { name: 'Connecting…' })).toBeDisabled()
	await expect(page.getByText('Approve the connection in your wallet.')).toBeVisible()
	// A submitted name is what puts the tab area on the page, and a connection still waiting starts no read, so each panel is the gate.
	await submitName(page, NAME)
	await expectEveryTabStates(page, CONNECTING_SENTENCE, 1)
	await expect(page.locator('main.app > p.status')).toHaveCount(0)

	await releaseConnect(page)
	await expect(page.getByText(ACCOUNT_DISPLAY)).toBeVisible()
	await expect(page.getByText(CONNECTING_SENTENCE)).toHaveCount(0)
})

test('a wallet on another chain reads nothing, and no chain call is made', async ({ page }) => {
	await installMockWallet(page, { accounts: [ACCOUNT], chainId: SEPOLIA_CHAIN_ID })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByRole('region', { name: 'Wallet' }).getByText(/Wrong network/)).toBeVisible()

	// The entry takes the name and the gate is what answers it: a tab on another chain has no control to read with, so nothing is read for it.
	await submitName(page, NAME)
	const panel = await openTab(page, 'Renew')
	await expect(panel.getByText(WRONG_NETWORK_SENTENCE)).toBeVisible()
	await expect(panel.getByRole('button')).toHaveCount(0)

	const reads = (await readRequestLog(page)).filter((request) => request.method === 'eth_call' || request.method === 'eth_getBlockByNumber')
	expect(reads).toEqual([])
})

// A confirmed primary-name write settles into two reads of its own.
test('a confirmed primary-name write refreshes the line and leaves the name box and the tabs alone', async ({ page }) => {
	const failures = watchForErrors(page)
	// The connect answers no name of its own, so the line starts on the whole address and the refresh after the write is what moves it to one.
	await installMockWallet(page, walletScript(gweiWriteCalls(primaryName({ gweiTarget: { name: GWEI_NAME, expiry: GWEI_EXPIRY } }))))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(accountLine(page)).toHaveText(`Connected as ${ACCOUNT_DISPLAY} on Ethereum mainnet.`)

	await submitName(page, GWEI_NAME)
	const reverse = await openTab(page, 'Reverse')
	const step = reverse.getByRole('listitem').nth(1).getByRole('button')
	await expect(step).toBeEnabled()
	const roundsBefore = await settledRounds(page)

	// The write sets the account's own `.gwei` reverse record.
	await scriptWallet(page, { calls: gweiWriteCalls(primaryName({ ethName: OTHER_NAME, gweiTarget: { name: GWEI_NAME, expiry: GWEI_EXPIRY } })) })
	await step.click()
	await expect(reverse.getByText(PRIMARY_NAME_CONFIRMED)).toBeVisible()

	await expect(accountLine(page)).toHaveText(`Connected as ${OTHER_NAME} on Ethereum mainnet.`)
	// A refresh only moves the line: the box keeps the name the reader read.
	await expect(page.getByLabel(NAME_ENTRY_LABEL, { exact: true })).toHaveValue(GWEI_NAME)
	expect((await settledRounds(page)) - roundsBefore).toBe(3)
	await expect(page.locator('.name-entry .error')).toHaveCount(0)
	expect(failures).toEqual([])
})

// The lookup a connect starts is held open across a wallet move.
test('a lookup still running when the wallet moves never lands the departed account name', async ({ page }) => {
	const failures = watchForErrors(page)
	await installMockWallet(page, { ...walletScript(primaryRpcScript(primaryName({ ethName: ETH_NAME }))), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	const entry = page.getByLabel(NAME_ENTRY_LABEL, { exact: true })
	await expect(entry).toHaveValue('')

	// The move lands while the first account's round is still waiting on its first read.
	await emitWalletEvent(page, 'accountsChanged', [OTHER_ACCOUNT])
	await releaseCalls(page)
	await settledRequestLog(page)

	await expect(accountLine(page)).toHaveText(`Connected as ${formatAddress(OTHER_ACCOUNT)} on Ethereum mainnet.`)
	await expect(page.getByText(ETH_NAME)).toHaveCount(0)
	await expect(entry).toHaveValue('')
	expect(failures).toEqual([])
})
