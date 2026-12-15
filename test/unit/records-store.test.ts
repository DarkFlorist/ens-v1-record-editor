import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createActions } from '../../src/app/actions.js'
import { createInitialState, recordEntriesWithDrafts, savingRecordPhrase } from '../../src/app/state.js'
import type { State } from '../../src/app/state.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'
import { namehash } from '../../src/ens/names.js'
import { recordFieldKey } from '../../src/ens/records.js'
import { ethRecordStore, gweiRecordStore } from '../../src/ens/record-store.js'
import { curatedRecordFields, DUPLICATE_RECORD_ROW_TEXT } from '../../src/ens/records.js'
import type { RecordEntry, RecordField, RecordRead } from '../../src/ens/records.js'
import type { GweiRecordStore } from '../../src/ens/record-store.js'
import type { GweiWritePermission } from '../../src/ens/reads.js'
import type { InjectedProvider } from '../../src/wallet/eip1193.js'
import { encodeCall, gweiAddrCoinRead, gweiNameNft, gweiRecordRead, gweiRecordWrite, registry } from '../../src/eth/abi.js'
import { hexToBytes } from '../../src/eth/hex.js'
import { GWEI_NAME_NFT } from '../../src/ens/addresses.js'
import type { Hex } from '../../src/ens/addresses.js'
import { RpcRevertError } from '../../src/chain/chain-client.js'
import type { ChainClient } from '../../src/chain/chain-client.js'
import { isState, nextState } from './vnode-tree.js'

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OTHER_WALLET: Address = '0x1111111111111111111111111111111111111111'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const NODE = namehash('vitalik.eth')
// The `.gwei` token id is uint256(namehash(fullName)), so the name's node is the key `NameNFT` answers on.
const GWEI_NAME = 'ens.gwei'
const GWEI_NODE = namehash(GWEI_NAME)
const GWEI_TOKEN_ID = BigInt(GWEI_NODE)
const EXPIRY = 2_463_182_776n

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

function fakeProvider(): InjectedProvider {
	return {
		request: async () => [],
		on: () => undefined,
		removeListener: () => undefined,
	}
}

function connectedState(): State {
	const state = createInitialState({ injected: { status: 'available', provider: fakeProvider() } })
	return { ...state, wallet: { status: 'connected', epoch: 4, account: WALLET, chainId: CHAIN_ID } }
}

const READS: readonly RecordRead[] = [
	{ field: { kind: 'address', coinType: 60n }, value: OWNER },
	{ field: { kind: 'text', key: 'url' }, value: 'https://example.com' },
]

const GWEI_READS: readonly RecordRead[] = [
	{ field: { kind: 'address', coinType: 60n }, value: OWNER },
	{ field: { kind: 'text', key: 'url' }, value: 'https://example.com' },
]

function recordsLoadedState(overrides: {
	readonly values?: readonly RecordRead[]
	readonly drafts?: Readonly<Record<string, string>>
	readonly permission?: 'writable' | 'no-permission' | 'no-resolver'
	readonly customFields?: readonly RecordField[]
	readonly registryOwner?: Address | null
} = {}): State {
	const state = connectedState()
	const store = ethRecordStore(NODE, RESOLVER)
	const owner = overrides.registryOwner === undefined ? OWNER : overrides.registryOwner
	const permission = overrides.permission === 'no-permission' ? { permission: 'no-permission' as const, store, reason: 'not-writable' as const } : overrides.permission === 'no-resolver' ? { permission: 'no-resolver' as const } : { permission: 'writable' as const, store }
	return {
		...state,
		records: {
			...state.records,
			name: 'vitalik.eth',
			drafts: overrides.drafts ?? {},
			customFields: overrides.customFields ?? [],
			read: {
				status: 'loaded',
				system: 'eth',
				blockNumber: 26_428_172n,
				node: NODE,
				permission,
				ownership: { owner, isWrapped: false },
				inheritedResolver: null,
				values: overrides.values ?? READS,
			},
		},
	}
}

// The `.gwei` panel's read, which carries no registry ownership and no inherited resolver because `NameNFT` answers for the name itself.
// A refused read also carries the state the expiry found, which is the grace window unless the case is about another one.
function gweiLoadedState(overrides: {
	readonly values?: readonly RecordRead[]
	readonly drafts?: Readonly<Record<string, string>>
	readonly reason?: 'not-owner' | 'expired'
} = {}): State {
	const state = connectedState()
	const permission = gweiPermission(gweiRecordStore(GWEI_NODE), overrides.reason)
	return {
		...state,
		records: {
			...state.records,
			name: GWEI_NAME,
			drafts: overrides.drafts ?? {},
			read: { status: 'loaded', system: 'gwei', blockNumber: 26_428_172n, permission, values: overrides.values ?? GWEI_READS },
		},
	}
}

function gweiPermission(store: GweiRecordStore, reason: 'not-owner' | 'expired' | undefined): GweiWritePermission {
	if (reason === undefined) return { permission: 'writable', store }
	if (reason === 'not-owner') return { permission: 'no-permission', store, reason, owner: OWNER }
	return { permission: 'no-permission', store, reason, nameState: { status: 'in-grace', graceEndsAt: 26_500_000_000n } }
}

function effectProps(result: unknown, effectIndex = 1): Readonly<Record<string, unknown>> {
	assert.ok(Array.isArray(result), 'a starter returns [state, ...effects]')
	const effect: unknown = result[effectIndex]
	assert.ok(Array.isArray(effect), 'an effect is a [runner, props] pair')
	const props: unknown = effect[1]
	assert.ok(typeof props === 'object' && props !== null, 'the effect carries props')
	return props as Readonly<Record<string, unknown>>
}

// One submit starts a read per tab, so the records round is found by the props it carries rather than by its position: a start that refused (a subname's renewal, a read with no wallet) contributes no effect and would shift a fixed index.
function recordsEffectIndex(starter: unknown): number {
	assert.ok(Array.isArray(starter), 'a starter returns [state, ...effects]')
	for (let index = 1; index < starter.length; index += 1) {
		if ('customFields' in effectProps(starter, index)) return index
	}
	assert.fail('the starter began no records read')
}

function recordsEffectProps(starter: unknown): Readonly<Record<string, unknown>> {
	return effectProps(starter, recordsEffectIndex(starter))
}

function driveRecordsRead(starter: unknown): Promise<State> {
	return driveToState(starter, recordsEffectIndex(starter))
}

// A form event as the store reads one: a real `Event` whose target carries the fields the handlers narrow structurally.
// An undispatched `Event` has no target at all, so the own property is what gives the fake the shape they read.
function inputEvent(value: string, name = ''): Event {
	const event = new Event('input')
	Object.defineProperty(event, 'target', { value: { value, name } })
	return event
}

function rowOf(state: State, key: string): RecordEntry | undefined {
	return recordEntriesWithDrafts(state.records).find((entry) => recordFieldKey(entry.field) === key)
}

function readAnswer(state: State, values: readonly RecordRead[]): Parameters<typeof actions.recordsReadLoaded>[1] {
	return {
		status: 'loaded',
		epoch: state.records.epoch,
		system: 'eth',
		blockNumber: 26_428_172n,
		node: NODE,
		permission: { permission: 'writable', store: ethRecordStore(NODE, RESOLVER) },
		ownership: { owner: OWNER, isWrapped: false },
		inheritedResolver: null,
		values,
	}
}

test('a record save with nothing changed sends nothing and says so', () => {
	const next = nextState(actions.recordsSaveSubmitted(recordsLoadedState()))
	assert.equal(next.tx.status, 'idle')
	assert.equal(next.records.notice, 'Nothing has changed, so there is no transaction to send.')
})

test('one changed row reaches the runner as the plan the store built for it', () => {
	const state = recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } })
	const result = actions.recordsSaveSubmitted(state)
	const next = nextState(result)
	assert.deepEqual(next.tx, { status: 'pending', epoch: 1, flow: 'records', sentSteps: [] })
	const props = effectProps(result)
	assert.deepEqual(props['store'], ethRecordStore(NODE, RESOLVER))

	const steps = props['steps']
	assert.ok(Array.isArray(steps), 'the runner is handed the steps rather than the changes')
	assert.equal(steps.length, 1)
	const step: unknown = steps[0]
	assert.ok(typeof step === 'object' && step !== null)
	assert.equal(Reflect.get(step, 'to'), RESOLVER)
	assert.equal(Reflect.get(step, 'valueWei'), 0n)
	const data: unknown = Reflect.get(step, 'data')
	assert.equal(typeof data === 'string' ? data.slice(0, 10) : '', '0x10f13a8c')
})

// The rows on screen are the loaded name's, and the shared entry above the tabs can hold another name without moving that read, so the save is refused with the sentence naming what it would write.
test('a name draft that names another name blocks the save before anything is planned', () => {
	const loaded = recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } })
	const typed: State = { ...loaded, nameEntry: { draft: 'other.eth', error: null, filled: null, submitted: null } }

	const next = nextState(actions.recordsSaveSubmitted(typed))
	assert.equal(next.tx.status, 'idle')
	assert.deepEqual(next.records.draftError, { kind: 'input', field: 'records', message: "The name in the name box has not been read for vitalik.eth's records, and this save writes them. Press Read above the tabs." })
	assert.equal(next.records.saveOrder.length, 0)
})

// The comparison is made on the normalized forms, so another spelling of the name that was read is that name and blocks nothing.
test('a name draft that normalizes to the loaded name blocks nothing', () => {
	const loaded = recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } })
	const typed: State = { ...loaded, nameEntry: { draft: 'Vitalik.ETH', error: null, filled: null, submitted: null } }

	assert.equal(nextState(actions.recordsSaveSubmitted(typed)).tx.status, 'pending')
})

// A row is signed from the values the queue was planned from, so a row edit arriving while the send holds the slot is dropped rather than left on screen looking written.
test('a row edit is dropped while a send holds the slot', () => {
	const loaded = recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } })
	const sending = nextState(actions.recordsSaveSubmitted(loaded))

	assert.equal(actions.recordsValueChanged(sending, inputEvent('https://other.example', 'text:url')), sending)
})

test('a wallet without permission never plans a write', () => {
	const state = recordsLoadedState({ permission: 'no-permission', drafts: { 'text:url': 'https://example.org' } })
	assert.equal(actions.recordsSaveSubmitted(state), state)
})

test('a name without a resolver never plans a write', () => {
	const state = recordsLoadedState({ permission: 'no-resolver', drafts: { 'text:url': 'https://example.org' } })
	assert.equal(actions.recordsSaveSubmitted(state), state)
})

test('an invalid address is refused against its own row before planning', () => {
	const state = recordsLoadedState({ drafts: { 'address:60': 'not-an-address' } })
	const next = nextState(actions.recordsSaveSubmitted(state))
	assert.equal(next.tx.status, 'idle')
	assert.equal(next.records.draftError?.kind, 'input')
	assert.equal(next.records.draftError?.kind === 'input' ? next.records.draftError.field : null, 'address:60')
	assert.match(next.records.draftError?.kind === 'input' ? next.records.draftError.message : '', /^Ethereum address record: /)
})

test('a second record save is refused while one is pending', () => {
	const state: State = { ...recordsLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'records', sentSteps: [] } }
	assert.equal(actions.recordsSaveSubmitted(state), state)
})

test('a custom text key is added once and re-reads the records', () => {
	const state: State = { ...recordsLoadedState(), records: { ...recordsLoadedState().records, customTextKeyDraft: 'com.discord' } }
	const result = actions.recordsCustomTextAdded(state)
	const next = nextState(result)
	assert.deepEqual(next.records.customFields, [{ kind: 'text', key: 'com.discord' }])
	assert.deepEqual(next.records.read, { status: 'loading' })
	assert.equal(next.records.customTextKeyDraft, '')
	assert.deepEqual(effectProps(result)['customFields'], [{ kind: 'text', key: 'com.discord' }])
})

test('a custom text key already in the form is refused', () => {
	const state = recordsLoadedState({ customFields: [{ kind: 'text', key: 'com.discord' }] })
	const again: State = { ...state, records: { ...state.records, customTextKeyDraft: 'com.discord' } }
	const refused = nextState(actions.recordsCustomTextAdded(again))
	assert.equal(refused.records.draftError?.kind === 'input' ? refused.records.draftError.field : null, 'customText')
	assert.equal(refused.records.draftError?.kind === 'input' ? refused.records.draftError.message : null, DUPLICATE_RECORD_ROW_TEXT)
})

test('a custom coin type must be a whole number inside the SLIP-44 range', () => {
	const state: State = { ...recordsLoadedState(), records: { ...recordsLoadedState().records, customCoinTypeDraft: 'abc' } }
	const next = nextState(actions.recordsCustomCoinAdded(state))
	assert.equal(next.records.draftError?.kind === 'input' ? next.records.draftError.field : null, 'customCoin')
})

test('a custom coin type adds an address row for that coin', () => {
	const state: State = { ...recordsLoadedState(), records: { ...recordsLoadedState().records, customCoinTypeDraft: '1234' } }
	const next = nextState(actions.recordsCustomCoinAdded(state))
	assert.deepEqual(next.records.customFields, [{ kind: 'address', coinType: 1234n }])
})

test('a coin type the form already lists is not added twice', () => {
	const state: State = { ...recordsLoadedState(), records: { ...recordsLoadedState().records, customCoinTypeDraft: '60' } }
	const next = nextState(actions.recordsCustomCoinAdded(state))
	assert.deepEqual(next.records.customFields, [])
	assert.equal(next.records.draftError?.kind === 'input' ? next.records.draftError.field : null, 'customCoin')
	assert.equal(next.records.draftError?.kind === 'input' ? next.records.draftError.message : null, DUPLICATE_RECORD_ROW_TEXT)
})

// Every curated coin is a row from the first paint, a coin the name holds no value for included, so adding a curated coin by number is refused: the row the reader asked for is already on the panel, and a second one for the same record is a save the diff refuses.
test('a curated coin the name holds no value for is already a row, so its number is refused', () => {
	const state: State = { ...recordsLoadedState(), records: { ...recordsLoadedState().records, customCoinTypeDraft: '501' } }
	const next = nextState(actions.recordsCustomCoinAdded(state))
	assert.deepEqual(next.records.customFields, [])
	assert.equal(next.records.draftError?.kind === 'input' ? next.records.draftError.field : null, 'customCoin')
	assert.equal(next.records.draftError?.kind === 'input' ? next.records.draftError.message : null, DUPLICATE_RECORD_ROW_TEXT)
	// The row itself is on the panel holding nothing, because the set of curated rows is known before any read answers.
	assert.deepEqual(rowOf(state, 'address:501'), { field: { kind: 'address', coinType: 501n }, fetched: '', draft: '' })
})

test('a draft typed before a custom field is added survives the read that adding it starts', () => {
	const typed = recordsLoadedState({ drafts: { 'address:60': OTHER_WALLET } })
	const withKey: State = { ...typed, records: { ...typed.records, customTextKeyDraft: 'com.discord' } }
	const loading = nextState(actions.recordsCustomTextAdded(withKey))
	assert.deepEqual(loading.records.read, { status: 'loading' })
	assert.equal(loading.records.drafts['address:60'], OTHER_WALLET)

	const loaded = actions.recordsReadLoaded(loading, readAnswer(loading, READS))
	assert.equal(rowOf(loaded, 'address:60')?.fetched, OWNER)
	assert.equal(rowOf(loaded, 'address:60')?.draft, OTHER_WALLET)
})

test('re-reading the records keeps the drafts and takes the chain values again', () => {
	const state = recordsLoadedState({ drafts: { 'text:url': 'https://typed.example' } })
	const loading = nextState(actions.recordsRefresh(state))
	assert.deepEqual(loading.records.read, { status: 'loading' })
	assert.equal(loading.records.drafts['text:url'], 'https://typed.example')

	const loaded = actions.recordsReadLoaded(loading, readAnswer(loading, [
		{ field: { kind: 'address', coinType: 60n }, value: OWNER },
		{ field: { kind: 'text', key: 'url' }, value: 'https://chain.example' },
	]))
	assert.equal(loaded.records.read.status, 'loaded')
	assert.equal(rowOf(loaded, 'text:url')?.fetched, 'https://chain.example')
	assert.equal(rowOf(loaded, 'text:url')?.draft, 'https://typed.example')
})

test('a different name starts from an empty set of drafts', () => {
	const loaded = recordsLoadedState({ drafts: { 'text:url': 'https://typed.example' } })
	const state: State = { ...loaded, nameEntry: { draft: 'other.eth', error: null, filled: null, submitted: null } }
	const next = nextState(actions.nameSubmitted(state))
	assert.deepEqual(next.records.drafts, {})
	// The row itself is the curated one and stays on the panel while the new name's read runs, because the set of curated rows is known before any read; what the submit dropped is the draft typed against the other name's value.
	assert.deepEqual(rowOf(next, 'text:url'), { field: { kind: 'text', key: 'url' }, fetched: '', draft: '' })
})

// The name is normalized once, where it is accepted, and every read and write downstream hashes that form: a draft carrying an invisible character is stored as the name the chain knows, while the box keeps what was typed.
test('a submitted name is stored in its normalized ENSIP-15 form while the entry keeps what was typed', () => {
	const base = recordsLoadedState()
	const typed = 'Exa\u200Bmple.ETH'
	const state: State = { ...base, nameEntry: { draft: typed, error: null, filled: null, submitted: null } }
	const next = nextState(actions.nameSubmitted(state))
	assert.equal(next.records.name, 'example.eth')
	assert.equal(next.nameEntry.draft, typed)
})

// Everything the form holds is a statement about one subject, so the clearing is asserted field by field: a field this test does not name is a field the form would carry into the next name and the next account.
test('a wallet change forgets every field the record form holds along with the read they were typed against', () => {
	const base = recordsLoadedState({ drafts: { 'text:url': 'https://typed.example' }, customFields: [{ kind: 'text', key: 'com.discord' }] })
	const state: State = {
		...base,
		records: {
			...base.records,
			customTextKeyDraft: 'com.example',
			customCoinTypeDraft: '1234',
			saveOrder: ['text:url'],
			draftError: { kind: 'input', field: 'customText', message: 'com.example is already a text record here.' },
			notice: 'Nothing has changed, so there is no transaction to send.',
		},
	}
	const next = nextState(actions.accountsChanged(state, [OTHER_WALLET]))
	assert.deepEqual(next.records.drafts, {})
	assert.deepEqual(next.records.customFields, [])
	assert.equal(next.records.customTextKeyDraft, '')
	assert.equal(next.records.customCoinTypeDraft, '')
	assert.deepEqual(next.records.saveOrder, [])
	assert.equal(next.records.draftError, null)
	assert.equal(next.records.notice, null)
	assert.deepEqual(next.records.read, { status: 'idle' })
})

// A half-typed key or coin type is the same statement about the subject as a typed row, so a submit that names another name drops it: left standing it would add a row to a form the reader never gave it to.
test('a submit forgets a half-typed custom key and coin type, leaving the next subject an empty form', () => {
	const base = connectedState()
	const state: State = {
		...base,
		nameEntry: { draft: 'example.eth', error: null, filled: null, submitted: null },
		records: { ...base.records, name: 'vitalik.eth', customTextKeyDraft: 'com.discord', customCoinTypeDraft: '501' },
	}
	const next = nextState(actions.nameSubmitted(state))
	assert.equal(next.records.name, 'example.eth')
	assert.equal(next.records.customTextKeyDraft, '')
	assert.equal(next.records.customCoinTypeDraft, '')
})

test('a wallet change clears the records error and notice with the read they were shown for', () => {
	const base = recordsLoadedState({ permission: 'no-permission' })
	const withError: State = { ...base, records: { ...base.records, draftError: { kind: 'input', field: 'resolver', message: 'The resolver this name reports changed since these values were read, so nothing was sent. Re-read the records and try again.' } } }
	const clearedError = nextState(actions.accountsChanged(withError, [OTHER_WALLET]))
	assert.equal(clearedError.records.draftError, null)

	const withNotice: State = { ...base, records: { ...base.records, notice: 'Nothing has changed, so there is no transaction to send.' } }
	for (const next of [
		nextState(actions.accountsChanged(withNotice, [OTHER_WALLET])),
		nextState(actions.chainChanged(withNotice, '0xaa36a7')),
		nextState(actions.disconnect(withNotice)),
		nextState(actions.walletDisconnected(withNotice)),
	]) {
		assert.equal(next.records.notice, null)
	}
})

// The re-read control is a read starter, so it refuses while a flow owns the send slot rather than relying on its disabled markup: a read started now would move the epoch out from under that flow's abort.
test('a records re-read is refused while a flow holds the send slot', () => {
	const state: State = { ...recordsLoadedState(), tx: { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] } }
	assert.equal(actions.recordsRefresh(state), state)
})

test('a records re-read starts when no flow holds the send slot', () => {
	const loading = nextState(actions.recordsRefresh(recordsLoadedState()))
	assert.deepEqual(loading.records.read, { status: 'loading' })
})

test('a record read answer for an epoch the panel has moved past is dropped', () => {
	const state: State = { ...connectedState(), records: { ...connectedState().records, epoch: 3, read: { status: 'loading' } } }
	const next = actions.recordsReadLoaded(state, { ...readAnswer(state, READS), epoch: 2 })
	assert.equal(next.records.read.status, 'loading')
})

// The epoch the guard compares is the slice field, so the settled read carries none of its own: a second copy inside the read could disagree with it.
test('a loaded records read settles as the declared read, with no epoch of its own', () => {
	const state = connectedState()
	const next = actions.recordsReadLoaded(state, readAnswer(state, READS))
	assert.equal('epoch' in next.records.read, false)
	assert.deepEqual(next.records.read, recordsLoadedState().records.read)
})

test('a confirmed record write re-reads the records', () => {
	const state: State = { ...recordsLoadedState(), tx: { status: 'pending', epoch: 1, flow: 'records', sentSteps: [] } }
	const result = actions.recordsWriteSettled(state, { epoch: 1, outcome: { status: 'confirmed', hashes: ['0x01'] } })
	const next = nextState(result)
	assert.deepEqual(next.tx, { status: 'confirmed', epoch: 1, flow: 'records', hashes: ['0x01'], sentSteps: [] })
	assert.deepEqual(next.records.read, { status: 'loading' })
	assert.equal(effectProps(result)['name'], 'vitalik.eth')
})

test('a cancelled record write keeps the drafts and does not re-read', () => {
	const state: State = { ...recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } }), tx: { status: 'pending', epoch: 1, flow: 'records', sentSteps: [] } }
	const next = nextState(actions.recordsWriteSettled(state, { epoch: 1, outcome: { status: 'rejected', hashes: [] } }))
	assert.equal(next.tx.status, 'rejected')
	assert.equal(next.records.read.status, 'loaded')
	assert.equal(next.records.drafts['text:url'], 'https://example.org')
})

test('a record row edit travels through the input name, so one handler serves every row', () => {
	const next = nextState(actions.recordsValueChanged(recordsLoadedState(), inputEvent('https://new.example', 'text:url')))
	assert.equal(next.records.drafts['text:url'], 'https://new.example')
	assert.equal(rowOf(next, 'text:url')?.draft, 'https://new.example')
	assert.equal(rowOf(next, 'text:url')?.fetched, 'https://example.com')
})

test('a row edit while a re-read is in flight is kept rather than dropped', () => {
	const loading: State = { ...recordsLoadedState(), records: { ...recordsLoadedState().records, read: { status: 'loading' } } }
	const next = nextState(actions.recordsValueChanged(loading, inputEvent('https://new.example', 'text:url')))
	assert.equal(next.records.drafts['text:url'], 'https://new.example')
})

test('an input whose name is not a record field is ignored', () => {
	const state = recordsLoadedState()
	assert.equal(actions.recordsValueChanged(state, inputEvent('x', 'not-a-field')), state)
})

// The resolver the write is planned for is the resolver whose values the panel read, displayed and diffed: the permission carries that one resolver and nothing looks it up a second time.
// Whether the name still points there is asked at send time, which only a fresh chain read can answer.
test('a record write is planned against the store the permission answered for', () => {
	const result = actions.recordsSaveSubmitted(recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } }))
	assert.deepEqual(effectProps(result)['store'], ethRecordStore(NODE, RESOLVER))
	assert.deepEqual(nextState(result).records.saveOrder, ['text:url'])
})

// The queue is the plan's own order, so the same set of edits always produces the same sequence, and its head is the record whose transaction is in flight.
test('the save queue holds one entry per changed record, in the order the rows were diffed', () => {
	const result = actions.recordsSaveSubmitted(recordsLoadedState({ drafts: { 'text:url': 'https://example.org', 'address:60': OTHER_WALLET } }))
	const next = nextState(result)
	assert.deepEqual(next.records.saveOrder, ['address:60', 'text:url'])
	assert.equal(savingRecordPhrase(next.records), 'Ethereum address record')
	assert.equal((effectProps(result)['steps'] as readonly unknown[]).length, 2)
})

test('a confirmed record leaves the queue, and a stale report leaves it alone', () => {
	const queued = nextState(actions.recordsSaveSubmitted(recordsLoadedState({ drafts: { 'text:url': 'https://example.org', 'address:60': OTHER_WALLET } })))
	const next = actions.recordsRecordSaved(queued, { epoch: queued.tx.epoch })
	assert.deepEqual(next.records.saveOrder, ['text:url'])
	assert.equal(savingRecordPhrase(next.records), 'url text record')
	assert.equal(actions.recordsRecordSaved(queued, { epoch: queued.tx.epoch - 1 }), queued)

	const drained = actions.recordsRecordSaved(next, { epoch: next.tx.epoch })
	assert.deepEqual(drained.records.saveOrder, [])
	assert.equal(savingRecordPhrase(drained.records), null)
})

// The rows on screen belong to one name, and a save in flight writes that name's rows: reading another name while it runs would put another name's values beside this one's outcome.
test('a different name cannot be read while a save is in flight', () => {
	const sending = nextState(actions.recordsSaveSubmitted(recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } })))
	assert.deepEqual(sending.tx, { status: 'pending', epoch: 1, flow: 'records', sentSteps: [] })

	const withDraft: State = { ...sending, nameEntry: { draft: 'other.eth', error: null, filled: null, submitted: null } }
	assert.equal(actions.nameSubmitted(withDraft), withDraft)
	assert.equal(withDraft.records.name, 'vitalik.eth')
})

// Adding a field re-reads the records the write in flight was planned from, so both adders wait for it.
test('a custom field cannot be added while a save is in flight', () => {
	const sending = nextState(actions.recordsSaveSubmitted(recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } })))
	const withText: State = { ...sending, records: { ...sending.records, customTextKeyDraft: 'com.discord' } }
	assert.equal(actions.recordsCustomTextAdded(withText), withText)
	assert.deepEqual(withText.records.customFields, [])

	const withCoin: State = { ...sending, records: { ...sending.records, customCoinTypeDraft: '501' } }
	assert.equal(actions.recordsCustomCoinAdded(withCoin), withCoin)
	assert.deepEqual(withCoin.records.customFields, [])
})

test('a pending transaction blocks a record save the dry run allowed', () => {
	const state: State = {
		...recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } }),
		tx: { status: 'pending', epoch: 2, flow: 'records', sentSteps: [] },
	}
	assert.equal(actions.recordsSaveSubmitted(state), state)
})

function addressWord(address: Address): Hex {
	return `0x${'0'.repeat(24)}${address.slice(2)}` as Hex
}

// The save flow end to end. The wallet and the node answer just enough for the queue: the resolver lookup the runner re-checks before its first transaction, a dry run that succeeds, and one receipt per sent transaction whose verdict the case decides.
type QueueHarness = {
	readonly actions: ReturnType<typeof createActions>
	readonly sent: readonly Hex[]
}

function queueHarness(resolver: Address | (() => Address), receiptSucceeds: (index: number) => boolean): QueueHarness {
	const sent: Hex[] = []
	const resolverData = encodeCall(registry.resolver, hexToBytes(NODE))
	const client: ChainClient = {
		readLatestBlock: async () => ({ blockNumber: 26_428_172n, timestampSeconds: 1_794_839_087n }),
		readCall: async (request) => (request.data === resolverData ? addressWord(typeof resolver === 'function' ? resolver() : resolver) : '0x'),
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	const actions = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => client,
		createPorts: () => ({
			call: async () => '0x',
			sendTransaction: async (request) => {
				sent.push(request.data)
				return `0x${sent.length.toString().padStart(64, '0')}` as Hex
			},
			readReceipt: async (hash) => ({ blockNumber: 1n, succeeded: receiptSucceeds(Number(BigInt(hash)) - 1) }),
			readTransactionNonce: async () => 0n,
			readTransactionCount: async () => 0n,
			isCurrentEpoch: () => true,
			sleep: async () => undefined,
		}),
	})
	return { actions, sent }
}

type Report = {
	readonly action: unknown
	readonly payload: unknown
}

// A dispatch that applies what an action returns, as hyperapp's own does for these synchronous actions: the executor's epoch probe reads the state the flow started with, so a collector that only recorded reports would stop every step as stale.
async function driveStarter(result: unknown): Promise<readonly Report[]> {
	assert.ok(Array.isArray(result), 'a starter returns [state, ...effects]')
	const first: unknown = result[0]
	assert.ok(isState(first), 'the first element of a starter result is the next state')
	const effect: unknown = result[1]
	assert.ok(Array.isArray(effect), 'an effect is a [runner, props] pair')
	const runner: unknown = effect[0]
	const props: unknown = effect[1]
	assert.ok(runner instanceof Function, 'the effect carries a runner')
	let current: State = first
	const reports: Report[] = []
	const dispatch = (action: unknown, payload?: unknown): void => {
		reports.push({ action, payload })
		if (typeof action !== 'function') return
		const next: unknown = action(current, payload)
		if (isState(next)) current = next
	}
	await runner(dispatch, props)
	return reports
}

// The state a runner leaves, built the way hyperapp builds it: every dispatch is applied to the state the one before it produced, so the payload types stay the ones the actions declare.
async function driveToState(starter: unknown, effectIndex = 1): Promise<State> {
	assert.ok(Array.isArray(starter), 'a starter returns [state, ...effects]')
	const first: unknown = starter[0]
	assert.ok(isState(first), 'the first element of a starter result is the next state')
	const effect: unknown = starter[effectIndex]
	assert.ok(Array.isArray(effect), 'an effect is a [runner, props] pair')
	const runner: unknown = effect[0]
	const props: unknown = effect[1]
	assert.ok(runner instanceof Function, 'the effect carries a runner')
	let current: State = first
	const dispatch = (action: unknown, payload?: unknown): void => {
		if (typeof action !== 'function') return
		const next: unknown = action(current, payload)
		if (isState(next)) current = next
	}
	await runner(dispatch, props)
	return current
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null
}

function reportsFor(reports: readonly Report[], action: unknown): readonly Report[] {
	return reports.filter((report) => report.action === action)
}

function outcomeOf(report: Report): Readonly<Record<string, unknown>> {
	assert.ok(isRecord(report.payload), 'a settlement carries a payload')
	const outcome: unknown = report.payload['outcome']
	assert.ok(isRecord(outcome), 'a settlement carries an outcome')
	return outcome
}

const THREE_DRAFTS = { 'address:60': OTHER_WALLET, 'text:url': 'https://example.org', contenthash: 'ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' }

test('the save queue sends one transaction per record and advances a record at a time', async () => {
	const harness = queueHarness(RESOLVER, () => true)
	const reports = await driveStarter(harness.actions.recordsSaveSubmitted(recordsLoadedState({ drafts: THREE_DRAFTS })))

	assert.equal(harness.sent.length, 3)
	assert.deepEqual(harness.sent.map((data) => data.slice(0, 10)), ['0xd5fa2b00', '0x10f13a8c', '0x304e6ade'])
	const saved = reportsFor(reports, harness.actions.recordsRecordSaved)
	assert.equal(saved.length, 3, 'every confirmed record leaves the queue')
	const settled = reportsFor(reports, harness.actions.recordsWriteSettled)
	assert.equal(settled.length, 1)
	const last = settled[0]
	assert.ok(last !== undefined)
	const outcome = outcomeOf(last)
	assert.equal(outcome['status'], 'confirmed')
	const hashes = outcome['hashes']
	assert.ok(Array.isArray(hashes))
	assert.equal(hashes.length, 3)
})

test('a record that reverts stops the queue, and the settlement carries what it did send', async () => {
	const harness = queueHarness(RESOLVER, (index) => index === 0)
	const reports = await driveStarter(harness.actions.recordsSaveSubmitted(recordsLoadedState({ drafts: THREE_DRAFTS })))

	assert.equal(harness.sent.length, 2, 'the record after the reverted one is never sent')
	const saved = reportsFor(reports, harness.actions.recordsRecordSaved)
	assert.equal(saved.length, 1)
	const settled = reportsFor(reports, harness.actions.recordsWriteSettled)
	assert.equal(settled.length, 1)
	const last = settled[0]
	assert.ok(last !== undefined)
	const outcome = outcomeOf(last)
	assert.equal(outcome['status'], 'reverted')
	const hashes = outcome['hashes']
	assert.ok(Array.isArray(hashes))
	assert.equal(hashes.length, 2)
})

test('a resolver that moved before the queue starts sends nothing at all', async () => {
	const harness = queueHarness(OTHER_WALLET, () => true)
	const reports = await driveStarter(harness.actions.recordsSaveSubmitted(recordsLoadedState({ drafts: { 'text:url': 'https://example.org' } })))

	assert.equal(harness.sent.length, 0)
	const aborted = reportsFor(reports, harness.actions.recordsWriteAborted)
	assert.equal(aborted.length, 1)
	const report = aborted[0]
	assert.ok(report !== undefined)
	assert.ok(isRecord(report.payload))
	const error: unknown = report.payload['error']
	assert.ok(isRecord(error))
	assert.equal(error['kind'], 'input')
	assert.equal(error['field'], 'resolver')
})

// The freshness rule applies to every transaction of the queue, not just the first: a resolver that moves mid-queue must not receive the records still waiting behind it.
test('a resolver that moves mid-queue stops it and still accounts for the record it wrote', async () => {
	let resolverReads = 0
	const harness = queueHarness(() => (resolverReads++ === 0 ? RESOLVER : OTHER_WALLET), () => true)
	const reports = await driveStarter(harness.actions.recordsSaveSubmitted(recordsLoadedState({ drafts: THREE_DRAFTS })))

	assert.equal(harness.sent.length, 1)
	const settled = reportsFor(reports, harness.actions.recordsWriteSettled)
	assert.equal(settled.length, 1)
	const last = settled[0]
	assert.ok(last !== undefined)
	const outcome = outcomeOf(last)
	assert.equal(outcome['status'], 'failed')
	const hashes = outcome['hashes']
	assert.ok(Array.isArray(hashes))
	assert.equal(hashes.length, 1)
	const error: unknown = outcome['error']
	assert.ok(isRecord(error))
	assert.match(String(error['message']), /the records still in the queue were not sent/)
})

function hexWord(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function utf8Hex(value: string): string {
	return Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function dynamicAnswer(hex: string): Hex {
	const body = hex.replace(/^0x/, '')
	return `0x${hexWord(0x20n)}${hexWord(BigInt(body.length / 2))}${body.padEnd(Math.ceil(body.length / 64) * 64, '0')}`
}

function storedAnswer(field: RecordField, value: string): Hex {
	return field.kind === 'text' ? dynamicAnswer(utf8Hex(value)) : dynamicAnswer(value)
}

// A `.gwei` read answers at `NameNFT` alone: the expiry, the holder, and one record getter per curated field, every one of them keyed by the token id.
function gweiClient(expiry: bigint, owner: Address, values: readonly RecordRead[]): { client: ChainClient; log: { readonly to: Address; readonly data: Hex }[] } {
	const answers = new Map<string, Hex>()
	answers.set(encodeCall(gweiNameNft.expiresAt, GWEI_TOKEN_ID), `0x${hexWord(expiry)}`)
	answers.set(encodeCall(gweiNameNft.ownerOf, GWEI_TOKEN_ID), addressWord(owner))
	for (const field of curatedRecordFields()) {
		const key = field.kind === 'address'
			? encodeCall(gweiAddrCoinRead.addr, { id: GWEI_TOKEN_ID, coinType: field.coinType })
			: field.kind === 'text'
				? encodeCall(gweiRecordRead.text, { id: GWEI_TOKEN_ID, key: field.key })
				: encodeCall(gweiRecordRead.contenthash, GWEI_TOKEN_ID)
		const value = values.find((read) => recordFieldKey(read.field) === recordFieldKey(field))?.value ?? ''
		answers.set(key, storedAnswer(field, value))
	}
	const log: { readonly to: Address; readonly data: Hex }[] = []
	const client: ChainClient = {
		readLatestBlock: async () => ({ blockNumber: 26_428_172n, timestampSeconds: 1_794_839_087n }),
		readCall: async (request) => {
			log.push({ to: request.to, data: request.data })
			const answer = answers.get(request.data)
			if (answer === undefined) throw new Error(`the .gwei read test did not script ${request.to} with ${request.data}`)
			return answer
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	return { client, log }
}

function stepField(step: unknown, name: string): unknown {
	assert.ok(typeof step === 'object' && step !== null, 'a plan step is an object')
	return Reflect.get(step, name)
}

test('a .gwei name is read from NameNFT alone, with no registry lookup', async () => {
	const { client, log } = gweiClient(EXPIRY, WALLET, GWEI_READS)
	const readActions = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => client,
		createPorts: () => {
			throw new Error('a read never reaches the transaction executor')
		},
	})
	const base = connectedState()
	const state: State = { ...base, nameEntry: { draft: GWEI_NAME, error: null, filled: null, submitted: null } }

	const loaded = await driveRecordsRead(readActions.nameSubmitted(state))
	const read = loaded.records.read
	assert.ok(read.status === 'loaded')
	assert.equal(read.system, 'gwei')
	assert.deepEqual(read.permission, { permission: 'writable', store: gweiRecordStore(GWEI_NODE) })
	assert.equal(read.values.length, curatedRecordFields().length)
	const ethRow = read.values.find((entry) => recordFieldKey(entry.field) === 'address:60')
	assert.equal(ethRow?.value, OWNER)
	// Nothing about a `.gwei` name is asked of the registry or of a resolver: the token contract is the whole store.
	assert.ok(log.length > 0)
	assert.ok(log.every((request) => request.to === GWEI_NAME_NFT))
})

test('a submitted .gwei name starts the read the panel shows', () => {
	const base = connectedState()
	const state: State = { ...base, nameEntry: { draft: GWEI_NAME, error: null, filled: null, submitted: null } }

	const result = actions.nameSubmitted(state)
	const next = nextState(result)
	assert.equal(next.records.name, GWEI_NAME)
	assert.deepEqual(next.records.read, { status: 'loading' })
	assert.equal(recordsEffectProps(result)['name'], GWEI_NAME)
})

// One record is one transaction in both systems, and a `.gwei` record's setter is keyed by the token id rather than by a node.
test('a .gwei save plans one token-id setter per changed record, in row order', () => {
	const state = gweiLoadedState({ drafts: { 'address:60': OTHER_WALLET, 'text:url': 'https://example.org' } })
	const result = actions.recordsSaveSubmitted(state)
	const next = nextState(result)
	assert.deepEqual(next.records.saveOrder, ['address:60', 'text:url'])

	const props = effectProps(result)
	assert.deepEqual(props['store'], gweiRecordStore(GWEI_NODE))
	const steps = props['steps']
	assert.ok(Array.isArray(steps), 'the runner is handed the steps rather than the changes')
	assert.equal(steps.length, 2)
	const addressStep: unknown = steps[0]
	const textStep: unknown = steps[1]

	const addressData = encodeCall(gweiRecordWrite.setAddr, { id: GWEI_TOKEN_ID, address: OTHER_WALLET })
	assert.equal(addressData.slice(0, 10), '0xeba36dbd')
	assert.equal(stepField(addressStep, 'to'), GWEI_NAME_NFT)
	assert.equal(stepField(addressStep, 'valueWei'), 0n)
	assert.equal(stepField(addressStep, 'data'), addressData)

	const textData = encodeCall(gweiRecordWrite.setText, { id: GWEI_TOKEN_ID, key: 'url', value: 'https://example.org' })
	assert.equal(textData.slice(0, 10), '0x3fb24782')
	assert.equal(stepField(textStep, 'to'), GWEI_NAME_NFT)
	assert.equal(stepField(textStep, 'data'), textData)
})

test('a .gwei name held by another account never plans a write', () => {
	const state = gweiLoadedState({ reason: 'not-owner', drafts: { 'text:url': 'https://example.org' } })
	assert.equal(actions.recordsSaveSubmitted(state), state)
})

// `NameNFT` reverts every record setter while the name is inactive, grace included, so the refusal is the panel's and no transaction is planned.
test('a .gwei name that is not active never plans a write', () => {
	const state = gweiLoadedState({ reason: 'expired', drafts: { 'text:url': 'https://example.org' } })
	assert.equal(actions.recordsSaveSubmitted(state), state)
})

// Both systems have a store this panel writes; a name in neither has none, so the refusal names what the page does read and stands beside the box rather than in a tab.
test('a name in neither system is refused beside the box', () => {
	const base = connectedState()
	const state: State = { ...base, nameEntry: { draft: 'example.com', error: null, filled: null, submitted: null } }
	const next = nextState(actions.nameSubmitted(state))
	assert.deepEqual(next.records.read, { status: 'idle' })
	assert.deepEqual(next.records.draftError, null)
	assert.equal(next.nameEntry.error?.kind === 'input' ? next.nameEntry.error.field : null, 'name')
	assert.match(next.nameEntry.error?.kind === 'input' ? next.nameEntry.error.message : '', /reads \.gwei and \.eth names, so example\.com cannot be read here/)
})

// GNS mints one token per second-level name, so a `.gwei` subname's own token id holds no token: the panel still builds a store for it, and every answer that store gets is the empty one a name with no record and no expiry gives.
// The refusal the panel renders is therefore the not-active sentence — the permission read answers `expired` from a zero `expiresAt` — rather than a failed read.
test('a .gwei subname reads as an empty store keyed by an id no token holds, and its write is refused as expired', async () => {
	const subName = 'sub.ens.gwei'
	const subNode = namehash(subName)
	const subTokenId = BigInt(subNode)
	const answers = new Map<string, Hex | 'revert'>()
	answers.set(encodeCall(gweiNameNft.expiresAt, subTokenId), `0x${hexWord(0n)}`)
	answers.set(encodeCall(gweiNameNft.ownerOf, subTokenId), 'revert')
	for (const field of curatedRecordFields()) {
		const key = field.kind === 'address'
			? encodeCall(gweiAddrCoinRead.addr, { id: subTokenId, coinType: field.coinType })
			: field.kind === 'text'
				? encodeCall(gweiRecordRead.text, { id: subTokenId, key: field.key })
				: encodeCall(gweiRecordRead.contenthash, subTokenId)
		answers.set(key, storedAnswer(field, ''))
	}
	const client: ChainClient = {
		readLatestBlock: async () => ({ blockNumber: 26_428_172n, timestampSeconds: 1_794_839_087n }),
		readCall: async (request) => {
			const answer = answers.get(request.data)
			if (answer === 'revert') throw new RpcRevertError('0xdeadbeef')
			if (answer === undefined) throw new Error(`the .gwei subname read did not script ${request.to} with ${request.data}`)
			return answer
		},
		readBalance: async () => 0n,
		readReceipt: async () => null,
		readTransactionNonce: async () => null,
		readTransactionCount: async () => 0n,
	}
	const readActions = createActions({
		focusTab: () => undefined,
		focusNameEntry: () => undefined,
		createChainClient: () => client,
		createPorts: () => {
			throw new Error('a read never reaches the transaction executor')
		},
	})
	const base = connectedState()
	const state: State = { ...base, nameEntry: { draft: subName, error: null, filled: null, submitted: null } }

	const loaded = await driveRecordsRead(readActions.nameSubmitted(state))
	const read = loaded.records.read
	assert.ok(read.status === 'loaded')
	assert.equal(read.system, 'gwei')
	assert.deepEqual(read.permission, { permission: 'no-permission', store: gweiRecordStore(subNode), reason: 'expired', nameState: { status: 'not-registered' } })
	assert.deepEqual(read.values.map((entry) => entry.value), curatedRecordFields().map(() => ''))
	assert.equal(actions.recordsSaveSubmitted(loaded), loaded)
})
