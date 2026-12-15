# Research — GWEI and ENSv1 renewer and record editor

Every chain fact in this document was verified on-chain on **2026-11-16** unless a row says otherwise. The "source" column names the contract that was read with `eth_call` on `https://ethereum-rpc.publicnode.com`, or the URL that was read. A selector is the first four bytes of `keccak256` of the signature; each row says whether the selector was checked against the live contract or derived from the signature alone.

Re-verify a row by calling the named contract with the named selector at the latest block and comparing the decoded value. The tooling for that is `scripts/check-live.mts` (read-only, with the name argument optional and defaulting to `vitalik.eth`), run as `bun scripts/check-live.mts [<name>] [--from <address>] --rpc <url>`, where `--rpc` is required and names the endpoint every read goes to; `--from` adds the account's USDC balance, its record-write permission and the reverse reads for both systems, and the script never sends a transaction. The dated records below were produced by an earlier form of that script, so a dated record names the command that produced it rather than today's.

## 1. Migration state

| Fact | Value | Verified on | Source |
| --- | --- | --- | --- |
| ENSv1 → ENSv2 migration went live | 27 Oct 2026 | 2026-11-16 | ENS migration announcement, `https://docs.ens.domains/` |
| `ETHRegistrarController` removed as the `.eth` controller | `0x59E16fcCd424Cc24e280Be16E11Bcd56fb0CE547` no longer registers or renews `.eth` | 2026-11-16 | `ETHRegistrarController` at `0x59E16fcCd424Cc24e280Be16E11Bcd56fb0CE547` |
| The removed controller's payable `renew` reverts | reverts for every call after the migration | 2026-11-16 | `ETHRegistrarController` at `0x59E16fcCd424Cc24e280Be16E11Bcd56fb0CE547` |
| `.eth` renewals now run through `ETHRenewerV1` | `0x56c447F308F463A01121C41E72b0E7e7557fCb68` | 2026-11-16 | `ETHRenewerV1` at `0x56c447F308F463A01121C41E72b0E7e7557fCb68` |
| ENSv1 reverse resolution still answers after the migration | `Registry.resolver(<address>.addr.reverse)`, `name(bytes32)`, `defaultResolver()` and a `setName(string)` dry run all answer | 2026-11-26 | live `eth_call` through `scripts/check-live.mts --from` (section 16) |

Consequence for the app: a `.eth` renewal is a call to `ETHRenewerV1`, paid in USDC. The old controller is not called at all, and no ETH payment path exists for `.eth`. The ENSv1 reverse registrar is still live after the migration, so a primary name can still be read and written through it; nothing in that read says whether the forward name has migrated to ENSv2 (open question 6).

## 2. `.eth` renewal ABI — `ETHRenewerV1`

Contract: `0x56c447F308F463A01121C41E72b0E7e7557fCb68`.

| Function | Signature | Selector | Notes | Verified on |
| --- | --- | --- | --- | --- |
| `renew` | `renew((string,uint64,bytes32),address)` | `0x2d06649b` | struct order is `label, duration, referrer`; duration in seconds; `bytes32(0)` referrer accepted | 2026-11-16 |
| `renewBatch` | `renewBatch((string,uint64,bytes32)[],address)` | `0x959d530d` | one call for several names | 2026-11-16 |
| `getRenewPrice` | `getRenewPrice(string,uint64,address)` | `0xddf0effc` | returns `uint256` in token base units | 2026-11-16 |
| `isRenewable` | `isRenewable(string)` | `0x130d6f00` | returns `bool` | 2026-11-16 |
| `getRemainingGracePeriod` | `getRemainingGracePeriod(string)` | `0x802295ef` | returns `uint256` seconds | 2026-11-16 |
| `GRACE_PERIOD` | `GRACE_PERIOD()` | `0xc1a287e2` | returns `uint256` seconds | 2026-11-16 |

Live reads taken on 2026-11-16:

- `GRACE_PERIOD()` returned `0x76a701` = `7776001` seconds, and it is `bonusPeriod + gracePeriod` rather than a rounded 90 days: 5356801 s of premigration bonus plus the 2419200 s ENSv2 grace period (section 12.1). `src/ens/reads.ts` passes that value as read into `nameStateFor`, so the app's grace window for an ENSv1 expiry `e` is `[e, e + 7776001)` and its remaining-grace arithmetic is `e + 7776001 - now`.
- `isRenewable("ens")` returned `0x…01` (true); `isRenewable("ens.eth")` returned `0x…00` (false). A 2LD argument is expected; a subname is not renewable.
- `getRenewPrice("ens", 31536000, USDC)` returned `0x2625a005` = `640000005` base units = 640.000005 USDC.
- `getRenewPrice("vitalik", 31536000, USDC)` returned `0x7a1215` = `8000021` base units = 8.000021 USDC.
- `getRenewPrice("vitalik", 63072000, USDC)` returned `0xd59fa5` = `14000037` base units = 14.000037 USDC.
- `getRenewPrice("vitalik", 157680000, USDC)` returned `0x1a39e28` = `27500072` base units = 27.500072 USDC.
- `getRemainingGracePeriod("vitalik")` returned `0x0` = 0 seconds at block 26439666 on 2026-11-18, for a name whose state is `active`; the call therefore returns zero outside the grace window and not only for an expired name.
- `getRemainingGracePeriod` on names that are inside their grace window answered one second less than `expiry + GRACE_PERIOD() - now`, at every block read: at block 26439930 (timestamp `1794980687` = 2026-11-18T05:44:47Z) `tstocks` returned `3545893` where `1790750580 + 7776001 - 1794980687` is `3545894`, and `kilt` and `grab` were one second apart in the same direction. Section 12.1 reads that second out of the contract's source and its constructor immutables, and records what the app does with it.

### 2.1 The trailing `address` argument

The last argument of `renew` and `renewBatch` is the **payment token**, not a payer or a beneficiary. Evidence read on 2026-11-16 against `0x56c447F308F463A01121C41E72b0E7e7557fCb68`:

- `renew(("ens",31536000,0x0), USDC)` reached the USDC transfer and reverted with the string `ERC20: transfer amount exceeds allowance` (`0x08c379a0…`), so the token address was used as the token to pull.
- `renew(("ens",31536000,0x0), 0x1111111111111111111111111111111111111111)` reverted with `0x02e2ae9e` followed by the address — the custom error `PaymentTokenNotSupported(address)`.
- A non-zero referrer (`0x01`) did not block the call; it still reached the USDC transfer.

`getRenewPrice`'s third argument is the same payment token: `getRenewPrice("ens", 31536000, USDC)` returned a price, while `getRenewPrice("ens", 31536000, WETH)` and `getRenewPrice("ens", 31536000, 0x1111…1111)` both reverted with `PaymentTokenNotSupported(address)`.

`PaymentTokenNotSupported(address)` has selector `0x02e2ae9e`. `src/ens/abis.ts` declares it, so a wrong token address is reported as `PaymentTokenNotSupported(address)` rather than as a bare selector or a generic revert.
The decode needs the call target as well as the revert data: a payload cannot say which contract's custom errors it could carry, so `toAppError` takes the address the failed call went to, and the executor passes the target of the step it dry-ran or sent.
A revert from any other target decodes `Error(string)` and `Panic(uint256)` only.

### 2.2 The contract prices the renewal itself

`renew` takes **no amount argument**. The payment is pulled by `SafeERC20` at execution time, using the allowance the caller has granted, and the amount it pulls is `rentPriceOracle.getRenewPrice(label, state.expiry, duration, paymentToken)` (section 12, from the contract's verified source, 2026-11-16). So the contract always takes its own current price, and no argument the app passes can fix the amount.

What the price oracle holds is a **fixed USD price list rather than a per-block feed**. The same read, `getRenewPrice("vitalik", 31536000, USDC)`, answered `8000021` base units (8.000021 USDC) at block `26428262` on 2026-11-16 (section 11), again at block `26432304` on 2026-11-17 (section 11), and again at block `26498745` on 2026-11-26 (section 16): three reads ten days apart, one figure. That is what "does not drift block to block" means here, and it is a measurement of the answer rather than a reading of the oracle's own source.

Consequences the app accepts, measured above and applied in `src/tx/build.ts` and `src/app/actions.ts`:

- The approval is **exactly the quoted amount** and nothing above it, and never `MaxUint256`. No buffer and no tolerance is applied.
- The price is **not re-read before sending**. The panel's quote is the figure the user signs.
- Because the contract prices the renewal itself, a price it has moved up to between the quote and the transaction mining makes the renewal revert against that allowance: a failed transaction rather than an overcharge. A price it has moved down to is pulled at the lower figure, and the rest of the allowance stands. The recorded evidence does not establish that a deliberate ENS governance change to the oracle's list is the only way the price moves, so the app does not carry a comparison for it.

### 2.3 The two states where `isRenewable` answers `false` (2026-11-18)

Two of the four states the app classifies a name into rest on `isRenewable` answering `false`: a label that was never registered, and a name whose expiry and whose grace period have both passed. Both were read from the deployed contract, on `https://ethereum-rpc.publicnode.com` at block `26440085` (timestamp `1794982547` = 2026-11-18T06:15:47Z), every call pinned to that block, with no transaction and no wallet.

| Read | `zzzz-nope.eth`, never registered | `karmadao.eth`, released |
| --- | --- | --- |
| `BaseRegistrar.nameExpires(uint256(labelhash))` | `0x0000…0000` = `0` | `0x…6a5f6da5` = `1784638885` (2026-07-21T13:01:25Z) |
| `Registry.owner(namehash(label.eth))` | `0x0000…0000`, no owner recorded | `0x1c4608c5ed853df00b23c88172af4967850636c8` |
| `ETHRenewerV1.isRenewable(label)` | `0x0000…0000` = `false` | `0x0000…0000` = `false` |
| `ETHRenewerV1.getRemainingGracePeriod(label)` | `0x0000…0000` = `0` s | `0x0000…0000` = `0` s |
| `expiry + GRACE_PERIOD()` | no window to be inside | `1792414886`, before the block's `1794982547` |
| state the app shows | `Not registered: there is nothing to renew. ENSv1 registration is permanently closed, so the name cannot be registered.` | `Released: it expired 2026-07-21 and is past its grace period, so it cannot be renewed. ENSv1 registration is permanently closed, so the name cannot be registered.` |

`GRACE_PERIOD()` answered `0x76a701` = `7776001` in the same round, the value sections 2 and 12.1 record.

`karmadao.eth` still has a `Registry.owner`, which is why the app classifies a name from its expiry and its grace period rather than from ownership: the registry entry outlives the renewal window, so an owner on file is not evidence that a name is renewable. `coinsfinance.eth` answered the same way at block `26440091` — `nameExpires` `1753086775` (2025-07-21T08:32:55Z), `isRenewable` `false`, `getRemainingGracePeriod` `0`, state `expired-past-grace` — so the released answer rests on two live names rather than one.

Where the two labels came from, so that this can be repeated: both are outputs of `NameRegistered(string,bytes32,address,uint256,uint256)` (`0xca6abbe97f11422cb6ca7629fbf6fe9efb1c621f71ce8f02b9f2a230097404f`) on the retired controller `0x283Af0B28c62C092C9727F1Ee09c02CA627EB7F5` over blocks `10500000`–`10500400`, read with `eth_getLogs` on `https://rpc.mevblocker.io` because the default endpoint answers that query with `Archive requests require a personal token`, and kept because their `nameExpires` plus `GRACE_PERIOD()` had already passed; neither has been re-registered. `zzzz-nope` is the label section 11.5 already records `getRenewPrice` refusing, and its `nameExpires` of `0` is what "never registered" is read from here.

The two snapshots, each from `bun scripts/check-live.mts <name>`, the command that prints them today, with the lines the state under test does not depend on left out — the records section each run also prints is reproduced in section 16, in the form the command prints it now.
Each run then printed the name's records section and `snapshot complete`, and the ownership it prints is the one `effective owner` line, because `NodeOwnership` carries an `owner` and `isWrapped` while the registry's answer and the wrapper's holder stay inside `ens/reads.ts`.

```
endpoint https://ethereum-rpc.publicnode.com
chain id 1

.eth status for zzzz-nope.eth
  node 0x56d710c5da2fa584c1cc2a26063dc1b7990d1b2e31fe6f529d051a70eae92457
  label zzzz-nope  token id 68276629313606353401003936746655797115070478765054628711867907796757028159910
  block 26440085 at 1794982547 (2026-11-18T06:15:47.000Z)
  expiry 0 (1970-01-01T00:00:00.000Z)
  state not-registered
  grace period 7776001 s, remaining 0 s
  isRenewable false
  effective owner (no owner recorded)  wrapped false
  quote (no renewal priced for this state)

.eth status for karmadao.eth
  node 0x09109b77e908e382dffb2c597c1aa29d32301d9724e04eb90e2a887549e797e4
  label karmadao  token id 62918053277933974920985998765916211917406667093661736784058326616500189786005
  block 26440085 at 1794982547 (2026-11-18T06:15:47.000Z)
  expiry 1784638885 (2026-07-21T13:01:25.000Z)
  state expired-past-grace
  grace period 7776001 s, remaining 0 s
  isRenewable false
  effective owner 0x1c4608c5ed853df00b23c88172af4967850636c8  wrapped false
  quote (no renewal priced for this state)
```

The rule the app applies when the two answers disagree, which is the one thing these reads cannot show because the deployed contract agreed at both names: `readEthStatus` classifies a name from `nameExpires` and `GRACE_PERIOD()` alone — `active` before the expiry, `in-grace` between the expiry and `expiry + GRACE_PERIOD()`, `expired-past-grace` after both, `not-registered` when `nameExpires` is `0` — and then requires `isRenewable` to answer `true` for exactly the first two. A disagreement in either direction is reported as `unsupported` with a sentence that fills in the three facts it holds, as this one does for a released name the contract called renewable: `karmadao.eth is past its grace period, but the renewal contract reports it renewable. Nothing is shown for this name until the two agree, so you cannot renew it here.` That refusal is held on that name's own entry, so the other names in the same round are still read and renewed, and no quote is read for it. The app never picks one of the two answers.

## 3. USDC

Contract: `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`, 6 decimals.

| Function | Signature | Selector | Verified on |
| --- | --- | --- | --- |
| `approve` | `approve(address,uint256)` | `0x095ea7b3` | 2026-11-16 |
| `allowance` | `allowance(address,address)` | `0xdd62ed3e` | 2026-11-16 |
| `balanceOf` | `balanceOf(address)` | `0x70a08231` | 2026-11-16 |

`USDC_DECIMALS = 6` is the only decimals constant for the `.eth` path. A literal `6` at a call site is a bug.

## 4. ENSv1 registry, registrar, wrapper, resolver

| Contract | Address | Verified on |
| --- | --- | --- |
| `BaseRegistrar` | `0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85` | 2026-11-16 |
| `Registry` | `0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e` | 2026-11-16 |
| `NameWrapper` | `0xD4416b13d2b3a9aBae7AcD5D6C2BBDBE25686401` | 2026-11-16 |
| `PublicResolver` | `0xF29100983E058B709F3D539b0c765937B804AC15` | 2026-11-16 |

These are the four addresses as they answered at block `26428262`, the block section 11 cites: each row's `verified on` date is that block's date, and section 11.9 records the correction of the `BaseRegistrar` row, which was first written one digit short.

### 4.1 `BaseRegistrar`

| Function | Signature | Selector | Notes | Verified on |
| --- | --- | --- | --- | --- |
| `nameExpires` | `nameExpires(uint256)` | `0xd6e4fa86` | the expiry read for `.eth`; `id = uint256(labelhash)` | 2026-11-16 |
| `ownerOf` | `ownerOf(uint256)` | `0x6352211e` | **never** used as the registrant read: it reverts once the name has expired | 2026-11-16 |

The `.eth` grace period is not a flat 90 days: it is `ETHRenewerV1`'s `GRACE_PERIOD()` of `7776001` s, one second more than 90 days because of the premigration bonus (section 12.1), and the app reads that value rather than computing 90 days. `nameExpires` is the only expiry read; `ownerOf` must not be called for an expired name.

### 4.2 `Registry`

| Function | Signature | Selector | Verified on |
| --- | --- | --- | --- |
| `owner` | `owner(bytes32)` | `0x02571be3` | 2026-11-16 |
| `resolver` | `resolver(bytes32)` | `0x0178b8bf` | 2026-11-16 |
| `setResolver` | `setResolver(bytes32,address)` | `0x1896f70a` | 2026-11-16 |

### 4.3 `NameWrapper`

| Function | Signature | Selector | Verified on |
| --- | --- | --- | --- |
| `ownerOf` | `ownerOf(uint256)` | `0x6352211e` | 2026-11-16 |
| `getData` | `getData(uint256)` | `0x0178fe3f` | 2026-11-16 |
| `setResolver` | `setResolver(bytes32,address)` | `0x1896f70a` | 2026-11-16 |
| `allFusesBurned` | `allFusesBurned(bytes32,uint32)` | `0xadf4960a` | 2026-11-16 |

### 4.4 `PublicResolver`

| Function | Signature | Selector | Verified on |
| --- | --- | --- | --- |
| `multicall` | `multicall(bytes[])` | `0xac9650d8` | 2026-11-16 |
| `addr` | `addr(bytes32)` | `0x3b3b57de` | 2026-11-16 |
| `addr` | `addr(bytes32,uint256)` | `0xf1cb7e06` | 2026-11-16 |
| `setAddr` | `setAddr(bytes32,address)` | `0xd5fa2b00` | 2026-11-16 |
| `setAddr` | `setAddr(bytes32,uint256,bytes)` | `0x8b95dd71` | 2026-11-16 |
| `text` | `text(bytes32,string)` | `0x59d1d43c` | 2026-11-16 |
| `setText` | `setText(bytes32,string,string)` | `0x10f13a8c` | 2026-11-16 |
| `contenthash` | `contenthash(bytes32)` | `0xbc1c58d1` | 2026-11-16 |
| `setContenthash` | `setContenthash(bytes32,bytes)` | `0x304e6ade` | 2026-11-16 |
| `name` | `name(bytes32)` | `0x691f3431` | 2026-11-16 |
| `supportsInterface` | `supportsInterface(bytes4)` | `0x01ffc9a7` | 2026-11-16 |

### 4.5 Never hardcode a resolver

The resolver is per node. Read it from `Registry.resolver(node)` for the node being written. A hardcoded resolver address is wrong for wrapped names, for names whose owner switched resolvers, and for `.eth` itself after the migration.

Live reads on 2026-11-16 that prove the point:

- `Registry.owner(namehash("eth"))` returned `0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85` — the `BaseRegistrar` (corrected in section 11.9).
- `Registry.resolver(namehash("eth"))` returned `0x3071ad643ce4ed8b3d67b289845b45db82b068a4` — the ENSv2 resolver. The `.eth` node itself no longer resolves through the ENSv1 `PublicResolver`.
- `Registry.resolver(namehash("ens.eth"))` returned `0x4976fb03c32e5b8cfe2b6ccb31c09ba78ebaba41`, an ENSv1 public resolver.
- `Registry.resolver(namehash("vitalik.eth"))` returned `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63`, a different ENSv1 public resolver (the address as first written here dropped a `d`; corrected in section 11.3).

The app's record editor reads and writes the resolver the registry reports for that node. `PublicResolver` at `0xF29100983E058B709F3D539b0c765937B804AC15` is one resolver among many and not a default for every write.

## 5. The `isAuthorised` rule

Record writes are authorised by the name's owner or an approved manager. The check the app must mirror:

1. Resolve `Registry.owner(node)`.
2. If that owner is the `NameWrapper`, the effective owner is `NameWrapper.ownerOf(uint256(node))` — the wrapper's ERC-1155 id is the namehash, not the labelhash (corrected in section 11.1); for a wrapped name the wrapper holds the registry entry, so the registry owner alone is not the answer. Wrapped names need no separate transaction to write records; the wrapper's owner is the account that can write.
3. The wrapper's `setApprovalForAll` approval does **not** carry over to the resolver. An account approved on the wrapper is not therefore approved on the resolver, so "approved on the wrapper" is not evidence that a record write will succeed.
4. The only reliable test is to dry-run the real setter with `eth_call` and `from = wallet`. A revert means "no permission"; a success means the write is authorised. The app must not reimplement `isAuthorised` in TypeScript and must not infer permission from an approval query.

### 5.1 The record editor's live read (2026-11-16, step 10)

`bun scripts/check-live.mts vitalik.eth --from 0xd8da6bf26964af9d7eed9e03e53415d37aa96045` at block `26428736` returned the node's own resolver `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63` with the records section 11.7 lists, and `record write permission writable through 0x231b0ee14048e9dccd1d247744d114a4eb5e8e63` for that wallet. The editor's two reads therefore work against live state: the per-node resolver lookup and the dry-run permission.

A subname's own resolver, read on the same node:

| Name | `Registry.resolver(node)` | Parent's `Registry.resolver(node)` |
| --- | --- | --- |
| `sub.vitalik.eth` | `0x0000…0000` | `vitalik.eth` → `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63` |
| `foo.ens.eth` | `0x0000…0000` | `ens.eth` → `0x4976fb03c32e5b8cfe2b6ccb31c09ba78ebaba41` |
| `demo.ens.eth` | `0x0000…0000` | `ens.eth` → `0x4976fb03c32e5b8cfe2b6ccb31c09ba78ebaba41` |

A subname with no resolver of its own is the common case, and it is not the same as a name that has a resolver and refuses the write. `src/ens/reads.ts` walks the ancestors in that case so the editor can name the parent resolver, and `src/ui/records.ts` states that the parent has a resolver without asserting that it answers for the child: no ENSIP-10 `resolve(name, data)` call is made, so whether the parent actually answers for the child is unverified here.

### 5.2 The resolver pointer entry and the wrapper's `CANNOT_SET_RESOLVER` fuse (2026-11-16, step 11)

A resolver pointer is one entry on the node rather than a part of the name: the registry entry names the resolver and nothing else, so a name whose pointer points at a resolver that holds no records resolves through an empty resolver and the old records stop being served.

Which contract is told comes from `Registry.owner(node)`. For a wrapped name that owner is the `NameWrapper`, so `Registry.setResolver` would revert and `NameWrapper.setResolver(node, resolver)` is the call that works. Both have selector `0x1896f70a`.

The `NameWrapper` carries a `CANNOT_SET_RESOLVER` fuse (section 4.3 records `allFusesBurned(node,uint32)`), which is documented as blocking the wrapper's `setResolver` and `setRecord`. It does not block record writes through a resolver that already accepts them, so a record editor is never disabled because of it. This app does not read fuses — the mask values are not recorded here and asserting them would be a guess — and it sends no `setResolver` transaction: a name's own resolver is never changed, and the reverse node's resolver is set by the primary-name write (section 15).

## 6. The `.gwei` / GNS system

Contract: `NameNFT` at `0x9D51D507BC7264d4fE8Ad1cf7Fe191933A0a81d6`. This is a separate system from `.eth`; it has its own namespace, its own record store and its own renewal function.

| Function | Signature | Selector | Notes | Verified on |
| --- | --- | --- | --- | --- |
| `renew` | `renew(uint256)` | `0x5baa7509` | payable in ETH; adds 365 days per call | 2026-11-16 |
| `expiresAt` | `expiresAt(uint256)` | `0x17c95709` | returns `uint256` unix seconds | 2026-11-16 |
| `getFee` | `getFee(uint256)` | `0xfcee45f4` | the argument **is** the label's byte length, not the token id (section 6.1) | 2026-11-16 |
| `computeId` | `computeId(string)` | `0xfb021939` | `uint256(namehash(fullName))` | 2026-11-16 |
| `ownerOf` | `ownerOf(uint256)` | `0x6352211e` | ERC-721 holder of the token id; the value the panel shows as the owner | 2026-11-16 |
| `setAddr` | `setAddr(uint256,address)` | `0xeba36dbd` | records are keyed by the token id | 2026-11-16 |
| `text` | `text(uint256,string)` | `0x308e3386` | | 2026-11-16 |
| `setText` | `setText(uint256,string,string)` | `0x3fb24782` | | 2026-11-16 |
| `setContenthash` | `setContenthash(uint256,bytes)` | `0x88f97a67` | | 2026-11-16 |

The rows above are the `.gwei` surface as the contract has it. Section 13 records the record and reverse surface the app now carries; the earlier claim that the app encoded none of the `.gwei` record setters, because editing `.gwei` records was a non-goal, is superseded there.

`getFee` tiers by label byte length: 1 byte → 0.5 ETH, 2 bytes → 0.1 ETH, 3 bytes → 0.05 ETH, 4 bytes → 0.01 ETH, 5 bytes or more → 0.0005 ETH. The fee is per year, and each `renew` call adds exactly 365 days.

The grace period is hardcoded at 90 days. `expiresAt(computeId("ens.gwei"))` returned `1814049935` = 2027-06-26T22:45:35Z.

`NameNFT` is not ERC-721 Enumerable, so the names an account holds cannot be discovered by enumeration; this app reads the one name the user types. A multi-year renewal of that one name is one `renew(uint256)` call per year, and one `Multicall3` `aggregate3Value` transaction carries them all.

`Multicall3` is at `0xcA11bde05977b3631167028862bE2a173976CA11`; `aggregate3Value((address,bool,uint256,bytes)[])` has selector `0x174dea71`. `allowCallsToFail` is `false`: one failing `renew` must fail the whole batch rather than leave a partial renewal.

### 6.1 Live confirmations (2026-11-16, step 9)

Every row below was read on `https://ethereum-rpc.publicnode.com` at block `26428539`, with no transaction and no wallet.

| Read | Result |
| --- | --- |
| `namehash("ens.gwei")` | `0x3d79608187e540a4d69cc8e2fe0f28e6c68bcc26870d3984f53abe30188a5dba` |
| `computeId("ens.gwei")` | the same value as a uint256, so the token id is `uint256(namehash(fullName))` |
| `expiresAt(computeId("ens.gwei"))` | `1814049935` = 2027-06-26T22:45:35Z, the value section 6 already recorded |
| `ownerOf(computeId("ens.gwei"))` | `0xaedc56434676028849627f0b20a32de1a631c840` |
| `getFee(1)` through `getFee(5)` | `500000000000000000`, `100000000000000000`, `50000000000000000`, `10000000000000000`, `500000000000000` wei — the 0.5 / 0.1 / 0.05 / 0.01 / 0.0005 ETH tiers, reproduced exactly |
| `getFee(6)`, `getFee(8)`, `getFee(0)` | `500000000000000` wei — every length of five bytes or more, and zero, is the cheapest tier |
| `getFee(computeId("ens.gwei"))` | `500000000000000` wei — a token id is far above every tier boundary, so passing one answers the cheapest tier |
| `renew(computeId("ens.gwei"))` `eth_call` from the owner with `value = getFee(3)` | succeeded (`0x`), so one 365-day renewal costs exactly `getFee(labelByteLength)` |
| the same call with `value = 0` | reverted with the custom error `0x025dbdd4` |
| the same call from an account holding no ETH | failed only on `insufficient funds for gas * price + value`, not on authorisation, which matches section 6's "anyone may renew" |

**Correction.** Section 6's phrase "fee keyed by label byte length" was right about the price and wrong about the argument: `getFee` takes the byte length itself. A read of `getFee(tokenId)` — what `src/ens/reads.ts` did after step 5 — returns the cheapest tier for every name, so every `.gwei` name was priced at 0.0005 ETH. `src/ens/reads.ts` now passes `labelByteLength(label)`, and `test/unit/reads.test.ts` pins the argument.

**`msg.sender` inside `Multicall3` (2026-11-18).** `planGweiRenewal` does not call `NameNFT.renew` from the wallet's address: it sends one `Multicall3.aggregate3Value`, so the `msg.sender` the contract sees is `0xcA11bde05977b3631167028862bE2a173976CA11` and never the user.
A read-only `eth_call` — a simulation that sends no transaction and spends no funds — shows the batched renewal succeeding. It was read on `https://ethereum-rpc.publicnode.com` at block `26439808` (timestamp `1794979223` = 2026-11-18T05:20:23Z):

| Field | Value |
| --- | --- |
| name | `ens.gwei`, `computeId("ens.gwei")` = `0x3d79608187e540a4d69cc8e2fe0f28e6c68bcc26870d3984f53abe30188a5dba` |
| `from` | `0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045`, which holds `5798969845714110716` wei and does not own the name |
| `to` | `0xcA11bde05977b3631167028862bE2a173976CA11` |
| `value` | `0xb1a2bc2ec50000` = `50000000000000000` wei = `getFee(3)` |
| `data` | the `aggregate3Value` calldata below |
| result | the `aggregate3Value` return below: one call, `success = true`, empty return data |

```
0x174dea710000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000200000000000000000000000009d51d507bc7264d4fe8ad1cf7fe191933a0a81d6000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000b1a2bc2ec50000000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000245baa75093d79608187e540a4d69cc8e2fe0f28e6c68bcc26870d3984f53abe30188a5dba00000000000000000000000000000000000000000000000000000000
```

That calldata is `aggregate3Value` over one call: target `0x9D51D507BC7264d4fE8Ad1cf7Fe191933A0a81d6`, `allowFailure` false, value `50000000000000000`, and callData `0x5baa75093d79608187e540a4d69cc8e2fe0f28e6c68bcc26870d3984f53abe30188a5dba`, which is `renew(computeId("ens.gwei"))`. The name was active rather than in grace — `expiresAt(computeId("ens.gwei"))` was `1814049935` (2027-06-26T22:45:35Z) against a block timestamp of `1794979223` — so the renewal did not rest on grace-period handling.

The result, verbatim:

```
0x000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000000
```

decoded as `(bool,bytes)[]` with one element: `success = true` and `returnData = 0x`, which is `renew(uint256)`'s empty return.

Three controls ran beside it at the same block:

- `NameNFT.renew` sent directly from the same address with the same value: succeeds (`0x`).
- The same batch with `value = 0`: the whole call reverts with `Multicall3: call failed`, so the success above is the inner `renew` and not a batch that quietly accepted nothing.
- The same batch from `0x000000000000000000000000000000000000dEaD` with the correct value: also succeeds, and `ownerOf(computeId("ens.gwei"))` is `0xaedc56434676028849627f0b20a32de1a631c840`, a third address.

What this establishes: `renew` reads nothing from `msg.sender` that decides whether the renewal happens — it renews for the owner, for an unrelated funded account, and for `Multicall3` alike — so batching it behind `Multicall3` is sound as far as caller identity goes, and the fee reaches the contract as the `msg.value` that `Multicall3` forwards rather than as anything `renew` looks up about the caller.
What it does not establish: that a batched renewal lands as a mined transaction. The simulation shows the call does not revert on authorisation; inclusion, gas, and the ETH transfer happen only when someone sends it, and nothing in this repository has.
The falsifier is a revert: that same `eth_call` against a renewable name reverting, or a mined batch reverting where its simulation succeeded.

The overpayment case is **not** verified: an `eth_call` sending twice the fee from the owner failed with `OutOfFunds` before the contract's own check could run, so nothing here proves the contract refuses more than the fee. The app always sends exactly `getFee(labelByteLength) × periods`.

## 7. EIP-137 namehash vectors

Computed with `keccak256` over the EIP-137 recursive construction and re-derived in the test suite rather than pasted into source.

| Name | namehash | Verified on |
| --- | --- | --- |
| `eth` | `0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae` | 2026-11-16 |
| `gwei` | `0xcca9c7f2dbe2808af0de2982fc84314bfa68a82a6a60ad5cd757f91a233d7d7f` | 2026-11-16 |
| `ens.eth` | `0x4e34d3a81dc3a20f71bbdf2160492ddaa17ee7e5523757d47153379c13cb46df` | 2026-11-16 |
| `foo.gwei` | `0xb92dce5da819e477d6cf383bf7816cb68383d27b87cbd687f9fcab9d91a9aef0` | 2026-11-16 |

`labelhash("ens")` = `0x5cee339e13375638553bdf5a6e36ba80fb9f6a4f0783680884d92b558aa471da`; this is the `BaseRegistrar` token id for `ens.eth`.

### 7.1 The earlier revision of this table (corrected 2026-11-16)

The first revision of section 7 carried three mistyped values, none of them the length of a keccak-256 output, so none of them could be a namehash:

| Row | As first written | What was wrong |
| --- | --- | --- |
| `ens.eth` | `0x4e34d3a81dc3a20f71bbdf2160492ddaa17ee7e5523757d47153379c46df` | 60 hex characters: the `13cb` in the middle of the hash was dropped |
| `foo.gwei` | `0x5cee339e13375638553bdf5a6e36ba80fb9f6a4f0783680884b558aa471da` | 61 hex characters, and the same string as the `labelhash("ens")` row below, so it was pasted rather than derived |
| `labelhash("ens")` | `0x5cee339e13375638553bdf5a6e36ba80fb9f6a4f0783680884b558aa471da` | 61 hex characters: the `d92` in the middle of the hash was dropped |

The table in section 7 is the live record and holds the corrected 64-hex values; this subsection records what changed and why, so a later reader does not have to trust a silent edit. Every corrected value was re-derived from the EIP-137 construction instead of retyped, and each one has a composition it has to satisfy: `ens.eth` equals `keccak256(namehash("eth") ++ labelhash("ens"))`, `foo.gwei` equals `keccak256(namehash("gwei") ++ labelhash("foo"))`, and `labelhash("ens")` equals `keccak256(utf8("ens"))`. The `eth` and `gwei` rows already agreed with that derivation, so the construction was right and only those three strings were wrong. `test/unit/names.test.ts` pins the corrected values and the compositions they have to satisfy.

## 8. Import and toolchain traps

These are library facts, verified on 2026-11-16 by reading the installed packages.

| Trap | Detail | Verified on |
| --- | --- | --- |
| `micro-eth-signer/abi.js` needs the `.js` | the package's `exports` map has `"./abi.js": "./abi/index.js"`; `micro-eth-signer/abi` does not resolve | 2026-11-16 |
| `@adraffy/ens-normalize` export name | it exports `ens_normalize`, not `ensNormalize` | 2026-11-16 |
| `@noble/hashes/sha3.js` | `keccak_256` lives at the `.js` subpath; the extension is required | 2026-11-16 |
| hyperapp typings | `skipLibCheck: true` is required; hyperapp's `index.d.ts` does not typecheck under `strict` on its own | 2026-11-16 |

## 9. RPC endpoints

The app has no endpoint of its own: every chain request goes through the EIP-1193 provider of the connected wallet, so there is nothing to configure, nothing to persist, and no default to fall back to. The endpoints below matter only to `scripts/check-live.mts`, the developer script that reads mainnet without a wallet and therefore answers its own endpoint as the chain provider the app's client expects.

| Endpoint | State | Verified on |
| --- | --- | --- |
| `https://ethereum-rpc.publicnode.com` | alive; answered every read above | 2026-11-16 |
| `https://rpc.flashbots.net` | alive | 2026-11-16 |
| `https://eth.llamarpc.com` | dead | 2026-11-16 |
| `https://ethereum.blockpi.network/v1/rpc/public` | unusable without an API key: `eth_getLogs` answered `503` with `Apikey not found` | 2026-11-18 |
| `https://rpc.mevblocker.io` | alive, and serves `eth_getLogs` over historical ranges that the default endpoint refuses without a token; it answered the `NameRegistered` logs section 2.3 cites | 2026-11-18 |

`scripts/check-live.mts` has no default endpoint: `--rpc <url>` is required, it is the only host the script contacts, and a run without it stops with one line saying so.

## 10. Library API (verified from installed package)

### `micro-eth-signer/abi.js` — version 0.20.1

`exports` map: `"./abi.js": "./abi/index.js"`. The module is ESM (`"type": "module"`), so the browser import map maps the bare specifier to `./vendor/micro-eth-signer/abi/index.js`.

Named exports used by this project: `createContract`, `parseAbi`, `parseAbiItem`, `decodeError`, `events`, `Decoder`, `MULTICALL3`, `MULTICALL3_ABI`, plus the ABI constants `ERC20`, `ERC721`, `ERC1155`, `WETH`. `decodeError` decodes `Error(string)` and `Panic(uint256)` and custom errors matched against `type: 'error'` ABI entries.

The import closure of `micro-eth-signer/abi.js` was measured by walking its imports with the vendoring script: 39 files, 845847 bytes across `micro-eth-signer` (22 files, 318362 bytes), `@noble/curves` (9 files, 278227 bytes), `@noble/hashes` (6 files, 79588 bytes), `micro-packed` (1 file, 119677 bytes) and `@scure/base` (1 file, 49993 bytes). The vendored tree is that closure plus the two further specifiers the script seeds its walk from, `hyperapp` (1 file, 10273 bytes) and `@adraffy/ens-normalize` (1 file, 65918 bytes) — the other two seeds, `micro-eth-signer/abi.js` and `@noble/hashes/sha3.js`, are already inside it — so `vendor/` holds 41 vendored files, 922038 bytes, and `dist/vendor/` carries the same 41 files at the same paths — the served copy keeps no metadata of its own, because the build prunes `importmap.json` and `packages.json`, which is why `vendor/` holds 43 files in all — and the `.mjs`-to-`.js` rename changes no count, because `@adraffy/ens-normalize/dist/index.mjs` is vendored and served as `dist/index.js`. The plan's figure of "23 files / ~384KB" for the closure disagrees with this measurement; the measured figure is recorded here and the plan's figure is retained as the plan's estimate. The vendored tree's bare specifiers are the keys of `vendor/importmap.json`, which the vendoring script writes from that same walk and `dist/index.html` then carries verbatim: that file is the single source of truth for them, and it currently holds eleven entries. A list written out here would be a second copy of a generated file, and it was one until this correction: it named `@noble/curves/abstract/modular.js`, `@noble/hashes/legacy.js` (not vendored at all) and `micro-eth-signer/utils.js`, none of which is an import-map entry, while omitting `@adraffy/ens-normalize`, `hyperapp` and `micro-eth-signer/abi.js`, which are.

### `hyperapp` — version 2.0.22

Genuine browser ESM: `"type": "module"`, `"main": "index.js"`, `"module": "index.js"`, `"types": "index.d.ts"`, no `exports` map. The default export is none; the named exports are `app`, `h`, `text` and `memo`.

- `app<S>(props: App<S>): Dispatch<S>` where `App<S>` requires `init` and at least one of `view`/`node`, plus `subscriptions`.
- `h<S, C, T extends string>(tag, props, children?)` returns `ElementVNode<S>`.
- `text<T>(value)` returns `TextVNode`.

`index.d.ts` uses `any` internally (`Indexable = … | Record<string, any>`), which is why `skipLibCheck: true` is required and why the project's own code must never use `any`.

### `@adraffy/ens-normalize` — version 1.11.1

`exports` map: `"."` → `./dist/index.mjs` (import) and `./dist/index.cjs` (require); `"./xnf"` → the `xnf` variant. There is no `exports` key for a deep path, so the specifier is exactly `@adraffy/ens-normalize`.

Named exports: `ens_normalize`, `ens_normalize_fragment`, `ens_beautify`, `ens_emoji`, `ens_split`, `ens_tokenize`, `explode_cp`, `is_combining_mark`, `nfc`, `nfd`, `safe_str_from_cps`, `should_escape`. The project uses `ens_normalize` only, imported in `ens/names.ts`.

### Argument shapes passed to `encodeInput`

Verified on 2026-11-16 against the installed `micro-eth-signer` 0.20.1. A function with exactly one input takes that input's value directly — `isRenewable('ens')`, `nameExpires(123n)`, `owner(<bytes32>)` — while a function with two or more inputs takes an object keyed by input name: `renew({ request, paymentToken })`. A named tuple is an object keyed by component name, `bytes` and `bytes32` take a `Uint8Array`, and an integer takes a `bigint`. `hexToBytes` from `@noble/hashes` 2.4.0 rejects a leading `0x`.

## Fact checklist

| Fact | Value | Verified on | How to re-verify |
| --- | --- | --- | --- |
| Migration live | 27 Oct 2026 | 2026-11-16 | read the ENS migration announcement |
| Old controller removed | `0x59E16fcCd424Cc24e280Be16E11Bcd56fb0CE547` | 2026-11-16 | `eth_call` its `renew`; it reverts |
| `ETHRenewerV1` | `0x56c447F308F463A01121C41E72b0E7e7557fCb68` | 2026-11-16 | `eth_call` `GRACE_PERIOD()` |
| `renew` | `renew((string,uint64,bytes32),address)` `0x2d06649b` | 2026-11-16 | `eth_call` `getRenewPrice` first, then `renew` |
| `renewBatch` | `renewBatch((string,uint64,bytes32)[],address)` `0x959d530d` | 2026-11-16 | selector cross-check |
| `renewBatch` pull | the sum of the per-name prices, in one `safeTransferFrom` from `msg.sender` | 2026-11-16 | read `AbstractETHRegistrar.renewBatch` in the verified source (section 12) |
| Renewal expiry | `state.expiry + duration`, so a renewal inside grace ends at expiry plus duration | 2026-11-16 | read `AbstractETHRegistrar._renew` (section 12) |
| `getRenewPrice` | `getRenewPrice(string,uint64,address)` `0xddf0effc` | 2026-11-16 | `eth_call` with a known name |
| `isRenewable` | `isRenewable(string)` `0x130d6f00` | 2026-11-16 | `eth_call` with `ens` |
| `isRenewable` on a label that was never registered | `isRenewable` `false`, `nameExpires` `0`, no `Registry.owner` | 2026-11-18 | `bun scripts/check-live.mts zzzz-nope.eth` reports `state not-registered` (section 2.3) |
| `isRenewable` on a released name | `isRenewable` `false`, `getRemainingGracePeriod` `0`, `expiry + GRACE_PERIOD()` in the past | 2026-11-18 | `bun scripts/check-live.mts karmadao.eth` reports `state expired-past-grace` (section 2.3) |
| `getRemainingGracePeriod` | `getRemainingGracePeriod(string)` `0x802295ef`; `expiry + GRACE_PERIOD() - now - 1` inside the grace window, `0` outside it | 2026-11-16, 2026-11-18 | `eth_call` a name in its grace window and an active name, then compare with the expiry arithmetic (section 12.1) |
| `GRACE_PERIOD` | `GRACE_PERIOD()` `0xc1a287e2` = `7776001` s | 2026-11-16 | `eth_call` |
| Payment token argument | last `address` arg of `renew`/`renewBatch` | 2026-11-16 | `eth_call` with a bogus token; expect `PaymentTokenNotSupported` |
| `PaymentTokenNotSupported` | `0x02e2ae9e` | 2026-11-16 | `eth_call` with `0x1111…1111` |
| No amount argument | amount pulled by `SafeERC20` at execution | 2026-11-16 | read the revert `ERC20: transfer amount exceeds allowance` |
| USDC | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`, 6dp | 2026-11-16 | `eth_call` `balanceOf` |
| USDC `approve` | `0x095ea7b3` | 2026-11-16 | selector cross-check |
| USDC `allowance` | `0xdd62ed3e` | 2026-11-16 | selector cross-check |
| USDC `balanceOf` | `0x70a08231` | 2026-11-16 | selector cross-check |
| `BaseRegistrar` | `0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85` | 2026-11-16 | `eth_call` `nameExpires` |
| `nameExpires` | `nameExpires(uint256)` `0xd6e4fa86` | 2026-11-16 | `eth_call` with `labelhash("ens")` |
| `ownerOf` on registrar | `ownerOf(uint256)` `0x6352211e` reverts once expired | 2026-11-16 | `eth_call` an expired id |
| `Registry` | `0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e` | 2026-11-16 | `eth_call` `owner(namehash("eth"))` |
| `Registry.owner` | `owner(bytes32)` `0x02571be3` | 2026-11-16 | selector cross-check |
| `Registry.resolver` | `resolver(bytes32)` `0x0178b8bf` | 2026-11-16 | selector cross-check |
| `Registry.setResolver` | `setResolver(bytes32,address)` `0x1896f70a` | 2026-11-16 | selector cross-check |
| `NameWrapper` | `0xD4416b13d2b3a9aBae7AcD5D6C2BBDBE25686401` | 2026-11-16 | `eth_call` `ownerOf` |
| `NameWrapper.ownerOf` | `ownerOf(uint256)` `0x6352211e` | 2026-11-16 | selector cross-check |
| `NameWrapper.getData` | `getData(uint256)` `0x0178fe3f` | 2026-11-16 | selector cross-check |
| `NameWrapper.setResolver` | `setResolver(bytes32,address)` `0x1896f70a` | 2026-11-16 | selector cross-check |
| `NameWrapper.allFusesBurned` | `allFusesBurned(bytes32,uint32)` `0xadf4960a` | 2026-11-16 | selector cross-check |
| `PublicResolver` | `0xF29100983E058B709F3D539b0c765937B804AC15` | 2026-11-16 | `eth_call` `supportsInterface` |
| `multicall` | `multicall(bytes[])` `0xac9650d8` | 2026-11-16 | selector cross-check |
| `addr` | `addr(bytes32)` `0x3b3b57de` | 2026-11-16 | selector cross-check |
| `addr(node,coin)` | `addr(bytes32,uint256)` `0xf1cb7e06` | 2026-11-16 | selector cross-check |
| `setAddr(node,address)` | `setAddr(bytes32,address)` `0xd5fa2b00` | 2026-11-16 | selector cross-check |
| `setAddr(node,coin,bytes)` | `setAddr(bytes32,uint256,bytes)` `0x8b95dd71` | 2026-11-16 | selector cross-check |
| `text` | `text(bytes32,string)` `0x59d1d43c` | 2026-11-16 | selector cross-check |
| `setText` | `setText(bytes32,string,string)` `0x10f13a8c` | 2026-11-16 | selector cross-check |
| `contenthash` | `contenthash(bytes32)` `0xbc1c58d1` | 2026-11-16 | selector cross-check |
| `setContenthash` | `setContenthash(bytes32,bytes)` `0x304e6ade` | 2026-11-16 | selector cross-check |
| `name` | `name(bytes32)` `0x691f3431` | 2026-11-16 | selector cross-check |
| `supportsInterface` | `supportsInterface(bytes4)` `0x01ffc9a7` | 2026-11-16 | selector cross-check |
| `isAuthorised` rule | registry owner, wrapper substitution, no wrapper→resolver carry-over, dry-run the setter | 2026-11-16 | `eth_call` the setter `from = wallet` |
| Resolver is per node | `Registry.resolver(namehash("eth"))` = `0x3071ad643ce4ed8b3d67b289845b45db82b068a4` | 2026-11-16 | `eth_call` the registry |
| `.gwei` `NameNFT` | `0x9D51D507BC7264d4fE8Ad1cf7Fe191933A0a81d6` | 2026-11-16 | `eth_call` `expiresAt` |
| `.gwei` `renew` | `renew(uint256)` `0x5baa7509`, payable ETH, +365 days | 2026-11-16 | selector cross-check |
| `.gwei` `expiresAt` | `expiresAt(uint256)` `0x17c95709` | 2026-11-16 | selector cross-check |
| `.gwei` `getFee` | `getFee(uint256)` `0xfcee45f4` | 2026-11-16 | selector cross-check |
| `.gwei` `computeId` | `computeId(string)` `0xfb021939` | 2026-11-16 | selector cross-check |
| `.gwei` `setAddr` | `setAddr(uint256,address)` `0xeba36dbd` | 2026-11-16 | selector cross-check |
| `.gwei` `text` | `text(uint256,string)` `0x308e3386` | 2026-11-16 | selector cross-check |
| `.gwei` `setText` | `setText(uint256,string,string)` `0x3fb24782` | 2026-11-16 | selector cross-check |
| `.gwei` `setContenthash` | `setContenthash(uint256,bytes)` `0x88f97a67` | 2026-11-16 | selector cross-check |
| `.gwei` `addr(node,coin)` | `addr(uint256,uint256)` `0x724474cd` | 2026-11-26 | `bun scripts/check-live.mts ens.gwei` prints `address:60` from this getter (section 16) |
| `.gwei` `contenthash` | `contenthash(uint256)` `0xcb323d76` | 2026-11-26 | `bun scripts/check-live.mts ens.gwei` prints the content hash from this getter (section 16) |
| `.gwei` `setAddrForCoin` | `setAddrForCoin(uint256,uint256,bytes)` `0xa435a046` | 2026-11-26 | derived from the signature; not exercised live (open question 7) |
| `.gwei` record setters are owner-only | `ownerOf(tokenId) == msg.sender`; no approval path | 2026-11-26 | read `setAddr`, `setText`, `setContenthash` and `setAddrForCoin` in the verified source (section 13) |
| `.gwei` record setters revert on an inactive name | `Expired()` while `block.timestamp > expiresAt`, grace included | 2026-11-26 | read `_isActive` in the verified source (section 13); `test/unit/reads.test.ts` |
| `.gwei` `addr(tokenId,60)` falls back to the owner | returns `resolve(tokenId)`, then `ownerOf`, when `_coinAddr` is empty | 2026-11-26 | read `addr` and `resolve` in the verified source (section 13.2); live `ens.gwei` read (section 16) |
| `.gwei` `setPrimaryName` | `setPrimaryName(uint256)` `0xa4f69657`; token id `0` clears | 2026-11-16 (selector), 2026-11-26 (source) | selector cross-check; verified source (section 14) |
| `.gwei` `reverseResolve` | `reverseResolve(address)` `0x9af8b7aa`; empty for both addresses measured | 2026-11-26 | `bun scripts/check-live.mts ens.gwei --from <address>` (section 16) |
| `.gwei` `getFullName` | `getFullName(uint256)` `0x465411c1`; `"ens.gwei"` | 2026-11-26 | `bun scripts/check-live.mts ens.gwei` (section 16) |
| `.gwei` fee tiers | 0.5 / 0.1 / 0.05 / 0.01 / 0.0005 ETH by label byte length | 2026-11-16 | `eth_call` `getFee` for labels of 1–5 bytes |
| `.gwei` `getFee` cannot move | `pure`, computed from the length alone; no owner and no fee setter in the ABI | 2026-11-26 | generated ABI and verified source (section 13.3) |
| `.eth` renewal price source | `rentPriceOracle.getRenewPrice(label, expiry, duration, paymentToken)`, a fixed USD list rather than a per-block feed | 2026-11-16 (source), 2026-11-26 (last read) | verified source (section 12); the same `8000021` answer at blocks `26428262`, `26432304` and `26498745` (sections 11 and 16) |
| `.gwei` grace | 90 days hardcoded | 2026-11-16 | `eth_call` `expiresAt` and `renew` |
| `.gwei` `getFee` argument | the label byte length, not the token id | 2026-11-16 | `eth_call` `getFee(1)` through `getFee(8)` (section 6.1) |
| `.gwei` `ownerOf` | `ownerOf(uint256)` `0x6352211e` answers the holder | 2026-11-16 | `eth_call` `ownerOf(computeId("ens.gwei"))` |
| `.gwei` one-period price | exactly `getFee(labelByteLength)` | 2026-11-16 | `eth_call` `renew(id)` with that value from the owner |
| `.gwei` renewal is not owner-gated | a stranger call fails only on funds | 2026-11-16 | `eth_call` `renew(id)` from an empty account |
| `.gwei` not Enumerable | no ERC-721 `tokenOfOwnerByIndex` | 2026-11-16 | `eth_call` `supportsInterface(0x780e9d63)` |
| ENSv1 reverse registrar | `0xa58E81fe9b61B5c3fE2AFD33CF304c454AbFc7Cb` | 2026-11-26 | ENS docs and verified source (section 15) |
| Reverse TLD node (`namehash('addr.reverse')`) | `0x91d1777781884d03a6757a803996e38de2a42967fb37eeaca72729271025a9e2` | 2026-11-26 | `namehash('addr.reverse')`; the verified source's own `ADDR_REVERSE_NODE` constant (section 15) |
| Reverse node for an address | `namehash('<lowercase hex address without 0x>.addr.reverse')` | 2026-11-26 | `test/unit/reads-primary.test.ts`; live node in section 16 |
| `setName` | `setName(string)` `0xc47f0027`; returns `bytes32` | 2026-11-26 | dry run in section 16; ENS docs and verified source (section 15) |
| `defaultResolver` | `defaultResolver()` `0x828eab0e` returns `0xf291…` | 2026-11-26 | `bun scripts/check-live.mts <name> --from <address>` (section 16) |
| Reverse resolver | read from `Registry.resolver(reverseNode)`, not from `defaultResolver()` | 2026-11-26 | live reads: `0xd8da…` → `0x5fbb…`, `0xaedc…` → `0x231b…` (section 16) |
| Reverse `name` | `name(bytes32)` `0x691f3431` at the reverse resolver | 2026-11-26 | `bun scripts/check-live.mts <name> --from <address>` (section 16) |
| ENSv2 detection | `getStatus(uint256(labelhash))` at `0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2` answers `2` for a name ENSv2 holds, `1` for a premigrated ENSv1 name and `0` for a name it does not hold | 2026-11-27 | live `eth_call` of all three statuses (section 17) |
| `Multicall3` | `0xcA11bde05977b3631167028862bE2a173976CA11` | 2026-11-16 | `eth_call` `aggregate3Value` |
| `aggregate3Value` | `aggregate3Value((address,bool,uint256,bytes)[])` `0x174dea71` | 2026-11-16 | selector cross-check |
| `namehash("eth")` | `0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae` | 2026-11-16 | re-derive in `test/unit/names.test.ts` |
| `namehash("gwei")` | `0xcca9c7f2dbe2808af0de2982fc84314bfa68a82a6a60ad5cd757f91a233d7d7f` | 2026-11-16 | re-derive in `test/unit/names.test.ts` |
| `micro-eth-signer/abi.js` | needs the `.js`; resolves to `./abi/index.js` | 2026-11-16 | read the package `exports` map |
| `@adraffy/ens-normalize` | exports `ens_normalize` | 2026-11-16 | read `dist/index.mjs` |
| `@noble/hashes/sha3.js` | `keccak_256` | 2026-11-16 | read the package |
| `skipLibCheck` | required by hyperapp's `index.d.ts` | 2026-11-16 | remove it and run `tsc` |
| RPC alive | `ethereum-rpc.publicnode.com`, `rpc.flashbots.net`, `rpc.mevblocker.io` | 2026-11-16, 2026-11-18 | `eth_chainId`; `eth_getLogs` on `rpc.mevblocker.io` |
| RPC dead | `eth.llamarpc.com` answers `525` with an error page | 2026-11-18 | `eth_chainId` |
| RPC needs an API key | `ethereum.blockpi.network/v1/rpc/public` answers `503` `Apikey not found` | 2026-11-18 | `eth_getLogs` |

## Open questions

1. **Trailing `address` argument of `renew`/`renewBatch`.** Closed on 2026-11-16 by the live `eth_call` in section 11.4: it is the payment token for both functions.
2. **`getRenewPrice`'s third argument.** Closed on 2026-11-16 by the live `eth_call` in section 11.4: it is the payment token, and an unregistered label reverts instead of quoting.
3. **Whether `renewBatch`'s trailing argument is the same payment token as `renew`'s.** Closed on 2026-11-16 by the live `eth_call` in section 11.4: the same token, and a bogus token reverts with `PaymentTokenNotSupported(address)`.
4. **The exact amount `SafeERC20` pulls for a multi-name `renewBatch`.** Closed on 2026-11-16 by the verified source of `ETHRenewerV1` in section 12: `renewBatch` sums one per-name oracle price per request and pulls that total in a single `safeTransferFrom`, from `msg.sender`.
5. **Whether `.gwei` `renew` depends on `msg.sender`.** Closed for the simulated path on 2026-11-18 by the `eth_call` in section 6.1: with `Multicall3` as the caller the batched `renew` succeeds, and the same call succeeds from the owner and from an unrelated account, so nothing in the renewal keys on who calls it. Still open, as for every flow in this app: whether a mined `.gwei` renewal lands. The falsifier is a revert — that same simulation against a renewable name, or a mined batch that reverts where its simulation succeeded.
6. **Whether an `.eth` name has migrated to ENSv2.** Answered for a name the ENSv2 registry still holds, and no further: `getStatus(uint256)` at `0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2` answers `2` for a name registered in ENSv2, which section 17 measured for three names, and the app refuses such a name in one sentence. It does not answer for a name that migrated and later lapsed: that name reads `0`, exactly as a name that never migrated does, so the app carries on with the ENSv1 reads for both and claims nothing about either. The ENSv2 root's own report that this contract is the registry for `eth` also remains a fact of the run's research rather than a read this repository re-ran, and `scripts/check-live.mts` now prints the status for the name it is given (section 17).
7. **`setAddrForCoin`'s selector.** `setAddrForCoin(uint256,uint256,bytes)` derives `0xa435a046` from `keccak256(signature)[0:4]`, and the verified source and generated ABI both list the function, but no call in this repository has exercised it live. The cheapest check that would settle it: a `--from` token-owner `eth_call` of `setAddrForCoin(tokenId, coinType, 0x)` against an active `.gwei` name; a correct selector reaches `_isActive`/`ownerOf` and succeeds for the owner, while a wrong one reverts with no matching function (the contract has no fallback). The run's `check-live` does not make this call.
8. **The `.gwei` ETH address read and the owner fallback.** `addr(uint256,60)` returns `resolve(tokenId)` when `_coinAddr[tokenId][recordVersion][60]` is empty, and `resolve` returns `ownerOf` when no address record is set, so the read cannot distinguish an unset ETH record from one set to the owner or to the name's resolved address (section 13.2). The measured `ens.gwei` read returned `0xAEdC…`, the owner. The cheapest check that would settle whether a given name has an explicit ETH record is a newly registered `.gwei` name with no `setAddr` call: `addr(tokenId,60)` answering the owner is the fallback. The display decision is settled in the app rather than in the contract: an answer equal to `ownerOf(tokenId)` is shown as an unset record (the correction `recordReadRequest` applies in `src/ens/record-store.ts`), because writing that address back changes nothing, and any other answer is shown as the record's value, which leaves the case of an answer equal to the name's resolved address unresolved: that address is not necessarily one the name stores. Nothing displayed is written back on its own, so an untouched row never becomes a record. Re-verify with a `.gwei` name whose holder stored their own address, which reads as unset and is never written back, and a name whose ETH record holds another address, which reads as that address.
9. **The non-empty `.gwei` reverse answer.** Both addresses measured returned `""`, so a set `.gwei` primary name was not observed live (section 14). The cheapest check: `bun scripts/check-live.mts <name> --from <address>` for an address that has called `setPrimaryName`; the `PrimaryNameSet` event names one, or the GNS team's own address does. The app's forward cross-check is exercised in `test/unit/reads-primary.test.ts` against a fake provider, not against a live set record.
10. **A mined `setName`, `setPrimaryName` or `.gwei` record write.** No transaction was sent (section 16). The dry runs, the verified source and the unit/browser calldata assertions are the only evidence. The falsifier is a mined transaction reverting where its simulation succeeded; the same gap as open question 5 for `.gwei` renewals.

## 11. Live snapshot and corrections (2026-11-16, step 5)

`bun scripts/check-live.mts <name>` reads the deployed state the app reads, with no transaction and no wallet.
Everything below was produced by it or by a single `eth_call` beside it, on `https://ethereum-rpc.publicnode.com`, at block `26428262` (timestamp `1794840167` = 2026-11-16T14:42:47Z unless a row says otherwise).

### 11.1 The NameWrapper id is the namehash, not the labelhash

Section 5 said a wrapped name's effective owner is `NameWrapper.ownerOf(uint256(labelhash))`.
The live reads disagree:

| Read | Result |
| --- | --- |
| `Registry.owner(namehash("snapshot.eth"))` | `0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401` — the `NameWrapper` |
| `NameWrapper.ownerOf(uint256(labelhash("snapshot")))` | `0x0000…0000` — no such token |
| `NameWrapper.ownerOf(uint256(namehash("snapshot.eth")))` | `0x01e8cec73b020ab9f822fd0dee3aa4da2fe39e38` |

The wrapper mints one ERC-1155 token per wrapped node, so its id is `uint256(namehash(fullName))`.
`src/ens/reads.ts` uses the node; a labelhash id reads the zero address and would report a wrapped name as ownerless.

### 11.2 `NameWrapper.getData` returns (owner, fuses, expiry)

`getData(uint256(namehash("snapshot.eth")))` returned `0x01e8cec73b020ab9f822fd0dee3aa4da2fe39e38`, `0x00030000` (fuses, `196608`), `0x7a0136b7` (expiry, `2046901559` = 2034-11-11T23:45:59Z).
`src/ens/abis.ts` carries no `getData` fragment — the app deliberately does not read fuses — so the tuple above is what this live `eth_call` of `0x0178fe3f` returned, decoded by hand for this record rather than by an ABI declaration in the app.
The shape recorded in section 4.3 is therefore confirmed by that read, and the function's selector remains the only part of it the app itself uses.
The wrapper's expiry is later than `BaseRegistrar.nameExpires(labelhash)` for the same name, which is why the app reads expiry from `nameExpires` only.

### 11.3 The `vitalik.eth` resolver address

`Registry.resolver(namehash("vitalik.eth"))` is `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63`.
The row in section 4.5 as first written is 39 hex characters, so it cannot be an address; the missing `d` was a transcription slip.
The node's own resolver is what the record editor reads and writes, and the resolver the registry reports for `.eth` itself (`0x3071ad643ce4ed8b3d67b289845b45db82b068a4`) is still a different contract, so a TLD-level resolver read remains wrong.

### 11.4 The renewal payment token is settled

| Call | Result |
| --- | --- |
| `renew(("vitalik",31536000,0x0), USDC)` `eth_call` from a wallet | reverts `Error(string)` with `ERC20: transfer amount exceeds allowance` |
| `renewBatch([("vitalik",31536000,0x0),("snapshot",31536000,0x0)], USDC)` `eth_call` from a wallet | reverts `Error(string)` with `ERC20: transfer amount exceeds allowance` |
| `renewBatch([("vitalik",31536000,0x0)], 0x1111…1111)` `eth_call` from a wallet | reverts `0x02e2ae9e` + the address — `PaymentTokenNotSupported(address)` |

Both functions pull the payment token named by their trailing `address` argument, which closes open questions 1–3.

### 11.5 Prices and unregistered labels

| Call | Result |
| --- | --- |
| `getRenewPrice("vitalik", 31536000, USDC)` | `8000021` base units |
| `getRenewPrice("vitalik", 63072000, USDC)` | `14000037` base units |
| `getRenewPrice("vitalik", 157680000, USDC)` | `27500072` base units |
| `getRenewPrice("ens", 31536000, USDC)` | `640000005` base units |
| `getRenewPrice("zzzz-nope", 31536000, USDC)` | reverts with custom error `0x1caefaa0`, payload carrying the label |

An unregistered label is not priced; it reverts. The app surfaces that revert as a failure rather than as a free renewal.

### 11.6 Ownership on this chain really does differ per meaning

| Name | `Registry.owner(node)` | `BaseRegistrar.ownerOf(uint256(labelhash))` | `NameWrapper.ownerOf(uint256(node))` |
| --- | --- | --- | --- |
| `vitalik.eth` | `0xd8da6bf26964af9d7eed9e03e53415d37aa96045` | `0x220866b1a2219f40e72f5c628b65d54268ca3a9d` | `0x0000…0000` |
| `snapshot.eth` | `0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401` | `0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401` | `0x01e8cec73b020ab9f822fd0dee3aa4da2fe39e38` |

For `vitalik.eth` the registry owner and the registrar holder are different accounts, so a single "owner" field would show the wrong one to whoever is looking at the registrar's answer.
`src/ens/reads.ts` therefore reads the registry's answer and, only when that answer is the wrapper, the wrapper's `ownerOf`, and publishes neither: `NodeOwnership` carries the one `owner` the UI names and `isWrapped` alone.
The registrar holder is not read at all: no panel or action asks who holds the registrar ERC-721, and `ownerOf` is the call that reverts once a name has expired (section 4.1), so reading it would add a failure mode nothing needs.

### 11.7 The `check-live` output for `vitalik.eth`

Re-run on 2026-11-30 against `https://ethereum-rpc.publicnode.com`, and quoted here as the script prints it today: the ENSv2 migration status first for a `.eth` name, then the status read, then the records, each record's value alone after its key with `(unset)` for a record the chain holds nothing in, and a coin address in its checksummed form.

```
endpoint https://ethereum-rpc.publicnode.com
chain id 1

ENSv2 migration status for vitalik.eth
  reserved

.eth status for vitalik.eth
  node 0xee6c4522aab0003e8d14cd40a6af439055fd2577951148c14b6cea9a53475835
  label vitalik  token id 79233663829379634837589865448569342784712482819484549289560981379859480642508
  block 26530130 at 1796066207 (2026-11-30T19:16:47.000Z)
  expiry 2467984413 (2048-03-16T15:13:33.000Z)
  state active
  grace period 7776001 s, remaining 0 s
  isRenewable true
  effective owner 0xd8da6bf26964af9d7eed9e03e53415d37aa96045  wrapped false
  quote 8000021 USDC base units for 31536000 s, read at block 26530130

records for vitalik.eth
  node resolver 0x231b0ee14048e9dccd1d247744d114a4eb5e8e63  read at block 26530130
  address:60 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045
  address:0 (unset)
  address:2 (unset)
  address:3 (unset)
  address:501 (unset)
  text:description mi pinxe lo crino tcati
  text:url https://vitalik.ca
  text:email (unset)
  text:com.twitter VitalikButerin
  text:com.github vbuterin
  text:avatar https://euc.li/vitalik.eth
  contenthash ipfs://bafybeid7vpteornwp32ky3aymse3x3hilovjdsmr5qv3j27udofnvl6n2i

snapshot complete
```

The sample this section first carried, read on 2026-11-16 at block `26428262`, printed four lines that are gone and two that have changed shape.
The `registrar holder` line and the top-level `resolver` line had outlived the fields they read and printed a placeholder where a chain answer belonged; the script now reads through the app's own client and read layer, so a field that stops existing fails `bun run typecheck` instead of printing one.
The `registry owner` and `wrapper holder` lines went the same way once `NodeOwnership` published one `owner` and `isWrapped`, which is why the sample above carries the ownership on one `effective owner` line and on nothing else.
The record keys were written `addr:60` and `addr:0 (unset)` then, and a content hash was printed as `0x… → ipfs://…`: `recordFieldKey` writes `address:60` today, and `recordLine` prints the readable CID alone.
The same snapshot was re-run on 2026-11-17 at block `26432304`, after the app's chain access moved to the wallet's own provider, and reported the same node, the same resolver `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63`, the same twelve record values and the same quote of `8000021` base units (8.000021 USDC) as the 2026-11-16 sample, so the client shape the app uses answers identically.

The content hash recorded on 2026-11-16 was in the canonical ENSIP-7 form, which opens `0xe3 0x01 0x01 0x70`.
`0xe3` is the ipfs namespace written as a varint, and its continuation bit is set, so the `0x01` after it ends the namespace; the `0x01 0x70` that follows is the CID's own version and codec.
The namespace is therefore two bytes and not one, and a value written with a one-byte namespace is a byte string this app does not read (`src/ens/contenthash.ts`).
The other two namespaces this app writes are pinned to the values the official `ensdomains/content-hash` suite publishes, which `test/unit/contenthash-official-vectors.test.ts` transcribes: an ipns key is stored as a CIDv1 with the libp2p-key codec `0x72` (`e5 01 01 72 …`), and a DNSLink value as a CIDv1 with the dag-pb codec `0x70` whose identity multihash holds the domain name's own text (`e5 01 01 70 00 0f` for `app.uniswap.org`).
The suite publishes both spellings of a key — the bare base58 peer ID and the `k…` CID — against one byte string each, which is why `Qm…` typed for ipns takes the key codec `0x72` and not the dag-pb codec the same text carries under ipfs.
It also refuses a bare multihash whose digest is not a public key, and this app refuses it in its own words rather than storing it under the key codec, because the name that digest spells is entered as `ipns://<name>`.
The URL, licence, pinned revision and retrieval date of each of those suites is in section 18 below.

### 11.8 The write-permission dry run

| Wallet | Name | Dry-run result |
| --- | --- | --- |
| `0xd8da6bf26964af9d7eed9e03e53415d37aa96045` | `vitalik.eth` | `writable` through `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63` |
| `0x01e8cec73b020ab9f822fd0dee3aa4da2fe39e38` | `snapshot.eth` | `writable` through `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63` |
| `0xd8da6bf26964af9d7eed9e03e53415d37aa96045` | `snapshot.eth` | `no-permission` with the same resolver |

The last row is the point of the dry run: `0xd8da…` is not an owner or manager of `snapshot.eth`, and the resolver's answer says so without the app reimplementing `isAuthorised`.
A JSON-RPC revert arrives as `code: 3` with no `data` field, which is why `src/chain/chain-client.ts` reports a code-3 or "revert"-shaped provider error as a revert with empty data rather than as a transport failure. That stays true behind a wallet provider: the app cannot make a provider include return data, and the record editor's permission dry run reads a revert as "no permission".

### 11.9 The `BaseRegistrar` address

The `BaseRegistrar` is `0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85`, verified at block `26428262` (2026-11-16), the block this section cites: `Registry.owner(namehash("eth"))` answers with the registrar and `nameExpires(labelhash("ens"))` answers on it, as section 4.1 records.
Sections 4 and 4.5 as first written held `0x57f1887a8bf19fc0df6fd9b2acc9af147ea85`, which is 37 hex characters and so cannot be an address; the missing `1b4` was a transcription slip on the same read.
The corrected literal is the one `src/ens/addresses.ts` carries as `BASE_REGISTRAR` and the one the ABI comment in `src/ens/abis.ts` names, so no row of this document points at an address that does not exist.

## 12. The renewal contract's verified source (2026-11-16, step 7)

`ETHRenewerV1` at `0x56c447F308F463A01121C41E72b0E7e7557fCb68` is verified on Sourcify, so the amount it pulls and the expiry it writes are readable from its source instead of inferred from reverts.
`https://sourcify.dev/server/v2/contract/1/0x56c447F308F463A01121C41E72b0E7e7557fCb68?fields=sources` returned `project/src/registrar/ETHRenewerV1.sol` and its base `project/src/registrar/AbstractETHRegistrar.sol` on 2026-11-16.

| Fact | Source | Verified on |
| --- | --- | --- |
| `renew` pulls its own price in one transfer | `SafeERC20.safeTransferFrom(paymentToken, msg.sender, BENEFICIARY, _renew(rd, paymentToken))`, and `_renew` returns `rentPriceOracle.getRenewPrice(label, state.expiry, duration, paymentToken)` | 2026-11-16 |
| `renewBatch` pulls the sum of the per-name prices, in one transfer | it accumulates `total += _renew(rds[i], paymentToken)` over every request, then calls `safeTransferFrom` once with `total` | 2026-11-16 |
| The payer is `msg.sender` | the transfer's `from` is `msg.sender`, never an argument, so the connected account pays | 2026-11-16 |
| A renewal extends the current expiry | `_renew` sets `newExpiry = state.expiry + rd.duration`, so a renewal inside the grace period ends at expiry plus duration, not at the current time plus duration | 2026-11-16 |
| Both functions are nonpayable | neither is `payable`, so the app sends `value = 0` | 2026-11-16 |
| The referrer is only an event field | `rd.referrer` reaches `NameRenewed` and nothing else, so `bytes32(0)` changes no amount | 2026-11-16 |
| A renewal is refused by two custom errors | `_requireRenewable` reverts `NameNotRenewable(string)` and `DurationTooShort(uint64,uint64)`; `MIN_RENEW_DURATION` is 1 second | 2026-11-16 |
| The single `renew` also syncs the NameWrapper | it calls `syncWrapper([label])`, which adds the `NameWrapper` as a registrar controller, calls `WRAPPED_CONTROLLER.renew(label, 0)` and removes the controller again | 2026-11-16 |

Consequences for the app: one name per renewal means the app sends the single `renew`, which pulls its own price, so the approval is exactly that one name's quoted price and nothing above it (section 2.2); and the expiry the plan adds to is the name's current expiry, so a renewal sent during the grace period ends at expiry plus duration.
`PaymentTokenNotSupported(address)` is the one custom error `ens/abis.ts` declares, and the record of it in section 2 is what makes it decodable at runtime: a revert from `ETHRenewerV1` decodes into its message because the executor hands `toAppError` that step's target.
`NameNotRenewable(string)` and `DurationTooShort(uint64,uint64)` are not declared there, so a dry run that reverts with one of them decodes to no reason and is reported as such.
Neither is a state the app plans for: the shortest period the form accepts is a year, and a name outside its grace window is refused from the expiry read before a plan is built.

### 12.1 The grace window the contract answers with (2026-11-18)

`getRemainingGracePeriod` is the one `.eth` figure the app compares against its own arithmetic to the second, because `src/ens/reads.ts` refuses a name whose expiry arithmetic and whose contract answer disagree (section 2). The body, from the same verified source as section 12:

```solidity
function getRemainingGracePeriod(string calldata label) external view returns (uint64) {
    IPermissionedRegistry.State memory state = ETH_REGISTRY.getState(LibLabel.id(label));
    uint64 bonusPeriod = GRACE_PERIOD - _GRACE_PERIOD_V2;
    if (state.latestOwner == address(0) && state.expiry > bonusPeriod) {
        uint64 expiryV1 = state.expiry - bonusPeriod;
        uint64 t = uint64(block.timestamp);
        if (t >= expiryV1 && t < expiryV1 + GRACE_PERIOD) {
            return GRACE_PERIOD - (t - expiryV1);
        }
    }
    return 0;
}
```

Inside the window the answer is `expiryV1 + GRACE_PERIOD - block.timestamp`, with no cap, rounding, or cast beyond the `uint64` the fields already are, and `0` outside it. `expiryV1` is the ENSv2 registry expiry minus the contract's `bonusPeriod`, so placing the boundary takes three figures:

| Figure | Value | How it was read |
| --- | --- | --- |
| `GRACE_PERIOD()` | `7776001` s | `eth_call` on `0x56c4…Cb68`; the constructor sets `GRACE_PERIOD = bonusPeriod + gracePeriod` (section 12) |
| the ENSv2 grace period, `_GRACE_PERIOD_V2` | `2419200` s = 28 days | it is an immutable with no getter: the runtime code at block 26439930 contains `0x76a701` four times and `0x24ea00` twice, and no `5356800` or `5356801` at all, so the two immutables are the 90-day total and the ENSv2 grace period |
| the bonus the premigration added to the ENSv2 expiry | `5356800` s | for every reserved name read, `ETH_REGISTRY.getState(labelhash).expiry − BaseRegistrar.nameExpires(labelhash)`, e.g. `1796107380 − 1790750580` for `tstocks` |

`bonusPeriod` is `7776001 − 2419200 = 5356801`, one second longer than the bonus the premigration added, so `expiryV1 = nameExpires − 1` and the contract's answer is `nameExpires + 7776001 − block.timestamp − 1`: exactly one second below the app's arithmetic, at every block, for every name in the window.

Live reads at block `26439930` (timestamp `1794980687` = 2026-11-18T05:44:47Z) on `https://ethereum-rpc.publicnode.com`, every call pinned to that block:

| Name | `nameExpires` | `getRemainingGracePeriod` | `nameExpires + 7776001 − now` | `isRenewable` |
| --- | --- | --- | --- | --- |
| `tstocks.eth` | `1790750580` | `3545893` | `3545894` | `true` |
| `kilt.eth` | `1791814361` | `4609674` | `4609675` | `true` |
| `grab.eth` | `1791735838` | `4531151` | `4531152` | `true` |
| `vitalik.eth`, active | `2464042424` | `0` | `676837738` | `true` |

`ETH_REGISTRY.getState(labelhash).latestOwner` was `0x0000…0000` for all four, which is the first condition the getter needs to answer at all.

A read-only `eth_call` of `renew(("tstocks",31536000,0x0), USDC)` from `0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045` at the same block reverted with `Error(string)` `ERC20: transfer amount exceeds allowance` — the same revert section 11.4 records for an active name — so the contract does renew inside the grace window, and an app that compared the two figures to the second would refuse a name the chain accepts.

The rule `src/ens/reads.ts` applies: a name in its grace window is refused when the two figures differ by more than one second, and inside that second it is shown and renewed, with the contract's own answer rendered as the remaining grace while the expiry arithmetic decides the window. The second allowed is that premigration offset, not a tolerance for arbitrary skew; a wider gap still reports both figures and shows nothing. In the last second of the app's window — `e + 7776000 ≤ now < e + 7776001` — the contract reports no grace left, so its `isRenewable` is what decides there, and a `RESERVED` name, which `_isRenewable` calls renewable whatever its expiry, still renews. The same read layer holds the renewability answer itself to that arithmetic, and section 2.3 records the two states where `isRenewable` answers `false` together with the rule the app applies when the two answers disagree.

Not verified here: that every premigrated reservation carries exactly that 5356800-second bonus (seven names were read: `vitalik`, `ens`, `snapshot`, `demo`, `tstocks`, `kilt`, `grab`); that a name whose `latestOwner` is not zero — which the getter's first condition excludes — could be in this app's grace window at all; and that a grace-period renewal sent by this app lands as a mined transaction. The falsifier for the invariant is a name in its grace window whose two figures differ by more than a second.

## 13. GNS record surface (2026-11-26)

`NameNFT` at `0x9D51D507BC7264d4fE8Ad1cf7Fe191933A0a81d6` is its own record store: it has no registry and no `resolver(node)`, and a record is keyed by `(tokenId, recordVersion)`.
The app reads and writes it through `src/ens/record-store.ts`; this section records the surface that module depends on.

Two kinds of evidence are kept apart below.
The contract's **verified source** and **generated ABI** are external documentation, not chain reads:

- `https://sourcify.dev/server/v2/contract/1/0x9D51D507BC7264d4fE8Ad1cf7Fe191933A0a81d6?fields=sources` returned `src/NameNFT.sol` on 2026-11-26, with `creationMatch` and `runtimeMatch` both `exact_match` and `verifiedAt` `2026-06-26T23:47:53Z`.
- `https://sourcify.dev/server/v2/contract/1/0x9D51D507BC7264d4fE8Ad1cf7Fe191933A0a81d6?fields=abi` returned the generated ABI on the same date, listing every function signature below and no `resolver`, `registry` or `multicall` function, so the store is the contract itself and one record is one call.

The **How the selector was checked** column is separate from the source: a selector is `keccak256(signature)[0:4]`, and a row says measured only where a call in section 16 reached the deployed contract through that selector.

| Function | Signature | Selector | Read or write | How the selector was checked | Verified on |
| --- | --- | --- | --- | --- | --- |
| `setAddr` | `setAddr(uint256,address)` | `0xeba36dbd` | write, ETH address | `test/unit/abi.test.ts` pins the selector and the calldata; not sent live | 2026-11-16 (selector), 2026-11-26 (source) |
| `setAddrForCoin` | `setAddrForCoin(uint256,uint256,bytes)` | `0xa435a046` | write, every other coin | derived from the signature only; not exercised live (open question 7) | 2026-11-26 |
| `setText` | `setText(uint256,string,string)` | `0x3fb24782` | write, text | unit test pins the selector and the calldata; not sent live | 2026-11-16 (selector), 2026-11-26 (source) |
| `setContenthash` | `setContenthash(uint256,bytes)` | `0x88f97a67` | write, content hash | unit test pins the selector and the calldata; not sent live | 2026-11-16 (selector), 2026-11-26 (source) |
| `addr` | `addr(uint256,uint256)` | `0x724474cd` | read, coin address, ETH at coin type 60 | measured live: `ens.gwei` read `address:60` (section 16) | 2026-11-26 |
| `text` | `text(uint256,string)` | `0x308e3386` | read, text | measured live: `ens.gwei` read all six curated keys as empty (section 16) | 2026-11-26 |
| `contenthash` | `contenthash(uint256)` | `0xcb323d76` | read, content hash | measured live: `ens.gwei` read it as empty (section 16) | 2026-11-26 |
| `resolve` | `resolve(uint256)` | `0x4f896d4f` | read, ETH address with an owner fallback | derived from the signature only; the app does not call it (section 13.2), and no call in section 16 reaches it | 2026-11-26 |

The source adds three rules the selectors do not show:

- **Every setter is nonpayable and token-owner-only.** `setAddr`, `setAddrForCoin`, `setText` and `setContenthash` each check `ownerOf(tokenId) != msg.sender` and revert `Unauthorized()`; an ERC-721 approval or an operator grant is not a permission to write, and there is no operator path.
- **Every setter refuses an inactive name, grace included.** Each begins with `if (!_isActive(tokenId)) revert Expired();`, and `_isActive` is `block.timestamp <= record.expiresAt` for a top-level name, so a name inside its 90-day grace period can be renewed but its records cannot be written.
- **There is no `multicall`.** The contract carries no batching function, so one record is one transaction; the app's `planRecordsWrite` emits one step per change (`src/tx/build.ts`).

The source also confirms the fee rule and the token id section 6 records: `getFee(length)` is `0.5 / 0.1 / 0.05 / 0.01 / 0.0005 ETH` for 1–5 bytes, and `_register` derives the token as `uint256(keccak256(abi.encodePacked(GWEI_NODE, keccak256(normalized))))`, which is `uint256(namehash(fullName))`.

### 13.1 The correction to section 6

Section 6 said the app's ABI "carries only the part the app uses — `ownerOf`, `expiresAt`, `getFee`, and `renew` — and none of the `.gwei` record setters, because editing `.gwei` records is a documented non-goal.
No `.gwei` record write is encoded anywhere in this repository."

That was true when it was written and is false now.
Since 2026-11-26 `src/ens/abis.ts` carries `GWEI_RECORD_READ_ABI`, `GWEI_ADDR_COIN_READ_ABI`, `GWEI_RECORD_WRITE_ABI` and `GWEI_ADDR_COIN_WRITE_ABI`; `src/ens/record-store.ts` encodes `setAddr`, `setAddrForCoin`, `setText` and `setContenthash` against `NameNFT`; `src/app/actions.ts` routes a `.gwei` name to that store; and `test/browser/records-gwei.spec.ts` exercises the `not-owner` and grace refusals.
Editing `.gwei` records is a shipped capability, not a non-goal.

### 13.2 The ETH address read falls back to the resolved address and then the owner

`addr(uint256,60)` is not a plain record lookup.
The verified source is:

```solidity
function addr(uint256 tokenId, uint256 coinType) public view returns (bytes memory) {
    if (!_isActive(tokenId)) return "";
    uint256 v = recordVersion[tokenId];
    if (coinType == COIN_TYPE_ETH) {
        bytes memory a = _coinAddr[tokenId][v][COIN_TYPE_ETH];
        if (a.length > 0) return a;
        address resolved = resolve(tokenId);
        if (resolved != address(0)) return abi.encodePacked(resolved);
    }
    return _coinAddr[tokenId][v][coinType];
}
```

and `resolve(tokenId)` returns `_resolvedAddress[tokenId][recordVersion[tokenId]]`, or `ownerOf(tokenId)` when that mapping is empty.
An empty ETH record slot therefore answers, in this order, the name's resolved address and then the token's owner, and neither answer is a stored record: the first is what another client resolved the name to, the second is the holder.
The app reads `addr(uint256,60)` rather than `resolve`, but the getter it reads carries both fallbacks, so an ETH answer cannot be told from a stored record whenever it equals either figure, which is broader than owner-equality.
The live read of `ens.gwei` on 2026-11-26 returned `0xAEdC56434676028849627F0b20A32dE1A631c840`, the owner (section 16), which is consistent with either case.
The display decision is open question 8: the app blanks an answer equal to `ownerOf(tokenId)` and shows any other answer, so an answer equal to a resolved address that is not the owner is displayed as though the name had stored it.
No untouched row is written from that displayed value: `diffRecords` yields the rows the user changed alone, so a name holding no ETH record is never given one by being displayed.

### 13.3 `getFee` is `pure`, so the fee cannot move

`getFee` is declared `pure` in the verified source, and its body selects a constant from the label's byte length alone: no storage read, no oracle call, no argument beyond the length. The contract has **no owner, no administrator and no fee setter** — the generated ABI of the same date lists no function that writes a fee, and no `owner()` or `transferOwnership` — so no account can change what `getFee` answers for a given length.

Two consequences, both applied in the app:

- A `.gwei` fee is a fact about the label's length rather than a price that can move, so the panel's `getFee` answer is the fee the contract charges when the batch lands. `src/tx/build.ts` sends that figure and `src/app/actions.ts` compares nothing.
- Any earlier statement in this repository that the contract "stores its fee tiers and can rewrite them" was wrong, and is superseded here. What the contract stores is the record and expiry state of each name; the fee is computed, not stored.

Provenance: the generated ABI named at the top of section 13, read on 2026-11-26, declares `getFee(uint256)` as `pure` and lists no `owner`, `setFee`, `setFees` or ownership-transfer function at all, and the verified source of the same date computes the fee from the length alone. This is documentary evidence rather than a chain measurement; the live confirmations of the fee figures themselves are in section 6.1.

## 14. GNS reverse (2026-11-26)

The `.gwei` reverse surface is on the same `NameNFT` contract.
The verified source and generated ABI above are the external documentation; the selectors below are derived from the signatures, and the two reads marked measured were called in section 16.

| Function | Signature | Selector | Call kind | How the selector was checked | Verified on |
| --- | --- | --- | --- | --- | --- |
| `setPrimaryName` | `setPrimaryName(uint256)` | `0xa4f69657` | write, set or clear | `test/unit/abi.test.ts` pins it; not sent live | 2026-11-16 (selector), 2026-11-26 (source) |
| `reverseResolve` | `reverseResolve(address)` | `0x9af8b7aa` | read, the name an address set | measured live: empty for both addresses read (section 16) | 2026-11-26 |
| `getFullName` | `getFullName(uint256)` | `0x465411c1` | read, the name a token id holds | measured live: `"ens.gwei"` (section 16) | 2026-11-26 |

The source's rules:

- `setPrimaryName(tokenId)` stores `primaryName[msg.sender] = tokenId`. A token id of `0` clears it. Any other token id has to be active, and `msg.sender` has to be the token's owner or the address `resolve(tokenId)` answers; otherwise the call reverts `Expired()` or `Unauthorized()`. There is no approval path.
- `reverseResolve(addr)` returns `""` when `primaryName[addr]` is `0`, when that token is not active, or when `resolve(tokenId) != addr`. Otherwise it returns `getFullName(tokenId)`.
- `getFullName(tokenId)` builds the label chain and appends `.gwei`, and returns `""` for a token that does not exist or whose parent epoch is stale.

The app never shows the reverse answer on its own: `readGweiPrimaryName` requires `getFullName(tokenId)` to answer the same name and `ownerOf(tokenId)` to answer the wallet before it reports `{ status: 'set', name, system: 'gwei' }` (`src/ens/reads.ts`).
The contract's `reverseResolve` already enforces the `resolve` check, and the app repeats the two reads it can see for itself.

Measured on 2026-11-26 (section 16): `reverseResolve(0xd8da6bf26964af9d7eed9e03e53415d37aa96045)` and `reverseResolve(0xaedc56434676028849627f0b20a32de1a631c840)` both returned `""`, and `readGweiPrimaryName` answered `unset (not-set)` for both.
`0xaedc…` is the owner of `ens.gwei`, so an owner who has not called `setPrimaryName` is one of the empty cases.
The non-empty path is open question 9.

## 15. ENSv1 reverse (2026-11-26)

The ENSv1 reverse registrar is `ReverseRegistrar` at `0xa58E81fe9b61B5c3fE2AFD33CF304c454AbFc7Cb`.
The ENS documentation at `https://docs.ens.domains/contract-api-reference/reverseregistrar` records the address, the `addr.reverse` namespace and the `setName`/`defaultResolver` interface; the contract's verified source at `https://sourcify.dev/server/v2/contract/1/0xa58E81fe9b61B5c3fE2AFD33CF304c454AbFc7Cb?fields=sources` returned `contracts/reverseRegistrar/ReverseRegistrar.sol` on 2026-11-26, with `creationMatch` and `runtimeMatch` both `exact_match`, and records the behaviour below.

| Item | Value | How it was obtained | Verified on |
| --- | --- | --- | --- |
| Registrar address | `0xa58E81fe9b61B5c3fE2AFD33CF304c454AbFc7Cb` | ENS docs and verified source | 2026-11-26 |
| `setName` | `setName(string)` `0xc47f0027`, returns `bytes32` | selector derived from the signature and exercised by a successful dry run (section 16); ENS docs | 2026-11-26 |
| `defaultResolver` | `defaultResolver()` `0x828eab0e`, returns `address` | selector derived from the signature and exercised by a live read (section 16); ENS docs | 2026-11-26 |
| `name(bytes32)` at the reverse resolver | `0x691f3431` | section 4.4; live read at `Registry.resolver(reverseNode)` (section 16) | 2026-11-26 |
| Reverse TLD node (`namehash('addr.reverse')`) | `0x91d1777781884d03a6757a803996e38de2a42967fb37eeaca72729271025a9e2` | the verified source's `ADDR_REVERSE_NODE` constant; `namehash('addr.reverse')` | 2026-11-26 |
| Reverse node for an address | `namehash('<lowercase hex address without 0x>.addr.reverse')` | `reverseNodeFor` in `src/ens/names.ts`; both measured nodes (section 16) | 2026-11-26 |

The verified source's `setName` path, quoted from `contracts/reverseRegistrar/ReverseRegistrar.sol`:

```solidity
function setName(string memory name) public override returns (bytes32) {
    return setNameForAddr(msg.sender, msg.sender, address(defaultResolver), name);
}

function setNameForAddr(address addr, address owner, address resolver, string memory name) public override returns (bytes32) {
    bytes32 node = claimForAddr(addr, owner, resolver);
    NameResolver(resolver).setName(node, name);
    return node;
}
```

and `claimForAddr` calls `ens.setSubnodeRecord(ADDR_REVERSE_NODE, labelHash, owner, resolver, 0)`.
Three consequences the app depends on:

- `setName` authorises on `msg.sender` alone: `setName` calls `setNameForAddr(msg.sender, …)`, and the `authorised(addr)` modifier accepts `addr == msg.sender`, so there is no signature, no approval and no separate `setResolver` transaction.
- `setName` points the reverse node's resolver at `defaultResolver()` as part of the same call, then calls `setName(bytes32,string)` on that resolver.
- The registrar's `defaultResolver()` is a mutable contract variable, not the resolver a given reverse node necessarily uses: a node keeps whatever resolver it was last pointed at. The app therefore reads `name(bytes32)` at `Registry.resolver(reverseNode)` and never at `defaultResolver()`.

Measured on 2026-11-26 (section 16), on `https://ethereum-rpc.publicnode.com` at block `26498745`:

| Address | reverse node | `Registry.resolver(reverseNode)` | `name(bytes32)` | `defaultResolver()` | `setName` dry run | `readEthPrimaryName` |
| --- | --- | --- | --- | --- | --- | --- |
| `0xd8da6bf26964af9d7eed9e03e53415d37aa96045` | `0x7aef81fbd30c83431369026d62ee533af8b69f246b63d75b40fe223346e6fa9a` | `0x5fbb459c49bb06083c33109fa4f14810ec2cf358` | `"vitalik.eth"` | `0xf29100983e058b709f3d539b0c765937b804ac15` | `setName("vitalik.eth")` succeeded, returned `0x7aef…` | `set "vitalik.eth" (eth)` |
| `0xaedc56434676028849627f0b20a32de1a631c840` | `0x03eaaa2953399f45eca432959dfe433c533d3f08395c7bccbacf18bd3fd66b84` | `0x231b0ee14048e9dccd1d247744d114a4eb5e8e63` | `"r000t.eth"` | `0xf29100983e058b709f3d539b0c765937b804ac15` | `setName("r000t.eth")` succeeded, returned `0x03ea…` | `set "r000t.eth" (eth)` |

Two facts follow from the table.
The registrar's `defaultResolver()` is `0xf29100983e058b709f3d539b0c765937b804ac15`, the `PublicResolver` section 4.4 records; and neither reverse node's resolver equals it, so a primary-name read that asked the registrar instead of the registry would miss both of these names.
The `setName` dry runs were `eth_call`s from the named address with no value; no transaction was sent.

The two reverse records are independent of each other and of a name's own records: an ENSv1 primary name is the string `name(bytes32)` answers at the resolver `Registry.resolver(reverseNode)` reports, and a `.gwei` primary name is what `NameNFT.reverseResolve(address)` answers for the token it resolves to, so one account can hold a name in either system, in both, or in neither.
Both addresses in the table hold an ENSv1 name and no `.gwei` one, which is the pair the app has to display apart rather than merge.

## 16. Reverse and `.gwei` record reads measured live (2026-11-26)

`scripts/check-live.mts` prints `defaultResolver()`, a `setName(string)` dry run from `--from`, the ENSv1 reverse read, the `.gwei` reverse read and the `.gwei` record read through `record-store`.
It sends no transaction: every line below is an `eth_call` at the round's own block.

The commands were run on 2026-11-26 against `https://ethereum-rpc.publicnode.com`:

```sh
bun scripts/check-live.mts vitalik.eth --from 0xd8da6bf26964af9d7eed9e03e53415d37aa96045 --rpc https://ethereum-rpc.publicnode.com
bun scripts/check-live.mts ens.gwei --from 0xaedc56434676028849627f0b20a32de1a631c840 --rpc https://ethereum-rpc.publicnode.com
bun scripts/check-live.mts ens.gwei --from 0xd8da6bf26964af9d7eed9e03e53415d37aa96045 --rpc https://ethereum-rpc.publicnode.com
```

The first run, at block `26498745` (timestamp `1795688543` = 2026-11-26T10:22:23Z), in the form the script prints: each record's value alone after its key, `(unset)` for a record the chain holds nothing in, and the ownership on the one `effective owner` line rather than the separate `registry owner` and `wrapper holder` lines that run printed. The `ENSv2 migration status` section the script now prints first for a `.eth` name was added on 2026-11-27, after this run, so this transcript does not carry it: section 11.7 quotes one that does, and the last bullet below records the same gap.

```
endpoint https://ethereum-rpc.publicnode.com
chain id 1

.eth status for vitalik.eth
  node 0xee6c4522aab0003e8d14cd40a6af439055fd2577951148c14b6cea9a53475835
  label vitalik  token id 79233663829379634837589865448569342784712482819484549289560981379859480642508
  block 26498745 at 1795688543 (2026-11-26T10:22:23.000Z)
  expiry 2467984413 (2048-03-16T15:13:33.000Z)
  state active
  grace period 7776001 s, remaining 0 s
  isRenewable true
  effective owner 0xd8da6bf26964af9d7eed9e03e53415d37aa96045  wrapped false
  quote 8000021 USDC base units for 31536000 s, read at block 26498745

records for vitalik.eth
  node resolver 0x231b0ee14048e9dccd1d247744d114a4eb5e8e63  read at block 26498745
  address:60 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045
  address:0 (unset)
  address:2 (unset)
  address:3 (unset)
  address:501 (unset)
  text:description mi pinxe lo crino tcati
  text:url https://vitalik.ca
  text:email (unset)
  text:com.twitter VitalikButerin
  text:com.github vbuterin
  text:avatar https://euc.li/vitalik.eth
  contenthash ipfs://bafybeig7u6nlhkewup3l653jfzo54snjq5keezeydeiep6t6cxhpl2rc3m

wallet 0xd8da6bf26964af9d7eed9e03e53415d37aa96045
  USDC balance 41192124 base units, renewal allowance 0 base units
  record write permission writable through 0x231b0ee14048e9dccd1d247744d114a4eb5e8e63

ENSv1 reverse for 0xd8da6bf26964af9d7eed9e03e53415d37aa96045
  reverse node 0x7aef81fbd30c83431369026d62ee533af8b69f246b63d75b40fe223346e6fa9a
  reverse resolver 0x5fbb459c49bb06083c33109fa4f14810ec2cf358
  name(bytes32) "vitalik.eth"
  defaultResolver() 0xf29100983e058b709f3d539b0c765937b804ac15
  setName("vitalik.eth") dry run succeeded, reverse node 0x7aef81fbd30c83431369026d62ee533af8b69f246b63d75b40fe223346e6fa9a
  primary name "vitalik.eth" (eth)

.gwei reverse for 0xd8da6bf26964af9d7eed9e03e53415d37aa96045
  reverseResolve(address) (empty)
  getFullName (no .gwei reverse name to look up)
  primary name unset (not-set)

snapshot complete
```

The second run, at block `26498745` (the same block), in the same form:

```
endpoint https://ethereum-rpc.publicnode.com
chain id 1

.gwei status for ens.gwei
  node 0x3d79608187e540a4d69cc8e2fe0f28e6c68bcc26870d3984f53abe30188a5dba
  label ens  token id 27805538318211314541112138170806488157582171731703938515397938604847984696762  label byte length 3
  block 26498745 at 1795688543 (2026-11-26T10:22:23.000Z)
  expiry 1814049935 (2027-06-26T22:45:35.000Z)
  state active
  grace period 7776000 s, remaining 0 s
  fee 50000000000000000 wei
  owner 0xaedc56434676028849627f0b20a32de1a631c840

records for ens.gwei
  record store 0x9d51d507bc7264d4fe8ad1cf7fe191933a0a81d6  read at block 26498745
  address:60 0xAEdC56434676028849627F0b20A32dE1A631c840
  address:0 (unset)
  address:2 (unset)
  address:3 (unset)
  address:501 (unset)
  text:description (unset)
  text:url (unset)
  text:email (unset)
  text:com.twitter (unset)
  text:com.github (unset)
  text:avatar (unset)
  contenthash (unset)

.gwei name ens.gwei
  getFullName(27805538318211314541112138170806488157582171731703938515397938604847984696762) "ens.gwei"

wallet 0xaedc56434676028849627f0b20a32de1a631c840
  USDC balance 14388390 base units, renewal allowance 0 base units
  record write permission writable through 0x9d51d507bc7264d4fe8ad1cf7fe191933a0a81d6

ENSv1 reverse for 0xaedc56434676028849627f0b20a32de1a631c840
  reverse node 0x03eaaa2953399f45eca432959dfe433c533d3f08395c7bccbacf18bd3fd66b84
  reverse resolver 0x231b0ee14048e9dccd1d247744d114a4eb5e8e63
  name(bytes32) "r000t.eth"
  defaultResolver() 0xf29100983e058b709f3d539b0c765937b804ac15
  setName("r000t.eth") dry run succeeded, reverse node 0x03eaaa2953399f45eca432959dfe433c533d3f08395c7bccbacf18bd3fd66b84
  primary name "r000t.eth" (eth)

.gwei reverse for 0xaedc56434676028849627f0b20a32de1a631c840
  reverseResolve(address) (empty)
  getFullName (no .gwei reverse name to look up)
  primary name unset (not-set)

snapshot complete
```

The third run, at block `26498746` (timestamp `1795688555` = 2026-11-26T10:22:35Z), read the same `ens.gwei` status and records as the second, and differed in the wallet section; the negative case it adds is one line:

```
wallet 0xd8da6bf26964af9d7eed9e03e53415d37aa96045
  USDC balance 41192124 base units, renewal allowance 0 base units
  record write permission no-permission through 0x9d51d507bc7264d4fe8ad1cf7fe191933a0a81d6 (not-owner)
```

What the three runs establish:

| Fact | Value | How it was measured |
| --- | --- | --- |
| `defaultResolver()` | `0xf29100983e058b709f3d539b0c765937b804ac15` | live `eth_call` on the reverse registrar, each run |
| `setName(string)` dry run | succeeded from `0xd8da…` and `0xaedc…`, each returning that address's reverse node | live `eth_call` from the named address, no value |
| ENSv1 reverse read | `Registry.resolver(reverseNode)` → `name(bytes32)`, `"vitalik.eth"` and `"r000t.eth"` | live `eth_call`; the forward `addr(bytes32)` cross-check also passed |
| `.gwei` reverse read | `reverseResolve` empty for both addresses; `readGweiPrimaryName` `unset (not-set)` | live `eth_call` on `NameNFT` |
| `.gwei` `getFullName` | `"ens.gwei"` for its token id | live `eth_call` on `NameNFT` |
| `.gwei` record read | `address:60` `0xAEdC…`; the other curated records empty | live read through `record-store` |
| `.gwei` write permission | owner `writable`; stranger `no-permission (not-owner)` | live `expiresAt`/`ownerOf` read; not a dry run of a setter |
| `.eth` write permission | `writable through 0x231b…` | live dry run of the four `.eth` setters the curated fields use |

What the three runs do not establish:

- **No transaction was sent.** No `.gwei` record was written, no `setName` was mined, and no `setPrimaryName` was called. The record setters rest on the verified source and the unit/browser calldata assertions, not on a live write.
- **No `.gwei` record setter was dry-run.** The owner's `writable` answer is the token ownership and expiry, not a dry run; `setAddrForCoin`'s selector is derived and unexercised (open question 7).
- **No non-empty `.gwei` reverse answer was observed.** Both addresses returned `""`; open question 9 gives the cheapest check.
- **The `.gwei` ETH address read cannot separate an unset record from the owner.** The `ens.gwei` read returned the owner; section 13.2 records the getter's fallback, and open question 8 records that this run predates the rule which now shows an owner-equal answer as unset.
- **The ENSv2 migration state.** These three runs printed no ENSv2 status, because `scripts/check-live.mts` did not make that read yet: it was added on 2026-11-27, and section 17 measures the answer it gives.

## 17. ENSv2's `.eth` registry and the migration check (2026-11-27)

The ENSv2 `.eth` registry is a `PermissionedRegistry` at `0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2` on mainnet, the registry the ENSv2 root reports for the `eth` label.
This app reads it for one purpose: to say whether an `.eth` name already belongs to ENSv2, so a name the ENSv1 contracts no longer describe is refused instead of being priced from figures that are stale.

The evidence behind the contract, kept apart the way section 13 keeps it:

- `https://sourcify.dev/server/v2/contract/1/0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2?fields=abi` returned the generated ABI on 2026-11-27, with `creationMatch` and `runtimeMatch` both `exact_match`, `verifiedAt` `2026-10-02T15:46:35Z`, and `matchId` `54525614`.
- The ABI carries `getStatus(uint256 anyId)` returning `uint8` — the `IPermissionedRegistry.Status` enum — beside `getState(uint256 anyId)`, which returns a `(status, expiry, latestOwner, tokenId, resource)` struct. The app reads `getStatus`, because one word needs no struct decoder and no field of that struct is a fact it shows, and it carries no other function of this contract anywhere in this repository.
- The root's own report that this contract is the registry for `eth` is the one fact here this section did not re-read; the address in `src/ens/addresses.ts` rests on it.

| Fact | Value | How it was checked | Verified on |
| --- | --- | --- | --- |
| Registry address | `0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2` | verified source on Sourcify, `exact_match` | 2026-11-27 |
| Status read | `getStatus(uint256)` `0x5c622a0e` | measured live: every `eth_call` in the tables below reached the deployed contract through `0x5c622a0e`, and `test/unit/abi.test.ts` pins the selector beside its signature | 2026-11-27 |
| `0` | available | live read of a label nothing holds | 2026-11-27 |
| `1` | reserved, which is a premigrated name that is still an ENSv1 name | live read of seven premigrated names | 2026-11-27 |
| `2` | registered in ENSv2 | live read of three names the registry had registered | 2026-11-27 |

The id the read takes is `uint256(labelhash(label))`, the same figure `BaseRegistrar.nameExpires` keys a name by (section 4.1), so the check costs one `eth_call` for a second-level name and walks no subregistry.

Measured on 2026-11-27 at block `26506629` (timestamp `1795783547` = 2026-11-27T12:45:47Z) on `https://ethereum-rpc.publicnode.com`, one `eth_call` per name:

| Name | id | status |
| --- | --- | --- |
| `vitalik.eth` | `0xaf2caa1c2ca1d027f1ac823b529d0a67cd144264b2789fa2ea4d63a67c7103cc` | `1` |
| `ens.eth` | `0x5cee339e13375638553bdf5a6e36ba80fb9f6a4f0783680884d92b558aa471da` | `1` |
| `tstocks.eth` | `0x0003bba484f2983066d87a351c55ca77ac29f95da14dea6d18db203898e0132f` | `1` |
| `kilt.eth` | `0x0258ff248c1a9fa2d9a908b6883457cedc0f3e34735c6e961ce33abd54ae6280` | `1` |
| `snapshot.eth` | `0xde77e793564bc5ba0713b610c743ab0d819d9580fcae7c67b4c6f835fb9ee500` | `1` |
| `demo.eth` | `0x3a784687a2b2ff9a2c72e22b001d33d9f2e2155a7858ff663b0990d35f14745d` | `1` |
| `grab.eth` | `0x02dc005618db3228d501d53f245a3c69a957e1b0e9538dc65e06e4d8008a1b13` | `1` |
| `tabbycats.eth` | `0x53eee495b88719acd6d0b7f62ab026bc1191eac7146015a6773c5c652bde31a5` | `2` |
| `sntr.eth` | `0x0febb5038051d673e801b647251a4c7724c4264c2e6455302a34c1cae6a5d62a` | `2` |
| `brudz.eth` | `0x72026b464cb814839d75af66b04d0adc9d8ed7191cc050e07241fa9340b368e9` | `2` |
| `zzzqqqxyz.eth` | `0x43844210e68aaec3a8740a7a5d69943499c5966068d091c3145f2062d04e8a95` | `0` |

The three `2`s are names the registry had registered shortly before the read, found through the contract's own `LabelRegistered(uint256,bytes32,string,address,uint64,address)` events, whose topic is `0x2fe093918572373e9f1f0368f414dffd0043a74ae8c9fd7b0e390b26a0d20b6e`: `tabbycats` at block `26506520`, `sntr` at `26506583` and `brudz` at `26506624`.
Without them the branch the app refuses would have shipped untested, because no premigrated name answers `2`.

`scripts/check-live.mts` prints the same status for the name it is given. These runs were made on 2026-11-27 against `https://ethereum-rpc.publicnode.com`:

```sh
bun scripts/check-live.mts vitalik.eth --from 0xd8da6bf26964af9d7eed9e03e53415d37aa96045 --rpc https://ethereum-rpc.publicnode.com
bun scripts/check-live.mts tabbycats.eth --rpc https://ethereum-rpc.publicnode.com
bun scripts/check-live.mts zzzqqqxyz.eth --rpc https://ethereum-rpc.publicnode.com
```

The first two lines of the first run:

```
ENSv2 migration status for vitalik.eth
  reserved
```

The second:

```
ENSv2 migration status for tabbycats.eth
  registered
```

The third:

```
ENSv2 migration status for zzzqqqxyz.eth
  available
```

The blocks those runs read at, and the ENSv1 answer beside each ENSv2 one:

| Run | Block | ENSv1 reads |
| --- | --- | --- |
| `vitalik.eth` | `26506659` at `1795783907` = 2026-11-27T12:51:47Z | active, renewable, priced at `8000021` USDC base units |
| `tabbycats.eth` | `26506661` at `1795783931` = 2026-11-27T12:52:11Z | `nameExpires` `0`, state `not-registered`, `isRenewable` false, no registry owner, no resolver |
| `zzzqqqxyz.eth` | `26506711` at `1795784531` = 2026-11-27T13:02:11Z | `nameExpires` `0`, state `not-registered` |

The `tabbycats.eth` row is the case this check exists for: the ENSv2 registry says the name is registered, while every ENSv1 read of it answers nothing, so without the ENSv2 status the page would have reported a live ENSv2 name as not registered.

What `src/ens/reads.ts` does with the answer:

- `2` is a refusal. `readEnsV2Migration` answers `registered` and `ensV2MigrationRefusal` returns one sentence, `You cannot renew or change <name>: it has moved to ENSv2 and is managed there. This app only reads and writes ENSv1 and .gwei names.`, which the renewal form, the record editor and the Reverse panel each render in their own failure line. Nothing is resolved, no resolver is called, no record is edited and nothing is registered in ENSv2.
- `1` and `0` carry on with the ENSv1 behaviour unchanged. `0` is not "never migrated": a name that migrated to ENSv2 and later lapsed reads `0` as well, so nothing is concluded from it.
- Every failure is `unknown`, and `unknown` refuses nothing: a revert, a transport fault, a wallet on another chain, an answer that is not the output `getStatus(uint256)` declares, a status other than the three, and a name that is not a second-level `.eth` name. That is the fail-open rule this read lives under, and it is what stops a contract added after the fact from breaking an `.eth` name that works today. `test/unit/reads.test.ts` covers each of those cases, and `test/browser/renew.spec.ts` covers both the refusal and a registry that reverts.

Not verified here: the status of a name that migrated and later lapsed (open question 6); the ENSv2 root's own report for `eth`, which this section takes from the run's research rather than re-reading; and any ENSv2 resolver, record or transfer, because the app reads none of them.

## 18. The official content-hash vector sources (2026-12-15)

`test/unit/contenthash-official-vectors.test.ts` transcribes the ENS project's own content-hash vectors as literal data, so a divergence from ENS tooling fails a test instead of reaching a name.
No dependency serves them: `@ensdomains/content-hash` is absent from `package.json` and `bun.lock`, and the test imports nothing but this app's own module.

| Source | Revision compared | Licence | URL | Retrieved |
| --- | --- | --- | --- | --- |
| `ensdomains/content-hash`, `src/index.test.ts` — the authoritative suite | `7d5a4e0d37ed825adcc32b1a0197a55a48c62317` | MIT, Copyright (c) 2023 ENS Labs Limited | `https://raw.githubusercontent.com/ensdomains/content-hash/7d5a4e0d37ed825adcc32b1a0197a55a48c62317/src/index.test.ts` | 2026-12-15 |
| `ensdomains/ensjs`, `packages/ensjs/src/utils/contentHash.test.ts` | `85049b85a9365d699ddd5c8a05badbac9cd1dd2d` | MIT, Copyright (c) 2022 ENS Labs Limited | `https://raw.githubusercontent.com/ensdomains/ensjs/85049b85a9365d699ddd5c8a05badbac9cd1dd2d/packages/ensjs/src/utils/contentHash.test.ts` | 2026-12-15 |
| `ensdomains/ensips`, `ensips/7.md` — ENSIP-7 itself | `6627f1f9f2816fbb44f9c39afab8f336a43e1930` | CC0 | `https://raw.githubusercontent.com/ensdomains/ensips/6627f1f9f2816fbb44f9c39afab8f336a43e1930/ensips/7.md` | 2026-12-15 |
| `ensdomains/ui`, `src/utils/contents.test.js` — the archived ENS manager | `28af0d2774a4d28132f3b3f33e714f5f42d84ccf` | BSD 2-Clause, Copyright (c) 2019, Ethereum Name Service | `https://raw.githubusercontent.com/ensdomains/ui/28af0d2774a4d28132f3b3f33e714f5f42d84ccf/src/utils/contents.test.js` | 2026-12-15 |

Every URL names its revision in its own path, so a reader fetches exactly the text the vectors were transcribed from and no later commit to a branch can change it.
Each file was also fetched from the branch it sat on — `main` on `ensdomains/ensjs` and `master` on the other three — and the two copies were compared byte for byte before a value was transcribed, so the revision column names the exact text the test file was held to.

What each source carries:

- `ensdomains/content-hash` gives the IPFS CIDv0 and CIDv1 for one file (`QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4` and its base32 form), the legacy PeerID (RSA B58) — the same `QmRAQB…` text under the ipns namespace, which upstream's own comment explains with `RSA ones lookes like regular multihashes` — and the ED25519 peer ID for IPNS, the ED25519 key as a `k…` CID, the deprecated DNSLink value for `app.uniswap.org`, the Swarm digest `d1de9994…`, both TON Storage values (with and without its leading zero bytes), the byte strings of onion, onion3, sia, arweave, adnl and ton-storage, and the encoder's refusal of `12uA8M8Ku8mHUumxHcu7uee`.
- `ensdomains/ensjs` repeats the ipfs, ipns, bzz, onion, onion3, sia, ar, adnl and tonstorage values with `0x` prefixes and as `scheme://value` inputs, repeats the TON Storage leading-zero value, and adds the two guard cases: `0x` is no content hash, and `0xdeadbeef` names no namespace.
- ENSIP-7 gives the two worked examples, `ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4` and `bzz://d1de9994b4d039f6548d191eb26786769f580809256b4685ef316805265ea162`, which are the two byte strings the suites also publish.
- `ensdomains/ui` carries one IPFS CIDv0 the other suites do not (`QmaEBknbGT4bTQiQoe2VNgBJbRfygQGktnaW5TbuKixjYL`) with the base32 CIDv1 its decode case expects for those bytes (`bafybeifqurebcya65zrw4b4idhozkx2tbxwtedl4rn7etc7abfmbapocne`, commented `same hash but in cid v1 base32`), a second onion address (`3g2upl4pq6kufc4m`), and both arweave spellings, `ar://` and `arweave://`.

No vector in this set disagrees with this app for a namespace it supports.
The divergences are presentation and reach, and each is deliberate:

| Upstream | This app | Reason |
| --- | --- | --- |
| `decode` answers the bare value: `bafybeibj…`, `k51qzi5…`, `d1de9994…` | `ipfs://…`, `ipns://…`, `bzz://…` | the row shows the one URI form it also takes back, so a stored value round-trips through its own text (`docs/STYLE.md`, section 8, the `CID` row) |
| the DNSLink value decodes to `app.uniswap.org` | `ipns://app.uniswap.org` | a settled operator decision: the name is displayed and entered with its scheme, which is the form the row shows and the diff compares (`docs/DESIGN.md`, "The record editor") |
| onion, onion3, sia, arweave, adnl and ton-storage encode and decode | refused | this app stores the ipfs, ipns and swarm namespaces and nothing else, and a stored value in another namespace shows the row's own unreadable-value sentence |
| the archived manager accepted `/ipfs/<CID>` | refused as a path | a path is not a CID, and this app takes the value the record holds rather than a URL to it |
| `0x` decodes to `null` | `{ ok: true, value: '' }` | the cleared record rather than a failure, which is the value `setContenthash(node, 0x)` writes |

Three behaviours here have no upstream counterpart and are this app's own: the raw codec `0x55` stored under the ipfs namespace, a `bzz://` value that is already a CID, and `swarm://` as the second spelling of `bzz://`.
They sit beside the ENSIP-7 vectors rather than in them, and no upstream vector contradicts any of them.
