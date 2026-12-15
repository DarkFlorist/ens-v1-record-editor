import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeCall, ensV2Registry, gweiAddrCoinRead, gweiNameNft, gweiReverse, registry, resolverAddrCoin, resolverRecordRead, resolverSetAddr, reverseResolver } from '../../src/eth/abi.js'
import { hexToBytes } from '../../src/eth/hex.js'
import { ENS_V2_ETH_REGISTRY, GWEI_NAME_NFT, REGISTRY, ZERO_ADDRESS } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { labelhash, namehash, reverseNodeFor } from '../../src/ens/names.js'
import { ethRecordStore, gweiRecordStore } from '../../src/ens/record-store.js'
import { readAccountNamesRound } from '../../src/app/actions.js'
import { connectedPrimaryName, readEthPrimaryName, readGweiPrimaryName, readPrimaryTarget } from '../../src/ens/reads.js'
import type { PrimaryName } from '../../src/ens/reads.js'
import { RpcRevertError, RpcTransportError } from '../../src/chain/chain-client.js'
import type { BlockHeader, ChainClient, ReadCallRequest } from '../../src/chain/chain-client.js'

// Every read here runs against a scripted chain client: an unscripted call throws, so a read the two systems do not need — a second resolver lookup, a forward read after the reverse answer failed — fails the test instead of passing quietly.

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const WALLET_UPPERCASE: Address = '0x70997970C51812DC3A010C7D01B50E0D17DC79C8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const REVERSE_NODE = reverseNodeFor(WALLET)
const ETH_NAME = 'vitalik.eth'
const ETH_NODE = namehash(ETH_NAME)
const GWEI_NAME = 'ens.gwei'
const GWEI_TOKEN_ID = BigInt(namehash(GWEI_NAME))
const BLOCK: BlockHeader = { blockNumber: 26_428_172n, timestampSeconds: 1_794_839_087n }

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

// `deferAnswers` holds every answer to a later turn of the event loop and meters the calls outstanding at once, which is how a case tells a fan-out from a chain of awaits: two calls issued together are both counted before either answers.
function createFakeClient(answers: Readonly<Record<string, Answer>>, options: { readonly deferAnswers?: boolean } = {}): { client: ChainClient; log: RequestLog[]; peakInFlight: () => number } {
	const log: RequestLog[] = []
	let inFlight = 0
	let peak = 0
	const client: ChainClient = {
		readLatestBlock: async () => BLOCK,
		readCall: async (request: ReadCallRequest) => {
			log.push({ to: request.to, data: request.data, from: request.from, blockNumber: request.blockNumber })
			if (options.deferAnswers !== true) return answerTo(answers, request)
			inFlight += 1
			peak = inFlight > peak ? inFlight : peak
			await new Promise<void>((resolve) => setTimeout(resolve, 0))
			inFlight -= 1
			return answerTo(answers, request)
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	return { client, log, peakInFlight: () => peak }
}

// The scripted answer for one call, so an unscripted one fails the test instead of passing quietly.
function answerTo(answers: Readonly<Record<string, Answer>>, request: ReadCallRequest): Hex {
	const answer = answers[callKey(request.to, request.data)]
	if (answer === undefined) throw new Error(`the test did not script a read of ${request.to} with ${request.data}`)
	if (answer === 'revert') throw new RpcRevertError('0xdeadbeef')
	return answer
}

function word(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function addressAnswer(address: Address): Hex {
	return `0x${address.slice(2).padStart(64, '0')}`
}

function textAnswer(value: string): Hex {
	const bytes = new TextEncoder().encode(value)
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
	return `0x${word(0x20n)}${word(BigInt(bytes.length))}${hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')}`
}

const CALLS = {
	reverseResolver: callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(REVERSE_NODE))),
	reverseName: callKey(RESOLVER, encodeCall(reverseResolver.name, hexToBytes(REVERSE_NODE))),
	forwardResolver: callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(ETH_NODE))),
	forwardAddress: callKey(RESOLVER, encodeCall(resolverRecordRead.addr, hexToBytes(ETH_NODE))),
	forwardCoin: callKey(RESOLVER, encodeCall(resolverAddrCoin.addr, { node: hexToBytes(ETH_NODE), coinType: 60n })),
	gweiReverse: callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.reverseResolve, WALLET)),
	gweiFullName: callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.getFullName, GWEI_TOKEN_ID)),
	gweiOwner: callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID)),
	// The target read asks the same name for its resolver and the address record the record editor shows, and dry-runs the one setter the first step sends.
	targetSetAddrProbe: callKey(RESOLVER, encodeCall(resolverSetAddr.setAddr, { node: hexToBytes(ETH_NODE), address: ZERO_ADDRESS })),
	// The ENSv2 `.eth` registry keys a name by the uint256 of its labelhash, which is the id the BaseRegistrar uses too.
	ensV2Status: callKey(ENS_V2_ETH_REGISTRY, encodeCall(ensV2Registry.getStatus, BigInt(labelhash('vitalik')))),
	gweiExpiry: callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID)),
	gweiEthRecord: callKey(GWEI_NAME_NFT, encodeCall(gweiAddrCoinRead.addr, { id: GWEI_TOKEN_ID, coinType: 60n })),
} as const

// The forward read of a `.eth` name is the record rather than a verdict, so the answers a target read is scripted with are the four a name with a resolver gives.
// `addr(uint256,uint256)` answers bytes, so one address record is the offset word, the length word and the twenty bytes padded to a word.
function gweiAddressBytes(addressHex: string): Hex {
	const hex = addressHex.replace(/^0x/, '')
	if (hex.length === 0) return bytesAnswer('0x')
	return bytesAnswer(`0x${hex}`)
}

function bytesAnswer(bytes: Hex): Hex {
	const hex = bytes.slice(2)
	return `0x${word(0x20n)}${word(BigInt(hex.length / 2))}${hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')}`
}

// The three reads a `.gwei` target needs: the expiry its state is classified from, the holder, and the ETH address record the forward answer is read from.
// The renewal's `getFee` is deliberately unscripted, so a target read that asked for one fails this file's client instead of passing quietly: setting a primary name is not a renewal and no renewal price may refuse it.
function gweiTargetAnswers(addressHex: string): Record<string, Answer> {
	return {
		[CALLS.gweiExpiry]: `0x${word(BLOCK.timestampSeconds + 1_000n)}`,
		[CALLS.gweiOwner]: addressAnswer(WALLET),
		[CALLS.gweiEthRecord]: gweiAddressBytes(addressHex),
	}
}

function ethTargetAnswers(record: Address): Record<string, Answer> {
	return {
		[callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(ETH_NODE)))]: addressAnswer(RESOLVER),
		[CALLS.forwardAddress]: addressAnswer(record),
		[CALLS.targetSetAddrProbe]: '0x',
	}
}

// The same resolver answering only the multicoin getter: `addr(bytes32)` reverts and coin 60 carries the record, which is the one fallback both the account's own name and this panel's target are read with.
function ethMulticoinAnswers(record: Address): Record<string, Answer> {
	return {
		[callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(ETH_NODE)))]: addressAnswer(RESOLVER),
		[CALLS.forwardAddress]: 'revert',
		[CALLS.forwardCoin]: bytesAnswer(record),
		[CALLS.targetSetAddrProbe]: '0x',
	}
}

function ethReverseAnswers(): Record<string, Answer> {
	return {
		[CALLS.reverseResolver]: addressAnswer(RESOLVER),
		[CALLS.reverseName]: textAnswer(ETH_NAME),
		[CALLS.forwardResolver]: addressAnswer(RESOLVER),
		[CALLS.forwardAddress]: addressAnswer(WALLET),
	}
}

function gweiReverseAnswers(): Record<string, Answer> {
	return {
		[CALLS.gweiReverse]: textAnswer(GWEI_NAME),
		[CALLS.gweiFullName]: textAnswer(GWEI_NAME),
		[CALLS.gweiOwner]: addressAnswer(WALLET),
	}
}

test('an account has one reverse node below the reverse TLD, whatever casing its address arrives in', () => {
	assert.equal(REVERSE_NODE, namehash('70997970c51812dc3a010c7d01b50e0d17dc79c8.addr.reverse'))
	assert.equal(reverseNodeFor(WALLET_UPPERCASE), REVERSE_NODE)
})

test('a .eth reverse record that resolves back to the wallet is the primary name', async () => {
	const { client, log, peakInFlight } = createFakeClient(ethReverseAnswers(), { deferAnswers: true })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'set', name: ETH_NAME, system: 'eth' } })
	// Four calls, in the order the answers build them: the registry's answer for the reverse node, that resolver's `name(bytes32)`, the registry's answer for the name, and its `addr(bytes32)`.
	assert.deepEqual(log.map((request) => request.data), [
		encodeCall(registry.resolver, hexToBytes(REVERSE_NODE)),
		encodeCall(reverseResolver.name, hexToBytes(REVERSE_NODE)),
		encodeCall(registry.resolver, hexToBytes(ETH_NODE)),
		encodeCall(resolverRecordRead.addr, hexToBytes(ETH_NODE)),
	])
	// Every call is built from the answer before it, so the chain never has two of them outstanding at once.
	assert.equal(peakInFlight(), 1)
	// No sender is passed and every call is pinned to the block the read was made at, so no read resolves its own "latest" and none of them is a write's dry run.
	assert.ok(log.every((request) => request.from === undefined && request.blockNumber === BLOCK.blockNumber))
})

test('an account whose reverse node has no resolver has no primary name', async () => {
	const { client, log } = createFakeClient({ [CALLS.reverseResolver]: addressAnswer(ZERO_ADDRESS) })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'not-set' } })
	// Without a resolver there is nothing to read a name from, so no `name(bytes32)` call is made at all.
	assert.deepEqual(log.map((request) => request.data), [encodeCall(registry.resolver, hexToBytes(REVERSE_NODE))])
})

test('an empty .eth reverse record is no primary name', async () => {
	const { client, log } = createFakeClient({ ...ethReverseAnswers(), [CALLS.reverseName]: textAnswer('') })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'not-set' } })
	assert.equal(log.length, 2, 'the forward resolution is not read for a name that was never set')
})

// A reverse record whose forward answer does not name this account is disconnected from it, and which of the ways that happened is not a fact the reader acts on: a record pointing at another account, one that is unset, and one no resolver answers all carry the reverse-answered name, because that is the name the tab's value line states as disconnected.
test('a .eth name that resolves to another address is disconnected from the account', async () => {
	const { client } = createFakeClient({ ...ethReverseAnswers(), [CALLS.forwardAddress]: addressAnswer(OWNER) })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: ETH_NAME } })
})

test('a .eth name whose forward resolution has no resolver is disconnected from the account', async () => {
	const { client, log } = createFakeClient({ ...ethReverseAnswers(), [CALLS.forwardResolver]: addressAnswer(ZERO_ADDRESS) })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: ETH_NAME } })
	assert.equal(log.length, 3, 'the address record is not read from a resolver the registry did not report')
})

test('an unset ETH address record leaves the name the reverse record holds disconnected', async () => {
	const { client } = createFakeClient({ ...ethReverseAnswers(), [CALLS.forwardAddress]: addressAnswer(ZERO_ADDRESS) })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: ETH_NAME } })
})

test('a resolver that answers neither forward read leaves the name the reverse record holds disconnected', async () => {
	const { client } = createFakeClient({ ...ethReverseAnswers(), [CALLS.forwardAddress]: 'revert', [CALLS.forwardCoin]: 'revert' })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: ETH_NAME } })
})

test('a forward answer this app cannot decode leaves the name the reverse record holds disconnected', async () => {
	const { client } = createFakeClient({ ...ethReverseAnswers(), [CALLS.forwardAddress]: '0x12', [CALLS.forwardCoin]: '0x12' })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: ETH_NAME } })
})

// A contract that is no resolver answers empty bytes rather than reverting, so neither forward getter answers anything this module can read: the reverse read states the name as disconnected, exactly as it does for answers that never arrived.
test('a resolver that is no contract at all leaves the name the reverse record holds disconnected', async () => {
	const { client } = createFakeClient({ ...ethReverseAnswers(), [CALLS.forwardAddress]: '0x', [CALLS.forwardCoin]: '0x' })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: ETH_NAME } })
})

test('a reverse record is cross-checked in its normalized spelling, and the name shown is that spelling', async () => {
	const { client } = createFakeClient({ ...ethReverseAnswers(), [CALLS.reverseName]: textAnswer('Vitalik.ETH') })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'set', name: ETH_NAME, system: 'eth' } })
})

test('a reverse record that is not a name this app can read is not cross-checked', async () => {
	const { client, log } = createFakeClient({ ...ethReverseAnswers(), [CALLS.reverseName]: textAnswer('not a name') })

	const result = await readEthPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'not-cross-checked' } })
	assert.equal(log.length, 2, 'no name is looked up for a string that is not one')
})

test('a .gwei reverse answer the token confirms is the primary name', async () => {
	const { client, log, peakInFlight } = createFakeClient(gweiReverseAnswers(), { deferAnswers: true })

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'set', name: GWEI_NAME, system: 'gwei' } })
	// Three calls as a set, every one on `NameNFT` itself: the `.gwei` system has no registry to ask for a resolver.
	assert.deepEqual(new Set(log.map((request) => request.to)), new Set([GWEI_NAME_NFT]))
	assert.deepEqual(new Set(log.map((request) => request.data)), new Set([
		encodeCall(gweiReverse.reverseResolve, WALLET),
		encodeCall(gweiReverse.getFullName, GWEI_TOKEN_ID),
		encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID),
	]))
	// The reverse answer is asked first, because the token id is derived from it; the token's name and its holder are then two questions about that one id, and neither is an input to the other, so they are issued together and the round carries two calls at once.
	assert.equal(log[0]?.data, encodeCall(gweiReverse.reverseResolve, WALLET))
	assert.equal(peakInFlight(), 2)
	assert.ok(log.every((request) => request.from === undefined && request.blockNumber === BLOCK.blockNumber))
})

test('an empty .gwei reverse answer is no primary name', async () => {
	const { client, log } = createFakeClient({ [CALLS.gweiReverse]: textAnswer('') })

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'not-set' } })
	assert.equal(log.length, 1, 'the token is not looked up for an answer that names no token')
})

test('a .gwei name this wallet does not hold is disconnected from the account', async () => {
	const { client } = createFakeClient({ ...gweiReverseAnswers(), [CALLS.gweiOwner]: addressAnswer(OWNER) })

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: GWEI_NAME } })
})

test('a .gwei name whose token answers another name leaves the reverse name disconnected', async () => {
	const { client, log } = createFakeClient({ ...gweiReverseAnswers(), [CALLS.gweiFullName]: textAnswer('other.gwei') })

	const result = await readGweiPrimaryName(WALLET, client)

	// The holder answers this wallet and the read still confirms nothing, because the token's name is the gate on it: the null result is the holder's answer dropped, not a holder that did not answer.
	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: GWEI_NAME } })
	assert.equal(log.length, 3, 'the name and the holder are issued together, so a name that does not match has already paid for the holder')
	assert.deepEqual(log.map((request) => request.data), [
		encodeCall(gweiReverse.reverseResolve, WALLET),
		encodeCall(gweiReverse.getFullName, GWEI_TOKEN_ID),
		encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID),
	])
})

test('a .gwei reverse answer naming a token the contract does not know is disconnected', async () => {
	const foreignName = 'vitalik.eth'
	const foreignId = BigInt(namehash(foreignName))
	// The id the reverse answer derives is not one the contract holds, so the token's name read reverts and nothing is asked past it.
	const { client } = createFakeClient({
		[CALLS.gweiReverse]: textAnswer(foreignName),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.getFullName, foreignId))]: 'revert',
	})

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: foreignName } })
})

test('a .gwei holder read that reverts leaves the reverse name disconnected', async () => {
	const { client } = createFakeClient({ ...gweiReverseAnswers(), [CALLS.gweiOwner]: 'revert' })

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'unset', reason: 'disconnected', name: GWEI_NAME } })
})

// The scripted answers with chosen calls faulting instead of answering, so a case can state what a transport fault on one call does to the read that call belongs to.
function faultingClient(answers: Readonly<Record<string, Answer>>, faults: Readonly<Record<string, string>>): { client: ChainClient; log: RequestLog[] } {
	const scripted = createFakeClient(answers)
	const client: ChainClient = {
		...scripted.client,
		readCall: async (request) => {
			const message = faults[callKey(request.to, request.data)]
			if (message !== undefined) throw new RpcTransportError(message)
			return scripted.client.readCall(request)
		},
	}
	return { client, log: scripted.log }
}

test('a .gwei reverse answer is cross-checked in its normalized spelling, and the name shown is that spelling', async () => {
	const { client } = createFakeClient({ ...gweiReverseAnswers(), [CALLS.gweiReverse]: textAnswer('ENS.gwei') })

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: true, value: { status: 'set', name: GWEI_NAME, system: 'gwei' } })
})

// A fault the name match lets through is the read's own failure, because the holder is asked only after the token's name has matched.
test('a .gwei holder read that faults under this token fails the read', async () => {
	const { client } = faultingClient(gweiReverseAnswers(), { [CALLS.gweiOwner]: 'the wallet went away' })

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: false, error: { kind: 'transport', message: 'the wallet went away' } })
})

// The token's name and its holder are one round trip, so a fault on either fails the read: a fault on the name fails it whether or not the holder answered, because the name is the gate the answer has to pass.
test('a .gwei name read that faults fails the read, and the holder it asked with it is no answer', async () => {
	const { client, log } = faultingClient(gweiReverseAnswers(), { [CALLS.gweiFullName]: 'the name read failed' })

	const result = await readGweiPrimaryName(WALLET, client)

	assert.deepEqual(result, { ok: false, error: { kind: 'transport', message: 'the name read failed' } })
	// The call that faulted is never logged, so the two that are show the round the fault ended: the reverse answer, and the holder the same round trip asked for beside the name.
	assert.deepEqual(log.map((request) => request.data), [encodeCall(gweiReverse.reverseResolve, WALLET), encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID)])
})

// A provider that cannot answer is not a wallet without a primary name: the two reasons an unset answer carries are facts about the account, and a failed request is not one of them.
test('a provider that cannot answer is a read error rather than a primary name', async () => {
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
	const expected = { ok: false, error: { kind: 'transport', message: 'the wallet went away' } }

	assert.deepEqual(await readEthPrimaryName(WALLET, client), expected)
	assert.deepEqual(await readGweiPrimaryName(WALLET, client), expected)
})

// The account's own lookup is the one place both systems are read in one round, so this case drives the round the product starts rather than rebuilding the pair by hand: a round that went back to two sequential awaits fails here on the peak in flight rather than passing on the test's own `Promise.all`.
// The block is measured once before the fan-out and both reads take that block's client: the two answers a panel compares were answered at one block, however their calls interleave.
test('the account\'s two names are read by one round, and their first calls are in flight together', async () => {
	let blockReads = 0
	const scripted = createFakeClient({ ...gweiReverseAnswers(), ...ethReverseAnswers() }, { deferAnswers: true })
	// A chain that advances a block on every reading, which is the block a read would follow if it resolved its own "latest" instead of asking the round's client.
	const client: ChainClient = {
		...scripted.client,
		readLatestBlock: async () => {
			blockReads += 1
			return { blockNumber: BLOCK.blockNumber + BigInt(blockReads), timestampSeconds: BLOCK.timestampSeconds + BigInt(blockReads) }
		},
	}

	const round = await readAccountNamesRound(client, WALLET)

	assert.ok(round.ok)
	assert.deepEqual(round.value.gwei, { status: 'set', name: GWEI_NAME, system: 'gwei' })
	assert.deepEqual(round.value.eth, { status: 'set', name: ETH_NAME, system: 'eth' })
	assert.equal(blockReads, 1, 'the round measures one block and both systems ask the pinned client for it')
	// Every read is the round's own block, so neither system measured a second one of its own.
	assert.ok(scripted.log.every((request) => request.blockNumber === round.value.blockNumber))
	// The two systems ask their first question before either answer arrives, so the round costs the longer system rather than the sum of the two.
	const firstTwo = scripted.log.slice(0, 2).map((request) => request.to)
	assert.ok(firstTwo.includes(GWEI_NAME_NFT) && firstTwo.includes(REGISTRY))
	// Seven calls: the `.gwei` reverse answer, its token's name and holder, then the `.eth` reverse node's resolver, its `name(bytes32)`, the name's resolver and its address record.
	assert.equal(scripted.log.length, 7)
	// The two systems run together, and the `.gwei` branch issues the token's name and its holder as one round trip, so three calls is the most the round ever has outstanding: one on the `.eth` side and the pair on the `.gwei` side.
	assert.equal(scripted.peakInFlight(), 3, 'the two systems together, with the `.gwei` token name and holder issued as one round trip')
})

// The target read is the one answer both steps are decided from, so it carries the forward record beside the resolver and the write permission the Records tab would report; the holder is nobody's question here, so the read does not ask for it.
test('the .eth target read carries the address record beside the resolver and the write permission', async () => {
	const { client, log } = createFakeClient(ethTargetAnswers(OWNER))

	const result = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, client)

	assert.deepEqual(result, { ok: true, value: { system: 'eth', name: ETH_NAME, isMigrated: false, permission: { permission: 'writable', store: ethRecordStore(ETH_NODE, RESOLVER) }, forward: OWNER } })
	// The ownership read is not made at all: nothing in this read acts on the account that holds the name, so the round pays for no `Registry.owner` or wrapper-holder answer.
	assert.ok(log.every((request) => request.data !== encodeCall(registry.owner, hexToBytes(ETH_NODE))))
	// The write permission is the record editor's own dry run, so it is the only call made from the account: nothing else here is a write's simulation.
	assert.deepEqual(log.filter((request) => request.from !== undefined).map((request) => request.data), [encodeCall(resolverSetAddr.setAddr, { node: hexToBytes(ETH_NODE), address: ZERO_ADDRESS })])
	assert.ok(log.every((request) => request.blockNumber === BLOCK.blockNumber))
})

test('an .eth name with no address record and one pointing elsewhere are different forward answers', async () => {
	const unset = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, createFakeClient(ethTargetAnswers(ZERO_ADDRESS)).client)
	assert.equal(unset.ok ? unset.value.forward : 'unreadable', null)

	const elsewhere = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, createFakeClient(ethTargetAnswers(OWNER)).client)
	assert.equal(elsewhere.ok ? elsewhere.value.forward : null, OWNER)
})

// The forward read is one rule whichever question asked it, so a resolver that answers only the multicoin getter confirms the account's own name and reads the same name as a target pointing at the same account.
test('a resolver answering only the coin-60 getter confirms the name as the account holds it and as a target', async () => {
	const reverse: Record<string, Answer> = { ...ethMulticoinAnswers(WALLET), [CALLS.reverseResolver]: addressAnswer(RESOLVER), [CALLS.reverseName]: textAnswer(ETH_NAME) }

	const primary = await readEthPrimaryName(WALLET, createFakeClient(reverse).client)
	assert.deepEqual(primary, { ok: true, value: { status: 'set', name: ETH_NAME, system: 'eth' } })

	const target = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, createFakeClient(ethMulticoinAnswers(WALLET)).client)
	assert.equal(target.ok ? target.value.forward : null, WALLET)
})

// A resolver that refuses this account's dry run is the same refusal the Records tab renders, so the first step is refused from this answer rather than from a click that would revert.
test('a resolver that refuses the setAddr dry run answers a target this account cannot write', async () => {
	const answers: Record<string, Answer> = { ...ethTargetAnswers(WALLET), [CALLS.targetSetAddrProbe]: 'revert' }

	const result = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, createFakeClient(answers).client)

	assert.equal(result.ok ? result.value.permission.permission : null, 'no-permission')
	assert.equal(result.ok ? result.value.forward : null, WALLET)
})

// An account with no code answers every call with empty bytes and has no guard to refuse a dry run, so a resolver this app cannot drive reaches this read as accepted setters and getters that answer nothing: the tab has no step to offer, and the one sentence states why.
// A getter that reverts is the same fact, because neither of the two getters a forward answer is made of answered.
test('the .eth target read answers the unknown resolver sentence when neither forward getter answers', async () => {
	for (const answer of ['revert', '0x'] as const) {
		const answers: Record<string, Answer> = { ...ethTargetAnswers(WALLET), [CALLS.forwardAddress]: answer, [CALLS.forwardCoin]: answer }

		const result = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, createFakeClient(answers).client)

		assert.deepEqual(result, { ok: false, error: { kind: 'unsupported', what: 'Unknown resolver configured.' } }, `expected ${answer} to be an unknown resolver`)
	}
})

// A fault that is not an answer is not an unknown resolver either: the read fails with the sentence the adapter raised rather than with a statement about the name's configuration.
test('a transport fault during the .eth target read is the failure it is, not an unknown resolver', async () => {
	const { client: scripted } = createFakeClient(ethTargetAnswers(WALLET))
	const client: ChainClient = {
		...scripted,
		readCall: async (request) => {
			if (callKey(request.to, request.data) === CALLS.forwardAddress) throw new RpcTransportError('the wallet went away')
			return scripted.readCall(request)
		},
	}

	const result = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, client)

	assert.deepEqual(result, { ok: false, error: { kind: 'transport', message: 'the wallet went away' } })
})

test('an .eth name the registry points at no resolver answers no resolver and nothing to write', async () => {
	const answers: Record<string, Answer> = { ...ethTargetAnswers(WALLET), [CALLS.forwardResolver]: addressAnswer(ZERO_ADDRESS) }

	const result = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, createFakeClient(answers).client)

	assert.equal(result.ok ? result.value.permission.permission : 'no-resolver', 'no-resolver')
	assert.equal(result.ok ? result.value.forward : WALLET, null)
})

test('a .eth target ENSv2 holds answers a migrated target', async () => {
	const answers: Record<string, Answer> = { ...ethTargetAnswers(WALLET), [CALLS.ensV2Status]: `0x${word(2n)}` }

	const result = await readPrimaryTarget({ system: 'eth', name: ETH_NAME }, WALLET, createFakeClient(answers).client)

	assert.equal(result.ok && result.value.system === 'eth' ? result.value.isMigrated : null, true)
})

// `NameNFT` answers the ETH row through its multicoin getter, whose fallback is the token owner: an unset record and a record repeating the owner read alike, and the holder stands in for the record the name does not carry.
test('a .gwei target read answers the token owner as the forward address when the record is unset', async () => {
	for (const record of ['0x', `0x${WALLET.slice(2)}`]) {
		const result = await readPrimaryTarget({ system: 'gwei', name: GWEI_NAME }, WALLET, createFakeClient(gweiTargetAnswers(record)).client)
		assert.deepEqual(result, { ok: true, value: { system: 'gwei', name: GWEI_NAME, tokenId: GWEI_TOKEN_ID, state: { status: 'active' }, permission: { permission: 'writable', store: gweiRecordStore(namehash(GWEI_NAME)) }, forward: WALLET } })
	}
})

// The token's facts are read once in a round: the expiry and the holder answer both the target's own state and the write permission, so the permission is decided from those answers rather than from a second read of the same token at the same block.
test('a .gwei target read asks the token for its facts once', async () => {
	const { client, log } = createFakeClient(gweiTargetAnswers('0x'))

	await readPrimaryTarget({ system: 'gwei', name: GWEI_NAME }, WALLET, client)

	assert.deepEqual(log.map((request) => request.data), [
		encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID),
		encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID),
		encodeCall(gweiAddrCoinRead.addr, { id: GWEI_TOKEN_ID, coinType: 60n }),
	])
	assert.ok(log.every((request) => request.blockNumber === BLOCK.blockNumber))
})

test('a .gwei ETH address record another account holds is the forward answer', async () => {
	const result = await readPrimaryTarget({ system: 'gwei', name: GWEI_NAME }, WALLET, createFakeClient(gweiTargetAnswers(`0x${OWNER.slice(2)}`)).client)

	assert.equal(result.ok ? result.value.forward : WALLET, OWNER)
})

test('a .gwei name another account holds answers a target this account cannot write', async () => {
	const answers: Record<string, Answer> = { ...gweiTargetAnswers('0x'), [CALLS.gweiOwner]: addressAnswer(OWNER) }

	const result = await readPrimaryTarget({ system: 'gwei', name: GWEI_NAME }, WALLET, createFakeClient(answers).client)

	assert.equal(result.ok ? result.value.permission.permission : null, 'no-permission')
	assert.equal(result.ok && result.value.permission.permission === 'no-permission' ? result.value.permission.reason : null, 'not-owner')
})

// The connected account's own name is a choice between two answers, and it is made on the answers rather than on the raw records: `set` is the read layer's own verdict that the reverse record names a name that resolves forward to this account.
const GWEI_SET: PrimaryName = { status: 'set', name: GWEI_NAME, system: 'gwei' }
const ETH_SET: PrimaryName = { status: 'set', name: ETH_NAME, system: 'eth' }
const NOT_SET: PrimaryName = { status: 'unset', reason: 'not-set' }
const NOT_CROSS_CHECKED: PrimaryName = { status: 'unset', reason: 'not-cross-checked' }
const DISCONNECTED: PrimaryName = { status: 'unset', reason: 'disconnected', name: ETH_NAME }

test('the connected account shows its .gwei name when both systems have one set', () => {
	assert.equal(connectedPrimaryName(GWEI_SET, ETH_SET), GWEI_NAME)
})

test('the connected account shows its .eth name when no .gwei name is set', () => {
	assert.equal(connectedPrimaryName(NOT_SET, ETH_SET), ETH_NAME)
	// A `.gwei` reverse record that does not resolve forward to the account is not a name this account shows, so the `.eth` one is next in line.
	assert.equal(connectedPrimaryName(DISCONNECTED, ETH_SET), ETH_NAME)
})

test('a reverse record that is not properly configured answers no connected name', () => {
	assert.equal(connectedPrimaryName(NOT_SET, NOT_SET), null)
	assert.equal(connectedPrimaryName(NOT_CROSS_CHECKED, NOT_SET), null)
	assert.equal(connectedPrimaryName(NOT_SET, NOT_CROSS_CHECKED), null)
	assert.equal(connectedPrimaryName(DISCONNECTED, NOT_SET), null)
	assert.equal(connectedPrimaryName(NOT_SET, DISCONNECTED), null)
	assert.equal(connectedPrimaryName(DISCONNECTED, DISCONNECTED), null)
})
