import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bytesToHex, hexToBytes, keccak256Hex } from '../../src/eth/hex.js'
import { ENS_V1_REVERSE_REGISTRAR, ETH_RENEWER_V1, GWEI_NAME_NFT, MULTICALL3, USDC, ZERO_ADDRESS } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { namehash } from '../../src/ens/names.js'
import { ethRecordStore, gweiRecordStore } from '../../src/ens/record-store.js'
import type { RecordChange } from '../../src/ens/records.js'
import { approveRequirement, gweiRenewalTerms, planEthApproval, planEthPrimaryName, planEthRenewal, planGweiPrimaryName, planGweiRenewal, planPrimaryAddress, planRecordsWrite, renewalDurationSeconds, renewalYears, renewedExpirySeconds } from '../../src/tx/build.js'
import type { EthApprovalPlanInput, EthRenewalPlanInput, GweiRenewalTerms, RecordsWritePlan, TxBuildError, TxStep } from '../../src/tx/build.js'
import type { Result } from '../../src/result.js'

// The expected hex is built from the ABI layout by hand rather than by calling the encoder twice, so a layout change fails instead of agreeing with itself.

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const NODE = namehash('vitalik.eth')
const ONE_YEAR = 31_536_000n
const QUOTE_UNITS = 8_000_021n
const FEE_WEI = 500_000_000_000_000n
const MAX_UINT256 = 2n ** 256n - 1n
const BTC_BYTES: Hex = '0x00112233445566778899aabbccddeeff00112233'

const SET_TEXT_CALLDATA: Hex = '0x10f13a8cee6c4522aab0003e8d14cd40a6af439055fd2577951148c14b6cea9a53475835000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000a0000000000000000000000000000000000000000000000000000000000000000b636f6d2e747769747465720000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000005616c696365000000000000000000000000000000000000000000000000000000'

function word(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function addressWord(address: string): string {
	return address.slice(2).toLowerCase().padStart(64, '0')
}

function hexWord(bytes: Uint8Array): string {
	const hex = bytesToHex(bytes).slice(2)
	return hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
}

function stringTail(value: string): string {
	const bytes = new TextEncoder().encode(value)
	return word(BigInt(bytes.length)) + hexWord(bytes)
}

// This is a second copy of the selector helper in `test/unit/abi.test.ts`, which records why it does not sit beside `encodeCall`; this file needs it to compare the calldata a plan produces against the signature docs/RESEARCH.md records.
function selectorOfSignature(signature: string): string {
	return keccak256Hex(signature).slice(0, 10)
}

function positionsOf(haystack: string, needle: string): readonly number[] {
	const positions: number[] = []
	let from = 0
	for (;;) {
		const at = haystack.indexOf(needle, from)
		if (at < 0) return positions
		positions.push(at)
		from = at + needle.length
	}
}

function stepsOf(result: Result<readonly TxStep[], TxBuildError>): readonly TxStep[] {
	if (!result.ok) assert.fail(result.error.message)
	return result.value
}

// A record write plan carries the records with their steps, so a case reads the steps out of the same list the status line names them from.
function plannedSteps(result: Result<RecordsWritePlan, TxBuildError>): readonly TxStep[] {
	if (!result.ok) assert.fail(result.error.message)
	return result.value.writes.map((write) => write.step)
}

function errorOf<TValue>(result: Result<TValue, TxBuildError>): TxBuildError {
	if (result.ok) assert.fail('the plan was expected to be refused')
	return result.error
}

function termsOf(feeWei: bigint, years: number): GweiRenewalTerms {
	const terms = gweiRenewalTerms(feeWei, years)
	if (!terms.ok) assert.fail(terms.error.message)
	return terms.value
}

function approvalInput(overrides: Partial<EthRenewalPlanInput> = {}): EthRenewalPlanInput {
	return {
		label: 'vitalik',
		durationSeconds: ONE_YEAR,
		quoteUnits: QUOTE_UNITS,
		balanceUnits: 20_000_000n,
		...overrides,
	}
}

function approveInput(overrides: Partial<EthApprovalPlanInput> = {}): EthApprovalPlanInput {
	return { quoteUnits: QUOTE_UNITS, allowanceUnits: 0n, ...overrides }
}

const TEXT_CHANGE: RecordChange = { field: { kind: 'text', key: 'com.twitter' }, value: 'alice' }
const CONTENTHASH_CHANGE: RecordChange = { field: { kind: 'contenthash' }, value: '0xe30101701220' }

test('a renewal adds the period to the expiry the name already has', () => {
	const expiry = 2_463_182_776n
	assert.equal(renewedExpirySeconds(expiry, ONE_YEAR), expiry + ONE_YEAR)
	assert.equal(renewedExpirySeconds(expiry, ONE_YEAR * 3n), expiry + ONE_YEAR * 3n)
	const now = expiry + 10n * 86_400n
	assert.equal(renewedExpirySeconds(expiry, ONE_YEAR), expiry + ONE_YEAR)
	assert.notEqual(renewedExpirySeconds(expiry, ONE_YEAR), now + ONE_YEAR)
})

// The two presses of a renewal are two plans: the approval is planned on its own and carries one `approve` for the quoted figure, and nothing else.
test('an approval is one USDC approve for exactly the quoted price and no value', () => {
	const steps = stepsOf(planEthApproval(approveInput()))
	assert.equal(steps.length, 1)
	const approve = steps[0]
	assert.ok(approve !== undefined)
	assert.equal(approve.to, USDC)
	assert.equal(approve.valueWei, 0n)
	assert.equal(selectorOfSignature('approve(address,uint256)'), '0x095ea7b3')
	assert.equal(approve.data, `0x095ea7b3${addressWord(ETH_RENEWER_V1)}${word(QUOTE_UNITS)}`)
})

test('an allowance that already covers the quoted price plans no approval', () => {
	assert.deepEqual(stepsOf(planEthApproval(approveInput({ allowanceUnits: QUOTE_UNITS }))), [])
})

// An allowance above the quote is the branch that makes "never charged more than shown" true: it is approved down to the quote rather than left standing, so a plan that approved only when short would let the contract pull more than the page printed.
test('an allowance above the quote is approved down to it', () => {
	for (const allowanceUnits of [QUOTE_UNITS - 1n, QUOTE_UNITS + 1n, 10n ** 30n]) {
		const steps = stepsOf(planEthApproval(approveInput({ allowanceUnits })))
		assert.equal(steps.length, 1, 'a standing allowance that is not the quote is approved down to it')
		assert.equal(steps[0]?.data, `0x095ea7b3${addressWord(ETH_RENEWER_V1)}${word(QUOTE_UNITS)}`)
	}
})

test('a zero quote cannot be approved and no approval ever grants the uint256 maximum', () => {
	assert.equal(errorOf(planEthApproval(approveInput({ quoteUnits: 0n }))).field, 'quote')
	assert.equal(errorOf(planEthApproval(approveInput({ quoteUnits: MAX_UINT256 }))).field, 'quote')
	for (const quoteUnits of [1n, QUOTE_UNITS, 275_000_072n, 640_000_005n]) {
		for (const allowanceUnits of [0n, 1n, quoteUnits, 10n ** 30n]) {
			assert.equal(stepsOf(planEthApproval(approveInput({ quoteUnits, allowanceUnits }))).length <= 1, true)
		}
	}
})

// The renewal is planned from the price the panel printed and never carries an approval: the allowance it spends is the one the page listed as its first step, so a plan that granted one would put two transactions behind one press.
test('a renewal plan carries exactly one renew, no approval and no batch call', () => {
	const steps = stepsOf(planEthRenewal(approvalInput()))
	assert.equal(steps.length, 1)
	const renew = steps[0]
	assert.ok(renew !== undefined)
	assert.equal(renew.to, ETH_RENEWER_V1)
	assert.equal(renew.valueWei, 0n)
	const expected = `0x2d06649b${word(0x40n)}${addressWord(USDC)}${word(0x60n)}${word(ONE_YEAR)}${word(0n)}${stringTail('vitalik')}`
	assert.equal(renew.data, expected)
	assert.equal(renew.data.slice(0, 10), selectorOfSignature('renew((string,uint64,bytes32),address)'))
	assert.notEqual(renew.data.slice(0, 10), selectorOfSignature('renewBatch((string,uint64,bytes32)[],address)'))
})

test('a renewal with no label, a dotted label or no duration is refused', () => {
	assert.equal(errorOf(planEthRenewal(approvalInput({ label: '' }))).field, 'name')
	assert.equal(errorOf(planEthRenewal(approvalInput({ label: 'vitalik.eth' }))).field, 'name')
	assert.equal(errorOf(planEthRenewal(approvalInput({ durationSeconds: 0n }))).field, 'duration')
})

test('a wallet holding exactly the quoted price renews', () => {
	const steps = stepsOf(planEthRenewal(approvalInput({ balanceUnits: QUOTE_UNITS })))
	assert.equal(steps.length, 1)
	assert.equal(steps[0]?.data.slice(0, 10), selectorOfSignature('renew((string,uint64,bytes32),address)'))
})

test('a balance below the quoted price is refused as a wallet shortfall', () => {
	const error = errorOf(planEthRenewal(approvalInput({ balanceUnits: QUOTE_UNITS - 1n })))
	assert.equal(error.kind, 'input')
	assert.equal(error.field, 'balance')
	assert.match(error.message, /Your wallet holds less USDC than this renewal costs/)
	assert.doesNotMatch(error.message, /rose|moved/)
})

test('a zero quote cannot be renewed', () => {
	assert.equal(errorOf(planEthRenewal(approvalInput({ quoteUnits: 0n }))).field, 'quote')
})

// The amount an approval grants is the quote itself, so a price the contract has moved to since the quote cannot be paid from it: the renewal reverts rather than taking a larger figure than the page showed.
test('the approval equals the quoted price and no more, so a rise since the quote cannot be paid from it', () => {
	assert.deepEqual(approveRequirement(QUOTE_UNITS, 0n), { isNeeded: true, amountUnits: QUOTE_UNITS })
	assert.deepEqual(approveRequirement(QUOTE_UNITS, QUOTE_UNITS), { isNeeded: false, amountUnits: QUOTE_UNITS })

	// A larger figure is a different quote and is planned as itself: the figure approved is always the figure the plan was handed.
	const risenUnits = QUOTE_UNITS + 1n
	assert.equal(stepsOf(planEthApproval(approveInput({ quoteUnits: risenUnits })))[0]?.data, `0x095ea7b3${addressWord(ETH_RENEWER_V1)}${word(risenUnits)}`)
})

test('a three-period .gwei renewal is one Multicall3 call carrying three ordered renewals', () => {
	const terms = termsOf(FEE_WEI, 3)
	const steps = stepsOf(planGweiRenewal({ tokenId: 7n, terms, balanceWei: terms.costWei }))
	assert.equal(steps.length, 1)
	const step = steps[0]
	assert.ok(step !== undefined)
	assert.equal(step.to, MULTICALL3)
	assert.equal(step.valueWei, FEE_WEI * 3n)
	assert.equal(step.data.slice(0, 10), selectorOfSignature('aggregate3Value((address,bool,uint256,bytes)[])'))
	assert.equal(step.data.slice(10, 74), word(0x20n))
	assert.equal(step.data.slice(74, 138), word(3n))
	const renewCalldata = `5baa7509${word(7n)}`
	const renewals = positionsOf(step.data, renewCalldata)
	assert.equal(renewals.length, 3)
	assert.deepEqual(renewals, [...renewals].sort((left, right) => left - right))
	assert.equal(positionsOf(step.data, word(FEE_WEI)).length, 3)
	assert.equal(positionsOf(step.data, addressWord(GWEI_NAME_NFT)).length, 3)
	// Each call is `(address target, bool allowFailure, uint256 value, bytes callData)`, so the word after its target is the failure flag: a batch that let a call fail would report a renewal that did not happen.
	const targetWords = positionsOf(step.data, addressWord(GWEI_NAME_NFT))
	assert.equal(targetWords.length, 3)
	for (const targetAt of targetWords) {
		assert.equal(step.data.slice(targetAt + 64, targetAt + 128), word(0n))
	}
})

test('a one-period .gwei renewal is one Multicall3 call carrying one renewal', () => {
	const terms = termsOf(FEE_WEI, 1)
	const step = stepsOf(planGweiRenewal({ tokenId: 1n, terms, balanceWei: terms.costWei }))[0]
	assert.ok(step !== undefined)
	assert.equal(step.to, MULTICALL3)
	assert.equal(step.valueWei, FEE_WEI)
	assert.equal(step.data.slice(74, 138), word(1n))
	assert.equal(positionsOf(step.data, `5baa7509${word(1n)}`).length, 1)
})

test('a .gwei renewal with no name, no fee or an unpayable balance is refused', () => {
	assert.equal(errorOf(planGweiRenewal({ tokenId: 0n, terms: termsOf(FEE_WEI, 1), balanceWei: FEE_WEI })).field, 'name')
	assert.equal(errorOf(planGweiRenewal({ tokenId: 7n, terms: termsOf(0n, 1), balanceWei: 1n })).field, 'quote')
	const three = termsOf(FEE_WEI, 3)
	assert.equal(errorOf(planGweiRenewal({ tokenId: 7n, terms: three, balanceWei: three.costWei - 1n })).field, 'balance')
})

test('a .gwei period the form refuses is a value, never a throw', () => {
	for (const years of [0, 11, -1, 1.5, Number.NaN]) {
		const terms = gweiRenewalTerms(FEE_WEI, years)
		assert.equal(terms.ok, false, 'expected ' + years.toString() + ' to be refused')
		assert.equal(terms.ok === false ? terms.error.field : null, 'duration')
	}
})

test('one changed field writes a lone setter to the node resolver', () => {
	const steps = plannedSteps(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [TEXT_CHANGE] }))
	assert.equal(steps.length, 1)
	const step = steps[0]
	assert.ok(step !== undefined)
	assert.equal(step.to, RESOLVER)
	assert.equal(step.valueWei, 0n)
	assert.equal(step.data, SET_TEXT_CALLDATA)
})

test('several changed fields become one transaction per record, in the order they were diffed', () => {
	const steps = plannedSteps(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [TEXT_CHANGE, CONTENTHASH_CHANGE] }))
	assert.equal(steps.length, 2)
	const [text, contenthash] = steps
	assert.ok(text !== undefined && contenthash !== undefined)
	assert.equal(text.to, RESOLVER)
	assert.equal(text.valueWei, 0n)
	assert.equal(text.data, SET_TEXT_CALLDATA)
	assert.equal(contenthash.to, RESOLVER)
	assert.equal(contenthash.valueWei, 0n)
	assert.equal(contenthash.data, `0x304e6ade${NODE.slice(2)}${word(0x40n)}${word(6n)}${hexWord(hexToBytes('0xe30101701220'))}`)
})

test('the ETH address uses the 2-argument setAddr and a cleared one writes the zero address', () => {
	const set: RecordChange = { field: { kind: 'address', coinType: 60n }, value: WALLET }
	const written = plannedSteps(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [set] }))[0]
	assert.ok(written !== undefined)
	assert.equal(written.data, `0xd5fa2b00${NODE.slice(2)}${addressWord(WALLET)}`)

	const cleared: RecordChange = { field: { kind: 'address', coinType: 60n }, value: '' }
	const clearedStep = plannedSteps(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [cleared] }))[0]
	assert.ok(clearedStep !== undefined)
	assert.equal(clearedStep.data, `0xd5fa2b00${NODE.slice(2)}${addressWord(ZERO_ADDRESS)}`)
})

test('another coin writes its address bytes through the 3-argument setAddr', () => {
	const change: RecordChange = { field: { kind: 'address', coinType: 0n }, value: BTC_BYTES }
	const step = plannedSteps(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [change] }))[0]
	assert.ok(step !== undefined)
	const bytes = hexToBytes(BTC_BYTES)
	const expected = `0x8b95dd71${NODE.slice(2)}${word(0n)}${word(0x60n)}${word(BigInt(bytes.length))}${hexWord(bytes)}`
	assert.equal(step.data, expected)
})

test('clearing a content hash writes empty bytes', () => {
	const change: RecordChange = { field: { kind: 'contenthash' }, value: '' }
	const step = plannedSteps(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [change] }))[0]
	assert.ok(step !== undefined)
	assert.equal(step.data, `0x304e6ade${NODE.slice(2)}${word(0x40n)}${word(0n)}`)
})

test('no changed record means no transaction', () => {
	assert.deepEqual(plannedSteps(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [] })), [])
})

test('a record value that is not hex bytes is refused', () => {
	const bad: RecordChange = { field: { kind: 'contenthash' }, value: 'ipfs://not-bytes' }
	assert.equal(errorOf(planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [bad] })).field, 'records')
})

// One list carries the record and its transaction: the queue the status line names is the plan's own writes, so the two orders cannot drift apart.
test('the plan names the record each step writes, in the order the rows were diffed', () => {
	const plan = planRecordsWrite({ store: ethRecordStore(NODE, RESOLVER), changes: [TEXT_CHANGE, CONTENTHASH_CHANGE] })
	if (!plan.ok) assert.fail(plan.error.message)
	assert.deepEqual(plan.value.writes.map((write) => write.key), ['text:com.twitter', 'contenthash'])
	assert.deepEqual(plan.value.writes.map((write) => write.change), [TEXT_CHANGE, CONTENTHASH_CHANGE])
})

test('a .gwei write is one token-id setter per record, all on NameNFT and none of them payable', () => {
	const address: RecordChange = { field: { kind: 'address', coinType: 60n }, value: WALLET }
	const coin: RecordChange = { field: { kind: 'address', coinType: 0n }, value: BTC_BYTES }
	const steps = plannedSteps(planRecordsWrite({ store: gweiRecordStore(NODE), changes: [address, coin, TEXT_CHANGE, CONTENTHASH_CHANGE] }))
	assert.equal(steps.length, 4)
	for (const step of steps) {
		assert.equal(step.to, GWEI_NAME_NFT)
		assert.equal(step.valueWei, 0n)
	}
	const tokenId = BigInt(NODE)
	assert.equal(steps[0]?.data, `0xeba36dbd${word(tokenId)}${addressWord(WALLET)}`)
	assert.equal(steps[1]?.data.slice(0, 10), selectorOfSignature('setAddrForCoin(uint256,uint256,bytes)'))
	assert.equal(steps[2]?.data, `0x3fb24782${word(tokenId)}${word(0x60n)}${word(0xa0n)}${stringTail('com.twitter')}${stringTail('alice')}`)
	assert.equal(steps[3]?.data.slice(0, 10), selectorOfSignature('setContenthash(uint256,bytes)'))
})

test('the year count and the period in seconds are validated in one place', () => {
	assert.deepEqual(renewalYears(1), { ok: true, value: 1 })
	assert.deepEqual(renewalYears(10), { ok: true, value: 10 })
	for (const years of [0, 11, -1, 1.5, Number.NaN]) {
		const result = renewalYears(years)
		assert.equal(result.ok, false, `expected ${years.toString()} to be refused`)
	}
	assert.deepEqual(renewalDurationSeconds(2), { ok: true, value: ONE_YEAR * 2n })
})

test('a multi-period .gwei renewal costs the fee once per period', () => {
	assert.equal(termsOf(FEE_WEI, 1).costWei, FEE_WEI)
	assert.equal(termsOf(FEE_WEI, 3).costWei, FEE_WEI * 3n)
	assert.equal(termsOf(FEE_WEI, 3).durationSeconds, ONE_YEAR * 3n)
	assert.equal(termsOf(FEE_WEI, 3).feeWei, FEE_WEI)
})

test('an ENSv1 primary name is one setName on the reverse registrar, with no value', () => {
	const steps = stepsOf(planEthPrimaryName({ name: 'vitalik.eth' }))
	assert.equal(steps.length, 1)
	const step = steps[0]
	assert.ok(step !== undefined)
	assert.equal(step.to, ENS_V1_REVERSE_REGISTRAR)
	assert.equal(step.valueWei, 0n)
	assert.equal(step.data.slice(0, 10), selectorOfSignature('setName(string)'))
	assert.equal(step.data, `0xc47f0027${word(0x20n)}${stringTail('vitalik.eth')}`)
})

// The first of the Reverse tab's two steps is a record write, so it is planned by the same builder the record editor's queue is, through the same store, and answers the one step that store and that record produce.
test('the address step writes the ETH address record through the record store the name reads through', () => {
	const eth = stepsOf(planPrimaryAddress({ store: ethRecordStore(NODE, RESOLVER), address: WALLET }))
	assert.equal(eth.length, 1)
	const written = eth[0]
	assert.ok(written !== undefined)
	assert.equal(written.to, RESOLVER)
	assert.equal(written.valueWei, 0n)
	assert.equal(written.data, `0xd5fa2b00${NODE.slice(2)}${addressWord(WALLET)}`)

	const gwei = stepsOf(planPrimaryAddress({ store: gweiRecordStore(NODE), address: WALLET }))
	assert.equal(gwei.length, 1)
	const token = gwei[0]
	assert.ok(token !== undefined)
	assert.equal(token.to, GWEI_NAME_NFT)
	assert.equal(token.valueWei, 0n)
	assert.equal(token.data, `0xeba36dbd${word(BigInt(NODE))}${addressWord(WALLET)}`)
})

test('a .gwei primary name is one setPrimaryName carrying the token id, and token id 0 is the clear', () => {
	const steps = stepsOf(planGweiPrimaryName({ tokenId: BigInt(NODE) }))
	assert.equal(steps.length, 1)
	const step = steps[0]
	assert.ok(step !== undefined)
	assert.equal(step.to, GWEI_NAME_NFT)
	assert.equal(step.valueWei, 0n)
	assert.equal(step.data.slice(0, 10), selectorOfSignature('setPrimaryName(uint256)'))
	assert.equal(step.data, `0xa4f69657${word(BigInt(NODE))}`)

	const cleared = stepsOf(planGweiPrimaryName({ tokenId: 0n }))
	assert.equal(cleared.length, 1)
	assert.equal(cleared[0]?.to, GWEI_NAME_NFT)
	assert.equal(cleared[0]?.valueWei, 0n)
	assert.equal(cleared[0]?.data, `0xa4f69657${word(0n)}`)
})
