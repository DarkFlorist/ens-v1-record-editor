import assert from 'node:assert/strict'
import { test } from 'node:test'
import { baseRegistrar, decodeResult, decodeRevertReason, encodeCall, encodeCallWithoutArguments, ensV2Registry, ethRenewerV1, gweiAddrCoinRead, gweiAddrCoinWrite, gweiNameNft, gweiRecordRead, gweiRecordWrite, gweiReverse, multicall3, nameWrapper, registry, resolverAddrCoin, resolverRecordRead, resolverSetAddr, resolverSetAddrCoin, resolverWrite, reverseRegistrar, reverseResolver, usdc } from '../../src/eth/abi.js'
import { bytesToHex, hexToBytes, keccak256Hex } from '../../src/eth/hex.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { BASE_REGISTRAR, ETH_RENEWER_V1, GWEI_NAME_NFT, USDC, ZERO_BYTES32 } from '../../src/ens/addresses.js'
import { labelhash, namehash } from '../../src/ens/names.js'
import { toAppError } from '../../src/errors.js'
import { RpcRevertError } from '../../src/chain/chain-client.js'

// Every selector below is the literal a recorded source states — `docs/RESEARCH.md`, or the contract research the ABI was transcribed from.
// `setAddrForCoin(uint256,uint256,bytes)` is the one no live call has exercised, so `docs/RESEARCH.md` records its literal as signature-derived (open question 7); pinning that literal here ties the ABI to the docs and to the harness literal in `test/browser/harness.ts`.
// A wrong signature would still encode something, so each case proves keccak256(signature)[0:4] equals that selector and that the encoded calldata actually starts with it.

const WALLET = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
// A fixture resolver address: a name answers at the resolver `Registry.resolver(node)` reports, so no module carries one.
const RESOLVER: Address = '0xf29100983e058b709f3d539b0c765937b804ac15'
const NODE = namehash('vitalik.eth')
const NODE_BYTES = hexToBytes(NODE)
const REVERSE_TLD_NODE = namehash('addr.reverse')
const REVERSE_NODE_BYTES = hexToBytes(REVERSE_TLD_NODE)
const ZERO_REFERRER = hexToBytes(ZERO_BYTES32)
const ENSV2_LABEL_ID = BigInt(labelhash('alice'))
const GWEI_ID = 12345678901234567890n
const SOLANA_BYTES = new Uint8Array(32).fill(7)
const IPFS_BYTES = new Uint8Array([0xe3, 0x01, 0x01, 0x70, 0x12, 0x20])

// The selector helper lives here rather than beside `encodeCall` because nothing in the app computes one: the ABI does that internally, and only a test needs the value on its own to compare against the selector docs/RESEARCH.md records.
function selectorOfSignature(signature: string): Hex {
	return `0x${keccak256Hex(signature).slice(2, 10)}`
}

type CallCase = {
	readonly what: string
	readonly signature: string
	readonly selector: Hex
	readonly calldata: Hex
}

const CALL_CASES: readonly CallCase[] = [
	// ENSv2's registry status read: the selector was measured live on 2026-11-27 against the deployed registry, so this case pins a value a call reached rather than a hash derived from the signature alone (docs/RESEARCH.md, section 17).
	{
		what: 'ENSV2Registry.getStatus',
		signature: 'getStatus(uint256)',
		selector: '0x5c622a0e',
		calldata: encodeCall(ensV2Registry.getStatus, ENSV2_LABEL_ID),
	},
	{
		what: 'ETHRenewerV1.renew',
		signature: 'renew((string,uint64,bytes32),address)',
		selector: '0x2d06649b',
		calldata: encodeCall(ethRenewerV1.renew, { request: { label: 'ens', duration: 31536000n, referrer: ZERO_REFERRER }, paymentToken: USDC }),
	},
	{
		what: 'ETHRenewerV1.getRenewPrice',
		signature: 'getRenewPrice(string,uint64,address)',
		selector: '0xddf0effc',
		calldata: encodeCall(ethRenewerV1.getRenewPrice, { label: 'ens', duration: 31536000n, paymentToken: USDC }),
	},
	{
		what: 'ETHRenewerV1.isRenewable',
		signature: 'isRenewable(string)',
		selector: '0x130d6f00',
		calldata: encodeCall(ethRenewerV1.isRenewable, 'ens'),
	},
	{
		what: 'ETHRenewerV1.getRemainingGracePeriod',
		signature: 'getRemainingGracePeriod(string)',
		selector: '0x802295ef',
		calldata: encodeCall(ethRenewerV1.getRemainingGracePeriod, 'ens'),
	},
	{
		what: 'ETHRenewerV1.GRACE_PERIOD',
		signature: 'GRACE_PERIOD()',
		selector: '0xc1a287e2',
		calldata: encodeCallWithoutArguments(ethRenewerV1.GRACE_PERIOD),
	},
	{
		what: 'USDC.approve',
		signature: 'approve(address,uint256)',
		selector: '0x095ea7b3',
		calldata: encodeCall(usdc.approve, { spender: ETH_RENEWER_V1, amount: 8000021n }),
	},
	{
		what: 'USDC.allowance',
		signature: 'allowance(address,address)',
		selector: '0xdd62ed3e',
		calldata: encodeCall(usdc.allowance, { owner: WALLET, spender: ETH_RENEWER_V1 }),
	},
	{
		what: 'USDC.balanceOf',
		signature: 'balanceOf(address)',
		selector: '0x70a08231',
		calldata: encodeCall(usdc.balanceOf, WALLET),
	},
	{
		what: 'BaseRegistrar.nameExpires',
		signature: 'nameExpires(uint256)',
		selector: '0xd6e4fa86',
		calldata: encodeCall(baseRegistrar.nameExpires, BigInt(labelhash('ens'))),
	},
	{
		what: 'Registry.owner',
		signature: 'owner(bytes32)',
		selector: '0x02571be3',
		calldata: encodeCall(registry.owner, NODE_BYTES),
	},
	{
		what: 'Registry.resolver',
		signature: 'resolver(bytes32)',
		selector: '0x0178b8bf',
		calldata: encodeCall(registry.resolver, NODE_BYTES),
	},
	{
		what: 'NameWrapper.ownerOf',
		signature: 'ownerOf(uint256)',
		selector: '0x6352211e',
		calldata: encodeCall(nameWrapper.ownerOf, 42n),
	},
	{
		what: 'PublicResolver.addr(node)',
		signature: 'addr(bytes32)',
		selector: '0x3b3b57de',
		calldata: encodeCall(resolverRecordRead.addr, NODE_BYTES),
	},
	{
		what: 'PublicResolver.addr(node,coin)',
		signature: 'addr(bytes32,uint256)',
		selector: '0xf1cb7e06',
		calldata: encodeCall(resolverAddrCoin.addr, { node: NODE_BYTES, coinType: 501n }),
	},
	{
		what: 'PublicResolver.setAddr(node,address)',
		signature: 'setAddr(bytes32,address)',
		selector: '0xd5fa2b00',
		calldata: encodeCall(resolverSetAddr.setAddr, { node: NODE_BYTES, address: WALLET }),
	},
	{
		what: 'PublicResolver.setAddr(node,coin,bytes)',
		signature: 'setAddr(bytes32,uint256,bytes)',
		selector: '0x8b95dd71',
		calldata: encodeCall(resolverSetAddrCoin.setAddr, { node: NODE_BYTES, coinType: 501n, addressBytes: SOLANA_BYTES }),
	},
	{
		what: 'PublicResolver.text',
		signature: 'text(bytes32,string)',
		selector: '0x59d1d43c',
		calldata: encodeCall(resolverRecordRead.text, { node: NODE_BYTES, key: 'com.twitter' }),
	},
	{
		what: 'PublicResolver.setText',
		signature: 'setText(bytes32,string,string)',
		selector: '0x10f13a8c',
		calldata: encodeCall(resolverWrite.setText, { node: NODE_BYTES, key: 'com.twitter', value: 'alice' }),
	},
	{
		what: 'PublicResolver.contenthash',
		signature: 'contenthash(bytes32)',
		selector: '0xbc1c58d1',
		calldata: encodeCall(resolverRecordRead.contenthash, NODE_BYTES),
	},
	{
		what: 'PublicResolver.setContenthash',
		signature: 'setContenthash(bytes32,bytes)',
		selector: '0x304e6ade',
		calldata: encodeCall(resolverWrite.setContenthash, { node: NODE_BYTES, hash: IPFS_BYTES }),
	},
	{
		what: 'NameNFT.renew',
		signature: 'renew(uint256)',
		selector: '0x5baa7509',
		calldata: encodeCall(gweiNameNft.renew, GWEI_ID),
	},
	{
		what: 'NameNFT.expiresAt',
		signature: 'expiresAt(uint256)',
		selector: '0x17c95709',
		calldata: encodeCall(gweiNameNft.expiresAt, GWEI_ID),
	},
	{
		what: 'NameNFT.getFee',
		signature: 'getFee(uint256)',
		selector: '0xfcee45f4',
		calldata: encodeCall(gweiNameNft.getFee, GWEI_ID),
	},
	{
		what: 'NameNFT.addr(id,coin)',
		signature: 'addr(uint256,uint256)',
		selector: '0x724474cd',
		calldata: encodeCall(gweiAddrCoinRead.addr, { id: GWEI_ID, coinType: 60n }),
	},
	{
		what: 'NameNFT.text(id,key)',
		signature: 'text(uint256,string)',
		selector: '0x308e3386',
		calldata: encodeCall(gweiRecordRead.text, { id: GWEI_ID, key: 'com.twitter' }),
	},
	{
		what: 'NameNFT.contenthash(id)',
		signature: 'contenthash(uint256)',
		selector: '0xcb323d76',
		calldata: encodeCall(gweiRecordRead.contenthash, GWEI_ID),
	},
	{
		what: 'NameNFT.setAddr(id,address)',
		signature: 'setAddr(uint256,address)',
		selector: '0xeba36dbd',
		calldata: encodeCall(gweiRecordWrite.setAddr, { id: GWEI_ID, address: WALLET }),
	},
	{
		what: 'NameNFT.setAddrForCoin(id,coin,bytes)',
		signature: 'setAddrForCoin(uint256,uint256,bytes)',
		selector: '0xa435a046',
		calldata: encodeCall(gweiAddrCoinWrite.setAddrForCoin, { id: GWEI_ID, coinType: 501n, addressBytes: SOLANA_BYTES }),
	},
	{
		what: 'NameNFT.setText(id,key,value)',
		signature: 'setText(uint256,string,string)',
		selector: '0x3fb24782',
		calldata: encodeCall(gweiRecordWrite.setText, { id: GWEI_ID, key: 'com.twitter', value: 'alice' }),
	},
	{
		what: 'NameNFT.setContenthash(id,bytes)',
		signature: 'setContenthash(uint256,bytes)',
		selector: '0x88f97a67',
		calldata: encodeCall(gweiRecordWrite.setContenthash, { id: GWEI_ID, hash: IPFS_BYTES }),
	},
	{
		what: 'NameNFT.setPrimaryName(id)',
		signature: 'setPrimaryName(uint256)',
		selector: '0xa4f69657',
		calldata: encodeCall(gweiReverse.setPrimaryName, GWEI_ID),
	},
	{
		what: 'NameNFT.reverseResolve(address)',
		signature: 'reverseResolve(address)',
		selector: '0x9af8b7aa',
		calldata: encodeCall(gweiReverse.reverseResolve, WALLET),
	},
	{
		what: 'NameNFT.getFullName(id)',
		signature: 'getFullName(uint256)',
		selector: '0x465411c1',
		calldata: encodeCall(gweiReverse.getFullName, GWEI_ID),
	},
	{
		what: 'ReverseRegistrar.setName(name)',
		signature: 'setName(string)',
		selector: '0xc47f0027',
		calldata: encodeCall(reverseRegistrar.setName, 'vitalik.eth'),
	},
	{
		what: 'ReverseRegistrar.defaultResolver',
		signature: 'defaultResolver()',
		selector: '0x828eab0e',
		calldata: encodeCallWithoutArguments(reverseRegistrar.defaultResolver),
	},
	{
		what: 'ReverseResolver.name(node)',
		signature: 'name(bytes32)',
		selector: '0x691f3431',
		calldata: encodeCall(reverseResolver.name, REVERSE_NODE_BYTES),
	},
	{
		what: 'Multicall3.aggregate3Value',
		signature: 'aggregate3Value((address,bool,uint256,bytes)[])',
		selector: '0x174dea71',
		calldata: encodeCall(multicall3.aggregate3Value, [
			{ target: GWEI_NAME_NFT, allowFailure: false, value: 500000000000000n, callData: hexToBytes(encodeCall(gweiNameNft.renew, 1n)) },
			{ target: GWEI_NAME_NFT, allowFailure: false, value: 500000000000000n, callData: hexToBytes(encodeCall(gweiNameNft.renew, 2n)) },
		]),
	},
]

function word(value: bigint): string {
	return value.toString(16).padStart(64, '0')
}

function addressWord(address: string): string {
	return address.slice(2).toLowerCase().padStart(64, '0')
}

function hexWord(bytes: Uint8Array): string {
	const hex = bytesToHex(bytes).slice(2)
	return hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
}

function stringTail(value: string): string {
	const bytes = new TextEncoder().encode(value)
	return word(BigInt(bytes.length)) + hexWord(bytes)
}

function dynamicBytes(bytes: Uint8Array): Hex {
	return `0x${word(0x20n)}${word(BigInt(bytes.length))}${hexWord(bytes)}`
}

function dynamicString(value: string): Hex {
	const bytes = new TextEncoder().encode(value)
	return `0x${word(0x20n)}${word(BigInt(bytes.length))}${hexWord(bytes)}`
}

for (const callCase of CALL_CASES) {
	test(`${callCase.what} encodes with the selector keccak256 declares`, () => {
		assert.equal(selectorOfSignature(callCase.signature), callCase.selector)
		assert.equal(callCase.calldata.slice(0, 10), callCase.selector)
	})
}

test('renew packs the request tuple in label, duration, referrer order', () => {
	const expected = `0x2d06649b${word(0x40n)}${addressWord(USDC)}${word(0x60n)}${word(31536000n)}${word(0n)}${stringTail('ens')}`
	assert.equal(encodeCall(ethRenewerV1.renew, { request: { label: 'ens', duration: 31536000n, referrer: ZERO_REFERRER }, paymentToken: USDC }), expected)
})

test('approve carries the spender and the amount', () => {
	const expected = `0x095ea7b3${addressWord(ETH_RENEWER_V1)}${word(8000021n)}`
	assert.equal(encodeCall(usdc.approve, { spender: ETH_RENEWER_V1, amount: 8000021n }), expected)
})

test('nameExpires carries the uint256 of the labelhash', () => {
	const id = BigInt(labelhash('ens'))
	assert.equal(encodeCall(baseRegistrar.nameExpires, id), `0xd6e4fa86${word(id)}`)
})

test('isRenewable carries the label as a dynamic string', () => {
	assert.equal(encodeCall(ethRenewerV1.isRenewable, 'ens'), `0x130d6f00${word(0x20n)}${stringTail('ens')}`)
})

test('setText lays the key out before the value', () => {
	const encoded = encodeCall(resolverWrite.setText, { node: NODE_BYTES, key: 'com.twitter', value: 'alice' })
	assert.equal(encoded, '0x10f13a8cee6c4522aab0003e8d14cd40a6af439055fd2577951148c14b6cea9a53475835000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000a0000000000000000000000000000000000000000000000000000000000000000b636f6d2e747769747465720000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000005616c696365000000000000000000000000000000000000000000000000000000')
})

test('the 2-argument setAddr writes the ETH address for coin type 60', () => {
	assert.equal(encodeCall(resolverSetAddr.setAddr, { node: NODE_BYTES, address: WALLET }), `0xd5fa2b00${NODE.slice(2)}${addressWord(WALLET)}`)
})

test('the 3-argument setAddr writes address bytes for another coin', () => {
	const encoded = encodeCall(resolverSetAddrCoin.setAddr, { node: NODE_BYTES, coinType: 501n, addressBytes: SOLANA_BYTES })
	assert.equal(encoded, `0x8b95dd71${NODE.slice(2)}${word(501n)}${word(0x60n)}${word(32n)}${hexWord(SOLANA_BYTES)}`)
})

test('setContenthash carries the encoded contenthash as dynamic bytes', () => {
	assert.equal(encodeCall(resolverWrite.setContenthash, { node: NODE_BYTES, hash: IPFS_BYTES }), `0x304e6ade${NODE.slice(2)}${word(0x40n)}${word(BigInt(IPFS_BYTES.length))}${hexWord(IPFS_BYTES)}`)
})

test('aggregate3Value carries one call per renewal, each with its own value', () => {
	const encoded = encodeCall(multicall3.aggregate3Value, [
		{ target: GWEI_NAME_NFT, allowFailure: false, value: 500000000000000n, callData: hexToBytes(encodeCall(gweiNameNft.renew, 1n)) },
		{ target: GWEI_NAME_NFT, allowFailure: false, value: 500000000000000n, callData: hexToBytes(encodeCall(gweiNameNft.renew, 2n)) },
	])
	assert.equal(encoded, '0x174dea7100000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001200000000000000000000000009d51d507bc7264d4fe8ad1cf7fe191933a0a81d600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001c6bf52634000000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000245baa75090000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000000000000000000009d51d507bc7264d4fe8ad1cf7fe191933a0a81d600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001c6bf52634000000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000245baa7509000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000')
})

test('the gwei renew carries only the token id', () => {
	assert.equal(encodeCall(gweiNameNft.renew, GWEI_ID), `0x5baa7509${word(GWEI_ID)}`)
})

test('the gwei setAddr carries the token id then the ETH address', () => {
	assert.equal(encodeCall(gweiRecordWrite.setAddr, { id: GWEI_ID, address: WALLET }), `0xeba36dbd${word(GWEI_ID)}${addressWord(WALLET)}`)
})

test('the gwei setText carries the token id before the key and the value', () => {
	const expected = `0x3fb24782${word(GWEI_ID)}${word(0x60n)}${word(0xa0n)}${stringTail('com.twitter')}${stringTail('alice')}`
	assert.equal(encodeCall(gweiRecordWrite.setText, { id: GWEI_ID, key: 'com.twitter', value: 'alice' }), expected)
})

test('the gwei setContenthash carries the token id and the contenthash as dynamic bytes', () => {
	const expected = `0x88f97a67${word(GWEI_ID)}${word(0x40n)}${word(BigInt(IPFS_BYTES.length))}${hexWord(IPFS_BYTES)}`
	assert.equal(encodeCall(gweiRecordWrite.setContenthash, { id: GWEI_ID, hash: IPFS_BYTES }), expected)
})

test('the gwei text read carries the token id before the key', () => {
	const expected = `0x308e3386${word(GWEI_ID)}${word(0x40n)}${stringTail('com.twitter')}`
	assert.equal(encodeCall(gweiRecordRead.text, { id: GWEI_ID, key: 'com.twitter' }), expected)
})

// No recorded source states this selector, so the expectation is the signature's own hash rather than a literal transcribed from one.
test('the gwei multicoin read carries the token id and the coin type', () => {
	const expected = `${selectorOfSignature('addr(uint256,uint256)')}${word(GWEI_ID)}${word(60n)}`
	assert.equal(encodeCall(gweiAddrCoinRead.addr, { id: GWEI_ID, coinType: 60n }), expected)
})

// No recorded source states this selector either, so the expectation is the signature's own hash.
test('the gwei contenthash read carries only the token id', () => {
	assert.equal(encodeCall(gweiRecordRead.contenthash, GWEI_ID), `${selectorOfSignature('contenthash(uint256)')}${word(GWEI_ID)}`)
})

// `docs/RESEARCH.md` records this selector as signature-derived rather than measured live, so the calldata expectation is the signature's own hash, beside the literal the case pins.
test('the gwei setAddrForCoin carries the token id, the coin type, and the address bytes', () => {
	const expected = `${selectorOfSignature('setAddrForCoin(uint256,uint256,bytes)')}${word(GWEI_ID)}${word(501n)}${word(0x60n)}${word(32n)}${hexWord(SOLANA_BYTES)}`
	assert.equal(encodeCall(gweiAddrCoinWrite.setAddrForCoin, { id: GWEI_ID, coinType: 501n, addressBytes: SOLANA_BYTES }), expected)
})

test('setPrimaryName carries only the token id, so a zero id clears the primary name', () => {
	assert.equal(encodeCall(gweiReverse.setPrimaryName, GWEI_ID), `0xa4f69657${word(GWEI_ID)}`)
	assert.equal(encodeCall(gweiReverse.setPrimaryName, 0n), `0xa4f69657${word(0n)}`)
})

test('the reverse registrar sets a name in one dynamic string argument', () => {
	assert.equal(encodeCall(reverseRegistrar.setName, 'vitalik.eth'), `0xc47f0027${word(0x20n)}${stringTail('vitalik.eth')}`)
})

test('the reverse resolver name read carries the reverse node', () => {
	assert.equal(encodeCall(reverseResolver.name, REVERSE_NODE_BYTES), `0x691f3431${REVERSE_TLD_NODE.slice(2)}`)
})

test('the ENSv2 registry status read carries the labelhash as a uint256 and answers one word', () => {
	assert.equal(encodeCall(ensV2Registry.getStatus, ENSV2_LABEL_ID), `0x5c622a0e${word(ENSV2_LABEL_ID)}`)
	// The three statuses the migration check classifies: available, reserved, registered.
	assert.equal(decodeResult(ensV2Registry.getStatus, `0x${word(0n)}`), 0n)
	assert.equal(decodeResult(ensV2Registry.getStatus, `0x${word(1n)}`), 1n)
	assert.equal(decodeResult(ensV2Registry.getStatus, `0x${word(2n)}`), 2n)
})

test('getRenewPrice answers in token base units', () => {
	assert.equal(decodeResult(ethRenewerV1.getRenewPrice, `0x${word(640000005n)}`), 640000005n)
})

test('isRenewable decodes both booleans', () => {
	assert.equal(decodeResult(ethRenewerV1.isRenewable, `0x${word(1n)}`), true)
	assert.equal(decodeResult(ethRenewerV1.isRenewable, `0x${word(0n)}`), false)
})

test('getRemainingGracePeriod decodes seconds', () => {
	assert.equal(decodeResult(ethRenewerV1.getRemainingGracePeriod, `0x${word(1234567n)}`), 1234567n)
})

test('GRACE_PERIOD decodes the recorded 90-day-plus-one second', () => {
	assert.equal(decodeResult(ethRenewerV1.GRACE_PERIOD, `0x${word(7776001n)}`), 7776001n)
})

test('nameExpires decodes a unix timestamp', () => {
	assert.equal(decodeResult(baseRegistrar.nameExpires, `0x${word(1814049935n)}`), 1814049935n)
})

test('allowance and balanceOf decode token base units', () => {
	assert.equal(decodeResult(usdc.allowance, `0x${word(0n)}`), 0n)
	assert.equal(decodeResult(usdc.balanceOf, `0x${word(15000000n)}`), 15000000n)
})

test('owner and resolver decode to lowercase addresses', () => {
	assert.equal(decodeResult(registry.owner, `0x${addressWord(BASE_REGISTRAR)}`), BASE_REGISTRAR)
	assert.equal(decodeResult(registry.resolver, `0x${addressWord(RESOLVER)}`), RESOLVER)
})

test('addr(node) decodes the ETH address', () => {
	assert.equal(decodeResult(resolverRecordRead.addr, `0x${addressWord(WALLET)}`), WALLET)
})

test('addr(node,coin) decodes the coin address bytes', () => {
	const decoded = decodeResult(resolverAddrCoin.addr, dynamicBytes(SOLANA_BYTES))
	assert.equal(bytesToHex(decoded), `0x${'07'.repeat(32)}`)
})

test('text decodes a string record', () => {
	assert.equal(decodeResult(resolverRecordRead.text, dynamicString('alice')), 'alice')
})

test('contenthash decodes the raw bytes', () => {
	assert.equal(bytesToHex(decodeResult(resolverRecordRead.contenthash, dynamicBytes(IPFS_BYTES))), bytesToHex(IPFS_BYTES))
})

test('the gwei reads decode their uint256 answers', () => {
	assert.equal(decodeResult(gweiNameNft.expiresAt, `0x${word(1814049935n)}`), 1814049935n)
	assert.equal(decodeResult(gweiNameNft.getFee, `0x${word(500000000000000n)}`), 500000000000000n)
})

test('the gwei record reads decode the answer each declares', () => {
	assert.equal(bytesToHex(decodeResult(gweiAddrCoinRead.addr, dynamicBytes(SOLANA_BYTES))), bytesToHex(SOLANA_BYTES))
	assert.equal(decodeResult(gweiRecordRead.text, dynamicString('alice')), 'alice')
	assert.equal(bytesToHex(decodeResult(gweiRecordRead.contenthash, dynamicBytes(IPFS_BYTES))), bytesToHex(IPFS_BYTES))
})

// `reverseResolve` answers an empty string for a name that is unset, inactive, or not forward-matching, so the empty answer is a decode this app relies on.
test('the gwei reverse reads decode a name, empty included', () => {
	assert.equal(decodeResult(gweiReverse.reverseResolve, dynamicString('alice.gwei')), 'alice.gwei')
	assert.equal(decodeResult(gweiReverse.getFullName, dynamicString('alice.gwei')), 'alice.gwei')
	assert.equal(decodeResult(gweiReverse.reverseResolve, dynamicString('')), '')
})

test('the reverse resolver name read decodes the name it holds', () => {
	assert.equal(decodeResult(reverseResolver.name, dynamicString('vitalik.eth')), 'vitalik.eth')
	assert.equal(decodeResult(reverseResolver.name, dynamicString('')), '')
})

test('defaultResolver decodes the resolver the registrar would point the reverse node at', () => {
	assert.equal(decodeResult(reverseRegistrar.defaultResolver, `0x${addressWord(RESOLVER)}`), RESOLVER)
})

test('a revert with Error(string) decodes to its message', () => {
	const message = 'ERC20: transfer amount exceeds allowance'
	const bytes = new TextEncoder().encode(message)
	const data: Hex = `0x08c379a0${word(0x20n)}${word(BigInt(bytes.length))}${hexWord(bytes)}`
	assert.equal(decodeRevertReason(data), message)
})

test('a revert decoding is null when the data carries no reason', () => {
	assert.equal(decodeRevertReason('0xdeadbeef'), null)
})

// A revert payload cannot say which contract's custom errors it could carry, so the decoder takes the call target: `ETHRenewerV1` declares `PaymentTokenNotSupported(address)` and every other target in this app declares nothing this decoder can name (docs/RESEARCH.md, section 2).
const UNSUPPORTED_TOKEN_REVERT: Hex = `0x02e2ae9e${addressWord('0x1111111111111111111111111111111111111111')}`

test('a custom error decodes when the call target declares it', () => {
	assert.equal(decodeRevertReason(UNSUPPORTED_TOKEN_REVERT, ETH_RENEWER_V1), 'PaymentTokenNotSupported(address)')
})

test('the same payload is no reason at all when no target is known or the target declares no such error', () => {
	assert.equal(decodeRevertReason(UNSUPPORTED_TOKEN_REVERT), null)
	assert.equal(decodeRevertReason(UNSUPPORTED_TOKEN_REVERT, RESOLVER), null)
})

test('a revert reaches the app error channel as the decoded custom error the step target declares', () => {
	const error = toAppError(new RpcRevertError(UNSUPPORTED_TOKEN_REVERT), ETH_RENEWER_V1)
	assert.deepEqual(error, { kind: 'reverted', reason: 'PaymentTokenNotSupported(address)' })
	assert.deepEqual(toAppError(new RpcRevertError(UNSUPPORTED_TOKEN_REVERT)), { kind: 'reverted', reason: null })
})

// A node answers a reverting call with whatever bytes it likes, and the ABI decoder reports a payload it cannot read by throwing.
// Every caller of `toAppError` is a `catch` block with nowhere left to report a second failure, so a payload of a few bytes or a malformed `Error(string)` has to arrive as a revert like any other.
const ONE_BYTE_REVERT: Hex = '0x01'
const THREE_BYTE_REVERT: Hex = '0xabcdef'
// `Error(string)` with a valid offset, a declared length of two, and no bytes behind it.
const MALFORMED_ERROR_STRING_REVERT: Hex = `0x08c379a0${word(0x20n)}${word(2n)}`

test('revert data shorter than a selector reaches the app error channel as a revert, not a throw', () => {
	assert.doesNotThrow(() => toAppError(new RpcRevertError(ONE_BYTE_REVERT), ETH_RENEWER_V1))
	assert.deepEqual(toAppError(new RpcRevertError(ONE_BYTE_REVERT), ETH_RENEWER_V1), { kind: 'reverted', reason: null, revertData: '0x01' })
	assert.deepEqual(toAppError(new RpcRevertError(THREE_BYTE_REVERT)), { kind: 'reverted', reason: null, revertData: '0xabcdef' })
})

test('a malformed Error(string) payload reaches the app error channel as a revert carrying the payload whole', () => {
	assert.doesNotThrow(() => toAppError(new RpcRevertError(MALFORMED_ERROR_STRING_REVERT), ETH_RENEWER_V1))
	assert.deepEqual(toAppError(new RpcRevertError(MALFORMED_ERROR_STRING_REVERT), ETH_RENEWER_V1), { kind: 'reverted', reason: null, revertData: MALFORMED_ERROR_STRING_REVERT })
})
