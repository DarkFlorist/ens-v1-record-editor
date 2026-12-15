import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VNode } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import type { AppActions } from '../../src/app/actions.js'
import { shownConnectedName } from '../../src/app/state.js'
import type { ConnectedNameState, State, WalletState } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import { formatAddress } from '../../src/ui/address.js'
import { viewWalletBar, walletGateText } from '../../src/ui/wallet-bar.js'
import type { UnconnectedWallet } from '../../src/ui/wallet-bar.js'
import type { ElementVNode } from './vnode-tree.js'
import { attributeOf, elementTree, elementsWhere, inlineText } from './vnode-tree.js'

const ACCOUNT: Address = '0x1111111111111111111111111111111111111111'
const ACCOUNT_TEXT = formatAddress(ACCOUNT)
const SEPOLIA_CHAIN_ID = 11_155_111n
const GWEI_NAME = 'alice.gwei'
const ETH_NAME = 'alice.eth'

const actions: AppActions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('rendering the wallet bar never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('rendering the wallet bar never reaches the transaction executor')
	},
})

function noProvider(reason: 'absent' | 'unsupported'): UnconnectedWallet {
	return { status: 'no-provider', epoch: 0, reason }
}

function connected(): WalletState {
	return { status: 'connected', epoch: 1, account: ACCOUNT, chainId: CHAIN_ID }
}

function wrongNetwork(): UnconnectedWallet {
	return { status: 'wrong-network', epoch: 1, account: ACCOUNT, chainId: SEPOLIA_CHAIN_ID }
}

function disconnected(): WalletState {
	return { status: 'disconnected', epoch: 0 }
}

// The slice the bar reads through `shownConnectedName`, so a case states the lookup's own status rather than the name alone.
function lookup(read: ConnectedNameState['read']): ConnectedNameState {
	return { epoch: 1, read }
}

// The bar's one account line, read as the sentence a reader hears: it is the paragraph that carries the class the sheet styles rather than the section or the button beside it.
function accountLine(rendered: VNode<State>): ElementVNode {
	const line = elementsWhere(rendered, 'class', 'wallet-bar__account')[0]
	assert.ok(line !== undefined, 'expected the bar to render a connected account line')
	return line
}

function rendersAddressSpan(rendered: VNode<State>): boolean {
	return elementTree(rendered).some((element) => element.tag === 'span' && attributeOf(element, 'class') === 'panel__address')
}

function renderedBar(wallet: WalletState, state: ConnectedNameState): VNode<State> {
	return viewWalletBar(wallet, shownConnectedName(state), actions)
}

// A resolved `.gwei` name is what the reader set, so the line states it instead of the 42-character run it stands for.
test('the connected line states the .gwei name the reverse lookup resolved', () => {
	const rendered = renderedBar(connected(), lookup({ status: 'answered', name: GWEI_NAME }))
	const line = accountLine(rendered)
	assert.equal(inlineText(line), `Connected as ${GWEI_NAME} on Ethereum mainnet.`)
	assert.equal(rendersAddressSpan(line), false, 'a name is not an account, so it takes no address span')
})

// The `.eth` answer reads exactly as the `.gwei` one does: the precedence between the two systems is the read layer's, and the bar states the name it was handed.
test('the connected line states the .eth name the reverse lookup resolved', () => {
	const rendered = renderedBar(connected(), lookup({ status: 'answered', name: ETH_NAME }))
	assert.equal(inlineText(accountLine(rendered)), `Connected as ${ETH_NAME} on Ethereum mainnet.`)
})

// An account whose two reverse records are both unset or unconfirmed is still the account the reader connected, so the line states it whole rather than falling back to anything shorter.
test('an account with no resolved name is printed whole', () => {
	const rendered = renderedBar(connected(), lookup({ status: 'answered', name: null }))
	const line = accountLine(rendered)
	assert.equal(inlineText(line), `Connected as ${ACCOUNT_TEXT} on Ethereum mainnet.`)
	assert.equal(rendersAddressSpan(line), true, 'the address keeps the span every account on the page is printed through')
})

// A lookup that has not reported yet is no name at all, which is a state the line has to render without blanking: the account is known from the connect, and only the name is missing.
test('a lookup still running states the whole address', () => {
	const rendered = renderedBar(connected(), lookup({ status: 'loading' }))
	assert.equal(inlineText(accountLine(rendered)), `Connected as ${ACCOUNT_TEXT} on Ethereum mainnet.`)
})

// A failed convenience read is not the reader's problem and earns no second sentence: the line states the account, which is the fact the lookup could not improve on.
test('a failed lookup states the whole address', () => {
	const rendered = renderedBar(connected(), lookup({ status: 'failed' }))
	const line = accountLine(rendered)
	assert.equal(inlineText(line), `Connected as ${ACCOUNT_TEXT} on Ethereum mainnet.`)
	assert.equal(rendersAddressSpan(line), true, 'a failed lookup falls back to the address span')
})

// Before the first lookup starts the slice is idle, and the idle state renders the account exactly as a running or failed one does: every status but an answered name is the address.
test('an idle lookup states the whole address', () => {
	const rendered = renderedBar(connected(), lookup({ status: 'idle' }))
	assert.equal(inlineText(accountLine(rendered)), `Connected as ${ACCOUNT_TEXT} on Ethereum mainnet.`)
})

// The wrong-network line names the same account in a sentence that ends where it says the account: the lookup runs on mainnet and nowhere else, so the branch prints the whole address and never a name, whatever slice it is handed.
test('the wrong-network line states the whole address even when a name was resolved', () => {
	const rendered = renderedBar(wrongNetwork(), lookup({ status: 'answered', name: ETH_NAME }))
	const line = accountLine(rendered)
	assert.equal(inlineText(line), `Connected as ${ACCOUNT_TEXT}.`)
	assert.equal(rendersAddressSpan(line), true, 'the branch prints the account through the address span')
})

test('the wrong-network line states the whole address when no name resolved', () => {
	const rendered = renderedBar(wrongNetwork(), lookup({ status: 'idle' }))
	assert.equal(inlineText(accountLine(rendered)), `Connected as ${ACCOUNT_TEXT}.`)
})

// A wallet with no account has no account line to state, so the bar renders the way back and nothing else: there is no name to resolve and no address to print.
test('a disconnected wallet renders no connected line at all', () => {
	const rendered = renderedBar(disconnected(), lookup({ status: 'idle' }))
	assert.deepEqual(elementsWhere(rendered, 'class', 'wallet-bar__account'), [])
	assert.equal(inlineText(rendered).includes('Connected as'), false)
})

test('a browser with no wallet at all is told to install one', () => {
	const gate = walletGateText(noProvider('absent'))
	assert.match(gate, /Install a browser wallet/)
})

test('a browser whose wallet cannot answer this page is not told to install one', () => {
	const gate = walletGateText(noProvider('unsupported'))
	assert.match(gate, /A wallet is installed in this browser/)
	assert.match(gate, /cannot answer this page/)
	assert.doesNotMatch(gate, /Install a browser wallet/)
})

test('a wallet on another chain is told to switch, and that the switch unblocks the page', () => {
	const gate = walletGateText(wrongNetwork())
	assert.match(gate, /Switch your wallet to Ethereum mainnet/)
	assert.match(gate, /unblock this page/)
	assert.doesNotMatch(gate, /Install a browser wallet/)
})
