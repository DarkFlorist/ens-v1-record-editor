# Style guide — GWEI and ENSv1 renewer and record editor

Binding on this repository.
Cite `§n` in review.

## 0. Sources

- **Repository docs** (highest): `README.md` is usage, `docs/DESIGN.md` is orientation, and §3 below is the module boundaries.
- **In this repository**: this guide is `docs/STYLE.md`, the copy review cites; the repository carries no `AGENTS.md`, no linter, and no formatter (§12); `package.json` and `bunfig.toml` are the command surface, so every command this guide names is a `package.json` script, the body of one, or a step inside one — `tsc` is the step `scripts/build.mjs` runs.

## 1. Formatting

Indentation, line endings, the final newline, and trailing whitespace are stated once, in `.editorconfig`; this guide does not restate them.
Single quotes in TypeScript, double quotes in HTML, and no semicolon terminates a statement: every `.ts` and `.mts` file in `src/`, `test/`, and `scripts/` omits it, and the `;` those files do hold is never a statement terminator — it separates a type literal's members, divides a `for` header, sits inside a string literal such as the `';'` a policy split takes or the `'; '` a test joins a failure message with, or punctuates a comment.
Because nothing terminates a statement, no statement begins a line with `(`, `[`, or a template literal, which is where an omitted semicolon would otherwise join two statements.
One blank line between top-level declarations, never two.
Never wrap by hand: a long line means extract or split, and a sentence, expression, or string literal is never broken across lines.

## 2. Layout and naming

The tree is `src/{eth,ens,tx,chain,wallet,app,ui}/`, `test/{unit,browser}/`, `scripts/`, and `docs/`, plus the top-level modules `src/main.ts`, `src/errors.ts`, and `src/result.ts`, the assets `src/index.html` and `src/styles.css`, and the shared helpers `test/unit/repo-root.ts`, `test/unit/built-dist.ts`, `test/unit/stylesheet.ts`, `test/unit/vnode-tree.ts`, `test/browser/harness.ts`, and `scripts/served-tree.mts`, whose served-tree rules the build, the dev server, and five unit files read.

1. Files are kebab-case and match their exported concept; one concept per file, and only `ens/names.ts` derives a namehash.
   No `index.ts` barrels, no default exports — `playwright.config.ts` is the one file that carries one, because Playwright loads its config as a default export — and no `test/` or `scripts/` imports into `src/`.
   **Every relative specifier ends in `.js`**, in `src/` and `test/`, with one exception: `scripts/served-tree.mts` is imported from `test/unit/` as `'../../scripts/served-tree.mjs'`, because a `.mts` source is reached through the `.mjs` specifier Bun resolves to it.
   `tsc` copies the specifier verbatim, so a missing `.js` is a browser 404 rather than a compile error, and a unit test walks compiled `dist/src/**/*.js` and fails on any relative specifier without `.js` and on any `node:` builtin among those imports.
   Bare specifiers resolve only through the generated import map.
   Names: functions camelCase verb phrases; types PascalCase with no prefix; constants SCREAMING_SNAKE_CASE; booleans `is`/`has`/`can` + noun; actions imperative verbs; effect runners `run` + noun; read settlements `<noun>Loaded`/`<noun>Failed`; send settlements `<noun>Aborted` before sending and `<noun>Settled` after the executor reported; starters named for the user's action; views `view` + noun; `…Props` for the argument a view or an effect runner is handed, and `…Payload` for the payload an action receives.
   No shorthand invented for a concept this app names: `TLD`, `2LD`, `GNS`, `USDC`, `RPC`, `ABI`, `CID`, `Hex`, `tx`, `addr`, `deps`, `millis`, and `info` for a name's status payload are the abbreviations this rule sanctions, and its other short names, such as an element's `id` and a control's `min` and `max`, are conventional rather than coined here; state slices are domain nouns (`renewal`, `records`, `primary`, `connectedName`, `tx`, `wallet`, `lastSettled`).

## 3. Layering

Dependencies point downward only: **1 data** `ens/addresses.ts`, `ens/abis.ts`, `result.ts` → **2 primitives** `eth/abi.ts`, `eth/hex.ts`, `ens/names.ts`, `ens/coins.ts`, `ens/contenthash.ts`, `ens/records.ts`, `ens/record-store.ts` → **3 plans** `tx/build.ts` → **4 I/O edges** `chain/chain-client.ts`, `wallet/*.ts` → **4 error channel** `errors.ts` → **5 domain reads** `ens/reads.ts` → **6 store** `app/*.ts` → **7 views** `ui/*.ts` → **8 root** `main.ts`.

1. Tier 1 imports nothing above tier 1 — `ens/addresses.ts` takes the `Result` type from `result.ts`, both tier 1, so no runtime import leaves the tier; 2–3 import 1–2; 4 imports 1–3; 5 imports 1–4; 6 imports 1–5; 7 imports 1–3, **types** from 4–6 — erased at compile time by `verbatimModuleSyntax` (§4), so a type-only import brings no read and no wallet request into a view — and tier-6 values, which are the store's own sentences, step lists, and state decisions, because a view that re-derived one would be a second source of truth for a sentence or a decision the store also answers; 8 imports all.
   A view never imports a value from tier 4 or 5, never dispatches an action, and never mutates app state.
   The error channel is the one sanctioned exception: `errors.ts` imports the tier-4 adapters' error classes, because recognising a native rejection is what it maps.
   Tier-4 → tier-4 imports stay inside tier 4 and reach nothing above it, and each library hides behind the modules named here: `micro-eth-signer/abi.js` in `eth/abi.ts`; `@adraffy/ens-normalize` in `ens/names.ts`; `@noble/hashes/sha3.js` in `eth/hex.ts` and `ens/names.ts`; `@noble/hashes/utils.js` in `eth/hex.ts` and `ens/names.ts`; `@noble/hashes/sha2.js` in `ens/coins.ts`; `@scure/base` in `ens/coins.ts` and `ens/contenthash.ts`; `@noble/curves`, `@noble/hashes/hmac.js`, and `micro-packed` are vendored too, reached only through `micro-eth-signer` and never imported by a `src/` module.
2. Tiers 1–3 are pure: no `fetch`, `window`, `document`, `localStorage`, `Date.now()`, randomness; inputs are arguments, outputs are values.
   Globals are confined: `window`/`document` only in `main.ts`, and nothing in `src/` performs a network request of its own, because every chain request goes through the provider `main.ts` reads from `window.ethereum` and passes down; `localStorage` is not used at all.
   The developer scripts under `scripts/` are outside `src/` and outside these bans: `scripts/check-live.mts` reads the JSON-RPC endpoint its caller names in `--rpc`, carries no default endpoint, and reaches no host the caller did not name.

## 4. TypeScript

1. `tsconfig.json` carries `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `isolatedModules`, `verbatimModuleSyntax`, `target: "es2022"`, `module: "esnext"`, `moduleResolution: "bundler"`, `lib: ["es2022", "dom", "dom.iterable"]`, `types: ["node"]`, `skipLibCheck: true`, `rootDir: "."`, `sourceMap: true`, `inlineSources: true`, `noEmit: true`, `include: ["src", "test/unit", "test/browser", "scripts/check-live.mts", "scripts/served-tree.mts", "playwright.config.ts"]`, and no `outDir`.
   The one emit config, `tsconfig.build.json`, writes `dist/` with `noEmit` off and `noEmitOnError: true`, so a failed compile writes nothing, and `skipLibCheck` is required by hyperapp's typings.
2. `enum` is banned: use `as const` objects and derive unions.
   `as const` is mandatory on ABI arrays so signatures stay literal, and type-only imports use `import type`.
   `satisfies` where a literal must keep literal types but be checked against a shape, and `: Type` elsewhere; `readonly` on every state field, every array in a public signature, and every returned record.
   `as` only right after a runtime check that proves the shape, or for `as const`; `as any`, `as unknown as T`, `@ts-ignore`, and non-null `!` are banned, and `@ts-expect-error` needs its reason string.
   No classes except `Error` subclasses, in tier 4 and in the tier-5 read that raises and catches one inside itself (§7).

### 4.1 Untrusted external data

1. RPC responses, wallet responses, and `JSON.parse` output are `unknown` at the boundary, narrowed by a hand-written `parse…`/`is…` in the module that owns the shape: a decoder returns a typed value, a `Result`'s typed error, or a union arm its caller switches on, never a partially filled value, and the checks are structural — hex prefix and length, decimal-string form, `typeof`.
   `null` is the answer for a value the code can neither read nor say anything about: `accountsFromPayload` and `chainIdFromPayload` in `wallet/eip1193.ts` answer `null` for a payload they cannot read and their exported callers `requestAccounts` and `requestChainId` raise the typed `WalletError`, the decoders under `ens/contenthash.ts` (`parseBase58Multihash`, `decodeMultibase`, `domainNameOfCid`, `parseDomainName`, `readVarint`), `ens/records.ts`'s `parseRecordFieldKey`, and the `…OrNull` helpers in `ens/reads.ts` answer `null` for a value they cannot read, and `storedContenthashText` answers `null` so its caller keeps the bytes it holds.
   An answer the code cannot interpret produces `unsupported` (§7), never a default: a resolver this app cannot drive, an unknown state combination, and a zero price are reported.

### 4.2 Loading states

1. Every async slice is one union keyed by `status`: `idle | loading | loaded { blockNumber, …the named payload } | failed { error }`, with the payload named for what the read answered and never a generic `value`; discriminate, do not decorate, so no `data?` + `loading` + `error?` sits on one slice, and `loaded` carries the block number it was read at, so staleness is visible and testable.
   The one async union narrower than that is `ConnectedNameRead`, the wallet bar's convenience line: it settles as `answered { name }`, carrying no block number because the bar shows a name or falls back to the whole address rather than reporting how old the answer is, and its `failed` arm carries no `error` because no view states a sentence about that read.
   Domain states are unions, not booleans: `NameState = active | in-grace { graceEndsAt } | expired-past-grace | not-registered`, and the clock is the block timestamp, never `Date.now()`.

## 5. hyperapp

1. One store, created in `main.ts` with `app({ init, view, node, subscriptions })`: `State` and `createInitialState` in `app/state.ts`, every action in `app/actions.ts`, no second store, no component-local state, and no module-level mutable variables.
   Actions are pure and synchronous — `(state, payload) => newState` or `=> [newState, ...effects]` — and views are pure `(state: State, actions: AppActions) => VNode<State>`, composing by calling views: no `await`, no I/O, no clock, no randomness, and no chain math beyond formatting.
   Markup is `h()` and `text()` only: concatenated HTML, `innerHTML`, and template-literal markup are banned, text always goes through `text()`, and handlers reference named actions (`onclick: actions.connect`) with no inline logic.
   **Guards live in the action, not the markup.**
   `disabled` is presentation: every action that can send, spend, or mutate a list starts with its precondition and returns `state` unchanged, and a test asserts "second click sends nothing" against the request log.
   Subscriptions only for browser-pushed wallet events (`accountsChanged`, `chainChanged`, and `disconnect`, which dispatches `walletDisconnected`), with polling in `wallet/executor.ts` under a bounded timeout.
   One async flow is exactly three exports: the starter, named for the user's action and bumping that flow's epoch, which returns `[state, [runX, props]]`; the runner, which calls the I/O module and dispatches a settlement; and the settlements, `<noun>Loaded`/`<noun>Failed` for a read and `<noun>Aborted` before sending or `<noun>Settled` after the executor reported for a send.

### 5.1 Stale async results

1. **Each flow owns an epoch in its own slice** (`renewal.epoch`, `records.epoch`, `primary.epoch`, `connectedName.epoch`, `tx.epoch`, `wallet.epoch`); the starter increments it and passes it into the effect.
   Per-flow, not global: a global counter would let a wallet refresh cancel an in-flight quote.
   Every settlement checks its own epoch before it writes state — the three send settlements share the check in `settleFlow`, the aborts share it in `releaseStoppedFlow`, and a read or wallet settlement compares the payload's epoch with its own slice's epoch as its first statement — so no settlement reaches state without its own epoch check.
   The price a renewal signs is the price the panel read and showed, and no send path prices it again, so a price the chain has moved to between the quote and the transaction mining fails the transaction rather than changing the amount.

## 6. Money and addresses

1. **`bigint` for every chain quantity**: wei, token base units, balances, allowances, expiries, timestamps, token ids, on-chain durations; `number` only for UI counts, converted at the boundary with `BigInt(years)`.
   Names carry the unit — `…Units` (token base units), `…Wei` (native ETH only), `…Seconds`, `…At` (timestamps), `…Block` — and a bare `amount`, `price`, `value`, or `fee` identifier is rejected in review.
   A quote is a chain price for a specific intended action and may change under you; an amount is a value already placed in a built transaction, and neither word ever names the other.
   Money conversion happens in one place: `formatUnits(value: bigint, decimals: number)` in `ui/format.ts` is the one unit conversion, and `formatEth`/`formatUsdc` are the only places a symbol is added to it, both called at render time. An address is `ui/address.ts`'s one subject, and a coin record's stored bytes become its coin's text form only through `formatCoinAddress` in `ens/coins.ts`, which both the read layer and the record row call; the remaining display strings, such as `formatRenewalPeriod` in `ui/quote-summary.ts` and `describeRecordValue` in `ui/record-row.ts`, are built by the view that renders them.
   Display with the symbol (`12.34 USDC`), rounded **down** for what the user pays, `<0.000001` rather than `0` for a nonzero value, `font-variant-numeric: tabular-nums`; decimals come from `ens/addresses.ts`, a literal `6` or `1e6` at a call site is banned, arithmetic is bigint only, and a division that rounds up writes `(value + divisor - 1n) / divisor` in full; `Math.ceil`, `parseFloat`, `Number(x)`, and `toFixed` on money are banned; a constant two modules need is defined once, in the lower module that owns the fact.
   **Addresses are lowercase in state, types, and calldata**, checksummed only for display by `formatAddress()` in `ui/address.ts` (EIP-55); ingest goes through one `parseAddress`, comparison only via `sameAddress(a, b)`, and `ZERO_ADDRESS` and `ZERO_BYTES32` are named constants.
   **No address is ever abbreviated**: every address the page renders is `formatAddress(address)` in full, 42 characters, and no truncated form exists, because no `title` attribute stands in for the characters a shortened form would drop — an address is one the reader copies into their wallet, so a sentence naming an account renders it through `ui/address.ts`'s `addressSpan`.

## 7. Errors

| `kind` | UI |
| --- | --- |
| `rejected` (wallet 4001) | A notice box rather than error style, with the flow back to idle and its inputs intact: the wallet bar's own `notice` states the sentence alone, and a send that stopped with nothing sent opens its notice with an `aria-hidden` `⚠️` mark; a cancellation that arrives after the flow sent something keeps error style and `role="alert"`. |
| `reverted` (`reason: string \| null`, `revertData?: Hex` whole, set only when the reason cannot be decoded) | Error style with the decoded reason or "no reason given". |
| `transport`, `timeout` | Error style with one sentence the app writes: what did not come back and what to do about it; the provider's own wording, the request's method name, and its numeric code never reach a panel (§10.4). |
| `input` (`field`, `message`) | Field-level at the control its `field` names, carrying `aria-invalid="true"` and `aria-describedby` pointing at the message's id; `role="alert"` text with no `id` where no control can point at it. |
| `unsupported` (`what`) | A sentence naming what is unsupported and what still works, in the region the panel's own read answers in, with the control the kind blocks disabled **and** the reason on screen as text beside it. |

The table is the whole union: `src/errors.ts` has six kinds and no others.
Refusal copy follows §10.4's voice — the refusal, then the fact the reader decides on, then the one action — and `FailedStep` on a `failed` `TxState` decides what copy may claim about the chain: `before-send` is the only class that proves no transaction was sent, while `send-unreported` and `receipt-unknown` state that the transaction may have reached the chain or that the mining is unknown.
I/O and domain reads return `Result<T, E> = { ok: true; value: T } | { ok: false; error: E }`, with each module naming the error type it can produce, one channel per failure class and never `throw` plus a `null` return plus a boolean flag for the same condition, and `throw` is reserved for programmer errors, tier-4 adapters translating a native rejection, and a tier-5 read's own failure sentences raised and caught inside that module, so a tier 5–7 function throws to its caller only a programmer error — `formatUnits` on a decimals count that is not a whole number, `formatAddress` on a run that is not 42 characters — and never a failure of the reader's input, the wallet, or the chain.
One `toAppError(cause: unknown, target?: Address): AppError` in `src/errors.ts` is the only place above the adapters that reads a thrown error; every `catch` names and maps its error, or binds nothing and discards a thrown value it cannot read by returning `null` or a typed failure, so `.catch(() => {})` and a `catch` body that neither returns nor states why it drops the value are banned, and a pure module's input error is its own — a local error type named for what it validates, returned inside `Result`, and mapped by the boundary that has a control to put the message beside, so `AppError` stays the only failure union a view switches on.

## 8. Ethereum vocabulary

| Term | Meaning here |
| --- | --- |
| GNS | Gwei Name Service: the system `.gwei` names belong to, whose one `NameNFT` contract holds the token, its records, and its reverse surface. |
| TLD | `'eth' \| 'gwei'`: selects the renewal system, the record store, and the primary-name path a set takes; a `label` is one normalized label with no dots, `2LD` is `label.tld`, and a `subname` has three or more labels and is not renewable. |
| record, record store | `RecordEntry`, one addr, text, or contenthash value; `RecordStore`, the one thing that answers a record read or write, the `.eth` name's resolver at its node or `NameNFT` at the `.gwei` name's token id. |
| Ethereum address record | `string`: the one phrase `ETH_ADDRESS_RECORD_PHRASE` names the coin-60 record with, `Ethereum address record`; UI copy says this and never `addr record`, `address row`, `forward record`, or `primary name record`. |
| reverse record, primary name | the Reverse tab's second step sets the account's reverse record, whose sub-label states it as `Primary name`, and the answer shown is a `PrimaryName`, `set { name, system }` or `unset { reason }` where `reason` is `not-set`, `not-cross-checked`, or `disconnected`, and every member carries `status` while `disconnected` also carries `name`; a name is never shown without the forward cross-check, and UI copy says `Primary name`, never `forward resolution`. |
| CID | `string`: the text form a content hash is shown and accepted in, a bare `bafy…`, `Qm…`, or `k51…` or the same CID inside an `ipfs://`, `ipns://`, or `bzz://` URI; no sentence a reader sees says `multihash`, `dag-pb`, `codec`, `multibase`, or `CIDv1`. |

## 9. HTML and CSS

1. `src/index.html` is the single page: `<html lang="en">`, charset and viewport meta, the page's whole Content-Security-Policy as one `<meta http-equiv="Content-Security-Policy">` with the two comments above it that state why the permissive directives must stay, the import map in `<head>` **before** any `<script type="module">`, one module script, one `<div id="app">`, a `<noscript>` message.
   No inline handlers or styles and no third-party scripts; `test/unit/page-policy.test.ts` pins the policy's `script-src` source list, and §12's ban on sinks is the only guard for the markup sinks and the script element.
   A transaction hash is the one annotated external link the page carries — its text the sentence `View the transaction hash (0x…) on Etherscan`, its `aria-label` that sentence plus `, opens in a new tab`, its `title` `opens in a new tab` alone — and no address is ever a link.
2. `src/styles.css` is the only stylesheet: no `@import`, preprocessor, framework, utility library, or `style` attribute.
   Custom properties on `:root` for colour, spacing, radius, the two widths `--border-width` and `--stripe-width`, and the type scale `--type-0` to `--type-3`, with `html`'s `100%` the root baseline and every other `font-size` a `var(--type-N)` reference save two departures, the tab strip's clamp and the sub-label's `0.88em`; a monospaced face belongs to a value a reader compares character by character (`.panel__address`, `.tx__hash`); every rule styles an element a view renders, and a selector for markup the app never produces is dead code.
   Dark mode is one `@media (prefers-color-scheme: dark)` block overriding only colour tokens, and one `@media (prefers-reduced-motion: reduce)` block states `animation: none` for the read-pending `.spinner` and nothing else.
   Class naming is BEM-lite and kebab-case (`.block`, `.block__element`, `.block--modifier`), and state comes from attributes rather than classes (`[disabled]`, `[aria-invalid="true"]`, `[aria-selected="true"]`).
3. A view renders nothing for a branch by returning `null` rather than toggling an attribute, so a control that is not on screen has no element at all, and no landing inserts an element, because the value slot is on the page from the first paint.
   Never `outline: none` without a `:focus-visible` ring; no positive `tabindex`, DOM order equals visual order, and interactive elements are real `<button>`, `<a href>`, `<input>`, `<select>`, or `<textarea>`.
   Every input has a `<label for>`, an input whose error is rendered points `aria-describedby` at the message's real id, and a refusal no control points at carries no `id`; a name-level refusal is one `role="alert"` paragraph in `.name-entry`, a tab-level refusal sits in its panel with no `id`, a refusal of the reader's own action is `role="alert"` text, and a refusal or an unsupported answer a chain read returned is a `role="status"` banner, which an `unsupported` answer keeps in the channel a click fills too.
   Async status is announced within what a live region can do: a polite `aria-live` region every reading panel mounts from its first render, clipped out when empty rather than unmounted, a disabled control always carrying visible text saying why, and the spinner named once by `SPINNER_LABEL = 'Loading'` where the mark is a region's whole announcement and `aria-hidden="true"` inside a control.
4. The tabs are one `role="tablist"` of real `<button>`s with a roving `tabindex` — `0` on the selected tab and `-1` on the others — and only the selected tab's `role="tabpanel"` is in the DOM, so `aria-controls` is written on the selected tab alone; Left/Right/Up/Down move the selection and wrap at either end, Home and End jump to the ends, a handled key is consumed, and focus follows selection through the one `focusTab` effect, because hyperapp does not move focus on a re-render.
   The strip and its panel arrive together once a name is submitted or a `tx` slice is not `idle`, each panel states its own flow's status, and a panel draws no title of its own: `viewActiveTab` renders the panel, then `<h2 class="visually-hidden" id={spec.titleId}>{spec.sublabel}</h2>`, then the body, because `aria-labelledby` points at that id.
5. The frame is full width: `.app` carries padding from the spacing tokens, no maximum width, and nothing centres a page column; the page's floor is `body { min-width: 18.75rem }`, 300 CSS px, below which the document scrolls sideways rather than squashing the strip, and the sheet's one width query, `@media (max-width: 50rem)`, stacks the connected wallet bar's row.
   `.tabs__list` is one `nowrap` row of equal shares, `display: grid` appears nowhere in the sheet, and an address stays inside its block through `.panel__address`'s `overflow-wrap: anywhere`.
   A process the page drives is one `<ol class="steps">` with one `<li class="steps__item">` per step, and **the item's control comes first and its sentence follows**: the button carries only the verb, the run after it is the remainder of the sentence, opening with a single space and closing with the period, and the item keeps `display: list-item`, because any other `display` deletes the `<ol>`'s marker.
   Every list renders in every state of its panel that has a readable wallet and a body, a step whose transaction is in flight **keeps its word** with an `aria-hidden` mark, and a step is never named by a word two items share alone — the item's numeral locates it, and each control's `aria-describedby` names its own step's sentence.
   The `<p class="panel__meta">` lead-in ends in a colon, and the Renew tab prints it only beside a list of more than one item.

## 10. Docs and comments

1. Comment the **why** — an ENS or migration quirk, an assumed invariant, a hazard, or the reason a value is what it is.
   A comment restating the function name is deleted in review.
2. A comment never cites a document: a chain quirk is stated as the fact itself, in the comment's own words.
3. Reference specs by number and short name (`EIP-137`, `EIP-55`, `ENSIP-9`), with no URL.
   One sentence per line, never wrapped mid-sentence: prose puts each sentence on its own line, and a paragraph boundary is a blank line.
   `TODO`, `FIXME`, `XXX`, `HACK`, "for now", and "not yet supported" are banned in `src/`, `test/`, and `scripts/`, and no open question is kept in the repository.
4. UI copy is written for the person using the app, not for the developer who built it: no "Multicall3", "nonce", "EIP-1193", "signature request", "dry-run", or "node" in a sentence a user reads, and no reason a fact is true where the fact alone will do — a rationale worth keeping goes in a code comment in the module that owns the fact.
   UI copy keeps the domain terms its own sentences use — "renewal period", "grace period", "expiry", and "resolver", in `src/ui/form.ts`, `src/ui/quote-summary.ts`, `src/ui/records.ts`, and `src/app/state.ts` — and no synonym stands for one of them: never "expiration", "lifetime", or "length".
   The wallet is the reader's, so user copy says "your wallet", "your account", and "your name" and never "the wallet"; every sentence is second person, present tense, and carries one idea; an action the reader must take is its own sentence, imperative, and comes last.
   A refusal states the refusal, then the fact the reader decides on, then the one action, and §7 fixes the sentences that do this.
5. `README.md` has a fixed section order, sentence-case headings, present tense, one H1, third person about the app in the sections that describe it, and second person in the passages that instruct the reader: *What this does*, *Features*, *Why ENSv1 only*, *Setup*, *Tests*, *Your wallet*, *Non-goals*.
6. The three tabs are named by a fixed pair, in tab order: the short R name and one phrase — Renew with `Renew a name`, Reverse with `Primary name`, and Records with `Edit records`.
   The R name is one title-case word, never abbreviated and never plural; the phrase is sentence case, no trailing period, and one phrase rather than two parts joined by a dash.
   The strings exist once, in `SPECS` in `src/ui/tabs.ts`, as `label` and `sublabel`, listed in tab order by `TABS`, because the phrase is one fact used twice: the strip prints it under the R name, and the panel's hidden `<h2>` is the same string.
   Prose pairs them as `<R name> (<phrase>)`, with the phrase lowercased at its first word mid-sentence — Renew (renew a name) — and keeps a bold lead-in's pair and its period inside the bold: **Renew (renew a name).**
   A tab name is prose, so it takes no backticks, and no fourth wording for a tab exists: never "the renewal tab" or "the records section".

## 11. Tests

1. Unit tests live in `test/unit/<name>.test.ts`, named for the `src/` module they exercise or, where a file covers a flow, a view, or a repository invariant rather than one module, for that subject; they run with `bun test ./test/unit/`, as TypeScript, with no compile step, and `bun run build` comes first, because some of them read the built tree in `dist/` rather than the sources.
   `node:test` is the only test API, imported by the test files and executed under Bun; `node:assert/strict` is the only assertion library, and no `bun:` module is imported.
   Nothing compiled for a test may reach `dist/`: `dist/test` must never exist, because `dist/` is the folder a user serves whole.
   One behaviour per `test()`, named as a present-tense sentence without "should", so a failure names the behaviour that broke; dependencies are injected — a provider-shaped object, a timer-shaped function, a scripted chain-answer table — and tests never touch the network, never read the clock, and never depend on order.
   **Calldata is asserted exactly**: every transaction-producing function has a test pinning `to`, `value`, and the full `data` hex including the selector, plus a selector cross-check `keccak256Hex(signature).slice(0, 10)`, so a signature typo fails instead of emitting bad calldata.
   Browser tests live in `test/browser/<subject>.spec.ts`, one file per subject, which may be a whole flow, part of one, or a page-wide rule: the records flow is split across `records.spec.ts`, `records-gwei.spec.ts`, and `records-multicoin.spec.ts`, while `skeleton.spec.ts`, `smoke.spec.ts`, `wallet-injection.spec.ts`, and `tabs.spec.ts` hold the page-wide rules no flow owns — driving the built page from `dist/`, and the mock wallet is `test/browser/harness.ts` and nothing else.
   Assertions read the recorded request log to prove what was sent and read the page by role and label; `data-testid` is a last resort and whole-page HTML snapshots are banned; the frame's skeleton is compared rather than measured, so a landing changes text, `disabled`, `value`, and the one or two attributes that carry the datum, and no element arrives with an answer.

## 12. Banned, and why

- `any`, `as any`, `as unknown as T`, `@ts-ignore`, and non-null `!` silence the project's only check — a test double is typed, not cast — a floating promise (`void p` outside an effect runner) would let a rejection vanish, so `void` is allowed only when the chain ends in a `.catch` that disposes of it, and `number` for wei, units, balances, allowances or expiries, `parseFloat`, `toFixed` on money, `Math.*` on amounts, and `Date.now()` as the chain clock lose precision, round the wrong way, or break a grace-period boundary that chain state evaluates at a block.
- Hardcoded chain facts that can be read (resolver addresses, prices, expiry, grace, allowances, block timestamps) drift, and the resolver is per-node: contract addresses live once in `src/ens/addresses.ts` and selectors in `src/ens/abis.ts`, and the other chain constants the tree defines are fixed protocol values no call reports — the chain id, token decimals, calendar and protocol durations, and the coin-type and BIP-173 bounds in `src/ens/coins.ts` — so each is defined once where it is used and every other such fact is read from the chain.
  Dead or speculative paths — subname renewal, `.eth` registration, ETH payment for `.eth`, wrap/unwrap, setting a resolver, ENSv2 resolution beyond the one migration read, non-mainnet, i18n, feature flags, unused exports — are no code for things that do not work today.
- An element a panel renders because a read landed — a wrapper, a group heading, an adder, a save row, a step `<li>`, a price line, a region — moves the page under the reader as the answer arrives (§9), and a line box reserved for a sentence no panel has earned, beyond what `src/styles.css`'s `.panel__slot` reserves with `min-height: 1lh`, is a promise the sheet cannot keep.
- `.eth` before `.gwei` in a sentence, placeholder, or list that names both, in the page's UI copy or in `README.md` — the ruled order there is the reverse: `.gwei` comes first, where `GWEI and ENSv1 renewer and record editor` is the heading and `alice.gwei` the placeholder, while a sentence about one system alone keeps its own order.
  The order is the operator's decision rather than a preference, and review rejects a page-copy or `README.md` line that puts `.eth` first.
  The rule reaches those two places and no other: comment prose in `src/` and the rest of `docs/` are outside it, so a comment that names `.eth` first is not a defect and stays as it is.
- A shortened address, a truncated hash standing for a whole one, a `title` attribute carrying the part of a value the reader cannot see (the one `title` the page carries is `opens in a new tab` on the Etherscan link, which adds a fact rather than replacing text), or explanatory prose in page copy — a lede, a hint paragraph, a paragraph about how the app works, an idle prompt, or a sentence that explains why the repository or the design is the way it is.
  An address is 42 characters printed whole (§6), and what the page keeps instead of prose is its heading, labels, placeholders, buttons, the wallet gate, the read-pending mark, confirmations, errors and refusals, the facts a user decides on (`Owner: …`, `Total: …`, a transaction hash), the numbered step lists, the terse value lines, and the one sentence a state of the page needs — why a control is disabled, why a list is empty.
- Bundler, JSX, Babel, formatter, linter, any runtime dependency outside hyperapp, `micro-eth-signer`, `micro-packed`, `@noble/*`, `@scure/*`, and `@adraffy/ens-normalize`, in `src/` a configured, defaulted, or persisted RPC endpoint or any chain read that bypasses the connected wallet's provider (developer scripts under `scripts/` are exempt from the endpoint ban and no other, since they run under Bun with no wallet present and may take the `--rpc` endpoint their caller names), and `eval`, `new Function`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, a script element built with `document.createElement('script')`, a string argument to `setTimeout` or `setInterval`, unvalidated `localStorage`, unnarrowed `JSON.parse` results, and a `catch` that neither returns a value, nor names and maps its error, nor states why it drops the value (§7) — the app must load from `vendor/` with no step beyond `tsc`, the wallet is its only chain access, and every sink is injection surface, untrusted input, or a swallowed error.
  `test/unit/inline-script-sinks.test.ts` keeps the sinks rule load-bearing, because the project ships no linter and the page's policy refuses only some of them.
