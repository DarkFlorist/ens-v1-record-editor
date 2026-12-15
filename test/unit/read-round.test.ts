import assert from 'node:assert/strict'
import { test } from 'node:test'
import { baseRegistrar, encodeCall, encodeCallWithoutArguments, ethRenewerV1, registry, resolverAddrCoin, resolverRecordRead, resolverSetAddr, resolverSetAddrCoin, resolverWrite, usdc } from '../../src/eth/abi.js'
import { hexToBytes } from '../../src/eth/hex.js'
import { ETH_RENEWER_V1, USDC, ZERO_ADDRESS } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { labelhash, namehash } from '../../src/ens/names.js'
import { readEthBalance, readEthStatus, readRecords, readResolver, readRound, readUsdc, readWritePermission } from '../../src/ens/reads.js'
import { ethRecordStore } from '../../src/ens/record-store.js'
import type { BlockHeader, ChainClient, ReadCallRequest } from '../../src/chain/chain-client.js'

// A panel records a `blockNumber` beside numbers that were read in several calls, so the round is what makes that block the truth: every read in it — including the native balance, which has no block argument of its own — is pinned to the block the round resolved.

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const NODE = namehash('vitalik.eth')
const NODE_BYTES = hexToBytes(NODE)
const TOKEN_ID = BigInt(labelhash('vitalik'))
const START_BLOCK = 26_428_172n
const ONE_YEAR = 31_536_000n

type Logged = {
	readonly to: Address
	readonly data: Hex
	readonly blockNumber: bigint | undefined
	readonly from: Address | undefined
}

function word(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function uintAnswer(value: bigint): Hex {
	return `0x${word(value)}`
}

function addressAnswer(address: Address): Hex {
	return `0x${address.slice(2).padStart(64, '0')}`
}

// The ABI layout of an empty dynamic value: an offset to a zero length.
function emptyDynamic(): Hex {
	return `0x${word(0x20n)}${word(0n)}`
}

function selectorOf(data: Hex): string {
	return data.slice(0, 10)
}

// The write setters the record form can send, one per setter class and in the order the curated fields name them: the ETH address overload, another coin's, a text key, and the content hash.
const SETTER_SELECTORS: readonly string[] = [
	selectorOf(encodeCall(resolverSetAddr.setAddr, { node: NODE_BYTES, address: ZERO_ADDRESS })),
	selectorOf(encodeCall(resolverSetAddrCoin.setAddr, { node: NODE_BYTES, coinType: 0n, addressBytes: new Uint8Array() })),
	selectorOf(encodeCall(resolverWrite.setText, { node: NODE_BYTES, key: 'description', value: '' })),
	selectorOf(encodeCall(resolverWrite.setContenthash, { node: NODE_BYTES, hash: new Uint8Array() })),
]

// A chain that advances one block every time it is asked for the latest one, which is what a read that is not pinned to a round would follow.
// An unscripted call throws, so a stray read fails the test.
function advancingClient(): { client: ChainClient; log: Logged[]; balanceBlocks: bigint[] } {
	const log: Logged[] = []
	const balanceBlocks: bigint[] = []
	let resolved = 0
	const answers = new Map<string, Hex>([
		[selectorOf(encodeCall(registry.resolver, NODE_BYTES)), addressAnswer(RESOLVER)],
		[selectorOf(encodeCall(registry.owner, NODE_BYTES)), addressAnswer(OWNER)],
		[selectorOf(encodeCall(usdc.balanceOf, WALLET)), uintAnswer(15_000_000n)],
		[selectorOf(encodeCall(usdc.allowance, { owner: WALLET, spender: ETH_RENEWER_V1 })), uintAnswer(2_000_000n)],
		[selectorOf(encodeCall(baseRegistrar.nameExpires, TOKEN_ID)), uintAnswer(2_000n)],
		[selectorOf(encodeCallWithoutArguments(ethRenewerV1.GRACE_PERIOD)), uintAnswer(7_776_001n)],
		[selectorOf(encodeCall(ethRenewerV1.isRenewable, 'vitalik')), uintAnswer(1n)],
		[selectorOf(encodeCall(ethRenewerV1.getRemainingGracePeriod, 'vitalik')), uintAnswer(0n)],
		[selectorOf(encodeCall(ethRenewerV1.getRenewPrice, { label: 'vitalik', duration: ONE_YEAR, paymentToken: USDC })), uintAnswer(8_000_021n)],
		[selectorOf(encodeCall(resolverRecordRead.addr, NODE_BYTES)), addressAnswer(ZERO_ADDRESS)],
		[selectorOf(encodeCall(resolverAddrCoin.addr, { node: NODE_BYTES, coinType: 0n })), emptyDynamic()],
		[selectorOf(encodeCall(resolverRecordRead.text, { node: NODE_BYTES, key: 'description' })), emptyDynamic()],
		[selectorOf(encodeCall(resolverRecordRead.contenthash, NODE_BYTES)), emptyDynamic()],
		[selectorOf(encodeCall(resolverWrite.setText, { node: NODE_BYTES, key: 'description', value: '' })), '0x'],
		[selectorOf(encodeCall(resolverSetAddr.setAddr, { node: NODE_BYTES, address: ZERO_ADDRESS })), '0x'],
		[selectorOf(encodeCall(resolverSetAddrCoin.setAddr, { node: NODE_BYTES, coinType: 0n, addressBytes: new Uint8Array() })), '0x'],
		[selectorOf(encodeCall(resolverWrite.setContenthash, { node: NODE_BYTES, hash: new Uint8Array() })), '0x'],
	])
	const client: ChainClient = {
		readLatestBlock: async (): Promise<BlockHeader> => {
			resolved += 1
			return { blockNumber: START_BLOCK + BigInt(resolved), timestampSeconds: 1_000n + BigInt(resolved) }
		},
		readCall: async (request: ReadCallRequest) => {
			log.push({ to: request.to, data: request.data, blockNumber: request.blockNumber, from: request.from })
			const answer = answers.get(selectorOf(request.data))
			if (answer === undefined) throw new Error(`the test did not script a read of ${request.to} with ${selectorOf(request.data)}`)
			return answer
		},
		readBalance: async (_account, blockNumber) => {
			balanceBlocks.push(blockNumber ?? -1n)
			return 0n
		},
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	return { client, log, balanceBlocks }
}

test('every read of one round is pinned to the block the round resolved', async () => {
	const { client, log, balanceBlocks } = advancingClient()
	const round = await readRound(client)
	assert.ok(round.ok)
	const block = round.value.block
	assert.deepEqual(await round.value.client.readLatestBlock(), block)

	const usdcSnapshot = await readUsdc(WALLET, round.value.client)
	const resolver = await readResolver(NODE, round.value.client)
	assert.ok(resolver.ok)
	const store = resolver.value === null ? null : ethRecordStore(NODE, resolver.value)
	const records = await readRecords(store, round.value.client)
	assert.ok(records.ok)
	const permission = await readWritePermission(store, WALLET, records.value.values.map((read) => read.field), round.value.client)
	const balance = await readEthBalance(WALLET, round.value.client)
	assert.ok(usdcSnapshot.ok && permission.ok && balance.ok)

	assert.equal(records.value.blockNumber, block.blockNumber)
	assert.ok(log.length > 3)
	assert.ok(log.every((request) => request.blockNumber === block.blockNumber))
	assert.deepEqual(balanceBlocks, [block.blockNumber])
})

test('a name status read in a round carries the round block as its clock', async () => {
	const { client, log } = advancingClient()
	const round = await readRound(client)
	assert.ok(round.ok)

	const status = await readEthStatus('vitalik.eth', ONE_YEAR, round.value.client)
	assert.ok(status.ok)
	assert.equal(status.value.state.status, 'active')
	assert.equal(status.value.clock.blockNumber, round.value.block.blockNumber)
	assert.equal(status.value.quote?.blockNumber, round.value.block.blockNumber)
	assert.ok(log.every((request) => request.blockNumber === round.value.block.blockNumber))
})

test('the resolver is looked up once and the dry run answers for that same resolver at the same block', async () => {
	const { client, log } = advancingClient()
	const round = await readRound(client)
	assert.ok(round.ok)

	const resolver = await readResolver(NODE, round.value.client)
	assert.ok(resolver.ok)
	const store = resolver.value === null ? null : ethRecordStore(NODE, resolver.value)
	const records = await readRecords(store, round.value.client)
	assert.ok(records.ok)
	const permission = await readWritePermission(store, WALLET, records.value.values.map((read) => read.field), round.value.client)
	assert.ok(permission.ok)
	assert.deepEqual(permission.value, { permission: 'writable', store: ethRecordStore(NODE, RESOLVER) })

	const resolverLookups = log.filter((request) => selectorOf(request.data) === selectorOf(encodeCall(registry.resolver, NODE_BYTES)))
	assert.equal(resolverLookups.length, 1)
	assert.equal(resolverLookups[0]?.blockNumber, round.value.block.blockNumber)
	const dryRun = log.filter((request) => request.from === WALLET)
	assert.deepEqual(dryRun.map((request) => selectorOf(request.data)), SETTER_SELECTORS)
	assert.ok(dryRun.every((request) => request.blockNumber === round.value.block.blockNumber))
	assert.ok(dryRun.every((request) => request.to === RESOLVER))
})

test('a round reports a block it could not resolve as an error value', async () => {
	const client: ChainClient = {
		readLatestBlock: async () => {
			throw new Error('the wallet went away')
		},
		readCall: async () => '0x',
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	const round = await readRound(client)
	assert.equal(round.ok, false)
	assert.equal(round.ok === false ? round.error.kind : null, 'transport')
})
