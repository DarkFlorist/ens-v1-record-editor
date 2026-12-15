import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RpcRevertError, RpcTransportError } from '../../src/chain/chain-client.js'
import { WalletError } from '../../src/wallet/eip1193.js'
import { createTxExecutor, RECEIPT_POLL_INTERVAL_MILLIS, RECEIPT_TIMEOUT_MILLIS } from '../../src/wallet/executor.js'
import type { TxCallRequest, TxExecutorPorts, TxReceipt, TxSendRequest } from '../../src/wallet/executor.js'
import { ETH_RENEWER_V1, USDC } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import type { TxStep } from '../../src/tx/build.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const APPROVE_STEP: TxStep = { to: USDC, data: '0x095ea7b3aa', valueWei: 0n }
const RENEW_STEP: TxStep = { to: ETH_RENEWER_V1, data: '0x2d06649bbb', valueWei: 0n }
const GWEI_STEP: TxStep = { to: ETH_RENEWER_V1, data: '0x174dea71cc', valueWei: 1_500_000_000_000_000n }
const SUCCESS_RECEIPT: TxReceipt = { blockNumber: 100n, succeeded: true }
const REVERTED_RECEIPT: TxReceipt = { blockNumber: 100n, succeeded: false }

type Script = {
	readonly call?: (request: TxCallRequest) => Promise<Hex>
	readonly sendTransaction?: (request: TxSendRequest) => Promise<Hex>
	readonly readReceipt?: (hash: Hex) => Promise<TxReceipt | null>
	readonly readTransactionNonce?: (hash: Hex) => Promise<bigint | null>
	readonly readTransactionCount?: (account: Address) => Promise<bigint>
	readonly isCurrentEpoch?: (epoch: number) => boolean
	readonly sleep?: (millis: number) => Promise<void>
}

type Recorded = {
	readonly events: string[]
	readonly calls: TxCallRequest[]
	readonly sends: TxSendRequest[]
	readonly receiptHashes: Hex[]
	readonly sleeps: number[]
}

function hashFor(index: number): Hex {
	return `0x${index.toString(16).padStart(64, '0')}`
}

function word(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function hexWord(bytes: Uint8Array): string {
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
	return hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
}

// Revert data of `Error(string)`, the shape a failed `SafeERC20` transfer comes back in.
function errorStringData(message: string): Hex {
	const bytes = new TextEncoder().encode(message)
	return `0x08c379a0${word(0x20n)}${word(BigInt(bytes.length))}${hexWord(bytes)}`
}

function createPorts(script: Script = {}): { ports: TxExecutorPorts; recorded: Recorded } {
	const recorded: Recorded = { events: [], calls: [], sends: [], receiptHashes: [], sleeps: [] }
	let sentCount = 0
	const ports: TxExecutorPorts = {
		call: async (request) => {
			recorded.events.push('call')
			recorded.calls.push(request)
			return script.call === undefined ? '0x' : script.call(request)
		},
		sendTransaction: async (request) => {
			recorded.events.push('send')
			recorded.sends.push(request)
			if (script.sendTransaction !== undefined) return script.sendTransaction(request)
			sentCount += 1
			return hashFor(sentCount)
		},
		readReceipt: async (hash) => {
			recorded.events.push('receipt')
			recorded.receiptHashes.push(hash)
			return script.readReceipt === undefined ? SUCCESS_RECEIPT : script.readReceipt(hash)
		},
		readTransactionNonce: async (hash) => {
			recorded.events.push('nonce')
			return script.readTransactionNonce === undefined ? 1n : script.readTransactionNonce(hash)
		},
		readTransactionCount: async (account) => {
			recorded.events.push('count')
			return script.readTransactionCount === undefined ? 0n : script.readTransactionCount(account)
		},
		isCurrentEpoch: (epoch) => (script.isCurrentEpoch === undefined ? true : script.isCurrentEpoch(epoch)),
		sleep: async (millis) => {
			recorded.events.push('sleep')
			recorded.sleeps.push(millis)
			if (script.sleep !== undefined) await script.sleep(millis)
		},
	}
	return { ports, recorded }
}

function createGate(): { readonly wait: Promise<void>; readonly open: () => void } {
	let open = (): void => {}
	const wait = new Promise<void>((resolve) => {
		open = resolve
	})
	return { wait, open }
}

test('a confirmed step reports the hash it sent', async () => {
	const { ports, recorded } = createPorts()
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'confirmed')
	assert.deepEqual(outcome.status === 'confirmed' ? outcome.hashes : [], [hashFor(1)])
	assert.deepEqual(recorded.events, ['call', 'send', 'receipt'])
	assert.equal(recorded.calls[0]?.to, ETH_RENEWER_V1)
	assert.equal(recorded.calls[0]?.from, WALLET)
})

test('the approval is confirmed before the renewal is sent', async () => {
	const { ports, recorded } = createPorts()
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [APPROVE_STEP, RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'confirmed')
	assert.deepEqual(outcome.status === 'confirmed' ? outcome.hashes : [], [hashFor(1), hashFor(2)])
	assert.deepEqual(recorded.events, ['call', 'send', 'receipt', 'call', 'send', 'receipt'])
	assert.deepEqual(recorded.sends.map((send) => send.data), [APPROVE_STEP.data, RENEW_STEP.data])
})

test('a dry run the chain would revert fails the flow before anything is sent', async () => {
	const message = 'ERC20: transfer amount exceeds allowance'
	const { ports, recorded } = createPorts({
		call: async () => {
			throw new RpcRevertError(errorStringData(message))
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'failed')
	assert.deepEqual(outcome.status === 'failed' ? outcome.error : null, { kind: 'reverted', reason: message })
	assert.deepEqual(outcome.status === 'failed' ? outcome.hashes : ['unexpected'], [])
	assert.equal(recorded.sends.length, 0)
})

test('a rejection in the wallet reports rejected and no hash', async () => {
	const { ports, recorded } = createPorts({
		sendTransaction: async () => {
			throw new WalletError('rejected', 'User rejected the request.', 4001)
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'rejected')
	assert.deepEqual(outcome.status === 'rejected' ? outcome.hashes : ['unexpected'], [])
	assert.equal(recorded.sends.length, 1)
})

test('a rejection of the dry run also reports rejected', async () => {
	const { ports } = createPorts({
		call: async () => {
			throw new WalletError('rejected', 'User rejected the request.', 4001)
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })
	assert.equal(outcome.status, 'rejected')
})

test('a mined revert reports the hash and the decoded reason', async () => {
	const message = 'execution reverted: name is past its grace period'
	const { ports, recorded } = createPorts({
		readReceipt: async () => REVERTED_RECEIPT,
		call: async (request) => {
			if (request.blockNumber === REVERTED_RECEIPT.blockNumber) throw new RpcRevertError(errorStringData(message))
			return '0x'
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'reverted')
	assert.equal(outcome.status === 'reverted' ? outcome.reason : null, message)
	assert.deepEqual(outcome.status === 'reverted' ? outcome.hashes : ['unexpected'], [hashFor(1)])
	assert.equal(recorded.calls[1]?.blockNumber, REVERTED_RECEIPT.blockNumber)
})

test('a mined revert whose replay gives no reason reports null', async () => {
	const { ports } = createPorts({ readReceipt: async () => REVERTED_RECEIPT })
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'reverted')
	assert.equal(outcome.status === 'reverted' ? outcome.reason : null, null)
})

test('the receipt poll waits one block and confirms when the receipt appears', async () => {
	let reads = 0
	const { ports, recorded } = createPorts({
		readReceipt: async () => {
			reads += 1
			return reads < 3 ? null : SUCCESS_RECEIPT
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'confirmed')
	assert.deepEqual(recorded.sleeps, [RECEIPT_POLL_INTERVAL_MILLIS, RECEIPT_POLL_INTERVAL_MILLIS])
	assert.equal(recorded.receiptHashes.length, 3)
})

test('a receipt that never arrives reports unconfirmed after the bounded wait', async () => {
	const { ports, recorded } = createPorts({ readReceipt: async () => null })
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'unconfirmed')
	const expectedPolls = Number(RECEIPT_TIMEOUT_MILLIS / RECEIPT_POLL_INTERVAL_MILLIS)
	assert.equal(recorded.sleeps.length, expectedPolls)
	assert.ok(recorded.sleeps.every((millis) => millis === RECEIPT_POLL_INTERVAL_MILLIS))
	assert.equal(recorded.receiptHashes.length, expectedPolls + 1)
	assert.equal(recorded.sends.length, 1)
	assert.deepEqual(outcome.status === 'unconfirmed' ? outcome.hashes : ['unexpected'], [hashFor(1)])
})

// A wait that cannot be scheduled is a port failure like any other: it ends the flow as failed, so the store settles the send slot instead of leaving the transaction pending forever.
test('a sleep that rejects ends the flow as failed instead of leaving it pending', async () => {
	const { ports, recorded } = createPorts({
		readReceipt: async () => null,
		sleep: async () => {
			throw new RpcTransportError('the receipt poll could not be scheduled')
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'failed')
	assert.deepEqual(outcome.status === 'failed' ? outcome.error : null, {
		kind: 'transport',
		message: 'the receipt poll could not be scheduled',
	})
	assert.deepEqual(outcome.status === 'failed' ? outcome.hashes : ['unexpected'], [hashFor(1)])
	assert.equal(outcome.status === 'failed' ? outcome.failedStep : null, 'receipt-unknown', 'the receipt of the hash it reports was never read')
	assert.equal(recorded.sleeps.length, 1)
})

// The epoch probe is a port like the reads beside it: one that throws must end the flow as failed, because a rejection here would skip the runner's settlement dispatch and leave the transaction pending with the send slot held.
test('an epoch probe that throws before a step ends the flow as failed and sends nothing', async () => {
	const { ports, recorded } = createPorts({
		isCurrentEpoch: () => {
			throw new RpcTransportError('the flow epoch could not be read')
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [APPROVE_STEP, RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'failed')
	assert.deepEqual(outcome.status === 'failed' ? outcome.error : null, {
		kind: 'transport',
		message: 'the flow epoch could not be read',
	})
	assert.deepEqual(outcome.status === 'failed' ? outcome.hashes : ['unexpected'], [])
	assert.equal(outcome.status === 'failed' ? outcome.failedStep : null, 'before-send', 'no hash is reported, so no hash is in doubt')
	assert.equal(recorded.calls.length, 0)
	assert.equal(recorded.sends.length, 0)
})

// The second probe sits inside the receipt wait, after a transaction was already sent: it ends the flow as failed and carries the hash it mined, so the store reports what was sent rather than a flow that vanished.
test('an epoch probe that throws during the receipt wait keeps the hash it already sent', async () => {
	let probes = 0
	const { ports, recorded } = createPorts({
		readReceipt: async () => null,
		isCurrentEpoch: () => {
			probes += 1
			if (probes > 2) throw new RpcTransportError('the flow epoch could not be read')
			return true
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'failed')
	assert.deepEqual(outcome.status === 'failed' ? outcome.error : null, {
		kind: 'transport',
		message: 'the flow epoch could not be read',
	})
	assert.deepEqual(outcome.status === 'failed' ? outcome.hashes : ['unexpected'], [hashFor(1)])
	assert.equal(outcome.status === 'failed' ? outcome.failedStep : null, 'receipt-unknown', 'the receipt wait is what the probe interrupted')
	assert.equal(recorded.sends.length, 1)
	assert.equal(recorded.sleeps.length, 0)
})

// The other failure that carries a hash: the first step confirmed and the second never reached the wallet. Nothing is in doubt about the hash it reports, which is what lets a panel say the approval landed.
test('a step that fails after the previous receipt confirmed reports the hash it confirmed', async () => {
	const { ports, recorded } = createPorts({
		call: async (request) => {
			if (request.to === ETH_RENEWER_V1) throw new RpcTransportError('the node did not answer the dry run')
			return '0x'
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [APPROVE_STEP, RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'failed')
	assert.deepEqual(outcome.status === 'failed' ? outcome.hashes : ['unexpected'], [hashFor(1)])
	assert.equal(outcome.status === 'failed' ? outcome.failedStep : null, 'before-send')
	assert.equal(recorded.sends.length, 1)
	assert.equal(recorded.receiptHashes.length, 1)
})

// The wallet took the renewal's request and answered with something that was not a hash. The app has no hash to follow and no fact saying the wallet did not broadcast it, so the step it stopped at is the one that may still be mined, which is what a panel needs to keep off the claim that the renewal was never sent.
test('a send the wallet answers without a hash leaves the step it stopped at possibly broadcast', async () => {
	const { ports, recorded } = createPorts({
		sendTransaction: async (request) => {
			if (request.to === ETH_RENEWER_V1) throw new RpcTransportError('Your wallet did not answer with a transaction hash, so this app cannot follow what it sent.')
			return hashFor(1)
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [APPROVE_STEP, RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'failed')
	assert.deepEqual(outcome.status === 'failed' ? outcome.hashes : ['unexpected'], [hashFor(1)], 'the approval it reports is the one whose receipt it read')
	assert.equal(outcome.status === 'failed' ? outcome.failedStep : null, 'send-unreported', 'the wallet was asked for the renewal and answered with no hash')
	assert.equal(outcome.status === 'failed' ? outcome.error.kind : null, 'transport')
	assert.equal(recorded.sends.length, 2, 'both steps reached the wallet')
})

test('a same-nonce transaction takes the place of ours and reports replaced', async () => {
	const { ports, recorded } = createPorts({
		readReceipt: async () => null,
		readTransactionNonce: async () => 7n,
		readTransactionCount: async () => 8n,
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'replaced')
	assert.deepEqual(outcome.status === 'replaced' ? outcome.hashes : ['unexpected'], [hashFor(1)])
	assert.equal(recorded.sends.length, 1)
	assert.ok(recorded.sleeps.length < 3)
})

test('a flow whose epoch has moved on sends nothing', async () => {
	const { ports, recorded } = createPorts({ isCurrentEpoch: () => false })
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [APPROVE_STEP, RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'stale')
	assert.deepEqual(outcome.status === 'stale' ? outcome.hashes : ['unexpected'], [])
	assert.equal(recorded.calls.length, 0)
	assert.equal(recorded.sends.length, 0)
})

// The dry run is a round trip to the wallet's node, so a flow can be superseded while it is in flight: the store has already told the user the flow stopped, and a step handed to the wallet after that would be a transaction nothing on screen claims.
test('a flow superseded during the dry run never hands the step to the wallet', async () => {
	let epoch = 1
	const { ports, recorded } = createPorts({
		call: async () => {
			epoch += 1
			return '0x'
		},
		isCurrentEpoch: (expected) => expected === epoch,
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [APPROVE_STEP, RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'stale')
	assert.deepEqual(outcome.status === 'stale' ? outcome.hashes : ['unexpected'], [])
	assert.equal(recorded.calls.length, 1)
	assert.equal(recorded.sends.length, 0)
})

test('a flow that goes stale mid-way stops after the transaction it already sent', async () => {
	let epoch = 1
	let sent = 0
	const { ports, recorded } = createPorts({
		sendTransaction: async () => {
			sent += 1
			epoch += 1
			return hashFor(sent)
		},
		isCurrentEpoch: (expected) => expected === epoch,
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [APPROVE_STEP, RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'stale')
	assert.deepEqual(outcome.status === 'stale' ? outcome.hashes : ['unexpected'], [hashFor(1)])
	assert.equal(recorded.sends.length, 1)
})

test('a second flow while one is in flight reports busy and sends nothing', async () => {
	const gate = createGate()
	const { ports, recorded } = createPorts({
		call: async () => {
			await gate.wait
			return '0x'
		},
	})
	const executor = createTxExecutor(ports)
	const first = executor.execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })
	const second = await executor.execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(second.status, 'busy')
	assert.equal(recorded.sends.length, 0)

	gate.open()
	const outcome = await first
	assert.equal(outcome.status, 'confirmed')
	assert.equal(recorded.sends.length, 1)
})

test('a transport failure while sending is a failed outcome with its message', async () => {
	const { ports } = createPorts({
		sendTransaction: async () => {
			throw new RpcTransportError('eth_sendTransaction could not reach the wallet')
		},
	})
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [RENEW_STEP], epoch: 1 })

	assert.equal(outcome.status, 'failed')
	assert.deepEqual(outcome.status === 'failed' ? outcome.error : null, {
		kind: 'transport',
		message: 'eth_sendTransaction could not reach the wallet',
	})
})

test('the step value reaches both the dry run and the send', async () => {
	const { ports, recorded } = createPorts()
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [GWEI_STEP], epoch: 1 })

	assert.equal(outcome.status, 'confirmed')
	assert.equal(recorded.calls[0]?.valueWei, GWEI_STEP.valueWei)
	assert.equal(recorded.sends[0]?.valueWei, GWEI_STEP.valueWei)
})

test('an empty plan sends nothing and confirms an empty list of hashes', async () => {
	const { ports, recorded } = createPorts()
	const outcome = await createTxExecutor(ports).execute({ from: WALLET, steps: [], epoch: 1 })

	assert.deepEqual(outcome, { status: 'confirmed', hashes: [] })
	assert.equal(recorded.events.length, 0)
})
