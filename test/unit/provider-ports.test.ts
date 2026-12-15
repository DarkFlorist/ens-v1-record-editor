import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { ETH_RENEWER_V1, USDC } from '../../src/ens/addresses.js'
import type { ChainClient, ReadCallRequest, StartTimer } from '../../src/chain/chain-client.js'
import { DEFAULT_TIMEOUT_MILLIS, RpcTransportError } from '../../src/chain/chain-client.js'
import { toAppError } from '../../src/errors.js'
import type { InjectedProvider, ProviderRequest } from '../../src/wallet/eip1193.js'
import { WalletError } from '../../src/wallet/eip1193.js'
import { createTxExecutor } from '../../src/wallet/executor.js'
import { createProviderPorts } from '../../src/wallet/provider-ports.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const HASH: Hex = `0x${'11'.repeat(32)}`
const DATA: Hex = '0x095ea7b3'

function fakeProvider(answer: (request: ProviderRequest) => Promise<unknown>): InjectedProvider {
	return {
		request: answer,
		on: () => undefined,
		removeListener: () => undefined,
	}
}

function fakeClient(calls: ReadCallRequest[]): ChainClient {
	return {
		readLatestBlock: async () => ({ blockNumber: 100n, timestampSeconds: 1_000n }),
		readCall: async (request) => {
			calls.push(request)
			return '0x'
		},
		readBalance: async () => 0n,
		readReceipt: async (hash) => (hash === HASH ? { blockNumber: 7n, succeeded: true } : null),
		readTransactionNonce: async () => 3n,
		readTransactionCount: async () => 4n,
	}
}

// A timer that never fires, so a case that is not about an unanswered request cannot lose a race against one.
const silentTimer: StartTimer = () => () => undefined

function ports(provider: InjectedProvider, calls: ReadCallRequest[] = [], setTimer: StartTimer = silentTimer, onSignatureUnanswered: () => void = () => undefined, onTransactionSent: () => void = () => undefined) {
	return createProviderPorts({
		client: fakeClient(calls),
		provider,
		setTimer,
		isCurrentEpoch: (epoch) => epoch === 2,
		onSignatureUnanswered,
		onTransactionSent,
		sleep: async () => undefined,
	})
}

test('a send becomes one eth_sendTransaction with the value in hex', async () => {
	const requests: ProviderRequest[] = []
	const provider = fakeProvider(async (request) => {
		requests.push(request)
		return HASH
	})

	const hash = await ports(provider).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 0n })

	assert.equal(hash, HASH)
	assert.equal(requests.length, 1)
	const request = requests[0]
	assert.ok(request !== undefined)
	assert.equal(request.method, 'eth_sendTransaction')
	assert.deepEqual(request.params, [{ from: WALLET, to: ETH_RENEWER_V1, data: DATA, value: '0x0' }])
})

test('a value-carrying send passes its wei amount in hex', async () => {
	const requests: ProviderRequest[] = []
	const provider = fakeProvider(async (request) => {
		requests.push(request)
		return HASH
	})

	await ports(provider).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 255n })

	const request = requests[0]
	assert.ok(request !== undefined)
	const params: unknown = request.params
	assert.ok(Array.isArray(params))
	const transaction: unknown = params[0]
	assert.ok(typeof transaction === 'object' && transaction !== null)
	assert.equal(Reflect.get(transaction, 'value'), '0xff')
})

// The hash the wallet returns is the only moment a flow knows a transaction was submitted, so the adapter reports it once and only after it has one.
test('a send that returns a hash is reported once as a submitted transaction', async () => {
	let reported = 0
	const provider = fakeProvider(async () => HASH)

	const hash = await ports(provider, [], silentTimer, () => undefined, () => {
		reported += 1
	}).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 0n })

	assert.equal(hash, HASH)
	assert.equal(reported, 1)
})

// The wallet has already queued the transaction when the report is made, so the hash is the answer whatever the report does with it: a throw from here would reach the executor's catch and settle the flow as a failed send with no hashes, telling the user nothing was sent while the wallet holds a submitted transaction.
test('a report that throws does not lose the hash the wallet returned', async () => {
	let reported = 0
	const provider = fakeProvider(async () => HASH)

	const hash = await ports(provider, [], silentTimer, () => undefined, () => {
		reported += 1
		throw new Error('the store could not record this report')
	}).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 0n })

	assert.equal(hash, HASH)
	assert.equal(reported, 1, 'the report is made once, and its failure is not retried')
})

test('a send whose report throws still settles the flow with the hash it was given', async () => {
	const provider = fakeProvider(async () => HASH)
	const executor = createTxExecutor(ports(provider, [], silentTimer, () => undefined, () => {
		throw new Error('the store could not record this report')
	}))

	const outcome = await executor.execute({ from: WALLET, steps: [{ to: ETH_RENEWER_V1, data: DATA, valueWei: 0n }], epoch: 2 })

	assert.deepEqual(outcome, { status: 'confirmed', hashes: [HASH] })
})

test('a send that fails is never reported as a submitted transaction', async () => {
	let reported = 0
	const provider = fakeProvider(async () => {
		const error = new Error('User rejected the request.')
		Object.assign(error, { code: 4001 })
		throw error
	})

	await assert.rejects(ports(provider, [], silentTimer, () => undefined, () => {
		reported += 1
	}).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 0n }))
	assert.equal(reported, 0)
})

test('a cancelled prompt is a rejected wallet error, not a transport fault', async () => {
	const provider = fakeProvider(async () => {
		const error = new Error('User rejected the request.')
		Object.assign(error, { code: 4001 })
		throw error
	})

	await assert.rejects(ports(provider).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 0n }), (cause: unknown) => {
		assert.ok(cause instanceof WalletError)
		assert.equal(cause.kind, 'rejected')
		assert.deepEqual(toAppError(cause), { kind: 'rejected' })
		return true
	})
})

test('a wallet that answers with something other than a hash is a transport failure', async () => {
	const provider = fakeProvider(async () => '0xnotahash')

	await assert.rejects(ports(provider).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 0n }), (cause: unknown) => {
		assert.ok(cause instanceof RpcTransportError)
		return true
	})
})

// A wallet that never answers may still send what it was asked for, so the bound on the request reports that the answer has not come instead of settling the flow: the promise keeps waiting, and an answer that arrives afterwards is the one the flow settles with.
test('a signature request the wallet does not answer is reported without abandoning the wait', async () => {
	let answer: (value: unknown) => void = () => undefined
	const provider = fakeProvider(() => new Promise<unknown>((resolve) => {
		answer = resolve
	}))
	let reports = 0
	let elapsedMillis: number | null = null
	let cancelCount = 0
	const firingTimer: StartTimer = (millis, onElapsed) => {
		elapsedMillis = millis
		onElapsed()
		return () => {
			cancelCount += 1
		}
	}

	let settled = false
	const send = ports(provider, [], firingTimer, () => {
		reports += 1
	}).sendTransaction({ from: WALLET, to: ETH_RENEWER_V1, data: DATA, valueWei: 0n }).finally(() => {
		settled = true
	})

	// The bound is the timer the chain client uses for its own requests, and firing it reports rather than rejects: the flow is still waiting, so it is not settled and no second send may start.
	await new Promise((resolve) => setImmediate(resolve))
	assert.equal(reports, 1)
	assert.equal(elapsedMillis, DEFAULT_TIMEOUT_MILLIS)
	assert.equal(settled, false)

	answer(HASH)
	assert.equal(await send, HASH)
	assert.equal(cancelCount, 1, 'the timer is cancelled once the wallet answers')
	assert.equal(reports, 1)
})

// The flow itself: an unanswered signature leaves the executor waiting, so the store's held state is the only thing between the user and a second transaction.
test('an unanswered signature keeps the executor waiting instead of reporting an outcome', async () => {
	const provider = fakeProvider(() => new Promise<never>(() => undefined))
	const firingTimer: StartTimer = (_millis, onElapsed) => {
		onElapsed()
		return () => undefined
	}
	const executor = createTxExecutor(ports(provider, [], firingTimer))

	const reported: string[] = []
	void executor.execute({ from: WALLET, steps: [{ to: ETH_RENEWER_V1, data: DATA, valueWei: 0n }], epoch: 2 }).then((outcome) => {
		reported.push(outcome.status)
	}).catch((error: unknown) => {
		reported.push(`threw: ${String(error)}`)
	})
	await new Promise((resolve) => setImmediate(resolve))
	assert.deepEqual(reported, [], 'no outcome is reported while the wallet may still answer')
})

test('a dry run carries the sender, the value, and the block through the same chain client', async () => {
	const calls: ReadCallRequest[] = []
	const provider = fakeProvider(async () => HASH)

	await ports(provider, calls).call({ from: WALLET, to: USDC, data: DATA, valueWei: 0n, blockNumber: 12n })

	assert.deepEqual(calls, [{ to: USDC, data: DATA, from: WALLET, valueWei: 0n, blockNumber: 12n }])
})

test('receipts and nonces come from the same chain client, and the flow ports pass through', async () => {
	const provider = fakeProvider(async () => HASH)
	const executorPorts = ports(provider)

	assert.deepEqual(await executorPorts.readReceipt(HASH), { blockNumber: 7n, succeeded: true })
	assert.equal(await executorPorts.readReceipt(`0x${'22'.repeat(32)}`), null)
	assert.equal(await executorPorts.readTransactionNonce(HASH), 3n)
	assert.equal(await executorPorts.readTransactionCount(WALLET), 4n)
	assert.equal(executorPorts.isCurrentEpoch(2), true)
	assert.equal(executorPorts.isCurrentEpoch(1), false)
	await executorPorts.sleep(0)
})
