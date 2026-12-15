import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ethRecordStore, gweiRecordStore, recordOwnerRead, recordReadRequest, recordStoreAddress, recordWriteProbes, recordWriteRequest } from '../../src/ens/record-store.js'
import type { RecordCall, RecordStore, RecordStoreError } from '../../src/ens/record-store.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { GWEI_NAME_NFT, ZERO_ADDRESS } from '../../src/ens/addresses.js'
import { COIN_ETH, COIN_SOL, encodeCoinAddress, lookupCoin } from '../../src/ens/coins.js'
import { namehash, parseName, tokenIdFor } from '../../src/ens/names.js'
import { CONTENT_HASH_BYTES_TEXT } from '../../src/ens/records.js'
import type { RecordChange, RecordField } from '../../src/ens/records.js'
import { bytesToHex, keccak256Hex } from '../../src/eth/hex.js'
import type { Result } from '../../src/result.js'

const NODE = namehash('vitalik.eth')
const GWEI_NODE = namehash('alice.gwei')
const TOKEN_ID = BigInt(GWEI_NODE)
// A fixture resolver address: a name answers at the resolver `Registry.resolver(node)` reports, so no module carries one.
const RESOLVER: Address = '0xf29100983e058b709f3d539b0c765937b804ac15'
const ETH_STORE = ethRecordStore(NODE, RESOLVER)
const GWEI_STORE = gweiRecordStore(GWEI_NODE)

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const SOL_ADDRESS = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const SOL_BYTES = solanaBytes()
const CONTENTHASH_BYTES: Hex = '0xe30101701220'

const ETH_ADDRESS_FIELD: RecordField = { kind: 'address', coinType: COIN_ETH }
const SOL_FIELD: RecordField = { kind: 'address', coinType: COIN_SOL }
const TEXT_FIELD: RecordField = { kind: 'text', key: 'com.twitter' }
const CONTENTHASH_FIELD: RecordField = { kind: 'contenthash' }

// The helpers below lay the ABI arguments out by hand, so a case states the calldata it expects rather than a second call to the encoder that produced it.
function word(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function addressWord(address: string): string {
	return address.slice(2).toLowerCase().padStart(64, '0')
}

function hexWord(bytesHex: Hex): string {
	const digits = bytesHex.slice(2).toLowerCase()
	return digits.padEnd(Math.ceil(digits.length / 64) * 64, '0')
}

function stringTail(value: string): string {
	const bytes = bytesToHex(new TextEncoder().encode(value))
	return word(BigInt((bytes.length - 2) / 2)) + hexWord(bytes)
}

function dynamicBytes(bytesHex: Hex): Hex {
	return `0x${word(0x20n)}${word(BigInt((bytesHex.length - 2) / 2))}${hexWord(bytesHex)}`
}

function dynamicString(value: string): Hex {
	const bytes = bytesToHex(new TextEncoder().encode(value))
	return `0x${word(0x20n)}${word(BigInt((bytes.length - 2) / 2))}${hexWord(bytes)}`
}

// The recorded literals are the check, not the signature: `0x724474cd` for `addr(uint256,uint256)` and `0xcb323d76` for `contenthash(uint256)` are what `docs/RESEARCH.md` section 13 records and section 16 measured live, and `0x308e3386` for `text(uint256,string)` is section 6's.
// `selectorOfSignature` stays beside them, so a case fails when its signature and its literal disagree, and it is the whole answer for the selectors no document records.
function selectorOfSignature(signature: string): Hex {
	return `0x${keccak256Hex(signature).slice(2, 10)}`
}

function solanaBytes(): Hex {
	const encoded = encodeCoinAddress(lookupCoin(COIN_SOL), SOL_ADDRESS)
	if (!encoded.ok) throw new Error(encoded.error.message)
	return encoded.value.addressBytes
}

function encoded(request: Result<RecordCall, RecordStoreError>): RecordCall {
	if (!request.ok) throw new Error(request.error.message)
	return request.value
}

test('a .eth store carries the node and its resolver, and answers at the resolver', () => {
	assert.deepEqual(ETH_STORE, { kind: 'eth', node: NODE, resolver: RESOLVER })
	assert.equal(recordStoreAddress(ETH_STORE), RESOLVER)
})

test('a .gwei store derives its token id from the node it was built with, and answers at NameNFT', () => {
	assert.deepEqual(GWEI_STORE, { kind: 'gwei', tokenId: BigInt(GWEI_NODE) })
	assert.equal(recordStoreAddress(GWEI_STORE), GWEI_NAME_NFT)
})

// The id a `.gwei` record is written by and the id a renewal keys on are one figure, `uint256(namehash(fullName))` (docs/RESEARCH.md, section 6.1), so a change to either derivation fails here instead of shipping two ids for one name.
test('the .gwei store and tokenIdFor derive the same token id from one name', () => {
	assert.equal(GWEI_STORE.tokenId, TOKEN_ID)
	for (const name of ['alice.gwei', 'ens.gwei']) {
		const parsed = parseName(name)
		if (!parsed.ok) throw new Error(parsed.error.message)
		const derived = tokenIdFor(parsed.value)
		if (!derived.ok) throw new Error(derived.error.message)
		assert.equal(gweiRecordStore(namehash(parsed.value.name)).tokenId, derived.value)
	}
})

// A store without a resolver would aim every read and write at the zero address, which is a call site's mistake rather than a state to carry.
test('a .eth store refuses the zero address as its resolver', () => {
	assert.throws(() => ethRecordStore(NODE, ZERO_ADDRESS))
})

type ReadCase = {
	readonly what: string
	readonly store: RecordStore
	readonly field: RecordField
	readonly signature: string
	readonly selector: Hex
	readonly to: Address
	readonly data: Hex
	readonly answer: Hex
	readonly value: string
}

const READ_CASES: readonly ReadCase[] = [
	{
		what: 'the .eth ETH address read asks addr(bytes32) of the resolver',
		store: ETH_STORE,
		field: ETH_ADDRESS_FIELD,
		signature: 'addr(bytes32)',
		selector: '0x3b3b57de',
		to: RESOLVER,
		data: `0x3b3b57de${NODE.slice(2)}`,
		answer: `0x${addressWord(WALLET)}`,
		value: WALLET,
	},
	{
		what: 'the .eth coin read asks addr(bytes32,uint256) of the resolver',
		store: ETH_STORE,
		field: SOL_FIELD,
		signature: 'addr(bytes32,uint256)',
		selector: '0xf1cb7e06',
		to: RESOLVER,
		data: `0xf1cb7e06${NODE.slice(2)}${word(COIN_SOL)}`,
		answer: dynamicBytes(SOL_BYTES),
		value: SOL_ADDRESS,
	},
	{
		what: 'the .eth text read asks text(bytes32,string) of the resolver',
		store: ETH_STORE,
		field: TEXT_FIELD,
		signature: 'text(bytes32,string)',
		selector: '0x59d1d43c',
		to: RESOLVER,
		data: `0x59d1d43c${NODE.slice(2)}${word(0x40n)}${stringTail('com.twitter')}`,
		answer: dynamicString('alice'),
		value: 'alice',
	},
	{
		what: 'the .eth contenthash read asks contenthash(bytes32) of the resolver',
		store: ETH_STORE,
		field: CONTENTHASH_FIELD,
		signature: 'contenthash(bytes32)',
		selector: '0xbc1c58d1',
		to: RESOLVER,
		data: `0xbc1c58d1${NODE.slice(2)}`,
		answer: dynamicBytes(CONTENTHASH_BYTES),
		value: CONTENTHASH_BYTES,
	},
	{
		what: 'the .gwei ETH address read asks addr(uint256,uint256) of NameNFT at coin type 60',
		store: GWEI_STORE,
		field: ETH_ADDRESS_FIELD,
		signature: 'addr(uint256,uint256)',
		selector: '0x724474cd',
		to: GWEI_NAME_NFT,
		data: `0x724474cd${word(TOKEN_ID)}${word(COIN_ETH)}`,
		answer: dynamicBytes(WALLET),
		value: WALLET,
	},
	{
		what: 'the .gwei coin read asks addr(uint256,uint256) of NameNFT at the coin type',
		store: GWEI_STORE,
		field: SOL_FIELD,
		signature: 'addr(uint256,uint256)',
		selector: '0x724474cd',
		to: GWEI_NAME_NFT,
		data: `0x724474cd${word(TOKEN_ID)}${word(COIN_SOL)}`,
		answer: dynamicBytes(SOL_BYTES),
		value: SOL_ADDRESS,
	},
	{
		what: 'the .gwei text read asks text(uint256,string) of NameNFT',
		store: GWEI_STORE,
		field: TEXT_FIELD,
		signature: 'text(uint256,string)',
		selector: '0x308e3386',
		to: GWEI_NAME_NFT,
		data: `0x308e3386${word(TOKEN_ID)}${word(0x40n)}${stringTail('com.twitter')}`,
		answer: dynamicString('alice'),
		value: 'alice',
	},
	{
		what: 'the .gwei contenthash read asks contenthash(uint256) of NameNFT',
		store: GWEI_STORE,
		field: CONTENTHASH_FIELD,
		signature: 'contenthash(uint256)',
		selector: '0xcb323d76',
		to: GWEI_NAME_NFT,
		data: `0xcb323d76${word(TOKEN_ID)}`,
		answer: dynamicBytes(CONTENTHASH_BYTES),
		value: CONTENTHASH_BYTES,
	},
]

for (const readCase of READ_CASES) {
	test(readCase.what, () => {
		assert.equal(selectorOfSignature(readCase.signature), readCase.selector)
		const request = recordReadRequest(readCase.store, readCase.field, OWNER)
		assert.equal(request.to, readCase.to)
		assert.equal(request.data, readCase.data)
		assert.equal(request.data.slice(0, 10), readCase.selector)
		assert.equal(request.decode(readCase.answer), readCase.value)
	})
}

// `resolve(uint256)` answers `ownerOf(id)` when no ETH address is set, so a read through it would show the owner as the record's value.
test('the .gwei ETH address read never asks resolve(uint256)', () => {
	const data = recordReadRequest(GWEI_STORE, ETH_ADDRESS_FIELD, null).data
	assert.equal(data.slice(0, 10), '0x724474cd')
	assert.notEqual(data.slice(0, 10), selectorOfSignature('resolve(uint256)'))
})

test('an unset ETH address reads as no value in both systems', () => {
	assert.equal(recordReadRequest(ETH_STORE, ETH_ADDRESS_FIELD, null).decode(`0x${addressWord(ZERO_ADDRESS)}`), '')
	assert.equal(recordReadRequest(GWEI_STORE, ETH_ADDRESS_FIELD, null).decode(dynamicBytes('0x')), '')
	assert.equal(recordReadRequest(GWEI_STORE, ETH_ADDRESS_FIELD, null).decode(dynamicBytes(ZERO_ADDRESS)), '')
})

// `NameNFT`'s multicoin getter answers the token owner when no ETH address record is set, so an answer equal to the owner is not a value the name holds (docs/RESEARCH.md, section 13.2).
// The correction is inside the request, so a caller cannot decode this row without handing over the owner the store asked for.
test('a .gwei ETH address that reads back as the token owner reads as unset', () => {
	const answered = dynamicBytes(OWNER)
	assert.equal(recordReadRequest(GWEI_STORE, ETH_ADDRESS_FIELD, OWNER).decode(answered), '')
	// A value that differs from the holder is the record's own, and it is left exactly as the getter answered it.
	assert.equal(recordReadRequest(GWEI_STORE, ETH_ADDRESS_FIELD, WALLET).decode(answered), OWNER)
	// The correction belongs to the `.gwei` ETH row alone: the resolver's `addr(bytes32)` has no fallback, and no other coin has one either.
	assert.equal(recordReadRequest(ETH_STORE, ETH_ADDRESS_FIELD, OWNER).decode(`0x${addressWord(OWNER)}`), OWNER)
	assert.equal(recordReadRequest(GWEI_STORE, SOL_FIELD, OWNER).decode(dynamicBytes(SOL_BYTES)), SOL_ADDRESS)
	// An owner the read could not name leaves every answer as it was, because there is nothing to compare against.
	assert.equal(recordReadRequest(GWEI_STORE, ETH_ADDRESS_FIELD, null).decode(answered), OWNER)
})

// The store says which ancillary read its answers are corrected against, so a reader asks every store the same question and needs no branch of its own.
test('the .gwei store declares the owner read its ETH answer is corrected against, and a .eth store declares none', () => {
	const ownerRead = recordOwnerRead(GWEI_STORE)
	assert.equal(ownerRead.to, GWEI_NAME_NFT)
	assert.equal(ownerRead.data, `${selectorOfSignature('ownerOf(uint256)')}${word(TOKEN_ID)}`)
	// The request decodes its own answer, so the reader never names the function that answered.
	assert.equal(ownerRead.decode(`0x${addressWord(OWNER)}`), OWNER)
	assert.equal(recordOwnerRead(ETH_STORE), null)
})

test('an unset coin, text or contenthash record reads as no value in both systems', () => {
	assert.equal(recordReadRequest(ETH_STORE, SOL_FIELD, null).decode(dynamicBytes('0x')), '')
	assert.equal(recordReadRequest(ETH_STORE, TEXT_FIELD, null).decode(dynamicString('')), '')
	assert.equal(recordReadRequest(ETH_STORE, CONTENTHASH_FIELD, null).decode(dynamicBytes('0x')), '')
	assert.equal(recordReadRequest(GWEI_STORE, SOL_FIELD, null).decode(dynamicBytes('0x')), '')
	assert.equal(recordReadRequest(GWEI_STORE, TEXT_FIELD, null).decode(dynamicString('')), '')
	assert.equal(recordReadRequest(GWEI_STORE, CONTENTHASH_FIELD, null).decode(dynamicBytes('0x')), '')
})

// A record read that answered nothing must fail the read: an answer decoded to the empty value would be indistinguishable from a record the name does not hold.
test('an answer that is not the output its function declares fails the read instead of reading as unset', () => {
	for (const store of [ETH_STORE, GWEI_STORE]) {
		for (const field of [ETH_ADDRESS_FIELD, SOL_FIELD, TEXT_FIELD, CONTENTHASH_FIELD]) {
			assert.throws(() => recordReadRequest(store, field, null).decode('0x'))
		}
	}
})

type WriteCase = {
	readonly what: string
	readonly store: RecordStore
	readonly change: RecordChange
	readonly signature: string
	readonly selector: Hex
	readonly to: Address
	readonly data: Hex
}

const WRITE_CASES: readonly WriteCase[] = [
	{
		what: 'the .eth ETH address write sends setAddr(bytes32,address) to the resolver',
		store: ETH_STORE,
		change: { field: ETH_ADDRESS_FIELD, value: WALLET },
		signature: 'setAddr(bytes32,address)',
		selector: '0xd5fa2b00',
		to: RESOLVER,
		data: `0xd5fa2b00${NODE.slice(2)}${addressWord(WALLET)}`,
	},
	{
		what: 'the .eth coin write sends setAddr(bytes32,uint256,bytes) to the resolver',
		store: ETH_STORE,
		change: { field: SOL_FIELD, value: SOL_BYTES },
		signature: 'setAddr(bytes32,uint256,bytes)',
		selector: '0x8b95dd71',
		to: RESOLVER,
		data: `0x8b95dd71${NODE.slice(2)}${word(COIN_SOL)}${word(0x60n)}${word(32n)}${hexWord(SOL_BYTES)}`,
	},
	{
		what: 'the .eth text write sends setText(bytes32,string,string) to the resolver',
		store: ETH_STORE,
		change: { field: TEXT_FIELD, value: 'alice' },
		signature: 'setText(bytes32,string,string)',
		selector: '0x10f13a8c',
		to: RESOLVER,
		data: `0x10f13a8c${NODE.slice(2)}${word(0x60n)}${word(0xa0n)}${stringTail('com.twitter')}${stringTail('alice')}`,
	},
	{
		what: 'the .eth contenthash write sends setContenthash(bytes32,bytes) to the resolver',
		store: ETH_STORE,
		change: { field: CONTENTHASH_FIELD, value: CONTENTHASH_BYTES },
		signature: 'setContenthash(bytes32,bytes)',
		selector: '0x304e6ade',
		to: RESOLVER,
		data: `0x304e6ade${NODE.slice(2)}${word(0x40n)}${word(6n)}${hexWord(CONTENTHASH_BYTES)}`,
	},
	{
		what: 'the .gwei ETH address write sends setAddr(uint256,address) to NameNFT',
		store: GWEI_STORE,
		change: { field: ETH_ADDRESS_FIELD, value: WALLET },
		signature: 'setAddr(uint256,address)',
		selector: '0xeba36dbd',
		to: GWEI_NAME_NFT,
		data: `0xeba36dbd${word(TOKEN_ID)}${addressWord(WALLET)}`,
	},
	{
		what: 'the .gwei coin write sends setAddrForCoin(uint256,uint256,bytes) to NameNFT',
		store: GWEI_STORE,
		change: { field: SOL_FIELD, value: SOL_BYTES },
		signature: 'setAddrForCoin(uint256,uint256,bytes)',
		selector: selectorOfSignature('setAddrForCoin(uint256,uint256,bytes)'),
		to: GWEI_NAME_NFT,
		data: `${selectorOfSignature('setAddrForCoin(uint256,uint256,bytes)')}${word(TOKEN_ID)}${word(COIN_SOL)}${word(0x60n)}${word(32n)}${hexWord(SOL_BYTES)}`,
	},
	{
		what: 'the .gwei text write sends setText(uint256,string,string) to NameNFT',
		store: GWEI_STORE,
		change: { field: TEXT_FIELD, value: 'alice' },
		signature: 'setText(uint256,string,string)',
		selector: '0x3fb24782',
		to: GWEI_NAME_NFT,
		data: `0x3fb24782${word(TOKEN_ID)}${word(0x60n)}${word(0xa0n)}${stringTail('com.twitter')}${stringTail('alice')}`,
	},
	{
		what: 'the .gwei contenthash write sends setContenthash(uint256,bytes) to NameNFT',
		store: GWEI_STORE,
		change: { field: CONTENTHASH_FIELD, value: CONTENTHASH_BYTES },
		signature: 'setContenthash(uint256,bytes)',
		selector: '0x88f97a67',
		to: GWEI_NAME_NFT,
		data: `0x88f97a67${word(TOKEN_ID)}${word(0x40n)}${word(6n)}${hexWord(CONTENTHASH_BYTES)}`,
	},
]

for (const writeCase of WRITE_CASES) {
	test(writeCase.what, () => {
		assert.equal(selectorOfSignature(writeCase.signature), writeCase.selector)
		const request = encoded(recordWriteRequest(writeCase.store, writeCase.change))
		assert.equal(request.to, writeCase.to)
		assert.equal(request.data, writeCase.data)
		assert.equal(request.data.slice(0, 10), writeCase.selector)
	})
}

test('a clearing value writes the zero address or empty bytes', () => {
	const ethAddress = encoded(recordWriteRequest(ETH_STORE, { field: ETH_ADDRESS_FIELD, value: '' }))
	assert.equal(ethAddress.data, `0xd5fa2b00${NODE.slice(2)}${addressWord(ZERO_ADDRESS)}`)
	const coinAddress = encoded(recordWriteRequest(GWEI_STORE, { field: SOL_FIELD, value: '' }))
	assert.equal(coinAddress.data, `${selectorOfSignature('setAddrForCoin(uint256,uint256,bytes)')}${word(TOKEN_ID)}${word(COIN_SOL)}${word(0x60n)}${word(0n)}`)
	const contenthash = encoded(recordWriteRequest(ETH_STORE, { field: CONTENTHASH_FIELD, value: '' }))
	assert.equal(contenthash.data, `0x304e6ade${NODE.slice(2)}${word(0x40n)}${word(0n)}`)
})

test('a value no setter can carry is refused with the record field and the same sentence in both systems', () => {
	const ethMessage = 'Type an Ethereum address as 0x followed by 40 hex characters.'
	assert.deepEqual(recordWriteRequest(ETH_STORE, { field: ETH_ADDRESS_FIELD, value: 'alice.eth' }), { ok: false, error: { kind: 'input', field: 'records', message: ethMessage } })
	assert.deepEqual(recordWriteRequest(GWEI_STORE, { field: ETH_ADDRESS_FIELD, value: 'alice.eth' }), { ok: false, error: { kind: 'input', field: 'records', message: ethMessage } })
	// No page draft reaches this branch: a content-hash draft goes through `canonicalRecordValue` first, which answers a CID as its bytes and refuses a URI that carries none, so the store's sentence guards a write request built from anywhere else.
	assert.deepEqual(recordWriteRequest(ETH_STORE, { field: CONTENTHASH_FIELD, value: 'ipfs://alice' }), { ok: false, error: { kind: 'input', field: 'records', message: CONTENT_HASH_BYTES_TEXT } })
	// The coin's own decoder refuses the value, so the store and the editor raise one sentence for the kind rather than one each, and it names the coin the row is about.
	assert.deepEqual(recordWriteRequest(GWEI_STORE, { field: SOL_FIELD, value: 'not hex' }), { ok: false, error: { kind: 'input', field: 'records', message: 'Type an address for this coin. This is the SOL record, coin type 501.' } })
})

test('the .eth probes ask one setter per field, each with its clearing value', () => {
	assert.deepEqual(recordWriteProbes(ETH_STORE, [ETH_ADDRESS_FIELD, SOL_FIELD, TEXT_FIELD, CONTENTHASH_FIELD]), [
		{ to: RESOLVER, data: `0xd5fa2b00${NODE.slice(2)}${addressWord(ZERO_ADDRESS)}` },
		{ to: RESOLVER, data: `0x8b95dd71${NODE.slice(2)}${word(COIN_SOL)}${word(0x60n)}${word(0n)}` },
		{ to: RESOLVER, data: `0x10f13a8c${NODE.slice(2)}${word(0x60n)}${word(0xa0n)}${stringTail('com.twitter')}${stringTail('')}` },
		{ to: RESOLVER, data: `0x304e6ade${NODE.slice(2)}${word(0x40n)}${word(0n)}` },
	])
})

test('two fields of one kind ask the one setter for the first of them', () => {
	assert.deepEqual(recordWriteProbes(ETH_STORE, [TEXT_FIELD, { kind: 'text', key: 'url' }]), [
		{ to: RESOLVER, data: `0x10f13a8c${NODE.slice(2)}${word(0x60n)}${word(0xa0n)}${stringTail('com.twitter')}${stringTail('')}` },
	])
})
