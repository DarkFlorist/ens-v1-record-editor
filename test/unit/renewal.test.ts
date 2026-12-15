import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppActions, ActionDeps } from '../../src/app/actions.js'
import { createActions } from '../../src/app/actions.js'
import { createInitialState, RENEWAL_STEPS } from '../../src/app/state.js'
import type { RenewalRead, State } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import type { EthNameStatus, GweiNameStatus } from '../../src/ens/reads.js'
import { namehash } from '../../src/ens/names.js'
import { viewRenewal } from '../../src/ui/renewal.js'
import { attributeOf, childElements, elementSkeleton, elementTree, elementsWhere, inlineText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const BLOCK_NUMBER = 26_428_172n
const NOW = 1_794_840_167n
const DAY = 86_400n
const ONE_YEAR = 31_536_000n
const QUOTE_UNITS = 1_000_000n
const BALANCE_UNITS = 20_000_000n
const GWEI_FEE_WEI = 50_000_000_000_000_000n
const LEAD_IN = 'Renewing a name is a two step process:'
// The sentences the store writes for a read the page has not started: the Renew tab's own refusal for a box holding a name nothing has read, and its own ask for the box a wallet move emptied, because a name to renew and the account's primary name are two subjects rather than one.
const NOT_READ = 'The name in the name box has not been read, so there is no renewal for it. Press Read above the tabs.'
const ASK_FOR_A_NAME = 'Type the name you want to renew.'

const actions: AppActions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('the view test never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('the view test never reaches the transaction executor')
	},
} satisfies ActionDeps)

function ethInfo(overrides: Partial<EthNameStatus> = {}): EthNameStatus {
	return {
		name: 'alice.eth',
		node: namehash('alice.eth'),
		label: 'alice',
		tokenId: 1n,
		expiry: NOW + 400n * DAY,
		state: { status: 'active' },
		clock: { blockNumber: BLOCK_NUMBER, timestampSeconds: NOW },
		gracePeriodSeconds: 7_776_001n,
		remainingUntilExpirySeconds: 400n * DAY,
		remainingGracePeriodSeconds: 0n,
		isRenewable: true,
		ownership: { owner: OWNER, isWrapped: false },
		quote: { name: 'alice.eth', durationSeconds: ONE_YEAR, quoteUnits: QUOTE_UNITS, blockNumber: BLOCK_NUMBER },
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
		clock: { blockNumber: BLOCK_NUMBER, timestampSeconds: NOW },
		gracePeriodSeconds: 7_776_000n,
		remainingUntilExpirySeconds: 400n * DAY,
		remainingGracePeriodSeconds: 0n,
		feeWei: GWEI_FEE_WEI,
		owner: OWNER,
		...overrides,
	}
}

function baseState(): State {
	const state = createInitialState({ injected: { status: 'available', provider: { request: async () => [], on: () => undefined, removeListener: () => undefined } } })
	return { ...state, wallet: { status: 'connected', epoch: 4, account: WALLET, chainId: CHAIN_ID } }
}

// The panel as it stands while a round for the name is running, and as it stands once the round has answered: the two states the skeleton has to hold equal, built from the same name and period so nothing but the read differs.
function panelState(name: string, read: RenewalRead): State {
	const state = baseState()
	return {
		...state,
		nameEntry: { draft: name, error: null, filled: null, submitted: name },
		renewal: { ...state.renewal, subject: { name, system: name.endsWith('.gwei') ? 'gwei' : 'eth' }, read, yearsDraft: '1', years: 1, durationSeconds: ONE_YEAR },
	}
}

const ETH_LOADING = panelState('alice.eth', { status: 'loading' })
const ETH_LOADED = panelState('alice.eth', {
	status: 'loaded',
	blockNumber: BLOCK_NUMBER,
	answer: { kind: 'eth', info: ethInfo(), usdc: { balanceUnits: BALANCE_UNITS, allowanceUnits: 0n } },
})

const ETH_REFUSED = panelState('alice.eth', {
	status: 'loaded',
	blockNumber: BLOCK_NUMBER,
	answer: { kind: 'eth', info: ethInfo(), usdc: { balanceUnits: QUOTE_UNITS - 1n, allowanceUnits: 0n } },
})

const GWEI_LOADING = panelState('alice.gwei', { status: 'loading' })
const GWEI_LOADED = panelState('alice.gwei', {
	status: 'loaded',
	blockNumber: BLOCK_NUMBER,
	answer: { kind: 'gwei', info: gweiInfo(), balanceWei: 1_000_000_000_000_000_000n },
})

function items(tree: ReturnType<typeof viewRenewal>): readonly ElementVNode[] {
	const list = elementsWhere(tree, 'class', 'steps')[0]
	assert.ok(list !== undefined, 'the panel renders the step list')
	return childElements(list)
}

function itemTexts(tree: ReturnType<typeof viewRenewal>): readonly string[] {
	return items(tree).map(inlineText)
}

function stepButtons(tree: ReturnType<typeof viewRenewal>): readonly { readonly text: string; readonly disabled: boolean }[] {
	return elementTree(tree)
		.filter((element) => attributeOf(element, 'class') === 'steps__button')
		.map((element) => ({ text: inlineText(element), disabled: attributeOf(element, 'disabled') === true }))
}

// The elements the panel renders are the same while the round runs and after the answer lands, so nothing on the page is inserted, removed or moved when data arrives.
// The comparison is the depth-first tag sequence with the spinners elided, plus every control's tag, `id` and `type`; text, a slot's child, `disabled` and the attributes carrying a datum are what may change.
test('the .eth panel renders one skeleton while the read runs and after it lands', () => {
	const loading = viewRenewal(ETH_LOADING, actions)
	const loaded = viewRenewal(ETH_LOADED, actions)

	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded))
	assert.notDeepEqual(inlineText(loading), inlineText(loaded), 'the case is not comparing two identical renders')
	assert.equal(elementsWhere(loading, 'role', 'img').length, 7, 'the region, the owner row, the four price lines and the approval amount each hold a mark')
	assert.equal(elementsWhere(loaded, 'role', 'img').length, 0, 'the landed panel holds none')
})

test('the .gwei panel renders one skeleton while the read runs and after it lands', () => {
	const loading = viewRenewal(GWEI_LOADING, actions)
	const loaded = viewRenewal(GWEI_LOADED, actions)

	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded))
	assert.notDeepEqual(inlineText(loading), inlineText(loaded), 'the case is not comparing two identical renders')
	assert.equal(elementsWhere(loading, 'role', 'img').length, 6, 'the region, the owner row and the four price lines each hold a mark, and the one-item list holds none')
	assert.equal(elementsWhere(loaded, 'role', 'img').length, 0, 'the landed panel holds none')
})

// A read the page has not started is a state the page reaches: a wallet move drops a round while the flow it superseded keeps the tab area on the page.
// It renders the same body and marks no wait in any slot, because nothing is outstanding for a read that never started, and it states the store's own wording for the name the page does not hold, because a disabled control carries visible text saying why (docs/STYLE.md, section 9.7).
test('a panel whose read never started renders the body with no mark in any slot and the sentence for the name', () => {
	for (const [name, loadingState, marks] of [['alice.eth', ETH_LOADING, 7], ['alice.gwei', GWEI_LOADING, 6]] as const) {
		const idle = panelState(name, { status: 'idle' })
		const tree = viewRenewal(idle, actions)
		const region = elementsWhere(tree, 'class', 'status')[0]

		assert.deepEqual(elementSkeleton(tree), elementSkeleton(viewRenewal(loadingState, actions)), `${name} renders the loading panel's body`)
		assert.equal(elementsWhere(viewRenewal(loadingState, actions), 'role', 'img').length, marks)
		assert.equal(elementsWhere(tree, 'role', 'img').length, 0, `${name} marks no wait for a read that never started`)
		assert.ok(region !== undefined, `${name} keeps its region`)
		assert.equal(inlineText(region), NOT_READ, `${name} states the name the page has not read where the wait would be`)
	}
})

// The box a wallet move emptied asks for the name to renew, in the Renew tab's own words: the Reverse tab's sentence asks for the account's primary name, which is a different subject on a different tab.
test('a panel whose emptied box reached it states the Renew tab\'s own ask for a name', () => {
	for (const name of ['alice.eth', 'alice.gwei'] as const) {
		const state = panelState(name, { status: 'idle' })
		const emptied: State = { ...state, nameEntry: { draft: '', error: null, filled: null, submitted: null } }
		const tree = viewRenewal(emptied, actions)
		const region = elementsWhere(tree, 'class', 'status')[0]

		assert.deepEqual(elementSkeleton(tree), elementSkeleton(viewRenewal(panelState(name, { status: 'loading' }), actions)), `${name} renders the loading panel's body with nothing outstanding`)
		assert.equal(elementsWhere(tree, 'role', 'img').length, 0, `${name} marks no wait for a read that never started`)
		assert.ok(region !== undefined, `${name} keeps its region`)
		assert.equal(inlineText(region), ASK_FOR_A_NAME, `${name} asks for the name to renew rather than for the account's primary name`)
	}
})

// A refused decision is a landing like any other for the amount an approval withdraws: the read priced this name at the period in the field, so a balance short of the price empties the block's figures and leaves the amount stated beside the disabled control, rather than taking the item's sentence and its line with it.
test('a refused .eth decision states the quoted amount the approval would withdraw', () => {
	const tree = viewRenewal(ETH_REFUSED, actions)
	const [approve, renew] = itemTexts(tree)

	assert.equal(approve, 'Approve ENS to withdraw 1 USDC.', 'the amount is the quote the read priced, which a shortfall does not make unknown')
	assert.match(renew ?? '', /^Renew the name for 1 year\.$/)
	assert.deepEqual(stepButtons(tree), [
		{ text: 'Approve', disabled: true },
		{ text: 'Renew', disabled: true },
	], 'a refused decision disables both controls')
	// The figures the refusal is about leave the block, and the refusal sentence stands at its foot: the movement the list records, with the amount line keeping what it states.
	assert.ok(!inlineText(tree).includes('Total: '), 'a refused decision states no total')
	assert.ok(inlineText(tree).includes('Your wallet holds less USDC than this renewal costs'), 'the refusal sentence stands where the block states its figures')
})

// The list's count is the name's own system, settled at the submit: an `.eth` renewal approves and then renews, and a `.gwei` one pays in a single batch, so the second list has one item and no lead-in.
// The count is the same while the round runs and after it lands, which is why the reader never sees the list change shape under the answer.
test('the step list is decided by the name and not by the answer', () => {
	const ethLoading = viewRenewal(ETH_LOADING, actions)
	const ethLoaded = viewRenewal(ETH_LOADED, actions)
	const gweiLoading = viewRenewal(GWEI_LOADING, actions)
	const gweiLoaded = viewRenewal(GWEI_LOADED, actions)

	assert.equal(items(ethLoading).length, 2)
	assert.equal(items(ethLoaded).length, 2)
	assert.equal(items(gweiLoading).length, 1)
	assert.equal(items(gweiLoaded).length, 1)
	assert.equal(RENEWAL_STEPS.length, 2)
	assert.ok(inlineText(ethLoading).includes(LEAD_IN), 'the lead-in is above a two-item list before the read answers')
	assert.ok(!inlineText(gweiLoading).includes(LEAD_IN), 'a one-item list carries no lead-in')
	assert.deepEqual(itemTexts(ethLoading), ['Approve ENS to withdraw .', 'Renew the name for 1 year.'], 'the wait sits between the label and the full stop, and carries no text of its own')
	assert.deepEqual(itemTexts(ethLoaded), ['Approve ENS to withdraw 1 USDC.', 'Renew the name for 1 year.'])
	// The approval's amount is a labelled line, so a read the page never started states no sentence around it: the item is its control alone rather than a label and a full stop around nothing.
	const ethIdle = viewRenewal(panelState('alice.eth', { status: 'idle' }), actions)
	assert.deepEqual(itemTexts(ethIdle), ['Approve', 'Renew the name for 1 year.'])
	assert.equal(elementsWhere(ethIdle, 'role', 'img').length, 0, 'the idle panel marks no wait')
})

// No control may send before the read answers: a decision the panel does not have yet refuses every step, so the controls are on the page disabled rather than absent.
test('both step controls are on the page and disabled while the read runs', () => {
	assert.deepEqual(stepButtons(viewRenewal(ETH_LOADING, actions)), [
		{ text: 'Approve', disabled: true },
		{ text: 'Renew', disabled: true },
	])
	assert.deepEqual(stepButtons(viewRenewal(ETH_LOADED, actions)), [
		{ text: 'Approve', disabled: false },
		{ text: 'Renew', disabled: true },
	])
})

// The region is the wait while the round runs and the state sentence once it lands, in one element: the landing replaces the mark rather than adding a line beside it.
test('the region holds the mark while the round runs and the state sentence after', () => {
	const region = elementsWhere(viewRenewal(ETH_LOADING, actions), 'class', 'status')[0]
	assert.ok(region !== undefined)
	assert.equal(elementsWhere(region, 'role', 'img').length, 1)
	assert.equal(inlineText(region), '')

	const landed = elementsWhere(viewRenewal(ETH_LOADED, actions), 'class', 'status')[0]
	assert.ok(landed !== undefined)
	assert.match(inlineText(landed), /^Active: expires /)
})
