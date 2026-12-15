// No request this client makes runs before the provider has confirmed Ethereum mainnet, except the `eth_chainId` request that performs the check itself (docs/DESIGN.md).
import { CHAIN_ID, MAX_TIMESTAMP_SECONDS } from '../ens/addresses.js'
import type { Address, Hex } from '../ens/addresses.js'

// A failure the wallet reports reaches a panel through its message, so the provider's own wording, the request's method name, and its numeric code stay out of it: they tell a developer what happened, and the reader of the panel needs only what did not come back and what to do about it (docs/STYLE.md, sections 7 and 10.4).
export const TRY_AGAIN_TEXT = 'Reload this page to try again.'
const READ_NOT_ANSWERED_TEXT = `The read did not come back from your wallet, so nothing was shown. ${TRY_AGAIN_TEXT}`
const READ_TIMED_OUT_TEXT = `The read did not come back from your wallet in time, so nothing was shown. ${TRY_AGAIN_TEXT}`
// Exported for `wallet/eip1193.ts`, which asks the wallet for the same chain id (docs/STYLE.md, section 3).
export const UNREADABLE_CHAIN_TEXT = 'Your wallet did not report which chain it is on, so nothing was read. Switch your wallet to Ethereum mainnet, then try again.'
const UNREADABLE_BLOCK_TEXT = `The latest block did not come back from your wallet in a form this app can read, so nothing was shown. ${TRY_AGAIN_TEXT}`
const UNREADABLE_CALL_TEXT = `The contract's answer did not come back from your wallet in a form this app can read, so nothing was shown. ${TRY_AGAIN_TEXT}`
const UNREADABLE_BALANCE_TEXT = `Your ETH balance did not come back from your wallet in a form this app can read, so nothing was shown. ${TRY_AGAIN_TEXT}`
const UNREADABLE_COUNT_TEXT = 'The count of transactions your account has mined did not come back from your wallet in a form this app can read, so this app cannot tell whether your transaction is still waiting. Check the transaction on a block explorer before trying again.'
const UNREADABLE_RECEIPT_TEXT = 'The transaction\'s receipt did not come back from your wallet in a form this app can read, so this app cannot tell whether the transaction landed. Check the transaction on a block explorer before trying again.'
const UNREADABLE_TRANSACTION_TEXT = 'The state of your transaction did not come back from your wallet in a form this app can read, so this app cannot tell whether it is still waiting. Check the transaction on a block explorer before trying again.'

export type ChainRequestPort = {
	readonly request: (request: { readonly method: string; readonly params?: readonly unknown[] }) => Promise<unknown>
}

// A wallet whose extension is frozen leaves its promise pending forever, and a read has to end either way.
export type StartTimer = (millis: number, onElapsed: () => void) => () => void

export class RpcTransportError extends Error {
	readonly kind = 'transport'

	constructor(message: string) {
		super(message)
		this.name = 'RpcTransportError'
	}
}

export class RpcTimeoutError extends Error {
	readonly kind = 'timeout'

	constructor(message: string) {
		super(message)
		this.name = 'RpcTimeoutError'
	}
}

// Revert data is an answer, not a fault: a dry run reads it as "no permission" and a mined revert reads it as its reason.
export class RpcRevertError extends Error {
	readonly kind = 'revert'
	readonly data: Hex

	constructor(data: Hex) {
		super('The call reverted')
		this.name = 'RpcRevertError'
		this.data = data
	}
}

// The wallet's node is on another chain, which every mainnet address in this app would interpret differently, so the read that triggered the check is refused before it is made.
// `ensureMainnet` memoises its promise per client, so the check covers that client's first request only, and a switch in the middle of a flow is caught by the store's `chainChanged` epoch rule instead (`app/state.ts`).
export class RpcChainError extends Error {
	readonly kind = 'chain'
	readonly expectedChainId: bigint
	readonly foundChainId: bigint

	constructor(expectedChainId: bigint, foundChainId: bigint) {
		super(`Your wallet is on chain ${foundChainId.toString()}, but this app reads and writes Ethereum mainnet (${expectedChainId.toString()}) only, so nothing was read. Switch your wallet to Ethereum mainnet, then try again.`)
		this.name = 'RpcChainError'
		this.expectedChainId = expectedChainId
		this.foundChainId = foundChainId
	}
}

// Grace-period and expiry comparisons are made against this, never against `Date.now()`: chain state is evaluated at a block, and a local clock puts a name on the wrong side of a boundary the chain already decided.
export type BlockHeader = {
	readonly blockNumber: bigint
	readonly timestampSeconds: bigint
}

export type ReadCallRequest = {
	readonly to: Address
	readonly data: Hex
	readonly from?: Address | undefined
	readonly valueWei?: bigint | undefined
	readonly blockNumber?: bigint | undefined
}

// A reverted transaction is not an error at this layer — it is a mined answer, and the caller decides what a failed status means.
export type TransactionReceipt = {
	readonly blockNumber: bigint
	readonly succeeded: boolean
}

export type ChainClient = {
	readonly readLatestBlock: () => Promise<BlockHeader>
	readonly readCall: (request: ReadCallRequest) => Promise<Hex>
	readonly readBalance: (account: Address, blockNumber?: bigint) => Promise<bigint>
	// Null means the node has no receipt for the hash yet, which is the normal answer while a transaction is still in the mempool.
	readonly readReceipt: (hash: Hex) => Promise<TransactionReceipt | null>
	// Null means the node does not know the hash at all, which is how a dropped or replaced transaction looks.
	readonly readTransactionNonce: (hash: Hex) => Promise<bigint | null>
	readonly readTransactionCount: (account: Address) => Promise<bigint>
}

export type ChainClientOptions = {
	readonly provider: ChainRequestPort
	readonly setTimer: StartTimer
	readonly timeoutMillis?: number
}

// The bound every provider request is raced against: long enough for a person to read a prompt they were just shown, short enough that a wallet which has not answered is reported to the user instead of looking like nothing happened.
// The signature request in `wallet/provider-ports.ts` is bounded by this same figure and imports it from here, so one definition serves both.
export const DEFAULT_TIMEOUT_MILLIS = 15_000
const HEX_QUANTITY = /^0x[0-9a-fA-F]+$/
const HEX_DATA = /^0x([0-9a-fA-F]{2})*$/

// The largest value a uint256 can hold, and the ceiling `readBalance` and `readTransactionCount` both pass to `readQuantity`: a node answers a quantity as a hex string of any length and `BigInt` accepts all of it, so an answer is bounded where it is decoded rather than trusted to be small.
// The ceiling is there for the native balance: the `.gwei` plan compares that balance against a fee, so a balance past the ceiling would satisfy a precondition no account could ever satisfy.
// On the account's transaction count it rejects only an answer a uint256 cannot hold, because `checkReplacement` in `wallet/executor.ts` already reads any count above the nonce as `replaced` after one more receipt read: the comparison against the nonce is what guards that read, not the ceiling.
export const MAX_UINT256_QUANTITY = 2n ** 256n - 1n

export function createChainClient(options: ChainClientOptions): ChainClient {
	const timeoutMillis = options.timeoutMillis ?? DEFAULT_TIMEOUT_MILLIS
	let mainnetCheck: Promise<void> | null = null

	const send = async (method: string, params: readonly unknown[]): Promise<unknown> => {
		let cancelTimer: () => void = () => undefined
		const timer = new Promise<never>((_resolve, reject) => {
			cancelTimer = options.setTimer(timeoutMillis, () => reject(new RpcTimeoutError(READ_TIMED_OUT_TEXT)))
		})
		try {
			return await Promise.race([options.provider.request({ method, params }), timer])
		} catch (cause) {
			throw toRpcError(cause)
		} finally {
			cancelTimer()
		}
	}

	const checkMainnet = async (): Promise<void> => {
		const result = await send('eth_chainId', [])
		if (typeof result !== 'string' || !HEX_QUANTITY.test(result)) throw new RpcTransportError(UNREADABLE_CHAIN_TEXT)
		const foundChainId = BigInt(result)
		if (foundChainId !== CHAIN_ID) throw new RpcChainError(CHAIN_ID, foundChainId)
	}

	// Asked once per client, before the first read: a client belongs to one flow, and a wallet that switches chain in the middle of a flow is dropped by the store's epoch rule on the settlement.
	const ensureMainnet = (): Promise<void> => {
		if (mainnetCheck === null) mainnetCheck = checkMainnet()
		return mainnetCheck
	}

	const request = async (method: string, params: readonly unknown[] = []): Promise<unknown> => {
		await ensureMainnet()
		return send(method, params)
	}

	// The bound is the caller's, so a read that measures its answer against a ceiling names it here rather than inheriting one this helper chose: the balance and the account's transaction count are the two that name it.
	// The block number and the nonce do not reach this helper: `readQuantityField` decodes them with no bound, and the nonce is compared in `checkReplacement` in `wallet/executor.ts` against the account's mined transaction count rather than against a ceiling.
	const readQuantity = async (method: string, params: readonly unknown[], unreadableText: string, bound: bigint): Promise<bigint> => {
		const result = await request(method, params)
		if (typeof result !== 'string' || !HEX_QUANTITY.test(result)) throw new RpcTransportError(unreadableText)
		const value = BigInt(result)
		if (value > bound) throw new RpcTransportError(unreadableText)
		return value
	}

	return {
		readLatestBlock: async () => {
			const result = await request('eth_getBlockByNumber', ['latest', false])
			if (!isRecord(result)) throw new RpcTransportError(UNREADABLE_BLOCK_TEXT)
			return {
				blockNumber: readQuantityField(result, 'number', UNREADABLE_BLOCK_TEXT),
				timestampSeconds: readTimestampField(result, 'timestamp', UNREADABLE_BLOCK_TEXT),
			}
		},
		readCall: async (call) => {
			const transaction: Record<string, string> = { to: call.to, data: call.data }
			if (call.from !== undefined) transaction.from = call.from
			if (call.valueWei !== undefined) transaction.value = toHexQuantity(call.valueWei)
			const blockTag = call.blockNumber === undefined ? 'latest' : toHexQuantity(call.blockNumber)
			const result = await request('eth_call', [transaction, blockTag])
			if (!isHexData(result)) throw new RpcTransportError(UNREADABLE_CALL_TEXT)
			return result
		},
		readBalance: (account, blockNumber) => readQuantity('eth_getBalance', [account, blockNumber === undefined ? 'latest' : toHexQuantity(blockNumber)], UNREADABLE_BALANCE_TEXT, MAX_UINT256_QUANTITY),
		readReceipt: async (hash) => {
			const result = await request('eth_getTransactionReceipt', [hash])
			if (result === null) return null
			if (!isRecord(result)) throw new RpcTransportError(UNREADABLE_RECEIPT_TEXT)
			const status = result['status']
			if (typeof status !== 'string' || !HEX_QUANTITY.test(status)) throw new RpcTransportError(UNREADABLE_RECEIPT_TEXT)
			return { blockNumber: readQuantityField(result, 'blockNumber', UNREADABLE_RECEIPT_TEXT), succeeded: BigInt(status) === 1n }
		},
		readTransactionNonce: async (hash) => {
			const result = await request('eth_getTransactionByHash', [hash])
			if (result === null) return null
			if (!isRecord(result)) throw new RpcTransportError(UNREADABLE_TRANSACTION_TEXT)
			return readQuantityField(result, 'nonce', UNREADABLE_TRANSACTION_TEXT)
		},
		readTransactionCount: (account) => readQuantity('eth_getTransactionCount', [account, 'latest'], UNREADABLE_COUNT_TEXT, MAX_UINT256_QUANTITY),
	}
}

function toHexQuantity(value: bigint): string {
	return `0x${value.toString(16)}`
}

function readQuantityField(source: Readonly<Record<string, unknown>>, field: string, unreadableText: string): bigint {
	const value = source[field]
	if (typeof value !== 'string' || !HEX_QUANTITY.test(value)) throw new RpcTransportError(unreadableText)
	return BigInt(value)
}

// The latest block's timestamp is a chain-supplied time, so it is held to the bound the read layer holds an expiry to (`MAX_TIMESTAMP_SECONDS`, in `ens/addresses.ts`): grace and expiry arithmetic never runs on a time no display can print, and the value fails the read it arrived in rather than reaching the domain as a plausible-looking number.
function readTimestampField(source: Readonly<Record<string, unknown>>, field: string, unreadableText: string): bigint {
	const value = readQuantityField(source, field, unreadableText)
	if (value > MAX_TIMESTAMP_SECONDS) throw new RpcTransportError(unreadableText)
	return value
}

// A revert the provider reports without return data still has to arrive as a revert: a dry run reads it as "no permission", and calling it a transport failure would hide a real answer (docs/RESEARCH.md, section 11.8).
function toRpcError(cause: unknown): Error {
	if (cause instanceof RpcTimeoutError || cause instanceof RpcRevertError || cause instanceof RpcChainError) return cause
	if (!isRecord(cause)) return new RpcTransportError(READ_NOT_ANSWERED_TEXT)
	const data = cause['data']
	if (isHexData(data) && data.length > 2) return new RpcRevertError(data)
	const code = typeof cause['code'] === 'number' ? cause['code'] : null
	const message = typeof cause['message'] === 'string' ? cause['message'] : 'no message'
	if (code === 3 || /revert/i.test(message)) return new RpcRevertError('0x')
	return new RpcTransportError(READ_NOT_ANSWERED_TEXT)
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHexData(value: unknown): value is Hex {
	return typeof value === 'string' && HEX_DATA.test(value)
}
