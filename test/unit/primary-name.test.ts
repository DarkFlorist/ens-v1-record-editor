import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppActions, ActionDeps } from '../../src/app/actions.js'
import { createActions } from '../../src/app/actions.js'
import { createInitialState, unknownHolderText } from '../../src/app/state.js'
import type { PrimaryState, State, TxState } from '../../src/app/state.js'
import type { EthWritePermission, GweiWritePermission, PrimaryName, PrimaryTarget } from '../../src/ens/reads.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import { namehash } from '../../src/ens/names.js'
import { ethRecordStore, gweiRecordStore } from '../../src/ens/record-store.js'
import { formatAddress } from '../../src/ui/address.js'
import { viewPrimaryName } from '../../src/ui/primary-name.js'
import type { VNode } from 'hyperapp'
import { attributeOf, childElements, elementSkeleton, elementTree, elementsWhere, inlineText, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const BLOCK_NUMBER = 26_428_172n
// The sentence the read layer words for an `.eth` resolver it cannot drive, written out here because the case builds the `unsupported` answer itself: the sentence is module-private in `src/ens/reads.ts` and reaches a renderer only on `AppError.what`.
const UNKNOWN_RESOLVER = 'Unknown resolver configured.'
// Every value, sentence and control label these cases read off the page is written out here, so the spec states the copy independently of the view that renders it and an edit to one cannot agree with itself.
const ACCOUNT_TEXT = formatAddress(WALLET)
const LEAD_IN = 'Setting a primary name is a two step process:'
// Both items open on this one word, so a case reads a control from the item it belongs to rather than by its name.
const STEP_LABEL = 'Point'
const ADDRESS_ITEM = `Point alice.eth at ${ACCOUNT_TEXT}.`
const REVERSE_ITEM = `Point ${ACCOUNT_TEXT} at alice.eth.`
const CLEAR = 'Clear the .gwei primary name'
const CLEAR_SENDING = 'Clearing the .gwei primary name…'
// What a tab whose read has not answered states: an empty box asks for a name, and a box holding a name nothing has read says so, while a read that answered no name to set refuses the name the box does hold.
const NOT_READ = 'The name in the name box has not been read. Press Read above the tabs.'
const ASK_FOR_A_NAME = 'Type the name you want your account to show as its primary name.'
const READ_FAILED = 'The last read of the name failed. Press Read above the tabs to read it again.'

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

// The write answer the read carries: a resolver that accepted this account's dry run, and the store it was asked about.
const WRITABLE: EthWritePermission = { permission: 'writable', store: ethRecordStore(namehash('alice.eth'), RESOLVER) }

const REFUSED: EthWritePermission = { permission: 'no-permission', store: ethRecordStore(namehash('alice.eth'), RESOLVER), reason: 'not-writable' }

// `NameNFT` refuses an account that does not hold the token, and the holder it names is the account the reader would have to connect.
const GWEI_REFUSED: GweiWritePermission = { permission: 'no-permission', store: gweiRecordStore(namehash('alice.gwei')), reason: 'not-owner', owner: OWNER }

// A zero-address `ownerOf` answer: the refusal has no account to print, so the sentence states that gap instead.
const GWEI_NO_HOLDER: GweiWritePermission = { permission: 'no-permission', store: gweiRecordStore(namehash('alice.gwei')), reason: 'not-owner', owner: null }

const GWEI_WRITABLE: GweiWritePermission = { permission: 'writable', store: gweiRecordStore(namehash('alice.gwei')) }

function ethTarget(overrides: Partial<Extract<PrimaryTarget, { readonly system: 'eth' }>> = {}): PrimaryTarget {
	return { system: 'eth', name: 'alice.eth', isMigrated: false, permission: WRITABLE, forward: WALLET, ...overrides }
}

function gweiTarget(overrides: Partial<Extract<PrimaryTarget, { readonly system: 'gwei' }>> = {}): PrimaryTarget {
	return { system: 'gwei', name: 'alice.gwei', tokenId: 1n, state: { status: 'active' }, permission: GWEI_WRITABLE, forward: WALLET, ...overrides }
}

const NO_GWEI: PrimaryName = { status: 'unset', reason: 'not-set' }
const NO_ETH: PrimaryName = { status: 'unset', reason: 'not-set' }

type StateOptions = {
	readonly target?: PrimaryTarget | null
	readonly eth?: PrimaryName
	readonly gwei?: PrimaryName
	readonly tx?: TxState
	readonly lastChange?: PrimaryState['lastChange']
	readonly running?: PrimaryState['running']
	readonly read?: PrimaryState['read']
	readonly error?: PrimaryState['error']
	// The box the read was made from, which the panel compares the read's target against: a case that holds another name here states the refusal an edit between read and click earns.
	readonly draft?: string
}

// A panel the read has answered, with a connected wallet: the target's forward answer is the only input the two steps differ on, so a case sets that and nothing else.
function panelState(options: StateOptions = {}): State {
	const state = createInitialState({ injected: { status: 'available', provider: { request: async () => [], on: () => undefined, removeListener: () => undefined } } })
	const target = options.target ?? null
	const draft = options.draft ?? (target === null ? '' : target.name)
	const primary: PrimaryState = {
		epoch: 1,
		error: options.error ?? null,
		lastChange: options.lastChange ?? null,
		running: options.running ?? null,
		read: options.read ?? {
			status: 'loaded',
			blockNumber: BLOCK_NUMBER,
			gwei: options.gwei ?? NO_GWEI,
			eth: options.eth ?? NO_ETH,
			target,
		},
	}
	return {
		...state,
		wallet: { status: 'connected', epoch: 4, account: WALLET, chainId: CHAIN_ID },
		nameEntry: { draft, error: null, filled: null, submitted: draft === '' ? null : draft },
		primary,
		tx: options.tx ?? { status: 'idle', epoch: 3, flow: 'primary' },
	}
}

// The sentences a panel states in the channel a role gives them: the two refusal slots are on the page in every state, so a case that reads the role alone would count the empty one beside the sentence.
function statedTextsWithRole(vnode: VNode<State> | null, role: string): readonly string[] {
	return textsWithRole(vnode, role).filter((sentence) => sentence !== '')
}

function textsWithRole(vnode: VNode<State> | null, role: string): readonly string[] {
	return elementTree(vnode)
		.filter((element) => Reflect.get(element.props, 'role') === role)
		.map((element) => renderedText(element))
}

function elementsWithClass(vnode: VNode<State> | null, className: string): readonly ElementVNode[] {
	return elementsWhere(vnode, 'class', className)
}

// The two value lines as a reader hears them, one string per line: the region is the only place they appear, so a case that reads them from anywhere else would not prove they are the region's content.
function valueLines(vnode: VNode<State> | null): readonly string[] {
	return elementsWithClass(vnode, 'status__line').map(inlineText)
}

function statusRegion(vnode: VNode<State> | null): ElementVNode {
	const region = elementsWithClass(vnode, 'status')[0]
	assert.ok(region !== undefined, 'the panel answers in its own polite region')
	return region
}

// The list's items, so a case reads a control from the item it belongs to: both items' controls carry the same word, and the item is what tells the two steps apart.
function stepItems(vnode: VNode<State> | null): readonly ElementVNode[] {
	const list = elementsWithClass(vnode, 'steps')[0]
	assert.ok(list !== undefined, 'the panel renders the two-step list')
	return childElements(list)
}

// The control an item opens with, which is the item's only control.
function controlOf(item: ElementVNode): ElementVNode {
	const control = childElements(item)[0]
	assert.ok(control !== undefined && control.tag === 'button', 'each item opens on its control')
	return control
}

// One control per item as a reader gets it: the word it carries, whether it can be pressed, and the marks drawn inside it.
type ItemControl = {
	readonly text: string
	readonly disabled: boolean
	readonly marks: number
}

function itemControls(vnode: VNode<State> | null): readonly ItemControl[] {
	return stepItems(vnode).map((item) => {
		const control = controlOf(item)
		return {
			text: renderedText(control),
			disabled: attributeOf(control, 'disabled') === true,
			marks: childElements(control).filter((child) => attributeOf(child, 'class') === 'spinner').length,
		}
	})
}

// Each item as a reader hears it, read as one run: the control opens the item and the sentence follows it, so the two read as one sentence.
function listItems(vnode: VNode<State> | null): readonly string[] {
	return stepItems(vnode).map(inlineText)
}

// The refusal a panel prints as a status banner, read by the role the docs give a chain read's answer rather than by a class.
function statusRefusal(vnode: VNode<State> | null): ElementVNode {
	const refusal = elementsWhere(vnode, 'role', 'status').find((element) => renderedText(element).includes('does not hold'))
	assert.ok(refusal !== undefined, 'the panel states the refusal as a status banner')
	return refusal
}

// The clear's control, which the panel carries in every state: it is disabled until the read answers a `.gwei` name this account shows, so a case reads whether it is offered rather than whether it exists.
// Its drawn mark is read with it, because the mark states a wait rather than a press and the two labels are the same control's two renderings.
function clearButton(vnode: VNode<State> | null): { readonly text: string; readonly disabled: boolean; readonly marks: number } {
	const control = elementTree(vnode).find((element) => element.tag === 'button' && (renderedText(element) === CLEAR || renderedText(element) === CLEAR_SENDING))
	assert.ok(control !== undefined, 'the clear control is on the panel')
	return { text: renderedText(control), disabled: attributeOf(control, 'disabled') === true, marks: elementTree(control).filter((element) => attributeOf(element, 'class') === 'spinner').length }
}

// The two holds the page draws no mark for: a prompt the wallet never answered, and a flow a wallet or chain move superseded while that prompt was open.
function terminalWriteHolds(): readonly TxState[] {
	return [
		{ status: 'unanswered', epoch: 5, flow: 'primary', sentSteps: [], stepsWhenPromptUnanswered: 0 },
		{ status: 'stopping', epoch: 6, flow: 'primary', cause: 'wallet', stoppedEpoch: 5, awaiting: 'signature', sentSteps: [] },
	]
}

// The four value forms and no fifth, read from the two lines the panel renders: a name both records agree on is printed bare, a name the box holds forward is incomplete, a name the account shows that does not resolve back is disconnected, and a reverse record that is not set at all is a dash.
// An answer that names no name of its own prints the box's candidate where the chain already resolves that candidate forward to the account, and the parenthetical alone where it does not, rather than asserting that nothing is set.
test('a value line states the bare name, the two parentheticals and the dash', () => {
	const bothSystems = panelState({ target: ethTarget(), gwei: { status: 'set', name: 'apple.gwei', system: 'gwei' }, eth: { status: 'set', name: 'apple.eth', system: 'eth' } })
	assert.deepEqual(valueLines(viewPrimaryName(bothSystems, actions)), ['.gwei primary name: apple.gwei', '.eth primary name: apple.eth'])

	const unconfirmed: PrimaryName = { status: 'unset', reason: 'not-cross-checked' }
	const withCandidate = panelState({ target: ethTarget(), eth: unconfirmed })
	assert.deepEqual(valueLines(viewPrimaryName(withCandidate, actions)), ['.gwei primary name: -', '.eth primary name: alice.eth (incomplete)'], 'the candidate is the box\'s name, which the chain resolves forward to the account')

	const withoutCandidate = panelState({ gwei: unconfirmed, eth: unconfirmed })
	assert.deepEqual(valueLines(viewPrimaryName(withoutCandidate, actions)), ['.gwei primary name: (incomplete)', '.eth primary name: (incomplete)'], 'with no candidate the parenthetical is the whole fact the line has')

	// The agreed name is the reverse record's, not the box's, so a box holding another name does not move it.
	const elsewhere: PrimaryName = { status: 'unset', reason: 'disconnected', name: 'bob.eth' }
	assert.deepEqual(valueLines(viewPrimaryName(panelState({ target: ethTarget(), eth: elsewhere }), actions)), ['.gwei primary name: -', '.eth primary name: bob.eth (disconnected)'])
})

// The whole body is on the panel from the first render, so the wait is stated inside the elements the answer fills: both lines carry a mark where their value will land, and both steps are on the list with their controls disabled, because a control decided from an answer that has not arrived would state a step the page cannot know.
test('the tab shows the two lines with a spinner each while the read runs, and the two steps disabled', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget(), read: { status: 'loading' } }), actions)
	const region = statusRegion(tree)

	assert.equal(attributeOf(region, 'aria-busy'), undefined, 'the region that announces the marks is never the one flagged busy')
	assert.equal(attributeOf(region, 'aria-live'), 'polite')
	assert.deepEqual(valueLines(tree), ['.gwei primary name: ', '.eth primary name: '])
	const marks = elementsWhere(region, 'role', 'img')
	assert.deepEqual(
		marks.map((mark) => attributeOf(mark, 'aria-label')),
		['Loading', 'Loading'],
		'each outstanding value carries its own named mark',
	)
	assert.equal(elementsWithClass(tree, 'steps').length, 1, 'the list is on the page while the read runs')
	assert.deepEqual(listItems(tree), [ADDRESS_ITEM, REVERSE_ITEM], 'both sentences name the name the box submitted and the connected account')
	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	], 'neither step can be sent before the read answers')
	assert.equal(clearButton(tree).disabled, true, 'the clear is on the panel and waits for the read too')
})

// The two lines land together, in the order the page states the systems, and each states the form its own answer supports.
test('both lines land in one region, .gwei first', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget(), gwei: { status: 'set', name: 'apple.gwei', system: 'gwei' }, eth: { status: 'set', name: 'alice.eth', system: 'eth' } }), actions)
	const region = statusRegion(tree)

	assert.equal(attributeOf(region, 'aria-busy'), undefined)
	assert.deepEqual(valueLines(tree), ['.gwei primary name: apple.gwei', '.eth primary name: alice.eth'])
	assert.deepEqual(
		childElements(region).map((line) => attributeOf(line, 'class')),
		['status__line', 'status__line'],
		'the two lines are the region\'s own blocks',
	)
})

// A name the box holds that the chain already resolves to the account is the state the first step leaves behind, so the line states it as incomplete — and only for the system the box names, because the box supplies the name and it names one system.
test('a name the chain answers forward but the account does not show back is incomplete, and only for its own system', () => {
	const incomplete = viewPrimaryName(panelState({ target: ethTarget() }), actions)
	assert.deepEqual(valueLines(incomplete), ['.gwei primary name: -', '.eth primary name: alice.eth (incomplete)'])

	const gweiOnly = viewPrimaryName(panelState({ target: gweiTarget() }), actions)
	assert.deepEqual(valueLines(gweiOnly), ['.gwei primary name: alice.gwei (incomplete)', '.eth primary name: -'])
})

// The reverse record holding a name that resolves to another account is the mismatch this tab resolves, so the line states that name as disconnected from the account, whatever name the box holds.
// Each system's read can answer that reason, so both lines carry the form: a `.gwei` answer is a line of its own rather than a second copy of the `.eth` one.
test('a reverse record that resolves elsewhere states the name as disconnected, in either system', () => {
	const eth = viewPrimaryName(panelState({ target: ethTarget(), eth: { status: 'unset', reason: 'disconnected', name: 'alice.eth' } }), actions)
	assert.deepEqual(valueLines(eth), ['.gwei primary name: -', '.eth primary name: alice.eth (disconnected)'])

	const gwei = viewPrimaryName(panelState({ target: gweiTarget(), gwei: { status: 'unset', reason: 'disconnected', name: 'alice.gwei' } }), actions)
	assert.deepEqual(valueLines(gwei), ['.gwei primary name: alice.gwei (disconnected)', '.eth primary name: -'])
})

// A record pointing at another account is the one mismatch the reader can act on, and that account is what they change, so it is printed whole above the two items that resolve it.
test('a record pointing elsewhere states the account the reader has to change', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget({ forward: OWNER }) }), actions)

	assert.ok(inlineText(tree).includes(`The name's Ethereum address record points to ${formatAddress(OWNER)}, not your account.`), 'the mismatch names the account the record points at')
	assert.deepEqual(valueLines(tree), ['.gwei primary name: -', '.eth primary name: -'], 'the box names no name this account resolves forward, so neither line carries one')
	assert.deepEqual(itemControls(tree)[1], { text: STEP_LABEL, disabled: true, marks: 0 })
})

// The process is a numbered list of the two writes, in the order the flow sends them, and each item opens on the control that sends its write with the sentence that names what the write joins.
test('the two-step process is a numbered list with one control per item', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget({ forward: null }) }), actions)
	const list = elementsWithClass(tree, 'steps')[0]

	assert.ok(list !== undefined, 'the panel renders the list')
	assert.equal(list.tag, 'ol')
	assert.deepEqual(
		childElements(list).map((item) => item.tag),
		['li', 'li'],
	)
	assert.deepEqual(listItems(tree), [ADDRESS_ITEM, REVERSE_ITEM])
	// The control opens each item and is the item's only control, and both carry the item's own word: what tells the two steps apart is the item each control sits in.
	assert.deepEqual(stepItems(tree).map((item) => childElements(item)[0]?.tag), ['button', 'button'])
	assert.deepEqual(itemControls(tree).map((control) => control.text), [STEP_LABEL, STEP_LABEL])
	// Each control carries the inline step class and nothing else: it opens its item's sentence rather than standing beside it as a block, so it is not the page's `.button`, and a second class beside it would restate the paint the stylesheet already gives it.
	assert.deepEqual(
		stepItems(tree).map((item) => attributeOf(controlOf(item), 'class')),
		['steps__button', 'steps__button'],
	)

	assert.ok(inlineText(tree).includes(LEAD_IN), 'the lead-in states the process once')
	assert.ok(inlineText(tree).indexOf(LEAD_IN) < inlineText(tree).indexOf(ADDRESS_ITEM), 'the lead-in is above the first item')
})

// A step control is painted by the stylesheet and never by the render: both controls carry the inline step class and neither carries a `style` attribute, which the page's own policy refuses.
// What that class paints them with is read off the rendered controls in `test/browser/layout.spec.ts`, where a more specific rule or a reordered cascade is visible; a case reading the sheet's text cannot see either.
test('both step controls carry the inline step class and no style attribute', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget({ forward: null }) }), actions)
	const controls = stepItems(tree).map(controlOf)

	assert.equal(controls.length, 2, 'the Reverse list has two steps')
	for (const control of controls) {
		assert.equal(attributeOf(control, 'class'), 'steps__button', 'each step control carries the inline step class')
		assert.equal(attributeOf(control, 'style'), undefined, 'no step control carries an inline style')
	}
})

// Both controls carry one word, so each one names the item's own sentence as its description: the sentence names the step's two subjects, which is what tells the two steps apart to a reader who hears the controls without seeing the numerals.
test('each control describes itself by its own item\'s sentence', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget({ forward: null }) }), actions)
	const descriptions = stepItems(tree).map((item) => {
		const id = attributeOf(controlOf(item), 'aria-describedby')
		if (typeof id !== 'string') throw new Error('each control names the element that describes it')
		const described = elementTree(tree).find((element) => attributeOf(element, 'id') === id)
		if (described === undefined) throw new Error(`the control names an element the panel does not render: ${id}`)
		return inlineText(described)
	})

	assert.deepEqual(descriptions, [ADDRESS_ITEM, REVERSE_ITEM].map((item) => item.slice(STEP_LABEL.length)))
	assert.notEqual(descriptions[0], descriptions[1], 'the two descriptions name different steps')
})

// Both steps stay on screen whatever the read answered: a step the chain already satisfies keeps its sentence and its control, and only the click is gone, so a reader who reloads between the two writes finds the same two steps.
test('a satisfied step keeps its control and renders it disabled', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget() }), actions)

	// The two controls carry one word, so the item each one sits in is what tells the two steps apart.
	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: false, marks: 0 },
	])
	assert.deepEqual(listItems(tree), [ADDRESS_ITEM, REVERSE_ITEM])
})

// Each item is its sentence and its control and nothing more, so the state a reader sees is the control's own: the satisfied step and the waiting one are told apart by which control is disabled, not by words between the sentence and the button.
test('a done step and a waiting step state no words of their own', () => {
	const satisfied = viewPrimaryName(panelState({ target: ethTarget() }), actions)
	const waiting = viewPrimaryName(panelState({ target: ethTarget({ forward: OWNER }) }), actions)

	assert.deepEqual(listItems(satisfied), [ADDRESS_ITEM, REVERSE_ITEM])
	assert.deepEqual(listItems(waiting), [ADDRESS_ITEM, REVERSE_ITEM])
	// Both items keep one word, so the state a reader sees is which of the two controls is disabled, and the item says which step that is.
	assert.deepEqual(itemControls(satisfied), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: false, marks: 0 },
	])
	assert.deepEqual(itemControls(waiting), [
		{ text: STEP_LABEL, disabled: false, marks: 0 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	])
})

// A name that needs no transaction at all keeps both items and disables both controls: the list states the process, and the reader reads the state off the two controls rather than off a sentence about what is already done.
test('a name that needs no transaction renders both steps with both controls disabled', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget(), eth: { status: 'set', name: 'alice.eth', system: 'eth' } }), actions)

	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	])
})

// The second step waits for the first one's transaction to confirm, which is the chain's answer rather than a fact this page remembers, so its control is disabled while the first one is offered.
test('the reverse step is disabled until the name resolves forward to the account', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget({ forward: OWNER }) }), actions)

	assert.deepEqual(itemControls(tree)[1], { text: STEP_LABEL, disabled: true, marks: 0 })
})

// A `.gwei` name its holder answers forward is the same state in the other system: the coin-60 getter falls back to the holder, so the first step has nothing to write.
test('a .gwei name its holder already answers leaves the reverse step alone live', () => {
	const tree = viewPrimaryName(panelState({ target: gweiTarget() }), actions)

	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: false, marks: 0 },
	])
})

// The control that is running says so, and both controls stay disabled while any send from this page is in flight: the page has one send slot, so a second press could only be a second transaction under one intent.
test('the running step is the control whose write is in flight, with the spinner before the item\'s own word', () => {
	const running = panelState({ target: ethTarget({ forward: null }), tx: { status: 'pending', epoch: 5, flow: 'primary', sentSteps: [] }, running: 'address' })
	const tree = viewPrimaryName(running, actions)

	// The running control keeps the item's own word and draws the wait before it, so the word a reader hears is unchanged and the mark is the only thing telling the two controls apart.
	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 1 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	])
	const [firstItem] = stepItems(tree)
	assert.ok(firstItem !== undefined, 'the panel renders the first step')
	const mark = childElements(controlOf(firstItem))[0]
	assert.ok(mark !== undefined, 'the running control opens with the spinner')
	assert.equal(attributeOf(mark, 'class'), 'spinner')
	assert.equal(attributeOf(mark, 'aria-hidden'), 'true')
})

// A clear is a third write with a control of its own, so it is the clear's label that changes while it runs: neither step may take the reader's press for its own.
test('a clear in flight is the clear control\'s own busy state', () => {
	const clearing = panelState({ target: ethTarget(), gwei: { status: 'set', name: 'alice.gwei', system: 'gwei' }, tx: { status: 'pending', epoch: 5, flow: 'primary', sentSteps: [] }, running: 'clear' })
	const tree = viewPrimaryName(clearing, actions)

	assert.equal(clearButton(tree).text, CLEAR_SENDING, 'the pressed clear control says what is running')
	// Neither step is the write in flight, so neither draws a mark and both keep the item's own word.
	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	])
})

// The mark is the panel's signal that a write can still settle, and it is the same rule the name box's `Read` follows: a write in flight draws it, and a hold the page has stopped waiting on keeps every control disabled with its own label and no ring, because the panel's own line is what says why.
test('a hold the page has stopped waiting on draws no mark on either step or on the clear', () => {
	const options = { target: ethTarget(), gwei: { status: 'set', name: 'alice.gwei', system: 'gwei' }, running: 'clear' } as const
	const running = panelState({ ...options, tx: { status: 'pending', epoch: 5, flow: 'primary', sentSteps: [] } })
	assert.deepEqual(clearButton(viewPrimaryName(running, actions)), { text: CLEAR_SENDING, disabled: true, marks: 1 }, 'the write the page is waiting on draws its mark')

	for (const tx of terminalWriteHolds()) {
		const tree = viewPrimaryName(panelState({ ...options, tx }), actions)
		assert.deepEqual(
			itemControls(tree),
			[
				{ text: STEP_LABEL, disabled: true, marks: 0 },
				{ text: STEP_LABEL, disabled: true, marks: 0 },
			],
			`no step draws a mark while the hold is ${tx.status}`,
		)
		assert.deepEqual(clearButton(tree), { text: CLEAR, disabled: true, marks: 0 }, `the clear keeps its own label and draws no mark while the hold is ${tx.status}`)
	}
})

// A write stopped before it sent anything has no transaction to report, so its reason is the panel's own alert, above a list that keeps both items.
test('a resolver that refuses the write renders its refusal above two disabled controls', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget({ permission: REFUSED, forward: null }) }), actions)
	const banners = statedTextsWithRole(tree, 'status')

	assert.deepEqual(banners, [`Your account cannot set the Ethereum address record for alice.eth, because the name's resolver does not authorise your account.`])
	assert.deepEqual(statedTextsWithRole(tree, 'alert'), [], 'a chain read refusal is never alert text')
	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	])
	assert.equal(listItems(tree).length, 2, 'both steps are still stated beside the refusal')
})

// A name-level refusal refuses both steps at once, so it is stated once above them rather than twice beside two dead controls.
test('a name refusal the two steps share is one status banner above the list', () => {
	const tree = viewPrimaryName(panelState({ target: gweiTarget({ forward: null, permission: GWEI_REFUSED }) }), actions)
	const refusal = statusRefusal(tree)

	assert.equal(inlineText(refusal), `Your account does not hold alice.gwei, so you cannot set the Ethereum address record. ${formatAddress(OWNER)} holds it. Connect the account that holds alice.gwei.`)
	assert.deepEqual(statedTextsWithRole(tree, 'alert'), [], 'a chain read refusal is never alert text')
	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	])
})

// A zero-address `ownerOf` answer leaves the refusal no account to name, so it states the refusal and the fact and stops there.
test('a .gwei name another account holds with no recorded holder states the refusal and the fact and no remedy', () => {
	const tree = viewPrimaryName(panelState({ target: gweiTarget({ forward: null, permission: GWEI_NO_HOLDER }) }), actions)
	const refusal = statusRefusal(tree)

	assert.equal(inlineText(refusal), `Your account does not hold alice.gwei, so you cannot set the Ethereum address record. ${unknownHolderText('alice.gwei')}`)
	assert.deepEqual(childElements(refusal), [], 'no account is printed for an answer that named none')
	assert.equal(inlineText(tree).includes('Connect the account that holds alice.gwei'), false, 'no sentence asks the reader to connect an account the panel says it cannot identify')
})

// The entry is what gives the tab its subject, so an edit after the read refuses both steps: the list keeps the read's own name in its sentences, and the alert names the Read button that reads the new one.
test('an entry that no longer holds the read\'s target refuses both steps and leaves the clear offered', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget({ forward: null }), gwei: { status: 'set', name: 'alice.gwei', system: 'gwei' }, draft: 'bob.eth' }), actions)

	assert.deepEqual(statedTextsWithRole(tree, 'alert'), [`${NOT_READ} You can still clear the .gwei primary name, because that clears the name your account shows now.`])
	assert.deepEqual(itemControls(tree), [
		{ text: STEP_LABEL, disabled: true, marks: 0 },
		{ text: STEP_LABEL, disabled: true, marks: 0 },
	])
	assert.deepEqual(clearButton(tree), { text: CLEAR, disabled: false, marks: 0 }, 'the clear is still offered, and the refusal says so')
})

// A refusal a chain read answered reaches the panel's error channel when a click reports it, and it is alert text there because the element is inserted by the click: the region a name refusal fills is the banner slot above the list, which is on the page from the first render.
test('a click\'s refusal is alert text rather than a status banner', () => {
	const tree = viewPrimaryName(panelState({ target: gweiTarget(), error: { kind: 'not-owner', name: 'alice.gwei', holder: OWNER } }), actions)
	const alert = elementsWhere(tree, 'role', 'alert').find((element) => renderedText(element).includes('does not hold'))

	assert.ok(alert !== undefined, 'the click channel renders the refusal as an alert')
	assert.equal(inlineText(alert), `Your account does not hold alice.gwei, so you cannot set the Ethereum address record. ${formatAddress(OWNER)} holds it. Connect the account that holds alice.gwei.`)
})

// The fresh read a click makes of the target can fail with the resolver this app cannot drive, and no other branch of this panel prints that answer, so the click's channel renders it as the status banner the record editor uses.
test('an unknown resolver the click reports is the panel\'s status banner', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget(), error: { kind: 'unsupported', what: UNKNOWN_RESOLVER } }), actions)
	const banners = elementsWithClass(tree, 'banner').filter((element) => renderedText(element) !== '')

	assert.equal(banners.length, 1, 'the sentence is the panel\'s only stated banner')
	const [banner] = banners
	assert.ok(banner !== undefined)
	assert.equal(inlineText(banner), UNKNOWN_RESOLVER, 'the banner prints the sentence the read layer worded')
	assert.equal(attributeOf(banner, 'role'), 'status')
	assert.deepEqual(statedTextsWithRole(tree, 'alert'), [], 'an answer a chain read gave is never alert text')
})

// A fault of the round the click reads before it plans is one the reader can only retry, so it is alert text with no banner.
test('a fault the click\'s round reported is alert text', () => {
	const tree = viewPrimaryName(panelState({ target: ethTarget(), error: { kind: 'transport', message: 'The provider did not answer.' } }), actions)

	assert.deepEqual(statedTextsWithRole(tree, 'status'), [], 'a transport fault is not a chain answer')
	assert.deepEqual(statedTextsWithRole(tree, 'alert'), ['The provider did not answer.'])
})

// The panel draws no duration field, so an `input` answer about the record editor's period has no control here to point at: the sentence still reaches the alert channel rather than leaving the one combination of kind and field rendering nothing.
test('an input answer about a field this panel does not draw is alert text', () => {
	const message = 'The renewal period must be a whole number of years.'
	const tree = viewPrimaryName(panelState({ target: ethTarget({ forward: null }), error: { kind: 'input', field: 'duration', message } }), actions)
	const alertIds = elementsWhere(tree, 'role', 'alert').filter((element) => renderedText(element) !== '').map((element) => attributeOf(element, 'id'))

	assert.deepEqual(statedTextsWithRole(tree, 'alert'), [message], 'the alert channel prints the sentence the error carries')
	assert.deepEqual(alertIds, [undefined], 'this panel draws no duration field, so the message has no control to point at')
})

// A tab whose read has not started is the state a wallet move leaves with the tab area still on the page, and it keeps the two steps on the panel with their controls disabled: each item's sentence names the account alone, and the account is known before any read.
// A disabled control carries visible text saying why (docs/STYLE.md, section 9.7), so the alert slot states the store's own wording for the name the page does not hold: `noTargetText` asks for a name an emptied box owes the page, and reports a name the box holds that nothing has read.
test('an unread tab states the name the page does not hold and offers two disabled steps', () => {
	const tree = viewPrimaryName(panelState({ read: { status: 'idle' } }), actions)
	const typedTree = viewPrimaryName(panelState({ read: { status: 'idle' }, draft: 'alice.eth' }), actions)

	assert.deepEqual(statedTextsWithRole(tree, 'alert'), [ASK_FOR_A_NAME], 'the emptied box is asked for the name the two disabled steps would write')
	assert.deepEqual(statedTextsWithRole(typedTree, 'alert'), [NOT_READ], 'a box holding a name nothing has read says so, and names no press this render freezes')
	assert.deepEqual(itemControls(tree).map((control) => control.disabled), [true, true], 'nothing is offered before anything is read')
	assert.equal(elementsWithClass(tree, 'steps').length, 1, 'the list is on the page for a name the read has not named')
	assert.equal(clearButton(tree).disabled, true, 'the clear is on the panel and waits for the read too')
	// The region is on the page from the first render, so the round's marks land in content that is already there rather than arriving with the region that announces it.
	const region = statusRegion(tree)
	assert.equal(attributeOf(region, 'aria-live'), 'polite')
	assert.equal(elementsWhere(region, 'role', 'img').length, 0, 'an unread tab marks no value')
	assert.deepEqual(valueLines(tree), ['', ''], 'neither line states a label for a read that never started, and neither carries a mark')
})

// A failed read states its fault in the first of the region's two value lines and keeps the shape the panel has in every other state: the second line holds nothing because no value answered for it, the retry is stated in the alert slot above the two steps, and the steps stay on the page disabled.
// The fault is a sentence inside the region rather than a channel of its own, so a failure adds a sentence and no element.
test('a failed read states the fault in its first value line and keeps the two steps', () => {
	const tree = viewPrimaryName(panelState({ read: { status: 'failed', error: { kind: 'transport', message: 'The provider did not answer.' } } }), actions)

	assert.deepEqual(statedTextsWithRole(tree, 'alert'), [READ_FAILED])
	assert.deepEqual(valueLines(tree), ['The provider did not answer.', ''], 'the fault is the first line and the second keeps its place holding nothing')
	assert.deepEqual(itemControls(tree).map((control) => control.disabled), [true, true])
	assert.equal(elementsWhere(statusRegion(tree), 'role', 'img').length, 0, 'a failed round is not a round to mark')
})

// A settlement names the write that landed while the re-read it starts replaces the read, and a write that is not in flight never draws a wait on either step's control.
test('a settled write leaves the settlement copy and no running control', () => {
	const settled = panelState({ target: ethTarget({ forward: null }), tx: { status: 'confirmed', epoch: 5, flow: 'primary', hashes: [], sentSteps: [] }, lastChange: 'address' })

	assert.ok(inlineText(viewPrimaryName(settled, actions)).includes('Ethereum address record confirmed.'), 'the settlement names the write that landed')
	assert.deepEqual(itemControls(viewPrimaryName(settled, actions)).map((control) => control.marks), [0, 0], 'no control claims a write that is not in flight')
})

// The clear is offered for `.gwei` alone, because `NameNFT` reads token id 0 as a clear and the ENSv1 registrar has no such path: the control is on the panel in both states, and only its `disabled` says whether it can be pressed.
test('the clear control is on the panel in every state and enabled only for a `.gwei` primary name', () => {
	const withGwei = viewPrimaryName(panelState({ target: ethTarget(), gwei: { status: 'set', name: 'alice.gwei', system: 'gwei' } }), actions)
	const without = viewPrimaryName(panelState({ target: ethTarget() }), actions)

	assert.deepEqual(clearButton(withGwei), { text: CLEAR, disabled: false, marks: 0 })
	assert.deepEqual(clearButton(without), { text: CLEAR, disabled: true, marks: 0 })
})

// The elements the panel renders are the same while the round runs and after the answer lands, so nothing on the page is inserted, removed or moved when data arrives.
// The comparison is the depth-first tag sequence with the spinners elided, plus every control's tag, `id` and `type`; text, a slot's child, `disabled` and the attributes carrying a datum are what may change.
test('the panel renders one skeleton while the read runs and after it lands', () => {
	const loading = viewPrimaryName(panelState({ target: ethTarget({ forward: null }), read: { status: 'loading' } }), actions)
	const loaded = viewPrimaryName(panelState({ target: ethTarget({ forward: null }) }), actions)

	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded))
	assert.notDeepEqual(valueLines(loading), valueLines(loaded), 'the case is not comparing two identical renders')
	assert.equal(elementsWhere(loading, 'role', 'img').length, 2, 'the loading panel holds a mark for each value line')
	assert.equal(elementsWhere(loaded, 'role', 'img').length, 0, 'and the landed panel holds none')
})
