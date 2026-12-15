import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BASE_REGISTRAR, ENS_V1_REVERSE_REGISTRAR, ENS_V2_ETH_REGISTRY, ETH_RENEWER_V1, GWEI_NAME_NFT, MULTICALL3, NAME_WRAPPER, REGISTRY, USDC, ZERO_ADDRESS, ZERO_BYTES32, isAddress, parseAddress, sameAddress } from '../../src/ens/addresses.js'
import type { Address } from '../../src/ens/addresses.js'

// A dropped character is a transaction sent to a different address, so every address constant is pinned here against the literal it was transcribed from.
const RECORDED_ADDRESSES: readonly (readonly [string, Address])[] = [
	['ETHRenewerV1', ETH_RENEWER_V1],
	['USDC', USDC],
	['BaseRegistrar', BASE_REGISTRAR],
	['Registry', REGISTRY],
	['NameWrapper', NAME_WRAPPER],
	['ENSv1ReverseRegistrar', ENS_V1_REVERSE_REGISTRAR],
	['NameNFT', GWEI_NAME_NFT],
	['Multicall3', MULTICALL3],
	['ENSv2EthRegistry', ENS_V2_ETH_REGISTRY],
]

const EXPECTED: Readonly<Record<string, Address>> = {
	ETHRenewerV1: '0x56c447f308f463a01121c41e72b0e7e7557fcb68',
	USDC: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
	BaseRegistrar: '0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85',
	Registry: '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e',
	NameWrapper: '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401',
	ENSv1ReverseRegistrar: '0xa58e81fe9b61b5c3fe2afd33cf304c454abfc7cb',
	NameNFT: '0x9d51d507bc7264d4fe8ad1cf7fe191933a0a81d6',
	Multicall3: '0xca11bde05977b3631167028862be2a173976ca11',
	ENSv2EthRegistry: '0xf60aba43e1f7f3dab1186ff03b561401c9df85e2',
}

for (const [label, address] of RECORDED_ADDRESSES) {
	test(`${label} is the address recorded in docs/RESEARCH.md`, () => {
		assert.equal(address, EXPECTED[label])
		assert.equal(address, address.toLowerCase())
		assert.equal(address.length, 42)
	})
}

test('the named zero values are the zero address and the zero node', () => {
	assert.equal(ZERO_ADDRESS, '0x0000000000000000000000000000000000000000')
	assert.equal(ZERO_BYTES32, `0x${'00'.repeat(32)}`)
})

test('isAddress accepts 40 hex characters and rejects anything else', () => {
	assert.equal(isAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), true)
	assert.equal(isAddress('0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED'), true)
	assert.equal(isAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae'), false)
	assert.equal(isAddress('5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), false)
	assert.equal(isAddress(null), false)
})

test('parseAddress lowercases what it accepts', () => {
	const parsed = parseAddress('0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED')
	assert.deepEqual(parsed, { ok: true, value: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed' })
})

test('parseAddress reports an input error for a malformed value', () => {
	const parsed = parseAddress('0xnope')
	assert.equal(parsed.ok, false)
	if (parsed.ok) return
	assert.equal(parsed.error.field, 'address')
})

test('sameAddress compares case-insensitively', () => {
	assert.equal(sameAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', '0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED'), true)
	assert.equal(sameAddress(USDC, ETH_RENEWER_V1), false)
})
