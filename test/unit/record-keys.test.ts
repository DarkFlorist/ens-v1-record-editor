import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COIN_ETH } from '../../src/ens/coins.js'
import { createRecordEntries, curatedRecordFields, parseRecordFieldKey, recordFieldKey, recordFieldLabel, recordFieldPhrase } from '../../src/ens/records.js'
import type { RecordField } from '../../src/ens/records.js'

// Solana's coin type, written here as a literal so a curated coin moving to another number fails in this file.
const SOL_COIN_TYPE = 501n

// A field key travels in a DOM input's name and comes back as the field the diff writes.

test('every curated field survives a round trip through its key', () => {
	for (const field of curatedRecordFields()) {
		const key = recordFieldKey(field)
		assert.deepEqual(parseRecordFieldKey(key), field, `expected ${key} to parse back to its field`)
	}
})

test('a custom coin type and a custom text key round-trip too', () => {
	assert.deepEqual(parseRecordFieldKey('address:1234'), { kind: 'address', coinType: 1234n })
	assert.deepEqual(parseRecordFieldKey('text:com.discord'), { kind: 'text', key: 'com.discord' })
})

test('a key that names no field is rejected rather than guessed at', () => {
	for (const key of ['', 'address', 'address:', 'address:abc', 'address:4294967296', 'text:', 'other:1', 'contenthashes']) {
		assert.equal(parseRecordFieldKey(key), null, `expected ${key} to be refused`)
	}
})

// A text row is labelled with its bare key because the group heading above it says these are text records.
test('a row label names the coin or the bare key it edits, and its phrase names the kind of record', () => {
	const eth: RecordField = { kind: 'address', coinType: COIN_ETH }
	const sol: RecordField = { kind: 'address', coinType: SOL_COIN_TYPE }
	const unknown: RecordField = { kind: 'address', coinType: 1234n }
	const twitter: RecordField = { kind: 'text', key: 'com.twitter' }
	const contenthash: RecordField = { kind: 'contenthash' }

	assert.equal(recordFieldLabel(eth), 'Ethereum address')
	assert.equal(recordFieldLabel(sol), 'Solana address')
	assert.equal(recordFieldLabel(unknown), 'Coin type 1234 address')
	assert.equal(recordFieldLabel(twitter), 'com.twitter')
	assert.equal(recordFieldLabel(contenthash), 'Content hash')

	assert.equal(recordFieldPhrase(twitter), 'com.twitter text record')
	assert.equal(recordFieldPhrase(eth), 'Ethereum address record')
	assert.equal(recordFieldPhrase(contenthash), 'Content hash record')
})

test('extra fields follow the curated ones, so an added row keeps its place', () => {
	const discord: RecordField = { kind: 'text', key: 'com.discord' }
	const customCoin: RecordField = { kind: 'address', coinType: 1234n }
	const extra: readonly RecordField[] = [discord, customCoin]
	const entries = createRecordEntries([{ field: discord, value: 'alice' }], extra)
	const keys = entries.map((entry) => recordFieldKey(entry.field))
	assert.deepEqual(keys.slice(keys.length - 2), ['text:com.discord', 'address:1234'])
	const added = entries[entries.length - 2]
	assert.deepEqual(added, { field: { kind: 'text', key: 'com.discord' }, fetched: 'alice', draft: 'alice' })
	assert.deepEqual(entries[entries.length - 1], { field: { kind: 'address', coinType: 1234n }, fetched: '', draft: '' })
})
