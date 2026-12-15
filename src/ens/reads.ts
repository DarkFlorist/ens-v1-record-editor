import type { Address, Hex } from './addresses.js'
import { BASE_REGISTRAR, ENS_V2_ETH_REGISTRY, ETH_RENEWER_V1, GWEI_GRACE_PERIOD_SECONDS, GWEI_NAME_NFT, MAX_TIMESTAMP_SECONDS, NAME_WRAPPER, REGISTRY, SECONDS_PER_DAY, USDC, ZERO_ADDRESS } from './addresses.js'
import { isAddress, sameAddress } from './addresses.js'
import { baseRegistrar, decodeResult, encodeCall, encodeCallWithoutArguments, ensV2Registry, ethRenewerV1, gweiNameNft, gweiReverse, nameWrapper, registry, resolverAddrCoin, resolverRecordRead, reverseResolver, usdc } from '../eth/abi.js'
import { bytesToHex, hexToBytes } from '../eth/hex.js'
import type { Namehash, ParsedName } from './names.js'
import { labelByteLength, namehash, normalizeName, parseName, reverseNodeFor, TLD_ETH, TLD_GWEI, tokenIdFor } from './names.js'
import { COIN_ETH, formatCoinAddress } from './coins.js'
import { curatedRecordFields, ETH_ADDRESS_FIELD, ETH_ADDRESS_RECORD_PHRASE, recordFieldPhrase } from './records.js'
import type { RecordField, RecordRead } from './records.js'
import { ethRecordStore, gweiRecordStore, recordOwnerRead, recordReadRequest, recordWriteProbes } from './record-store.js'
import type { EthRecordStore, GweiRecordStore, RecordCall, RecordReadRequest, RecordStore } from './record-store.js'
import type { BlockHeader, ChainClient } from '../chain/chain-client.js'
import { RpcRevertError, RpcTransportError, TRY_AGAIN_TEXT } from '../chain/chain-client.js'
import type { AppError } from '../errors.js'
import { toAppError } from '../errors.js'
import type { Result } from '../result.js'

export type NameState =
	| { readonly status: 'active' }
	| { readonly status: 'in-grace'; readonly graceEndsAt: bigint }
	| { readonly status: 'expired-past-grace' }
	| { readonly status: 'not-registered' }

// The states in which `NameNFT`'s setters revert `Expired()`, which is every state but active because the one condition the contract enforces is that the name is active, grace included.
export type InactiveNameState = Exclude<NameState, { readonly status: 'active' }>

// The one holder the UI names: `owner` is the account every panel names, so it is the registry's answer for an unwrapped name and the wrapper's own answer for a wrapped one — the wrapper's address is no account to name, and a wrapper that reports no holder leaves the holder undetermined rather than standing its own address in for one.
// The registry's answer and the wrapper's holder that deriving it takes are read inside this module and are not published, so no caller can choose between them, and `isWrapped` is what tells a panel that a missing holder came from the wrapper rather than from a name nobody holds (docs/RESEARCH.md, sections 4.3 and 5).
export type NodeOwnership = {
	readonly owner: Address | null
	readonly isWrapped: boolean
}

export type EthRenewalQuote = {
	readonly name: string
	readonly durationSeconds: bigint
	readonly quoteUnits: bigint
	readonly blockNumber: bigint
}

export type EthNameStatus = {
	readonly name: string
	readonly node: Namehash
	readonly label: string
	readonly tokenId: bigint
	readonly expiry: bigint
	readonly state: NameState
	readonly clock: BlockHeader
	readonly gracePeriodSeconds: bigint
	// The time left before expiry is decided here beside the grace arithmetic, against the block the read was made at, so no panel subtracts the clock from an expiry itself.
	readonly remainingUntilExpirySeconds: bigint
	// The renewer's remaining-grace answer is read beside the expiry so the two can be compared here rather than in a view: it is zero outside the grace window.
	readonly remainingGracePeriodSeconds: bigint
	readonly isRenewable: boolean
	readonly ownership: NodeOwnership
	readonly quote: EthRenewalQuote | null
}

export type GweiNameStatus = {
	readonly name: string
	readonly label: string
	// `NameNFT` prices a name by the label's byte length while its expiry, owner and renewal calls take the token id: the two figures are not interchangeable keys, so a price looked up by token id is not the price of that name.
	readonly labelByteLength: number
	readonly tokenId: bigint
	readonly expiry: bigint
	readonly state: NameState
	readonly clock: BlockHeader
	readonly gracePeriodSeconds: bigint
	// The same two figures as `EthNameStatus`, worked out the same way: `NameNFT` has no grace getter, so the grace window is the expiry arithmetic alone, and the renewal panel renders what is decided here rather than a figure a view recomputed.
	readonly remainingUntilExpirySeconds: bigint
	readonly remainingGracePeriodSeconds: bigint
	readonly feeWei: bigint
	readonly owner: Address | null
}

export type UsdcSnapshot = {
	readonly balanceUnits: bigint
	readonly allowanceUnits: bigint
}

type RecordsSnapshot = {
	readonly blockNumber: bigint
	readonly values: readonly RecordRead[]
}

// The answer a write-permission read gave, carried with the store it is about: the store travels because it is the record store that answered, and every later read and write of those records goes through it.
// The union is per system, because each system can reach only its own states: a `.eth` name the registry points at no resolver has no record store at all, and the `.eth` resolver refuses an account with a dry run (`not-writable`), while `NameNFT` answers on the token alone and refuses with `not-owner` or `expired`, never with a missing resolver and never with a resolver's dry run.
// A refusal that has an account to name carries it as an `Address` and never as a sentence, because formatting an address belongs to `ui/address.ts` (docs/STYLE.md, section 6.7).
// The `.eth` refusal names none: the caller's own `readNodeOwnership` answered the effective holder in the same round, and that loaded read is the one channel the panel reads it from, so a second copy here would be one fact with two possible answers.
export type EthWritePermission =
	| { readonly permission: 'writable'; readonly store: EthRecordStore }
	| { readonly permission: 'no-permission'; readonly store: EthRecordStore; readonly reason: 'not-writable' }
	| { readonly permission: 'no-resolver' }

export type GweiWritePermission =
	| { readonly permission: 'writable'; readonly store: GweiRecordStore }
	| { readonly permission: 'no-permission'; readonly store: GweiRecordStore; readonly reason: 'not-owner'; readonly owner: Address | null }
	| { readonly permission: 'no-permission'; readonly store: GweiRecordStore; readonly reason: 'expired'; readonly nameState: InactiveNameState }

// The refusal a `.gwei` read can answer, narrowed to what the panel renders: the state travels with it because the three states have different remedies, and the `not-owner` state carries the holder the same read answered, `null` when that answer was the zero address.
export type GweiNoPermission = Extract<GweiWritePermission, { readonly permission: 'no-permission' }>

// The union the one entrypoint answers with, and the only place it is named: a caller that already holds a store's kind is typed to that system's own answer, so no caller needs the union and none is exported.
type WritePermission = EthWritePermission | GweiWritePermission

// A primary name is the reverse record an account sets to say which name it is: `.gwei` through `NameNFT`'s own reverse surface, and ENSv1 through the resolver the v1 registry reports for the account's reverse node.
// Neither system's read borrows the other's contract, and neither reaches anywhere but the connected wallet's provider.
export type PrimaryNameSystem = 'eth' | 'gwei'

// An unset answer carries why, because the reasons are different facts: `not-set` is an account with no reverse record, and `not-cross-checked` is a reverse record holding a string this app cannot normalize into a name, so there is no name to check.
// An unconfirmed name is never shown as a name: without the forward check it is a string its setter chose.
type PrimaryNameUnsetReason = 'not-set' | 'not-cross-checked'

// `disconnected` is the reverse record naming a name that does not resolve forward to this account: a forward record pointing at another account, one that is unset, and a resolver this app cannot read are one fact to the reader, whose name does not come back to them.
// It carries the reverse-answered name and no account, because the name is the whole of what the tab's value line prints and the account the reader acts on is the target's own `forward`, read from the record the step writes.
// The name travels because that is the name the reverse answer holds: the name in the shared box may be a different one that resolves to this account, and stating that name as the disconnected one would assert something false about it.
export type PrimaryName =
	| { readonly status: 'set'; readonly name: string; readonly system: PrimaryNameSystem }
	| { readonly status: 'unset'; readonly reason: PrimaryNameUnsetReason }
	| { readonly status: 'unset'; readonly reason: 'disconnected'; readonly name: string }

// A snapshot the UI shows is usually several reads — every added name, the USDC balance, the allowance, the resolver, its records — and a read that resolved its own "latest" would make the `blockNumber` the panel records a block none of the numbers came from.
type ReadRound = {
	readonly block: BlockHeader
	readonly client: ChainClient
}

export async function readRound(client: ChainClient): Promise<Result<ReadRound, AppError>> {
	return settle(async () => {
		const block = await client.readLatestBlock()
		return { block, client: pinnedTo(client, block) }
	})
}

function pinnedTo(client: ChainClient, block: BlockHeader): ChainClient {
	return {
		readLatestBlock: async () => block,
		readCall: (request) => client.readCall({ ...request, blockNumber: request.blockNumber ?? block.blockNumber }),
		readBalance: (account) => client.readBalance(account, block.blockNumber),
		readReceipt: (hash) => client.readReceipt(hash),
		readTransactionNonce: (hash) => client.readTransactionNonce(hash),
		readTransactionCount: (account) => client.readTransactionCount(account),
	}
}

// The expiry and the contract are two readings of one boundary, so a name they disagree about has no state this module can state and no price it can quote: both banners end on the one sentence, whichever pair of figures disagreed.
const NOTHING_SHOWN_UNTIL_AGREED = 'Nothing is shown for this name until the two agree, so you cannot renew it here.'

export async function readEthStatus(name: string, durationSeconds: bigint, client: ChainClient): Promise<Result<EthNameStatus, AppError>> {
	const parsed = parseName(name)
	if (!parsed.ok) return { ok: false, error: parsed.error }
	const target = ethTargetFor(parsed.value)
	if (!target.ok) return { ok: false, error: target.error }

	const read = await settle(() => readEthNameStatus(target.value, durationSeconds, client))
	if (!read.ok) return read

	const isLive = read.value.state.status === 'active' || read.value.state.status === 'in-grace'
	if (read.value.isRenewable !== isLive) {
		return {
			ok: false,
			error: {
				kind: 'unsupported',
				what: `${read.value.name} is ${describeState(read.value.state)}, but the renewal contract reports it ${read.value.isRenewable ? 'renewable' : 'not renewable'}. ${NOTHING_SHOWN_UNTIL_AGREED}`,
			},
		}
	}
	// The grace window is read from two sources that have to agree: the renewer's remaining-grace answer and the expiry arithmetic are two statements about one boundary, and a panel renders one of them.
	const arithmeticRemainingSeconds = arithmeticRemainingGraceSeconds(read.value.state, read.value.clock.timestampSeconds)
	const graceGapSeconds = arithmeticRemainingSeconds - read.value.remainingGracePeriodSeconds
	const graceGap = graceGapSeconds < 0n ? -graceGapSeconds : graceGapSeconds
	// The comparison is relaxed to `in-grace` rather than guarded against a zero answer: the arithmetic answers zero outside the window, so a non-zero remaining-grace answer the contract returns there is ignored on purpose, because the expiry has already decided the state and only a name inside the window is refused when the two figures disagree (docs/RESEARCH.md, sections 2 and 2.3).
	if (read.value.state.status === 'in-grace' && graceGap > GRACE_AGREEMENT_SECONDS) {
		return {
			ok: false,
			error: {
				kind: 'unsupported',
				what: `${read.value.name}'s expiry leaves ${describeGraceWindow(arithmeticRemainingSeconds)} of grace, but the renewal contract reports ${describeGraceWindow(read.value.remainingGracePeriodSeconds)} left. ${NOTHING_SHOWN_UNTIL_AGREED}`,
			},
		}
	}
	if (read.value.quote !== null && read.value.quote.quoteUnits === 0n) {
		return {
			ok: false,
			error: { kind: 'unsupported', what: `The renewal contract quoted a price of zero for ${read.value.name}, so you cannot renew it here.` },
		}
	}
	return read
}

export async function readGweiStatus(name: string, client: ChainClient): Promise<Result<GweiNameStatus, AppError>> {
	const parsed = parseName(name)
	if (!parsed.ok) return { ok: false, error: parsed.error }
	const target = gweiTargetFor(parsed.value)
	if (!target.ok) return { ok: false, error: target.error }

	const read = await settle(async () => {
		const clock = await client.readLatestBlock()
		const readAt = (data: Hex): Promise<Hex> => client.readCall({ to: GWEI_NAME_NFT, data, blockNumber: clock.blockNumber })
		const facts = await gweiFactsAt(target.value.tokenId, clock, readAt)
		// `getFee` is keyed by the label's byte length, not by the token id: a live read of `getFee(tokenId)` answers the cheapest tier for every name (docs/RESEARCH.md, section 6).
		// `getFee` is `pure` and computed from that byte length in code, with no owner and no fee setter on the contract (docs/RESEARCH.md, section 13), so this answer is the price every read of the same name returns and the renewal is priced from it alone.
		const feeWei = decodeResult(gweiNameNft.getFee, await readAt(encodeCall(gweiNameNft.getFee, BigInt(target.value.labelByteLength))))
		return { clock, facts, feeWei }
	})
	if (!read.ok) return read
	const { clock, facts, feeWei } = read.value
	if (feeWei === 0n) {
		return { ok: false, error: { kind: 'unsupported', what: `The .gwei contract quoted a fee of zero for ${target.value.name}, so you cannot renew it here.` } }
	}
	return {
		ok: true,
		value: {
			name: target.value.name,
			label: target.value.label,
			labelByteLength: target.value.labelByteLength,
			tokenId: target.value.tokenId,
			expiry: facts.expiry,
			state: facts.state,
			clock,
			gracePeriodSeconds: GWEI_GRACE_PERIOD_SECONDS,
			remainingUntilExpirySeconds: remainingUntilExpirySeconds(facts.state, facts.expiry, clock.timestampSeconds),
			remainingGracePeriodSeconds: arithmeticRemainingGraceSeconds(facts.state, clock.timestampSeconds),
			feeWei,
			owner: facts.owner,
		},
	}
}

// The expiry, the state it implies and the holder: `NameNFT` answers all three from the token alone, so the renewal status, the Reverse tab's target and the write permission are built from one reading of them and none of them can classify the same name differently.
type GweiNameFacts = {
	readonly expiry: bigint
	readonly state: NameState
	readonly owner: Address | null
}

// The expiry is the one figure the state is classified from, and that classification is this module's single rule: the renewal status, the Reverse tab's target and the write permission all ask it here rather than each deciding what an expiry means.
type GweiTokenState = {
	readonly expiry: bigint
	readonly state: NameState
}

async function gweiStateAt(tokenId: bigint, clock: BlockHeader, readAt: (data: Hex) => Promise<Hex>): Promise<GweiTokenState> {
	const expiry = readExpiry(decodeResult(gweiNameNft.expiresAt, await readAt(encodeCall(gweiNameNft.expiresAt, tokenId))), 'The expiry of this .gwei name')
	return { expiry, state: nameStateFor(expiry, clock.timestampSeconds, GWEI_GRACE_PERIOD_SECONDS) }
}

// `ownerOf` reverts for an id that was never minted, so it is read only for a registered name: the callers below ask it after an expiry that is not zero, or for a name whose state is active.
async function gweiOwnerAt(tokenId: bigint, readAt: (data: Hex) => Promise<Hex>): Promise<Address | null> {
	return setAddress(decodeResult(gweiNameNft.ownerOf, await readAt(encodeCall(gweiNameNft.ownerOf, tokenId))), 'The owner of this .gwei name')
}

// The renewal price is not one of these facts, because a renewal is not what they are for: a `.gwei` name's state, its holder and its ETH address record are what setting a primary name asks about, and the fee the renewal contract charges cannot refuse that read.
// The token id is the argument rather than a target, because the callers hold the id alone: `expiresAt` and `ownerOf` are two reads of one token, and a caller that already holds them must not pay for them a second time.
async function gweiFactsAt(tokenId: bigint, clock: BlockHeader, readAt: (data: Hex) => Promise<Hex>): Promise<GweiNameFacts> {
	const token = await gweiStateAt(tokenId, clock, readAt)
	const owner = token.expiry === 0n ? null : await gweiOwnerAt(tokenId, readAt)
	return { expiry: token.expiry, state: token.state, owner }
}

// The migration state ENSv2's `.eth` registry reports for a label: `available` and `reserved` are names that registry does not hold, because a reserved one is a premigrated name that is still an ENSv1 name here, and `registered` is a name that belongs to ENSv2 (docs/RESEARCH.md, section 17).
// `unknown` is every answer this app will not act on, and it is the whole of the fail-open policy: a revert, a transport fault, a wallet on another chain, an answer that is not the output its signature declares, a status other than the three, and a name that is not a second-level `.eth` name all land there, so no `.eth` name that works today can be broken by this contract.
export type EnsV2Migration =
	| { readonly status: 'available' }
	| { readonly status: 'reserved' }
	| { readonly status: 'registered' }
	| { readonly status: 'unknown'; readonly error: AppError }

// One read of ENSv2's `.eth` registry, for the migration check alone: the id is the uint256 of the labelhash the BaseRegistrar also keys the name by, so a second-level `.eth` name needs one `eth_call` and no walk of any subregistry.
// `available` is not "never migrated": a name that migrated to ENSv2 and later lapsed reads `available` here, and the ENSv1 reads this app makes of it answer whatever the v1 records still hold.
export async function readEnsV2Migration(name: string, client: ChainClient): Promise<EnsV2Migration> {
	const parsed = parseName(name)
	if (!parsed.ok) return { status: 'unknown', error: parsed.error }
	if (parsed.value.tld !== TLD_ETH || parsed.value.secondLevelDomain === null) {
		return { status: 'unknown', error: { kind: 'input', field: 'name', message: `${parsed.value.name} is not a second-level .eth name, so the ENSv2 registry is not read for it.` } }
	}
	const id = tokenIdFor(parsed.value)
	if (!id.ok) return { status: 'unknown', error: id.error }
	try {
		const clock = await client.readLatestBlock()
		const data = encodeCall(ensV2Registry.getStatus, id.value)
		const answer = decodeResult(ensV2Registry.getStatus, await client.readCall({ to: ENS_V2_ETH_REGISTRY, data, blockNumber: clock.blockNumber }))
		if (answer === 0n) return { status: 'available' }
		if (answer === 1n) return { status: 'reserved' }
		if (answer === 2n) return { status: 'registered' }
		return { status: 'unknown', error: { kind: 'transport', message: `The ENSv2 registry answered ${answer.toString()} for ${parsed.value.name}, which is not a status this app reads.` } }
	} catch (cause) {
		// A failure here is not a read this app reports: the check is advisory, and the behaviour it falls back to is the one every `.eth` name had before ENSv2 was read at all, so nothing is swallowed on the way to a wrong answer.
		return { status: 'unknown', error: toAppError(cause, ENS_V2_ETH_REGISTRY) }
	}
}

// The refusal a migrated `.eth` name earns, and the one place it is worded: the renewal form, the record editor and the Reverse panel all ask this, so the three answers are one sentence, and a name this app cannot classify returns no refusal at all.
export async function ensV2MigrationRefusal(name: string, client: ChainClient): Promise<AppError | null> {
	const migration = await readEnsV2Migration(name, client)
	if (migration.status !== 'registered') return null
	return { kind: 'input', field: 'name', message: ensV2MigrationRefusalText(name) }
}

// The sentence on its own, for the one caller that refuses from an answer it already holds rather than from a read of its own: the Reverse panel's decision refuses the target its read was told is migrated, so the disabled control and the aborted write state one fact in one wording.
export function ensV2MigrationRefusalText(name: string): string {
	return `You cannot renew or change ${name}: it has moved to ENSv2 and is managed there. This app only reads and writes ENSv1 and .gwei names.`
}

export async function readUsdc(wallet: Address, client: ChainClient): Promise<Result<UsdcSnapshot, AppError>> {
	return settle(async () => {
		const clock = await client.readLatestBlock()
		const readAt = (data: Hex): Promise<Hex> => client.readCall({ to: USDC, data, blockNumber: clock.blockNumber })
		const balanceUnits = decodeResult(usdc.balanceOf, await readAt(encodeCall(usdc.balanceOf, wallet)))
		const allowanceUnits = decodeResult(usdc.allowance, await readAt(encodeCall(usdc.allowance, { owner: wallet, spender: ETH_RENEWER_V1 })))
		return { balanceUnits, allowanceUnits }
	})
}

type EthBalanceSnapshot = {
	readonly balanceWei: bigint
}

export async function readEthBalance(wallet: Address, client: ChainClient): Promise<Result<EthBalanceSnapshot, AppError>> {
	return settle(async () => ({ balanceWei: await client.readBalance(wallet) }))
}

// The one resolver lookup, so every answer about a node's records comes from the same place: `Registry.resolver(node)` for the node itself, never the `.eth` TLD's resolver and never a hardcoded address (docs/RESEARCH.md, section 4.5).
// It answers `null` for a name the registry points at no resolver, and that absence is what makes a store for the name's records impossible.
export async function readResolver(node: Namehash, client: ChainClient): Promise<Result<Address | null, AppError>> {
	return settle(async () => {
		const clock = await client.readLatestBlock()
		return resolverAt(node, clock.blockNumber, client)
	})
}

async function resolverAt(node: Namehash, blockNumber: bigint, client: ChainClient): Promise<Address | null> {
	const answer = decodeResult(registry.resolver, await client.readCall({ to: REGISTRY, data: encodeCall(registry.resolver, hexToBytes(node)), blockNumber }))
	return setAddress(answer, 'The resolver for this name')
}

// One read per field the form can show, at the store the caller resolved: which contract answers, how it keys the record, and the one ancillary read its answers are corrected against all belong to `ens/record-store.ts`, so this loop is the same code for a resolver and for `NameNFT`.
// The store names the owner read it needs — `NameNFT`'s ETH getter answers the token owner when no address record is set — and a store with no fallback names none, so the owner is a value this read never branches to fetch.
// That owner is then handed to every request the store builds, because the correction is part of the store's own answer: this loop cannot decode a `.gwei` ETH row without passing it, so the token owner can never be shown as an address record here.
// A `null` store is a `.eth` name with no resolver, which holds no record this app can read: that is an empty answer rather than a failure.
// A `.eth` field whose getter reverts or answers bytes its function does not declare is the unknown resolver the loop raises, while a `.gwei` failure — a revert, an answer its decoder cannot read — stays an error with its reason.
export async function readRecords(store: RecordStore | null, client: ChainClient, extraFields: readonly RecordField[] = []): Promise<Result<RecordsSnapshot, AppError>> {
	return settle(async () => {
		const clock = await client.readLatestBlock()
		if (store === null) return { blockNumber: clock.blockNumber, values: [] }
		const ownerRead = recordOwnerRead(store)
		const owner = ownerRead === null ? null : await tokenOwnerAt(ownerRead, clock.blockNumber, client)
		const fields = [...curatedRecordFields(), ...extraFields]
		const values = await Promise.all(fields.map(async (field) => {
			const request = recordReadRequest(store, field, owner)
			if (store.kind === 'eth') {
				// A getter that does not answer is not a name that holds no record: `driveableAnswer` reports the contract's silence, and `UnknownResolverError` below is where that rule is stated.
				const value = await driveableAnswer(request, clock.blockNumber, client)
				if (value === null) throw new UnknownResolverError()
				return { field, value }
			}
			const answer = await client.readCall({ to: request.to, data: request.data, blockNumber: clock.blockNumber })
			return { field, value: decodedRecordValue(field, request, answer) }
		}))
		return { blockNumber: clock.blockNumber, values }
	})
}

// The bytes a view call answered, or `null` when it reverted: a revert is the contract answering that it will not, while a fault that is not an answer — a timeout, a provider that never replied — stays an error and reaches the panel as a read this app could not make.
// Every reader here that answers a revert with a value — a forward check, the token owner read beside a `.gwei` store, and an `.eth` record getter — asks this one rule rather than writing the test a second time; `ethWritePermission`'s dry run keeps its own test, because the account it sends from is part of a request this helper does not take.
async function answeredCall(to: Address, data: Hex, blockNumber: bigint, client: ChainClient): Promise<Hex | null> {
	try {
		return await client.readCall({ to, data, blockNumber })
	} catch (cause) {
		if (cause instanceof RpcRevertError) return null
		throw cause
	}
}

// `ownerOf` reverts for an id that was never minted, and a name that was never registered holds no record for the fallback to answer: an owner this read cannot name leaves every value as the getter answered rather than failing the whole read.
// Which contract answers and in what Solidity type is the request's own, so this function reads the store's ancillary read the same way it reads a record.
async function tokenOwnerAt(request: RecordReadRequest, blockNumber: bigint, client: ChainClient): Promise<Address | null> {
	const answer = await answeredCall(request.to, request.data, blockNumber, client)
	return answer === null ? null : setAddress(request.decode(answer), 'The owner of this .gwei name')
}

// An answer whose bytes are not the output its function declares is a record this app cannot interpret, so it is reported the way `setAddress` and `readExpiry` report an address and a timestamp: a sentence naming the record that did not come back, rather than the unknown-reason failure the decoder's own throw would reach the panel as.
// Only the `.gwei` reads reach it: an `.eth` getter's undecodable answer makes the resolver one this app cannot drive, which `UnknownResolverError` reports instead.
function decodedRecordValue(field: RecordField, request: RecordReadRequest, answer: Hex): string {
	try {
		return request.decode(answer)
	} catch {
		throw new RpcTransportError(`The ${recordFieldPhrase(field)} ${RECORD_NOT_READABLE_TEXT}`)
	}
}

// A resolver answers its record getters to every caller, so a getter that does not answer is not a name that holds no record: the contract at the address the store names is not one this app can drive, and that is one sentence rather than rows of unset records.
const UNKNOWN_RESOLVER_TEXT = 'Unknown resolver configured.'

// It is raised here and turned into an `AppError` at `settle`, the module's one boundary from a thrown value to a result.
class UnknownResolverError extends Error {
	constructor() {
		super(UNKNOWN_RESOLVER_TEXT)
	}
}

// The answer a getter gave, or `null` when the contract at that address cannot be asked at all: a revert and bytes that are not the declared output are the two ways a contract that is no resolver answers (`UnknownResolverError` above).
// The call is a record call with the decoder for the output its function declares — `RecordReadRequest` where the answer decodes to a value, and the coin-60 getter's own byte decoder — because `decode` throws on bytes that are not that output, which is the same fact as a call that reverted.
async function driveableAnswer<TValue>(call: RecordCall & { readonly decode: (answer: Hex) => TValue }, blockNumber: bigint, client: ChainClient): Promise<TValue | null> {
	const answer = await answeredCall(call.to, call.data, blockNumber, client)
	return answer === null ? null : decodedOrNull(() => call.decode(answer))
}

// Whether the connected account may write is this module's answer, and it is asked per store kind: a `.gwei` store goes to `gweiWritePermission` for the token rules, and an `.eth` store — or no store — to `ethWritePermission` for the resolver dry run.
// The store is an argument because the read layer resolved it once (`readResolver`): the permission answers for the contract whose values the panel read, displayed and diffed, and a second lookup here would be the same fact read twice over.
// `fields` are the record fields the form the answer is rendered beside can send: the `.eth` dry run needs one probe per setter they use, and the `.gwei` answer needs neither, because `NameNFT` authorises on the token alone.
// The overloads are the two systems' own answers: an `.eth` store or no store is asked one way, and a `.gwei` store another, so a caller holding one already knows which states the answer can carry.
// Neither asks for the holder: the `.gwei` refusal names the one its own token read answered, and the `.eth` refusal names none, because the panel reads the holder from the ownership the caller already holds.
export function readWritePermission(store: GweiRecordStore, wallet: Address, fields: readonly RecordField[], client: ChainClient): Promise<Result<GweiWritePermission, AppError>>
export function readWritePermission(store: EthRecordStore | null, wallet: Address, fields: readonly RecordField[], client: ChainClient): Promise<Result<EthWritePermission, AppError>>
export async function readWritePermission(store: RecordStore | null, wallet: Address, fields: readonly RecordField[], client: ChainClient): Promise<Result<WritePermission, AppError>> {
	if (store === null) return { ok: true, value: { permission: 'no-resolver' } }
	return store.kind === 'eth' ? settle(() => ethWritePermission(store, wallet, fields, client)) : settle(() => gweiWritePermission(store, wallet, client))
}

// The resolver authorises per node, but each setter is its own function that can be guarded on its own, so a resolver that accepts `setText` says nothing about `setAddr` or `setContenthash`: every setter the form can send is dry-run with the clearing value, because nothing is sent and only whether the resolver accepts this caller decides the answer.
async function ethWritePermission(store: EthRecordStore, wallet: Address, fields: readonly RecordField[], client: ChainClient): Promise<EthWritePermission> {
	const clock = await client.readLatestBlock()
	// The resolver consults its own approvals, and the wrapper's `setApprovalForAll` does not carry over to it, so no approval query can stand in for this (docs/RESEARCH.md, section 5).
	for (const probe of recordWriteProbes(store, fields)) {
		try {
			await client.readCall({ to: probe.to, data: probe.data, from: wallet, blockNumber: clock.blockNumber })
		} catch (cause) {
			if (cause instanceof RpcRevertError) return { permission: 'no-permission', store, reason: 'not-writable' }
			throw cause
		}
	}
	return { permission: 'writable', store }
}

// `NameNFT` has no operator path and no resolver to consult: every record setter is nonpayable and token-owner-only, so an ERC-721 approval or an operator grant is not a permission to write, and the dry run the `.eth` path makes would report a permission the contract does not grant.
// The setters revert `Expired()` once the name is not active, grace included, so the state is judged first and a non-active name is refused before the holder is asked for: `ownerOf` is not read for a name that is not active, and the refusal the panel shows is the condition the transaction would have hit.
async function gweiWritePermission(store: GweiRecordStore, wallet: Address, client: ChainClient): Promise<GweiWritePermission> {
	const clock = await client.readLatestBlock()
	const readAt = (data: Hex): Promise<Hex> => client.readCall({ to: GWEI_NAME_NFT, data, blockNumber: clock.blockNumber })
	const token = await gweiStateAt(store.tokenId, clock, readAt)
	// The holder is read only for an active name: the setters revert `Expired()` first, so the refusal for every other state is that state alone and `ownerOf` is never asked.
	const owner = token.state.status === 'active' ? await gweiOwnerAt(store.tokenId, readAt) : null
	return gweiPermissionFromFacts(store, wallet, { expiry: token.expiry, state: token.state, owner })
}

// The token's own answer, decided from facts the caller already holds: `NameNFT` authorises on ownership and liveness alone, so the state and the holder one round read are the whole of the question, whether that round was this read or the Reverse tab's target read.
// Deciding it here rather than reading the token a second time is what keeps one block's answer the answer, and the refusal carries the state the read found — never registered, inside the grace window, or past it — because the panel's sentence differs for each, and the holder, because the remedy is to connect that account.
function gweiPermissionFromFacts(store: GweiRecordStore, wallet: Address, facts: GweiNameFacts): GweiWritePermission {
	if (facts.state.status !== 'active') return { permission: 'no-permission', store, reason: 'expired', nameState: facts.state }
	const owner = facts.owner
	if (owner === null || !sameAddress(owner, wallet)) return { permission: 'no-permission', store, reason: 'not-owner', owner }
	return { permission: 'writable', store }
}

export async function readNodeOwnership(node: Namehash, client: ChainClient): Promise<Result<NodeOwnership, AppError>> {
	return settle(async () => {
		const clock = await client.readLatestBlock()
		return ownershipAt(node, clock.blockNumber, client)
	})
}

// One reading of who holds a node, so the record panel's ownership and the renewal status's cannot disagree about it: the registry's answer, and the wrapper's holder only when the registry names the wrapper.
// The effective `owner` is the wrapper's answer whenever the name is wrapped, because the registry's answer there is the wrapper contract itself and no account to name; the two answers it is derived from stay here, where the choice between them is made once.
async function ownershipAt(node: Namehash, blockNumber: bigint, client: ChainClient): Promise<NodeOwnership> {
	const ownerText = decodeResult(registry.owner, await client.readCall({ to: REGISTRY, data: encodeCall(registry.owner, hexToBytes(node)), blockNumber }))
	const registryOwner = setAddress(ownerText, 'The owner of this name')
	const isWrapped = registryOwner !== null && sameAddress(registryOwner, NAME_WRAPPER)
	// A wrapped name's ERC-1155 id is uint256(namehash(fullName)), not the labelhash (docs/RESEARCH.md, section 11): the wrapper holds the node, so the node is its id.
	const wrappedOwner = isWrapped ? wrappedHolderOrNull(await client.readCall({ to: NAME_WRAPPER, data: encodeCall(nameWrapper.ownerOf, BigInt(node)), blockNumber })) : null
	return { owner: isWrapped ? wrappedOwner : registryOwner, isWrapped }
}

// An answer the decoder cannot read names no holder, which is the fact the zero address states too: the wrapper contract is no account to name either, and the panel's sentence for an undetermined owner already says so, so the read keeps that answer rather than failing the whole panel over a fact it can state it does not know.
// A call that never answered is a different fact and stays the error `settle` reports above: this reads the bytes that came back.
function wrappedHolderOrNull(answer: Hex): Address | null {
	const decoded = decodedOrNull(() => decodeResult(nameWrapper.ownerOf, answer))
	if (decoded === null) return null
	const lowered = decoded.toLowerCase()
	if (!isAddress(lowered) || lowered === ZERO_ADDRESS) return null
	return lowered
}

export type InheritedResolver = {
	readonly ancestor: string
	readonly resolver: Address
}

// ENSIP-10 wildcard resolution: a subname with no resolver of its own may still resolve, because an ancestor's resolver can answer for the names below it.
// That resolver is not the node's own, so this app does not write records through it; walking up finds the ancestor to name when explaining why a subname is not editable here.
export async function readInheritedResolver(name: string, client: ChainClient): Promise<Result<InheritedResolver | null, AppError>> {
	const parsed = parseName(name)
	if (!parsed.ok) return { ok: false, error: parsed.error }
	const labels = parsed.value.labels
	if (labels.length < 3) return { ok: true, value: null }
	return settle<InheritedResolver | null>(async () => {
		const clock = await client.readLatestBlock()
		for (let index = 1; index < labels.length; index += 1) {
			const ancestor = labels.slice(index).join('.')
			const resolver = await resolverAt(namehash(ancestor), clock.blockNumber, client)
			if (resolver !== null) return { ancestor, resolver }
		}
		return null
	})
}

// ENSv1 keeps a reverse record on the account's `addr.reverse` node: the registry reports that node's resolver, and `name(bytes32)` at that resolver is the name the account set.
// The forward check is what turns the answer into a name rather than a string an attacker chose: `Registry.resolver(namehash(name))` → `addr(bytes32)` has to answer this wallet, and an unset record, another address, or an answer this app cannot read leaves no primary name to show.
export async function readEthPrimaryName(wallet: Address, client: ChainClient): Promise<Result<PrimaryName, AppError>> {
	return settle<PrimaryName>(async () => {
		const clock = await client.readLatestBlock()
		const reverseNode = reverseNodeFor(wallet)
		const resolver = await resolverAt(reverseNode, clock.blockNumber, client)
		if (resolver === null) return unsetPrimaryName('not-set')
		const answer = await client.readCall({ to: resolver, data: encodeCall(reverseResolver.name, hexToBytes(reverseNode)), blockNumber: clock.blockNumber })
		const recorded = decodeResult(reverseResolver.name, answer)
		if (recorded.length === 0) return unsetPrimaryName('not-set')
		// The reverse record holds the raw string its setter wrote, and a name resolves at the node of its normalized spelling, so the normalization happens on this side of the cross-check rather than in a view.
		const normalized = normalizeName(recorded)
		if (!normalized.ok) return unsetPrimaryName('not-cross-checked')
		const name = normalized.value
		return forwardAnswer(await ethForwardAddress(name, clock.blockNumber, client), wallet, name, 'eth')
	})
}

// `NameNFT` holds its own reverse surface: `reverseResolve(address)` answers the name the account set, and it is empty for an account with none, for an inactive name, and for a name whose ETH record does not point back at the account, so an empty answer is no primary name rather than a failure.
// The contract refuses those cases itself, and the cross-check below repeats the part this app has to see for itself: `getFullName(tokenId)` has to answer the same name and `ownerOf(tokenId)` has to answer this wallet before the name is shown.
export async function readGweiPrimaryName(wallet: Address, client: ChainClient): Promise<Result<PrimaryName, AppError>> {
	return settle<PrimaryName>(async () => {
		const clock = await client.readLatestBlock()
		const data = encodeCall(gweiReverse.reverseResolve, wallet)
		const recorded = decodeResult(gweiReverse.reverseResolve, await client.readCall({ to: GWEI_NAME_NFT, data, blockNumber: clock.blockNumber }))
		if (recorded.length === 0) return unsetPrimaryName('not-set')
		const normalized = normalizeName(recorded)
		if (!normalized.ok) return unsetPrimaryName('not-cross-checked')
		const name = normalized.value
		return forwardAnswer(await gweiForwardHolder(name, clock.blockNumber, client), wallet, name, 'gwei')
	})
}

// The name the reverse read answered is looked up by the token id `ens/names.ts` derives from it, so the one derivation is `tokenIdFor`'s: a name that key answers no id for is a name this app cannot confirm.
// Only a `.gwei` name can be confirmed here, because `tokenIdFor` keys the two systems differently and a name in another system hashes to an id no gwei token holds.
// `resolve(uint256)` is deliberately not the forward read: it answers the token's owner when no ETH address is set, so it would confirm a name for an account whose ETH record is unset (docs/RESEARCH.md, section 6).
// The token's name and its holder are two questions about one token id, and neither answer is an input to the other: the id is `tokenIdFor`'s, derived from the name the reverse read answered before this function is called, so both calls are issued together and one round trip carries the pair.
// The name the contract answers is still the gate on the holder: a token that answers another name ends this read with no holder, and the holder's own answer is dropped rather than returned. A revert on either call is no holder, and a fault on either one that is asked fails the read.
// The answer is the holder rather than a verdict, because the panel states which of "no answer at all" and "another account holds it" it is looking at.
async function gweiForwardHolder(name: string, blockNumber: bigint, client: ChainClient): Promise<Address | null> {
	const parsed = parseName(name)
	if (!parsed.ok || parsed.value.tld !== TLD_GWEI) return null
	const derived = tokenIdFor(parsed.value)
	if (!derived.ok) return null
	const tokenId = derived.value
	const [fullNameAnswer, holderAnswer] = await Promise.all([
		answeredCall(GWEI_NAME_NFT, encodeCall(gweiReverse.getFullName, tokenId), blockNumber, client),
		answeredCall(GWEI_NAME_NFT, encodeCall(gweiNameNft.ownerOf, tokenId), blockNumber, client),
	])
	if (fullNameAnswer === null || holderAnswer === null) return null
	// The name the contract holds has to be this name: a token id derived from one spelling and answered with another means the reverse answer is not the token's name.
	if (decodedOrNull(() => decodeResult(gweiReverse.getFullName, fullNameAnswer)) !== name) return null
	const holder = decodedOrNull(() => decodeResult(gweiNameNft.ownerOf, holderAnswer).toLowerCase())
	return holder !== null && isAddress(holder) ? holder : null
}

// The forward answer for a `.eth` name, read at the resolver the registry reports for it: the resolver's own name and the name the Reverse tab would set are answered by one rule (`ethForwardRecord`), so the account's own primary name and the same name as a target cannot classify the same record differently.
// A resolver this app cannot drive leaves the name unconfirmed rather than failing the read, because this path states a name the account already set and offers no step a contract could refuse.
async function ethForwardAddress(name: string, blockNumber: bigint, client: ChainClient): Promise<Address | null> {
	const node = namehash(name)
	const resolver = await resolverAt(node, blockNumber, client)
	if (resolver === null) return null
	const record = await ethForwardRecord(node, resolver, blockNumber, client)
	return record.kind === 'answer' ? record.forward : null
}

// One reading of the two cases, so the two systems cannot classify the same fact differently: a forward answer names this account or it does not.
// An answer this app could not read — an unset record, a resolver that reverts, bytes that are no address — is the second case rather than a third, because the reverse record is set either way and the reader's fact is the same one.
function forwardAnswer(forward: Address | null, wallet: Address, name: string, system: PrimaryNameSystem): PrimaryName {
	return forward !== null && sameAddress(forward, wallet) ? primaryNameSet(name, system) : disconnectedPrimaryName(name)
}

// The name that answered this way is the whole of what the answer carries, because that is the name a line states as disconnected.
function disconnectedPrimaryName(name: string): PrimaryName {
	return { status: 'unset', reason: 'disconnected', name }
}

// A forward record is read for a display rather than trusted, so a value that is not an address is no confirmation: the name is left as unconfirmed with the forward check's reason instead of a failed read's.
// Bytes that are not the address word its function declares answer `null` here, which is the same value a record the name leaves unset answers.
function forwardValueOrNull(value: string): Address | null {
	const lowered = value.toLowerCase()
	if (lowered === ZERO_ADDRESS || !isAddress(lowered)) return null
	return lowered
}

// The coin-60 answer is bytes rather than an address word, so it goes through the coin formatter first: a resolver can answer a length that is not an address, and that is no confirmation either.
function forwardCoinValueOrNull(bytes: Uint8Array): Address | null {
	if (bytes.length === 0) return null
	return forwardValueOrNull(formatCoinAddress(COIN_ETH, bytesToHex(bytes)))
}

// The forward answer, or the fact that the contract at that address answers neither getter this module reads one from: `addr(bytes32)` and its coin-60 fallback are the pair a forward answer is made of, so a resolver is unknown only when neither answers.
type ForwardRecord =
	| { readonly kind: 'answer'; readonly forward: Address | null }
	| { readonly kind: 'unknown-resolver' }

// `addr(bytes32)` is the record the two-argument setter writes, and a resolver that answers only the multicoin getter is read at coin 60 rather than left as an unset record, so a name whose address this app can read is never reported as one that has none.
// The record editor's own Ethereum address row is the plain `addr(bytes32)` read alone (`ens/record-store.ts` `ethReadRequest`): this fallback is the forward check's rule, asked of the account's name and of the target alike.
async function ethForwardRecord(node: Namehash, resolver: Address, blockNumber: bigint, client: ChainClient): Promise<ForwardRecord> {
	const nodeBytes = hexToBytes(node)
	const address = await driveableAnswer({ to: resolver, data: encodeCall(resolverRecordRead.addr, nodeBytes), decode: (answer) => decodeResult(resolverRecordRead.addr, answer) }, blockNumber, client)
	if (address !== null) return { kind: 'answer', forward: forwardValueOrNull(address) }
	const coinBytes = await driveableAnswer({ to: resolver, data: encodeCall(resolverAddrCoin.addr, { node: nodeBytes, coinType: COIN_ETH }), decode: (answer) => decodeResult(resolverAddrCoin.addr, answer) }, blockNumber, client)
	if (coinBytes !== null) return { kind: 'answer', forward: forwardCoinValueOrNull(coinBytes) }
	return { kind: 'unknown-resolver' }
}

function decodedOrNull<TValue>(decode: () => TValue): TValue | null {
	try {
		return decode()
	} catch {
		return null
	}
}

// The two steps of the Reverse tab are decided from what a name's own records answer, so the target read carries the forward answer beside the facts that refuse the name outright.
// One shape serves both systems because the two questions the steps ask are the same questions: the address this name resolves forward to, and whether your account may write the record that answers it.
// `permission` is the answer the Records tab shows, asked the same way — a `.eth` resolver's dry run and `NameNFT`'s token ownership — and it is carried whole, store and reason together, so neither the store the first step writes through nor the sentence that refuses it is derived a second time from the target's shape.
// The owner the read could name is not carried: nothing here acts on it, and the account a write needs is the one `permission` already answers for.
// `forward` is `null` for a record this app can read as unset, which is a fact the view states differently from a record that points at another account.
// A `.gwei` name is the asymmetry the two systems force on that reading: `NameNFT`'s coin-60 getter answers the token owner when no address record is set, so an unset `.gwei` record reads as the account that holds the name and never as `null`, while an unset `.eth` record and a `.eth` name with no resolver to ask both read as `null`.
export type PrimaryTarget =
	| {
		readonly system: 'eth'
		readonly name: string
		readonly isMigrated: boolean
		readonly permission: EthWritePermission
		readonly forward: Address | null
	}
	| {
		readonly system: 'gwei'
		readonly name: string
		readonly tokenId: bigint
		readonly state: NameState
		readonly permission: GweiWritePermission
		readonly forward: Address | null
	}

export type PrimaryTargetRequest = {
	readonly system: PrimaryNameSystem
	readonly name: string
}

// The Reverse tab's one read of the name it offers, so the panel, the decision and the send path never see which contract answered a question.
// Both systems are read in one round at the block the caller pinned, so the forward answer and the facts beside it describe the same instant.
export async function readPrimaryTarget(request: PrimaryTargetRequest, wallet: Address, client: ChainClient): Promise<Result<PrimaryTarget, AppError>> {
	return request.system === 'eth' ? readEthPrimaryTarget(request.name, wallet, client) : readGweiPrimaryTarget(request.name, wallet, client)
}

// The forward answer a `.eth` target carries, or the sentence a resolver this app cannot drive earns in its place: an unset record and a contract that answers nothing are different facts, and only the second leaves this tab no step to offer.
async function ethTargetForward(store: EthRecordStore | null, blockNumber: bigint, client: ChainClient): Promise<Address | null> {
	if (store === null) return null
	const record = await ethForwardRecord(store.node, store.resolver, blockNumber, client)
	if (record.kind === 'unknown-resolver') throw new UnknownResolverError()
	return record.forward
}

async function readEthPrimaryTarget(name: string, wallet: Address, client: ChainClient): Promise<Result<PrimaryTarget, AppError>> {
	const parsed = parseName(name)
	if (!parsed.ok) return { ok: false, error: parsed.error }
	const target = ethTargetFor(parsed.value)
	if (!target.ok) return target
	const facts = await settle(async () => {
		const clock = await client.readLatestBlock()
		return {
			clock,
			// The one ENSv2 read this tab makes: an answer this app cannot classify is not a migration, so only `registered` refuses the name, which is the same fail-open rule the read layer states.
			migration: await readEnsV2Migration(target.value.name, client),
			resolver: await resolverAt(target.value.node, clock.blockNumber, client),
		}
	})
	if (!facts.ok) return facts
	const store = facts.value.resolver === null ? null : ethRecordStore(target.value.node, facts.value.resolver)
	const permission = await readWritePermission(store, wallet, [ETH_ADDRESS_FIELD], client)
	if (!permission.ok) return permission
	// The forward answer for the name itself is the same read the account's own primary name is checked against, asked at the resolver this round reported.
	const forward = await settle(() => ethTargetForward(store, facts.value.clock.blockNumber, client))
	if (!forward.ok) return forward
	return {
		ok: true,
		value: {
			system: 'eth',
			name: target.value.name,
			isMigrated: facts.value.migration.status === 'registered',
			permission: permission.value,
			forward: forward.value,
		},
	}
}

// The `.gwei` target is the token's own facts, the write permission the Records tab would ask for, and the forward answer; it is deliberately not built on `readGweiStatus`, because that read prices a renewal, and a name the renewal contract quotes at zero is not a name this app refuses to set a primary name for.
async function readGweiPrimaryTarget(name: string, wallet: Address, client: ChainClient): Promise<Result<PrimaryTarget, AppError>> {
	const parsed = parseName(name)
	if (!parsed.ok) return { ok: false, error: parsed.error }
	const target = gweiTargetFor(parsed.value)
	if (!target.ok) return { ok: false, error: target.error }
	const read = await settle(async () => {
		const clock = await client.readLatestBlock()
		const readAt = (data: Hex): Promise<Hex> => client.readCall({ to: GWEI_NAME_NFT, data, blockNumber: clock.blockNumber })
		return { clock, facts: await gweiFactsAt(target.value.tokenId, clock, readAt) }
	})
	if (!read.ok) return read
	const store = gweiRecordStore(namehash(target.value.name))
	// The permission is decided from the facts this round already read: the state and the holder are the whole of `NameNFT`'s answer, so asking the token again would be the same question at a second block.
	const permission = gweiPermissionFromFacts(store, wallet, read.value.facts)
	const forward = await settle(() => gweiForwardAt(store, read.value.facts.owner, read.value.clock.blockNumber, client))
	if (!forward.ok) return forward
	return {
		ok: true,
		value: {
			system: 'gwei',
			name: target.value.name,
			tokenId: target.value.tokenId,
			state: read.value.facts.state,
			permission,
			forward: forward.value,
		},
	}
}

// `NameNFT` answers the ETH row through its multicoin getter, whose fallback is the token owner, so an unset record and a record repeating the owner read alike — and the fallback is the address the name resolves to, so the holder stands in for the record the name does not carry (docs/RESEARCH.md, section 13.2).
// That is why a `.gwei` name whose owner is the connected account is already past the first step: its reverse record resolves to that account with no record written.
async function gweiForwardAt(store: GweiRecordStore, owner: Address | null, blockNumber: bigint, client: ChainClient): Promise<Address | null> {
	const request = recordReadRequest(store, ETH_ADDRESS_FIELD, owner)
	const value = decodedRecordValue(ETH_ADDRESS_FIELD, request, await client.readCall({ to: request.to, data: request.data, blockNumber }))
	return value.length === 0 ? owner : setAddress(value, `The ${ETH_ADDRESS_RECORD_PHRASE} for this name`)
}

// `not-cross-checked` is what this app says about a reverse answer it cannot turn into a name at all, which is the one case left with nothing to check; an unset ETH record, an ENSv1 record a previous holder left and a resolver that reverts all still name a name, and they reach `disconnected` (docs/RESEARCH.md, open questions).
function primaryNameSet(name: string, system: PrimaryNameSystem): PrimaryName {
	return { status: 'set', name, system }
}

function unsetPrimaryName(reason: PrimaryNameUnsetReason): PrimaryName {
	return { status: 'unset', reason }
}

// The name a connected account shows, by the user's precedence: the `.gwei` primary name first, then the `.eth` one, and nothing when neither system answers a name.
// Both answers this is handed already carry the forward cross-check the two reads fold into `status: 'set'`, so `disconnected`, `not-set` and `not-cross-checked` are each a reverse record that is not properly configured and none of them surfaces here.
export function connectedPrimaryName(gwei: PrimaryName, eth: PrimaryName): string | null {
	if (gwei.status === 'set') return gwei.name
	if (eth.status === 'set') return eth.name
	return null
}

type EthTarget = {
	readonly name: string
	readonly label: string
	readonly node: Namehash
	readonly tokenId: bigint
}

type GweiTarget = {
	readonly name: string
	readonly label: string
	readonly labelByteLength: number
	readonly tokenId: bigint
}

function ethTargetFor(parsed: ParsedName): Result<EthTarget, AppError> {
	if (parsed.tld !== TLD_ETH) {
		return { ok: false, error: { kind: 'input', field: 'name', message: `This is the .eth system, so ${parsed.name} cannot be read here.` } }
	}
	const tokenId = tokenIdFor(parsed)
	if (!tokenId.ok) return { ok: false, error: tokenId.error }
	const label = parsed.labels[0]
	if (label === undefined) return { ok: false, error: { kind: 'input', field: 'name', message: 'Type a second-level .eth name.' } }
	return { ok: true, value: { name: parsed.name, label, node: namehash(parsed.name), tokenId: tokenId.value } }
}

function gweiTargetFor(parsed: ParsedName): Result<GweiTarget, AppError> {
	if (parsed.tld !== TLD_GWEI) {
		return { ok: false, error: { kind: 'input', field: 'name', message: `This is the .gwei system, so ${parsed.name} cannot be read here.` } }
	}
	const tokenId = tokenIdFor(parsed)
	if (!tokenId.ok) return { ok: false, error: tokenId.error }
	const label = parsed.labels[0]
	if (label === undefined) return { ok: false, error: { kind: 'input', field: 'name', message: 'Type a .gwei name.' } }
	return { ok: true, value: { name: parsed.name, label, labelByteLength: labelByteLength(label), tokenId: tokenId.value } }
}

async function readEthNameStatus(target: EthTarget, durationSeconds: bigint, client: ChainClient): Promise<EthNameStatus> {
	const clock = await client.readLatestBlock()
	const readAt = (to: Address, data: Hex): Promise<Hex> => client.readCall({ to, data, blockNumber: clock.blockNumber })

	// The expiry is `nameExpires`, never the registrar's `ownerOf`: that call reverts once a name has expired, so using it as a liveness test would turn an expired name into an error (docs/RESEARCH.md, section 4.1).
	const expiry = readExpiry(decodeResult(baseRegistrar.nameExpires, await readAt(BASE_REGISTRAR, encodeCall(baseRegistrar.nameExpires, target.tokenId))), 'The expiry of this name')
	const gracePeriodSeconds = decodeResult(ethRenewerV1.GRACE_PERIOD, await readAt(ETH_RENEWER_V1, encodeCallWithoutArguments(ethRenewerV1.GRACE_PERIOD)))
	const state = nameStateFor(expiry, clock.timestampSeconds, gracePeriodSeconds)
	const isRenewable = decodeResult(ethRenewerV1.isRenewable, await readAt(ETH_RENEWER_V1, encodeCall(ethRenewerV1.isRenewable, target.label)))
	const remainingGracePeriodSeconds = decodeResult(ethRenewerV1.getRemainingGracePeriod, await readAt(ETH_RENEWER_V1, encodeCall(ethRenewerV1.getRemainingGracePeriod, target.label)))

	const ownership = await ownershipAt(target.node, clock.blockNumber, client)

	const quote = isRenewable && (state.status === 'active' || state.status === 'in-grace') ? await readQuote(target, durationSeconds, clock.blockNumber, readAt) : null

	return {
		name: target.name,
		node: target.node,
		label: target.label,
		tokenId: target.tokenId,
		expiry,
		state,
		clock,
		gracePeriodSeconds,
		remainingUntilExpirySeconds: remainingUntilExpirySeconds(state, expiry, clock.timestampSeconds),
		remainingGracePeriodSeconds,
		isRenewable,
		ownership,
		quote,
	}
}

async function readQuote(target: EthTarget, durationSeconds: bigint, blockNumber: bigint, readAt: (to: Address, data: Hex) => Promise<Hex>): Promise<EthRenewalQuote> {
	// The third argument is the payment token, not the payer: it is the same token the renewal pulls from the wallet (docs/RESEARCH.md, section 2.1).
	const data = encodeCall(ethRenewerV1.getRenewPrice, { label: target.label, duration: durationSeconds, paymentToken: USDC })
	const quoteUnits = decodeResult(ethRenewerV1.getRenewPrice, await readAt(ETH_RENEWER_V1, data))
	return { name: target.name, durationSeconds, quoteUnits, blockNumber }
}

function nameStateFor(expiry: bigint, now: bigint, gracePeriodSeconds: bigint): NameState {
	if (expiry === 0n) return { status: 'not-registered' }
	if (now < expiry) return { status: 'active' }
	const graceEndsAt = expiry + gracePeriodSeconds
	if (now < graceEndsAt) return { status: 'in-grace', graceEndsAt }
	return { status: 'expired-past-grace' }
}

// The tolerance the in-grace comparison allows, in either direction: a contract answer that differs from the expiry arithmetic by up to one second is accepted, whichever side it falls on (docs/RESEARCH.md, section 12.1).
// It cannot tighten to zero: the contract derives its window from a `bonusPeriod` one second longer than the premigration bonus the recorded names carry, so an exact test would refuse a name the chain renews.
// Every reading section 12.1 records inside the window falls on the low side, one second below the arithmetic, and a name whose premigration bonus differed could put the answer a second above, which the same tolerance accepts.
const GRACE_AGREEMENT_SECONDS = 1n

function arithmeticRemainingGraceSeconds(state: NameState, now: bigint): bigint {
	return state.status === 'in-grace' ? state.graceEndsAt - now : 0n
}

// The wording is `formatDays`' wording, so one duration reads the same in this sentence as in every panel sentence beside it: this module sits below `ui/format.ts` in the layering (docs/STYLE.md, section 3) and cannot import it, and the disagreement is decided here, where both figures are in hand, so the three lines of arithmetic are repeated rather than the sentence being assembled in a view (docs/STYLE.md, section 6.4).
function describeGraceWindow(seconds: bigint): string {
	const days = seconds / SECONDS_PER_DAY
	if (days <= 0n) return 'less than a day'
	return days === 1n ? '1 day' : `${days.toString()} days`
}

function remainingUntilExpirySeconds(state: NameState, expiry: bigint, now: bigint): bigint {
	return state.status === 'active' ? expiry - now : 0n
}

function describeState(state: NameState): string {
	switch (state.status) {
		case 'active':
			return 'active'
		case 'in-grace':
			return 'inside its grace period'
		case 'expired-past-grace':
			return 'past its grace period'
		case 'not-registered':
			return 'not registered'
	}
}

const ADDRESS_NOT_READABLE_TEXT = `did not come back from your wallet as an address this app can read, so this name cannot be shown. ${TRY_AGAIN_TEXT}`

const EXPIRY_NOT_READABLE_TEXT = `did not come back from your wallet as a timestamp this app can read, so this name cannot be shown. ${TRY_AGAIN_TEXT}`

const RECORD_NOT_READABLE_TEXT = `did not come back from your wallet as a value this app can read, so the records for this name cannot be shown. ${TRY_AGAIN_TEXT}`

function readExpiry(value: bigint, subject: string): bigint {
	if (value < 0n || value > MAX_TIMESTAMP_SECONDS) throw new RpcTransportError(`${subject} ${EXPIRY_NOT_READABLE_TEXT}`)
	return value
}

function setAddress(value: string, subject: string): Address | null {
	const lowered = value.toLowerCase()
	if (!isAddress(lowered)) throw new RpcTransportError(`${subject} ${ADDRESS_NOT_READABLE_TEXT}`)
	return lowered === ZERO_ADDRESS ? null : lowered
}

// The boundary that turns a thrown error into a value: below this line a read throws, above it every answer is a Result.
// An error this module raises itself is one of two: `UnknownResolverError`, which becomes the `unsupported` answer carrying that sentence rather than a reason a node chose, and a `RpcTransportError` carrying the sentence a record, an address or an expiry did not come back as.
async function settle<T>(getValue: () => Promise<T>): Promise<Result<T, AppError>> {
	try {
		return { ok: true, value: await getValue() }
	} catch (cause) {
		if (cause instanceof UnknownResolverError) return { ok: false, error: { kind: 'unsupported', what: UNKNOWN_RESOLVER_TEXT } }
		return { ok: false, error: toAppError(cause) }
	}
}
