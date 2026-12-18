import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeContenthash, encodeContenthash, IPNS_KIND_REFUSAL, storedContenthashText, UNREADABLE_CONTENT_HASH_TEXT } from '../../src/ens/contenthash.js'
import type { Hex } from '../../src/ens/addresses.js'

// The official ENS content-hash vectors, transcribed from ENS's own suites so a divergence fails here.
// The sources are `ensdomains/content-hash` at `7d5a4e0d37ed825adcc32b1a0197a55a48c62317` and `ensdomains/ensjs` at `85049b85a9365d699ddd5c8a05badbac9cd1dd2d` (both MIT), with ENSIP-7 at `6627f1f9f2816fbb44f9c39afab8f336a43e1930` (CC0) and `ensdomains/ui` at `28af0d2774a4d28132f3b3f33e714f5f42d84ccf` (BSD-2-Clause).

// The four types this app supports, in the official spellings.
const IPFS_CONTENT_HASH: Hex = '0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f'
const IPFS_CID_V0 = 'QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4'
const IPFS_CID_V1 = 'bafybeibj6lixxzqtsb45ysdjnupvqkufgdvzqbnvmhw2kf7cfkesy7r7d4'
const IPNS_RSA_CONTENT_HASH: Hex = '0xe5010172122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f'
const IPNS_RSA_CID_V1 = 'k2k4r8kgnix5x0snul9112xdpqgiwc5xmvi8ja0szfhntep2d7qv8zz3'
const IPNS_ED25519_CONTENT_HASH: Hex = '0xe50101720024080112205cbd1cc86ac20d6640795809c2a185bb2504538a2de8076da5a6971b8acb4715'
const IPNS_ED25519_PEER_ID = '12D3KooWG4NvqQVczTrWY1H2tvsJmbQf5bbA3xGYXC4FM3wWCfE4'
const IPNS_ED25519_CID_V1 = 'k51qzi5uqu5dihst24f3rp2ej4co9berxohfkxaenbq1wjty7nrd5e9xp4afx1'
const SWARM_DIGEST = 'd1de9994b4d039f6548d191eb26786769f580809256b4685ef316805265ea162'
const SWARM_CONTENT_HASH: Hex = `0xe40101fa011b20${SWARM_DIGEST}`
const DNSLINK_CONTENT_HASH: Hex = '0xe5010170000f6170702e756e69737761702e6f7267'
const DNSLINK_NAME = 'app.uniswap.org'

// The values only `ensdomains/ui` carries: a second IPFS CIDv0 beside the official one, and a second onion address.
const UI_IPFS_CID_V0 = 'QmaEBknbGT4bTQiQoe2VNgBJbRfygQGktnaW5TbuKixjYL'
const UI_IPFS_CONTENT_HASH: Hex = '0xe30101701220b0a44811601eee636e078819dd955f530ded320d7c8b7e498be00958103dc269'
// The CIDv1 `ensdomains/ui` expects `decodeContenthash` to answer for those bytes.
const UI_IPFS_CID_V1 = 'bafybeifqurebcya65zrw4b4idhozkx2tbxwtedl4rn7etc7abfmbapocne'
const UI_ONION_TEXT = '3g2upl4pq6kufc4m'
const UI_ONION_CONTENT_HASH: Hex = '0xbc0333673275706c347071366b756663346d'

// The suite's own refusal case for the ipns namespace: a bare base58 multihash whose digest is only the DNSLink name's text.
const IPNS_NOT_A_KEY_TEXT = '12uA8M8Ku8mHUumxHcu7uee'

// The official values for namespaces this app does not carry, kept here on purpose.
const UNSUPPORTED_CONTENT_HASHES: readonly Hex[] = [
	// Onion, and the second onion address only `ensdomains/ui` carries.
	'0xbc037a716b746c776934666563766f367269',
	UI_ONION_CONTENT_HASH,
	// Onion3.
	'0xbd037035336c663537716f7679757677736336786e72707079706c79337674716d376c3670636f626b6d797173696f6679657a6e667535757164',
	// Skynet, arweave, adnl and ton-storage, the two ton-storage values the suite gives the digest with and without its leading zero bytes.
	'0x90b2c60508004007fd43b74149b31aacbbf2784e874d09b086bed15fd54cacff7120cce95372',
	'0x90b2ca05cacdf63edf2e0bb4eb5711dd38b0723aca5f3c4ab62ceeb7c1110740833d4894',
	'0x90b2da0561bd855da6c07e8d1c807e880c2a9a6272011cfc2b34b2e9de32cd37ff6f4ae5',
	'0x90b2de05ffeeddccbbaa00998877665544332211ffeeddccbbaa00998877665544332211',
	'0x90b2de0500112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
	// The guard case the ensjs suite adds: a byte string that names no content hash at all.
	'0xdeadbeef',
]

// The same values typed in the form each namespace accepts, which is the encode direction of those refusals.
const UNSUPPORTED_URIS: readonly string[] = [
	'onion://zqktlwi4fecvo6ri',
	`onion://${UI_ONION_TEXT}`,
	'onion3://p53lf57qovyuvwsc6xnrppyply3vtqm7l6pcobkmyqsiofyeznfu5uqd',
	'sia://CABAB_1Dt0FJsxqsu_J4TodNCbCGvtFf1Uys_3EgzOlTcg',
	'ar://ys32Pt8uC7TrVxHdOLByOspfPEq2LO63wREHQIM9SJQ',
	'arweave://ys32Pt8uC7TrVxHdOLByOspfPEq2LO63wREHQIM9SJQ',
	'adnl://61bd855da6c07e8d1c807e880c2a9a6272011cfc2b34b2e9de32cd37ff6f4ae5',
	'tonstorage://ffeeddccbbaa00998877665544332211ffeeddccbbaa00998877665544332211',
	'tonstorage://00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
	'ton-storage://ffeeddccbbaa00998877665544332211ffeeddccbbaa00998877665544332211',
	// The suite's length guard for the same namespace, refused here for naming a namespace this app does not carry.
	'tonstorage://deadbeef',
]

function encoded(candidate: string): Hex {
	const result = encodeContenthash(candidate)
	assert.ok(result.ok, `expected ${candidate} to encode`)
	return result.value
}

function decoded(value: Hex): string {
	const result = decodeContenthash(value)
	assert.ok(result.ok, `expected ${value} to decode`)
	return result.value
}

test('the ENSIP-7 IPFS example decodes to the CIDv1 text rather than the CIDv0 one', () => {
	assert.equal(decoded(IPFS_CONTENT_HASH), `ipfs://${IPFS_CID_V1}`)
	assert.equal(storedContenthashText(IPFS_CONTENT_HASH), `ipfs://${IPFS_CID_V1}`)
})

// The official upgrade rule: a CIDv0 input reaches the same bytes as the CIDv1 that names the same content, whichever form the reader types.
test('the IPFS CIDv0 and its CIDv1 encode to the same official bytes', () => {
	assert.equal(encoded(`ipfs://${IPFS_CID_V0}`), IPFS_CONTENT_HASH)
	assert.equal(encoded(IPFS_CID_V0), IPFS_CONTENT_HASH)
	assert.equal(encoded(`ipfs://${IPFS_CID_V1}`), IPFS_CONTENT_HASH)
	assert.equal(encoded(IPFS_CID_V1), IPFS_CONTENT_HASH)
})

test('the ensdomains/ui IPFS vector encodes to its bytes and decodes to its CIDv1', () => {
	assert.equal(encoded(`ipfs://${UI_IPFS_CID_V0}`), UI_IPFS_CONTENT_HASH)
	assert.equal(encoded(UI_IPFS_CID_V0), UI_IPFS_CONTENT_HASH)
	assert.equal(decoded(UI_IPFS_CONTENT_HASH), `ipfs://${UI_IPFS_CID_V1}`)
	assert.equal(encoded(decoded(UI_IPFS_CONTENT_HASH)), UI_IPFS_CONTENT_HASH)
})

// The ED25519 key is official in both spellings: the base58 peer ID libp2p wrote first, and the libp2p-key CID that replaced it, which is base36.
test('the official ED25519 key encodes to its bytes from the peer ID and from the CIDv1', () => {
	assert.equal(encoded(`ipns://${IPNS_ED25519_PEER_ID}`), IPNS_ED25519_CONTENT_HASH)
	assert.equal(encoded(`ipns://${IPNS_ED25519_CID_V1}`), IPNS_ED25519_CONTENT_HASH)
	assert.equal(encoded(IPNS_ED25519_CID_V1), IPNS_ED25519_CONTENT_HASH, 'a bare key needs no scheme either')
	assert.equal(decoded(IPNS_ED25519_CONTENT_HASH), `ipns://${IPNS_ED25519_CID_V1}`)
})

// The legacy PeerID (RSA B58) is the vector that pins the key codec for ipns.
test('the legacy PeerID (RSA B58) encodes under the ipns namespace with the libp2p-key codec', () => {
	assert.equal(encoded(`ipns://${IPFS_CID_V0}`), IPNS_RSA_CONTENT_HASH)
	assert.equal(IPNS_RSA_CONTENT_HASH.slice(0, 10), '0xe5010172')
	assert.equal(IPFS_CONTENT_HASH.slice(0, 10), '0xe3010170', 'the same key under ipfs stays dag-pb content')
	assert.equal(decoded(IPNS_RSA_CONTENT_HASH), `ipns://${IPNS_RSA_CID_V1}`)
	assert.equal(encoded(decoded(IPNS_RSA_CONTENT_HASH)), IPNS_RSA_CONTENT_HASH)
})

// The official encoders refuse this value because a key is a public key.
test('a bare multihash whose digest is not a public key is refused as an ipns key', () => {
	const result = encodeContenthash(`ipns://${IPNS_NOT_A_KEY_TEXT}`)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.message : null, IPNS_KIND_REFUSAL)
})

// The two spellings keep their own meanings: the domain is entered as a name, and a name typed alone names no namespace, so only the URI form encodes.
test('a domain name is entered with its scheme and is refused bare', () => {
	assert.equal(encodeContenthash(DNSLINK_NAME).ok, false)
	assert.equal(encoded(`ipns://${DNSLINK_NAME}`), DNSLINK_CONTENT_HASH)
})

// The official DNSLink output is the bare domain name and this app shows the same value as the URI it takes back.
test('the official DNSLink value decodes to its domain name and encodes back to its bytes', () => {
	assert.equal(decoded(DNSLINK_CONTENT_HASH), `ipns://${DNSLINK_NAME}`)
	assert.equal(storedContenthashText(DNSLINK_CONTENT_HASH), `ipns://${DNSLINK_NAME}`)
	assert.equal(encoded(`ipns://${DNSLINK_NAME}`), DNSLINK_CONTENT_HASH)
	assert.equal(encoded(decoded(DNSLINK_CONTENT_HASH)), DNSLINK_CONTENT_HASH)
})

test('the ENSIP-7 Swarm example decodes to its digest and encodes back to its bytes', () => {
	assert.equal(decoded(SWARM_CONTENT_HASH), `bzz://${SWARM_DIGEST}`)
	assert.equal(storedContenthashText(SWARM_CONTENT_HASH), `bzz://${SWARM_DIGEST}`)
	assert.equal(encoded(`bzz://${SWARM_DIGEST}`), SWARM_CONTENT_HASH)
	assert.equal(encoded(decoded(SWARM_CONTENT_HASH)), SWARM_CONTENT_HASH)
})

// Every supported type is shown, and written, as the URI form of the value its bytes name: one round trip is what the row's save rests on.
test('every official supported value round-trips through the text form the row shows', () => {
	const supported: readonly Hex[] = [IPFS_CONTENT_HASH, UI_IPFS_CONTENT_HASH, IPNS_ED25519_CONTENT_HASH, IPNS_RSA_CONTENT_HASH, SWARM_CONTENT_HASH, DNSLINK_CONTENT_HASH]
	for (const value of supported) {
		const shown = storedContenthashText(value)
		assert.ok(shown !== null, `expected ${value} to have a text form`)
		assert.equal(encoded(shown), value)
	}
})

// The namespaces this app does not carry are refused in the one sentence the row has for a value it cannot read.
test('the official values for namespaces this app does not carry are refused', () => {
	for (const value of UNSUPPORTED_CONTENT_HASHES) {
		const result = decodeContenthash(value)
		assert.equal(result.ok, false, `expected ${value} to be refused`)
		assert.equal(result.ok === false ? result.error.message : null, UNREADABLE_CONTENT_HASH_TEXT)
		assert.equal(storedContenthashText(value), null)
	}
})

test('the URIs of the namespaces this app does not carry are refused', () => {
	for (const candidate of UNSUPPORTED_URIS) {
		const result = encodeContenthash(candidate)
		assert.equal(result.ok, false, `expected ${candidate} to be refused`)
		assert.equal(result.ok === false ? result.error.field : null, 'contenthash')
	}
})

// The guards the same suites pin: an empty value is the cleared record rather than a hash, and `0xdeadbeef` reads as neither.
test('the official guard cases are the cleared record and no content hash at all', () => {
	assert.deepEqual(decodeContenthash('0x'), { ok: true, value: '' })
	assert.equal(storedContenthashText('0xdeadbeef'), null)
})
