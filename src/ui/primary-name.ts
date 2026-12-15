import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import { isSendInFlight, isWalletReadable, noTargetText, PRIMARY_STEPS, primaryCandidateName, primaryClearOffered, primaryReadFailedText, primaryStepDecision, runningPrimaryWrite, sharedStepRefusal, txStateFor, unknownHolderText } from '../app/state.js'
import type { PrimaryRead, PrimaryRefusal, PrimaryState, PrimaryStep, PrimaryStepDecision, State } from '../app/state.js'
import type { Address } from '../ens/addresses.js'
import type { PrimaryName, PrimaryNameSystem } from '../ens/reads.js'
import { parseName } from '../ens/names.js'
import { ETH_ADDRESS_RECORD_PHRASE } from '../ens/records.js'
import { errorText } from './format.js'
import { addressSpan } from './address.js'
import { viewDraftError, viewErrorBanner } from './form.js'
import { NOTHING_TO_STATE, viewButtonSpinner, viewReadStatus, viewSlot, viewSlotLine } from './status.js'
import type { SlotLine, SlotValue } from './status.js'
import { READ_ABOVE_TABS_PRESS, TX_NOTHING_SENT, TX_PENDING, TX_SEND_UNREPORTED, txAnsweredLateText, txRevertedTail, txSentTail, txUnansweredText, txUnconfirmedText, viewRetainedSend, viewTxStatus } from './tx-status.js'
import type { TxStatusText } from './tx-status.js'
import { walletGateText } from './wallet-bar.js'

// The process is stated once, as a numbered list of the two writes the flow sends in the order the chain imposes them, and both items stay on the list for every state of this tab: the name and the account each sentence joins are known before the read answers, so a step the read already satisfies keeps its sentence and renders its control disabled rather than leaving the list.
const PRIMARY_STEPS_LEAD_IN = 'Setting a primary name is a two step process:'

// Both items open on this one word, and the button is that word: the sentence's remainder is the text that follows the button, so an item reads as one sentence whose first word happens to be pressable.
const PRIMARY_STEP_LABEL = 'Point'
// The clear's two forms are exported for the browser guard, which matches a control a send has frozen against the label a sentence names, so the pair is read from here rather than re-typed beside the guard; the sentence the address step's confirmation lands on is this panel's own copy and stays unexported.
export const PRIMARY_CLEAR_LABEL = 'Clear the .gwei primary name'
export const PRIMARY_CLEAR_SENDING = 'Clearing the .gwei primary name…'
const PRIMARY_ADDRESS_CONFIRMED = `${ETH_ADDRESS_RECORD_PHRASE} confirmed.`

// The list states the process and the order in its own shape — numbered items, the first above the second — so a disabled control adds no words of its own: an item is its sentence, whose first word is its control, and what the reader can send is read from those controls alone.
// Both items' controls carry the same word, so copy never names a step by its control: `PRIMARY_FORWARD_NEEDED` in `app/state.ts` states the fact that unblocks a refused press, and the disabled control beside it is what says the step is not yet offered.

// The value a line states for the one answer that says nothing is set at all: every other unset answer says which half of the check failed, so a dash is never printed for one of those.
const PRIMARY_NAME_NONE = '-'

// The value a line states when the box holds no name of that system to print beside the parenthetical: the parenthetical is the fact, and the dash belongs to a reverse record that is not set.
const PRIMARY_NAME_INCOMPLETE = '(incomplete)'

// The systems the two lines name, in the order the page states them everywhere it names both.
const PRIMARY_SYSTEMS = ['gwei', 'eth'] as const

// One line's two inputs: what the read answered for the system, and the name the box holds for it when the chain already resolves that name to the account.
// The two are separate because they answer different questions — the read answers what the account shows, the candidate answers what the box would show it as — and a line that mixed them could not state the gap between the two.
type PrimaryNameLine = {
	readonly answer: PrimaryName
	readonly candidate: string | null
}

// The four value forms and no fifth: a name both records agree on is printed bare, a name the box holds forward is incomplete, a name the account shows that does not resolve back is disconnected, and a reverse record that is not set at all is a dash.
// The incomplete form is the two nameless unset reasons, and it prints the box's candidate, because neither of them names a name this app may print and the candidate is the one name of that system the chain already resolves to the account: `not-set` with a candidate is the state the Reverse tab's first step leaves behind.
// The dash is left to the one answer it is true of, a reverse record that is not set and no candidate either: with no candidate the `not-cross-checked` line prints the parenthetical alone rather than asserting that nothing is set.
// The disconnected form prints the name the reverse record holds, never the box's: a box holding a name that resolves to this account has shown nothing disconnected, and the parenthetical would be false of it.
function primaryNameValue({ answer, candidate }: PrimaryNameLine): string {
	if (answer.status === 'set') return answer.name
	if (answer.reason === 'disconnected') return `${answer.name} (disconnected)`
	if (candidate !== null) return `${candidate} (incomplete)`
	return answer.reason === 'not-set' ? PRIMARY_NAME_NONE : PRIMARY_NAME_INCOMPLETE
}

function primaryNameLabel(system: PrimaryNameSystem): string {
	return `.${system} primary name: `
}

// The account's primary name in each system, and the two steps that set it: both systems are read in the one round the tab starts, and both steps are decided from that read rather than from anything stored, so the tab holds no field of its own.
// Every state of this panel with a connected wallet renders the same body: the region with its two value lines, its two refusal slots, its mismatch's place, the lead-in, the two steps and the clear.
// A landed answer fills slots inside that body; it never decides which elements the body has, and neither does a round that failed: the two value lines keep their place holding nothing, the retry is stated in the refusal slot beside them, and the fault is a sentence inside the region rather than a channel above the body.
// The panel's error channel — `viewPrimaryError` — is the one element a state can still add, because a click fills it rather than a read: it is on the page exactly while it holds the sentence a press got.
export function viewPrimaryName(state: State, actions: AppActions): VNode<State> {
	// The gate is the one sentence a wallet that cannot read states, and it is exhaustive over every status but connected: the narrowing below is what carries the account the panel's sentences name.
	const wallet = state.wallet
	if (!isWalletReadable(wallet)) return h<State>('p', { class: 'notice' }, text(walletGateText(wallet)))
	const read = state.primary.read
	const primaryTx = txStateFor(state.tx, 'primary')
	const account = wallet.account
	const name = stepSubjectName(state)
	const steps: readonly StepState[] = PRIMARY_STEPS.map((step) => ({ step, decision: primaryStepDecision(state, step, account) }))
	const refusal = stepRefusal(state, steps)
	return h<State>('div', { class: 'tabs__body' }, [
		viewReadStatus(nameLines(state, account)),
		// This tab's own refusals — a write stopped before it sent, a name the entry no longer holds — have no control to carry an id, so they are alert text inside this panel and never beside the shared box.
		viewPrimaryError(state.primary.error),
		h<State>('div', { class: 'stack' }, [
			...viewRefusalSlots(refusal),
			viewMismatch(read, addressDecisionOf(steps)),
			// The list's items are numbered rather than labelled, so the process is stated once above them and each item states one step: the two subjects its write joins, opening on the control that sends it.
			h<State>('p', { class: 'panel__meta' }, text(PRIMARY_STEPS_LEAD_IN)),
			h<State>('ol', { class: 'steps' }, steps.map(({ step, decision }) => viewStepItem(state, actions, name, account, step, decision))),
			viewClear(state, actions),
		]),
		viewTxStatus(primaryTx, primaryTxText(state.primary)),
		viewRetainedSend(state, ['primary-write']),
	])
}

// Both lines are on the page from the moment the read starts, each with a spinner where its value will land: the two systems are what the read answers, so a reader watching the wait reads which values are outstanding rather than a mark alone.
// The line is the same element in both states and only its value changes, so the landing replaces the mark inside the line rather than adding a line beside it.
// A round that failed states its fault in the first line: the region is this panel's channel for what the read has to say, and a line carrying a sentence is what keeps the region in the flow, because the stylesheet clips it only while both of its lines hold nothing. The sentence takes no label, because it is not a value of either system, and the second line keeps its place holding nothing.
function nameLines(state: State, account: Address): readonly [VNode<State>, VNode<State>] {
	const read = state.primary.read
	const fault = read.status === 'failed' ? errorText(read.error) : null
	const line = (content: readonly VNode<State>[]): VNode<State> => h<State>('span', { class: 'status__line' }, content)
	// The two systems in the order `PRIMARY_SYSTEMS` states them, and the region's own type is what says both lines are always there.
	const [gwei, eth] = PRIMARY_SYSTEMS
	return [line(fault === null ? viewSlotLine(primaryNameLine(state, read, gwei, account)) : [text(fault)]), line(viewSlotLine(primaryNameLine(state, read, eth, account)))]
}

// One line's label and its value together, decided by the read: a line with nothing to state prints no label rather than a label with nothing after it, which is the one rule every labelled value line on the page follows.
function primaryNameLine(state: State, read: PrimaryRead, system: PrimaryNameSystem, account: Address): SlotLine {
	const slot = primaryNameSlot(state, read, system, account)
	return slot.status === 'empty' ? NOTHING_TO_STATE : { status: 'labelled', label: primaryNameLabel(system), content: viewSlot(slot) }
}

// The value a line states, decided by the read: the wait while the round runs, the form its answer supports once it lands, and nothing at all for a read this panel is not running — a wallet move dropped it, or it failed and states its fault in the region's first line.
function primaryNameSlot(state: State, read: PrimaryRead, system: PrimaryNameSystem, account: Address): SlotValue {
	if (read.status === 'loading') return { status: 'pending' }
	if (read.status !== 'loaded') return NOTHING_TO_STATE
	const answer = system === 'gwei' ? read.gwei : read.eth
	return { status: 'value', text: primaryNameValue({ answer, candidate: primaryCandidateName(state, system, account) }) }
}

// The name the two items name, known before the read answers: the target's own name once it has landed, and the name the box submitted before that.
// A box holding nothing — the state a wallet move leaves, which clears the marker and the draft together — answers `null` rather than an empty run of text, and each item's sentence then runs the account alone instead of carrying a hole where the name would be.
function stepSubjectName(state: State): string | null {
	const read = state.primary.read
	if (read.status === 'loaded' && read.target !== null) return read.target.name
	const submitted = (state.nameEntry.submitted ?? state.nameEntry.draft).trim()
	if (submitted.length === 0) return null
	const parsed = parseName(submitted)
	return parsed.ok ? parsed.value.name : submitted
}

type StepState = { readonly step: PrimaryStep; readonly decision: PrimaryStepDecision }

// The refusal the two steps share, or the first one a step is refused on its own: stated once above the list rather than beside each control.
// A refusal a chain read answered is a status banner, which is the role docs/STYLE.md gives a fact the chain reported rather than a click this page refused; a refusal about the entry is the reader's own and is alert text.
// A failed round keeps its own retry sentence beside the fault the error channel states, because the one control that retries it is the page's submit above the tabs; a round that is still running states its wait in the region alone, so both slots stay empty there.
// A read the page has not started is the state a wallet move leaves with the tab area still on the page, and it states the store's own wording for the name the page does not hold — `noTargetText` — because the move empties the box while both step controls and the clear stay on the panel disabled, and a disabled control carries visible text saying why (docs/STYLE.md, section 9.7).
type RefusalStatement = {
	readonly refusal: PrimaryRefusal
	readonly isChainAnswer: boolean
}

function stepRefusal(state: State, steps: readonly StepState[]): RefusalStatement | null {
	const read = state.primary.read
	if (read.status === 'failed') return { refusal: { kind: 'input', field: 'name', message: primaryReadFailedText(isSendInFlight(state.tx)) }, isChainAnswer: false }
	if (read.status === 'idle') return { refusal: { kind: 'input', field: 'name', message: noTargetText(state.nameEntry.draft, isSendInFlight(state.tx)) }, isChainAnswer: false }
	if (read.status !== 'loaded') return null
	const shared = sharedStepRefusal(state)
	if (shared !== null) return { refusal: shared.error, isChainAnswer: shared.isNameRefusal }
	const refused = steps.find(({ decision }) => decision.status === 'refused')
	if (refused === undefined || refused.decision.status !== 'refused') return null
	return { refusal: refused.decision.error, isChainAnswer: true }
}

// The two slots a refusal is stated in, each in the element its role gives it: both are on the panel from the first render and hold nothing until a state of the read fills one, so the sentence is announced by a region that was already there rather than inserted with its own text.
// The one that has nothing to say keeps its place in the document and keeps its line: the stylesheet reserves one line for a `panel__slot`, so a refusal short enough to fit it moves nothing, and a longer one grows that slot alone rather than appearing above the lead-in, both steps and the clear and taking their place.
function viewRefusalSlots(refusal: RefusalStatement | null): readonly VNode<State>[] {
	const banner = refusal !== null && refusal.isChainAnswer ? primaryRefusalNodes(refusal.refusal) : []
	const alert = refusal !== null && !refusal.isChainAnswer ? primaryRefusalNodes(refusal.refusal) : []
	return [h<State>('p', { class: 'banner panel__slot', role: 'status' }, banner), h<State>('p', { class: 'error panel__slot', role: 'alert' }, alert)]
}

function addressDecisionOf(steps: readonly StepState[]): PrimaryStepDecision | null {
	return steps.find(({ step }) => step === 'address')?.decision ?? null
}

// One item opens on the control that sends the write its sentence describes and the rest of the sentence follows it, both as the item's own flow content: the item stays a list item rather than a flex or grid row, so a long sentence wraps as text and the control travels with the word it stands in for instead of leaving the panel on a narrow window.
// A step whose write is in flight keeps that word and draws the wait beside it, and the control is disabled for every answer but `ready`, so the reader sees which of the two writes is being signed while the panel's own transaction line states the wait.
function viewStepItem(state: State, actions: AppActions, name: string | null, account: Address, step: PrimaryStep, decision: PrimaryStepDecision): VNode<State> {
	const isRunning = runningPrimaryWrite(state) === step
	return h<State>('li', { class: 'steps__item' }, [
		h<State>(
			'button',
			{
				class: 'steps__button',
				type: 'button',
				'aria-describedby': stepSentenceId(step),
				onclick: step === 'address' ? actions.primaryAddressSubmitted : actions.primarySubmitted,
				disabled: isSendInFlight(state.tx) || decision.status !== 'ready',
			},
			isRunning ? [viewButtonSpinner(), text(PRIMARY_STEP_LABEL)] : text(PRIMARY_STEP_LABEL),
		),
		stepSentence(step, name, account),
	])
}

// The step's two subjects in the words a reader signs them in: the name points at the account, and then the account points at the name, so each item states its direction and the pair reads as one round trip.
// With no name to print the sentence runs the account alone, because a name the page does not have would leave a hole where the other subject belongs: the paragraph above the list is what asks for the name the two steps need, and neither item claims a name it does not have.
// Each remainder opens with one space and closes with the period, so the step's word and the run after it read as one sentence.
// The remainder is one inline span rather than a run of loose text nodes, because both controls carry the same word and the sentence is the only thing that names the step: each control points `aria-describedby` at its own item's span, so a reader walking the list hears the step beside the word.
// The name is the box's own run of text rather than an element, so the span holds the same one element whichever form its sentence takes.
function stepSentence(step: PrimaryStep, name: string | null, account: Address): VNode<State> {
	const rest = name === null ? [text(' '), addressSpan(account), text('.')] : stepSentenceWithName(step, name, account)
	return h<State>('span', { id: stepSentenceId(step) }, rest)
}

function stepSentenceWithName(step: PrimaryStep, name: string, account: Address): readonly VNode<State>[] {
	return step === 'address' ? [text(` ${name} at `), addressSpan(account), text('.')] : [text(' '), addressSpan(account), text(` at ${name}.`)]
}

function stepSentenceId(step: PrimaryStep): string {
	return `primary-step-${step}`
}

// The record the first step writes already pointing somewhere else is the mismatch the reader has to resolve, so it keeps the whole address they must act on: that account is one they copy into their wallet, so the checksummed form is printed in full.
// The two items below state the writes that resolve it, so this line states the fact alone rather than the action a reader would otherwise read twice.
// The paragraph is on the panel from the first render and holds nothing until the read answers the mismatch, and its line box is reserved by the stylesheet's `panel__slot` rule, so the sentence replaces an empty line rather than adding one above the lead-in and both steps.
function viewMismatch(read: PrimaryRead, addressDecision: PrimaryStepDecision | null): VNode<State> {
	const target = read.status === 'loaded' ? read.target : null
	if (target === null || target.forward === null || addressDecision === null || addressDecision.status !== 'ready') return h<State>('p', { class: 'panel__meta panel__slot' })
	return h<State>('p', { class: 'panel__meta panel__slot' }, [text(`The name's ${ETH_ADDRESS_RECORD_PHRASE} points to `), addressSpan(target.forward), text(', not your account.')])
}

// The one wording for a `.gwei` name another account holds, because the same refusal is printed twice: above the two steps, and in the panel's error channel when a click reaches it.
// It has the record editor's shape — the refusal, the holder printed whole because the reader copies it into their wallet, then the one action — and it is worded here because the store carries the holder as an address and only a view may format one.
// A zero-address answer names no account, so that branch states the refusal and the fact and no remedy: the only account the sentence could ask the reader to connect is the one the fact says this app cannot tell apart, and no control on any tab changes that answer.
function primaryRefusalNodes(refusal: PrimaryRefusal): readonly VNode<State>[] {
	if (refusal.kind !== 'not-owner') return [text(errorText(refusal))]
	const lead = `Your account does not hold ${refusal.name}, so you cannot set the ${ETH_ADDRESS_RECORD_PHRASE}. `
	if (refusal.holder === null) return [text(`${lead}${unknownHolderText(refusal.name)}`)]
	return [text(lead), addressSpan(refusal.holder), text(` holds it. Connect the account that holds ${refusal.name}.`)]
}

// The panel's error channel is filled by a click as well as by the read, so a holder the store carried reaches this one wording rather than a second copy of the sentence.
// A click's refusal is alert text even though a name refusal is a status banner above the steps, because the element is inserted by the click rather than held from the first render: this channel's own sentence is the one a click adds, and the region a name refusal fills is `viewRefusalSlots`' banner, which is on the page from the start.
// An `unsupported` answer is not the reader's own refusal but the answer a chain read gave, so it renders as `viewErrorBanner`'s status banner here, exactly as the record editor renders that kind in its own error channel: the fresh read a click makes of the target can fail with the unknown resolver, and no other branch of this panel prints that answer.
// Every remaining kind is a fault of the round the click reads before it plans, which the reader can only retry, so it is alert text with no `id`, the way the record editor renders the same kinds.
function viewPrimaryError(refusal: PrimaryRefusal | null): VNode<State> | null {
	if (refusal === null) return null
	if (refusal.kind === 'not-owner') return h<State>('p', { class: 'error', role: 'alert' }, primaryRefusalNodes(refusal))
	if (refusal.kind === 'unsupported') return viewErrorBanner(refusal)
	// This panel draws no duration field, so an `input` answer about the record editor's period is declined by `viewDraftError` and falls back to the alert every other kind of the round prints, which leaves no combination of kind and field rendering nothing.
	const draftError = refusal.kind === 'input' ? viewDraftError(refusal, 'action', 'primary') : null
	return draftError ?? h<State>('p', { class: 'error', role: 'alert' }, text(errorText(refusal)))
}

// `NameNFT` reads token id 0 as a clear, and the ENSv1 registrar has no such path, so the clear is offered for `.gwei` alone.
// Its subject is the `.gwei` primary name the account shows, which this tab has already read, so it stays live when the two steps are refused for a name the shared entry has not read.
// The control is on the panel from the first render and is disabled until that read answers a `.gwei` name the account shows, so no control appears with an answer.
function viewClear(state: State, actions: AppActions): VNode<State> {
	const isClearing = runningPrimaryWrite(state) === 'clear'
	return h<State>('button', { class: 'button', type: 'button', onclick: actions.primaryClearSubmitted, disabled: isSendInFlight(state.tx) || !primaryClearOffered(state) }, isClearing ? [viewButtonSpinner(), text(PRIMARY_CLEAR_SENDING)] : text(PRIMARY_CLEAR_LABEL))
}

function primaryTxText(primary: PrimaryState): TxStatusText {
	const wasCleared = primary.lastChange === 'clear'
	const wasAddress = primary.lastChange === 'address'
	const confirmed = wasAddress ? PRIMARY_ADDRESS_CONFIRMED : wasCleared ? 'Primary name cleared.' : 'Primary name confirmed.'
	const revertedLead = wasAddress ? `Setting the ${ETH_ADDRESS_RECORD_PHRASE} reverted on chain` : wasCleared ? 'Clearing the primary name reverted on chain' : 'Setting the primary name reverted on chain'
	const unchanged = wasAddress ? `the name's ${ETH_ADDRESS_RECORD_PHRASE} is unchanged` : wasCleared ? 'the primary name your account shows is unchanged' : 'no primary name was set'
	return {
		pending: TX_PENDING,
		confirmed: () => confirmed,
		revertedLead: () => revertedLead,
		revertedTail: () => txRevertedTail(unchanged),
		unconfirmed: txUnconfirmedText(wasAddress ? `the ${ETH_ADDRESS_RECORD_PHRASE} write was not confirmed` : wasCleared ? 'the clear was not confirmed' : 'the write was not confirmed'),
		nothingSent: TX_NOTHING_SENT,
		unreported: TX_SEND_UNREPORTED,
		somethingSent: () => `The transaction was sent without a confirmed receipt, so it may still be mined. ${txSentTail('the transaction below', READ_ABOVE_TABS_PRESS)}`,
		unanswered: () => txUnansweredText('The transaction already went to your wallet.'),
		answeredLate: () => txAnsweredLateText('The transaction already went to your wallet.'),
	}
}
