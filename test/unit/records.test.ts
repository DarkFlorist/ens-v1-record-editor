import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COIN_BTC, COIN_ETH, COIN_SOL } from '../../src/ens/coins.js'
import { createRecordEntries, curatedRecordFields, diffRecords, recordEntryIsUnchanged, recordFieldKey, TEXT_RECORD_KEYS } from '../../src/ens/records.js'
import type { RecordChange, RecordEntry, RecordField, RecordRead } from '../../src/ens/records.js'

const ETH_ADDRESS = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OTHER_ADDRESS = '0x1111111111111111111111111111111111111111'
const BTC_ADDRESS = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'
const BTC_BYTES = '0x77bff20c60e522dfaa3350c39b030a5d004e839a'
const SOL_BYTES = '0x0000000000000000000000000000000000000000000000000000000000000000'
const IPFS = 'ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const IPFS_BYTES = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
// The text form the row shows for those bytes, which is the CID it names rather than the bytes themselves.
const IPFS_DISPLAY = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
// A different CID, and the bytes ENSIP-7 stores for it.
const OTHER_CID = 'ipfs://bafybeia5eyombgegdwmvfzwisveadaaok2vdjkv5rklfdmcljysjrjc4km'
const OTHER_CID_BYTES = '0xe301017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
// A resolver's value written with a longer codec varint than the codec needs: a readable encoding of the same CID, and not the bytes this app writes for it.
const NON_MINIMAL_BYTES = '0xe30101f0800012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
// The form this app wrote before it read the namespace as a varint, which is one byte short and is now a value it cannot read.
const SHORT_NAMESPACE_BYTES = '0xe3017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
const UNKNOWN_NAMESPACE_BYTES = '0xe901017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
// The bytes of a dag-cbor CID under the ipfs namespace: a value this app reads and has no encoder for.
const DAG_CBOR_BYTES = '0xe301017112209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
// The DNSLink fixture: a resolver holds a domain name as a dag-pb CID whose identity digest is the name's own text, and the row shows and takes that name.
const DNSLINK_BYTES = '0xe5010170000f6170702e756e69737761702e6f7267'
const DNSLINK_TEXT = 'ipns://app.uniswap.org'

const ETH_FIELD: RecordField = { kind: 'address', coinType: COIN_ETH }
const BTC_FIELD: RecordField = { kind: 'address', coinType: COIN_BTC }
const SOL_FIELD: RecordField = { kind: 'address', coinType: COIN_SOL }
const URL_FIELD: RecordField = { kind: 'text', key: 'url' }
const TWITTER_FIELD: RecordField = { kind: 'text', key: 'com.twitter' }
const CONTENTHASH_FIELD: RecordField = { kind: 'contenthash' }

function entry(field: RecordField, fetched: string, draft: string): RecordEntry {
	return { field, fetched, draft }
}

function changesOf(entries: readonly RecordEntry[]): readonly RecordChange[] {
	const result = diffRecords(entries)
	assert.ok(result.ok, 'expected the drafts to be valid')
	return result.value
}

function keysOf(entries: readonly RecordEntry[]): readonly string[] {
	return entries.map((candidate) => recordFieldKey(candidate.field))
}

function addressKeysOf(entries: readonly RecordEntry[]): readonly string[] {
	return keysOf(entries).filter((key) => key.startsWith('address:'))
}

test('the curated fields run addresses, text keys, then the content hash', () => {
	const keys = curatedRecordFields().map(recordFieldKey)
	assert.deepEqual(keys.slice(0, 5), ['address:60', 'address:0', 'address:2', 'address:3', 'address:501'])
	assert.deepEqual(keys.slice(5, 5 + TEXT_RECORD_KEYS.length), TEXT_RECORD_KEYS.map((key) => `text:${key}`))
	assert.equal(keys[keys.length - 1], 'contenthash')
})

test('a fetched record becomes an untouched draft', () => {
	const reads: readonly RecordRead[] = [
		{ field: ETH_FIELD, value: ETH_ADDRESS },
		{ field: URL_FIELD, value: 'https://example.com' },
		{ field: CONTENTHASH_FIELD, value: IPFS_BYTES },
	]
	const entries = createRecordEntries(reads)
	const eth = entries.find((candidate) => recordFieldKey(candidate.field) === 'address:60')
	const url = entries.find((candidate) => recordFieldKey(candidate.field) === 'text:url')
	assert.deepEqual(eth, { field: ETH_FIELD, fetched: ETH_ADDRESS, draft: ETH_ADDRESS })
	assert.deepEqual(url, { field: URL_FIELD, fetched: 'https://example.com', draft: 'https://example.com' })
	assert.equal(changesOf(entries).length, 0)
})

// Every curated coin row is listed in every state, because the set of rows is decided by the curated list and never by the answer: a coin the read answered nothing for is a row whose landed value is empty, and a row inserted on landing would push every row under it, both adders and the save control down the panel as the answer arrived.
test('every curated coin row is listed, and one the read answered nothing for holds an empty value', () => {
	const reads: readonly RecordRead[] = [
		{ field: ETH_FIELD, value: ETH_ADDRESS },
		{ field: SOL_FIELD, value: SOL_BYTES },
	]
	const entries = createRecordEntries(reads)
	assert.deepEqual(addressKeysOf(entries), ['address:60', 'address:0', 'address:2', 'address:3', 'address:501'])
	// The answers the read gave land in their own rows, and the coins it answered nothing for keep their rows holding nothing.
	const byKey = new Map(entries.map((entry) => [recordFieldKey(entry.field), entry]))
	assert.equal(byKey.get('address:60')?.fetched, ETH_ADDRESS)
	assert.equal(byKey.get('address:0')?.fetched, '')
	assert.equal(byKey.get('address:2')?.fetched, '')
	assert.equal(byKey.get('address:3')?.fetched, '')
	assert.equal(byKey.get('address:501')?.fetched, SOL_BYTES)
	// Everything the panel reads without a coin's help is listed as before.
	assert.deepEqual(keysOf(entries).filter((key) => !key.startsWith('address:')), [...TEXT_RECORD_KEYS.map((key) => `text:${key}`), 'contenthash'])
})

// A name whose read answered nothing still renders the Ethereum row and every other curated coin's, each holding nothing: the rows are the form, and no answer decides whether one exists.
test('the curated rows are listed for a name that holds no record at all', () => {
	const entries = createRecordEntries([])
	assert.deepEqual(addressKeysOf(entries), ['address:60', 'address:0', 'address:2', 'address:3', 'address:501'])
	assert.deepEqual(keysOf(entries).filter((key) => !key.startsWith('address:')), [...TEXT_RECORD_KEYS.map((key) => `text:${key}`), 'contenthash'])
})

test('an added coin row is listed while it is still empty', () => {
	const field: RecordField = { kind: 'address', coinType: 1234n }
	const entries = createRecordEntries([], [field])
	assert.deepEqual(entries[entries.length - 1], { field, fetched: '', draft: '' })
	assert.deepEqual(addressKeysOf(entries), ['address:60', 'address:0', 'address:2', 'address:3', 'address:501', 'address:1234'])
})

// The curated list and an added row can name one record, and two rows for one record are a diff that refuses the save: the curated row is the one copy of it, and the added field names that row rather than adding a second.
test('a coin added by number is one row when the curated list already names it', () => {
	const empty = createRecordEntries([], [BTC_FIELD])
	assert.deepEqual(addressKeysOf(empty), ['address:60', 'address:0', 'address:2', 'address:3', 'address:501'])
	assert.deepEqual(empty.filter((candidate) => recordFieldKey(candidate.field) === 'address:0'), [{ field: BTC_FIELD, fetched: '', draft: '' }])

	const held = createRecordEntries([{ field: BTC_FIELD, value: BTC_BYTES }], [BTC_FIELD])
	assert.deepEqual(held.filter((candidate) => recordFieldKey(candidate.field) === 'address:0'), [{ field: BTC_FIELD, fetched: BTC_BYTES, draft: BTC_BYTES }])
	assert.deepEqual(changesOf(held), [], 'one row for one record is no change to write')
})

// The row is listed on the value it was read with, so emptying it leaves the row on screen and the clear is what the save writes.
test('a row listed because it held a value survives the draft being emptied and writes the clear', () => {
	const entries = createRecordEntries([{ field: BTC_FIELD, value: BTC_BYTES }])
	assert.ok(keysOf(entries).includes('address:0'))
	const emptied = entries.map((candidate) => (recordFieldKey(candidate.field) === 'address:0' ? { ...candidate, draft: '' } : candidate))
	assert.deepEqual(changesOf(emptied), [{ field: BTC_FIELD, value: '' }])
})

test('an unchanged set writes nothing', () => {
	assert.deepEqual(changesOf([entry(URL_FIELD, 'a', 'a'), entry(ETH_FIELD, ETH_ADDRESS, ETH_ADDRESS.toUpperCase().replace('0X', '0x'))]), [])
})

test('a changed text record produces exactly that change', () => {
	assert.deepEqual(changesOf([entry(URL_FIELD, 'old', 'new'), entry(TWITTER_FIELD, '', '')]), [{ field: URL_FIELD, value: 'new' }])
})

test('clearing a text record writes an empty value', () => {
	assert.deepEqual(changesOf([entry(TWITTER_FIELD, 'alice', '')]), [{ field: TWITTER_FIELD, value: '' }])
})

test('whitespace around a draft is not a change and is not written', () => {
	assert.deepEqual(changesOf([entry(URL_FIELD, 'https://example.com', '  https://example.com \n')]), [])
	assert.deepEqual(changesOf([entry(URL_FIELD, '', '   ')]), [])
})

test('whitespace around a value another client stored is not a change either', () => {
	const stored = 'https://example.com '
	assert.deepEqual(changesOf([entry(URL_FIELD, stored, stored)]), [])
	assert.deepEqual(changesOf([entry(URL_FIELD, stored, 'https://example.com')]), [])
	assert.deepEqual(changesOf([entry(URL_FIELD, stored, ' https://example.org ')]), [{ field: URL_FIELD, value: 'https://example.org' }])
})

test('a changed multi-coin address is canonicalised to bytes', () => {
	const changes = changesOf([entry(BTC_FIELD, '', BTC_ADDRESS)])
	assert.equal(changes.length, 1)
	const change = changes[0]
	assert.ok(change !== undefined)
	assert.deepEqual(change.field, BTC_FIELD)
	assert.equal(change.value.slice(0, 2), '0x')
	assert.equal(change.value.length, 42)
})

test('a different address form for the same bytes writes nothing', () => {
	const stored = changesOf([entry(ETH_FIELD, '', OTHER_ADDRESS)])[0]
	assert.ok(stored !== undefined)
	assert.deepEqual(changesOf([entry(ETH_FIELD, stored.value, OTHER_ADDRESS.toUpperCase().replace('0X', '0x'))]), [])
})

test('clearing an address writes an empty value', () => {
	assert.deepEqual(changesOf([entry(SOL_FIELD, '0x01', '')]), [{ field: SOL_FIELD, value: '' }])
})

test('a changed content hash is stored as ENSIP-7 bytes', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, '', IPFS)]), [{ field: CONTENTHASH_FIELD, value: IPFS_BYTES }])
})

// The row is edited in the text form, so an untouched draft is the CID its bytes name and the two forms of one value have to meet in the diff.
test('a content hash row starts from the CID its stored bytes name', () => {
	const entries = createRecordEntries([{ field: CONTENTHASH_FIELD, value: IPFS_BYTES }])
	const row = entries.find((candidate) => recordFieldKey(candidate.field) === 'contenthash')
	assert.deepEqual(row, { field: CONTENTHASH_FIELD, fetched: IPFS_BYTES, draft: IPFS_DISPLAY })
	assert.deepEqual(changesOf(entries), [])
})

// A resolver can hold an encoding of a CID that this app normalises rather than the bytes this app writes for it, and re-encoding that CID is not the bytes it holds: the row the box shows must still count as untouched.
test('a stored content hash whose bytes are not the canonical encoding of their CID is not a change', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, NON_MINIMAL_BYTES, OTHER_CID)]), [])
})

test('a genuinely different CID is a change against the stored one', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, IPFS_BYTES, OTHER_CID)]), [{ field: CONTENTHASH_FIELD, value: OTHER_CID_BYTES }])
})

test('a bare CID in a draft writes the bytes it names', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, '', CID_V0)]), [{ field: CONTENTHASH_FIELD, value: IPFS_BYTES }])
})

// The raw bytes stay accepted as a draft because that is the form a stored value is copied from, and they are held to the content-hash format before anything is written.
test('a raw hex content hash draft is accepted as it stands', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, IPFS_BYTES, IPFS_BYTES)]), [])
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, '', IPFS_BYTES)]), [{ field: CONTENTHASH_FIELD, value: IPFS_BYTES }])
})

test('a content hash value this app cannot read keeps its bytes in the row', () => {
	const entries = createRecordEntries([{ field: CONTENTHASH_FIELD, value: UNKNOWN_NAMESPACE_BYTES }])
	const row = entries.find((candidate) => recordFieldKey(candidate.field) === 'contenthash')
	assert.deepEqual(row, { field: CONTENTHASH_FIELD, fetched: UNKNOWN_NAMESPACE_BYTES, draft: UNKNOWN_NAMESPACE_BYTES })
	assert.deepEqual(changesOf(entries), [])
})

// A value this app wrote before it read the namespace as a varint is now one it cannot read, and read as a stored value that is the row's own sentence rather than a save's error: the row keeps the bytes the resolver holds and the untouched record writes nothing.
test('a stored content hash in the old one-byte-namespace form keeps its bytes and is no change', () => {
	const entries = createRecordEntries([{ field: CONTENTHASH_FIELD, value: SHORT_NAMESPACE_BYTES }])
	const row = entries.find((candidate) => recordFieldKey(candidate.field) === 'contenthash')
	assert.deepEqual(row, { field: CONTENTHASH_FIELD, fetched: SHORT_NAMESPACE_BYTES, draft: SHORT_NAMESPACE_BYTES })
	assert.deepEqual(changesOf(entries), [], 'the untouched short-form record sends no transaction')
})

// A value this app can read but cannot send back keeps its bytes as well, and for a different reason: a box holding the CID would carry a draft the encoder refuses, and one such row would refuse every other row of the name's save.
test('a content hash whose codec this app cannot store keeps its bytes in the row and writes nothing', () => {
	const entries = createRecordEntries([{ field: CONTENTHASH_FIELD, value: DAG_CBOR_BYTES }])
	const row = entries.find((candidate) => recordFieldKey(candidate.field) === 'contenthash')
	assert.deepEqual(row, { field: CONTENTHASH_FIELD, fetched: DAG_CBOR_BYTES, draft: DAG_CBOR_BYTES })
	assert.deepEqual(changesOf(entries), [])
	const edited = entries.map((candidate) => (recordFieldKey(candidate.field) === 'text:url' ? { ...candidate, draft: 'https://example.com' } : candidate))
	assert.deepEqual(changesOf(edited), [{ field: URL_FIELD, value: 'https://example.com' }], 'the other rows of the same name still save')
})

test('the same CID as v0 and v1 is not a change', () => {
	const upgraded = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, IPFS_BYTES, upgraded)]), [])
})

test('clearing a content hash writes an empty value', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, IPFS_BYTES, '')]), [{ field: CONTENTHASH_FIELD, value: '' }])
})

// A DNSLink row is edited in the name its bytes hold, so the row starts from that name and the name typed back is the bytes the resolver holds rather than a change to write.
test('a DNSLink value starts from its name and its name is no change', () => {
	const entries = createRecordEntries([{ field: CONTENTHASH_FIELD, value: DNSLINK_BYTES }])
	const row = entries.find((candidate) => recordFieldKey(candidate.field) === 'contenthash')
	assert.deepEqual(row, { field: CONTENTHASH_FIELD, fetched: DNSLINK_BYTES, draft: DNSLINK_TEXT })
	assert.ok(row !== undefined, 'expected the content hash row to be listed')
	assert.equal(recordEntryIsUnchanged(row), true)
	assert.deepEqual(changesOf(entries), [], 'an untouched DNSLink row writes nothing')
})

// The other direction on an empty row: the name is accepted as it is typed and the save writes the exact bytes it names.
test('the name typed into an empty content hash row writes the DNSLink bytes', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, '', DNSLINK_TEXT)]), [{ field: CONTENTHASH_FIELD, value: DNSLINK_BYTES }])
})

// The error names the row, not the coin reader that refused the value, so the panel can put the message beside the input the draft was typed into.
test('an invalid draft is a field error, not a silent skip', () => {
	const result = diffRecords([entry(ETH_FIELD, '', 'not-an-address')])
	assert.equal(result.ok, false)
	assert.deepEqual(result.ok === false ? [result.error.kind, result.error.field] : null, ['input', 'address:60'])
})

test('an invalid content hash is a field error', () => {
	const result = diffRecords([entry(CONTENTHASH_FIELD, '', 'ipfs://nope')])
	assert.equal(result.ok, false)
	assert.deepEqual(result.ok === false ? result.error.field : null, 'contenthash')
})

// Hex bytes are how a resolver stores an address and a content hash, so the canonicaliser accepts them as the stored form and cannot check them by encoding, which is what the checks below are for.
test('hex bytes no address of the coin produces are refused instead of written', () => {
	const result = diffRecords([entry(BTC_FIELD, '', '0xdeadbeef')])
	assert.equal(result.ok, false)
	assert.deepEqual(result.ok === false ? [result.error.field, result.error.message] : null, [
		'address:0',
		'Type a 20-byte hash or a segwit program. This value is 4 bytes. This is the BTC record, coin type 0.',
	])
})

test('a hex ETH address of the wrong length is refused', () => {
	const result = diffRecords([entry(ETH_FIELD, '', '0x11111111111111111111')])
	assert.equal(result.ok, false)
	assert.deepEqual(result.ok === false ? [result.error.field, result.error.message] : null, [
		'address:60',
		'Type the address as 20 bytes of 0x-prefixed hex. This value is 10 bytes. This is the ETH record, coin type 60.',
	])
})

// `0x` is the encoded value `encodeContenthash('')` returns for a cleared record, so it is the empty record rather than a CID that failed to parse: the form's own clearing value is accepted, and neither an empty record nor an emptied one registers as a change.
test('the cleared content hash is an encoded value and not a malformed CID', () => {
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, '', '0x')]), [])
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, '0x', '')]), [])
	assert.deepEqual(changesOf([entry(CONTENTHASH_FIELD, '0x', '0x')]), [])
})

test('a malformed content hash is refused as bytes too', () => {
	const result = diffRecords([entry(CONTENTHASH_FIELD, '', '0xdeadbeef')])
	assert.equal(result.ok, false)
	assert.deepEqual(result.ok === false ? [result.error.field, result.error.message] : null, [
		'contenthash',
		'This app cannot read this content hash.',
	])
})

// The pasted hex path takes the bytes a resolver holds, so it takes the canonical form and refuses the one-byte-namespace form this app no longer reads: the refusal is the row's own sentence, raised where the bytes would otherwise be written.
test('a pasted content hash whose namespace is one byte short is refused', () => {
	const result = diffRecords([entry(CONTENTHASH_FIELD, '', SHORT_NAMESPACE_BYTES)])
	assert.equal(result.ok, false)
	assert.deepEqual(result.ok === false ? [result.error.field, result.error.message] : null, [
		'contenthash',
		'This app cannot read this content hash.',
	])
})

test('every byte form a coin produces is still writable', () => {
	// A 20-byte base58check hash, a 20-byte segwit witness program, a 32-byte Solana key, and an uncurated coin's bytes: the values a resolver holds and a draft may carry.
	assert.equal(changesOf([entry(BTC_FIELD, '', '0x00112233445566778899aabbccddeeff00112233')]).length, 1)
	assert.equal(changesOf([entry(BTC_FIELD, '', '0x00751e76e8199196d454941c45d1b3a323f1433bd6')]).length, 1)
	assert.equal(changesOf([entry(SOL_FIELD, '', '0x0000000000000000000000000000000000000000000000000000000000000000')]).length, 1)
	assert.equal(changesOf([entry({ kind: 'address', coinType: 9n }, '', '0x1234')]).length, 1)
})

test('a value the resolver already holds is compared as it is, so a row this app cannot read stays editable', () => {
	assert.deepEqual(changesOf([entry(BTC_FIELD, '0xdeadbeef', '0xdeadbeef')]), [])
	const changes = changesOf([entry(BTC_FIELD, '0xdeadbeef', BTC_ADDRESS)])
	assert.equal(changes.length, 1)
	const change = changes[0]
	assert.ok(change !== undefined)
	assert.equal(change.value.length, 42)
})

test('two rows for one record are rejected', () => {
	const result = diffRecords([entry(URL_FIELD, '', 'a'), entry(URL_FIELD, '', 'b')])
	assert.equal(result.ok, false)
})

test('a text field needs a key without surrounding spaces', () => {
	assert.equal(diffRecords([entry({ kind: 'text', key: ' url' }, '', 'a')]).ok, false)
	assert.equal(diffRecords([entry({ kind: 'text', key: '' }, '', 'a')]).ok, false)
})
