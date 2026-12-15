import type { Address, Hex } from '../ens/addresses.js'
import type { AppError } from '../errors.js'
import { toAppError } from '../errors.js'
import type { TxStep } from '../tx/build.js'

// Mainnet produces a block roughly every 12 seconds; a faster poll asks for an answer that cannot have changed yet.
export const RECEIPT_POLL_INTERVAL_MILLIS = 12_000

// Five minutes is 25 blocks: long enough for a congested chain, short enough to report a stuck transaction instead of leaving the flow pending indefinitely.
export const RECEIPT_TIMEOUT_MILLIS = 300_000

export type TxCallRequest = {
	readonly from: Address
	readonly to: Address
	readonly data: Hex
	readonly valueWei: bigint
	readonly blockNumber?: bigint | undefined
}

export type TxSendRequest = {
	readonly from: Address
	readonly to: Address
	readonly data: Hex
	readonly valueWei: bigint
}

export type TxReceipt = {
	readonly blockNumber: bigint
	readonly succeeded: boolean
}

export type TxExecutorPorts = {
	readonly call: (request: TxCallRequest) => Promise<Hex>
	readonly sendTransaction: (request: TxSendRequest) => Promise<Hex>
	readonly readReceipt: (hash: Hex) => Promise<TxReceipt | null>
	readonly readTransactionNonce: (hash: Hex) => Promise<bigint | null>
	readonly readTransactionCount: (account: Address) => Promise<bigint>
	readonly isCurrentEpoch: (epoch: number) => boolean
	readonly sleep: (millis: number) => Promise<void>
}

// A failure leaves one of three facts about the step the flow stopped at, and a panel's sentence turns on which one it is.
// `before-send` is a step no wallet was asked for — a dry run that would revert, an epoch probe, an abort before the signature — so no transaction of it can be mined and a panel may say it was not sent.
// `send-unreported` is a `sendTransaction` the wallet answered with something other than a hash: the request reached the wallet, which may have broadcast it, so the transaction may still be mined and nothing may claim it was not sent.
// `receipt-unknown` is a hash the wallet did report, whose receipt the failure interrupted: the transaction is out of this app's hands and whether it was mined is exactly what the failed read leaves unknown.
export type FailedStep = 'before-send' | 'send-unreported' | 'receipt-unknown'

// `reverted` is a mined failure: the transaction is on chain, gas was spent, and `reason` is what the chain said (null when it said nothing).
// `failed` means nothing was mined for the step that failed — a dry run the chain would revert, or a send or read the transport could not complete — so that step cost no gas.
// `failedStep` is what such a failure leaves established about the step it interrupted, which is what keeps a panel from stating that a transaction was not sent when the wallet may still send it.
// `hashes` holds one hash per step sent, in send order, so it is the plan's steps up to the one the flow stopped at and `hashes[i]` is step `i`.
export type TxOutcome =
	| { readonly status: 'confirmed'; readonly hashes: readonly Hex[] }
	| { readonly status: 'reverted'; readonly hashes: readonly Hex[]; readonly reason: string | null }
	| { readonly status: 'rejected'; readonly hashes: readonly Hex[] }
	| { readonly status: 'failed'; readonly hashes: readonly Hex[]; readonly error: AppError; readonly failedStep: FailedStep }
	| { readonly status: 'unconfirmed'; readonly hashes: readonly Hex[] }
	| { readonly status: 'replaced'; readonly hashes: readonly Hex[] }
	| { readonly status: 'stale'; readonly hashes: readonly Hex[] }
	| { readonly status: 'busy' }

export type TxExecutionRequest = {
	readonly from: Address
	readonly steps: readonly TxStep[]
	readonly epoch: number
}

export type TxExecutor = {
	readonly execute: (request: TxExecutionRequest) => Promise<TxOutcome>
}

type StepOutcome =
	| { readonly status: 'confirmed' }
	| { readonly status: 'reverted'; readonly reason: string | null }
	| { readonly status: 'rejected' }
	| { readonly status: 'failed'; readonly error: AppError; readonly failedStep: FailedStep }
	| { readonly status: 'unconfirmed' }
	| { readonly status: 'replaced' }
	| { readonly status: 'stale' }

type ReplacementCheck =
	| { readonly verdict: 'pending'; readonly transactionNonce: bigint | null }
	| { readonly verdict: 'settled'; readonly receipt: TxReceipt }
	| { readonly verdict: 'replaced' }
	| { readonly verdict: 'failed'; readonly error: AppError }

export function createTxExecutor(ports: TxExecutorPorts): TxExecutor {
	// `isExecuting` is this module's own contract, not a second live guard beside the store's shared send precondition in `app/state.ts`: its unit test drives two `execute` calls into overlap and expects the second to report `busy`.
	// A second flow while one is in flight would either double-spend or put two confirmation prompts behind one intent.
	let isExecuting = false

	const execute = async (request: TxExecutionRequest): Promise<TxOutcome> => {
		if (isExecuting) return { status: 'busy' }
		isExecuting = true
		try {
			return await walkSteps(ports, request)
		} finally {
			isExecuting = false
		}
	}

	return { execute }
}

async function walkSteps(ports: TxExecutorPorts, request: TxExecutionRequest): Promise<TxOutcome> {
	const hashes: Hex[] = []
	for (const step of request.steps) {
		// A flow superseded while the previous step's receipt was awaited is stopped here: the receipt wait returns on the receipt it read before it re-checks the epoch.
		const stopped = stopForEpoch(ports, request.epoch, 'before-send')
		if (stopped !== null) return withHashes(stopped, hashes)
		const blocked = await simulateStep(ports, request.from, step)
		if (blocked !== null) return withHashes(blocked, hashes)
		// The dry run is a round trip to the wallet's node, so the flow can be superseded while it is in flight: a step handed to the wallet after that would be a transaction the store has already told the user this flow will not send, and a transaction that reached the wallet cannot be unsent.
		const superseded = stopForEpoch(ports, request.epoch, 'before-send')
		if (superseded !== null) return withHashes(superseded, hashes)

		let hash: Hex
		try {
			hash = await ports.sendTransaction({ from: request.from, to: step.to, data: step.data, valueWei: step.valueWei })
		} catch (cause) {
			const error = toAppError(cause, step.to)
			// A rejection is the wallet saying it sent nothing, and every other throw comes after the request reached it: a wallet that broadcast the transaction but answered with no hash leaves this flow with no hash to follow and with a transaction that may still be mined, which is what `send-unreported` records.
			return withHashes(error.kind === 'rejected' ? { status: 'rejected' } : { status: 'failed', error, failedStep: 'send-unreported' }, hashes)
		}
		hashes.push(hash)

		// Each step is confirmed before the next is sent: the renewal must not run before the approval it depends on has landed.
		const settled = await waitForReceipt(ports, request.from, step, hash, request.epoch)
		if (settled.status !== 'confirmed') return withHashes(settled, hashes)
	}
	return { status: 'confirmed', hashes }
}

// The flow's epoch rule is a port call like the reads beside it: a probe that throws ends the flow as an outcome rather than rejecting `execute`, because a rejection here would skip the runner's settlement dispatch in `app/actions.ts` and leave the transaction pending with the send slot held.
// What the interrupted step leaves in doubt is the caller's to name, because only the caller knows whether that step had already reached the wallet.
function stopForEpoch(ports: TxExecutorPorts, epoch: number, failedStep: FailedStep): StepOutcome | null {
	try {
		return ports.isCurrentEpoch(epoch) ? null : { status: 'stale' }
	} catch (cause) {
		return { status: 'failed', error: toAppError(cause), failedStep }
	}
}

// The dry run, made immediately before the signature prompt: an allowance the approval has not granted yet, a name that left its grace period, or a token the contract refuses is caught here, before the user pays anything.
async function simulateStep(ports: TxExecutorPorts, from: Address, step: TxStep): Promise<StepOutcome | null> {
	try {
		await ports.call({ from, to: step.to, data: step.data, valueWei: step.valueWei })
		return null
	} catch (cause) {
		const error = toAppError(cause, step.to)
		return error.kind === 'rejected' ? { status: 'rejected' } : { status: 'failed', error, failedStep: 'before-send' }
	}
}

// Every failure in this wait happens after the hash was reported, so none of them may claim the transaction did not reach the chain: `receipt-unknown` is what each one leaves beside the hash.
async function waitForReceipt(ports: TxExecutorPorts, from: Address, step: TxStep, hash: Hex, epoch: number): Promise<StepOutcome> {
	let transactionNonce: bigint | null = null
	let waitedMillis = 0
	for (;;) {
		let receipt: TxReceipt | null
		try {
			receipt = await ports.readReceipt(hash)
		} catch (cause) {
			return { status: 'failed', error: toAppError(cause), failedStep: 'receipt-unknown' }
		}
		if (receipt !== null) return settleReceipt(ports, from, step, receipt)
		const stopped = stopForEpoch(ports, epoch, 'receipt-unknown')
		if (stopped !== null) return stopped

		const check = await checkReplacement(ports, from, hash, transactionNonce)
		if (check.verdict === 'settled') return settleReceipt(ports, from, step, check.receipt)
		if (check.verdict === 'replaced') return { status: 'replaced' }
		if (check.verdict === 'failed') return { status: 'failed', error: check.error, failedStep: 'receipt-unknown' }
		transactionNonce = check.transactionNonce

		if (waitedMillis >= RECEIPT_TIMEOUT_MILLIS) return { status: 'unconfirmed' }
		try {
			// A timer that cannot be set ends the flow as `failed` rather than rejecting `execute`, for the reason `stopForEpoch` gives: a rejection would skip the runner's settlement dispatch and leave the send slot held.
			await ports.sleep(RECEIPT_POLL_INTERVAL_MILLIS)
		} catch (cause) {
			return { status: 'failed', error: toAppError(cause), failedStep: 'receipt-unknown' }
		}
		waitedMillis += RECEIPT_POLL_INTERVAL_MILLIS
	}
}

async function checkReplacement(ports: TxExecutorPorts, from: Address, hash: Hex, transactionNonce: bigint | null): Promise<ReplacementCheck> {
	try {
		if (transactionNonce === null) {
			return { verdict: 'pending', transactionNonce: await ports.readTransactionNonce(hash) }
		}
		const minedCount = await ports.readTransactionCount(from)
		if (minedCount <= transactionNonce) return { verdict: 'pending', transactionNonce }
		// The account has mined a transaction at this nonce and our receipt is missing: a same-nonce transaction took its place.
		// Reading the receipt once more closes the race where ours was mined between the two reads.
		const receipt = await ports.readReceipt(hash)
		if (receipt !== null) return { verdict: 'settled', receipt }
		return { verdict: 'replaced' }
	} catch (cause) {
		return { verdict: 'failed', error: toAppError(cause) }
	}
}

// A mined revert carries no reason of its own: replaying the same call at the block that mined it asks the chain for the revert data, and `toAppError` decodes it against the step's own target, because that is the address whose custom errors the revert can carry.
async function settleReceipt(ports: TxExecutorPorts, from: Address, step: TxStep, receipt: TxReceipt): Promise<StepOutcome> {
	if (receipt.succeeded) return { status: 'confirmed' }
	try {
		await ports.call({ from, to: step.to, data: step.data, valueWei: step.valueWei, blockNumber: receipt.blockNumber })
		return { status: 'reverted', reason: null }
	} catch (cause) {
		const error = toAppError(cause, step.to)
		return { status: 'reverted', reason: error.kind === 'reverted' ? error.reason : null }
	}
}

function withHashes(outcome: StepOutcome, hashes: readonly Hex[]): TxOutcome {
	switch (outcome.status) {
		case 'confirmed':
			return { status: 'confirmed', hashes }
		case 'reverted':
			return { status: 'reverted', hashes, reason: outcome.reason }
		case 'rejected':
			return { status: 'rejected', hashes }
		case 'failed':
			// Every hash before the last had a receipt this flow read as confirmed before it asked for the next step, while the last hash is the step the failure may have interrupted: `receipt-unknown` is exactly the case where that receipt was never read, so the failure leaves that one hash in doubt as well as the step it stopped at.
			return { status: 'failed', hashes, error: outcome.error, failedStep: outcome.failedStep }
		case 'unconfirmed':
			return { status: 'unconfirmed', hashes }
		case 'replaced':
			return { status: 'replaced', hashes }
		case 'stale':
			return { status: 'stale', hashes }
	}
}
