import { ETH_DECIMALS, MAX_TIMESTAMP_SECONDS, SECONDS_PER_DAY, USDC_DECIMALS } from '../ens/addresses.js'
import type { AppError } from '../errors.js'

export function formatChainId(chainId: bigint): string {
	return chainId.toString()
}

// Truncated toward zero rather than rounded, so a printed price is never more than the user pays, and cut at six digits because 0.000001 is one USDC base unit, the finest step a USDC amount moves in, and because `formatEth` shares that cut so a wei figure never prints finer than a USDC one (docs/STYLE.md, section 6.5).
const MAX_FRACTION_DIGITS = 6

export function formatUnits(value: bigint, decimals: number): string {
	if (!Number.isInteger(decimals) || decimals < 0) throw new Error(`formatUnits needs a whole number of decimals, not ${decimals.toString()}`)
	const scale = 10n ** BigInt(decimals)
	const isNegative = value < 0n
	const absolute = isNegative ? -value : value
	const whole = absolute / scale
	const fraction = (absolute % scale).toString().padStart(decimals, '0').slice(0, MAX_FRACTION_DIGITS).replace(/0+$/, '')
	if (whole === 0n && fraction === '') return isNegative || absolute === 0n ? '0' : '<0.000001'
	const magnitude = fraction === '' ? whole.toString() : `${whole.toString()}.${fraction}`
	return isNegative ? `-${magnitude}` : magnitude
}

export function formatEth(wei: bigint): string {
	return `${formatUnits(wei, ETH_DECIMALS)} ETH`
}

export function formatUsdc(units: bigint): string {
	return `${formatUnits(units, USDC_DECIMALS)} USDC`
}

const UNFORMATTABLE_DATE_TEXT = 'a date outside the range this app shows'

// A block time is a fact about the chain, so the date is UTC: the reader's local zone would move it across midnight.
// hyperapp renders inside an animation-frame callback, where a throw stops every later render of the session, so an out-of-range value is answered with `UNFORMATTABLE_DATE_TEXT` instead of thrown.
export function formatDate(timestampSeconds: bigint): string {
	if (timestampSeconds < 0n || timestampSeconds > MAX_TIMESTAMP_SECONDS) return UNFORMATTABLE_DATE_TEXT
	return new Date(Number(timestampSeconds) * 1000).toISOString().slice(0, 10)
}

export function formatRecordCount(count: number): string {
	return count === 1 ? '1 record' : `${count.toString()} records`
}

export function formatDays(seconds: bigint): string {
	const days = seconds / SECONDS_PER_DAY
	if (days <= 0n) return 'less than a day'
	return days === 1n ? '1 day' : `${days.toString()} days`
}

// The one rendering of a failure kept outside the error union, so every view says the same thing about the same kind.
// The cancellation sentence `errorText` renders is the one for a cancelled `connect`, where no transaction existed, while `TX_NOTHING_SENT` in `ui/tx-status.ts` is the sentence for a cancelled send, which can say that nothing was sent or charged.
export function errorText(error: AppError): string {
	switch (error.kind) {
		case 'rejected':
			return 'The wallet cancelled the request.'
		case 'input':
			return error.message
		case 'timeout':
			return error.message
		case 'transport':
			return error.message
		case 'reverted':
			return error.reason === null ? 'The call reverted with no reason given.' : `The call reverted: ${error.reason}`
		case 'unsupported':
			return error.what
	}
}
