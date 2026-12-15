import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import { TAB_ORDER, isSendInFlight, isWalletReadable, sendSlotHold } from '../app/state.js'
import type { State, TabName, TxFlow } from '../app/state.js'
import { viewPrimaryName } from './primary-name.js'
import { viewRecords } from './records.js'
import { viewRenewal } from './renewal.js'
import { otherFlowHoldingSlotText, otherFlowOutcome } from './tx-status.js'
import type { OutcomeNoticePlace, TabLabel } from './tx-status.js'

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
// A spec writes the tab names it expects out by hand, which is what makes its order an independent statement, and `TabLabel` in `ui/tx-status.ts` types the names a sentence about a tab may carry, which is a type rather than a rendered string.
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

// The page's send slot is one slot for every flow, so a tab a reader is on is often not the tab whose transaction is in flight: this is the map the notice below reads to name the tab that holds it.
const FLOW_TAB: Record<TxFlow, TabName> = {
	eth: 'renew',
	gwei: 'renew',
	records: 'records',
	primary: 'reverse',
}

export function flowTab(flow: TxFlow): TabName {
	return FLOW_TAB[flow]
}

// The strip, the one mounted panel and the notice regions, which is the whole of what the shell renders below the entry: only the selected tab's panel is in the DOM, so a reader who follows a tab always finds the panel its `aria-controls` names.
// The notices come last, below the panel: a notice appears exactly when a flow settles while the reader is on another tab, so anything above the strip would move the tab row out from under the pointer that is about to use it.
export function viewTabs(state: State, actions: AppActions): VNode<State> {
	return h<State>('div', { class: 'tabs' }, [
		h<State>('div', { class: 'tabs__list', role: 'tablist', 'aria-label': TAB_LIST_LABEL }, TABS.map((spec) => viewTab(spec, state, actions))),
		viewActiveTab(state, actions),
		...viewOtherFlowNotices(state),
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

// The load-bearing notice: a flow the reader cannot see still holds the page's one send slot, so the tab they are on says why its own controls are inert and names the tab that holds it.
// Once that flow settles the owning tab is still off screen, so the same notice carries the outcome instead — the flow's status lives in `state.tx`, which every tab can read, and a failure must reach a reader who is not looking at the tab it happened in.
// The exemption is the panel, not the tab: every panel is replaced by its wallet gate before it renders any status, so a flow the gated panel would have shown is still announced here, and the slot is never held silently.
// A record or primary-name abort that stopped before it handed a transaction to the wallet returns `tx` to `idle` and its reason to the owning panel's own error channel, which is inside that tab: such an abort is reported there and nowhere else, and this notice has nothing to say about it.
// The two paragraphs sit outside the panel because the panel is replaced when the reader changes tab, and a live region announces a change to text it already holds rather than the insertion of an element that arrives populated: a notice that becomes necessary because of the switch is a change to a paragraph that was already on the page.
// They sit below the panel rather than between the strip and the panel, so that the tabs' bottom edge is the panel's top edge and nothing else is drawn between them, and so that a notice cannot displace the strip.
// There is one paragraph per role rather than one paragraph whose role changes, because the role is what decides how a sentence is announced and a mutation of that attribute is not reliably honoured: a sentence goes to the paragraph carrying its role and the other one carries no child at all.
function viewOtherFlowNotices(state: State): readonly VNode<State>[] {
	const notice = otherFlowNotice(state, tabSpec(state.activeTab))
	return [
		viewNotice('tabs__notice notice', 'status', notice.role === 'status' ? notice.text : null),
		viewNotice('tabs__notice error', 'alert', notice.role === 'alert' ? notice.text : null),
	]
}

// A region with nothing to say is rendered with no child at all rather than with an empty string: a childless paragraph is empty by definition, so the space the sheet reserves for a sentence is decided by the markup and not by whether a browser counts a zero-length text node as content.
function viewNotice(className: string, role: 'alert' | 'status', sentence: string | null): VNode<State> {
	return h<State>('p', { class: className, role }, sentence === null ? [] : [text(sentence)])
}

// `null` is a region with nothing to say rather than a sentence of no characters, which is what lets the paragraph be rendered without a child at all.
type OtherFlowNotice = {
	readonly role: 'alert' | 'status'
	readonly text: string | null
}

const NO_NOTICE: OtherFlowNotice = { role: 'status', text: null }

function otherFlowNotice(state: State, spec: TabSpec): OtherFlowNotice {
	const tx = state.tx
	if (tx.status === 'idle') return NO_NOTICE
	const owner = tabSpec(flowTab(tx.flow))
	const isOwnTab = owner.tab === spec.tab
	const isGated = !isWalletReadable(state.wallet)
	if (isOwnTab && !isGated) return NO_NOTICE
	// The predicate and `sendSlotHold` are one answer: the predicate is what leaves a settlement for the line below, and the hold it asks for beside it is what the sentence is written from.
	if (isSendInFlight(tx)) return { role: 'status', text: otherFlowHoldingSlotText(owner.label, isOwnTab, sendSlotHold(tx)) }
	return otherFlowOutcome(tx, owner.label, outcomeNoticePlace(isOwnTab, isGated))
}

// The notice's second sentence states where the flow's own report is, so it takes the two facts this module already holds: whether the reader is on the tab that owns the flow, and whether a wallet gate stands in every panel's place, which is what decides whether that tab can show anything at all.
function outcomeNoticePlace(isOwnTab: boolean, isGated: boolean): OutcomeNoticePlace {
	if (isOwnTab) return 'own-tab'
	return isGated ? 'gated-tabs' : 'other-tab'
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
