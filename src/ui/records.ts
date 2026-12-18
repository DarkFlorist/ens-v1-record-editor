import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions, RecordAdderKind } from '../app/actions.js'
import { GWEI_REGISTRATION_NOT_OFFERED, RECORDS_REREAD_LABEL, RESOLVER_SETTING_NOT_OFFERED, isSendInFlight, isSendProgressing, isWalletReadable, recordEntriesWithDrafts, recordsDraftBlocksSave, txStateFor, unknownHolderText } from '../app/state.js'
import type { EthLoadedRecordsRead, GweiLoadedRecordsRead, LoadedRecordsRead, RecordsRead, State } from '../app/state.js'
import type { Address } from '../ens/addresses.js'
import type { GweiNoPermission, InactiveNameState } from '../ens/reads.js'
import { parseRecordFieldKey, recordFieldLabel } from '../ens/records.js'
import type { RecordEntry } from '../ens/records.js'
import type { AppError, InputFieldName } from '../errors.js'
import { errorText, formatRecordCount } from './format.js'
import { addressSpan } from './address.js'
import { viewErrorBanner } from './form.js'
import { viewRecordRow } from './record-row.js'
import { NOTHING_TO_STATE, viewButtonSpinner, viewReadStatus } from './status.js'
import type { ReadStatusContent } from './status.js'
import { TX_RECORDS_SENT_TAIL_PLURAL, TX_SEND_UNREPORTED, txAnsweredLateText, txRevertedTail, txUnansweredText, txUnconfirmedText, viewRetainedSend, viewTxStatus } from './tx-status.js'
import type { TxStatusText } from './tx-status.js'
import { walletGateText } from './wallet-bar.js'

// The save's two forms are exported for the browser guard, which matches a control a send has frozen against the label a sentence names, so the pair is read from here rather than re-typed beside the guard.
export const RECORDS_SAVE_LABEL = 'Save changed records'
export const RECORDS_SAVE_SENDING = 'Saving the records…'

export function viewRecords(state: State, actions: AppActions): VNode<State> {
	const wallet = state.wallet
	if (!isWalletReadable(wallet)) return h<State>('p', { class: 'notice' }, text(walletGateText(wallet)))
	const recordsTx = txStateFor(state.tx, 'records')
	// The wait is stated value by value, in the row each value lands in, so the region holds no line of the read's own while the round runs or after it lands: a mark here would be the one thing a landing took out of the panel, and every row below it would move up by the line it stopped taking.
	// A region with nothing to announce is `NOTHING_TO_STATE` rather than an empty array, so the one empty region on the page is a value with a name.
	// A round that failed is the one read this region states: its fault is a sentence the read has to say, and the region the panel mounted before the round is where it goes, so the failure arrives as a change to a region that was already on the page rather than as a block inserted above the form.
	return h<State>('div', { class: 'tabs__body' }, [
		viewReadStatus(readRegion(state.records.read)),
		viewRecordsRead(state, actions),
		viewTxStatus(recordsTx, recordsTxText()),
		viewRetainedSend(state, ['record-save']),
	])
}

// The save is one transaction per changed record, and its report states the save as a whole: the queue's order and the record it stopped at are not named line by line, so every sentence here works for any number of records and the transactions the report lists below are the record of what it sent.
function recordsTxText(): TxStatusText {
	return {
		confirmed: (sentCount) => (sentCount === 1 ? 'Records saved.' : `All ${formatRecordCount(sentCount)} saved.`),
		revertedLead: () => 'The record write reverted on chain',
		revertedTail: () => txRevertedTail('no other record of this save was sent'),
		unconfirmed: txUnconfirmedText('the records were not saved'),
		unreported: TX_SEND_UNREPORTED,
		somethingSent: (sentCount) => `This save sent ${formatRecordCount(sentCount)} before it stopped, so what this save left on chain is not confirmed here. ${TX_RECORDS_SENT_TAIL_PLURAL}`,
		unanswered: () => txUnansweredText('The record write already went to your wallet.'),
		answeredLate: () => txAnsweredLateText('The record write already went to your wallet.'),
	}
}

// The region's content: nothing while the round runs and after it lands, because every value this read waits for lands in a row of its own, and the fault of a round that failed.
function readRegion(read: RecordsRead): ReadStatusContent {
	return read.status === 'failed' ? errorText(read.error) : NOTHING_TO_STATE
}

// A read this panel has not run draws neither a sentence nor a wait: no round is outstanding, so there is nothing to mark, and no fault has been reported, so there is nothing to state.
// It still renders the form, because the rows are decided by the curated list and never by the answer: a wallet move keeps `records.name` while it clears the marker and the draft, and the tab area stays on the page while a flow holds the send slot, so this state is reachable with no name at all and the panel must not be an empty frame under the strip.
// The three groups, their rows, both adders, the save control and the re-read are on the panel with every value empty and every control disabled, exactly as the Renew and Reverse panels render their own bodies in the same state: the reader sees where the records will land, and the one control that can read the name again is the re-read at the form's foot.
// Every state of this read renders the form: while the round runs, after a read grants the write, after a read refuses it — where the refusal fills the banner slot at the form's head and the controls the write would use are disabled rather than removed — and after a round that failed, where every value slot stays on the panel holding nothing, every control stays disabled, and the fault is stated in the region above the form.
function viewRecordsRead(state: State, actions: AppActions): VNode<State> {
	const read = state.records.read
	if (read.status !== 'loaded') return viewRecordsForm(state, actions, [])
	return viewLoadedRecords(state, actions, read)
}

function viewReRead(state: State, actions: AppActions): VNode<State> {
	return h<State>('button', { class: 'button panel__refresh', type: 'button', onclick: actions.recordsRefresh, disabled: isSendInFlight(state.tx) }, text(RECORDS_REREAD_LABEL))
}

function viewLoadedRecords(state: State, actions: AppActions, read: LoadedRecordsRead): VNode<State> {
	return read.system === 'eth' ? viewEthRecords(state, actions, read) : viewGweiRecords(state, actions, read)
}

// The `.eth` branch of the one record section: a `.eth` name's records live at the resolver the registry points at, so the two refusals here are about that pointer, while a resolver this app cannot drive at all never reaches them because its read fails.
// Each refusal is handed to the form as the content of its banner slot, so the panel keeps the one body it renders in every state of a read that has not failed.
function viewEthRecords(state: State, actions: AppActions, read: EthLoadedRecordsRead): VNode<State> {
	const permission = read.permission
	const name = state.records.name ?? 'this name'
	switch (permission.permission) {
		case 'writable':
			return viewRecordsForm(state, actions, [])
		case 'no-permission':
			return viewRecordsForm(state, actions, notOwnerNodes(name, read.ownership.owner))
		case 'no-resolver':
			return viewRecordsForm(state, actions, noResolverNodes(name, read.inheritedResolver))
	}
}

// The `.gwei` branch of the same section: a `.gwei` name's records live in the contract that holds the name, so it has no resolver pointer and no section about one, and the two refusals its own setters can give are the whole of what stops a save here.
function viewGweiRecords(state: State, actions: AppActions, read: GweiLoadedRecordsRead): VNode<State> {
	const permission = read.permission
	if (permission.permission === 'writable') return viewRecordsForm(state, actions, [])
	return viewRecordsForm(state, actions, gweiRefusalNodes(state.records.name ?? 'this name', permission))
}

// Both sentences state the holder, then the one action, because a `.gwei` name has no resolver route and reconnecting that account is the only remedy: `NameNFT` answers on ownership and liveness alone, so an approval is no permission and an inactive name cannot be written at all.
function gweiRefusalNodes(name: string, permission: GweiNoPermission): readonly VNode<State>[] {
	if (permission.reason !== 'not-owner') return [text(inactiveGweiText(name, permission.nameState))]
	return notOwnerNodes(name, permission.owner)
}

// Each sentence states the fact of the state the read found, and only the grace window has a remedy on this page: a released name and a never-registered one end on the fact the Reverse panel states too, that this app registers no `.gwei` name here.
function inactiveGweiText(name: string, state: InactiveNameState): string {
	switch (state.status) {
		case 'in-grace':
			return `${name} is inside its grace period, so you cannot change its records here. You can change its records once it is active. Renew it in the Renew tab.`
		case 'expired-past-grace':
			return `${name} is past its grace period, so you cannot renew it or change its records here. ${GWEI_REGISTRATION_NOT_OFFERED}`
		case 'not-registered':
			return `${name} is not registered, so you cannot change its records here. ${GWEI_REGISTRATION_NOT_OFFERED}`
	}
}

// The refusal both systems' not-owner answers print, because reconnecting that account is the only remedy either has: the holder the same round's ownership read answered is printed whole in the sentence that states the fact and again in the sentence that asks the reader to reconnect it, because that account is one they copy into their wallet.
// The resolver's own grant is not repeated here, because the dry run answers whether this account may write and never names another account, so the holder is the only account this sentence can name.
// A read that determined no holder says so, rather than pointing at an account that may not exist: the registry records the wrapper for a wrapped name, and the wrapper reported no holder, and that branch states no remedy because the account it would name is the one the sentence says this app cannot identify.
function notOwnerNodes(name: string, owner: Address | null): readonly VNode<State>[] {
	if (owner === null) return [text(`${name} is not owned by your account. ${unknownHolderText(name)}`)]
	return [
		text(`${name} is owned by `),
		addressSpan(owner),
		text('. Reconnect with '),
		addressSpan(owner),
		text(' to change these records.'),
	]
}

// A checksummed address is printed whole as visible text, never truncated behind a `title`, because a truncated form is neither readable nor copyable on a touch screen.
// Neither branch ends on an action, because the page offers none, and each sentence says so in words, `RESOLVER_SETTING_NOT_OFFERED`, so "here" is never read as leaving a control on another tab: a name with no resolver and a subname whose parent carries one are both dead ends on this page.
// The parent resolver is printed whole in a span of its own, as every other account a sentence names is, because it is the resolver that answers for the name, which is the fact the reader decides on.
function noResolverNodes(name: string, inherited: { readonly ancestor: string; readonly resolver: Address } | null): readonly VNode<State>[] {
	if (inherited === null) return [text(`${name} has no resolver, so it has nowhere to keep records and you cannot change them here. ${RESOLVER_SETTING_NOT_OFFERED}`)]
	return [
		text(`${name} has no resolver of its own, so you cannot change its records here. Its parent ${inherited.ancestor} has one (`),
		addressSpan(inherited.resolver),
		text(`). ${RESOLVER_SETTING_NOT_OFFERED}`),
	]
}

// A group's heading names the kind of record it holds, and the content-hash heading is the label its one row prints, so rewording that label moves the heading with it instead of leaving the two statements of one word apart.
// The other two name a category their rows do not repeat, because each of those rows is labelled by its own coin or key.
function recordGroupTitle(kind: RecordEntry['field']['kind']): string {
	switch (kind) {
		case 'address':
			return 'Addresses'
		case 'text':
			return 'Text records'
		case 'contenthash':
			return recordFieldLabel({ kind: 'contenthash' })
	}
}

// The form is the panel's one body: the reader watches each value land in the row that will edit it rather than a layout assembling itself, and the rows are the fact that the account may write, so no sentence repeats what they already show.
// Its head is the refusal's slot, on the panel in every state of the read: a read that refuses this account's write fills it with the sentence that says why, and a read that grants the write leaves it holding nothing, so the answer decides a sentence and a control's `disabled` and never which elements the body has.
// An entry that names anything else disables the save with the reason beside it, because a mis-click there would sign the loaded name's records under the entry's words.
function viewRecordsForm(state: State, actions: AppActions, refusal: readonly VNode<State>[]): VNode<State> {
	const isSending = isSendInFlight(state.tx)
	// The save's mark and its running label belong to a queue the page is still driving: a hold it has stopped waiting on keeps the control disabled and leaves it reading `Save changed records`, because the queue it started is not one this page can finish (`isSendProgressing`).
	const isOwnSending = isSendProgressing(state.tx) && state.tx.flow === 'records'
	// A save is planned from the values the read answered, so the control waits for that answer and for a read that granted the write, rather than planning a write against a form the page has not filled.
	const canWrite = recordsWritable(state)
	const blocked = recordsDraftBlocksSave(state)
	const entries = recordEntriesWithDrafts(state.records)
	return h<State>('div', { class: 'stack' }, [
		h<State>('p', { class: 'banner panel__slot', role: 'status' }, refusal),
		viewGroup(state, actions, entries, 'address', viewAdder(state, actions, 'customCoin', canWrite), canWrite),
		viewGroup(state, actions, entries, 'text', viewAdder(state, actions, 'customText', canWrite), canWrite),
		viewGroup(state, actions, entries, 'contenthash', null, canWrite),
		viewRecordsError(state.records.draftError, null),
		state.records.notice === null ? null : h<State>('p', { class: 'notice', role: 'status' }, text(state.records.notice)),
		blocked === null ? null : h<State>('p', { class: 'notice' }, text(blocked)),
		h<State>('div', { class: 'panel__actions' }, [
			h<State>('button', { class: 'button', type: 'button', onclick: actions.recordsSaveSubmitted, disabled: isSending || blocked !== null || !canWrite }, isOwnSending ? [viewButtonSpinner(), text(RECORDS_SAVE_SENDING)] : text(RECORDS_SAVE_LABEL)),
			viewReRead(state, actions),
		]),
	])
}

// Whether the answer the panel holds grants this account's write: the one fact that decides a control's `disabled` and whether the banner slot states a refusal.
function recordsWritable(state: State): boolean {
	const read = state.records.read
	return read.status === 'loaded' && read.permission.permission === 'writable'
}

function viewGroup(state: State, actions: AppActions, entries: readonly RecordEntry[], kind: RecordEntry['field']['kind'], adder: VNode<State> | null, canWrite: boolean): VNode<State> {
	const rows = entries.filter((entry) => entry.field.kind === kind)
	// A row is signed against the values the queue was planned from, so the row inputs wait for the send to settle along with the adders: the pending line beside them is the reason they are disabled.
	// A row also waits for the read that answers it, because an edit typed against a value the page has not shown would be saved as a new value for a record nobody read, and a row of a read that refused this account's write keeps the value it shows and takes no edit.
	const isSending = isSendInFlight(state.tx)
	const read = state.records.read.status === 'loading' ? 'loading' : state.records.read.status !== 'loaded' ? 'unread' : canWrite ? 'loaded' : 'read-only'
	return h<State>('div', { class: 'records__group' }, [
		h<State>('h3', { class: 'records__title' }, text(recordGroupTitle(kind))),
		...rows.map((entry) => viewRecordRow(actions, { entry, error: state.records.draftError, read, isSending })),
		adder,
	])
}

// One adder for each record kind the form cannot list, and one view for both: the words and the input's own attributes are the only difference, so the table states them and the markup is written once.
// The input carries its kind as its `name`, which is what the store's one changed handler reads, and the button dispatches the kind its own adder adds.
type RecordAdderSpec = {
	readonly label: string
	readonly inputId: string
	readonly inputClass: string
	readonly draft: 'customTextKeyDraft' | 'customCoinTypeDraft'
	readonly placeholder: string
	readonly inputMode: string | undefined
	readonly buttonLabel: string
}

const RECORD_ADDERS: Record<RecordAdderKind, RecordAdderSpec> = {
	customText: {
		label: 'Add a text record',
		inputId: 'records-text-key',
		inputClass: 'renew__input',
		draft: 'customTextKeyDraft',
		placeholder: 'com.discord',
		inputMode: undefined,
		buttonLabel: 'Add text record',
	},
	customCoin: {
		label: 'Add a coin by SLIP-44 type',
		inputId: 'records-coin-type',
		inputClass: 'renew__input renew__input--narrow',
		draft: 'customCoinTypeDraft',
		placeholder: '501',
		inputMode: 'numeric',
		buttonLabel: 'Add coin record',
	},
}

function viewAdder(state: State, actions: AppActions, kind: RecordAdderKind, canWrite: boolean): VNode<State> {
	const spec = RECORD_ADDERS[kind]
	const isInvalid = state.records.draftError !== null && state.records.draftError.kind === 'input' && state.records.draftError.field === kind
	// Adding a field re-reads the records, so the control waits for the read on screen to land as well as for a send to settle.
	const canAdd = canWrite && !isSendInFlight(state.tx)
	return h<State>('div', { class: 'records__adder' }, [
		h<State>('label', { class: 'renew__label', for: spec.inputId }, text(spec.label)),
		h<State>('div', { class: 'records__adder-row' }, [
			h<State>('input', {
				class: spec.inputClass,
				id: spec.inputId,
				name: kind,
				type: 'text',
				inputmode: spec.inputMode,
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: spec.placeholder,
				value: state.records[spec.draft],
				oninput: actions.recordsCustomFieldChanged,
				disabled: !canWrite,
				'aria-invalid': isInvalid ? 'true' : 'false',
				'aria-describedby': isInvalid ? recordsFieldErrorId(kind) : undefined,
			}),
			h<State>('button', { class: 'button', type: 'button', onclick: [actions.recordsCustomFieldAdded, { kind }], disabled: !canAdd }, text(spec.buttonLabel)),
		]),
		isInvalid ? viewRecordsError(state.records.draftError, kind) : null,
	])
}

function recordsFieldErrorId(field: InputFieldName): string {
	return `records-${field.replace(/[^a-zA-Z0-9]+/g, '-')}-error`
}

// A `field` argument asks for the message about that one control, which is how an adder renders its own refusal beside its own input.
// Without one, the panel renders every refusal no control of its own draws: a row's field and the two adders carry their own, and anything else — the save's own refusal, a resolver that moved since these values were read, a name-level one — is `role="alert"` text with no `id`, because no control points at it.
function viewRecordsError(error: AppError | null, field: InputFieldName | null): VNode<State> | null {
	if (error === null) return null
	if (field !== null) {
		if (error.kind !== 'input' || error.field !== field) return null
		return h<State>('p', { class: 'error', id: recordsFieldErrorId(field), role: 'alert' }, text(error.message))
	}
	if (error.kind === 'unsupported') return viewErrorBanner(error)
	if (error.kind !== 'input') return h<State>('p', { class: 'error', role: 'alert' }, text(errorText(error)))
	if (hasOwnControl(error.field)) return null
	return h<State>('p', { class: 'error', role: 'alert' }, text(error.message))
}

// The fields this panel draws a control for: a record row carries its own message beside its input, and each adder carries the one about its own key or coin type.
function hasOwnControl(field: InputFieldName): boolean {
	return field === 'customText' || field === 'customCoin' || parseRecordFieldKey(field) !== null
}
