import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import { GWEI_REGISTRATION_NOT_OFFERED, isSendInFlight, isWalletReadable, RENEWAL_STEPS, renewalDecision, renewalEntryNotReadText, renewalStepDecision, runningRenewalStep, txStateFor } from '../app/state.js'
import type { EthRenewalDecision, GweiRenewalDecision, NamedSentSteps, RenewalAnswer, RenewalDecision, RenewalRead, RenewalStep, RenewalSubject, State } from '../app/state.js'
import type { EthNameStatus, GweiNameStatus } from '../ens/reads.js'
import type { Tld } from '../ens/names.js'
import { errorText, formatUsdc } from './format.js'
import { viewDraftError, viewPeriodField } from './form.js'
import { describeExpiryStatus, formatRenewalPeriod, viewGweiQuoteSummary, viewOwnerRow, viewQuoteSummary } from './quote-summary.js'
import type { ExpiryStatusInput, RoundAnswer } from './quote-summary.js'
import { NOTHING_TO_STATE, PENDING_SLOT, viewButtonSpinner, viewPendingSpinner, viewReadStatus, viewSlot, viewSlotLine } from './status.js'
import type { ReadStatusContent, SlotLine, SlotValue } from './status.js'
import { READ_ABOVE_TABS_PRESS, TX_NOTHING_SENT, TX_PENDING, TX_RENEWAL_CONFIRMED, TX_RENEWAL_REVERTED_LEAD, TX_RENEWAL_UNCONFIRMED, TX_SEND_UNREPORTED, txAnsweredLateText, txRevertedTail, txSentTail, txUnansweredText, txUnconfirmedText, viewRetainedSend, viewTxStatus } from './tx-status.js'
import type { TxStatusText } from './tx-status.js'
import { walletGateText } from './wallet-bar.js'

// The process is stated once, as a numbered list of the transactions a renewal takes, and every item stays on the list for the name the panel is reading: the list's count comes from the name's system, which the submit settled, so it is the same list while the round runs and after it lands.
// The user's wording, and the numerals are the `<ol>`'s: this sentence names the two steps an `.eth` renewal takes, so it is printed only beside a list holding more than one item.
const RENEWAL_STEPS_LEAD_IN = 'Renewing a name is a two step process:'

// Each label is the verb the step's sentence opens with, and the button is that word: the sentence's remainder is the text that follows the button, so the item reads as one sentence whose first word happens to be pressable.
const RENEWAL_APPROVE_LABEL = 'Approve'
const RENEWAL_RENEW_LABEL = 'Renew'

// The list states the process and the order in its own shape — numbered items, the approval above the renewal — so a disabled control adds no words of its own: an item is its sentence and its control, and what the reader can send is read from those controls alone.
// What stops a step is stated where it is decided: a refused renewal keeps the decision's own sentence in the price block above the list, and the renewal waiting on the approval is stopped by the control standing above it.

// One form for both systems: the name decides which renewal contract is read and told, so the panel renders the figures the name's own system answered and nothing about which system the user arrived from.
// The name is not on this panel: it is typed once above the tabs, so a refusal about the name is a refusal about the renewal's subject and is stated in the body with the panel's other refusals, none of which has a field here to point at it.
// Both flows this panel can start hold the same page-wide send slot, so the reason a control is disabled is stated once per tab, and each flow's status copy carries the step it can actually have sent.
// Every state this panel can be in where it holds a subject — the round running, an answer landed, a landed refusal, a round that failed — renders the same body: the period field, the region, the owner row and the price block, then the steps.
// Only the gate and a submission this tab cannot read leave the body out, and each of those states says why in its own sentence: a round that failed states its fault in the region above the body and leaves every slot the answer would have filled holding nothing, rather than taking the figures off the page.
export function viewRenewal(state: State, actions: AppActions): VNode<State> {
	const wallet = state.wallet
	if (!isWalletReadable(wallet)) return h<State>('p', { class: 'notice' }, text(walletGateText(wallet)))
	// One decision for the whole render: the price block and the list read the same answer, so a render plans the renewal once instead of once per block that asks.
	const read = state.renewal.read
	const decision = renewalDecision(state)
	const subject = state.renewal.subject
	const ethTx = txStateFor(state.tx, 'eth')
	const gweiTx = txStateFor(state.tx, 'gwei')
	// The `.eth` settlement copy names the press that started the flow, so it is only written once the store has recorded one: before any press the `.eth` slice is idle and there is nothing to report.
	const lastChange = state.renewal.lastChange
	// The price block and the steps are the body, and both need a subject: one test decides it, so the two cannot disagree about whether the body is on the panel.
	// A round that failed keeps the body as well, because its fault is the read's own answer rather than a reason to take the panel's figures off the page: the failure is stated in the region above them and every slot the answer would have filled holds nothing.
	// The refusal about this tab's own action is between the two, and it stands on the panel in both cases: the price block, that refusal and the step list are one run of the body, so the test for the body is written once rather than around each of its parts.
	const actionError = viewDraftError(state.renewal.draftError, 'action', 'renew')
	const bodyNodes = subject === null ? [actionError] : [viewPrice(state, subject, read, decision), actionError, viewSteps(state, actions, subject, decision)]
	return h<State>('div', { class: 'tabs__body' }, [
		viewPeriodField({
			idPrefix: 'renew',
			value: state.renewal.yearsDraft,
			onInput: actions.renewalYearsChanged,
			isInvalid: state.renewal.draftError !== null && state.renewal.draftError.kind === 'input' && state.renewal.draftError.field === 'duration',
			disabled: isSendInFlight(state.tx),
		}),
		viewDraftError(state.renewal.draftError, 'duration', 'renew'),
		viewReadStatus(readRegion(state)),
		...bodyNodes,
		// The two flows this panel renders the status of are the two it names: a flow whose status is on screen here is not reported as another tab's, because the sentence beside it would contradict the lines below.
		// The two status regions below this list put `.gwei` first, the order every list naming both systems follows (the `.eth` before `.gwei` entry in docs/STYLE.md, section 12).
		viewTxStatus(gweiTx, gweiTxText()),
		lastChange === null ? null : viewTxStatus(ethTx, ethTxText(lastChange)),
		viewRetainedSend(state, ['gwei-renewal', 'eth-approval', 'eth-renewal']),
	])
}

// The region holds the wait while the round runs, the state sentence once it lands and the fault of a round that failed, as one element's content: the landing replaces the mark rather than adding a second line beside it, and a fault is a sentence the read states in the region it already has rather than a second channel above the panel's body.
// A read the page has not started marks no wait, because nothing is outstanding, and it states the store's own wording for the name the page does not hold — `renewalEntryNotReadText`, the Renew tab's own ask rather than the Reverse tab's copy, because the name it asks for is the name to renew — for the one state that reaches a panel with no round behind it: a wallet move that dropped the read while the flow it superseded kept the tab area on the page, where every figure is absent and every control below is disabled (docs/STYLE.md, section 9.7).
// The other idle state is a submit that never reached this slice — a subname, which this tab refuses into its own error channel and which leaves no subject here — so no body stands with disabled steps for a sentence to explain, and the panel's own refusal is what states that state.
function readRegion(state: State): ReadStatusContent {
	const read = state.renewal.read
	if (read.status === 'loading') return [viewPendingSpinner()]
	if (read.status === 'failed') return errorText(read.error)
	if (read.status === 'idle' && state.renewal.subject !== null) return renewalEntryNotReadText(state.nameEntry.draft, isSendInFlight(state.tx))
	return stateSentence(read) ?? NOTHING_TO_STATE
}

// The owner row and the price block belong to the name the read is for, so they are on the panel from the first render of a submitted name: the answer fills their slots rather than deciding whether they exist.
// The round is decided once, in the one shape both sub-views read: a read the page has not started fills no value slot at all, which is why an idle read is handed `empty` rather than a `null` a sub-view would have to read as a wait.
function viewPrice(state: State, subject: RenewalSubject, read: RenewalRead, decision: RenewalDecision | null): VNode<State> {
	const answer = roundAnswerOf(read)
	return h<State>('div', { class: 'stack' }, [
		viewOwnerRow({ answer, wallet: state.wallet }),
		viewQuote(subject.system, answer, decision, state.renewal.durationSeconds),
	])
}

// The round's three parts, taken from the read in one place: the wait while it runs, nothing at all for a read that is idle or failed, and the answer once it lands.
function roundAnswerOf(read: RenewalRead): RoundAnswer<RenewalAnswer> {
	if (read.status === 'loading') return PENDING_SLOT
	if (read.status !== 'loaded') return NOTHING_TO_STATE
	return { status: 'landed', answer: read.answer }
}

// Which block the panel renders is the name's system, which the submit settled before any read: a `.gwei` renewal pays the wallet's own ETH in one batch and an `.eth` one pays USDC after an approval, so the two blocks state different figures in the same frame.
// Each block is handed its own half of the answer here, at the one place that knows which system the name belongs to, so neither can be written for the other's figures.
function viewQuote(system: Tld, answer: RoundAnswer<RenewalAnswer>, decision: RenewalDecision | null, durationSeconds: bigint): VNode<State> {
	if (system === 'gwei') return viewGweiQuoteSummary({ answer: gweiAnswerOf(answer), decision: gweiDecisionOf(decision) })
	return viewQuoteSummary({ answer: ethAnswerOf(answer), decision: ethDecisionOf(decision), durationSeconds })
}

// A read answers the system its name belongs to, so the other system's half is the one case these two cannot be handed; they answer it the empty state rather than inventing figures for a system that read nothing.
function ethAnswerOf(answer: RoundAnswer<RenewalAnswer>): RoundAnswer<Extract<RenewalAnswer, { readonly kind: 'eth' }>> {
	if (answer.status !== 'landed') return answer
	return answer.answer.kind === 'eth' ? { status: 'landed', answer: answer.answer } : NOTHING_TO_STATE
}

function gweiAnswerOf(answer: RoundAnswer<RenewalAnswer>): RoundAnswer<Extract<RenewalAnswer, { readonly kind: 'gwei' }>> {
	if (answer.status !== 'landed') return answer
	return answer.answer.kind === 'gwei' ? { status: 'landed', answer: answer.answer } : NOTHING_TO_STATE
}

function ethDecisionOf(decision: RenewalDecision | null): EthRenewalDecision | null {
	return decision !== null && decision.kind === 'eth' ? decision : null
}

function gweiDecisionOf(decision: RenewalDecision | null): GweiRenewalDecision | null {
	return decision !== null && decision.kind === 'gwei' ? decision : null
}

// ENSv1 registration is closed for good, so a released name and a never-registered one end on one fact: the registrar is gone, and neither can be registered.
const ETH_REGISTRATION_CLOSED = 'ENSv1 registration is permanently closed, so the name cannot be registered.'

function stateSentence(read: State['renewal']['read']): string | null {
	if (read.status !== 'loaded') return null
	if (read.answer.kind === 'gwei') return describeGweiEntry(read.answer.info)
	return describeEthEntry(read.answer.info)
}

// Both systems state the same three expiry facts and differ only in what they add for a name that cannot be renewed, so the status sentence is written once and each system supplies the one fact its own registration leaves.
function describeEntry(input: ExpiryStatusInput, cannotBeRenewed: string): string {
	const status = describeExpiryStatus(input)
	switch (input.state.status) {
		case 'active':
		case 'in-grace':
			return status
		case 'expired-past-grace':
		case 'not-registered':
			return `${status} ${cannotBeRenewed}`
	}
}

function describeEthEntry(info: EthNameStatus): string {
	return describeEntry(info, ETH_REGISTRATION_CLOSED)
}

// `.gwei` registration is not closed, it is simply not offered here, so this tail states that instead of borrowing the ENSv1 closure and leaves the reader no control to look for.
function describeGweiEntry(info: GweiNameStatus): string {
	return describeEntry(info, GWEI_REGISTRATION_NOT_OFFERED)
}

// The steps the name's own system takes, in the order the chain imposes them: a `.gwei` renewal pays the wallet's own ETH in one batch, so its list is the renewal alone and carries no lead-in, while an `.eth` one approves the quoted USDC first.
// The count comes from the system the submit settled rather than from the answer, so the list is the same one while the round runs and after it lands: a list that appeared with the answer would move the page under the reader.
function renewalStepsOf(system: Tld): readonly RenewalStep[] {
	return system === 'gwei' ? ['renew'] : RENEWAL_STEPS
}

// The steps are on screen together for every name this tab reads, and each control's state comes from its own decision: a decision this panel does not have yet refuses every step, so a control is disabled until the read answers rather than absent.
function viewSteps(state: State, actions: AppActions, subject: RenewalSubject, decision: RenewalDecision | null): VNode<State> {
	const steps = renewalStepsOf(subject.system)
	const read = state.renewal.read
	return h<State>('div', { class: 'stack' }, [
		steps.length > 1 ? h<State>('p', { class: 'panel__meta' }, text(RENEWAL_STEPS_LEAD_IN)) : null,
		h<State>('ol', { class: 'steps' }, steps.map((step) => viewStepItem(state, actions, step, read, decision))),
	])
}

// One item opens on the control that sends the transaction its sentence describes and the rest of the sentence follows it, both as the item's own flow content: the item stays a list item rather than a flex or grid row, so a long sentence wraps as text and the control travels with the word it stands in for instead of leaving the panel on a narrow window.
// A step whose transaction is in flight keeps that word and draws the wait beside it, and the control is disabled for every answer but `ready`, so the reader sees which of the two transactions is being signed while the panel's own transaction line states the wait.
function viewStepItem(state: State, actions: AppActions, step: RenewalStep, read: RenewalRead, decision: RenewalDecision | null): VNode<State> {
	const stepDecision = renewalStepDecision(decision, step)
	const isRunning = runningRenewalStep(state) === step
	const label = step === 'approve' ? RENEWAL_APPROVE_LABEL : RENEWAL_RENEW_LABEL
	return h<State>('li', { class: 'steps__item' }, [
		h<State>(
			'button',
			{
				class: 'steps__button',
				type: 'button',
				onclick: step === 'approve' ? actions.renewalApproveSubmitted : actions.renewalRenewSubmitted,
				disabled: isSendInFlight(state.tx) || stepDecision.status !== 'ready',
			},
			isRunning ? [viewButtonSpinner(), text(label)] : text(label),
		),
		...stepRest(state, step, read),
	])
}

// The rest of the item's sentence, after the control's word: the period is the field's own figure and is known before the round, while the amount an approval withdraws is the quote's and holds the wait until it lands.
// The renewal's remainder is one sentence of the field's own figure; the approval's is a labelled line, so it follows the page's one rule for those and states nothing at all for a line with nothing to state.
function stepRest(state: State, step: RenewalStep, read: RenewalRead): readonly VNode<State>[] {
	if (step === 'renew') return [text(` the name for ${formatRenewalPeriod(state.renewal.durationSeconds)}.`)]
	return viewSlotLine(approvalLine(approvalSlot(state, read)))
}

// The approval's line: the words that introduce the amount and the full stop that closes the item, both written only for a read that has started, so the item cannot read `Approve ENS to withdraw .` around a slot with nothing in it.
function approvalLine(slot: SlotValue): SlotLine {
	return slot.status === 'empty' ? NOTHING_TO_STATE : { status: 'labelled', label: ' ENS to withdraw ', content: viewSlot(slot), tail: '.' }
}

// The one figure the list holds: an approval's amount is the quote's, so the slot holds the wait while the round runs, the quoted figure once the read has priced this name at the period in the field, and nothing at all for an answer that priced nothing or for a read this panel is not running.
// A decision that refuses the renewal does not make that figure unknown: the read priced this name at this period, and a balance short of the price or a held send slot decides only whether a press may send, so the amount stays stated beside the disabled control and the item keeps its sentence and its line, while a quote for another period is no amount this renewal would withdraw.
function approvalSlot(state: State, read: RenewalRead): SlotValue {
	if (read.status === 'loading') return PENDING_SLOT
	if (read.status !== 'loaded') return NOTHING_TO_STATE
	const answer = read.answer
	if (answer.kind !== 'eth') return NOTHING_TO_STATE
	const quote = answer.info.quote
	if (quote === null || quote.durationSeconds !== state.renewal.durationSeconds) return NOTHING_TO_STATE
	return { status: 'value', text: formatUsdc(quote.quoteUnits) }
}

// One press sends exactly one transaction, so every sentence here names the press the store recorded: the approval's own copy states the allowance, and the renewal's states the expiry.
// The press is named twice: `RenewalState.lastChange` here, for as long as the store remembers the press, and `sentSteps` on every settled `TxState`.
// The second is not redundant, and it is what the retained send reads: `retainedSubject` in `app/state.ts` tests `sentSteps` on a settled `confirmed` slice to tell an `.eth` approval from an `.eth` renewal, so a confirmation that dropped the field would have every retained `.eth` hash named the renewal.
type EthSettlement = 'approval' | 'renewal'

// Every `.eth` press records the step it was for in the same action that starts the flow, and nothing writes that record back to nothing, so the step a settlement is reported for is always one of the two.
function ethSettlement(step: RenewalStep): EthSettlement {
	return step === 'approve' ? 'approval' : 'renewal'
}

const TX_APPROVAL_REVERTED_LEAD = 'The USDC approval reverted on chain'

// Every line that reports a transaction already sent reads the same way: what was sent and what did not happen, then the closing sentences every panel shares.
// The record of what was sent names the transaction, because a settlement starts a re-read that empties the panel.
const TX_SENT_TAIL = txSentTail('the transaction below', READ_ABOVE_TABS_PRESS)

// The step a press sent is the whole of what its settlement may claim, so each of the two presses has its own confirmation, its own revert tail and its own unconfirmed line.
const TX_APPROVAL_CONFIRMED = 'USDC approval confirmed.'
const TX_APPROVAL_UNCONFIRMED = txUnconfirmedText('the USDC approval was not confirmed')
// The wallet took the approval's request without reporting a hash, so whether it mined is what this flow does not know: the allowance is hedged on that alone, because a hash no wallet reported is no evidence that anything was confirmed.
const TX_APPROVAL_UNREPORTED = `The transaction is the USDC approval of this renewal, so an allowance for the quoted amount may now be standing for your next renewal. ${TX_SEND_UNREPORTED}`
// The approval's own receipt could not be read: the page has a hash and nothing that says whether it mined, so the allowance is stated as the fact that would make it real and no renewal may be named.
const TX_APPROVAL_UNCERTAIN = `The USDC approval was sent and whether it was mined is not known here. If it was mined and did not revert, an allowance for the quoted amount is standing for your next renewal. No USDC moved. ${TX_SENT_TAIL}`
const TX_RENEWAL_UNREPORTED = `The renewal was sent without a confirmed receipt, so it may still be mined. ${TX_SENT_TAIL}`

function ethTxText(step: RenewalStep): TxStatusText {
	const settlement = ethSettlement(step)
	return {
		pending: TX_PENDING,
		confirmed: () => (settlement === 'approval' ? TX_APPROVAL_CONFIRMED : TX_RENEWAL_CONFIRMED),
		revertedLead: () => revertedLead(settlement),
		revertedTail: () => revertedTail(settlement),
		unconfirmed: settlement === 'approval' ? TX_APPROVAL_UNCONFIRMED : TX_RENEWAL_UNCONFIRMED,
		nothingSent: TX_NOTHING_SENT,
		unreported: settlement === 'approval' ? TX_APPROVAL_UNREPORTED : TX_SEND_UNREPORTED,
		somethingSent: () => somethingSentText(settlement),
		unanswered: (named) => txUnansweredText(ethSubmittedPhrase(named)),
		answeredLate: (named) => txAnsweredLateText(ethSubmittedPhrase(named)),
	}
}

function revertedLead(settlement: EthSettlement): string {
	return settlement === 'approval' ? TX_APPROVAL_REVERTED_LEAD : TX_RENEWAL_REVERTED_LEAD
}

// A reverted approval granted nothing, and a reverted renewal moved no expiry.
function revertedTail(settlement: EthSettlement): string {
	return settlement === 'approval' ? txRevertedTail('no allowance was granted') : txRevertedTail('no renewal took effect')
}

function somethingSentText(settlement: EthSettlement): string {
	return settlement === 'approval' ? TX_APPROVAL_UNCERTAIN : TX_RENEWAL_UNREPORTED
}

// What a held prompt already holds, from the record the flow kept rather than from the prices on screen: one press submits one transaction, and which of the two it was decides the sentence.
function ethSubmittedPhrase(submitted: NamedSentSteps): string {
	return submitted[0] === 'approval' ? 'The USDC approval of this renewal already went to your wallet.' : 'The renewal already went to your wallet.'
}

// A `.gwei` renewal is one transaction — the Multicall3 batch — so one sentence covers every settlement that carries a hash: a flow carrying one has already recorded that step, and there is no second payment it could have made instead.
// What such a sentence says about a settlement comes from the record of submitted steps rather than from the read on screen: a settlement that may have moved the chain starts a re-read, so the expiry it would name is absent while the read runs and absent for good when it fails.
const TX_GWEI_SUBMITTED = `The transaction carrying this renewal was sent without a confirmed receipt, so it may still be mined. ${TX_SENT_TAIL}`

function gweiTxText(): TxStatusText {
	return {
		pending: TX_PENDING,
		confirmed: () => TX_RENEWAL_CONFIRMED,
		revertedLead: () => TX_RENEWAL_REVERTED_LEAD,
		revertedTail: () => txRevertedTail('no .gwei renewal took effect'),
		unconfirmed: TX_RENEWAL_UNCONFIRMED,
		nothingSent: TX_NOTHING_SENT,
		unreported: TX_SEND_UNREPORTED,
		somethingSent: () => TX_GWEI_SUBMITTED,
		unanswered: () => txUnansweredText('The transaction carrying this renewal already went to your wallet.'),
		answeredLate: () => txAnsweredLateText('The transaction carrying this renewal already went to your wallet.'),
	}
}
