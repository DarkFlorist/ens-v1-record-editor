// The selectors these tables declare are copies of the literals `docs/RESEARCH.md` records, and nothing in this repository reads that document to compare them.
// `test/unit/abi.test.ts` pins each entry it drives with a case, `keccak256(signature)[0:4]` against the recorded selector and the encoded calldata against that selector.
// Three entries rest on less than that: `GWEI_ADDR_COIN_WRITE_ABI`'s `setAddrForCoin` derives its selector from the signature, because no call has exercised it live (docs/RESEARCH.md, open question 7); the `.gwei` `ownerOf` encodes no case of its own, so only the wrapper's `ownerOf(uint256)` case covers its signature; and `PaymentTokenNotSupported` is reached only through a copied revert payload.

const RENEWAL_REQUEST_COMPONENTS = [
	{ name: 'label', type: 'string' },
	{ name: 'duration', type: 'uint64' },
	{ name: 'referrer', type: 'bytes32' },
] as const

// `renew` takes no amount: the contract pulls its own price from the payment token at execution, which is why the quote is re-read immediately before sending.
// `renewBatch` is deliberately absent: this form renews one name at a time, so a call that renews several has no plan that could reach it.
export const ETH_RENEWER_V1_ABI = [
	{
		type: 'function',
		name: 'renew',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'request', type: 'tuple', components: RENEWAL_REQUEST_COMPONENTS },
			{ name: 'paymentToken', type: 'address' },
		],
		outputs: [],
	},
	{
		type: 'function',
		name: 'getRenewPrice',
		stateMutability: 'view',
		inputs: [
			{ name: 'label', type: 'string' },
			{ name: 'duration', type: 'uint64' },
			{ name: 'paymentToken', type: 'address' },
		],
		outputs: [{ type: 'uint256' }],
	},
	{
		type: 'function',
		name: 'isRenewable',
		stateMutability: 'view',
		inputs: [{ name: 'label', type: 'string' }],
		outputs: [{ type: 'bool' }],
	},
	{
		type: 'function',
		name: 'getRemainingGracePeriod',
		stateMutability: 'view',
		inputs: [{ name: 'label', type: 'string' }],
		outputs: [{ type: 'uint256' }],
	},
	{
		type: 'function',
		name: 'GRACE_PERIOD',
		stateMutability: 'view',
		inputs: [],
		outputs: [{ type: 'uint256' }],
	},
	{
		type: 'error',
		name: 'PaymentTokenNotSupported',
		inputs: [{ name: 'paymentToken', type: 'address' }],
	},
] as const

export const USDC_ABI = [
	{
		type: 'function',
		name: 'approve',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'spender', type: 'address' },
			{ name: 'amount', type: 'uint256' },
		],
		outputs: [{ type: 'bool' }],
	},
	{
		type: 'function',
		name: 'allowance',
		stateMutability: 'view',
		inputs: [
			{ name: 'owner', type: 'address' },
			{ name: 'spender', type: 'address' },
		],
		outputs: [{ type: 'uint256' }],
	},
	{
		type: 'function',
		name: 'balanceOf',
		stateMutability: 'view',
		inputs: [{ name: 'owner', type: 'address' }],
		outputs: [{ type: 'uint256' }],
	},
] as const

// The `BaseRegistrar` this ABI reads is the literal `BASE_REGISTRAR` carries in `ens/addresses.ts`, and `docs/RESEARCH.md` section 11.9 records the transcription slip that literal corrects.
// The registrar's `ownerOf` reverts once a name has expired, so it is never a liveness or holder read and is not carried: a handle no code calls would advertise a capability this app deliberately avoids.
export const BASE_REGISTRAR_ABI = [
	{
		type: 'function',
		name: 'nameExpires',
		stateMutability: 'view',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
	},
] as const

export const REGISTRY_ABI = [
	{
		type: 'function',
		name: 'owner',
		stateMutability: 'view',
		inputs: [{ name: 'node', type: 'bytes32' }],
		outputs: [{ type: 'address' }],
	},
	{
		type: 'function',
		name: 'resolver',
		stateMutability: 'view',
		inputs: [{ name: 'node', type: 'bytes32' }],
		outputs: [{ type: 'address' }],
	},
] as const

// Only the holder of a wrapped name is read: the app deliberately does not read fuses, so `getData` and `allFusesBurned` are not carried.
export const NAME_WRAPPER_ABI = [
	{
		type: 'function',
		name: 'ownerOf',
		stateMutability: 'view',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [{ type: 'address' }],
	},
] as const

// The `PublicResolver` read interface: the resolver a read goes to is the one `Registry.resolver(node)` reports rather than a hardcoded address (docs/RESEARCH.md, section 4.4).
// The resolver is split into fragments because an ABI-to-method map is keyed by function name: `addr(bytes32)` and `addr(bytes32,uint256)` cannot live in one map, and neither can the two `setAddr` overloads.
export const RESOLVER_RECORD_READ_ABI = [
	{
		type: 'function',
		name: 'addr',
		stateMutability: 'view',
		inputs: [{ name: 'node', type: 'bytes32' }],
		outputs: [{ type: 'address' }],
	},
	{
		type: 'function',
		name: 'text',
		stateMutability: 'view',
		inputs: [
			{ name: 'node', type: 'bytes32' },
			{ name: 'key', type: 'string' },
		],
		outputs: [{ type: 'string' }],
	},
	{
		type: 'function',
		name: 'contenthash',
		stateMutability: 'view',
		inputs: [{ name: 'node', type: 'bytes32' }],
		outputs: [{ type: 'bytes' }],
	},
] as const

export const RESOLVER_ADDR_COIN_ABI = [
	{
		type: 'function',
		name: 'addr',
		stateMutability: 'view',
		inputs: [
			{ name: 'node', type: 'bytes32' },
			{ name: 'coinType', type: 'uint256' },
		],
		outputs: [{ type: 'bytes' }],
	},
] as const

export const RESOLVER_SET_ADDR_ABI = [
	{
		type: 'function',
		name: 'setAddr',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'node', type: 'bytes32' },
			{ name: 'address', type: 'address' },
		],
		outputs: [],
	},
] as const

export const RESOLVER_SET_ADDR_COIN_ABI = [
	{
		type: 'function',
		name: 'setAddr',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'node', type: 'bytes32' },
			{ name: 'coinType', type: 'uint256' },
			{ name: 'addressBytes', type: 'bytes' },
		],
		outputs: [],
	},
] as const

// The resolver's own `multicall` is deliberately absent: one record is one transaction, and a batched write would hide how many prompts and how much gas a save costs.
export const RESOLVER_WRITE_ABI = [
	{
		type: 'function',
		name: 'setText',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'node', type: 'bytes32' },
			{ name: 'key', type: 'string' },
			{ name: 'value', type: 'string' },
		],
		outputs: [],
	},
	{
		type: 'function',
		name: 'setContenthash',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'node', type: 'bytes32' },
			{ name: 'hash', type: 'bytes' },
		],
		outputs: [],
	},
] as const

// `renew(uint256)` is keyed by the token id, which is `uint256(namehash(fullName))`, and `getFee` is keyed by the label's byte length.
export const GWEI_NAME_NFT_ABI = [
	{
		type: 'function',
		name: 'ownerOf',
		stateMutability: 'view',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [{ type: 'address' }],
	},
	{
		type: 'function',
		name: 'renew',
		stateMutability: 'payable',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [],
	},
	{
		type: 'function',
		name: 'expiresAt',
		stateMutability: 'view',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
	},
	{
		type: 'function',
		name: 'getFee',
		stateMutability: 'view',
		inputs: [{ name: 'labelByteLength', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
	},
] as const

// `.gwei` records are read through `NameNFT`'s own token-id getters rather than the ENS resolver profile: `text(uint256,string)` here, `contenthash(uint256)` here, and the multicoin `addr(uint256,uint256)` in `GWEI_ADDR_COIN_READ_ABI` that answers the ETH address at coin type 60 (docs/RESEARCH.md, section 6).
// All three selectors are recorded and were measured live: the section 16 `ens.gwei` run of 2026-11-26 read the content hash, the six curated text keys and the `address:60` row through them, at `0xcb323d76`, `0x308e3386` and `0x724474cd`.
// The writes in `GWEI_RECORD_WRITE_ABI` are the untested half of that section: their selectors rest on the signature and the verified source, and `test/unit/abi.test.ts` pins their calldata, because no `.gwei` record write has been sent (open question 10).
export const GWEI_RECORD_READ_ABI = [
	{
		type: 'function',
		name: 'text',
		stateMutability: 'view',
		inputs: [
			{ name: 'id', type: 'uint256' },
			{ name: 'key', type: 'string' },
		],
		outputs: [{ type: 'string' }],
	},
	{
		type: 'function',
		name: 'contenthash',
		stateMutability: 'view',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [{ type: 'bytes' }],
	},
] as const

export const GWEI_ADDR_COIN_READ_ABI = [
	{
		type: 'function',
		name: 'addr',
		stateMutability: 'view',
		inputs: [
			{ name: 'id', type: 'uint256' },
			{ name: 'coinType', type: 'uint256' },
		],
		outputs: [{ type: 'bytes' }],
	},
] as const

// `NameNFT` is its own record store — there is no registry to ask for a resolver — so these setters are keyed by the token id rather than by a `bytes32` node (docs/RESEARCH.md, section 6).
// They take no value and are callable by the token's owner alone: an approval on the token is not a permission to write its records, and a name that is not active — grace included — makes them revert.
export const GWEI_RECORD_WRITE_ABI = [
	{
		type: 'function',
		name: 'setAddr',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'id', type: 'uint256' },
			{ name: 'address', type: 'address' },
		],
		outputs: [],
	},
	{
		type: 'function',
		name: 'setText',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'id', type: 'uint256' },
			{ name: 'key', type: 'string' },
			{ name: 'value', type: 'string' },
		],
		outputs: [],
	},
	{
		type: 'function',
		name: 'setContenthash',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'id', type: 'uint256' },
			{ name: 'hash', type: 'bytes' },
		],
		outputs: [],
	},
] as const

// Every coin other than ETH is written by this one setter, in a fragment of its own the way the resolver's coin setter is.
export const GWEI_ADDR_COIN_WRITE_ABI = [
	{
		type: 'function',
		name: 'setAddrForCoin',
		stateMutability: 'nonpayable',
		inputs: [
			{ name: 'id', type: 'uint256' },
			{ name: 'coinType', type: 'uint256' },
			{ name: 'addressBytes', type: 'bytes' },
		],
		outputs: [],
	},
] as const

// The `.gwei` reverse surface, all of it on the same `NameNFT` contract: `setPrimaryName` takes a token id and reads `0` as a clear, and may be called by the token's owner or by the address the token resolves to.
// `reverseResolve` answers an empty string for a name that is unset, inactive, or whose ETH record does not point back at the address asked about, which is why a primary name is never shown without a forward cross-check.
export const GWEI_REVERSE_ABI = [
	{
		type: 'function',
		name: 'setPrimaryName',
		stateMutability: 'nonpayable',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [],
	},
	{
		type: 'function',
		name: 'reverseResolve',
		stateMutability: 'view',
		inputs: [{ name: 'address', type: 'address' }],
		outputs: [{ type: 'string' }],
	},
	{
		type: 'function',
		name: 'getFullName',
		stateMutability: 'view',
		inputs: [{ name: 'id', type: 'uint256' }],
		outputs: [{ type: 'string' }],
	},
] as const

// The ENSv1 reverse registrar holds no records itself: `setName(string)` is one transaction authorised on `msg.sender` alone — no signature and no approval — and the registrar points its reverse node's resolver at `defaultResolver()` as part of that write.
export const REVERSE_REGISTRAR_ABI = [
	{
		type: 'function',
		name: 'setName',
		stateMutability: 'nonpayable',
		inputs: [{ name: 'name', type: 'string' }],
		outputs: [{ type: 'bytes32' }],
	},
	{
		type: 'function',
		name: 'defaultResolver',
		stateMutability: 'view',
		inputs: [],
		outputs: [{ type: 'address' }],
	},
] as const

// A primary name is read from the resolver the registry reports for the account's own reverse node, never from the registrar, which only writes: `name(bytes32)` is the `PublicResolver` read `docs/RESEARCH.md` section 4.4 records, aimed at that node.
export const REVERSE_RESOLVER_ABI = [
	{
		type: 'function',
		name: 'name',
		stateMutability: 'view',
		inputs: [{ name: 'node', type: 'bytes32' }],
		outputs: [{ type: 'string' }],
	},
] as const

// ENSv2's `.eth` registry, read for the migration check and nothing else: `getStatus(uint256)` answers one word for a label's id, and it is preferred to the struct-returning `getState(uint256)`, whose fields this app would have to trust without ever showing (docs/RESEARCH.md, section 17).
// The selector was measured live against the deployed registry on 2026-11-27, and `test/unit/abi.test.ts` pins it beside its signature.
export const ENS_V2_ETH_REGISTRY_ABI = [
	{
		type: 'function',
		name: 'getStatus',
		stateMutability: 'view',
		inputs: [{ name: 'anyId', type: 'uint256' }],
		outputs: [{ name: '', type: 'uint8' }],
	},
] as const

export const MULTICALL3_ABI = [
	{
		type: 'function',
		name: 'aggregate3Value',
		stateMutability: 'payable',
		inputs: [
			{
				name: 'calls',
				type: 'tuple[]',
				components: [
					{ name: 'target', type: 'address' },
					{ name: 'allowFailure', type: 'bool' },
					{ name: 'value', type: 'uint256' },
					{ name: 'callData', type: 'bytes' },
				],
			},
		],
		outputs: [],
	},
] as const
