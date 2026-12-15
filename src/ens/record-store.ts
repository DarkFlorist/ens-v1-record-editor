import { decodeResult, encodeCall, gweiAddrCoinRead, gweiAddrCoinWrite, gweiRecordRead, gweiRecordWrite, gweiNameNft, resolverAddrCoin, resolverRecordRead, resolverSetAddr, resolverSetAddrCoin, resolverWrite } from '../eth/abi.js'
import { bytesToHex, hexToBytes } from '../eth/hex.js'
import type { Result } from '../result.js'
import type { Address, Hex } from './addresses.js'
import { GWEI_NAME_NFT, ZERO_ADDRESS, isAddress, isHexBytes, sameAddress } from './addresses.js'
import { COIN_ETH, decodeCoinAddress, formatCoinAddress, lookupCoin } from './coins.js'
import type { Namehash } from './names.js'
import { CONTENT_HASH_BYTES_TEXT } from './records.js'
import type { RecordChange, RecordField } from './records.js'

// The record store is the one module that knows which contract answers a record read or write and how that contract keys the record.
// `.eth` keys one by the `bytes32` node and answers at whatever resolver the name points at; `.gwei` keys one by the token id and answers at `NameNFT` itself, which is its own record store with no registry to ask (docs/RESEARCH.md, section 6).
// Tier 2: every input is an argument, every answer is a value, and nothing here reads, sends, or knows a clock.
export type RecordStore =
	| { readonly kind: 'eth'; readonly node: Namehash; readonly resolver: Address }
	| { readonly kind: 'gwei'; readonly tokenId: bigint }

export type EthRecordStore = Extract<RecordStore, { readonly kind: 'eth' }>
export type GweiRecordStore = Extract<RecordStore, { readonly kind: 'gwei' }>

export type RecordCall = {
	readonly to: Address
	readonly data: Hex
}

// A read request carries its own decoding because the two stores answer the ETH address record in different Solidity types: an `address` from the `.eth` resolver's `addr(bytes32)`, and bytes from `NameNFT`'s multicoin getter.
// A caller that decoded for itself would have to know which contract answered, which is the fact this module hides.
// `decode` throws on an answer that is not the output its function declares, so an answer that never arrived is a failed read rather than an unset record.
export type RecordReadRequest = RecordCall & {
	readonly decode: (answer: Hex) => string
}

// What a later read compares a store against to know it is still the store the values came from: an `.eth` store is the resolver the registry pointed at when it was built, and a `.gwei` store is `NameNFT` itself, which no lookup can repoint.
export type RecordStoreIdentity =
	| { readonly kind: 'fixed' }
	| { readonly kind: 'resolver'; readonly node: Namehash; readonly resolver: Address }

// This store's own error type for a value no setter can carry; the caller that holds a form maps it into its own channel (docs/STYLE.md, section 7.5).
export type RecordStoreError = {
	readonly kind: 'input'
	readonly field: 'records'
	readonly message: string
}

// An `.eth` store is a node and the resolver the registry reports for it, and a store without a resolver would be a store whose every read and write is aimed at the zero address: that is a programming error at the call site rather than a value to carry, so it stops here.
export function ethRecordStore(node: Namehash, resolver: Address): EthRecordStore {
	if (sameAddress(resolver, ZERO_ADDRESS)) throw new Error(`A .eth record store needs the resolver its records live at, and ${ZERO_ADDRESS} is no resolver.`)
	return { kind: 'eth', node, resolver }
}

// The token id is `uint256(namehash(fullName))` (docs/RESEARCH.md, section 6.1), which is the name's node read as an integer, so this store derives it from the node rather than taking a second figure a caller could leave disagreeing with it; the store keeps that id and no node.
// `tokenIdFor` answers the same id from a parsed name and cannot answer it from a node, so a caller that already hashed the name hands the node over here.
export function gweiRecordStore(nameNode: Namehash): GweiRecordStore {
	return { kind: 'gwei', tokenId: BigInt(nameNode) }
}

export function recordStoreAddress(store: RecordStore): Address {
	return store.kind === 'eth' ? store.resolver : GWEI_NAME_NFT
}

export function recordStoreIdentity(store: RecordStore): RecordStoreIdentity {
	return store.kind === 'eth' ? { kind: 'resolver', node: store.node, resolver: store.resolver } : { kind: 'fixed' }
}

// The token owner is an argument because a `.gwei` ETH address answer is corrected against it, and the correction is inside the answer rather than a second function a caller could forget: a reader that performed the owner read and then decoded the rows without it would show the token owner as an address record.
// `null` is an owner the read could not name — `ownerOf` reverts for an id no token holds — and it leaves every answer as the getter gave it, because there is nothing to compare against.
export function recordReadRequest(store: RecordStore, field: RecordField, tokenOwner: Address | null): RecordReadRequest {
	return store.kind === 'eth' ? ethReadRequest(store.node, store.resolver, field) : gweiReadRequest(store.tokenId, field, tokenOwner)
}

// The one read a store needs beside its records, because the answer it corrects cannot be judged without it: `.gwei`'s ETH getter shares `ownerOf`'s fallback, and a resolver has none.
// It is a read request like every other, so the reader performs and decodes it without knowing which contract answers or in what Solidity type.
// The `.gwei` write-permission read asks for this one too rather than encoding `ownerOf` itself, so the token-owner call is written here once.
// A `.gwei` store always has that read, so its overload answers without the absence a resolver's store carries.
export function recordOwnerRead(store: GweiRecordStore): RecordReadRequest
export function recordOwnerRead(store: RecordStore): RecordReadRequest | null
export function recordOwnerRead(store: RecordStore): RecordReadRequest | null {
	if (store.kind !== 'gwei') return null
	return { to: GWEI_NAME_NFT, data: encodeCall(gweiNameNft.ownerOf, store.tokenId), decode: (answer) => decodeResult(gweiNameNft.ownerOf, answer) }
}

export function recordWriteRequest(store: RecordStore, change: RecordChange): Result<RecordCall, RecordStoreError> {
	return store.kind === 'eth' ? ethWriteRequest(store.node, store.resolver, change) : gweiWriteRequest(store.tokenId, change)
}

// The `.eth` store answers one probe per setter the fields need, each carrying the clearing value the resolver accepts from this wallet: a resolver authorises per node, and each setter is its own function that can be guarded on its own, so a resolver that accepts `setText` says nothing about `setAddr`.
// Only an `.eth` store is asked: a `.gwei` write permission is holding the token, an approval on the token is not a permission to write, and a dry run there would also refuse a name inside its grace period with the wrong reason attached, so no `.gwei` store reaches this function.
export function recordWriteProbes(store: EthRecordStore, fields: readonly RecordField[]): readonly RecordCall[] {
	const nodeBytes = hexToBytes(store.node)
	const probes = new Map<string, Hex>()
	for (const field of fields) {
		switch (field.kind) {
			case 'address':
				if (field.coinType === COIN_ETH) {
					if (!probes.has('setAddr')) probes.set('setAddr', encodeCall(resolverSetAddr.setAddr, { node: nodeBytes, address: ZERO_ADDRESS }))
					break
				}
				if (!probes.has('setAddrCoin')) {
					probes.set('setAddrCoin', encodeCall(resolverSetAddrCoin.setAddr, { node: nodeBytes, coinType: field.coinType, addressBytes: new Uint8Array() }))
				}
				break
			case 'text':
				if (!probes.has('setText')) probes.set('setText', encodeCall(resolverWrite.setText, { node: nodeBytes, key: field.key, value: '' }))
				break
			case 'contenthash':
				if (!probes.has('setContenthash')) probes.set('setContenthash', encodeCall(resolverWrite.setContenthash, { node: nodeBytes, hash: new Uint8Array() }))
				break
		}
	}
	return [...probes.values()].map((data) => ({ to: store.resolver, data }))
}

function ethReadRequest(node: Namehash, resolver: Address, field: RecordField): RecordReadRequest {
	const nodeBytes = hexToBytes(node)
	switch (field.kind) {
		case 'address': {
			if (field.coinType === COIN_ETH) {
				const data = encodeCall(resolverRecordRead.addr, nodeBytes)
				return { to: resolver, data, decode: (answer) => addressRecordValue(decodeResult(resolverRecordRead.addr, answer)) }
			}
			const coinType = field.coinType
			const data = encodeCall(resolverAddrCoin.addr, { node: nodeBytes, coinType })
			return { to: resolver, data, decode: (answer) => coinRecordValue(coinType, decodeResult(resolverAddrCoin.addr, answer)) }
		}
		case 'text': {
			const key = field.key
			const data = encodeCall(resolverRecordRead.text, { node: nodeBytes, key })
			return { to: resolver, data, decode: (answer) => decodeResult(resolverRecordRead.text, answer) }
		}
		case 'contenthash': {
			const data = encodeCall(resolverRecordRead.contenthash, nodeBytes)
			return { to: resolver, data, decode: (answer) => bytesRecordValue(decodeResult(resolverRecordRead.contenthash, answer)) }
		}
	}
}

// `NameNFT` has no single-argument `addr(uint256)`, so the ETH record is read through the multicoin getter at coin type 60 as well.
// `resolve(uint256)` is not the read because the fallback is the whole of what it adds; the getter shares that fallback, so its answer is corrected against the token owner here, inside the request, rather than by the caller that performed the owner read (docs/RESEARCH.md, section 13.2).
function gweiReadRequest(tokenId: bigint, field: RecordField, tokenOwner: Address | null): RecordReadRequest {
	switch (field.kind) {
		case 'address': {
			const coinType = field.coinType
			const data = encodeCall(gweiAddrCoinRead.addr, { id: tokenId, coinType })
			return { to: GWEI_NAME_NFT, data, decode: (answer) => withoutOwnerFallback(coinType, coinRecordValue(coinType, decodeResult(gweiAddrCoinRead.addr, answer)), tokenOwner) }
		}
		case 'text': {
			const key = field.key
			const data = encodeCall(gweiRecordRead.text, { id: tokenId, key })
			return { to: GWEI_NAME_NFT, data, decode: (answer) => decodeResult(gweiRecordRead.text, answer) }
		}
		case 'contenthash': {
			const data = encodeCall(gweiRecordRead.contenthash, tokenId)
			return { to: GWEI_NAME_NFT, data, decode: (answer) => bytesRecordValue(decodeResult(gweiRecordRead.contenthash, answer)) }
		}
	}
}

// `NameNFT`'s multicoin ETH getter answers the token owner when no ETH address record is set, so an answer equal to the owner cannot be told from an unset record (docs/RESEARCH.md, section 13.2).
// Reading it as unset is safe: an owner who stored their own address reads back the same address the fallback answers, so writing that value back changes nothing, while a value that differs from the owner is the record's own.
// The correction belongs to the `.gwei` ETH row alone: the resolver's `addr(bytes32)` has no fallback, and no other coin has one either.
function withoutOwnerFallback(coinType: bigint, value: string, tokenOwner: Address | null): string {
	if (coinType !== COIN_ETH || tokenOwner === null) return value
	if (!isAddress(value)) return value
	return sameAddress(value, tokenOwner) ? '' : value
}

function ethWriteRequest(node: Namehash, resolver: Address, change: RecordChange): Result<RecordCall, RecordStoreError> {
	const nodeBytes = hexToBytes(node)
	switch (change.field.kind) {
		case 'address': {
			if (change.field.coinType === COIN_ETH) {
				const address = ethAddressArgument(change.value)
				if (!address.ok) return address
				return { ok: true, value: { to: resolver, data: encodeCall(resolverSetAddr.setAddr, { node: nodeBytes, address: address.value }) } }
			}
			const coinType = change.field.coinType
			const addressBytes = coinAddressArgument(coinType, change.value)
			if (!addressBytes.ok) return addressBytes
			return { ok: true, value: { to: resolver, data: encodeCall(resolverSetAddrCoin.setAddr, { node: nodeBytes, coinType, addressBytes: addressBytes.value }) } }
		}
		case 'text':
			return { ok: true, value: { to: resolver, data: encodeCall(resolverWrite.setText, { node: nodeBytes, key: change.field.key, value: change.value }) } }
		case 'contenthash': {
			const hash = hexBytesArgument(change.value, CONTENT_HASH_BYTES_TEXT)
			if (!hash.ok) return hash
			return { ok: true, value: { to: resolver, data: encodeCall(resolverWrite.setContenthash, { node: nodeBytes, hash: hash.value }) } }
		}
	}
}

function gweiWriteRequest(tokenId: bigint, change: RecordChange): Result<RecordCall, RecordStoreError> {
	switch (change.field.kind) {
		case 'address': {
			if (change.field.coinType === COIN_ETH) {
				const address = ethAddressArgument(change.value)
				if (!address.ok) return address
				return { ok: true, value: { to: GWEI_NAME_NFT, data: encodeCall(gweiRecordWrite.setAddr, { id: tokenId, address: address.value }) } }
			}
			const coinType = change.field.coinType
			const addressBytes = coinAddressArgument(coinType, change.value)
			if (!addressBytes.ok) return addressBytes
			return { ok: true, value: { to: GWEI_NAME_NFT, data: encodeCall(gweiAddrCoinWrite.setAddrForCoin, { id: tokenId, coinType, addressBytes: addressBytes.value }) } }
		}
		case 'text':
			return { ok: true, value: { to: GWEI_NAME_NFT, data: encodeCall(gweiRecordWrite.setText, { id: tokenId, key: change.field.key, value: change.value }) } }
		case 'contenthash': {
			const hash = hexBytesArgument(change.value, CONTENT_HASH_BYTES_TEXT)
			if (!hash.ok) return hash
			return { ok: true, value: { to: GWEI_NAME_NFT, data: encodeCall(gweiRecordWrite.setContenthash, { id: tokenId, hash: hash.value }) } }
		}
	}
}

// The 2-argument `setAddr` has no "unset", so clearing an ETH address record writes the zero address, and that zero address is the value the read side reads back as unset.
function ethAddressArgument(value: string): Result<Address, RecordStoreError> {
	const address = value.length === 0 ? ZERO_ADDRESS : value.toLowerCase()
	if (!isAddress(address)) return failure('Type an Ethereum address as 0x followed by 40 hex characters.')
	return { ok: true, value: address }
}

// A coin's bytes are judged by the coin's own decoder, so a write request built here and the editor's draft are refused in one sentence rather than two, and the decoder's lowering is what the resolver is written with.
// An empty value is the record's clearing value, and the coin decoders read a length of zero as their own refusal, so it is answered before them.
function coinAddressArgument(coinType: bigint, value: string): Result<Uint8Array, RecordStoreError> {
	if (value.length === 0) return { ok: true, value: new Uint8Array() }
	const checked = decodeCoinAddress(lookupCoin(coinType), value)
	if (!checked.ok) return failure(checked.error.message)
	return { ok: true, value: hexToBytes(checked.value) }
}

// The empty string is a record's clearing value, and it encodes as empty bytes.
function hexBytesArgument(value: string, message: string): Result<Uint8Array, RecordStoreError> {
	const bytes = value.length === 0 ? new Uint8Array() : isHexBytes(value) ? hexToBytes(value) : null
	if (bytes === null) return failure(message)
	return { ok: true, value: bytes }
}

function addressRecordValue(address: string): string {
	const lowered = address.toLowerCase()
	return lowered === ZERO_ADDRESS ? '' : lowered
}

function coinRecordValue(coinType: bigint, addressBytes: Uint8Array): string {
	if (addressBytes.length === 0) return ''
	const value = formatCoinAddress(coinType, bytesToHex(addressBytes))
	// A coin's zero address is the same unset the `.eth` resolver's zero address is: no coin in this table has a holder at it.
	return coinType === COIN_ETH && value === ZERO_ADDRESS ? '' : value
}

function bytesRecordValue(bytes: Uint8Array): string {
	return bytes.length === 0 ? '' : bytesToHex(bytes)
}

function failure(message: string): Result<never, RecordStoreError> {
	return { ok: false, error: { kind: 'input', field: 'records', message } }
}
