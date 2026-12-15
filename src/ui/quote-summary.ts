import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { Address } from '../ens/addresses.js'
import { sameAddress } from '../ens/addresses.js'
import type { NameState } from '../ens/reads.js'
import { isWalletReadable } from '../app/state.js'
import type { EthRenewalDecision, GweiRenewalDecision, RenewalAnswer, RenewalDecision, State, WalletState } from '../app/state.js'
import { renewedExpirySeconds, SECONDS_PER_RENEWAL_YEAR } from '../tx/build.js'
import { errorText, formatDate, formatDays, formatEth, formatUsdc } from './format.js'
import { addressSlot, addressSpan } from './address.js'
import { NOTHING_TO_STATE, PENDING_SLOT, viewPendingSpinner, viewSlot, viewSlotLine } from './status.js'
import type { NothingToState, PendingSlot, SlotLine, SlotValue } from './status.js'

export function formatRenewalPeriod(durationSeconds: bigint): string {
	const years = durationSeconds / SECONDS_PER_RENEWAL_YEAR
	return years === 1n ? '1 year' : `${years.toString()} years`
}

export type ExpiryStatusInput = {
	readonly state: NameState
	readonly expiry: bigint
	readonly remainingUntilExpirySeconds: bigint
	readonly remainingGracePeriodSeconds: bigint
}

// The sentence that states the name's state is the one line that dates it, so the price block below it states the figures of the renewal itself — the expiry it produces and the total the renewal costs, with the `.gwei` block stating the fee per year its own token charges as well — beside the account's own figures: the wallet's balance in both blocks, and in the `.eth` one the allowance an approval is planned from.
// A name that was never registered holds no expiry, so it states no date: `expiresAt` answers zero for one, and the sentence says there is nothing to renew instead of dating 1970.
export function describeExpiryStatus(input: ExpiryStatusInput): string {
	switch (input.state.status) {
		case 'active':
			return `Active: expires ${formatDate(input.expiry)}, in ${formatDays(input.remainingUntilExpirySeconds)}.`
		case 'in-grace':
			return `In its grace period: it expired ${formatDate(input.expiry)} and can be renewed until ${formatDate(input.state.graceEndsAt)}, with ${formatDays(input.remainingGracePeriodSeconds)} left.`
		case 'expired-past-grace':
			return `Released: it expired ${formatDate(input.expiry)} and is past its grace period, so it cannot be renewed.`
		case 'not-registered':
			return 'Not registered: there is nothing to renew.'
	}
}

// A released or never-registered name has no renewal to price, so the block's own lines stay empty under the state sentence that already says it.
function hasRenewal(state: NameState): boolean {
	return state.status !== 'not-registered' && state.status !== 'expired-past-grace'
}

// What a sub-view is handed about the round behind it, in the same three parts a value slot holds: the wait while the read is loading, nothing at all for a read this panel is not running — no submit reached this tab, or a wallet move dropped it — and the answer once the round lands.
// A `null` answer cannot tell those first two apart, and a sub-view handed it would mark a wait nothing is waiting on wherever a read has never started.
export type RoundAnswer<T> =
	| NothingToState
	| PendingSlot
	| { readonly status: 'landed'; readonly answer: T }

export type OwnerRowProps = {
	// The round that answers the name's holder: the row is on the panel from the first render, and its address slot holds the wait while the round is `pending`, nothing while no round is running, and the holder once one lands.
	readonly answer: RoundAnswer<RenewalAnswer>
	readonly wallet: WalletState
}

// Anyone may pay to renew a name, so the row reports an owner that is not your account rather than gating the renewal: the fee buys the expiry alone.
// The row carries a class of its own because its height is reserved for the sentence it states: an account is 42 characters with no break opportunity in it, so the row takes more lines at a narrow window than a sentence of the same length would, and the sheet reserves one line at a wide window and three below its step, which is what the row's own forms measure (docs/STYLE.md, section 9.2).
// The row is one labelled line, so its lead and the full stop after its address are decided by the round with the slot's own content: a read this panel is not running states no sentence, and the address span the landing fills stays on the page holding nothing.
export function viewOwnerRow(props: OwnerRowProps): VNode<State> {
	const line = ownerRowLine(props)
	return h<State>('p', { class: 'panel__meta panel__owner' }, line.status === 'empty' ? [addressSlot([])] : viewSlotLine(line))
}

// The row's parts, decided by the round: no sentence at all for a read this panel is not running, the lead and the full stop around the wait while it runs, and the answer's own sentence once it lands.
// The address slot is the row's in every state, because it is the element a landing fills: the row renders it itself for the empty line, so a read nobody started leaves it holding nothing rather than taking it off the page.
function ownerRowLine(props: OwnerRowProps): SlotLine {
	const answer = props.answer
	if (answer.status === 'empty') return NOTHING_TO_STATE
	if (answer.status === 'pending') return { status: 'labelled', label: 'Owner: ', content: [addressSlot([viewPendingSpinner()])], tail: '.' }
	const holder = holderOf(answer.answer)
	// The one fact a read that named no account leaves: the two are not the same fact, because an unwrapped name whose registry answer is the zero address records no owner at all, while a wrapped name's registry answer is the wrapper contract and it is the wrapper that names no holder.
	// No account is printed, so the sentence stands in the row's prose and its full stop ends the row: an address slot holding a sentence would print prose in the span every account is printed in, which breaks it mid-word and leaves the row with no lead at all.
	if (holder.owner === null) return { status: 'labelled', label: 'Owner: ', content: [addressSlot([])], tail: noOwnerText(holder.isWrapped) }
	const isOwnAccount = isWalletReadable(props.wallet) && sameAddress(props.wallet.account, holder.owner)
	return { status: 'labelled', label: isOwnAccount ? 'Owner: You (' : 'Owner: Someone else (', content: [addressSpan(holder.owner)], tail: ').' }
}

// The effective holder, which the read layer decides once: a wrapped name's registry answer is the wrapper contract, so the holder the row names comes from the wrapper.
function holderOf(answer: RenewalAnswer): { readonly owner: Address | null; readonly isWrapped: boolean } {
	return answer.kind === 'eth' ? answer.info.ownership : { owner: answer.info.owner, isWrapped: false }
}

// The two systems name no holder, so the row states the fact that left it unnamed.
function noOwnerText(isWrapped: boolean): string {
	return isWrapped ? 'This name is wrapped, and the wrapper names no holder, so there is no owner to show.' : 'No owner is recorded for this name.'
}

// The answer the read gives for one system, named once here because each block is handed only its own half.
type EthQuoteAnswer = Extract<RenewalAnswer, { readonly kind: 'eth' }>
type GweiQuoteAnswer = Extract<RenewalAnswer, { readonly kind: 'gwei' }>

function valueLine(value: string): SlotValue {
	return { status: 'value', text: value }
}

export type QuoteSummaryProps = {
	// The round that answers the `.eth` name: every line of the block is on the page from the first render, and only a line's slot changes as the answer lands, while a read this panel is not running leaves the slots empty rather than holding a wait.
	readonly answer: RoundAnswer<EthQuoteAnswer>
	// The one decision the send path and the controls read, `null` exactly while the answer is not `landed`.
	readonly decision: EthRenewalDecision | null
	readonly durationSeconds: bigint
}

export function viewQuoteSummary(props: QuoteSummaryProps): VNode<State> {
	const answer = props.answer
	const decision = props.decision
	return viewQuoteBlock('eth-quote-title', refusedSentence(answer, decision), [
		viewQuoteLine('quote__line', 'New expiry: ', ethExpiryLine(answer, decision, props.durationSeconds), '.'),
		viewQuoteLine('quote__total', 'Total: ', ethTotalLine(answer, decision, props.durationSeconds), '.'),
		viewQuoteLine('quote__line quote__line--balance', 'Your USDC balance: ', ethBalanceLine(answer), '.'),
		viewQuoteLine('quote__line quote__line--allowance', 'Your USDC allowance to ENS: ', ethAllowanceLine(answer), '.'),
	])
}

export type GweiQuoteSummaryProps = {
	// The same round for a `.gwei` name: the token prices the renewal itself, so its block states the fee and the wallet's ETH rather than a quote and an allowance.
	readonly answer: RoundAnswer<GweiQuoteAnswer>
	readonly decision: GweiRenewalDecision | null
}

export function viewGweiQuoteSummary(props: GweiQuoteSummaryProps): VNode<State> {
	const answer = props.answer
	const decision = props.decision
	return viewQuoteBlock('gwei-quote-title', refusedSentence(answer, decision), [
		viewQuoteLine('quote__line', 'New expiry: ', gweiExpiryLine(answer, decision), '.'),
		viewQuoteLine('quote__line', 'Fee per year: ', gweiFeeLine(answer), '.'),
		viewQuoteLine('quote__line', 'Your ETH balance: ', gweiBalanceLine(answer), '.'),
		viewQuoteLine('quote__total', 'Total: ', gweiTotalLine(answer, decision), '.'),
	])
}

// One section, one heading: the two systems price a renewal differently and say so in different lines, but the block a reader looks at is the same block, so its markup is written once.
// Each block names its own heading, so the id is unique in the document whether one price block or both are on screen.
// The refusal paragraph is the block's own slot and is on the page in every state, so a refused decision's sentence lands in an element that was already there rather than in one inserted with its role.
// Every line is rendered in every state too, so the block's frame and its heading are the same before and after an answer arrives, and each line and the refusal slot keep their line while they hold nothing: the stylesheet reserves one line of each one's own type, and a second line for the two lines whose figure needs a second one in a narrow column, so a refused decision empties the lines it refuses and a refusal that needs more than its reserved line grows the slot at the block's foot alone (docs/DESIGN.md, "The tabbed shell and the one name").
function viewQuoteBlock(titleId: string, refusal: string | null, lines: readonly VNode<State>[]): VNode<State> {
	return h<State>('section', { class: 'quote', 'aria-labelledby': titleId }, [
		h<State>('h3', { class: 'quote__title', id: titleId }, text('Price and new expiry')),
		...lines,
		h<State>('p', { class: 'error panel__slot', role: 'alert' }, refusal === null ? [] : [text(refusal)]),
	])
}

// The sentence a refused decision states, or nothing: the block's refusal slot is every refused decision's home, because a refusal is the block's answer rather than a value it carries, and the wording is the store's so the panel and the send path that aborts for the same reason print one sentence.
// A name whose own state leaves nothing to renew states that fact in the region above the block, so its decision states nothing here beside the same fact: the sentence a press's abort carries still reaches the panel's own error channel when a fresh read answers that state.
function refusedSentence(answer: RoundAnswer<RenewalAnswer>, decision: RenewalDecision | null): string | null {
	if (answer.status !== 'landed') return null
	if (!hasRenewal(answer.answer.info.state)) return null
	if (decision === null || decision.status !== 'refused') return null
	return errorText(decision.error)
}

// One line is its label, the slot the value lands in, and the full stop that closes the sentence: the label and the punctuation are siblings rendered in both states, so the reader sees which value is still missing rather than a mark alone.
// A line whose slot holds nothing states nothing, label and punctuation included, and keeps the line box the stylesheet reserves for it: `viewSlotLine` in `ui/status.ts` is the one rule every labelled line follows, and the reserved box is what keeps the block's other lines where they are when this one empties.
// `answeredLine` is what leaves that slot empty, for a read this panel is not running and for a landed answer that carries no figure for the line.
// A line a refused decision leaves empty is that same empty line, because the refusal states its sentence in the block's own slot rather than in the line: a figure this app will not send takes no total, and a sentence that is not a value takes no value's line.
// The full stop that closes a line of either block is the tail, written once per line at the call site and rendered in one place as a sibling of the slot rather than as the last character of the value: a line reads its label, its wait and its full stop in that order, and a total is punctuated while the round runs exactly as it is once the answer lands.
function viewQuoteLine(className: string, label: string, value: SlotValue, tail: string): VNode<State> {
	return h<State>('p', { class: className }, viewSlotLine(quoteLine(label, value, tail)))
}

// The line's two forms are told apart by the slot it holds, and the type of a labelled line is what refuses a label with nothing after it: a slot with nothing in it is a line with no sentence at all.
function quoteLine(label: string, value: SlotValue, tail: string): SlotLine {
	if (value.status === 'empty') return NOTHING_TO_STATE
	return { status: 'labelled', label, content: viewSlot(value), tail }
}

// One rule for every line of both blocks: a slot with nothing in it while no round is running, the wait while one is, and the answer's own value once it lands.
function answeredLine<T>(answer: RoundAnswer<T>, value: (landed: T) => SlotValue): SlotValue {
	if (answer.status === 'empty') return NOTHING_TO_STATE
	if (answer.status === 'pending') return PENDING_SLOT
	return value(answer.answer)
}

// The line states the one figure the state sentence above it does not: the expiry the renewal produces, which is an outcome and so exists only where the decision accepts.
function ethExpiryLine(answer: RoundAnswer<EthQuoteAnswer>, decision: EthRenewalDecision | null, durationSeconds: bigint): SlotValue {
	return answeredLine(answer, (landed) => {
		if (!hasRenewal(landed.info.state) || decision === null || decision.status !== 'ready') return NOTHING_TO_STATE
		return valueLine(formatDate(renewedExpirySeconds(decision.info.expiry, durationSeconds)))
	})
}

// A total exists only for a renewal the decision accepts: a refusal still carries a price quoted for another period, or a balance that cannot pay for it, and printing it as a total would name an amount this app will not send, so a refused decision leaves this line empty and states its sentence at the block's foot, with the line's own box reserved so the balance and allowance under it do not move.
function ethTotalLine(answer: RoundAnswer<EthQuoteAnswer>, decision: EthRenewalDecision | null, durationSeconds: bigint): SlotValue {
	return answeredLine(answer, (landed) => {
		if (!hasRenewal(landed.info.state) || decision === null || decision.status !== 'ready') return NOTHING_TO_STATE
		return valueLine(`${formatUsdc(decision.quote.quoteUnits)} for ${formatRenewalPeriod(durationSeconds)}`)
	})
}

// The two account figures stay in every state the block renders, a refused decision included, because they are the account's own rather than amounts this renewal produces: the allowance is what an approval is planned from, so a wallet holding more allowance than the quote meets a live `Approve` beside a dead `Renew`, and this line is what says the grant is being cut down to the quote rather than topped up towards it.
function ethBalanceLine(answer: RoundAnswer<EthQuoteAnswer>): SlotValue {
	return answeredLine(answer, (landed) => valueLine(formatUsdc(landed.usdc.balanceUnits)))
}

function ethAllowanceLine(answer: RoundAnswer<EthQuoteAnswer>): SlotValue {
	return answeredLine(answer, (landed) => valueLine(formatUsdc(landed.usdc.allowanceUnits)))
}

// The same rule as the `.eth` line: the expiry the name holds is the state sentence's, so this line states only the second one an accepted renewal produces.
function gweiExpiryLine(answer: RoundAnswer<GweiQuoteAnswer>, decision: GweiRenewalDecision | null): SlotValue {
	return answeredLine(answer, (landed) => {
		if (!hasRenewal(landed.info.state) || decision === null || decision.status !== 'ready') return NOTHING_TO_STATE
		return valueLine(formatDate(renewedExpirySeconds(decision.info.expiry, decision.terms.durationSeconds)))
	})
}

function gweiFeeLine(answer: RoundAnswer<GweiQuoteAnswer>): SlotValue {
	return answeredLine(answer, (landed) => valueLine(formatEth(landed.info.feeWei)))
}

function gweiBalanceLine(answer: RoundAnswer<GweiQuoteAnswer>): SlotValue {
	return answeredLine(answer, (landed) => valueLine(formatEth(landed.balanceWei)))
}

// The `.gwei` total is the `.eth` one in both of its forms: a refusal carries the fee terms it worked out on the way to the balance that cannot fund them, and that figure is one this app will not send, so a refused decision leaves this line empty and states its sentence at the block's foot, with the line's own box reserved so nothing above or below it moves.
function gweiTotalLine(answer: RoundAnswer<GweiQuoteAnswer>, decision: GweiRenewalDecision | null): SlotValue {
	return answeredLine(answer, (landed) => {
		if (!hasRenewal(landed.info.state) || decision === null || decision.status !== 'ready') return NOTHING_TO_STATE
		return valueLine(`${formatEth(decision.terms.costWei)} for ${formatRenewalPeriod(decision.terms.durationSeconds)}`)
	})
}
