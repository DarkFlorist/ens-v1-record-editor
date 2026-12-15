import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeContenthash, encodeContenthash, IPFS_KIND_REFUSAL, IPNS_KIND_REFUSAL, NOT_A_CID_TEXT, storedContenthashText } from '../../src/ens/contenthash.js'
import type { Hex } from '../../src/ens/addresses.js'

// The values this file writes and reads back are in the canonical ENSIP-7 form, whose namespace is a varint: `e3 01`, `e4 01` and `e5 01` are two bytes each, because all three namespace values set the continuation bit.
// Every byte string below is a fixed fixture rather than a reading from any name: the canonical ones pin the shapes this app writes, and the ones it refuses are written out because they are the shapes it must not read.

const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const CID_V0_BYTES: Hex = '0xe301017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
const CID_V0_UPGRADED = 'ipfs://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const CID_V1 = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const RAW_CID = 'bafkreie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const IPNS_KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
// The CID above with its codec swapped from dag-pb to dag-cbor: a valid CID this app has no namespace for.
const DAG_CBOR_CID = 'bafyreie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const DAG_CBOR_BYTES: Hex = '0xe301017112209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
const SWARM_HASH = 'f5909b5286d9279a1f6a23d5155ddd72bb0f28f56b6b82c32de54a6529e6b1b0'
// A `bzz://` hash is stored as the CIDv1 that names it: version 1, swarm-manifest codec, keccak-256 multihash, 32-byte digest.
const SWARM_BYTES: Hex = `0xe40101fa011b20${SWARM_HASH}`
const SWARM_CID_URI = 'bzz://bah5acgza6wijwuug3etzuh3kepkrkxo5ok5q6khvnnvyfqzn4vfgkkpgwgya'
// A DNSLink value: a dag-pb CIDv1 whose multihash is an identity hash of the domain, fifteen bytes of ASCII and no sha2 digest.
const DNSLINK_BYTES: Hex = '0xe5010170000f6170702e756e69737761702e6f7267'
const DNSLINK_TEXT = 'ipns://app.uniswap.org'
// The reference implementation's published vectors: this CIDv0 and the CIDv1 that upgrades it name one file and store one byte string.
const INTEROP_CID_V0 = 'QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4'
const INTEROP_CID_V1 = 'bafybeibj6lixxzqtsb45ysdjnupvqkufgdvzqbnvmhw2kf7cfkesy7r7d4'
const INTEROP_BYTES: Hex = '0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f'
// One CID written in every multibase prefix the box decodes: base32 lower and upper, base58btc, base36 lower and upper, and base16 lower and upper.
const MULTIBASE_SPELLINGS: readonly string[] = [
	'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34',
	'BAFYBEIE5NQV6KD3QNFJUPGVZ34WOH3OKSC3IAU6ABMYAJN7QVTF6D2HO34',
	'zdj7Wg2Qkk4mYgAkVU1kppfQ2sMGz5zPwERVpeWmxCQLDxVoC',
	'k2jmtxvacy5p64u708sn9oawhfsizpcwgk1g59ckse0h1r7a2j7d0tlr',
	'K2JMTXVACY5P64U708SN9OAWHFSIZPCWGK1G59CKSE0H1R7A2J7D0TLR',
	'f017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf',
	'F017012209D6C2BE50F706953479AB9DF2CE3EDCA90B68053C00B3004B7F0ACCBE1E8EEDF',
]
// The longest name DNS allows is 253 characters and the limit is the whole name rather than one label: the accepted value is four labels of 63 characters and one of 61, and the refused one is the same name a character longer.
const LONGEST_DOMAIN = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.')
const OVERLONG_DOMAIN = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(62)].join('.')
// A stored body whose identity digest happens to hold bytes that are not a name: `hello` is one label, and `-app.example.org` opens a label on a hyphen.
const NOT_A_NAME_HELLO: Hex = '0xe5010170000568656c6c6f'
const NOT_A_NAME_LABEL: Hex = '0xe501017000102d6170702e6578616d706c652e6f7267'
// The official suite's own refusal case for the ipns namespace: a bare base58 multihash whose digest is the DNSLink name's text, not a public key.
const NOT_A_KEY_PEER_ID = '12uA8M8Ku8mHUumxHcu7uee'

function byteLength(value: Hex): number {
	return (value.length - 2) / 2
}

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

function refused(value: Hex): void {
	const result = decodeContenthash(value)
	assert.equal(result.ok, false, `expected ${value} to be refused`)
	assert.equal(result.ok === false ? result.error.message : null, 'This app cannot read this content hash.')
}

test('a CIDv0 is upgraded to a dag-pb CIDv1 before it is stored', () => {
	assert.equal(encoded(`ipfs://${CID_V0}`), CID_V0_BYTES)
	assert.equal(decoded(CID_V0_BYTES), CID_V0_UPGRADED)
})

test('a CIDv1 in base32 encodes to the same bytes as the upgraded CIDv0', () => {
	assert.equal(encoded(`ipfs://${CID_V1}`), CID_V0_BYTES)
})

// The box takes a bare CID, so the scheme is not part of what a reader has to paste: a bare dag-pb or raw CID belongs to the ipfs namespace.
test('a bare CID encodes to the ipfs namespace', () => {
	assert.equal(encoded(CID_V1), CID_V0_BYTES)
	assert.equal(encoded(CID_V0), CID_V0_BYTES)
})

// A libp2p-key CID is an IPNS key, so its own codec is what names the namespace a bare paste belongs to.
test('a bare IPNS key encodes to the ipns namespace', () => {
	const bytes = encoded(IPNS_KEY)
	assert.equal(bytes, encoded(`ipns://${IPNS_KEY}`))
	assert.equal(bytes.slice(0, 6), '0xe501')
	assert.equal(byteLength(bytes), 42)
	assert.equal(decoded(bytes), `ipns://${IPNS_KEY}`)
})

// Multibase names an alphabet and its case: `k` is base36 written in lowercase and `K` is the same digits in uppercase, so both spellings of one key decode to the key's bytes.
test('the uppercase base36 form of a key decodes to the same bytes as the lowercase one', () => {
	const lowercase = encoded(`ipns://${IPNS_KEY}`)
	assert.equal(encoded(`ipns://${IPNS_KEY.toUpperCase()}`), lowercase)
	assert.equal(encoded(IPNS_KEY.toUpperCase()), lowercase, 'a bare uppercase key needs no scheme either')
	assert.equal(decoded(lowercase), `ipns://${IPNS_KEY}`)
})

// What each prefix names is the alphabet alone, so one CID pasted in any of them is one record value: the reader's tool decides the spelling and never the content the row stores.
test('every multibase spelling of one CID encodes to the same bytes', () => {
	for (const spelling of MULTIBASE_SPELLINGS) {
		assert.equal(encoded(spelling), CID_V0_BYTES, `${spelling} should encode to the bytes of the CID it spells`)
		assert.equal(encoded(`ipfs://${spelling}`), CID_V0_BYTES, 'the scheme changes nothing about which alphabet the CID is written in')
	}
})

// A CID of a kind neither namespace stores is answered with the sentence naming the kind that namespace does store, so the test pins the branch the reader is refused on rather than the wording.
test('a CID whose kind does not belong in the ipfs namespace is refused', () => {
	const result = encodeContenthash(DAG_CBOR_CID)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.message : null, IPFS_KIND_REFUSAL)
	assert.equal(encodeContenthash(`ipfs://${DAG_CBOR_CID}`).ok, false)
})

// The same branch in the ipns namespace, whose accepted form is an IPNS key or a domain name rather than a CID of any other kind.
test('a CID whose kind does not belong in the ipns namespace is refused', () => {
	const result = encodeContenthash(`ipns://${DAG_CBOR_CID}`)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.message : null, IPNS_KIND_REFUSAL)
})

// The ipns namespace holds a domain name as well as a key, so a bare base58 value is a key only while its digest is a public key: the suite's own case is a digest that spells the DNSLink name, which is entered as the name it is.
test('a bare base58 value whose digest is not a public key is refused as an ipns key', () => {
	const result = encodeContenthash(`ipns://${NOT_A_KEY_PEER_ID}`)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.message : null, IPNS_KIND_REFUSAL)
})

// Both spellings of one key keep working while that value is refused, which is what says the rule is the digest and not the base58 syntax around it.
test('both spellings of a key are still accepted beside that refusal', () => {
	assert.equal(encoded(`ipns://${IPNS_KEY}`), encoded(`ipns://${IPNS_KEY.toUpperCase()}`))
	assert.equal(decoded(encoded(`ipns://${IPNS_KEY.toUpperCase()}`)), `ipns://${IPNS_KEY}`)
})

// A bare 64-hex string is a byte string as well as a swarm hash, so only the URI says which one the reader meant.
test('a bare swarm hash is refused because only a bzz URI names its namespace', () => {
	const result = encodeContenthash(SWARM_HASH)
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.field : null, 'contenthash')
})

test('a bare CID carrying a path or query is refused', () => {
	assert.equal(encodeContenthash(`${CID_V1}/index.html`).ok, false)
	assert.equal(encodeContenthash(`${CID_V1}?x=1`).ok, false)
})

test('an ipns key round-trips through the ipns namespace', () => {
	const bytes = encoded(`ipns://${IPNS_KEY}`)
	assert.equal(bytes.slice(0, 6), '0xe501')
	assert.equal(decoded(bytes), `ipns://${IPNS_KEY}`)
})

test('a raw swarm hash round-trips through the swarm namespace as a CIDv1', () => {
	const bytes = encoded(`bzz://${SWARM_HASH}`)
	assert.equal(bytes, SWARM_BYTES)
	assert.equal(byteLength(bytes), 39)
	assert.equal(decoded(bytes), `bzz://${SWARM_HASH}`)
})

test('the 0x form of a swarm hash encodes the same bytes', () => {
	assert.equal(encoded(`bzz://0x${SWARM_HASH}`), SWARM_BYTES)
})

// `swarm://` is the other name this encoder takes for `bzz://`, and both spellings reach the one byte string the record stores.
test('a swarm URI encodes the same 39 bytes as a bzz URI', () => {
	const bytes = encoded(`swarm://${SWARM_HASH}`)
	assert.equal(bytes, encoded(`bzz://${SWARM_HASH}`))
	assert.equal(bytes, SWARM_BYTES)
	assert.equal(byteLength(bytes), 39)
})

test('a raw-codec CIDv1 is stored with the same shape as a dag-pb one', () => {
	const bytes = encoded(`ipfs://${RAW_CID}`)
	assert.equal(bytes.slice(0, 10), '0xe3010155')
	assert.equal(byteLength(bytes), 38)
	assert.equal(decoded(bytes), `ipfs://${RAW_CID}`)
})

test('an empty value is the cleared record', () => {
	assert.deepEqual(encodeContenthash('   '), { ok: true, value: '0x' })
	assert.deepEqual(decodeContenthash('0x'), { ok: true, value: '' })
})

// The reference implementation's own published vectors, so this encoder is pinned to the bytes another client produces for the same content rather than to its own arithmetic.
test('a published CIDv0 and the CIDv1 that upgrades it encode to the same canonical bytes', () => {
	assert.equal(encoded(`ipfs://${INTEROP_CID_V0}`), INTEROP_BYTES)
	assert.equal(encoded(`ipfs://${INTEROP_CID_V1}`), INTEROP_BYTES)
	assert.equal(byteLength(INTEROP_BYTES), 38)
	assert.equal(encoded(INTEROP_CID_V0), INTEROP_BYTES, 'a bare CIDv0 needs no scheme to reach the same bytes')
})

// The same vector read the other way, so the bytes another client wrote are what this app shows for them rather than only what it writes.
test('the published vector decodes back to the CIDv1 base32 text', () => {
	assert.equal(decoded(INTEROP_BYTES), `ipfs://${INTEROP_CID_V1}`)
	assert.equal(storedContenthashText(INTEROP_BYTES), `ipfs://${INTEROP_CID_V1}`)
})

// The one measure the byte layout is pinned by: a two-byte namespace plus the CID it holds, for every form the box takes.
test('every form the box takes encodes to its canonical length', () => {
	assert.equal(byteLength(encoded(`ipfs://${CID_V1}`)), 38)
	assert.equal(byteLength(encoded(CID_V0)), 38)
	assert.equal(byteLength(encoded(CID_V1)), 38)
	assert.equal(byteLength(encoded(`ipns://${IPNS_KEY}`)), 42)
	assert.equal(byteLength(encoded(`bzz://${SWARM_HASH}`)), 39)
	assert.equal(byteLength(encoded(SWARM_CID_URI)), 39)
	assert.equal(encoded(''), '0x')
})

// The one text form a stored value has, so a caller showing a value never re-derives the URI spelling; a value it cannot read is `null` rather than a reason the caller has nowhere to put.
test('the text form of a stored value is the URI its bytes name', () => {
	assert.equal(storedContenthashText(CID_V0_BYTES), CID_V0_UPGRADED)
	assert.equal(storedContenthashText(SWARM_BYTES), `bzz://${SWARM_HASH}`)
	assert.equal(storedContenthashText('0x'), null)
	assert.equal(storedContenthashText('0xe901017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'), null)
})

// The namespace is two bytes for every namespace this app writes, so a value that spends one of them on the digest carries no CID: the 32 bytes are the body whole, and a value whose body is a bare digest under either spelling of the swarm namespace is refused.
test('a swarm value carrying a bare digest is not readable', () => {
	const oneByteNamespace: Hex = `0xe4${SWARM_HASH}`
	assert.equal(byteLength(oneByteNamespace), 33)
	refused(oneByteNamespace)
	assert.equal(storedContenthashText(oneByteNamespace), null)

	const twoByteNamespace: Hex = `0xe401${SWARM_HASH}`
	assert.equal(byteLength(twoByteNamespace), 34)
	refused(twoByteNamespace)
	assert.equal(storedContenthashText(twoByteNamespace), null)
})

test('every text form encodes back to the bytes it was read from', () => {
	const values: readonly Hex[] = [CID_V0_BYTES, SWARM_BYTES, encoded(`ipns://${IPNS_KEY}`), encoded(SWARM_CID_URI)]
	for (const value of values) {
		const shown = storedContenthashText(value)
		assert.ok(shown !== null && shown.length > 0, `expected ${value} to have a text form`)
		assert.equal(encoded(shown), value)
	}
})

// An untouched DNSLink row is a row the save must write nothing for, which holds only if the text the row shows encodes back to the bytes it was read from.
test('a DNSLink value round-trips through its text form', () => {
	const shown = decoded(DNSLINK_BYTES)
	assert.equal(shown, DNSLINK_TEXT)
	assert.equal(encoded(shown), DNSLINK_BYTES)
})

// The domain form is a name and not arbitrary text, so every shape a name cannot take is refused before anything is stored: a path, a trailing dot, a label that opens or closes on a hyphen, a name past the 253 characters DNS allows, and a name written outside ASCII.
test('the domain form refuses what is not a domain name', () => {
	const refusals: readonly string[] = [
		'ipns://app.uniswap.org/index.html',
		'ipns://app.uniswap.org.',
		'ipns://-app.example.org',
		'ipns://app-.example.org',
		`ipns://${OVERLONG_DOMAIN}`,
		'ipns://bücher.example',
	]
	for (const candidate of refusals) {
		const result = encodeContenthash(candidate)
		assert.equal(result.ok, false, `expected ${candidate} to be refused`)
		assert.equal(result.ok === false ? result.error.field : null, 'contenthash')
	}
})

// The length rule is the one the refusal above rests on, so the longest name DNS allows is still a name: it is stored as its own bytes and shows back as the name it is.
test('a name at the 253-character limit is still a name', () => {
	assert.equal(LONGEST_DOMAIN.length, 253)
	assert.equal(OVERLONG_DOMAIN.length, 254)
	const bytes = encoded(`ipns://${LONGEST_DOMAIN}`)
	assert.equal(decoded(bytes), `ipns://${LONGEST_DOMAIN}`)
	assert.equal(encoded(decoded(bytes)), bytes)
})

// A resolver can hold any bytes at all under an identity digest, so the decoder shows a body whose digest is not a name as the CID it is rather than as text the row would refuse to take back.
test('a dag-pb identity digest that is not a name shows as its CID', () => {
	assert.equal(decoded(NOT_A_NAME_HELLO), 'ipns://k5lgqz35e8d5db')
	assert.equal(decoded(NOT_A_NAME_LABEL), 'ipns://k61manckodx39l1bjkiwmzux67bn2av')
	for (const value of [NOT_A_NAME_HELLO, NOT_A_NAME_LABEL]) assert.equal(encoded(decoded(value)), value)
	assert.equal(encodeContenthash('ipns://hello').ok, false, 'and the text it spells is not a name to enter either')
})

// The two directions are not symmetric: the decoder reads a CID's codec without judging it, because a resolver can hold one this app has no encoder for, while the encoder refuses everything outside the codecs the two namespaces carry.
// That asymmetry is why the record row's draft falls back to the stored bytes for such a value rather than to a CID the box could not send back.
test('a stored value whose codec the encoder refuses still decodes, and its text form does not round-trip', () => {
	assert.equal(decoded(DAG_CBOR_BYTES), `ipfs://${DAG_CBOR_CID}`)
	assert.equal(storedContenthashText(DAG_CBOR_BYTES), `ipfs://${DAG_CBOR_CID}`)
	assert.equal(encodeContenthash(`ipfs://${DAG_CBOR_CID}`).ok, false)
})

// A namespace of one byte, and a body that repeats the CID's version byte, are both byte strings this app does not write: the namespace is a varint of two bytes here and the CID it holds declares its own version once.
// Neither is read as the other, because doing so would mean treating a byte of the CID as the end of a namespace.
test('a value whose namespace is one byte short is not readable', () => {
	const shortNamespace: Hex = '0xe3017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
	assert.equal(byteLength(shortNamespace), 37)
	refused(shortNamespace)
})

test('a value that repeats its CID version byte is not readable', () => {
	const repeatedVersionByte: Hex = '0xe30101017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
	refused(repeatedVersionByte)
})

test('a stored 38-byte ipfs content hash decodes to the CID it names', () => {
	const stored: Hex = '0xe301017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
	assert.equal(byteLength(stored), 38)
	assert.equal(decoded(stored), 'ipfs://bafybeia5eyombgegdwmvfzwisveadaaok2vdjkv5rklfdmcljysjrjc4km')
})

test('a stored 42-byte ipns content hash decodes to its key', () => {
	const stored: Hex = '0xe5010172002408011220628be50d50f76e23972ca820621796f1fcc9fb2082bbcd1dd0cad71e761ed883'
	assert.equal(byteLength(stored), 42)
	assert.equal(decoded(stored), 'ipns://k51qzi5uqu5din0elgu5o7vgvnsaxnok7fuzavf86lb36s7i62exh0wgg7sd4z')
})

test('a stored 21-byte DNSLink content hash decodes to its domain', () => {
	assert.equal(byteLength(DNSLINK_BYTES), 21)
	assert.equal(decoded(DNSLINK_BYTES), DNSLINK_TEXT)
})

// A swarm hash keeps the text the page has always shown for it, which is the digest alone: the CID around that digest is the storage form and not what the reader typed.
test('a stored 39-byte swarm content hash decodes to its digest and re-encodes to the same bytes', () => {
	assert.equal(byteLength(SWARM_BYTES), 39)
	assert.equal(decoded(SWARM_BYTES), `bzz://${SWARM_HASH}`)
	assert.equal(encoded(decoded(SWARM_BYTES)), SWARM_BYTES)
	assert.equal(encoded(SWARM_CID_URI), SWARM_BYTES)
})

// A swarm CID of another codec is one this app did not write for a hash, so it shows as the CID it is rather than as a digest the reader never typed.
test('a swarm CID that is not a swarm-manifest digest shows as its own CID', () => {
	const dagPbSwarm: Hex = '0xe401017012209d6c2be50f706953479ab9df2ce3edca90b68053c00b3004b7f0accbe1e8eedf'
	assert.equal(decoded(dagPbSwarm), 'bzz://bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34')
})

test('a value that is neither a CID nor an ipfs, ipns, bzz or swarm URI is rejected', () => {
	for (const candidate of ['hello', 'ipfs//nope', 'http://example.com', 'ipfs://', 'bzz://xyz', 'bzz://0x1234']) {
		const result = encodeContenthash(candidate)
		assert.equal(result.ok, false, `expected ${candidate} to be rejected`)
		assert.deepEqual(result.ok === false ? result.error.field : null, 'contenthash')
	}
})

test('a CID URI carrying a path or query is rejected', () => {
	assert.equal(encodeContenthash(`ipfs://${CID_V1}/index.html`).ok, false)
	assert.equal(encodeContenthash(`ipfs://${CID_V1}?x=1`).ok, false)
})

test('a malformed CID is rejected rather than stored', () => {
	assert.equal(encodeContenthash('ipfs://Qmnotarealcidaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa').ok, false)
	assert.equal(encodeContenthash('ipfs://bafy!!').ok, false)
	assert.equal(encodeContenthash(CID_V1.slice(0, 20)).ok, false)
	assert.equal(encodeContenthash(CID_V0.slice(0, 20)).ok, false)
})

// A typed value is refused in the wording that tells the reader what to fix: the stored-value sentence is the row's own line about a value it cannot describe, so a draft that carries no complete CID is not answered with it.
test('a typed CID whose bytes carry no complete CID is refused in the input wording', () => {
	const result = encodeContenthash(CID_V1.slice(0, 20))
	assert.equal(result.ok, false)
	assert.equal(result.ok === false ? result.error.message : null, NOT_A_CID_TEXT)
})

test('a value with a broken multihash length is rejected', () => {
	assert.equal(decodeContenthash('0xe30101701220ff').ok, false)
})

test('an unknown namespace is reported instead of guessed', () => {
	const unknown: Hex = '0xe901017012201d261cc098861d9952e6c8954801800e56aa34aabd8a9651b04b4e2498a45c53'
	refused(unknown)
	assert.equal(storedContenthashText(unknown), null)
})
