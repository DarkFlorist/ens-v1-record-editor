import { parseAddress } from '../ens/addresses.js'
import type { Address } from '../ens/addresses.js'
// The sanctioned tier-4 import (docs/STYLE.md, section 3): the chain id asked here is the chain id the client asks for, so one definition serves both and the same failed answer is not written twice.
import { UNREADABLE_CHAIN_TEXT } from '../chain/chain-client.js'

export type WalletEvent = 'accountsChanged' | 'chainChanged' | 'disconnect'

export type ProviderEventHandler = (payload: unknown) => void

export type ProviderRequest = {
	readonly method: string
	readonly params?: readonly unknown[]
}

export type InjectedProvider = {
	readonly request: (request: ProviderRequest) => Promise<unknown>
	readonly on: (event: WalletEvent, handler: ProviderEventHandler) => void
	readonly removeListener: (event: WalletEvent, handler: ProviderEventHandler) => void
}

// `absent` is a real state, not a failure: a browser with no wallet extension is the common case.
export type InjectedProviderState =
	| { readonly status: 'available'; readonly provider: InjectedProvider }
	| { readonly status: 'absent' }
	| { readonly status: 'unsupported' }

export type WalletErrorKind = 'rejected' | 'provider'

// 4001 is the one wallet code with user meaning: the request was cancelled in the wallet.
const USER_REJECTED_CODE = 4001

// A wallet reports its own wording, and that wording names the request and its code for a developer, so it reaches no panel: a refusal that is not a cancellation is stated in this app's own words, and every screen that shows one shows this (docs/STYLE.md, sections 7 and 10.4).
const WALLET_REFUSED_TEXT = 'Your wallet refused the request, so nothing was sent or changed. Unlock it and try again.'

// The message of a `rejected` error is never rendered: the kind selects the cancellation sentence at the panel, which can state what the cancellation did not do.
const WALLET_CANCELLED_TEXT = 'The wallet cancelled the request.'

export class WalletError extends Error {
	readonly kind: WalletErrorKind
	readonly code: number | null

	constructor(kind: WalletErrorKind, message: string, code: number | null) {
		super(message)
		this.name = 'WalletError'
		this.kind = kind
		this.code = code
	}
}

export function parseInjectedProvider(candidate: unknown): InjectedProviderState {
	if (candidate === undefined || candidate === null) return { status: 'absent' }
	if (typeof candidate !== 'object') return { status: 'unsupported' }

	const request = Reflect.get(candidate, 'request')
	const on = Reflect.get(candidate, 'on')
	const removeListener = Reflect.get(candidate, 'removeListener')
	if (typeof request !== 'function') return { status: 'unsupported' }
	if (typeof on !== 'function' || typeof removeListener !== 'function') return { status: 'unsupported' }

	return {
		status: 'available',
		provider: {
			request: async (providerRequest): Promise<unknown> => Reflect.apply(request, candidate, [providerRequest]),
			on: (event, handler) => {
				Reflect.apply(on, candidate, [event, handler])
			},
			removeListener: (event, handler) => {
				Reflect.apply(removeListener, candidate, [event, handler])
			},
		},
	}
}

export async function requestAccounts(provider: InjectedProvider): Promise<readonly Address[]> {
	const result = await sendRequest(provider, 'eth_requestAccounts')
	const accounts = accountsFromPayload(result)
	if (accounts === null) throw new WalletError('provider', 'Your wallet did not return an account in a form this app can read. Unlock it and try again.', null)
	if (accounts.length === 0) throw new WalletError('provider', 'Your wallet has no account connected, so nothing was read. Unlock it and connect an account, then try again.', null)
	return accounts
}

export async function requestChainId(provider: InjectedProvider): Promise<bigint> {
	const result = await sendRequest(provider, 'eth_chainId')
	const chainId = chainIdFromPayload(result)
	if (chainId === null) {
		throw new WalletError('provider', UNREADABLE_CHAIN_TEXT, null)
	}
	return chainId
}

export function accountsFromPayload(payload: unknown): readonly Address[] | null {
	if (!Array.isArray(payload)) return null
	const accounts: Address[] = []
	for (const entry of payload) {
		const account = parseAddress(entry)
		if (!account.ok) return null
		accounts.push(account.value)
	}
	return accounts
}

export function chainIdFromPayload(payload: unknown): bigint | null {
	if (typeof payload !== 'string' || !/^0x[0-9a-fA-F]+$/.test(payload)) return null
	return BigInt(payload)
}

async function sendRequest(provider: InjectedProvider, method: string): Promise<unknown> {
	try {
		return await provider.request({ method })
	} catch (cause) {
		throw toWalletError(cause)
	}
}

// The provider's own wording and its numeric code reach no panel: the kind selects the sentence that is shown (docs/STYLE.md, sections 7 and 10.4).
export function toWalletError(cause: unknown): WalletError {
	if (cause instanceof WalletError) return cause
	if (typeof cause === 'object' && cause !== null) {
		const code = Reflect.get(cause, 'code')
		const numericCode = typeof code === 'number' ? code : null
		if (numericCode === USER_REJECTED_CODE) return new WalletError('rejected', WALLET_CANCELLED_TEXT, numericCode)
		return new WalletError('provider', WALLET_REFUSED_TEXT, numericCode)
	}
	return new WalletError('provider', WALLET_REFUSED_TEXT, null)
}
