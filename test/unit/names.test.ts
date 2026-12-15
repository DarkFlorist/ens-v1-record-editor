import assert from 'node:assert/strict'
import { test } from 'node:test'
import { concatBytes } from '@noble/hashes/utils.js'
import { hexToBytes, keccak256Hex } from '../../src/eth/hex.js'
import { ZERO_BYTES32 } from '../../src/ens/addresses.js'
import { labelByteLength, labelhash, namehash, normalizeName, parseName, reverseNodeFor, tokenIdFor } from '../../src/ens/names.js'
import type { Namehash, ParsedName } from '../../src/ens/names.js'

// The `eth` and `gwei` nodes below are the values docs/RESEARCH.md records as read on-chain, so a match here means the local EIP-137 implementation agrees with mainnet.
// The remaining namehashes are re-derived from the construction and cross-checked against the composition of their parts.

function composedNamehash(parent: string, label: string): Namehash {
	return keccak256Hex(concatBytes(hexToBytes(namehash(parent)), hexToBytes(labelhash(label))))
}

function parsed(candidate: string): ParsedName {
	const result = parseName(candidate)
	if (!result.ok) throw new Error(`${candidate} should parse: ${result.error.message}`)
	return result.value
}

test('the empty name hashes to the zero node', () => {
	assert.equal(namehash(''), ZERO_BYTES32)
})

test('namehash("eth") matches the node read on-chain', () => {
	assert.equal(namehash('eth'), '0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae')
})

test('namehash("gwei") matches the node read on-chain', () => {
	assert.equal(namehash('gwei'), '0xcca9c7f2dbe2808af0de2982fc84314bfa68a82a6a60ad5cd757f91a233d7d7f')
})

test('namehash("addr.reverse") is the reverse TLD node docs/RESEARCH.md records', () => {
	assert.equal(namehash('addr.reverse'), '0x91d1777781884d03a6757a803996e38de2a42967fb37eeaca72729271025a9e2')
})

test('namehash("foo.eth") matches the EIP-137 vector', () => {
	assert.equal(namehash('foo.eth'), '0xde9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f')
})

test('a namehash is the keccak256 of its parent node and its label hash', () => {
	assert.equal(namehash('foo.eth'), composedNamehash('eth', 'foo'))
})

test('namehash("a.b.c") is derived recursively from its labels', () => {
	assert.equal(namehash('a.b.c'), '0x257d8d183501fdaabc229b5b3b63dc77d8dc3685dc5623e91f472e7f2e443c5a')
	assert.equal(namehash('a.b.c'), composedNamehash('b.c', 'a'))
})

test('ens.eth composes the eth node with labelhash("ens")', () => {
	assert.equal(namehash('ens.eth'), '0x4e34d3a81dc3a20f71bbdf2160492ddaa17ee7e5523757d47153379c13cb46df')
	assert.equal(namehash('ens.eth'), composedNamehash('eth', 'ens'))
})

// An account's reverse node is one label below the reverse TLD, and its label is the lowercase hex address without `0x`, so one account has one reverse node whatever casing its address arrives in.
test('an address reverse node is one label below addr.reverse, in lowercase hex', () => {
	const address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
	assert.equal(reverseNodeFor(address), composedNamehash('addr.reverse', '70997970c51812dc3a010c7d01b50e0d17dc79c8'))
})

test('labelhash("ens") is keccak256 over the utf8 label', () => {
	assert.equal(labelhash('ens'), '0x5cee339e13375638553bdf5a6e36ba80fb9f6a4f0783680884d92b558aa471da')
	assert.equal(labelhash('ens'), keccak256Hex('ens'))
})

test('a multi-byte label hashes over its utf8 bytes', () => {
	assert.equal(labelhash('ö'), keccak256Hex('ö'))
	const result = tokenIdFor(parsed('ö.eth'))
	assert.equal(result.ok, true)
	if (!result.ok) return
	assert.equal(result.value, BigInt(labelhash('ö')))
})

test('parseName normalizes case before splitting labels', () => {
	const name = parsed('FOO.ETH')
	assert.equal(name.name, 'foo.eth')
	assert.deepEqual(name.labels, ['foo', 'eth'])
	assert.equal(name.tld, 'eth')
	assert.equal(name.secondLevelDomain, 'foo.eth')
})

test('parseName rejects a name the registry would reject', () => {
	const result = parseName('foo..eth')
	assert.equal(result.ok, false)
})

test('parseName rejects an empty name', () => {
	const result = parseName('')
	assert.equal(result.ok, false)
})

test('normalizeName returns the ENSIP-15 form', () => {
	const result = normalizeName('FOO.ETH')
	assert.deepEqual(result, { ok: true, value: 'foo.eth' })
})

test('.eth and .gwei are separate TLDs with separate token ids', () => {
	const eth = parsed('ens.eth')
	const gwei = parsed('ens.gwei')
	assert.equal(eth.tld, 'eth')
	assert.equal(gwei.tld, 'gwei')

	const ethId = tokenIdFor(eth)
	const gweiId = tokenIdFor(gwei)
	assert.equal(ethId.ok, true)
	assert.equal(gweiId.ok, true)
	if (!ethId.ok || !gweiId.ok) return
	assert.equal(ethId.value, BigInt(labelhash('ens')))
	assert.equal(gweiId.value, BigInt(namehash('ens.gwei')))
	assert.notEqual(ethId.value, gweiId.value)
})

test('tokenIdFor a .eth name is uint256(labelhash) of its label', () => {
	const result = tokenIdFor(parsed('vitalik.eth'))
	assert.equal(result.ok, true)
	if (!result.ok) return
	assert.equal(result.value, BigInt(labelhash('vitalik')))
})

test('tokenIdFor a .gwei name is uint256(namehash) of the full name', () => {
	assert.equal(namehash('foo.gwei'), '0xb92dce5da819e477d6cf383bf7816cb68383d27b87cbd687f9fcab9d91a9aef0')
	assert.equal(namehash('foo.gwei'), composedNamehash('gwei', 'foo'))
	const result = tokenIdFor(parsed('foo.gwei'))
	assert.equal(result.ok, true)
	if (!result.ok) return
	assert.equal(result.value, BigInt(namehash('foo.gwei')))
})

test('a .eth token id is the label hash, not the namehash of the full name', () => {
	const result = tokenIdFor(parsed('ens.eth'))
	assert.equal(result.ok, true)
	if (!result.ok) return
	assert.notEqual(result.value, BigInt(namehash('ens.eth')))
})

test('tokenIdFor rejects a subname', () => {
	const result = tokenIdFor(parsed('sub.foo.eth'))
	assert.equal(result.ok, false)
	if (result.ok) return
	assert.equal(result.error.message, 'sub.foo.eth is a subname, and this app works on a second-level name such as alice.gwei or alice.eth.')
})

// A name outside the two systems, and a subname, state the fact and name no surface: each panel refuses a foreign TLD in its own sentence, and a `.gwei` subname reaches this refusal from the Reverse panel.
test('tokenIdFor rejects an unsupported TLD', () => {
	const result = tokenIdFor(parsed('foo.com'))
	assert.equal(result.ok, false)
	if (result.ok) return
	assert.equal(result.error.message, 'foo.com is not a .gwei or .eth name.')
})

test('tokenIdFor rejects a bare TLD', () => {
	const result = tokenIdFor(parsed('eth'))
	assert.equal(result.ok, false)
})

test('labelByteLength counts UTF-8 bytes, which is what .gwei prices a label by', () => {
	assert.equal(labelByteLength('a'), 1)
	assert.equal(labelByteLength('ens'), 3)
	assert.equal(labelByteLength('unicode'), 7)
	assert.equal(labelByteLength('😀'), 4)
})

// Hostile labels: ENSIP-15 decides which of them name a name at all, and whatever it accepts is hashed in the form it returned, never the text that arrived.
const ZERO_WIDTH_SPACE = '\u200B'
const RIGHT_TO_LEFT_OVERRIDE = '\u202E'

test('a label carrying a bidi control character is rejected', () => {
	assert.equal(normalizeName(`a${RIGHT_TO_LEFT_OVERRIDE}b.eth`).ok, false)
	assert.equal(parseName(`a${RIGHT_TO_LEFT_OVERRIDE}b.eth`).ok, false)
})

test('a label carrying a zero-width character is hashed without it', () => {
	const name = parsed(`exa${ZERO_WIDTH_SPACE}mple.eth`)
	assert.equal(name.name, 'example.eth')
	assert.deepEqual(name.labels, ['example', 'eth'])
	const id = tokenIdFor(name)
	assert.equal(id.ok, true)
	if (!id.ok) return
	assert.equal(id.value, BigInt(keccak256Hex('example')))
	assert.notEqual(id.value, BigInt(keccak256Hex(`exa${ZERO_WIDTH_SPACE}mple`)))
})

test('a label made only of invisible characters is rejected rather than left empty', () => {
	assert.equal(normalizeName(`${ZERO_WIDTH_SPACE}.eth`).ok, false)
	assert.equal(parseName(`${ZERO_WIDTH_SPACE}.eth`).ok, false)
})

test('a name with leading or trailing whitespace is rejected', () => {
	assert.equal(parseName(' example.eth').ok, false)
	assert.equal(parseName('example.eth ').ok, false)
})

test('an inner dot makes a third label, and a subname is not renewable', () => {
	const name = parsed('a.b.eth')
	assert.deepEqual(name.labels, ['a', 'b', 'eth'])
	assert.equal(name.tld, 'eth')
	assert.equal(name.secondLevelDomain, null)
	const id = tokenIdFor(name)
	assert.equal(id.ok, false)
	if (id.ok) return
	assert.match(id.error.message, /subname/)
})

test('a mixed-case .eth name is hashed in its lower-case form', () => {
	const name = parsed('ExAmPle.EtH')
	assert.equal(name.name, 'example.eth')
	assert.deepEqual(name.labels, ['example', 'eth'])
	assert.equal(namehash(name.name), composedNamehash('eth', 'example'))
	const id = tokenIdFor(name)
	assert.equal(id.ok, true)
	if (!id.ok) return
	assert.equal(id.value, BigInt(keccak256Hex('example')))
})
