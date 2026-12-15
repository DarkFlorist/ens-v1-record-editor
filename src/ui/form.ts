import { h, text } from 'hyperapp'
import type { Dispatchable, VNode } from 'hyperapp'
import type { State } from '../app/state.js'
import type { AppError, InputFieldName } from '../errors.js'
import { MAX_RENEWAL_YEARS, MIN_RENEWAL_YEARS } from '../tx/build.js'

// `action` is where a refusal that names no control the panel draws for it is rendered, beside the other controls of the body.
export type DraftErrorPosition = 'duration' | 'action'

function durationErrorId(idPrefix: string): string {
	return `${idPrefix}-duration-error`
}

export function viewErrorBanner(error: Extract<AppError, { readonly kind: 'unsupported' }>): VNode<State> {
	return h<State>('p', { class: 'banner', role: 'status' }, text(error.what))
}

export type PeriodFieldProps = {
	readonly idPrefix: string
	readonly value: string
	readonly onInput: (state: State, payload: Event) => Dispatchable<State>
	readonly isInvalid: boolean
	readonly disabled: boolean
}

export function viewPeriodField(props: PeriodFieldProps): VNode<State> {
	return h<State>('div', { class: 'renew__field' }, [
		h<State>('label', { class: 'renew__label', for: `${props.idPrefix}-years` }, text('Renewal period in years')),
		h<State>('input', {
			class: 'renew__input renew__input--narrow',
			id: `${props.idPrefix}-years`,
			type: 'number',
			min: MIN_RENEWAL_YEARS.toString(),
			max: MAX_RENEWAL_YEARS.toString(),
			step: '1',
			value: props.value,
			oninput: props.onInput,
			disabled: props.disabled,
			'aria-invalid': props.isInvalid ? 'true' : 'false',
			'aria-describedby': props.isInvalid ? durationErrorId(props.idPrefix) : undefined,
		}),
	])
}

// The period is the one refusal of these that has a control: its field points `aria-describedby` at this message, so only that one carries an id, and `idPrefix` is what names it — the prefix the field itself is named by.
// Every other refusal about a form slice — the name its subject no longer holds, a refusal about the send — has no control in the panel to point at, so it is alert text with no id at all, rendered where the caller draws the body.
export function viewDraftError(error: AppError | null, position: DraftErrorPosition, idPrefix: string): VNode<State> | null {
	if (error === null || error.kind !== 'input') return null
	if (draftErrorPositionOf(error.field) !== position) return null
	if (position === 'action') return h<State>('p', { class: 'error', role: 'alert' }, text(error.message))
	return h<State>('p', { class: 'error', id: durationErrorId(idPrefix), role: 'alert' }, text(error.message))
}

// The period is the only field of a form slice, so it is the only position a message can belong to; everything else belongs to the body.
function draftErrorPositionOf(field: InputFieldName): DraftErrorPosition {
	return field === 'duration' ? 'duration' : 'action'
}
