import assert from 'node:assert/strict'
import { test } from 'node:test'
import { baseRegistrar, encodeCall, encodeCallWithoutArguments, ensV2Registry, ethRenewerV1, gweiAddrCoinRead, gweiNameNft, gweiRecordRead, nameWrapper, registry, resolverAddrCoin, resolverRecordRead, resolverSetAddr, resolverSetAddrCoin, resolverWrite, usdc } from '../../src/eth/abi.js'
import { hexToBytes } from '../../src/eth/hex.js'
import { BASE_REGISTRAR, CHAIN_ID, ENS_V2_ETH_REGISTRY, ETH_RENEWER_V1, GWEI_NAME_NFT, MAX_TIMESTAMP_SECONDS, NAME_WRAPPER, REGISTRY, SECONDS_PER_DAY, USDC, ZERO_ADDRESS } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { labelhash, namehash } from '../../src/ens/names.js'
import { COIN_ETH } from '../../src/ens/coins.js'
import { ensV2MigrationRefusal, readEnsV2Migration, readEthBalance, readEthStatus, readGweiStatus, readInheritedResolver, readNodeOwnership, readRecords, readResolver, readUsdc, readWritePermission } from '../../src/ens/reads.js'
import { ethRecordStore, gweiRecordStore, recordReadRequest } from '../../src/ens/record-store.js'
import { createRecordEntries, curatedRecordFields, diffRecords, recordFieldKey } from '../../src/ens/records.js'
import type { RecordField } from '../../src/ens/records.js'
import { formatDays } from '../../src/ui/format.js'
import { RpcChainError, RpcRevertError, RpcTransportError, TRY_AGAIN_TEXT } from '../../src/chain/chain-client.js'
import type { BlockHeader, ChainClient, ReadCallRequest } from '../../src/chain/chain-client.js'

// Every read here runs against a scripted chain client: an unscripted call throws, so a stray read (a hardcoded resolver, an `ownerOf` for an expired name) fails the test instead of passing quietly.

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const NODE = namehash('vitalik.eth')
const NODE_BYTES = hexToBytes(NODE)
// The `.eth` store answers at the resolver its name reports, and the `.gwei` store is `NameNFT` keyed by the token id, which is uint256(namehash(fullName)).
const ETH_STORE = ethRecordStore(NODE, RESOLVER)
const GWEI_NODE = namehash('ens.gwei')
const GWEI_TOKEN_ID = BigInt(GWEI_NODE)
const GWEI_STORE = gweiRecordStore(GWEI_NODE)
const TOKEN_ID = BigInt(labelhash('vitalik'))
const GRACE_PERIOD = 7776001n
const GWEI_GRACE_PERIOD = 7_776_000n
const EXPIRY = 2_463_182_776n
const BLOCK: BlockHeader = { blockNumber: 26_428_172n, timestampSeconds: 1_794_839_087n }
const QUOTE_UNITS = 8_000_021n
const CONTENTHASH: Hex = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
const BTC_BYTES: Hex = '0x00112233445566778899aabbccddeeff00112233'
// The Bitcoin address those 20 bytes encode: what the row shows, and a draft that encodes back to the same bytes.
const BTC_ADDRESS_TEXT = '11MXTrefsj1ZS3Q5e9D6DxGzZKHWALyo9'

type Answer = Hex | 'revert'

type RequestLog = {
	readonly to: Address
	readonly data: Hex
	readonly from: Address | undefined
	readonly blockNumber: bigint | undefined
}

function callKey(to: Address, data: Hex): string {
	return `${to}|${data}`
}

function createFakeClient(answers: Readonly<Record<string, Answer>>, block: BlockHeader = BLOCK, balanceWei = 0n): { client: ChainClient; log: RequestLog[] } {
	const log: RequestLog[] = []
	const client: ChainClient = {
		readLatestBlock: async () => block,
		readCall: async (request: ReadCallRequest) => {
			log.push({ to: request.to, data: request.data, from: request.from, blockNumber: request.blockNumber })
			const answer = answers[callKey(request.to, request.data)]
			if (answer === undefined) throw new Error(`the test did not script a read of ${request.to} with ${request.data}`)
			if (answer === 'revert') throw new RpcRevertError('0xdeadbeef')
			return answer
		},
		readBalance: async () => balanceWei,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	return { client, log }
}

function word(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function uintAnswer(value: bigint): Hex {
	return `0x${word(value)}`
}

function boolAnswer(value: boolean): Hex {
	return uintAnswer(value ? 1n : 0n)
}

function addressAnswer(address: Address): Hex {
	return `0x${address.slice(2).padStart(64, '0')}`
}

function dynamicAnswer(bytes: Uint8Array): Hex {
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
	return `0x${word(0x20n)}${word(BigInt(bytes.length))}${hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')}`
}

function textAnswer(value: string): Hex {
	return dynamicAnswer(new TextEncoder().encode(value))
}

// The clearing write of each setter the record editor's form can send: the zero address and empty bytes, because the permission read only asks whether the resolver accepts the caller.
const PROBE_DATA = {
	ethAddress: encodeCall(resolverSetAddr.setAddr, { node: NODE_BYTES, address: ZERO_ADDRESS }),
	text: encodeCall(resolverWrite.setText, { node: NODE_BYTES, key: 'description', value: '' }),
	contenthash: encodeCall(resolverWrite.setContenthash, { node: NODE_BYTES, hash: new Uint8Array() }),
} as const

function coinAddressProbe(coinType: bigint): Hex {
	return encodeCall(resolverSetAddrCoin.setAddr, { node: NODE_BYTES, coinType, addressBytes: new Uint8Array() })
}

const CALLS = {
	nameExpires: callKey(BASE_REGISTRAR, encodeCall(baseRegistrar.nameExpires, TOKEN_ID)),
	gracePeriod: callKey(ETH_RENEWER_V1, encodeCallWithoutArguments(ethRenewerV1.GRACE_PERIOD)),
	isRenewable: callKey(ETH_RENEWER_V1, encodeCall(ethRenewerV1.isRenewable, 'vitalik')),
	remainingGrace: callKey(ETH_RENEWER_V1, encodeCall(ethRenewerV1.getRemainingGracePeriod, 'vitalik')),
	resolver: callKey(REGISTRY, encodeCall(registry.resolver, NODE_BYTES)),
	registryOwner: callKey(REGISTRY, encodeCall(registry.owner, NODE_BYTES)),
	wrapperHolder: callKey(NAME_WRAPPER, encodeCall(nameWrapper.ownerOf, BigInt(NODE))),
	quote: callKey(ETH_RENEWER_V1, encodeCall(ethRenewerV1.getRenewPrice, { label: 'vitalik', duration: 31_536_000n, paymentToken: USDC })),
	writeTest: callKey(RESOLVER, PROBE_DATA.text),
} as const

const ACTIVE_UNWRAPPED: Readonly<Record<string, Answer>> = {
	[CALLS.nameExpires]: uintAnswer(EXPIRY),
	[CALLS.gracePeriod]: uintAnswer(GRACE_PERIOD),
	[CALLS.isRenewable]: boolAnswer(true),
	[CALLS.remainingGrace]: uintAnswer(0n),
	[CALLS.resolver]: addressAnswer(RESOLVER),
	[CALLS.registryOwner]: addressAnswer(OWNER),
	[CALLS.quote]: uintAnswer(QUOTE_UNITS),
}

function withBlock(timestampSeconds: bigint): BlockHeader {
	return { blockNumber: BLOCK.blockNumber, timestampSeconds }
}

test('an active unwrapped name reports the registry owner as its owner', async () => {
	const { client, log } = createFakeClient(ACTIVE_UNWRAPPED)

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.equal(result.value.state.status, 'active')
	assert.equal(result.value.expiry, EXPIRY)
	// The active sentence's "in N days" is this figure: the read layer subtracted the block it read at, so no view does it again.
	assert.equal(result.value.remainingUntilExpirySeconds, EXPIRY - BLOCK.timestampSeconds)
	assert.equal(result.value.isRenewable, true)
	assert.deepEqual(result.value.ownership, { owner: OWNER, isWrapped: false })
	assert.deepEqual(result.value.quote, {
		name: 'vitalik.eth',
		durationSeconds: 31_536_000n,
		quoteUnits: QUOTE_UNITS,
		blockNumber: BLOCK.blockNumber,
	})
	assert.deepEqual(result.value.clock, BLOCK)
	assert.ok(log.every((request) => request.blockNumber === BLOCK.blockNumber))
})

test('a wrapped name reports the wrapper holder as its owner', async () => {
	const { client } = createFakeClient({
		...ACTIVE_UNWRAPPED,
		[CALLS.registryOwner]: addressAnswer(NAME_WRAPPER),
		[CALLS.wrapperHolder]: addressAnswer(OWNER),
	})

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.equal(result.value.ownership.isWrapped, true)
	assert.equal(result.value.ownership.owner, OWNER)
})

test('the expiry boundary puts a name in its grace period', async () => {
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.remainingGrace]: uintAnswer(GRACE_PERIOD) }, withBlock(EXPIRY))

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.deepEqual(result.value.state, { status: 'in-grace', graceEndsAt: EXPIRY + GRACE_PERIOD })
	assert.equal(result.value.ownership.owner, OWNER)
})

// At the boundary the contract's answer, the whole grace period, and the expiry arithmetic are the same number, so a fixture there cannot tell which one the read layer took.
// Ten days into the window the three differ, and only the contract's own answer matches what the panel renders.
test('the remaining grace window is the renewal contract answer rather than the whole period or the expiry arithmetic', async () => {
	const tenDaysIn = EXPIRY + 10n * SECONDS_PER_DAY
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.remainingGrace]: uintAnswer(GRACE_PERIOD - 10n * SECONDS_PER_DAY) }, withBlock(tenDaysIn))

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.deepEqual(result.value.state, { status: 'in-grace', graceEndsAt: EXPIRY + GRACE_PERIOD })
	assert.equal(result.value.remainingGracePeriodSeconds, GRACE_PERIOD - 10n * SECONDS_PER_DAY)
})

// The deployed contract answers one second below this arithmetic: its `bonusPeriod` is 5356801 s while the premigration added 5356800 s to a reserved name's ENSv2 expiry, so the grace window it measures starts a second earlier than `nameExpires` (docs/RESEARCH.md, section 12.1).
// The one-second contract grace answer is the whole allowance, and without it every name inside its grace window would be refused as unclassifiable.
test('a contract grace answer one second short of the expiry arithmetic is the premigration offset rather than a disagreement', async () => {
	const tenDaysIn = EXPIRY + 10n * SECONDS_PER_DAY
	const offsetAnswer = GRACE_PERIOD - 10n * SECONDS_PER_DAY - 1n
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.remainingGrace]: uintAnswer(offsetAnswer) }, withBlock(tenDaysIn))

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.deepEqual(result.value.state, { status: 'in-grace', graceEndsAt: EXPIRY + GRACE_PERIOD })
	assert.equal(result.value.remainingGracePeriodSeconds, offsetAnswer)
})

test('a gap of more than one second between the two grace figures is still reported as a disagreement', async () => {
	const tenDaysIn = EXPIRY + 10n * SECONDS_PER_DAY
	const arithmeticRemainingSeconds = GRACE_PERIOD - 10n * SECONDS_PER_DAY
	const contractRemainingSeconds = arithmeticRemainingSeconds - 2n
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.remainingGrace]: uintAnswer(contractRemainingSeconds) }, withBlock(tenDaysIn))

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.deepEqual(result, {
		ok: false,
		error: {
			kind: 'unsupported',
			what: `vitalik.eth's expiry leaves ${formatDays(arithmeticRemainingSeconds)} of grace, but the renewal contract reports ${formatDays(contractRemainingSeconds)} left. Nothing is shown for this name until the two agree, so you cannot renew it here.`,
		},
	})
})

test('a remaining grace window the expiry arithmetic and the contract disagree on is reported with both figures', async () => {
	const arithmeticRemainingSeconds = GRACE_PERIOD - 10n * SECONDS_PER_DAY
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.remainingGrace]: uintAnswer(GRACE_PERIOD) }, withBlock(EXPIRY + 10n * SECONDS_PER_DAY))

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.deepEqual(result, {
		ok: false,
		error: {
			kind: 'unsupported',
			what: `vitalik.eth's expiry leaves ${formatDays(arithmeticRemainingSeconds)} of grace, but the renewal contract reports ${formatDays(GRACE_PERIOD)} left. Nothing is shown for this name until the two agree, so you cannot renew it here.`,
		},
	})
})

// The renewer's remaining-grace answer is compared with the expiry arithmetic only inside the grace window: docs/RESEARCH.md records that call inside the window in section 12.1, and outside it in section 2 (an active name) and section 2.3 (the two non-grace states).
// Outside the grace window the expiry has already decided the state, so a contract answer the arithmetic does not share is not a disagreement to report: reporting one would turn every such name into `unsupported`.
test('a contract grace answer outside the grace window is not a disagreement', async () => {
	const active = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.remainingGrace]: uintAnswer(GRACE_PERIOD) })
	const activeResult = await readEthStatus('vitalik.eth', 31_536_000n, active.client)
	assert.ok(activeResult.ok)
	assert.equal(activeResult.value.state.status, 'active')

	const released = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.isRenewable]: boolAnswer(false), [CALLS.remainingGrace]: uintAnswer(GRACE_PERIOD) }, withBlock(EXPIRY + GRACE_PERIOD))
	const releasedResult = await readEthStatus('vitalik.eth', 31_536_000n, released.client)
	assert.ok(releasedResult.ok)
	assert.equal(releasedResult.value.state.status, 'expired-past-grace')
})

test('one second before the expiry the name is still active', async () => {
	const { client } = createFakeClient(ACTIVE_UNWRAPPED, withBlock(EXPIRY - 1n))

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.equal(result.value.state.status, 'active')
})

test('the end of the grace period puts the name past grace, with no price and no holder read', async () => {
	const { client } = createFakeClient({
		[CALLS.nameExpires]: uintAnswer(EXPIRY),
		[CALLS.gracePeriod]: uintAnswer(GRACE_PERIOD),
		[CALLS.isRenewable]: boolAnswer(false),
		[CALLS.remainingGrace]: uintAnswer(0n),
		[CALLS.resolver]: addressAnswer(RESOLVER),
		[CALLS.registryOwner]: addressAnswer(OWNER),
	}, withBlock(EXPIRY + GRACE_PERIOD))

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.equal(result.value.state.status, 'expired-past-grace')
	assert.equal(result.value.quote, null)
	assert.equal(result.value.ownership.owner, OWNER)
})

test('an unregistered name is not registered and has no resolver', async () => {
	const { client } = createFakeClient({
		[CALLS.nameExpires]: uintAnswer(0n),
		[CALLS.gracePeriod]: uintAnswer(GRACE_PERIOD),
		[CALLS.isRenewable]: boolAnswer(false),
		[CALLS.remainingGrace]: uintAnswer(0n),
		[CALLS.resolver]: addressAnswer(ZERO_ADDRESS),
		[CALLS.registryOwner]: addressAnswer(ZERO_ADDRESS),
	})

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.ok(result.ok)
	assert.equal(result.value.state.status, 'not-registered')
	assert.equal(result.value.ownership.owner, null)
	assert.equal(result.value.quote, null)
})

test('a renewability answer that disagrees with the expiry is reported as unsupported', async () => {
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.isRenewable]: boolAnswer(false) })

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.kind : null, 'unsupported')
})

// `nameExpires` and `expiresAt` are chain answers, and the panels print them as dates: an answer past the last year a display can print fails the read it arrived in, so the failure reaches a panel through the normal error channel instead of throwing inside a render.
// The same bound applies to both systems, and the boundary second itself is still an ordinary expiry.
test('an expiry that is not a timestamp this app can print is a typed read error', async () => {
	const gweiId = BigInt(namehash('ens.gwei'))
	for (const expiry of [MAX_TIMESTAMP_SECONDS + 1n, BigInt(Number.MAX_SAFE_INTEGER) + 1n, 2n ** 200n]) {
		const eth = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.nameExpires]: uintAnswer(expiry) })
		const ethResult = await readEthStatus('vitalik.eth', 31_536_000n, eth.client)
		assert.equal(ethResult.ok, false, `expected ${expiry.toString()} to be refused`)
		assert.equal(ethResult.ok === false ? ethResult.error.kind : null, 'transport')

		const gwei = createFakeClient({
			[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, gweiId))]: uintAnswer(expiry),
		})
		const gweiResult = await readGweiStatus('ens.gwei', gwei.client)
		assert.equal(gweiResult.ok, false, `expected ${expiry.toString()} to be refused`)
		assert.equal(gweiResult.ok === false ? gweiResult.error.kind : null, 'transport')
	}

	const boundary = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.nameExpires]: uintAnswer(MAX_TIMESTAMP_SECONDS) })
	const boundaryResult = await readEthStatus('vitalik.eth', 31_536_000n, boundary.client)
	assert.ok(boundaryResult.ok)
	assert.equal(boundaryResult.value.expiry, MAX_TIMESTAMP_SECONDS)
})

test('a reverted price read is a typed revert, not a crash', async () => {
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.quote]: 'revert' })

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.kind : null, 'reverted')
})

test('a zero quote is reported instead of shown as free', async () => {
	const { client } = createFakeClient({ ...ACTIVE_UNWRAPPED, [CALLS.quote]: uintAnswer(0n) })

	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.kind : null, 'unsupported')
})

test('the .eth reader refuses a .gwei name, a subname and another TLD', async () => {
	const { client } = createFakeClient({})
	for (const name of ['ens.gwei', 'sub.vitalik.eth', 'example.com']) {
		const result = await readEthStatus(name, 31_536_000n, client)
		assert.equal(result.ok, false, `expected ${name} to be refused`)
		assert.equal(result.ok === false ? result.error.kind : null, 'input')
	}
})

// Every answer a `.eth` name's curated records need, so one test can move a single field into a failure without scripting the other eleven again.
function ethRecordAnswers(): Record<string, Answer> {
	const answers: Record<string, Answer> = {
		[callKey(RESOLVER, encodeCall(resolverRecordRead.addr, NODE_BYTES))]: addressAnswer(OWNER),
		[callKey(RESOLVER, encodeCall(resolverAddrCoin.addr, { node: NODE_BYTES, coinType: 0n }))]: dynamicAnswer(hexToBytes(BTC_BYTES)),
		[callKey(RESOLVER, encodeCall(resolverAddrCoin.addr, { node: NODE_BYTES, coinType: 2n }))]: dynamicAnswer(new Uint8Array()),
		[callKey(RESOLVER, encodeCall(resolverAddrCoin.addr, { node: NODE_BYTES, coinType: 3n }))]: dynamicAnswer(new Uint8Array()),
		[callKey(RESOLVER, encodeCall(resolverAddrCoin.addr, { node: NODE_BYTES, coinType: 501n }))]: dynamicAnswer(new Uint8Array()),
		[callKey(RESOLVER, encodeCall(resolverRecordRead.contenthash, NODE_BYTES))]: dynamicAnswer(hexToBytes(CONTENTHASH)),
	}
	for (const key of ['description', 'url', 'email', 'com.twitter', 'com.github', 'avatar']) {
		answers[callKey(RESOLVER, encodeCall(resolverRecordRead.text, { node: NODE_BYTES, key }))] = textAnswer(key === 'url' ? 'https://example.com' : '')
	}

	answers[callKey(RESOLVER, encodeCall(resolverRecordRead.text, { node: NODE_BYTES, key: 'com.discord' }))] = textAnswer('alice')
	return answers
}

test('a record read asks the store it was given and never the .eth TLD resolver', async () => {
	const extra: readonly RecordField[] = [{ kind: 'text', key: 'com.discord' }]
	const { client, log } = createFakeClient(ethRecordAnswers())
	const result = await readRecords(ETH_STORE, client, extra)
	assert.ok(result.ok)
	assert.equal(result.value.blockNumber, BLOCK.blockNumber)
	// The one resolver in the round is the store's own, so no read can reach the `.eth` TLD's resolver or a hardcoded address.
	assert.ok(log.every((request) => request.to === RESOLVER))

	const entries = createRecordEntries(result.value.values, extra)
	const byKey = new Map(entries.map((entry) => [recordFieldKey(entry.field), entry]))
	assert.equal(byKey.get('address:60')?.fetched, OWNER)
	assert.equal(byKey.get('address:0')?.fetched, BTC_ADDRESS_TEXT)
	// The Litecoin row read empty and is listed holding nothing, because the row is the form's and the answer only fills it: a row that appeared with its value would be the layout moving as the read landed.
	assert.deepEqual(result.value.values.find((read) => recordFieldKey(read.field) === 'address:2'), { field: { kind: 'address', coinType: 2n }, value: '' })
	assert.deepEqual(byKey.get('address:2'), { field: { kind: 'address', coinType: 2n }, fetched: '', draft: '' })
	assert.equal(byKey.get('text:url')?.fetched, 'https://example.com')
	assert.equal(byKey.get('contenthash')?.fetched, CONTENTHASH)
	assert.equal(byKey.get('text:com.discord')?.fetched, 'alice')
	assert.deepEqual(diffRecords(entries), { ok: true, value: [] })
})

// Every answer a `.gwei` name's curated records need, and the token holder that the ETH answer is judged against.
function gweiRecordAnswers(owner: Address, ethAddress: Address | null): Record<string, Answer> {
	const answers: Record<string, Answer> = {
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID))]: addressAnswer(owner),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiAddrCoinRead.addr, { id: GWEI_TOKEN_ID, coinType: COIN_ETH }))]: dynamicAnswer(ethAddress === null ? new Uint8Array() : hexToBytes(ethAddress)),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiRecordRead.contenthash, GWEI_TOKEN_ID))]: dynamicAnswer(new Uint8Array()),
	}
	for (const coinType of [0n, 2n, 3n, 501n]) {
		answers[callKey(GWEI_NAME_NFT, encodeCall(gweiAddrCoinRead.addr, { id: GWEI_TOKEN_ID, coinType }))] = dynamicAnswer(new Uint8Array())
	}
	for (const key of ['description', 'url', 'email', 'com.twitter', 'com.github', 'avatar']) {
		answers[callKey(GWEI_NAME_NFT, encodeCall(gweiRecordRead.text, { id: GWEI_TOKEN_ID, key }))] = textAnswer('')
	}
	return answers
}

function gweiEthValue(values: readonly { readonly field: RecordField; readonly value: string }[]): string | undefined {
	return values.find((read) => recordFieldKey(read.field) === 'address:60')?.value
}

// The `.gwei` ETH getter falls back to the token owner, so the read asks the holder once and shows an answer equal to it as an unset record rather than as a value the name holds (docs/RESEARCH.md, section 13.2).
test('a .gwei ETH address that reads back as the token owner is read as unset', async () => {
	const { client, log } = createFakeClient(gweiRecordAnswers(OWNER, OWNER))
	const result = await readRecords(GWEI_STORE, client)
	assert.ok(result.ok)
	assert.equal(gweiEthValue(result.value.values), '')
	// One holder read, and no read outside the contract that holds the name.
	const ownerOf = encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID).slice(0, 10)
	assert.equal(log.filter((request) => request.data.slice(0, 10) === ownerOf).length, 1)
	assert.ok(log.every((request) => request.to === GWEI_NAME_NFT))
	// An empty draft against an empty fetched value is no change, so the row is never written back.
	assert.deepEqual(diffRecords(createRecordEntries(result.value.values)), { ok: true, value: [] })
})

test('a .gwei ETH address that differs from the token owner stays the record value', async () => {
	const { client } = createFakeClient(gweiRecordAnswers(OWNER, WALLET))
	const result = await readRecords(GWEI_STORE, client)
	assert.ok(result.ok)
	assert.equal(gweiEthValue(result.value.values), WALLET)
})

// A name that was never registered has no minted token to ask, so `ownerOf` reverts there and the read still answers what the getter said.
test('a .gwei name whose owner cannot be read still reads its records', async () => {
	const answers: Record<string, Answer> = { ...gweiRecordAnswers(OWNER, WALLET), [callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID))]: 'revert' }
	const { client } = createFakeClient(answers)
	const result = await readRecords(GWEI_STORE, client)
	assert.ok(result.ok)
	assert.equal(gweiEthValue(result.value.values), WALLET)
})

test('a subname with no resolver of its own reports the ancestor resolver that answers for it', async () => {
	const subNode = namehash('sub.vitalik.eth')
	const { client, log } = createFakeClient({
		[callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(subNode)))]: addressAnswer(ZERO_ADDRESS),
		[callKey(REGISTRY, encodeCall(registry.resolver, NODE_BYTES))]: addressAnswer(RESOLVER),
	})
	const result = await readInheritedResolver('sub.vitalik.eth', client)
	assert.deepEqual(result, { ok: true, value: { ancestor: 'vitalik.eth', resolver: RESOLVER } })
	assert.ok(log.every((request) => request.to === REGISTRY))
})

test('a second-level name has no ancestor resolver to inherit', async () => {
	const { client, log } = createFakeClient({})
	assert.deepEqual(await readInheritedResolver('vitalik.eth', client), { ok: true, value: null })
	assert.equal(log.length, 0)
})

test('the resolver lookup answers what the registry reports and null for the zero address', async () => {
	const withResolver = createFakeClient({
		[callKey(REGISTRY, encodeCall(registry.resolver, NODE_BYTES))]: addressAnswer(RESOLVER),
	})
	assert.deepEqual(await readResolver(NODE, withResolver.client), { ok: true, value: RESOLVER })

	const withoutResolver = createFakeClient({
		[callKey(REGISTRY, encodeCall(registry.resolver, NODE_BYTES))]: addressAnswer(ZERO_ADDRESS),
	})
	assert.deepEqual(await readResolver(NODE, withoutResolver.client), { ok: true, value: null })
})

test('a name with no resolver holds no record to read', async () => {
	const { client, log } = createFakeClient({})
	const result = await readRecords(null, client)
	assert.ok(result.ok)
	assert.deepEqual(result.value.values, [])
	assert.equal(log.length, 0)
})

// A resolver answers its record getters to every caller, so a getter that reverts is not a name that holds no record: the contract at the name's resolver is not one this app can drive, and one sentence states that rather than rows of unset records.
const UNKNOWN_RESOLVER_ANSWER = { ok: false, error: { kind: 'unsupported', what: 'Unknown resolver configured.' } }

test('an .eth record getter that reverts means the resolver cannot be driven', async () => {
	const { client } = createFakeClient({ ...ethRecordAnswers(), [callKey(RESOLVER, encodeCall(resolverRecordRead.text, { node: NODE_BYTES, key: 'description' }))]: 'revert' })
	const result = await readRecords(ETH_STORE, client)
	assert.deepEqual(result, UNKNOWN_RESOLVER_ANSWER)
})

// A contract that is no resolver answers every call with empty bytes rather than reverting — an address with no code answers that way — so the answers are read from the fields the read itself asks for and none of them is the output its function declares.
test('an .eth resolver whose getters answer bytes they do not declare cannot be driven', async () => {
	const answers: Record<string, Answer> = {}
	for (const field of curatedRecordFields()) {
		const request = recordReadRequest(ETH_STORE, field, null)
		answers[callKey(request.to, request.data)] = '0x'
	}
	const { client, log } = createFakeClient(answers)
	const result = await readRecords(ETH_STORE, client)
	assert.deepEqual(result, UNKNOWN_RESOLVER_ANSWER)
	assert.ok(log.every((request) => request.to === RESOLVER))
})

// The two facts the classification keeps apart: the same resolver answers every record getter and refuses the setter dry run, which is a refusal of this account rather than a resolver that cannot be driven.
test('an .eth resolver that answers every record getter and refuses the setter is a permission refusal', async () => {
	const { client } = createFakeClient({ ...ethRecordAnswers(), [CALLS.writeTest]: 'revert' })

	const records = await readRecords(ETH_STORE, client)
	assert.ok(records.ok)

	const permission = await readWritePermission(ETH_STORE, WALLET, [{ kind: 'text', key: 'description' }], client)
	assert.deepEqual(permission, { ok: true, value: { permission: 'no-permission', store: ETH_STORE, reason: 'not-writable' } })
})

// A fault that is not the chain's answer is not an unknown resolver: the read fails with the sentence the adapter raised, so a timeout or a provider that never replied is never reported as a name's configuration.
test('a transport fault during a record read is the failure it is, not an unknown resolver', async () => {
	const client = failingClient(new RpcTransportError('the wallet went away'))
	assert.deepEqual(await readRecords(ETH_STORE, client), { ok: false, error: { kind: 'transport', message: 'the wallet went away' } })
})

// The `.gwei` store answers at `NameNFT` itself, which holds its own records: a revert there is a failed read with its reason, and the classification is the `.eth` resolver's alone.
test('a .gwei record getter that reverts is a failed read with its reason', async () => {
	const answers: Record<string, Answer> = { ...gweiRecordAnswers(OWNER, WALLET), [callKey(GWEI_NAME_NFT, encodeCall(gweiRecordRead.text, { id: GWEI_TOKEN_ID, key: 'description' }))]: 'revert' }
	const { client } = createFakeClient(answers)
	const result = await readRecords(GWEI_STORE, client)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.kind : null, 'reverted')
})

// The sentence the read raises when a record getter answers bytes its function does not declare, written here as the panel receives it because `ens/reads.ts` keeps it module-private.
const RECORD_NOT_READABLE_TEXT = `did not come back from your wallet as a value this app can read, so the records for this name cannot be shown. ${TRY_AGAIN_TEXT}`

// Bytes the decoder cannot read are a record this app cannot interpret, so the read names the record that did not come back rather than reporting a reason no node gave: only the `.gwei` branch reaches that sentence, because an `.eth` getter's undecodable answer makes the resolver one this app cannot drive.
test('a .gwei record answer the decoder cannot read names the record that did not come back', async () => {
	const answers: Record<string, Answer> = { ...gweiRecordAnswers(OWNER, null), [callKey(GWEI_NAME_NFT, encodeCall(gweiRecordRead.text, { id: GWEI_TOKEN_ID, key: 'description' }))]: '0x12' }
	const { client } = createFakeClient(answers)
	const result = await readRecords(GWEI_STORE, client)
	assert.deepEqual(result, { ok: false, error: { kind: 'transport', message: `The description text record ${RECORD_NOT_READABLE_TEXT}` } })
})

// The registry records the wrapper itself for a wrapped name, so the wrapper's own holder is the only account the panel can name: an unwrapped name's registry owner is that account already, and a second read for it would ask the chain a question it has answered.
test('a wrapped node reads the wrapper holder and an unwrapped node reads no holder', async () => {
	const wrapped = createFakeClient({
		...ACTIVE_UNWRAPPED,
		[CALLS.registryOwner]: addressAnswer(NAME_WRAPPER),
		[CALLS.wrapperHolder]: addressAnswer(OWNER),
	})
	assert.deepEqual(await readNodeOwnership(NODE, wrapped.client), {
		ok: true,
		value: { owner: OWNER, isWrapped: true },
	})

	const unwrapped = createFakeClient({ ...ACTIVE_UNWRAPPED })
	assert.deepEqual(await readNodeOwnership(NODE, unwrapped.client), {
		ok: true,
		value: { owner: OWNER, isWrapped: false },
	})
	assert.ok(unwrapped.log.every((request) => request.to === REGISTRY))
})

// The registry's answer for a wrapped name is the wrapper contract, which is no account to name: a wrapper that reports no holder leaves the effective owner undetermined rather than standing its own address in for one.
test('a wrapped node whose wrapper reports no holder has no owner to name', async () => {
	const { client } = createFakeClient({
		...ACTIVE_UNWRAPPED,
		[CALLS.registryOwner]: addressAnswer(NAME_WRAPPER),
		[CALLS.wrapperHolder]: addressAnswer(ZERO_ADDRESS),
	})
	assert.deepEqual(await readNodeOwnership(NODE, client), {
		ok: true,
		value: { owner: null, isWrapped: true },
	})
})

// Bytes the decoder cannot read name no holder either, and the panel's sentence for an undetermined owner is the one that applies: failing the whole read would turn a fact it can state into a transport-shaped error.
test('a wrapped node whose wrapper answer cannot be decoded has no owner to name', async () => {
	const { client } = createFakeClient({
		...ACTIVE_UNWRAPPED,
		[CALLS.registryOwner]: addressAnswer(NAME_WRAPPER),
		[CALLS.wrapperHolder]: '0x12',
	})
	assert.deepEqual(await readNodeOwnership(NODE, client), {
		ok: true,
		value: { owner: null, isWrapped: true },
	})
})

test('a wallet that can write the node resolves to writable', async () => {
	const { client, log } = createFakeClient({ [CALLS.writeTest]: '0x' })

	const result = await readWritePermission(ETH_STORE, WALLET, [{ kind: 'text', key: 'description' }], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'writable', store: ETH_STORE } })
	// One dry run per setter, against the store's own resolver: the permission performs no lookup of its own.
	const dryRunRequest = log[0]
	assert.ok(dryRunRequest !== undefined)
	assert.equal(dryRunRequest.to, RESOLVER)
	assert.equal(dryRunRequest.from, WALLET)
})

test('a dry run that reverts means no permission, not an error', async () => {
	const { client } = createFakeClient({ [CALLS.writeTest]: 'revert' })

	const result = await readWritePermission(ETH_STORE, WALLET, [{ kind: 'text', key: 'description' }], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'no-permission', store: ETH_STORE, reason: 'not-writable' } })
})

// A resolver authorises per node but each setter is its own function, so a text write it accepts says nothing about the address or the content hash: the form is offered only when every setter class it saves was dry-run and accepted.
test('the permission dry-runs one setter for each field class the form saves', async () => {
	const fields: readonly RecordField[] = [
		{ kind: 'address', coinType: COIN_ETH },
		{ kind: 'text', key: 'description' },
		{ kind: 'contenthash' },
	]
	const { client, log } = createFakeClient({
		[callKey(RESOLVER, PROBE_DATA.ethAddress)]: '0x',
		[callKey(RESOLVER, PROBE_DATA.text)]: '0x',
		[callKey(RESOLVER, PROBE_DATA.contenthash)]: '0x',
	})

	const result = await readWritePermission(ETH_STORE, WALLET, fields, client)
	assert.deepEqual(result, { ok: true, value: { permission: 'writable', store: ETH_STORE } })
	assert.deepEqual(log.map((request) => request.data), [PROBE_DATA.ethAddress, PROBE_DATA.text, PROBE_DATA.contenthash])
	assert.ok(log.every((request) => request.from === WALLET && request.to === RESOLVER))
})

test('a multi-coin address is dry-run through the setter that writes its coin type', async () => {
	const coinType = 501n
	const { client, log } = createFakeClient({ [callKey(RESOLVER, coinAddressProbe(coinType))]: '0x' })

	const result = await readWritePermission(ETH_STORE, WALLET, [{ kind: 'address', coinType }], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'writable', store: ETH_STORE } })
	assert.deepEqual(log.map((request) => request.data), [coinAddressProbe(coinType)])
})

test('a resolver that refuses one of the setters the form sends is not writable', async () => {
	const fields: readonly RecordField[] = [
		{ kind: 'text', key: 'description' },
		{ kind: 'address', coinType: COIN_ETH },
	]
	const { client } = createFakeClient({
		[callKey(RESOLVER, PROBE_DATA.text)]: '0x',
		[callKey(RESOLVER, PROBE_DATA.ethAddress)]: 'revert',
	})

	const result = await readWritePermission(ETH_STORE, WALLET, fields, client)
	assert.deepEqual(result, { ok: true, value: { permission: 'no-permission', store: ETH_STORE, reason: 'not-writable' } })
})

test('a dry run that fails for another reason fails the read instead of denying permission', async () => {
	// The address setter is left unscripted, so its dry run fails with something that is not a revert.
	const { client } = createFakeClient({ [callKey(RESOLVER, PROBE_DATA.text)]: '0x' })

	const result = await readWritePermission(ETH_STORE, WALLET, [
		{ kind: 'text', key: 'description' },
		{ kind: 'address', coinType: COIN_ETH },
	], client)
	assert.equal(result.ok, false)
})

test('a node without a resolver cannot be written', async () => {
	const { client, log } = createFakeClient({})
	const result = await readWritePermission(null, WALLET, [], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'no-resolver' } })
	assert.deepEqual(log, [])
})

test('the .gwei token owner may write its records', async () => {
	const { client, log } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID))]: uintAnswer(EXPIRY),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID))]: addressAnswer(WALLET),
	})

	const result = await readWritePermission(GWEI_STORE, WALLET, [{ kind: 'text', key: 'description' }], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'writable', store: GWEI_STORE } })
	// Two reads are the whole answer — the expiry and the holder — and neither is a dry run, which would carry the account as `from`.
	assert.deepEqual(log.map((request) => request.data.slice(0, 10)), ['0x17c95709', '0x6352211e'])
	assert.ok(log.every((request) => request.to === GWEI_NAME_NFT && request.from === undefined))
})

// `NameNFT` has no operator path, so an ERC-721 approval or an operator grant is not a permission to write: the owner is the only account every setter accepts.
// The refusal carries the holder this read already answered, because the panel's remedy is to connect that account and nothing above this module knows which one it is.
test('an account the token is approved to has no permission to write a .gwei name, and the refusal names the holder', async () => {
	const { client, log } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID))]: uintAnswer(EXPIRY),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID))]: addressAnswer(OWNER),
	})

	const result = await readWritePermission(GWEI_STORE, WALLET, [{ kind: 'text', key: 'description' }], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'no-permission', store: GWEI_STORE, reason: 'not-owner', owner: OWNER } })
	assert.ok(log.every((request) => request.from === undefined))
})

// The zero address is `ownerOf`'s answer for a token no account holds, so the refusal carries no account to name rather than an address the panel would print as a holder.
test('a .gwei not-owner refusal carries no owner when the token answers the zero address', async () => {
	const { client } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID))]: uintAnswer(EXPIRY),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID))]: addressAnswer(ZERO_ADDRESS),
	})

	const result = await readWritePermission(GWEI_STORE, WALLET, [], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'no-permission', store: GWEI_STORE, reason: 'not-owner', owner: null } })
})

// Every `.gwei` setter reverts `Expired()` once the name is inactive, grace included, so a name inside its grace window is refused here rather than by a transaction: the renewal panel may still renew it.
// The holder is not read at all, because the expiry has already refused the write.
test('a .gwei name inside its grace window refuses the write as expired', async () => {
	const { client, log } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID))]: uintAnswer(EXPIRY),
	}, withBlock(EXPIRY + 1_000_000n))

	const result = await readWritePermission(GWEI_STORE, WALLET, [{ kind: 'text', key: 'description' }], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'no-permission', store: GWEI_STORE, reason: 'expired', nameState: { status: 'in-grace', graceEndsAt: EXPIRY + GWEI_GRACE_PERIOD } } })
	assert.ok(log.every((request) => request.data.slice(0, 10) !== '0x6352211e'))
})

test('a .gwei name past its grace window refuses the write as expired even for its holder', async () => {
	const { client } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID))]: uintAnswer(EXPIRY),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID))]: addressAnswer(WALLET),
	}, withBlock(EXPIRY + GWEI_GRACE_PERIOD))

	const result = await readWritePermission(GWEI_STORE, WALLET, [], client)
	assert.deepEqual(result, { ok: true, value: { permission: 'no-permission', store: GWEI_STORE, reason: 'expired', nameState: { status: 'expired-past-grace' } } })
})

test('a .gwei expiry that cannot be read fails the permission read rather than refusing the write', async () => {
	const { client } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID))]: 'revert',
	})

	const result = await readWritePermission(GWEI_STORE, WALLET, [], client)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.kind : null, 'reverted')
})

test('the USDC snapshot reads the balance and the renewal allowance', async () => {
	const { client } = createFakeClient({
		[callKey(USDC, encodeCall(usdc.balanceOf, WALLET))]: uintAnswer(15_000_000n),
		[callKey(USDC, encodeCall(usdc.allowance, { owner: WALLET, spender: ETH_RENEWER_V1 }))]: uintAnswer(2_000_000n),
	})
	const result = await readUsdc(WALLET, client)
	assert.deepEqual(result, { ok: true, value: { balanceUnits: 15_000_000n, allowanceUnits: 2_000_000n } })
})

test('the native balance is read for the connected account', async () => {
	const { client } = createFakeClient({}, BLOCK, 12_345n)
	assert.deepEqual(await readEthBalance(WALLET, client), { ok: true, value: { balanceWei: 12_345n } })
})

test('a transport failure is an error value with its message', async () => {
	const client: ChainClient = {
		readLatestBlock: async () => BLOCK,
		readCall: async () => {
			throw new RpcTransportError('the wallet went away')
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	const result = await readEthStatus('vitalik.eth', 31_536_000n, client)
	assert.deepEqual(result, { ok: false, error: { kind: 'transport', message: 'the wallet went away' } })
})

test('the .gwei reader prices the label by its byte length and reads the holder', async () => {
	const gweiId = BigInt(namehash('ens.gwei'))
	const { client } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, gweiId))]: uintAnswer(EXPIRY),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.getFee, 3n))]: uintAnswer(50_000_000_000_000_000n),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, gweiId))]: addressAnswer(OWNER),
	})
	const result = await readGweiStatus('ens.gwei', client)
	assert.ok(result.ok)
	assert.equal(result.value.label, 'ens')
	assert.equal(result.value.labelByteLength, 3)
	assert.equal(result.value.tokenId, gweiId)
	assert.equal(result.value.expiry, EXPIRY)
	assert.equal(result.value.feeWei, 50_000_000_000_000_000n)
	assert.equal(result.value.owner, OWNER)
	assert.equal(result.value.state.status, 'active')
	assert.equal(result.value.gracePeriodSeconds, GWEI_GRACE_PERIOD)
	assert.equal(result.value.remainingUntilExpirySeconds, EXPIRY - BLOCK.timestampSeconds)
	assert.equal(result.value.remainingGracePeriodSeconds, 0n)
})

test('a .gwei name inside its grace window reports the grace left and no time before its expiry', async () => {
	const gweiId = BigInt(namehash('ens.gwei'))
	const { client } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, gweiId))]: uintAnswer(EXPIRY),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.getFee, 3n))]: uintAnswer(50_000_000_000_000_000n),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, gweiId))]: addressAnswer(OWNER),
	}, withBlock(EXPIRY + 1_000_000n))
	const result = await readGweiStatus('ens.gwei', client)
	assert.ok(result.ok)
	assert.deepEqual(result.value.state, { status: 'in-grace', graceEndsAt: EXPIRY + GWEI_GRACE_PERIOD })
	// NameNFT has no grace getter, so the read layer's own arithmetic is the answer the panel renders.
	assert.equal(result.value.remainingGracePeriodSeconds, GWEI_GRACE_PERIOD - 1_000_000n)
	assert.equal(result.value.remainingUntilExpirySeconds, 0n)
})

test('a .gwei name that was never registered costs the fee of its label and reads no holder', async () => {
	const gweiId = BigInt(namehash('a.gwei'))
	const { client, log } = createFakeClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, gweiId))]: uintAnswer(0n),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.getFee, 1n))]: uintAnswer(500_000_000_000_000_000n),
	})
	const result = await readGweiStatus('a.gwei', client)
	assert.ok(result.ok)
	assert.equal(result.value.state.status, 'not-registered')
	assert.equal(result.value.feeWei, 500_000_000_000_000_000n)
	assert.equal(result.value.owner, null)
	assert.ok(log.every((request) => request.data.slice(0, 10) !== '0x6352211e'))
})

test('the .gwei reader refuses an .eth name', async () => {
	const { client } = createFakeClient({})
	const result = await readGweiStatus('vitalik.eth', client)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.kind : null, 'input')
})

// The migration check: one read of ENSv2's `.eth` registry, keyed by the name's labelhash, classified into the three statuses and into the one statement that never breaks a name — every failure is `unknown`, which refuses nothing.
const MIGRATION_LABEL = 'alice'
const MIGRATION_ID = BigInt(labelhash(MIGRATION_LABEL))
const MIGRATION_CALL = callKey(ENS_V2_ETH_REGISTRY, encodeCall(ensV2Registry.getStatus, MIGRATION_ID))
const MIGRATED_REFUSAL = { kind: 'input', field: 'name', message: 'You cannot renew or change alice.eth: it has moved to ENSv2 and is managed there. This app only reads and writes ENSv1 and .gwei names.' }

function failingClient(cause: Error): ChainClient {
	return {
		readLatestBlock: async () => BLOCK,
		readCall: async () => {
			throw cause
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
}

test('the migration check reads the ENSv2 registry at the labelhash id the name has', async () => {
	const { client, log } = createFakeClient({ [MIGRATION_CALL]: uintAnswer(2n) })
	assert.deepEqual(await readEnsV2Migration('alice.eth', client), { status: 'registered' })
	assert.deepEqual(log.map((request) => request.to), [ENS_V2_ETH_REGISTRY])
	assert.equal(log[0]?.data, encodeCall(ensV2Registry.getStatus, MIGRATION_ID))
})

test('a name registered in ENSv2 is refused in one sentence naming the migration and the two systems this tool reads', async () => {
	const { client } = createFakeClient({ [MIGRATION_CALL]: uintAnswer(2n) })
	assert.deepEqual(await ensV2MigrationRefusal('alice.eth', client), MIGRATED_REFUSAL)
})

test('a reserved name is a premigrated ENSv1 name, so the ENSv1 reads carry on', async () => {
	const { client } = createFakeClient({ [MIGRATION_CALL]: uintAnswer(1n) })
	assert.deepEqual(await readEnsV2Migration('alice.eth', client), { status: 'reserved' })
	assert.equal(await ensV2MigrationRefusal('alice.eth', client), null)
})

// `available` is not "never migrated": a name that migrated to ENSv2 and later lapsed answers it too, so nothing is refused on it.
test('an available name carries on, because available does not mean the name never migrated', async () => {
	const { client } = createFakeClient({ [MIGRATION_CALL]: uintAnswer(0n) })
	assert.deepEqual(await readEnsV2Migration('alice.eth', client), { status: 'available' })
	assert.equal(await ensV2MigrationRefusal('alice.eth', client), null)
})

test('a reverted status read is unknown and refuses nothing', async () => {
	const { client } = createFakeClient({ [MIGRATION_CALL]: 'revert' })
	assert.deepEqual(await readEnsV2Migration('alice.eth', client), { status: 'unknown', error: { kind: 'reverted', reason: null } })
	assert.equal(await ensV2MigrationRefusal('alice.eth', client), null)
})

test('a transport failure on the status read is unknown and refuses nothing', async () => {
	const client = failingClient(new RpcTransportError('the wallet went away'))
	assert.deepEqual(await readEnsV2Migration('alice.eth', client), { status: 'unknown', error: { kind: 'transport', message: 'the wallet went away' } })
	assert.equal(await ensV2MigrationRefusal('alice.eth', client), null)
})

test('a wallet on another chain makes the status read unknown and refuses nothing', async () => {
	const client = failingClient(new RpcChainError(CHAIN_ID, 11_155_111n))
	const migration = await readEnsV2Migration('alice.eth', client)
	assert.equal(migration.status, 'unknown')
	assert.equal(migration.status === 'unknown' ? migration.error.kind : null, 'unsupported')
	assert.equal(await ensV2MigrationRefusal('alice.eth', client), null)
})

test('an answer that is not the output the status read declares is unknown and refuses nothing', async () => {
	const { client } = createFakeClient({ [MIGRATION_CALL]: '0x' })
	assert.equal((await readEnsV2Migration('alice.eth', client)).status, 'unknown')
	assert.equal(await ensV2MigrationRefusal('alice.eth', client), null)
})

test('a status outside the three this app reads is unknown rather than a fourth state', async () => {
	const { client } = createFakeClient({ [MIGRATION_CALL]: uintAnswer(3n) })
	assert.deepEqual(await readEnsV2Migration('alice.eth', client), { status: 'unknown', error: { kind: 'transport', message: 'The ENSv2 registry answered 3 for alice.eth, which is not a status this app reads.' } })
	assert.equal(await ensV2MigrationRefusal('alice.eth', client), null)
})

test('a .gwei name is never sent to the ENSv2 registry', async () => {
	const { client, log } = createFakeClient({})
	assert.equal((await readEnsV2Migration('ens.gwei', client)).status, 'unknown')
	assert.deepEqual(log, [])
	assert.equal(await ensV2MigrationRefusal('ens.gwei', client), null)
})

// A `.eth` subname is the other half of that refusal: the id the read keys on is a second-level name's labelhash, so a subname is refused locally rather than asked about under a label the registry does not hold.
test('an .eth subname is never sent to the ENSv2 registry', async () => {
	const { client, log } = createFakeClient({})
	assert.deepEqual(await readEnsV2Migration('sub.alice.eth', client), { status: 'unknown', error: { kind: 'input', field: 'name', message: 'sub.alice.eth is not a second-level .eth name, so the ENSv2 registry is not read for it.' } })
	assert.deepEqual(log, [])
	assert.equal(await ensV2MigrationRefusal('sub.alice.eth', client), null)
})
