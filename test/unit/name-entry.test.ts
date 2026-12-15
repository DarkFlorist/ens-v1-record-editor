import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VNode } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import { createInitialState, sendSlotHold } from '../../src/app/state.js'
import type { State, TxState } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import type { InjectedProvider } from '../../src/wallet/eip1193.js'
import { NAME_ENTRY_ERROR_ID, NAME_ENTRY_SUBMIT_LABEL, viewNameEntry } from '../../src/ui/name-entry.js'
import { viewShell } from '../../src/ui/shell.js'
import { TABS } from '../../src/ui/tabs.js'
import { TX_PENDING } from '../../src/ui/tx-status.js'
import { attributeOf, childElements, collectText, elementsWhere, elementTree, isElement, isText, keyEvent, nextState, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const SUBNAME = 'sub.vitalik.eth'
const SUBNAME_REFUSAL = 'sub.vitalik.eth is a subname, and renewal works on a second-level name such as alice.gwei or alice.eth.'

const actions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('rendering the entry never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('rendering the entry never reaches the transaction executor')
	},
})

function fakeProvider(): InjectedProvider {
	return {
		request: async () => [],
		on: () => undefined,
		removeListener: () => undefined,
	}
}

function connectedState(): State {
	return {
		...createInitialState({ injected: { status: 'available', provider: fakeProvider() } }),
		wallet: { status: 'connected', epoch: 1, account: WALLET, chainId: CHAIN_ID },
	}
}

function firstWhere(vnode: VNode<State> | null, attribute: string, value: string): ElementVNode {
	const found = elementsWhere(vnode, attribute, value)[0]
	assert.ok(found !== undefined, `expected an element with ${attribute}=${value}`)
	return found
}

function occurrences(vnode: VNode<State> | null, sentence: string): number {
	const collected: string[] = []
	collectText(vnode, collected)
	return collected.filter((line) => line === sentence).length
}

function entryState(draft: string): State {
	return { ...connectedState(), nameEntry: { draft, error: null, filled: null, submitted: null } }
}

test('the entry is one labelled box and one button, with no form around it', () => {
	const rendered = viewNameEntry({ value: 'alice.gwei', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error: null, sendSlot: 'free' })
	const label = firstWhere(rendered, 'for', 'name-entry')
	assert.equal(label.tag, 'label')
	const input = firstWhere(rendered, 'id', 'name-entry')
	assert.equal(input.tag, 'input')
	assert.equal(attributeOf(input, 'type'), 'text')
	assert.equal(attributeOf(input, 'value'), 'alice.gwei')

	const buttons = elementTree(rendered).filter((element) => element.tag === 'button')
	assert.equal(buttons.length, 1)
	const control = buttons[0]
	assert.ok(control !== undefined)
	assert.equal(attributeOf(control, 'type'), 'button')
	assert.equal(renderedText(control), NAME_ENTRY_SUBMIT_LABEL)
	assert.deepEqual(elementTree(rendered).filter((element) => element.tag === 'form'), [])
})

// The entry's label is the page's shortest control name, and the one copy pin this file keeps: the Records tab's `Re-read the records` begins with it, so a spec that finds this control by role has to ask for the whole name.
test('the entry button is labelled Read', () => {
	assert.equal(NAME_ENTRY_SUBMIT_LABEL, 'Read')
	const rendered = viewNameEntry({ value: 'alice.gwei', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error: null, sendSlot: 'free' })
	const button = elementTree(rendered).find((element) => element.tag === 'button')
	assert.ok(button !== undefined, 'the entry renders its one button')
	assert.equal(renderedText(button), 'Read')
})

// The name-level refusal is the only one this page renders beside the box, and it sits directly under it with the input pointing at it.
test('a name-level error renders once, directly after the entry, and the input points at it', () => {
	const error = { kind: 'input', field: 'name', message: 'This page reads .gwei and .eth names, so vitalik.com cannot be read here.' } as const
	const rendered = viewNameEntry({ value: 'vitalik.com', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error, sendSlot: 'free' })
	const container = firstWhere(rendered, 'class', 'name-entry')
	assert.deepEqual(childElements(container).map((element) => attributeOf(element, 'class')), ['name-entry__label', 'name-entry__field', 'name-entry__actions', 'error'])

	const message = elementsWhere(rendered, 'id', NAME_ENTRY_ERROR_ID)
	assert.equal(message.length, 1)
	assert.equal(attributeOf(message[0] ?? container, 'role'), 'alert')
	assert.equal(occurrences(rendered, error.message), 1)

	const input = firstWhere(rendered, 'id', 'name-entry')
	assert.equal(attributeOf(input, 'aria-invalid'), 'true')
	assert.equal(attributeOf(input, 'aria-describedby'), NAME_ENTRY_ERROR_ID)
})

test('an entry holding a name nothing refused carries no error and no pointer to one', () => {
	const rendered = viewNameEntry({ value: 'alice.gwei', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error: null, sendSlot: 'free' })
	assert.deepEqual(elementsWhere(rendered, 'id', NAME_ENTRY_ERROR_ID), [])
	const input = firstWhere(rendered, 'id', 'name-entry')
	assert.equal(attributeOf(input, 'aria-invalid'), 'false')
	assert.equal(attributeOf(input, 'aria-describedby'), undefined)
})

// The box and its button are the one pair the send slot governs: a read in flight leaves both usable, because no tab's figures move under it, while a send in flight freezes both, because every tab's displayed target is derived from this draft and the name in flight was read from it.
test('the entry stays usable while a name is being read and is frozen while a send holds the slot', () => {
	const idle = viewNameEntry({ value: 'alice.gwei', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error: null, sendSlot: 'free' })
	const idleButton = elementTree(idle).find((element) => element.tag === 'button')
	assert.ok(idleButton !== undefined)
	assert.equal(attributeOf(idleButton, 'disabled'), false)
	assert.equal(attributeOf(firstWhere(idle, 'id', 'name-entry'), 'disabled'), false)

	const sending: State = { ...entryState('alice.gwei'), activeTab: 'records', tx: { status: 'pending', epoch: 2, flow: 'records', sentSteps: [] } }
	const rendered = viewShell(sending, actions)
	const button = submitButton(rendered)
	assert.equal(attributeOf(button, 'disabled'), true)
	const input = firstWhere(rendered, 'id', 'name-entry')
	assert.equal(attributeOf(input, 'disabled'), true)
	assert.equal(attributeOf(input, 'value'), 'alice.gwei')

	// The mark is drawn only while the send can still progress, and the page states that same wait in words in the panel's own progress line.
	assert.equal(markOn(button), true)
	const progress = elementsWhere(rendered, 'aria-busy', 'true')
	assert.equal(progress.length, 1, 'the panel states the pending send on its one busy line')
	assert.equal(renderedText(progress[0] ?? null), TX_PENDING)

	// Both holds the page has stopped driving keep the box and its control disabled, but draw no mark: the panel's own sentence is the reason, and no wait is left turning for a flow only a reload can end.
	for (const tx of terminalSends()) {
		const page = viewShell({ ...sending, tx }, actions)
		const control = submitButton(page)
		assert.equal(attributeOf(control, 'disabled'), true, `the control stays disabled while the send is ${tx.status}`)
		assert.equal(attributeOf(firstWhere(page, 'id', 'name-entry'), 'disabled'), true, `the input stays disabled while the send is ${tx.status}`)
		assert.equal(markOn(control), false, `the mark is absent while the send is ${tx.status}`)
		assert.deepEqual(elementsWhere(page, 'aria-busy', 'true'), [], `no region is left flagged busy while the page has stopped waiting on the ${tx.status} send, so the sentence that states the hold is announced rather than withheld`)
	}
})

// A prompt the wallet answered after this page had stopped waiting is the one `unanswered` slice the page is still progressing on: the store keeps the slice unanswered while the flow waits for that transaction's receipt, and the step the late answer reports is what grows the record past the count taken at the timeout.
// So the mark follows what the flow is doing rather than the status name, and the frozen control draws the wait exactly while a wait is running.
test('a prompt the wallet answered late leaves the page progressing, and the frozen control draws the mark', () => {
	// The Records panel states a held flow's own status without a read of its own, so this case renders there: which flow holds the slot does not decide the flag.
	const prompting: State = { ...entryState('alice.gwei'), activeTab: 'records', tx: { status: 'pending', epoch: 2, flow: 'records', sentSteps: [] } }
	const held = nextState(actions.txSignatureUnanswered(prompting, { epoch: 2 }))
	assert.equal(sendSlotHold(held.tx), 'stuck')
	const heldShell = viewShell(held, actions)
	assert.equal(markOn(submitButton(heldShell)), false, 'a prompt still open is no wait the page is running')
	// The line that states that hold is the whole of what the page says about it, so it is announced rather than deferred by a region left flagged busy.
	assert.deepEqual(elementsWhere(heldShell, 'aria-busy', 'true'), [], 'a prompt the page has stopped waiting on leaves no region flagged busy')
	assert.ok(renderedText(heldShell).includes('has not answered the confirmation prompt'), 'the hold the flag is withheld from is stated in words')

	const answered = nextState(actions.txStepSent(held, { epoch: 2, steps: ['approval', 'other'] }))
	assert.equal(answered.tx.status, 'unanswered')
	assert.equal(sendSlotHold(answered.tx), 'progressing')
	const answeredShell = viewShell(answered, actions)
	const control = submitButton(answeredShell)
	assert.equal(attributeOf(control, 'disabled'), true, 'the receipt wait still freezes the box')
	assert.equal(markOn(control), true, 'the page is waiting for that receipt, so the mark is drawn')
	// The flag follows that same progress: the one line the page is still waiting on is the one that keeps it.
	const lateLines = elementsWhere(answeredShell, 'aria-busy', 'true')
	assert.equal(lateLines.length, 1, 'the receipt wait a late answer leads to is the one busy line of that render')
	assert.ok(renderedText(lateLines[0] ?? null).includes('answered the confirmation prompt after this page had stopped waiting for it'))
})

function submitButton(rendered: VNode<State>): ElementVNode {
	const button = elementTree(rendered).find((element) => element.tag === 'button' && renderedText(element) === NAME_ENTRY_SUBMIT_LABEL)
	assert.ok(button !== undefined)
	return button
}

function markOn(button: ElementVNode): boolean {
	return elementTree(button).some((element) => attributeOf(element, 'class') === 'spinner')
}

// The two holds a render draws no mark for: a prompt with nothing recorded past its own timeout, and a flow a wallet move superseded while its signature prompt was open.
function terminalSends(): readonly TxState[] {
	return [
		{ status: 'unanswered', epoch: 2, flow: 'records', sentSteps: [], stepsWhenPromptUnanswered: 0 },
		{ status: 'stopping', epoch: 3, flow: 'records', cause: 'wallet', stoppedEpoch: 2, awaiting: 'signature', sentSteps: [] },
	]
}

// Enter in the field submits what the button submits, because the page carries no form to press.
test('Enter in the field submits the name and any other key leaves the entry alone', () => {
	const state = entryState('alice.gwei')
	assert.equal(actions.nameEntryKeyPressed(state, keyEvent('a')), state)
	const entered = nextState(actions.nameEntryKeyPressed(state, keyEvent('Enter')))
	assert.deepEqual(entered.renewal.subject, { name: 'alice.gwei', system: 'gwei' })
	assert.equal(entered.nameEntry.draft, 'alice.gwei')
})

test('the name-level error is rendered once on the page and never inside a tab', () => {
	const error = { kind: 'input', field: 'name', message: 'This page reads .gwei and .eth names, so vitalik.com cannot be read here.' } as const
	const state: State = { ...entryState('vitalik.com'), nameEntry: { draft: 'vitalik.com', error, filled: null, submitted: null } }
	const rendered = viewShell(state, actions)
	assert.equal(occurrences(rendered, error.message), 1)

	const entry = firstWhere(rendered, 'class', 'name-entry')
	assert.equal(occurrences(entry, error.message), 1)
	for (const spec of TABS) {
		const panels = elementsWhere(rendered, 'id', spec.panelId)
		for (const panel of panels) assert.equal(occurrences(panel, error.message), 0)
	}
})

// A refusal one tab's read answered stays in that tab: it is about that tab's subject, and the shared box says nothing about it.
test('a tab-level error stays in its own panel and out of the shared entry', () => {
	const submitted: State = entryState(SUBNAME)
	const state: State = {
		...submitted,
		nameEntry: { ...submitted.nameEntry, submitted: SUBNAME },
		renewal: { ...submitted.renewal, subject: { name: SUBNAME, system: 'gwei' }, draftError: { kind: 'input', field: 'name', message: SUBNAME_REFUSAL } },
	}
	const rendered = viewShell(state, actions)
	assert.equal(occurrences(rendered, SUBNAME_REFUSAL), 1)
	assert.equal(occurrences(firstWhere(rendered, 'class', 'name-entry'), SUBNAME_REFUSAL), 0)
	const panel = firstWhere(rendered, 'id', 'panel-renew')
	assert.equal(occurrences(panel, SUBNAME_REFUSAL), 1)
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'name-entry'), 'aria-invalid'), 'false')

	// The tab the error belongs to is the only one that carries it: the same state with the Records tab selected renders the sentence nowhere.
	const onRecords = viewShell({ ...state, activeTab: 'records' }, actions)
	assert.equal(occurrences(onRecords, SUBNAME_REFUSAL), 0)
})

// A frozen control is drawn as waiting rather than described: the mark comes before the label, and the label is the same word in both states, so the wait is drawn on the control a send freezes and a spec that reaches it by name still finds it.
test('the frozen entry button draws the mark before its unchanged label', () => {
	const idle = viewNameEntry({ value: 'alice.gwei', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error: null, sendSlot: 'free' })
	const idleButton = elementTree(idle).find((element) => element.tag === 'button')
	assert.ok(idleButton !== undefined, 'the entry renders its one button')
	assert.equal(renderedText(idleButton), NAME_ENTRY_SUBMIT_LABEL)
	assert.deepEqual(childElements(idleButton), [], 'an idle control draws no mark')

	const frozen = viewNameEntry({ value: 'alice.gwei', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error: null, sendSlot: 'progressing' })
	const frozenButton = elementTree(frozen).find((element) => element.tag === 'button')
	assert.ok(frozenButton !== undefined, 'the frozen entry renders its one button')
	const children = frozenButton.children
	assert.equal(children.length, 2, 'the control holds the mark and the label and nothing else')
	const mark = children[0]
	assert.ok(mark !== undefined, 'the mark comes first')
	assert.ok(isElement(mark), 'the first child is the mark rather than text')
	assert.equal(attributeOf(mark, 'class'), 'spinner')
	assert.equal(attributeOf(mark, 'aria-hidden'), 'true')
	assert.equal(attributeOf(mark, 'aria-label'), undefined, 'the mark adds no name of its own')
	const label = children[1]
	assert.ok(label !== undefined, 'the label follows the mark')
	assert.ok(isText(label), 'the label is its own text node rather than an element')
	assert.equal(label.tag, NAME_ENTRY_SUBMIT_LABEL)
	assert.equal(renderedText(frozenButton), NAME_ENTRY_SUBMIT_LABEL, 'the control answers to Read in both states')
})

// The mark on the frozen control is the whole of what a frozen box states: the entry is the label, the field and the actions in both states, with no sentence beside them.
test('a frozen entry carries no sentence beside the box', () => {
	const frozen = viewNameEntry({ value: 'alice.gwei', onInput: actions.nameChanged, onSubmit: actions.nameSubmitted, onKeyDown: actions.nameEntryKeyPressed, error: null, sendSlot: 'progressing' })
	const entry = firstWhere(frozen, 'class', 'name-entry')
	assert.deepEqual(childElements(entry).map((element) => attributeOf(element, 'class')), ['name-entry__label', 'name-entry__field', 'name-entry__actions'])
	assert.equal(attributeOf(firstWhere(frozen, 'id', 'name-entry'), 'disabled'), true)
})
