import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { State } from '../app/state.js'

// The one word a spinner is announced by, written once: the region's mark is the whole content of the region, so its name is the announcement.
export const SPINNER_LABEL = 'Loading'

const SPINNER_CLASS = 'spinner'

type SpinnerAnnouncement = 'named' | 'decorative'

// A spinner is a wait the page can draw: an empty span styled by `src/styles.css`, so the page carries no image, no `data:` URI the policy would refuse, and no `style` attribute.
// Which of the two marks a caller wants is the one thing that varies: a read-pending region is named, because nothing else in it states the wait, while a send button already carries its own label, so its mark is decoration and a second name would be spoken twice.
function viewSpinner(announcement: SpinnerAnnouncement): VNode<State> {
	return announcement === 'named'
		? h<State>('span', { class: SPINNER_CLASS, role: 'img', 'aria-label': SPINNER_LABEL })
		: h<State>('span', { class: SPINNER_CLASS, 'aria-hidden': 'true' })
}

// The mark that is the whole content of a read-pending region, named by its one word.
export function viewPendingSpinner(): VNode<State> {
	return viewSpinner('named')
}

// The mark that opens a send button, before the button's own label, hidden from the accessibility tree.
export function viewButtonSpinner(): VNode<State> {
	return viewSpinner('decorative')
}

// What a value has when there is nothing to state: not a wait, and not a value that has landed.
// The three states a panel meets are this one thing to a reader — no sentence around them and no mark inside them: a read the page never started, a loaded read that answers nothing for that line, and an answer that belongs to the other system.
export type NothingToState = { readonly status: 'empty' }

// The one spelling of it, shared by a slot, a line and a read-status region, so a reader holding the convention keeps one name for the idea.
export const NOTHING_TO_STATE: NothingToState = { status: 'empty' }

// The wait a slot holds while its read runs, named once for the same reason.
export type PendingSlot = { readonly status: 'pending' }

export const PENDING_SLOT: PendingSlot = { status: 'pending' }

// What one value slot holds, decided by the read rather than by the render: the wait, the value the answer gave, and nothing to state.
export type SlotValue = PendingSlot | { readonly status: 'value'; readonly text: string } | NothingToState

// The two contents that have something to say, which is what a line's label may be paired with.
export type LabelledSlotValue = Exclude<SlotValue, NothingToState>

// The nodes a slot holds, at least one of them: a wait and a value each render a node, so a labelled line's content cannot be empty and a label with a full stop around nothing has no value to be built from.
export type SlotNodes = readonly [VNode<State>, ...VNode<State>[]]

// The one thing a caller of this module must keep: the line element and the slot's own element are the caller's, and a read changes only a slot's children (docs/DESIGN.md, "The tabbed shell and the one name"; docs/STYLE.md, section 9.2).
// A line with nothing to state is clipped out of the flow by the stylesheet's rule rather than removed, so a slot that has to reserve its box while it is empty cannot be one of these: a record row's `On chain: ` hint carries the `.renew__hint` class, and that class's rules in `src/styles.css` reserve its lines — one for a text value, two at the page's floor, and the one to three an address takes as the row narrows — for that reason.
export function viewSlot(value: LabelledSlotValue): SlotNodes
export function viewSlot(value: NothingToState): readonly []
export function viewSlot(value: SlotValue): readonly VNode<State>[]
export function viewSlot(value: SlotValue): readonly VNode<State>[] {
	switch (value.status) {
		case 'pending':
			return [viewPendingSpinner()]
		case 'value':
			return [text(value.text)]
		case 'empty':
			return []
	}
}

// The two forms cannot be mixed, because the empty form carries no content at all: the slot's own element is the caller's to keep around a line that states nothing, which is what `viewOwnerRow` in `ui/quote-summary.ts` does with the address span its landing fills.
export type SlotLine =
	| NothingToState
	| {
		readonly status: 'labelled'
		readonly label: string
		readonly content: SlotNodes
		// The punctuation that closes the sentence, for a line that has one: the Reverse tab's two lines print a value and stop.
		readonly tail?: string
	}

// The one rule every labelled value line follows: a line with nothing to state prints no label, no punctuation and no mark, while a wait and a landed value both render the label, the slot's content and the punctuation after it, and only the text around the slot ever changes.
export function viewSlotLine(line: SlotLine): readonly VNode<State>[] {
	if (line.status === 'empty') return []
	return line.tail === undefined ? [text(line.label), ...line.content] : [text(line.label), ...line.content, text(line.tail)]
}

// What a read-status region holds: the sentence a read landed, the lines a round announces value by value, or nothing to state.
// An empty region is legal only for the last of those, and the type says so: the lines are at least one node, so `viewReadStatus([])` does not compile, and a region that claims a wait has to say what it is waiting for.
export type ReadStatusContent = string | readonly [VNode<State>, ...VNode<State>[]] | NothingToState

// The region every reading panel mounts from its first render, and the round changes its content rather than adding it to the page: a live region announces a change to content it already holds and not the insertion of an element that arrives populated, so the mark a wait is announced by is placed in a region that is already there, and the landed line then replaces it.
// The content is the caller's, because the panel is the one that knows which value its line names: a wait stated value by value is a list of lines each carrying `viewPendingSpinner` where its value will land, a landed read is the sentence it states, and a region with nothing to announce is `NOTHING_TO_STATE`.
// The region carries no `aria-busy`, because an element flagged busy has its own content changes withheld from assistive technology, which is exactly the announcement the mark makes; the attribute keeps its home on the transaction lines, whose sentence a settlement replaces.
// A region with nothing to announce keeps its place in the accessibility tree and is clipped out of the visual flow by the stylesheet, so a panel that has landed nothing to say costs no space: the sheet covers a region with no child at all and a region whose every line states nothing, which is the shape the Reverse tab's two always-present lines leave behind.
// The panel's own content — its fields, its controls, the price block — is rendered beside the region by the caller, never inside it: a live region containing controls announces them again on every edit.
export function viewReadStatus(content: ReadStatusContent): VNode<State> {
	return h<State>('p', { class: 'status', 'aria-live': 'polite' }, regionContent(content))
}

// The region's children, from the three contents its type names: one text node for the sentence a read landed, the caller's own lines, and nothing at all for `NOTHING_TO_STATE`.
function regionContent(content: ReadStatusContent): readonly VNode<State>[] {
	if (typeof content === 'string') return [text(content)]
	return isRoundLines(content) ? content : []
}

// A narrowed array is the caller's lines and never `NOTHING_TO_STATE`, which is an object: the region's two non-string members are told apart by shape rather than by a field both would have to carry.
function isRoundLines(content: ReadStatusContent): content is readonly [VNode<State>, ...VNode<State>[]] {
	return Array.isArray(content)
}
