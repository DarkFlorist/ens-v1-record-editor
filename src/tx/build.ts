import { encodeCall, ethRenewerV1, gweiNameNft, gweiReverse, multicall3, reverseRegistrar, usdc } from '../eth/abi.js'
import { hexToBytes } from '../eth/hex.js'
import type { Address, Hex } from '../ens/addresses.js'
import { ENS_V1_REVERSE_REGISTRAR, ETH_RENEWER_V1, GWEI_NAME_NFT, MULTICALL3, USDC, ZERO_BYTES32 } from '../ens/addresses.js'
import { sameAddress } from '../ens/addresses.js'
import { recordWriteRequest } from '../ens/record-store.js'
import type { RecordStore } from '../ens/record-store.js'
import type { RecordChange, RecordFieldKey } from '../ens/records.js'
import { ETH_ADDRESS_FIELD, recordFieldKey } from '../ens/records.js'
import type { Result } from '../result.js'

// The steps are sent one at a time in this order, so nothing else is needed to drive or to audit a plan.
export type TxStep = {
	readonly to: Address
	readonly data: Hex
	readonly valueWei: bigint
}

// The store records the role of each step it hands to the wallet, because the plan behind it is gone by the time an outcome is on screen: a settlement starts a re-read, so no view can ask the chain what the flow submitted.
export type TxStepRole = 'approval' | 'other'

export type TxBuildError = {
	readonly kind: 'input'
	readonly field: 'name' | 'duration' | 'balance' | 'quote' | 'records'
	readonly message: string
}

const MAX_UINT256_UNITS = 2n ** 256n - 1n

export const SECONDS_PER_RENEWAL_YEAR = 31_536_000n

export const MIN_RENEWAL_YEARS = 1

// The app's own ceiling, not the contract's (it only enforces a one-second minimum).
// Every year multiplies the amount the approval grants and the price a mistyped name pulls, so the form offers a range a person can read at a glance rather than the whole uint64.
export const MAX_RENEWAL_YEARS = 10

// Invalid counts are refused here rather than clamped, so a mistyped figure never silently becomes a different renewal.
export function renewalYears(years: number): Result<number, TxBuildError> {
	if (!Number.isInteger(years) || years < MIN_RENEWAL_YEARS || years > MAX_RENEWAL_YEARS) {
		return failure('duration', `Type a whole number of years from ${MIN_RENEWAL_YEARS.toString()} to ${MAX_RENEWAL_YEARS.toString()}.`)
	}
	return { ok: true, value: years }
}

export function renewalDurationSeconds(years: number): Result<bigint, TxBuildError> {
	const validated = renewalYears(years)
	if (!validated.ok) return validated
	return { ok: true, value: BigInt(validated.value) * SECONDS_PER_RENEWAL_YEAR }
}

// A years field holds one or two digits, and every rule about the count is `renewalYears`'s: the parse lives here so the action that accepts a typed period and the decision that refuses a renewal read the same draft the same way.
export function renewalYearsFromDraft(draft: string): Result<number, TxBuildError> {
	const text = draft.trim()
	return renewalYears(/^[0-9]{1,2}$/.test(text) ? Number(text) : Number.NaN)
}

// A renewal adds to the expiry the name already has, never to the current time: a name renewed inside its grace period ends at expiry plus the period (docs/RESEARCH.md, section 12).
export function renewedExpirySeconds(expirySeconds: bigint, durationSeconds: bigint): bigint {
	return expirySeconds + durationSeconds
}

// The approval is the quoted price and nothing above it, so the figure the wallet is asked to grant is the figure the panel printed.
// The renewal contract pulls its own price at execution (docs/RESEARCH.md, section 2.2), so a price the chain has moved to makes the renewal revert against that allowance rather than taking a larger one: the app sends the price it showed, and a price change between the quote and the transaction mining makes the renewal fail rather than overcharge.
// A standing allowance larger than the quote would let the contract pull more than the page showed, so the approval is planned whenever the standing allowance differs from the quote, capping it at the quoted amount.
export type ApproveRequirement = {
	readonly isNeeded: boolean
	readonly amountUnits: bigint
}

export function approveRequirement(quoteUnits: bigint, allowanceUnits: bigint): ApproveRequirement {
	return { isNeeded: allowanceUnits !== quoteUnits, amountUnits: quoteUnits }
}

export type EthApprovalPlanInput = {
	readonly quoteUnits: bigint
	readonly allowanceUnits: bigint
}

// The approval is the whole of what its own press sends, so it is planned on its own: the same `approve` the renewal's former combined plan built, capped to the same quote, and no step beside it.
// A standing allowance that already covers the quote plans nothing, and the flow that asked then sends nothing at all.
export function planEthApproval(input: EthApprovalPlanInput): Result<readonly TxStep[], TxBuildError> {
	if (input.quoteUnits <= 0n) return failure('quote', 'The renewal was quoted at zero, so there is nothing to approve.')
	const requirement = approveRequirement(input.quoteUnits, input.allowanceUnits)
	if (!requirement.isNeeded) return { ok: true, value: [] }
	// A bounded approval is the point: an unlimited allowance leaves a standing grant the user cannot see.
	if (requirement.amountUnits >= MAX_UINT256_UNITS) {
		return failure('quote', 'The quoted price is larger than any real token amount, so no bounded approval can be planned.')
	}
	return { ok: true, value: [approvalStep(requirement.amountUnits)] }
}

// One name and one period are the whole form, so the plan carries one request and there is no list here to fill: the calldata is one `renew`, which is what this app has dry-run against mainnet.
// The application never plans an approval here: the reader pressed Renew against an allowance the read showed covering the quote, so this plan spends an allowance that is already standing and never grants one.
export type EthRenewalPlanInput = {
	readonly label: string
	readonly durationSeconds: bigint
	readonly quoteUnits: bigint
	readonly balanceUnits: bigint
}

export function planEthRenewal(input: EthRenewalPlanInput): Result<readonly TxStep[], TxBuildError> {
	const problem = validateRequest(input.label, input.durationSeconds)
	if (problem !== null) return { ok: false, error: problem }
	if (input.quoteUnits <= 0n) return failure('quote', 'The renewal was quoted at zero, so no renewal can be planned.')

	// Enough USDC to pay the quoted price is enough to renew: the contract pulls its own price, so the quote is the precondition.
	// A balance that cannot cover it is a fact about the wallet rather than about the price, and it is refused here before anything is signed.
	if (input.balanceUnits < input.quoteUnits) {
		return failure('balance', 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.')
	}

	return { ok: true, value: [renewalStep(input.label, input.durationSeconds)] }
}

// The step roles are read off the plan the flow actually sends rather than from a decision a panel rendered earlier, so the record and the transaction cannot disagree about which step was the approval: the approval is the one step addressed to the USDC token, and every other step of an `.eth` renewal is the renewal itself.
export function ethRenewalStepRoles(steps: readonly TxStep[]): readonly TxStepRole[] {
	return steps.map((step) => (sameAddress(step.to, USDC) ? 'approval' : 'other'))
}

// `NameNFT` charges its tier fee once per 365-day `renew`, so a renewal costs the fee multiplied by the periods and adds that many periods to the expiry.
export type GweiRenewalTerms = {
	readonly years: number
	readonly feeWei: bigint
	readonly costWei: bigint
	readonly durationSeconds: bigint
}

export function gweiRenewalTerms(feeWei: bigint, years: number): Result<GweiRenewalTerms, TxBuildError> {
	const duration = renewalDurationSeconds(years)
	if (!duration.ok) return duration
	return { ok: true, value: { years, feeWei, costWei: feeWei * BigInt(years), durationSeconds: duration.value } }
}

export type GweiRenewalPlanInput = {
	readonly tokenId: bigint
	readonly terms: GweiRenewalTerms
	readonly balanceWei: bigint
}

// `renew(uint256)` adds 365 days per call, so a multi-year renewal is one call per period, and one `Multicall3` transaction carries them all.
// `allowFailure` is false: a partial renewal would leave the name on a shorter expiry than the user asked for (docs/RESEARCH.md, section 6).
// The balance verdict belongs to the plan because the wallet would otherwise refuse the batch, or the chain would revert it after the gas was paid.
export function planGweiRenewal(input: GweiRenewalPlanInput): Result<readonly TxStep[], TxBuildError> {
	if (input.tokenId <= 0n) return failure('name', 'A .gwei name has no token id, so it cannot be renewed.')
	if (input.terms.costWei <= 0n) return failure('quote', 'The .gwei renewal fee is zero, so no renewal can be planned.')
	if (input.balanceWei < input.terms.costWei) {
		return failure('balance', 'Your wallet holds less ETH than this renewal costs, so it would revert. Add ETH to your account first.')
	}

	// The terms are spent as they were handed over rather than worked out again here: `getFee` is `pure`, so the fee the panel read cannot differ from the one the contract charges when the batch lands (docs/RESEARCH.md, section 13), and the value this plan carries is the price the user was shown.
	const callData = hexToBytes(encodeCall(gweiNameNft.renew, input.tokenId))
	const calls: Multicall3Call[] = []
	for (let period = 0; period < input.terms.years; period += 1) {
		calls.push({ target: GWEI_NAME_NFT, allowFailure: false, value: input.terms.feeWei, callData })
	}

	return {
		ok: true,
		value: [{ to: MULTICALL3, data: encodeCall(multicall3.aggregate3Value, calls), valueWei: input.terms.costWei }],
	}
}

export type RecordsWritePlanInput = {
	readonly store: RecordStore
	readonly changes: readonly RecordChange[]
}

// One record change and the transaction that writes it: the calldata the wallet is asked for and the record the status line names come from this one list, so no second order has to agree with it by construction.
export type RecordWrite = {
	readonly change: RecordChange
	readonly key: RecordFieldKey
	readonly step: TxStep
}

export type RecordsWritePlan = {
	readonly writes: readonly RecordWrite[]
}

// One step per changed record, in the order the rows were diffed: the queue a settlement is reported against is this plan, so which record a transaction was for is decided here and nowhere else.
// Neither store can write several records in one call — the `.eth` resolver's `multicall` is not used, and `NameNFT` has none — so a step is always exactly one record.
export function planRecordsWrite(input: RecordsWritePlanInput): Result<RecordsWritePlan, TxBuildError> {
	const writes: RecordWrite[] = []
	for (const change of input.changes) {
		const call = recordWriteRequest(input.store, change)
		if (!call.ok) return failure('records', call.error.message)
		writes.push({ change, key: recordFieldKey(change.field), step: { to: call.value.to, data: call.value.data, valueWei: 0n } })
	}
	return { ok: true, value: { writes } }
}

export type PrimaryAddressPlanInput = {
	readonly store: RecordStore
	readonly address: Address
}

// The Reverse tab's first step is a record write like any other, so it is planned by the same builder the record editor's queue is: `.eth` sends `setAddr(bytes32,address)` at the name's resolver and `.gwei` sends `setAddr(uint256,address)` at `NameNFT`, each with no value.
// It answers the steps alone, because a step is the whole of what its caller sends: the record is the one field this plan is handed, so the key and the change the queue carries beside each step are no answer a caller here reads.
export function planPrimaryAddress(input: PrimaryAddressPlanInput): Result<readonly TxStep[], TxBuildError> {
	const plan = planRecordsWrite({ store: input.store, changes: [{ field: ETH_ADDRESS_FIELD, value: input.address }] })
	return plan.ok ? { ok: true, value: plan.value.writes.map((write) => write.step) } : plan
}

export type EthPrimaryNamePlanInput = {
	readonly name: string
}

// One transaction and no value: the ENSv1 reverse registrar writes the caller's own reverse record from `msg.sender`, so there is no approval to grant and nothing to batch.
export function planEthPrimaryName(input: EthPrimaryNamePlanInput): Result<readonly TxStep[], TxBuildError> {
	return { ok: true, value: [{ to: ENS_V1_REVERSE_REGISTRAR, data: encodeCall(reverseRegistrar.setName, input.name), valueWei: 0n }] }
}

export type GweiPrimaryNamePlanInput = {
	readonly tokenId: bigint
}

// `setPrimaryName` reads a token id of 0 as a clear, so one call carries both the set and the clear and the plan is a single step either way.
export function planGweiPrimaryName(input: GweiPrimaryNamePlanInput): Result<readonly TxStep[], TxBuildError> {
	return { ok: true, value: [{ to: GWEI_NAME_NFT, data: encodeCall(gweiReverse.setPrimaryName, input.tokenId), valueWei: 0n }] }
}

type Multicall3Call = {
	readonly target: Address
	readonly allowFailure: boolean
	readonly value: bigint
	readonly callData: Uint8Array
}

// USDC is a plain ERC-20, so this `approve` overwrites a smaller existing allowance in one call.
function approvalStep(amountUnits: bigint): TxStep {
	return { to: USDC, data: encodeCall(usdc.approve, { spender: ETH_RENEWER_V1, amount: amountUnits }), valueWei: 0n }
}

function renewalStep(label: string, durationSeconds: bigint): TxStep {
	const data = encodeCall(ethRenewerV1.renew, {
		request: { label, duration: durationSeconds, referrer: hexToBytes(ZERO_BYTES32) },
		paymentToken: USDC,
	})
	return { to: ETH_RENEWER_V1, data, valueWei: 0n }
}

function validateRequest(label: string, durationSeconds: bigint): TxBuildError | null {
	if (label.length === 0) return { kind: 'input', field: 'name', message: 'A renewal needs a label.' }
	if (label.includes('.')) {
		return { kind: 'input', field: 'name', message: 'The renewal contract takes one label, so pass the label rather than the full name.' }
	}
	if (durationSeconds <= 0n) {
		return { kind: 'input', field: 'duration', message: 'A renewal adds at least one second.' }
	}
	return null
}

function failure(field: TxBuildError['field'], message: string): Result<never, TxBuildError> {
	return { ok: false, error: { kind: 'input', field, message } }
}
