import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_TIMESTAMP_SECONDS } from '../../src/ens/addresses.js'
import { RpcTimeoutError } from '../../src/chain/chain-client.js'
import { toAppError } from '../../src/errors.js'
import { errorText, formatChainId, formatDate, formatDays, formatEth, formatRecordCount, formatUnits, formatUsdc } from '../../src/ui/format.js'

test('formatChainId renders the decimal chain id', () => {
	assert.equal(formatChainId(1n), '1')
	assert.equal(formatChainId(11155111n), '11155111')
})

test('formatUnits truncates toward zero, so a displayed price is never more than the charge', () => {
	assert.equal(formatUnits(1_000_000n, 6), '1')
	assert.equal(formatUnits(1_020_000n, 6), '1.02')
	assert.equal(formatUnits(8_000_021n, 6), '8.000021')
	assert.equal(formatUnits(0n, 6), '0')
	assert.equal(formatUnits(1n, 6), '0.000001')
	assert.equal(formatUnits(2n, 18), '<0.000001')
	assert.equal(formatUnits(1_000_000_000_000_000_000n, 18), '1')
	assert.equal(formatUnits(1_234_567_890_123_456_789n, 18), '1.234567')
})

test('formatEth and formatUsdc print the amount with the symbol of the decimals it is read in', () => {
	assert.equal(formatEth(1_000_000_000_000_000_000n), '1 ETH')
	assert.equal(formatEth(1_234_567_890_123_456_789n), '1.234567 ETH')
	assert.equal(formatEth(2n), '<0.000001 ETH')
	assert.equal(formatUsdc(1_240_000n), '1.24 USDC')
	assert.equal(formatUsdc(0n), '0 USDC')
})

test('formatDate reads a chain timestamp in UTC', () => {
	assert.equal(formatDate(0n), '1970-01-01')
	assert.equal(formatDate(1_794_840_167n), '2026-11-16')
})

test('formatDate answers a stated fallback for a timestamp it cannot print instead of throwing', () => {
	assert.equal(formatDate(MAX_TIMESTAMP_SECONDS), '9999-12-31')
	for (const timestamp of [MAX_TIMESTAMP_SECONDS + 1n, BigInt(Number.MAX_SAFE_INTEGER) + 1n, 2n ** 200n, -1n]) {
		assert.equal(formatDate(timestamp), 'a date outside the range this app shows', `expected ${timestamp.toString()} to fall back`)
	}
})

test('formatDays counts whole days from a chain duration', () => {
	assert.equal(formatDays(86_400n), '1 day')
	assert.equal(formatDays(400n * 86_400n), '400 days')
	assert.equal(formatDays(86_399n), 'less than a day')
})

test('formatRecordCount is singular for one record and plural for none or many', () => {
	assert.equal(formatRecordCount(0), '0 records')
	assert.equal(formatRecordCount(1), '1 record')
	assert.equal(formatRecordCount(2), '2 records')
})

test('errorText says the same thing for each error kind', () => {
	assert.equal(errorText({ kind: 'rejected' }), 'The wallet cancelled the request.')
	assert.equal(errorText({ kind: 'input', field: 'name', message: 'Type the .eth name you want to renew.' }), 'Type the .eth name you want to renew.')
	// The timeout sentence is the one `chain/chain-client.ts` raises, mapped through `toAppError`, so this case reads the copy a panel shows for a bound that elapsed rather than a message nothing produces.
	const timedOut = toAppError(new RpcTimeoutError('The read did not come back from your wallet in time, so nothing was shown. Reload this page to try again.'))
	assert.equal(errorText(timedOut), 'The read did not come back from your wallet in time, so nothing was shown. Reload this page to try again.')
})
