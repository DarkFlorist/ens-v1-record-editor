import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VNode } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import type { AppActions } from '../../src/app/actions.js'
import { createInitialState } from '../../src/app/state.js'
import type { EthLoadedRecordsRead, GweiLoadedRecordsRead, RecordsRead, State, TxState } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import type { InjectedProvider } from '../../src/wallet/eip1193.js'
import { namehash } from '../../src/ens/names.js'
import { COIN_ETH } from '../../src/ens/coins.js'
import { curatedRecordFields } from '../../src/ens/records.js'
import type { RecordRead } from '../../src/ens/records.js'
import { ethRecordStore, gweiRecordStore } from '../../src/ens/record-store.js'
import { viewRecords } from '../../src/ui/records.js'
import { attributeOf, elementSkeleton, elementTree, elementsWhere, inlineText, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

// The two coin types this file writes are its own literals, so a curated coin moving to another number fails here.
const BTC_COIN_TYPE = 0n
const LTC_COIN_TYPE = 2n

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const ETH_NAME = 'alice.eth'
const GWEI_NAME = 'alice.gwei'
const ETH_NODE = namehash(ETH_NAME)
const GWEI_NODE = namehash(GWEI_NAME)
const BLOCK_NUMBER = 26_428_172n
const IPFS_BYTES: Hex = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
// The marks a loading form holds are those rows' own slots and nothing else.
const CURATED_ROWS = curatedRecordFields().length
const GROUPS = 3
const ADDERS = 2
const VALUE_SLOTS = CURATED_ROWS

const actions: AppActions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('the view test never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('the view test never reaches the transaction executor')
	},
})

function fakeProvider(): InjectedProvider {
	return {
		request: async () => [],
		on: () => undefined,
		removeListener: () => undefined,
	}
}

// One curated coin of each kind of answer: the Ethereum row with an account, a Bitcoin row with a value.
const BTC_BYTES: Hex = `0x00${'11'.repeat(20)}`
const VALUES: readonly RecordRead[] = [
	{ field: { kind: 'address', coinType: COIN_ETH }, value: OWNER },
	{ field: { kind: 'address', coinType: BTC_COIN_TYPE }, value: BTC_BYTES },
	{ field: { kind: 'text', key: 'url' }, value: 'https://example.com' },
	{ field: { kind: 'contenthash' }, value: IPFS_BYTES },
]

// The panel as it stands while the name's round is running.
function panelState(name: string, read: RecordsRead): State {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	return {
		...state,
		wallet: { status: 'connected', epoch: 4, account: WALLET, chainId: CHAIN_ID },
		nameEntry: { draft: name, error: null, submitted: name },
		records: { ...state.records, name, read },
	}
}

const ETH_LOADING = panelState(ETH_NAME, { status: 'loading' })
const ETH_LOADED = panelState(ETH_NAME, {
	status: 'loaded',
	system: 'eth',
	blockNumber: BLOCK_NUMBER,
	node: ETH_NODE,
	permission: { permission: 'writable', store: ethRecordStore(ETH_NODE, RESOLVER) },
	ownership: { owner: OWNER, isWrapped: false },
	inheritedResolver: null,
	values: VALUES,
} satisfies EthLoadedRecordsRead)

// The same name's read once it has answered that this account may not write it.
const ETH_REFUSED = panelState(ETH_NAME, {
	status: 'loaded',
	system: 'eth',
	blockNumber: BLOCK_NUMBER,
	node: ETH_NODE,
	permission: { permission: 'no-permission', store: ethRecordStore(ETH_NODE, RESOLVER), reason: 'not-writable' },
	ownership: { owner: OWNER, isWrapped: false },
	inheritedResolver: null,
	values: VALUES,
} satisfies EthLoadedRecordsRead)

const GWEI_REFUSED = panelState(GWEI_NAME, {
	status: 'loaded',
	system: 'gwei',
	blockNumber: BLOCK_NUMBER,
	permission: { permission: 'no-permission', store: gweiRecordStore(GWEI_NODE), reason: 'not-owner', owner: OWNER },
	values: VALUES,
} satisfies GweiLoadedRecordsRead)

const GWEI_LOADING = panelState(GWEI_NAME, { status: 'loading' })
const GWEI_LOADED = panelState(GWEI_NAME, {
	status: 'loaded',
	system: 'gwei',
	blockNumber: BLOCK_NUMBER,
	permission: { permission: 'writable', store: gweiRecordStore(GWEI_NODE) },
	values: VALUES,
} satisfies GweiLoadedRecordsRead)

const SAVE = 'Save changed records'

const SAVE_SENDING = 'Saving the records…'

// The save control as a reader gets it: the label it carries and the marks drawn inside it.
function saveControl(tree: VNode<State>): { readonly text: string; readonly disabled: boolean; readonly marks: number } {
	const control = elementsWhere(tree, 'class', 'button').find((element) => renderedText(element) === SAVE || renderedText(element) === SAVE_SENDING)
	assert.ok(control !== undefined, 'the panel renders its save control')
	return { text: renderedText(control), disabled: attributeOf(control, 'disabled') === true, marks: elementTree(control).filter((element) => attributeOf(element, 'class') === 'spinner').length }
}

// The two holds the page draws no mark for: a prompt the wallet never answered, and a flow a wallet move superseded while that prompt was open.
function terminalSaveHolds(): readonly TxState[] {
	return [
		{ status: 'unanswered', epoch: 6, flow: 'records', sentSteps: [], stepsWhenPromptUnanswered: 0 },
		{ status: 'stopping', epoch: 7, flow: 'records', cause: 'wallet', stoppedEpoch: 6, awaiting: 'signature', sentSteps: [] },
	]
}

function rows(tree: VNode<State>): readonly ElementVNode[] {
	return elementsWhere(tree, 'class', 'records__row')
}

// The record rows' own boxes, told apart from the two adders' fields by the `record-` prefix every row's `id` carries.
function boxes(tree: VNode<State>): readonly ElementVNode[] {
	return elementTree(tree).filter((element) => element.tag === 'input' && String(attributeOf(element, 'id')).startsWith('record-'))
}

// The stored-value line of every row: the element the row's value lands in, named by the `-current` suffix its `id` carries.
function storedLines(tree: VNode<State>): readonly ElementVNode[] {
	return elementTree(tree).filter((element) => element.tag === 'p' && String(attributeOf(element, 'id')).endsWith('-current'))
}

// Every control the panel renders, by the tag, `id` and `type` the skeleton comparison names it by.
function controls(tree: VNode<State>): readonly ElementVNode[] {
	return elementTree(tree).filter((element) => (element.tag === 'input' || element.tag === 'button') && attributeOf(element, 'class') !== 'spinner')
}

// The save's mark is the queue the page is still driving: a save in flight draws it beside the running label.
test('the save draws its mark only while the queue is progressing and none in a terminal hold', () => {
	const pending: State = { ...ETH_LOADED, tx: { status: 'pending', epoch: 6, flow: 'records', sentSteps: [] } }
	assert.deepEqual(saveControl(viewRecords(pending, actions)), { text: SAVE_SENDING, disabled: true, marks: 1 })

	for (const tx of terminalSaveHolds()) {
		assert.deepEqual(saveControl(viewRecords({ ...ETH_LOADED, tx }, actions)), { text: SAVE, disabled: true, marks: 0 }, `the save keeps its own label and draws no mark while the hold is ${tx.status}`)
	}
})

// The comparison is the depth-first tag sequence with the spinners elided.
test('the .eth record form renders one skeleton while the read runs and after it lands', () => {
	const loading = viewRecords(ETH_LOADING, actions)
	const loaded = viewRecords(ETH_LOADED, actions)

	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded))
	assert.notDeepEqual(inlineText(loading), inlineText(loaded), 'the case is not comparing two identical renders')
	assert.equal(elementsWhere(loading, 'role', 'img').length, VALUE_SLOTS, `the ${CURATED_ROWS} curated rows each hold a mark, and the region above them holds none`)
	assert.equal(elementsWhere(loaded, 'role', 'img').length, 0, 'the landed panel holds none')
})

test('the .gwei record form renders one skeleton while the read runs and after it lands', () => {
	const loading = viewRecords(GWEI_LOADING, actions)
	const loaded = viewRecords(GWEI_LOADED, actions)

	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded))
	assert.notDeepEqual(inlineText(loading), inlineText(loaded), 'the case is not comparing two identical renders')
	assert.equal(elementsWhere(loading, 'role', 'img').length, VALUE_SLOTS)
	assert.equal(elementsWhere(loaded, 'role', 'img').length, 0)
})

// The read that refuses this account's write is the ordinary answer for a name the account does not own.
test('a read that refuses the write lands in the form, with the refusal in the slot the panel already holds', () => {
	for (const [loading, refused] of [[ETH_LOADING, ETH_REFUSED], [GWEI_LOADING, GWEI_REFUSED]] as const) {
		const before = viewRecords(loading, actions)
		const after = viewRecords(refused, actions)

		assert.deepEqual(elementSkeleton(before), elementSkeleton(after))
		assert.equal(elementsWhere(after, 'role', 'img').length, 0, 'the landed panel holds no mark')
		// The refusal is a sentence in the slot the loading form held empty, and it names the holder the read answered.
		const refusal = elementsWhere(after, 'class', 'banner panel__slot')
		assert.equal(refusal.length, 1)
		assert.equal(elementsWhere(before, 'class', 'banner panel__slot').length, 1, 'the slot is on the panel while the round runs')
		assert.equal(elementsWhere(before, 'class', 'banner panel__slot')[0]?.children.length, 0, 'and it holds nothing then')
		assert.match(inlineText(refusal[0] ?? null), /is owned by/)

		// Every box the read answered is in the box that would edit it, and no control the write would use is offered.
		const boxes = elementTree(after).filter((element) => element.tag === 'input' && String(attributeOf(element, 'id')).startsWith('record-'))
		assert.equal(boxes.length, CURATED_ROWS)
		for (const box of boxes) assert.equal(attributeOf(box, 'disabled'), true, `${String(attributeOf(box, 'id'))} takes no edits`)
		for (const button of elementsWhere(after, 'class', 'button')) assert.equal(attributeOf(button, 'disabled'), true, `${inlineText(button)} would write`)
		const url = elementsWhere(after, 'id', 'record-text-url')[0]
		assert.ok(url !== undefined, 'the text row the read answered has its box on the panel')
		assert.equal(attributeOf(url, 'value'), 'https://example.com', 'the value the read answered is shown in the box')
	}
})

// The rows, the group headings and the two adders are decided by the curated list.
test('the loading form holds the curated rows, their headings and both adders before any answer', () => {
	const loading = viewRecords(ETH_LOADING, actions)

	assert.equal(elementsWhere(loading, 'class', 'records__group').length, GROUPS)
	assert.deepEqual(elementsWhere(loading, 'class', 'records__title').map((title) => inlineText(title)), ['Addresses', 'Text records', 'Content hash'])
	assert.equal(rows(loading).length, CURATED_ROWS)
	assert.equal(elementsWhere(loading, 'class', 'records__adder').length, ADDERS)
	assert.equal(elementsWhere(loading, 'id', 'records-text-key').length, 1)
	assert.equal(elementsWhere(loading, 'id', 'records-coin-type').length, 1)

	// Every control the form will use is on the page, and the ones that would write or start another read wait for this read to land.
	for (const box of boxes(loading)) assert.equal(attributeOf(box, 'disabled'), true, `${String(attributeOf(box, 'id'))} takes no edits while its record is unread`)
	for (const button of elementsWhere(loading, 'class', 'button')) assert.equal(attributeOf(button, 'disabled'), true, `${inlineText(button)} waits for the read`)
})

// The wait is per value rather than per panel: each row's stored-value line holds the mark where the value will land.
test('each curated row states its own wait while the read runs', () => {
	const loading = viewRecords(ETH_LOADING, actions)

	const lines = storedLines(loading)
	assert.equal(lines.length, CURATED_ROWS)
	for (const line of lines) assert.equal(elementsWhere(line, 'role', 'img').length, 1, `${String(attributeOf(line, 'id'))} holds the wait`)

	// The Ethereum row's wait stands inside the address's own span, which is the element the account lands in.
	const addressLine = elementsWhere(loading, 'id', 'record-address-60-current')[0]
	assert.ok(addressLine !== undefined, 'the Ethereum row states what the chain holds')
	assert.equal(elementsWhere(addressLine, 'class', 'panel__address').length, 1)
})

// A landed value replaces the mark in place: the boxes take the values the answer gave and every control becomes usable.
test('the landed answer fills the same boxes and leaves the same controls', () => {
	const loading = viewRecords(ETH_LOADING, actions)
	const loaded = viewRecords(ETH_LOADED, actions)
	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded))

	const unread = viewRecords(ETH_LOADING, actions)
	const before = boxes(unread)
	const after = boxes(loaded)
	assert.equal(before.length, after.length)
	for (const [index, box] of before.entries()) {
		const landed = after[index]
		assert.ok(landed !== undefined)
		assert.equal(attributeOf(box, 'id'), attributeOf(landed, 'id'), 'the same boxes are on the page in both states')
		assert.equal(attributeOf(box, 'type'), attributeOf(landed, 'type'))
		assert.equal(attributeOf(box, 'value'), '')
		assert.equal(attributeOf(box, 'disabled'), true)
		assert.equal(attributeOf(landed, 'disabled'), false)
	}

	const url = elementsWhere(loaded, 'id', 'record-text-url')[0]
	assert.ok(url !== undefined)
	assert.equal(attributeOf(url, 'value'), 'https://example.com')
	const address = elementsWhere(loaded, 'id', 'record-address-60')[0]
	assert.ok(address !== undefined)
	assert.equal(attributeOf(address, 'value'), OWNER)

	for (const button of elementsWhere(loaded, 'class', 'button')) assert.equal(attributeOf(button, 'disabled'), false)
	assert.equal(controls(loaded).length, controls(unread).length, 'the landing adds and removes no control')
})

// The landed answer fills the curated coin row it answered and leaves the row it did not holding nothing.
test('a landed coin row shows its value while a coin the read answered nothing for keeps its row holding nothing', () => {
	const loaded = viewRecords(ETH_LOADED, actions)
	const ltcId = `record-address-${LTC_COIN_TYPE.toString()}`
	const btcLine = elementsWhere(loaded, 'id', 'record-address-0-current')[0]
	const ltcLine = elementsWhere(loaded, 'id', `${ltcId}-current`)[0]
	assert.ok(btcLine !== undefined, 'the Bitcoin row states what the chain holds')
	assert.ok(ltcLine !== undefined, 'the Litecoin row is on the panel whether or not the read answered it')
	assert.equal(inlineText(btcLine), `On chain: ${BTC_BYTES}`)
	assert.equal(inlineText(ltcLine), '', 'the coin the read answered nothing for states no sentence')

	const btc = elementsWhere(loaded, 'id', 'record-address-0')[0]
	const ltc = elementsWhere(loaded, 'id', ltcId)[0]
	assert.ok(btc !== undefined && ltc !== undefined)
	assert.equal(attributeOf(btc, 'value'), BTC_BYTES)
	assert.equal(attributeOf(ltc, 'value'), '')
	assert.equal(attributeOf(ltc, 'disabled'), false, 'a row the read answered takes edits even when its value is empty')
})

// The read is idle and the slice holds no name, which a wallet move leaves while a flow keeps the tab area on the page.
test('an idle read with no name renders the form rather than an empty frame', () => {
	const state = panelState(ETH_NAME, { status: 'idle' })
	const nameless: State = { ...state, nameEntry: { draft: '', error: null, submitted: ETH_NAME }, records: { ...state.records, name: null } }
	const rendered = viewRecords(nameless, actions)

	assert.equal(rows(rendered).length, CURATED_ROWS)
	assert.deepEqual(elementsWhere(rendered, 'class', 'records__title').map((title) => inlineText(title)), ['Addresses', 'Text records', 'Content hash'])
	assert.equal(elementsWhere(rendered, 'class', 'records__adder').length, ADDERS)
	// No round is outstanding, so no mark stands in a value's place.
	assert.deepEqual(elementsWhere(rendered, 'role', 'img'), [])
	for (const box of boxes(rendered)) assert.equal(attributeOf(box, 'disabled'), true, `${String(attributeOf(box, 'id'))} takes no edits while no read has run`)
	for (const button of elementsWhere(rendered, 'class', 'button')) assert.equal(attributeOf(button, 'disabled'), true, `${inlineText(button)} waits for a read`)
	// The elements are the ones the loading panel and the landed one render.
	assert.deepEqual(elementSkeleton(rendered), elementSkeleton(viewRecords(ETH_LOADING, actions)))
})
