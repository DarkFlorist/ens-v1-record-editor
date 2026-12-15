import { isHexBytes } from '../ens/addresses.js'
import type { Hex } from '../ens/addresses.js'
import type { ChainClient, StartTimer } from '../chain/chain-client.js'
import { DEFAULT_TIMEOUT_MILLIS, RpcTransportError } from '../chain/chain-client.js'
import { toWalletError } from './eip1193.js'
import type { InjectedProvider } from './eip1193.js'
import type { TxCallRequest, TxExecutorPorts, TxSendRequest } from './executor.js'

// Both halves are the connected wallet: it signs and sends, and its own node answers the dry runs, receipts, and nonce reads, so a flow never mixes one node's view of the chain with another's.

const NO_TRANSACTION_HASH_TEXT = 'Your wallet did not answer with a transaction hash, so this app cannot follow what it sent. Check your wallet for the transaction before trying again.'

export type ProviderPortsInput = {
	readonly client: ChainClient
	readonly provider: InjectedProvider
	readonly isCurrentEpoch: (epoch: number) => boolean
	readonly onSignatureUnanswered: () => void
	readonly onTransactionSent: () => void
}

type ProviderPortsOptions = ProviderPortsInput & {
	readonly setTimer: StartTimer
	readonly sleep: (millis: number) => Promise<void>
}

export function createProviderPorts(options: ProviderPortsOptions): TxExecutorPorts {
	return {
		call: (request: TxCallRequest) => options.client.readCall({
			to: request.to,
			data: request.data,
			from: request.from,
			valueWei: request.valueWei,
			blockNumber: request.blockNumber,
		}),
		sendTransaction: (request: TxSendRequest) => sendTransaction(options, request),
		readReceipt: (hash) => options.client.readReceipt(hash),
		readTransactionNonce: (hash) => options.client.readTransactionNonce(hash),
		readTransactionCount: (account) => options.client.readTransactionCount(account),
		isCurrentEpoch: options.isCurrentEpoch,
		sleep: options.sleep,
	}
}

// What an unanswered request means is not what a cancellation means: the wallet may still hold the transaction and may still send it, so nothing claims that nothing was sent, and the send slot is not handed to another flow while the prompt can still be answered.
async function sendTransaction(options: ProviderPortsOptions, request: TxSendRequest): Promise<Hex> {
	const cancelTimer = options.setTimer(DEFAULT_TIMEOUT_MILLIS, options.onSignatureUnanswered)
	let result: unknown
	try {
		result = await requestSignature(options.provider, request)
	} finally {
		cancelTimer()
	}
	// EIP-1193 returns the transaction hash of what it queued.
	if (typeof result !== 'string' || !isHexBytes(result) || result.length !== 66) {
		throw new RpcTransportError(NO_TRANSACTION_HASH_TEXT)
	}
	// Letting a throw from the report out of here would reach the executor's catch, which settles the flow as a send that failed with no hashes — telling the user nothing was sent while the wallet holds a submitted transaction, which is the one fact this report exists to keep.
	// The failure is dropped deliberately for that reason: nothing this adapter can do with it is worth losing the hash.
	try {
		options.onTransactionSent()
	} catch {
		// The transaction is already out of this app's hands, so a rejection here is nothing this app can report or undo.
	}
	return result
}

async function requestSignature(provider: InjectedProvider, request: TxSendRequest): Promise<unknown> {
	try {
		return await provider.request({
			method: 'eth_sendTransaction',
			params: [
				{
					from: request.from,
					to: request.to,
					data: request.data,
					value: `0x${request.valueWei.toString(16)}`,
				},
			],
		})
	} catch (cause) {
		// The wallet's own codes (4001 for a cancelled prompt) are translated here, so the executor's `toAppError` recognises a cancellation rather than reporting it as a transport fault.
		throw toWalletError(cause)
	}
}
