import { base58, bech32, bech32m, createBase58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '../eth/hex.js'
import type { Hex } from './addresses.js'
import { isHexBytes } from './addresses.js'
import type { Result } from '../result.js'

export type CoinAddressFormat =
	| { readonly kind: 'evm' }
	| { readonly kind: 'base58check'; readonly versions: readonly number[]; readonly bech32Prefix: string | null }
	| { readonly kind: 'solana' }
	| { readonly kind: 'hex' }

export type Coin = {
	readonly coinType: bigint
	readonly symbol: string
	readonly name: string
	readonly format: CoinAddressFormat
	// `name` is display text, so it cannot answer whether the table below knows the coin: a caller that branches on it would change behaviour the day the label is reworded.
	readonly isCurated: boolean
}

export const COIN_ETH = 60n
export const COIN_BTC = 0n
export const COIN_LTC = 2n
export const COIN_DOGE = 3n
export const COIN_SOL = 501n

// ETH first: it is the only coin the 2-argument `setAddr` overload writes.
export const CURATED_COINS: readonly Coin[] = [
	{ coinType: COIN_ETH, symbol: 'ETH', name: 'Ethereum', format: { kind: 'evm' }, isCurated: true },
	{ coinType: COIN_BTC, symbol: 'BTC', name: 'Bitcoin', format: { kind: 'base58check', versions: [0x00, 0x05], bech32Prefix: 'bc' }, isCurated: true },
	{ coinType: COIN_LTC, symbol: 'LTC', name: 'Litecoin', format: { kind: 'base58check', versions: [0x30, 0x32, 0x05], bech32Prefix: 'ltc' }, isCurated: true },
	{ coinType: COIN_DOGE, symbol: 'DOGE', name: 'Dogecoin', format: { kind: 'base58check', versions: [0x1e, 0x16], bech32Prefix: null }, isCurated: true },
	{ coinType: COIN_SOL, symbol: 'SOL', name: 'Solana', format: { kind: 'solana' }, isCurated: true },
]

export type CoinFieldError = {
	readonly kind: 'input'
	readonly field: 'address' | 'coinType'
	readonly message: string
}

// A second, text-shaped field beside `addressBytes` would be a spelling of the value that nothing validates.
export type CoinAddressBytes = {
	readonly addressBytes: Hex
}

// Every refusal about an address says what to type and leaves the coin to the closing sentence `invalidAddress` adds, so no sentence glues an article to a coin name the table supplies.
const ADDRESS_RECORD_BYTES_TEXT = 'Type an address for this coin.'

// A coin with no encoder here is written as raw bytes, and the sentence every field refusal ends on already names the coin, so this one says what to type rather than which encoder is missing.
const UNCURATED_BYTES_TEXT = 'Type the address as 0x-prefixed hex bytes. This app cannot encode an address for this coin.'

const BASE58_CHECK = createBase58check(sha256)
const MAX_COIN_TYPE = 4_294_967_295n
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const EVM_ADDRESS_BYTES = 20
const BASE58_CHECK_HASH_BYTES = 20
const BASE58_CHECK_PAYLOAD_BYTES = 21
const SOLANA_PUBLIC_KEY_BYTES = 32
// BIP-173 fixes a witness version 0 program at 20 or 32 bytes and BIP-350 lets versions 1 to 16 carry 2 to 40 bytes.
const MIN_WITNESS_PROGRAM_BYTES = 2
const MAX_WITNESS_PROGRAM_BYTES = 40
const MAX_WITNESS_VERSION = 16
const WITNESS_V0_PROGRAM_BYTES: readonly number[] = [20, 32]

// An uncurated coin type still has to be writable, so it is accepted as raw hex bytes: no encoder for that coin exists here, and guessing one would write garbage to the resolver.
export function lookupCoin(coinType: bigint): Coin {
	const curated = CURATED_COINS.find((coin) => coin.coinType === coinType)
	if (curated !== undefined) return curated
	return { coinType, symbol: `#${coinType.toString()}`, name: 'Unrecognised coin', format: { kind: 'hex' }, isCurated: false }
}

// SLIP-44 ids are uint32.
export function parseCoinType(candidate: string): Result<bigint, CoinFieldError> {
	const trimmed = candidate.trim()
	if (!/^[0-9]+$/.test(trimmed)) return invalidCoinType('Type the coin type as a whole number, such as 60 for ETH.')
	const coinType = BigInt(trimmed)
	if (coinType > MAX_COIN_TYPE) return invalidCoinType(`Type a coin type of at most ${MAX_COIN_TYPE.toString()}.`)
	return { ok: true, value: coinType }
}

export function encodeCoinAddress(coin: Coin, draft: string): Result<CoinAddressBytes, CoinFieldError> {
	const trimmed = draft.trim()
	if (trimmed.length === 0) return invalidAddress(coin, 'Type an address.')
	switch (coin.format.kind) {
		case 'evm':
			return encodeEvmAddress(coin, trimmed)
		case 'base58check':
			return encodeBase58CheckAddress(coin, coin.format, trimmed)
		case 'solana':
			return encodeSolanaAddress(coin, trimmed)
		case 'hex':
			return encodeRawBytes(coin, trimmed)
	}
}

// A draft may carry bytes rather than an address: the editor shows a stored value as hex and accepts it back unchanged, and a coin with no encoder here writes hex by definition.
// A base58check or bech32 checksum protects the text, not the bytes, so a length and, for a segwit address, the witness shape the bytes carry are what can be checked.
// The argument is untrusted text because both callers hold a draft or a write request rather than a checked value: anything that is not hex bytes is this function's own refusal, so no caller pre-checks it in words of its own.
export function decodeCoinAddress(coin: Coin, addressBytes: string): Result<Hex, CoinFieldError> {
	const lowered = addressBytes.toLowerCase()
	if (!isHexBytes(lowered)) return invalidAddress(coin, ADDRESS_RECORD_BYTES_TEXT)
	const byteLength = (lowered.length - 2) / 2
	switch (coin.format.kind) {
		case 'evm':
			if (byteLength !== EVM_ADDRESS_BYTES) {
				return invalidAddress(coin, `Type the address as ${EVM_ADDRESS_BYTES.toString()} bytes of 0x-prefixed hex. This value is ${byteLength.toString()} bytes.`)
			}
			return { ok: true, value: lowered }
		case 'solana':
			if (byteLength !== SOLANA_PUBLIC_KEY_BYTES) {
				return invalidAddress(coin, `Type a public key as ${SOLANA_PUBLIC_KEY_BYTES.toString()} bytes. This value is ${byteLength.toString()} bytes.`)
			}
			return { ok: true, value: lowered }
		case 'hex':
			if (byteLength === 0) return invalidAddress(coin, UNCURATED_BYTES_TEXT)
			return { ok: true, value: lowered }
		case 'base58check':
			if (byteLength === BASE58_CHECK_HASH_BYTES) return { ok: true, value: lowered }
			if (coin.format.bech32Prefix !== null && isWitnessAddressBytes(hexToBytes(lowered))) return { ok: true, value: lowered }
			return invalidAddress(coin, `Type a ${BASE58_CHECK_HASH_BYTES.toString()}-byte hash or a segwit program. This value is ${byteLength.toString()} bytes.`)
	}
}

// Bytes that are not a valid encoding for the coin come back as their own hex, never as a hint beside a guessed address: a wrong address is worse than an unreadable value.
export function formatCoinAddress(coinType: bigint, addressBytes: Hex): string {
	const lowered = addressBytes.toLowerCase()
	if (!isHexBytes(lowered)) return addressBytes
	const format = lookupCoin(coinType).format
	const bytes = hexToBytes(lowered)
	switch (format.kind) {
		case 'evm':
		case 'hex':
			return lowered
		case 'solana':
			return bytes.length === SOLANA_PUBLIC_KEY_BYTES ? base58.encode(bytes) : lowered
		case 'base58check':
			return formatBase58CheckAddress(format, bytes) ?? lowered
	}
}

function isWitnessAddressBytes(bytes: Uint8Array): boolean {
	const version = bytes[0]
	if (version === undefined || version > MAX_WITNESS_VERSION) return false
	const programLength = bytes.length - 1
	if (programLength < MIN_WITNESS_PROGRAM_BYTES || programLength > MAX_WITNESS_PROGRAM_BYTES) return false
	return version !== 0 || WITNESS_V0_PROGRAM_BYTES.includes(programLength)
}

// A resolver stores the hash without the version byte, so a P2SH address shows as the same hash's primary-version address; the bytes written back are the same either way, which is what the editor compares.
function formatBase58CheckAddress(format: { readonly versions: readonly number[]; readonly bech32Prefix: string | null }, bytes: Uint8Array): string | null {
	if (bytes.length === BASE58_CHECK_HASH_BYTES) {
		const version = format.versions[0]
		if (version === undefined) return null
		const payload = new Uint8Array(BASE58_CHECK_PAYLOAD_BYTES)
		payload[0] = version
		payload.set(bytes, 1)
		try {
			return BASE58_CHECK.encode(payload)
		} catch {
			return null
		}
	}
	if (format.bech32Prefix === null || !isWitnessAddressBytes(bytes)) return null
	return formatSegwitAddress(format.bech32Prefix, bytes)
}

// BIP-173 fixes bech32 for witness version 0 and BIP-350 fixes bech32m for versions 1 to 16, and a codec chosen any other way renders text no compliant decoder reads back as these bytes.
// Bytes the chosen codec refuses fall back to the hex they are (see `formatCoinAddress`) rather than to another codec's text, because a wrong address is worse than an unreadable value.
function formatSegwitAddress(prefix: string, bytes: Uint8Array): string | null {
	const version = bytes[0]
	if (version === undefined) return null
	const codec = version === 0 ? bech32 : bech32m
	try {
		return codec.encode(prefix, [version, ...codec.toWords(bytes.slice(1))])
	} catch {
		return null
	}
}

function encodeEvmAddress(coin: Coin, draft: string): Result<CoinAddressBytes, CoinFieldError> {
	const lowered = draft.toLowerCase()
	if (!EVM_ADDRESS.test(lowered) || !isHexBytes(lowered)) {
		return invalidAddress(coin, 'Type an Ethereum address as 0x followed by 40 hex characters.')
	}
	return { ok: true, value: { addressBytes: lowered } }
}

function encodeBase58CheckAddress(coin: Coin, format: { readonly versions: readonly number[]; readonly bech32Prefix: string | null }, draft: string): Result<CoinAddressBytes, CoinFieldError> {
	const lower = draft.toLowerCase()
	if (format.bech32Prefix !== null && lower.startsWith(`${format.bech32Prefix}1`)) {
		return encodeSegwitAddress(coin, format.bech32Prefix, lower)
	}

	let payload: Uint8Array
	try {
		payload = BASE58_CHECK.decode(draft)
	} catch {
		return invalidAddress(coin, 'Type a base58 address whose checksum matches. This value is not one.')
	}
	if (payload.length !== BASE58_CHECK_PAYLOAD_BYTES) {
		return invalidAddress(coin, `Type a base58 address. This one decodes to ${payload.length.toString()} bytes, and a hash is ${BASE58_CHECK_HASH_BYTES.toString()}.`)
	}
	const version = payload[0]
	if (version === undefined || !format.versions.includes(version)) {
		return invalidAddress(coin, 'Type an address of this coin. This value carries a version byte of another coin.')
	}
	return { ok: true, value: { addressBytes: bytesToHex(payload.slice(1)) } }
}

function encodeSegwitAddress(coin: Coin, prefix: string, draft: string): Result<CoinAddressBytes, CoinFieldError> {
	const program = decodeSegwitProgram(prefix, draft)
	if (program === null) return invalidAddress(coin, `Type a bech32 address with the ${prefix} prefix. This value is not one.`)
	const bytes = new Uint8Array(program.program.length + 1)
	bytes[0] = program.version
	bytes.set(program.program, 1)
	return { ok: true, value: { addressBytes: bytesToHex(bytes) } }
}

type SegwitProgram = {
	readonly version: number
	readonly program: Uint8Array
}

// A failed decode rules a candidate out rather than reporting a failure, because the version word inside the draft is what decides which codec was legitimate.
// A draft both codecs refuse is the one field error `encodeSegwitAddress` words.
function decodeSegwitProgram(prefix: string, draft: string): SegwitProgram | null {
	const codecs = [
		{ codec: bech32, isBech32m: false },
		{ codec: bech32m, isBech32m: true },
	]
	for (const { codec, isBech32m } of codecs) {
		let decoded: { readonly prefix: string; readonly words: readonly number[] }
		try {
			decoded = codec.decode(draft)
		} catch {
			continue
		}
		if (decoded.prefix !== prefix) continue
		const version = decoded.words[0]
		if (version === undefined || version < 0 || version > 16) continue
		if (version === 0 && isBech32m) continue
		if (version > 0 && !isBech32m) continue
		let program: Uint8Array
		try {
			program = codec.fromWords(decoded.words.slice(1))
		} catch {
			continue
		}
		if (version === 0 && program.length !== 20 && program.length !== 32) continue
		if (program.length < 2 || program.length > 40) continue
		return { version, program }
	}
	return null
}

function encodeSolanaAddress(coin: Coin, draft: string): Result<CoinAddressBytes, CoinFieldError> {
	let bytes: Uint8Array
	try {
		bytes = base58.decode(draft)
	} catch {
		return invalidAddress(coin, 'Type a Solana address in base58. This value is not base58.')
	}
	if (bytes.length !== 32) return invalidAddress(coin, `Type a Solana address as 32 bytes. This value is ${bytes.length.toString()} bytes.`)
	return { ok: true, value: { addressBytes: bytesToHex(bytes) } }
}

function encodeRawBytes(coin: Coin, draft: string): Result<CoinAddressBytes, CoinFieldError> {
	const lowered = draft.toLowerCase()
	if (!isHexBytes(lowered) || lowered.length === 2) {
		return invalidAddress(coin, UNCURATED_BYTES_TEXT)
	}
	return { ok: true, value: { addressBytes: lowered } }
}

function invalidAddress(coin: Coin, message: string): Result<never, CoinFieldError> {
	return { ok: false, error: { kind: 'input', field: 'address', message: `${message} This is the ${coin.symbol} record, coin type ${coin.coinType.toString()}.` } }
}

function invalidCoinType(message: string): Result<never, CoinFieldError> {
	return { ok: false, error: { kind: 'input', field: 'coinType', message } }
}
