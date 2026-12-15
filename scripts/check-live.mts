#!/usr/bin/env bun
// A developer script, not the app: the endpoint flag is the exemption `docs/STYLE.md` section 12 states, and `docs/RESEARCH.md` section 9 records the endpoints; every read goes through the app's own modules, so a renamed read answer fails to compile instead of printing a plausible placeholder.
// `--rpc` has no default, so the script reaches no host the caller did not name on the command line.
// It sends no transaction and never touches a wallet: `--from` only adds the reads made for that account, its USDC balance, a record-write dry run, and the reverse checks for both systems.
// Nothing here signs or broadcasts: every added check is an `eth_call` at the round's own block, including the `setName` dry run.
// Bun resolves the specifiers below to the TypeScript files beside them, so nothing has to be built before the script runs.

import { createChainClient } from '../src/chain/chain-client.js'
import type { ChainClient, ChainRequestPort, ReadCallRequest } from '../src/chain/chain-client.js'
import { CHAIN_ID, ENS_V1_REVERSE_REGISTRAR, GWEI_NAME_NFT, parseAddress } from '../src/ens/addresses.js'
import type { Address, Hex } from '../src/ens/addresses.js'
import { readEnsV2Migration, readEthPrimaryName, readEthStatus, readGweiPrimaryName, readGweiStatus, readRecords, readResolver, readRound, readUsdc, readWritePermission } from '../src/ens/reads.js'
import type { EnsV2Migration, EthWritePermission, GweiWritePermission, PrimaryName } from '../src/ens/reads.js'
import { recordFieldKey } from '../src/ens/records.js'
import type { RecordField } from '../src/ens/records.js'
import { ethRecordStore, gweiRecordStore, recordStoreAddress } from '../src/ens/record-store.js'
import type { RecordStore } from '../src/ens/record-store.js'
import { namehash, normalizeName, parseName, reverseNodeFor, TLD_ETH } from '../src/ens/names.js'
import { decodeResult, encodeCall, encodeCallWithoutArguments, gweiReverse, reverseRegistrar, reverseResolver } from '../src/eth/abi.js'
import { bytesToHex, hexToBytes } from '../src/eth/hex.js'
import { toAppError } from '../src/errors.js'
import type { AppError } from '../src/errors.js'
import type { Result } from '../src/result.js'
import { SECONDS_PER_RENEWAL_YEAR } from '../src/tx/build.js'
import { errorText } from '../src/ui/format.js'
import { describeRecordValue } from '../src/ui/record-row.js'

const REQUEST_TIMEOUT_MILLIS = 20_000
const VALUE_FLAGS: readonly string[] = ['--rpc', '--from']

const argv = process.argv.slice(2)

function fail(message: string): never {
	console.error(message)
	process.exit(1)
}

function optionValue(flag: string): string | null {
	const index = argv.indexOf(flag)
	if (index === -1) return null
	const value = argv[index + 1]
	if (value === undefined) fail(`check-live: ${flag} needs a value`)
	return value
}

function positionalArguments(): readonly string[] {
	return argv.filter((argument, index) => !argument.startsWith('--') && !VALUE_FLAGS.includes(argv[index - 1] ?? ''))
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

let nextRequestId = 1

// The endpoint's JSON-RPC error is thrown as the plain object the app's client classifies, because the client's own classification is the one place that decides revert-versus-transport.
function createHttpPort(endpoint: string): ChainRequestPort {
	return {
		request: async (request) => {
			const id = nextRequestId
			nextRequestId += 1
			const body = JSON.stringify({ jsonrpc: '2.0', id, method: request.method, params: request.params ?? [] })
			let response: Response
			try {
				response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
			} catch (cause) {
				throw cause instanceof Error ? cause : new Error('the endpoint could not be reached')
			}
			const text = await response.text()
			let parsed: unknown
			try {
				parsed = JSON.parse(text)
			} catch {
				throw new Error(`${request.method} answered with a body that is not JSON (HTTP ${response.status.toString()})`)
			}
			if (!isRecord(parsed)) throw new Error(`${request.method} answered with something that is not a JSON-RPC response`)
			const error = parsed['error']
			if (isRecord(error)) throw error
			if (!('result' in parsed)) throw new Error(`${request.method} answered without a result`)
			return parsed['result']
		},
	}
}

// A keyed endpoint carries its credential in the path, the query string or the userinfo, so echoing the flag verbatim would print that key into the terminal and into any log capturing it.
// The description keeps the scheme and host so the developer sees which node answered, and drops the path, the query string and the userinfo, because a hosted provider puts its key in the path as well as in the other two.
function describeEndpoint(endpoint: string): string {
	let parsed: URL
	try {
		parsed = new URL(endpoint)
	}
	catch {
		return '(the endpoint is not a URL, so it is not printed here)'
	}
	const omitted = parsed.pathname.length > 1 || parsed.search.length > 0 ? ' (the path and query are not printed)' : ''
	return `${parsed.protocol}//${parsed.host}${omitted}`
}

function startTimer(millis: number, onElapsed: () => void): () => void {
	const handle = setTimeout(onElapsed, millis)
	return () => {
		clearTimeout(handle)
	}
}

function timestamp(seconds: bigint): string {
	return `${seconds.toString()} (${new Date(Number(seconds) * 1000).toISOString()})`
}

function section(title: string): void {
	console.log(`\n${title}`)
}

function report<T>(result: Result<T, AppError>): T | null {
	if (result.ok) return result.value
	console.log(`  FAILED ${errorText(result.error)}`)
	return null
}

// One line per call: the decoded answer on success, the revert or transport reason on failure.
// A decoded value comes back so a caller can make a second call keyed by it, and a decode that throws is reported apart from a call that failed.
async function printCall<TValue>(label: string, client: ChainClient, request: ReadCallRequest, target: Address, decode: (answer: Hex) => TValue, render: (value: TValue) => string): Promise<TValue | null> {
	try {
		const answer = await client.readCall(request)
		let value: TValue
		try {
			value = decode(answer)
		} catch {
			console.log(`  ${label} FAILED the answer was not the output its signature declares`)
			return null
		}
		console.log(`  ${label} ${render(value)}`)
		return value
	} catch (cause) {
		console.log(`  ${label} FAILED ${errorText(toAppError(cause, target))}`)
		return null
	}
}

// The one permission line prints either system's answer, so it takes the read layer's own two answer types rather than a copy of their fields: a field that is renamed, moved, or added is a compile error here.
// The store travels rather than its address, because `recordStoreAddress` is the module that names the contract a store answers at.
type PermissionAnswer = EthWritePermission | GweiWritePermission

function permissionLine(answer: PermissionAnswer): string {
	const through = 'store' in answer ? ` through ${recordStoreAddress(answer.store)}` : ''
	const reason = 'reason' in answer ? ` (${answer.reason})` : ''
	return `  record write permission ${answer.permission}${through}${reason}`
}

// The record read's own line: the stored value alone, which is what a read-only row shows, with the word this script uses for a record the chain holds nothing in.
// An empty value printed after its key would be a line that stops, which cannot be told apart from a line that failed to print, so the empty case says so.
function recordLine(field: RecordField, stored: string): string {
	const value = describeRecordValue(field, stored)
	const key = recordFieldKey(field)
	return value.length === 0 ? `${key} (unset)` : `${key} ${value}`
}

function describePrimaryName(primary: PrimaryName): string {
	if (primary.status === 'set') return `${JSON.stringify(primary.name)} (${primary.system})`
	return `unset (${primary.reason})`
}

// The status ENSv2's `.eth` registry answered, or the reason this app acted on nothing it read: a failure here is what the app itself treats as "carry on with ENSv1", so the line reports it rather than refusing.
function describeMigration(migration: EnsV2Migration): string {
	if (migration.status === 'unknown') return `unknown (${errorText(migration.error)})`
	return migration.status
}

function parseFrom(candidate: string): Address {
	const parsed = parseAddress(candidate)
	if (!parsed.ok) fail(`check-live: --from ${candidate} is not an Ethereum address`)
	return parsed.value
}

const nameArgument = positionalArguments()[0] ?? 'vitalik.eth'
const rpcUrl = optionValue('--rpc')
if (rpcUrl === null) fail('check-live: --rpc is required, and it names the JSON-RPC endpoint these reads are sent to.')
const fromArgument = optionValue('--from')
const from = fromArgument === null ? null : parseFrom(fromArgument)

const parsedName = parseName(nameArgument)
if (!parsedName.ok) fail(`check-live: ${errorText(parsedName.error)}`)
const inputName = parsedName.value
const tld = inputName.tld
if (tld === null) fail(`check-live: ${inputName.name} is neither a .eth nor a .gwei name`)

const port = createHttpPort(rpcUrl)
console.log(`endpoint ${describeEndpoint(rpcUrl)}`)

const client = createChainClient({ provider: port, setTimer: startTimer, timeoutMillis: REQUEST_TIMEOUT_MILLIS })

// The round pins every figure below to one block, so the snapshot cannot mix blocks.
const round = report(await readRound(client))
if (round === null) process.exit(1)
console.log(`chain id ${CHAIN_ID.toString()}`)

let store: RecordStore | null = null
let recordFields: readonly RecordField[] = []
let permission: PermissionAnswer | null = null

if (tld === TLD_ETH) {
	section(`ENSv2 migration status for ${inputName.name}`)
	console.log(`  ${describeMigration(await readEnsV2Migration(inputName.name, round.client))}`)

	section(`.eth status for ${inputName.name}`)
	const status = report(await readEthStatus(inputName.name, SECONDS_PER_RENEWAL_YEAR, round.client))
	if (status === null) process.exit(1)

	console.log(`  node ${status.node}`)
	console.log(`  label ${status.label}  token id ${status.tokenId.toString()}`)
	console.log(`  block ${status.clock.blockNumber.toString()} at ${timestamp(status.clock.timestampSeconds)}`)
	console.log(`  expiry ${timestamp(status.expiry)}`)
	console.log(`  state ${status.state.status}${status.state.status === 'in-grace' ? ` until ${timestamp(status.state.graceEndsAt)}` : ''}`)
	console.log(`  grace period ${status.gracePeriodSeconds.toString()} s, remaining ${status.remainingGracePeriodSeconds.toString()} s`)
	console.log(`  isRenewable ${status.isRenewable.toString()}`)
	console.log(`  effective owner ${status.ownership.owner ?? '(no owner recorded)'}  wrapped ${status.ownership.isWrapped.toString()}`)
	console.log(status.quote === null ? '  quote (no renewal priced for this state)' : `  quote ${status.quote.quoteUnits.toString()} USDC base units for ${status.quote.durationSeconds.toString()} s, read at block ${status.quote.blockNumber.toString()}`)

	section(`records for ${inputName.name}`)
	const resolver = await readResolver(status.node, round.client)
	if (!resolver.ok) fail(`check-live: the resolver for ${inputName.name} could not be read: ${errorText(resolver.error)}`)
	store = resolver.value === null ? null : ethRecordStore(status.node, resolver.value)
	const records = report(await readRecords(store, round.client))
	if (records === null) process.exit(1)
	console.log(`  node resolver ${resolver.value ?? '(none)'}  read at block ${records.blockNumber.toString()}`)
	for (const read of records.values) {
		console.log(`  ${recordLine(read.field, read.value)}`)
	}
	recordFields = records.values.map((read) => read.field)
	// `readWritePermission`'s two overloads differ only in the store's type, so each call is made under the store its own system narrowed: a helper taking the union would match neither overload.
	if (from !== null) permission = report(await readWritePermission(store, from, recordFields, round.client))
} else {
	section(`.gwei status for ${inputName.name}`)
	const status = report(await readGweiStatus(inputName.name, round.client))
	if (status === null) process.exit(1)

	console.log(`  node ${namehash(status.name)}`)
	console.log(`  label ${status.label}  token id ${status.tokenId.toString()}  label byte length ${status.labelByteLength.toString()}`)
	console.log(`  block ${status.clock.blockNumber.toString()} at ${timestamp(status.clock.timestampSeconds)}`)
	console.log(`  expiry ${timestamp(status.expiry)}`)
	console.log(`  state ${status.state.status}${status.state.status === 'in-grace' ? ` until ${timestamp(status.state.graceEndsAt)}` : ''}`)
	console.log(`  grace period ${status.gracePeriodSeconds.toString()} s, remaining ${status.remainingGracePeriodSeconds.toString()} s`)
	console.log(`  fee ${status.feeWei.toString()} wei`)
	console.log(`  owner ${status.owner ?? '(no owner recorded)'}`)

	section(`records for ${inputName.name}`)
	store = gweiRecordStore(namehash(status.name))
	const records = report(await readRecords(store, round.client))
	if (records === null) process.exit(1)
	console.log(`  record store ${recordStoreAddress(store)}  read at block ${records.blockNumber.toString()}`)
	for (const read of records.values) {
		console.log(`  ${recordLine(read.field, read.value)}`)
	}
	recordFields = records.values.map((read) => read.field)
	// The same call under the `.gwei` store, which only the `.gwei` overload accepts: the token rules answer here, not a resolver dry run.
	if (from !== null) permission = report(await readWritePermission(store, from, recordFields, round.client))

	section(`.gwei name ${inputName.name}`)
	await printCall(`getFullName(${status.tokenId.toString()})`, round.client, { to: GWEI_NAME_NFT, data: encodeCall(gweiReverse.getFullName, status.tokenId), blockNumber: round.block.blockNumber }, GWEI_NAME_NFT, (answer) => decodeResult(gweiReverse.getFullName, answer), (value) => value.length === 0 ? '(empty)' : JSON.stringify(value))
}

if (from !== null) {
	section(`wallet ${from}`)
	const usdc = report(await readUsdc(from, round.client))
	if (usdc !== null) {
		console.log(`  USDC balance ${usdc.balanceUnits.toString()} base units, renewal allowance ${usdc.allowanceUnits.toString()} base units`)
	}
	if (permission !== null) console.log(permissionLine(permission))

	section(`ENSv1 reverse for ${from}`)
	const reverseNode = reverseNodeFor(from)
	console.log(`  reverse node ${reverseNode}`)
	const reverseResolverResult = await readResolver(reverseNode, round.client)
	let recordedReverseName: string | null = null
	if (!reverseResolverResult.ok) {
		console.log(`  reverse resolver FAILED ${errorText(reverseResolverResult.error)}`)
	} else if (reverseResolverResult.value === null) {
		console.log('  reverse resolver (none)')
	} else {
		console.log(`  reverse resolver ${reverseResolverResult.value}`)
		recordedReverseName = await printCall('name(bytes32)', round.client, { to: reverseResolverResult.value, data: encodeCall(reverseResolver.name, hexToBytes(reverseNode)), blockNumber: round.block.blockNumber }, reverseResolverResult.value, (answer) => decodeResult(reverseResolver.name, answer), (value) => value.length === 0 ? '(empty)' : JSON.stringify(value))
	}
	await printCall('defaultResolver()', round.client, { to: ENS_V1_REVERSE_REGISTRAR, data: encodeCallWithoutArguments(reverseRegistrar.defaultResolver), blockNumber: round.block.blockNumber }, ENS_V1_REVERSE_REGISTRAR, (answer) => decodeResult(reverseRegistrar.defaultResolver, answer), (value) => value)
	let setNameArgument = 'vitalik.eth'
	if (tld === TLD_ETH) setNameArgument = inputName.name
	else if (recordedReverseName !== null && recordedReverseName.length > 0) setNameArgument = recordedReverseName
	await printCall(`setName(${JSON.stringify(setNameArgument)}) dry run`, round.client, { to: ENS_V1_REVERSE_REGISTRAR, data: encodeCall(reverseRegistrar.setName, setNameArgument), from, blockNumber: round.block.blockNumber }, ENS_V1_REVERSE_REGISTRAR, (answer) => decodeResult(reverseRegistrar.setName, answer), (value) => `succeeded, reverse node ${value instanceof Uint8Array ? bytesToHex(value) : String(value)}`)
	const ethPrimary = report(await readEthPrimaryName(from, round.client))
	if (ethPrimary !== null) console.log(`  primary name ${describePrimaryName(ethPrimary)}`)

	section(`.gwei reverse for ${from}`)
	const gweiReverseName = await printCall('reverseResolve(address)', round.client, { to: GWEI_NAME_NFT, data: encodeCall(gweiReverse.reverseResolve, from), blockNumber: round.block.blockNumber }, GWEI_NAME_NFT, (answer) => decodeResult(gweiReverse.reverseResolve, answer), (value) => value.length === 0 ? '(empty)' : JSON.stringify(value))
	if (gweiReverseName === null || gweiReverseName.length === 0) {
		console.log('  getFullName (no .gwei reverse name to look up)')
	} else {
		const normalized = normalizeName(gweiReverseName)
		if (!normalized.ok) {
			console.log('  getFullName (the reverse answer is not a name this app can normalize)')
		} else {
			const tokenId = BigInt(namehash(normalized.value))
			await printCall(`getFullName(${tokenId.toString()})`, round.client, { to: GWEI_NAME_NFT, data: encodeCall(gweiReverse.getFullName, tokenId), blockNumber: round.block.blockNumber }, GWEI_NAME_NFT, (answer) => decodeResult(gweiReverse.getFullName, answer), (value) => value.length === 0 ? '(empty)' : JSON.stringify(value))
		}
	}
	const gweiPrimary = report(await readGweiPrimaryName(from, round.client))
	if (gweiPrimary !== null) console.log(`  primary name ${describePrimaryName(gweiPrimary)}`)
}

console.log('\nsnapshot complete')
