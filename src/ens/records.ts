import { COIN_ETH, CURATED_COINS, MAX_COIN_TYPE, decodeCoinAddress, encodeCoinAddress, lookupCoin } from './coins.js'
import { decodeContenthash, encodeContenthash, storedContenthashText } from './contenthash.js'
import { isHexBytes } from './addresses.js'
import type { Result } from '../result.js'

export type RecordField =
	| { readonly kind: 'address'; readonly coinType: bigint }
	| { readonly kind: 'text'; readonly key: string }
	| { readonly kind: 'contenthash' }

export type RecordEntry = {
	readonly field: RecordField
	readonly fetched: string
	readonly draft: string
}

export type RecordChange = {
	readonly field: RecordField
	readonly value: string
}

export type RecordRead = {
	readonly field: RecordField
	readonly value: string
}

// A row names itself with `recordFieldKey`, so a failure about one row carries that name and a view can put the message beside the input that produced it.
export type RecordFieldKey = `address:${string}` | `text:${string}` | 'contenthash'

export type RecordDraftError = {
	readonly kind: 'input'
	readonly field: RecordFieldKey
	readonly message: string
}

const TEXT_RECORD_KEYS = ['description', 'url', 'email', 'com.twitter', 'com.github', 'avatar'] as const

// The bytes a content-hash setter takes, refused in one sentence: this module raises it for a draft, and `ens/record-store.ts` raises the same sentence for a write request built from anywhere else, so the record kind has one refusal rather than one per tier.
export const CONTENT_HASH_BYTES_TEXT = 'Type a content hash as 0x-prefixed bytes.'

// Two rows for one record cannot both be written, and the row a reader added is the one they remove: the panel's adders refuse a duplicate with this sentence, so one case reads the same wherever it is met.
export const DUPLICATE_RECORD_ROW_TEXT = 'You have two rows for the same record. Remove one of them.'

// The one record both systems can write with a two-argument setter, so it is named once: the Reverse tab's first step writes this field, and a read of it is the forward answer a reverse record is checked against.
export const ETH_ADDRESS_FIELD: RecordField = { kind: 'address', coinType: COIN_ETH }

export function curatedRecordFields(): readonly RecordField[] {
	return [
		...CURATED_COINS.map((coin): RecordField => ({ kind: 'address', coinType: coin.coinType })),
		...TEXT_RECORD_KEYS.map((key): RecordField => ({ kind: 'text', key })),
		{ kind: 'contenthash' },
	]
}

export function recordFieldKey(field: RecordField): RecordFieldKey {
	switch (field.kind) {
		case 'address':
			return `address:${field.coinType.toString()}`
		case 'text':
			return `text:${field.key}`
		case 'contenthash':
			return 'contenthash'
	}
}

// The inverse of `recordFieldKey`, so an input can carry its own record in its `name` attribute and one handler serves every row: the field identity travels with the DOM node instead of a per-row closure.
export function parseRecordFieldKey(key: string): RecordField | null {
	if (key === 'contenthash') return { kind: 'contenthash' }
	const separator = key.indexOf(':')
	if (separator < 0) return null
	const kind = key.slice(0, separator)
	const rest = key.slice(separator + 1)
	if (kind === 'address') {
		if (!/^[0-9]+$/.test(rest)) return null
		const coinType = BigInt(rest)
		return coinType <= MAX_COIN_TYPE ? { kind: 'address', coinType } : null
	}
	if (kind === 'text') return rest.length === 0 ? null : { kind: 'text', key: rest }
	return null
}

export function recordFieldLabel(field: RecordField): string {
	switch (field.kind) {
		case 'address': {
			const coin = lookupCoin(field.coinType)
			// The coin table knows a coin by its encoder rather than by its label: raw hex bytes are the format of a coin type no row in the table names, so that kind is what decides whether the row can say the coin's name.
			return coin.format.kind !== 'hex' ? `${coin.name} address` : `Coin type ${coin.coinType.toString()} address`
		}
		case 'text':
			return field.key
		case 'contenthash':
			return 'Content hash'
	}
}

// A row label is the bare key because the group heading above the row names the kind of record it edits; a sentence about the same record has no heading above it, so its phrase names the kind and the noun, which is the one form every sentence about a record is built from.
export function recordFieldPhrase(field: RecordField): string {
	return field.kind === 'text' ? `${field.key} text record` : `${recordFieldLabel(field)} record`
}

// The one name for the record the Reverse tab's first step writes, derived here rather than assembled by each module that names it: a control's label, the refusal beside it, a read's failure and a settlement's sentence all say this phrase, and the noun is attached in one place.
export const ETH_ADDRESS_RECORD_PHRASE: string = recordFieldPhrase(ETH_ADDRESS_FIELD)

// A content-hash row is edited in the text form, so its draft begins as the CID the stored bytes name: a box holding the ENSIP-7 bytes would ask the reader to decode them before they could recognise their own content hash.
// A value this app cannot read keeps its bytes, because the row still has to show what the resolver holds and the panel says that it cannot read it.
// A value it can read but cannot re-encode keeps its bytes too: the box would otherwise hold a draft the encoder refuses, and one such row would refuse every other row of the name's save.
function rowDraft(field: RecordField, value: string): string {
	if (field.kind !== 'contenthash') return value
	const shown = storedContenthashText(value)
	if (shown === null) return value
	return encodeContenthash(shown).ok ? shown : value
}

export function createRecordEntries(reads: readonly RecordRead[], extraFields: readonly RecordField[] = []): readonly RecordEntry[] {
	const fetched = new Map<string, string>()
	for (const read of reads) fetched.set(recordFieldKey(read.field), read.value)
	const listed = new Set<string>()
	const entries: RecordEntry[] = []
	// Every curated row and every row the reader added is listed in every state, because the set of rows is decided by the curated list and never by the answer: a coin the name holds no value for is a row whose landed value is empty, and a row inserted on landing would push the text group, the content-hash group, both adders and the save control down the panel as the answer arrived.
	// A record named twice — by the curated list and by an added row — is one row, because the diff refuses a save whose two rows edit the same record.
	for (const field of [...curatedRecordFields(), ...extraFields]) {
		const key = recordFieldKey(field)
		if (listed.has(key)) continue
		const value = fetched.get(key) ?? ''
		listed.add(key)
		entries.push({ field, fetched: value, draft: rowDraft(field, value) })
	}
	return entries
}

// Comparing canonical values means a draft that re-encodes the same bytes writes nothing, whichever URI or address form the user typed.
// Whitespace around a value is stripped before it is compared or written: a stray space must not turn an untouched record into a write.
// The stored form is accepted as it stands — hex bytes are what a resolver holds and what the panel shows for a stored value — because a resolver can hold bytes no encoder here produces and the editor still has to show, compare and replace them.
// It is also the form the content-hash box keeps: the row takes the CID the reader recognises and the hex bytes a stored value holds, so a paste of either form reaches the same comparison.
export function canonicalRecordValue(field: RecordField, draft: string): Result<string, RecordDraftError> {
	const trimmed = draft.trim()
	const key = recordFieldKey(field)
	switch (field.kind) {
		case 'text': {
			if (field.key.length === 0 || field.key !== field.key.trim()) {
				return { ok: false, error: { kind: 'input', field: key, message: 'Type the text record key without spaces around it.' } }
			}
			return { ok: true, value: trimmed }
		}
		case 'address': {
			if (trimmed.length === 0) return { ok: true, value: '' }
			if (isHexBytes(trimmed)) return { ok: true, value: trimmed.toLowerCase() }
			const encoded = encodeCoinAddress(lookupCoin(field.coinType), trimmed)
			if (!encoded.ok) return { ok: false, error: { kind: 'input', field: key, message: encoded.error.message } }
			return { ok: true, value: encoded.value.addressBytes }
		}
		case 'contenthash': {
			if (trimmed.length === 0) return { ok: true, value: '' }
			// `0x` is the encoded value `encodeContenthash('')` returns for a cleared record, so it is the empty record rather than a CID the parser refused: it compares as no change and writes no bytes.
			if (isHexBytes(trimmed)) return { ok: true, value: trimmed === '0x' ? '' : trimmed.toLowerCase() }
			return encodeContenthash(trimmed)
		}
	}
}

// The hex bytes a row already holds stay byte-identical in the comparison above, so the two encodings of one CID have to meet somewhere else: this reduces a readable content hash to the bytes its own text form re-encodes to.
// Without it a resolver holding a non-canonical encoding of one CID — a codec written in more varint bytes than it needs, say — would register as a change against the box that shows its CID, and an untouched row would send a transaction that rewrote it.
function comparableRecordValue(field: RecordField, value: string): string {
	if (field.kind !== 'contenthash' || !isHexBytes(value)) return value
	const decoded = decodeContenthash(value)
	if (!decoded.ok || decoded.value.length === 0) return value
	const reencoded = encodeContenthash(decoded.value)
	return reencoded.ok ? reencoded.value : value
}

// Hex bytes are the one form the canonicaliser cannot verify by encoding, so without this a draft carrying four bytes as a coin address, or arbitrary bytes as a content hash, would reach the resolver.
// The coin kind has one rule about its bytes and it belongs to the coin table: `decodeCoinAddress` refuses a length the coin's format cannot hold, and its sentence is the one the record store raises too, so a draft and a write request cannot be refused in different words.
function writableRecordValue(field: RecordField, value: string): Result<string, RecordDraftError> {
	switch (field.kind) {
		case 'text':
			return { ok: true, value }
		case 'address': {
			if (value.length === 0) return { ok: true, value }
			const checked = decodeCoinAddress(lookupCoin(field.coinType), value)
			if (!checked.ok) return notWritable(field, checked.error.message)
			return { ok: true, value: checked.value }
		}
		case 'contenthash': {
			if (value.length === 0) return { ok: true, value }
			// The narrowing `decodeContenthash` needs, refused with the one sentence for the kind rather than the CID parser's, which a value of these bytes is not asking about.
			if (!isHexBytes(value)) return notWritable(field, CONTENT_HASH_BYTES_TEXT)
			const decoded = decodeContenthash(value)
			if (!decoded.ok) return notWritable(field, decoded.error.message)
			return { ok: true, value }
		}
	}
}

// Whether two canonical values are the same record, which is the one comparison the diff and the hint under a box both make: a content hash is compared by the bytes its text form names, so a draft that re-encodes the stored value is no change in either place.
function isChangedValue(field: RecordField, canonical: string, stored: string): boolean {
	return comparableRecordValue(field, canonical) !== comparableRecordValue(field, stored)
}

// Whether a row's draft would write nothing, asked by the view so the hint under a box and the save cannot disagree about what counts as a change: a draft the canonicaliser refuses answers `false`, because that row is an error the save reports rather than one it skips.
export function recordEntryIsUnchanged(entry: RecordEntry): boolean {
	const canonical = canonicalRecordValue(entry.field, entry.draft)
	const stored = canonicalRecordValue(entry.field, entry.fetched)
	if (!canonical.ok || !stored.ok) return false
	return !isChangedValue(entry.field, canonical.value, stored.value)
}

// Only a value that would be written is held to its coin's rules, which is what leaves a record this app cannot read replaceable by a draft it can.
export function diffRecords(entries: readonly RecordEntry[]): Result<readonly RecordChange[], RecordDraftError> {
	const seen = new Set<string>()
	const changes: RecordChange[] = []
	for (const entry of entries) {
		const key = recordFieldKey(entry.field)
		if (seen.has(key)) {
			return { ok: false, error: { kind: 'input', field: key, message: DUPLICATE_RECORD_ROW_TEXT } }
		}
		seen.add(key)
		const canonical = canonicalRecordValue(entry.field, entry.draft)
		if (!canonical.ok) return canonical
		const stored = canonicalRecordValue(entry.field, entry.fetched)
		if (!stored.ok) return stored
		if (!isChangedValue(entry.field, canonical.value, stored.value)) continue
		const writable = writableRecordValue(entry.field, canonical.value)
		if (!writable.ok) return writable
		changes.push({ field: entry.field, value: writable.value })
	}
	return { ok: true, value: changes }
}

function notWritable(field: RecordField, message: string): Result<never, RecordDraftError> {
	return { ok: false, error: { kind: 'input', field: recordFieldKey(field), message } }
}
