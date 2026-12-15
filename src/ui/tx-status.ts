import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import { describeReceiptTimeout, isSendProgressing, namedSentSteps, RECORDS_REREAD_LABEL, retainedSubject, SEND_SLOT_HELD_REMEDY } from '../app/state.js'
import type { NamedSentSteps, RetainedSend, RetainedSubject, SendSlotHold, SentSteps, SettledTxStatus, State, TxAwaiting, TxState, TxSupersedeCause } from '../app/state.js'
import type { Hex } from '../ens/addresses.js'
import type { TxStepRole } from '../tx/build.js'
import { errorText } from './format.js'
import { viewErrorBanner } from './form.js'

export function txUnconfirmedText(whatDidNotHappen: string): string {
	return `No confirmed receipt within ${describeReceiptTimeout()}, so ${whatDidNotHappen}. ${txSentTail('the transaction')}`
}

export function txRevertedTail(whatDidNotTakeEffect: string): string {
	return `The transaction was mined, so its gas was consumed and ${whatDidNotTakeEffect}.`
}

export const TX_PENDING = 'Waiting for your wallet to confirm and for the transaction to be mined…'
export const TX_NOTHING_SENT = 'Transaction cancelled in your wallet. Nothing was sent, and nothing was charged.'
// A failure that stopped before any wallet was asked for a transaction is the one class that establishes nothing reached the chain, and the error sentence beside it names only what went wrong: this is what says nothing was charged.
export const TX_NOTHING_SENT_UNCHARGED = 'Nothing was sent, and nothing was charged.'
// A `sendTransaction` the wallet answered with something other than a hash may already have been broadcast, so a flow with no hash to show is still a flow that may have moved the chain: this sentence is the whole of what such a failure may claim.
export const TX_SEND_UNREPORTED = `Your wallet did not report a transaction hash for this transaction, so it may have reached the chain. ${txSentTail('your wallet for it')}`
export const TX_RENEWAL_CONFIRMED = 'Renewal confirmed.'
export const TX_RENEWAL_UNCONFIRMED = txUnconfirmedText('the renewal was not confirmed')
export const TX_RENEWAL_REVERTED_LEAD = 'The renewal reverted on chain'
// A prompt the wallet has not answered leaves the same two facts in both shapes, and they are said in the same order: the transaction may be in the wallet, so the reader checks it there, and the page starts again only by being reloaded.
// No control on the page clears a held or superseded flow, so the reload is the one way out every such state names, word for word.
const TX_RELOAD_REMEDY = 'Reload this page to start again.'
const TX_UNANSWERED_REMEDY = `Check your wallet for that transaction. ${TX_RELOAD_REMEDY}`
const TX_UNANSWERED = `Your wallet has not answered the confirmation prompt, so whether it sent a transaction is unknown and nothing else can start. ${TX_UNANSWERED_REMEDY}`

export function txUnansweredText(alreadySubmitted: string): string {
	return `Your wallet has not answered the confirmation prompt. ${alreadySubmitted} ${TX_UNANSWERED_REMEDY}`
}

// The receipt wait a late answer leads to is not one the page can guarantee, so `txAnsweredLateText` names the same way out the other held states name, reloading the page, instead of leaving the reader with no exit.
// It is written for an `unanswered` slice, whose open prompt is exactly what holds the send slot, so no render of it leaves the read pressable and its closing sentence states the wait rather than naming a press.
// That wait is written here rather than taken from `readPressText`, because the sentence has just said the wallet answered: the send is the only hold left to name, and this page is still waiting for that transaction, so it is in progress rather than a wait that has ended.
export function txAnsweredLateText(alreadySubmitted: string): string {
	return `Your wallet answered the confirmation prompt after this page had stopped waiting for it. ${alreadySubmitted} ${TX_UNANSWERED_REMEDY} The read cannot start while a send from this page is in progress.`
}

// The Renew and Reverse tabs carry no re-read of their own, so both name the name box's one submit, in the form a sentence continues with, because every sentence that names it ends on it.
export const READ_ABOVE_TABS_PRESS = 'press Read above the tabs'

const STEP_PHRASE: Record<TxStepRole, string> = {
	approval: 'the USDC approval',
	other: 'the transaction this flow sent last',
}

function txReplacedStepText(step: string): string {
	return `Another transaction from your account took the place of ${step}, so it did not land. ${txSentTail('that transaction')}`
}

function txReplacedEarlierText(step: string): string {
	return `Before it, ${step} was submitted, and whether that transaction landed is not known here.`
}

const TX_REPLACED = txReplacedStepText(STEP_PHRASE.other)
const TX_REPLACED_UNRECORDED_BEFORE = 'an earlier transaction of this flow'

// The R names a sentence about a tab may use: the strip in `ui/tabs.ts` types the pair it renders against this union and writes the strings once, in `TABS` there, so no copy here can name a tab the page does not show and no tab is spelled two ways.
export type TabLabel = 'Renew' | 'Reverse' | 'Records'

// The one wording for a tab whose controls are disabled because a flow holds the page-wide send slot.
// The sentence names the tab that holds it, because that tab is the only place the flow's own status is rendered: without the name, a reader on another tab sees dead controls and nowhere to read what the transaction is.
// The owning tab renders it too, in the one case its panel is replaced by a wallet gate, and there naming that tab would send the reader to the tab they are already on: that copy says where the flow's own sentences are instead, which is the same pair `otherFlowOutcome` keeps.
// The hold picks the sentence, because the two holds are two different facts and only one of them has a finish to promise: a `progressing` flow is one the page is still waiting on, while a `stuck` one is a flow the page has stopped driving, whose controls stay disabled and whose own panel names the same reload this sentence does.
// The owning tab's clause stands before that reload, because the one action a stopped hold leaves the reader is the last thing the sentence says (docs/STYLE.md, section 10.4), and it names the transaction rather than pointing at it with a pronoun.
// The hold is narrowed to the two that hold the slot, because a tab with nothing in flight carries no sentence at all and the strip's two regions are that nothing-to-say: the one caller asks this only while a flow holds the slot (`ui/tabs.ts`), so `free` is a state this function cannot be handed rather than a case that answers `null`.
export function otherFlowHoldingSlotText(tab: TabLabel, isOwnTab: boolean, hold: Exclude<SendSlotHold, 'free'>): string {
	const where = isOwnTab ? '' : ` in the ${tab} tab`
	const ownTabClause = isOwnTab ? ` That transaction's ${hold === 'progressing' ? 'progress' : 'status'} belongs on this tab, behind the wallet notice above.` : ''
	if (hold === 'progressing') return `Another transaction from this page is still in progress${where}, so these controls are disabled until it finishes.${ownTabClause}`
	return `This page has stopped waiting on another transaction${where}, so these controls stay disabled.${ownTabClause} ${TX_RELOAD_REMEDY}`
}

type OtherFlowOutcome = {
	readonly role: 'alert' | 'status'
	readonly text: string
}

type SettledTx = Extract<TxState, { readonly status: SettledTxStatus }>

type FlowOutcomeFragment = {
	// The fragment for a flow that stopped before it handed a transaction to the wallet, so it claims nothing about one.
	readonly unsent: string
	// The fragment for a flow that already sent at least one transaction.
	readonly sent: string
}

// One row per settlement, and both places a settlement is reported read it: the notice another tab shows, which has to stay true of a flow that stopped before it sent anything, and the retained-send block, which only ever holds a flow that sent something. A new settlement status is therefore one row, and neither sentence can be written without the other.
// Each fragment carries its own auxiliary, because both sentences are built by appending one: "the record save was sent without a confirmed receipt" reads, and "the record save sent without" does not.
const FLOW_OUTCOME_FRAGMENT: Record<SettledTxStatus, FlowOutcomeFragment> = {
	confirmed: { unsent: 'was confirmed on chain', sent: 'was confirmed on chain' },
	reverted: { unsent: 'was mined and reverted', sent: 'was mined and reverted' },
	rejected: { unsent: 'was cancelled in your wallet', sent: 'was cancelled in your wallet after sending' },
	unconfirmed: { unsent: 'was sent without a confirmed receipt', sent: `was sent without a confirmed receipt within ${describeReceiptTimeout()}` },
	replaced: { unsent: 'was replaced by another transaction from your account', sent: 'was replaced by another transaction from your account after sending' },
	superseded: { unsent: 'stopped when your wallet moved', sent: 'stopped when your wallet moved after sending' },
	failed: { unsent: 'failed', sent: 'failed after sending' },
}

// Which of a row's two sentences applies is asked here and nowhere else: a flow that sent nothing and one that already sent a transaction are the same settlement and not the same fact.
function flowOutcomeFragment(status: SettledTxStatus, hasSent: boolean): string {
	const fragment = FLOW_OUTCOME_FRAGMENT[status]
	return hasSent ? fragment.sent : fragment.unsent
}

// `failed` is two facts in one status — the executor's own failures and a cancellation the wallet reported — and the second reads as the cancellation it is.
function settledFlowStatus(tx: SettledTx): SettledTxStatus {
	return tx.status === 'failed' && tx.error.kind === 'rejected' ? 'rejected' : tx.status
}

// Whether a settlement is an error, decided once: the tab that renders the flow's own sentence asks this, and so does the notice a reader on another tab is shown, so one status cannot read as an alert in one place and as a neutral notice in the other.
// A settlement whose sentence says a transaction may have moved the chain is an error; a confirmation, a supersede, and a cancellation that sent nothing are not, and the cancellation is the one fact in that group the owning panel draws as a warning rather than as a neutral notice.
function settledOutcomeIsError(tx: SettledTx): boolean {
	switch (tx.status) {
		case 'confirmed':
		case 'superseded':
			return false
		case 'reverted':
		case 'unconfirmed':
		case 'replaced':
			return true
		case 'rejected':
			return tx.hashes.length > 0
		case 'failed':
			return tx.error.kind !== 'rejected' || tx.hashes.length > 0
	}
}

// Where the flow's own sentences can be read, which is the subject of the notice's second sentence: the owning tab's panel is standing, every panel is behind a wallet gate, or the reader is on the owning tab whose panel that gate has replaced.
export type OutcomeNoticePlace = 'other-tab' | 'gated-tabs' | 'own-tab'

// Every panel answers its wallet gate before it renders any status, so a settlement reached while the wallet cannot be reached is in no panel at all, and a reader sent to the tab that owns it would find the gate standing there: that sentence names the tab that will report it and names what has to be true first, without pointing at where the gate is drawn, because a disconnected wallet's bar carries only the connect button while the gate sentence itself is inside the panel.
// The owning tab's own copy names neither, because a reader there needs to know what stands in the way rather than being told to open the tab they are on.
const OUTCOME_NOTICE_WHERE: Record<OutcomeNoticePlace, (tab: TabLabel) => string> = {
	'other-tab': (tab) => `Open the ${tab} tab to read what it reported.`,
	'gated-tabs': (tab) => `The ${tab} tab reports it once your wallet can be used, because no tab shows anything of its own until it can.`,
	'own-tab': () => 'What it reported belongs on this tab, behind the wallet notice above.',
}

// The same notice once that flow has settled, because the tab that owns it is still off screen: the reader is told which tab ended in what, and where the flow's own sentences are.
// The sentence names the press rather than the flow, because the two `.eth` presses share one flow tag and a reader on another tab otherwise cannot tell which of the two transactions landed.
// A `.eth` flow that handed nothing to the wallet records no step, so that settlement names the transaction rather than guessing between the approval and the renewal it never sent.
export function otherFlowOutcome(tx: SettledTx, tab: TabLabel, place: OutcomeNoticePlace): OtherFlowOutcome {
	const subject = tx.flow === 'eth' && tx.sentSteps.length === 0 ? 'the transaction' : RETAINED_SUBJECT_TEXT[retainedSubject(tx)]
	const settled = `${sentenceOpening(subject)} in the ${tab} tab ${flowOutcomeFragment(settledFlowStatus(tx), tx.hashes.length > 0)}.`
	return {
		role: settledOutcomeIsError(tx) ? 'alert' : 'status',
		text: `${settled} ${OUTCOME_NOTICE_WHERE[place](tab)}`,
	}
}

// One sentence per transaction a retained send can be, keyed by the subject the store recorded rather than by the flow: the two `.eth` presses share a flow tag, so a row per flow would name an approval as the renewal it pays for.
const RETAINED_SUBJECT_TEXT: Record<RetainedSubject, string> = {
	'eth-approval': 'the USDC approval',
	'eth-renewal': 'the .eth renewal',
	'gwei-renewal': 'the .gwei renewal',
	'record-save': 'the record save',
	'primary-write': 'the primary name write',
}

// Every row above is a noun phrase beginning with `the`, which reads mid-sentence in the retained block and opens the notice's sentence, so each opener raises its first letter.
function sentenceOpening(phrase: string): string {
	return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`
}

// The same phrase continuing a sentence, for a label the page writes as an imperative of its own: the Records tails lower that label rather than spell the control a second way.
function sentenceContinuing(phrase: string): string {
	return `${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}`
}

// The retained block only ever holds a flow that sent something, so it takes the row's `sent` sentence, and it names the transaction where the notice names the tab.
// A panel asks for the transactions it reports, so which panel a send is shown in and which transaction it is named as are the same list, and no call site can name one transaction with another's words.
export function viewRetainedSend(state: State, subjects: readonly RetainedSubject[]): VNode<State> | null {
	const retained: RetainedSend | null = state.lastSettled
	if (retained === null || !subjects.includes(retained.subject)) return null
	return h<State>('div', { class: 'tx__result', role: 'status' }, [
		h<State>('p', { class: 'notice' }, text(`Earlier on this page, ${RETAINED_SUBJECT_TEXT[retained.subject]} ${flowOutcomeFragment(retained.status, true)}. What it sent stays listed here:`)),
		...retained.hashes.map((hash) => viewHash(hash)),
	])
}

// The closing sentences every report of a transaction already sent ends on, written once because three panels report one and would otherwise spell the same tail three times: what is still to come and where to check what was sent, then the read that shows whether it landed when the panel has one.
// One action per sentence, with the re-read last.
export function txSentTail(whatToCheck: string, whatToRead: string | null = null): string {
	if (whatToRead === null) return `Nothing more will be sent. Check ${whatToCheck} before trying again.`
	return `Nothing more will be sent. Check ${whatToCheck}. Then ${whatToRead} before trying again.`
}

// Both Records tails end on the tab's own re-read, so the label `RECORDS_REREAD_LABEL` names is the one written here, lowered because the tail continues a sentence on it.
const RECORDS_REREAD_CLAUSE = sentenceContinuing(RECORDS_REREAD_LABEL)

export const TX_RECORDS_SENT_TAIL_PLURAL = txSentTail('the transactions below', RECORDS_REREAD_CLAUSE)
// The one class with no hash below it to check: the wallet took a transaction and reported nothing back, so the reader is sent to the wallet the transaction reached rather than to a list this page cannot show.
export const TX_RECORDS_UNREPORTED_TAIL = txSentTail('your wallet for it', RECORDS_REREAD_CLAUSE)

export type TxStatusText = {
	readonly pending: string
	readonly confirmed: (sentCount: number) => string
	readonly revertedLead: (sentCount: number) => string
	readonly revertedTail: (sentCount: number) => string
	readonly unconfirmed: string
	readonly nothingSent: string
	// The sentence a `send-unreported` failure renders when the flow has no hash to show: `TX_SEND_UNREPORTED` unless the panel knows which step the wallet took, which is the one case where it can also say what that step may have left behind.
	readonly unreported: string
	readonly somethingSent: (sentCount: number) => string
	readonly unanswered: (submitted: NamedSentSteps) => string
	readonly answeredLate: (submitted: NamedSentSteps) => string
}

// A live region flagged busy has its own content changes withheld from assistive technology, so the flag belongs to a flow the page is still waiting on and to nothing else: it follows `isSendProgressing`, the same predicate the drawn marks follow, so a hold the page has stopped waiting on is announced rather than deferred.
// The `pending` status is always such a flow, and the two terminal holds — `stopping`, and an `unanswered` slice whose record has not grown past its prompt timeout — are never one, which is why their lines carry no attribute at all.
export function viewTxStatus(tx: TxState, copy: TxStatusText): VNode<State> | null {
	switch (tx.status) {
		case 'idle':
			return null
		case 'pending':
			return h<State>('p', { class: 'status', 'aria-live': 'polite', 'aria-busy': 'true' }, text(copy.pending))
		case 'unanswered': {
			// Which of the slice's two facts this render states is the store's answer rather than a second reading of the step record here: a hold that can still progress is a wallet that answered after the last wait ended, whose flow waits for that transaction's receipt, while a stuck one is a prompt still open, whose transaction may still be sent or may never be.
			const progressing = isSendProgressing(tx)
			const submitted = namedSentSteps(tx.sentSteps)
			const busy = progressing ? 'true' : undefined
			if (submitted === null) return h<State>('p', { class: 'error', role: 'alert', 'aria-busy': busy }, text(TX_UNANSWERED))
			const sentence = progressing ? copy.answeredLate(submitted) : copy.unanswered(submitted)
			return h<State>('p', { class: 'error', role: 'alert', 'aria-busy': busy }, text(sentence))
		}
		case 'stopping':
			// A flow a wallet or chain move superseded is a hold the page has stopped driving, so its line states what stopped and the reload that starts again, and carrying no flag is what lets a reader hear it.
			return h<State>('p', { class: 'notice', role: 'status' }, text(stoppedFlowText(tx.cause, tx.awaiting)))
		case 'confirmed':
			return h<State>('div', { class: 'tx__result', role: 'status' }, [
				h<State>('p', { class: 'status' }, text(copy.confirmed(tx.hashes.length))),
				...tx.hashes.map((hash) => viewHash(hash)),
			])
		case 'reverted':
			// The reverted transaction is itself in `hashes`, and so is any step that mined before it.
			return h<State>('div', { class: 'tx__result' }, [
				h<State>('p', { class: 'error', role: 'alert' }, text(`${copy.revertedLead(tx.hashes.length)}: ${tx.reason ?? 'no reason given'}. ${copy.revertedTail(tx.hashes.length)}`)),
				...tx.hashes.map((hash) => viewHash(hash)),
			])
		case 'rejected':
			return viewSettledOutcome(tx, copy)
		case 'unconfirmed':
			return h<State>('div', { class: 'tx__result' }, [
				h<State>('p', { class: 'error', role: 'alert' }, text(copy.unconfirmed)),
				...tx.hashes.map((hash) => viewHash(hash)),
			])
		case 'replaced':
			return viewReplaced(tx.hashes, tx.sentSteps)
		case 'failed':
			return tx.error.kind === 'rejected' ? viewSettledOutcome(tx, copy) : viewFailedOutcome(tx, copy)
		case 'superseded':
			return h<State>('div', { class: 'tx__result' }, [
				h<State>('p', { class: 'notice', role: 'status' }, text(supersededText(tx))),
				...tx.hashes.map((hash) => viewHash(hash)),
			])
	}
}

type FailedTx = Extract<TxState, { readonly status: 'failed' }>

// A failed flow's sentence follows the executor's classification of the step it interrupted (`FailedStep` in `wallet/executor.ts`), never the message the adapter raised: a step the wallet was asked to send may already be broadcast, so `send-unreported` is stated as a transaction that may have reached the chain, and only a step no wallet was asked for keeps the error's own sentence.
// The class with no hash behind it has no step count to report, so that sentence is the panel's own `unreported` copy: it says what may have reached the chain, and a panel that knows which step the wallet took adds what that step may have left behind.
function viewFailedOutcome(tx: FailedTx, copy: TxStatusText): VNode<State> {
	if (tx.failedStep === 'send-unreported') {
		const sentence = tx.hashes.length === 0 ? copy.unreported : copy.somethingSent(tx.hashes.length)
		return h<State>('div', { class: 'tx__result' }, [
			h<State>('p', { class: 'error', role: 'alert' }, text(sentence)),
			...tx.hashes.map((hash) => viewHash(hash)),
		])
	}
	return h<State>('div', { class: 'tx__result' }, [
		tx.error.kind === 'unsupported' ? viewErrorBanner(tx.error) : h<State>('p', { class: 'error', role: 'alert' }, text(errorText(tx.error))),
		tx.hashes.length === 0 ? h<State>('p', { class: 'notice' }, text(TX_NOTHING_SENT_UNCHARGED)) : null,
		...viewFailedSend(tx.hashes, copy),
	])
}

function viewReplaced(hashes: readonly Hex[], steps: SentSteps): VNode<State> {
	const recorded = steps.length === hashes.length ? steps : null
	const earlier = hashes.slice(0, -1).map((_, index) => h<State>('p', { class: 'notice' }, text(txReplacedEarlierText(earlierStepPhrase(recorded, index)))))
	return h<State>('div', { class: 'tx__result' }, [
		h<State>('p', { class: 'error', role: 'alert' }, text(recorded === null ? TX_REPLACED : txReplacedStepText(STEP_PHRASE[replacedStepRole(recorded)]))),
		...earlier,
		...hashes.map((hash) => viewHash(hash)),
	])
}

function replacedStepRole(recorded: SentSteps): TxStepRole {
	return recorded[recorded.length - 1] ?? 'other'
}

function earlierStepPhrase(recorded: SentSteps | null, index: number): string {
	const role = recorded === null ? undefined : recorded[index]
	return role === undefined ? TX_REPLACED_UNRECORDED_BEFORE : STEP_PHRASE[role]
}

// A cancellation the wallet reported is the operation not doing what the reader asked, which is the one thing the sheet's danger colour says: the sentence takes that frame and the full width of its panel, because it is the whole report of a flow that moved nothing and the reader has to see it is a warning rather than a line of prose.
// The mark carries no name of its own, so the paragraph's accessible text stays the sentence; the role is not changed here, because a cancellation is not an error (docs/STYLE.md, section 7).
function viewSettledOutcome(tx: SettledTx, copy: TxStatusText): VNode<State> {
	if (!settledOutcomeIsError(tx)) {
		return h<State>('p', { class: 'notice notice--warning' }, [h<State>('span', { class: 'notice__mark', 'aria-hidden': 'true' }, text('⚠️')), text(copy.nothingSent)])
	}
	return h<State>('div', { class: 'tx__result' }, [
		h<State>('p', { class: 'error', role: 'alert' }, text(copy.somethingSent(tx.hashes.length))),
		...tx.hashes.map((hash) => viewHash(hash)),
	])
}

function viewFailedSend(hashes: readonly Hex[], copy: TxStatusText): readonly VNode<State>[] {
	if (hashes.length === 0) return []
	return [h<State>('p', { class: 'notice' }, text(copy.somethingSent(hashes.length))), ...hashes.map((hash) => viewHash(hash))]
}

type SupersededTx = Extract<TxState, { readonly status: 'superseded' }>

// A superseded flow's own receipt wait is what it stopped in, so whether the approval it sent has mined is not something this state knows: the allowance is stated as the fact that would make it real.
// Only the approval's own press is named, because each press sends one transaction: a record that names the renewal states nothing about the allowance, since no approval of this page's stands behind that step.
const TX_SUPERSEDED_APPROVAL = 'If the USDC approval below has mined, an allowance for the quoted amount is standing for your next renewal.'

function supersededText(tx: SupersededTx): string {
	if (tx.hashes.length === 0) return `${supersedeText(tx.cause, false)} Nothing was charged.`
	// The disclosure of what a mined approval left stands before the closing check, so the sentence the reader acts on is the last one in the block.
	const disclosure = supersededDisclosure(tx.sentSteps)
	const checked = 'The transactions below were sent before it stopped: check them before trying again.'
	return `${supersedeText(tx.cause, true)}${disclosure === null ? '' : ` ${disclosure}`} ${checked}`
}

function supersededDisclosure(steps: SentSteps): string | null {
	return steps.includes('approval') ? TX_SUPERSEDED_APPROVAL : null
}

// The clause about what was sent is the one the hashes decide: a flow that carries none stopped before it handed a transaction to the wallet, so the sentence must not say it stopped before sending anything more.
function supersedeText(cause: TxSupersedeCause, hasSent: boolean): string {
	const sentClause = hasSent ? 'anything more' : 'anything'
	return `Your wallet ${supersedeCausePhrase(cause)} while this transaction was in progress, so it stopped before sending ${sentClause}.`
}

// The one action a held flow leaves is the reload, and the read that shows whether the transaction landed is frozen by the same slot, so the wait is a sentence of its own and the reload, the one thing the reader can do, comes last.
// The wait names the hold rather than a send in progress, because this flow is one the page has stopped waiting on: the strip beside the panel states that same hold, and a panel claiming a send was progressing would contradict it.
function stoppedFlowText(cause: TxSupersedeCause, awaiting: TxAwaiting): string {
	switch (awaiting) {
		case 'transaction':
			return `${supersedeText(cause, true)} A transaction it already sent may still be mined. ${SEND_SLOT_HELD_REMEDY} ${TX_RELOAD_REMEDY}`
		case 'signature':
			return supersedeSignatureText(cause)
		case 'unknown':
			return supersedeUnknownText(cause)
	}
}

function supersedeUnknownText(cause: TxSupersedeCause): string {
	return `Your wallet ${supersedeCausePhrase(cause)} while this transaction was in progress, so whether a transaction reached your wallet is unknown. ${TX_RELOAD_REMEDY}`
}

function supersedeSignatureText(cause: TxSupersedeCause): string {
	return `Your wallet ${supersedeCausePhrase(cause)} while this page was waiting for you to approve a transaction, so whether it will still send that transaction is unknown. ${TX_RELOAD_REMEDY}`
}

function supersedeCausePhrase(cause: TxSupersedeCause): string {
	switch (cause) {
		case 'wallet':
			return 'changed account'
		case 'chain':
			return 'changed chain'
		case 'disconnected':
			return 'disconnected'
	}
}

// A transaction hash is the one thing the page links away from itself, so it is rendered here and nowhere else: every settlement block, the retained block and each panel reach a hash through `viewHash`.
// The link's own text says where it goes, and the announcement says the one thing that text cannot: that following it leaves the page.
// The announcement repeats the visible sentence before its clause, so the accessible name still contains the name the reader sees and a voice control that repeats that name still matches the link.
// The icon is an inline `<svg>`: `img-src` is `'self'`, so a `data:` URI or a served image is refused, and `font-src` is `'self'`, so no icon font either; `aria-hidden` keeps it out of the accessible name, which is the sentence and the clause alone.
const EXTERNAL_LINK_ICON_PATH = 'M10.5 2.5h3v3M13.5 2.5L8 8M12 9v3.5a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 3 12.5v-6A1.5 1.5 0 0 1 4.5 5H8'

const EXTERNAL_LINK_ANNOUNCEMENT = 'opens in a new tab'

function viewEtherscanLink(hash: Hex): VNode<State> {
	const sentence = `View the transaction hash (${hash}) on Etherscan`
	return h<State>('a', { href: `https://etherscan.io/tx/${hash}`, target: '_blank', rel: 'noreferrer noopener', 'aria-label': `${sentence}, ${EXTERNAL_LINK_ANNOUNCEMENT}`, title: EXTERNAL_LINK_ANNOUNCEMENT }, [
		text('View the transaction hash ('),
		h<State>('span', { class: 'tx__hash' }, text(hash)),
		text(') on Etherscan'),
		h<State>(
			'svg',
			{
				viewBox: '0 0 16 16',
				class: 'tx__external',
				'aria-hidden': 'true',
				focusable: 'false',
				fill: 'none',
				stroke: 'currentColor',
				'stroke-width': '1.5',
				'stroke-linecap': 'round',
				'stroke-linejoin': 'round',
			},
			[h<State>('path', { d: EXTERNAL_LINK_ICON_PATH })],
		),
	])
}

// The sentence carries the hash and the row breaks like the prose around it, because a 66-character hash is one word to the line breaker: the class is what puts the paragraph under the sheet's wrap rule (`styles.css`).
function viewHash(hash: Hex): VNode<State> {
	return h<State>('p', { class: 'tx__line' }, [viewEtherscanLink(hash)])
}
