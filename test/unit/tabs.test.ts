import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Dispatch, Dispatchable, VNode } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import { createInitialState, TAB_ORDER } from '../../src/app/state.js'
import type { SettledTxStatus, State, TxFlow, TxState } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import type { InjectedProvider } from '../../src/wallet/eip1193.js'
import { flowTab, panelElementId, TAB_LIST_LABEL, TABS, tabElementId, tabSpec, titleElementId, viewActiveTab, viewTabs } from '../../src/ui/tabs.js'
import type { TabSpec } from '../../src/ui/tabs.js'
import { otherFlowHoldingSlotText, otherFlowOutcome } from '../../src/ui/tx-status.js'
import { declaredBy } from './stylesheet.js'
import { attributeOf, childElements, elementTree, elementsWhere, keyEvent, nextState, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'

const FLOWS: readonly TxFlow[] = ['eth', 'gwei', 'records', 'primary']

// Rendering a strip never dispatches, so the two dependency factories fail loudly instead of standing in for a chain or a wallet.
const actions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('rendering the strip never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('rendering the strip never reaches the transaction executor')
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

function panelText(vnode: VNode<State>): string {
	const panels = elementsWhere(vnode, 'role', 'tabpanel')
	assert.equal(panels.length, 1)
	const panel = panels[0]
	assert.ok(panel !== undefined)
	return renderedText(panel)
}

// The panel's own sentence for a flow the page has stopped driving, read by the role it is announced with rather than by either role's name: a prompt the wallet never answered is an alert, and a flow a wallet move stopped is a status, and one region states it in both.
function panelOutcomeText(vnode: VNode<State>): string {
	const panel = elementsWhere(vnode, 'role', 'tabpanel')[0]
	assert.ok(panel !== undefined)
	const regions = elementTree(panel).filter((element) => {
		const role = attributeOf(element, 'role')
		return role === 'alert' || role === 'status'
	})
	assert.equal(regions.length, 1)
	const region = regions[0]
	assert.ok(region !== undefined)
	return renderedText(region)
}

function hasClass(element: ElementVNode, name: string): boolean {
	const value = attributeOf(element, 'class')
	return typeof value === 'string' && value.split(' ').includes(name)
}

function elementsWithClass(root: VNode<State>, name: string): readonly ElementVNode[] {
	return elementTree(root).filter((element) => hasClass(element, name))
}

// The notice regions are the strip's own, outside the panel, so a case reads them by their class rather than by a role another status region on the page could also carry.
function noticeRegions(vnode: VNode<State>): readonly ElementVNode[] {
	return elementTree(vnode).filter((element) => hasClass(element, 'tabs__notice'))
}

function noticeText(vnode: VNode<State>): string {
	return noticeRegions(vnode).map((region) => renderedText(region)).join('')
}

// The focus effect carries the tab the press selected, and the injected port is what turns that into an element: the store names no element id of its own.
function focusedTabOf(result: Dispatchable<State>): unknown {
	assert.ok(Array.isArray(result), 'a keyboard move carries the focus effect')
	const effect: unknown = result[1]
	assert.ok(Array.isArray(effect), 'the effect is a [runner, props] pair')
	return effect[1]
}

function runEffect(result: Dispatchable<State>, dispatch: Dispatch<State>): void {
	assert.ok(Array.isArray(result), 'a keyboard move carries the focus effect')
	const effect: unknown = result[1]
	assert.ok(Array.isArray(effect), 'the effect is a [runner, props] pair')
	const runner: unknown = effect[0]
	const props: unknown = effect[1]
	assert.equal(typeof runner, 'function', 'the effect carries a runner')
	if (typeof runner !== 'function') return
	runner(dispatch, props)
}

function pairOf(spec: TabSpec): readonly [string, string] {
	return [spec.label, spec.sublabel]
}

test('the strip lists the three pairs in tab order and the store walks the same order', () => {
	assert.deepEqual(TABS.map(pairOf), [
		['Renew', 'Renew a name'],
		['Reverse', 'Primary name'],
		['Records', 'Edit records'],
	])
	// Written out rather than compared with `TAB_ORDER`, which is the list `TABS` is built from: an assertion against it would hold whatever that list said.
	assert.deepEqual(TABS.map((spec) => spec.tab), ['renew', 'reverse', 'records'])
	assert.deepEqual(TAB_ORDER, ['renew', 'reverse', 'records'])

	const strip = elementsWhere(viewTabs(connectedState(), actions), 'role', 'tablist')
	assert.equal(strip.length, 1)
	const list = strip[0]
	assert.ok(list !== undefined)
	assert.equal(attributeOf(list, 'aria-label'), TAB_LIST_LABEL)
})

// The strip renders the pair, not only the table it is built from: each tab carries its R name and its technical phrase as two spans, and the visible names on screen are exactly the three the page has.
test('each tab renders its own name and its paired sub-label in the strip', () => {
	const tabs = elementsWhere(viewTabs(connectedState(), actions), 'role', 'tab')
	assert.equal(tabs.length, 3)

	// The names are written out here rather than read off `TABS`, so a table that drifted from the copy this page is meant to show fails instead of passing.
	assert.deepEqual(tabs.map((tab) => elementsWithClass(tab, 'tabs__name').map((span) => renderedText(span))), [['Renew'], ['Reverse'], ['Records']])
	assert.deepEqual(tabs.map((tab) => elementsWithClass(tab, 'tabs__sublabel').map((span) => renderedText(span))), [
		['Renew a name'],
		['Primary name'],
		['Edit records'],
	])

	// One tab's rendered text is its pair and nothing else, so neither span can swap places with the other or lose its space; the walker joins nodes with a space of its own, so runs of spaces collapse before the comparison.
	assert.deepEqual(tabs.map((tab) => renderedText(tab).replace(/ +/g, ' ')), [
		'Renew Renew a name',
		'Reverse Primary name',
		'Records Edit records',
	])
	// The pair belongs to the tab that controls its own panel, so the rendered order is the table's order.
	for (const [index, spec] of TABS.entries()) {
		const tab = tabs[index]
		assert.ok(tab !== undefined)
		assert.equal(attributeOf(tab, 'id'), spec.tabId)
		assert.equal(renderedText(tab).replace(/ +/g, ' '), `${spec.label} ${spec.sublabel}`)
	}
})

// The ids are the ones the ARIA plumbing points at, so a case pins the pair rather than a string a later edit could drift from the element.
test('each tab pairs its element id with the panel it controls and the heading that names it', () => {
	assert.deepEqual(TABS.map((spec) => [spec.tabId, spec.panelId, spec.titleId]), [
		['tab-renew', 'panel-renew', 'renew-title'],
		['tab-reverse', 'panel-reverse', 'reverse-title'],
		['tab-records', 'panel-records', 'records-title'],
	])

	// Every id is derived from the tab it belongs to, so no literal in the table can drift from the element it names.
	for (const spec of TABS) {
		assert.equal(spec.tabId, tabElementId(spec.tab))
		assert.equal(spec.panelId, panelElementId(spec.tab))
		assert.equal(spec.titleId, titleElementId(spec.tab))
	}
})

test('each tab is a button, because a link would navigate and the page refuses a form', () => {
	for (const element of elementsWhere(viewTabs(connectedState(), actions), 'role', 'tab')) {
		assert.equal(element.tag, 'button')
		assert.equal(attributeOf(element, 'type'), 'button')
	}
	assert.deepEqual(elementTree(viewTabs(connectedState(), actions)).filter((element) => element.tag === 'form'), [])
})

// Only the selected panel is in the DOM, so only the selected tab names one: an `aria-controls` on any other tab would be an IDREF that resolves to nothing, and the attribute a tab carries has to name the panel that is there.
test('only the selected tab names a panel, and the panel it names is the one mounted', () => {
	for (const spec of TABS) {
		const rendered = viewTabs({ ...connectedState(), activeTab: spec.tab }, actions)
		const tabs = elementsWhere(rendered, 'role', 'tab')
		assert.equal(tabs.length, 3)
		assert.deepEqual(tabs.map((element) => attributeOf(element, 'aria-controls')), TABS.map((candidate) => (candidate.tab === spec.tab ? spec.panelId : undefined)))
		assert.deepEqual(tabs.map((element) => attributeOf(element, 'aria-selected')), TABS.map((candidate) => (candidate.tab === spec.tab ? 'true' : 'false')))
		const panels = elementsWhere(rendered, 'role', 'tabpanel')
		assert.equal(panels.length, 1)
		const panel = panels[0]
		assert.ok(panel !== undefined)
		assert.equal(attributeOf(panel, 'id'), spec.panelId)
	}
})

// The roving tabindex is what makes the strip one tab stop: the selected tab is reachable by Tab and the others are reachable by the arrow keys.
test('only the selected tab is a tab stop', () => {
	const tabs = elementsWhere(viewTabs({ ...connectedState(), activeTab: 'records' }, actions), 'role', 'tab')
	assert.deepEqual(tabs.map((element) => attributeOf(element, 'tabindex')), ['-1', '-1', '0'])
})

// Only the selected panel is in the DOM, so a reader who follows a tab always finds the panel its `aria-controls` names, and no other panel's copy is on the page to contradict it.
// The panel is read through the renderer that mounts it, which is also what the strip calls, so the case pins the panel and the strip does not stand in for it.
test('only the selected panel is rendered, and its name is the heading it keeps', () => {
	const selected: State = { ...connectedState(), activeTab: 'reverse' }
	const panels = elementsWhere(viewActiveTab(selected, actions), 'role', 'tabpanel')
	assert.equal(panels.length, 1)
	const panel = panels[0]
	assert.ok(panel !== undefined)
	assert.equal(attributeOf(panel, 'id'), panelElementId('reverse'))
	assert.equal(attributeOf(panel, 'aria-labelledby'), titleElementId('reverse'))
	const rendered = viewTabs(selected, actions)
	assert.equal(elementsWhere(rendered, 'role', 'tabpanel').length, 1)
	assert.equal(elementsWhere(rendered, 'id', panelElementId('renew')).length, 0)
	assert.equal(elementsWhere(rendered, 'id', panelElementId('records')).length, 0)

	// The panel's only heading carries the phrase the strip's sub-label already prints, and it is clipped rather than drawn: the panel opens straight into its body, and the heading is here so `aria-labelledby` resolves and the panel is named.
	const headings = elementTree(rendered).filter((element) => element.tag === 'h2')
	assert.equal(headings.length, 1)
	const heading = headings[0]
	assert.ok(heading !== undefined)
	assert.equal(attributeOf(heading, 'id'), titleElementId('reverse'))
	assert.equal(attributeOf(heading, 'class'), 'visually-hidden')
	assert.equal(renderedText(heading), 'Primary name')
	// The heading is the panel's first child, so nothing visible stands between the tab above and the body the panel opens on.
	const [first] = childElements(panel)
	assert.ok(first !== undefined)
	assert.equal(first.tag, 'h2')
})

// The page has one send slot and only one panel on screen, so a tab a reader is on may not be the tab whose transaction is running: the notice is what says why its own controls are inert, and it names the tab that holds the slot, which is the only place that flow's status is rendered.
test('a tab that does not own the flow in flight names the tab that holds it', () => {
	assert.deepEqual(FLOWS.map((flow) => tabSpec(flowTab(flow)).label), ['Renew', 'Renew', 'Records', 'Reverse'])

	for (const flow of FLOWS) {
		const owner = tabSpec(flowTab(flow))
		const tx: TxState = { status: 'pending', epoch: 2, flow, sentSteps: [] }
		for (const spec of TABS) {
			const rendered = viewTabs({ ...connectedState(), activeTab: spec.tab, tx }, actions)
			if (spec.tab === owner.tab) {
				assert.equal(noticeText(rendered), '', `the ${owner.label} tab owns the ${flow} flow, so it carries no notice`)
				continue
			}
			const sentence = otherFlowHoldingSlotText(owner.label, false, 'progressing')
			assert.equal(noticeText(rendered), sentence)
			const speaking = noticeRegions(rendered).filter((region) => renderedText(region) === sentence)
			assert.equal(speaking.length, 1)
			const notice = speaking[0]
			assert.ok(notice !== undefined)
			assert.equal(notice.tag, 'p')
			assert.equal(attributeOf(notice, 'class'), 'tabs__notice notice')
			assert.equal(attributeOf(notice, 'role'), 'status')
			// The sentence is the strip's, so the panel on screen is not where the reader meets it.
			assert.equal(panelText(rendered).includes(sentence), false)
		}
	}
})

test('the sentence names the owning tab, and no tab on screen with no flow in flight carries it', () => {
	assert.equal(
		otherFlowHoldingSlotText('Reverse', false, 'progressing'),
		'Another transaction from this page is still in progress in the Reverse tab, so these controls are disabled until it finishes.',
	)
	for (const spec of TABS) {
		assert.equal(noticeText(viewTabs({ ...connectedState(), activeTab: spec.tab }, actions)), '')
	}
})

// A flow the page has stopped driving is not a flow that will finish, so the strip states that instead of promising one, and it ends on the panel's own remedy rather than inventing a second way out.
// The remedy is read off the panel's sentence in this render instead of being written out again here, so the two places a reader meets this hold cannot drift onto two different ways forward.
// Both slices a `stuck` hold covers are driven, because each one's panel states the reload in a sentence of its own: the prompt the wallet never answered, and the flow a wallet move stopped after it had sent a transaction.
test("a stuck flow's sentence says the page has stopped waiting and ends on the panel's own reload", () => {
	const unanswered: TxState = { status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: [], stepsWhenPromptUnanswered: 0 }
	const stopping: TxState = { status: 'stopping', epoch: 3, flow: 'eth', cause: 'wallet', stoppedEpoch: 2, awaiting: 'transaction', sentSteps: ['other'] }
	const sentence = otherFlowHoldingSlotText('Renew', false, 'stuck')
	assert.notEqual(sentence, otherFlowHoldingSlotText('Renew', false, 'progressing'))
	assert.doesNotMatch(sentence, /until it finishes/, 'a stopped flow has no finish to promise')

	for (const tx of [unanswered, stopping]) {
		assert.equal(noticeText(viewTabs({ ...connectedState(), activeTab: 'records', tx }, actions)), sentence)
		// The panel states the flow's own sentence only while the store keeps the press the flow was started from, which is what tells the Renew panel which of its two status lines is this flow's.
		const panelState = connectedState()
		const held: State = { ...panelState, activeTab: 'renew', tx, renewal: { ...panelState.renewal, lastChange: 'renew' } }
		const panelSentences = panelOutcomeText(viewTabs(held, actions)).split('. ')
		const panelRemedy = panelSentences[panelSentences.length - 1]
		assert.ok(panelRemedy !== undefined)
		assert.ok(sentence.endsWith(panelRemedy), 'the strip names the remedy the panel beside it names, and not another one')
	}

	// The owning tab's copy says where the flow's status is instead of naming the tab the reader is already on, in the same shape the progressing sentence uses.
	const ownTab = otherFlowHoldingSlotText('Records', true, 'stuck')
	assert.doesNotMatch(ownTab, /Records tab/)
	assert.match(ownTab, /That transaction's status belongs on this tab/)
	assert.ok(ownTab.endsWith('Reload this page to start again.'), "the reload is the one action a stopped hold leaves, so the owning tab's copy ends on it")
})

// Every panel is replaced by its wallet gate before it renders any status of its own, so the tab that owns a flow shows nothing about it while the gate stands: the exemption follows the panel and not the tab, or the slot would be held silently.
test('a flow in flight is still announced on the tab that owns it while the wallet gate replaces its panel', () => {
	const gated: State = { ...connectedState(), wallet: { status: 'disconnected', epoch: 2 }, tx: { status: 'pending', epoch: 3, flow: 'records', sentSteps: [] } }
	const rendered = viewTabs({ ...gated, activeTab: 'records' }, actions)
	const sentence = otherFlowHoldingSlotText('Records', true, 'progressing')
	assert.equal(noticeText(rendered), sentence)
	// The reader is on the tab that holds the slot, so this copy says where the flow's own sentences are rather than sending them to the tab they are already on.
	assert.doesNotMatch(sentence, /Records tab/)
	assert.match(sentence, /That transaction's progress belongs on this tab/)
	const speaking = noticeRegions(rendered).filter((region) => renderedText(region) === sentence)
	assert.equal(speaking.length, 1)
	const notice = speaking[0]
	assert.ok(notice !== undefined)
	assert.equal(attributeOf(notice, 'role'), 'status')
})

test('a settlement the gated panel cannot show is announced on the tab that owns it', () => {
	const tx: Extract<TxState, { readonly status: SettledTxStatus }> = { status: 'reverted', epoch: 3, flow: 'primary', hashes: ['0x01'], reason: null, sentSteps: ['other'] }
	const gated: State = {
		...connectedState(),
		wallet: { status: 'wrong-network', epoch: 2, account: WALLET, chainId: 11155111n },
		tx,
	}
	const rendered = viewTabs({ ...gated, activeTab: 'reverse' }, actions)
	const outcome = otherFlowOutcome(tx, 'Reverse', 'own-tab')
	assert.equal(outcome.role, 'alert')
	assert.equal(noticeText(rendered), outcome.text)
	const speaking = noticeRegions(rendered).filter((region) => renderedText(region) === outcome.text)
	assert.equal(speaking.length, 1)
	const notice = speaking[0]
	assert.ok(notice !== undefined)
	assert.equal(attributeOf(notice, 'class'), 'tabs__notice error')

	// The reader is on the tab the flow belongs to, so the sentence states what happened and where the report is rather than telling them to open the tab they are already on.
	// The sentence is pinned whole, and its direction is the one the page draws: the wallet gate is the panel's own paragraph, and the panel stands above the strip's notice regions, so the notice it names is above this sentence.
	assert.equal(outcome.text, 'The primary name write in the Reverse tab was mined and reverted. What it reported belongs on this tab, behind the wallet notice above.')
	assert.doesNotMatch(outcome.text, /Open the Reverse tab/)
})

// A live region announces a change to text it already holds rather than the insertion of an element that arrives populated, and a region's role is not a mutation screen readers honour: the strip renders one paragraph per role before either has anything to say, and a sentence goes to the paragraph carrying its role while the other one carries no child at all.
test('the strip keeps one notice region per role outside the panel, and only one carries a sentence', () => {
	const quiet = noticeRegions(viewTabs(connectedState(), actions))
	assert.deepEqual(quiet.map((region) => attributeOf(region, 'role')), ['status', 'alert'])
	assert.deepEqual(quiet.map((region) => attributeOf(region, 'class')), ['tabs__notice notice', 'tabs__notice error'])
	assert.deepEqual(quiet.map((region) => renderedText(region)), ['', ''])
	// A region with nothing to say carries no child at all rather than an empty string, which is what lets the sheet reserve no space for it without depending on how a browser counts a zero-length text node.
	assert.deepEqual(quiet.map((region) => region.children.length), [0, 0])
	// The regions are the strip's, so the panel a switch replaces is not where they live.
	assert.equal(noticeRegions(viewTabs({ ...connectedState(), activeTab: 'records' }, actions)).length, 2)

	const holding = viewTabs({ ...connectedState(), tx: { status: 'pending', epoch: 2, flow: 'records', sentSteps: [] } }, actions)
	assert.deepEqual(noticeRegions(holding).map((region) => renderedText(region)), [otherFlowHoldingSlotText('Records', false, 'progressing'), ''])

	const failed: TxState = { status: 'failed', epoch: 2, flow: 'records', hashes: [], error: { kind: 'input', field: 'name', message: 'The record write stopped.' }, sentSteps: [], failedStep: 'before-send' }
	const alerting = noticeRegions(viewTabs({ ...connectedState(), tx: failed }, actions))
	assert.deepEqual(alerting.map((region) => attributeOf(region, 'role')), ['status', 'alert'])
	assert.equal(alerting[0] === undefined ? null : renderedText(alerting[0]), '')
	assert.ok((alerting[1] === undefined ? '' : renderedText(alerting[1])).startsWith('The record save in the Records tab failed.'))
})

// The regions follow the panel rather than standing between it and the strip, so nothing is drawn between the tabs' bottom edge and the panel's top edge, and they stay outside the panel because a tab switch replaces it: the order of the shell's own children is the whole of what this case reads.
// They are the shell's last children rather than its first, so a sentence that appears because a flow settled while the reader is on another tab cannot move the strip out from under the pointer.
test('the strip and the panel come before the notice regions', () => {
	const strip = elementsWhere(viewTabs(connectedState(), actions), 'class', 'tabs')
	assert.equal(strip.length, 1)
	const root = strip[0]
	assert.ok(root !== undefined)
	assert.deepEqual(childElements(root).map((element) => attributeOf(element, 'class')), ['tabs__list', 'tabs__panel', 'tabs__notice notice', 'tabs__notice error'])
})

// A flow settles on the tab that owns it, and the reader is often on another one: the outcome has to reach them there, because the owning tab is not in the DOM to say it.
test('a hidden flow that failed is announced on the tab on screen and named as an alert', () => {
	const failed: TxState = { status: 'failed', epoch: 2, flow: 'primary', hashes: [], error: { kind: 'input', field: 'name', message: 'The primary name your account shows changed since this tab read it.' }, sentSteps: [], failedStep: 'before-send' }
	const outcome = otherFlowOutcome(failed, 'Reverse', 'other-tab')
	assert.equal(outcome.role, 'alert')

	const rendered = viewTabs({ ...connectedState(), activeTab: 'renew', tx: failed }, actions)
	const speaking = noticeRegions(rendered).filter((region) => renderedText(region) === outcome.text)
	assert.equal(speaking.length, 1)
	const notice = speaking[0]
	assert.ok(notice !== undefined)
	assert.equal(attributeOf(notice, 'role'), 'alert')
	assert.equal(attributeOf(notice, 'class'), 'tabs__notice error')
	assert.match(outcome.text, /^The primary name write in the Reverse tab failed\. Open the Reverse tab to read what it reported\.$/)
})

// A wallet that cannot be used replaces every panel with its gate, so the tab that owns a settled flow cannot show the settlement either: that copy names the tab which will report it without sending the reader to a panel that has nothing to show.
test('a settlement reached while every panel is gated names the owning tab and what has to happen first', () => {
	const tx: TxState = { status: 'superseded', epoch: 3, flow: 'eth', cause: 'chain', hashes: [], sentSteps: [] }
	const gated: State = {
		...connectedState(),
		wallet: { status: 'wrong-network', epoch: 2, account: WALLET, chainId: 11155111n },
		tx,
	}
	const outcome = otherFlowOutcome(tx, 'Renew', 'gated-tabs')
	assert.equal(outcome.role, 'status')
	assert.match(outcome.text, /^The transaction in the Renew tab stopped when your wallet moved\./)
	assert.match(outcome.text, /The Renew tab reports it once your wallet can be used/)
	assert.doesNotMatch(outcome.text, /Open the Renew tab/)
	// The sentence names what has to change rather than where the gate is drawn: a disconnected wallet's bar carries only the connect button, so a pointer to a notice above it would point at nothing.
	assert.doesNotMatch(outcome.text, /notice above/)

	const rendered = viewTabs({ ...gated, activeTab: 'records' }, actions)
	assert.equal(noticeText(rendered), outcome.text)
	// The gate is the whole of what the panel on screen says, which is why the notice above it has to carry the reason it says nothing.
	const panel = panelText(rendered)
	assert.match(panel, /Wrong network: your wallet is on another chain/)
	assert.doesNotMatch(panel, /stopped when your wallet moved/)
})

// The two `.eth` presses share one flow tag, so a settled notice names the press the step record kept rather than the flow: without that, a reader on Records cannot tell which of the two transactions landed.
test('a settled .eth notice names the press the record kept, and names the transaction when the flow sent nothing', () => {
	const approval: TxState = { status: 'confirmed', epoch: 4, flow: 'eth', hashes: ['0x01'], sentSteps: ['approval'] }
	const renewal: TxState = { status: 'confirmed', epoch: 4, flow: 'eth', hashes: ['0x02'], sentSteps: ['other'] }
	assert.equal(otherFlowOutcome(approval, 'Renew', 'other-tab').text, 'The USDC approval in the Renew tab was confirmed on chain. Open the Renew tab to read what it reported.')
	assert.equal(otherFlowOutcome(renewal, 'Renew', 'other-tab').text, 'The .eth renewal in the Renew tab was confirmed on chain. Open the Renew tab to read what it reported.')

	// A flow that handed nothing to the wallet records no step, so its settlement names the transaction rather than one of the two presses it never sent.
	const stopped: TxState = { status: 'superseded', epoch: 4, flow: 'eth', cause: 'wallet', hashes: [], sentSteps: [] }
	assert.equal(otherFlowOutcome(stopped, 'Renew', 'other-tab').text, 'The transaction in the Renew tab stopped when your wallet moved. Open the Renew tab to read what it reported.')
})

test('a hidden flow that was confirmed is announced politely, and the tab that owns it carries no notice', () => {
	const confirmed: TxState = { status: 'confirmed', epoch: 2, flow: 'records', hashes: ['0x01'], sentSteps: [] }
	const outcome = otherFlowOutcome(confirmed, 'Records', 'other-tab')
	assert.equal(outcome.role, 'status')

	const rendered = viewTabs({ ...connectedState(), activeTab: 'renew', tx: confirmed }, actions)
	const speaking = noticeRegions(rendered).filter((region) => renderedText(region) === outcome.text)
	assert.equal(speaking.length, 1)
	const notice = speaking[0]
	assert.ok(notice !== undefined)
	assert.equal(attributeOf(notice, 'role'), 'status')
	assert.equal(attributeOf(notice, 'class'), 'tabs__notice notice')
	assert.doesNotMatch(noticeText(viewTabs({ ...connectedState(), activeTab: 'records', tx: confirmed }, actions)), new RegExp(outcome.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('a tab that is clicked selects its own tab and nothing else', () => {
	const live = { ...connectedState(), nameEntry: { draft: 'alice.gwei', error: null, filled: null, submitted: null } }
	const next = nextState(actions.tabSelected(live, { tab: 'records' }))
	assert.equal(next.activeTab, 'records')
	assert.equal(next.tx, live.tx)
	assert.equal(next.renewal, live.renewal)
	assert.equal(next.records, live.records)
	assert.equal(next.primary, live.primary)
	assert.equal(next.nameEntry, live.nameEntry)
	assert.equal(actions.tabSelected(next, { tab: 'records' }), next)
})

// A send belongs to one tab and the slot is page-wide, so switching tabs while it runs changes the panel on screen and nothing about the transaction.
test('a tab selected beside a flow in flight moves the panel and leaves the flow alone', () => {
	const sending: State = { ...connectedState(), tx: { status: 'pending', epoch: 4, flow: 'primary', sentSteps: ['other'] } }
	const next = nextState(actions.tabSelected(sending, { tab: 'reverse' }))
	assert.equal(next.activeTab, 'reverse')
	assert.equal(next.tx, sending.tx)
})

test('the arrow keys move selection to the neighbouring tab and wrap at either end', () => {
	const cases: readonly [State, string, string][] = [
		[connectedState(), 'ArrowRight', 'reverse'],
		[connectedState(), 'ArrowDown', 'reverse'],
		[{ ...connectedState(), activeTab: 'reverse' }, 'ArrowRight', 'records'],
		[{ ...connectedState(), activeTab: 'records' }, 'ArrowRight', 'renew'],
		[connectedState(), 'ArrowLeft', 'records'],
		[{ ...connectedState(), activeTab: 'records' }, 'ArrowUp', 'reverse'],
	]
	for (const [state, key, expected] of cases) {
		const result = actions.tabKeyPressed(state, keyEvent(key))
		assert.equal(nextState(result).activeTab, expected)
		assert.equal(focusedTabOf(result), expected)
	}
})

test('Home and End select the first and last tab and focus it', () => {
	const home = actions.tabKeyPressed({ ...connectedState(), activeTab: 'records' }, keyEvent('Home'))
	assert.equal(nextState(home).activeTab, 'renew')
	assert.equal(focusedTabOf(home), 'renew')

	const end = actions.tabKeyPressed(connectedState(), keyEvent('End'))
	assert.equal(nextState(end).activeTab, 'records')
	assert.equal(focusedTabOf(end), 'records')
})

// Focus is a port rather than a DOM call, so the effect is exercised the way the composition root will run it.
test('the keyboard move hands the selected tab to the injected focus port', () => {
	const focused: string[] = []
	const driven = createActions({
		focusTab: (tab) => {
			focused.push(tab)
		},
		focusNameEntry: () => undefined,
		createChainClient: () => {
			throw new Error('a keyboard move never reaches the chain client')
		},
		createPorts: () => {
			throw new Error('a keyboard move never reaches the transaction executor')
		},
	})
	runEffect(driven.tabKeyPressed(connectedState(), keyEvent('ArrowRight')), () => undefined)
	runEffect(driven.tabKeyPressed({ ...connectedState(), activeTab: 'reverse' }, keyEvent('End')), () => undefined)
	assert.deepEqual(focused, ['reverse', 'records'])
})

// A press that moves nothing still focuses the selected tab, because a keyboard reader who presses Home on the first tab has asked to land on it.
test('a key that selects the tab already selected still moves focus to it', () => {
	const result = actions.tabKeyPressed(connectedState(), keyEvent('Home'))
	assert.equal(nextState(result).activeTab, 'renew')
	assert.equal(focusedTabOf(result), 'renew')
})

// The keys the strip consumes do not also scroll the page, and a key it does not act on is left to the browser untouched.
test('a handled key is consumed and a key the strip does not act on is not', () => {
	const handled = keyEvent('ArrowRight')
	nextState(actions.tabKeyPressed(connectedState(), handled))
	assert.equal(handled.defaultPrevented, true)

	const unhandled = keyEvent('a')
	const state = connectedState()
	assert.equal(actions.tabKeyPressed(state, unhandled), state)
	assert.equal(unhandled.defaultPrevented, false)
})

test('a key the strip does not act on, and a modified arrow, leave the selection alone', () => {
	const state = connectedState()
	assert.equal(actions.tabKeyPressed(state, keyEvent('a')), state)
	assert.equal(actions.tabKeyPressed(state, keyEvent('Tab')), state)
	assert.equal(actions.tabKeyPressed(state, keyEvent('ArrowRight', 'altKey')), state)
	assert.equal(actions.tabKeyPressed(state, keyEvent('ArrowRight', 'metaKey')), state)
	assert.equal(actions.tabKeyPressed(state, new Event('keydown')), state)
})

test('every flow names the one tab that owns it', () => {
	assert.deepEqual(FLOWS.map(flowTab), ['renew', 'renew', 'records', 'reverse'])
	assert.equal(tabSpec(flowTab('primary')).label, 'Reverse')
})

// The property names one rule declares, read one per line: the sheet writes one declaration per line, so a line's leading name is the declaration and no value it holds can be mistaken for another.
function declaredProperties(rule: string): readonly string[] {
	const names: string[] = []
	for (const line of rule.split('\n')) {
		const match = /^\s*([a-z-]+)\s*:/.exec(line)
		const name = match?.[1]
		if (name !== undefined) names.push(name)
	}
	return names
}

// The shorthands that set a side's border colour along with its width and style, so declaring one is putting a colour on the tab as surely as declaring a `-color` property is.
const BORDER_SIDE_SHORTHANDS = new Set(['border-top', 'border-right', 'border-bottom', 'border-left', 'border-block', 'border-inline', 'border-block-start', 'border-block-end', 'border-inline-start', 'border-inline-end'])

function declaresBorderColour(property: string): boolean {
	if (property === 'border') return true
	if (property.startsWith('border-') && property.endsWith('-color')) return true
	return BORDER_SIDE_SHORTHANDS.has(property)
}

// The selected tab's rule declares no border colour at all, which is what keeps selection to the surface and the text colour: the rendered join and the other three edges are read off the built page in `test/browser/tabs.spec.ts`, while a property the sheet never declares has no rendered form, so the sheet is where the ban itself is visible.
test('the selected-tab rule declares no border colour of its own', () => {
	const coloured = declaredProperties(declaredBy('.tabs__tab[aria-selected="true"]')).filter(declaresBorderColour)
	assert.deepEqual(coloured, [], `the selected-tab rule must declare no border colour, and it declares ${coloured.join(', ')}`)
})
