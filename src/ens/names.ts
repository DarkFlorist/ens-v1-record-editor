import { ens_normalize } from '@adraffy/ens-normalize'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { bytesToHex } from '../eth/hex.js'
import { ZERO_BYTES32 } from './addresses.js'
import type { Address, Hex } from './addresses.js'
import type { Result } from '../result.js'

export type Namehash = Hex

export type Tld = 'eth' | 'gwei'

export const TLD_ETH: Tld = 'eth'
export const TLD_GWEI: Tld = 'gwei'

export type NameError = {
	readonly kind: 'input'
	readonly field: 'name'
	readonly message: string
}

export type ParsedName = {
	readonly name: string
	readonly labels: readonly string[]
	readonly tld: Tld | null
	readonly secondLevelDomain: string | null
}

// ENSIP-15: normalizes case, width, and confusables, and rejects a name the registry would reject.
export function normalizeName(candidate: string): Result<string, NameError> {
	let normalized: string
	try {
		normalized = ens_normalize(candidate)
	} catch {
		return failure('That name is not a valid ENS name.')
	}
	if (normalized.length === 0) return failure('Type a name.')
	return { ok: true, value: normalized }
}

// The byte length of a label, which is what `.gwei` prices a name by: a one-byte label costs more than a five-byte one, and the count is UTF-8 bytes rather than characters (docs/RESEARCH.md, section 6).
export function labelByteLength(label: string): number {
	return new TextEncoder().encode(label).length
}

// keccak256(utf8(label)): the BaseRegistrar id component for a `.eth` name (docs/RESEARCH.md, section 4.1).
export function labelhash(label: string): Hex {
	return bytesToHex(keccak_256(utf8ToBytes(label)))
}

// EIP-137 recursive construction.
// The argument must already be normalized: two spellings of the same name hash to different nodes, so normalizing is the caller's explicit step.
export function namehash(name: string): Namehash {
	if (name.length === 0) return ZERO_BYTES32
	const labels = name.split('.')
	let node = new Uint8Array(32)
	for (const label of labels.reverse()) {
		node = keccak_256(concatBytes(node, keccak_256(utf8ToBytes(label))))
	}
	return bytesToHex(node)
}

// EIP-181: an address's reverse node is one label below `addr.reverse`, and that label is the lowercase hex address without `0x`, so one account has one reverse node whatever casing its address arrives in.
export function reverseNodeFor(address: Address): Namehash {
	return namehash(`${address.slice(2).toLowerCase()}.addr.reverse`)
}

export function parseName(candidate: string): Result<ParsedName, NameError> {
	const normalized = normalizeName(candidate)
	if (!normalized.ok) return normalized

	const name = normalized.value
	const labels = name.split('.')
	const lastLabel = labels[labels.length - 1]
	if (lastLabel === undefined || lastLabel.length === 0) return failure('That name is not a valid ENS name.')

	// `.eth` and `.gwei` are independent systems with their own base nodes (docs/RESEARCH.md, sections 4 and 6).
	const tld = lastLabel === TLD_ETH ? TLD_ETH : lastLabel === TLD_GWEI ? TLD_GWEI : null
	return {
		ok: true,
		value: {
			name,
			labels,
			tld,
			secondLevelDomain: labels.length === 2 ? name : null,
		},
	}
}

// The token id the renewal systems key on: uint256(labelhash) for `.eth`, the full namehash for `.gwei` (docs/RESEARCH.md, sections 4.1 and 6).
// The two refusals state the fact and name no surface, because the panels word their own refusals (`app/actions.ts`) and a `.gwei` subname reaches this one from the Reverse panel, which would otherwise be told a rule about renewal.
export function tokenIdFor(parsed: ParsedName): Result<bigint, NameError> {
	if (parsed.tld === null) return failure(`${parsed.name} is not a .gwei or .eth name.`)
	if (parsed.labels.length === 1) return failure(`Type a second-level name such as example.${parsed.tld}.`)
	if (parsed.secondLevelDomain === null) {
		return failure(`${parsed.name} is a subname, and this app works on a second-level name such as alice.gwei or alice.eth.`)
	}
	const label = parsed.labels[0]
	if (parsed.tld === TLD_ETH) {
		if (label === undefined) return failure(`Type a second-level name such as example.eth.`)
		return { ok: true, value: BigInt(labelhash(label)) }
	}
	return { ok: true, value: BigInt(namehash(parsed.name)) }
}

function failure(message: string): Result<never, NameError> {
	return { ok: false, error: { kind: 'input', field: 'name', message } }
}
