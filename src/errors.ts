import { decodeRevertReason } from './eth/abi.js'
import type { Address, Hex } from './ens/addresses.js'
import type { RecordFieldKey } from './ens/records.js'
import { RpcChainError, RpcRevertError, RpcTimeoutError, RpcTransportError } from './chain/chain-client.js'
import { WalletError } from './wallet/eip1193.js'

// The union is closed, so a mistyped name is a compile error rather than a message no view claims.
// `RecordFieldKey` is the one open-ended form, the key `recordFieldKey` gives a record row.
export type InputFieldName =
	| 'name'
	| 'duration'
	| 'quote'
	| 'balance'
	| 'resolver'
	| 'records'
	| 'customText'
	| 'customCoin'
	| RecordFieldKey

export type AppError =
	| { readonly kind: 'rejected' }
	// `revertData` holds the node's own bytes rather than a reason string, whole and unabbreviated, because a payload can carry an address and a shortened one would print part of an address as though it were the address: no view reads the field, and it is what an inspector of the error value itself can see.
	| { readonly kind: 'reverted'; readonly reason: string | null; readonly revertData?: Hex }
	| { readonly kind: 'transport'; readonly message: string }
	| { readonly kind: 'timeout'; readonly message: string }
	| { readonly kind: 'input'; readonly field: InputFieldName; readonly message: string }
	| { readonly kind: 'unsupported'; readonly what: string }

// A wallet on another chain is an answer about the wallet, not a fault, so it is reported as what is missing.
// Only the caller knows which address the failed call went to, so the address is passed in, and a caller that has none still reports the revert.
// Every caller is a `catch` block with nothing left to report a second failure to, so nothing this function is handed may reach that caller as a throw.
export function toAppError(cause: unknown, target?: Address): AppError {
	if (cause instanceof WalletError) {
		return cause.kind === 'rejected' ? { kind: 'rejected' } : { kind: 'transport', message: cause.message }
	}
	if (cause instanceof RpcTimeoutError) return { kind: 'timeout', message: cause.message }
	if (cause instanceof RpcRevertError) return revertError(cause.data, target)
	if (cause instanceof RpcChainError) return { kind: 'unsupported', what: cause.message }
	if (cause instanceof RpcTransportError) return { kind: 'transport', message: cause.message }
	return { kind: 'transport', message: 'The request failed for an unknown reason.' }
}

// A node chooses the payload it answers a reverting call with, so the decoder is handed arbitrary bytes — fewer than the four of a selector, or an `Error(string)` whose argument runs past the payload — and reports those by throwing.
function revertError(data: Hex, target: Address | undefined): AppError {
	try {
		return { kind: 'reverted', reason: decodeRevertReason(data, target) }
	} catch {
		return { kind: 'reverted', reason: null, revertData: data }
	}
}
