import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChainClient, MAX_UINT256_QUANTITY, RpcChainError, RpcRevertError, RpcTimeoutError, RpcTransportError } from '../../src/chain/chain-client.js'
import type { ChainRequestPort, StartTimer } from '../../src/chain/chain-client.js'
import { CHAIN_ID, MAX_TIMESTAMP_SECONDS, USDC } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { toAppError } from '../../src/errors.js'

const HASH: Hex = `0x${'11'.repeat(32)}`
const TRY_AGAIN_TEXT = 'Reload this page to try again.'
const CHAIN_UNREADABLE_TEXT = 'Your wallet did not report which chain it is on, so nothing was read. Switch your wallet to Ethereum mainnet, then try again.'
const BLOCK_UNREADABLE_TEXT = `The latest block did not come back from your wallet in a form this app can read, so nothing was shown. ${TRY_AGAIN_TEXT}`
const CONTRACT_ANSWER_UNREADABLE_TEXT = `The contract's answer did not come back from your wallet in a form this app can read, so nothing was shown. ${TRY_AGAIN_TEXT}`
const BALANCE_UNREADABLE_TEXT = `Your ETH balance did not come back from your wallet in a form this app can read, so nothing was shown. ${TRY_AGAIN_TEXT}`
const COUNT_UNREADABLE_TEXT = 'The count of transactions your account has mined did not come back from your wallet in a form this app can read, so this app cannot tell whether your transaction is still waiting. Check the transaction on a block explorer before trying again.'
const RECEIPT_UNREADABLE_TEXT = 'The transaction\'s receipt did not come back from your wallet in a form this app can read, so this app cannot tell whether the transaction landed. Check the transaction on a block explorer before trying again.'
const TRANSACTION_UNREADABLE_TEXT = 'The state of your transaction did not come back from your wallet in a form this app can read, so this app cannot tell whether it is still waiting. Check the transaction on a block explorer before trying again.'
const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'

type ProviderCall = {
	readonly method: string
	readonly params: readonly unknown[]
}

type ProviderAnswer = (call: ProviderCall) => Promise<unknown>

function fakeProvider(answer: ProviderAnswer): { provider: ChainRequestPort; log: ProviderCall[] } {
	const log: ProviderCall[] = []
	const provider: ChainRequestPort = {
		request: async (request) => {
			const call: ProviderCall = { method: request.method, params: request.params ?? [] }
			log.push(call)
			return answer(call)
		},
	}
	return { provider, log }
}

function answering(results: Readonly<Record<string, unknown>>): { provider: ChainRequestPort; log: ProviderCall[] } {
	return fakeProvider(async (call) => {
		if (!(call.method in results)) throw new Error(`the test did not script an answer for ${call.method}`)
		return results[call.method]
	})
}

const neverFires: StartTimer = () => () => undefined

function client(provider: ChainRequestPort, options: { readonly timeoutMillis?: number; readonly setTimer?: StartTimer } = {}) {
	return createChainClient({ provider, setTimer: options.setTimer ?? neverFires, ...(options.timeoutMillis === undefined ? {} : { timeoutMillis: options.timeoutMillis }) })
}

function blockWithTimestamp(timestampSeconds: bigint): Record<string, unknown> {
	return { number: '0x1932fe4', timestamp: `0x${timestampSeconds.toString(16)}` }
}

test('every read goes through the provider, after one chain check', async () => {
	const { provider, log } = answering({ eth_chainId: '0x1', eth_getBlockByNumber: blockWithTimestamp(1_795_910_703n) })
	const readLatestBlock = client(provider).readLatestBlock

	assert.deepEqual(await readLatestBlock(), { blockNumber: 26_423_268n, timestampSeconds: 1_795_910_703n })
	assert.deepEqual(log.map((call) => call.method), ['eth_chainId', 'eth_getBlockByNumber'])
	assert.deepEqual(log[1]?.params, ['latest', false])
})

test('a latest block without a timestamp is a transport error the panel can read', async () => {
	const { provider } = answering({ eth_chainId: '0x1', eth_getBlockByNumber: { number: '0x1932fe4' } })
	await assert.rejects(client(provider).readLatestBlock(), { name: 'RpcTransportError', message: BLOCK_UNREADABLE_TEXT })
})

// The block timestamp is the clock every expiry and grace comparison is made against, so it is held to the bound the read layer holds an expiry to.
test('a block timestamp past the shared bound is a transport error, and the bound itself is not', async () => {
	const beyond = answering({ eth_chainId: '0x1', eth_getBlockByNumber: blockWithTimestamp(MAX_TIMESTAMP_SECONDS + 1n) })
	await assert.rejects(client(beyond.provider).readLatestBlock(), { name: 'RpcTransportError', message: BLOCK_UNREADABLE_TEXT })

	const absurd = answering({ eth_chainId: '0x1', eth_getBlockByNumber: blockWithTimestamp(2n ** 200n) })
	await assert.rejects(client(absurd.provider).readLatestBlock(), { name: 'RpcTransportError', message: BLOCK_UNREADABLE_TEXT })

	const atBound = answering({ eth_chainId: '0x1', eth_getBlockByNumber: blockWithTimestamp(MAX_TIMESTAMP_SECONDS) })
	assert.deepEqual(await client(atBound.provider).readLatestBlock(), {
		blockNumber: 26_423_268n,
		timestampSeconds: MAX_TIMESTAMP_SECONDS,
	})
})

// A balance is a uint256 on chain, and a node answers it as a hex string of any length: a value above the maximum would satisfy a plan precondition no account could ever satisfy, so the read fails instead, and the maximum itself is still a balance this app reads.
test('a native balance above the uint256 maximum is a transport error, and the maximum itself is read', async () => {
	const beyondMax = answering({ eth_chainId: '0x1', eth_getBalance: `0x${(MAX_UINT256_QUANTITY + 1n).toString(16)}` })
	await assert.rejects(client(beyondMax.provider).readBalance(USDC), { name: 'RpcTransportError', message: BALANCE_UNREADABLE_TEXT })

	const absurd = answering({ eth_chainId: '0x1', eth_getBalance: `0x${(2n ** 400n).toString(16)}` })
	await assert.rejects(client(absurd.provider).readBalance(USDC), { name: 'RpcTransportError', message: BALANCE_UNREADABLE_TEXT })

	const atMax = answering({ eth_chainId: '0x1', eth_getBalance: `0x${MAX_UINT256_QUANTITY.toString(16)}` })
	assert.equal(await client(atMax.provider).readBalance(USDC), MAX_UINT256_QUANTITY)
})

test('the chain check is asked once per client, not once per read', async () => {
	const { provider, log } = answering({ eth_chainId: '0x1', eth_getBalance: '0x0', eth_getTransactionCount: '0x2' })
	const chainClient = client(provider)

	await chainClient.readBalance(USDC)
	await chainClient.readTransactionCount(WALLET)

	assert.equal(log.filter((call) => call.method === 'eth_chainId').length, 1)
	assert.deepEqual(log[1], { method: 'eth_getBalance', params: [USDC, 'latest'] })
})

test('a wallet on another chain is reported before anything is read', async () => {
	const { provider, log } = answering({ eth_chainId: '0xaa36a7' })
	const chainClient = client(provider)

	await assert.rejects(chainClient.readBalance(USDC), (cause: unknown) => {
		assert.ok(cause instanceof RpcChainError)
		assert.equal(cause.expectedChainId, CHAIN_ID)
		assert.equal(cause.foundChainId, 11_155_111n)
		assert.deepEqual(toAppError(cause), { kind: 'unsupported', what: cause.message })
		return true
	})
	assert.deepEqual(log.map((call) => call.method), ['eth_chainId'])
})

test('readCall sends to, data, from, value, and the block tag', async () => {
	const { provider, log } = answering({ eth_chainId: '0x1', eth_call: '0x01' })
	const data = await client(provider).readCall({ to: USDC, data: '0x70a08231', from: WALLET, valueWei: 255n, blockNumber: 3n })

	assert.equal(data, '0x01')
	assert.deepEqual(log[1], {
		method: 'eth_call',
		params: [{ to: USDC, data: '0x70a08231', from: WALLET, value: '0xff' }, '0x3'],
	})
})

test('a read without a block number asks for the latest block', async () => {
	const { provider, log } = answering({ eth_chainId: '0x1', eth_call: '0x' })
	assert.equal(await client(provider).readCall({ to: USDC, data: '0xdeadbeef' }), '0x')
	assert.deepEqual(log[1]?.params, [{ to: USDC, data: '0xdeadbeef' }, 'latest'])
})

test('an answer that is not hex data is a transport error naming the contract answer', async () => {
	const { provider } = answering({ eth_chainId: '0x1', eth_call: 'ok' })
	await assert.rejects(client(provider).readCall({ to: USDC, data: '0xdeadbeef' }), { name: 'RpcTransportError', message: CONTRACT_ANSWER_UNREADABLE_TEXT })
})

test('a quantity the wallet answers unreadably is a transport error naming what did not arrive', async () => {
	const chainId = answering({ eth_chainId: 'mainnet' })
	await assert.rejects(client(chainId.provider).readBalance(USDC), { name: 'RpcTransportError', message: CHAIN_UNREADABLE_TEXT })

	const balance = answering({ eth_chainId: '0x1', eth_getBalance: 'lots' })
	await assert.rejects(client(balance.provider).readBalance(USDC), { name: 'RpcTransportError', message: BALANCE_UNREADABLE_TEXT })

	const count = answering({ eth_chainId: '0x1', eth_getTransactionCount: 'many' })
	await assert.rejects(client(count.provider).readTransactionCount(WALLET), { name: 'RpcTransportError', message: COUNT_UNREADABLE_TEXT })

	const transaction = answering({ eth_chainId: '0x1', eth_getTransactionByHash: { nonce: 'soon' } })
	await assert.rejects(client(transaction.provider).readTransactionNonce(HASH), { name: 'RpcTransportError', message: TRANSACTION_UNREADABLE_TEXT })
})

test('revert data arrives as an RpcRevertError carrying the data', async () => {
	const { provider } = fakeProvider(async (call) => {
		if (call.method === 'eth_chainId') return '0x1'
		const error = new Error('execution reverted')
		Object.assign(error, { code: 3, data: '0x08c379a0ff' })
		throw error
	})

	await assert.rejects(client(provider).readCall({ to: USDC, data: '0xdeadbeef' }), (cause: unknown) => {
		assert.ok(cause instanceof RpcRevertError)
		assert.equal(cause.data, '0x08c379a0ff')
		return true
	})
})

test('a revert reported without return data still arrives as a revert', async () => {
	const { provider } = fakeProvider(async (call) => {
		if (call.method === 'eth_chainId') return '0x1'
		const error = new Error('execution reverted')
		Object.assign(error, { code: 3 })
		throw error
	})

	await assert.rejects(client(provider).readCall({ to: USDC, data: '0xdeadbeef' }), (cause: unknown) => {
		assert.ok(cause instanceof RpcRevertError)
		assert.equal(cause.data, '0x')
		return true
	})
})

// Both paths that can raise a transport failure are checked here, because a rule one of them keeps is not the rule: a wallet error that is not a revert, and an answer whose shape the app cannot read.
test('a transport failure reaches the panel in the app\'s own words, never the provider\'s', async () => {
	const rejected = fakeProvider(async (call) => {
		if (call.method === 'eth_chainId') return '0x1'
		const error = new Error('header not found')
		Object.assign(error, { code: -32000 })
		throw error
	})
	const unreadable = answering({ eth_chainId: '0x1', eth_call: 'ok' })

	for (const provider of [rejected.provider, unreadable.provider]) {
		await assert.rejects(client(provider).readCall({ to: USDC, data: '0xdeadbeef' }), (cause: unknown) => {
			assert.ok(cause instanceof RpcTransportError)
			assert.match(cause.message, /did not come back from your wallet/)
			assert.doesNotMatch(cause.message, /eth_call|header not found|-32000/)
			return true
		})
	}
})

test('a request the provider never answers times out', async () => {
	const { provider } = fakeProvider(async () => new Promise(() => undefined))
	const fireImmediately: StartTimer = (_millis, onElapsed) => {
		onElapsed()
		return () => undefined
	}

	await assert.rejects(client(provider, { setTimer: fireImmediately, timeoutMillis: 5 }).readLatestBlock(), RpcTimeoutError)
})

test('a receipt the node has is reported with the block it landed in and its status', async () => {
	const { provider } = answering({
		eth_chainId: '0x1',
		eth_getTransactionReceipt: { status: '0x0', blockNumber: '0x7', gasUsed: '0x0', logs: [] },
	})

	assert.deepEqual(await client(provider).readReceipt(HASH), { blockNumber: 7n, succeeded: false })
})

test('a receipt the node does not have yet is null', async () => {
	const { provider } = answering({ eth_chainId: '0x1', eth_getTransactionReceipt: null })
	assert.equal(await client(provider).readReceipt(HASH), null)
})

test('a receipt without a usable status is a transport error naming the receipt', async () => {
	const { provider } = answering({ eth_chainId: '0x1', eth_getTransactionReceipt: { blockNumber: '0x7' } })
	await assert.rejects(client(provider).readReceipt(HASH), { name: 'RpcTransportError', message: RECEIPT_UNREADABLE_TEXT })

	const blockless = answering({ eth_chainId: '0x1', eth_getTransactionReceipt: { status: '0x1' } })
	await assert.rejects(client(blockless.provider).readReceipt(HASH), { name: 'RpcTransportError', message: RECEIPT_UNREADABLE_TEXT })
})

test('a transaction the node does not know answers no nonce', async () => {
	const { provider } = answering({ eth_chainId: '0x1', eth_getTransactionByHash: null })
	assert.equal(await client(provider).readTransactionNonce(HASH), null)
})

test('a pending transaction reports its nonce and the account reports its mined count', async () => {
	const { provider } = answering({ eth_chainId: '0x1', eth_getTransactionByHash: { nonce: '0x3' }, eth_getTransactionCount: '0x4' })
	const chainClient = client(provider)

	assert.equal(await chainClient.readTransactionNonce(HASH), 3n)
	assert.equal(await chainClient.readTransactionCount(WALLET), 4n)
})
