import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import type { State, WalletState } from '../app/state.js'
import type { AppError } from '../errors.js'
import { CHAIN_ID } from '../ens/addresses.js'
import type { Address } from '../ens/addresses.js'
import { addressSpan } from './address.js'
import { errorText, formatChainId } from './format.js'
import { viewErrorBanner } from './form.js'

// The one sentence each panel's gate renders for a wallet that cannot be reached, so the three panels cannot describe one state three ways: the way back is named by the words the control carries, as every other way-back sentence on the page names it.
const WALLET_UNREACHABLE_TEXT = 'Your wallet could not be reached. Press Connect wallet to try again.'

// The one action sentence the wallet bar and every panel gate share for the wrong network, so the same state cannot ask the reader to switch two ways.
const WRONG_NETWORK_SWITCH_TEXT = 'Switch your wallet to Ethereum mainnet to unblock this page.'

export function viewWalletBar(wallet: WalletState, connectedName: string | null, actions: AppActions): VNode<State> {
	return h<State>('section', { class: 'wallet-bar', 'aria-label': 'Wallet' }, [viewWalletState(wallet, connectedName, actions)])
}

// A wallet that is not connected, which is every state whose gate states a sentence: the exclusion is what makes the sentence total, so a status added to `WalletState` fails to compile here rather than blanking a panel.
export type UnconnectedWallet = Exclude<WalletState, { readonly status: 'connected' }>

// The one sentence each panel's gate renders, in the module that names every wallet problem, so the renewal panel, the record editor and the Reverse panel cannot disagree about which state is missing or describe it in two different ways.
// `isWalletReadable` in `app/state.ts` decides which wallets reach it — the type above is exactly the set that predicate refuses — so a panel asks that predicate and takes this sentence for the wallet it answered false for.
export function walletGateText(wallet: UnconnectedWallet): string {
	switch (wallet.status) {
		case 'no-provider':
			return noWalletText(wallet.reason)
		case 'disconnected':
			return 'Connect your wallet to read and sign.'
		case 'connecting':
			return 'Waiting for your wallet to connect.'
		case 'wrong-network':
			return `Wrong network: your wallet is on another chain. ${WRONG_NETWORK_SWITCH_TEXT}`
		case 'failed':
			return WALLET_UNREACHABLE_TEXT
	}
}

// One wording for the no-wallet state on the whole screen: the wallet bar's notice and the gate of each of the three panels below it render this sentence, so the same state cannot be described two ways.
function noWalletText(reason: 'absent' | 'unsupported'): string {
	return reason === 'absent' ? 'No wallet detected, so there is nothing to read or sign. Install a browser wallet such as MetaMask. Then reload this page.' : 'A wallet is installed in this browser, but it cannot answer this page, so there is nothing to read or sign. Use a wallet such as MetaMask instead. Then reload this page.'
}

function viewWalletState(wallet: WalletState, connectedName: string | null, actions: AppActions): VNode<State> {
	switch (wallet.status) {
		case 'no-provider':
			return h<State>('p', { class: 'notice' }, text(noWalletText(wallet.reason)))
		case 'disconnected':
			return h<State>('div', { class: 'wallet-bar__row' }, [
				h<State>('button', { class: 'button', type: 'button', onclick: actions.connect }, text('Connect wallet')),
			])
		case 'connecting':
			return h<State>('div', { class: 'wallet-bar__row' }, [
				h<State>('button', { class: 'button', type: 'button', disabled: true }, text('Connecting…')),
				h<State>('p', { class: 'status', 'aria-live': 'polite', 'aria-busy': 'true' }, text('Approve the connection in your wallet.')),
			])
		case 'connected':
			return h<State>('div', { class: 'wallet-bar__row' }, [
				viewConnectedAccount(wallet.account, connectedName, ' on Ethereum mainnet.'),
				h<State>('button', { class: 'button', type: 'button', onclick: actions.disconnect }, text('Disconnect wallet')),
			])
		case 'wrong-network':
			return h<State>('div', { class: 'wallet-bar__column' }, [
				h<State>('p', { class: 'banner', role: 'status' }, [
					text('Wrong network: your wallet is on chain '),
					h<State>('span', { class: 'wallet-bar__chain' }, text(formatChainId(wallet.chainId))),
					text(`. This app only works on Ethereum mainnet (${formatChainId(CHAIN_ID)}), so every renewal, record write, and primary name write is blocked. ${WRONG_NETWORK_SWITCH_TEXT}`),
				]),
				viewConnectedAccount(wallet.account, null, '.'),
				h<State>('button', { class: 'button', type: 'button', onclick: actions.disconnect }, text('Disconnect wallet')),
			])
		case 'failed':
			return h<State>('div', { class: 'wallet-bar__column' }, [
				viewWalletFailure(wallet.error),
				h<State>('button', { class: 'button', type: 'button', onclick: actions.connect }, text('Connect wallet')),
			])
	}
}

// The connected account's own reverse name when one resolved, and the whole checksummed address otherwise: a name is what the reader recognises as theirs, while an address is a fact they can still check, so every lookup that has not answered a name — idle, running or failed — states the account rather than leaving the line blank.
// The value is carried by a span in both states, because that span is the element the answer lands in: the landing replaces the text and the class that decides the face, and the bar's element skeleton is the same while the lookup runs and after it answers.
// A name is not an account, so it takes no `.panel__address`: the monospaced face and the anywhere-wrapping belong to the 42-character run a reader copies, and a name is prose.
// The span keeps its place on the line either way.
// The wrong-network branch passes no name at all: the lookup runs on mainnet and nowhere else, so the branch states the whole address whatever slice it was handed, rather than relying on the store to keep another chain's name out of it.
function viewConnectedAccount(account: Address, connectedName: string | null, tail: string): VNode<State> {
	return h<State>('p', { class: 'wallet-bar__account' }, [
		text('Connected as '),
		connectedName === null ? addressSpan(account) : valueSpan(connectedName),
		text(tail),
	])
}

// The same slot the address is printed in, holding a name rather than an account: the element is the line's value slot in both states, and only its text and its class change as the answer lands.
function valueSpan(name: string): VNode<State> {
	return h<State>('span', {}, text(name))
}

function viewWalletFailure(error: AppError): VNode<State> {
	if (error.kind === 'rejected') return h<State>('p', { class: 'notice' }, text(errorText(error)))
	if (error.kind === 'unsupported') return viewErrorBanner(error)
	return h<State>('p', { class: 'error', role: 'alert' }, text(errorText(error)))
}
