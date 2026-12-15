import type { Dispatch, Dispatchable, Effect, Effecter } from 'hyperapp'
import type { Address, Hex } from '../ens/addresses.js'
import { sameAddress } from '../ens/addresses.js'
import type { ChainClient } from '../chain/chain-client.js'
import { accountsFromPayload, chainIdFromPayload, requestAccounts, requestChainId } from '../wallet/eip1193.js'
import type { InjectedProvider } from '../wallet/eip1193.js'
import { toAppError } from '../errors.js'
import type { AppError } from '../errors.js'
import { namehash, parseName, TLD_GWEI } from '../ens/names.js'
import type { Tld } from '../ens/names.js'
import { connectedPrimaryName, ensV2MigrationRefusal, readEthBalance, readEthPrimaryName, readEthStatus, readGweiPrimaryName, readGweiStatus, readInheritedResolver, readNodeOwnership, readPrimaryTarget, readRecords, readResolver, readRound, readUsdc, readWritePermission } from '../ens/reads.js'
import type { GweiNameStatus, InheritedResolver, PrimaryName, PrimaryNameSystem, PrimaryTarget, PrimaryTargetRequest, UsdcSnapshot } from '../ens/reads.js'
import { parseCoinType } from '../ens/coins.js'
import { ethRecordStore, gweiRecordStore, recordStoreIdentity } from '../ens/record-store.js'
import type { RecordStore } from '../ens/record-store.js'
import { canonicalRecordValue, diffRecords, DUPLICATE_RECORD_ROW_TEXT, recordFieldKey, recordFieldPhrase, parseRecordFieldKey } from '../ens/records.js'
import type { RecordChange, RecordEntry, RecordField } from '../ens/records.js'
import type { Result } from '../result.js'
import { ethRenewalStepRoles, planEthApproval, planEthPrimaryName, planEthRenewal, planGweiPrimaryName, planGweiRenewal, planPrimaryAddress, planRecordsWrite, renewalDurationSeconds, renewalYearsFromDraft } from '../tx/build.js'
import type { GweiRenewalTerms, TxStep, TxStepRole } from '../tx/build.js'
import { createTxExecutor } from '../wallet/executor.js'
import type { TxExecutorPorts, TxOutcome } from '../wallet/executor.js'
import type { ProviderPortsInput } from '../wallet/provider-ports.js'
import { addressStepStore, awaitingOf, clearedConnectedName, clearedPrimaryRead, clearedRecordsForm, clearedRecordsRead, clearedRenewalRead, createTxEpochProbe, entryNamesSubject, entrySubmit, filledNameEntry, flowStarted, freshStepRefusal, gweiRenewalDecision, isEveryTabUnread, isSendInFlight, isWalletReadable, primaryClearOffered, primaryStepDecision, recordEntriesWithDrafts, recordsDraftBlocksSave, RECORDS_REREAD_LABEL, renewalDecision, renewalPlanError, renewalStepDecision, showsTabArea, submittedStepsOf, TAB_ORDER, walletForAccounts } from './state.js'
import type { ConnectedNameRead, LoadedRecordsRead, PrimaryRead, PrimaryRefusal, RenewalAnswer, RenewalRead, RenewalState, SentSteps, State, TabName, TxFlow, TxState, TxSupersedeCause, WalletState } from './state.js'

export type ActionDeps = {
	readonly createChainClient: (provider: InjectedProvider) => ChainClient
	readonly createPorts: (input: ProviderPortsInput) => TxExecutorPorts
	// The one DOM effect a keyboard press asks for: it names the tab it selected, and the composition root puts focus on that tab's button, because the store holds no element id and no `document`.
	readonly focusTab: (tab: TabName) => void
	// The same seam for the one thing that takes focus away, and its whole contract: if nothing holds focus once the tab area or the panel body inside it is gone, put focus on the name box.
	// The area leaves the page on a wallet move, and the body leaves it when the wallet can no longer read, because every panel replaces its whole body with one gate sentence there; either way the control the reader was on is removed and the browser answers by putting focus on the page body.
	// The port cannot tell a keyboard reader from a mouse one, and does not try to: the composition root asks the document whether it still holds a focus of its own, which is the fact that decides whether anything was lost.
	readonly focusNameEntry: () => void
}

// What a read start answers, and what a chain of them answers: the state alone when it began no round, or the state with the effect of every round it started — one for a single starter, several for the submit that fills all three tabs.
// The shape is spelled out rather than left as `Dispatchable` because the shared submit chains three starts and keeps every round's effect, which is what lets one submit fill all three tabs.
type ReadStart = State | [State, ...Effect<State>[]]

type ReadStarter = (state: State) => ReadStart

type ConnectProps = {
	readonly epoch: number
	readonly provider: InjectedProvider
}

type WalletLoadedPayload = {
	readonly epoch: number
	readonly accounts: readonly Address[]
	readonly chainId: bigint
}

type WalletFailedPayload = {
	readonly epoch: number
	readonly error: AppError
}

// Which tab the reader picked, as a value rather than an event: the tab's own button carries the name it selects.
type TabSelectedPayload = {
	readonly tab: TabName
}

// The read the renewal form starts: one name, the period its years field holds, and the system the name's own TLD put it in.
// The years and the duration both travel because `NameNFT` takes a count of 365-day calls while the `.eth` renewal contract takes a duration in seconds.
type RenewalReadProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly name: string
	readonly tld: Tld
	readonly years: number
	readonly durationSeconds: bigint
}

type RenewalReadLoadedPayload = {
	readonly epoch: number
	readonly blockNumber: bigint
	readonly answer: RenewalAnswer
}

type RenewalReadFailedPayload = {
	readonly epoch: number
	readonly error: AppError
}

// The allowance can move between the read the panel listed and the press of its control, and an allowance that already covers the quote is an approval with nothing left to grant: the runner then sends nothing and says so, and the snapshot it installs is what enables the renewal.
const ALREADY_APPROVED_TEXT = 'The USDC allowance already covers this renewal, so there is nothing to approve. Press Renew in the second step.'

// The round a renewal runner reads its figures at: the client a later executor sends through, the client pinned to the round's block, and the block every figure was read at.
type RenewalRound = {
	readonly client: ChainClient
	readonly pinned: ChainClient
	readonly blockNumber: bigint
}

// The approval's own press carries the price on screen and nothing else: it plans one `approve` for that figure, so the wallet is asked for an amount the user confirmed rather than one this path worked out.
type EthApprovalProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly quotedUnits: bigint
	readonly readEpoch: number
}

// The label and the price travel from the decision the panel rendered, so the plan this path builds renews the name and period the user was shown.
type EthRenewalProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly label: string
	readonly durationSeconds: bigint
	readonly quotedUnits: bigint
	readonly readEpoch: number
}

// The one flow tag a renewal report carries: both systems send through the same pair of settlements, and the tag selects the slice and the flow the report is settled into.
type RenewalFlow = Extract<TxFlow, 'eth' | 'gwei'>

// The role of the step a `send-unreported` failure interrupted rides beside the outcome, because nothing recorded that step: the runner reads it from the plan it sent, and a settlement with no plan in hand reports `null`.
type RenewalSettledPayload = {
	readonly epoch: number
	readonly flow: RenewalFlow
	readonly outcome: TxOutcome
	readonly unreportedStep: TxStepRole | null
}

// The figures a send path read for itself, carried with the block they were read at, so no abort can install them without the block they belong to.
// A `.eth` abort reads the wallet's USDC snapshot and never the price, so it carries the snapshot alone and leaves the quoted price on screen as it was.
type RenewalFreshAnswer =
	| { readonly kind: 'eth'; readonly blockNumber: bigint; readonly usdc: UsdcSnapshot }
	| { readonly kind: 'gwei'; readonly blockNumber: bigint; readonly info: GweiNameStatus; readonly balanceWei: bigint }

// A read that another flow started since the displayed figures were read is not the aborted flow's to overwrite, so the payload carries the epoch those figures were read for.
// The figures the abort read for itself ride on it, so a refusal that rests on the balance puts the balance the chain answered beside its own sentence instead of leaving a figure above it that contradicts it.
type RenewalAbortedPayload = {
	readonly epoch: number
	readonly flow: RenewalFlow
	readonly readEpoch: number
	readonly error: AppError
	readonly freshAnswer: RenewalFreshAnswer | null
}

type GweiRenewalProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly name: string
	readonly tokenId: bigint
	readonly terms: GweiRenewalTerms
	readonly readEpoch: number
}

type RecordsReadProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly name: string
	readonly tld: Tld
	readonly customFields: readonly RecordField[]
}

// A loaded record read settles with the read's own loaded shape plus the epoch it was started for, so a field added to the record read is added in one place.
type RecordsReadLoadedPayload = LoadedRecordsRead & { readonly epoch: number }

type RecordsReadFailedPayload = {
	readonly epoch: number
	readonly error: AppError
}

type RecordsWriteProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly store: RecordStore
	readonly steps: readonly TxStep[]
}

// The epoch alone is enough: the queue this advances is the one the flow started with, and a payload that named a record could name one the store has already moved past.
type RecordsRecordSavedPayload = {
	readonly epoch: number
}

type RecordsFlowAbortedPayload = {
	readonly epoch: number
	readonly error: AppError
}

type RecordsWriteSettledPayload = {
	readonly epoch: number
	readonly outcome: TxOutcome
}

// The epoch the flow was started with: the signature request outlives the store call that made it, so the report that carries it is a settlement like any other and is dropped when the store has moved on.
type TxSignatureUnansweredPayload = {
	readonly epoch: number
}

// The steps arrive in the report itself, in send order, and the report says which flow it belongs to and what that flow submitted, so the store records the step instead of inferring one from a plan it no longer holds.
type TxStepSentPayload = {
	readonly epoch: number
	readonly steps: SentSteps
}

// The account's two primary names answered at one block, with the client that read them: the Reverse tab goes on to read its target through that client, and the bar's lookup stops at the precedence.
// Exported with the round below, because that function's answer is what a unit case holds.
export type AccountNamesRound = {
	readonly client: ChainClient
	readonly blockNumber: bigint
	readonly gwei: PrimaryName
	readonly eth: PrimaryName
}

// The round both readers of the account's names open with, and the one place its shape is written: one client, one measured block, then the `.gwei` read and the `.eth` one through that block's client, issued together.
// It is exported rather than held in the action closure because the concurrency is the fact the unit suite pins: a reader changing these two awaits back into a chain would leave a suite that rebuilt the pair by hand green, so the suite calls this function and watches the calls interleave.
// The block is measured before the fan-out and both reads ask only the round's client for it — `pinnedTo` answers `readLatestBlock` with the block it pinned — so both systems answer at one block however their calls interleave.
// Each read settles with a result rather than rejecting and both are awaited, so neither branch is abandoned when the other fails; the failure reported is the first of the fixed `.gwei`-then-`.eth` order, because half a precedence says nothing about which name the account shows.
// The fan-out puts one request per system in flight, and the `.gwei` read's token name and holder are issued together once its reverse answer names a token, so three is the most one round ever has outstanding.
export async function readAccountNamesRound(client: ChainClient, wallet: Address): Promise<Result<AccountNamesRound, AppError>> {
	const round = await readRound(client)
	if (!round.ok) return round
	const [gwei, eth] = await Promise.all([
		readGweiPrimaryName(wallet, round.value.client),
		readEthPrimaryName(wallet, round.value.client),
	])
	if (!gwei.ok) return gwei
	if (!eth.ok) return eth
	return { ok: true, value: { client: round.value.client, blockNumber: round.value.block.blockNumber, gwei: gwei.value, eth: eth.value } }
}

type PrimaryReadProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly target: PrimaryTargetRequest | null
}

type PrimaryReadLoadedPayload = {
	readonly epoch: number
	readonly blockNumber: bigint
	readonly gwei: PrimaryName
	readonly eth: PrimaryName
	readonly target: PrimaryTarget | null
}

type PrimaryReadFailedPayload = {
	readonly epoch: number
	readonly error: AppError
}

// One write is one transaction in one system, so the change carries the system and the name it writes; the name the panel displayed travels beside it, because the runner compares the two before it plans anything.
// `address` is the first of the two steps and writes the name's Ethereum address record; `set` is the reverse record, and `clear` is the `.gwei` clear.
type PrimaryChange =
	| { readonly kind: 'address'; readonly target: PrimaryTarget }
	| { readonly kind: 'reverse'; readonly target: PrimaryTarget }
	| { readonly kind: 'clear' }

type PrimaryWriteProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly change: PrimaryChange
	readonly displayed: PrimaryName
}

type PrimaryWriteAbortedPayload = {
	readonly epoch: number
	readonly error: PrimaryRefusal
}

type PrimaryWriteSettledPayload = {
	readonly epoch: number
	readonly outcome: TxOutcome
}

// Where the account's own name was read: a connect may fill the name box and start the read that populates the tabs, while the refresh after a primary write only moves the bar's line, because the box and the tabs belong to the name the reader is working on.
type ConnectedNameOrigin = 'connect' | 'refresh'

// The account's own reverse name needs no target and no name in hand: the wallet whose reverse records are read is the whole of what it is asked.
type ConnectedNameReadProps = {
	readonly epoch: number
	readonly wallet: Address
	readonly provider: InjectedProvider
	readonly origin: ConnectedNameOrigin
}

type ConnectedNameReadLoadedPayload = {
	readonly epoch: number
	readonly origin: ConnectedNameOrigin
	readonly name: string | null
}

// The bar answers every stored failure with the whole address and no sentence, so the report says which lookup failed and nothing about why; the origin is the one thing it needs besides, because a failed refresh keeps the answer the line already states.
type ConnectedNameFailedPayload = {
	readonly epoch: number
	readonly origin: ConnectedNameOrigin
}

export function createActions(deps: ActionDeps) {
	const txEpoch = createTxEpochProbe()
	// The prompt may still be open and the wallet may still send what was asked for, so the flow is held rather than settled: the slot stays taken, no new send can start, and the panel says so plainly.
	// It is not a supersede — the flow is still the current one — so the epoch stays where it is, and the executor's own settlement still lands if the wallet answers.
	const txSignatureUnanswered = (state: State, payload: TxSignatureUnansweredPayload): State => {
		if (payload.epoch !== state.tx.epoch) return state
		switch (state.tx.status) {
			case 'pending':
				// The length of the record at this instant is what a panel reads later: a step recorded past it is a hash that arrived after this page stopped waiting, which is the difference between a prompt still open and a wallet that answered late.
				return { ...state, tx: { status: 'unanswered', epoch: state.tx.epoch, flow: state.tx.flow, sentSteps: state.tx.sentSteps, stepsWhenPromptUnanswered: state.tx.sentSteps.length } }
			case 'unanswered':
				// A plan with two transactions asks for the second signature only after the first receipt confirms, so a later prompt of the same flow times out into a slice that is already unanswered, and the record has grown by the step the earlier prompt's answer reported.
				// The count has to be taken again, or it keeps meaning an instant before that answer: compared with it, the step that answered the first prompt reads as an answer to the prompt that is still open.
				if (state.tx.stepsWhenPromptUnanswered === state.tx.sentSteps.length) return state
				return { ...state, tx: { ...state.tx, stepsWhenPromptUnanswered: state.tx.sentSteps.length } }
			default:
				return state
		}
	}
	// The hash itself is not kept here — the flow's own outcome carries every hash it mined, and this slice records which step of the plan each report was for, in send order, which is what decides whether a panel may say a transaction may still be mined (see `supersedeTx`, and `ui/tx-status.ts` for the two sentences) and which step a settled revert is attributed to (see `ui/tx-status.ts`).
	const txStepSent = (state: State, payload: TxStepSentPayload): State => {
		if (payload.epoch !== state.tx.epoch) return state
		switch (state.tx.status) {
			case 'pending':
			case 'unanswered': {
				const step = payload.steps[state.tx.sentSteps.length]
				if (step === undefined) return state
				return { ...state, tx: { ...state.tx, sentSteps: [...state.tx.sentSteps, step] } }
			}
			default:
				return state
		}
	}
	// A wallet move is the one transition that can take the focused element off the page, and it does it two ways: it hides the area with the draft it empties, or it keeps the area and leaves the wallet unable to read, which replaces every panel's body with its gate sentence.
	// Both are the same loss, so one predicate names what the page holds a focusable body inside, and focus goes to the name box when a move takes that away: the box is where the page's next step starts.
	// The port decides whether the document has a focus of its own to keep, because that is a fact about the page rather than about this state.
	function keepingFocus(state: State, moved: ReadStart): Dispatchable<State> {
		const focus: Effect<State> = [focusNameEntry, undefined]
		if (!Array.isArray(moved)) return holdsFocusTarget(state) && !holdsFocusTarget(moved) ? [moved, focus] : moved
		const [answered, ...effects] = moved
		if (!holdsFocusTarget(state) || holdsFocusTarget(answered)) return moved
		return [answered, ...effects, focus]
	}
	// The two things a wallet move can take off the page, asked as one question: the area itself, and the panel body the gate replaces inside it.
	function holdsFocusTarget(candidate: State): boolean {
		return showsTabArea(candidate) && isWalletReadable(candidate.wallet)
	}
	// Every epoch check dispatches the probe, so a flow the store has superseded finds itself stale before it can send another step.
	const sendPorts = (dispatch: Dispatch<State>, client: ChainClient, provider: InjectedProvider, flowEpoch: number, sentSteps: SentSteps): TxExecutorPorts => deps.createPorts({
		client,
		provider,
		isCurrentEpoch: (epoch) => {
			dispatch(txEpoch.observe)
			return txEpoch.isCurrent(epoch)
		},
		onSignatureUnanswered: () => {
			dispatch(txSignatureUnanswered, { epoch: flowEpoch })
		},
		onTransactionSent: () => {
			dispatch(txStepSent, { epoch: flowEpoch, steps: sentSteps })
		},
	})
	// A wallet or chain change makes every number on screen another wallet's, and it makes a pending flow unsafe: that flow captured an account and a provider at its start, so its remaining steps would be signed by a wallet the user has moved past.
	// The transition therefore supersedes the flow — the epoch moves and the executor's next epoch check stops it before it sends again — but the flow keeps the send slot as `stopping` until it reports back, because a transaction it already sent may still be in the mempool (see `settleFlow`).
	const supersedeTx = (state: State, cause: TxSupersedeCause): State => {
		if (state.tx.status !== 'pending' && state.tx.status !== 'unanswered') return state
		return {
			...state,
			tx: {
				status: 'stopping',
				epoch: state.tx.epoch + 1,
				flow: state.tx.flow,
				cause,
				stoppedEpoch: state.tx.epoch,
				awaiting: awaitingOf(state.tx),
				sentSteps: submittedStepsOf(state.tx),
			},
		}
	}
	// The shared entry goes with the reads and the drafts: a name typed against another account was not this account's to read, and the refusal beside the box was about that name.
	// A first connect is not that move: no account was on screen to read anything, so the name a reader typed before connecting is the name they meant to read and it stays in the box.
	// The account's own name goes with them, and the lookup that replaces it starts here, which is where a connect, an account change, a chain change and a disconnect all land: its starter asks `connectedContext`, so a wallet that is not connected on mainnet starts no read at all.
	const walletMoved = (state: State, wallet: WalletState, cause: TxSupersedeCause): Dispatchable<State> => keepingFocus(state, chainReadStarts(supersedeTx({
		...state,
		wallet,
		nameEntry: currentAccount(state.wallet) === null ? state.nameEntry : { draft: '', error: null, filled: null, submitted: null },
		renewal: clearedRenewalRead(state.renewal, state.tx),
		primary: clearedPrimaryRead(state.primary),
		connectedName: clearedConnectedName(state.connectedName),
		records: clearedRecordsRead(state.records),
	}, cause), [(started) => connectedNameReadStarted(started, 'connect')]))
	const runWalletConnect: Effecter<State, ConnectProps> = async (dispatch, props) => {
		try {
			const accounts = await requestAccounts(props.provider)
			const chainId = await requestChainId(props.provider)
			dispatch(walletLoaded, { epoch: props.epoch, accounts, chainId })
		}
		catch (cause) {
			dispatch(walletFailed, { epoch: props.epoch, error: toAppError(cause) })
		}
	}
	const walletLoaded = (state: State, payload: WalletLoadedPayload): Dispatchable<State> => {
		if (payload.epoch !== state.wallet.epoch) return state
		return walletMoved(state, walletForAccounts(state.wallet.epoch, payload.accounts, payload.chainId), 'wallet')
	}
	const walletFailed = (state: State, payload: WalletFailedPayload): State => {
		if (payload.epoch !== state.wallet.epoch) return state
		return { ...state, wallet: { status: 'failed', epoch: state.wallet.epoch, error: payload.error } }
	}
	const connect = (state: State): Dispatchable<State> => {
		if (state.provider === null) return state
		if (state.wallet.status === 'connecting') return state
		const provider = state.provider
		const epoch = state.wallet.epoch + 1
		return [
			supersedeTx({ ...state, wallet: { status: 'connecting', epoch } }, 'wallet'),
			[runWalletConnect, { epoch, provider }],
		]
	}
	const disconnect = (state: State): Dispatchable<State> => {
		if (state.wallet.status === 'no-provider' || state.wallet.status === 'disconnected') return state
		return walletMoved(state, { status: 'disconnected', epoch: state.wallet.epoch + 1 }, 'disconnected')
	}
	// Wallets re-announce the account and the chain they already announced, and a redundant event is not a move: nothing about the reads on screen or the flow holding the slot has become another wallet's, so the event is dropped instead of wiping the drafts, dropping every read, and superseding a live flow.
	// An empty account list is a different fact — the wallet holds no account — and is still a move.
	const accountsChanged = (state: State, payload: unknown): Dispatchable<State> => {
		const accounts = accountsFromPayload(payload)
		if (accounts === null) return state
		const chainId = currentChainId(state.wallet)
		if (chainId === null) return state
		const account = currentAccount(state.wallet)
		const announced = accounts[0]
		if (account !== null && announced !== undefined && sameAddress(account, announced)) return state
		return walletMoved(state, walletForAccounts(state.wallet.epoch + 1, accounts, chainId), 'wallet')
	}
	const chainChanged = (state: State, payload: unknown): Dispatchable<State> => {
		const chainId = chainIdFromPayload(payload)
		const account = currentAccount(state.wallet)
		if (chainId === null || account === null) return state
		if (chainId === currentChainId(state.wallet)) return state
		return walletMoved(state, walletForAccounts(state.wallet.epoch + 1, [account], chainId), 'chain')
	}
	// The wallet's disconnect event is not a button press, so it has no "nothing to disconnect" branch: a repeated event applies the same transition again, which clears reads that are already clear and moves the epoch of a flow the store has already stopped, and it can never leave the store in a state the first event did not.
	const walletDisconnected = (state: State): Dispatchable<State> => {
		if (state.wallet.status === 'no-provider') return state
		return walletMoved(state, { status: 'disconnected', epoch: state.wallet.epoch + 1 }, 'disconnected')
	}
	// The years field is the period for both systems, and whichever the system reads it from — a duration in seconds or a count of calls — is derived from this one figure, so the two cannot disagree.
	const renewalYearsChanged = (state: State, payload: Event): Dispatchable<State> => {
		if (isSendInFlight(state.tx)) return state
		const value = readInputValue(payload)
		if (value === null) return state
		const validated = renewalYearsFromDraft(value)
		if (!validated.ok) {
			return { ...state, renewal: { ...state.renewal, yearsDraft: value, draftError: { kind: 'input', field: 'duration', message: validated.error.message } } }
		}
		const duration = renewalDurationSeconds(validated.value)
		if (!duration.ok) {
			return { ...state, renewal: { ...state.renewal, yearsDraft: value, draftError: { kind: 'input', field: 'duration', message: duration.error.message } } }
		}
		// The `.eth` price is per period, so a new period invalidates the price on screen and is read again; the `.gwei` fee is per year and is multiplied here, so its read is repeated for the same reason the panel shows one total.
		return renewalReadStarted({ ...state, renewal: { ...state.renewal, yearsDraft: value, years: validated.value, durationSeconds: duration.value, draftError: null } })
	}
	const renewalReadStarted = (state: State): ReadStart => {
		const context = connectedContext(state)
		if (context === null) return state
		// The subject the submit settled, name and system together, rather than a derivation this read would have to default: the panel's shape comes from the same pair, so the round and the panel cannot disagree about which system is being read.
		// No subname check here: `nameSubmitted` is the only writer of the subject and it refuses a subname before the slice names one, so this slice never holds a name this read has to refuse.
		const subject = state.renewal.subject
		if (subject === null) return state
		const epoch = state.renewal.epoch + 1
		return [
			{ ...state, renewal: { ...state.renewal, epoch, draftError: null, read: { status: 'loading' } } },
			[
				runRenewalRead,
				{
					epoch,
					wallet: context.account,
					provider: context.provider,
					name: subject.name,
					tld: subject.system,
					years: state.renewal.years,
					durationSeconds: state.renewal.durationSeconds,
				},
			],
		]
	}
	// Every renewal runner opens the same way: one client, one fresh round every figure is read at, and the same abort when the round itself cannot be read.
	// The unpinned client travels with the round because a later executor sends through it, and the pinned one is what the figures are read at.
	const renewalRound = async (provider: InjectedProvider, failed: (error: AppError) => void): Promise<RenewalRound | null> => {
		const client = deps.createChainClient(provider)
		const round = await readRound(client)
		if (!round.ok) {
			failed(round.error)
			return null
		}
		return { client, pinned: round.value.client, blockNumber: round.value.block.blockNumber }
	}
	// One figure a runner cannot do without: a read that fails ends the flow through the caller's own abort, in the read's sentence or the one the caller writes for it.
	const readOrAbort = async <TValue>(read: () => Promise<Result<TValue, AppError>>, failed: (error: AppError) => void, describeFailure?: (error: AppError) => AppError): Promise<TValue | null> => {
		const result = await read()
		if (result.ok) return result.value
		failed(describeFailure === undefined ? result.error : describeFailure(result.error))
		return null
	}
	// The figures one renewal read answers with, whichever system the name belongs to: the status read first, then the balance or the allowance the price is judged against, both at the round's block.
	const readRenewalAnswer = async (props: RenewalReadProps, round: RenewalRound, failed: (error: AppError) => void): Promise<RenewalAnswer | null> => {
		if (props.tld === TLD_GWEI) {
			const info = await readOrAbort(() => readGweiStatus(props.name, round.pinned), failed)
			if (info === null) return null
			const balance = await readOrAbort(() => readEthBalance(props.wallet, round.pinned), failed)
			if (balance === null) return null
			return { kind: 'gwei', info, balanceWei: balance.balanceWei }
		}
		// The migration check runs before the ENSv1 figures, so a name ENSv2 holds is refused in one sentence instead of being priced as an ENSv1 name this app cannot renew.
		const migrated = await ensV2MigrationRefusal(props.name, round.pinned)
		if (migrated !== null) {
			failed(migrated)
			return null
		}
		const info = await readOrAbort(() => readEthStatus(props.name, props.durationSeconds, round.pinned), failed)
		if (info === null) return null
		const usdc = await readOrAbort(() => readUsdc(props.wallet, round.pinned), failed)
		if (usdc === null) return null
		return { kind: 'eth', info, usdc }
	}
	// One read round, and one answer carrying the figures its system prices a renewal with: the expiry and owner, the price for the period, and the balance or the allowance the payment is judged against, all at the block the round resolved.
	const runRenewalRead: Effecter<State, RenewalReadProps> = async (dispatch, props) => {
		const failed = (error: AppError) => dispatch(renewalReadFailed, { epoch: props.epoch, error })
		const round = await renewalRound(props.provider, failed)
		if (round === null) return
		const answer = await readRenewalAnswer(props, round, failed)
		if (answer === null) return
		dispatch(renewalReadLoaded, { epoch: props.epoch, blockNumber: round.blockNumber, answer })
	}
	const renewalReadLoaded = (state: State, payload: RenewalReadLoadedPayload): State => {
		if (payload.epoch !== state.renewal.epoch) return state
		return { ...state, renewal: { ...state.renewal, read: { status: 'loaded', blockNumber: payload.blockNumber, answer: payload.answer } } }
	}
	const renewalReadFailed = (state: State, payload: RenewalReadFailedPayload): State => {
		if (payload.epoch !== state.renewal.epoch) return state
		return { ...state, renewal: { ...state.renewal, read: { status: 'failed', error: payload.error } } }
	}
	// The first step's own press: it sends the one approval the read showed the renewal still needs, and nothing after it, so no press of this page's ever sends two transactions.
	// The panel enables this control from the same per-step answer the click reads, so a click arrives either for an approval this app would send or not at all.
	const renewalApproveSubmitted = (state: State): Dispatchable<State> => {
		const send = sendContext(state)
		if (send === null) return state
		const decision = renewalDecision(state)
		if (decision === null) return state
		if (decision.status === 'refused') return renewalDraftError(state, decision.error)
		// An allowance that already covers the quote has nothing left to grant, and a `.gwei` renewal has no approval to take: the step is `done` in both, and a press of a control the list does not render as ready sends nothing.
		if (renewalStepDecision(decision, 'approve').status !== 'ready') return state
		// The ready approval is always the `.eth` one, because a `.gwei` decision answers `done` above: this narrows the kind the plan is built from rather than judging the step a second time.
		if (decision.kind !== 'eth') return state
		const epoch = state.tx.epoch + 1
		return [
			{ ...flowStarted(state, 'eth', epoch), renewal: { ...state.renewal, draftError: null, lastChange: 'approve' } },
			[
				runEthApproval,
				{
					epoch,
					wallet: send.account,
					provider: send.provider,
					quotedUnits: decision.quote.quoteUnits,
					readEpoch: state.renewal.epoch,
				},
			],
		]
	}
	// The second step's own press, and the only one that spends the allowance: a renewal whose read still shows an approval outstanding is not planned here, so the renewal is never signed before the allowance is standing on chain.
	const renewalRenewSubmitted = (state: State): Dispatchable<State> => {
		const send = sendContext(state)
		if (send === null) return state
		// The panel enables its button from this exact answer, so a click arrives either for a renewal the plan accepts or not at all: there is no state in which the control looks pressable and this refuses.
		const decision = renewalDecision(state)
		if (decision === null) return state
		if (decision.status === 'refused') return renewalDraftError(state, decision.error)
		// The renewal sends only from the answer the list rendered as ready, which is a standing allowance covering the quote and, for `.gwei`, the name's own state and the balance it needs.
		if (renewalStepDecision(decision, 'renew').status !== 'ready') return state
		if (decision.kind === 'eth') {
			// The price on screen is the price this send spends: it travels from the decision rather than being read again, so the renewal is planned for the figure the user confirmed and never for one this path worked out.
			const epoch = state.tx.epoch + 1
			return [
				{ ...flowStarted(state, 'eth', epoch), renewal: { ...state.renewal, draftError: null, lastChange: 'renew' } },
				[
					runEthRenewal,
					{
						epoch,
						wallet: send.account,
						provider: send.provider,
						label: decision.info.label,
						durationSeconds: state.renewal.durationSeconds,
						quotedUnits: decision.quote.quoteUnits,
						readEpoch: state.renewal.epoch,
					},
				],
			]
		}
		// The fee on screen is the fee this send carries, for the same reason: the `.gwei` terms travel from the decision, so the token and the value the wallet is asked for are the ones the user approved.
		const epoch = state.tx.epoch + 1
		return [
			{ ...flowStarted(state, 'gwei', epoch), renewal: { ...state.renewal, draftError: null, lastChange: 'renew' } },
			[
				runGweiRenewal,
				{
					epoch,
					wallet: send.account,
					provider: send.provider,
					name: decision.info.name,
					tokenId: decision.info.tokenId,
					terms: decision.terms,
					readEpoch: state.renewal.epoch,
				},
			],
		]
	}
	// The approval's runner: it reads the standing allowance for itself, plans the one `approve` the quoted figure makes, sends it and settles exactly as the renewal's does.
	// The allowance it read rides on every abort, so a refusal that rests on the standing grant is stated beside the figure it is about.
	// The settlement is what starts the re-read the panel lists its steps from, so the renewal is enabled by the allowance the chain answers after this transaction, never by this press.
	const runEthApproval: Effecter<State, EthApprovalProps> = async (dispatch, props) => {
		const failed = (error: AppError) => dispatch(renewalAborted, { epoch: props.epoch, flow: 'eth', readEpoch: props.readEpoch, error, freshAnswer: null })
		const round = await renewalRound(props.provider, failed)
		if (round === null) return
		const usdc = await readOrAbort(() => readUsdc(props.wallet, round.pinned), failed)
		if (usdc === null) return
		const refreshed: RenewalFreshAnswer = { kind: 'eth', blockNumber: round.blockNumber, usdc }
		const plan = planEthApproval({ quoteUnits: props.quotedUnits, allowanceUnits: usdc.allowanceUnits })
		if (!plan.ok) {
			dispatch(renewalAborted, { epoch: props.epoch, flow: 'eth', readEpoch: props.readEpoch, error: { kind: 'input', field: plan.error.field, message: plan.error.message }, freshAnswer: refreshed })
			return
		}
		// The allowance moved between the read and this press, so there is nothing to approve: the flow sends nothing, and the snapshot it installs is what enables the renewal in the step's place.
		if (plan.value.length === 0) {
			dispatch(renewalAborted, { epoch: props.epoch, flow: 'eth', readEpoch: props.readEpoch, error: { kind: 'input', field: 'quote', message: ALREADY_APPROVED_TEXT }, freshAnswer: refreshed })
			return
		}
		const roles = ethRenewalStepRoles(plan.value)
		const executor = createTxExecutor(sendPorts(dispatch, round.client, props.provider, props.epoch, roles))
		const outcome = await executor.execute({ from: props.wallet, steps: plan.value, epoch: props.epoch })
		dispatch(renewalSettled, { epoch: props.epoch, flow: 'eth', outcome, unreportedStep: unreportedStepOf(outcome, roles) })
	}
	// The `.eth` money path plans one `renew` from the price the panel printed and reads the wallet's USDC snapshot immediately before signing.
	// The price is not read again: the contract takes no amount argument and prices the renewal itself at execution from a fixed USD price list held by a price oracle (docs/RESEARCH.md, section 12).
	// No approval is planned here in any state: the allowance this step spends is the one the page listed as its first step, and a price that rises between the quote and execution makes the renewal revert rather than approving a larger figure.
	const runEthRenewal: Effecter<State, EthRenewalProps> = async (dispatch, props) => {
		const failed = (error: AppError) => dispatch(renewalAborted, { epoch: props.epoch, flow: 'eth', readEpoch: props.readEpoch, error, freshAnswer: null })
		const round = await renewalRound(props.provider, failed)
		if (round === null) return
		const usdc = await readOrAbort(() => readUsdc(props.wallet, round.pinned), failed)
		if (usdc === null) return
		// The snapshot rides on every abort from here, so the balance the refusal is about is the one the panel prints beside it.
		const refreshed: RenewalFreshAnswer = { kind: 'eth', blockNumber: round.blockNumber, usdc }
		const plan = planEthRenewal({
			label: props.label,
			durationSeconds: props.durationSeconds,
			quoteUnits: props.quotedUnits,
			balanceUnits: usdc.balanceUnits,
		})
		if (!plan.ok) {
			// No slot is held where this sentence lands: the abort below settles the flow, so the render that prints it has a live `Read`.
			dispatch(renewalAborted, { epoch: props.epoch, flow: 'eth', readEpoch: props.readEpoch, error: renewalPlanError(plan.error, false), freshAnswer: refreshed })
			return
		}
		const roles = ethRenewalStepRoles(plan.value)
		const executor = createTxExecutor(sendPorts(dispatch, round.client, props.provider, props.epoch, roles))
		const outcome = await executor.execute({ from: props.wallet, steps: plan.value, epoch: props.epoch })
		dispatch(renewalSettled, { epoch: props.epoch, flow: 'eth', outcome, unreportedStep: unreportedStepOf(outcome, roles) })
	}
	// One abort answers for both systems: a flow the store has already superseded is released, and the figures it read for itself are installed only under the read epoch they were read for.
	// That read slice belongs to `renewal.epoch`, not to the flow's: a read the panel started while this flow ran is about another period, and it is defence in depth now that every read starter refuses while a flow holds the send slot.
	const renewalAborted = (state: State, payload: RenewalAbortedPayload): State => {
		if (payload.epoch !== state.tx.epoch) return releaseStoppedFlow(state, payload.flow, payload.epoch)
		const fresh = payload.freshAnswer
		const read: RenewalRead = fresh !== null && payload.readEpoch === state.renewal.epoch ? installedRenewalAnswer(state.renewal.read, fresh) : state.renewal.read
		return {
			...state,
			renewal: { ...state.renewal, read },
			tx: { status: 'failed', epoch: payload.epoch, flow: payload.flow, hashes: [], sentSteps: [], error: payload.error, failedStep: 'before-send' },
		}
	}
	// One settlement answers for both systems too: the flow tag picks the slice, and a flow that may have moved the chain starts the re-read its panel offers.
	const renewalSettled = (state: State, payload: RenewalSettledPayload): Dispatchable<State> => {
		const next = settleFlow(state, payload.flow, payload.epoch, payload.outcome, payload.unreportedStep)
		if (next === null) return state
		return mayHaveMovedChain(payload.outcome) ? renewalReadStarted(next) : next
	}
	// The `.gwei` money path: one transaction carrying one `renew` call per year and its summed value, both planned from the fee terms the panel printed.
	// The name's status and the native balance are read again immediately before signing, so the expiry refusal and the balance check answer for this block rather than for the panel's.
	// Nothing is priced from that read: the terms travel from the decision the button was enabled from, so the value the wallet is asked for is the total the user approved, the fee the status answered is discarded, and a fee that moved under it makes the transaction revert instead of being re-priced here.
	const runGweiRenewal: Effecter<State, GweiRenewalProps> = async (dispatch, props) => {
		const failed = (error: AppError) => dispatch(renewalAborted, { epoch: props.epoch, flow: 'gwei', readEpoch: props.readEpoch, error, freshAnswer: null })
		const round = await renewalRound(props.provider, failed)
		if (round === null) return
		const info = await readOrAbort(() => readGweiStatus(props.name, round.pinned), failed)
		if (info === null) return
		const balance = await readOrAbort(() => readEthBalance(props.wallet, round.pinned), failed)
		if (balance === null) return
		const refreshed: RenewalFreshAnswer = { kind: 'gwei', blockNumber: round.blockNumber, info, balanceWei: balance.balanceWei }
		// The fresh state and balance go through the decision the button was enabled from, beside the terms the panel printed, so the refusals and their sentences are the panel's own and this path restates none of them.
		const decision = gweiRenewalDecision(info, props.terms, balance.balanceWei, false)
		if (decision.status === 'refused') {
			dispatch(renewalAborted, { epoch: props.epoch, flow: 'gwei', readEpoch: props.readEpoch, error: decision.error, freshAnswer: refreshed })
			return
		}
		const plan = planGweiRenewal({ tokenId: props.tokenId, terms: props.terms, balanceWei: balance.balanceWei })
		if (!plan.ok) {
			dispatch(renewalAborted, { epoch: props.epoch, flow: 'gwei', readEpoch: props.readEpoch, error: renewalPlanError(plan.error, false), freshAnswer: refreshed })
			return
		}
		const roles = otherStepRoles(plan.value)
		const executor = createTxExecutor(sendPorts(dispatch, round.client, props.provider, props.epoch, roles))
		const outcome = await executor.execute({ from: props.wallet, steps: plan.value, epoch: props.epoch })
		dispatch(renewalSettled, { epoch: props.epoch, flow: 'gwei', outcome, unreportedStep: unreportedStepOf(outcome, roles) })
	}
	// The system is derived here from the name the slice holds, under the criterion `RenewalSubject` in `app/state.ts` states: a slice stores what its own view's shape depends on, and this panel's rows come from `curatedRecordFields()` rather than from the system, so there is nothing here for a stored copy to decide.
	// The runner below is handed the answer rather than parsing the name a second time, and the name it was derived from is the one the same slice reports, so the two cannot disagree.
	const recordsReadStarted = (state: State): ReadStart => {
		const context = connectedContext(state)
		if (context === null) return state
		const name = state.records.name
		if (name === null) return state
		const parsed = parseName(name)
		if (!parsed.ok || parsed.value.tld === null) return state
		const epoch = state.records.epoch + 1
		return [
			{ ...state, records: { ...state.records, epoch, draftError: null, read: { status: 'loading' } } },
			[
				runRecordsRead,
				{
					epoch,
					wallet: context.account,
					provider: context.provider,
					name,
					tld: parsed.value.tld,
					customFields: state.records.customFields,
				},
			],
		]
	}
	// The store is decided by the name's own system: a `.eth` name answers at the resolver `Registry.resolver(node)` reports for its node, never at a hardcoded address and never at the `.eth` TLD's resolver (docs/RESEARCH.md, section 4.5), and a `.gwei` name answers at `NameNFT`, which holds its own records and needs no lookup.
	// The permission is the store's own answer — a dry run of the real setter for `.eth`, and the token's holder and expiry for `.gwei` — so a wrapped name works with no extra transaction and an approved-but-not-owner account is not mistaken for a writer.
	const runRecordsRead: Effecter<State, RecordsReadProps> = async (dispatch, props) => {
		const client = deps.createChainClient(props.provider)
		const round = await readRound(client)
		if (!round.ok) {
			dispatch(recordsReadFailed, { epoch: props.epoch, error: round.error })
			return
		}
		// The node is derived from the name ENSIP-15 normalized before this read started and never from the string that arrived, because two spellings of one name hash to two nodes.
		const node = namehash(props.name)
		const blockNumber = round.value.block.blockNumber
		// `NameNFT` is its own record store, so a `.gwei` name takes the store its token id makes and reads neither a resolver, a registry owner, nor an inherited resolver: that system has no registry to ask.
		if (props.tld === TLD_GWEI) {
			const store = gweiRecordStore(node)
			const values = await readRecords(store, round.value.client, props.customFields)
			if (!values.ok) {
				dispatch(recordsReadFailed, { epoch: props.epoch, error: values.error })
				return
			}
			const permission = await readWritePermission(store, props.wallet, values.value.values.map((read) => read.field), round.value.client)
			if (!permission.ok) {
				dispatch(recordsReadFailed, { epoch: props.epoch, error: permission.error })
				return
			}
			dispatch(recordsReadLoaded, { status: 'loaded', epoch: props.epoch, system: 'gwei', blockNumber, permission: permission.value, values: values.value.values })
			return
		}
		// A `.eth` name ENSv2 holds is refused before its records are read, so no record of a migrated name is shown as though ENSv1 still answered for it.
		const migrated = await ensV2MigrationRefusal(props.name, round.value.client)
		if (migrated !== null) {
			dispatch(recordsReadFailed, { epoch: props.epoch, error: migrated })
			return
		}
		const resolver = await readResolver(node, round.value.client)
		if (!resolver.ok) {
			dispatch(recordsReadFailed, { epoch: props.epoch, error: resolver.error })
			return
		}
		// One store for the values, the permission and the save: one resolver lookup, decided here by the read layer, so the panel's permission and its values cannot belong to two resolvers.
		const store = resolver.value === null ? null : ethRecordStore(node, resolver.value)
		const snapshot = await readRecords(store, round.value.client, props.customFields)
		if (!snapshot.ok) {
			dispatch(recordsReadFailed, { epoch: props.epoch, error: snapshot.error })
			return
		}
		// The ownership is read in the same round as the permission, and it is the one channel the panel's `.eth` refusal reads the holder from: the dry run answers whether this account may write and names no account, so the holder the sentence needs is this answer and never a second copy of it.
		const ownership = await readNodeOwnership(node, round.value.client)
		if (!ownership.ok) {
			dispatch(recordsReadFailed, { epoch: props.epoch, error: ownership.error })
			return
		}
		const permission = await readWritePermission(store, props.wallet, snapshot.value.values.map((read) => read.field), round.value.client)
		if (!permission.ok) {
			dispatch(recordsReadFailed, { epoch: props.epoch, error: permission.error })
			return
		}
		// A subname with no resolver of its own may still resolve through an ancestor's resolver.
		const inherited: Result<InheritedResolver | null, AppError> = store === null ? await readInheritedResolver(props.name, round.value.client) : { ok: true, value: null }
		if (!inherited.ok) {
			dispatch(recordsReadFailed, { epoch: props.epoch, error: inherited.error })
			return
		}
		dispatch(recordsReadLoaded, {
			status: 'loaded',
			epoch: props.epoch,
			system: 'eth',
			blockNumber,
			node,
			permission: permission.value,
			ownership: ownership.value,
			inheritedResolver: inherited.value,
			values: snapshot.value.values,
		})
	}
	const recordsReadLoaded = (state: State, payload: RecordsReadLoadedPayload): State => {
		if (payload.epoch !== state.records.epoch) return state
		return { ...state, records: { ...state.records, read: loadedRecordsRead(payload) } }
	}
	const recordsReadFailed = (state: State, payload: RecordsReadFailedPayload): State => {
		if (payload.epoch !== state.records.epoch) return state
		return { ...state, records: { ...state.records, read: { status: 'failed', error: payload.error } } }
	}
	// One handler for every row: the field travels in the input's `name` attribute, so no per-row closure and no inline logic in the markup.
	// A row is signed from the values the queue was planned from, so a row cannot change while that queue runs: the input is disabled for the same reason, and this keeps the store from holding a value no transaction was written for.
	const recordsValueChanged = (state: State, payload: Event): State => {
		if (isSendInFlight(state.tx)) return state
		const target = readInputTarget(payload)
		if (target === null) return state
		const field = parseRecordFieldKey(target.name)
		if (field === null) return state
		const drafts = { ...state.records.drafts, [recordFieldKey(field)]: target.value }
		return { ...state, records: { ...state.records, drafts, draftError: null, notice: null } }
	}
	const recordsCustomTextKeyChanged = (state: State, payload: Event): State => {
		const value = readInputValue(payload)
		if (value === null) return state
		return { ...state, records: { ...state.records, customTextKeyDraft: value, draftError: null, notice: null } }
	}
	const recordsCustomCoinTypeChanged = (state: State, payload: Event): State => {
		const value = readInputValue(payload)
		if (value === null) return state
		return { ...state, records: { ...state.records, customCoinTypeDraft: value, draftError: null, notice: null } }
	}
	const recordsCustomTextAdded = (state: State): Dispatchable<State> => {
		if (isSendInFlight(state.tx)) return state
		const key = state.records.customTextKeyDraft.trim()
		if (key.length === 0) {
			return recordsError(state, { kind: 'input', field: 'customText', message: 'Type a text record key, such as com.discord.' })
		}
		if (state.records.read.status !== 'loaded') return state
		const field: RecordField = { kind: 'text', key }
		if (hasRecordField(recordEntriesWithDrafts(state.records), field)) {
			return recordsError(state, { kind: 'input', field: 'customText', message: DUPLICATE_RECORD_ROW_TEXT })
		}
		return recordsReadStarted({
			...state,
			records: { ...state.records, customFields: [...state.records.customFields, field], customTextKeyDraft: '', draftError: null, notice: null },
		})
	}
	const recordsCustomCoinAdded = (state: State): Dispatchable<State> => {
		if (isSendInFlight(state.tx)) return state
		const coinType = parseCoinType(state.records.customCoinTypeDraft)
		if (!coinType.ok) return recordsError(state, { kind: 'input', field: 'customCoin', message: coinType.error.message })
		if (state.records.read.status !== 'loaded') return state
		const field: RecordField = { kind: 'address', coinType: coinType.value }
		if (hasRecordField(recordEntriesWithDrafts(state.records), field)) {
			return recordsError(state, { kind: 'input', field: 'customCoin', message: DUPLICATE_RECORD_ROW_TEXT })
		}
		return recordsReadStarted({
			...state,
			records: { ...state.records, customFields: [...state.records.customFields, field], customCoinTypeDraft: '', draftError: null, notice: null },
		})
	}
	const recordsSaveSubmitted = (state: State): Dispatchable<State> => {
		const send = sendContext(state)
		if (send === null) return state
		const read = state.records.read
		if (read.status !== 'loaded') return state
		// Permission is the dry run's answer, never a rule reimplemented here: a form that cannot write is not rendered, and this guard keeps the send path honest even if one is.
		if (read.permission.permission !== 'writable') return state
		// The rows are the loaded name's and the shared entry does not move that read, so an entry naming another name is refused before anything is signed: the panel disables the save for the same reason.
		const blockedName = recordsDraftBlocksSave(state)
		if (blockedName !== null) return recordsError(state, { kind: 'input', field: 'records', message: blockedName })
		// The store the permission answered for is the store the save writes through, so the calldata and the resolver it was allowed against cannot be two contracts.
		const store = read.permission.store
		// Every value sent is the one the form showed for its row, because the changes are the diff of the drafts against the read and nothing is re-read in between.
		// Whether the name still points where the read found it is asked at send time, in the runner below, because only a fresh chain read can answer.
		const changes = recordChanges(recordEntriesWithDrafts(state.records))
		if (!changes.ok) return recordsError(state, changes.error)
		if (changes.value.length === 0) {
			return { ...state, records: { ...state.records, draftError: null, notice: 'Nothing has changed, so there is no transaction to send.' } }
		}
		const plan = planRecordsWrite({ store, changes: changes.value })
		if (!plan.ok) return recordsError(state, { kind: 'input', field: plan.error.field, message: plan.error.message })
		const epoch = state.tx.epoch + 1
		// One queue entry per write, in the plan's own order: the record the status line names and the transaction it is signed against come from the plan's one list.
		const writes = plan.value.writes
		return [
			{ ...flowStarted(state, 'records', epoch), records: { ...state.records, draftError: null, notice: null, saveOrder: writes.map((write) => write.key) } },
			[
				runRecordsWrite,
				{
					epoch,
					wallet: send.account,
					provider: send.provider,
					store,
					steps: writes.map((write) => write.step),
				},
			],
		]
	}
	// Each record is its own transaction, and the next is never signed before the one in front of it confirms, so the queue stops at the first record that does not land instead of carrying on against a state the user has not seen.
	// The stops are reported as one outcome carrying the hashes of everything the queue did send, because a flow that wrote two records and failed at the third did not write nothing.
	const runRecordsWrite: Effecter<State, RecordsWriteProps> = async (dispatch, props) => {
		const client = deps.createChainClient(props.provider)
		const executor = createTxExecutor(sendPorts(dispatch, client, props.provider, props.epoch, otherStepRoles(props.steps)))
		const hashes: Hex[] = []
		for (const step of props.steps) {
			const moved = await storeMovedSinceRead(props.store, client, hashes.length > 0)
			if (moved !== null) {
				// Nothing sent yet is the panel's own error channel, which is where the form is; a queue that already wrote a record settles with what it sent, because that is not something the panel may leave unsaid.
				if (hashes.length === 0) dispatch(recordsWriteAborted, { epoch: props.epoch, error: moved })
				else dispatch(recordsWriteSettled, { epoch: props.epoch, outcome: { status: 'failed', hashes, error: moved, failedStep: 'before-send' } })
				return
			}
			const outcome = await executor.execute({ from: props.wallet, steps: [step], epoch: props.epoch })
			if (outcome.status !== 'confirmed') {
				dispatch(recordsWriteSettled, { epoch: props.epoch, outcome: withEarlierHashes(outcome, hashes) })
				return
			}
			hashes.push(...outcome.hashes)
			// The record leaves the queue on its confirmation, not on its send, so the status line names the record whose transaction is in flight rather than the one that just finished.
			dispatch(recordsRecordSaved, { epoch: props.epoch })
		}
		dispatch(recordsWriteSettled, { epoch: props.epoch, outcome: { status: 'confirmed', hashes } })
	}
	// A records flow stopped before it sent anything has no transaction to report: the reason belongs to the panel's own error channel, which is where the rows it is about are rendered.
	// That channel is inside the Records tab, so an abort landing while the reader is on another tab is reported there and nowhere else: `tx` returns to `idle`, which the cross-tab notice answers with no sentence, and a flow that sent nothing has no transaction for that notice to announce.
	const recordsWriteAborted = (state: State, payload: RecordsFlowAbortedPayload): State => {
		if (payload.epoch !== state.tx.epoch) return releaseStoppedFlow(state, 'records', payload.epoch)
		return { ...state, records: { ...state.records, draftError: payload.error, notice: null }, tx: { status: 'idle', epoch: payload.epoch, flow: 'records' } }
	}
	const recordsRecordSaved = (state: State, payload: RecordsRecordSavedPayload): State => {
		if (payload.epoch !== state.tx.epoch) return state
		if (state.records.saveOrder.length === 0) return state
		return { ...state, records: { ...state.records, saveOrder: state.records.saveOrder.slice(1) } }
	}
	const recordsWriteSettled = (state: State, payload: RecordsWriteSettledPayload): Dispatchable<State> => {
		const next = settleFlow(state, 'records', payload.epoch, payload.outcome, null)
		if (next === null) return state
		return mayHaveMovedChain(payload.outcome) ? recordsReadStarted(next) : next
	}
	// The Reverse tab's read start, which the shared entry reaches and a settlement of this tab's own write reaches again: one round for the account's two current names and for the target it is handed.
	// The target travels in rather than being parsed here, because the shared entry's one parse is the page's only rule about which names this app sets.
	const primaryReadStart = (state: State, target: PrimaryTargetRequest | null): ReadStart => {
		const context = connectedContext(state)
		if (context === null) return state
		const epoch = state.primary.epoch + 1
		return [
			{ ...state, primary: { ...state.primary, epoch, error: null, read: { status: 'loading' } } },
			[runPrimaryRead, { epoch, wallet: context.account, provider: context.provider, target }],
		]
	}
	// The round itself is `readAccountNamesRound` below, written once for this page's two readers of the account's names; this adds the page's client and the failure sink the caller's own slice reports through.
	const readAccountNames = async (wallet: Address, provider: InjectedProvider, failed: (error: AppError) => void): Promise<AccountNamesRound | null> => {
		const round = await readAccountNamesRound(deps.createChainClient(provider), wallet)
		if (!round.ok) {
			failed(round.error)
			return null
		}
		return round.value
	}
	const runPrimaryRead: Effecter<State, PrimaryReadProps> = async (dispatch, props) => {
		const failed = (error: AppError) => dispatch(primaryReadFailed, { epoch: props.epoch, error })
		const names = await readAccountNames(props.wallet, props.provider, failed)
		if (names === null) return
		const target: Result<PrimaryTarget | null, AppError> = props.target === null ? { ok: true, value: null } : await readPrimaryTarget(props.target, props.wallet, names.client)
		if (!target.ok) {
			failed(target.error)
			return
		}
		dispatch(primaryReadLoaded, { epoch: props.epoch, blockNumber: names.blockNumber, gwei: names.gwei, eth: names.eth, target: target.value })
	}
	const primaryReadLoaded = (state: State, payload: PrimaryReadLoadedPayload): State => {
		if (payload.epoch !== state.primary.epoch) return state
		return { ...state, primary: { ...state.primary, read: { status: 'loaded', blockNumber: payload.blockNumber, gwei: payload.gwei, eth: payload.eth, target: payload.target } } }
	}
	const primaryReadFailed = (state: State, payload: PrimaryReadFailedPayload): State => {
		if (payload.epoch !== state.primary.epoch) return state
		return { ...state, primary: { ...state.primary, read: { status: 'failed', error: payload.error } } }
	}
	// The account's own reverse name, which the bar states: one shared round for both systems, so the name shown and the precedence that chose it were answered at the same block, and `readLatestBlock` on the round's pinned client answers the block it read rather than asking for a second one.
	// A failed result of either system's read is a failed lookup, because half of a precedence says nothing about which name the account shows.
	const connectedNameReadStarted = (state: State, origin: ConnectedNameOrigin): ReadStart => {
		const context = connectedContext(state)
		if (context === null) return state
		const epoch = state.connectedName.epoch + 1
		const kept = origin === 'refresh' && state.connectedName.read.status === 'answered'
		const read: ConnectedNameRead = kept ? state.connectedName.read : { status: 'loading' }
		return [
			{ ...state, connectedName: { epoch, read } },
			[runConnectedNameRead, { epoch, wallet: context.account, provider: context.provider, origin }],
		]
	}
	const runConnectedNameRead: Effecter<State, ConnectedNameReadProps> = async (dispatch, props) => {
		const names = await readAccountNames(props.wallet, props.provider, () => {
			dispatch(connectedNameReadFailed, { epoch: props.epoch, origin: props.origin })
		})
		if (names === null) return
		dispatch(connectedNameReadLoaded, { epoch: props.epoch, origin: props.origin, name: connectedPrimaryName(names.gwei, names.eth) })
	}
	// The answer is installed first, because the bar states the account whatever the fill does; the fill and the read it starts are the connect origin's alone.
	// The box takes only a name `entrySubmit` reads: a reverse record naming a third system or a subname is stated by the bar and never written into the box, because a submit of it would raise a sentence the reader did not ask for and has nothing to act on.
	// A send in flight withholds the fill here rather than leaving it to the submit: the fill's argument already carries the filled box, so a refusal raised inside `nameSubmitted` would still have written it. The gate asks the same `isSendInFlight` the submit asks for its own press, and it is asked here because it cannot be delegated.
	// Whether the fill writes anything is `filledNameEntry`'s own one rule, answered as a value: the box already holding this name is that rule's no-op, never an object identity a later edit could break.
	// That no-op is not the end of the answer: a box already holding this name by the page's own comparison that no tab has read is the reader's own text typed before connecting, so a draft of `Alice.ETH` is the name `alice.eth` and not a second one, the submit starts the shared read, writes nothing to the box and raises no sentence, and the tab area appears with those reads while the bar states the name.
	const connectedNameReadLoaded = (state: State, payload: ConnectedNameReadLoadedPayload): Dispatchable<State> => {
		if (payload.epoch !== state.connectedName.epoch) return state
		const answered: State = { ...state, connectedName: { ...state.connectedName, read: { status: 'answered', name: payload.name } } }
		if (payload.origin !== 'connect' || payload.name === null) return answered
		const readable = entrySubmit(payload.name)
		if (readable.status !== 'reads') return answered
		if (isSendInFlight(state.tx)) return answered
		const filled = filledNameEntry(answered.nameEntry, readable.name)
		if (filled !== null) return nameSubmitted({ ...answered, nameEntry: filled })
		if (entryNamesSubject(answered, readable.name) && isEveryTabUnread(answered)) return nameSubmitted(answered)
		return answered
	}
	// A failed lookup is recorded rather than dropped: the bar answers it with the whole address, which is a fact about the account rather than a sentence about a convenience read the reader never asked for.
	// A failed refresh is the exception, because it asked the same account again: the answer already on screen is a fact about that account and a lookup that failed says nothing about it, so the line keeps the name it states until a new answer lands.
	// The report carries no error, because that is the whole rendering: nothing states a sentence about a read the reader did not ask for.
	const connectedNameReadFailed = (state: State, payload: ConnectedNameFailedPayload): State => {
		if (payload.epoch !== state.connectedName.epoch) return state
		if (payload.origin === 'refresh' && state.connectedName.read.status === 'answered') return state
		return { ...state, connectedName: { ...state.connectedName, read: { status: 'failed' } } }
	}
	// Setting a primary name is the user's own choice about what their address displays, so it follows a click and nothing else: no record write and no renewal sends one for them.
	// The page's one send slot is asked before the step is judged, as the record save asks it: a click on a flow that does not own the slot leaves every slice alone, and the panel's own error channel is not written with a refusal for a transaction the page could not have sent anyway.
	// Each starter asks the same step decision the panel rendered, so a click on a control the read has since refused or satisfied sends nothing and says why; the order between the two steps is not mapped again here, because the write path's own `freshStepRefusal` is the one place that turns it into a refusal.
	const primaryAddressSubmitted = (state: State): Dispatchable<State> => {
		const send = sendContext(state)
		if (send === null) return state
		const decision = primaryStepDecision(state, 'address', send.account)
		if (decision.status === 'refused') return primaryError(state, decision.error)
		if (decision.status !== 'ready') return state
		return primaryWriteStarted(state, { kind: 'address', target: decision.target })
	}
	// The reverse record is only offered once the chain says the name resolves forward to this account: the control is disabled until it does, and a forward record that moves after the click is refused by the write path's own `freshStepRefusal` rather than by a second mapping here.
	const primarySubmitted = (state: State): Dispatchable<State> => {
		const send = sendContext(state)
		if (send === null) return state
		const decision = primaryStepDecision(state, 'reverse', send.account)
		if (decision.status === 'refused') return primaryError(state, decision.error)
		if (decision.status !== 'ready') return state
		return primaryWriteStarted(state, { kind: 'reverse', target: decision.target })
	}
	// A clear is a transaction of its own, and only `.gwei` offers one: `setPrimaryName` reads token id 0 as a clear, while the ENSv1 registrar has no such path for this app to offer.
	const primaryClearSubmitted = (state: State): Dispatchable<State> => {
		if (!primaryClearOffered(state)) return state
		return primaryWriteStarted(state, { kind: 'clear' })
	}
	const primaryWriteStarted = (state: State, change: PrimaryChange): Dispatchable<State> => {
		const send = sendContext(state)
		if (send === null) return state
		const read = state.primary.read
		if (read.status !== 'loaded') return state
		const displayed = change.kind === 'clear' || change.target.system === 'gwei' ? read.gwei : read.eth
		const epoch = state.tx.epoch + 1
		return [
			{ ...flowStarted(state, 'primary', epoch), primary: { ...state.primary, error: null, lastChange: change.kind, running: change.kind } },
			[runPrimaryWrite, { epoch, wallet: send.account, provider: send.provider, change, displayed }],
		]
	}
	// Every step is checked against the chain as it stands at the click rather than against the snapshot the panel read: a resolver, a forward record or a migration that moved since then would otherwise be written to a contract, or a reverse record set for a name that no longer points at this account.
	// The account's current name is read again for the same reason, so a name the user has not seen is never overwritten or cleared blind.
	// The executor's dry run is the last check, and it runs the real setter from the connected account, so a write the contract would refuse is refused before anything reaches the wallet to sign.
	const runPrimaryWrite: Effecter<State, PrimaryWriteProps> = async (dispatch, props) => {
		const client = deps.createChainClient(props.provider)
		const round = await readRound(client)
		if (!round.ok) {
			dispatch(primaryWriteAborted, { epoch: props.epoch, error: round.error })
			return
		}
		const send = async (steps: Result<readonly TxStep[], AppError>): Promise<void> => {
			if (!steps.ok) {
				dispatch(primaryWriteAborted, { epoch: props.epoch, error: steps.error })
				return
			}
			const executor = createTxExecutor(sendPorts(dispatch, client, props.provider, props.epoch, otherStepRoles(steps.value)))
			const outcome = await executor.execute({ from: props.wallet, steps: steps.value, epoch: props.epoch })
			dispatch(primaryWriteSettled, { epoch: props.epoch, outcome })
		}
		const change = props.change
		if (change.kind === 'clear') {
			const moved = await movedPrimaryName(props.wallet, props.displayed, 'gwei', round.value.client)
			if (moved !== null) {
				dispatch(primaryWriteAborted, { epoch: props.epoch, error: moved })
				return
			}
			await send(planGweiPrimaryName({ tokenId: 0n }))
			return
		}
		const fresh = await readPrimaryTarget({ system: change.target.system, name: change.target.name }, props.wallet, round.value.client)
		if (!fresh.ok) {
			dispatch(primaryWriteAborted, { epoch: props.epoch, error: fresh.error })
			return
		}
		const step = change.kind
		const refusal = freshStepRefusal(fresh.value, step, props.wallet)
		if (refusal !== null) {
			dispatch(primaryWriteAborted, { epoch: props.epoch, error: refusal })
			return
		}
		// The reverse step rewrites the account's own reverse record, so it is also checked against the name the account shows now; the first step writes a record of the name and is checked against the name alone.
		if (step === 'reverse') {
			const moved = await movedPrimaryName(props.wallet, props.displayed, change.target.system, round.value.client)
			if (moved !== null) {
				dispatch(primaryWriteAborted, { epoch: props.epoch, error: moved })
				return
			}
		}
		const steps = primaryTargetSteps(change, fresh.value, props.wallet)
		await send(steps)
	}
	// A write stopped before it sent anything has no transaction to report, so its reason belongs to the panel's own error channel, which is where the name it is about is rendered.
	// As with the record flows, that channel is inside the Reverse tab: an abort landing while the reader is on another tab is reported there and nowhere else, because `tx` returns to `idle` and a flow that sent nothing has nothing for the cross-tab notice to announce.
	const primaryWriteAborted = (state: State, payload: PrimaryWriteAbortedPayload): State => {
		if (payload.epoch !== state.tx.epoch) {
			const released = releaseStoppedFlow(state, 'primary', payload.epoch)
			// The slot is freed and the write it was holding is over, so the busy label goes with it: every reader already guards on the slot, and the field must not need that guard to be true.
			return released === state ? state : { ...released, primary: { ...released.primary, running: null } }
		}
		return { ...state, primary: { ...state.primary, error: payload.error, running: null }, tx: { status: 'idle', epoch: payload.epoch, flow: 'primary' } }
	}
	const primaryWriteSettled = (state: State, payload: PrimaryWriteSettledPayload): Dispatchable<State> => {
		const settled = settleFlow(state, 'primary', payload.epoch, payload.outcome, null)
		if (settled === null) return state
		// The write is over, so no control may still say it is running; `lastChange` stays, because the settlement's own sentence names the write that landed.
		const next: State = { ...settled, primary: { ...settled.primary, running: null } }
		if (!mayHaveMovedChain(payload.outcome)) return next
		// The write may have moved the account's reverse record, so the bar's line is read again beside the tab's own re-read; its origin keeps it off the name box and off the three tabs, whose subject is the name the reader is working on.
		const target = primaryTargetShown(next.primary.read)
		return chainReadStarts(next, [
			(started) => primaryReadStart(started, target),
			(started) => connectedNameReadStarted(started, 'refresh'),
		])
	}
	// The record editor's re-read asks for what its own slice holds, so the submit above the strip is the only control that moves that subject.
	// The Renew and Reverse tabs draw no re-read of their own, and each sentence that points at one names the page's single submit instead.
	// It is also the one re-read control left on the page, so its precondition is written here: a read started while a flow owns the send slot would move its slice's epoch out from under that flow's abort, and the control answers the state unchanged.
	const recordsRefresh = (state: State): Dispatchable<State> => {
		if (isSendInFlight(state.tx)) return state
		return recordsReadStarted(state)
	}
	// One name entry above the tabs, so one submit is what starts every tab's read: the name is validated once, stored in each tab's slice, and each start below moves that tab's epoch, so an answer to the round before is dropped rather than installed.
	// Whether this submit reads the name at all, and which sentence it raises when it does not, is `entrySubmit`'s one answer: the connect-time fill asks the same function, so a refusal added here cannot leave a fill writing a name whose submit would announce it.
	// The entry's draft is written by `nameChanged` alone, so the name stays in the field after the submit.
	const nameSubmitted = (state: State): Dispatchable<State> => {
		if (isSendInFlight(state.tx)) return state
		const answer = entrySubmit(state.nameEntry.draft)
		if (answer.status === 'refused' && answer.place === 'entry') return nameEntryError(state, answer.error)
		// The Renew tab takes a name only when its own read can answer for it: a subname is refused into that tab's error here, before the slice names it, so the figures on screen stay the ones the name they were read for has, and the entry that no longer holds that name refuses the renewal.
		const renewalRefusal = answer.status === 'refused' ? answer.error : null
		const name = answer.name
		const named: State = {
			...state,
			nameEntry: { ...state.nameEntry, error: null, submitted: name },
			renewal: renewalRefusal === null ? { ...state.renewal, subject: { name, system: answer.system }, draftError: null } : { ...state.renewal, draftError: renewalRefusal },
			records: { ...clearedRecordsForm(state.records), name },
			primary: { ...state.primary, error: null },
		}
		const target: PrimaryTargetRequest = { system: answer.system, name }
		const primaryStart: ReadStarter = (started) => primaryReadStart(started, target)
		const starts: readonly ReadStarter[] = renewalRefusal === null ? [renewalReadStarted, recordsReadStarted, primaryStart] : [recordsReadStarted, primaryStart]
		return chainReadStarts(named, starts)
	}
	// Typing in the entry moves the draft and drops the refusal beside it: no read starts and none is cancelled, because every tab shows the name its own last read answered.
	// An edit while a flow holds the send slot is refused exactly as the submit is, because each tab derives the target it displays and the refusal beside its controls from this draft, and the transaction or save queue in flight was planned from the name the draft held: the view disables the field for the same reason, so no keystroke can land where the store would drop it.
	const nameChanged = (state: State, payload: Event): State => {
		if (isSendInFlight(state.tx)) return state
		const value = readInputValue(payload)
		if (value === null) return state
		return { ...state, nameEntry: { ...state.nameEntry, draft: value, error: null }, renewal: renewalNameRefusalCleared(state.renewal) }
	}
	// Selecting a tab moves the one pointer and nothing else: no read, no draft, no epoch, so switching mid-send changes which panel is on screen and nothing about what is in flight.
	const tabSelected = (state: State, payload: TabSelectedPayload): State => {
		if (payload.tab === state.activeTab) return state
		return { ...state, activeTab: payload.tab }
	}
	// The tab strip's keyboard navigation is the ARIA tabs pattern: Left and Right (and Up and Down where a reader expects them) move between adjacent tabs and wrap, Home and End jump to the ends, and the tab that becomes selected is the one a Tab press reaches next.
	// Focus is an effect rather than part of the view, because hyperapp does not move focus when it re-renders, and a selected tab left unfocused would strand a keyboard reader on a button that is no longer a tab stop.
	// A modified key is the browser's or the platform's, so it is dropped here rather than stolen from a shortcut.
	const tabKeyPressed = (state: State, payload: Event): Dispatchable<State> => {
		if (holdsModifier(payload)) return state
		const key = readEventKey(payload)
		if (key === null) return state
		const next = neighbouringTab(key, state.activeTab)
		if (next === null) return state
		// The strip consumes the key: an arrow or Home with no handler beside it scrolls the page, which would move the reading position out from under the tab a reader just chose.
		payload.preventDefault()
		const focus: Effect<State> = [focusTab, next]
		if (next === state.activeTab) return [state, focus]
		return [{ ...state, activeTab: next }, focus]
	}
	// A tab selected by the keyboard has to be the focus a keyboard reader lands on, and moving focus is the one effect the tab strip needs: the store names the tab and the injected port moves the focus, so no action touches the document.
	const focusTab: Effecter<State, TabName> = (_dispatch, props) => {
		deps.focusTab(props)
	}
	// The same seam for the name box, which is where a reader whose control left the page goes on from.
	const focusNameEntry: Effecter<State, undefined> = () => {
		deps.focusNameEntry()
	}
	// The entry has no `<form>`, because the page's policy refuses one, so Enter in the field is this action's to catch: it submits exactly what the button submits.
	const nameEntryKeyPressed = (state: State, payload: Event): Dispatchable<State> => (readEventKey(payload) === 'Enter' ? nameSubmitted(state) : state)
	return {
		connect,
		disconnect,
		accountsChanged,
		chainChanged,
		walletDisconnected,
		walletLoaded,
		walletFailed,
		nameChanged,
		nameSubmitted,
		nameEntryKeyPressed,
		tabSelected,
		tabKeyPressed,
		renewalYearsChanged,
		renewalReadLoaded,
		renewalReadFailed,
		renewalApproveSubmitted,
		renewalRenewSubmitted,
		renewalAborted,
		renewalSettled,
		recordsRefresh,
		recordsReadLoaded,
		recordsReadFailed,
		recordsValueChanged,
		recordsCustomTextKeyChanged,
		recordsCustomCoinTypeChanged,
		recordsCustomTextAdded,
		recordsCustomCoinAdded,
		recordsSaveSubmitted,
		recordsRecordSaved,
		recordsWriteAborted,
		recordsWriteSettled,
		primaryReadLoaded,
		primaryReadFailed,
		primaryAddressSubmitted,
		primarySubmitted,
		primaryClearSubmitted,
		primaryWriteAborted,
		primaryWriteSettled,
		connectedNameReadLoaded,
		connectedNameReadFailed,
		txSignatureUnanswered,
		txStepSent,
	}
}

export type AppActions = ReturnType<typeof createActions>

// Where a key moves the selection: the neighbour wraps, because a strip of three tabs has no reason to stop at either end, and a key that means nothing on a tab strip answers `null`.
function neighbouringTab(key: string, active: TabName): TabName | null {
	const index = TAB_ORDER.indexOf(active)
	switch (key) {
		case 'ArrowLeft':
		case 'ArrowUp':
			return TAB_ORDER[(index - 1 + TAB_ORDER.length) % TAB_ORDER.length] ?? null
		case 'ArrowRight':
		case 'ArrowDown':
			return TAB_ORDER[(index + 1) % TAB_ORDER.length] ?? null
		case 'Home':
			return TAB_ORDER[0] ?? null
		case 'End':
			return TAB_ORDER[TAB_ORDER.length - 1] ?? null
		default:
			return null
	}
}

// The account and the provider a read or a send goes through: the wallet's own, and only while it is connected to mainnet with a provider injected.
// Every starter asks this, and a tab with no wallet is left to its own gate rather than to an error.
function connectedContext(state: State): { readonly account: Address; readonly provider: InjectedProvider } | null {
	const wallet = state.wallet
	if (!isWalletReadable(wallet)) return null
	if (state.provider === null) return null
	return { account: wallet.account, provider: state.provider }
}

// A send also needs the page's one send slot to be free: that is the send starters' precondition, and no read starter holds it, because a read holds no transaction and a flow in flight cannot be moved by one.
function sendContext(state: State): { readonly account: Address; readonly provider: InjectedProvider } | null {
	if (isSendInFlight(state.tx)) return null
	return connectedContext(state)
}

// One submit starts a read for each tab, and each start is handed the state the one before it answered, so a start that refused (no connected wallet, no name to read, a subname renewal cannot take) leaves the next one the state it was given.
// A start that began a round contributes that round's effect and a start that began none contributes nothing, so a submit that could start no round at all answers the state alone.
function chainReadStarts(state: State, starts: readonly ReadStarter[]): ReadStart {
	const effects: Effect<State>[] = []
	let current = state
	for (const start of starts) {
		const answer = start(current)
		if (!Array.isArray(answer)) {
			current = answer
			continue
		}
		const [next, ...started] = answer
		current = next
		effects.push(...started)
	}
	return effects.length === 0 ? current : [current, ...effects]
}

// Every step of a plan whose panel names no step is recorded as `other`: the `.eth` renewal records its own roles, and a flow that names no step still records how many transactions went to the wallet, because the sentence for an unanswered prompt names what it already holds.
function otherStepRoles(steps: readonly TxStep[]): SentSteps {
	return steps.map(() => 'other')
}

// The step a `send-unreported` failure stopped at is the one step of a flow that no report recorded a role for, so the runner reads it from the plan it sent: the report records every step whose hash came back, and every other failure interrupted no step of its own.
function unreportedStepOf(outcome: TxOutcome, roles: SentSteps): TxStepRole | null {
	if (outcome.status !== 'failed' || outcome.failedStep !== 'send-unreported') return null
	return roles[outcome.hashes.length] ?? null
}

// The freshness rule the single-record save already followed, asked again immediately before each transaction of the queue: the rows on screen belong to one store, and a resolver that moved since they were read would receive a record for a name that no longer points there.
// Whether the store can have moved at all is the store's own answer: only an `.eth` store is a resolver the registry points at, and `.gwei` keeps its records in the contract that holds the name.
async function storeMovedSinceRead(store: RecordStore, client: ChainClient, hasSent: boolean): Promise<AppError | null> {
	const identity = recordStoreIdentity(store)
	if (identity.kind === 'fixed') return null
	const current = await readResolver(identity.node, client)
	if (!current.ok) return current.error
	if (current.value !== null && sameAddress(current.value, identity.resolver)) return null
	const message = hasSent ? `The resolver this name reports changed since these values were read, so the records still in the queue were not sent. ${RECORDS_REREAD_LABEL} and try again.` : `The resolver this name reports changed since these values were read, so nothing was sent. ${RECORDS_REREAD_LABEL} and try again.`
	return { kind: 'input', field: 'resolver', message }
}

// A queue that stopped at the third record still sent the two before it, and this is how its outcome carries them: a settlement that reported only the failing step would tell the user nothing reached the chain.
// `busy` carries no hash list of its own, so a queue that already mined a record cannot fold them into it: it reports them in the failure the store derives from `busy` anyway, whose sentence then names what did reach the chain.
function withEarlierHashes(outcome: TxOutcome, earlier: readonly Hex[]): TxOutcome {
	if (outcome.status === 'busy') return earlier.length === 0 ? outcome : { status: 'failed', hashes: earlier, error: busyOutcomeError(true), failedStep: 'before-send' }
	const hashes = [...earlier, ...outcome.hashes]
	switch (outcome.status) {
		case 'confirmed':
			return { status: 'confirmed', hashes }
		case 'reverted':
			return { status: 'reverted', hashes, reason: outcome.reason }
		case 'rejected':
			return { status: 'rejected', hashes }
		case 'failed':
			return { status: 'failed', hashes, error: outcome.error, failedStep: outcome.failedStep }
		case 'unconfirmed':
			return { status: 'unconfirmed', hashes }
		case 'replaced':
			return { status: 'replaced', hashes }
		case 'stale':
			return { status: 'stale', hashes }
	}
}

// One sentence per fact: a slot already taken sends nothing at all, while a queue that mined a record before the slot was taken sent those records and has to say so.
function busyOutcomeError(sentEarlier: boolean): AppError {
	return {
		kind: 'unsupported',
		what: sentEarlier ? 'Another transaction from this page was already in flight, so the records still in the queue were not sent.' : 'Another transaction from this page was already in flight, so this one sent nothing.',
	}
}

// A flow the store has already superseded cannot overwrite the state that superseded it, but it cannot be dropped either: the slot stays `stopping` until its executor reports back, and then the flow settles with the hashes it mined.
// A `stale` outcome is the executor confirming it stopped before its next step, so the store reports the supersede with whatever reached the chain; every other outcome is the flow's own answer, reported as it stands.
function settleFlow(state: State, flow: TxFlow, epoch: number, outcome: TxOutcome, unreportedStep: TxStepRole | null): State | null {
	if (epoch === state.tx.epoch) return { ...state, tx: txStateForOutcome(flow, epoch, outcome, submittedStepsOf(state.tx), unreportedStep) }
	if (state.tx.status !== 'stopping' || state.tx.flow !== flow || state.tx.stoppedEpoch !== epoch) return null
	const stoppedAt = state.tx.epoch
	if (outcome.status !== 'stale') return { ...state, tx: txStateForOutcome(flow, stoppedAt, outcome, submittedStepsOf(state.tx), unreportedStep) }
	return { ...state, tx: { status: 'superseded', epoch: stoppedAt, flow, cause: state.tx.cause, hashes: outcome.hashes, sentSteps: submittedStepsOf(state.tx) } }
}

// A flow that stops before it sends anything releases the send slot, including a flow the store has already superseded.
// No executor ran for it, so no transaction of it can be mined, and leaving the slot taken would block every later send for good.
function releaseStoppedFlow(state: State, flow: TxFlow, epoch: number): State {
	if (state.tx.status !== 'stopping' || state.tx.flow !== flow || state.tx.stoppedEpoch !== epoch) return state
	return { ...state, tx: { status: 'superseded', epoch: state.tx.epoch, flow, cause: state.tx.cause, hashes: [], sentSteps: [] } }
}

// `busy` alone returns no hashes, because it is the one outcome that never started, so nothing was sent for it to report.
function outcomeHashes(outcome: TxOutcome): readonly Hex[] {
	return outcome.status === 'busy' ? [] : outcome.hashes
}

// A cancellation, a failure, or a stale outcome moved the chain only if it mined a step first, which is why those ask the hashes.
function mayHaveMovedChain(outcome: TxOutcome): boolean {
	switch (outcome.status) {
		case 'confirmed':
		case 'reverted':
		case 'unconfirmed':
		case 'replaced':
			return true
		case 'rejected':
		case 'failed':
		case 'stale':
			return outcomeHashes(outcome).length > 0
		case 'busy':
			return false
	}
}

// Every outcome settles the slice: a status the store cannot derive (an unreachable `busy`, a `stale` the store disagrees with) becomes a failure naming what happened rather than `null`, because leaving `tx` pending would block every send button for good.
function txStateForOutcome(flow: TxFlow, epoch: number, outcome: TxOutcome, sentSteps: SentSteps, unreportedStep: TxStepRole | null): TxState {
	switch (outcome.status) {
		case 'confirmed':
			return { status: 'confirmed', epoch, flow, hashes: outcome.hashes, sentSteps }
		case 'reverted':
			return { status: 'reverted', epoch, flow, hashes: outcome.hashes, reason: outcome.reason, sentSteps }
		case 'rejected':
			// A cancellation arrives at a signature prompt, so every hash it carries is a step whose receipt was confirmed before the flow asked for the next one; the record still names which step that was.
			return { status: 'rejected', epoch, flow, hashes: outcome.hashes, sentSteps }
		case 'failed':
			// The class decides which member of the union models it: only `send-unreported` interrupted a step that reached the wallet, so only it names one.
			return outcome.failedStep === 'send-unreported'
				? { status: 'failed', epoch, flow, hashes: outcome.hashes, sentSteps, error: outcome.error, failedStep: 'send-unreported', unreportedStep }
				: { status: 'failed', epoch, flow, hashes: outcome.hashes, sentSteps, error: outcome.error, failedStep: outcome.failedStep }
		case 'unconfirmed':
			return { status: 'unconfirmed', epoch, flow, hashes: outcome.hashes, sentSteps }
		case 'replaced':
			// A same-nonce transaction took this one's place, so the step did not land and there is nothing left to wait for: reporting it as an unconfirmed receipt would describe a wait that never happened.
			return { status: 'replaced', epoch, flow, hashes: outcome.hashes, sentSteps }
		case 'busy':
			return {
				status: 'failed',
				epoch,
				flow,
				hashes: [],
				sentSteps: [],
				error: busyOutcomeError(false),
				failedStep: 'before-send',
			}
		case 'stale':
			// A superseded flow settles through `settleFlow` with the cause that stopped it, so a `stale` outcome arriving for the current epoch means the store and the executor disagreed.
			return {
				status: 'failed',
				epoch,
				flow,
				hashes: outcome.hashes,
				sentSteps,
				error: { kind: 'unsupported', what: 'Your wallet changed while this transaction was in progress, so its remaining transactions were not sent.' },
				failedStep: 'receipt-unknown',
			}
	}
}

function renewalDraftError(state: State, error: AppError): State {
	return { ...state, renewal: { ...state.renewal, draftError: error } }
}

// A refusal's own figures replace the answer of the same system and leave every other answer alone: the read on screen may be for another name, and a `.eth` abort carries no price, so the quote it leaves in place is the one the user is being asked about.
function installedRenewalAnswer(read: RenewalRead, fresh: RenewalFreshAnswer): RenewalRead {
	if (read.status !== 'loaded') return read
	const answer = read.answer
	if (fresh.kind === 'eth') {
		if (answer.kind !== 'eth') return read
		return { status: 'loaded', blockNumber: fresh.blockNumber, answer: { kind: 'eth', info: answer.info, usdc: fresh.usdc } }
	}
	return { status: 'loaded', blockNumber: fresh.blockNumber, answer: { kind: 'gwei', info: fresh.info, balanceWei: fresh.balanceWei } }
}

function recordsError(state: State, error: AppError): State {
	return { ...state, records: { ...state.records, draftError: error, notice: null } }
}

// The payload carries the epoch its guard compares, so the read the store keeps is rebuilt from the payload's fields alone: the epoch stays the slice's field, as it is for the renewal and the primary read.
function loadedRecordsRead(payload: RecordsReadLoadedPayload): LoadedRecordsRead {
	if (payload.system === 'eth') {
		return { status: 'loaded', system: 'eth', blockNumber: payload.blockNumber, node: payload.node, permission: payload.permission, ownership: payload.ownership, inheritedResolver: payload.inheritedResolver, values: payload.values }
	}
	return { status: 'loaded', system: 'gwei', blockNumber: payload.blockNumber, permission: payload.permission, values: payload.values }
}

// The two kinds of change that write a name's own record, as opposed to the clear that writes the account's reverse record alone.
type TargetedChange = Extract<PrimaryChange, { readonly target: PrimaryTarget }>

// The write's steps as the chain stands now: the first step is the name's own ETH address record written through the store the same read answered, and a set carries the token id that read answered.
// The target is the answer the click's own read gave, so a resolver the name points at now is the store this writes through and never the one the panel read named.
// Nothing here reads the name a second time: the refusals a `.gwei` name earns are `freshStepRefusal`'s, which has already refused an inactive one, and its token id is a field of the target, so a second status read could only agree with an answer this already holds or disagree with the panel.
function primaryTargetSteps(change: TargetedChange, fresh: PrimaryTarget, wallet: Address): Result<readonly TxStep[], AppError> {
	if (change.kind === 'address') {
		const store = addressStepStore(fresh)
		if (!store.ok) return store
		const plan = planPrimaryAddress({ store: store.value, address: wallet })
		if (!plan.ok) return { ok: false, error: { kind: 'input', field: plan.error.field, message: plan.error.message } }
		return plan
	}
	if (fresh.system === 'eth') return planEthPrimaryName({ name: fresh.name })
	return planGweiPrimaryName({ tokenId: fresh.tokenId })
}

// The reverse step and the clear both rewrite the account's own reverse record, so both are checked against the name the account shows now: a name set since this tab read one is never overwritten or cleared blind.
async function movedPrimaryName(wallet: Address, displayed: PrimaryName, system: PrimaryNameSystem, client: ChainClient): Promise<AppError | null> {
	const current = system === 'gwei' ? await readGweiPrimaryName(wallet, client) : await readEthPrimaryName(wallet, client)
	if (!current.ok) return current.error
	return samePrimaryName(current.value, displayed) ? null : primaryMovedError()
}

// Two answers are the same primary name when they name the same name, and two unset answers only when they say the same thing: a name this app cannot confirm and an account with no name are different facts, and the panel has shown the user one of them.
// A `disconnected` answer names the name the account's reverse record holds, so two of them are the same only when that name is: a record rewritten to another name since this tab read one is the change the guard exists for.
function samePrimaryName(left: PrimaryName, right: PrimaryName): boolean {
	if (left.status === 'set' && right.status === 'set') return left.name === right.name
	if (left.status !== 'unset' || right.status !== 'unset') return false
	if (left.reason !== right.reason) return false
	const leftName = left.reason === 'disconnected' ? left.name : null
	const rightName = right.reason === 'disconnected' ? right.name : null
	return leftName === rightName
}

// The name the user saw is not the name the account holds now, so this write would replace a name nobody chose at this panel; the unconfirmed case is told apart by saying no name, because a name this app cannot confirm is never printed.
function primaryMovedError(): AppError {
	return { kind: 'input', field: 'name', message: 'The primary name your account shows changed since this tab read it, so nothing was sent. Read the primary name again. Then set the name you want.' }
}

function primaryError(state: State, error: PrimaryRefusal): State {
	return { ...state, primary: { ...state.primary, error } }
}

// The entry's one refusal channel: a name-level sentence belongs beside the box, and no tab's slice is written, because nothing was read.
function nameEntryError(state: State, error: AppError): State {
	return { ...state, nameEntry: { ...state.nameEntry, error } }
}

// The Renew tab's refusal about the name is a submit's answer about the name the box held then, so moving the box drops it: left standing, it would refuse a name no control holds any more.
// The panel's other refusals stay, because a period the years validator rejected or a balance a send could not cover is about the field that still holds its draft and is not answered by the name at all.
function renewalNameRefusalCleared(renewal: RenewalState): RenewalState {
	const error = renewal.draftError
	if (error === null || error.kind !== 'input' || error.field !== 'name') return renewal
	return { ...renewal, draftError: null }
}

// The target the re-read a settlement starts asks about: the one the read answered for, so a write's own re-read repeats the name the panel showed rather than being redirected by whatever the box holds by the time the write confirms.
function primaryTargetShown(read: PrimaryRead): PrimaryTargetRequest | null {
	if (read.status !== 'loaded' || read.target === null) return null
	return { system: read.target.system, name: read.target.name }
}

function hasRecordField(entries: readonly RecordEntry[], field: RecordField): boolean {
	const key = recordFieldKey(field)
	return entries.some((entry) => recordFieldKey(entry.field) === key)
}

function recordChanges(entries: readonly RecordEntry[]): Result<readonly RecordChange[], AppError> {
	for (const entry of entries) {
		const canonical = canonicalRecordValue(entry.field, entry.draft)
		if (!canonical.ok) {
			return {
				ok: false,
				error: {
					kind: 'input',
					field: recordFieldKey(entry.field),
					message: `${recordFieldPhrase(entry.field)}: ${canonical.error.message}`,
				},
			}
		}
	}
	const changes = diffRecords(entries)
	if (!changes.ok) return { ok: false, error: { kind: 'input', field: changes.error.field, message: changes.error.message } }
	return { ok: true, value: changes.value }
}

// A form field's name and value, narrowed structurally rather than by class: the event is untrusted input and the store is exercised outside a browser too.
function readInputTarget(event: Event): { readonly name: string; readonly value: string } | null {
	const target: unknown = event.target
	if (typeof target !== 'object' || target === null) return null
	const value: unknown = Reflect.get(target, 'value')
	const name: unknown = Reflect.get(target, 'name')
	if (typeof value !== 'string' || typeof name !== 'string') return null
	return { name, value }
}

function currentChainId(wallet: WalletState): bigint | null {
	return wallet.status === 'connected' || wallet.status === 'wrong-network' ? wallet.chainId : null
}

function currentAccount(wallet: WalletState): Address | null {
	return wallet.status === 'connected' || wallet.status === 'wrong-network' ? wallet.account : null
}

function readInputValue(event: Event): string | null {
	const target: unknown = event.target
	if (typeof target !== 'object' || target === null || !('value' in target)) return null
	const value: unknown = Reflect.get(target, 'value')
	return typeof value === 'string' ? value : null
}

function readEventKey(event: Event): string | null {
	const key: unknown = Reflect.get(event, 'key')
	return typeof key === 'string' ? key : null
}

// A modifier key changes what an arrow or Home press means, so a press carrying one is left to the browser.
function holdsModifier(event: Event): boolean {
	return Reflect.get(event, 'altKey') === true || Reflect.get(event, 'ctrlKey') === true || Reflect.get(event, 'metaKey') === true
}
