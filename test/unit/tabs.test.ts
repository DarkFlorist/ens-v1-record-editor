import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Dispatch, Dispatchable, VNode } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import { createInitialState, TAB_ORDER } from '../../src/app/state.js'
import type { State, TxFlow, TxState } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import type { InjectedProvider } from '../../src/wallet/eip1193.js'
import { panelElementId, TAB_LIST_LABEL, TABS, tabElementId, titleElementId, viewActiveTab, viewTabs } from '../../src/ui/tabs.js'
import type { TabSpec } from '../../src/ui/tabs.js'
import { TX_PENDING } from '../../src/ui/tx-status.js'
import { declaredBy } from './stylesheet.js'
import { attributeOf, childElements, elementTree, elementsWhere, keyEvent, nextState, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'

const FLOWS: readonly TxFlow[] = ['eth', 'gwei', 'records', 'primary']

// The tab each flow's status is rendered in: this file's own reading, because the panel that shows a flow's report is the tab named here.
const FLOW_TAB: Readonly<Record<TxFlow, string>> = { eth: 'renew', gwei: 'renew', records: 'records', primary: 'reverse' }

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

function hasClass(element: ElementVNode, name: string): boolean {
	const value = attributeOf(element, 'class')
	return typeof value === 'string' && value.split(' ').includes(name)
}

function elementsWithClass(root: VNode<State>, name: string): readonly ElementVNode[] {
	return elementTree(root).filter((element) => hasClass(element, name))
}

// The focus effect carries the tab the press selected, and the injected port is what turns that into an element.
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

// The strip renders the pair, not only the table it is built from.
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

	// One tab's rendered text is its pair and nothing else, so neither span can swap places with the other or lose its space.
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

// Only the selected panel is in the DOM, so only the selected tab names one.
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

// Only the selected panel is in the DOM, so a reader who follows a tab always finds the panel its `aria-controls` names.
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

	// The panel's only heading carries the phrase the strip's sub-label already prints.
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

// The strip is the tab list and the panel, and nothing else.
test('the strip renders the tab list and the panel and nothing else', () => {
	const confirms: readonly TxState[] = [
		{ status: 'idle', epoch: 1, flow: 'eth' },
		{ status: 'pending', epoch: 2, flow: 'records', sentSteps: [] },
		{ status: 'failed', epoch: 2, flow: 'primary', hashes: [], error: { kind: 'input', field: 'name', message: 'The record write stopped.' }, sentSteps: [], failedStep: 'before-send' },
		{ status: 'confirmed', epoch: 4, flow: 'eth', hashes: ['0x01'], sentSteps: ['approval'] },
	]
	for (const activeTab of TAB_ORDER) {
		for (const tx of confirms) {
			const strip = elementsWhere(viewTabs({ ...connectedState(), activeTab, tx }, actions), 'class', 'tabs')
			assert.equal(strip.length, 1)
			const root = strip[0]
			assert.ok(root !== undefined)
			assert.deepEqual(childElements(root).map((element) => attributeOf(element, 'role')), ['tablist', 'tabpanel'])
		}
	}
})

test('a tab that is clicked selects its own tab and nothing else', () => {
	const live = { ...connectedState(), nameEntry: { draft: 'alice.gwei', error: null, submitted: null } }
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

// One send slot and one panel on screen, so each flow's report is rendered by one tab alone.
test('every flow is reported in the one tab that owns it', () => {
	for (const flow of FLOWS) {
		const tx: TxState = { status: 'pending', epoch: 2, flow, sentSteps: [] }
		const base = connectedState()
		const state: State = { ...base, tx, renewal: { ...base.renewal, lastChange: 'renew' } }
		for (const spec of TABS) {
			const rendered = viewTabs({ ...state, activeTab: spec.tab }, actions)
			const panel = elementsWhere(rendered, 'role', 'tabpanel')[0]
			assert.ok(panel !== undefined)
			const carries = renderedText(panel).includes(TX_PENDING)
			assert.equal(carries, spec.tab === FLOW_TAB[flow], `the ${spec.label} tab ${spec.tab === FLOW_TAB[flow] ? 'owns' : 'does not own'} the ${flow} flow`)
		}
	}
})

// The property names one rule declares, read one per line.
function declaredProperties(rule: string): readonly string[] {
	const names: string[] = []
	for (const line of rule.split('\n')) {
		const match = /^\s*([a-z-]+)\s*:/.exec(line)
		const name = match?.[1]
		if (name !== undefined) names.push(name)
	}
	return names
}

// The shorthands that set a side's border colour along with its width and style.
const BORDER_SIDE_SHORTHANDS = new Set(['border-top', 'border-right', 'border-bottom', 'border-left', 'border-block', 'border-inline', 'border-block-start', 'border-block-end', 'border-inline-start', 'border-inline-end'])

function declaresBorderColour(property: string): boolean {
	if (property === 'border') return true
	if (property.startsWith('border-') && property.endsWith('-color')) return true
	return BORDER_SIDE_SHORTHANDS.has(property)
}

// The selected tab's rule declares no border colour at all.
test('the selected-tab rule declares no border colour of its own', () => {
	const coloured = declaredProperties(declaredBy('.tabs__tab[aria-selected="true"]')).filter(declaresBorderColour)
	assert.deepEqual(coloured, [], `the selected-tab rule must declare no border colour, and it declares ${coloured.join(', ')}`)
})
