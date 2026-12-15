import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import type { State } from '../app/state.js'
import { isAddress } from '../ens/addresses.js'
import { UNREADABLE_CONTENT_HASH_TEXT, storedContenthashText } from '../ens/contenthash.js'
import { COIN_ETH } from '../ens/coins.js'
import { recordEntryIsUnchanged, recordFieldKey, recordFieldLabel } from '../ens/records.js'
import type { RecordEntry, RecordField } from '../ens/records.js'
import type { AppError } from '../errors.js'
import { addressSlot, formatAddress } from './address.js'
import { NOTHING_TO_STATE, viewPendingSpinner, viewSlotLine } from './status.js'
import type { SlotLine } from './status.js'

// A content hash's box takes the text form, so its placeholder states the shape a reader can paste rather than the bytes a resolver stores; every other row is cleared by emptying it.
// Both placeholders are private: they are copy the row renders, not a surface another module calls, and the test that pins them writes them out as it pins every other sentence.
const CONTENTHASH_PLACEHOLDER = 'ipfs://bafy… or a CID'

const EMPTY_CLEARS_PLACEHOLDER = 'empty clears this record'

// The stored-value prefix belongs to the row, and the copy that states it is written here alone.
const ON_CHAIN_PREFIX = 'On chain: '

// What the round behind a row is doing, named rather than left to a boolean: no round has been started for this row, one is still running, one has answered with this account's write granted, or one has answered and refused it.
// The four are distinct because a row renders its wait only in the second of them: `unread` is no round at all — the state a wallet move leaves while a flow keeps the tab area on the page — and it states no value and draws no mark, while `read-only` is a landed answer whose value the row shows with its box still shut.
// A flag that collapsed `unread` into `loading` would draw a wait nothing is waiting on, and one that collapsed it into `read-only` would claim a read that never happened answered no permission.
export type RecordRowRead = 'unread' | 'loading' | 'loaded' | 'read-only'

export type RecordRowProps = {
	readonly entry: RecordEntry
	// The panel's error channel: a message about this row is the one the row's box describes itself with.
	readonly error: AppError | null
	// The round that answers this row: until it has landed the row's stored-value line holds the wait, and after an answer that refuses this account's write it shows the value with the box still shut.
	readonly read: RecordRowRead
	// A send in flight freezes every row it was planned from.
	readonly isSending: boolean
}

// One editable row: its label, the box the reader types in, and the line stating what the chain holds behind that box.
// A value cannot land in an `input` as an element, so the row's value slot is the stored-value line under it: that line is on the page in every state of the read and the landing replaces the wait inside it, while the box's own `value` changes in place.
// The line is one labelled line under the page's one rule for those, so it states its prefix only while it has something to state — except the account row, which keeps its prefix because the span after it is the element the address lands in, and which holds `addressSlot` in every state for the same reason.
// The line reserves its box even when it holds nothing, because a row whose hint adds nothing would otherwise lose a line while every other row kept one: the row keeps the height its hint may take while its value is outstanding, after a value that fits that height lands, and after the value turns out to need no hint.
// The height is the row's own, because the lines a value takes are the value's: an account row and a coin row reserve the lines a full 42-character address takes beside the `On chain: ` prefix — one from 490 CSS px up, two from 489 down to 423 and three from 422 down, each boundary a measured wrap point of the rendered page — while a text row reserves the one line a prose value usually needs, plus the second the page's floor band gives it, and a longer one grows the row as any longer sentence does (docs/STYLE.md, section 9.2).
export function viewRecordRow(actions: AppActions, props: RecordRowProps): VNode<State> {
	const entry = props.entry
	const key = recordFieldKey(entry.field)
	const id = `record-${key.replace(/[^a-zA-Z0-9]+/g, '-')}`
	const message = props.error !== null && props.error.kind === 'input' && props.error.field === key ? props.error.message : null
	const line = recordRowLine(entry, props.read)
	// The line's own id is on every row's `aria-describedby` in every state, because the line is on the page in every state: the reference does not appear or vanish with the hint's text, and a row whose hint empties on landing keeps naming the line that emptied rather than dropping the description the answer left behind.
	const describedBy = [`${id}-current`, ...(message === null ? [] : [`${id}-error`])]
	return h<State>('div', { class: 'records__row' }, [
		h<State>('label', { class: 'renew__label', for: id }, text(recordFieldLabel(entry.field))),
		h<State>('input', {
			class: 'renew__input',
			id,
			name: key,
			type: 'text',
			autocomplete: 'off',
			spellcheck: 'false',
			placeholder: placeholderFor(entry.field),
			value: entry.draft,
			oninput: actions.recordsValueChanged,
			disabled: props.isSending || props.read !== 'loaded',
			'aria-invalid': message === null ? 'false' : 'true',
			'aria-describedby': describedBy.join(' '),
		}),
		h<State>('p', { class: hintClass(entry.field), id: `${id}-current` }, viewSlotLine(line)),
		message === null ? null : h<State>('p', { class: 'error', id: `${id}-error`, role: 'alert' }, text(message)),
	])
}

// The row's value line carries the reservation its own kind needs: an address is 42 characters with no break opportunity in it, so the line that states one beside its prefix wraps where a prose value does not, and the two classes are what let the sheet reserve each row's own height at each width.
function hintClass(field: RecordField): string {
	return field.kind === 'address' ? 'renew__hint renew__hint--address' : 'renew__hint'
}

// The stored-value line, decided by the round: the wait in the slot while it runs, the value its answer holds once it lands, and no sentence at all for a row the answer carries no value for or a read the panel has not started.
// The account row is the line that keeps its element in every state, because its span is where the address will land: the wait stands inside it while the read runs, and no element appears with the answer.
function recordRowLine(entry: RecordEntry, read: RecordRowRead): SlotLine {
	const field = entry.field
	const isAccount = field.kind === 'address' && field.coinType === COIN_ETH
	if (read === 'loading') return { status: 'labelled', label: ON_CHAIN_PREFIX, content: isAccount ? [addressSlot([viewPendingSpinner()])] : [viewPendingSpinner()] }
	if (read === 'unread') return isAccount ? { status: 'labelled', label: ON_CHAIN_PREFIX, content: [addressSlot([])] } : NOTHING_TO_STATE
	if (isAccount) return { status: 'labelled', label: ON_CHAIN_PREFIX, content: [addressSlot(accountContent(field, entry.fetched))] }
	if (entry.fetched.length === 0 || hintIsOff(entry)) return NOTHING_TO_STATE
	return { status: 'labelled', label: ON_CHAIN_PREFIX, content: [text(describeRecordValue(field, entry.fetched))] }
}

// The account row's value is the shared formatter's, never a second copy of the checksum-or-stored-text rule: the coin-60 field is the one `describeRecordValue` prints as an address.
function accountContent(field: RecordField, fetched: string): readonly VNode<State>[] {
	if (fetched.length === 0) return []
	return [text(describeRecordValue(field, fetched))]
}

// The box already holds the CID the stored bytes name, so a hint repeating it would be the same text twice: the clause appears while the draft would write something, and always for a value this app cannot read, which the box cannot show.
// Whether the draft would write something is the diff's own rule, so another spelling of the bytes already stored — the bare base32 CID of a record whose box shows the `ipfs://` form — keeps the hint off, exactly as it keeps the save from sending anything.
function hintIsOff(entry: RecordEntry): boolean {
	if (entry.field.kind !== 'contenthash' || entry.fetched.length === 0) return false
	const shown = storedContenthashText(entry.fetched)
	return shown !== null && recordEntryIsUnchanged(entry)
}

// The value alone: the checksummed coin-60 address, the stored text, the readable CID, or the bytes followed by the reason this app cannot read them, and nothing when the record is empty.
// Exported so the developer script that prints a live snapshot describes a stored value exactly as the row does.
export function describeRecordValue(field: RecordField, fetched: string): string {
	if (fetched.length === 0) return ''
	switch (field.kind) {
		case 'address':
			return field.coinType === COIN_ETH && isAddress(fetched) ? formatAddress(fetched) : fetched
		case 'text':
			return fetched
		case 'contenthash': {
			const shown = storedContenthashText(fetched)
			return shown === null ? `${fetched}. ${UNREADABLE_CONTENT_HASH_TEXT}` : shown
		}
	}
}

function placeholderFor(field: RecordField): string {
	return field.kind === 'contenthash' ? CONTENTHASH_PLACEHOLDER : EMPTY_CLEARS_PLACEHOLDER
}
