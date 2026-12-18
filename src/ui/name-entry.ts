import { h, text } from 'hyperapp'
import type { Dispatchable, VNode } from 'hyperapp'
import type { SendSlotHold, State } from '../app/state.js'
import type { AppError } from '../errors.js'
import { errorText } from './format.js'
import { viewButtonSpinner } from './status.js'

// The one id the name box is reached by, exported because the composition root puts focus on it when the tab area leaves the page under the reader's control.
export const NAME_ENTRY_INPUT_ID = 'name-entry'
export const NAME_ENTRY_ERROR_ID = 'name-entry-error'
export const NAME_ENTRY_LABEL = 'Name'
export const NAME_ENTRY_SUBMIT_LABEL = 'Read'

export type NameEntryProps = {
	readonly value: string
	readonly onInput: (state: State, payload: Event) => Dispatchable<State>
	readonly onSubmit: (state: State) => Dispatchable<State>
	readonly onKeyDown: (state: State, payload: Event) => Dispatchable<State>
	// One refusal, and it is the page's only name-level one: a name the entry or the parser refuses, or a name in neither system.
	readonly error: AppError | null
	// The page's one send slot as this render found it: `free` leaves both controls usable, `progressing` disables them and draws the wait, and `stuck` keeps them disabled while the panel that owns the flow states why no wait is drawn.
	readonly sendSlot: SendSlotHold
}

// The page has one name, so it has one entry: every tab reads the name this box holds, and the draft stays in the box after a submit so a reader can name the next one from it.
// There is no `<form>`: the page's policy carries `form-action 'none'`, so the submit is a plain button and Enter in the field is the keydown action's to catch.
export function viewNameEntry(props: NameEntryProps): VNode<State> {
	const isInvalid = props.error !== null
	const isHeld = props.sendSlot !== 'free'
	const isProgressing = props.sendSlot === 'progressing'
	return h<State>('div', { class: 'name-entry' }, [
		h<State>('label', { class: 'name-entry__label', for: NAME_ENTRY_INPUT_ID }, text(NAME_ENTRY_LABEL)),
		h<State>('div', { class: 'name-entry__field' }, [
			h<State>('input', {
				class: 'name-entry__input',
				id: NAME_ENTRY_INPUT_ID,
				type: 'text',
				autocomplete: 'off',
				placeholder: 'alice.gwei',
				value: props.value,
				oninput: props.onInput,
				onkeydown: props.onKeyDown,
				disabled: isHeld,
				'aria-invalid': isInvalid ? 'true' : 'false',
				'aria-describedby': isInvalid ? NAME_ENTRY_ERROR_ID : undefined,
			}),
		]),
		// The wait a frozen box is in is drawn rather than described, but only while the flow can still progress: a `stuck` slot — a `stopping` flow, or a prompt the wallet never answered — leaves the mark off and the disabled pair in place, and the panel that owns the flow states the reason.
		// The mark and `disabled` are read from the one `sendSlot` value, so no second flag can draw a wait on a control the page is not waiting on, and the label does not change because it is the control's accessible name in both states.
		h<State>('div', { class: 'name-entry__actions' }, [
			h<State>('button', { class: 'button', type: 'button', onclick: props.onSubmit, disabled: isHeld }, isProgressing ? [viewButtonSpinner(), text(NAME_ENTRY_SUBMIT_LABEL)] : text(NAME_ENTRY_SUBMIT_LABEL)),
		]),
		props.error === null ? null : h<State>('p', { class: 'error', id: NAME_ENTRY_ERROR_ID, role: 'alert' }, text(errorText(props.error))),
	])
}
