import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VNode } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import type { State } from '../../src/app/state.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { NOT_A_CID_TEXT, UNREADABLE_CONTENT_HASH_TEXT } from '../../src/ens/contenthash.js'
import { COIN_ETH } from '../../src/ens/coins.js'
import { createRecordEntries, recordEntryIsUnchanged, recordFieldKey } from '../../src/ens/records.js'
import type { RecordEntry, RecordField } from '../../src/ens/records.js'
import type { AppError } from '../../src/errors.js'
import { formatAddress } from '../../src/ui/address.js'
import { viewRecordRow } from '../../src/ui/record-row.js'
import type { RecordRowRead } from '../../src/ui/record-row.js'
import { attributeOf, elementSkeleton, elementsWhere, inlineText, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

// A content hash is edited in the text form, so the row shows the URI its bytes name and the hint below the box earns its place only when it adds something the box does not already say.
// The placeholder and the empty-record line are the row's own copy and no module exports either, so this file pins those two sentences itself; the refusal and the unreadable-value clause are the ones `ens/contenthash.ts` raises, so they are imported rather than retyped.
const CONTENTHASH_PLACEHOLDER = 'ipfs://bafy… or a CID'
const ON_CHAIN_PREFIX = 'On chain: '

const CONTENTHASH_FIELD: RecordField = { kind: 'contenthash' }
const ETH_ADDRESS_FIELD: RecordField = { kind: 'address', coinType: COIN_ETH }
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const OTHER_ADDRESS = '0x1111111111111111111111111111111111111111'
const URL_FIELD: RecordField = { kind: 'text', key: 'url' }
const IPFS_BYTES: Hex = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
const IPFS_DISPLAY = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const OTHER_CID = 'ipfs://bafybeia5eyombgegdwmvfzwisveadaaok2vdjkv5rklfdmcljysjrjc4km'
// The DNSLink fixture: a stored value whose body is a domain name rather than a CID, which this app shows and takes as the name it holds.
const DNSLINK_BYTES: Hex = '0xe5010170000f6170702e756e69737761702e6f7267'
const DNSLINK_TEXT = 'ipns://app.uniswap.org'
const UNKNOWN_NAMESPACE_BYTES: Hex = '0xe901017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
// The form this app wrote before it read the namespace as a varint: one byte short, and a value it now refuses.
const SHORT_NAMESPACE_BYTES: Hex = '0xe3017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
// A dag-cbor CID under the ipfs namespace: readable, and a value this app has no encoder for.
const DAG_CBOR_BYTES: Hex = '0xe301017112209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'

const actions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('rendering a row never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('rendering a row never reaches the transaction executor')
	},
})

// One row as the panel renders it: the read that answers it has landed unless a case says otherwise, and no send is in flight.
function row(entry: RecordEntry, error: AppError | null = null, read: RecordRowRead = 'loaded'): VNode<State> {
	return viewRecordRow(actions, { entry, error, read, isSending: false })
}

function contenthashEntry(fetched: string): RecordEntry {
	const entries = createRecordEntries([{ field: CONTENTHASH_FIELD, value: fetched }])
	const entry = entries.find((candidate) => recordFieldKey(candidate.field) === 'contenthash')
	assert.ok(entry !== undefined, 'expected the content hash row to be listed')
	return entry
}

function addressEntry(fetched: string): RecordEntry {
	const entries = createRecordEntries([{ field: ETH_ADDRESS_FIELD, value: fetched }])
	const entry = entries.find((candidate) => recordFieldKey(candidate.field) === 'address:60')
	assert.ok(entry !== undefined, 'expected the Ethereum address row to be listed')
	return entry
}

function firstWhere(vnode: VNode<State> | null, attribute: string, value: string): ElementVNode {
	const found = elementsWhere(vnode, attribute, value)[0]
	assert.ok(found !== undefined, `expected an element with ${attribute}=${value}`)
	return found
}

test('a content hash row shows the CID its stored bytes name and repeats nothing below it', () => {
	const rendered = row(contenthashEntry(IPFS_BYTES))
	const input = firstWhere(rendered, 'id', 'record-contenthash')
	assert.equal(attributeOf(input, 'value'), IPFS_DISPLAY)
	assert.equal(attributeOf(input, 'placeholder'), CONTENTHASH_PLACEHOLDER)
	// The line under the box is on the row in every state, and this box already says what the chain holds, so the line holds nothing rather than repeating it.
	assert.equal(renderedText(firstWhere(rendered, 'id', 'record-contenthash-current')), '')
	// The line is on the row in every state, so the box names it in every state: the description does not appear or vanish with the hint's text, and the answer that emptied the line leaves the reference it already had.
	assert.equal(attributeOf(input, 'aria-describedby'), 'record-contenthash-current')
})

test('an edited content hash row states the value on chain beside it', () => {
	const entry: RecordEntry = { ...contenthashEntry(IPFS_BYTES), draft: OTHER_CID }
	const rendered = row(entry)
	const hint = firstWhere(rendered, 'id', 'record-contenthash-current')
	assert.equal(inlineText(hint), `${ON_CHAIN_PREFIX}${IPFS_DISPLAY}`, 'the prefix and the value are one run of characters to a reader')
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'aria-describedby'), 'record-contenthash-current')
})

// Another spelling of the bytes already stored is no change to the save, so the hint must not come back beside it: the box and the diff ask one rule about what counts as a change.
test('another spelling of the stored content hash keeps the hint off, because it would write nothing', () => {
	const entry: RecordEntry = { ...contenthashEntry(IPFS_BYTES), draft: 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34' }
	const rendered = row(entry)
	assert.equal(renderedText(firstWhere(rendered, 'id', 'record-contenthash-current')), '')
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'aria-describedby'), 'record-contenthash-current')
})

// The domain form is shown and entered as the name it holds: a CID in its place would be a value the reader never typed, and the box is where the settled form is visible.
test('a DNSLink value shows in the row as its name and repeats nothing below it', () => {
	const rendered = row(contenthashEntry(DNSLINK_BYTES))
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'value'), DNSLINK_TEXT)
	assert.equal(renderedText(firstWhere(rendered, 'id', 'record-contenthash-current')), '')
})

// The name typed back into that row is the bytes the resolver holds, so the box writes nothing and the line under it adds nothing either.
test('a DNSLink row whose draft is its own name is no change', () => {
	const entry: RecordEntry = { ...contenthashEntry(DNSLINK_BYTES), draft: DNSLINK_TEXT }
	assert.equal(recordEntryIsUnchanged(entry), true)
	const rendered = row(entry)
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'value'), DNSLINK_TEXT)
	assert.equal(renderedText(firstWhere(rendered, 'id', 'record-contenthash-current')), '')
})

// A value this app can read but cannot send back keeps its bytes, because a box holding the CID would refuse the whole save; the row is untouched, so the hint adds nothing either.
test('a content hash whose codec this app cannot store keeps its bytes in the box', () => {
	const rendered = row(contenthashEntry(DAG_CBOR_BYTES))
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'value'), DAG_CBOR_BYTES)
	assert.equal(renderedText(firstWhere(rendered, 'id', 'record-contenthash-current')), '')
})

test('a content hash this app cannot read keeps its bytes in the box and says so', () => {
	const rendered = row(contenthashEntry(UNKNOWN_NAMESPACE_BYTES))
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'value'), UNKNOWN_NAMESPACE_BYTES)
	assert.equal(inlineText(firstWhere(rendered, 'id', 'record-contenthash-current')), `${ON_CHAIN_PREFIX}${UNKNOWN_NAMESPACE_BYTES}. ${UNREADABLE_CONTENT_HASH_TEXT}`)
})

// The one record this app wrote in the short form is a stored value rather than a draft, so its row says it cannot be read in the same sentence as any other unreadable value and keeps the bytes beside it.
test('a content hash in the old one-byte-namespace form says it cannot be read', () => {
	const rendered = row(contenthashEntry(SHORT_NAMESPACE_BYTES))
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'value'), SHORT_NAMESPACE_BYTES)
	assert.equal(inlineText(firstWhere(rendered, 'id', 'record-contenthash-current')), `${ON_CHAIN_PREFIX}${SHORT_NAMESPACE_BYTES}. ${UNREADABLE_CONTENT_HASH_TEXT}`)
})

// A row whose record holds nothing has nothing to state, so its stored-value line prints no prefix: the one rule every labelled value line follows is that a line with nothing to state states no sentence, and the line's own box in the sheet is what keeps the row's height.
test('an unset content hash row states no sentence beside its empty box', () => {
	const rendered = row(contenthashEntry(''))
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash'), 'value'), '')
	assert.equal(inlineText(firstWhere(rendered, 'id', 'record-contenthash-current')), '')
})

// A record's account is printed the way every other account the page shows is: through the shared `addressSpan`, so the row carries the one face and the one wrap rule rather than a bare run of text that only breaks where its block says it may.
test('an address row prints its account through the shared address span', () => {
	const hint = firstWhere(row({ field: ETH_ADDRESS_FIELD, fetched: OWNER, draft: OTHER_ADDRESS }), 'id', 'record-address-60-current')
	assert.equal(inlineText(hint), `${ON_CHAIN_PREFIX}${formatAddress(OWNER)}`)
	assert.equal(renderedText(firstWhere(hint, 'class', 'panel__address')), formatAddress(OWNER))
})

// The value slot of an editable row is the stored-value line under its box: an `input` cannot hold a mark, so the row's wait is that line's whole value and the answer lands in the box's own `value` without an element being inserted.
// The Ethereum row is the harder half, because its value is an element: the address's span is on the line from the first render and holds the mark while the read runs, so the landing replaces what is inside the span.
test('an account row holds the wait inside the address span and the account lands in the box', () => {
	const loading = row(addressEntry(''), null, 'loading')
	const loaded = row(addressEntry(OWNER))

	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded), 'the row renders one tree before and after the read')
	const pending = firstWhere(loading, 'id', 'record-address-60-current')
	assert.equal(elementsWhere(pending, 'role', 'img').length, 1, 'the wait is the stored-value line\'s whole value')
	assert.equal(elementsWhere(pending, 'class', 'panel__address').length, 1, 'the span the account lands in is on the line before the account is')
	assert.equal(inlineText(pending), ON_CHAIN_PREFIX)
	assert.equal(attributeOf(firstWhere(loading, 'id', 'record-address-60'), 'disabled'), true, 'a box whose record nobody has read takes no edits')
	assert.equal(attributeOf(firstWhere(loading, 'id', 'record-address-60'), 'value'), '')

	const landed = firstWhere(loaded, 'id', 'record-address-60-current')
	assert.deepEqual(elementsWhere(landed, 'role', 'img'), [], 'the wait is the only node the landing removes')
	assert.equal(renderedText(firstWhere(landed, 'class', 'panel__address')), formatAddress(OWNER))
	assert.equal(attributeOf(firstWhere(loaded, 'id', 'record-address-60'), 'disabled'), false)
	assert.equal(attributeOf(firstWhere(loaded, 'id', 'record-address-60'), 'value'), OWNER)
})

// A text row's wait is the same line with no element of its own: the mark is the line's value, and the landed value is one run of text in its place.
test('a text row holds the wait in the same line and inserts no element', () => {
	const loading = row({ field: URL_FIELD, fetched: '', draft: '' }, null, 'loading')
	const loaded = row({ field: URL_FIELD, fetched: 'https://example.com', draft: 'https://example.com' })

	assert.deepEqual(elementSkeleton(loading), elementSkeleton(loaded))
	assert.equal(inlineText(firstWhere(loading, 'id', 'record-text-url-current')), ON_CHAIN_PREFIX)
	assert.deepEqual(elementsWhere(loading, 'role', 'img').length, 1)
	assert.deepEqual(elementsWhere(loaded, 'role', 'img'), [])
	assert.equal(inlineText(firstWhere(loaded, 'id', 'record-text-url-current')), `${ON_CHAIN_PREFIX}https://example.com`)
})

// A read the panel has not started is no round at all, so the row draws no mark and states no value: the state a wallet move leaves while a flow keeps the tab area on the page, where every value is unread and every box is shut.
// The account row keeps its address span in this state too, because the span is the element every state of that row holds the value in.
test('an unread row holds no mark and no value, and its box takes no edits', () => {
	const unread = row({ field: URL_FIELD, fetched: '', draft: '' }, null, 'unread')
	const account = row({ field: ETH_ADDRESS_FIELD, fetched: '', draft: '' }, null, 'unread')

	assert.deepEqual(elementsWhere(unread, 'role', 'img'), [])
	assert.equal(inlineText(firstWhere(unread, 'id', 'record-text-url-current')), '')
	assert.equal(attributeOf(firstWhere(unread, 'id', 'record-text-url'), 'disabled'), true)
	assert.equal(attributeOf(firstWhere(unread, 'id', 'record-text-url'), 'value'), '')
	// The account row keeps its address span and its prefix, with nothing inside the span: the element the address lands in is on the page whether or not a read is running.
	const accountLine = firstWhere(account, 'id', 'record-address-60-current')
	assert.equal(inlineText(accountLine), ON_CHAIN_PREFIX)
	assert.equal(elementsWhere(accountLine, 'class', 'panel__address').length, 1)
	assert.equal(attributeOf(firstWhere(account, 'id', 'record-address-60'), 'disabled'), true)
})
test('a send in flight disables the box without emptying it', () => {
	const rendering = viewRecordRow(actions, { entry: { field: URL_FIELD, fetched: 'https://example.com', draft: 'https://example.org' }, error: null, read: 'loaded', isSending: true })

	assert.equal(attributeOf(firstWhere(rendering, 'id', 'record-text-url'), 'disabled'), true)
	assert.equal(attributeOf(firstWhere(rendering, 'id', 'record-text-url'), 'value'), 'https://example.org')
	assert.deepEqual(elementsWhere(rendering, 'role', 'img'), [])
})

test('a refusal about a content hash draft names the box and the hint beside it', () => {
	const entry: RecordEntry = { ...contenthashEntry(IPFS_BYTES), draft: 'ipfs://nope' }
	const error: AppError = { kind: 'input', field: 'contenthash', message: NOT_A_CID_TEXT }
	const rendered = row(entry, error)
	const input = firstWhere(rendered, 'id', 'record-contenthash')
	assert.equal(attributeOf(input, 'aria-invalid'), 'true')
	assert.equal(attributeOf(input, 'aria-describedby'), 'record-contenthash-current record-contenthash-error')
	assert.equal(attributeOf(firstWhere(rendered, 'id', 'record-contenthash-error'), 'role'), 'alert')
})
