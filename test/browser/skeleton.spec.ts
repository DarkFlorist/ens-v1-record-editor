import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { namehash } from '../../src/ens/names.js'
import { DEFAULT_OWNER, FIXTURE_ACCOUNT, FIXTURE_BLOCK_TIMESTAMP_SECONDS, FIXTURE_NAME, FIXTURE_URL_TEXT, NAME_WRAPPER_ADDRESS, ethRecords, ethRenewal, everyTabsCalls, expectSameSkeleton, gweiRecordsRpcScript, gweiRpcScript, installMockWallet, openTab, panelSkeleton, primaryName, primaryRpcScript, releaseCalls, scriptWallet, settledRequestLog, submitName, tabPanel, walletScript } from './harness.js'
import type { EthRenewalFixture, MockWalletScript, PrimaryFixture, RecordsFixture, TabLabel } from './harness.js'
import { formatAddress } from '../../src/ui/address.js'
import { curatedRecordFields } from '../../src/ens/records.js'
import { formatCoinAddress } from '../../src/ens/coins.js'
import type { Hex } from '../../src/ens/addresses.js'

// A read lands in a panel that was already rendered, and what the page owes that landing is the shape it was drawn with.

const TABS_IN_ORDER: readonly TabLabel[] = ['Renew', 'Reverse', 'Records']
// Two widths: a wide window, where every sentence the fixtures state fits one line.
const WIDE = { label: 'at 900×900', width: 900, height: 900 }
const NARROWEST = { label: 'at 300×640', width: 300, height: 640 }
const VIEWPORTS: readonly { readonly label: string; readonly width: number; readonly height: number }[] = [WIDE, NARROWEST]
const GWEI_NAME = 'alice.gwei'
// The published IPFS CID's ENSIP-7 bytes: the one record whose landed line adds nothing.
const IPFS_BYTES = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
// A curated coin the fixture answers with a value, beside the curated coins it answers nothing for.
const BTC_BYTES: Hex = `0x00${'11'.repeat(20)}`
const BTC_TEXT = formatCoinAddress(0n, BTC_BYTES)
const UNSET_COIN_ROW = 'record-address-2-current'
const IPFS_DISPLAY = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const NOW = 1_795_840_839n
const DAY = 86_400n
const EXPIRY = NOW + 400n * DAY
// An expiry far enough behind the fixture block that the name is past its grace period.
const EXPIRED = NOW - 400n * DAY
// A name ten days into its grace period, which is the longest ordinary state sentence either system states.
const GRACE_EXPIRY = FIXTURE_BLOCK_TIMESTAMP_SECONDS - 10n * DAY
const GRACE_REMAINING_SECONDS = 7_776_001n - 10n * DAY
const FEE_WEI = 1_000_000_000_000_000n
// Six figures of USDC in base units: a balance line long enough to wrap in the narrow column.
const SIX_FIGURE_BALANCE_UNITS = 123_456_780_000n
const BALANCE_WEI = 20_000_000_000_000_000_000n
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

// The account a record points at when it is not the connected one: the Reverse tab's mismatch is about exactly that gap.
const OTHER_ACCOUNT = DEFAULT_OWNER

type PageFixtures = {
	readonly renewal?: Partial<EthRenewalFixture>
	readonly records?: Partial<RecordsFixture>
	readonly primary?: Partial<PrimaryFixture>
}

// The whole page's reads for one `.eth` name, with the fixtures that make a landing visible in every slot.
function ethTabsScript(fixtures: PageFixtures = {}): MockWalletScript {
	const renewal: EthRenewalFixture = { expiry: EXPIRY, blockTimestampSeconds: NOW, quoteUnits: 1_000_000n, balanceUnits: 20_000_000n, allowanceUnits: 0n, ...fixtures.renewal }
	const records: RecordsFixture = { node: namehash(FIXTURE_NAME), ethAddress: FIXTURE_ACCOUNT, coinAnswers: { '0': BTC_BYTES }, texts: { url: FIXTURE_URL_TEXT }, contenthash: IPFS_BYTES, canWrite: true, ...fixtures.records }
	const primary: PrimaryFixture = primaryName({ gweiName: GWEI_NAME, ethTarget: { name: FIXTURE_NAME, forward: FIXTURE_ACCOUNT }, ...fixtures.primary })
	return walletScript(everyTabsCalls(renewal, records, primary))
}

// The same page for a `.gwei` name, where the other system answers every read.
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

// The Renew tab's owner row is the panel's first `panel__meta` line, above the price block.
function ownerRow(panel: Locator): Locator {
	return panel.locator('p.panel__meta').first()
}

// The coin value is the one record whose landed line the fixture decides.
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
	// Every record the read answers lands in the box that edits it.
	await expect(panel.getByLabel('url', { exact: true })).toHaveValue(FIXTURE_URL_TEXT)
	await expect(panel.getByLabel('Content hash')).toHaveValue(IPFS_DISPLAY)
	await expect(panel.locator('#record-contenthash-current')).toHaveText('')
	// The curated coin row holds the value its read answered, empty included, and every coin row is on the panel either way: no row arrives with the answer.
	await expect(panel.locator('#record-address-0')).toHaveValue(coin ?? '')
	await expect(panel.locator('#record-address-0-current')).toHaveText(coin === null ? '' : `On chain: ${coin}`)
	await expect(panel.locator(`#${UNSET_COIN_ROW}`)).toHaveText('')
}

// What the page stacks above the open panel — the wallet bar, the name box, the tab strip.
function pageFrame(page: Page): Locator {
	return page.locator('main.app')
}

// The `landed` check is the case's own statement of what the answer looks like.
async function expectLayoutHolds(page: Page, viewport: (typeof VIEWPORTS)[number], name: string, script: MockWalletScript, tab: TabLabel, landed: (panel: Locator) => Promise<void>): Promise<void> {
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
	const skeletonBefore = await panelSkeleton(pageFrame(page))
	expect(skeletonBefore.some((element) => element.awaits), 'the panel states the wait while its read runs').toBe(true)

	await releaseCalls(page)
	await landed(panel)
	// The connect's own lookup is released with the tab's read.
	await settledRequestLog(page)

	const what = `the page on the ${tab} tab of ${name}`
	expectSameSkeleton(skeletonBefore, await panelSkeleton(pageFrame(page)), what)
}

// Each of the three tabs is read twice, once per system: a quote block and a record store are the two places the panels differ with the name's TLD.
const PAGES: readonly { readonly label: string; readonly name: string; readonly script: () => MockWalletScript; readonly coin: string | null }[] = [
	{ label: '.eth', name: FIXTURE_NAME, script: () => ethTabsScript(), coin: BTC_TEXT },
	{ label: '.gwei', name: GWEI_NAME, script: () => gweiTabsScript(), coin: null },
]

for (const viewport of VIEWPORTS) {
	for (const { label, name, script, coin } of PAGES) {
		for (const tab of TABS_IN_ORDER) {
			test(`the ${tab} panel lands a ${label} read without changing the elements it already showed ${viewport.label}`, async ({ page }) => {
				await expectLayoutHolds(page, viewport, name, script(), tab, async () => {
					await expectLanded(page, tab, coin)
				})
			})
		}
	}
}

// A wrapped name whose wrapper names no holder is an ordinary answer, not a failure.
function noHolderScript(): MockWalletScript {
	return ethTabsScript({
		renewal: { owner: NAME_WRAPPER_ADDRESS, wrappedOwner: ZERO_ADDRESS },
		primary: { ethTarget: { name: FIXTURE_NAME, forward: FIXTURE_ACCOUNT, owner: NAME_WRAPPER_ADDRESS } },
	})
}

test(`the Renew panel lands the no-holder sentence in its owner row ${NARROWEST.label}`, async ({ page }) => {
	await expectLayoutHolds(page, NARROWEST, FIXTURE_NAME, noHolderScript(), 'Renew', async (panel) => {
		await expect(panel.locator('.spinner')).toHaveCount(0)
		const owner = ownerRow(panel)
		await expect(owner).toContainText('This name is wrapped, and the wrapper names no holder, so there is no owner to show.')
		// The row prints no account for a name that has none, and the span an account would land in is still the row's own element.
		await expect(owner.locator('span.panel__address')).toHaveText('')
	})
})

// The Renew tab's read region holds one state sentence, and the three states below land there as text alone.
const NAME_STATES: readonly { readonly label: string; readonly renewal: Partial<EthRenewalFixture>; readonly sentence: RegExp }[] = [
	{ label: 'a name in its grace period', renewal: { expiry: GRACE_EXPIRY, remainingGracePeriodSeconds: GRACE_REMAINING_SECONDS }, sentence: /^In its grace period: / },
	{ label: 'a name that was never registered', renewal: { expiry: 0n, isRenewable: false }, sentence: /^Not registered: / },
	{ label: 'a released name', renewal: { expiry: EXPIRED, isRenewable: false }, sentence: /^Released: / },
]

for (const viewport of VIEWPORTS) {
	for (const { label, renewal, sentence } of NAME_STATES) {
		test(`the Renew panel lands the state sentence of ${label} without changing the elements it already showed ${viewport.label}`, async ({ page }) => {
			await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal }), 'Renew', async (panel) => {
				await expect(panel.locator('p.status')).toHaveText(sentence)
				await expect(ownerRow(panel)).toContainText('Owner: ')
				await expect(panel.locator('.steps__item')).toHaveCount(2)
			})
		})
	}
}

// The owner row states one of two facts, and every other fixture lands another account as the holder.
for (const viewport of VIEWPORTS) {
	test(`the Renew panel lands the owner row's own-account form without changing the elements it already showed ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal: { owner: FIXTURE_ACCOUNT } }), 'Renew', async (panel) => {
			const owner = ownerRow(panel)
			await expect(owner).toContainText('Owner: You (')
			await expect(owner.locator('span.panel__address')).toHaveText(formatAddress(FIXTURE_ACCOUNT))
			await expect(panel.locator('p.status')).toHaveText(/^Active: expires/)
			await expect(panel.locator('.steps__item')).toHaveCount(2)
		})
	})
}

// The balance is the reader's own figure rather than the name's state.
test(`the Renew panel lands a six-figure USDC balance without changing the elements it already showed ${NARROWEST.label}`, async ({ page }) => {
	await expectLayoutHolds(page, NARROWEST, FIXTURE_NAME, ethTabsScript({ renewal: { balanceUnits: SIX_FIGURE_BALANCE_UNITS } }), 'Renew', async (panel) => {
		await expect(panel.locator('p.quote__line', { hasText: 'Your USDC balance: ' })).toHaveText('Your USDC balance: 123456.78 USDC.')
		await expect(panel.locator('.steps__item')).toHaveCount(2)
	})
})

// The states the panels reach when the answer refuses something.
for (const viewport of VIEWPORTS) {
	test(`the Records panel lands a read that refuses the write without leaving the form ${viewport.label}`, async ({ page }) => {
		// The reverse read's own target fixture answers the same node's owner.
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
		})
	})

	// A name whose address record points somewhere else is the one case the Reverse tab states a mismatch.
	test(`the Reverse panel lands a mismatch without rearranging its steps ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ primary: { ethTarget: { name: FIXTURE_NAME, forward: OTHER_ACCOUNT } } }), 'Reverse', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			const mismatch = panel.locator('p.panel__meta.panel__slot')
			await expect(mismatch).toContainText('not your account.')
			await expect(mismatch.locator('span.panel__address')).toHaveText(formatAddress(OTHER_ACCOUNT))
			await expect(panel.locator('.steps__item')).toHaveCount(2)
		})
	})

	// A `.gwei` name past its grace period is a name this page will not set at all.
	test(`the Reverse panel lands a refusal in the slot it already holds ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, GWEI_NAME, gweiTabsScript(EXPIRED), 'Reverse', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			await expect(panel.locator('p.banner.panel__slot')).toContainText('is past its grace period')
			await expect(panel.locator('.steps__item')).toHaveCount(2)
			await expect(panel.getByRole('button', { name: 'Point' }).first()).toBeDisabled()
		})
	})

	// A refused renewal decision empties the block's figures and fills the refusal slot at its foot.
	test(`the Renew panel lands a refused decision without rearranging its steps ${viewport.label}`, async ({ page }) => {
		await expectLayoutHolds(page, viewport, FIXTURE_NAME, ethTabsScript({ renewal: { balanceUnits: 0n } }), 'Renew', async (panel) => {
			await expect(panel.locator('.spinner')).toHaveCount(0)
			await expect(panel.locator('section.quote p.error.panel__slot')).toContainText('holds less USDC than this renewal costs')
			// The figures a refused decision takes back are empty, and their lines are still on the panel holding their place.
			await expect(panel.locator('p.quote__total')).toHaveText('')
			await expect(panel.locator('.quote__line').first()).toHaveText('')
			await expect(panel.locator('.quote__line')).toHaveCount(3)
			await expect(panel.locator('.steps__item')).toHaveCount(2)
			for (const control of await panel.locator('.steps__button').all()) await expect(control).toBeDisabled()
		})
	})
}

// The wallet bar states the account whole while its reverse lookup runs and the name that lookup resolved once it answers.
for (const viewport of VIEWPORTS) {
	test(`the wallet bar keeps its element while the connected name lands ${viewport.label}`, async ({ page }) => {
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

		await releaseCalls(page)
		await expect(line).toHaveText(`Connected as ${FIXTURE_NAME} on Ethereum mainnet.`)
		await settledRequestLog(page)

		expectSameSkeleton(skeletonBefore, await panelSkeleton(bar), 'the wallet bar')
	})
}

// A round that failed is the fourth landing each panel survives.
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
		await expect(ownerRow(panel).locator('span.panel__address')).toHaveText('')
		await expect(panel.locator('.steps__item')).toHaveCount(2)
		for (const control of await panel.locator('.steps__button').all()) await expect(control).toBeDisabled()
		return
	}
	if (tab === 'Reverse') {
		// The region states the fault in its first line and its second line holds nothing, the retry is stated in the alert slot beside them.
		await expect(panel.locator('p.status .status__line').first()).toHaveText(/^The read did not come back from your wallet/)
		await expect(panel.locator('p.status .status__line').last()).toHaveText('')
		await expect(panel.locator('p.error.panel__slot')).toContainText('The last read of the name failed.')
		await expect(panel.locator('.steps__item')).toHaveCount(2)
		for (const control of await panel.getByRole('button', { name: 'Point' }).all()) await expect(control).toBeDisabled()
		await expect(panel.getByRole('button', { name: 'Clear the .gwei primary name' })).toBeDisabled()
		return
	}
	// The record form is the panel's one body, so a failed read keeps it.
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
	const skeletonBefore = await panelSkeleton(pageFrame(page))

	await scriptWallet(page, { accounts: [FIXTURE_ACCOUNT], chainId: '0x1', blockNumber: '0x1900000', blockTimestamp: `0x${FIXTURE_BLOCK_TIMESTAMP_SECONDS.toString(16)}`, calls: [] })
	await releaseCalls(page)
	await expectFailedRead(panel, tab)
	await settledRequestLog(page)

	const what = `the page on the ${tab} tab of ${FIXTURE_NAME}, whose read failed`
	expectSameSkeleton(skeletonBefore, await panelSkeleton(pageFrame(page)), what)
}

for (const viewport of VIEWPORTS) {
	for (const tab of TABS_IN_ORDER) {
		test(`the ${tab} panel states a failed read in its region and keeps its body ${viewport.label}`, async ({ page }) => {
			await expectFailedReadLayout(page, viewport, tab)
		})
	}
}

// The floor `src/styles.css` declares for a control: `min-height: 2.5rem` at a 16 CSS px root.
const DECLARED_CONTROL_FLOOR_PX = 40
// WCAG 2.2's target size (minimum), written here because it is the one figure no stylesheet declares.
const MIN_TARGET_PX = 24

test('every control the page renders as a button keeps the 40 CSS px floor the sheet declares', async ({ page }) => {
	await page.setViewportSize({ width: WIDE.width, height: WIDE.height })
	await installMockWallet(page, walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())))
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, FIXTURE_NAME)
	await openTab(page, 'Records')

	const targets = await page.locator('button.button').evaluateAll((elements) =>
		elements.map((element) => ({ height: element.getBoundingClientRect().height, minHeight: Number.parseFloat(getComputedStyle(element).minHeight) })),
	)
	expect(targets.length, 'the page renders the buttons this case measures').toBeGreaterThan(0)
	for (const target of targets) {
		expect(target.height, 'every control is at least as tall as the minimum height the sheet declares for it').toBeGreaterThanOrEqual(target.minHeight - 0.5)
		expect(Math.abs(target.minHeight - DECLARED_CONTROL_FLOOR_PX), 'the floor is the figure the sheet states, not merely one above the WCAG minimum').toBeLessThanOrEqual(0.5)
		expect(target.minHeight, 'the declared floor clears the 24 CSS px WCAG 2.2 target size').toBeGreaterThanOrEqual(MIN_TARGET_PX)
	}
})

// The marks a panel's read is drawn with stop turning when the reader asks for no motion.
const CURATED_VALUES = curatedRecordFields().length

test('the pending spinner stops turning under reduced motion and stays a visible, named mark', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, FIXTURE_NAME)

	const records = await openTab(page, 'Records')
	const marks = records.getByRole('img', { name: 'Loading' })
	await expect(marks).toHaveCount(CURATED_VALUES)
	const spinner = marks.first()
	await expect(spinner).toBeVisible()

	const style = await spinner.evaluate((element) => {
		const computed = getComputedStyle(element)
		return {
			animationName: computed.animationName,
			width: Number.parseFloat(computed.width),
			height: Number.parseFloat(computed.height),
			fontSize: Number.parseFloat(computed.fontSize),
			borderTopWidth: Number.parseFloat(computed.borderTopWidth),
			borderTopColor: computed.borderTopColor,
		}
	})
	expect(style.animationName, 'reduced motion stops the ring turning').toBe('none')
	// The ring is still drawn rather than hidden: it keeps a box one type token square and its own border.
	expect(style.width).toBeGreaterThan(0)
	expect(Math.abs(style.width - style.fontSize), 'the mark is sized in em, so it follows the type token of the line it fills').toBeLessThanOrEqual(0.5)
	expect(Math.abs(style.width - style.height), 'the mark is a circle rather than a box of another shape').toBeLessThanOrEqual(0.5)
	expect(style.borderTopWidth).toBeGreaterThan(0)
	expect(style.borderTopColor, 'the ring is drawn in the text colour rather than left invisible').not.toBe('rgba(0, 0, 0, 0)')

	await releaseCalls(page)
	await expect(marks).toHaveCount(0)
})

// The polite region a panel reads through is on the page from the panel's first render.
test('an empty read region is on the page and out of the visual flow', async ({ page }) => {
	await installMockWallet(page, { ...walletScript(everyTabsCalls(ethRenewal(), ethRecords(), primaryName())), holdCalls: true })
	await page.goto('/')
	await page.getByRole('button', { name: 'Connect wallet' }).click()
	await expect(page.getByText('Connected as')).toBeVisible()
	await submitName(page, FIXTURE_NAME)
	const records = await openTab(page, 'Records')

	const region = records.locator('p.status[aria-live="polite"]')
	await expect(records.getByRole('img', { name: 'Loading' }).first()).toBeVisible()
	await expect(region).toHaveCount(1)
	await expect(region).toHaveText('')
	await releaseCalls(page)
	await expect(records.getByRole('img', { name: 'Loading' })).toHaveCount(0)
	await expect(region).toHaveText('')
	const style = await region.evaluate((element) => {
		const computed = getComputedStyle(element)
		return { position: computed.position, clipPath: computed.clipPath, marginTop: computed.marginTop }
	})
	expect(style.position, 'an empty region is taken out of the flow rather than removed').toBe('absolute')
	expect(style.clipPath).toBe('inset(50%)')
	expect(style.marginTop, "an empty region spends none of the panel's spacing").toBe('0px')
})
