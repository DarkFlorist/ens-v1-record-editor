import type { Result } from '../result.js'

export type Address = `0x${string}`
export type Hex = `0x${string}`

// Ethereum mainnet is the only chain this app talks to: every address below belongs to it, and every read and write is made against it.
export const CHAIN_ID = 1n

// Defined once here because the grace-period arithmetic below and the date display in `ui/format.ts` both count in days.
export const SECONDS_PER_DAY = 86_400n

// The last second a four-digit UTC year names: 9999-12-31T23:59:59Z.
// `ens/reads.ts` rejects a read past it and `ui/format.ts` refuses to format one past it, so neither can disagree with the other about a date it cannot show.
export const MAX_TIMESTAMP_SECONDS = 253_402_300_799n

export const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000'
export const ZERO_BYTES32: Hex = '0x0000000000000000000000000000000000000000000000000000000000000000'

// Every row below is recorded in docs/RESEARCH.md with its verified-on date.
// ETHRenewerV1 replaced the removed ETHRegistrarController as the `.eth` renewal entrypoint on 27 Oct 2026 (docs/RESEARCH.md, sections 1 and 2).
export const ETH_RENEWER_V1: Address = '0x56c447f308f463a01121c41e72b0e7e7557fcb68'

// The only payment token the `.eth` renewal path accepts (docs/RESEARCH.md, section 3).
export const USDC: Address = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
export const USDC_DECIMALS = 6
export const ETH_DECIMALS = 18

export const BASE_REGISTRAR: Address = '0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85'
export const REGISTRY: Address = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e'
export const NAME_WRAPPER: Address = '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401'

// The ENSv1 reverse registrar a wallet calls to set its own primary name: `setName(string)` is authorised on `msg.sender` alone, so there is no signature and no approval, and the registrar points the reverse node's resolver at `defaultResolver()` in the same transaction.
export const ENS_V1_REVERSE_REGISTRAR: Address = '0xa58e81fe9b61b5c3fe2afd33cf304c454abfc7cb'

// The separate `.gwei` / GNS system (docs/RESEARCH.md, section 6).
export const GWEI_NAME_NFT: Address = '0x9d51d507bc7264d4fe8ad1cf7fe191933a0a81d6'

// The `.gwei` grace period is hardcoded in NameNFT, so it cannot be read from the contract.
export const GWEI_GRACE_PERIOD_SECONDS = 7776000n

// ENSv2's `.eth` registry, the registry the ENSv2 root reports for `eth`, read for the migration check alone (docs/RESEARCH.md, section 17): no ENSv2 resolver, record or registration is read or written here.
// The checksummed address is `0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2`; it is stored lowercase like every other address in this file, and `formatAddress` is what displays it checksummed.
export const ENS_V2_ETH_REGISTRY: Address = '0xf60aba43e1f7f3dab1186ff03b561401c9df85e2'

export const MULTICALL3: Address = '0xca11bde05977b3631167028862be2a173976ca11'

export type AddressError = {
	readonly field: 'address'
	readonly message: string
}

export function isAddress(candidate: unknown): candidate is Address {
	return typeof candidate === 'string' && /^0x[0-9a-fA-F]{40}$/.test(candidate)
}

export function isHexBytes(candidate: unknown): candidate is Hex {
	return typeof candidate === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(candidate)
}

// Addresses are lowercase in state, types, and calldata, and checksummed only for display by `formatAddress`, so ingest lowers here and comparison goes through `sameAddress`.
export function parseAddress(candidate: unknown): Result<Address, AddressError> {
	const lowered = typeof candidate === 'string' ? candidate.toLowerCase() : null
	if (lowered === null || !isAddress(lowered)) {
		return { ok: false, error: { field: 'address', message: 'That is not an Ethereum address.' } }
	}
	return { ok: true, value: lowered }
}

export function sameAddress(left: Address, right: Address): boolean {
	return left.toLowerCase() === right.toLowerCase()
}
