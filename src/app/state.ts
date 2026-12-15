import { CHAIN_ID, sameAddress } from '../ens/addresses.js'
import type { Address, Hex } from '../ens/addresses.js'
import type { AppError } from '../errors.js'
import { ensV2MigrationRefusalText } from '../ens/reads.js'
import type { EthNameStatus, EthRenewalQuote, EthWritePermission, GweiNameStatus, GweiWritePermission, InactiveNameState, InheritedResolver, NodeOwnership, PrimaryName, PrimaryNameSystem, PrimaryTarget, UsdcSnapshot } from '../ens/reads.js'
import { parseName } from '../ens/names.js'
import type { NameError, Namehash, ParsedName, Tld } from '../ens/names.js'
import { createRecordEntries, ETH_ADDRESS_RECORD_PHRASE, parseRecordFieldKey, recordFieldKey, recordFieldPhrase } from '../ens/records.js'
import type { RecordEntry, RecordField, RecordFieldKey, RecordRead } from '../ens/records.js'
import type { RecordStore } from '../ens/record-store.js'
import type { Result } from '../result.js'
import { approveRequirement, gweiRenewalTerms, planEthRenewal, planGweiRenewal, renewalYearsFromDraft, SECONDS_PER_RENEWAL_YEAR } from '../tx/build.js'
import type { ApproveRequirement, GweiRenewalTerms, TxBuildError, TxStepRole } from '../tx/build.js'
import type { InjectedProvider, InjectedProviderState } from '../wallet/eip1193.js'
import { RECEIPT_TIMEOUT_MILLIS } from '../wallet/executor.js'
import type { FailedStep } from '../wallet/executor.js'

// Every slice that runs an async flow owns an `epoch`; a settlement whose epoch is behind is stale input for a flow the user has already moved on from, and is dropped.
// `connected` implies Ethereum mainnet: `walletForAccounts` classified that wallet's chain when it was announced, so the store re-checks no chain id before a send.
// A switch after that is the `chainChanged` subscription's to catch: it supersedes the live flow, moving `tx.epoch`, which is what stops the executor before its next step (`supersedeTx` in `app/actions.ts`).
// The chain client checks the chain too, but `ensureMainnet` is memoised per client and every flow creates one client, so the check covers that flow's first request only (`chain/chain-client.ts`).
export type WalletState =
	| { readonly status: 'no-provider'; readonly epoch: number; readonly reason: 'absent' | 'unsupported' }
	| { readonly status: 'disconnected'; readonly epoch: number }
	| { readonly status: 'connecting'; readonly epoch: number }
	| { readonly status: 'connected'; readonly epoch: number; readonly account: Address; readonly chainId: bigint }
	| { readonly status: 'wrong-network'; readonly epoch: number; readonly account: Address; readonly chainId: bigint }
	| { readonly status: 'failed'; readonly epoch: number; readonly error: AppError }

// The two systems answer a renewal with different figures: a `.eth` renewal is priced in USDC by the renewal contract and pays from an allowance, and a `.gwei` renewal is priced in ETH by the name's own token.
// The union is what lets one renewal slice carry one name and one period while the price block, the decision and the send path each read the answer their own system gave.
export type RenewalAnswer =
	| { readonly kind: 'eth'; readonly info: EthNameStatus; readonly usdc: UsdcSnapshot }
	| { readonly kind: 'gwei'; readonly info: GweiNameStatus; readonly balanceWei: bigint }

export type RenewalRead =
	| { readonly status: 'idle' }
	| { readonly status: 'loading' }
	| { readonly status: 'failed'; readonly error: AppError }
	| { readonly status: 'loaded'; readonly blockNumber: bigint; readonly answer: RenewalAnswer }

// The one name a renewal is about and the system the submit accepted it as: the panel's shape — its step count, its lead-in and which price block it draws — is decided by the system before any read answers, so the two travel as one value.
// A slice stores what its own view's shape depends on, and nothing else: this pair is stored because the Renew panel's skeleton is drawn from it, while the Records slice keeps a bare name and derives the system at its read, because `curatedRecordFields()` decides that panel's rows and the system decides nothing there.
// `entrySubmit` is where the pair is settled and `nameSubmitted` is what writes it, so no view re-parses the name and none needs a default for a name the parser refuses.
export type RenewalSubject = {
	readonly name: string
	readonly system: Tld
}

// One name and one period per renewal, in whichever system the name belongs to: the read, the decision and the send all read this one slice, so the price on screen and the transaction signed are about the same name.
// The draft is kept apart from the validated `years` and `durationSeconds` so a half-typed figure never becomes the period the quote is read for.
// The name is not drafted here: the page has one name entry, and this slice holds the name its own read answered for.
export type RenewalState = {
	readonly epoch: number
	readonly subject: RenewalSubject | null
	readonly yearsDraft: string
	readonly years: number
	readonly durationSeconds: bigint
	readonly draftError: AppError | null
	readonly read: RenewalRead
	// Which of the two presses the last flow was for, because one flow tag carries both of them: the control that started it is the one that shows the wait, and the settlement's own sentence names the transaction that landed.
	readonly lastChange: RenewalStep | null
}

// The transactions an `.eth` renewal takes, in the order the chain imposes them: an approval of the quoted USDC and then the renewal that spends it. A `.gwei` renewal pays the wallet's own ETH in one batch, so its list is the renewal alone.
export const RENEWAL_STEPS = ['approve', 'renew'] as const

export type RenewalStep = (typeof RENEWAL_STEPS)[number]

// A loaded record read says which system answered it, because the two systems answer different questions about one panel: a `.eth` name has a resolver, a registry owner and a write permission a resolver could refuse, and a `.gwei` name has none of those, because `NameNFT` holds its own records, no registry points at it, and its write permission is the token's.
// The union is what lets each system's refusals be the only ones its branch handles, and what keeps a `.gwei` name out of the resolver, ownership and permission facts only a `.eth` name has.
export type RecordsRead =
	| { readonly status: 'idle' }
	| { readonly status: 'loading' }
	| { readonly status: 'failed'; readonly error: AppError }
	| {
			readonly status: 'loaded'
			readonly system: 'eth'
			readonly blockNumber: bigint
			readonly node: Namehash
			readonly permission: EthWritePermission
			readonly ownership: NodeOwnership
			readonly inheritedResolver: InheritedResolver | null
			readonly values: readonly RecordRead[]
		}
	| {
			readonly status: 'loaded'
			readonly system: 'gwei'
			readonly blockNumber: bigint
			readonly permission: GweiWritePermission
			readonly values: readonly RecordRead[]
		}

export type LoadedRecordsRead = Extract<RecordsRead, { status: 'loaded' }>

// The `.eth` branch, which is the only branch that carries a resolver's permission and the registry ownership a refusal names.
export type EthLoadedRecordsRead = Extract<LoadedRecordsRead, { system: 'eth' }>

// The `.gwei` branch, whose refusals are the two the token itself can give.
export type GweiLoadedRecordsRead = Extract<LoadedRecordsRead, { system: 'gwei' }>

export type RecordsState = {
	readonly epoch: number
	// The name the records on screen were read for, written by the shared submit and kept until the next submit: it answers which name this slice's re-read would read, not whether the reader has asked for a read.
	// A wallet move clears the marker that puts the tab area on the page and every read with it, and leaves this field where it is, so the two can hold different facts: in the one state a move leaves the area on the page — a flow that outlived the move and still holds the send slot — the panel draws its re-read control for this name rather than a body with nothing in it, and `nameEntry.submitted` is null there.
	readonly name: string | null
	// The panel's own error channel, named as the renewal slice names its one: a field the parser refused, a row the form cannot express, and a refusal reached after the form was accepted all reach the panel here.
	readonly draftError: AppError | null
	readonly notice: string | null
	// The records the save has still to write, in the order the diff produced them: its head is the record the queue is on, so the panel can name it while the transaction is in flight, and the tail is what a stopped queue never sent.
	// The order comes from the form's own row order, so the same set of edits always produces the same sequence.
	readonly saveOrder: readonly RecordFieldKey[]
	readonly drafts: Readonly<Record<string, string>>
	readonly customFields: readonly RecordField[]
	readonly customTextKeyDraft: string
	readonly customCoinTypeDraft: string
	readonly read: RecordsRead
}

// One name entry above the strip is where a read starts, and one submit there starts all three reads.
// A flow holding the send slot disables the name box's submit and the Records tab's re-read for as long as it holds it, so every sentence that would name one of those presses asks `readPressText`, which answers with the press where this render allows it and with the wait where it does not: no sentence is written without it, so none can name a control the same render freezes.
// The wait a refusal states is true of both holds the slot has: a send in progress has not settled, and neither has one the page has stopped waiting on, so the one clause covers a `progressing` flow and a `stuck` one without naming a wait that has ended.
export const SEND_SLOT_HELD_CLAUSE = 'while a send from this page has not settled'

function readHeldRemedy(cause: string): string {
	return `The read cannot start ${cause}.`
}

// The remedy for a sentence that may state either hold the slot has, written from the clause the read press's own sentence uses: a panel a stopped flow froze and the strip beside it name one wait, so neither can say a send is in progress while the other says it has not settled.
export const SEND_SLOT_HELD_REMEDY = readHeldRemedy(SEND_SLOT_HELD_CLAUSE)

// The one place a sentence decides whether it may name a press, and which wait it states where it may not, written as the press it names: the page's only control a sentence sends the reader to is the name box's `Read`, and several sentences name it with a tail of their own.
function readPressText(isSlotHeld: boolean, tail = ''): string {
	return isSlotHeld ? SEND_SLOT_HELD_REMEDY : `Press Read above the tabs${tail}.`
}

// The one control the Records panel offers to start its own read, written once because the button carries this word and the settlement tails name it: a sentence naming a control the page does not render, or a control whose sentence names another, is one defect in two places.
export const RECORDS_REREAD_LABEL = 'Re-read the records'

// The one sentence for a read that named no holder, because three surfaces state the same fact: the two record refusals as the account that leaves them nothing to connect, and the Reverse tab's `.gwei` address-step refusal.
// It is a whole sentence with its own full stop, so a caller with a remedy of its own follows it with that remedy while a caller with none ends on it, because the only account such a sentence could name is the one it says this app cannot tell apart.
export function unknownHolderText(name: string): string {
	return `This app cannot tell which account holds ${name}.`
}

// The curated rows are known before any read — `createRecordEntries` always lists the Ethereum row, the curated text keys and the content hash — so the form is one shape while the round runs and after it lands.
// A row an answer adds for another coin or another key is content the read found, drawn inside that shape rather than deciding it.
// The entries are only the loaded read's values: before one lands every value is empty, so the form is a shape to fill and not a statement about the chain, which is why every write path checks `read.status !== 'loaded'` for itself rather than trusting the rows it would save.
export function recordEntriesWithDrafts(records: RecordsState): readonly RecordEntry[] {
	const read = records.read
	const values = read.status === 'loaded' ? read.values : []
	const drafts = records.drafts
	return createRecordEntries(values, records.customFields).map((entry) => {
		const draft = drafts[recordFieldKey(entry.field)]
		return draft === undefined ? entry : { ...entry, draft }
	})
}

// The record the queue is on, named as a phrase its sentences can use: a settlement's re-read leaves the panel holding no values, so the queue is the only thing that can still say which record a transaction was for.
export function savingRecordPhrase(records: RecordsState): string | null {
	const key = records.saveOrder[0]
	if (key === undefined) return null
	const field = parseRecordFieldKey(key)
	return field === null ? null : recordFieldPhrase(field)
}

// What the shared entry names, decided once for every asker: the trim, the parse, and the narrowing to a system this app reads are the same three steps whichever tab is asking, so a change to normalisation or a fourth supported TLD is made here once, and each caller keeps its own refusal and its own routing of the answer.
type EntryName =
	| { readonly status: 'empty' }
	| { readonly status: 'unreadable'; readonly error: NameError }
	| { readonly status: 'unsupported'; readonly name: string }
	| { readonly status: 'named'; readonly name: string; readonly system: Tld; readonly parsed: ParsedName }

function isEntryEmpty(draft: string): boolean {
	return draft.trim().length === 0
}

function entryName(draft: string): EntryName {
	if (isEntryEmpty(draft)) return { status: 'empty' }
	const parsed = parseName(draft.trim())
	if (!parsed.ok) return { status: 'unreadable', error: parsed.error }
	const value = parsed.value
	return value.tld === null ? { status: 'unsupported', name: value.name } : { status: 'named', name: value.name, system: value.tld, parsed: value }
}

// Whether the shared entry still names one tab's subject is one rule, because all three tabs ask it about the one box above them: a tab's figures belong to the name its own read answered, and a draft that normalises to anything else would sign or save something the reader has not seen.
// The two askers below read the draft from the one box above them and pass it in, so all three tabs compare against the one draft the page holds and no caller assembles a draft of its own.
// The empty box is the one case the tabs answer differently, and the difference is decided here once: Renew and Records keep their figures, because an empty box names nothing and so contradicts nothing, while Reverse has no name to set and asks for one.
// A draft the parser refuses, and a name in neither system, are both `other`: neither names a name a tab could act on, and the entry's own error is where that refusal is reported.
type EntryAgainstSubject = 'same' | 'other' | 'empty'

function entryAgainstSubject(draft: string, subject: string): EntryAgainstSubject {
	const entry = entryName(draft)
	if (entry.status === 'empty') return 'empty'
	return entry.status === 'named' && entry.name === subject ? 'same' : 'other'
}

// The entry still names the subject by the page's own comparison (a draft spelled `Alice.ETH` names `alice.eth`), so a case or format difference is not a second name and the tab holding that subject may act on it.
// The connect answer asks the same question of the name its lookup resolved, so this is exported rather than kept as a tab's private check: one comparison decides whether the box holds a name, whichever module asks.
export function entryNamesSubject(state: State, subject: string): boolean {
	return entryAgainstSubject(state.nameEntry.draft, subject) === 'same'
}

// The entry names something else, so the tab holding that subject may not act on it: an unreadable draft is one of these, because it names no name at all.
function entryNamesOtherSubject(state: State, subject: string): boolean {
	return entryAgainstSubject(state.nameEntry.draft, subject) === 'other'
}

// The rows belong to the name the read loaded, and typing in the shared entry does not move that read: a draft that names anything else would be signed as the loaded name, so the save is refused until that name has been read.
// The read the sentence says is missing is the one the box's own submit starts, so the remedy is that control's wording, routed through the shared selector because a flow holding the send slot freezes that submit too.
export function recordsDraftBlocksSave(state: State): string | null {
	const loaded = state.records.name
	if (loaded === null) return null
	if (!entryNamesOtherSubject(state, loaded)) return null
	return `The name in the name box has not been read for ${loaded}'s records, and this save writes them. ${readPressText(isSendInFlight(state.tx))}`
}

// A primary name is the name an account chooses to show, and each system keeps its own: `.gwei` through `NameNFT`'s reverse surface and ENSv1 through the resolver the registry reports for the account's reverse node.
// The target is the name the panel was asked to set, read in the same round as the two current names, and its shape is the read layer's (`ens/reads.ts` `PrimaryTarget`): the forward answer, the write permission and the two facts that refuse the name outright.
export type PrimaryRead =
	| { readonly status: 'idle' }
	| { readonly status: 'loading' }
	| { readonly status: 'failed'; readonly error: AppError }
	| { readonly status: 'loaded'; readonly blockNumber: bigint; readonly gwei: PrimaryName; readonly eth: PrimaryName; readonly target: PrimaryTarget | null }

// The three writes the Reverse tab can send, named once because the settlement's sentence and the control that is running both name one of them: a step is the write of the same name, so the control that says it is running and the step the send path checks cannot name different things, and the clear is the one write outside the two ordered steps.
export type PrimaryWriteKind = PrimaryStep | 'clear'

// `lastChange` records what the last write was for, because a settlement starts a re-read that replaces the panel's figures: the confirmation sentence has to be able to say which of the three writes landed.
// `running` is the write in flight and is deliberately not the same field: it is set when a flow starts and cleared when the flow settles or a wallet move drops the read, so a field named for the last change can never decide which control says what is running.
export type PrimaryState = {
	readonly epoch: number
	readonly error: PrimaryRefusal | null
	readonly lastChange: PrimaryWriteKind | null
	readonly running: PrimaryWriteKind | null
	readonly read: PrimaryRead
}

// The connected account's own reverse name, which is what the wallet bar's line states: it is read once where a wallet move lands and once more when a primary write settles, and no other path writes it.
// It is kept apart from `primary.read` rather than sharing that slice, because that read is the Reverse tab's own and carries the target it was started for, which the bar's line has no business in.
// An `answered` answer with no name is the account whose two reverse records are both unset or unconfirmed; a `failed` one is a lookup that did not answer, and the bar falls back to the whole address rather than blanking the line.
// The failure carries no payload: no view ever states a sentence about this convenience read, so an error stored here would be state nothing reads.
export type ConnectedNameRead =
	| { readonly status: 'idle' }
	| { readonly status: 'loading' }
	| { readonly status: 'failed' }
	| { readonly status: 'answered'; readonly name: string | null }

export type ConnectedNameState = {
	readonly epoch: number
	readonly read: ConnectedNameRead
}

export type TxFlow = 'eth' | 'gwei' | 'records' | 'primary'

export type TxSupersedeCause = 'wallet' | 'chain' | 'disconnected'

export type TxAwaiting = 'transaction' | 'signature' | 'unknown'

export type SentSteps = readonly TxStepRole[]

export type NamedSentSteps = readonly [TxStepRole, ...TxStepRole[]]

export function namedSentSteps(steps: SentSteps): NamedSentSteps | null {
	const [first, ...rest] = steps
	return first === undefined ? null : [first, ...rest]
}

// Every terminal status carries the transactions the flow sent before it ended, in send order, because a transaction that reached the wallet cannot be unsent: a cancellation after a mined approval still granted the allowance, and a panel that forgot that would tell the user nothing was charged.
// A hash here has been handed to the wallet's node; whether it is mined is what the status around it reports.
// `stopping` is the state between a superseded flow and its executor's last word: the flow is out of date, but a transaction it already sent may still be mined — or, when the flow was holding a signature request the wallet never answered, the wallet may still send one — so the slot stays taken and the panel claims nothing until the executor reports (`stoppedEpoch` is the epoch it was started with, `awaiting` is what the app knows about what reached the wallet, and `sentSteps` is the same record the flow carried when it stopped, so an outcome that lands after it can still name the step that failed).
// A wallet that answers after this page stopped waiting returns its hash through the send report, which keeps the slice `unanswered` while the flow waits for that transaction's receipt (`app/actions.ts` `txStepSent`), so `stepsWhenPromptUnanswered` — the record's length at the latest prompt timeout, which every timeout of the flow records (`app/actions.ts` `txSignatureUnanswered`) — is what decides which of the two holds `sendSlotHold` answers, and the panel asks it rather than reading the record itself (`ui/tx-status.ts`).
// Every settled slice keeps the steps it sent — a supersede, a revert, a cancellation, a missing receipt, a failure and a replacement, because a settlement that may have moved the chain starts a re-read, which puts the read back into `loading` before the outcome is on screen, and a confirmation because the retained block outlives the flow and has to name which of an `.eth` renewal's two presses the hash it keeps belongs to.
// A superseded slice keeps the record for the approval it may have left behind: the panel names the USDC approval from that record, and a hash on its own cannot tell the approval apart from the renewal it was paying for.
// A `failed` slice carries the executor's answer about the step it stopped at (`wallet/executor.ts`, `TxOutcome`), because the receipt of the last hash it reports may be exactly what the failure interrupted: `failedStep` is what keeps a panel from stating that a transaction was mined, and from stating that one was never sent when the wallet may still send it.
// `send-unreported` is the one class whose step reached a wallet with no hash recorded anywhere, so that member of the union names the step too: the settlement that reports it supplies the role from the plan the flow sent, and a flow that settles without the plan's roles leaves it `null` because its panel states what was sent from another record.
export type TxState =
	| { readonly status: 'idle'; readonly epoch: number; readonly flow: TxFlow }
	| { readonly status: 'pending'; readonly epoch: number; readonly flow: TxFlow; readonly sentSteps: SentSteps }
	| { readonly status: 'unanswered'; readonly epoch: number; readonly flow: TxFlow; readonly sentSteps: SentSteps; readonly stepsWhenPromptUnanswered: number }
	| { readonly status: 'stopping'; readonly epoch: number; readonly flow: TxFlow; readonly cause: TxSupersedeCause; readonly stoppedEpoch: number; readonly awaiting: TxAwaiting; readonly sentSteps: SentSteps }
	| { readonly status: 'superseded'; readonly epoch: number; readonly flow: TxFlow; readonly cause: TxSupersedeCause; readonly hashes: readonly Hex[]; readonly sentSteps: SentSteps }
	| { readonly status: 'confirmed'; readonly epoch: number; readonly flow: TxFlow; readonly hashes: readonly Hex[]; readonly sentSteps: SentSteps }
	| { readonly status: 'reverted'; readonly epoch: number; readonly flow: TxFlow; readonly hashes: readonly Hex[]; readonly reason: string | null; readonly sentSteps: SentSteps }
	| { readonly status: 'rejected'; readonly epoch: number; readonly flow: TxFlow; readonly hashes: readonly Hex[]; readonly sentSteps: SentSteps }
	| { readonly status: 'unconfirmed'; readonly epoch: number; readonly flow: TxFlow; readonly hashes: readonly Hex[]; readonly sentSteps: SentSteps }
	| { readonly status: 'replaced'; readonly epoch: number; readonly flow: TxFlow; readonly hashes: readonly Hex[]; readonly sentSteps: SentSteps }
	| { readonly status: 'failed'; readonly epoch: number; readonly flow: TxFlow; readonly hashes: readonly Hex[]; readonly error: AppError; readonly sentSteps: SentSteps; readonly failedStep: 'send-unreported'; readonly unreportedStep: TxStepRole | null }
	| { readonly status: 'failed'; readonly epoch: number; readonly flow: TxFlow; readonly hashes: readonly Hex[]; readonly error: AppError; readonly sentSteps: SentSteps; readonly failedStep: Exclude<FailedStep, 'send-unreported'> }

// The one send slot's three states, named for what a render may draw from them: `progressing` is a flow that can still move, while `stuck` is a flow the page is no longer progressing — the wallet never answered the confirmation prompt, or a wallet or chain move superseded the flow and its executor has not reported. No further step will be sent on the reader's behalf, and the page's copy offers a reload as the way forward.
// `free` is no flow at all, and every settled status is `free` because the slot is no longer held.
export type SendSlotHold = 'free' | 'progressing' | 'stuck'

// The one place that decides which statuses hold the slot and which of them can still progress, read by `isSendInFlight`, by the name box's mark and by the strip's sentence alike, so the disabled control, the mark and the words cannot disagree about the hold or claim a wait the page is not in.
// Every status is a case rather than a `default`, so a status added to `TxState` fails to compile here instead of answering `free` and quietly releasing a slot the page is waiting on.
// `unanswered` is the one status with two holds in it, and the record decides which: a prompt the wallet has not answered is a flow the page has stopped driving, while a record that has grown past `stepsWhenPromptUnanswered` is a wallet that answered late and a flow waiting for that transaction's receipt, which settles on its own — the decision is made here alone, and `viewTxStatus` asks this function for it (`ui/tx-status.ts`).
// A held slice never answers `free`, which is what the switch below decides status by status: the narrower overload states that fact for the type, so a caller that has already proved the slot is held can hand its hold to a sentence that cannot state one (`ui/tx-status.ts`).
export function sendSlotHold(tx: HeldTx): Exclude<SendSlotHold, 'free'>
export function sendSlotHold(tx: TxState): SendSlotHold
export function sendSlotHold(tx: TxState): SendSlotHold {
	switch (tx.status) {
		case 'pending':
			return 'progressing'
		case 'unanswered':
			return tx.sentSteps.length > tx.stepsWhenPromptUnanswered ? 'progressing' : 'stuck'
		case 'stopping':
			return 'stuck'
		case 'idle':
		case 'superseded':
		case 'confirmed':
		case 'reverted':
		case 'rejected':
		case 'unconfirmed':
		case 'replaced':
		case 'failed':
			return 'free'
	}
}

// A held slot refuses a new send, because the flow holding it may have a transaction waiting to be mined and a second send would be a second transaction under one intent.
// Which statuses hold it is `sendSlotHold`'s answer and is not restated here: the predicate names them by subtraction, as the statuses that are neither `idle` nor settled, and the strip reads that subtraction (`ui/tabs.ts`), because the notice it renders once nothing holds the slot is a settlement's and a settlement is what the subtraction leaves.
type HeldTx = Exclude<TxState, SettledTx | { readonly status: 'idle' }>

export function isSendInFlight(tx: TxState): tx is HeldTx {
	return sendSlotHold(tx) !== 'free'
}

// A mark states a wait, and only a flow that can still move has one: this is `sendSlotHold`'s `progressing` answer as a predicate, so every control that draws a ring asks one question rather than deciding for itself which of the holds are still moving.
// The two terminal holds — a prompt the wallet never answered, and a flow a wallet or chain move superseded — answer `false`, because a ring that never settles would claim a finish the page has stopped making, while the controls themselves stay disabled and their panels keep stating why.
// The name box reads the same answer through the `sendSlot` prop `ui/shell.ts` hands it, `runningRenewalStep` below and `runningPrimaryWrite` above ask this predicate, and the Records tab's save asks it of `state.tx` directly, so no two of them can disagree about which holds a mark belongs to.
export function isSendProgressing(tx: TxState): boolean {
	return sendSlotHold(tx) === 'progressing'
}

// The write in flight, which is the only thing a control may take its busy state from: the store records the write a click starts and clears it when the flow settles, and this asks whether a flow that can still move holds the send slot, so a settled or dropped write, and a write the page has stopped waiting on, can never leave a button saying it is running.
export function runningPrimaryWrite(state: State): PrimaryWriteKind | null {
	if (!isSendProgressing(state.tx) || state.tx.flow !== 'primary') return null
	return state.primary.running
}

// The two renewal systems are the only flows whose press the renewal slice records, so this one rule is when that record still has a flow to caption: `runningRenewalStep` below and `clearedRenewalRead` at the foot of this module ask it rather than restating it, and which step a control may say it is signing is that answer beside `isSendProgressing`, because the record outlives a hold the page has stopped waiting on.
function renewalFlowHoldsSlot(tx: TxState): boolean {
	return isSendInFlight(tx) && (tx.flow === 'eth' || tx.flow === 'gwei')
}

// Both renewal flows share the `.eth` and `.gwei` tags, so the slice's own record of the press is what names the running step: the send slot alone would light both controls' waits.
// The hold must also be one the page can still progress, and `renewalFlowHoldsSlot` above is left as it is because the retained-send block reads it for the press record alone: a terminal hold keeps that record and draws no mark.
export function runningRenewalStep(state: State): RenewalStep | null {
	return renewalFlowHoldsSlot(state.tx) && isSendProgressing(state.tx) ? state.renewal.lastChange : null
}

export function submittedStepsOf(tx: TxState): SentSteps {
	switch (tx.status) {
		case 'pending':
		case 'unanswered':
		case 'stopping':
		case 'superseded':
		case 'confirmed':
		case 'reverted':
		case 'rejected':
		case 'unconfirmed':
		case 'failed':
		case 'replaced':
			return tx.sentSteps
		default:
			return []
	}
}

export function awaitingOf(tx: TxState): TxAwaiting {
	if (submittedStepsOf(tx).length > 0) return 'transaction'
	if (tx.status === 'unanswered') return 'signature'
	return 'unknown'
}

export type SettledTxStatus = Extract<TxState, { readonly hashes: readonly Hex[] }>['status']

const MILLIS_PER_SECOND = 1_000
const MILLIS_PER_MINUTE = 60_000

// The phrase is derived from the executor's own constant, so a longer bound cannot leave a sentence claiming five minutes.
// The bound is a parameter because the phrase is copy a reader sees: a test pins what a bound that is not a whole number of minutes says, and only a figure passed in can be that bound.
export function describeReceiptTimeout(millis: number = RECEIPT_TIMEOUT_MILLIS): string {
	const minutes = (millis - (millis % MILLIS_PER_MINUTE)) / MILLIS_PER_MINUTE
	const seconds = (millis % MILLIS_PER_MINUTE) / MILLIS_PER_SECOND
	if (minutes === 0) return durationPhrase(seconds, 'second')
	if (seconds === 0) return durationPhrase(minutes, 'minute')
	return `${durationPhrase(minutes, 'minute')} ${durationPhrase(seconds, 'second')}`
}

function durationPhrase(count: number, unit: 'minute' | 'second'): string {
	return count === 1 ? `1 ${unit}` : `${count.toString()} ${unit}s`
}

type SettledTx = Extract<TxState, { readonly hashes: readonly Hex[] }>

function isSettledTx(tx: TxState): tx is SettledTx {
	return tx.status === 'superseded' || tx.status === 'confirmed' || tx.status === 'reverted' || tx.status === 'rejected' || tx.status === 'unconfirmed' || tx.status === 'replaced' || tx.status === 'failed'
}

// The transaction a retained send's hashes belong to, named for the press that sent it rather than for the flow: an `.eth` renewal is two presses under one flow tag, so a flow alone cannot say which transaction its hash is, and a sentence keyed by it would name an approval as the renewal it pays for.
export type RetainedSubject = 'eth-approval' | 'eth-renewal' | 'gwei-renewal' | 'record-save' | 'primary-write'

export type RetainedSend = {
	readonly subject: RetainedSubject
	readonly status: SettledTxStatus
	readonly hashes: readonly Hex[]
}

// A flow that handed no transaction to the wallet is not what this page last sent, so it must not displace the hashes of the flow that did.
export function retainedSendOf(tx: TxState): RetainedSend | null {
	if (!isSettledTx(tx) || tx.hashes.length === 0) return null
	return { subject: retainedSubject(tx), status: tx.status, hashes: tx.hashes }
}

// The step record is what tells the two `.eth` presses apart, and every settlement keeps it: a flow that sent an approval is the approval's, and every other flow sends the one transaction its panel names.
// The retained block and the strip's settled notice both name a settlement through this, so neither can call one transaction by another's words.
export function retainedSubject(tx: SettledTx): RetainedSubject {
	switch (tx.flow) {
		case 'eth':
			return tx.sentSteps.includes('approval') ? 'eth-approval' : 'eth-renewal'
		case 'gwei':
			return 'gwei-renewal'
		case 'records':
			return 'record-save'
		case 'primary':
			return 'primary-write'
	}
}

// Every send starter composes this, so none of them can drop what the previous flow mined.
export function flowStarted(state: State, flow: TxFlow, epoch: number): State {
	const retained = retainedSendOf(state.tx)
	return {
		...state,
		tx: { status: 'pending', epoch, flow, sentSteps: [] },
		lastSettled: retained ?? state.lastSettled,
	}
}

// The `.eth` half of the one renewal decision.
// The quote and the approval travel with it because the price block and the button both render them, and the send path plans from this same quote rather than a fresh one.
export type EthRenewalDecision =
	| { readonly kind: 'eth'; readonly status: 'ready'; readonly info: EthNameStatus; readonly quote: EthRenewalQuote; readonly approval: ApproveRequirement }
	| { readonly kind: 'eth'; readonly status: 'refused'; readonly info: EthNameStatus; readonly error: AppError }

// The `.gwei` half: `NameNFT` prices the name itself, so a refusal carries the fee terms it was handed when it got that far and no balance figure of its own.
// The ready variant's terms are the panel's figure and the send's value at once: the plan is built from these, never from a fee read after they were printed.
export type GweiRenewalDecision =
	| { readonly kind: 'gwei'; readonly status: 'ready'; readonly info: GweiNameStatus; readonly terms: GweiRenewalTerms }
	| { readonly kind: 'gwei'; readonly status: 'refused'; readonly info: GweiNameStatus; readonly terms: GweiRenewalTerms | null; readonly error: AppError }

export type RenewalDecision = EthRenewalDecision | GweiRenewalDecision

// The panel's figures belong to the name the read loaded, and typing in the shared entry does not move that read: the entry holds the next name to read, not the name on screen.
// An entry holding anything but the loaded name — another spelling, a subname, a name the parser refuses — would therefore renew the loaded name under the entry's words, so the renewal is refused until that name has been read.
function renewalDraftHoldsOtherName(state: State): boolean {
	const subject = state.renewal.subject
	if (subject === null) return false
	return entryNamesOtherSubject(state, subject.name)
}

// The refusal that the name the entry no longer names earns, stated once for the price block whose total it stands in.
function renewalNameNotReadText(isSlotHeld: boolean): string {
	return `The name in the name box has not been read, so there is no renewal for it. ${readPressText(isSlotHeld)}`
}

// The period is the other half of the same draft: a years field holding a figure the years validator refused leaves `years` and `durationSeconds` at the last period it accepted, so a renewal against that stale period is refused here exactly as one against a stale name is.
const RENEWAL_PERIOD_NOT_RENEWABLE = 'The period in the field is not one this app renews for.'

function renewalDraftHoldsInvalidPeriod(renewal: RenewalState): boolean {
	return !renewalYearsFromDraft(renewal.yearsDraft).ok
}

// A plan's own refusals split in two: the balance one names an action the reader takes in their own wallet, and every other one is about an argument this page derives from the read — the label, the period, the token id, the quote — where the sentence the builder raises is written for whoever handed the argument over.
// The panel prints the first and answers the second in the reader's own terms, because the read is the only thing that can change such an argument and reading the name again is the control the panel carries.
function renewalPlanRefusedText(isSlotHeld: boolean): string {
	return `Nothing can be sent for that renewal from the figures on screen. ${readPressText(isSlotHeld, ' and try again')}`
}

// The slot state is the render's answer rather than the press's: the panel renders this refusal from its decision while another flow may hold the send slot, while the three aborts in `app/actions.ts` compose it for a settlement that has already freed it.
export function renewalPlanError(planError: TxBuildError, isSlotHeld: boolean): AppError {
	if (planError.field === 'balance') return { kind: 'input', field: planError.field, message: planError.message }
	return { kind: 'input', field: 'name', message: renewalPlanRefusedText(isSlotHeld) }
}

// The button's enabled state, the price block and the send path all read this one answer, so a click, a disabled control, and the total beside it can never disagree about whether a renewal can be sent.
// The name in the entry is part of that answer: the entry can be typed in without moving the read, so an entry naming another name is refused here, before the price is looked at, and the price block states the refusal beside the name it priced.
// The period in the field is part of it for the same reason: a figure the validator refused leaves the price and the plan on the last period it accepted, so that draft is refused here before the price is looked at too.
// The plan's steps are not carried: the send path plans from this same quote, so this answer decides whether a send is possible and the price it is possible at, not the calldata.
export function renewalDecision(state: State): RenewalDecision | null {
	const read = state.renewal.read
	if (read.status !== 'loaded') return null
	const answer = read.answer
	const isSlotHeld = isSendInFlight(state.tx)
	const holdsOtherName = renewalDraftHoldsOtherName(state)
	const nameError: AppError = { kind: 'input', field: 'name', message: renewalNameNotReadText(isSlotHeld) }
	const holdsInvalidPeriod = renewalDraftHoldsInvalidPeriod(state.renewal)
	const periodError: AppError = { kind: 'input', field: 'duration', message: RENEWAL_PERIOD_NOT_RENEWABLE }
	if (answer.kind === 'gwei') {
		if (holdsOtherName) return { kind: 'gwei', status: 'refused', info: answer.info, terms: null, error: nameError }
		if (holdsInvalidPeriod) return { kind: 'gwei', status: 'refused', info: answer.info, terms: null, error: periodError }
		const terms = gweiRenewalTerms(answer.info.feeWei, state.renewal.years)
		if (!terms.ok) return { kind: 'gwei', status: 'refused', info: answer.info, terms: null, error: { kind: 'input', field: terms.error.field, message: terms.error.message } }
		return gweiRenewalDecision(answer.info, terms.value, answer.balanceWei, isSlotHeld)
	}
	const info = answer.info
	if (holdsOtherName) return { kind: 'eth', status: 'refused', info, error: nameError }
	if (holdsInvalidPeriod) return { kind: 'eth', status: 'refused', info, error: periodError }
	const quote = info.quote
	if (quote === null) {
		return { kind: 'eth', status: 'refused', info, error: { kind: 'input', field: 'name', message: `${info.name} has no renewal price, so there is nothing to send. ${readPressText(isSlotHeld, ' and try again')}` } }
	}
	if (quote.durationSeconds !== state.renewal.durationSeconds) {
		return {
			kind: 'eth',
			status: 'refused',
			info,
			error: {
				kind: 'input',
				field: 'name',
				message: `${info.name} has no price for the period selected. ${readPressText(isSlotHeld, ' and try again')}`,
			},
		}
	}
	const plan = planEthRenewal({
		label: info.label,
		durationSeconds: state.renewal.durationSeconds,
		quoteUnits: quote.quoteUnits,
		balanceUnits: answer.usdc.balanceUnits,
	})
	if (!plan.ok) return { kind: 'eth', status: 'refused', info, error: renewalPlanError(plan.error, isSlotHeld) }
	return { kind: 'eth', status: 'ready', info, quote, approval: approveRequirement(quote.quoteUnits, answer.usdc.allowanceUnits) }
}

// The answer one step of the list is rendered from, and the one a press of its control is checked against: `done` is the step the read already satisfies, `waiting` is the renewal whose allowance the approval has still to grant, and `refused` is a step this app will not send.
// The approval is `done` exactly when the standing allowance equals the quote — the figure the read answered, not one a press left behind — so a reader who reloads the page after the first press finds the same two items with the first one's control disabled.
// Equality rather than coverage is the rule the press reads too, because a grant larger than the quote is approved down to it: `approveRequirement` in `tx/build.ts` plans the approval whenever the two figures differ.
// The renewal is `ready` only when the same read's allowance satisfies the quote and the renewal decision itself accepts the name and the period; a decision that refuses them leaves both controls disabled and keeps its own sentence in the price block.
// `refused` carries no sentence of its own, because the decision it comes from already holds the one the price block renders: a copy here would be a second rendering of a sentence `viewQuoteSummary` and `viewGweiQuoteSummary` have one home for, and no caller reads it.
export type RenewalStepDecision =
	| { readonly status: 'done' }
	| { readonly status: 'waiting' }
	| { readonly status: 'ready' }
	| { readonly status: 'refused' }

// The decision arrives rather than being worked out here, because the panel builds it once per render for the price block and the list: a function that planned it again per item would price the renewal once per step, and the answer would be a second copy of the one on screen.
// The two presses ask this same answer and take a press only from `ready`, so a control and the click that starts it cannot disagree about whether that step may send.
// A `null` decision is the read the page has not started, which a wallet move that outlived its flow leaves a panel holding: the panel renders its items for that state too, and the sentence above them says what is missing, so this arm refuses the step rather than leaving a control live.
export function renewalStepDecision(decision: RenewalDecision | null, step: RenewalStep): RenewalStepDecision {
	if (decision === null) return { status: 'refused' }
	if (decision.status === 'refused') return { status: 'refused' }
	if (decision.kind !== 'eth') return step === 'renew' ? { status: 'ready' } : { status: 'done' }
	if (step === 'renew') return decision.approval.isNeeded ? { status: 'waiting' } : { status: 'ready' }
	return decision.approval.isNeeded ? { status: 'ready' } : { status: 'done' }
}

// The `.gwei` renewal's refusal set — the name's state and the balance — and every sentence it refuses in live here.
// The terms arrive rather than being worked out from `info`, because the fee a renewal carries is the one the panel printed: the send path asks this same function with those terms and the state and balance it read for itself, so a rule and its sentence are written once for the button and for the abort before signing, and no read performed after the display can price the transaction.
export function gweiRenewalDecision(info: GweiNameStatus, terms: GweiRenewalTerms, balanceWei: bigint, isSlotHeld: boolean): GweiRenewalDecision {
	if (info.state.status === 'not-registered') {
		return { kind: 'gwei', status: 'refused', info, terms: null, error: { kind: 'input', field: 'name', message: `${info.name} is not registered, so there is nothing to renew.` } }
	}
	if (info.state.status === 'expired-past-grace') {
		return { kind: 'gwei', status: 'refused', info, terms: null, error: { kind: 'input', field: 'name', message: `${info.name} is past its grace period, so it cannot be renewed.` } }
	}
	const plan = planGweiRenewal({ tokenId: info.tokenId, terms, balanceWei })
	if (!plan.ok) return { kind: 'gwei', status: 'refused', info, terms, error: renewalPlanError(plan.error, isSlotHeld) }
	return { kind: 'gwei', status: 'ready', info, terms }
}

// The Reverse tab's flow is two writes in a fixed order, named once here: the name's Ethereum address record first, then the account's reverse record.
// No step is ever stored — what the reader has already done is what the last read answered, and a settlement starts a re-read — so this list is the whole of the order and no view or test can restate it.
export const PRIMARY_STEPS = ['address', 'reverse'] as const

export type PrimaryStep = (typeof PRIMARY_STEPS)[number]

// One answer per step, and the same answer drives the control and the click: `done` is what the read already satisfies and the view renders as a disabled control, `forward-needed` is the reverse record waiting for the first transaction to confirm, and `refused` is a step whose write this app will not send.
// A `.gwei` name another account holds is the one refusal whose sentence prints an account the reader copies into their wallet, and an address is formatted only at render time: the store carries the holder the read answered — `null` when that answer was the zero address — and the view words the sentence it stands in.
type GweiHolderRefusal = {
	readonly kind: 'not-owner'
	readonly name: string
	readonly holder: Address | null
}

export type PrimaryRefusal = AppError | GweiHolderRefusal

// `forward-needed` is a state rather than a refusal because nothing is wrong with the name: the step beside it is simply not offered yet, and the panel says which one comes first.
export type PrimaryStepDecision =
	| { readonly status: 'done'; readonly target: PrimaryTarget }
	| { readonly status: 'forward-needed'; readonly target: PrimaryTarget }
	| { readonly status: 'ready'; readonly target: PrimaryTarget }
	| { readonly status: 'refused'; readonly error: PrimaryRefusal }

// The reason the second step is not offered yet, in the words a click that finds the chain moved since the read refuses with: the two transactions are ordered, and the second one is only signable once the first one's record points at this account.
// It names the press that resolves the refusal by the item's numeral, because that numeral is the one thing telling the two `Point` buttons apart: a label would name the control the reader already pressed.
export const PRIMARY_FORWARD_NEEDED = `Set the ${ETH_ADDRESS_RECORD_PHRASE} first. Then press Point in the second step.`

// The read answers for the spelling the shared entry held when it started, so the target it carries is offered only while the entry still holds that name: a target that outlived an edit would be signed under a spelling the user has since replaced.
// The comparison is the page's one rule for this, and the name it compares carries the TLD, so a `.gwei` target and an `.eth` one can never be held by the same draft.
function entryHoldsTarget(state: State, target: PrimaryTarget): boolean {
	return entryNamesSubject(state, target.name)
}

// The clear is a transaction with a subject of its own — the `.gwei` primary name the account shows — so the tab offers it whatever the shared entry holds, and this one answer is what the view renders and what the click checks.
export function primaryClearOffered(state: State): boolean {
	const read = state.primary.read
	return read.status === 'loaded' && read.gwei.status === 'set'
}

// The clause the entry's own refusal adds while that clear is on screen: the set is the only control the entry governs, and the reader beside a live button must not take the refusal for the tab's.
const PRIMARY_CLEAR_NOT_WAITING = 'You can still clear the .gwei primary name, because that clears the name your account shows now.'

// The clause is left off while a flow holds the send slot, because that render freezes the clear as well: the sentence then ends on the wait `noTargetText` already states, and names no second control it cannot offer.
function primaryClearNotWaitingText(isSlotHeld: boolean): string {
	return isSlotHeld ? '' : ` ${PRIMARY_CLEAR_NOT_WAITING}`
}

// The refusals a name earns whatever step is asked about it, written once because both steps print one sentence above their own controls rather than the same sentence twice: a migrated `.eth` name and an inactive `.gwei` one cannot be written at all.
function nameRefusal(target: PrimaryTarget): AppError | null {
	if (target.system === 'eth' && target.isMigrated) return { kind: 'input', field: 'name', message: ensV2MigrationRefusalText(target.name) }
	if (target.system === 'gwei' && target.state.status !== 'active') return primaryInactiveError(target.name, target.state)
	return null
}

// The refusals a target earns before a step is looked at, written once because the disabled control and the send path that re-reads the target before it signs must state the same fact in the same words.
// The address step is refused when this account cannot write the name's records, because that step is a record write; the reverse step is not, because it writes the account's own reverse record, and the forward answer it waits on was written by whichever account holds the name.
// The permission is a fact about a step that would send, so it is asked only of one that would: a name that already resolves forward to this account has nothing left to send from the first step, and its records being unwritable leaves a satisfied step satisfied rather than turning it into a refusal.
function primaryStepRefusal(target: PrimaryTarget, step: PrimaryStep, isForwardSet: boolean): PrimaryRefusal | null {
	const refusal = nameRefusal(target)
	if (refusal !== null) return refusal
	if (step === 'address' && !isForwardSet) {
		const holder = gweiHolderRefusal(target)
		if (holder !== null) return holder
		if (target.system === 'eth' && target.permission.permission !== 'writable') return { kind: 'input', field: 'name', message: addressRecordRefusalText(target) }
	}
	return null
}

// `NameNFT` answers the token's holder, and that account is the remedy the reader takes to their wallet, so the refusal carries it as the read answered it, `null` included: one wording covers both, and a zero-address answer is the view's to state rather than a second sentence the store would have to word.
function gweiHolderRefusal(target: PrimaryTarget): PrimaryRefusal | null {
	if (target.system !== 'gwei') return null
	const permission = target.permission
	if (permission.permission !== 'no-permission' || permission.reason !== 'not-owner') return null
	return { kind: 'not-owner', name: target.name, holder: permission.owner }
}

// Whether the name resolves forward to the account, which is the one fact the order between the two steps turns on: the first step is satisfied exactly when it holds, and the second is offered exactly when it does.
function resolvesForwardTo(target: PrimaryTarget, account: Address): boolean {
	return target.forward !== null && sameAddress(target.forward, account)
}

// The three answers the order between the two steps can give, which are the decisions a satisfied step, a sendable step and a waiting step carry.
type StepOrder = Extract<PrimaryStepDecision['status'], 'done' | 'ready' | 'forward-needed'>

// A step's place in the order, written once for the control and for the click: `done` is a step the chain already satisfies, `ready` is a step to send, and `forward-needed` is the reverse record waiting for the address record to confirm.
function stepOrder(step: PrimaryStep, isForwardSet: boolean): StepOrder {
	if (step === 'address') return isForwardSet ? 'done' : 'ready'
	return isForwardSet ? 'ready' : 'forward-needed'
}

// A step as the chain answers it at the click, before anything is planned: the refusals above and the ordering fact between the two steps, asked of the answer the chain gives now rather than of the snapshot the panel read.
// `null` is a step to send and every other answer is the sentence the reader gets instead, so a resolver or a forward record that moved since the round is refused here rather than signed into a contract the name no longer points at.
export function freshStepRefusal(target: PrimaryTarget, step: PrimaryStep, account: Address): PrimaryRefusal | null {
	const isForwardSet = resolvesForwardTo(target, account)
	const refusal = primaryStepRefusal(target, step, isForwardSet)
	if (refusal !== null) return refusal
	const order = stepOrder(step, isForwardSet)
	if (order === 'done') return { kind: 'input', field: 'name', message: doneStepRefusalText(target, step) }
	if (order === 'forward-needed') return { kind: 'input', field: 'name', message: PRIMARY_FORWARD_NEEDED }
	return null
}

// A step the chain already satisfies is nothing to send, and which step it is decides the fact: the name's address record and the account's reverse record are different writes, so one sentence cannot state both.
// Exported because the suite reads the refusal by the sentence the store writes rather than by a copy of it.
export function doneStepRefusalText(target: PrimaryTarget, step: PrimaryStep): string {
	if (step === 'reverse') return `Your account's reverse record already names ${target.name}, so nothing was sent.`
	return target.system === 'eth' ? `The name's ${ETH_ADDRESS_RECORD_PHRASE} already points to your account, so nothing was sent.` : `${target.name} already resolves to your account, so nothing was sent.`
}

// The store the first step writes through is the one the write permission was asked about, so it is the store the read already built rather than a second one assembled from the target's fields: the resolver the same read answered for a `.eth` name, and `NameNFT` itself for a `.gwei` one, which is the pair the Records tab writes those rows through.
// A `.eth` name with no resolver has no record to write and no store to write it through, so the permission's own `no-resolver` answer is what this refuses with rather than a store aimed at the zero address.
export function addressStepStore(target: PrimaryTarget): Result<RecordStore, AppError> {
	if (target.system === 'gwei') return { ok: true, value: target.permission.store }
	if (target.permission.permission === 'no-resolver') return { ok: false, error: { kind: 'input', field: 'name', message: addressRecordRefusalText(target) } }
	return { ok: true, value: target.permission.store }
}

// The `.eth` target is its own type here because these two sentences are the whole of what a `.eth` record refusal says: a `.gwei` name is refused through `gweiHolderRefusal` and the name's own state instead.
type EthPrimaryTarget = Extract<PrimaryTarget, { readonly system: 'eth' }>

// One sentence for the one fact every no-resolver refusal ends on: the record editor's two banners and the Reverse tab's address-record refusal all stop there, so it is exported from here rather than written in each module that renders it.
export const RESOLVER_SETTING_NOT_OFFERED = 'This app does not set a resolver.'

// Each sentence states the refusal and the fact it turns on, and the no-resolver one ends on `RESOLVER_SETTING_NOT_OFFERED`, because that is the fact the reader is left with: this page cannot create a resolver and cannot make one authorise an account.
// The record this step writes is named in full wherever the sentence introduces it or acts on it, so the refusal and the control it stands beside say the same thing.
// Which of the two sentences applies is the permission's own answer: `no-resolver` is the state the read that asked for the permission reported, so the reason and the store the step writes through come from one answer rather than from a second look at the target.
function addressRecordRefusalText(target: EthPrimaryTarget): string {
	return target.permission.permission === 'no-resolver'
		? `${target.name} has no resolver, so it has nowhere to keep its ${ETH_ADDRESS_RECORD_PHRASE}. ${RESOLVER_SETTING_NOT_OFFERED}`
		: `Your account cannot set the ${ETH_ADDRESS_RECORD_PHRASE} for ${target.name}, because the name's resolver does not authorise your account.`
}

// The one answer per step, asked by the view for each control and by the send starters before anything is planned.
// The account is a parameter rather than a field of the state: every panel renders the wallet gate in place of its controls, so this is only ever asked for a connected account and there is no sentence here for one that is missing.
// The forward answer is the only gate between the two steps, and it comes from the chain: a step the last read already satisfies reports `done` and the view renders its control disabled.
export function primaryStepDecision(state: State, step: PrimaryStep, account: Address): PrimaryStepDecision {
	const read = state.primary.read
	if (read.status !== 'loaded') return { status: 'refused', error: unreadTargetError(state, read) }
	const target = read.target
	if (target === null || !entryHoldsTarget(state, target)) return { status: 'refused', error: unreadTargetError(state, read) }
	const isForwardSet = resolvesForwardTo(target, account)
	const refusal = primaryStepRefusal(target, step, isForwardSet)
	if (refusal !== null) return { status: 'refused', error: refusal }
	const order = stepOrder(step, isForwardSet)
	if (order === 'done') return { status: 'done', target }
	if (order === 'forward-needed') return { status: 'forward-needed', target }
	if (step === 'address') return { status: 'ready', target }
	const shown = target.system === 'eth' ? read.eth : read.gwei
	return shown.status === 'set' && shown.name === target.name ? { status: 'done', target } : { status: 'ready', target }
}

// The one name a value line can state for a system whose reverse record does not hold it: a name in the box, of that system, that the chain already resolves to the account.
// It comes from the box rather than from the read because a reverse record holding no name of this app's supplies none, and it is this read's target only while the entry still holds the spelling that read answered.
export function primaryCandidateName(state: State, system: PrimaryNameSystem, account: Address): string | null {
	const read = state.primary.read
	if (read.status !== 'loaded' || read.target === null) return null
	const target = read.target
	if (target.system !== system || !entryHoldsTarget(state, target)) return null
	return resolvesForwardTo(target, account) ? target.name : null
}

// The empty box is the Reverse tab's own answer to the read: it has no name to set, so it asks for one instead of reporting a read that has not happened.
const PRIMARY_ENTRY_EMPTY = 'Type the name you want your account to show as its primary name.'

// The other refusal about the entry points at it, because the name it refuses is the one the box holds: a read that answered a target re-reads that same target, so only the shared submit moves the tab's target to another name, while a read holding no target falls back to the name in the entry.
// The three read refusals are exported because the suite reads the panel by the words the store writes rather than by a copy of them.
export function primaryEntryNotReadText(isSlotHeld: boolean): string {
	return `The name in the name box has not been read. ${readPressText(isSlotHeld)}`
}

// The sentence for a read that answered no name to set, decided once for the refusal and for the notice in the list's place: the box holds a name that read did not answer for, or holds none at all.
export function noTargetText(draft: string, isSlotHeld: boolean): string {
	return isEntryEmpty(draft) ? PRIMARY_ENTRY_EMPTY : primaryEntryNotReadText(isSlotHeld)
}

// The Renew tab's own ask for an emptied box: the name this tab reads is the name to renew, while the Reverse tab's sentence asks for the account's primary name, so each panel states its own gap in its own subject's words.
const RENEWAL_ENTRY_EMPTY = 'Type the name you want to renew.'

// The Renew region's sentence for a box it cannot read: an empty box asks for a name, and a box holding one asks for that name to be read, which is the renewal's own refusal wording because the one control that starts the round is the control its refusals name.
export function renewalEntryNotReadText(draft: string, isSlotHeld: boolean): string {
	return isEntryEmpty(draft) ? RENEWAL_ENTRY_EMPTY : renewalNameNotReadText(isSlotHeld)
}

// A read still running and one that failed are facts about this tab's own read, and neither is answered by typing the name again: the failed read names the control that retries it, so it is not reported as an unread name.
export const PRIMARY_READ_IN_PROGRESS = 'This tab is still reading the name.'
export function primaryReadFailedText(isSlotHeld: boolean): string {
	return `The last read of the name failed. ${readPressText(isSlotHeld, ' to read it again')}`
}

// The refusal the two steps share, stated once above their controls because it is about the name or about this tab's read and not about one transaction: the read is what stands in the way until it has answered a target the entry still holds, and the name's own refusal is what stands in the way after that.
// It is one function rather than a comparison of two rendered sentences, so the two steps print one sentence exactly when one rule refused them both, and it says which of the two rules answered because the role the sentence renders with follows that fact: a name's refusal is what a chain read answered, while a read that has not answered and an entry the read no longer names are the reader's own.
export type SharedStepRefusal = {
	readonly error: AppError
	readonly isNameRefusal: boolean
}

export function sharedStepRefusal(state: State): SharedStepRefusal | null {
	const read = state.primary.read
	if (read.status !== 'loaded' || read.target === null || !entryHoldsTarget(state, read.target)) return { error: unreadTargetError(state, read), isNameRefusal: false }
	const refusal = nameRefusal(read.target)
	return refusal === null ? null : { error: refusal, isNameRefusal: true }
}

// The refusal about the read rather than about the name, one sentence per state of that read: idle and failed reads each name what happened, and a read that answered carries the entry's own refusal.
// The clear is offered whatever that read answered, so the clause about it is added only where the entry's name is what stands in the way — a read that answered a target the box no longer holds, or no target at all — and only in a render that leaves that control pressable.
function unreadTargetError(state: State, read: PrimaryRead): AppError {
	const isSlotHeld = isSendInFlight(state.tx)
	switch (read.status) {
		case 'idle':
			return { kind: 'input', field: 'name', message: primaryEntryNotReadText(isSlotHeld) }
		case 'loading':
			return { kind: 'input', field: 'name', message: PRIMARY_READ_IN_PROGRESS }
		case 'failed':
			return { kind: 'input', field: 'name', message: primaryReadFailedText(isSlotHeld) }
		case 'loaded':
			return { kind: 'input', field: 'name', message: `${noTargetText(state.nameEntry.draft, isSlotHeld)}${primaryClearOffered(state) ? primaryClearNotWaitingText(isSlotHeld) : ''}` }
	}
}

// `NameNFT` has no registration this app offers, so a released or never-registered name has no route back to active here: the sentence states that fact rather than pointing at a control the page does not carry.
export const GWEI_REGISTRATION_NOT_OFFERED = 'This app does not register .gwei names, so the name cannot be registered here.'

// The `.gwei` setters revert `Expired()` for a name that is not active, grace included, so the refusal names the state the read found and the one action that clears it: renewal for a name inside its grace period, and nothing for the two states this app cannot register.
// Exported because the suite reads the refusal by the sentence the store writes rather than by a copy of it.
export function inactiveGweiPrimaryText(name: string, state: InactiveNameState): string {
	switch (state.status) {
		case 'in-grace':
			return `${name} is inside its grace period, so you cannot set it as a primary name here. You can set it once it is active. Renew it in the Renew tab.`
		case 'expired-past-grace':
			return `${name} is past its grace period, so it is not active and cannot have a primary name. ${GWEI_REGISTRATION_NOT_OFFERED}`
		case 'not-registered':
			return `${name} is not registered, so it cannot have a primary name. ${GWEI_REGISTRATION_NOT_OFFERED}`
	}
}

function primaryInactiveError(name: string, state: InactiveNameState): AppError {
	return { kind: 'input', field: 'name', message: inactiveGweiPrimaryText(name, state) }
}

// The tab strip is the page's navigation, and each tab owns one flow: Renew prices a renewal, Reverse sets the account's primary name, and Records edits a name's records.
// The strip's order is the store's, because the keyboard action that moves selection walks it and no view is allowed to disagree about which tab follows which.
// The list is also what the union is derived from, so a tab is named here first and `SPECS` in `ui/tabs.ts` — typed `Record<TabName, TabSpec>` — fails to compile until it holds that tab's spec, and the strip's set of tabs and its order cannot drift apart.
export const TAB_ORDER = ['renew', 'reverse', 'records'] as const

export type TabName = (typeof TAB_ORDER)[number]

// One name entry above the tabs, because one name is what all three flows read: the draft is the raw text in the box and stays there after a submit, and the error is the page's only name-level refusal.
// A refusal that belongs to one tab — a subname renewal cannot take, a name a tab's read refused — stays in that tab's slice, so this field never carries one.
export type NameEntryState = {
	readonly draft: string
	readonly error: AppError | null
	// The name the connect-time lookup last wrote into the box, so a later answer may replace what this feature filled and never what the reader typed.
	readonly filled: string | null
	// The name this page's last submit was made for, which is what puts the tab area on the page: `showsTabArea` below reads it, and a wallet move clears it with the draft.
	// It answers whether the reader has asked this page for a read, and that answer gates the area. Which name a panel shows is that panel's own read's, whose own target carries it; the one sentence that names a subject from this marker is `stepSubjectName` in `ui/primary-name.ts`, which words a step sentence before any read target exists to name one from.
	readonly submitted: string | null
}

export type State = {
	// The provider is injected once by the composition root and carried in state so actions stay pure and an effect receives it as an explicit payload.
	// Views never read the provider.
	readonly provider: InjectedProvider | null
	readonly wallet: WalletState
	readonly activeTab: TabName
	readonly nameEntry: NameEntryState
	readonly renewal: RenewalState
	readonly primary: PrimaryState
	readonly connectedName: ConnectedNameState
	readonly records: RecordsState
	readonly tx: TxState
	readonly lastSettled: RetainedSend | null
}

type InitialStateOptions = {
	readonly injected: InjectedProviderState
}

export function createInitialState(options: InitialStateOptions): State {
	const provider = options.injected.status === 'available' ? options.injected.provider : null
	const wallet: WalletState = options.injected.status === 'available' ? { status: 'disconnected', epoch: 0 } : { status: 'no-provider', epoch: 0, reason: options.injected.status }
	return {
		provider,
		wallet,
		activeTab: 'renew',
		nameEntry: { draft: '', error: null, filled: null, submitted: null },
		renewal: {
			epoch: 0,
			subject: null,
			yearsDraft: '1',
			years: 1,
			durationSeconds: SECONDS_PER_RENEWAL_YEAR,
			draftError: null,
			read: { status: 'idle' },
			lastChange: null,
		},
		primary: {
			epoch: 0,
			error: null,
			lastChange: null,
			running: null,
			read: { status: 'idle' },
		},
		connectedName: { epoch: 0, read: { status: 'idle' } },
		records: {
			epoch: 0,
			name: null,
			draftError: null,
			notice: null,
			saveOrder: [],
			drafts: {},
			customFields: [],
			customTextKeyDraft: '',
			customCoinTypeDraft: '',
			read: { status: 'idle' },
		},
		tx: { status: 'idle', epoch: 0, flow: 'eth' },
		lastSettled: null,
	}
}

// What a submit of the box answers, and the one rule both askers read about the name: the sentence a submit would raise and where that sentence belongs, or the name it reads and the system that name belongs to.
// The send slot is not part of that rule: `nameSubmitted` and the connect fill each ask it before they write, because the fill's argument already carries the filled box, so a refusal raised inside the submit would leave the box holding a name no submit accepted.
// The Renew tab is the one place a submit is refused inside a tab rather than beside the box, because renewal takes a second-level name in either system while the other two tabs read any name this page supports; every other refusal is about the box itself.
// It carries the name even when the Renew tab refuses it, because the other two tabs still read it.
type EntrySubmit =
	| { readonly status: 'refused'; readonly place: 'entry'; readonly error: AppError }
	| { readonly status: 'refused'; readonly place: 'renewal'; readonly name: string; readonly system: Tld; readonly error: AppError }
	| { readonly status: 'reads'; readonly name: string; readonly system: Tld }

// One answer to "would the shared entry read this name without raising a sentence", asked by the submit that answers the box and by the connect-time fill that must not write a name no submit would read: a refusal added to the submit is added here, so the fill cannot write a name whose submit would announce a refusal the reader did not ask for.
export function entrySubmit(draft: string): EntrySubmit {
	const entry = entryName(draft)
	switch (entry.status) {
		case 'empty':
			return { status: 'refused', place: 'entry', error: { kind: 'input', field: 'name', message: 'Type the .gwei or .eth name you want to read.' } }
		case 'unreadable':
			return { status: 'refused', place: 'entry', error: entry.error }
		case 'unsupported':
			return { status: 'refused', place: 'entry', error: foreignSharedNameError(entry.name) }
		case 'named': {
			const refusal = renewalSubjectRefusal(entry.parsed)
			if (refusal === null) return { status: 'reads', name: entry.name, system: entry.system }
			return { status: 'refused', place: 'renewal', name: entry.name, system: entry.system, error: refusal }
		}
	}
}

// One entry feeds three tabs, so a name in neither system is refused beside the box rather than inside whichever tab was about to read it, and the sentence names both systems in the order the page states them.
function foreignSharedNameError(name: string): AppError {
	return { kind: 'input', field: 'name', message: `This page reads .gwei and .eth names, so ${name} cannot be read here.` }
}

// A subname is not renewal's business in either system: `renew` takes a label, and the `.gwei` token is minted for second-level names.
function renewalSubjectRefusal(parsed: ParsedName): AppError | null {
	if (parsed.labels.length === 2) return null
	return { kind: 'input', field: 'name', message: `${parsed.name} is a subname, and renewal works on a second-level name such as alice.gwei or alice.eth.` }
}

// The one rule about the box's connect-time fill, so no path can decide it differently: an empty box is filled, and a box this feature filled is filled again with the name that answered.
// This test is byte identity against the field this feature wrote, deliberately not the page's normalised comparison in `entryAgainstSubject`: the no-clobber rule rests on telling our own write from the reader's text character for character, so a box holding another spelling of the answered name (`ALICE.ETH` for `alice.eth`) is the reader's text here and takes the no-write path, while the same box is that name to `entryNamesSubject` and takes the submit path, and both answers hold at once.
// It answers `null` when the connect writes nothing: a box holding the reader's own text, a box already holding this name (that no-op would move nothing), and an empty box that still records a fill, which no transition the UI can start produces — every connect starter clears the box first — and which is refused as the guard for a second starter that ever leaves one.
// The answer is a value rather than the entry it was handed, so no caller can mistake a fresh object for a write.
export function filledNameEntry(entry: NameEntryState, name: string): NameEntryState | null {
	if (entry.draft === name) return null
	const holdsReaderText = entry.draft === '' ? entry.filled !== null : entry.draft !== entry.filled
	if (holdsReaderText) return null
	return { draft: name, error: null, filled: name, submitted: entry.submitted }
}

// Whether no tab has read anything, which is what the connect answer asks before it submits a box that already holds the resolved name: the reader who typed that name before connecting has had no tab read, so the submit starts the shared read and the panels state the name the bar states.
// A tab that is loading, has answered or has failed holds a fact about the name the reader is working on, so a connect moves none of the three.
// The table is typed against `TabName`, as `SPECS` in `ui/tabs.ts` is, so a tab added to `TAB_ORDER` fails to compile here rather than escaping the gate.
const TAB_READS: Record<TabName, (state: State) => RenewalRead | RecordsRead | PrimaryRead> = {
	renew: (state) => state.renewal.read,
	reverse: (state) => state.primary.read,
	records: (state) => state.records.read,
}

export function isEveryTabUnread(state: State): boolean {
	return TAB_ORDER.every((tab) => TAB_READS[tab](state).status === 'idle')
}

// Whether the page shows the tab area at all, which is the strip, the one panel and the two notices: the trigger is a name submitted from the entry above it — the `Read` button, Enter in the field, or the connect-time fill, all of which land in `nameSubmitted` and write `nameEntry.submitted` — so the area appears with the panels' own skeletons the moment a read is asked for, and a wallet move hides it again with the draft it empties.
// A live flow keeps the area on the page with no name submitted, because a settlement that may still be mined is stated in the strip's notice and the retained-send line, and a wallet move mid-flow clears the marker while that flow holds the slot.
// That second disjunct is sticky by design: `tx` returns to `idle` only in `recordsWriteAborted` and `primaryWriteAborted`, so a settlement keeps the area on the page for the rest of the session, and keeps it across a later wallet move that cleared the marker and every read — which is what leaves the retained outcome readable there.
export function showsTabArea(state: State): boolean {
	return state.nameEntry.submitted !== null || state.tx.status !== 'idle'
}

// The one definition of a wallet the three panels can read with, and the question every panel's gate and every reader of the account asks: a view or an action reads this rather than spelling the comparison, and `walletGateText` in `ui/wallet-bar.ts` states the sentence for exactly the wallets this refuses, so a gate sentence and the body it stands in for cannot disagree about the state.
// A wallet that cannot read has no fields, no rows and no step controls on the page, and a wallet move can take a panel's body away while the area stays, which is the other way a focused control leaves the page.
// It lives in this module rather than beside that selector because a tier-6 module cannot import a tier-7 one (docs/STYLE.md, section 3), and the view imports it the other way.
export function isWalletReadable(wallet: WalletState): wallet is Extract<WalletState, { readonly status: 'connected' }> {
	return wallet.status === 'connected'
}

// The name the bar states for a connected account, and nothing else: every status but an answered name renders the whole address, so an unfinished or failed lookup never blanks the line.
export function shownConnectedName(connectedName: ConnectedNameState): string | null {
	return connectedName.read.status === 'answered' ? connectedName.read.name : null
}

// The draft error goes with the read: it is a message about the wallet that left — a balance, a period, a name read for it — and re-rendering it beside the new account's empty panel would report a refusal nobody made.
// The press record goes with the settled slice for the same reason, and stays while a renewal flow still holds the send slot: `viewRenewal` captions that slice with this field while the retained send names its own subject from `tx.sentSteps` (`retainedSubject` above), so the two derivations of one press are this field and that record, and a flow the move superseded is the reader's to see before it settles.
export function clearedRenewalRead(renewal: RenewalState, tx: TxState): RenewalState {
	const keptPress = renewalFlowHoldsSlot(tx) ? renewal.lastChange : null
	if (renewal.read.status === 'idle' && renewal.draftError === null && keptPress === renewal.lastChange) return renewal
	return { ...renewal, epoch: renewal.epoch + 1, draftError: null, lastChange: keptPress, read: { status: 'idle' } }
}

// Everything the record form holds belongs to one subject, so one function forgets all of it: the values the reader typed, the fields they added, the two half-typed adders — a custom key or coin type the next subject was never given — and the queue's order, whose remainder would otherwise name the previous subject's records.
// Every path that moves the subject asks this one function, so a field added to the form later cannot be forgotten by one path and left behind by the other.
// It answers the slice it was handed when there is nothing to forget, which is what lets the caller tell that nothing moved.
export function clearedRecordsForm(records: RecordsState): RecordsState {
	if (recordsFormIsClean(records)) return records
	return { ...records, draftError: null, notice: null, saveOrder: [], drafts: {}, customFields: [], customTextKeyDraft: '', customCoinTypeDraft: '' }
}

// The check the clearing above asks before it builds a slice, written one field at a time so a field added to the form without a line here is a field the form would carry into the next subject.
function recordsFormIsClean(records: RecordsState): boolean {
	if (Object.keys(records.drafts).length > 0) return false
	if (records.customFields.length > 0) return false
	if (records.customTextKeyDraft !== '') return false
	if (records.customCoinTypeDraft !== '') return false
	if (records.saveOrder.length > 0) return false
	return records.draftError === null && records.notice === null
}

// The read goes with the form, because it was answered for the wallet that left: the slice is cleared by the one function above, and this adds the epoch and the read the caller's own move drops.
export function clearedRecordsRead(records: RecordsState): RecordsState {
	const cleared = clearedRecordsForm(records)
	if (records.read.status === 'idle' && cleared === records) return records
	return { ...cleared, epoch: records.epoch + 1, read: { status: 'idle' } }
}

// The read names the account that answered it, so a wallet change drops it: the previous account's primary name is not this account's, and the name the panel would write was the previous account's choice.
// The write in flight goes with it: the account that started it has left, so no control may still say it is running.
export function clearedPrimaryRead(primary: PrimaryState): PrimaryState {
	if (primary.read.status === 'idle' && primary.error === null && primary.running === null) return primary
	return { ...primary, epoch: primary.epoch + 1, error: null, running: null, read: { status: 'idle' } }
}

// The name belongs to the account that answered it, so a wallet move drops it and moves the epoch, which is what makes an answer still in flight for the account that left stale rather than installed.
// It answers the slice it was handed when the read is idle, because an idle slice means no lookup is in flight: there is no answer an epoch bump could stale, so a move that clears nothing leaves the epoch where it is.
export function clearedConnectedName(connectedName: ConnectedNameState): ConnectedNameState {
	if (connectedName.read.status === 'idle') return connectedName
	return { ...connectedName, epoch: connectedName.epoch + 1, read: { status: 'idle' } }
}

export function walletForAccounts(epoch: number, accounts: readonly Address[], chainId: bigint): WalletState {
	const account = accounts[0]
	if (account === undefined) return { status: 'disconnected', epoch }
	if (chainId !== CHAIN_ID) return { status: 'wrong-network', epoch, account, chainId }
	return { status: 'connected', epoch, account, chainId }
}

export function txStateFor(tx: TxState, flow: TxFlow): TxState {
	if (tx.status !== 'idle' && tx.flow === flow) return tx
	return { status: 'idle', epoch: tx.epoch, flow }
}

// The closure is only sound because of what hyperapp 2.0.22's `dispatch` does in the vendored `vendor/hyperapp/index.js`, which is why it is stated here rather than left implicit.
// The wrapper at the end of `app()` evaluates `action(state, props)` inside the dispatch call, and `update` assigns that `state` variable before it enqueues the render, so `observe` has run by the time `dispatch` returns.
// The wrapper's own return value is `update`'s, which is `undefined`, so no shape of dispatch in that pinned version hands an action's result back and the closure is the store's only way to ask.
// A renderer that deferred actions to a render pass, or one that batched `update`, would break the money rule silently: the executor's epoch check would then compare against an epoch nobody had written yet.
type TxEpochProbe = {
	readonly observe: (state: State) => State
	readonly isCurrent: (epoch: number) => boolean
}

export function createTxEpochProbe(): TxEpochProbe {
	let observed = 0
	return {
		observe: (state) => {
			observed = state.tx.epoch
			return state
		},
		isCurrent: (epoch) => epoch === observed,
	}
}
