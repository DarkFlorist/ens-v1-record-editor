import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { labelByteLength, namehash } from '../../src/ens/names.js'
import { NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL } from '../../src/ui/name-entry.js'
import { TABS } from '../../src/ui/tabs.js'
import type { TabSpec } from '../../src/ui/tabs.js'
import type { TabLabel } from '../../src/ui/tx-status.js'

// The scripted wallet every browser test drives, installed before the page's own scripts, records every request so a test can assert the exact calldata the app asked the wallet to sign and the exact reads it made.
// Nothing here reaches the network.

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
	// Answers each receipt by send order, which a flow of two transactions with different fates needs: a confirmed approval followed by a renewal that mined and reverted is one of each, and a single `receiptStatus` cannot state both.
	readonly receiptStatuses?: readonly string[]
	// Holds every `eth_sendTransaction` until the test releases it, which is how a test observes the pending state instead of racing it.
	readonly holdSends?: boolean
	// Holds `eth_requestAccounts` until the test releases it, which is how a test observes the connection the page is waiting on instead of racing it.
	readonly holdConnect?: boolean
	// Holds every `eth_call` until the test releases it, which is how a test observes a read that is still in flight instead of racing it.
	readonly holdCalls?: boolean
	// Holds every `eth_getTransactionReceipt` and answers null once released, which is how a test keeps a sent transaction in the mempool instead of racing the flow that is waiting for it.
	readonly holdReceipts?: boolean
	// Rejects every send after the first N with a wallet cancellation, which is how a test produces a mined first step followed by a cancelled second one.
	readonly cancelSendsAfter?: number
	// Answers every send after the first N with no transaction hash, which is how a test produces a wallet that took a transaction it may have broadcast and reported nothing this page can follow.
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

// A scripted `eth_call` answer.
// `block` matches the second `eth_call` argument, so a dry run at `latest` and a replay at a mined block can answer differently; the block-specific answer wins.
export type ScriptedRpcCall = {
	readonly match: 'selector' | 'data'
	readonly value: string
	readonly result?: string
	readonly revert?: { readonly code: number; readonly data: string }
	readonly block?: string
}

// The addresses docs/RESEARCH.md records, so a spec asserts against the same values the script uses.
export const USDC_ADDRESS = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
export const ETH_RENEWER_ADDRESS = '0x56c447f308f463a01121c41e72b0e7e7557fcb68'
export const RESOLVER_ADDRESS = '0xf29100983e058b709f3d539b0c765937b804ac15'
export const GWEI_NAME_NFT_ADDRESS = '0x9d51d507bc7264d4fe8ad1cf7fe191933a0a81d6'
export const MULTICALL3_ADDRESS = '0xca11bde05977b3631167028862be2a173976ca11'
export const NAME_WRAPPER_ADDRESS = '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401'
export const REGISTRY_ADDRESS = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e'
export const REVERSE_REGISTRAR_ADDRESS = '0xa58e81fe9b61b5c3fe2afd33cf304c454abfc7cb'

// The receipt block the scripted wallet reports, and therefore the block a mined revert is replayed at.
// The page-side script repeats the literal, because a function injected into the page cannot close over this module.
export const RECEIPT_BLOCK = '0x1'

// The R name a spec says out loud, taken from the strip's own labels: a fourth name or a renamed one is a type error rather than a spec selecting a tab the page does not render.
export type { TabLabel }

// A tab and its panel are read from the one spec that describes both, so a spec selects a tab by its label and the panel it mounts by the phrase that names that panel: that phrase is the tab's own sub-label, so `Reverse` mounts a panel named `Primary name`, and the mapping between those two strings exists once, in `TABS`, so no spec restates it while a spec's own literal tab names state the expected order independently.
function specOf(name: TabLabel): TabSpec {
	const spec = TABS.find((candidate) => candidate.label === name)
	if (spec === undefined) throw new Error(`the strip has no tab labelled ${name}`)
	return spec
}

// The entry's label and its submit text are the page's fixed copy, taken from the view that renders them rather than written out again, and handed on here so a spec drives the one field and the one button the page shows above its tabs by the words the page actually writes.
export { NAME_ENTRY_LABEL, NAME_ENTRY_SUBMIT_LABEL }

export function tab(page: Page, name: TabLabel): Locator {
	return page.getByRole('tab', { name: new RegExp(`^${specOf(name).label}\\b`) })
}

export function tabPanel(page: Page, name: TabLabel): Locator {
	return page.getByRole('tabpanel', { name: specOf(name).sublabel, exact: true })
}

// One panel is in the DOM at a time, so a spec selects the tab it reads before reading it: the click is the whole of the interaction, and the locator returned is the panel it mounted.
export async function openTab(page: Page, name: TabLabel): Promise<Locator> {
	await tab(page, name).click()
	return tabPanel(page, name)
}

// The strip's notice is the page's live region outside a panel, one paragraph per role, so a case reads it by the role a settlement is announced with rather than by the classes that paragraph also carries.
export function tabNotice(page: Page, role: 'status' | 'alert'): Locator {
	return page.getByRole(role).and(page.locator('.tabs > .tabs__notice'))
}

// The page's one external link, selected by the name a reader hears rather than by its text: the sentence carries the hash inside it, so a case that pinned a bare hash would pass on a page that stopped linking it.
export function etherscanLink(scope: Locator, hash: string): Locator {
	return scope.getByRole('link', { name: `View the transaction hash (${hash}) on Etherscan, opens in a new tab` })
}

// The page has one name, so it has one read to start: this is the click every spec that needs a tab's read makes, and it leaves the name in the field for the next one.
// The name is matched exactly, because the entry's label is a prefix of the page's other `Read`-shaped control name — `Re-read the records` — and a prefix match would find two buttons.
export async function submitName(page: Page, name: string): Promise<void> {
	await page.getByLabel(NAME_ENTRY_LABEL, { exact: true }).fill(name)
	await page.getByRole('button', { name: NAME_ENTRY_SUBMIT_LABEL, exact: true }).click()
}

// The tab area is on the page only once a name has been submitted, so a case that walks or measures the strip without scripting a read submits a name through the page's own entry first: with no wallet installed the submit starts no read and each panel renders its gate.
export async function revealTabArea(page: Page): Promise<void> {
	await submitName(page, FIXTURE_NAME)
}

// The page's own errors reach a case through the same two channels, so one collector serves every spec that reads them: a case installs it before navigating and asserts the array is empty after.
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
	// The `.gwei` record surface: every one of these is a `uint256`-keyed signature, so no `.eth` read or write can produce one of these selectors and no `.eth` fixture can answer a `.gwei` read.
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

// The account the shared fixtures connect, the name their reads answer for, and the figures they price it with, so two specs that script the same page cannot drift apart on a unit amount or a block timestamp.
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
	// The holder a wrapped name's wrapper reports: when `owner` is the wrapper, the registry answers the wrapper for the node and this is the account the wrapper names, the zero address being a wrapper that names no holder.
	readonly wrappedOwner?: string
	readonly resolver?: string
	readonly isRenewable?: boolean
	readonly remainingGracePeriodSeconds?: bigint
	// When set, the replay of the renewal at the mined block reverts with this reason, which is how a mined failure is scripted: the dry run at `latest` still succeeds.
	readonly renewRevertReason?: string
	// The renewal's own dry run, refused before anything is signed: the step after an approval whose receipt already confirmed, which is the failure a panel still has a confirmed first transaction to report.
	readonly renewDryRunRevertReason?: string
	// The same for the approval, which is the first transaction of a plan whose allowance is short.
	readonly approveRevertReason?: string
	// The status ENSv2's `.eth` registry answers for the name's labelhash: `2` is a name registered in ENSv2 and `1` a premigrated name that is still an ENSv1 name, while `'revert'` is a registry that refuses the read and leaves the renewal as it was.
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

// The record editor's read for the same name: one ETH address and one text record, writable, so a spec that only lays the page out still gets a panel with rows in it.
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

// One submit reads all three tabs, so a case that fills every tab scripts every read it starts rather than leaving the tabs it is not asserting on to fail on an answer the wallet does not hold.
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

// The account's own reverse name is read on its own round once the wallet lands, so a case that counts what a later press reads needs the log from the point that lookup has reported back: a log that has stopped growing over a window is that point.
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

// The panel a case compares with itself is read as a skeleton: the elements a panel renders, in document order and at their depth, with the spinner marks elided because they are the one node a landing replaces.
// A slot's own text is captured beside the elements, which is what lets a case say that every value appeared where a mark stood: text may change with the answer, an element may not appear with it.
// A sentence slot is the one element the walk records without descending into it: `panel__slot` holds a sentence rather than a value, and the nodes a sentence is composed from — the runs of text around an account's own span — are the sentence's composition rather than the panel's layout.
export type PanelElement = {
	readonly tag: string
	readonly depth: number
	readonly id: string
	// The element's class list, which a landing may not change: a value that turned into an error, or a line that swapped its type, is the page restyling a box the reader was already reading, and a comparison of tags alone would pass it. The one intended change is `LANDING_CLASS_CHANGES` below.
	readonly classes: string
	// Every control's attributes less the three a datum travels in — `value` and `disabled` are the datum itself, and `aria-invalid` is the refusal a save's error states about the box — and, on every other element, its `role` and its `aria-*` attributes.
	// `aria-describedby` is not one of the three: it names the line the value lands in, that line is on the page from the first paint, and a row that dropped the reference when its hint emptied would be the layout moving under a reader who is told less than they were. The `role` and `aria-*` half is what keeps a landing from re-announcing a box: an element whose role turned into `alert`, or whose `aria-live` or `aria-busy` changed, is the page telling a reader something new about a box that was already there.
	readonly attributes: string
	readonly text: string
	// Whether the element holds a spinner as a direct child, which is the wait it states while the read runs.
	readonly awaits: boolean
	// Whether the element is one of the panel's sentence slots, which the walk records without descending into it because the nodes a sentence is composed from are its composition rather than the panel's layout.
	readonly slot: boolean
	// Whether the read states this element's own text: a sentence slot, or the panel's read region, whose lines are elements of their own and are therefore still walked.
	readonly sentence: boolean
	// The outline of the elements inside a sentence slot, in the same form and at their own depths: a slot the walk stops at would otherwise hide a wrapper, a swapped line or a second span inserted with the sentence, and a landing that restyles the box it states a refusal in is the same defect as one that restyles a value's line.
	readonly inner: readonly string[]
}

export type PanelSkeleton = readonly PanelElement[]

// The three attributes a datum travels in, which an answer may change without the layout moving: `value` and `disabled` are the datum itself, and `aria-invalid` is a save's refusal about the box.
// `aria-describedby` is deliberately not one of them: it names the line the value lands in, that line is on the page from the first paint, and a row that dropped the reference when its hint emptied would be describing itself with less than it had.
// `test/unit/vnode-tree.ts` reads a rendered view by the same three, so a change to this list belongs in both readings.
export const DATUM_ATTRIBUTES: readonly string[] = ['value', 'disabled', 'aria-invalid']

// The elements a landing may insert inside one of the panel's sentence slots, each naming the element and why the insertion is the sentence's own composition rather than the panel assembling a box.
// The one entry is the account a refusal, a mismatch or a state sentence names: `addressSpan` in `ui/address.ts` prints it in its own `.panel__address` span, and a slot that states a sentence has nothing to put in that span until the sentence lands, so the span arrives with the words around it (docs/STYLE.md, section 6.8).
// Every other element inside a sentence slot is compared, so a wrapper, a second span or a swapped line fails the landing it arrived with.
const LANDING_SLOT_INSERTIONS: readonly { readonly tag: string; readonly classes: string }[] = [{ tag: 'span', classes: 'panel__address' }]

// One element's box, read off the rendered page: its position and size, its line height, the text of its own nodes, and two facts about what it is.
// The position is measured from the document's own origin rather than from the panel's corner, so everything above the panel is covered: a tab strip or a wallet bar that gains or loses a wrapped line moves every box below it, and a reading taken from the panel's corner could not see that movement at all.
// `block` is what tells a box that owns its line from a run of text inside one: an inline span shifts sideways when the words around it change length, and it is narrower while it holds a spinner than while it holds the value, so only a block box's position and size are the panel's layout. A landing that changed which of the two a box is has changed the layout whoever is right about the figures.
// `lineHeight` is the line box the box's own text is set in, which is the unit a box that holds a value may grow by: a value that wraps adds whole lines, and a box that grew by part of one resized rather than wrapped. It is `null` when the browser reports `normal`, because no length was declared to compare against.
// `mayGrow` is true only of a leaf box that holds a value or one of the panel's sentence slots, because those are the two things an answer fills: a value's box is the nearest line a wait stands in, and a sentence slot is the element the walk records without descending into it. Every other box keeps its exact height, and a box that may grow is held to whole lines — so the freedom is the lines a landed value wrapped into, never a resize that happens to be on the same path.
export type PanelBox = {
	readonly tag: string
	readonly depth: number
	// The element's class list, carried so a case can name the box that grew rather than only its tag and position.
	readonly classes: string
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
	readonly lineHeight: number | null
	// The space the box takes above and below itself, which travels down to the boxes after it exactly as its own height does: the read region carries the panel's step between itself and the fields above it, and a region with nothing to announce is clipped out of the flow with no margin at all, so a sentence landing in one moves everything below it by its lines and that step together.
	readonly marginTop: number
	readonly marginBottom: number
	// The row gap this box lays its own children out with, which a child that comes into the flow takes one of: a container that gains a child between two others also gains the gap around it, and that is space the boxes below travel down by.
	readonly rowGap: number
	readonly text: string
	readonly block: boolean
	// Whether the box may grow at all: a leaf that holds a value, one of the panel's sentence slots, or the panel's read region, because those are the three things an answer fills.
	readonly mayGrow: boolean
	// Whether the box is one of the panel's sentence slots, whose text the answer states rather than a value's wait it replaces: a desktop width has room for every sentence the fixtures state, so only a value's own wrap may grow a box there.
	readonly slot: boolean
	// Whether the box is in the flow at all: the read region of a panel with no line to announce is clipped out of it by the stylesheet, so it reserves no room and a landing that gives it a sentence takes the room that sentence needs rather than growing a box that was already there.
	readonly flow: boolean
}

export type PanelGeometry = readonly PanelBox[]

// The skeleton and the geometry are read in the page, off the rendered subtree, so a case compares what the browser was given rather than the view nodes that produced it.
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
		const elements: { tag: string; depth: number; id: string; classes: string; attributes: string; text: string; awaits: boolean; slot: boolean; sentence: boolean; inner: string[] }[] = []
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
				slot,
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

// Every box the rendered subtree carries, in the skeleton's own order and with the same two exclusions, so a case compares the geometry of the elements it compared the shape of: a spinner is not measured because a landing removes it, and a sentence slot is measured as one box because its own composition is text.
// A box holds a value when a wait stands in the line it lays out, which is the nearest block ancestor of a spinner and the box that takes the lines the value wraps to: a container with a block child of its own is measured by the container rule instead, so only a leaf states `mayGrow`.
export async function panelGeometry(panel: Locator): Promise<PanelGeometry> {
	return panel.evaluate((root) => {
		const round = (value: number): number => Math.round(value * 100) / 100
		const scrollX = window.scrollX
		const scrollY = window.scrollY
		const isInline = (element: Element): boolean => window.getComputedStyle(element).display.startsWith('inline')
		const hasSpinner = (element: Element): boolean => element.querySelector('.spinner') !== null
		// The box that holds a value is the deepest one whose own line the wait stands in: a block child holding the wait is that child's line rather than this one's, while an inline child is a run of text inside this line.
		const holdsValue = (element: Element): boolean =>
			hasSpinner(element) && ![...element.children].some((child) => !child.classList.contains('spinner') && !isInline(child) && hasSpinner(child))
		const boxes: { tag: string; depth: number; classes: string; x: number; y: number; width: number; height: number; lineHeight: number | null; marginTop: number; marginBottom: number; rowGap: number; text: string; block: boolean; mayGrow: boolean; slot: boolean; flow: boolean }[] = []
		const walk = (element: Element, depth: number): void => {
			if (element.classList.contains('spinner')) return
			const box = element.getBoundingClientRect()
			const style = window.getComputedStyle(element)
			const lineHeight = Number.parseFloat(style.lineHeight)
			const text = [...element.childNodes]
				.filter((node) => node.nodeType === Node.TEXT_NODE)
				.map((node) => (node.textContent ?? '').trim())
				.join('')
			const slot = element.classList.contains('panel__slot')
			boxes.push({
				tag: element.tagName.toLowerCase(),
				depth,
				classes: element.className,
				x: round(box.x + scrollX),
				y: round(box.y + scrollY),
				width: round(box.width),
				height: round(box.height),
				lineHeight: Number.isNaN(lineHeight) ? null : round(lineHeight),
				marginTop: round(Number.parseFloat(style.marginTop)),
				marginBottom: round(Number.parseFloat(style.marginBottom)),
				rowGap: round(Number.parseFloat(style.rowGap)),
				text,
				block: !isInline(element),
				mayGrow: slot || element.classList.contains('status') || holdsValue(element),
				slot,
				flow: style.position !== 'absolute',
			})
			if (slot) return
			for (const child of element.children) walk(child, depth + 1)
		}
		walk(root, 0)
		return boxes
	})
}

function outline(skeleton: PanelSkeleton): readonly string[] {
	return skeleton.map((element) => `${'  '.repeat(element.depth)}${element.tag}${element.id === '' ? '' : `#${element.id}`}${element.attributes === '' ? '' : ` ${element.attributes}`}`)
}

// The class lists a landing may change, each naming the element, the element it must sit inside, and the reason the change is intended rather than a restyle the comparison should catch.
// Every other element keeps the class list it had while its read ran, so a slot whose sentence turned into a refusal, a value that became an error's line, or a box that swapped its kind fails here instead of passing on a comparison of tags alone.
// The one entry is a `span` inside the wallet bar's connected-as line, moving from `panel__address` to no class: that line prints the account in the monospaced face the class carries and the name its lookup resolved in the page's prose face, so the face follows the one value the element holds rather than the element being replaced when the answer arrives (docs/STYLE.md, section 6.8). Its tag, depth, order and box are the same in both states, and the rest of this comparison holds them.
// The `within` is what keeps the entry from covering another surface: a `span` that lost that class anywhere else — in a panel's sentence, in a record row — is a restyle this comparison reports.
type LandingClassChange = { readonly tag: string; readonly from: string; readonly to: string; readonly within: string }

export const LANDING_CLASS_CHANGES: readonly LandingClassChange[] = [{ tag: 'span', from: 'panel__address', to: '', within: 'wallet-bar__account' }]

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

// The invariant a landed read has to keep: the same elements, at the same depth, in the same order, the same class lists but the ones a landing intends, every element's `role` and `aria-*` where they were, the same controls carrying the same attributes but the ones the datum travels in, and inside a sentence slot the same elements again.
// The text is not compared, because the answer is what the text says; what is compared is where the text can appear, which is a slot that stated a wait of its own, one of the panel's sentence slots or the read region — a value that landed in a place none of those held is an element inserted with the answer.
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
		// A sentence slot's own children, which the outline does not reach: the slot is compared as the box a sentence lands in, and the elements the sentence is built from are compared here.
		expect(element.inner, `${what}: the ${element.tag} at ${index} holds the elements it held while its read ran, in the same order`).toEqual(prior.inner)
		if (prior.text !== '' || element.text === '') continue
		expect(prior.awaits || prior.sentence, `${what}: the ${element.tag}${element.id === '' ? '' : `#${element.id}`} value appeared where neither a wait nor a sentence slot stood`).toBe(true)
	}
}

// The indexes of each box's direct element children: the sequence is depth first, so a box's children follow it at one greater depth until the sequence returns to the box's own.
function directChildren(boxes: PanelGeometry): readonly (readonly number[])[] {
	const children: number[][] = boxes.map(() => [])
	const open: number[] = []
	for (const [index, box] of boxes.entries()) {
		while (open.length > 0 && (boxes[open[open.length - 1] ?? 0]?.depth ?? 0) >= box.depth) open.pop()
		const parent = open[open.length - 1]
		if (parent !== undefined) children[parent]?.push(index)
		open.push(index)
	}
	return children
}

// The box a box was laid out in, read off the same depth-first order as its children: the nearest box before it at a smaller depth.
function parentIndexOf(boxes: PanelGeometry, index: number): number | undefined {
	const depth = boxes[index]?.depth ?? 0
	for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
		if ((boxes[candidate]?.depth ?? 0) < depth) return candidate
	}
	return undefined
}

// Every box the panel rendered before the answer landed, compared with the box the same element has once it has: the sequence is the skeleton's, so a box is compared against the element that stood in its place.
// A box may not change its kind: an inline run that became a block is the layout moving whoever is right about the figures, and so is the reverse, so the check is made for every box rather than only for the blocks the rest of the comparison measures.
// A block box keeps its position and its size: every slot reserved the room its ordinary value takes, so a landing that fills one pushes nothing down, pulls nothing up and resizes nothing.
// A container is held to its rows instead, the panel root included: it may grow only by what the rows it holds grew, which is how the growth of the one slot an exceptional sentence fills reaches the panel's own height and stops there.
// An inline box is held to its own kind and nothing more: the words around it change length when the answer lands, and a run of text inside a line is that sentence's composition rather than the panel's layout.
// The one escape is the exceptional sentence — a refusal, a mismatch, an error, or a state sentence longer than the ordinary one — which lands in a slot that reserved a single line of its own type: that leaf may grow by whole line boxes and may never shrink, the boxes below it travel down by exactly that growth, and nothing above it moves.
// The escape is the case's to expect rather than the comparator's to permit quietly, so the boxes that took it are returned with the element's own label: the ordinary path asserts an empty list (`expectNoMovement`) and an exceptional landing names the one slot it expects (`expectSlotGrowth`).
export type GeometryGrowth = {
	readonly tag: string
	readonly depth: number
	readonly reserved: number
	readonly landed: number
	// The element's tag and classes, so a case asserts on the slot it expects to grow rather than on an index.
	readonly label: string
}

export function expectSameGeometry(before: PanelGeometry, after: PanelGeometry, what: string): readonly GeometryGrowth[] {
	expect(after.map((box) => box.tag), `${what}: the panel measures the elements it measured while its read was in flight`).toEqual(before.map((box) => box.tag))
	const children = directChildren(after)
	// The height a box reserved is the height it had while its read ran, and nothing for a box that was clipped out of the flow and takes room once its sentence lands: a region with no line to announce takes no room, so the sentence that gives it one is the whole of what it grows by rather than a change on top of a one-pixel box.
	// A box that is out of the flow in both readings reserved the room it has, which is why the heading every panel carries — clipped, constant, and never a box the answer fills — keeps its height here.
	const reservedAt = (index: number): number => {
		const prior = before[index]
		const box = after[index]
		if (prior === undefined) return 0
		if (!prior.flow && box !== undefined && box.flow) return 0
		return prior.height
	}
	const growthAt = (index: number): number => (after[index]?.height ?? 0) - reservedAt(index)
	// The space a box takes from the boxes below it: the height it grew by, any margin it gained or lost with it, and — for a box that comes back into the flow — the gap its parent lays out around it, which that parent had no room for while the box was clipped.
	// All three are read off the same two readings, so a box that gained one is the same movement as one that gained a line, and a box that lost one is caught by the same rule that forbids a box losing height.
	const pushAt = (index: number): number => {
		const prior = before[index]
		const box = after[index]
		if (prior === undefined || box === undefined) return 0
		const enteredFlow = !prior.flow && box.flow
		const parent = parentIndexOf(after, index)
		const gap = enteredFlow && parent !== undefined ? (after[parent]?.rowGap ?? 0) : 0
		return Math.max(growthAt(index), 0) + (box.marginTop - prior.marginTop) + (box.marginBottom - prior.marginBottom) + gap
	}
	const hasBlockChild = (index: number): boolean => (children[index] ?? []).some((child) => after[child]?.block === true)
	// The rows a box's direct block children were laid out in, in the order the children are laid out, each with the space its tallest child takes: children whose tops agreed shared a flex row, and a child that was clipped out of the flow has a row of its own, because it was laid out nowhere and the flow places it where the sequence reaches it.
	const rowsOf = (index: number): readonly { readonly children: readonly number[]; readonly push: number }[] => {
		const rows: { children: number[]; push: number; y: number }[] = []
		let current: { children: number[]; push: number; y: number } | null = null
		for (const child of children[index] ?? []) {
			if (after[child]?.block !== true) continue
			const prior = before[child]
			if (prior === undefined || !prior.flow) {
				current = null
				rows.push({ children: [child], push: Math.max(pushAt(child), 0), y: prior?.y ?? 0 })
				continue
			}
			if (current === null || Math.abs(current.y - prior.y) > 0.5) {
				current = { children: [], push: 0, y: prior.y }
				rows.push(current)
			}
			current.push = Math.max(current.push, Math.max(pushAt(child), 0))
			current.children.push(child)
		}
		return rows
	}
	// The space every row above this box takes, which is the distance a grown slot pushes it down: a box in a row that grew travels down by that row, a box beside it in the same row does not, and a box in a later row travels down by every row before it.
	const rowsAbove = (parent: number, child: number): number => {
		let total = 0
		for (const row of rowsOf(parent)) {
			if (row.children.includes(child)) return total
			total += row.push
		}
		return total
	}
	const shifts = new Map<number, number>()
	const shiftOf = (index: number): number => {
		const known = shifts.get(index)
		if (known !== undefined) return known
		const parent = parentIndexOf(after, index)
		const value = parent === undefined ? 0 : shiftOf(parent) + rowsAbove(parent, index)
		shifts.set(index, value)
		return value
	}
	// The heights, read from the deepest box up so a container is held to the growths its own boxes took: a leaf keeps its height unless it holds a value or a sentence that outgrew its reservation.
	const grown: GeometryGrowth[] = []
	for (let index = after.length - 1; index >= 0; index -= 1) {
		const box = after[index]
		const prior = before[index]
		if (box === undefined || prior === undefined || !box.block) continue
		const where = `${what}: the ${box.tag} at ${index}`
		const growth = box.height - reservedAt(index)
		expect(growth, `${where} has not lost height`).toBeGreaterThanOrEqual(-0.5)
		if (hasBlockChild(index)) {
			// A container is held to its rows, and to the lines of its own text: the read region answers for two systems in two lines and also states the fault of a failed round after them, so a container's growth is its rows' growth plus whole lines it holds itself.
			// A container's own lines are reported like any other growth, so the case that expects one names the box it grew: the Reverse tab's two value lines are rows of the region and grow it by their own height, and a sentence the region states after them is that region's own growth.
			const contents = rowsOf(index).reduce((sum, row) => sum + Math.max(row.push, 0), 0)
			const own = growth - contents
			expect(own, `${where} has not lost height`).toBeGreaterThanOrEqual(-0.5)
			if (own <= 0.5) continue
			expect(prior.mayGrow || box.mayGrow, `${where} grew, and neither it nor its slot holds a value or a sentence that could need another line`).toBe(true)
			expect(wholeLineBoxes(own, prior.lineHeight ?? box.lineHeight), `${where} grew by whole line boxes of its own text, because a sentence that landed wrapped rather than the box resizing`).toBe(true)
			grown.push({ tag: box.tag, depth: box.depth, reserved: reservedAt(index), landed: box.height, label: labelOf(box) })
			continue
		}
		if (growth <= 0.5) continue
		expect(prior.mayGrow || box.mayGrow, `${where} grew, and neither it nor its slot holds a value or a sentence that could need another line`).toBe(true)
		expect(wholeLineBoxes(growth, prior.lineHeight ?? box.lineHeight), `${where} grew by whole line boxes, because a value or a sentence that landed wrapped rather than the box resizing`).toBe(true)
		grown.push({ tag: box.tag, depth: box.depth, reserved: reservedAt(index), landed: box.height, label: labelOf(box) })
	}
	// The positions, read from the shallowest box down: with no box above it grown, every box is exactly where it was.
	for (const [index, box] of after.entries()) {
		const prior = before[index]
		if (prior === undefined) continue
		const where = `${what}: the ${box.tag} at ${index}`
		expect(box.block, `${where} is a ${prior.block ? 'block' : 'run of text inside a line'} while its read runs and must stay one`).toBe(prior.block)
		if (!box.block) continue
		// A box the stylesheet had clipped out of the flow had no size or position to keep: the sentence that brings it back is the growth this case names, and the boxes below it are held to that growth by the rows above them.
		if (!prior.flow) continue
		expect(Math.abs(box.x - prior.x), `${where} has not moved sideways`).toBeLessThanOrEqual(0.5)
		expect(Math.abs(box.width - prior.width), `${where} is the width it was`).toBeLessThanOrEqual(0.5)
		expect(Math.abs(box.y - (prior.y + shiftOf(index))), `${where} sits exactly where it sat while its read ran`).toBeLessThanOrEqual(0.5)
	}
	return grown
}

// An element's tag and its classes, which is how a case names the box that grew rather than an index that any element added above it would shift.
function labelOf(box: PanelBox): string {
	const classes = box.classes.split(' ').filter((name) => name !== '').join('.')
	return classes === '' ? box.tag : `${box.tag}.${classes}`
}

// The same label read off a locator, so a case names the slot by its own element rather than by a string it restates.
export async function boxLabel(locator: Locator): Promise<string> {
	return locator.evaluate((element) => {
		const classes = (element.getAttribute('class') ?? '').split(' ').filter((name) => name !== '').join('.')
		return classes === '' ? element.tagName.toLowerCase() : `${element.tagName.toLowerCase()}.${classes}`
	})
}

// The ordinary path's rule, asserted on its own so neither half of the rule can drift: a landing on the path a reader takes for a normal name moves nothing at all.
// No block box grows or shrinks, no box moves, and the panel's own box keeps its height.
export function expectNoMovement(before: PanelGeometry, after: PanelGeometry, what: string): void {
	const grown = expectSameGeometry(before, after, what)
	expect(grown.map((box) => box.label), `${what}: no box grew on the ordinary path`).toEqual([])
	expect(Math.abs((after[0]?.height ?? 0) - (before[0]?.height ?? 0)), `${what}: the panel's own height is unchanged`).toBeLessThanOrEqual(0.5)
}

// The exceptional path's rule, asserted the same way: a sentence lands in the one slot that carries it, that slot is the only box that may take room for it, and it takes whole line boxes.
// A sentence short enough to fit the line its slot reserved grows nothing at all, so the set may hold that slot and nothing else; the comparator holds everything above it still.
// The slot is named by its tag and classes, which is the label `boxLabel` reads off the element, so a case states which element took the room.
export function expectSlotGrowth(before: PanelGeometry, after: PanelGeometry, what: string, slot: string): readonly GeometryGrowth[] {
	return expectSlotsGrowth(before, after, what, [slot])
}

// The same rule for a landing that states more than one sentence: the boxes that may take room are the slots the case names, each takes whole line boxes, and nothing else moves.
// The far end of the page is a state with two of them — the Reverse panel's region states a failed round's fault and the alert slot beside it states the retry — so the comparison has to be able to name a set rather than one element.
export function expectSlotsGrowth(before: PanelGeometry, after: PanelGeometry, what: string, slots: readonly string[]): readonly GeometryGrowth[] {
	const grown = expectSameGeometry(before, after, what)
	const elsewhere = grown.filter((box) => !slots.includes(box.label)).map((box) => `${box.label} grew ${box.landed - box.reserved}`)
	expect(elsewhere, `${what}: only the ${slots.join(' and ')} may take room for the sentence that landed`).toEqual([])
	return grown
}

// A box that holds a value or a sentence grows by whole lines when the text that landed wraps, so the growth is a multiple of the line box its own text is set in: a fraction over is a box that changed size rather than one whose text took another line.
// A box that gained no height passes whatever the line height is, which is what lets a read whose value fits the one line it reserved compare equal; a box the browser reports no line height for may only keep its own height.
function wholeLineBoxes(growth: number, lineHeight: number | null): boolean {
	if (growth <= 0.5) return true
	if (lineHeight === null || !Number.isFinite(lineHeight) || lineHeight <= 0) return false
	const lines = growth / lineHeight
	return Math.abs(lines - Math.round(lines)) <= 0.5 / lineHeight
}

export async function emitWalletEvent(page: Page, event: 'accountsChanged' | 'chainChanged' | 'disconnect', payload: unknown): Promise<void> {
	await page.evaluate(([eventName, eventPayload]) => {
		window.__mockWallet.emit(eventName ?? '', eventPayload)
	}, [event, payload] as const)
}

// Replaces the scripted answers mid-test, which is how a case moves a price or a balance under the app without reloading the page.
// The account and chain the wallet reports are left as they are.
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

// Releases every receipt read the script held: the sent transaction is still unmined from the app's point of view, so the flow resumes from its poll loop.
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

// The answers a record-editor read needs: the node's own resolver, the records the resolver holds, the dry run that decides permission, and the setters the write is planned from.
// Records are matched by exact calldata where a test needs a specific key or node to answer differently, because the mock matches a selector for everything else.
export type RecordsFixture = {
	readonly node: string
	readonly resolver?: string
	readonly registryOwner?: string
	// The account the wrapper reports for the node when `registryOwner` is the wrapper itself, which is the one read a wrapped name's ownership adds.
	readonly wrappedOwner?: string
	readonly ancestorResolver?: { readonly node: string; readonly resolver: string }
	// `exactOptionalPropertyTypes` reads an optional property as one that may be absent, not one that may hold `undefined`, so the explicit `| undefined` is what lets `records.spec.ts` remove the default address record with `ethAddress: undefined`.
	readonly ethAddress?: string | undefined
	readonly coinBytes?: string
	// One coin's own answer, keyed by coin type, which is what lets a fixture make one curated coin hold a value while the others read empty.
	readonly coinAnswers?: Readonly<Record<string, string>>
	readonly texts?: Readonly<Record<string, string>>
	readonly contenthash?: string
	readonly canWrite?: boolean
	readonly writeRevertReason?: string
	// The status ENSv2's `.eth` registry answers for the name's labelhash: `2` is a name registered in ENSv2, and `'revert'` is a registry that refuses the read.
	readonly ensV2Status?: bigint | 'revert'
	// When set, the resolver's record getters answer `0x` rather than the output their functions declare, which is what an `.eth` resolver this app cannot drive answers: the read layer classifies it as unknown rather than as a permission refusal.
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
	// An `.eth` name the migration check cannot classify is read exactly as it was, so an editor fixture that says nothing about the check answers it as a premigrated name.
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
	// The permission dry run is the editor's own setText write, so a read-only fixture reverts that exact calldata; the setters keep their plain success answers so a fixture that only refuses writes still reads its records.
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
	// A wrapped name's registry owner is the wrapper, so the ownership read goes on to ask the wrapper for the node's holder: the wrapper keys a name by `uint256(namehash(fullName))`, which is the node itself (docs/RESEARCH.md, section 11).
	// The answer is keyed by exact calldata, so a gwei `ownerOf` for a token id cannot be answered by this line and a wrapped fixture cannot pass on an unwrapped name's answer.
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

// The `.gwei` record store is `NameNFT` itself, so these answers are keyed by the token id and every record getter is matched by its own selector: the two systems' fixtures share no selector, which is what keeps an `.eth` test from passing against a `.gwei` answer.
// The ETH address is the one row answered by exact calldata, because `NameNFT` reads it through the multicoin getter at coin type 60 alongside every other coin.
export type GweiRecordsFixture = {
	readonly tokenId: bigint
	readonly expiry: bigint
	readonly owner?: string
	// `exactOptionalPropertyTypes` reads an optional property as one that may be absent, not one that may hold `undefined`, so the explicit `| undefined` is what lets a spec remove the ETH address record.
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

// What a primary-name read needs: the `.eth` reverse record the registry points at, and the `.gwei` reverse record `NameNFT` answers, each with the answer that confirms it.
// Every answer is scripted by exact calldata, so a name the fixture does not mention has no reverse record and no forward record rather than a plausible one.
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

// The `.eth` name the panel is asked to set: the address record its first step writes, the resolver the registry reports for it, the account that holds it, and whether its resolver refuses this account's write.
// `forward` unset answers the connected account, which is the name this app has already confirmed; `ZERO_ADDRESS` is a record that was never set.
// `resolver` is scripted rather than fixed because the registry's answer for a name can move between the panel's read and the click, which is what the write path's own re-read is for.
export type EthPrimaryTargetFixture = {
	readonly name: string
	readonly forward?: string | undefined
	readonly resolver?: string | undefined
	readonly owner?: string | undefined
	readonly refusesWrite?: boolean | undefined
	// When set, the resolver's forward getters answer `0x` while its setters answer, so the permission read succeeds and the forward read is the one this app cannot make.
	readonly undriveableForward?: boolean | undefined
}

// The `.gwei` name the panel is asked to set, and the state its own setter is judged against: the expiry the read classifies, the fee the status read prices it with, and the ETH address record its first step writes.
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
	// Both primary-name setters answer their dry run as a success, and the transaction the wallet is asked to sign is what a spec asserts.
	// The address step's setter is the record editor's own permission probe and the executor's simulation of the same call, so a resolver that refuses a record write refuses it here too.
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

	// A block-specific answer outranks the general one and an exact-calldata answer outranks a selector-wide one, so a replay at a mined block or one record key answers differently without depending on the order the test listed them in.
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
