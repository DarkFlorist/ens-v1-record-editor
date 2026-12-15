import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import { GWEI_REGISTRATION_NOT_OFFERED, RECORDS_REREAD_LABEL, RESOLVER_SETTING_NOT_OFFERED, isSendInFlight, isSendProgressing, isWalletReadable, recordEntriesWithDrafts, recordsDraftBlocksSave, savingRecordPhrase, txStateFor, unknownHolderText } from '../app/state.js'
import type { EthLoadedRecordsRead, GweiLoadedRecordsRead, LoadedRecordsRead, RecordsRead, RecordsState, State, TxState } from '../app/state.js'
import type { Address } from '../ens/addresses.js'
import type { GweiNoPermission, InactiveNameState } from '../ens/reads.js'
import { parseRecordFieldKey, recordFieldLabel } from '../ens/records.js'
import type { RecordEntry } from '../ens/records.js'
import type { AppError, InputFieldName } from '../errors.js'
import type { FailedStep } from '../wallet/executor.js'
import { errorText, formatRecordCount } from './format.js'
import { addressSpan } from './address.js'
import { viewErrorBanner } from './form.js'
import { viewRecordRow } from './record-row.js'
import { NOTHING_TO_STATE, viewButtonSpinner, viewReadStatus } from './status.js'
import type { ReadStatusContent } from './status.js'
import { TX_NOTHING_SENT, TX_PENDING, TX_RECORDS_SENT_TAIL_PLURAL, TX_RECORDS_UNREPORTED_TAIL, TX_SEND_UNREPORTED, txAnsweredLateText, txRevertedTail, txUnconfirmedText, txUnansweredText, viewRetainedSend, viewTxStatus } from './tx-status.js'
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
		viewTxStatus(recordsTx, recordsTxText(state.records, recordsTx)),
		viewRetainedSend(state, ['record-save']),
	])
}

// One record is one transaction, so every sentence here names the record the queue is on or stopped at, and the queue is the only thing that can: a settlement that may have moved the chain starts a re-read, so the read is loading — or failed — by the time the outcome is on screen.
// The submitted steps cannot name the record either, because a queue waiting for a receipt and a queue waiting for the next signature both record the same count.
const TX_RECORDS_WRITE_UNATTRIBUTED = `This save was sent without a confirmed receipt, so it may still be mined. ${TX_RECORDS_SENT_TAIL_PLURAL}`

// A sentence that opens on the queue's record names it as the target of the write, because a row label is a heading whose capitals cannot open a sentence.
function recordsTxText(records: RecordsState, tx: TxState): TxStatusText {
	const current = savingRecordPhrase(records)
	const failedStep = tx.status === 'failed' ? tx.failedStep : null
	return {
		pending: recordsPendingText(records),
		confirmed: (sentCount) => (sentCount === 1 ? 'Records saved.' : `All ${formatRecordCount(sentCount)} saved.`),
		revertedLead: () => (current === null ? 'The record write reverted on chain' : `The write to the ${current} reverted on chain`),
		revertedTail: () => txRevertedTail(recordsLeftTail(records)),
		unconfirmed: txUnconfirmedText(current === null ? 'the records were not saved' : `the ${current} write was not confirmed`),
		nothingSent: TX_NOTHING_SENT,
		unreported: TX_SEND_UNREPORTED,
		somethingSent: (sentCount) => (current === null ? TX_RECORDS_WRITE_UNATTRIBUTED : recordsStoppedText(current, records, sentCount, failedStep)),
		unanswered: () => txUnansweredText(current === null ? 'The record write already went to your wallet.' : `The write to the ${current} already went to your wallet.`),
		answeredLate: () => txAnsweredLateText(current === null ? 'The record write already went to your wallet.' : `The write to the ${current} already went to your wallet.`),
	}
}

// The queue's head is the record being saved, and this line is the only place it can be named while its transaction is with the wallet: a queue holding one record names that record as the last one in it, not as one queued behind itself.
function recordsPendingText(records: RecordsState): string {
	const current = savingRecordPhrase(records)
	if (current === null) return TX_PENDING
	const left = records.saveOrder.length - 1
	const after = left === 0 ? 'the last record in the queue' : `${formatRecordCount(left)} after it`
	return `Saving the ${current}, ${after}…`
}

// A stopped queue names the record it stopped at, and what that step reached decides the rest: a step no wallet was asked for was never sent, a step the wallet answered with no hash may have been broadcast, and a step whose receipt could not be read leaves whether that record landed unknown.
function recordsStoppedText(current: string, records: RecordsState, sentCount: number, failedStep: FailedStep | null): string {
	if (failedStep === 'send-unreported') {
		return `The ${current} went to your wallet with no transaction hash reported, so it may still be mined${recordsAfterText(records)}. ${TX_RECORDS_UNREPORTED_TAIL}`
	}
	if (failedStep === 'receipt-unknown') {
		return `The ${current} was sent without a confirmed receipt, so whether it was mined is not known here${recordsAfterText(records)}. ${TX_RECORDS_SENT_TAIL_PLURAL}`
	}
	const left = records.saveOrder.length
	return `${formatRecordCount(sentCount)} went to your wallet before the queue stopped at the ${current}, and ${formatRecordCount(left)} of this save ${left === 1 ? 'was' : 'were'} never sent. ${TX_RECORDS_SENT_TAIL_PLURAL}`
}

// The records behind the one the queue stopped at are the ones no transaction left before it, so they are counted only when there are some: the stopped record is never counted with them, because only its own class says whether it was sent.
function recordsAfterText(records: RecordsState): string {
	const left = records.saveOrder.length - 1
	if (left === 0) return ''
	return `, and ${formatRecordCount(left)} after it ${left === 1 ? 'was' : 'were'} never sent`
}

function recordsLeftTail(records: RecordsState): string {
	const left = records.saveOrder.length - 1
	if (left === 0) return 'no further record of this save was left to send'
	return left === 1 ? 'the record after it was not sent' : `the ${formatRecordCount(left)} after it were not sent`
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
			return viewRecordsForm(state, actions, noPermissionNodes(name, read.ownership.owner))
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
// The not-owner sentence names the holder twice, because the first names the fact and the second is the account to reconnect; a zero-address answer names no account, so that branch states the refusal and the fact and no remedy, because the only account it could name is the one the fact says this app cannot tell apart.
function gweiRefusalNodes(name: string, permission: GweiNoPermission): readonly VNode<State>[] {
	if (permission.reason !== 'not-owner') return [text(inactiveGweiText(name, permission.nameState))]
	if (permission.owner === null) return [text(`${name} is not owned by your account. ${unknownHolderText(name)}`)]
	return [
		text(`${name} is owned by `),
		addressSpan(permission.owner),
		text('. Reconnect with '),
		addressSpan(permission.owner),
		text(' to change these records.'),
	]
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

// The refusal states who holds the name and the one action, because reconnecting that account is the remedy: the holder the same round's ownership read answered is printed whole, in its own sentence, so the reader copies it into their wallet before the sentence that asks them to reconnect it.
// The resolver's own grant is not repeated here, because the dry run answers whether this account may write and never names another account, so the holder is the only account this sentence can name.
// A read that determined no holder says so, rather than pointing at an account that may not exist: the registry records the wrapper for a wrapped name, and the wrapper reported no holder, and that branch states no remedy because the account it would name is the one the sentence says this app cannot identify.
function noPermissionNodes(name: string, owner: Address | null): readonly VNode<State>[] {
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
		viewGroup(state, actions, entries, 'address', viewCoinAdder(state, actions, canWrite), canWrite),
		viewGroup(state, actions, entries, 'text', viewTextAdder(state, actions, canWrite), canWrite),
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

function viewTextAdder(state: State, actions: AppActions, canWrite: boolean): VNode<State> {
	const isInvalid = state.records.draftError !== null && state.records.draftError.kind === 'input' && state.records.draftError.field === 'customText'
	// Adding a field re-reads the records, so the control waits for the read on screen to land as well as for a send to settle.
	const canAdd = canWrite && !isSendInFlight(state.tx)
	return h<State>('div', { class: 'records__adder' }, [
		h<State>('label', { class: 'renew__label', for: 'records-text-key' }, text('Add a text record')),
		h<State>('div', { class: 'records__adder-row' }, [
			h<State>('input', {
				class: 'renew__input',
				id: 'records-text-key',
				type: 'text',
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: 'com.discord',
				value: state.records.customTextKeyDraft,
				oninput: actions.recordsCustomTextKeyChanged,
				disabled: !canWrite,
				'aria-invalid': isInvalid ? 'true' : 'false',
				'aria-describedby': isInvalid ? recordsFieldErrorId('customText') : undefined,
			}),
			// Adding a field re-reads the records, which is the read the write in flight was planned from, so the adder waits for the send to settle.
			h<State>('button', { class: 'button', type: 'button', onclick: actions.recordsCustomTextAdded, disabled: !canAdd }, text('Add text record')),
		]),
		isInvalid ? viewRecordsError(state.records.draftError, 'customText') : null,
	])
}

function viewCoinAdder(state: State, actions: AppActions, canWrite: boolean): VNode<State> {
	const isInvalid = state.records.draftError !== null && state.records.draftError.kind === 'input' && state.records.draftError.field === 'customCoin'
	// The same wait as the text adder's: the read the field starts is the one this control cannot plan against until the one on screen has landed.
	const canAdd = canWrite && !isSendInFlight(state.tx)
	return h<State>('div', { class: 'records__adder' }, [
		h<State>('label', { class: 'renew__label', for: 'records-coin-type' }, text('Add a coin by SLIP-44 type')),
		h<State>('div', { class: 'records__adder-row' }, [
			h<State>('input', {
				class: 'renew__input renew__input--narrow',
				id: 'records-coin-type',
				type: 'text',
				inputmode: 'numeric',
				autocomplete: 'off',
				placeholder: '501',
				value: state.records.customCoinTypeDraft,
				oninput: actions.recordsCustomCoinTypeChanged,
				disabled: !canWrite,
				'aria-invalid': isInvalid ? 'true' : 'false',
				'aria-describedby': isInvalid ? recordsFieldErrorId('customCoin') : undefined,
			}),
			h<State>('button', { class: 'button', type: 'button', onclick: actions.recordsCustomCoinAdded, disabled: !canAdd }, text('Add coin record')),
		]),
		isInvalid ? viewRecordsError(state.records.draftError, 'customCoin') : null,
	])
}

function recordsFieldErrorId(field: InputFieldName): string {
	return `records-${field.replace(/[^a-zA-Z0-9]+/g, '-')}-error`
}

// A `field` argument asks for the message about that one control, which is how an adder renders its own refusal beside its own input.
// Without one, the panel renders every refusal no control of its own draws: a row's field and the two adders carry their own, and anything else — the save's own refusal, a resolver that moved since these values were read, a name-level one — is `role="alert"` text with no `id`, because no control points at it (docs/STYLE.md, section 7).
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
