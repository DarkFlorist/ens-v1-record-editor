import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { namehash } from '../../src/ens/names.js'
import { DEFAULT_OWNER, FIXTURE_ACCOUNT, FIXTURE_BLOCK_TIMESTAMP_SECONDS, FIXTURE_NAME, FIXTURE_URL_TEXT, NAME_WRAPPER_ADDRESS, boxLabel, everyTabsCalls, expectNoMovement, expectSameSkeleton, expectSlotGrowth, expectSlotsGrowth, gweiRecordsRpcScript, gweiRpcScript, installMockWallet, openTab, panelGeometry, panelSkeleton, primaryName, primaryRpcScript, releaseCalls, scriptWallet, settledRequestLog, submitName, tabPanel, walletScript } from './harness.js'
import type { EthRenewalFixture, MockWalletScript, PrimaryFixture, RecordsFixture, TabLabel } from './harness.js'
import { formatAddress } from '../../src/ui/address.js'
import { formatCoinAddress } from '../../src/ens/coins.js'
import type { Hex } from '../../src/ens/addresses.js'

// A read lands in a panel that was already laid out, and the page states two rules about what that landing may move.
// The ordinary path moves nothing: every value slot reserved the room its own datum takes, so a normal name's answer changes text and no box at all.
// An exceptional sentence may grow the one slot that carries it, by whole line boxes, and may move nothing above it: a refusal, a mismatch or a longer state sentence is a sentence the reader asked for, not a layout the page chose.
// Each case holds every chain call the scripted wallet receives, captures the panel while its read is in flight, releases the calls and captures the same panel once the answer has landed.

const TABS_IN_ORDER: readonly TabLabel[] = ['Renew', 'Reverse', 'Records']
// The windows the page is argued against: the wide one, the 1600 CSS px width a full-screen window gives it, the narrow one, the 320 CSS px width the narrow band's reservations are sized against, and the 300 CSS px floor the document keeps below that.
// The floor and the widest window are measured because the reservations are argued against them too: the page keeps 300 CSS px of column whatever the window does, and every record row takes the whole width of its group, so the same row is wider at 1600 than it is at 1280.
const VIEWPORTS: readonly { readonly label: string; readonly width: number; readonly height: number }[] = [
	{ label: 'at 1280×900', width: 1280, height: 900 },
	{ label: 'at 1600×900', width: 1600, height: 900 },
	{ label: 'at 360×640', width: 360, height: 640 },
	{ label: 'at 320×640', width: 320, height: 640 },
	{ label: 'at 300×640', width: 300, height: 640 },
]
const GWEI_NAME = 'alice.gwei'
// The published IPFS CID's ENSIP-7 bytes: the one record whose landed line adds nothing, because the box shows the CID and the hint beneath it would repeat it.
const IPFS_BYTES = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
// A curated coin the fixture answers with a value, beside the curated coins it answers nothing for: the row that fills and the row that keeps its place holding nothing are the two the landing has to hold.
// The value lands in the row in the form the coin's own decoder prints, so the bytes are the fixture's and the text is the same formatter's.
const BTC_BYTES: Hex = `0x00${'11'.repeat(20)}`
const BTC_TEXT = formatCoinAddress(0n, BTC_BYTES)
const UNSET_COIN_ROW = 'record-address-2-current'
const IPFS_DISPLAY = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const NOW = 1_795_840_839n
const DAY = 86_400n
const EXPIRY = NOW + 400n * DAY
// An expiry far enough behind the fixture block that the name is past its grace period: the state a `.gwei` name is in when this page will neither renew it nor set it as a primary name.
const EXPIRED = NOW - 400n * DAY
// A name ten days into its grace period, which is the longest ordinary state sentence either system states: the renewal contract's remaining grace has to agree with the expiry arithmetic to the second, and the mock's block timestamp is the clock both sides read.
const GRACE_EXPIRY = FIXTURE_BLOCK_TIMESTAMP_SECONDS - 10n * DAY
const GRACE_REMAINING_SECONDS = 7_776_001n - 10n * DAY
const FEE_WEI = 1_000_000_000_000_000n
// Six figures of USDC in base units: the balance line's longest ordinary figure, which takes two lines in a narrow column where a smaller balance takes one.
const SIX_FIGURE_BALANCE_UNITS = 123_456_780_000n
// A curated text record longer than the line a row reserves, which is a value only the reader can size: this value is the escape that takes more.
const LONG_TEXT_VALUE = 'A curation note the record holder wrote, long enough to run past the one line the row reserves and well past the room its one reserved line allows, so the row that states it takes the lines it needs.'
// A label at the length a curated name's longest real label reaches, short of the 63 characters a `.eth` label may hold: the label that would also wrap the wallet bar's own line in a narrow column, which is a different surface's reservation.
const LONG_REVERSE_LABEL = 'a'.repeat(40)
const BALANCE_WEI = 20_000_000_000_000_000_000n
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

// The account a record points at when it is not the connected one: the Reverse tab's mismatch is about exactly that gap.
const OTHER_ACCOUNT = DEFAULT_OWNER

type PageFixtures = {
	readonly renewal?: Partial<EthRenewalFixture>
	readonly records?: Partial<RecordsFixture>
	readonly primary?: Partial<PrimaryFixture>
}

// The whole page's reads for one `.eth` name, with the fixtures that make a landing visible in every slot: a content hash whose hint adds nothing once it lands, and an account whose own names are set in both systems.
// A single submit starts all three tabs' reads, so every tab is scripted rather than only the one a case reads: an unanswered read fails the wallet instead of holding it.
function ethTabsScript(fixtures: PageFixtures = {}): MockWalletScript {
	const renewal: EthRenewalFixture = { expiry: EXPIRY, blockTimestampSeconds: NOW, quoteUnits: 1_000_000n, balanceUnits: 20_000_000n, allowanceUnits: 0n, ...fixtures.renewal }
	const records: RecordsFixture = { node: namehash(FIXTURE_NAME), ethAddress: FIXTURE_ACCOUNT, coinAnswers: { '0': BTC_BYTES }, texts: { url: FIXTURE_URL_TEXT }, contenthash: IPFS_BYTES, canWrite: true, ...fixtures.records }
	const primary: PrimaryFixture = primaryName({ gweiName: GWEI_NAME, ethTarget: { name: FIXTURE_NAME, forward: FIXTURE_ACCOUNT }, ...fixtures.primary })
	return walletScript(everyTabsCalls(renewal, records, primary))
}

// The same page for a `.gwei` name, where the other system answers every read: the renewal is priced by the contract that holds the name, the records are that token's own, and neither the registry nor a resolver answers anything.
// The one expiry is passed to all three fixtures because the three reads ask the same token the same question, and a fixture that answered differently from its neighbour would be measuring the mock rather than the panel.
function gweiTabsScript(expiry: bigint = EXPIRY): MockWalletScript {
	return {
		accounts: [FIXTURE_ACCOUNT],
		chainId: '0x1',
		blockNumber: '0x1900000',
		blockTimestamp: `0x${NOW.toString(16)}`,
		balanceWei: `0x${BALANCE_WEI.toString(16)}`,
		calls: [
			...gweiRpcScript({ expiry, blockTimestampSeconds: NOW, feeWei: FEE_WEI, balanceWei: BALANCE_WEI, owner: FIXTURE_ACCOUNT }),
			...gweiRecordsRpcScript({ tokenId: BigInt(namehash(GWEI_NAME)), expiry, owner: FIXTURE_ACCOUNT, ethAddress: FIXTURE_ACCOUNT, texts: { url: FIXTURE_URL_TEXT }, contenthash: IPFS_BYTES }),
			...primaryRpcScript(primaryName({ gweiName: GWEI_NAME, gweiOwner: FIXTURE_ACCOUNT, gweiTarget: { name: GWEI_NAME, expiry, owner: FIXTURE_ACCOUNT, forward: FIXTURE_ACCOUNT } })),
		],
	}
}

// What the tab renders once its read has landed, stated per panel so a case cannot pass on a read that failed: an answer that never arrived leaves the slots as they were, and a skeleton compared with itself would agree with itself.
// The coin value is the one record whose landed line the fixture decides: the `.eth` read answers its Bitcoin row with a value and its other coins nothing, while the `.gwei` read answers no coin at all, so the row is on the panel in both and holds what that read gave it.
async function expectLanded(page: Page, tab: TabLabel, coin: string | null = null): Promise<void> {
	const panel = tabPanel(page, tab)
	await expect(panel.locator('.spinner')).toHaveCount(0)
	if (tab === 'Renew') {
		await expect(panel.locator('p.status')).toHaveText(/^Active: expires/)
		return
	}
	if (tab === 'Reverse') {
		await expect(panel.locator('p.status .status__line')).toHaveText([/^\.gwei primary name: /, /^\.eth primary name: /])
		return
	}
	// Every record the read answers lands in the box that edits it, and the content hash's hint line stays on the panel holding nothing: the CID the box shows is the whole of what that line would add.
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue(FIXTURE_URL_TEXT)
	await expect(panel.getByLabel('Content hash')).toHaveValue(IPFS_DISPLAY)
	await expect(panel.locator('#record-contenthash-current')).toHaveText('')
	// The curated coin row holds the value its read answered, empty included, and every coin row is on the panel either way: no row arrives with the answer.
	await expect(panel.locator('#record-address-0')).toHaveValue(coin ?? '')
	await expect(panel.locator('#record-address-0-current')).toHaveText(coin === null ? '' : `On chain: ${coin}`)
	await expect(panel.locator(`#${UNSET_COIN_ROW}`)).toHaveText('')
}

// One panel of one name's page, read twice: while the wallet holds every call the tab's read makes, and once it has answered.
// `growth` is the rule the landing is held to: `'none'` for the ordinary path, and the selector of the one slot an exceptional sentence grows, whose own tag and classes name it in the assertion.
// The `landed` check is the case's own statement of what the answer looks like, and it runs before the second capture so a read that never landed fails the case rather than agreeing with itself.
async function expectLayoutHolds(page: Page, viewport: (typeof VIEWPORTS)[number], name: string, script: MockWalletScript, tab: TabLabel, landed: (panel: Locator) => Promise<void>, growth: 'none' | { readonly selector: string }): Promise<void> {
	await page.setViewportSize({ width: viewport.width, height: viewport.height })
	await installMockWallet(page, { ...script, holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, name)
	await openTab(page, tab)
	const panel = tabPanel(page, tab)
	await expect(panel).toBeVisible()

	// The read is in flight, and the panel states the wait in the slots the answer fills: the marks are what is on the page in the values' place.
	await expect(panel.locator('.spinner').first()).toBeVisible()
	const skeletonBefore = await panelSkeleton(panel)
	const geometryBefore = await panelGeometry(panel)
	expect(skeletonBefore.some((element) => element.awaits), 'the panel states the wait while its read runs').toBe(true)

	await releaseCalls(page)
	await landed(panel)
	// The connect's own lookup is released with the tab's read, and the wallet's log going quiet is what says both rounds have reported rather than only the first.
	await settledRequestLog(page)

	const what = `the ${tab} panel of ${name}`
	expectSameSkeleton(skeletonBefore, await panelSkeleton(panel), what)
	if (growth === 'none') expectNoMovement(geometryBefore, await panelGeometry(panel), what)
	else expectSlotGrowth(geometryBefore, await panelGeometry(panel), what, await boxLabel(panel.locator(growth.selector)))
}

// Each of the three tabs is read twice, once per system: a quote block and a record store are the two places the panels differ with the name's TLD, so a case that only read an `.eth` page would leave the other system's shapes unmeasured.
// These are the ordinary path, and every one of them asserts that the landing moves nothing: no block box changes size or position and the panel keeps its height.
const PAGES: readonly { readonly label: string; readonly name: string; readonly script: () => MockWalletScript; readonly coin: string | null }[] = [
	{ label: '.eth', name: FIXTURE_NAME, script: () => ethTabsScript(), coin: BTC_TEXT },
	{ label: '.gwei', name: GWEI_NAME, script: () => gweiTabsScript(), coin: null },
]

for (const viewport of VIEWPORTS) {
	for (const { label, name, script, coin } of PAGES) {
		for (const tab of TABS_IN_ORDER) {
			test(`the ${tab} panel lands a ${label} read without moving anything it already showed ${viewport.label}`, async ({ page }) => {
				await expectLayoutHolds(page, viewport, name, script(), tab, async () => {
					await expectLanded(page, tab, coin)
				}, 'none')
			})
		}
	}
}

// A wrapped name whose wrapper names no holder is an ordinary answer, not a failure: the owner row states the sentence it has for one, and that sentence is the row's one form the reservation does not hold.
// The row reserves what its two address forms take — one line at a wide window, three in a narrow column. The growth is the escape the comparator bounds, not a failure: the row is the only box that changes, it changes by whole lines, and the price block and both steps below it keep their height.
// The fixture's registry answer is the wrapper for both the renewal read and the Reverse tab's target read, so the two panels agree about who holds the name.
function noHolderScript(): MockWalletScript {
	return ethTabsScript({
		renewal: { owner: NAME_WRAPPER_ADDRESS, wrappedOwner: ZERO_ADDRESS },
		primary: { ethTarget: { name: FIXTURE_NAME, forward: FIXTURE_ACCOUNT, owner: NAME_WRAPPER_ADDRESS } },
	})
}

for (const viewport of VIEWPORTS) {
	test(`the Renew panel lands the no-holder sentence in the owner row it reserved ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, noHolderScript(), 'Renew', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			const owner = panel.locator('p.panel__owner')
			await expect(owner).toContainText('This name is wrapped, and the wrapper names no holder, so there is no owner to show.')
			// The row prints no account for a name that has none, and the span an account would land in is still the row's own element.
			await expect(owner.locator('span.panel__address')).toHaveText('')
		}, { selector: 'p.panel__owner' })
	})
}

// The Renew tab's read region holds one state sentence, and the three states an ordinary name can be in land there without moving the owner row, the price block or either step.
// A name in its grace period and a name that was never registered are the two longest of those sentences — 98 and 118 characters at the fixtures below — and the region reserves the lines they take in the bands below the step, three at 360 CSS px and four at 320.
// An active name's sentence takes one line at 360 and two at 320, so the reservation is longer than that one state needs: it is the two states beside it that decide the figure, and a name is in one of the three whatever its answer.
const ORDINARY_NAME_STATES: readonly { readonly label: string; readonly renewal: Partial<EthRenewalFixture>; readonly sentence: RegExp }[] = [
	{ label: 'an active name', renewal: {}, sentence: /^Active: expires / },
	{ label: 'a name in its grace period', renewal: { expiry: GRACE_EXPIRY, remainingGracePeriodSeconds: GRACE_REMAINING_SECONDS }, sentence: /^In its grace period: / },
	{ label: 'a name that was never registered', renewal: { expiry: 0n, isRenewable: false }, sentence: /^Not registered: / },
]

for (const viewport of VIEWPORTS) {
	for (const { label, renewal, sentence } of ORDINARY_NAME_STATES) {
		test(`the Renew panel lands the state sentence of ${label} without moving anything ${viewport.label}`, async ({ page }) => {
			await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal }), 'Renew', async (panel) => {
				await expect(panel.locator('p.status')).toHaveText(sentence)
				await expect(panel.locator('p.panel__owner')).toContainText('Owner: ')
				await expect(panel.locator('.steps__item')).toHaveCount(2)
			}, 'none')
		})
	}

	// A released name's sentence is the state sentence that runs past the reservation: it carries the state the name is in and the closure of ENSv1 registration both, at 162 characters.
	// That growth is permitted, and this is where the permission is bounded: the region is the only box whose size changes, it grows by whole lines, and the owner row, the price block and both steps keep the place they had.
	test(`the Renew panel lands a released name's sentence in its own region ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal: { expiry: EXPIRED, isRenewable: false } }), 'Renew', async (panel) => {
			await expect(panel.locator('p.status')).toHaveText(/^Released: /)
			await expect(panel.locator('p.panel__owner')).toContainText('Owner: ')
			await expect(panel.locator('.steps__item')).toHaveCount(2)
		}, { selector: 'p.status' })
	})

	// The balance is the reader's own figure rather than the name's state, so a wallet holding six figures is the ordinary path: the line that states it reserves the two lines such a balance wraps to in a narrow column, measured at 320 and at 360 CSS px, and lands without moving anything.
	test(`the Renew panel lands a six-figure USDC balance without moving anything ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal: { balanceUnits: SIX_FIGURE_BALANCE_UNITS } }), 'Renew', async (panel) => {
			await expect(panel.locator('p.quote__line--balance')).toHaveText(/^Your USDC balance: 123456\.78 USDC\.$/)
			await expect(panel.locator('.steps__item')).toHaveCount(2)
		}, 'none')
	})
}

// The states the panels reach when the answer refuses something: a refusal, a mismatch and a refused decision each land in a slot the panel already had, and the row, line or control the answer refuses keeps its place and takes `disabled` instead of leaving the page.
// Each slot reserved one line of its own type, so the sentence takes the room it needs and the case asserts exactly which box grew.
for (const viewport of VIEWPORTS) {
	test(`the Records panel lands a read that refuses the write without leaving the form ${viewport.label}`, async ({ page }) => {
		// The reverse read's own target fixture answers the same node's owner, so it names the same account the refusal does: the two reads of one name agree about who holds it.
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ records: { canWrite: false }, primary: { ethTarget: { name: FIXTURE_NAME, forward: FIXTURE_ACCOUNT, owner: OTHER_ACCOUNT } } }), 'Records', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			const refusal = panel.locator('p.banner.panel__slot')
			await expect(refusal).toContainText(`${FIXTURE_NAME} is owned by `)
			await expect(refusal.locator('span.panel__address').first()).toHaveText(formatAddress(OTHER_ACCOUNT))
			// The value the read answered is in the box that would edit it, and the box and every control the write would use are disabled rather than gone.
			await expect(panel.getByLabel('url', { exact: true })).toHaveValue(FIXTURE_URL_TEXT)
			await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
			await expect(panel.getByRole('button', { name: 'Save changed records' })).toBeDisabled()
			await expect(panel.getByRole('button', { name: 'Add text record' })).toBeDisabled()
			await expect(panel.locator('.records__group')).toHaveCount(3)
		}, { selector: 'p.banner.panel__slot' })
	})

	// A name whose address record points somewhere else is the one case the Reverse tab states a mismatch, and that sentence fills the paragraph the panel already holds above its two steps.
	test(`the Reverse panel lands a mismatch without moving its steps ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ primary: { ethTarget: { name: FIXTURE_NAME, forward: OTHER_ACCOUNT } } }), 'Reverse', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			const mismatch = panel.locator('p.panel__meta.panel__slot')
			await expect(mismatch).toContainText('not your account.')
			await expect(mismatch.locator('span.panel__address')).toHaveText(formatAddress(OTHER_ACCOUNT))
			await expect(panel.locator('.steps__item')).toHaveCount(2)
		}, { selector: 'p.panel__meta.panel__slot' })
	})

	// A `.gwei` name past its grace period is a name this page will not set at all, so the answer fills the banner slot above the steps — the same element the panel held empty while its round ran.
	test(`the Reverse panel lands a refusal in the slot it already holds ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, GWEI_NAME, gweiTabsScript(EXPIRED), 'Reverse', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			await expect(panel.locator('p.banner.panel__slot')).toContainText('is past its grace period')
			await expect(panel.locator('.steps__item')).toHaveCount(2)
			await expect(panel.getByRole('button', { name: 'Point' }).first()).toBeDisabled()
		}, { selector: 'p.banner.panel__slot' })
	})

	// The Reverse tab's two value lines reserve the lines an ordinary name takes, and a name is the reader's own data: a long label, or a name whose forward record points elsewhere and which the line therefore prints as disconnected, wraps past that reservation in a narrow column.
	// The growth is the escape the comparator bounds and the reservation is not raised to cover it: a 63-character label would take four lines at 320 CSS px, so reserving for the longest real value would spend three blank lines under every ordinary name.
	// The label below is 40 characters — long enough that the `.eth` line takes more than the one line the row reserves in a narrow column — so the case reads the wrap without also lengthening the wallet bar's own line, which is a different surface's reservation.
	test(`the Reverse panel lands a long disconnected name without moving anything above its lines ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ primary: { ethName: `${LONG_REVERSE_LABEL}.eth`, ethForwardAddress: OTHER_ACCOUNT } }), 'Reverse', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			// The account's `.gwei` name is the ordinary one this page's fixtures share, so the long name lands in the `.eth` line alone.
			await expect(panel.locator('p.status .status__line')).toHaveText([/^\.gwei primary name: /, /^\.eth primary name: a{40}\.eth \(disconnected\)$/])
			await expect(panel.locator('.steps__item')).toHaveCount(2)
		}, { selector: 'span.status__line:last-of-type' })
	})

	// A text record is the reader's own value and the one ordinary-path escape in the skeleton: the row reserves one line for a prose value, and a curation note longer than that line grows that row and nothing above it.
	// Every row is as tall as its own content and takes a line of its own, so the growth is the text row's line alone: the group's rows below it travel down by the lines this one took, and no other row changes height.
	test(`the Records panel lands a text record longer than its reserved line in that row alone ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ records: { texts: { url: LONG_TEXT_VALUE } } }), 'Records', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			await expect(panel.getByLabel('url', { exact: true })).toHaveValue(LONG_TEXT_VALUE)
			await expect(panel.locator('#record-text-url-current')).toHaveText(`On chain: ${LONG_TEXT_VALUE}`)
			// The rows the fixture answers nothing for keep their place and their empty line, so the growth is the one value's.
			await expect(panel.locator(`#${UNSET_COIN_ROW}`)).toHaveText('')
		}, { selector: '#record-text-url-current' })
	})

	// A refused renewal decision empties the block's figures and fills the refusal slot at its foot: the two steps under the block keep their place because every line the refusal emptied reserved its own line.
	test(`the Renew panel lands a refused decision without moving its steps ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal: { balanceUnits: 0n } }), 'Renew', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			await expect(panel.locator('section.quote p.error.panel__slot')).toContainText('holds less USDC than this renewal costs')
			// The figures a refused decision takes back are empty, and their lines are still on the panel holding their place.
			await expect(panel.locator('p.quote__total')).toHaveText('')
			await expect(panel.locator('.quote__line').first()).toHaveText('')
			await expect(panel.locator('.quote__line')).toHaveCount(3)
			await expect(panel.locator('.steps__item')).toHaveCount(2)
			for (const control of await panel.locator('.steps__button').all()) await expect(control).toBeDisabled()
		}, { selector: 'p.error.panel__slot' })
	})

	// The record rows are where the reserved line lives, so that reading is pinned on its own: every row keeps the height it had while its value was outstanding, whichever of them the answer fills.
	test(`every record row keeps its height while the read lands, the content-hash row included ${viewport.label}`, async ({ page }) => {
		await page.setViewportSize({ width: viewport.width, height: viewport.height })
		await installMockWallet(page, { ...ethTabsScript(), holdCalls: true })
		await page.goto('/')
		await page.getByRole('button', { name: 'Connect wallet' }).click()
		await expect(page.getByText('Connected as')).toBeVisible()
		await submitName(page, FIXTURE_NAME)
		await openTab(page, 'Records')
		const panel = tabPanel(page, 'Records')

		// While the read runs, the content hash row's line holds the wait: that is the state the landed row has to match.
		const hint = panel.locator('#record-contenthash-current')
		await expect(hint.locator('.spinner')).toHaveCount(1)
		const rowsBefore = await rowHeights(panel)
		const hintBefore = await boxOf(hint)
		expect(rowsBefore.length, 'the panel measures more than one row').toBeGreaterThan(1)

		await releaseCalls(page)
		await expectLanded(page, 'Records', BTC_TEXT)
		await settledRequestLog(page)
		// The line is still there and now holds nothing, which is the shape a row keeps its height with.
		await expect(hint).toHaveText('')
		const rowsAfter = await rowHeights(panel)

		expect(rowsAfter.length, 'the landing adds no row and drops none').toBe(rowsBefore.length)
		for (const [index, height] of rowsAfter.entries()) {
			const prior = rowsBefore[index]
			if (prior === undefined) continue
			expect(height, `row ${index + 1} is the height it was while its value was outstanding`).toBeCloseTo(prior, 1)
		}
		// The line keeps its own box, and the box sits where it sat: a line that wrapped past its reservation would have moved every row under it.
		const hintAfter = await boxOf(hint)
		expect(hintAfter.height, 'the hint line keeps its own box, holding nothing').toBeCloseTo(hintBefore.height, 1)
	})
}

// A full address is 42 characters with no break opportunity in it, which is the longest value a record row states: the probe below puts one into the box a row reserves and reads the lines that box has to hold.
const FULL_ADDRESS = `0x${'Ff'.repeat(20)}`

// The four widths that pin both boundaries of the address hint's bands, added to the case below rather than to `VIEWPORTS`, because that case reads one box the sheet sizes while each case over the list above pays for a whole landing: 490 CSS px is one pixel above the upper boundary, where the address is back on one line, and 489 is the boundary itself, the first width of the band that reserves two; 423 is one pixel above the lower boundary, where two lines are enough, and 422 is the boundary itself, the first width of the band that reserves three.
const ADDRESS_BAND_VIEWPORTS: readonly { readonly label: string; readonly width: number; readonly height: number }[] = [
	{ label: 'at 490×900', width: 490, height: 900 },
	{ label: 'at 489×900', width: 489, height: 900 },
	{ label: 'at 423×900', width: 423, height: 900 },
	{ label: 'at 422×900', width: 422, height: 900 },
]

// What an address row's value line reserves and what a full address takes in it, counted in line boxes rather than in pixels: the reservation is the sheet's own `min-height` over the line height it was measured in, and the lines are the ones a probe wraps to.
// The probe is appended beside the line rather than filled in: a fresh element carrying the row's own classes takes the width the row gives it, so the lines a full address takes are read off the same rule the row is laid out by, and the page's own nodes are left alone — a view that reconciles the subtree would not survive its children being replaced under it.
// The probe carries the address inside a `.panel__address` span, because that span is what carries the monospace face and the wrap rule a real address is set with, and the prefix is the one the row states beside it.
// The lines are counted from the text's own client rects, so the probe's `min-height` — the reservation being read — cannot stand in for the wrap it is read against.
type AddressLines = { readonly reserved: number; readonly rendered: number }

async function addressLines(anchor: Locator, address: string): Promise<AddressLines> {
	return anchor.evaluate((element, value) => {
		const style = getComputedStyle(element)
		const lineHeight = Number.parseFloat(style.lineHeight)
		const reserved = Math.round(Number.parseFloat(style.minHeight) / lineHeight)
		const probe = document.createElement('p')
		probe.className = 'renew__hint renew__hint--address'
		const span = document.createElement('span')
		span.className = 'panel__address'
		span.textContent = value
		probe.replaceChildren(document.createTextNode('On chain: '), span)
		element.parentElement?.appendChild(probe)
		const range = document.createRange()
		range.selectNodeContents(probe)
		const rects = [...range.getClientRects()].filter((rect) => rect.height > 0)
		const lineTops = new Set(rects.map((rect) => Math.round(rect.top)))
		probe.remove()
		return { reserved, rendered: lineTops.size }
	}, address)
}

// The reservation is worth only the lines it actually holds, so this is the case that keeps it one: a full 42-character address in the rows that state an address, at every width the page is read at and at the two widths that pin the hint's middle band.
// It reads the reservation against the wrap the address actually takes rather than only against the reservation being no smaller: a band a line too wide leaves a blank line under every row at that width, which "no smaller" cannot see.
// Shortening the figure in the sheet fails here on the row it was shortened for, with that row's selector in the message, and so does widening it.
for (const viewport of [...VIEWPORTS, ...ADDRESS_BAND_VIEWPORTS]) {
	test(`the record rows reserve the box a full 42-character address fills ${viewport.label}`, async ({ page }) => {
		await page.setViewportSize({ width: viewport.width, height: viewport.height })
		await installMockWallet(page, { ...ethTabsScript(), holdCalls: true })
		await page.goto('/')
		await page.getByRole('button', { name: 'Connect wallet' }).click()
		await expect(page.getByText('Connected as')).toBeVisible()
		await submitName(page, FIXTURE_NAME)
		await openTab(page, 'Records')
		const panel = tabPanel(page, 'Records')

		// The account row states its address inside the span the answer lands in, and its line is the box a full address has to fit: the probe beside it renders the longest value that row states.
		const accountRow = panel.locator('#record-address-60-current')
		await expect(accountRow.locator('span.panel__address .spinner')).toHaveCount(1)
		const account = await addressLines(accountRow, FULL_ADDRESS)
		expect(account.reserved, 'the account row reserves the lines a full address wraps to').toBe(account.rendered)

		// A coin row states its value as plain text after the same prefix, and it is laid out by the same rule: the probe beside it is the box a full address needs there.
		const coinRow = panel.locator(`#${UNSET_COIN_ROW}`)
		const coin = await addressLines(coinRow, FULL_ADDRESS)
		expect(coin.reserved, 'a coin row reserves the lines a full address wraps to').toBe(coin.rendered)

		await releaseCalls(page)
		await expectLanded(page, 'Records', BTC_TEXT)
	})
}

// The wallet bar states the account whole while its reverse lookup runs and the name that lookup resolved once it answers, and both states carry the value in the same span: the landing changes the text and the class that decides the face, never the element, so the bar and every panel under it keep the boxes they were drawn with.
// The reading is the panels' own comparison taken of the bar, because the bar is above every panel and a box it resized would move all of them: the same elements at the same depth, every box at the size and position it had, at every width.
for (const viewport of VIEWPORTS) {
	test(`the wallet bar keeps its element and its box while the connected name lands ${viewport.label}`, async ({ page }) => {
		await page.setViewportSize({ width: viewport.width, height: viewport.height })
		await installMockWallet(page, { ...walletScript(primaryRpcScript(primaryName({ ethName: FIXTURE_NAME }))), holdCalls: true })
		await page.goto('/')
		await page.getByRole('button', { name: 'Connect wallet' }).click()
		await expect(page.getByText('Connected as')).toBeVisible()
		const bar = page.getByRole('region', { name: 'Wallet' })
		const line = bar.locator('.wallet-bar__account')

		// The lookup is in flight, and the line states the whole address inside the span the name will land in.
		await expect(line).toHaveText(`Connected as ${formatAddress(FIXTURE_ACCOUNT)} on Ethereum mainnet.`)
		await expect(line.locator('span.panel__address')).toHaveCount(1)
		const skeletonBefore = await panelSkeleton(bar)
		const geometryBefore = await panelGeometry(bar)

		await releaseCalls(page)
		await expect(line).toHaveText(`Connected as ${FIXTURE_NAME} on Ethereum mainnet.`)
		await settledRequestLog(page)

		expectSameSkeleton(skeletonBefore, await panelSkeleton(bar), 'the wallet bar')
		expectNoMovement(geometryBefore, await panelGeometry(bar), 'the wallet bar')
	})
}

async function rowHeights(panel: Locator): Promise<readonly number[]> {
	return panel.locator('.records__row').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height * 100) / 100))
}

async function boxOf(locator: Locator): Promise<{ readonly y: number; readonly height: number }> {
	return locator.evaluate((element) => {
		const box = element.getBoundingClientRect()
		return { y: Math.round(box.y * 100) / 100, height: Math.round(box.height * 100) / 100 }
	})
}

// The owner row states one of two facts, and every fixture above lands the other account as the holder: a name the connected account holds is the row's `Owner: You (0x…).` form, whose lead is shorter than `Owner: Someone else (` and which no other case reads.
// The row is the box it is either way, so the landing moves nothing here as it moves nothing there, and this case is what keeps the shorter form measured rather than assumed.
for (const viewport of VIEWPORTS) {
	test(`the Renew panel lands the owner row's own-account form without moving anything ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal: { owner: FIXTURE_ACCOUNT } }), 'Renew', async (panel) => {
			const owner = panel.locator('p.panel__owner')
			await expect(owner).toContainText('Owner: You (')
			await expect(owner.locator('span.panel__address')).toHaveText(formatAddress(FIXTURE_ACCOUNT))
			await expect(panel.locator('p.status')).toHaveText(/^Active: expires/)
			await expect(panel.locator('.steps__item')).toHaveCount(2)
		}, 'none')
	})
}

// A round that failed is the fourth landing each panel survives, and it is the one that states a sentence with no answer behind it: the fault goes in the region the panel mounted before the round, every value slot the answer would have filled stays on the page holding nothing, and every control stays disabled rather than leaving the panel.
// The fault cannot be scripted from the first paint, because the mock wallet refuses a call it has no answer for before it holds one: the page is loaded with every call held, and the script is emptied while the round is still in flight, so the three reads of one submit fail together.
const FAILED_READ = /The read did not come back from your wallet, so nothing was shown/

async function expectFailedRead(panel: Locator, tab: TabLabel): Promise<void> {
	await expect(panel.locator('p.status')).toContainText(FAILED_READ)
	await expect(panel.locator('.spinner')).toHaveCount(0)
	if (tab === 'Renew') {
		// The figures a failed round has no answer for are empty, and the block, the owner row and both steps keep the place they had while the round ran.
		await expect(panel.locator('section.quote')).toHaveCount(1)
		await expect(panel.locator('p.quote__total')).toHaveText('')
		await expect(panel.locator('.quote__line')).toHaveCount(3)
		await expect(panel.locator('p.quote__line').first()).toHaveText('')
		await expect(panel.locator('p.panel__owner span.panel__address')).toHaveText('')
		await expect(panel.locator('.steps__item')).toHaveCount(2)
		for (const control of await panel.locator('.steps__button').all()) await expect(control).toBeDisabled()
		return
	}
	if (tab === 'Reverse') {
		// The region states the fault in its first line and its second line holds nothing, the retry is stated in the alert slot beside them, and both steps stay on the panel disabled.
		await expect(panel.locator('p.status .status__line').first()).toHaveText(/^The read did not come back from your wallet/)
		await expect(panel.locator('p.status .status__line').last()).toHaveText('')
		await expect(panel.locator('p.error.panel__slot')).toContainText('The last read of the name failed.')
		await expect(panel.locator('.steps__item')).toHaveCount(2)
		for (const control of await panel.getByRole('button', { name: 'Point' }).all()) await expect(control).toBeDisabled()
		await expect(panel.getByRole('button', { name: 'Clear the .gwei primary name' })).toBeDisabled()
		return
	}
	// The record form is the panel's one body, so a failed read keeps it: three groups with their curated rows, every box shut and empty, and the re-read still offered as the way back.
	await expect(panel.locator('.records__group')).toHaveCount(3)
	await expect(panel.getByLabel('url', { exact: true })).toBeDisabled()
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue('')
	await expect(panel.getByRole('button', { name: 'Save changed records' })).toBeDisabled()
	await expect(panel.getByRole('button', { name: 'Re-read the records' })).toBeEnabled()
}

// The steps are the ones every other case takes, with the one addition a failure needs: the answers are taken away before the round is released.
async function expectFailedReadLayout(page: Page, viewport: (typeof VIEWPORTS)[number], tab: TabLabel): Promise<void> {
	await page.setViewportSize({ width: viewport.width, height: viewport.height })
	await installMockWallet(page, { ...ethTabsScript(), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, FIXTURE_NAME)
	await openTab(page, tab)
	const panel = tabPanel(page, tab)
	await expect(panel.locator('.spinner').first()).toBeVisible()
	const skeletonBefore = await panelSkeleton(panel)
	const geometryBefore = await panelGeometry(panel)

	await scriptWallet(page, { accounts: [FIXTURE_ACCOUNT], chainId: '0x1', blockNumber: '0x1900000', blockTimestamp: `0x${FIXTURE_BLOCK_TIMESTAMP_SECONDS.toString(16)}`, calls: [] })
	await releaseCalls(page)
	await expectFailedRead(panel, tab)
	await settledRequestLog(page)

	const what = `the ${tab} panel of ${FIXTURE_NAME}, whose read failed`
	expectSameSkeleton(skeletonBefore, await panelSkeleton(panel), what)
	// The Reverse panel is the one that states two sentences: its fault is a sentence inside the region's first line — the region is clipped while both lines hold nothing, so a sentence has to be in a line for the region to stay in the flow — and the retry is stated in the alert slot beside it, which is the second box that may take room.
	const slots = tab === 'Reverse' ? ['span.status__line', 'p.error.panel__slot'] : ['p.status']
	expectSlotsGrowth(geometryBefore, await panelGeometry(panel), what, slots)
}

for (const viewport of VIEWPORTS) {
	for (const tab of TABS_IN_ORDER) {
		test(`the ${tab} panel states a failed read in its region and keeps its body ${viewport.label}`, async ({ page }) => {
			await expectFailedReadLayout(page, viewport, tab)
		})
	}
}

// The read region is the one box that can show blank lines between the period field and the owner row, so the lines it reserves are a figure the page measures rather than one it argues: this case reads the figure and the lines its three ordinary sentences take, at the two ends of the narrow band.
// The numbers are what the rendered page answered: at 320 an active name takes two lines, a name in its grace period three and a name that was never registered four, and at 360 one, three and three, which is why the band above 356 CSS px reserves three and not four.
// The blank lines are the difference, and they are the cost of the two longer sentences landing without moving the rows below them: at 360 the commonest state leaves two lines blank and a grace sentence none.
type RegionLines = { readonly reserved: number; readonly used: number }

async function regionLines(page: Page, script: MockWalletScript, width: number): Promise<RegionLines> {
	await page.setViewportSize({ width, height: 900 })
	await installMockWallet(page, script)
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, FIXTURE_NAME)
	await openTab(page, 'Renew')
	const panel = tabPanel(page, 'Renew')
	await expect(panel.locator('p.status')).toHaveText(/^(Active: |In its grace period: |Not registered: )/)
	return panel.locator('p.status').evaluate((element) => {
		const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
		const range = document.createRange()
		range.selectNodeContents(element)
		const lineTops = new Set([...range.getClientRects()].filter((rect) => rect.height > 0).map((rect) => Math.round(rect.top)))
		return { reserved: Math.round((Number.parseFloat(getComputedStyle(element).minHeight) / lineHeight) * 100) / 100, used: lineTops.size }
	})
}

test('the Renew read region reserves the lines its longest ordinary sentence takes at 320', async ({ page }) => {
	const measured: RegionLines[] = []
	for (const { renewal } of ORDINARY_NAME_STATES) measured.push(await regionLines(page, ethTabsScript({ renewal }), 320))
	expect(measured.map((line) => line.reserved), 'the fourth line is reserved where a sentence takes it').toEqual([4, 4, 4])
	expect(measured.map((line) => line.used), 'an active name takes two lines, a grace sentence three and a never-registered one four').toEqual([2, 3, 4])
})

test('the Renew read region reserves three lines above the floor band, where its sentences take no more', async ({ page }) => {
	const measured: RegionLines[] = []
	for (const { renewal } of ORDINARY_NAME_STATES) measured.push(await regionLines(page, ethTabsScript({ renewal }), 360))
	expect(measured.map((line) => line.reserved), 'the fourth line is spent only below 357 CSS px').toEqual([3, 3, 3])
	expect(measured.map((line) => line.used), 'an active name takes one line at 360, a grace sentence three and a never-registered one three').toEqual([1, 3, 3])
})
