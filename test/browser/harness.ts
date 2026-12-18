import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { labelByteLength, namehash } from '../../src/ens/names.js'
import { NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL } from '../../src/ui/name-entry.js'
import { TABS } from '../../src/ui/tabs.js'
import type { TabSpec } from '../../src/ui/tabs.js'
import type { TabLabel } from '../../src/ui/tx-status.js'

// The scripted wallet every browser test drives, installed before the page's own scripts.

export type ScriptedRejection = {
	readonly method: string
	readonly code: number
	readonly message: string
}

export type MockWalletScript = {
	readonly accounts?: readonly string[]
	readonly chainId?: string
	readonly calls?: readonly ScriptedRpcCall[]
	readonly rejections?: readonly ScriptedRejection[]
	readonly receiptStatus?: string
	// Answers each receipt by send order, which a flow of two transactions with different fates needs.
	readonly receiptStatuses?: readonly string[]
	// Holds every `eth_sendTransaction` until the test releases it, which is how a test observes the pending state instead of racing it.
	readonly holdSends?: boolean
	// Holds `eth_requestAccounts` until the test releases it, which is how a test observes the connection the page is waiting on instead of racing it.
	readonly holdConnect?: boolean
	// Holds every `eth_call` until the test releases it, which is how a test observes a read that is still in flight instead of racing it.
	readonly holdCalls?: boolean
	// Holds every `eth_getTransactionReceipt` and answers null once released.
	readonly holdReceipts?: boolean
	// Rejects every send after the first N with a wallet cancellation, which is how a test produces a mined first step followed by a cancelled second one.
	readonly cancelSendsAfter?: number
	// Answers every send after the first N with no transaction hash.
	readonly unhashedSendsAfter?: number
	readonly blockNumber?: string
	readonly blockTimestamp?: string
	readonly balanceWei?: string
}

export type MockRequest = {
	readonly method: string
	readonly params: readonly unknown[]
}

export type MockSentTransaction = {
	readonly hash: string
	readonly transaction: Readonly<Record<string, unknown>>
}

// `block` matches the second `eth_call` argument, so a dry run at `latest` and a replay at a mined block can answer differently.
export type ScriptedRpcCall = {
	readonly match: 'selector' | 'data'
	readonly value: string
	readonly result?: string
	readonly revert?: { readonly code: number; readonly data: string }
	readonly block?: string
}

// The mainnet addresses a spec asserts against, so the spec and the scripts it drives share one value.
export const USDC_ADDRESS = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
export const ETH_RENEWER_ADDRESS = '0x56c447f308f463a01121c41e72b0e7e7557fcb68'
export const RESOLVER_ADDRESS = '0xf29100983e058b709f3d539b0c765937b804ac15'
export const GWEI_NAME_NFT_ADDRESS = '0x9d51d507bc7264d4fe8ad1cf7fe191933a0a81d6'
export const MULTICALL3_ADDRESS = '0xca11bde05977b3631167028862be2a173976ca11'
export const NAME_WRAPPER_ADDRESS = '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401'
export const REGISTRY_ADDRESS = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e'
export const REVERSE_REGISTRAR_ADDRESS = '0xa58e81fe9b61b5c3fe2afd33cf304c454abfc7cb'

// The page-side script repeats the literal, because a function injected into the page cannot close over this module.
export const RECEIPT_BLOCK = '0x1'

// The R name a spec says out loud, taken from the strip's own labels.
export type { TabLabel }

// A tab and its panel are read from the one spec that describes both.
function specOf(name: TabLabel): TabSpec {
	const spec = TABS.find((candidate) => candidate.label === name)
	if (spec === undefined) throw new Error(`the strip has no tab labelled ${name}`)
	return spec
}

// The entry's label and its submit text are the page's fixed copy, taken from the view that renders them rather than written out again.
export { NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL }

export function tab(page: Page, name: TabLabel): Locator {
	return page.getByRole('tab', { name: new RegExp(`^${specOf(name).label}\\b`) })
}

export function tabPanel(page: Page, name: TabLabel): Locator {
	return page.getByRole('tabpanel', { name: specOf(name).sublabel, exact: true })
}

// One panel is in the DOM at a time, so a spec selects the tab it reads before reading it.
export async function openTab(page: Page, name: TabLabel): Promise<Locator> {
	await tab(page, name).click()
	return tabPanel(page, name)
}

// The page's one external link, selected by the name a reader hears rather than by its text.
export function etherscanLink(scope: Locator, hash: string): Locator {
	return scope.getByRole('link', { name: `View the transaction hash (${hash}) on Etherscan, opens in a new tab` })
}

// The name is matched exactly, because the entry's label is a prefix of the page's other `Read`-shaped control name.
export async function submitName(page: Page, name: string): Promise<void> {
	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill(name)
	await page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true }).click()
}

// The tab area is on the page only once a name has been submitted.
export async function revealTabArea(page: Page): Promise<void> {
	await submitName(page, FIXTURE_NAME)
}

// The page's own errors reach a case through the same two channels.
export function watchForErrors(page: Page): string[] {
	const failures: string[] = []
	page.on('console', (message) => {
		if (message.type() === 'error') failures.push(`console: ${message.text()}`)
	})
	page.on('pageerror', (error) => {
		failures.push(`pageerror: ${error.message}`)
	})
	return failures
}

const SELECTORS = {
	nameExpires: '0xd6e4fa86',
	gracePeriod: '0xc1a287e2',
	isRenewable: '0x130d6f00',
	remainingGracePeriod: '0x802295ef',
	registryResolver: '0x0178b8bf',
	registryOwner: '0x02571be3',
	// ENSv2's `.eth` registry status read: the one ENSv2 call this app makes, so no fixture for another contract answers it.
	ensV2Status: '0x5c622a0e',
	ownerOf: '0x6352211e',
	renewPrice: '0xddf0effc',
	usdcBalanceOf: '0x70a08231',
	usdcAllowance: '0xdd62ed3e',
	usdcApprove: '0x095ea7b3',
	renew: '0x2d06649b',
	gweiExpiresAt: '0x17c95709',
	gweiFee: '0xfcee45f4',
	gweiRenew: '0x5baa7509',
	aggregate3Value: '0x174dea71',
	resolverAddr: '0x3b3b57de',
	resolverAddrCoin: '0xf1cb7e06',
	resolverText: '0x59d1d43c',
	resolverContenthash: '0xbc1c58d1',
	resolverSetText: '0x10f13a8c',
	resolverSetAddr: '0xd5fa2b00',
	resolverSetAddrCoin: '0x8b95dd71',
	resolverSetContenthash: '0x304e6ade',
	// The `.gwei` record surface: every one of these is a `uint256`-keyed signature.
	gweiAddrCoin: '0x724474cd',
	gweiText: '0x308e3386',
	gweiContenthash: '0xcb323d76',
	gweiSetAddr: '0xeba36dbd',
	gweiSetAddrForCoin: '0xa435a046',
	gweiSetText: '0x3fb24782',
	gweiSetContenthash: '0x88f97a67',
	// The reverse surface of both systems: the resolver's `name(bytes32)`, `NameNFT`'s reverse getters, and the two setters.
	reverseResolverName: '0x691f3431',
	gweiReverseResolve: '0x9af8b7aa',
	gweiGetFullName: '0x465411c1',
	gweiSetPrimaryName: '0xa4f69657',
	reverseRegistrarSetName: '0xc47f0027',
} as const

const GRACE_PERIOD_SECONDS = 7_776_001n

// The account every fixture names as a holder unless the case is about another one.
export const DEFAULT_OWNER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'

// The account the shared fixtures connect, the name their reads answer for.
export const FIXTURE_ACCOUNT = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
export const FIXTURE_NAME = 'alice.eth'
export const NO_WALLET_SENTENCE = 'No wallet detected, so there is nothing to read or sign. Install a browser wallet such as MetaMask. Then reload this page.'

export const FIXTURE_BLOCK_TIMESTAMP_SECONDS = 1_794_840_167n
const FIXTURE_QUOTE_UNITS = 1_000_000n
const FIXTURE_BALANCE_UNITS = 20_000_000n
export const FIXTURE_URL_TEXT = 'https://example.com'
const SECONDS_PER_DAY = 86_400n

export type EthRenewalFixture = {
	readonly expiry: bigint
	readonly blockTimestampSeconds: bigint
	readonly quoteUnits: bigint
	readonly balanceUnits: bigint
	readonly allowanceUnits: bigint
	readonly owner?: string
	// The holder a wrapped name's wrapper reports: when `owner` is the wrapper.
	readonly wrappedOwner?: string
	readonly resolver?: string
	readonly isRenewable?: boolean
	readonly remainingGracePeriodSeconds?: bigint
	// When set, the replay of the renewal at the mined block reverts with this reason.
	readonly renewRevertReason?: string
	// The renewal's own dry run, refused before anything is signed.
	readonly renewDryRunRevertReason?: string
	// The same for the approval, which is the first transaction of a plan whose allowance is short.
	readonly approveRevertReason?: string
	// The status ENSv2's `.eth` registry answers for the name's labelhash.
	readonly ensV2Status?: bigint | 'revert'
}

// The renewal every spec scripts first: a name owned by another account, a quote of one USDC, and a balance that covers it with no allowance standing.
export function ethRenewal(overrides: Partial<EthRenewalFixture> = {}): EthRenewalFixture {
	return {
		expiry: FIXTURE_BLOCK_TIMESTAMP_SECONDS + 400n * SECONDS_PER_DAY,
		blockTimestampSeconds: FIXTURE_BLOCK_TIMESTAMP_SECONDS,
		quoteUnits: FIXTURE_QUOTE_UNITS,
		balanceUnits: FIXTURE_BALANCE_UNITS,
		allowanceUnits: 0n,
		owner: DEFAULT_OWNER,
		resolver: RESOLVER_ADDRESS,
		...overrides,
	}
}

// The record editor's read for the same name: one ETH address and one text record, writable.
export function ethRecords(overrides: Partial<RecordsFixture> = {}): RecordsFixture {
	return {
		node: namehash(FIXTURE_NAME),
		resolver: RESOLVER_ADDRESS,
		ethAddress: DEFAULT_OWNER,
		texts: { url: FIXTURE_URL_TEXT },
		canWrite: true,
		...overrides,
	}
}

// The primary-name read for the connected account, with nothing set in either system until a case says otherwise.
export function primaryName(overrides: Partial<PrimaryFixture> = {}): PrimaryFixture {
	return { wallet: FIXTURE_ACCOUNT, ...overrides }
}

// One submit reads all three tabs, so a case that fills every tab scripts every read it starts rather than leaving the tabs it is not asserting on to.
export function everyTabsCalls(renewal: EthRenewalFixture, records: RecordsFixture, primary: PrimaryFixture): readonly ScriptedRpcCall[] {
	return [...renewalRpcScript(renewal), ...recordsRpcScript(records), ...primaryRpcScript(primary)]
}

export function walletScript(calls: readonly ScriptedRpcCall[] = []): MockWalletScript {
	return {
		accounts: [FIXTURE_ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: `0x${FIXTURE_BLOCK_TIMESTAMP_SECONDS.toString(16)}`,
		calls,
	}
}

declare global {
	interface Window {
		ethereum?: unknown
		__mockWallet: {
			readonly log: MockRequest[]
			readonly sends: MockSentTransaction[]
			emit: (event: string, payload: unknown) => void
			setAccounts: (accounts: string[]) => void
			setChainId: (chainId: string) => void
			setScript: (script: MockWalletScript) => void
			releaseSends: () => void
			releaseReceipts: () => void
			releaseCalls: () => void
			releaseConnect: () => void
		}
	}
}

export async function installMockWallet(page: Page, script: MockWalletScript = {}): Promise<void> {
	await page.addInitScript(installScript, script)
}

export async function readRequestLog(page: Page): Promise<readonly MockRequest[]> {
	return page.evaluate(() => window.__mockWallet.log)
}

// The account's own reverse name is read on its own round once the wallet lands.
const QUIET_LOG_MILLIS = 200

export async function settledRequestLog(page: Page): Promise<readonly MockRequest[]> {
	let previous = -1
	let count = (await readRequestLog(page)).length
	while (count !== previous) {
		previous = count
		await page.waitForTimeout(QUIET_LOG_MILLIS)
		count = (await readRequestLog(page)).length
	}
	return readRequestLog(page)
}

export async function requestsFor(page: Page, method: string): Promise<readonly MockRequest[]> {
	const log = await readRequestLog(page)
	return log.filter((request) => request.method === method)
}

export async function readSentTransactions(page: Page): Promise<readonly MockSentTransaction[]> {
	return page.evaluate(() => window.__mockWallet.sends)
}

// A sentence slot is the one element the walk records without descending into it.
export type PanelElement = {
	readonly tag: string
	readonly depth: number
	readonly id: string
	// The element's class list, which a landing may not change.
	readonly classes: string
	// `aria-describedby` is not one of the three: it names the line the value lands in, that line is on the page from the first paint.
	readonly attributes: string
	readonly text: string
	// Whether the element holds a spinner as a direct child, which is the wait it states while the read runs.
	readonly awaits: boolean
	// Whether the read states this element's own text: a sentence slot, or the panel's read region.
	readonly sentence: boolean
	// The outline of the elements inside a sentence slot, in the same form and at their own depths.
	readonly inner: readonly string[]
}

export type PanelSkeleton = readonly PanelElement[]

// `aria-describedby` is deliberately not one of them: it names the line the value lands in, that line is on the page from the first paint.
const DATUM_ATTRIBUTES: readonly string[] = ['value', 'disabled', 'aria-invalid']

// The one entry is the account a refusal, a mismatch or a state sentence names.
const LANDING_SLOT_INSERTIONS: readonly { readonly tag: string; readonly classes: string }[] = [{ tag: 'span', classes: 'panel__address' }]

// The skeleton is read in the page, off the rendered subtree, so a case compares what the browser was given rather than the view nodes that produced it.
export async function panelSkeleton(panel: Locator): Promise<PanelSkeleton> {
	return panel.evaluate((root, reading) => {
		const controls = new Set(['a', 'button', 'input', 'select', 'textarea'])
		const datum = new Set(reading.datum)
		const insertions = reading.insertions
		const attributesOf = (element: Element, tag: string): string => {
			const kept = controls.has(tag)
				? [...element.attributes].filter((attribute) => !datum.has(attribute.name))
				: [...element.attributes].filter((attribute) => attribute.name === 'role' || attribute.name.startsWith('aria-'))
			return kept
				.map((attribute) => `${attribute.name}=${attribute.value}`)
				.sort()
				.join(' ')
		}
		const outlineOf = (element: Element, depth: number): string => {
			const tag = element.tagName.toLowerCase()
			const id = element.getAttribute('id') ?? ''
			const attributes = attributesOf(element, tag)
			return `${'  '.repeat(depth)}${tag}${id === '' ? '' : `#${id}`}${attributes === '' ? '' : ` ${attributes}`}`
		}
		const isIntendedInsertion = (element: Element): boolean => {
			const tag = element.tagName.toLowerCase()
			const classes = element.className.trim()
			return insertions.some((entry) => entry.tag === tag && entry.classes === classes)
		}
		const innerOutline = (element: Element): string[] => {
			const out: string[] = []
			const walkInner = (child: Element, depth: number): void => {
				if (child.classList.contains('spinner')) return
				if (isIntendedInsertion(child)) return
				out.push(outlineOf(child, depth))
				for (const grandchild of child.children) walkInner(grandchild, depth + 1)
			}
			for (const child of element.children) walkInner(child, 0)
			return out
		}
		const elements: { tag: string; depth: number; id: string; classes: string; attributes: string; text: string; awaits: boolean; sentence: boolean; inner: string[] }[] = []
		const walk = (element: Element, depth: number): void => {
			if (element.classList.contains('spinner')) return
			const tag = element.tagName.toLowerCase()
			const text = [...element.childNodes]
				.filter((node) => node.nodeType === Node.TEXT_NODE)
				.map((node) => (node.textContent ?? '').trim())
				.join('')
			const slot = element.classList.contains('panel__slot')
			const sentence = slot || element.classList.contains('status')
			elements.push({
				tag,
				depth,
				id: element.getAttribute('id') ?? '',
				classes: element.className,
				attributes: attributesOf(element, tag),
				text,
				awaits: [...element.children].some((child) => child.classList.contains('spinner')),
				sentence,
				inner: slot ? innerOutline(element) : [],
			})
			if (slot) return
			for (const child of element.children) walk(child, depth + 1)
		}
		walk(root, 0)
		return elements
	}, { datum: [...DATUM_ATTRIBUTES], insertions: LANDING_SLOT_INSERTIONS.map((entry) => ({ ...entry })) })
}

function outline(skeleton: PanelSkeleton): readonly string[] {
	return skeleton.map((element) => `${'  '.repeat(element.depth)}${element.tag}${element.id === '' ? '' : `#${element.id}`}${element.attributes === '' ? '' : ` ${element.attributes}`}`)
}

// The one entry is a `span` inside the wallet bar's connected-as line, moving from `panel__address` to no class.
type LandingClassChange = { readonly tag: string; readonly from: string; readonly to: string; readonly within: string }

const LANDING_CLASS_CHANGES: readonly LandingClassChange[] = [{ tag: 'span', from: 'panel__address', to: '', within: 'wallet-bar__account' }]

// The class an element was rendered inside, read off the same depth-first order the skeleton keeps: the nearest element before it at a smaller depth.
function enclosingClasses(skeleton: PanelSkeleton, index: number): string {
	const depth = skeleton[index]?.depth ?? 0
	for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
		const element = skeleton[candidate]
		if (element !== undefined && element.depth < depth) return element.classes
	}
	return ''
}

function isIntendedClassChange(element: PanelElement, prior: PanelElement, skeleton: PanelSkeleton, index: number): boolean {
	const enclosing = enclosingClasses(skeleton, index).split(' ')
	return LANDING_CLASS_CHANGES.some(
		(change) => change.tag === element.tag && change.from === prior.classes && change.to === element.classes && enclosing.includes(change.within),
	)
}

// The invariant a landed read has to keep: the same elements, at the same depth, in the same order, the same class lists but the ones a landing intends.
export function expectSameSkeleton(before: PanelSkeleton, after: PanelSkeleton, what: string): void {
	expect(outline(after), `${what}: the panel renders the elements it rendered while its read was in flight`).toEqual(outline(before))
	for (const [index, element] of after.entries()) {
		const prior = before[index]
		if (prior === undefined || prior.classes === element.classes) continue
		expect(
			isIntendedClassChange(element, prior, after, index),
			`${what}: the ${element.tag} at ${index} carries \`${element.classes}\` where it carried \`${prior.classes}\` while its read ran, and no intended change moves that element between those lists`,
		).toBe(true)
	}
	for (const [index, element] of after.entries()) {
		const prior = before[index]
		if (prior === undefined) continue
		// A sentence slot's own children, which the outline does not reach.
		expect(element.inner, `${what}: the ${element.tag} at ${index} holds the elements it held while its read ran, in the same order`).toEqual(prior.inner)
		if (prior.text !== '' || element.text === '') continue
		expect(prior.awaits || prior.sentence, `${what}: the ${element.tag}${element.id === '' ? '' : `#${element.id}`} value appeared where neither a wait nor a sentence slot stood`).toBe(true)
	}
}

export async function emitWalletEvent(page: Page, event: 'accountsChanged' | 'chainChanged' | 'disconnect', payload: unknown): Promise<void> {
	await page.evaluate(([eventName, eventPayload]) => {
		window.__mockWallet.emit(eventName ?? '', eventPayload)
	}, [event, payload] as const)
}

// Replaces the scripted answers mid-test, which is how a case moves a price or a balance under the app without reloading the page.
export async function scriptWallet(page: Page, script: MockWalletScript): Promise<void> {
	await page.evaluate((next) => {
		window.__mockWallet.setScript(next)
	}, script)
}

export async function releaseCalls(page: Page): Promise<void> {
	await page.evaluate(() => {
		window.__mockWallet.releaseCalls()
	})
}

export async function releaseConnect(page: Page): Promise<void> {
	await page.evaluate(() => {
		window.__mockWallet.releaseConnect()
	})
}

export async function releaseSends(page: Page): Promise<void> {
	await page.evaluate(() => {
		window.__mockWallet.releaseSends()
	})
}

// Releases every receipt read the script held: the sent transaction is still unmined from the app's point of view.
export async function releaseReceipts(page: Page): Promise<void> {
	await page.evaluate(() => {
		window.__mockWallet.releaseReceipts()
	})
}

export function renewalRpcScript(fixture: EthRenewalFixture): readonly ScriptedRpcCall[] {
	const owner = fixture.owner ?? DEFAULT_OWNER
	const calls: ScriptedRpcCall[] = [
		{ match: 'selector', value: SELECTORS.nameExpires, result: word(fixture.expiry) },
		{ match: 'selector', value: SELECTORS.gracePeriod, result: word(GRACE_PERIOD_SECONDS) },
		{ match: 'selector', value: SELECTORS.isRenewable, result: word(fixture.isRenewable === false ? 0n : 1n) },
		{ match: 'selector', value: SELECTORS.remainingGracePeriod, result: word(fixture.remainingGracePeriodSeconds ?? 0n) },
		{ match: 'selector', value: SELECTORS.registryResolver, result: addressWord(fixture.resolver ?? RESOLVER_ADDRESS) },
		{ match: 'selector', value: SELECTORS.registryOwner, result: addressWord(owner) },
		{ match: 'selector', value: SELECTORS.renewPrice, result: word(fixture.quoteUnits) },
		{ match: 'selector', value: SELECTORS.usdcBalanceOf, result: word(fixture.balanceUnits) },
		{ match: 'selector', value: SELECTORS.usdcAllowance, result: word(fixture.allowanceUnits) },
		{ match: 'selector', value: SELECTORS.usdcApprove, result: '0x' },
		{ match: 'selector', value: SELECTORS.renew, result: '0x' },
	]
	const ensV2Status = fixture.ensV2Status
	if (ensV2Status === 'revert') calls.push({ match: 'selector', value: SELECTORS.ensV2Status, revert: { code: 3, data: '0x' } })
	else calls.push({ match: 'selector', value: SELECTORS.ensV2Status, result: word(ensV2Status ?? 1n) })
	if (fixture.renewRevertReason !== undefined) {
		calls.push({
			match: 'selector',
			value: SELECTORS.renew,
			block: RECEIPT_BLOCK,
			revert: { code: 3, data: revertReason(fixture.renewRevertReason) },
		})
	}
	if (fixture.renewDryRunRevertReason !== undefined) {
		calls.push({
			match: 'selector',
			value: SELECTORS.renew,
			block: 'latest',
			revert: { code: 3, data: revertReason(fixture.renewDryRunRevertReason) },
		})
	}
	// A wrapped name's registry answer is the wrapper, so its holder comes from the wrapper's own `ownerOf`, keyed the way the record editor reads it.
	if (owner.toLowerCase() === NAME_WRAPPER_ADDRESS) {
		calls.push({ match: 'selector', value: SELECTORS.ownerOf, result: addressWord(fixture.wrappedOwner ?? DEFAULT_OWNER) })
	}
	if (fixture.approveRevertReason !== undefined) {
		calls.push({
			match: 'selector',
			value: SELECTORS.usdcApprove,
			block: RECEIPT_BLOCK,
			revert: { code: 3, data: revertReason(fixture.approveRevertReason) },
		})
	}
	return calls
}

export type GweiRenewalFixture = {
	readonly expiry: bigint
	readonly blockTimestampSeconds: bigint
	readonly feeWei: bigint
	readonly balanceWei: bigint
	readonly owner?: string
	readonly renewRevertReason?: string
}

export function gweiRpcScript(fixture: GweiRenewalFixture): readonly ScriptedRpcCall[] {
	const owner = fixture.owner ?? DEFAULT_OWNER
	const calls: ScriptedRpcCall[] = [
		{ match: 'selector', value: SELECTORS.gweiExpiresAt, result: word(fixture.expiry) },
		{ match: 'selector', value: SELECTORS.gweiFee, result: word(fixture.feeWei) },
		{ match: 'selector', value: SELECTORS.ownerOf, result: addressWord(owner) },
		{ match: 'selector', value: SELECTORS.aggregate3Value, result: '0x' },
	]
	if (fixture.renewRevertReason !== undefined) {
		calls.push({
			match: 'selector',
			value: SELECTORS.aggregate3Value,
			block: RECEIPT_BLOCK,
			revert: { code: 3, data: revertReason(fixture.renewRevertReason) },
		})
	}
	return calls
}

// The answers a record-editor read needs: the node's own resolver, the records the resolver holds, the dry run that decides permission.
export type RecordsFixture = {
	readonly node: string
	readonly resolver?: string
	readonly registryOwner?: string
	// The account the wrapper reports for the node when `registryOwner` is the wrapper itself, which is the one read a wrapped name's ownership adds.
	readonly wrappedOwner?: string
	readonly ancestorResolver?: { readonly node: string; readonly resolver: string }
	// `exactOptionalPropertyTypes` reads an optional property as one that may be absent, not one that may hold `undefined`.
	readonly ethAddress?: string | undefined
	readonly coinBytes?: string
	// One coin's own answer, keyed by coin type, which is what lets a fixture make one curated coin hold a value while the others read empty.
	readonly coinAnswers?: Readonly<Record<string, string>>
	readonly texts?: Readonly<Record<string, string>>
	readonly contenthash?: string
	readonly canWrite?: boolean
	readonly writeRevertReason?: string
	// The status ENSv2's `.eth` registry answers for the name's labelhash.
	readonly ensV2Status?: bigint | 'revert'
	// When set, the resolver's record getters answer `0x` rather than the output their functions declare.
	readonly undriveableResolver?: boolean
}

export function recordsRpcScript(fixture: RecordsFixture): readonly ScriptedRpcCall[] {
	const resolver = fixture.resolver ?? RESOLVER_ADDRESS
	const undriveable = fixture.undriveableResolver === true
	const calls: ScriptedRpcCall[] = [
		{ match: 'data', value: wordCallData(SELECTORS.registryResolver, fixture.node), result: addressWord(resolver) },
		// A node with no scripted answer has no resolver: that is what an ancestor walk must see.
		{ match: 'selector', value: SELECTORS.registryResolver, result: addressWord(ZERO_ADDRESS) },
		{ match: 'selector', value: SELECTORS.resolverAddr, result: undriveable ? '0x' : addressWord(fixture.ethAddress ?? ZERO_ADDRESS) },
		{ match: 'selector', value: SELECTORS.resolverAddrCoin, result: undriveable ? '0x' : dynamicBytes(fixture.coinBytes ?? '0x') },
		{ match: 'selector', value: SELECTORS.resolverText, result: undriveable ? '0x' : dynamicString('') },
		{ match: 'selector', value: SELECTORS.resolverContenthash, result: undriveable ? '0x' : dynamicBytes(fixture.contenthash ?? '0x') },
	]
	// An `.eth` name the migration check cannot classify is read exactly as it was.
	const ensV2Status = fixture.ensV2Status
	if (ensV2Status === 'revert') calls.push({ match: 'selector', value: SELECTORS.ensV2Status, revert: { code: 3, data: '0x' } })
	else calls.push({ match: 'selector', value: SELECTORS.ensV2Status, result: word(ensV2Status ?? 1n) })
	if (fixture.ancestorResolver !== undefined) {
		calls.push({
			match: 'data',
			value: wordCallData(SELECTORS.registryResolver, fixture.ancestorResolver.node),
			result: addressWord(fixture.ancestorResolver.resolver),
		})
	}
	for (const [coinType, bytes] of Object.entries(fixture.coinAnswers ?? {})) {
		calls.push({ match: 'data', value: coinCallData(SELECTORS.resolverAddrCoin, fixture.node, BigInt(coinType)), result: undriveable ? '0x' : dynamicBytes(bytes) })
	}
	for (const [key, value] of Object.entries(fixture.texts ?? {})) {
		calls.push({ match: 'data', value: textCallData(fixture.node, key), result: undriveable ? '0x' : dynamicString(value) })
	}
	// The permission dry run is the editor's own setText write.
	if (fixture.canWrite === false) {
		calls.push({ match: 'data', value: permissionProbeCallData(fixture.node), revert: { code: 3, data: '0x' } })
	}
	calls.push({
		match: 'selector',
		value: SELECTORS.resolverSetText,
		result: '0x',
	})
	calls.push({
		match: 'selector',
		value: SELECTORS.resolverSetAddr,
		result: '0x',
	})
	calls.push({
		match: 'selector',
		value: SELECTORS.resolverSetAddrCoin,
		result: '0x',
	})
	calls.push({
		match: 'selector',
		value: SELECTORS.resolverSetContenthash,
		result: '0x',
	})
	calls.push({
		match: 'selector',
		value: SELECTORS.registryOwner,
		result: addressWord(fixture.registryOwner ?? DEFAULT_OWNER),
	})
	// A wrapped name's registry owner is the wrapper, so the ownership read goes on to ask the wrapper for the node's holder.
	if ((fixture.registryOwner ?? DEFAULT_OWNER).toLowerCase() === NAME_WRAPPER_ADDRESS) {
		calls.push({ match: 'data', value: wordCallData(SELECTORS.ownerOf, word(BigInt(fixture.node))), result: addressWord(fixture.wrappedOwner ?? DEFAULT_OWNER) })
	}
	if (fixture.writeRevertReason !== undefined) {
		// Every changed record is its own setter, so each one is scripted to revert at the mined block.
		for (const selector of [SELECTORS.resolverSetText, SELECTORS.resolverSetAddr, SELECTORS.resolverSetAddrCoin, SELECTORS.resolverSetContenthash]) {
			calls.push({
				match: 'selector',
				value: selector,
				block: RECEIPT_BLOCK,
				revert: { code: 3, data: revertReason(fixture.writeRevertReason) },
			})
		}
	}
	return calls
}

// The `.gwei` record store is `NameNFT` itself, so these answers are keyed by the token id and every record getter is matched by its own selector.
export type GweiRecordsFixture = {
	readonly tokenId: bigint
	readonly expiry: bigint
	readonly owner?: string
	// `exactOptionalPropertyTypes` reads an optional property as one that may be absent, not one that may hold `undefined`.
	readonly ethAddress?: string | undefined
	// The bytes every other coin's row answers with, so one fixture answers the whole curated table.
	readonly coinBytes?: string
	readonly texts?: Readonly<Record<string, string>>
	readonly contenthash?: string
	readonly writeRevertReason?: string
}

export function gweiRecordsRpcScript(fixture: GweiRecordsFixture): readonly ScriptedRpcCall[] {
	const owner = fixture.owner ?? DEFAULT_OWNER
	const calls: ScriptedRpcCall[] = [
		{ match: 'selector', value: SELECTORS.gweiExpiresAt, result: word(fixture.expiry) },
		{ match: 'selector', value: SELECTORS.ownerOf, result: addressWord(owner) },
		{ match: 'data', value: gweiCoinCallData(fixture.tokenId, 60n), result: dynamicBytes(evmAddressBytes(fixture.ethAddress)) },
		{ match: 'selector', value: SELECTORS.gweiAddrCoin, result: dynamicBytes(fixture.coinBytes ?? '0x') },
		{ match: 'selector', value: SELECTORS.gweiText, result: dynamicString('') },
		{ match: 'selector', value: SELECTORS.gweiContenthash, result: dynamicBytes(fixture.contenthash ?? '0x') },
		{ match: 'selector', value: SELECTORS.gweiSetAddr, result: '0x' },
		{ match: 'selector', value: SELECTORS.gweiSetAddrForCoin, result: '0x' },
		{ match: 'selector', value: SELECTORS.gweiSetText, result: '0x' },
		{ match: 'selector', value: SELECTORS.gweiSetContenthash, result: '0x' },
	]
	for (const [key, value] of Object.entries(fixture.texts ?? {})) {
		calls.push({ match: 'data', value: gweiTextCallData(fixture.tokenId, key), result: dynamicString(value) })
	}
	if (fixture.writeRevertReason !== undefined) {
		// Every changed record is its own setter, so each one is scripted to revert at the mined block.
		for (const selector of [SELECTORS.gweiSetAddr, SELECTORS.gweiSetAddrForCoin, SELECTORS.gweiSetText, SELECTORS.gweiSetContenthash]) {
			calls.push({
				match: 'selector',
				value: selector,
				block: RECEIPT_BLOCK,
				revert: { code: 3, data: revertReason(fixture.writeRevertReason) },
			})
		}
	}
	return calls
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

// What a primary-name read needs: the `.eth` reverse record the registry points at.
export type PrimaryFixture = {
	readonly wallet: string
	readonly ethName?: string | undefined
	readonly ethForwardAddress?: string | undefined
	readonly gweiName?: string | undefined
	readonly gweiFullName?: string | undefined
	readonly gweiOwner?: string | undefined
	readonly ethTarget?: EthPrimaryTargetFixture | undefined
	readonly gweiTarget?: PrimaryTargetFixture | undefined
	// The status ENSv2's `.eth` registry answers for the `.eth` target's labelhash: `2` is a name that registry holds, which the panel refuses to set.
	readonly ensV2Status?: bigint | undefined
}

// The `.eth` name the panel is asked to set: the address record its first step writes, the resolver the registry reports for it.
export type EthPrimaryTargetFixture = {
	readonly name: string
	readonly forward?: string | undefined
	readonly resolver?: string | undefined
	readonly owner?: string | undefined
	readonly refusesWrite?: boolean | undefined
	// When set, the resolver's forward getters answer `0x` while its setters answer.
	readonly undriveableForward?: boolean | undefined
}

// The `.gwei` name the panel is asked to set, and the state its own setter is judged against.
export type PrimaryTargetFixture = {
	readonly name: string
	readonly expiry: bigint
	readonly owner?: string | undefined
	readonly feeWei?: bigint | undefined
	readonly forward?: string | undefined
}

export function primaryRpcScript(fixture: PrimaryFixture): readonly ScriptedRpcCall[] {
	const wallet = fixture.wallet.toLowerCase()
	const ethName = fixture.ethName
	const calls: ScriptedRpcCall[] = [
		// An account with no name set has no resolver below the reverse node, and the read then asks for no name at all.
		{ match: 'data', value: wordCallData(SELECTORS.registryResolver, reverseNode(wallet)), result: addressWord(ethName === undefined ? ZERO_ADDRESS : RESOLVER_ADDRESS) },
	]
	if (ethName !== undefined) {
		const node = namehash(ethName)
		calls.push(
			{ match: 'data', value: wordCallData(SELECTORS.reverseResolverName, reverseNode(wallet)), result: dynamicString(ethName) },
			{ match: 'data', value: wordCallData(SELECTORS.registryResolver, node), result: addressWord(RESOLVER_ADDRESS) },
			{ match: 'data', value: wordCallData(SELECTORS.resolverAddr, node), result: addressWord(fixture.ethForwardAddress ?? wallet) },
		)
	}
	const gweiName = fixture.gweiName
	calls.push({ match: 'data', value: wordCallData(SELECTORS.gweiReverseResolve, addressWord(wallet)), result: dynamicString(gweiName ?? '') })
	if (gweiName !== undefined) {
		const tokenId = BigInt(namehash(gweiName))
		calls.push(
			{ match: 'data', value: wordCallData(SELECTORS.gweiGetFullName, word(tokenId)), result: dynamicString(fixture.gweiFullName ?? gweiName) },
			{ match: 'data', value: wordCallData(SELECTORS.ownerOf, word(tokenId)), result: addressWord(fixture.gweiOwner ?? wallet) },
		)
	}
	const ethTarget = fixture.ethTarget
	if (ethTarget !== undefined) {
		const node = namehash(ethTarget.name)
		const undriveable = ethTarget.undriveableForward === true
		calls.push(
			{ match: 'data', value: wordCallData(SELECTORS.registryResolver, node), result: addressWord(ethTarget.resolver ?? RESOLVER_ADDRESS) },
			{ match: 'data', value: wordCallData(SELECTORS.registryOwner, node), result: addressWord(ethTarget.owner ?? wallet) },
			{ match: 'data', value: wordCallData(SELECTORS.resolverAddr, node), result: undriveable ? '0x' : addressWord(ethTarget.forward ?? wallet) },
		)
		if (undriveable) {
			calls.push({ match: 'data', value: coinCallData(SELECTORS.resolverAddrCoin, node, 60n), result: '0x' })
		}
	}
	const target = fixture.gweiTarget
	if (target !== undefined) {
		const tokenId = BigInt(namehash(target.name))
		const label = target.name.split('.')[0] ?? ''
		calls.push(
			{ match: 'data', value: wordCallData(SELECTORS.gweiExpiresAt, word(tokenId)), result: word(target.expiry) },
			{ match: 'data', value: wordCallData(SELECTORS.gweiFee, word(BigInt(labelByteLength(label)))), result: word(target.feeWei ?? 50_000_000_000_000_000n) },
			{ match: 'data', value: wordCallData(SELECTORS.ownerOf, word(tokenId)), result: addressWord(target.owner ?? wallet) },
			// The forward answer of a `.gwei` name is its ETH address record, whose getter falls back to the token owner.
			{ match: 'data', value: gweiCoinCallData(tokenId, 60n), result: dynamicBytes(evmAddressBytes(target.forward)) },
		)
	}
	// The address step's setter is the record editor's own permission probe and the executor's simulation of the same call.
	calls.push(
		{ match: 'selector', value: SELECTORS.reverseRegistrarSetName, result: '0x' },
		{ match: 'selector', value: SELECTORS.gweiSetPrimaryName, result: '0x' },
		{ match: 'selector', value: SELECTORS.gweiSetAddr, result: '0x' },
	)
	if (fixture.ethTarget?.refusesWrite === true) {
		calls.push({ match: 'selector', value: SELECTORS.resolverSetAddr, revert: { code: 3, data: revertReason('Unauthorized()') } })
	} else {
		calls.push({ match: 'selector', value: SELECTORS.resolverSetAddr, result: '0x' })
	}
	// The `.eth` target of this panel is checked against ENSv2 like every other `.eth` name, and a premigrated answer is the one that carries on.
	calls.push({ match: 'selector', value: SELECTORS.ensV2Status, result: word(fixture.ensV2Status ?? 1n) })
	return calls
}

// An address's reverse node: its lowercase hex address as one label below `addr.reverse` (EIP-181).
function reverseNode(address: string): string {
	return namehash(`${address.slice(2).toLowerCase()}.addr.reverse`)
}

// `addr(uint256,uint256)`: the token id then the coin type, both static words.
function gweiCoinCallData(tokenId: bigint, coinType: bigint): string {
	return `0x${SELECTORS.gweiAddrCoin.slice(2)}${word(tokenId).slice(2)}${word(coinType).slice(2)}`
}

// `text(uint256,string)`: the token id, the offset of the dynamic string, its length, then its bytes.
function gweiTextCallData(tokenId: bigint, key: string): string {
	const keyHex = utf8Hex(key)
	return `0x${SELECTORS.gweiText.slice(2)}${word(tokenId).slice(2)}${word(0x40n).slice(2)}${word(BigInt(keyHex.length / 2)).slice(2)}${keyHex.padEnd(Math.ceil(keyHex.length / 64) * 64, '0')}`
}

// The multicoin getter answers bytes, so the ETH address is the 20 bytes the resolver profile would have returned in an `address` word.
function evmAddressBytes(address: string | undefined): string {
	return address === undefined ? '0x' : `0x${address.slice(2).toLowerCase()}`
}

// The one-static-word calldata: a `bytes32` node, an address, or a token id is one word after the selector.
function wordCallData(selector: string, value: string): string {
	return `${selector}${value.slice(2)}`
}

// `addr(bytes32,uint256)`: the node then the coin type, both static words.
function coinCallData(selector: string, node: string, coinType: bigint): string {
	return `${selector}${node.slice(2)}${word(coinType).slice(2)}`
}

// `setText(bytes32,string,string)` for the probe the editor's permission read makes: the first curated key with an empty value.
function permissionProbeCallData(node: string): string {
	const keyHex = utf8Hex('description')
	return `0x${SELECTORS.resolverSetText.slice(2)}${node.slice(2)}${word(0x60n).slice(2)}${word(BigInt(0x60 + 32 + Math.ceil(keyHex.length / 64) * 32)).slice(2)}${word(BigInt(keyHex.length / 2)).slice(2)}${keyHex.padEnd(Math.ceil(keyHex.length / 64) * 64, '0')}${word(0n).slice(2)}`
}

// `text(bytes32,string)`: the node, the offset of the dynamic string, its length, then its bytes.
function textCallData(node: string, key: string): string {
	const keyHex = utf8Hex(key)
	return `0x${SELECTORS.resolverText.slice(2)}${node.slice(2)}${word(0x40n).slice(2)}${word(BigInt(keyHex.length / 2)).slice(2)}${keyHex.padEnd(Math.ceil(keyHex.length / 64) * 64, '0')}`
}

function dynamicString(value: string): string {
	return dynamicBytes(`0x${utf8Hex(value)}`)
}

function dynamicBytes(bytes: string): string {
	const hex = bytes.replace(/^0x/, '')
	return `0x${word(0x20n).slice(2)}${word(BigInt(hex.length / 2)).slice(2)}${hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')}`
}

function utf8Hex(value: string): string {
	return Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function word(value: bigint): string {
	return `0x${value.toString(16).padStart(64, '0')}`
}

function addressWord(address: string): string {
	return `0x${address.slice(2).toLowerCase().padStart(64, '0')}`
}

// `Error(string)`, which is what the renewal contract's SafeERC20 failure carries.
function revertReason(reason: string): string {
	const bytes = new TextEncoder().encode(reason)
	const body = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
	return `0x08c379a0${word(0x20n).slice(2)}${word(BigInt(bytes.length)).slice(2)}${body.padEnd(Math.ceil(body.length / 64) * 64, '0')}`
}

// Runs inside the page: no closures over the test process are available here.
function installScript(script: MockWalletScript): void {
	type MutableScript = { -readonly [K in keyof MockWalletScript]: MockWalletScript[K] }
	const state = {
		script: { ...script } as MutableScript,
		holds: script.holdSends === true,
		holdsReceipts: script.holdReceipts === true,
		holdsCalls: script.holdCalls === true,
		holdsConnect: script.holdConnect === true,
		releases: [] as (() => void)[],
		connectReleases: [] as (() => void)[],
		callReleases: [] as (() => void)[],
		receiptReleases: [] as (() => void)[],
		stuckReceipts: new Set<string>(),
		log: [] as MockRequest[],
		sends: [] as MockSentTransaction[],
		handlers: new Map<string, ((payload: unknown) => void)[]>(),
		sendCount: 0,
	}

	const failure = (message: string, code: number, data?: string): Error => {
		const error = new Error(message)
		Object.assign(error, { code })
		if (data !== undefined) Object.assign(error, { data })
		return error
	}

	const emit = (event: string, payload: unknown): void => {
		for (const handler of state.handlers.get(event) ?? []) handler(payload)
	}

	const matchesCall = (call: ScriptedRpcCall, calldata: string): boolean => call.match === 'data' ? call.value.toLowerCase() === calldata : call.value.toLowerCase() === calldata.slice(0, 10)

	// A block-specific answer outranks the general one and an exact-calldata answer outranks a selector-wide one.
	const answerCall = (params: readonly unknown[]): string => {
		const transaction = params[0]
		const data = typeof transaction === 'object' && transaction !== null ? Reflect.get(transaction, 'data') : undefined
		const calldata = typeof data === 'string' ? data.toLowerCase() : ''
		const tag = typeof params[1] === 'string' ? params[1] : 'latest'
		const candidates = (state.script.calls ?? []).filter((call) => (call.block === undefined || call.block === tag) && matchesCall(call, calldata))
		const scripted = candidates.find((call) => call.block === tag) ?? candidates.find((call) => call.match === 'data') ?? candidates[0]
		if (scripted === undefined) throw failure(`the mock wallet has no scripted answer for ${calldata} at ${tag}`, -32000)
		if (scripted.revert !== undefined) throw failure('execution reverted', scripted.revert.code, scripted.revert.data)
		return scripted.result ?? '0x'
	}

	const provider = {
		isMetaMask: true,
		async request(request: { method: string; params?: readonly unknown[] }): Promise<unknown> {
			const params = request.params ?? []
			state.log.push({ method: request.method, params })
			const rejection = (state.script.rejections ?? []).find((entry) => entry.method === request.method)
			if (rejection !== undefined) throw failure(rejection.message, rejection.code)

			switch (request.method) {
				case 'eth_chainId':
					return state.script.chainId ?? '0x1'
				case 'eth_accounts':
				case 'eth_requestAccounts':
					if (request.method === 'eth_requestAccounts' && state.holdsConnect) {
						await new Promise<void>((resolve) => {
							state.connectReleases.push(resolve)
						})
					}
					return state.script.accounts ?? []
				case 'eth_call':
					if (state.holdsCalls) {
						await new Promise<void>((resolve) => {
							state.callReleases.push(resolve)
						})
					}
					return answerCall(params)
				case 'eth_getBlockByNumber':
					return {
						number: state.script.blockNumber ?? '0x1900000',
						timestamp: state.script.blockTimestamp ?? '0x6b0a5b47',
						hash: `0x${'00'.repeat(32)}`,
					}
				case 'eth_getBalance':
					return state.script.balanceWei ?? '0x0'
				case 'eth_getTransactionCount':
					return '0x1'
				case 'eth_getTransactionByHash':
					return { nonce: '0x0' }
				case 'eth_sendTransaction': {
					if (state.script.cancelSendsAfter !== undefined && state.sendCount >= state.script.cancelSendsAfter) {
						throw failure('User rejected the request.', 4001)
					}
					if (state.holds) {
						await new Promise<void>((resolve) => {
							state.releases.push(resolve)
						})
					}
					state.sendCount += 1
					const hash = `0x${state.sendCount.toString(16).padStart(64, '0')}`
					const transaction = params[0]
					state.sends.push({ hash, transaction: typeof transaction === 'object' && transaction !== null ? { ...transaction } : {} })
					// A wallet that took the request and reported no hash answers `null`: the transaction is in its hands, and the app has nothing to follow.
					if (state.script.unhashedSendsAfter !== undefined && state.sendCount > state.script.unhashedSendsAfter) return null
					return hash
				}
				case 'eth_getTransactionReceipt': {
					const hash = params[0]
					if (state.holdsReceipts) {
						await new Promise<void>((resolve) => {
							state.receiptReleases.push(resolve)
						})
						// A held receipt never arrives: the transaction is still in the mempool, which is the state a superseded flow has to report honestly.
						if (typeof hash === 'string') state.stuckReceipts.add(hash)
					}
					if (typeof hash === 'string' && state.stuckReceipts.has(hash)) return null
					const sent = state.sends.find((entry) => entry.hash === hash)
					if (sent === undefined) return null
					const status = state.script.receiptStatuses?.[state.sends.indexOf(sent)] ?? state.script.receiptStatus ?? '0x1'
					return { transactionHash: hash, status, blockNumber: '0x1', gasUsed: '0x0', logs: [] }
				}
				default:
					throw failure(`the mock wallet was not scripted for ${request.method}`, -32601)
			}
		},
		on(event: string, handler: (payload: unknown) => void): void {
			const existing = state.handlers.get(event) ?? []
			existing.push(handler)
			state.handlers.set(event, existing)
		},
		removeListener(event: string, handler: (payload: unknown) => void): void {
			const existing = state.handlers.get(event) ?? []
			state.handlers.set(event, existing.filter((entry) => entry !== handler))
		},
	}

	window.ethereum = provider
	window.__mockWallet = {
		log: state.log,
		sends: state.sends,
		emit: (event, payload) => {
			if (event === 'accountsChanged' && Array.isArray(payload)) state.script.accounts = payload.map((entry) => String(entry))
			if (event === 'chainChanged' && typeof payload === 'string') state.script.chainId = payload
			emit(event, payload)
		},
		setAccounts: (accounts) => {
			state.script.accounts = [...accounts]
		},
		setChainId: (chainId) => {
			state.script.chainId = chainId
		},
		setScript: (next) => {
			state.script = { ...state.script, ...next }
		},
		releaseSends: () => {
			state.holds = false
			const releases = state.releases
			state.releases = []
			for (const release of releases) release()
		},
		releaseReceipts: () => {
			state.holdsReceipts = false
			const releases = state.receiptReleases
			state.receiptReleases = []
			for (const release of releases) release()
		},
		releaseCalls: () => {
			state.holdsCalls = false
			const releases = state.callReleases
			state.callReleases = []
			for (const release of releases) release()
		},
		releaseConnect: () => {
			state.holdsConnect = false
			const releases = state.connectReleases
			state.connectReleases = []
			for (const release of releases) release()
		},
	}
}
