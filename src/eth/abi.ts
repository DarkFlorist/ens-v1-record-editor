import { createContract, decodeError } from 'micro-eth-signer/abi.js'
import type { ContractABI } from 'micro-eth-signer/abi.js'
import { ETH_RENEWER_V1, sameAddress } from '../ens/addresses.js'
import type { Address, Hex } from '../ens/addresses.js'
import { bytesToHex, hexToBytes } from './hex.js'
import { BASE_REGISTRAR_ABI, ENS_V2_ETH_REGISTRY_ABI, ETH_RENEWER_V1_ABI, GWEI_ADDR_COIN_READ_ABI, GWEI_ADDR_COIN_WRITE_ABI, GWEI_NAME_NFT_ABI, GWEI_RECORD_READ_ABI, GWEI_RECORD_WRITE_ABI, GWEI_REVERSE_ABI, MULTICALL3_ABI, NAME_WRAPPER_ABI, REGISTRY_ABI, RESOLVER_ADDR_COIN_ABI, RESOLVER_RECORD_READ_ABI, RESOLVER_SET_ADDR_ABI, RESOLVER_SET_ADDR_COIN_ABI, RESOLVER_WRITE_ABI, REVERSE_REGISTRAR_ABI, REVERSE_RESOLVER_ABI, USDC_ABI } from '../ens/abis.js'

// A function with exactly one input takes that input's value directly; two or more inputs take an object keyed by input name (docs/RESEARCH.md, section 10).
export type AbiEncoder<TValue> = {
	readonly encodeInput: (value: TValue) => Uint8Array
}

export type AbiNoArgumentEncoder = {
	readonly encodeInput: () => Uint8Array
}

export type AbiDecoder<TValue> = {
	readonly decodeOutput: (data: Uint8Array) => TValue
}

export const ethRenewerV1 = createContract(ETH_RENEWER_V1_ABI)
export const usdc = createContract(USDC_ABI)
export const baseRegistrar = createContract(BASE_REGISTRAR_ABI)
export const registry = createContract(REGISTRY_ABI)
export const ensV2Registry = createContract(ENS_V2_ETH_REGISTRY_ABI)
export const nameWrapper = createContract(NAME_WRAPPER_ABI)
export const resolverRecordRead = createContract(RESOLVER_RECORD_READ_ABI)
export const resolverAddrCoin = createContract(RESOLVER_ADDR_COIN_ABI)
export const resolverSetAddr = createContract(RESOLVER_SET_ADDR_ABI)
export const resolverSetAddrCoin = createContract(RESOLVER_SET_ADDR_COIN_ABI)
export const resolverWrite = createContract(RESOLVER_WRITE_ABI)
export const gweiNameNft = createContract(GWEI_NAME_NFT_ABI)
export const gweiRecordRead = createContract(GWEI_RECORD_READ_ABI)
export const gweiAddrCoinRead = createContract(GWEI_ADDR_COIN_READ_ABI)
export const gweiRecordWrite = createContract(GWEI_RECORD_WRITE_ABI)
export const gweiAddrCoinWrite = createContract(GWEI_ADDR_COIN_WRITE_ABI)
export const gweiReverse = createContract(GWEI_REVERSE_ABI)
export const reverseRegistrar = createContract(REVERSE_REGISTRAR_ABI)
export const reverseResolver = createContract(REVERSE_RESOLVER_ABI)
export const multicall3 = createContract(MULTICALL3_ABI)

export function encodeCall<TValue>(method: AbiEncoder<TValue>, value: TValue): Hex {
	return bytesToHex(method.encodeInput(value))
}

export function encodeCallWithoutArguments(method: AbiNoArgumentEncoder): Hex {
	return bytesToHex(method.encodeInput())
}

export function decodeResult<TValue>(method: AbiDecoder<TValue>, data: Hex): TValue {
	return method.decodeOutput(hexToBytes(data))
}

// Only `ETHRenewerV1` declares a custom error this app can name — the `PaymentTokenNotSupported(address)` it raises for a payment token it does not accept (docs/RESEARCH.md, section 2) — so every other target answers `null` and decodes `Error(string)` and `Panic(uint256)` alone.
// The target comparison goes through `sameAddress` because an address reaches this module in whatever casing its caller wrote it in, and the type admits every one of them, so a direct string comparison would miss the one target that declares a custom error.
function errorAbiFor(target: Address): ContractABI | null {
	return sameAddress(target, ETH_RENEWER_V1) ? ETH_RENEWER_V1_ABI : null
}

// The address the failed call went to has to come from the caller that holds it — the executor holds its step — because that address is what makes a declared custom error decode into a message instead of a bare selector.
export function decodeRevertReason(data: Hex, target?: Address): string | null {
	const abi = target === undefined ? null : errorAbiFor(target)
	const decoded = abi === null ? decodeError(data) : decodeError(data, abi)
	return decoded === undefined ? null : decoded.message
}
