import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VNode } from 'hyperapp'
import type { EthRenewalDecision, GweiRenewalDecision, RenewalAnswer, State, WalletState } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import type { EthNameStatus, GweiNameStatus } from '../../src/ens/reads.js'
import { namehash } from '../../src/ens/names.js'
import { formatAddress } from '../../src/ui/address.js'
import { formatDate, formatEth, formatUsdc } from '../../src/ui/format.js'
import { formatRenewalPeriod, viewGweiQuoteSummary, viewOwnerRow, viewQuoteSummary } from '../../src/ui/quote-summary.js'
import type { RoundAnswer } from '../../src/ui/quote-summary.js'
import { NOTHING_TO_STATE } from '../../src/ui/status.js'
import { attributeOf, elementTree, elementsWhere, inlineText, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const HOLDER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'

const CONNECTED: WalletState = { status: 'connected', epoch: 1, account: WALLET, chainId: CHAIN_ID }
const DISCONNECTED: WalletState = { status: 'disconnected', epoch: 1 }

const NOW = 1_794_840_167n
const DAY = 86_400n
const ONE_YEAR = 31_536_000n
const QUOTE_UNITS = 1_000_000n
const BLOCK = { blockNumber: 26_428_172n, timestampSeconds: NOW }

function ethInfo(overrides: Partial<EthNameStatus> = {}): EthNameStatus {
	return {
		name: 'alice.eth',
		node: namehash('alice.eth'),
		label: 'alice',
		tokenId: 1n,
		expiry: NOW + 400n * DAY,
		state: { status: 'active' },
		clock: BLOCK,
		gracePeriodSeconds: 7_776_001n,
		remainingUntilExpirySeconds: 400n * DAY,
		remainingGracePeriodSeconds: 0n,
		isRenewable: true,
		ownership: { owner: HOLDER, isWrapped: false },
		quote: { name: 'alice.eth', durationSeconds: ONE_YEAR, quoteUnits: QUOTE_UNITS, blockNumber: BLOCK.blockNumber },
		...overrides,
	}
}

function gweiInfo(overrides: Partial<GweiNameStatus> = {}): GweiNameStatus {
	return {
		name: 'alice.gwei',
		label: 'alice',
		labelByteLength: 5,
		tokenId: 1n,
		expiry: NOW + 400n * DAY,
		state: { status: 'active' },
		clock: BLOCK,
		gracePeriodSeconds: 7_776_001n,
		remainingUntilExpirySeconds: 400n * DAY,
		remainingGracePeriodSeconds: 0n,
		feeWei: 50_000_000_000_000_000n,
		owner: HOLDER,
		...overrides,
	}
}

const ETH_ANSWER: Extract<RenewalAnswer, { readonly kind: 'eth' }> = { kind: 'eth', info: ethInfo(), usdc: { balanceUnits: 20_000_000n, allowanceUnits: 0n } }
const GWEI_ANSWER: Extract<RenewalAnswer, { readonly kind: 'gwei' }> = { kind: 'gwei', info: gweiInfo(), balanceWei: 1_000_000_000_000_000_000n }

const ETH_READY: EthRenewalDecision = {
	kind: 'eth',
	status: 'ready',
	info: ethInfo(),
	quote: { name: 'alice.eth', durationSeconds: ONE_YEAR, quoteUnits: QUOTE_UNITS, blockNumber: BLOCK.blockNumber },
	approval: { isNeeded: true, amountUnits: QUOTE_UNITS },
}

const ETH_REFUSED: EthRenewalDecision = {
	kind: 'eth',
	status: 'refused',
	info: ethInfo(),
	error: { kind: 'input', field: 'balance', message: 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.' },
}

const GWEI_READY: GweiRenewalDecision = {
	kind: 'gwei',
	status: 'ready',
	info: gweiInfo(),
	terms: { years: 1, feeWei: 50_000_000_000_000_000n, costWei: 50_000_000_000_000_000n, durationSeconds: ONE_YEAR },
}

const GWEI_REFUSED: GweiRenewalDecision = {
	kind: 'gwei',
	status: 'refused',
	info: gweiInfo(),
	terms: { years: 1, feeWei: 50_000_000_000_000_000n, costWei: 50_000_000_000_000_000n, durationSeconds: ONE_YEAR },
	error: { kind: 'input', field: 'balance', message: 'Your wallet holds less ETH than this renewal costs, so it would revert.' },
}

// The three parts a sub-view is handed, so a case names the one it is about: a wait, a read this panel is not running, or the answer.
const EMPTY_ANSWER: RoundAnswer<RenewalAnswer> = NOTHING_TO_STATE
const PENDING_ANSWER: RoundAnswer<RenewalAnswer> = { status: 'pending' }

function landed<T>(answer: T): RoundAnswer<T> {
	return { status: 'landed', answer }
}

function row(answer: RoundAnswer<RenewalAnswer>, wallet: WalletState = CONNECTED): VNode<State> {
	return viewOwnerRow({ answer, wallet })
}

// The addresses the row prints, in the class that lets a forty-two character word wrap rather than widen the panel it sits in.
function printedAddresses(rendered: VNode<State>): readonly string[] {
	return elementsWhere(rendered, 'class', 'panel__address').map(inlineText)
}

// The block's own lines in document order, so a case reads the total where the reader does rather than after every line of the other kind.
// A line may carry a modifier class as well — the allowance line's two narrow lines are reserved by one — so the class list is read rather than the whole attribute.
function quoteLines(rendered: VNode<State>): readonly ElementVNode[] {
	return elementTree(rendered).filter((element) => {
		const className = attributeOf(element, 'class')
		const classes = typeof className === 'string' ? className.split(' ') : []
		return classes.includes('quote__line') || classes.includes('quote__total')
	})
}

function lineTexts(rendered: VNode<State>): readonly string[] {
	return quoteLines(rendered).map(inlineText)
}

test('a holder that is not the connected account is stated as someone else, with the whole address', () => {
	const rendered = row(landed(ETH_ANSWER))
	assert.equal(inlineText(rendered), `Owner: Someone else (${formatAddress(HOLDER)}).`)
	assert.deepEqual(printedAddresses(rendered), [formatAddress(HOLDER)])
})

test('a holder that is the connected account is stated as you, with the whole address', () => {
	const rendered = row(landed({ kind: 'eth', info: ethInfo({ ownership: { owner: WALLET, isWrapped: false } }), usdc: { balanceUnits: 0n, allowanceUnits: 0n } }))
	assert.equal(inlineText(rendered), `Owner: You (${formatAddress(WALLET)}).`)
	assert.deepEqual(printedAddresses(rendered), [formatAddress(WALLET)])
})

// Only a connected wallet has an account to compare a holder with, so a holder equal to this browser's account is still another account while no wallet is connected.
test('a holder equal to the account is someone else while no wallet is connected', () => {
	const answer: RenewalAnswer = { kind: 'eth', info: ethInfo({ ownership: { owner: WALLET, isWrapped: false } }), usdc: { balanceUnits: 0n, allowanceUnits: 0n } }
	assert.equal(inlineText(row(landed(answer), DISCONNECTED)), `Owner: Someone else (${formatAddress(WALLET)}).`)
})

// An unwrapped name whose registry answer is the zero address records no owner at all, and that is the fact the row states: no account is printed, so the sentence stands in the row's own prose and the address span stays empty.
test('a name the registry records no owner for says that no owner is recorded', () => {
	const rendered = row(landed({ kind: 'eth', info: ethInfo({ ownership: { owner: null, isWrapped: false } }), usdc: { balanceUnits: 0n, allowanceUnits: 0n } }))

	assert.equal(inlineText(rendered), 'Owner: No owner is recorded for this name.', 'the row keeps its lead, and the sentence ends it')
	assert.deepEqual(printedAddresses(rendered), [''], 'the address slot stays on the page and holds nothing: no sentence is printed in the span every account is printed in')
})

// A wrapped name's registry answer is the wrapper contract rather than an account, so a wrapper that names no holder is a different fact from a name that records no owner, and the row states the one it was handed.
test('a wrapped name whose wrapper names no holder says the wrapper named none', () => {
	const rendered = row(landed({ kind: 'eth', info: ethInfo({ ownership: { owner: null, isWrapped: true } }), usdc: { balanceUnits: 0n, allowanceUnits: 0n } }))

	assert.equal(inlineText(rendered), 'Owner: This name is wrapped, and the wrapper names no holder, so there is no owner to show.')
	assert.deepEqual(printedAddresses(rendered), [''])
})

// The row is on the panel before the answer lands, and the address slot is the span the answer fills: the mark is inside that span, so the landing replaces the mark rather than inserting the span.
test('a row whose answer is outstanding holds the mark inside the address slot', () => {
	const rendered = row(PENDING_ANSWER)
	const slots = elementsWhere(rendered, 'class', 'panel__address')
	assert.equal(slots.length, 1, 'the address slot is on the page before the answer')
	const [slot] = slots
	assert.ok(slot !== undefined)
	const marks = elementsWhere(slot, 'role', 'img')
	assert.equal(marks.length, 1, 'the slot holds the named mark')
	assert.equal(attributeOf(marks[0] as ElementVNode, 'aria-label'), 'Loading')
	assert.equal(inlineText(rendered), 'Owner: .', 'the label and the punctuation around the slot are already there')
})

// A read this panel is not running is not a wait and not a sentence: the lead and the full stop belong to the answer, so they go with it, and the row states nothing rather than `Owner: .`.
// The row and its address slot are the elements a landing fills, so both stay where they are and only the text around the slot is absent.
test('a row whose read never started states no sentence and keeps the address slot', () => {
	const rendered = row(EMPTY_ANSWER)

	assert.equal(inlineText(rendered), '', 'no label and no full stop are printed around an answer the page never asked for')
	assert.equal(elementsWhere(rendered, 'role', 'img').length, 0, 'nothing is outstanding for a read that never started')
	assert.deepEqual(printedAddresses(rendered), [''], 'the slot is still the address span the answer lands in, holding nothing')
	assert.equal(elementsWhere(rendered, 'class', 'panel__meta panel__owner').length, 1, 'the row is still the line the panel renders, and it is the row whose own lines the sheet reserves')
})

// Every line of the block is on the page while the round runs, each with the mark where its value lands and its label already printed: a reader watching the wait reads which values are outstanding.
test('the .eth price block holds four lines with a mark in each slot while the round runs', () => {
	const rendered = viewQuoteSummary({ answer: PENDING_ANSWER, decision: null, durationSeconds: ONE_YEAR })

	assert.deepEqual(lineTexts(rendered), ['New expiry: .', 'Total: .', 'Your USDC balance: .', 'Your USDC allowance to ENS: .'])
	assert.equal(elementsWhere(rendered, 'role', 'img').length, 4, 'each of the four lines carries its own mark')
	const alerts = elementsWhere(rendered, 'role', 'alert')
	assert.equal(alerts.length, 1, 'the refusal slot is on the block from the first render')
	assert.equal(renderedText(alerts[0] as ElementVNode), '', 'and it holds nothing while no decision refuses the renewal')
})

// The same four lines are the same elements for a read this panel is not running, and no slot marks a wait: the block's frame is the panel's, and a spinner here would be a wait nothing is waiting on.
test('the .eth price block holds no mark for a read that never started', () => {
	const rendered = viewQuoteSummary({ answer: EMPTY_ANSWER, decision: null, durationSeconds: ONE_YEAR })

	assert.deepEqual(lineTexts(rendered), ['', '', '', ''], 'every line is on the page with nothing in its slot')
	assert.equal(elementsWhere(rendered, 'role', 'img').length, 0)
	assert.equal(elementsWhere(rendered, 'role', 'alert').length, 1, 'the refusal slot stays on the page holding nothing')
})

// The answer fills the same four lines, in the same elements: only the slots' contents change, and a decision that refuses the renewal empties the two lines this renewal produced and states its sentence in the refusal slot the block already holds.
test('the .eth price block states the answer in the lines it already has', () => {
	const rendered = viewQuoteSummary({ answer: landed(ETH_ANSWER), decision: ETH_READY, durationSeconds: ONE_YEAR })

	assert.deepEqual(lineTexts(rendered), [
		`New expiry: ${formatDate(NOW + 400n * DAY + ONE_YEAR)}.`,
		`Total: ${formatUsdc(QUOTE_UNITS)} for ${formatRenewalPeriod(ONE_YEAR)}.`,
		`Your USDC balance: ${formatUsdc(20_000_000n)}.`,
		`Your USDC allowance to ENS: ${formatUsdc(0n)}.`,
	])
	assert.equal(elementsWhere(rendered, 'role', 'img').length, 0)
})

// The refusal takes the block's own slot rather than a line: it is a refused renewal rather than a total, so the label that introduces a figure is gone with the figure, and the sentence is prose at the block's foot rather than a value in the line the figure was in.
test('a refused .eth decision states its sentence in the block refusal slot', () => {
	const rendered = viewQuoteSummary({ answer: landed(ETH_ANSWER), decision: ETH_REFUSED, durationSeconds: ONE_YEAR })
	const [expiry, total] = lineTexts(rendered)
	const alerts = elementsWhere(rendered, 'role', 'alert')

	assert.equal(expiry, '', 'a refusal names no expiry this renewal produces, so the line holds nothing')
	assert.equal(total, '', 'and no figure this app will not send takes the total line')
	assert.equal(alerts.length, 1, 'the refusal is the one alert the block holds')
	assert.equal(renderedText(alerts[0] as ElementVNode), 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.', 'and it carries the sentence whole')
	assert.equal(attributeOf(alerts[0] as ElementVNode, 'class'), 'error panel__slot', 'the sentence wears the block slot the panel paints as danger')
})

// A released or never-registered name has no renewal to price, so the block's own lines are empty rather than refusing in a second sentence under the state sentence that already says it.
test('a name with no renewal leaves the block lines empty and the account figures in place', () => {
	const answer: RenewalAnswer = { kind: 'eth', info: ethInfo({ state: { status: 'not-registered' }, quote: null }), usdc: { balanceUnits: 20_000_000n, allowanceUnits: 0n } }
	const rendered = viewQuoteSummary({ answer: landed(answer), decision: ETH_REFUSED, durationSeconds: ONE_YEAR })
	const [expiry, total, balance] = lineTexts(rendered)

	assert.equal(expiry, '')
	assert.equal(total, '')
	assert.equal(balance, `Your USDC balance: ${formatUsdc(20_000_000n)}.`)
})

test('the .gwei price block holds four lines with a mark in each slot while the round runs', () => {
	const rendered = viewGweiQuoteSummary({ answer: PENDING_ANSWER, decision: null })

	assert.deepEqual(lineTexts(rendered), ['New expiry: .', 'Fee per year: .', 'Your ETH balance: .', 'Total: .'])
	const alerts = elementsWhere(rendered, 'role', 'alert')
	assert.equal(alerts.length, 1, 'the refusal slot is on the block from the first render')
	assert.equal(renderedText(alerts[0] as ElementVNode), '', 'and it holds nothing while no decision refuses the renewal')
	assert.equal(elementsWhere(rendered, 'role', 'img').length, 4, 'each of the four lines carries its own mark')
})

// The `.gwei` block keeps its frame for a read this panel is not running, with no mark in any slot and no refusal to announce.
test('the .gwei price block holds no mark for a read that never started', () => {
	const rendered = viewGweiQuoteSummary({ answer: EMPTY_ANSWER, decision: null })

	assert.deepEqual(lineTexts(rendered), ['', '', '', ''])
	assert.equal(elementsWhere(rendered, 'role', 'img').length, 0)
	assert.equal(elementsWhere(rendered, 'role', 'alert').length, 1, 'the refusal slot stays on the page holding nothing')
})

test('the .gwei price block states the fee, the balance and the total, with no line announcing a refusal', () => {
	const rendered = viewGweiQuoteSummary({ answer: landed(GWEI_ANSWER), decision: GWEI_READY })

	assert.deepEqual(lineTexts(rendered), [
		`New expiry: ${formatDate(NOW + 400n * DAY + ONE_YEAR)}.`,
		`Fee per year: ${formatEth(50_000_000_000_000_000n)}.`,
		`Your ETH balance: ${formatEth(1_000_000_000_000_000_000n)}.`,
		`Total: ${formatEth(50_000_000_000_000_000n)} for ${formatRenewalPeriod(ONE_YEAR)}.`,
	])
	const alerts = elementsWhere(rendered, 'role', 'alert')
	assert.equal(alerts.length, 1, 'the block keeps its refusal slot')
	assert.equal(renderedText(alerts[0] as ElementVNode), '', 'and it states nothing for a decision that accepts the renewal')
})

// The refusal is stated where the `.eth` block states its own, in the block's refusal slot, so both halves read the same and the two figures the refusal is about stay in their lines.
test('a refused .gwei decision states its sentence in the block refusal slot', () => {
	const rendered = viewGweiQuoteSummary({ answer: landed(GWEI_ANSWER), decision: GWEI_REFUSED })
	const [expiry, fee, balance, total] = lineTexts(rendered)
	const alerts = elementsWhere(rendered, 'role', 'alert')

	assert.equal(expiry, '')
	assert.equal(total, '', 'no figure this app will not send takes the total line')
	assert.equal(fee, `Fee per year: ${formatEth(50_000_000_000_000_000n)}.`, 'the two figures the refusal is about stay')
	assert.equal(balance, `Your ETH balance: ${formatEth(1_000_000_000_000_000_000n)}.`)
	assert.equal(alerts.length, 1, 'the refusal is the one alert the block holds')
	assert.equal(renderedText(alerts[0] as ElementVNode), 'Your wallet holds less ETH than this renewal costs, so it would revert.', 'and it carries the sentence whole')
	assert.equal(attributeOf(alerts[0] as ElementVNode, 'class'), 'error panel__slot', 'the sentence wears the block slot the panel paints as danger')
})
