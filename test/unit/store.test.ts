import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Dispatchable } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import { addressStepStore, clearedRenewalRead, createInitialState, createTxEpochProbe, doneStepRefusalText, entrySubmit, filledNameEntry, isEveryTabUnread, freshStepRefusal, inactiveGweiPrimaryText, PRIMARY_FORWARD_NEEDED, PRIMARY_READ_IN_PROGRESS, PRIMARY_STEPS, primaryEntryNotReadText, primaryReadFailedText, primaryStepDecision, recordsDraftBlocksSave, renewalDecision, renewalStepDecision, RESOLVER_SETTING_NOT_OFFERED, runningPrimaryWrite, runningRenewalStep, retainedSendOf, sendSlotHold, showsTabArea, shownConnectedName } from '../../src/app/state.js'
import type { NameEntryState, PrimaryStepDecision, RenewalDecision, State, TxState } from '../../src/app/state.js'
import { CHAIN_ID, ETH_RENEWER_V1, GWEI_NAME_NFT, REGISTRY, USDC } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { RpcTransportError } from '../../src/chain/chain-client.js'
import type { ChainClient, ReadCallRequest } from '../../src/chain/chain-client.js'
import type { EthNameStatus, GweiNameStatus, PrimaryName, PrimaryTarget } from '../../src/ens/reads.js'
import { namehash, reverseNodeFor } from '../../src/ens/names.js'
import { encodeCall, gweiNameNft, gweiReverse, registry, resolverRecordRead, reverseResolver, usdc } from '../../src/eth/abi.js'
import { ethRecordStore, gweiRecordStore } from '../../src/ens/record-store.js'
import { hexToBytes } from '../../src/eth/hex.js'
import { ETH_ADDRESS_RECORD_PHRASE } from '../../src/ens/records.js'
import { ethRenewalStepRoles, planEthApproval, SECONDS_PER_RENEWAL_YEAR } from '../../src/tx/build.js'
import type { InjectedProvider } from '../../src/wallet/eip1193.js'
import type { TxExecutorPorts } from '../../src/wallet/executor.js'
import { viewRenewal } from '../../src/ui/renewal.js'
import { viewRecords } from '../../src/ui/records.js'
import { attributeOf, elementTree, elementsWhere, inlineText, isState, nextState, renderedText } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OTHER_WALLET: Address = '0x1111111111111111111111111111111111111111'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const SEPOLIA = 11155111n
const ONE_YEAR = 31_536_000n
const QUOTE_UNITS = 8_000_021n
const EXPIRY = 2_463_182_776n
const BLOCK_NUMBER = 26_428_172n
const NOW = 1_794_839_087n
const GWEI_FEE_WEI = 50_000_000_000_000_000n
const USDC_BALANCE_UNITS = 20_000_000n
const APPROVAL_HASH: Hex = '0xa3f1c6d0b2e4f50718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f'

function fakeProvider(): InjectedProvider {
	return {
		request: async () => [],
		on: () => undefined,
		removeListener: () => undefined,
	}
}

const actions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('the store test never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('the store test never reaches the transaction executor')
	},
})

function connectedState(epoch = 4): State {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	return { ...state, wallet: { status: 'connected', epoch, account: WALLET, chainId: CHAIN_ID } }
}

function ethInfo(overrides: Partial<EthNameStatus> = {}): EthNameStatus {
	return {
		name: 'vitalik.eth',
		node: namehash('vitalik.eth'),
		label: 'vitalik',
		tokenId: 1n,
		expiry: EXPIRY,
		state: { status: 'active' },
		clock: { blockNumber: BLOCK_NUMBER, timestampSeconds: NOW },
		gracePeriodSeconds: 7_776_001n,
		remainingUntilExpirySeconds: EXPIRY - NOW,
		remainingGracePeriodSeconds: 0n,
		isRenewable: true,
		ownership: { owner: OWNER, isWrapped: false },
		quote: { name: 'vitalik.eth', durationSeconds: ONE_YEAR, quoteUnits: QUOTE_UNITS, blockNumber: BLOCK_NUMBER },
		...overrides,
	}
}

function gweiInfo(overrides: Partial<GweiNameStatus> = {}): GweiNameStatus {
	return {
		name: 'ens.gwei',
		label: 'ens',
		labelByteLength: 3,
		tokenId: 12_345n,
		expiry: EXPIRY,
		state: { status: 'active' },
		clock: { blockNumber: BLOCK_NUMBER, timestampSeconds: NOW },
		gracePeriodSeconds: 7_776_000n,
		remainingUntilExpirySeconds: EXPIRY - NOW,
		remainingGracePeriodSeconds: 0n,
		feeWei: GWEI_FEE_WEI,
		owner: OWNER,
		...overrides,
	}
}

function ethLoadedState(overrides: { readonly balanceUnits?: bigint; readonly allowanceUnits?: bigint; readonly info?: Partial<EthNameStatus> } = {}): State {
	const state = connectedState()
	return {
		...state,
		renewal: {
			...state.renewal,
			subject: { name: 'vitalik.eth', system: 'eth' },
			read: {
				status: 'loaded',
				blockNumber: BLOCK_NUMBER,
				answer: {
					kind: 'eth',
					info: ethInfo(overrides.info),
					usdc: { balanceUnits: overrides.balanceUnits ?? USDC_BALANCE_UNITS, allowanceUnits: overrides.allowanceUnits ?? QUOTE_UNITS },
				},
			},
		},
	}
}

function gweiLoadedState(overrides: { readonly balanceWei?: bigint; readonly info?: Partial<GweiNameStatus> } = {}): State {
	const state = connectedState()
	return {
		...state,
		renewal: {
			...state.renewal,
			subject: { name: 'ens.gwei', system: 'gwei' },
			read: {
				status: 'loaded',
				blockNumber: BLOCK_NUMBER,
				answer: { kind: 'gwei', info: gweiInfo(overrides.info), balanceWei: overrides.balanceWei ?? 1_000_000_000_000_000_000n },
			},
		},
	}
}

// The write answer a target carries: the store the permission was asked about travels with the answer, so a case that changes where the first step writes changes one field.
function gweiTarget(overrides: Partial<Extract<PrimaryTarget, { readonly system: 'gwei' }>> = {}): PrimaryTarget {
	return { system: 'gwei', name: 'alice.gwei', tokenId: 99n, state: { status: 'active' }, permission: { permission: 'writable', store: gweiRecordStore(namehash('alice.gwei')) }, forward: WALLET, ...overrides }
}

// A target whose first step is already done unless a case says otherwise, so a case about the reverse record reads as one: the forward answer is the fact both steps are derived from.
function ethTarget(overrides: Partial<Extract<PrimaryTarget, { readonly system: 'eth' }>> = {}): PrimaryTarget {
	return { system: 'eth', name: 'alice.eth', isMigrated: false, permission: { permission: 'writable', store: ethRecordStore(namehash('alice.eth'), RESOLVER) }, forward: WALLET, ...overrides }
}

// A resolver that refuses this account's dry run, which is the answer the first step is refused from.
const REFUSED = { permission: 'no-permission', store: ethRecordStore(namehash('alice.eth'), RESOLVER), reason: 'not-writable' } as const

// `NameNFT` refuses an account that does not hold the token, and the holder it names is the account the reader would have to connect.
const HELD_ELSEWHERE = { permission: 'no-permission', store: gweiRecordStore(namehash('alice.gwei')), reason: 'not-owner', owner: OWNER } as const

// A loaded read whose target was answered for the name the shared entry holds, which is the only state the panel reaches once an edit invalidates a read: the entry is named by the target unless a case sets it otherwise.
function primaryLoadedState(overrides: { readonly gwei?: PrimaryName; readonly eth?: PrimaryName; readonly target?: PrimaryTarget | null } = {}): State {
	const state = connectedState()
	const target = overrides.target ?? null
	return {
		...state,
		nameEntry: { draft: target === null ? state.nameEntry.draft : target.name, error: null, filled: null, submitted: null },
		primary: {
			...state.primary,
			read: {
				status: 'loaded',
				blockNumber: BLOCK_NUMBER,
				gwei: overrides.gwei ?? { status: 'unset', reason: 'not-set' },
				eth: overrides.eth ?? { status: 'unset', reason: 'not-set' },
				target,
			},
		},
	}
}

function refusalOf(decision: PrimaryStepDecision): string {
	if (decision.status !== 'refused') return ''
	return decision.error.kind === 'input' ? decision.error.message : ''
}

// The `.eth` branch of a decision, narrowed here so a case can read the approval without repeating the discriminator at every assertion.
function ethReady(decision: RenewalDecision | null): Extract<RenewalDecision, { readonly kind: 'eth'; readonly status: 'ready' }> | null {
	return decision !== null && decision.status === 'ready' && decision.kind === 'eth' ? decision : null
}

function startedState(result: Dispatchable<State>): State {
	assert.ok(Array.isArray(result), 'a starter returns [state, ...effects]')
	const first: unknown = result[0]
	assert.ok(isState(first), 'the first element of a starter result is the next state')
	return first
}

function effectOf(result: Dispatchable<State>): readonly [unknown, unknown] {
	assert.ok(Array.isArray(result), 'a starter returns [state, ...effects]')
	const effect: unknown = result[1]
	assert.ok(Array.isArray(effect), 'an effect is a [runner, props] pair')
	return [effect[0], effect[1]]
}

// One submit starts a read for each tab, so its dispatchable carries one effect per read it began, in tab order.
function effectCount(result: Dispatchable<State>): number {
	assert.ok(Array.isArray(result), 'a starter returns [state, ...effects]')
	return result.length - 1
}

function propsAt(result: Dispatchable<State>, index: number): Readonly<Record<string, unknown>> {
	assert.ok(Array.isArray(result), 'a starter returns [state, ...effects]')
	const effect: unknown = result[index + 1]
	assert.ok(Array.isArray(effect), 'the effect is a [runner, props] pair')
	const props: unknown = effect[1]
	assert.ok(typeof props === 'object' && props !== null, 'the effect carries props')
	return props as Readonly<Record<string, unknown>>
}

function effectProps(result: Dispatchable<State>): Readonly<Record<string, unknown>> {
	return propsAt(result, 0)
}

// The runner the starter returned, driven the way the store drives it: every report it dispatches is collected with the payload it carried.
async function runEffect(result: Dispatchable<State>): Promise<readonly { readonly action: unknown; readonly payload: unknown }[]> {
	const [runner] = effectOf(result)
	assert.ok(runner instanceof Function, 'the effect carries a runner')
	const reports: { readonly action: unknown; readonly payload: unknown }[] = []
	const dispatch = (action: unknown, payload: unknown): void => {
		reports.push({ action, payload })
	}
	await runner(dispatch, effectOf(result)[1])
	return reports
}

// The focus effects a dispatchable carries, which are the ones with no payload: every read the same starter chains rides with its own payload, and the store has one effect that names no data.
function focusEffects(result: Dispatchable<State>): readonly unknown[] {
	assert.ok(Array.isArray(result), 'a move that starts a lookup returns [state, ...effects]')
	return result.slice(1).filter((effect: unknown) => Array.isArray(effect) && effect[1] === undefined).map((effect: unknown) => (Array.isArray(effect) ? effect[0] : undefined))
}

test('a browser with no wallet is its own state, not a failure', () => {
	const state = createInitialState({ injected: { status: 'absent' } })
	assert.deepEqual(state.wallet, { status: 'no-provider', epoch: 0, reason: 'absent' })
	assert.equal(state.provider, null)
})

test('connect marks the flow connecting and bumps the epoch', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const next = startedState(actions.connect(state))
	assert.deepEqual(next.wallet, { status: 'connecting', epoch: 1 })
})

test('connect does nothing when no provider was injected', () => {
	const state = createInitialState({ injected: { status: 'absent' } })
	assert.equal(actions.connect(state), state)
})

test('connect does nothing while a connection is already pending', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const connecting: State = { ...state, wallet: { status: 'connecting', epoch: 2 } }
	assert.equal(actions.connect(connecting), connecting)
})

test('a wallet answer for an epoch the user has moved past is dropped', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const connecting: State = { ...state, wallet: { status: 'connecting', epoch: 5 } }
	const next = actions.walletLoaded(connecting, { epoch: 4, accounts: [WALLET], chainId: CHAIN_ID })
	assert.equal(next, connecting)
})

test('a wallet answer for the current epoch connects a mainnet account', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const connecting: State = { ...state, wallet: { status: 'connecting', epoch: 3 } }
	const next = nextState(actions.walletLoaded(connecting, { epoch: 3, accounts: [WALLET], chainId: CHAIN_ID }))
	assert.deepEqual(next.wallet, { status: 'connected', epoch: 3, account: WALLET, chainId: CHAIN_ID })
})

// The entry is not a read: a reader can type the name they came for before their wallet is connected, and the connect is what makes it readable. A first connect therefore keeps the box, while a move away from an account that already read something clears it with the reads it was typed against.
test('the name typed before a first connect survives it, and an account switch clears it', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const typed: State = { ...state, nameEntry: { draft: 'alice.gwei', error: null, filled: null, submitted: null } }
	const connecting: State = { ...typed, wallet: { status: 'connecting', epoch: 1 } }

	const connected = nextState(actions.walletLoaded(connecting, { epoch: 1, accounts: [WALLET], chainId: CHAIN_ID }))
	assert.deepEqual(connected.wallet, { status: 'connected', epoch: 1, account: WALLET, chainId: CHAIN_ID })
	assert.deepEqual(connected.nameEntry, { draft: 'alice.gwei', error: null, filled: null, submitted: null })

	assert.deepEqual(nextState(actions.accountsChanged(connected, [OTHER_WALLET])).nameEntry, { draft: '', error: null, filled: null, submitted: null })
})

test('a wallet answer from another chain lands in wrong-network with the chain id kept', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const connecting: State = { ...state, wallet: { status: 'connecting', epoch: 3 } }
	const next = nextState(actions.walletLoaded(connecting, { epoch: 3, accounts: [WALLET], chainId: SEPOLIA }))
	assert.deepEqual(next.wallet, { status: 'wrong-network', epoch: 3, account: WALLET, chainId: SEPOLIA })
})

test('a stale wallet failure is dropped', () => {
	const connecting: State = { ...connectedState(7), wallet: { status: 'connecting', epoch: 7 } }
	assert.equal(actions.walletFailed(connecting, { epoch: 6, error: { kind: 'rejected' } }), connecting)
})

test('a current wallet failure is recorded as the failure state', () => {
	const connecting: State = { ...connectedState(7), wallet: { status: 'connecting', epoch: 7 } }
	const next = actions.walletFailed(connecting, { epoch: 7, error: { kind: 'rejected' } })
	assert.deepEqual(next.wallet, { status: 'failed', epoch: 7, error: { kind: 'rejected' } })
})

test('accountsChanged swaps the account and bumps the epoch', () => {
	const state = connectedState(4)
	const next = nextState(actions.accountsChanged(state, [OTHER_WALLET]))
	assert.deepEqual(next.wallet, { status: 'connected', epoch: 5, account: OTHER_WALLET, chainId: CHAIN_ID })
})

test('accountsChanged with an empty account list disconnects', () => {
	const next = nextState(actions.accountsChanged(connectedState(4), []))
	assert.deepEqual(next.wallet, { status: 'disconnected', epoch: 5 })
})

test('an unreadable accountsChanged payload leaves the state alone', () => {
	const state = connectedState(4)
	assert.equal(actions.accountsChanged(state, 'not accounts'), state)
	assert.equal(actions.accountsChanged(state, ['0xnotanaddress']), state)
})

test('chainChanged to another chain reports wrong-network without reconnecting', () => {
	const next = nextState(actions.chainChanged(connectedState(4), `0x${SEPOLIA.toString(16)}`))
	assert.deepEqual(next.wallet, { status: 'wrong-network', epoch: 5, account: WALLET, chainId: SEPOLIA })
})

test('an unreadable chainChanged payload leaves the state alone', () => {
	const state = connectedState(4)
	assert.equal(actions.chainChanged(state, 'sepolia'), state)
})

test('a repeated accountsChanged event for the same account changes nothing', () => {
	const live: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	assert.equal(actions.accountsChanged(live, [WALLET]), live)
	assert.equal(actions.accountsChanged(live, [WALLET.toUpperCase().replace('0X', '0x')]), live)

	const moved = nextState(actions.accountsChanged(live, [OTHER_WALLET]))
	assert.deepEqual(moved.wallet, { status: 'connected', epoch: 5, account: OTHER_WALLET, chainId: CHAIN_ID })
	assert.equal(moved.tx.status, 'stopping')
	assert.deepEqual(moved.renewal.read, { status: 'idle' })
})

test('a repeated chainChanged event for the same chain id changes nothing', () => {
	const live: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	assert.equal(actions.chainChanged(live, '0x1'), live)

	const moved = nextState(actions.chainChanged(live, `0x${SEPOLIA.toString(16)}`))
	assert.deepEqual(moved.wallet, { status: 'wrong-network', epoch: 5, account: WALLET, chainId: SEPOLIA })
	assert.equal(moved.tx.status, 'stopping')
	assert.deepEqual(moved.renewal.read, { status: 'idle' })
})

test('a wallet disconnect drops the account', () => {
	const next = nextState(actions.walletDisconnected(connectedState(4)))
	assert.deepEqual(next.wallet, { status: 'disconnected', epoch: 5 })
})

test('disconnect after connecting keeps the next connect on a new epoch', () => {
	const state = connectedState(4)
	const disconnected = nextState(actions.disconnect(state))
	assert.deepEqual(disconnected.wallet, { status: 'disconnected', epoch: 5 })
})

test('the button and the disconnect action are refused only where they say they are', () => {
	// Both entry points land in the same transition, but each keeps its own precondition: the button has nothing to disconnect from a disconnected wallet, and the provider event only checks for a provider.
	const disconnected = nextState(actions.disconnect(connectedState(4)))
	assert.equal(actions.disconnect(disconnected), disconnected)
	assert.deepEqual(nextState(actions.walletDisconnected(disconnected)).wallet, { status: 'disconnected', epoch: 6 })

	const noProvider = createInitialState({ injected: { status: 'absent' } })
	assert.equal(actions.disconnect(noProvider), noProvider)
	assert.equal(actions.walletDisconnected(noProvider), noProvider)
})

test('a .eth name in the entry starts a read of that name at the period in the form', () => {
	const state: State = { ...connectedState(), nameEntry: { draft: 'vitalik.eth', error: null, filled: null, submitted: null } }
	const result = actions.nameSubmitted(state)
	const next = startedState(result)
	assert.equal(next.renewal.subject?.name, 'vitalik.eth')
	assert.deepEqual(next.renewal.read, { status: 'loading' })
	const props = effectProps(result)
	assert.equal(props['name'], 'vitalik.eth')
	assert.equal(props['tld'], 'eth')
	assert.equal(props['years'], 1)
	assert.equal(props['durationSeconds'], ONE_YEAR)
	assert.equal(props['epoch'], 1)
})

// The name decides the system, not the tab it was typed above: a `.gwei` name read through the one entry starts the same read with its own system on the payload.
test('a .gwei name in the same entry starts a read of that name in its own system', () => {
	const state: State = { ...connectedState(), nameEntry: { draft: 'ens.gwei', error: null, filled: null, submitted: null } }
	const result = actions.nameSubmitted(state)
	const next = startedState(result)
	assert.equal(next.renewal.subject?.name, 'ens.gwei')
	assert.deepEqual(next.renewal.read, { status: 'loading' })
	const props = effectProps(result)
	assert.equal(props['name'], 'ens.gwei')
	assert.equal(props['tld'], 'gwei')
	assert.equal(props['epoch'], 1)
})

test('a read answer for an epoch the panel has moved past is dropped', () => {
	const state: State = { ...connectedState(), renewal: { ...connectedState().renewal, epoch: 3, read: { status: 'loading' } } }
	const next = actions.renewalReadLoaded(state, {
		epoch: 2,
		blockNumber: BLOCK_NUMBER,
		answer: { kind: 'eth', info: ethInfo(), usdc: { balanceUnits: 1n, allowanceUnits: 0n } },
	})
	assert.equal(next, state)
})

test('a read answer for the current epoch installs the figures its system answered', () => {
	const state: State = { ...connectedState(), renewal: { ...connectedState().renewal, epoch: 3, read: { status: 'loading' } } }
	const loaded = actions.renewalReadLoaded(state, {
		epoch: 3,
		blockNumber: BLOCK_NUMBER,
		answer: { kind: 'gwei', info: gweiInfo(), balanceWei: 7n },
	})
	assert.deepEqual(loaded.renewal.read, { status: 'loaded', blockNumber: BLOCK_NUMBER, answer: { kind: 'gwei', info: gweiInfo(), balanceWei: 7n } })

	const failed = actions.renewalReadFailed(state, { epoch: 3, error: { kind: 'transport', message: 'the node did not answer' } })
	assert.deepEqual(failed.renewal.read, { status: 'failed', error: { kind: 'transport', message: 'the node did not answer' } })
})

// A read the node refuses is the panel's own failure channel, not a price: the runner reports the failure under the same action the store puts on screen, and no figures are installed.
test('a read the node refuses is reported to the panel error channel', async () => {
	const readActions = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => failingClient(),
		createPorts: () => {
			throw new Error('a failed read never reaches the transaction executor')
		},
	})
	const state: State = { ...connectedState(), nameEntry: { draft: 'vitalik.eth', error: null, filled: null, submitted: null } }
	const reports = await runEffect(readActions.nameSubmitted(state))
	assert.equal(reports.length, 1, 'the read reports exactly one answer')
	const report = reports[0]
	assert.ok(report !== undefined)
	assert.equal(report.action, readActions.renewalReadFailed, 'the failure travels as the panel error, not as a loaded read')
	const payload: unknown = report.payload
	assert.ok(typeof payload === 'object' && payload !== null && 'error' in payload, 'the report carries the error it failed with')
	const error: unknown = Reflect.get(payload, 'error')
	assert.ok(typeof error === 'object' && error !== null && 'kind' in error)
	assert.equal(Reflect.get(error, 'kind'), 'transport')
})

test('a period of zero years is refused and the previous period is kept', () => {
	const state = connectedState()
	const next = nextState(actions.renewalYearsChanged(state, inputEvent('0')))
	assert.equal(next.renewal.durationSeconds, ONE_YEAR)
	assert.equal(next.renewal.years, 1)
	assert.equal(next.renewal.yearsDraft, '0')
	assert.equal(next.renewal.draftError?.kind, 'input')
})

test('a period above ten years is refused rather than clamped', () => {
	const state = connectedState()
	const next = nextState(actions.renewalYearsChanged(state, inputEvent('11')))
	assert.equal(next.renewal.durationSeconds, ONE_YEAR)
	assert.equal(next.renewal.years, 1)
	assert.equal(next.renewal.draftError?.kind, 'input')
})

test('a period of three years re-reads the name on a new epoch and keeps the count for both systems', () => {
	const state = gweiLoadedState()
	const result = actions.renewalYearsChanged(state, inputEvent('3'))
	const next = startedState(result)
	assert.equal(next.renewal.durationSeconds, SECONDS_PER_RENEWAL_YEAR * 3n)
	assert.equal(next.renewal.years, 3)
	assert.equal(next.renewal.epoch, state.renewal.epoch + 1)
	assert.equal(effectProps(result)['durationSeconds'], SECONDS_PER_RENEWAL_YEAR * 3n)
	assert.equal(effectProps(result)['years'], 3)
})

// A pending send owns the money block: the form refuses every edit that would build a different renewal from the one in flight, so the price on screen always belongs to that transaction.
test('a period cannot change while a send holds the send slot', () => {
	const sending = startedState(actions.renewalRenewSubmitted(ethLoadedState()))
	assert.deepEqual(sending.tx, { status: 'pending', epoch: 1, flow: 'eth', sentSteps: [] })
	assert.equal(actions.renewalYearsChanged(sending, inputEvent('3')), sending)
})

test('an account change drops the loaded renewal figures and the draft error', () => {
	const state = ethLoadedState()
	const next = nextState(actions.accountsChanged(state, [OTHER_WALLET]))
	assert.deepEqual(next.renewal.read, { status: 'idle' })
	assert.equal(next.renewal.epoch, state.renewal.epoch + 1)
})

test('the .eth decision is the one answer behind the list, the price block, and the send', () => {
	const ready = renewalDecision(ethLoadedState())
	assert.equal(ready?.status, 'ready')
	if (ready === null || ready.status !== 'ready' || ready.kind !== 'eth') return
	assert.deepEqual(ready.approval, { isNeeded: false, amountUnits: QUOTE_UNITS })
	assert.equal(ready.quote.quoteUnits, QUOTE_UNITS)

	// The approval is the quoted price whatever the balance holds, so no balance can widen the figure the wallet is asked to grant.
	for (const balanceUnits of [QUOTE_UNITS, QUOTE_UNITS + 1n, USDC_BALANCE_UNITS]) {
		const funded = renewalDecision(ethLoadedState({ balanceUnits, allowanceUnits: 0n }))
		assert.equal(funded?.status, 'ready')
		assert.deepEqual(ethReady(funded)?.approval, { isNeeded: true, amountUnits: QUOTE_UNITS })
	}

	const shortfall = { kind: 'input', field: 'balance', message: 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.' }
	const short = renewalDecision(ethLoadedState({ balanceUnits: QUOTE_UNITS - 1n }))
	assert.equal(short?.status, 'refused')
	assert.deepEqual(short?.status === 'refused' ? short.error : null, shortfall)

	// A name the renewal contract has no price for is a refusal rather than a price of zero.
	const unpriced = renewalDecision(ethLoadedState({ info: { quote: null, isRenewable: false, state: { status: 'expired-past-grace' } } }))
	assert.deepEqual(unpriced?.status === 'refused' ? unpriced.error : null, {
		kind: 'input',
		field: 'name',
		message: 'vitalik.eth has no renewal price, so there is nothing to send. Press Read above the tabs and try again.',
	})

	// A decision made without a read is the one case the panel cannot describe, so the answer is `null`.
	const unread: State = { ...connectedState(), renewal: { ...connectedState().renewal, read: { status: 'failed', error: { kind: 'timeout', message: 'no answer' } } } }
	assert.equal(renewalDecision(unread), null)
})

// The list's two controls read one answer each, and both answers come from the read: the approval is done exactly when the standing allowance covers the quote, and the renewal waits until it does.
// A refusal the decision makes disables both, so a name or a period the renewal cannot be sent for leaves no pressable step behind it.
// The decision is handed in rather than worked out per step, because the panel builds it once per render for the price block and the list.
test('each step of the list is decided from the read the panel is showing', () => {
	const waiting = renewalDecision(ethLoadedState({ allowanceUnits: 0n }))
	assert.deepEqual(renewalStepDecision(waiting, 'approve'), { status: 'ready' })
	assert.deepEqual(renewalStepDecision(waiting, 'renew'), { status: 'waiting' })

	// The same read after the approval landed: the allowance covers the quote, so the first step is done and the second is pressable.
	const approved = renewalDecision(ethLoadedState({ allowanceUnits: QUOTE_UNITS }))
	assert.deepEqual(renewalStepDecision(approved, 'approve'), { status: 'done' })
	assert.deepEqual(renewalStepDecision(approved, 'renew'), { status: 'ready' })

	// A `.gwei` renewal has no approval to take, so its one step is the renewal and the approval step it never lists reads as satisfied.
	const gwei = renewalDecision(gweiLoadedState())
	assert.deepEqual(renewalStepDecision(gwei, 'renew'), { status: 'ready' })
	assert.deepEqual(renewalStepDecision(gwei, 'approve'), { status: 'done' })

	// A released name refuses both steps with the decision's own sentence, and the state sentence is the one line about it.
	const released = renewalDecision(ethLoadedState({ allowanceUnits: 0n, info: { state: { status: 'expired-past-grace' }, isRenewable: false, quote: null } }))
	assert.deepEqual(renewalStepDecision(released, 'approve'), { status: 'refused' })
	assert.equal(renewalStepDecision(released, 'renew').status, 'refused')

	// A balance the quote cannot be paid from disables both steps: approving a renewal the wallet cannot fund would be a transaction for nothing.
	const short = renewalDecision(ethLoadedState({ allowanceUnits: 0n, balanceUnits: QUOTE_UNITS - 1n }))
	assert.equal(renewalStepDecision(short, 'approve').status, 'refused')
	assert.equal(renewalStepDecision(short, 'renew').status, 'refused')

	// A decision the panel never holds is still answered, because the function is total: the list renders no item unless its read is loaded, so this arm is the defensive one and states the refusal alone.
	const unread: State = { ...connectedState(), renewal: { ...connectedState().renewal, read: { status: 'idle' } } }
	assert.deepEqual(renewalStepDecision(renewalDecision(unread), 'renew'), { status: 'refused' })
})

// A standing allowance larger than the quote is the one state a reader meets a press they did not ask for — an approval that rewrites a grant already big enough — so the price block prints the grant, and the approval stays pressable because it is the transaction that cuts the grant down to the quote.
// The balance and the total cannot stand in for it: the same two figures are on screen beside a grant of nothing at all.
test('a standing allowance larger than the quote is printed beside the price it will be cut down to', () => {
	const state = ethLoadedState({ allowanceUnits: 100_000_000n })
	const tree = viewRenewal(state, actions)
	const rendered = inlineText(tree)

	assert.ok(rendered.includes('Your USDC allowance to ENS: 100 USDC.'), 'the standing grant is on the page beside the price it is compared with')
	assert.ok(rendered.includes('Total: 8.000021 USDC for 1 year.'), 'the figure the grant is cut down to is the line above it')
	assert.deepEqual(
		elementTree(tree)
			.filter((element) => element.tag === 'button')
			.map((element) => ({ text: renderedText(element), disabled: attributeOf(element, 'disabled') === true })),
		[
			{ text: 'Approve', disabled: false },
			{ text: 'Renew', disabled: true },
		],
	)
})

// A step control is painted by the stylesheet and never by the render: both controls of the list carry the inline step class and neither carries a `style` attribute, which the page's own policy refuses.
// What that class paints them with is read off the rendered controls in `test/browser/layout.spec.ts`, where a more specific rule or a reordered cascade is visible; a case reading the sheet's text cannot see either.
test('both renewal step controls carry the inline step class and no style attribute', () => {
	const tree = viewRenewal(ethLoadedState({ allowanceUnits: 0n }), actions)
	const controls = elementTree(tree).filter((element) => element.tag === 'button')

	assert.equal(controls.length, 2, 'the renewal list renders one control per step and no other')
	for (const control of controls) {
		assert.equal(attributeOf(control, 'class'), 'steps__button', 'each step control carries the inline step class')
		assert.equal(attributeOf(control, 'style'), undefined, 'no step control carries an inline style')
	}
})

// The approval is its own press: it sends one transaction, records which step it is running, and leaves the renewal unstarted.
test('the approval starts one flow and hands the runner the price on screen', () => {
	const state = ethLoadedState({ allowanceUnits: 0n })
	const result = actions.renewalApproveSubmitted(state)
	const next = startedState(result)
	assert.deepEqual(next.tx, { status: 'pending', epoch: 1, flow: 'eth', sentSteps: [] })
	assert.equal(next.renewal.lastChange, 'approve')
	const props = effectProps(result)
	assert.equal(props['quotedUnits'], QUOTE_UNITS)
	assert.equal(props['wallet'], WALLET)

	// The two states that are not this press: an allowance that already covers the quote has nothing to approve, and a `.gwei` renewal has no approval at all.
	const approved = ethLoadedState({ allowanceUnits: QUOTE_UNITS })
	assert.equal(actions.renewalApproveSubmitted(approved), approved)
	const gwei = gweiLoadedState()
	assert.equal(actions.renewalApproveSubmitted(gwei), gwei)
})

// Neither press has an answer to act on before a read has loaded, and the gate that refuses them is the same per-step answer the list renders: a slice with no decision sends nothing and records no refusal, because nothing was refused.
test('a press with no priced read sends nothing and records no refusal', () => {
	const unread: State = { ...connectedState(), renewal: { ...connectedState().renewal, read: { status: 'failed', error: { kind: 'timeout', message: 'the wallet did not answer the read' } } } }
	assert.equal(actions.renewalApproveSubmitted(unread), unread)
	assert.equal(actions.renewalRenewSubmitted(unread), unread)
})

// The renewal's own press sends the renewal alone: a read whose allowance is still short leaves the renewal unstarted, because nothing may spend an allowance that is not standing yet.
test('the renewal is not started while the read shows the approval still outstanding', () => {
	const waiting = ethLoadedState({ allowanceUnits: 0n })
	assert.equal(actions.renewalRenewSubmitted(waiting), waiting)
	const ready = ethLoadedState({ allowanceUnits: QUOTE_UNITS })
	const next = startedState(actions.renewalRenewSubmitted(ready))
	assert.equal(next.tx.flow, 'eth')
	assert.equal(next.renewal.lastChange, 'renew')
})

// The figures on screen are the loaded name's, and the shared entry does not move that read: an entry holding another name is refused in either system, so a click cannot renew the name the entry no longer shows.
test('a name entry that names another name refuses the renewal of the name already read', () => {
	const sentence = 'The name in the name box has not been read, so there is no renewal for it. Press Read above the tabs.'
	const expected = { kind: 'input', field: 'name', message: sentence }

	const eth = ethLoadedState()
	const typedEth: State = { ...eth, nameEntry: { draft: 'bob.eth', error: null, filled: null, submitted: null } }
	const ethDecision = renewalDecision(typedEth)
	assert.equal(ethDecision?.status, 'refused')
	assert.deepEqual(ethDecision?.status === 'refused' ? ethDecision.error : null, expected)
	const refusedEth = nextState(actions.renewalRenewSubmitted(typedEth))
	assert.equal(refusedEth.tx.status, 'idle')
	assert.deepEqual(refusedEth.renewal.draftError, expected)

	const gwei = gweiLoadedState()
	const typedGwei: State = { ...gwei, nameEntry: { draft: 'other.gwei', error: null, filled: null, submitted: null } }
	const gweiDecision = renewalDecision(typedGwei)
	assert.equal(gweiDecision?.status, 'refused')
	assert.deepEqual(gweiDecision?.status === 'refused' ? gweiDecision.error : null, expected)
	const refusedGwei = nextState(actions.renewalRenewSubmitted(typedGwei))
	assert.equal(refusedGwei.tx.status, 'idle')
	assert.deepEqual(refusedGwei.renewal.draftError, expected)

	// The empty field a read leaves behind is the normal path, and the loaded name's own spelling is not a change: both renew the name on screen.
	assert.deepEqual(startedState(actions.renewalRenewSubmitted(eth)).tx, { status: 'pending', epoch: 1, flow: 'eth', sentSteps: [] })
	const spelled: State = { ...gwei, nameEntry: { draft: ' ENS.gwei ', error: null, filled: null, submitted: null } }
	assert.equal(startedState(actions.renewalRenewSubmitted(spelled)).tx.status, 'pending')

	// The refused panel keeps the name's one step on screen, so the reader sees which renewal the refusal withholds.
	const tree = viewRenewal(typedGwei, actions)
	assert.ok(inlineText(tree).includes('Renew the name for 1 year.'), 'the step the refusal withholds is on the page')
	assert.ok(renderedText(tree).includes(sentence))
})

// The period is the other half of the same draft: a years field the validator refused leaves `years` and `durationSeconds` on the last period it accepted, so the renewal is refused rather than signed for a period the field no longer shows.
test('a period the years validator refused refuses the renewal of the last accepted period', () => {
	const sentence = 'The period in the field is not one this app renews for.'
	const expected = { kind: 'input', field: 'duration', message: sentence }

	const eth = ethLoadedState()
	const typedEth = nextState(actions.renewalYearsChanged(eth, inputEvent('99')))
	const ethDecision = renewalDecision(typedEth)
	assert.equal(ethDecision?.status, 'refused')
	assert.deepEqual(ethDecision?.status === 'refused' ? ethDecision.error : null, expected)
	const refusedEth = nextState(actions.renewalRenewSubmitted(typedEth))
	assert.equal(refusedEth.tx.status, 'idle')
	assert.deepEqual(refusedEth.renewal.draftError, expected)

	const gwei = gweiLoadedState()
	const typedGwei = nextState(actions.renewalYearsChanged(gwei, inputEvent('3x')))
	const gweiDecision = renewalDecision(typedGwei)
	assert.equal(gweiDecision?.status, 'refused')
	assert.deepEqual(gweiDecision?.status === 'refused' ? gweiDecision.error : null, expected)
	const refusedGwei = nextState(actions.renewalRenewSubmitted(typedGwei))
	assert.equal(refusedGwei.tx.status, 'idle')
	assert.deepEqual(refusedGwei.renewal.draftError, expected)

	// An emptied number field holds no period either, and the refusal rests on the figure in the field rather than on the draft error beside it: a read of another name clears that error and leaves the figure behind.
	const cleared: State = { ...gwei, renewal: { ...gwei.renewal, yearsDraft: '' } }
	assert.equal(cleared.renewal.draftError, null)
	assert.equal(renewalDecision(cleared)?.status, 'refused')

	// A period the validator accepts is the normal path, and it still renews the period the price is for.
	assert.deepEqual(startedState(actions.renewalRenewSubmitted(gwei)).tx, { status: 'pending', epoch: 1, flow: 'gwei', sentSteps: [] })
	const threeYears: State = { ...gwei, renewal: { ...gwei.renewal, years: 3, durationSeconds: SECONDS_PER_RENEWAL_YEAR * 3n, yearsDraft: '3' } }
	assert.equal(renewalDecision(threeYears)?.status, 'ready')

	// The refusal is stated in the price block, where the name guard's refusal already renders, and the period field keeps the validator's own sentence.
	const rendered = renderedText(viewRenewal(typedGwei, actions))
	assert.ok(rendered.includes(sentence))
	assert.ok(rendered.includes('Type a whole number of years from 1 to 10.'))
})

test('a balance below the price is refused before anything is sent', () => {
	const state = ethLoadedState({ balanceUnits: QUOTE_UNITS - 1n })
	const next = nextState(actions.renewalRenewSubmitted(state))
	assert.equal(next.tx.status, 'idle')
	assert.deepEqual(next.renewal.draftError, {
		kind: 'input',
		field: 'balance',
		message: 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.',
	})
})

// The new expiry is an outcome, and a refused renewal produces none: the expiry the name holds is the state sentence's, and the second date is withheld until the decision accepts.
test('a refused .eth price block states no new expiry and the accepted one does', () => {
	const refused = renderedText(viewRenewal(ethLoadedState({ balanceUnits: QUOTE_UNITS - 1n }), actions))
	assert.ok(refused.includes('Active: expires '))
	assert.ok(!refused.includes('New expiry'))
	const paid = renderedText(viewRenewal(ethLoadedState(), actions))
	assert.ok(paid.includes('New expiry: '))
})

test('a wallet holding exactly the price renews, and its allowance already satisfies the first step', () => {
	const state = ethLoadedState({ balanceUnits: QUOTE_UNITS })
	const decision = renewalDecision(state)
	assert.equal(decision?.status, 'ready')
	assert.deepEqual(ethReady(decision)?.approval, { isNeeded: false, amountUnits: QUOTE_UNITS })
	const result = actions.renewalRenewSubmitted(state)
	assert.deepEqual(startedState(result).tx, { status: 'pending', epoch: 1, flow: 'eth', sentSteps: [] })
	assert.equal(effectProps(result)['quotedUnits'], QUOTE_UNITS)
})

// The price travels from the decision rather than being read again, so the figure the send path plans with is the figure the panel printed.
test('a renewal hands the runner the label, the period and the price on screen', () => {
	const result = actions.renewalRenewSubmitted(ethLoadedState())
	const next = startedState(result)
	assert.deepEqual(next.tx, { status: 'pending', epoch: 1, flow: 'eth', sentSteps: [] })
	const props = effectProps(result)
	assert.equal(props['label'], 'vitalik')
	assert.equal(props['quotedUnits'], QUOTE_UNITS)
	assert.equal(props['durationSeconds'], ONE_YEAR)
	assert.equal(props['wallet'], WALLET)
})

test('a name with no price never reaches the plan', () => {
	const state = ethLoadedState({ info: { state: { status: 'expired-past-grace' }, isRenewable: false, quote: null } })
	const next = nextState(actions.renewalRenewSubmitted(state))
	assert.equal(next.tx.status, 'idle')
	assert.equal(next.renewal.draftError?.kind, 'input')
})

// An abort from the send path carries the USDC snapshot it read, so the balance beside the refusal is the one the refusal is about, and it leaves the quoted price alone: the price is what the user is being asked about, and the app never replaces it with a figure of its own.
test('an aborted .eth renewal keeps the balance it read beside the same quoted price', () => {
	const state = ethLoadedState()
	const next = actions.renewalAborted(state, {
		epoch: state.tx.epoch,
		flow: 'eth',
		readEpoch: state.renewal.epoch,
		error: { kind: 'input', field: 'balance', message: 'Nothing was sent.' },
		freshAnswer: { kind: 'eth', blockNumber: 2n, usdc: { balanceUnits: 1n, allowanceUnits: 0n } },
	})
	assert.equal(next.tx.status, 'failed')
	const read = next.renewal.read
	assert.equal(read.status, 'loaded')
	assert.equal(read.status === 'loaded' ? read.blockNumber : null, 2n)
	assert.equal(read.status === 'loaded' && read.answer.kind === 'eth' ? read.answer.usdc.balanceUnits : null, 1n)
	assert.equal(read.status === 'loaded' && read.answer.kind === 'eth' ? read.answer.info.quote?.quoteUnits : null, QUOTE_UNITS)
})

test('an abort from a superseded flow is dropped', () => {
	const state: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 4, flow: 'eth', sentSteps: [] } }
	const next = actions.renewalAborted(state, { epoch: 3, flow: 'eth', readEpoch: state.renewal.epoch, error: { kind: 'rejected' }, freshAnswer: null })
	assert.equal(next, state)
})

test('a confirmed renewal re-reads the name so the new expiry is shown', () => {
	const state: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 1, flow: 'eth', sentSteps: [] } }
	const result = actions.renewalSettled(state, { epoch: 1, flow: 'eth', outcome: { status: 'confirmed', hashes: ['0x01'] }, unreportedStep: null })
	const next = startedState(result)
	assert.deepEqual(next.tx, { status: 'confirmed', epoch: 1, flow: 'eth', hashes: ['0x01'], sentSteps: [] })
	assert.deepEqual(next.renewal.read, { status: 'loading' })
	assert.equal(effectProps(result)['tld'], 'eth')
})

test('a cancelled renewal returns to a neutral state with the form intact', () => {
	const state: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 1, flow: 'eth', sentSteps: [] } }
	const next = nextState(actions.renewalSettled(state, { epoch: 1, flow: 'eth', outcome: { status: 'rejected', hashes: [] }, unreportedStep: null }))
	assert.deepEqual(next.tx, { status: 'rejected', epoch: 1, flow: 'eth', hashes: [], sentSteps: [] })
	assert.equal(next.renewal.subject?.name, 'vitalik.eth')
	assert.equal(next.renewal.yearsDraft, '1')
})

// The panel's button state and the send path read one decision, so a name the contract would refuse cannot leave a pressable `Renew` beside the sentence saying it cannot be renewed.
test('a released .gwei name is refused by the one decision the button and the send path share', () => {
	const state = gweiLoadedState({ info: { state: { status: 'expired-past-grace' } } })
	const decision = renewalDecision(state)
	assert.equal(decision?.status, 'refused')
	if (decision === null || decision.status !== 'refused' || decision.kind !== 'gwei') return
	assert.equal(decision.terms, null)
	assert.deepEqual(decision.error, { kind: 'input', field: 'name', message: 'ens.gwei is past its grace period, so it cannot be renewed.' })

	const next = nextState(actions.renewalRenewSubmitted(state))
	assert.equal(next.tx.status, 'idle')
	assert.deepEqual(next.renewal.draftError, decision.error)
})

test('an unregistered .gwei name is refused by the same decision', () => {
	const state = gweiLoadedState({ info: { state: { status: 'not-registered' } } })
	const decision = renewalDecision(state)
	assert.equal(decision?.status, 'refused')
	if (decision === null || decision.status !== 'refused' || decision.kind !== 'gwei') return
	assert.equal(decision.terms, null)
	assert.deepEqual(decision.error, { kind: 'input', field: 'name', message: 'ens.gwei is not registered, so there is nothing to renew.' })

	const next = nextState(actions.renewalRenewSubmitted(state))
	assert.equal(next.tx.status, 'idle')
	assert.deepEqual(next.renewal.draftError, decision.error)
})

test('a payable .gwei name is ready in the decision the button is enabled from', () => {
	const decision = renewalDecision(gweiLoadedState())
	assert.equal(decision?.status, 'ready')
	if (decision === null || decision.status !== 'ready' || decision.kind !== 'gwei') return
	assert.equal(decision.terms.costWei, GWEI_FEE_WEI)
	assert.equal(decision.terms.durationSeconds, ONE_YEAR)
})

test('a .gwei renewal the balance cannot cover is refused before anything is sent', () => {
	const base = gweiLoadedState({ balanceWei: GWEI_FEE_WEI * 3n - 1n })
	const state: State = { ...base, renewal: { ...base.renewal, years: 3 } }
	const next = nextState(actions.renewalRenewSubmitted(state))
	assert.equal(next.tx.status, 'idle')
	assert.deepEqual(next.renewal.draftError, {
		kind: 'input',
		field: 'balance',
		message: 'Your wallet holds less ETH than this renewal costs, so it would revert. Add ETH to your account first.',
	})
})

// A total exists only for a renewal the decision accepts, in either system: a refusal still names the fee and the balance it is about, and never the amount this app will not send.
test('a refused .gwei price block states the fee and the balance and no total', () => {
	const refusedBase = gweiLoadedState({ balanceWei: GWEI_FEE_WEI * 3n - 1n })
	const refused: State = { ...refusedBase, renewal: { ...refusedBase.renewal, years: 3, durationSeconds: SECONDS_PER_RENEWAL_YEAR * 3n, yearsDraft: '3' } }
	const decision = renewalDecision(refused)
	assert.equal(decision?.status, 'refused')
	assert.equal(decision?.status === 'refused' && decision.kind === 'gwei' && decision.terms !== null ? decision.terms.costWei : null, GWEI_FEE_WEI * 3n)

	const refusedText = inlineText(viewRenewal(refused, actions))
	assert.ok(refusedText.includes('Fee per year: 0.05 ETH.'))
	assert.ok(refusedText.includes('Your wallet holds less ETH than this renewal costs, so it would revert. Add ETH to your account first.'))
	assert.ok(refusedText.includes('Active: expires '))
	assert.ok(!refusedText.includes('Total:'))
	assert.ok(!refusedText.includes('New expiry'))

	// The same three years, paid for: the refusal is what withholds the total and the new expiry, not the period.
	const paidBase = gweiLoadedState({ balanceWei: GWEI_FEE_WEI * 3n })
	const paid: State = { ...paidBase, renewal: { ...paidBase.renewal, years: 3, durationSeconds: SECONDS_PER_RENEWAL_YEAR * 3n, yearsDraft: '3' } }
	const paidText = inlineText(viewRenewal(paid, actions))
	assert.ok(paidText.includes('Total: 0.15 ETH for 3 years.'))
	assert.ok(paidText.includes('New expiry: '))
})

test('a .gwei renewal hands the runner the name and the terms the panel printed', () => {
	const base = gweiLoadedState()
	const withYears: State = { ...base, renewal: { ...base.renewal, years: 3 } }
	const result = actions.renewalRenewSubmitted(withYears)
	const next = startedState(result)
	assert.deepEqual(next.tx, { status: 'pending', epoch: 1, flow: 'gwei', sentSteps: [] })
	const props = effectProps(result)
	assert.equal(props['name'], 'ens.gwei')
	assert.equal(props['tokenId'], 12_345n)
	assert.deepEqual(props['terms'], { years: 3, feeWei: GWEI_FEE_WEI, costWei: GWEI_FEE_WEI * 3n, durationSeconds: ONE_YEAR * 3n })
	assert.equal(props['wallet'], WALLET)
})

test('a confirmed .gwei renewal re-reads the name so the new expiry is shown', () => {
	const state: State = { ...gweiLoadedState(), tx: { status: 'pending', epoch: 1, flow: 'gwei', sentSteps: [] } }
	const result = actions.renewalSettled(state, { epoch: 1, flow: 'gwei', outcome: { status: 'confirmed', hashes: ['0x01'] }, unreportedStep: null })
	const next = startedState(result)
	assert.deepEqual(next.tx, { status: 'confirmed', epoch: 1, flow: 'gwei', hashes: ['0x01'], sentSteps: [] })
	assert.deepEqual(next.renewal.read, { status: 'loading' })
	assert.equal(effectProps(result)['name'], 'ens.gwei')
	assert.equal(effectProps(result)['years'], 1)
})

test('an aborted .gwei renewal keeps the fresh balance on screen', () => {
	const state = gweiLoadedState()
	const next = actions.renewalAborted(state, {
		epoch: state.tx.epoch,
		flow: 'gwei',
		readEpoch: state.renewal.epoch,
		error: { kind: 'input', field: 'balance', message: 'Nothing was sent.' },
		freshAnswer: { kind: 'gwei', blockNumber: 2n, info: gweiInfo({ feeWei: 500_000_000_000_000_000n }), balanceWei: 1n },
	})
	assert.equal(next.tx.status, 'failed')
	const read = next.renewal.read
	assert.equal(read.status === 'loaded' && read.answer.kind === 'gwei' ? read.answer.balanceWei : null, 1n)
	assert.equal(read.status === 'loaded' && read.answer.kind === 'gwei' ? read.answer.info.feeWei : null, 500_000_000_000_000_000n)
})

const GWEI_NAME_TOKEN_ID = BigInt(namehash('ens.gwei'))

// The word an encoded uint256 sits in, so a case can look for the figure a call carries inside the batch a plan sent.
function wordHex(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function occurrencesOf(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1
}

// The `.gwei` status and balance reads the send path makes again, answering the calldata that path asks for: an unscripted read fails the case instead of passing quietly.
function gweiSendClient(facts: { readonly expiry: bigint; readonly balanceWei: bigint; readonly owner: Address; readonly feeWei: bigint }): ChainClient {
	const word = (value: bigint): Hex => `0x${value.toString(16).padStart(64, '0')}`
	return {
		readLatestBlock: async () => ({ blockNumber: BLOCK_NUMBER, timestampSeconds: NOW }),
		readCall: async (request: ReadCallRequest) => {
			if (request.data === encodeCall(gweiNameNft.expiresAt, GWEI_NAME_TOKEN_ID)) return word(facts.expiry)
			if (request.data === encodeCall(gweiNameNft.getFee, 3n)) return word(facts.feeWei)
			if (request.data === encodeCall(gweiNameNft.ownerOf, GWEI_NAME_TOKEN_ID)) return `0x${facts.owner.slice(2).padStart(64, '0')}`
			throw new Error(`the .gwei renewal send path asked for a read this case did not script: ${request.data}`)
		},
		readBalance: async () => facts.balanceWei,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
}

function abortPayload(report: { readonly action: unknown; readonly payload: unknown }): Readonly<Record<string, unknown>> {
	const payload: unknown = report.payload
	assert.ok(typeof payload === 'object' && payload !== null && 'error' in payload, 'an abort carries the error it stopped on')
	return payload as Readonly<Record<string, unknown>>
}

// The refusal that stops a send is the decision the panel priced the name with, asked again with the fresh answer: this case is a name the panel read as active, one block past its grace period.
test('a .gwei name whose state moved since the read is refused by the same decision the panel asked', async () => {
	const lapsed = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => gweiSendClient({ expiry: NOW - 200n * 86_400n, balanceWei: 1_000_000_000_000_000_000n, owner: OWNER, feeWei: GWEI_FEE_WEI }),
		createPorts: () => {
			throw new Error('the refusal never reaches the transaction executor')
		},
	})
	const reports = await runEffect(lapsed.renewalRenewSubmitted(gweiLoadedState()))
	assert.equal(reports.length, 1, 'the flow reports one abort and sends nothing')
	const report = reports[0]
	assert.ok(report !== undefined)
	assert.equal(report.action, lapsed.renewalAborted)
	const payload = abortPayload(report)
	assert.deepEqual(payload['error'], { kind: 'input', field: 'name', message: 'ens.gwei is past its grace period, so it cannot be renewed.' })
	// The answer that refused it is installed, so the panel shows the figures the refusal was decided from.
	assert.ok('freshAnswer' in payload && payload['freshAnswer'] !== null, 'the abort carries the answer it read')
})

// The fee and the balance are the same decision's business: the fresh balance below the fee refuses with the plan's own sentence, not with a second copy of the rule.
test('a .gwei balance the fresh read no longer covers is refused by the same decision the panel asked', async () => {
	const broke = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => gweiSendClient({ expiry: EXPIRY, balanceWei: 1n, owner: OWNER, feeWei: GWEI_FEE_WEI }),
		createPorts: () => {
			throw new Error('the refusal never reaches the transaction executor')
		},
	})
	const reports = await runEffect(broke.renewalRenewSubmitted(gweiLoadedState()))
	assert.equal(reports.length, 1, 'the flow reports one abort and sends nothing')
	const report = reports[0]
	assert.ok(report !== undefined)
	assert.equal(report.action, broke.renewalAborted)
	assert.deepEqual(abortPayload(report)['error'], {
		kind: 'input',
		field: 'balance',
		message: 'Your wallet holds less ETH than this renewal costs, so it would revert. Add ETH to your account first.',
	})
})

// The `.eth` send path reads the wallet's USDC snapshot and nothing else: the price it plans with is the quote the panel printed, so no read of the chain can replace the figure the user confirmed.
// The client below throws on any call that is not `balanceOf` or `allowance`, so a price read here fails this case instead of passing quietly.
function ethSendClient(facts: { readonly balanceUnits: bigint; readonly allowanceUnits: bigint }): ChainClient {
	const word = (value: bigint): Hex => `0x${value.toString(16).padStart(64, '0')}`
	return {
		readLatestBlock: async () => ({ blockNumber: BLOCK_NUMBER, timestampSeconds: NOW }),
		readCall: async (request: ReadCallRequest) => {
			if (request.data === encodeCall(usdc.balanceOf, WALLET)) return word(facts.balanceUnits)
			if (request.data === encodeCall(usdc.allowance, { owner: WALLET, spender: ETH_RENEWER_V1 })) return word(facts.allowanceUnits)
			throw new Error(`the .eth renewal send path asked for a read this case did not script: ${request.data}`)
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
}

// The plan a send path builds is read off what that path actually sent: the executor's ports here record each transaction with the calldata it carried, and every receipt lands as a mined success, so a case sees the steps the wallet would have been asked to sign.
type SentRequest = {
	readonly to: Address
	readonly data: Hex
	readonly valueWei: bigint
}

function sentHash(index: number): Hex {
	return `0x${index.toString(16).padStart(64, '0')}`
}

// The wallet takes the transaction and answers with something that is not a hash, which is the one send failure whose step no report records: only the plan the runner sent can name it.
function unhashedSendPorts(): TxExecutorPorts {
	return {
		call: async () => '0x',
		sendTransaction: async () => {
			throw new Error('Internal JSON-RPC error')
		},
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
		isCurrentEpoch: () => true,
		sleep: async () => undefined,
	}
}

function stepRecorder(sent: SentRequest[]): TxExecutorPorts {
	return {
		call: async () => '0x',
		sendTransaction: async (request) => {
			sent.push({ to: request.to, data: request.data, valueWei: request.valueWei })
			return sentHash(sent.length)
		},
		readReceipt: async () => ({ blockNumber: BLOCK_NUMBER, succeeded: true }),
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
		isCurrentEpoch: () => true,
		sleep: async () => undefined,
	}
}

test('a .eth renewal the wallet can no longer fund is refused from the snapshot the send path read', async () => {
	const broke = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => ethSendClient({ balanceUnits: QUOTE_UNITS - 1n, allowanceUnits: 0n }),
		createPorts: () => {
			throw new Error('the refusal never reaches the transaction executor')
		},
	})
	const reports = await runEffect(broke.renewalRenewSubmitted(ethLoadedState()))
	assert.equal(reports.length, 1, 'the flow reports one abort and sends nothing')
	const report = reports[0]
	assert.ok(report !== undefined)
	assert.equal(report.action, broke.renewalAborted)
	assert.deepEqual(abortPayload(report)['error'], {
		kind: 'input',
		field: 'balance',
		message: 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.',
	})
	// The snapshot that refused it is installed, so the balance the panel prints is the one the refusal names.
	const fresh: unknown = abortPayload(report)['freshAnswer']
	assert.ok(typeof fresh === 'object' && fresh !== null && 'usdc' in fresh, 'the abort carries the snapshot it read')
	assert.deepEqual(Reflect.get(fresh, 'usdc'), { balanceUnits: QUOTE_UNITS - 1n, allowanceUnits: 0n })
})

// The renewal's own press sends the renewal alone, whatever allowance the chain answers when the flow reads for itself: a plan that granted one would put two transactions behind a press the reader made for one.
test('the .eth renewal send path sends the renewal and never an approval', async () => {
	for (const freshAllowanceUnits of [0n, QUOTE_UNITS - 1n, QUOTE_UNITS, QUOTE_UNITS + 1n]) {
		const sent: SentRequest[] = []
		const sending = createActions({
			focusTab: () => undefined,
			focusNameEntry: () => undefined,
			createChainClient: () => ethSendClient({ balanceUnits: USDC_BALANCE_UNITS, allowanceUnits: freshAllowanceUnits }),
			createPorts: () => stepRecorder(sent),
		})
		const reports = await runEffect(sending.renewalRenewSubmitted(ethLoadedState({ allowanceUnits: QUOTE_UNITS })))
		assert.equal(reports.length, 1, 'the run reports its settlement and nothing else')
		assert.equal(reports[0]?.action, sending.renewalSettled)

		assert.equal(sent.length, 1, 'the renewal sends the renewal alone')
		assert.equal(sent[0]?.to, ETH_RENEWER_V1)
	}
})

// The approval's runner reads the standing allowance for itself, because that is what it caps the grant to: a standing grant either side of the quote is still approved down to exactly the quoted figure.
test('the approval send path approves the quoted amount from the allowance it reads', async () => {
	for (const freshAllowanceUnits of [0n, QUOTE_UNITS - 1n, QUOTE_UNITS + 1n]) {
		const sent: SentRequest[] = []
		const sending = createActions({
			focusTab: () => undefined,
			focusNameEntry: () => undefined,
			createChainClient: () => ethSendClient({ balanceUnits: USDC_BALANCE_UNITS, allowanceUnits: freshAllowanceUnits }),
			createPorts: () => stepRecorder(sent),
		})
		const reports = await runEffect(sending.renewalApproveSubmitted(ethLoadedState({ allowanceUnits: 0n })))
		assert.equal(reports.length, 1, 'the run reports its settlement and nothing else')
		assert.equal(reports[0]?.action, sending.renewalSettled)

		assert.equal(sent.length, 1, 'the approval sends the approval alone')
		assert.equal(sent[0]?.to, USDC)
		assert.equal(sent[0]?.valueWei, 0n)
		assert.equal(sent[0]?.data, encodeCall(usdc.approve, { spender: ETH_RENEWER_V1, amount: QUOTE_UNITS }))
	}
})

// An allowance that already covers the quote when the flow reads for itself is nothing to approve: the runner sends nothing, and the snapshot it installs is what enables the renewal in the step's place.
test('an approval the fresh read no longer needs sends nothing and reports why', async () => {
	const sent: SentRequest[] = []
	const sending = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => ethSendClient({ balanceUnits: USDC_BALANCE_UNITS, allowanceUnits: QUOTE_UNITS }),
		createPorts: () => stepRecorder(sent),
	})
	const reports = await runEffect(sending.renewalApproveSubmitted(ethLoadedState({ allowanceUnits: 0n })))
	assert.equal(reports.length, 1, 'the run reports one abort and sends nothing')
	const report = reports[0]
	assert.ok(report !== undefined)
	assert.equal(report.action, sending.renewalAborted)
	assert.deepEqual(abortPayload(report)['error'], { kind: 'input', field: 'quote', message: 'The USDC allowance already covers this renewal, so there is nothing to approve. Press Renew in the second step.' })
	assert.deepEqual(sent, [])
})

// The record keeps no hash for a send the wallet answered with nothing, so each runner reads the step from the plan it sent and the settlement carries it: the approval's copy names the allowance, and the renewal's names no approval at all.
test('each .eth runner names the step a hash-less send took', async () => {
	const approval = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => ethSendClient({ balanceUnits: USDC_BALANCE_UNITS, allowanceUnits: 0n }),
		createPorts: () => unhashedSendPorts(),
	})
	const approvalReports = await runEffect(approval.renewalApproveSubmitted(ethLoadedState({ allowanceUnits: 0n })))
	assert.equal(approvalReports.length, 1, 'the run reports its settlement and nothing else')
	const approvalReport = approvalReports[0]
	assert.ok(approvalReport !== undefined)
	assert.equal(approvalReport.action, approval.renewalSettled)
	const approvalPayload: unknown = approvalReport.payload
	assert.ok(typeof approvalPayload === 'object' && approvalPayload !== null, 'the settlement carries a payload')
	assert.equal(Reflect.get(approvalPayload, 'unreportedStep'), 'approval')

	const renewal = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => ethSendClient({ balanceUnits: USDC_BALANCE_UNITS, allowanceUnits: QUOTE_UNITS }),
		createPorts: () => unhashedSendPorts(),
	})
	const renewalReports = await runEffect(renewal.renewalRenewSubmitted(ethLoadedState({ allowanceUnits: QUOTE_UNITS })))
	assert.equal(renewalReports.length, 1, 'the run reports its settlement and nothing else')
	const renewalReport = renewalReports[0]
	assert.ok(renewalReport !== undefined)
	assert.equal(renewalReport.action, renewal.renewalSettled)
	const renewalPayload: unknown = renewalReport.payload
	assert.ok(typeof renewalPayload === 'object' && renewalPayload !== null, 'the settlement carries a payload')
	assert.equal(Reflect.get(renewalPayload, 'unreportedStep'), 'other')
})

// The fee a `.gwei` batch carries is the one the panel printed, whatever the send path reads for itself: the decision below is priced at `GWEI_FEE_WEI` per year and the client answers `getFee` with double it, so a path that priced the batch from its own read sends the wrong total, and the three-year case cannot even be paid from the fresh figure.
test('the .gwei send path carries the fee the panel printed, not the one its own read answers', async () => {
	const freshFeeWei = GWEI_FEE_WEI * 2n
	for (const years of [1, 3]) {
		const sent: SentRequest[] = []
		const sending = createActions({
			focusTab: () => undefined,
			focusNameEntry: () => undefined,
			createChainClient: () => gweiSendClient({ expiry: EXPIRY, balanceWei: GWEI_FEE_WEI * 3n, owner: OWNER, feeWei: freshFeeWei }),
			createPorts: () => stepRecorder(sent),
		})
		const base = gweiLoadedState({ balanceWei: GWEI_FEE_WEI * 3n })
		const state: State = { ...base, renewal: { ...base.renewal, years, durationSeconds: SECONDS_PER_RENEWAL_YEAR * BigInt(years), yearsDraft: years.toString() } }
		const reports = await runEffect(sending.renewalRenewSubmitted(state))
		assert.equal(reports.length, 1, 'the run reports its settlement and nothing else')
		assert.equal(reports[0]?.action, sending.renewalSettled, 'the printed fee is payable, so the flow sends rather than aborting')
		assert.equal(sent.length, 1, 'one Multicall3 transaction carries the whole renewal')
		const request = sent[0]
		assert.ok(request !== undefined)
		assert.equal(request.valueWei, GWEI_FEE_WEI * BigInt(years), 'the transaction carries the printed total')
		assert.equal(occurrencesOf(request.data, wordHex(GWEI_FEE_WEI)), years, 'every call inside the batch carries the printed fee')
		assert.equal(occurrencesOf(request.data, wordHex(freshFeeWei)), 0, 'no call carries the fee the send path read for itself')
	}
})

// A new flow replaces the live transaction slice, and it must not take the previous flow's mined hashes with it: what reached the wallet cannot be unsent, so the page keeps saying what it was.
test('starting a new flow keeps the hashes the settled flow sent', () => {
	const settled: State = { ...ethLoadedState(), tx: { status: 'confirmed', epoch: 1, flow: 'eth', hashes: ['0xaa'], sentSteps: ['other'] } }
	const started = startedState(actions.renewalRenewSubmitted(settled))
	assert.deepEqual(started.tx, { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] })
	assert.deepEqual(started.lastSettled, { subject: 'eth-renewal', status: 'confirmed', hashes: ['0xaa'] })
})

// An `.eth` renewal is two presses under one flow tag, so the retained record names the press its hashes belong to: an approval that confirmed is the approval's hash, and the renewal it pays for has not been sent.
test('a retained send names the press its hashes belong to, not the flow', () => {
	const approval: State = { ...ethLoadedState(), tx: { status: 'confirmed', epoch: 1, flow: 'eth', hashes: ['0xaa'], sentSteps: ['approval'] } }
	const renewal: State = { ...ethLoadedState(), tx: { status: 'confirmed', epoch: 1, flow: 'eth', hashes: ['0xbb'], sentSteps: ['other'] } }

	assert.equal(retainedSendOf(approval.tx)?.subject, 'eth-approval')
	assert.equal(retainedSendOf(renewal.tx)?.subject, 'eth-renewal')
})

test('a flow that sent nothing leaves the retained hashes where they were', () => {
	const retained = { subject: 'eth-renewal', status: 'confirmed', hashes: ['0xaa'] } as const
	const settled: State = {
		...ethLoadedState(),
		tx: { status: 'confirmed', epoch: 1, flow: 'eth', hashes: ['0xaa'], sentSteps: ['other'] },
		lastSettled: retained,
	}
	const cancelled = nextState(actions.renewalSettled(settled, { epoch: 1, flow: 'eth', outcome: { status: 'rejected', hashes: [] }, unreportedStep: null }))
	assert.equal(cancelled.lastSettled, retained)
	assert.equal(retainedSendOf(cancelled.tx), null)
	const started = startedState(actions.renewalRenewSubmitted(cancelled))
	assert.equal(started.lastSettled, retained)
})

test('a second renewal is refused while one is pending, whichever system it is for', () => {
	const pending: TxState = { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }
	const ethState: State = { ...ethLoadedState(), tx: pending }
	assert.equal(actions.renewalRenewSubmitted(ethState), ethState)
	const gweiState: State = { ...gweiLoadedState(), tx: pending }
	assert.equal(actions.renewalRenewSubmitted(gweiState), gweiState)
})

// The epoch rule across a wallet change: the store stops a pending flow when the wallet moves, and the epoch it records is the value the executor asks about, so the flow cannot send another step.
// The slot stays taken until that flow reports what it mined.
test('a wallet switch supersedes a pending renewal, keeps its slot and moves its epoch', () => {
	const state: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const next = nextState(actions.accountsChanged(state, [OTHER_WALLET]))
	// The flow had handed the wallet nothing, so the stopped slice claims nothing about a transaction: `unknown` is the honest answer, and the panel renders it as one.
	assert.deepEqual(next.tx, { status: 'stopping', epoch: 3, flow: 'eth', cause: 'wallet', stoppedEpoch: 2, awaiting: 'unknown', sentSteps: [] })
	assert.equal(next.wallet.status === 'connected' ? next.wallet.account : null, OTHER_WALLET)
	assert.deepEqual(next.renewal.read, { status: 'idle' })
})

test('a chain switch and a disconnect name their own cause', () => {
	const pending: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'gwei', sentSteps: [] } }
	const switched = nextState(actions.chainChanged(pending, `0x${SEPOLIA.toString(16)}`))
	assert.deepEqual(switched.tx, { status: 'stopping', epoch: 3, flow: 'gwei', cause: 'chain', stoppedEpoch: 2, awaiting: 'unknown', sentSteps: [] })
	const byEvent = nextState(actions.walletDisconnected(pending))
	assert.deepEqual(byEvent.tx, { status: 'stopping', epoch: 3, flow: 'gwei', cause: 'disconnected', stoppedEpoch: 2, awaiting: 'unknown', sentSteps: [] })
	const byAction = nextState(actions.disconnect(pending))
	assert.deepEqual(byAction.tx, { status: 'stopping', epoch: 3, flow: 'gwei', cause: 'disconnected', stoppedEpoch: 2, awaiting: 'unknown', sentSteps: [] })
})

test('a flow reported busy or stale settles the slice instead of leaving it pending', () => {
	const pending: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const busy = nextState(actions.renewalSettled(pending, { epoch: 2, flow: 'eth', outcome: { status: 'busy' }, unreportedStep: null }))
	assert.equal(busy.tx.status, 'failed')
	assert.deepEqual(busy.tx.status === 'failed' ? busy.tx.error : null, {
		kind: 'unsupported',
		what: 'Another transaction from this page was already in flight, so this one sent nothing.',
	})

	const stale = nextState(actions.renewalSettled(pending, { epoch: 2, flow: 'eth', outcome: { status: 'stale', hashes: [] }, unreportedStep: null }))
	assert.equal(stale.tx.status, 'failed')
	assert.notEqual(stale.tx.status, 'pending')
})

test('a superseded flow keeps the send slot while its transaction may still be mined', () => {
	const pending: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const stopping = nextState(actions.accountsChanged(pending, [OTHER_WALLET]))
	assert.equal(stopping.tx.status, 'stopping')

	const withForm: State = { ...stopping, renewal: ethLoadedState().renewal }
	assert.equal(actions.renewalRenewSubmitted(withForm), withForm)

	const reported = nextState(actions.renewalSettled(stopping, { epoch: 2, flow: 'eth', outcome: { status: 'stale', hashes: ['0xaa'] }, unreportedStep: null }))
	assert.deepEqual(reported.tx, { status: 'superseded', epoch: 3, flow: 'eth', cause: 'wallet', hashes: ['0xaa'], sentSteps: [] })

	const otherFlow = actions.recordsWriteSettled(stopping, { epoch: 2, outcome: { status: 'confirmed', hashes: ['0xbb'] } })
	assert.equal(nextState(otherFlow), stopping)
	const otherEpoch = actions.renewalSettled(stopping, { epoch: 1, flow: 'eth', outcome: { status: 'stale', hashes: ['0xcc'] }, unreportedStep: null })
	assert.equal(nextState(otherEpoch), stopping)
})

test('an abort from a stopped flow releases the send slot instead of blocking it for good', () => {
	const pending: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const stopping = nextState(actions.accountsChanged(pending, [OTHER_WALLET]))

	const settled = actions.renewalAborted(stopping, { epoch: 2, flow: 'eth', readEpoch: stopping.renewal.epoch, error: { kind: 'transport', message: 'the wallet went away' }, freshAnswer: null })
	assert.deepEqual(settled.tx, { status: 'superseded', epoch: 3, flow: 'eth', cause: 'wallet', hashes: [], sentSteps: [] })

	assert.equal(actions.renewalAborted(stopping, { epoch: 2, flow: 'gwei', readEpoch: stopping.renewal.epoch, error: { kind: 'rejected' }, freshAnswer: null }), stopping)
	assert.equal(actions.renewalAborted(stopping, { epoch: 1, flow: 'eth', readEpoch: stopping.renewal.epoch, error: { kind: 'rejected' }, freshAnswer: null }), stopping)
})

// A flow stopped after the wallet reported the approval's hash settles as superseded with one hash and the record that names it as the approval: without that record the panel would say nothing about the allowance the one approval of this flow may have left behind.
test('a superseded renewal keeps the record of the approval it sent', () => {
	const pending: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const reported = nextState(actions.txStepSent(pending, { epoch: 2, steps: ['approval'] }))
	const stopping = nextState(actions.accountsChanged(reported, [OTHER_WALLET]))
	assert.deepEqual(stopping.tx, { status: 'stopping', epoch: 3, flow: 'eth', cause: 'wallet', stoppedEpoch: 2, awaiting: 'transaction', sentSteps: ['approval'] })

	const settled = nextState(actions.renewalSettled(stopping, { epoch: 2, flow: 'eth', outcome: { status: 'stale', hashes: ['0xaa'] }, unreportedStep: null }))
	assert.deepEqual(settled.tx, { status: 'superseded', epoch: 3, flow: 'eth', cause: 'wallet', hashes: ['0xaa'], sentSteps: ['approval'] })
})

// A confirmed approval starts the re-read the list is decided from, so the steps a reader finds after the first press are decided by the allowance the chain answers then, never by the press: the running step clears, and the flow's own copy names the approval.
test('a confirmed approval re-reads the name so the list re-decides both steps', () => {
	const plan = planEthApproval({ quoteUnits: QUOTE_UNITS, allowanceUnits: 0n })
	assert.ok(plan.ok, 'the fixture approval can be planned')
	const roles = ethRenewalStepRoles(plan.value)
	assert.deepEqual(roles, ['approval'], 'the approval is planned as the approval step and nothing else')

	const sending = startedState(actions.renewalApproveSubmitted(ethLoadedState({ allowanceUnits: 0n })))
	const reported = nextState(actions.txStepSent(sending, { epoch: sending.tx.epoch, steps: roles }))
	const next = nextState(actions.renewalSettled(reported, { epoch: sending.tx.epoch, flow: 'eth', outcome: { status: 'confirmed', hashes: ['0xaa'] }, unreportedStep: null }))
	assert.deepEqual(next.tx, { status: 'confirmed', epoch: sending.tx.epoch, flow: 'eth', hashes: ['0xaa'], sentSteps: ['approval'] })
	assert.equal(next.renewal.lastChange, 'approve')
	assert.deepEqual(next.renewal.read, { status: 'loading' })
	assert.equal(runningRenewalStep(next), null, 'the settled press is no longer running')

	const copy = renderedText(viewRenewal(next, actions))
	assert.ok(copy.includes('USDC approval confirmed.'), 'the sentence names the press the store recorded')
	assert.ok(!copy.includes('Renewal confirmed.'), 'the approval is not reported as the renewal')
})

// The same rule for the renewal's own press: its confirmation is the renewal's, and its settlement re-reads the name.
test('a confirmed renewal re-reads the name and names the renewal, not the approval', () => {
	const sending = startedState(actions.renewalRenewSubmitted(ethLoadedState({ allowanceUnits: QUOTE_UNITS })))
	const reported = nextState(actions.txStepSent(sending, { epoch: sending.tx.epoch, steps: ['other'] }))
	const next = nextState(actions.renewalSettled(reported, { epoch: sending.tx.epoch, flow: 'eth', outcome: { status: 'confirmed', hashes: ['0xbb'] }, unreportedStep: null }))
	assert.deepEqual(next.renewal.read, { status: 'loading' })
	assert.equal(next.renewal.lastChange, 'renew')
	const copy = renderedText(viewRenewal(next, actions))
	assert.ok(copy.includes('Renewal confirmed.'))
	assert.ok(!copy.includes('USDC approval confirmed.'))
})

test('an unanswered signature request holds the send slot until the wallet answers', () => {
	const sending = startedState(actions.renewalRenewSubmitted(gweiLoadedState()))
	assert.deepEqual(sending.tx, { status: 'pending', epoch: 1, flow: 'gwei', sentSteps: [] })

	const unanswered = nextState(actions.txSignatureUnanswered(sending, { epoch: 1 }))
	assert.deepEqual(unanswered.tx, { status: 'unanswered', epoch: 1, flow: 'gwei', sentSteps: [], stepsWhenPromptUnanswered: 0 })

	const withForms: State = { ...unanswered, renewal: gweiLoadedState().renewal }
	assert.equal(actions.renewalRenewSubmitted(withForms), withForms)

	const settled = nextState(actions.renewalSettled(unanswered, { epoch: 1, flow: 'gwei', outcome: { status: 'confirmed', hashes: ['0x01'] }, unreportedStep: null }))
	assert.deepEqual(settled.tx, { status: 'confirmed', epoch: 1, flow: 'gwei', hashes: ['0x01'], sentSteps: [] })
})

// A control's drawn mark is a wait the page can still make progress on, and the renewal slice keeps recording the press through both terminal holds so the retained-send block still names it: what `runningRenewalStep` answers is that record only while the hold is progressing, and it is what the step control's ring is gated on.
test('the running renewal step is named for a progressing hold and for neither terminal one', () => {
	const sending = startedState(actions.renewalRenewSubmitted(gweiLoadedState()))
	assert.equal(sendSlotHold(sending.tx), 'progressing')
	assert.equal(runningRenewalStep(sending), 'renew')

	const prompting = nextState(actions.txSignatureUnanswered(sending, { epoch: sending.tx.epoch }))
	assert.equal(sendSlotHold(prompting.tx), 'stuck')
	assert.equal(prompting.renewal.lastChange, 'renew', 'the press record stays, because the retained send still names it')
	assert.equal(runningRenewalStep(prompting), null, 'a prompt the wallet never answered is no step the page is signing')

	const stopped = nextState(actions.accountsChanged(sending, [OTHER_WALLET]))
	assert.equal(sendSlotHold(stopped.tx), 'stuck')
	assert.equal(runningRenewalStep(stopped), null, 'a superseded flow draws no mark either')

	const answeredLate = nextState(actions.txStepSent(prompting, { epoch: prompting.tx.epoch, steps: ['other'] }))
	assert.equal(sendSlotHold(answeredLate.tx), 'progressing')
	assert.equal(runningRenewalStep(answeredLate), 'renew', 'a late answer whose receipt is outstanding is a wait the page is still running')
})

// The same question for the Reverse tab's controls, where the slice records the write a press started: the write in flight is named only while the hold is progressing, so the clear and the two step controls draw their rings for a write that can still settle and none for a hold the page has stopped waiting on.
test('the running primary write is named for a progressing hold and for neither terminal one', () => {
	const base = connectedState()
	const write = (tx: TxState): State => ({ ...base, primary: { ...base.primary, lastChange: 'clear', running: 'clear' }, tx })

	assert.equal(runningPrimaryWrite(write({ status: 'pending', epoch: 3, flow: 'primary', sentSteps: [] })), 'clear')
	assert.equal(runningPrimaryWrite(write({ status: 'unanswered', epoch: 3, flow: 'primary', sentSteps: [], stepsWhenPromptUnanswered: 0 })), null, 'a prompt the wallet never answered is no write the page is signing')
	assert.equal(runningPrimaryWrite(write({ status: 'unanswered', epoch: 3, flow: 'primary', sentSteps: ['other'], stepsWhenPromptUnanswered: 0 })), 'clear', 'the late answer\'s receipt is still outstanding')
	assert.equal(runningPrimaryWrite(write({ status: 'stopping', epoch: 4, flow: 'primary', cause: 'wallet', stoppedEpoch: 3, awaiting: 'signature', sentSteps: [] })), null)
	assert.equal(runningPrimaryWrite(write({ status: 'confirmed', epoch: 3, flow: 'primary', hashes: ['0xaa'], sentSteps: ['other'] })), null, 'a settled write is no flow at all')
})

test('a report for a flow that is not waiting on a prompt is dropped, and a wallet change still stops a held flow', () => {
	const idle = ethLoadedState()
	assert.equal(actions.txSignatureUnanswered(idle, { epoch: idle.tx.epoch }), idle)

	const stopping: State = { ...idle, tx: { status: 'stopping', epoch: 3, flow: 'eth', cause: 'wallet', stoppedEpoch: 2, awaiting: 'transaction', sentSteps: ['other'] } }
	assert.equal(actions.txSignatureUnanswered(stopping, { epoch: 3 }), stopping)

	// The report carries the epoch its flow was started with, so one that arrives after the store moved past that flow is dropped like any other settlement instead of holding the slot a second time.
	assert.equal(actions.txSignatureUnanswered(stopping, { epoch: 2 }), stopping)

	// A wallet transition while the prompt is open supersedes the flow, because the account the prompt belongs to is no longer the connected one.
	// The stopped state records that the flow was waiting on a signature rather than on a transaction it had sent, which is the difference the panel's copy depends on.
	const unanswered: State = { ...ethLoadedState(), tx: { status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: [], stepsWhenPromptUnanswered: 0 } }
	const moved = nextState(actions.accountsChanged(unanswered, [OTHER_WALLET]))
	assert.deepEqual(moved.tx, { status: 'stopping', epoch: 3, flow: 'eth', cause: 'wallet', stoppedEpoch: 2, awaiting: 'signature', sentSteps: [] })
})

test('a later prompt timeout updates the count the panel compares against', () => {
	const held: State = { ...ethLoadedState(), tx: { status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: ['approval'], stepsWhenPromptUnanswered: 0 } }

	const reTimed = actions.txSignatureUnanswered(held, { epoch: 2 })
	assert.deepEqual(reTimed.tx, { status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: ['approval'], stepsWhenPromptUnanswered: 1 })

	assert.equal(actions.txSignatureUnanswered(reTimed, { epoch: 2 }), reTimed)
})

// A replacement is not a receipt that never arrived: the step did not land, and the panel says that instead of borrowing the five-minute wait the unconfirmed copy describes.
test('a replaced transaction keeps a status of its own and the name is read again', () => {
	const pending: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const next = nextState(actions.renewalSettled(pending, { epoch: 2, flow: 'eth', outcome: { status: 'replaced', hashes: ['0xaa'] }, unreportedStep: null }))
	assert.deepEqual(next.tx, { status: 'replaced', epoch: 2, flow: 'eth', hashes: ['0xaa'], sentSteps: [] })
	assert.deepEqual(next.renewal.read, { status: 'loading' })
})

test('the epoch probe reports the store it observed, so a superseded flow is stale', () => {
	const probe = createTxEpochProbe()
	const pending: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	probe.observe(pending)
	assert.equal(probe.isCurrent(2), true)

	const superseded = nextState(actions.accountsChanged(pending, [OTHER_WALLET]))
	probe.observe(superseded)
	assert.equal(probe.isCurrent(2), false)
	assert.equal(probe.isCurrent(superseded.tx.epoch), true)
})

test('a renewal started after a supersede runs on a higher epoch than the flow it replaced', () => {
	const state: State = { ...ethLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const stopping = nextState(actions.accountsChanged(state, [OTHER_WALLET]))
	const settled = nextState(actions.renewalSettled(stopping, { epoch: 2, flow: 'eth', outcome: { status: 'stale', hashes: [] }, unreportedStep: null }))
	assert.equal(settled.tx.status, 'superseded')
	const restarted: State = {
		...settled,
		wallet: { status: 'connected', epoch: settled.wallet.epoch, account: WALLET, chainId: CHAIN_ID },
		renewal: ethLoadedState().renewal,
	}
	const result = actions.renewalRenewSubmitted(restarted)
	assert.deepEqual(startedState(result).tx, { status: 'pending', epoch: settled.tx.epoch + 1, flow: 'eth', sentSteps: [] })
})

test('a wallet change clears the renewal draft error it was shown for the account that left', () => {
	const refused = nextState(actions.renewalRenewSubmitted(ethLoadedState({ balanceUnits: QUOTE_UNITS - 1n })))
	assert.equal(refused.renewal.draftError?.kind, 'input')

	const next = nextState(actions.accountsChanged(refused, [OTHER_WALLET]))
	assert.equal(next.renewal.draftError, null)
	assert.deepEqual(next.renewal.read, { status: 'idle' })

	// The same rule for a refusal the `.gwei` decision made: the sentence names this account's balance, so it goes with the account.
	const period = nextState(actions.renewalYearsChanged(gweiLoadedState(), inputEvent('11')))
	assert.equal(period.renewal.draftError?.kind, 'input')
	assert.equal(nextState(actions.accountsChanged(period, [OTHER_WALLET])).renewal.draftError, null)
})

test('a renewal slice with nothing to clear is the same slice, so a repeated event does not bump its epoch', () => {
	const idle: State = { ...connectedState(), renewal: { ...connectedState().renewal, epoch: 3 } }
	assert.equal(clearedRenewalRead(idle.renewal, idle.tx), idle.renewal)
})

// The press record captions the slice it was made for, so the account that left takes it: a settled approval re-read under another account must not be captioned by the press that account made.
test('a wallet change drops the press record of a settled renewal', () => {
	const settled: State = {
		...ethLoadedState(),
		renewal: { ...ethLoadedState().renewal, lastChange: 'approve' },
		tx: { status: 'confirmed', epoch: 3, flow: 'eth', hashes: [APPROVAL_HASH], sentSteps: ['approval'] },
	}
	const next = nextState(actions.accountsChanged(settled, [OTHER_WALLET]))
	assert.equal(next.renewal.lastChange, null)
	assert.deepEqual(next.renewal.read, { status: 'idle' })
})

// A flow the move superseded still holds the send slot, and the panel that owns it is the only place its report can stand, so the press that names it stays until it settles.
test('a wallet change keeps the press record while a renewal flow still holds the slot', () => {
	const pending: State = {
		...ethLoadedState(),
		renewal: { ...ethLoadedState().renewal, lastChange: 'approve' },
		tx: { status: 'pending', epoch: 3, flow: 'eth', sentSteps: [] },
	}
	const next = nextState(actions.accountsChanged(pending, [OTHER_WALLET]))
	assert.equal(next.tx.status, 'stopping')
	assert.equal(next.renewal.lastChange, 'approve')
	assert.ok(renderedText(viewRenewal(next, actions)).includes('Your wallet changed account while this transaction was in progress'))
})

// A form event as the store reads one: a real `Event` whose target carries the fields the handlers narrow structurally.
// An undispatched `Event` has no target at all, so the own property is what gives the fake the shape they read.
function inputEvent(value: string): Event {
	const event = new Event('input')
	Object.defineProperty(event, 'target', { value: { value } })
	return event
}

// A chain that answers no read at all, which is the one failure the renewal runner reports before it has figures to show.
function failingClient(): ChainClient {
	return {
		readLatestBlock: async () => ({ blockNumber: BLOCK_NUMBER, timestampSeconds: NOW }),
		readCall: async () => {
			throw new RpcTransportError('the node did not answer this read')
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
}

// The name's own state refuses both steps, so each step is its own case: a failure names the step that broke rather than only the message.
for (const step of PRIMARY_STEPS) {
	test(`a .gwei name that is not active is refused at the ${step} step with the renewal that still works`, () => {
		const state = { status: 'in-grace', graceEndsAt: NOW + 1_000n } as const
		const grace = primaryLoadedState({ target: gweiTarget({ state }) })
		assert.equal(refusalOf(primaryStepDecision(grace, step, WALLET)), inactiveGweiPrimaryText('alice.gwei', state))
	})
}

test('a .gwei name that is not registered is refused with the registration this app does not offer', () => {
	const gone = primaryLoadedState({ target: gweiTarget({ state: { status: 'not-registered' } }) })
	const sentence = refusalOf(primaryStepDecision(gone, 'address', WALLET))
	assert.equal(sentence, inactiveGweiPrimaryText('alice.gwei', { status: 'not-registered' }))
	assert.doesNotMatch(sentence, /Renew it in the Renew tab/)
})

test('a name the account already shows is a satisfied reverse step instead of a transaction that changes nothing', () => {
	const state = primaryLoadedState({ gwei: { status: 'set', name: 'alice.gwei', system: 'gwei' }, target: gweiTarget() })
	assert.equal(primaryStepDecision(state, 'reverse', WALLET).status, 'done')
	assert.equal(primaryStepDecision(state, 'address', WALLET).status, 'done')
})

test('a name the account does not show yet is a ready reverse step carrying that name', () => {
	const decision = primaryStepDecision(primaryLoadedState({ target: gweiTarget() }), 'reverse', WALLET)
	assert.equal(decision.status, 'ready')
	assert.deepEqual(decision.status === 'ready' ? decision.target : null, gweiTarget())
})

// The first step's control is decided from the record itself, so its three answers are three states of one control: an unset record and one pointing elsewhere are both steps to take, and only the address the account already has is a satisfied step.
test('the address step is offered while the name points elsewhere or at no address, and is done once it points at the account', () => {
	assert.equal(primaryStepDecision(primaryLoadedState({ target: ethTarget({ forward: null }) }), 'address', WALLET).status, 'ready')
	const elsewhere = primaryStepDecision(primaryLoadedState({ target: ethTarget({ forward: OWNER }) }), 'address', WALLET)
	assert.equal(elsewhere.status, 'ready')
	assert.equal(elsewhere.status === 'ready' ? elsewhere.target.forward : null, OWNER)
	assert.equal(primaryStepDecision(primaryLoadedState({ target: ethTarget() }), 'address', WALLET).status, 'done')
})

// A settled reverse record and the name's own record are different facts, so the first step is still a step to take while the name points at another account, whatever name the account shows.
test('the address step is a step to take while the name points at another account, whatever the account shows', () => {
	const state = primaryLoadedState({ eth: { status: 'set', name: 'alice.eth', system: 'eth' }, target: ethTarget({ forward: OWNER }) })
	assert.equal(primaryStepDecision(state, 'address', WALLET).status, 'ready')
})

// The reverse record is gated on the chain's own answer, not on a step the page remembered: a forward record pointing elsewhere and no forward record at all are the same wait.
// The ordering fact has one mapping to a refusal, and it is the write path's own `freshStepRefusal`; the panel renders the fact beside the disabled control, so a click on a step that is not ready starts nothing and writes no second copy of the sentence into the panel's error channel.
test('the reverse step waits for the forward record, and a click on it starts nothing', () => {
	for (const forward of [null, OWNER]) {
		const state = primaryLoadedState({ target: ethTarget({ forward }) })
		assert.equal(primaryStepDecision(state, 'reverse', WALLET).status, 'forward-needed')
		const click = nextState(actions.primarySubmitted(state))
		assert.equal(click.tx.status, 'idle')
		assert.equal(click.primary.error, null)
		const fresh = freshStepRefusal(ethTarget({ forward }), 'reverse', WALLET)
		assert.equal(fresh?.kind === 'input' ? fresh.message : null, PRIMARY_FORWARD_NEEDED)
	}
})

// The page's send slot belongs to one flow, and the panel's error channel is not written for a click that could not send: the slot is asked before the step is judged, so a refusal about the name waits until this tab can act on it.
test('a primary click while another flow holds the send slot writes no refusal', () => {
	const state = primaryLoadedState({ target: gweiTarget({ state: { status: 'not-registered' } }) })
	const busy: State = { ...state, tx: { status: 'pending', epoch: state.tx.epoch + 5, flow: 'records', sentSteps: [] } }

	for (const click of [actions.primarySubmitted(busy), actions.primaryAddressSubmitted(busy)]) {
		const next = nextState(click)
		assert.equal(next.primary.error, null)
		assert.deepEqual(next.tx, busy.tx)
	}
})

// A flow the store has already superseded is released when its write stops before sending anything, and the write it started is over: the busy label goes with the slot rather than surviving on the strength of every reader's guard.
test('an aborted write from a superseded flow frees the slot and clears the running write', () => {
	const base = primaryLoadedState({ target: ethTarget({ forward: null }) })
	const stopping: State = {
		...base,
		tx: { status: 'stopping', epoch: 9, flow: 'primary', cause: 'wallet', stoppedEpoch: 4, awaiting: 'unknown', sentSteps: [] },
		primary: { ...base.primary, running: 'address' },
	}

	const aborted = nextState(actions.primaryWriteAborted(stopping, { epoch: 4, error: { kind: 'transport', message: 'the wallet went away' } }))

	assert.equal(aborted.tx.status, 'superseded')
	assert.equal(aborted.primary.running, null, 'the write the released slot was holding is no longer running')
	assert.equal(aborted.primary.error, null, 'a stopped flow reports in its own panel only where it was stopped for a reason of its own')
})

// A write the Records tab would refuse is refused here too, in this panel's own sentence: the record editor states that your account cannot change the records and names the account that holds the name, while this one names the record the step writes and says the name's resolver does not authorise the account, and neither names a remedy the page does not offer.
test('a resolver that refuses this account refuses the address step with the fact it turns on', () => {
	const state = primaryLoadedState({ target: ethTarget({ permission: REFUSED, forward: null }) })
	const refusal = refusalOf(primaryStepDecision(state, 'address', WALLET))
	assert.equal(refusal, `Your account cannot set the ${ETH_ADDRESS_RECORD_PHRASE} for alice.eth, because the name's resolver does not authorise your account.`)
	assert.equal(primaryStepDecision(state, 'reverse', WALLET).status, 'forward-needed')
})

// The write permission is a fact about a step that would send, so it cannot turn a step the chain already satisfies into a refusal: a name that resolves forward to this account has nothing to send from the address step, and the reverse record beside it is the one transaction left.
test('a name that already resolves forward to the account keeps the address step satisfied when the resolver refuses the write', () => {
	const state = primaryLoadedState({ target: ethTarget({ permission: REFUSED }) })
	assert.equal(primaryStepDecision(state, 'address', WALLET).status, 'done')
	assert.equal(primaryStepDecision(state, 'reverse', WALLET).status, 'ready')
})

// A `.gwei` name another account holds is the same two answers from the other system's refusal: the coin-60 record still points at this account, so the first step is written and the reverse record is the one left.
test('a .gwei name another account holds keeps the address step satisfied when its record points at the account', () => {
	const state = primaryLoadedState({ target: gweiTarget({ permission: HELD_ELSEWHERE }) })
	assert.equal(primaryStepDecision(state, 'address', WALLET).status, 'done')
	assert.equal(primaryStepDecision(state, 'reverse', WALLET).status, 'ready')
})

// A `.gwei` name another account holds is refused with the holder the read answered, carried as the account itself so the panel can print it whole: the store cannot format an address, and a sentence it wrote would print the holder a second way.
test('a .gwei name another account holds is refused with the holder the read answered', () => {
	const state = primaryLoadedState({ target: gweiTarget({ forward: null, permission: HELD_ELSEWHERE }) })
	const decision = primaryStepDecision(state, 'address', WALLET)
	assert.deepEqual(decision.status === 'refused' ? decision.error : null, { kind: 'not-owner', name: 'alice.gwei', holder: OWNER })
})

// A zero-address `ownerOf` answer leaves no account to name, so the refusal carries the gap and the view states it in the same sentence rather than the store wording a second one.
test('a .gwei name another account holds with no recorded holder carries the gap', () => {
	const state = primaryLoadedState({ target: gweiTarget({ forward: null, permission: { ...HELD_ELSEWHERE, owner: null } }) })
	const decision = primaryStepDecision(state, 'address', WALLET)
	assert.deepEqual(decision.status === 'refused' ? decision.error : null, { kind: 'not-owner', name: 'alice.gwei', holder: null })
})

// A name with no resolver is refused with the fact and no remedy, and the sentence says so in its last clause, because this app does not set a resolver: it stops where the app does.
test('a name with no resolver is refused with the fact it has nowhere to keep the record', () => {
	const state = primaryLoadedState({ target: ethTarget({ permission: { permission: 'no-resolver' }, forward: null }) })
	assert.equal(refusalOf(primaryStepDecision(state, 'address', WALLET)), `alice.eth has no resolver, so it has nowhere to keep its ${ETH_ADDRESS_RECORD_PHRASE}. ${RESOLVER_SETTING_NOT_OFFERED}`)
})

// A read that has not answered, one still running and one that failed are three different facts, so the refusal says which one stands in the way; the clear's own clause is the entry's business and none of the three adds it.
test('a refusal about the read names the state the read is in', () => {
	const refusing = (read: State['primary']['read']): string | null => {
		const state: State = { ...connectedState(), primary: { ...connectedState().primary, read } }
		const decision = primaryStepDecision(state, 'address', WALLET)
		return decision.status === 'refused' && decision.error.kind === 'input' ? decision.error.message : null
	}

	assert.equal(refusing({ status: 'idle' }), primaryEntryNotReadText(false))
	assert.equal(refusing({ status: 'loading' }), PRIMARY_READ_IN_PROGRESS)
	assert.equal(refusing({ status: 'failed', error: { kind: 'transport', message: 'the wallet went away' } }), primaryReadFailedText(false))
	for (const message of [refusing({ status: 'idle' }), refusing({ status: 'loading' }), refusing({ status: 'failed', error: { kind: 'transport', message: 'the wallet went away' } })]) {
		assert.doesNotMatch(message ?? '', /clear the \.gwei primary name/)
	}
})

// The click re-reads the name and plans from that answer, so the store the first step writes through is the resolver the fresh read names: a resolver replaced since the panel read is the one written through, never the snapshot on screen.
test('the first step writes through the resolver the fresh read answered', () => {
	const panelTarget = ethTarget()
	const freshTarget = ethTarget({ permission: { permission: 'writable', store: ethRecordStore(namehash('alice.eth'), OWNER) } })

	assert.deepEqual(addressStepStore(freshTarget), { ok: true, value: ethRecordStore(namehash('alice.eth'), OWNER) })
	assert.notDeepEqual(addressStepStore(panelTarget), addressStepStore(freshTarget))
})

// A forward record that moved to another account since the round is the reverse step's own precondition failing at the click, so it is refused with the order of the two transactions instead of signing a reverse record nothing would confirm.
test('a forward record that moved since the round refuses the reverse step at the click', () => {
	const panelTarget = ethTarget()
	const freshTarget = ethTarget({ forward: OWNER })

	assert.equal(freshStepRefusal(panelTarget, 'reverse', WALLET), null)
	const refusal = freshStepRefusal(freshTarget, 'reverse', WALLET)
	assert.equal(refusal?.kind === 'input' ? refusal.message : null, PRIMARY_FORWARD_NEEDED)
	const gweiRefusal = freshStepRefusal(gweiTarget({ forward: OWNER }), 'reverse', WALLET)
	assert.equal(gweiRefusal?.kind === 'input' ? gweiRefusal.message : null, PRIMARY_FORWARD_NEEDED)
})

// A record that moved to this account since the round is a transaction that would change nothing, so the click refuses it rather than sending a write with no effect.
test('a record that now points at the account refuses the address step at the click', () => {
	assert.equal(freshStepRefusal(ethTarget({ forward: null }), 'address', WALLET), null)
	const refusal = freshStepRefusal(ethTarget(), 'address', WALLET)
	assert.equal(refusal?.kind === 'input' ? refusal.message : null, doneStepRefusalText(ethTarget(), 'address'))
})

// Each step has its own starter, and the write it starts is the one the step names.
test('the address step starts the primary flow with the address change', () => {
	const state = primaryLoadedState({ target: gweiTarget({ forward: null }) })
	const started = startedState(actions.primaryAddressSubmitted(state))
	assert.deepEqual(started.tx, { status: 'pending', epoch: state.tx.epoch + 1, flow: 'primary', sentSteps: [] })
	assert.equal(started.primary.lastChange, 'address')
	assert.equal(started.primary.running, 'address')
	assert.deepEqual(effectProps(actions.primaryAddressSubmitted(state))['change'], { kind: 'address', target: gweiTarget({ forward: null }) })
})

test('the reverse step starts the flow with the reverse change once the forward record points at the account', () => {
	const state = primaryLoadedState({ target: gweiTarget() })
	const started = startedState(actions.primarySubmitted(state))
	assert.deepEqual(started.tx, { status: 'pending', epoch: state.tx.epoch + 1, flow: 'primary', sentSteps: [] })
	assert.equal(started.primary.lastChange, 'reverse')
	assert.equal(started.primary.running, 'reverse')
})

// The settlement ends the write, so no control may still say it is running, while the sentence the settlement renders keeps naming the write that landed.
test('a settled primary write clears the running control and keeps the last change', () => {
	const state = primaryLoadedState({ target: gweiTarget({ forward: null }) })
	const started = startedState(actions.primaryAddressSubmitted(state))
	const settled = nextState(actions.primaryWriteSettled(started, { epoch: started.tx.epoch, outcome: { status: 'confirmed', hashes: ['0xaa'] } }))

	assert.equal(settled.primary.running, null)
	assert.equal(settled.primary.lastChange, 'address')
})

// The write path asks the migration check again immediately before it signs, so the control has to be disabled on the answer the read carried: a target ENSv2 holds is refused here, and the read that answered the account's two names is left as it is.
test('a .eth target ENSv2 holds is refused with the migration sentence and the panel keeps its names', () => {
	const state = primaryLoadedState({ eth: { status: 'set', name: 'vitalik.eth', system: 'eth' }, target: ethTarget({ isMigrated: true }) })
	assert.equal(refusalOf(primaryStepDecision(state, 'address', WALLET)), 'You cannot renew or change alice.eth: it has moved to ENSv2 and is managed there. This app only reads and writes ENSv1 and .gwei names.')
	const read = state.primary.read
	assert.equal(read.status, 'loaded', 'a migrated target refuses the write rather than the read')
	assert.equal(read.status === 'loaded' ? read.gwei.status : null, 'unset')

	const unchanged = primaryLoadedState({ target: ethTarget() })
	assert.equal(primaryStepDecision(unchanged, 'reverse', WALLET).status, 'ready')
})

// The panel disables its button on this same answer, so a refusal that arrives at the click is reported in the panel rather than dropped, exactly as a refused renewal is.
test('a refused primary decision is reported in the panel, as a refused renewal is', () => {
	const state = primaryLoadedState({ target: gweiTarget({ state: { status: 'not-registered' } }) })
	const next = nextState(actions.primarySubmitted(state))
	assert.equal(next.tx.status, 'idle')
	assert.match(refusalOf(primaryStepDecision(next, 'reverse', WALLET)), /is not registered/)
	assert.deepEqual(next.primary.error?.kind === 'input' ? next.primary.error.field : null, 'name')
})

test('a wallet change drops the primary read the previous account answered', () => {
	const live = primaryLoadedState({ target: gweiTarget() })
	const moved = nextState(actions.accountsChanged(live, [OTHER_WALLET]))
	assert.deepEqual(moved.primary.read, { status: 'idle' })
})

// The set action follows the target the read answered and the entry's own spelling together, so a loaded read that names something else is a refusal rather than a write for the name the entry no longer holds.
// An edit moves no epoch, because the Reverse tab's re-read is its own control: the tab keeps the answer it has and refuses the write the target no longer matches.
test('a target the entry no longer holds is refused instead of being set, and the tab keeps its read', () => {
	const state = primaryLoadedState({ target: gweiTarget() })
	const typed = nextState(actions.nameChanged(state, inputEvent('bob.gwei')))
	assert.equal(typed.primary.epoch, state.primary.epoch)
	assert.equal(typed.primary.read, state.primary.read)
	assert.equal(refusalOf(primaryStepDecision(typed, 'reverse', WALLET)), 'The name in the name box has not been read. Press Read above the tabs.')
	assert.equal(nextState(actions.primarySubmitted(typed)).tx.status, 'idle')
	assert.equal(nextState(actions.primaryAddressSubmitted(typed)).tx.status, 'idle')
})

// The clear writes the account's own `.gwei` primary name rather than the name in the entry, so a draft the tab has not read refuses the set alone: the refusal says which control it is about, and the clear still sends.
test('a draft the tab has not read refuses the set and leaves the clear sending', () => {
	const state = primaryLoadedState({ gwei: { status: 'set', name: 'alice.gwei', system: 'gwei' }, target: gweiTarget() })
	const typed = nextState(actions.nameChanged(state, inputEvent('bob.gwei')))
	assert.equal(refusalOf(primaryStepDecision(typed, 'reverse', WALLET)), 'The name in the name box has not been read. Press Read above the tabs. You can still clear the .gwei primary name, because that clears the name your account shows now.')
	assert.equal(nextState(actions.primarySubmitted(typed)).tx.status, 'idle')
	assert.deepEqual(startedState(actions.primaryClearSubmitted(typed)).tx, { status: 'pending', epoch: typed.tx.epoch + 1, flow: 'primary', sentSteps: [] })
})

// One name entry above three tabs, and the store holds both: the entry's draft and its one refusal, and the tab that is selected.
test('the store starts on the Renew tab with an empty name entry', () => {
	const state = createInitialState({ injected: { status: 'absent' } })
	assert.equal(state.activeTab, 'renew')
	assert.deepEqual(state.nameEntry, { draft: '', error: null, filled: null, submitted: null })
})

// One submit is what fills all three tabs, so the three epochs move together and every round it began is carried in its one dispatchable.
test('one submit reads the name for all three tabs and leaves the draft as typed', () => {
	const state: State = { ...connectedState(), nameEntry: { draft: 'Vitalik.ETH', error: null, filled: null, submitted: null } }
	const result = actions.nameSubmitted(state)
	const next = startedState(result)
	assert.equal(next.renewal.subject?.name, 'vitalik.eth')
	assert.equal(next.records.name, 'vitalik.eth')
	assert.equal(next.nameEntry.draft, 'Vitalik.ETH')
	assert.equal(next.nameEntry.error, null)
	assert.equal(next.renewal.epoch, state.renewal.epoch + 1)
	assert.equal(next.records.epoch, state.records.epoch + 1)
	assert.equal(next.primary.epoch, state.primary.epoch + 1)
	assert.deepEqual(next.renewal.read, { status: 'loading' })
	assert.deepEqual(next.records.read, { status: 'loading' })
	assert.deepEqual(next.primary.read, { status: 'loading' })
	assert.equal(effectCount(result), 3)
	assert.equal(propsAt(result, 0)['name'], 'vitalik.eth')
	assert.equal(propsAt(result, 0)['tld'], 'eth')
	assert.equal(propsAt(result, 1)['name'], 'vitalik.eth')
	assert.deepEqual(propsAt(result, 2)['target'], { system: 'eth', name: 'vitalik.eth' })
})

// A name the page cannot read is refused beside the box, because no tab's read started and a slice error would claim one did.
test('a name-level error is reported beside the box and moves no tab', () => {
	const state: State = { ...connectedState(), nameEntry: { draft: 'vitalik.com', error: null, filled: null, submitted: null } }
	const next = nextState(actions.nameSubmitted(state))
	assert.deepEqual(next.nameEntry.error, { kind: 'input', field: 'name', message: 'This page reads .gwei and .eth names, so vitalik.com cannot be read here.' })
	assert.equal(next.renewal.epoch, state.renewal.epoch)
	assert.equal(next.records.epoch, state.records.epoch)
	assert.equal(next.primary.epoch, state.primary.epoch)
	assert.equal(next.renewal.draftError, null)
	assert.equal(next.records.draftError, null)
	assert.equal(next.primary.error, null)
	assert.deepEqual(next.renewal.read, { status: 'idle' })
	assert.deepEqual(next.records.read, { status: 'idle' })
	assert.deepEqual(next.primary.read, { status: 'idle' })

	const empty: State = { ...connectedState(), nameEntry: { draft: '  ', error: null, filled: null, submitted: null } }
	const refused = nextState(actions.nameSubmitted(empty))
	assert.deepEqual(refused.nameEntry.error, { kind: 'input', field: 'name', message: 'Type the .gwei or .eth name you want to read.' })
	assert.equal(refused.renewal.epoch, empty.renewal.epoch)
})

// A subname belongs to the Renew tab alone: renewal works on second-level names, while records and a primary name are read for the subname itself.
test('a subname is refused in the Renew tab while the other two tabs read it', () => {
	const state: State = { ...connectedState(), nameEntry: { draft: 'sub.vitalik.eth', error: null, filled: null, submitted: null } }
	const result = actions.nameSubmitted(state)
	const next = startedState(result)
	assert.equal(next.nameEntry.error, null)
	assert.deepEqual(next.renewal.draftError, { kind: 'input', field: 'name', message: 'sub.vitalik.eth is a subname, and renewal works on a second-level name such as alice.gwei or alice.eth.' })
	assert.equal(next.renewal.epoch, state.renewal.epoch)
	assert.deepEqual(next.renewal.read, { status: 'idle' })
	assert.equal(next.records.name, 'sub.vitalik.eth')
	assert.equal(next.records.epoch, state.records.epoch + 1)
	assert.equal(next.primary.epoch, state.primary.epoch + 1)
	assert.equal(effectCount(result), 2, 'the records and primary reads start and the renewal read does not')
})

// The Renew tab holds the name its own read answered for, and a subname is refused instead of being written into the slice: the figures on screen stay that name's, and the entry that no longer holds it refuses the renewal rather than offering one for a name the reader has replaced.
test('a subname submitted after a successful read offers no renewal of the name already read', () => {
	const loaded = ethLoadedState()
	const submitted: State = { ...loaded, nameEntry: { draft: 'sub.vitalik.eth', error: null, filled: null, submitted: null } }
	const next = startedState(actions.nameSubmitted(submitted))

	assert.equal(next.renewal.subject?.name, 'vitalik.eth')
	assert.deepEqual(next.renewal.draftError, { kind: 'input', field: 'name', message: 'sub.vitalik.eth is a subname, and renewal works on a second-level name such as alice.gwei or alice.eth.' })
	assert.equal(next.renewal.read, loaded.renewal.read, 'the read that answered for the previous name is left alone rather than re-read or dropped')

	const decision = renewalDecision(next)
	assert.equal(decision?.status, 'refused')
	assert.deepEqual(decision?.status === 'refused' ? decision.error : null, { kind: 'input', field: 'name', message: 'The name in the name box has not been read, so there is no renewal for it. Press Read above the tabs.' })
	assert.equal(nextState(actions.renewalRenewSubmitted(next)).tx.status, 'idle')
})

// A tab-level refusal is a submit's answer about the name the box held then, so typing drops it: left standing it would refuse a name no control holds any more, which is what a subname submit leaves behind once the box has moved on.
test('typing a name clears the Renew tab refusal the last submit left', () => {
	const submitted = nextState(actions.nameSubmitted({ ...connectedState(), nameEntry: { draft: 'sub.vitalik.eth', error: null, filled: null, submitted: null } }))
	assert.notEqual(submitted.renewal.draftError, null)

	const typed = nextState(actions.nameChanged(submitted, inputEvent('vitalik.eth')))
	assert.equal(typed.renewal.draftError, null)
	assert.equal(typed.nameEntry.draft, 'vitalik.eth')

	// A later submit the entry itself refuses writes no slice of its own, so the refusal is gone only because typing dropped it.
	const refusalLeft = nextState(actions.nameChanged(submitted, inputEvent('vitalik.com')))
	const refusedSubmit = nextState(actions.nameSubmitted(refusalLeft))
	assert.notEqual(refusedSubmit.nameEntry.error, null)
	assert.equal(refusedSubmit.renewal.draftError, null)

	// A refusal about another field survives, because the field holding its draft still holds it.
	const period = nextState(actions.renewalYearsChanged(ethLoadedState(), inputEvent('11')))
	assert.notEqual(period.renewal.draftError, null)
	assert.notEqual(nextState(actions.nameChanged(period, inputEvent('alice.eth'))).renewal.draftError, null)
})

test('a submit while a send holds the send slot changes nothing', () => {
	const sending = startedState(actions.renewalRenewSubmitted(ethLoadedState()))
	const withDraft: State = { ...sending, nameEntry: { draft: 'alice.gwei', error: null, filled: null, submitted: null } }
	assert.equal(actions.nameSubmitted(withDraft), withDraft)
})

// Every tab derives the target it displays from this draft, so an edit under a held slot would desynchronise the display from the flow that holds it: the box is frozen exactly as the submit is, and the figures and the silence the reader sees are the ones the in-flight plan was made for.
test('an edit while a send holds the send slot changes nothing', () => {
	const loaded = ethLoadedState()
	const sending = startedState(actions.renewalRenewSubmitted({ ...loaded, nameEntry: { draft: loaded.renewal.subject?.name ?? '', error: null, filled: null, submitted: null } }))
	assert.equal(sending.tx.status, 'pending')
	assert.equal(actions.nameChanged(sending, inputEvent('bob.eth')), sending)
	assert.equal(sending.nameEntry.draft, 'vitalik.eth')
	assert.equal(renewalDecision(sending)?.status, 'ready', 'the price the held flow was priced from stays on screen')

	// A save queue holds the same slot, so the refusal the rows would render for another draft is not reachable while the queue runs.
	const queue: State = { ...sending, tx: { status: 'pending', epoch: sending.tx.epoch, flow: 'records', sentSteps: [] }, records: { ...sending.records, name: 'vitalik.eth' } }
	assert.equal(actions.nameChanged(queue, inputEvent('bob.eth')), queue)
	assert.equal(recordsDraftBlocksSave(queue), null)
})

test('an edit moves the draft, drops the refusal and bumps no epoch', () => {
	const state = ethLoadedState()
	const refused = nextState(actions.nameSubmitted({ ...state, nameEntry: { draft: 'vitalik.com', error: null, filled: null, submitted: null } }))
	assert.equal(refused.nameEntry.error?.kind, 'input')

	const typed = nextState(actions.nameChanged(refused, inputEvent('alice.gwei')))
	assert.equal(typed.nameEntry.draft, 'alice.gwei')
	assert.equal(typed.nameEntry.error, null)
	assert.equal(typed.renewal.epoch, state.renewal.epoch)
	assert.equal(typed.records.epoch, state.records.epoch)
	assert.equal(typed.primary.epoch, state.primary.epoch)
	assert.deepEqual(typed.renewal.read, state.renewal.read)
})

// The three reads are independent rounds, so a second submit moves all three epochs: an answer to the round before names a spelling the entry has already replaced.
test('a second submit moves all three epochs so the first round answers are dropped', () => {
	const first = startedState(actions.nameSubmitted({ ...connectedState(), nameEntry: { draft: 'vitalik.eth', error: null, filled: null, submitted: null } }))
	const second = startedState(actions.nameSubmitted({ ...first, nameEntry: { draft: 'alice.eth', error: null, filled: null, submitted: null } }))
	assert.equal(second.renewal.epoch, first.renewal.epoch + 1)
	assert.equal(second.records.epoch, first.records.epoch + 1)
	assert.equal(second.primary.epoch, first.primary.epoch + 1)

	const lateRenewal = actions.renewalReadLoaded(second, {
		epoch: first.renewal.epoch,
		blockNumber: BLOCK_NUMBER,
		answer: { kind: 'eth', info: ethInfo(), usdc: { balanceUnits: 1n, allowanceUnits: 0n } },
	})
	assert.equal(lateRenewal, second)
	assert.equal(actions.recordsReadFailed(second, { epoch: first.records.epoch, error: { kind: 'rejected' } }), second)
	assert.equal(actions.primaryReadFailed(second, { epoch: first.primary.epoch, error: { kind: 'rejected' } }), second)
})

test('a submit with no wallet connected stores the name and starts no read', () => {
	const state = createInitialState({ injected: { status: 'absent' } })
	const submitted: State = { ...state, nameEntry: { draft: 'alice.gwei', error: null, filled: null, submitted: null } }
	const result = actions.nameSubmitted(submitted)
	assert.ok(!Array.isArray(result), 'no read starts without a wallet')
	const next = nextState(result)
	assert.equal(next.renewal.subject?.name, 'alice.gwei')
	assert.equal(next.records.name, 'alice.gwei')
	assert.equal(next.renewal.epoch, submitted.renewal.epoch)
	assert.equal(next.records.epoch, submitted.records.epoch)
	assert.equal(next.primary.epoch, submitted.primary.epoch)
	assert.deepEqual(next.renewal.read, { status: 'idle' })
	assert.deepEqual(next.records.read, { status: 'idle' })
})

// Switching tabs is a pointer and nothing else, including beside a flow in flight: every slice and the entry are the objects they were, and the send slot is untouched.
test('selecting a tab moves the tab and nothing else', () => {
	const live = startedState(actions.renewalRenewSubmitted(ethLoadedState()))
	assert.equal(live.tx.status, 'pending')
	const next = nextState(actions.tabSelected(live, { tab: 'records' }))
	assert.equal(next.activeTab, 'records')
	assert.equal(next.tx, live.tx)
	assert.equal(next.renewal, live.renewal)
	assert.equal(next.records, live.records)
	assert.equal(next.primary, live.primary)
	assert.equal(next.nameEntry, live.nameEntry)
	assert.equal(actions.tabSelected(next, { tab: 'records' }), next)
})

test('a wallet move clears the shared entry with the reads it drops', () => {
	const typed: State = { ...ethLoadedState(), nameEntry: { draft: 'alice.gwei', error: null, filled: null, submitted: null } }
	const moved = nextState(actions.accountsChanged(typed, [OTHER_WALLET]))
	assert.deepEqual(moved.nameEntry, { draft: '', error: null, filled: null, submitted: null })
	assert.deepEqual(moved.renewal.read, { status: 'idle' })
})

// The account's own name is the only read on the page that answers for no name in hand, so a case drives it with a client of its own: every call it was asked for is recorded, which is how the round's cost is counted.
const GWEI_NAME = 'ens.gwei'
const GWEI_TOKEN = BigInt(namehash(GWEI_NAME))

function callKey(to: Address, data: Hex): string {
	return `${to}|${data}`
}

function wordOf(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function addressAnswer(address: Address): Hex {
	return `0x${address.slice(2).padStart(64, '0')}`
}

function textAnswer(value: string): Hex {
	const bytes = new TextEncoder().encode(value)
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
	return `0x${wordOf(0x20n)}${wordOf(BigInt(bytes.length))}${hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')}`
}

// A client that answers the reverse reads the two systems make and records what it was asked, so a case can count the calls and prove they were answered at one block.
function connectedNameClient(answers: Readonly<Record<string, Hex>>): { readonly client: ChainClient; readonly blockReads: () => number; readonly calls: readonly ReadCallRequest[] } {
	const calls: ReadCallRequest[] = []
	let blockReads = 0
	const client: ChainClient = {
		readLatestBlock: async () => {
			blockReads += 1
			return { blockNumber: BLOCK_NUMBER, timestampSeconds: NOW }
		},
		readCall: async (request) => {
			calls.push(request)
			const answer = answers[callKey(request.to, request.data)]
			if (answer === undefined) throw new Error(`the test did not script a read of ${request.to} with ${request.data}`)
			return answer
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	return { client, blockReads: () => blockReads, calls }
}

function actionsFor(client: ChainClient) {
	return createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => client,
		createPorts: () => {
			throw new Error('reading a name never reaches the transaction executor')
		},
	})
}

// The account the move lands on is the one whose reverse records are read, so the fixtures below are keyed on the account that connected.
const MOVED = OTHER_WALLET
const REVERSE_NODE = reverseNodeFor(MOVED)
const ETH_SET_NAME = 'alice.eth'
const ZERO_RESOLVER: Address = '0x0000000000000000000000000000000000000000'

// The `.eth` side of an account with no reverse name: the registry reports no resolver for the reverse node, which is one call.
const NO_ETH_ANSWER = { [callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(REVERSE_NODE)))]: addressAnswer(ZERO_RESOLVER) } as const

// Both systems' answers are read in one round, and the name the precedence chose travels back in a single report.
test('the connected name is read from both systems in one round', async () => {
	const scripted = connectedNameClient({
		// `NameNFT.reverseResolve` answers the name the account set, and the forward cross-check has to see the same full name and this account as its holder.
		[callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.reverseResolve, MOVED))]: textAnswer(GWEI_NAME),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.getFullName, GWEI_TOKEN))]: textAnswer(GWEI_NAME),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN))]: addressAnswer(MOVED),
		...NO_ETH_ANSWER,
	})
	const readActions = actionsFor(scripted.client)

	const started = readActions.accountsChanged(connectedState(4), [OTHER_WALLET])
	const reports = await runEffect(started)

	assert.equal(scripted.blockReads(), 1, 'both systems were answered at the one block the round read')
	assert.equal(scripted.calls.length, 4, 'the .gwei reverse record and its cross-check, then the .eth reverse node')
	assert.equal(reports.length, 1, 'the lookup reports one answer')
	const report = reports[0]
	assert.ok(report !== undefined)
	assert.equal(report.action, readActions.connectedNameReadLoaded)
	assert.deepEqual(report.payload, { epoch: 1, origin: 'connect', name: GWEI_NAME })
})

// A client that answers one batch at a time: the test hands out every answer that has been asked for, then lets the read issue whatever those answers unblock, so the batches a lookup takes are its depth in round trips rather than its number of calls.
type BatchCall = {
	readonly request: ReadCallRequest
	readonly batch: number
}

type BatchingClient = {
	readonly client: ChainClient
	readonly calls: readonly BatchCall[]
	readonly batches: () => number
	readonly blockReads: () => number
	readonly settleBatch: () => Promise<boolean>
}

// More than any lookup of this round can need, so a read that stops issuing calls ends the walk rather than the bound.
const LOOKUP_BATCH_LIMIT = 8

function batchingClient(answers: Readonly<Record<string, Hex>>): BatchingClient {
	const calls: BatchCall[] = []
	let waiting: (() => void)[] = []
	let batches = 0
	let blockReads = 0
	const client: ChainClient = {
		// A chain that advances a block on every reading, so a call pinned to anything but the round's block is visible in the log.
		readLatestBlock: async () => {
			blockReads += 1
			return { blockNumber: BLOCK_NUMBER + BigInt(blockReads), timestampSeconds: NOW + BigInt(blockReads) }
		},
		readCall: (request) => new Promise<Hex>((resolve, reject) => {
			calls.push({ request, batch: batches + 1 })
			waiting.push(() => {
				const answer = answers[callKey(request.to, request.data)]
				if (answer === undefined) reject(new Error(`the test did not script a read of ${request.to} with ${request.data}`))
				else resolve(answer)
			})
		}),
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	// The settle waits a turn of the event loop first, so every call the last batch unblocked is issued before the next batch is handed out; `false` answers a read that has nothing outstanding.
	const settleBatch = async (): Promise<boolean> => {
		await new Promise<void>((resolve) => setTimeout(resolve, 0))
		const batch = waiting
		waiting = []
		if (batch.length === 0) return false
		batches += 1
		for (const deliver of batch) deliver()
		return true
	}
	return { client, calls, batches: () => batches, blockReads: () => blockReads, settleBatch }
}

// Drives one effect to its reports a batch of chain answers at a time, which is what makes the number of batches the round's measured depth.
async function settleLookup(result: Dispatchable<State>, chain: BatchingClient): Promise<readonly { readonly action: unknown; readonly payload: unknown }[]> {
	const [runner] = effectOf(result)
	assert.ok(runner instanceof Function, 'the effect carries a runner')
	const reports: { readonly action: unknown; readonly payload: unknown }[] = []
	const dispatch = (action: unknown, payload: unknown): void => {
		reports.push({ action, payload })
	}
	const done = runner(dispatch, effectOf(result)[1])
	for (let batch = 0; batch < LOOKUP_BATCH_LIMIT; batch += 1) {
		if (!(await chain.settleBatch())) break
	}
	await done
	return reports
}

// The round reads one block and then the two systems beside each other, so its depth is the longer system's chain rather than the sum of the two: the `.gwei` read is its reverse answer and then the token pair, and the `.eth` read's four calls are the ones the round waits for.
// Five round trips are this client's — the block it measured and four batches of calls; the transport's own `eth_chainId` is the sixth, and the fake client here stands in for the client that check lives in.
test('the lookup reads the two systems beside each other, and the round is as deep as its longer read', async () => {
	const aliceNode = namehash(ETH_SET_NAME)
	const chain = batchingClient({
		// The `.gwei` reverse record and the two readings of its token.
		[callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.reverseResolve, MOVED))]: textAnswer(GWEI_NAME),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.getFullName, GWEI_TOKEN))]: textAnswer(GWEI_NAME),
		[callKey(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN))]: addressAnswer(MOVED),
		// The `.eth` reverse node's resolver, the name it holds, and the two readings that confirm that name resolves back to this account.
		[callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(REVERSE_NODE)))]: addressAnswer(RESOLVER),
		[callKey(RESOLVER, encodeCall(reverseResolver.name, hexToBytes(REVERSE_NODE)))]: textAnswer(ETH_SET_NAME),
		[callKey(REGISTRY, encodeCall(registry.resolver, hexToBytes(aliceNode)))]: addressAnswer(RESOLVER),
		[callKey(RESOLVER, encodeCall(resolverRecordRead.addr, hexToBytes(aliceNode)))]: addressAnswer(MOVED),
	})
	const readActions = actionsFor(chain.client)

	const reports = await settleLookup(readActions.accountsChanged(connectedState(4), [OTHER_WALLET]), chain)

	assert.equal(chain.blockReads(), 1, 'the round measures one block, and both systems ask the pinned client for it')
	const roundBlock = chain.calls[0]?.request.blockNumber
	assert.ok(chain.calls.every((call) => call.request.blockNumber === roundBlock), 'every call of both systems carries the block the round measured')
	// The two systems' first calls are in the same batch, so neither read waits for the other's answer.
	assert.deepEqual(new Set(chain.calls.filter((call) => call.batch === 1).map((call) => call.request.to)), new Set([GWEI_NAME_NFT, REGISTRY]))
	assert.equal(chain.calls.length, 7, 'the `.gwei` reverse answer and its token pair, then the four calls the `.eth` read is built from')
	assert.equal(chain.batches(), 4, 'the round is as deep as the `.eth` read, which is the longer of the two')
	assert.equal(reports.length, 1, 'the lookup reports one answer rather than one per system')
	assert.deepEqual(reports[0]?.payload, { epoch: 1, origin: 'connect', name: GWEI_NAME })
})

// An account whose two reverse records are both unset answers no name: one read per system, and an answered answer with no name, which the bar renders as the whole address.
test('an account with neither reverse record answers no name', async () => {
	const scripted = connectedNameClient({
		[callKey(GWEI_NAME_NFT, encodeCall(gweiReverse.reverseResolve, MOVED))]: textAnswer(''),
		...NO_ETH_ANSWER,
	})
	const readActions = actionsFor(scripted.client)

	const started = readActions.accountsChanged(connectedState(4), [OTHER_WALLET])
	const reports = await runEffect(started)

	assert.equal(scripted.calls.length, 2, 'one reverse read per system, and no forward check without a name to check')
	const report = reports[0]
	assert.ok(report !== undefined)
	assert.deepEqual(report.payload, { epoch: 1, origin: 'connect', name: null })
	const resolved = readActions.connectedNameReadLoaded(startedState(started), { epoch: 1, origin: 'connect', name: null })
	assert.ok(!Array.isArray(resolved), 'a name that does not exist starts no read')
	assert.equal(shownConnectedName(nextState(resolved).connectedName), null)
	assert.equal(nextState(resolved).nameEntry.draft, '', 'the box is left empty for the reader to type in')
})

// A connect is the one origin allowed to fill the box, and the submit it runs is the page's own: one name, one validation, all three tabs.
test('a connect answer fills an empty box and starts the three reads', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } } }
	const result = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: GWEI_NAME })
	const next = startedState(result)

	assert.deepEqual(next.nameEntry, { draft: GWEI_NAME, error: null, filled: GWEI_NAME, submitted: GWEI_NAME })
	assert.equal(next.renewal.subject?.name, GWEI_NAME)
	assert.equal(next.records.name, GWEI_NAME)
	assert.deepEqual(next.primary.read, { status: 'loading' })
	assert.equal(effectCount(result), 3, 'the renewal, the records and the reverse read all start')
})

// The refresh origin is the whole reason the bar's own re-read cannot reach the box: the account's name arrives again after a primary-name write, and the reader's draft and the tabs' subject are then the reader's own, so one name from two origins has to part ways here.
test('a refresh answer states the name and leaves the box and the tabs alone', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } } }

	const refreshed = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'refresh', name: GWEI_NAME })
	assert.ok(!Array.isArray(refreshed), 'a refresh answer starts no read')
	const settled = nextState(refreshed)
	assert.deepEqual(settled.nameEntry, { draft: '', error: null, filled: null, submitted: null }, 'the box is left empty for the reader to type in')
	assert.deepEqual(settled.renewal, state.renewal, 'no tab is given a name to read')
	assert.equal(shownConnectedName(settled.connectedName), GWEI_NAME, 'the line states the name the refresh answered')

	const connected = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: GWEI_NAME })
	assert.deepEqual(startedState(connected).nameEntry, { draft: GWEI_NAME, error: null, filled: GWEI_NAME, submitted: GWEI_NAME }, 'the same name from the connect origin fills the empty box and is submitted')
	assert.equal(effectCount(connected), 3, 'and starts the name submission all three tabs read from')
})

test('a connect answer leaves a name the reader typed alone, and starts no read', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } }, nameEntry: { draft: 'alice.eth', error: null, filled: null, submitted: null } }
	const next = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: GWEI_NAME })

	assert.ok(!Array.isArray(next), 'nothing is read for a box this feature did not fill')
	assert.deepEqual(nextState(next).nameEntry, { draft: 'alice.eth', error: null, filled: null, submitted: null })
})

test('a connect answer replaces the name this feature filled, and never the name it finds there', () => {
	const ours: NameEntryState = { draft: GWEI_NAME, error: null, filled: GWEI_NAME, submitted: null }
	const replaced = actions.connectedNameReadLoaded({ ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } }, nameEntry: ours }, { epoch: 0, origin: 'connect', name: ETH_SET_NAME })

	assert.deepEqual(startedState(replaced).nameEntry, { draft: ETH_SET_NAME, error: null, filled: ETH_SET_NAME, submitted: ETH_SET_NAME })
	assert.equal(effectCount(replaced), 3, 'the new name is read the way the box submits it')

	const same: NameEntryState = { draft: GWEI_NAME, error: null, filled: null, submitted: null }
	const untouched = actions.connectedNameReadLoaded({ ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } }, nameEntry: same }, { epoch: 0, origin: 'connect', name: GWEI_NAME })
	assert.deepEqual(startedState(untouched).nameEntry, { ...same, submitted: GWEI_NAME }, 'a box already holding the name is not rewritten, and the submit records the name it read')
})

// A reverse record naming something this page cannot read is a fact about the account, not a name for the box: the line states it, and nothing is written or read, so no refusal the reader did not ask for is announced beside the box.
test('a connect answer naming a third system leaves the box empty and starts no read', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } } }
	const next = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: 'alice.xyz' })

	assert.ok(!Array.isArray(next), 'a name neither system holds starts no read')
	assert.deepEqual(nextState(next).nameEntry, { draft: '', error: null, filled: null, submitted: null })
	assert.equal(shownConnectedName(nextState(next).connectedName), 'alice.xyz', 'the line still states the name the lookup answered')
})

// Renewal is the one tab that refuses a subname, and a submit of one would announce that refusal in the panel, so the connect fill stops at the header for the same reason it stops at a third system.
test('a connect answer naming a subname leaves the box empty and starts no read', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } } }
	const next = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: 'sub.alice.eth' })

	assert.ok(!Array.isArray(next), 'a name the Renew tab cannot read starts no renewal')
	assert.deepEqual(nextState(next).nameEntry, { draft: '', error: null, filled: null, submitted: null })
	assert.equal(shownConnectedName(nextState(next).connectedName), 'sub.alice.eth')
})

// The fill's safety rests on an invariant that crosses two modules: no path but a wallet move clears the record of what this feature filled, so an edit of that fill is the reader's text from then on and is never written over.
test('typing over a filled name keeps the record of the fill, and a submit keeps it too', () => {
	const filled: State = { ...connectedState(), nameEntry: { draft: GWEI_NAME, error: null, filled: GWEI_NAME, submitted: null } }
	const typed = nextState(actions.nameChanged(filled, inputEvent('alice.eth')))

	assert.deepEqual(typed.nameEntry, { draft: 'alice.eth', error: null, filled: GWEI_NAME, submitted: null })
	const submitted = startedState(actions.nameSubmitted(filled))
	assert.equal(submitted.nameEntry.filled, GWEI_NAME, 'a submit keeps the record of the fill it read')
})

// A name from the other system, typed after a fill, is the reader's text like any other: the connect answer states the line and writes nothing, and the record of the fill stays what the box no longer holds.
test('a box holding another system name after a fill is left alone', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } }, nameEntry: { draft: 'alice.eth', error: null, filled: GWEI_NAME, submitted: null } }
	const next = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: GWEI_NAME })

	assert.ok(!Array.isArray(next), 'the box already holds the reader\'s own name')
	assert.deepEqual(nextState(next).nameEntry, { draft: 'alice.eth', error: null, filled: GWEI_NAME, submitted: null })
})

// The fill is a write to the box the page refuses while a send holds the slot, so the answer stops at the header: a name nothing would read must not stand where the flow's own name was typed.
test('a connect answer during a send fills nothing and starts no read', () => {
	const sending = startedState(actions.renewalRenewSubmitted(ethLoadedState()))
	const state: State = { ...sending, connectedName: { epoch: 0, read: { status: 'loading' } } }
	const next = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: GWEI_NAME })

	assert.ok(!Array.isArray(next), 'no read starts while a send holds the slot')
	assert.deepEqual(nextState(next).nameEntry, { draft: '', error: null, filled: null, submitted: null })
	assert.equal(shownConnectedName(nextState(next).connectedName), GWEI_NAME, 'the line still states the name the lookup answered')
})

// A refresh is the header's alone: the box holds the name the reader is working on, and the tabs' subjects are that name.
test('a settled primary write refreshes the line and leaves the box and the tabs alone', () => {
	const loaded = primaryLoadedState({ target: ethTarget() })
	const sending: State = {
		...loaded,
		tx: { status: 'pending', epoch: 2, flow: 'primary', sentSteps: [] },
		connectedName: { epoch: 5, read: { status: 'answered', name: GWEI_NAME } },
		nameEntry: { draft: 'bob.eth', error: null, filled: null, submitted: null },
	}
	const result = actions.primaryWriteSettled(sending, { epoch: 2, outcome: { status: 'confirmed', hashes: ['0xaa'] } })
	const next = startedState(result)

	assert.equal(next.nameEntry, sending.nameEntry, 'the box the reader typed in is untouched')
	assert.deepEqual(next.connectedName, { epoch: 6, read: { status: 'answered', name: GWEI_NAME } }, 'the line keeps its name until the new answer lands')
	assert.deepEqual(next.renewal.read, sending.renewal.read, 'a refresh moves no tab')
	assert.equal(effectCount(result), 2, 'the tab re-read and the line refresh')
	assert.deepEqual(next.primary.read, { status: 'loading' })
	assert.equal(propsAt(result, 1)['origin'], 'refresh')
	assert.equal(propsAt(result, 1)['wallet'], WALLET)
})

test('an account change starts the connected-name lookup on a new epoch', () => {
	const answered: State = { ...connectedState(4), connectedName: { epoch: 3, read: { status: 'answered', name: GWEI_NAME } } }
	const result = actions.accountsChanged(answered, [OTHER_WALLET])
	const next = startedState(result)

	// The slice is cleared (one epoch) and the lookup starts on the next, so an answer for the account that left is stale.
	assert.deepEqual(next.connectedName, { epoch: 5, read: { status: 'loading' } })
	assert.equal(propsAt(result, 0)['origin'], 'connect')
	assert.equal(propsAt(result, 0)['wallet'], OTHER_WALLET)
	assert.equal(propsAt(result, 0)['epoch'], 5)
})

test('a wallet move drops the connected name, and an answer for the account that left is discarded', () => {
	const answered: State = { ...connectedState(4), connectedName: { epoch: 3, read: { status: 'answered', name: GWEI_NAME } } }
	const dropped = nextState(actions.walletDisconnected(answered))

	assert.deepEqual(dropped.connectedName, { epoch: 4, read: { status: 'idle' } })
	assert.equal(actions.connectedNameReadLoaded(dropped, { epoch: 3, origin: 'connect', name: GWEI_NAME }), dropped)
	assert.equal(actions.connectedNameReadFailed(dropped, { epoch: 3, origin: 'connect' }), dropped)
})

test('a wallet that lands on another chain starts no connected-name lookup', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const connecting: State = { ...state, wallet: { status: 'connecting', epoch: 3 } }
	const landed = actions.walletLoaded(connecting, { epoch: 3, accounts: [WALLET], chainId: SEPOLIA })

	assert.ok(!Array.isArray(landed), 'a chain this app does not read starts no read')
	assert.equal(nextState(landed).wallet.status, 'wrong-network')
	assert.deepEqual(nextState(landed).connectedName, { epoch: 0, read: { status: 'idle' } })
})

// A lookup the node refuses is recorded as a failure and nothing else: the bar answers it with the whole address, which is a fact about the account rather than a blank line.
test('a failed lookup is recorded and shows no name', async () => {
	const readActions = actionsFor(failingClient())
	const reports = await runEffect(readActions.accountsChanged(connectedState(4), [OTHER_WALLET]))

	const report = reports[0]
	assert.ok(report !== undefined)
	assert.equal(report.action, readActions.connectedNameReadFailed)

	const loading = startedState(readActions.accountsChanged(connectedState(4), [OTHER_WALLET]))
	const failed = nextState(readActions.connectedNameReadFailed(loading, { epoch: loading.connectedName.epoch, origin: 'connect' }))
	assert.equal(failed.connectedName.read.status, 'failed')
	assert.equal(shownConnectedName(failed.connectedName), null)
	assert.equal(shownConnectedName(loading.connectedName), null, 'a lookup still running shows no name either')
})

// The one fill rule, so the answers the store branches on are the ones written down here: fill, leave alone, and not ours.
test('the box is filled only when it is empty or still holds what this feature filled', () => {
	const empty: NameEntryState = { draft: '', error: null, filled: null, submitted: null }
	assert.deepEqual(filledNameEntry(empty, GWEI_NAME), { draft: GWEI_NAME, error: null, filled: GWEI_NAME, submitted: null })

	const ours: NameEntryState = { draft: GWEI_NAME, error: null, filled: GWEI_NAME, submitted: null }
	assert.deepEqual(filledNameEntry(ours, ETH_SET_NAME), { draft: ETH_SET_NAME, error: null, filled: ETH_SET_NAME, submitted: null })

	const already: NameEntryState = { draft: GWEI_NAME, error: null, filled: null, submitted: null }
	assert.equal(filledNameEntry(already, GWEI_NAME), null, 'a box already holding the name is a value-based no-op, not a write')

	const typed: NameEntryState = { draft: 'alice.eth', error: null, filled: null, submitted: null }
	assert.equal(filledNameEntry(typed, GWEI_NAME), null)
	const typedOverOurs: NameEntryState = { draft: 'alice.eth', error: null, filled: GWEI_NAME, submitted: null }
	assert.equal(filledNameEntry(typedOverOurs, GWEI_NAME), null, "an edit of our own fill is the reader's text now")

	// A guard rather than a state any transition produces: every connect starter clears the box first, so an empty box that still records a fill is unreachable today, and the record of the fill is what keeps it refused if a second starter ever leaves one.
	const cleared: NameEntryState = { draft: '', error: null, filled: GWEI_NAME, submitted: null }
	assert.equal(filledNameEntry(cleared, ETH_SET_NAME), null, 'an empty box that still records a fill is refused, though no transition produces one today')
})

// The tab area's one trigger, so the first paint and the moment a read is asked for cannot disagree: nothing is submitted at the start, typing writes no marker, a submit records the name it read, and a wallet move clears that record with the draft while a live flow keeps the area on the page.
test('the tab area appears on a submitted name and leaves with a wallet move', () => {
	const state = connectedState()
	assert.equal(showsTabArea(state), false, 'the page opens with no tab area')

	const typed = nextState(actions.nameChanged(state, inputEvent(GWEI_NAME)))
	assert.equal(showsTabArea(typed), false, 'typing a name submits nothing')

	const submitted = startedState(actions.nameSubmitted(typed))
	assert.equal(submitted.nameEntry.submitted, GWEI_NAME, 'the submit records the name the page read')
	assert.equal(showsTabArea(submitted), true, 'the submit is what puts the tab area on the page')

	const moved = startedState(actions.accountsChanged(submitted, [OTHER_WALLET]))
	assert.equal(moved.nameEntry.submitted, null, 'a wallet move clears the marker with the draft')
	assert.equal(showsTabArea(moved), false, 'and the area leaves with it while nothing is in flight')

	const live: State = { ...moved, tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	assert.equal(showsTabArea(live), true, 'a flow that outlives the wallet move keeps its notice and its retained-send line on the page')
})

// The control a keyboard reader is on leaves the page with the tab area, so the move that hides the area is the one transition that asks for focus: the store names no element, and the port that does is run here the way the composition root runs it.
// A move that keeps the area on the page asks for nothing, because nothing the reader could be on left the page.
test('a wallet move that hides the tab area hands the name box to the focus port', () => {
	const focus: unknown[] = []
	const driven = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => {
			focus.push('name-entry')
		},
		createChainClient: () => {
			throw new Error('a wallet move never reaches the chain client')
		},
		createPorts: () => {
			throw new Error('a wallet move never reaches the transaction executor')
		},
	})
	const submitted = startedState(driven.nameSubmitted({ ...connectedState(), nameEntry: { draft: GWEI_NAME, error: null, filled: null, submitted: null } }))
	assert.deepEqual(focus, [], 'the area appearing moves no focus')

	const live: State = { ...submitted, tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	const stillShown = driven.accountsChanged(live, [OTHER_WALLET])
	assert.equal(showsTabArea(startedState(stillShown)), true, 'the flow that outlives the move keeps the area on the page')
	assert.deepEqual(focusEffects(stillShown), [], 'and no focus is moved under a reader whose control is still there')

	const hidden = driven.accountsChanged(submitted, [OTHER_WALLET])
	assert.equal(showsTabArea(startedState(hidden)), false, 'the move takes the area off the page')
	const [runner] = focusEffects(hidden)
	assert.ok(runner instanceof Function, 'the move asks the focus port for the name box')
	runner(() => undefined, undefined)
	assert.deepEqual(focus, ['name-entry'], 'and the port is the one that moves the focus')
})

// The reachable shape of a read that never started, on the panel that renders it: press Read with no wallet connected, then connect an account whose reverse lookup answers no name.
// The marker the press wrote survives the first connect, because that connect had no account to leave, so the tab area appears with every read still idle: a read nothing has started has nothing outstanding, and a mark here would state a wait that cannot end.
test('a panel whose reads never started marks no wait', () => {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	const pressed = nextState(actions.nameSubmitted(nextState(actions.nameChanged(state, inputEvent(GWEI_NAME)))))

	assert.equal(pressed.nameEntry.submitted, GWEI_NAME, 'the submit still records the name it was made for')
	assert.deepEqual([pressed.renewal.read.status, pressed.primary.read.status, pressed.records.read.status], ['idle', 'idle', 'idle'])
	assert.equal(showsTabArea(pressed), true, 'the submit puts the area on the page, where the wallet gate stands in the panel\'s place')
	assert.equal(elementsWhere(viewRenewal(pressed, actions), 'role', 'img').length, 0, 'a gated panel marks no wait')

	const connecting = startedState(actions.connect(pressed))
	const connected = startedState(actions.walletLoaded(connecting, { epoch: connecting.wallet.epoch, accounts: [WALLET], chainId: CHAIN_ID }))
	const answered = nextState(actions.connectedNameReadLoaded(connected, { epoch: connected.connectedName.epoch, origin: 'connect', name: null }))

	assert.equal(answered.nameEntry.submitted, GWEI_NAME, 'a first connect leaves the marker the press wrote')
	assert.deepEqual([answered.renewal.read.status, answered.primary.read.status, answered.records.read.status], ['idle', 'idle', 'idle'], 'a lookup that answers no name submits nothing')
	assert.equal(showsTabArea(answered), true, 'so the panel is on the page with no read behind it')
	assert.equal(elementsWhere(viewRenewal(answered, actions), 'role', 'img').length, 0, 'no slot of the renewal panel marks a wait')
	assert.equal(elementsWhere(viewRecords(answered, actions), 'role', 'img').length, 0, 'and the record panel marks none either')
})

// A wallet move during a live flow keeps the tab area on the page through `tx.status !== 'idle'`, and it drops every tab's round: the answer the account that left was reading for can no longer land, so no panel may be left marking a wait for it.
test('a wallet move mid-flow leaves no tab read waiting', () => {
	const loaded = ethLoadedState()
	const reading: State = {
		...loaded,
		nameEntry: { draft: 'vitalik.eth', error: null, filled: null, submitted: 'vitalik.eth' },
		renewal: { ...loaded.renewal, read: { status: 'loading' } },
		primary: { ...loaded.primary, read: { status: 'loading' } },
		records: { ...loaded.records, name: 'vitalik.eth', read: { status: 'loading' } },
		tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] },
	}
	const moved = startedState(actions.accountsChanged(reading, [OTHER_WALLET]))

	assert.equal(moved.tx.status, 'stopping', 'the flow outlives the move and holds the send slot')
	assert.equal(showsTabArea(moved), true, 'which is what keeps the area and its notice on the page')
	assert.deepEqual([moved.renewal.read.status, moved.primary.read.status, moved.records.read.status], ['idle', 'idle', 'idle'], 'every round the move dropped is idle rather than loading')
	assert.equal(elementsWhere(viewRenewal(moved, actions), 'role', 'img').length, 0, 'so the renewal panel marks no wait')
	assert.equal(elementsWhere(viewRecords(moved, actions), 'role', 'img').length, 0, 'and neither does the record panel')
})

// The entry's one answer, so the submit and the connect fill ask one question: the name a reader's draft reads and the system it belongs to, or the sentence a submit would raise and the place that sentence belongs — beside the box, or in the Renew tab for a name renewal cannot take.
test('the shared entry answers one refusal and one readable name', () => {
	assert.deepEqual(entrySubmit('  '), { status: 'refused', place: 'entry', error: { kind: 'input', field: 'name', message: 'Type the .gwei or .eth name you want to read.' } })
	assert.deepEqual(entrySubmit('alice..eth'), { status: 'refused', place: 'entry', error: { kind: 'input', field: 'name', message: 'That name is not a valid ENS name.' } })
	assert.deepEqual(entrySubmit('alice.xyz'), { status: 'refused', place: 'entry', error: { kind: 'input', field: 'name', message: 'This page reads .gwei and .eth names, so alice.xyz cannot be read here.' } })
	assert.deepEqual(entrySubmit(' alice.eth '), { status: 'reads', name: 'alice.eth', system: 'eth' }, 'the name is the one a submit would store, trimmed and normalised')
	assert.deepEqual(entrySubmit('ens.gwei'), { status: 'reads', name: 'ens.gwei', system: 'gwei' })

	// The subname is the one refusal that belongs inside a tab, and it still carries the name the other two tabs read.
	assert.deepEqual(entrySubmit('sub.alice.eth'), {
		status: 'refused',
		place: 'renewal',
		name: 'sub.alice.eth',
		system: 'eth',
		error: { kind: 'input', field: 'name', message: 'sub.alice.eth is a subname, and renewal works on a second-level name such as alice.gwei or alice.eth.' },
	})
})

// A reader who typed the account's own name before connecting left the box holding the name and three tabs that have read nothing: the connect starts the shared read on that name, writes nothing to the box and raises no sentence.
test('a connect answer for a name the box already holds starts the read no tab has made', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } }, nameEntry: { draft: GWEI_NAME, error: null, filled: null, submitted: null } }
	assert.equal(isEveryTabUnread(state), true, 'the name was typed before any wallet could read it')
	const result = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: GWEI_NAME })
	const next = startedState(result)

	assert.equal(effectCount(result), 3, 'the renewal, the records and the reverse read all start')
	assert.equal(next.nameEntry.draft, state.nameEntry.draft, 'the box is not rewritten: it already holds the name')
	assert.equal(next.nameEntry.filled, state.nameEntry.filled)
	assert.equal(next.nameEntry.submitted, GWEI_NAME, 'the submit that read the name is what puts the tab area on the page')
	assert.equal(next.renewal.subject?.name, GWEI_NAME)
	assert.equal(next.nameEntry.error, null, 'the fill raises no sentence')
	assert.equal(next.renewal.draftError, null)

	// A tab that has read holds the reader's subject, so the same answer writes nothing and starts nothing.
	const read: State = { ...state, renewal: ethLoadedState().renewal }
	assert.equal(isEveryTabUnread(read), false)
	const kept = actions.connectedNameReadLoaded(read, { epoch: 0, origin: 'connect', name: GWEI_NAME })
	assert.ok(!Array.isArray(kept), 'a read this page has already answered is not started again')
	assert.equal(nextState(kept).renewal, read.renewal)
})

// The box is read by the page's own comparison rather than by its bytes, so the reader who typed the account's name in another spelling before connecting is holding that name and not a second one: the connect starts the shared read, writes nothing to the box and raises no sentence.
test('a connect answer for a name the box holds in another spelling starts the read no tab has made', () => {
	const state: State = { ...connectedState(), connectedName: { epoch: 0, read: { status: 'loading' } }, nameEntry: { draft: 'ENS.gwei', error: null, filled: null, submitted: null } }
	const result = actions.connectedNameReadLoaded(state, { epoch: 0, origin: 'connect', name: GWEI_NAME })
	const next = startedState(result)

	assert.equal(effectCount(result), 3, 'the renewal, the records and the reverse read all start')
	assert.equal(next.nameEntry.draft, state.nameEntry.draft, 'the box keeps the spelling the reader typed')
	assert.equal(next.nameEntry.submitted, GWEI_NAME, 'the submit records the name the page read, not the bytes the box holds')
	assert.equal(next.renewal.subject?.name, GWEI_NAME, 'the tabs read the name the page reads, not the bytes the box holds')
})

// A refresh is the same account asked again, so a lookup that fails there says nothing about the name the line already states: answered, then the refresh fails, and the bar still shows the name.
test('a failed refresh keeps the name the bar already stated', () => {
	const loaded = primaryLoadedState({ target: ethTarget() })
	const sending: State = {
		...loaded,
		tx: { status: 'pending', epoch: 2, flow: 'primary', sentSteps: [] },
		connectedName: { epoch: 5, read: { status: 'answered', name: GWEI_NAME } },
		nameEntry: { draft: 'bob.eth', error: null, filled: null, submitted: null },
	}
	const refreshed = startedState(actions.primaryWriteSettled(sending, { epoch: 2, outcome: { status: 'confirmed', hashes: ['0xaa'] } }))
	assert.equal(shownConnectedName(refreshed.connectedName), GWEI_NAME, 'the line keeps its name while the new lookup runs')

	const failed = nextState(actions.connectedNameReadFailed(refreshed, { epoch: refreshed.connectedName.epoch, origin: 'refresh' }))
	assert.equal(failed.connectedName.read.status, 'answered')
	assert.equal(shownConnectedName(failed.connectedName), GWEI_NAME, 'a refresh that failed does not erase the name the wallet bar showed')

	// A refresh with nothing on screen has nothing to keep, and a connect is a new question either way.
	const loading: State = { ...connectedState(), connectedName: { epoch: 4, read: { status: 'loading' } } }
	assert.equal(nextState(actions.connectedNameReadFailed(loading, { epoch: 4, origin: 'refresh' })).connectedName.read.status, 'failed')
	const answered: State = { ...connectedState(), connectedName: { epoch: 4, read: { status: 'answered', name: GWEI_NAME } } }
	const connectFailed = nextState(actions.connectedNameReadFailed(answered, { epoch: 4, origin: 'connect' }))
	assert.equal(connectFailed.connectedName.read.status, 'failed')
	assert.equal(shownConnectedName(connectFailed.connectedName), null, 'a connect that fails states the whole address')
})
