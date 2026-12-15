import { base16, base32nopad, base36, base58 } from '@scure/base'
import { bytesToHex, hexToBytes } from '../eth/hex.js'
import { isHexBytes } from './addresses.js'
import type { Hex } from './addresses.js'
import type { Result } from '../result.js'

// ENSIP-7 content hashes: the namespace is a varint, followed by the bytes that namespace holds, which is a CIDv1 for all three of them.
// `0xe3`, `0xe4` and `0xe5` all set the continuation bit, so every namespace is written as two bytes: `e3 01` is the ipfs namespace, and a value that writes one of them as a single byte is not a content hash this app reads.
// The ipns namespace holds two different things: a key, which is a CIDv1 with the libp2p-key codec, and a domain name, which is a CIDv1 with the dag-pb codec whose identity multihash is the name's own text.

const CONTENTHASH_NAMESPACE_IPFS = 0xe3
const CONTENTHASH_NAMESPACE_SWARM = 0xe4
const CONTENTHASH_NAMESPACE_IPNS = 0xe5

const CID_VERSION_1 = 0x01
const CODEC_DAG_PB = 0x70
const CODEC_LIBP2P_KEY = 0x72
const CODEC_RAW = 0x55
const CODEC_SWARM_MANIFEST = 0xfa
const MULTIHASH_IDENTITY = 0x00
const MULTIHASH_SHA2_256 = 0x12
const MULTIHASH_KECCAK_256 = 0x1b
// A key is a public key, and the two shapes libp2p writes are an ed25519 key inlined under an identity multihash — the protobuf header `08 01 12 20` then the 32-byte key, 36 bytes in all — and the sha2-256 digest of a legacy RSA key.
const ED25519_PUBLIC_KEY_PREFIX = [0x08, 0x01, 0x12, 0x20]
const ED25519_PUBLIC_KEY_BYTES = 36
const SHA2_256_DIGEST_BYTES = 32
const SWARM_HASH_BYTES = 32
// A domain name is ASCII letters, digits and hyphens in at least two dot-separated labels, each label neither opening nor closing on a hyphen: the shape keeps a value whose bytes happen to sit where a name's do from being written or shown as one.
const DOMAIN_NAME = /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/
const DOMAIN_NAME_MAX_LENGTH = 253
// The one split between a URI and a bare CID: what follows the separator is the CID, and what precedes it names the namespace.
const URI_SEPARATOR = '://'
const HEX_SWARM_HASH = /^[0-9a-fA-F]{64}$/
// A CID this app has no namespace for is refused by naming the kind the reader can send instead, in the row's own vocabulary: no byte-layout term tells the reader what to type.
export const IPFS_KIND_REFUSAL = 'This app cannot store that kind of CID. Type an ipfs:// CID for a file instead.'

// The same refusal for the ipns namespace, where a value that is neither a key nor a name has no meaning: the sentence names both forms the row takes, because a key alone is not the only thing `ipns://` accepts.
export const IPNS_KIND_REFUSAL = 'Type an IPNS key such as ipns://k51…, or a domain name such as ipns://example.com.'

// One sentence covers the byte strings this app cannot read as a CID it stores — the shapes differ, the reader can act on none of the differences, and the row's own form is what says what to type.
export const UNREADABLE_CONTENT_HASH_TEXT = 'This app cannot read this content hash.'

// The one wording for a draft that names no CID at all, shared by the two parsers that refuse it so the row cannot describe one failed parse two ways.
export const NOT_A_CID_TEXT = 'That is not a CID. Type a CID such as bafy…, or a URI carrying one.'

// A CID parsed out of bytes is refused in one of those two sentences and never in a third: a stored value is described, a typed one is corrected, and which of the two a parse is answering is its caller's question rather than the byte layout's.
type CidRefusalText = typeof UNREADABLE_CONTENT_HASH_TEXT | typeof NOT_A_CID_TEXT

export type ContenthashFieldError = {
	readonly kind: 'input'
	readonly field: 'contenthash'
	readonly message: string
}

type Cid = {
	readonly codec: number
	readonly hashCode: number
	readonly digest: Uint8Array
	readonly bytes: Uint8Array
}

type Multihash = {
	readonly hashCode: number
	readonly digest: Uint8Array
}

// A domain name is not a CID and not arbitrary text: it is the one thing the ipns namespace stores whose bytes are the reader's own name, and a value of this type exists only once the name has been checked, so the byte builder below is never handed text nothing has validated.
type DomainName = {
	readonly name: string
}

// The box takes the form a reader recognises: a bare CID, an `ipfs://`, `ipns://`, `bzz://` or `swarm://` URI (`swarm://` being the other name for `bzz://`), and the stored hex bytes, which `ens/records.ts` recognises itself before it asks this module, so those bytes never reach this encoder.
// The empty string is the cleared record: `setContenthash(node, 0x)` is how a content hash is removed, so it is an encoded value, not an error.
export function encodeContenthash(candidate: string): Result<Hex, ContenthashFieldError> {
	const trimmed = candidate.trim()
	if (trimmed.length === 0) return { ok: true, value: '0x' }

	const separator = trimmed.indexOf(URI_SEPARATOR)
	if (separator < 0) return encodeBareCid(trimmed)
	const scheme = trimmed.slice(0, separator).toLowerCase()
	const target = trimmed.slice(separator + URI_SEPARATOR.length)

	switch (scheme) {
		case 'ipfs':
			return encodeIpfsCid(target)
		case 'ipns':
			return encodeIpnsValue(target)
		case 'bzz':
		case 'swarm':
			return encodeSwarm(target)
		default:
			return failure('Type an ipfs://, ipns://, bzz:// or swarm:// URI.')
	}
}

// A bare CID names no namespace, so its codec decides: a libp2p-key CID is an IPNS key, and dag-pb or raw content is what the ipfs namespace holds, which is what a bare `bafy…` or `Qm…` is.
// A bare swarm hash stays refused because 64 hex characters are also a byte string: only a scheme says which of the two the reader means.
function encodeBareCid(text: string): Result<Hex, ContenthashFieldError> {
	const cid = parseCidText(text)
	if (!cid.ok) return cid
	if (cid.value.codec === CODEC_LIBP2P_KEY) return storedContenthash(CONTENTHASH_NAMESPACE_IPNS, cid.value.bytes)
	if (cid.value.codec !== CODEC_DAG_PB && cid.value.codec !== CODEC_RAW) return failure(IPFS_KIND_REFUSAL)
	return storedContenthash(CONTENTHASH_NAMESPACE_IPFS, cid.value.bytes)
}

function encodeIpfsCid(target: string): Result<Hex, ContenthashFieldError> {
	const cid = parseCidText(target)
	if (!cid.ok) return cid
	if (cid.value.codec !== CODEC_DAG_PB && cid.value.codec !== CODEC_RAW) return failure(IPFS_KIND_REFUSAL)
	return storedContenthash(CONTENTHASH_NAMESPACE_IPFS, cid.value.bytes)
}

// The ipns namespace takes three forms, and the value decides which one it is before the codecs are judged: a peer ID written as the bare multihash, a key written as a CID, and a domain name.
// A bare base58 value is the multihash alone, so the namespace is what surrounds it: the official tooling stores it under the libp2p-key codec, and it spells a legacy RSA peer ID (`Qm…`) the same way it spells an ED25519 one (`12D3…`), because neither carries a codec of its own.
// A bare multihash is a key only while its digest is a public key, because the same spelling also carries a domain name's text: that text is entered as the name it is, so a bare value no key recognises is refused rather than stored under the key codec.
// A value this module decodes as multibase is a CID text and never a bare peer ID, because the prefix it carries names its own alphabet, so only a value with no prefix has its multihash read as a key.
function encodeIpnsValue(target: string): Result<Hex, ContenthashFieldError> {
	if (decodeMultibase(target) === null) {
		const peerId = parseBase58Multihash(target)
		if (peerId !== null) {
			if (!isKeyMultihash(peerId)) return failure(IPNS_KIND_REFUSAL)
			return storedContenthash(CONTENTHASH_NAMESPACE_IPNS, cidBytes(CODEC_LIBP2P_KEY, peerId.hashCode, peerId.digest))
		}
	}

	const cid = parseCidText(target)
	if (cid.ok) {
		if (cid.value.codec !== CODEC_LIBP2P_KEY && cid.value.codec !== CODEC_DAG_PB) return failure(IPNS_KIND_REFUSAL)
		return storedContenthash(CONTENTHASH_NAMESPACE_IPNS, cid.value.bytes)
	}

	// A domain name is the third form: the name is stored as its own bytes inside an identity multihash, which is the body the official tooling writes for a DNSLink value and the body this module shows back as the name.
	const name = parseDomainName(target)
	if (name !== null) return storedContenthash(CONTENTHASH_NAMESPACE_IPNS, domainNameCid(name))
	return cid
}

// A swarm hash is the digest alone, so it needs the CID around it: what `bzz://` names for such a hash is a CIDv1 with the swarm-manifest codec and a keccak-256 multihash.
function encodeSwarm(target: string): Result<Hex, ContenthashFieldError> {
	const hash = target.startsWith('0x') ? target.slice(2) : target
	if (HEX_SWARM_HASH.test(hash)) {
		const manifest = swarmManifestCid(hexToBytes(`0x${hash}`))
		return storedContenthash(CONTENTHASH_NAMESPACE_SWARM, manifest)
	}
	const cid = parseCidText(target)
	if (!cid.ok) return cid
	return storedContenthash(CONTENTHASH_NAMESPACE_SWARM, cid.value.bytes)
}

// A value this module cannot interpret is reported, never replaced with a placeholder: the record editor shows what is on chain or says it cannot read it.
// The decoder reads a CID's codec without judging it, because a resolver can hold one this app has no encoder for and the editor still has to show what it is; whether that text form can be sent back is the caller's question.
export function decodeContenthash(value: Hex): Result<string, ContenthashFieldError> {
	const bytes = hexToBytes(value)
	if (bytes.length === 0) return { ok: true, value: '' }
	const namespace = readVarint(bytes, 0)
	if (namespace === null) return failure(UNREADABLE_CONTENT_HASH_TEXT)
	const body = bytes.slice(namespace.next)

	switch (namespace.value) {
		case CONTENTHASH_NAMESPACE_IPFS: {
			const cid = parseCidBytes(body, UNREADABLE_CONTENT_HASH_TEXT)
			if (!cid.ok) return cid
			return { ok: true, value: `ipfs://${base32Cid(cid.value.bytes)}` }
		}
		case CONTENTHASH_NAMESPACE_IPNS: {
			const cid = parseCidBytes(body, UNREADABLE_CONTENT_HASH_TEXT)
			if (!cid.ok) return cid
			// A dag-pb body whose multihash is an identity digest is a domain name and shows as one, which is the text form it is typed back in; every other body, a key included, shows as the base36 CID its bytes are.
			const name = domainNameOfCid(cid.value)
			if (name !== null) return { ok: true, value: `ipns://${name.name}` }
			return { ok: true, value: `ipns://${base36Cid(cid.value.bytes)}` }
		}
		case CONTENTHASH_NAMESPACE_SWARM: {
			const cid = parseCidBytes(body, UNREADABLE_CONTENT_HASH_TEXT)
			if (!cid.ok) return cid
			if (isSwarmManifestDigest(cid.value)) return { ok: true, value: `bzz://${bytesToHex(cid.value.digest).slice(2)}` }
			return { ok: true, value: `bzz://${base32Cid(cid.value.bytes)}` }
		}
		default:
			// The namespace is the value's storage detail rather than anything the reader chose, so it stays out of the sentence and every unreadable value is refused in the one wording the row's other decode failures use.
			return failure(UNREADABLE_CONTENT_HASH_TEXT)
	}
}

// The one text form of a stored record value, which the row's hint and its read-only line both ask rather than each deciding what counts as readable: empty bytes and bytes this app cannot decode are both no text form, and the caller keeps the value it holds.
export function storedContenthashText(value: string): string | null {
	if (!isHexBytes(value)) return null
	const decoded = decodeContenthash(value)
	return decoded.ok && decoded.value.length > 0 ? decoded.value : null
}

// The first refusal a URI meets names the term in full, because this is the first sentence in the encode path that can mention it and every later one says CID alone.
function parseCidText(text: string): Result<Cid, ContenthashFieldError> {
	if (text.length === 0) return failure('Type a CID (content identifier) after the scheme: this URI carries nothing after it.')
	if (/[/?#]/.test(text)) return failure('Type the CID only, without a path or a query.')

	const decoded = decodeMultibase(text)
	if (decoded !== null) return parseCidBytes(decoded, NOT_A_CID_TEXT)

	// A CIDv0 carries no multibase prefix: it is base58btc over a bare sha2-256 multihash, and it must be upgraded to CIDv1 before it can be stored (multicodec dag-pb).
	const version0 = parseBase58Multihash(text)
	if (version0 === null || version0.hashCode !== MULTIHASH_SHA2_256 || version0.digest.length !== SHA2_256_DIGEST_BYTES) return failure(NOT_A_CID_TEXT)
	const bytes = cidBytes(CODEC_DAG_PB, version0.hashCode, version0.digest)
	return { ok: true, value: { codec: CODEC_DAG_PB, hashCode: version0.hashCode, digest: version0.digest, bytes } }
}

// A bare base58 value is a multihash and nothing more — no version byte and no codec — so the namespace the reader typed supplies both, and this parse answers only the multihash it holds.
// A CIDv0 is one of those spellings, and so is a peer ID written before the text form it has today, which is why a legacy RSA key and an ED25519 one differ in their hash function rather than in their syntax.
function parseBase58Multihash(text: string): Multihash | null {
	let decoded: Uint8Array
	try {
		decoded = base58.decode(text)
	} catch {
		return null
	}
	const hashCode = readVarint(decoded, 0)
	if (hashCode === null) return null
	const hashLength = readVarint(decoded, hashCode.next)
	if (hashLength === null) return null
	if (hashLength.value !== decoded.length - hashLength.next) return null
	return { hashCode: hashCode.value, digest: decoded.slice(hashLength.next) }
}

// The one thing that turns a bare multihash into a key: an identity digest holding an inlined ed25519 key, or a sha2-256 digest of a legacy RSA key.
function isKeyMultihash(multihash: Multihash): boolean {
	if (multihash.hashCode === MULTIHASH_SHA2_256) return multihash.digest.length === SHA2_256_DIGEST_BYTES
	if (multihash.hashCode !== MULTIHASH_IDENTITY) return false
	if (multihash.digest.length !== ED25519_PUBLIC_KEY_BYTES) return false
	return ED25519_PUBLIC_KEY_PREFIX.every((byte, index) => multihash.digest[index] === byte)
}

// A multibase prefix names both the alphabet and the case it is written in, while three of the decoders here hold one case: `base32nopad` and `base16` are uppercase tables and `base36` is a lowercase one, so the body is re-cased to the table before it is decoded.
function decodeMultibase(text: string): Uint8Array | null {
	const prefix = text[0]
	const body = text.slice(1)
	if (prefix === undefined || body.length === 0) return null
	try {
		switch (prefix) {
			case 'b':
				return base32nopad.decode(body.toUpperCase())
			case 'B':
				return base32nopad.decode(body)
			case 'z':
				return base58.decode(body)
			case 'k':
				return base36.decode(body)
			case 'K':
				return base36.decode(body.toLowerCase())
			case 'f':
				return base16.decode(body.toUpperCase())
			case 'F':
				return base16.decode(body.toUpperCase())
			default:
				return null
		}
	} catch {
		return null
	}
}

// A body that does not start with version 1, runs out mid-field, or declares a digest length its bytes do not fill names no CID this app can show, so it is refused.
// A body that writes one of those fields in more bytes than the field needs is rebuilt from the values it declares, which is what lets a resolver's encoding compare equal to the CID the row shows.
function parseCidBytes(raw: Uint8Array, refusal: CidRefusalText): Result<Cid, ContenthashFieldError> {
	if (raw[0] !== CID_VERSION_1) return failure(refusal)

	const codec = readVarint(raw, 1)
	if (codec === null) return failure(refusal)
	const hashCode = readVarint(raw, codec.next)
	if (hashCode === null) return failure(refusal)
	const hashLength = readVarint(raw, hashCode.next)
	if (hashLength === null) return failure(refusal)
	if (hashLength.value !== raw.length - hashLength.next) {
		return failure(refusal)
	}

	const digest = raw.slice(hashLength.next)
	const bytes = cidBytes(codec.value, hashCode.value, digest)
	return { ok: true, value: { codec: codec.value, hashCode: hashCode.value, digest, bytes } }
}

// The name a stored body holds: only a dag-pb CID whose multihash is an identity digest is shown as one, and only while that digest is a name, because a resolver can hold any bytes at all under an identity hash.
function domainNameOfCid(cid: Cid): DomainName | null {
	if (cid.codec !== CODEC_DAG_PB || cid.hashCode !== MULTIHASH_IDENTITY) return null
	const text = asciiText(cid.digest)
	return text === null ? null : parseDomainName(text)
}

function parseDomainName(text: string): DomainName | null {
	if (text.length > DOMAIN_NAME_MAX_LENGTH || !DOMAIN_NAME.test(text)) return null
	return { name: text }
}

function domainNameCid(name: DomainName): Uint8Array {
	const digest = Uint8Array.from(name.name, (character) => character.charCodeAt(0))
	return cidBytes(CODEC_DAG_PB, MULTIHASH_IDENTITY, digest)
}

// A name is written in ASCII, so a digest holding any other byte is not one: refusing it here is what keeps a resolver's bytes from being read as a name they cannot be.
function asciiText(bytes: Uint8Array): string | null {
	for (const byte of bytes) if (byte > 0x7f) return null
	return String.fromCharCode(...bytes)
}

// A `bzz://` hash is stored as a swarm-manifest CID whose content is nothing but its keccak-256 digest, and that shape is what shows such a value as the digest the reader typed rather than as a CID.
function isSwarmManifestDigest(cid: Cid): boolean {
	return cid.codec === CODEC_SWARM_MANIFEST && cid.hashCode === MULTIHASH_KECCAK_256 && cid.digest.length === SWARM_HASH_BYTES
}

function swarmManifestCid(digest: Uint8Array): Uint8Array {
	return cidBytes(CODEC_SWARM_MANIFEST, MULTIHASH_KECCAK_256, digest)
}

// The one layout a CIDv1 has here — version, codec, multihash code, digest length, digest — written in one place, so a value this module builds and a value it rebuilds from bytes cannot disagree about the order of the fields.
function cidBytes(codec: number, hashCode: number, digest: Uint8Array): Uint8Array {
	return Uint8Array.from([
		CID_VERSION_1,
		...writeVarint(codec),
		...writeVarint(hashCode),
		...writeVarint(digest.length),
		...digest,
	])
}

type Varint = {
	readonly value: number
	readonly next: number
}

function readVarint(bytes: Uint8Array, offset: number): Varint | null {
	let value = 0
	let shift = 0
	let index = offset
	while (index < bytes.length) {
		const byte = bytes[index]
		if (byte === undefined) return null
		value += (byte & 0x7f) * 2 ** shift
		index += 1
		if ((byte & 0x80) === 0) return { value, next: index }
		shift += 7
		if (shift > 49) return null
	}
	return null
}

function writeVarint(value: number): readonly number[] {
	const out: number[] = []
	let remaining = value
	do {
		const byte = remaining % 128
		remaining = Math.floor(remaining / 128)
		out.push(remaining > 0 ? byte + 0x80 : byte)
	} while (remaining > 0)
	return out
}

function storedContenthash(namespace: number, body: Uint8Array): Result<Hex, ContenthashFieldError> {
	const prefix = Uint8Array.from(writeVarint(namespace))
	const bytes = new Uint8Array(prefix.length + body.length)
	bytes.set(prefix, 0)
	bytes.set(body, prefix.length)
	return { ok: true, value: bytesToHex(bytes) }
}

function base32Cid(bytes: Uint8Array): string {
	return `b${base32nopad.encode(bytes).toLowerCase()}`
}

function base36Cid(bytes: Uint8Array): string {
	return `k${base36.encode(bytes).toLowerCase()}`
}

function failure(message: string): Result<never, ContenthashFieldError> {
	return { ok: false, error: { kind: 'input', field: 'contenthash', message } }
}
