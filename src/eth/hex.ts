import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex as nobleBytesToHex, hexToBytes as nobleHexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import type { Hex } from '../ens/addresses.js'

export function keccak256Hex(value: Uint8Array | string): Hex {
	const input = typeof value === 'string' ? utf8ToBytes(value) : value
	return bytesToHex(keccak_256(input))
}

export function hexToBytes(hex: Hex): Uint8Array {
	return nobleHexToBytes(hex.slice(2))
}

// The leading 0x is spliced on rather than asserted, so the return type is proven by construction.
export function bytesToHex(bytes: Uint8Array): Hex {
	return `0x${nobleBytesToHex(bytes)}`
}
