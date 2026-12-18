import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COIN_ETH, CURATED_COINS, encodeCoinAddress, formatCoinAddress, lookupCoin, parseCoinType } from '../../src/ens/coins.js'
import type { Hex } from '../../src/ens/addresses.js'

// Fixtures are the published example addresses for each encoding (BIP-173 and BIP-350 for the segwit forms).

// The coin types below are this file's own literals, so a curated coin moving to another number fails here rather than moving with the table.
const BTC_COIN_TYPE = 0n
const LTC_COIN_TYPE = 2n
const DOGE_COIN_TYPE = 3n
const SOL_COIN_TYPE = 501n

const ETH_ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const BTC_P2PKH = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'
const BTC_P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'
const BTC_SEGWIT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const BTC_TAPROOT = 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297'
const LTC_LEGACY = 'LaMT348PWRnrqeeWArpwQPbuanpXDZGEUz'
const DOGE_LEGACY = 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L'
const SOL_ADDRESS = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

test('the curated table lists the coin types the editor labels', () => {
	assert.deepEqual(CURATED_COINS.map((coin) => [coin.symbol, coin.coinType]), [
		['ETH', 60n],
		['BTC', 0n],
		['LTC', 2n],
		['DOGE', 3n],
		['SOL', 501n],
	])
	assert.deepEqual([COIN_ETH, BTC_COIN_TYPE, LTC_COIN_TYPE, DOGE_COIN_TYPE, SOL_COIN_TYPE], [60n, 0n, 2n, 3n, 501n])
})

test('an uncurated coin type falls back to raw bytes and keeps its number', () => {
	const coin = lookupCoin(12345n)
	assert.equal(coin.coinType, 12345n)
	assert.equal(coin.format.kind, 'hex')
	assert.equal(lookupCoin(COIN_ETH).format.kind, 'evm')
})

test('a coin with an encoder is one the table lists a format for, and every other coin type is raw bytes', () => {
	assert.equal(lookupCoin(12345n).format.kind, 'hex')
	for (const coin of CURATED_COINS) assert.notEqual(coin.format.kind, 'hex', `expected ${coin.symbol} to have its own encoder`)
})

test('an EVM address is accepted in any case and lowercased', () => {
	const encoded = encodeCoinAddress(lookupCoin(COIN_ETH), ETH_ADDRESS)
	assert.ok(encoded.ok)
	assert.equal(encoded.value.addressBytes, ETH_ADDRESS.toLowerCase())
})

test('a wrong EVM address is rejected', () => {
	const encoded = encodeCoinAddress(lookupCoin(COIN_ETH), '0x1234')
	assert.equal(encoded.ok, false)
	assert.deepEqual(encoded.ok === false ? [encoded.error.kind, encoded.error.field] : null, ['input', 'address'])
})

test('a Bitcoin legacy address is stored as its 20-byte hash', () => {
	const encoded = encodeCoinAddress(lookupCoin(BTC_COIN_TYPE), BTC_P2PKH)
	assert.ok(encoded.ok)
	assert.equal(encoded.value.addressBytes.length, 42)
	assert.ok(encodeCoinAddress(lookupCoin(BTC_COIN_TYPE), BTC_P2SH).ok)
})

test('a Bitcoin bech32 address is stored as its witness version and program', () => {
	const encoded = encodeCoinAddress(lookupCoin(BTC_COIN_TYPE), BTC_SEGWIT)
	assert.ok(encoded.ok)
	assert.equal(encoded.value.addressBytes, '0x00751e76e8199196d454941c45d1b3a323f1433bd6')
})

test('a Bitcoin taproot address uses bech32m and keeps its 32-byte program', () => {
	const encoded = encodeCoinAddress(lookupCoin(BTC_COIN_TYPE), BTC_TAPROOT)
	assert.ok(encoded.ok)
	assert.equal(encoded.value.addressBytes.slice(0, 4), '0x01')
	assert.equal(encoded.value.addressBytes.length, 68)
})

test('a base58 checksum that does not match is rejected', () => {
	const encoded = encodeCoinAddress(lookupCoin(BTC_COIN_TYPE), '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3')
	assert.equal(encoded.ok, false)
})

test('a Bitcoin address offered for Solana is rejected', () => {
	const encoded = encodeCoinAddress(lookupCoin(SOL_COIN_TYPE), BTC_P2PKH)
	assert.equal(encoded.ok, false)
})

test('a Solana public key is stored as its 32 bytes', () => {
	const encoded = encodeCoinAddress(lookupCoin(SOL_COIN_TYPE), SOL_ADDRESS)
	assert.ok(encoded.ok)
	assert.equal(encoded.value.addressBytes.length, 66)
})

test('a Litecoin legacy address is accepted and another coin version byte is not', () => {
	assert.ok(encodeCoinAddress(lookupCoin(LTC_COIN_TYPE), LTC_LEGACY).ok)
	const wrongCoin = encodeCoinAddress(lookupCoin(LTC_COIN_TYPE), BTC_P2PKH)
	assert.equal(wrongCoin.ok, false)
})

test('a Dogecoin address is accepted and the coin has no bech32 form', () => {
	assert.ok(encodeCoinAddress(lookupCoin(DOGE_COIN_TYPE), DOGE_LEGACY).ok)
	assert.equal(encodeCoinAddress(lookupCoin(DOGE_COIN_TYPE), BTC_SEGWIT).ok, false)
})

test('a bech32 address for another coin is rejected', () => {
	assert.equal(encodeCoinAddress(lookupCoin(LTC_COIN_TYPE), BTC_SEGWIT).ok, false)
})

test('an uncurated coin takes raw hex bytes only', () => {
	const coin = lookupCoin(12345n)
	assert.deepEqual(encodeCoinAddress(coin, '0xDEADBEEF'), { ok: true, value: { addressBytes: '0xdeadbeef' } })
	assert.equal(encodeCoinAddress(coin, 'not-bytes').ok, false)
	assert.equal(encodeCoinAddress(coin, '0x').ok, false)
})

test('an empty draft is rejected', () => {
	assert.equal(encodeCoinAddress(lookupCoin(COIN_ETH), '  ').ok, false)
})

test('a coin type is a whole number inside the SLIP-44 range', () => {
	assert.deepEqual(parseCoinType(' 501 '), { ok: true, value: 501n })
	assert.equal(parseCoinType('0x3c').ok, false)
	assert.equal(parseCoinType('').ok, false)
	assert.equal(parseCoinType('4294967296').ok, false)
})

const ROUND_TRIP_ADDRESSES: readonly (readonly [bigint, string])[] = [
	[COIN_ETH, ETH_ADDRESS],
	[BTC_COIN_TYPE, BTC_P2PKH],
	[BTC_COIN_TYPE, BTC_SEGWIT],
	[BTC_COIN_TYPE, BTC_TAPROOT],
	[LTC_COIN_TYPE, LTC_LEGACY],
	[DOGE_COIN_TYPE, DOGE_LEGACY],
	[SOL_COIN_TYPE, SOL_ADDRESS],
]

test('a stored address is shown as the text the person typed for every coin family this app writes, except ETH, which keeps the lowercased hex the view checksums', () => {
	for (const [coinType, address] of ROUND_TRIP_ADDRESSES) {
		const encoded = encodeCoinAddress(lookupCoin(coinType), address)
		assert.ok(encoded.ok, `expected ${address} to be accepted`)
		const shown = formatCoinAddress(coinType, encoded.value.addressBytes)
		assert.equal(shown, coinType === COIN_ETH ? address.toLowerCase() : address)
		const again = encodeCoinAddress(lookupCoin(coinType), shown)
		assert.ok(again.ok, `expected the shown form ${shown} to be accepted back`)
		assert.equal(again.value.addressBytes, encoded.value.addressBytes)
	}
})

// The version byte of a base58check address is not stored.
test('a P2SH address is shown in the coin\'s primary version form and still holds the same hash', () => {
	const encoded = encodeCoinAddress(lookupCoin(BTC_COIN_TYPE), BTC_P2SH)
	assert.ok(encoded.ok)
	const shown = formatCoinAddress(BTC_COIN_TYPE, encoded.value.addressBytes)
	assert.equal(shown, '1HT7xU2Ngenf7D4yocz2SAcnNLW7rK8d4E')
	const again = encodeCoinAddress(lookupCoin(BTC_COIN_TYPE), shown)
	assert.ok(again.ok)
	assert.equal(again.value.addressBytes, encoded.value.addressBytes)
})

test('bytes that are not an address their coin\'s format accepts are shown as their own hex', () => {
	const malformed: readonly (readonly [bigint, Hex])[] = [
		// Too short to be a hash and too short to be a witness program.
		[BTC_COIN_TYPE, '0x00112233'],
		// Witness version 0 with a 40-byte program, which no version 0 address carries.
		[BTC_COIN_TYPE, `0x00${'11'.repeat(40)}`],
		// Dogecoin has no bech32 form, so a witness-shaped value has no text form for it either.
		[DOGE_COIN_TYPE, `0x00${'11'.repeat(20)}`],
		// A Solana public key is 32 bytes.
		[SOL_COIN_TYPE, `0x${'11'.repeat(31)}`],
		// A coin this module has no encoder for is shown as the bytes the resolver holds.
		[12345n, '0xdeadbeef'],
	]
	for (const [coinType, bytes] of malformed) {
		assert.equal(formatCoinAddress(coinType, bytes), bytes, `expected ${bytes} to stay hex for coin type ${coinType.toString()}`)
	}
})
