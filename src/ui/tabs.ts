import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import { TAB_ORDER } from '../app/state.js'
import type { State, TabName } from '../app/state.js'
import { viewPrimaryName } from './primary-name.js'
import { viewRecords } from './records.js'
import { viewRenewal } from './renewal.js'
import type { TabLabel } from './tx-status.js'

// One tab is one name and the flow that acts on it: the short name a tab is called by, and `sublabel`, the one phrase the tab prints under that name and answers to as its panel's accessible name.
export type TabSpec = {
	readonly tab: TabName
	readonly label: TabLabel
	readonly sublabel: string
	readonly titleId: string
	readonly tabId: string
	readonly panelId: string
}

// The strip's accessible name, exported so no test writes the sentence out again.
export const TAB_LIST_LABEL = 'Name actions'

// The element ids are derived from the tab's own name here, in the module that renders the buttons, the panel they control and the heading that names it, so the store carries no DOM-id knowledge and one rule names every end of every reference.
export function tabElementId(tab: TabName): string {
	return `tab-${tab}`
}

export function panelElementId(tab: TabName): string {
	return `panel-${tab}`
}

export function titleElementId(tab: TabName): string {
	return `${tab}-title`
}

// The three pairs are written once, in tab order, and every view renders them from here, so an edit cannot drift a label from the panel it names.
// A spec writes the tab names it expects out by hand, which is what makes its order an independent statement, and `TabLabel` in `ui/tx-status.ts` types the names a tab may carry, which is a type rather than a rendered string.
const SPECS: Record<TabName, TabSpec> = {
	renew: {
		tab: 'renew',
		label: 'Renew',
		sublabel: 'Renew a name',
		titleId: titleElementId('renew'),
		tabId: tabElementId('renew'),
		panelId: panelElementId('renew'),
	},
	reverse: {
		tab: 'reverse',
		label: 'Reverse',
		sublabel: 'Primary name',
		titleId: titleElementId('reverse'),
		tabId: tabElementId('reverse'),
		panelId: panelElementId('reverse'),
	},
	records: {
		tab: 'records',
		label: 'Records',
		sublabel: 'Edit records',
		titleId: titleElementId('records'),
		tabId: tabElementId('records'),
		panelId: panelElementId('records'),
	},
}

// One tab's spec, read through the one table above: a caller that needs a label, a phrase or an element id asks for it by tab rather than looking the tab up in `TABS` itself.
export function tabSpec(tab: TabName): TabSpec {
	return SPECS[tab]
}

export const TABS: readonly TabSpec[] = TAB_ORDER.map((tab) => tabSpec(tab))

// The strip and the one mounted panel, which is the whole of what the shell renders below the entry: only the selected tab's panel is in the DOM, so a reader who follows a tab always finds the panel its `aria-controls` names.
// The strip names no flow of its own and carries no region: each panel states its own flow's status.
export function viewTabs(state: State, actions: AppActions): VNode<State> {
	return h<State>('div', { class: 'tabs' }, [
		h<State>('div', { class: 'tabs__list', role: 'tablist', 'aria-label': TAB_LIST_LABEL }, TABS.map((spec) => viewTab(spec, state, actions))),
		viewActiveTab(state, actions),
	])
}

// The roving tabindex is what makes the strip one tab stop: the selected tab carries `0` and every other carries `-1`, so Tab reaches the strip once and the arrow keys move within it.
// Only the selected tab carries `aria-controls`, because only its panel is mounted: a reference to an unmounted panel would be an IDREF that resolves to nothing.
// The space between the two spans is a real text node, because an element boundary is not a word boundary to an accessible-name computation and the pair would otherwise be read as one run-together word: the tab's accessible name is the pair it prints, `Renew Renew a name`, `Reverse Primary name` and `Records Edit records`.
function viewTab(spec: TabSpec, state: State, actions: AppActions): VNode<State> {
	const isActive = spec.tab === state.activeTab
	return h<State>('button', {
		type: 'button',
		role: 'tab',
		id: spec.tabId,
		class: 'tabs__tab',
		'aria-selected': isActive ? 'true' : 'false',
		'aria-controls': isActive ? spec.panelId : undefined,
		tabindex: isActive ? '0' : '-1',
		onclick: [actions.tabSelected, { tab: spec.tab }],
		onkeydown: actions.tabKeyPressed,
	}, [
		h<State>('span', { class: 'tabs__name' }, text(spec.label)),
		text(' '),
		h<State>('span', { class: 'tabs__sublabel' }, text(spec.sublabel)),
	])
}

// The panel opens straight into its body: that phrase is rendered as a heading and clipped to a pixel rather than drawn again under the tab that has just said it.
// The heading stays in the DOM because `aria-labelledby` points at its id, and a panel with no resolvable label is an unnamed region to every browser spec that reaches a panel by name.
export function viewActiveTab(state: State, actions: AppActions): VNode<State> {
	const spec = tabSpec(state.activeTab)
	return h<State>('section', {
		role: 'tabpanel',
		id: spec.panelId,
		class: 'tabs__panel',
		'aria-labelledby': spec.titleId,
	}, [
		h<State>('h2', { class: 'visually-hidden', id: spec.titleId }, text(spec.sublabel)),
		viewPanelBody(spec, state, actions),
	])
}

// Each panel owns its body and the tabbed shell owns the panel element and the heading that names it, so neither is written three times.
function viewPanelBody(spec: TabSpec, state: State, actions: AppActions): VNode<State> {
	switch (spec.tab) {
		case 'renew':
			return viewRenewal(state, actions)
		case 'reverse':
			return viewPrimaryName(state, actions)
		case 'records':
			return viewRecords(state, actions)
	}
}
