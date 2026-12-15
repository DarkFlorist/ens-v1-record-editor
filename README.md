# GWEI and ENSv1 renewer and record editor

## What this does

This app renews GNS (Gwei Name Service) `.gwei` names and ENSv1 `.eth` names, edits the records each system holds for a name, and sets the primary name your account shows, on Ethereum mainnet, from your own wallet.
It is one static page: no account, no sign-up, no server, and no company behind it collecting anything.

The page is one name box above three tabs, and one name serves all three: Renew (renew a name), Reverse (primary name) and Records (edit records), left to right.
The three tabs are on the page once a name is submitted: type one `name.gwei` or one `name.eth` and press `Read`, and every tab reads that name.
They stay there after a transaction from any of them has been sent, so a settlement that may still be mined is still stated on the page.
The name stays in the name box after the submit, so the next name starts from the last one.

When you connect your wallet on Ethereum mainnet, the page reads the account's own reverse name in both systems and states it in the wallet bar as `Connected as <name> on Ethereum mainnet.`, preferring the `.gwei` name over the `.eth` one and printing the whole address when neither resolves back to your account — as it does while that lookup is still running and after it fails.
A name counts only when the chain resolves it back to your account.
The page fills the name box with that name and reads it for all three tabs.
The page fills nothing when the box already holds a name you typed.
A reverse record holding a name in neither system, or a subname, is stated in the wallet bar and never written into the name box, so connecting never fills the box with a name `Read` would refuse.
A primary-name write that may have moved the chain reads the name again for the wallet bar.

You can do three things here:

- **Renew (renew a name).** One form renews either system: it takes one `name.gwei` or one `name.eth` and a renewal period of one to ten years, and the name's TLD decides which system is read, which currency the price is quoted in, and which contract the transaction goes to.
  A `.gwei` renewal is paid in ETH: one transaction carries one `renew` call per year and the summed fee as its value, and that fee is the one the page read from the contract that holds the name and showed.
  An `.eth` renewal is paid in USDC: the page shows the current expiry, what the renewal costs, and the date the name will expire afterwards.
  For an `.eth` name the page quotes the fee the contract reports, and that quote is the amount the approval requests; the `.eth` renewal carries no value and the contract prices it itself when it executes.
  The page lists the renewal as numbered steps, one transaction apiece.
  The list is on the panel for a second-level name of either system, with your wallet connected to Ethereum mainnet, and it is there from the press of `Read`, before the figures arrive.
  You send a step's transaction by pressing its button once its read has the figures for it.
  A read that failed keeps the list, with its fault stated in the region above the price block and every step control disabled, and a released or never-registered name keeps its list the same way, because the price block and the list are what the tab holds from the submit rather than what an answer may take away.
  A subname submitted as the tab's first name leaves no list at all, because no subject reached the panel and the tab's own refusal is what stands there instead, while one submitted once the tab holds a read leaves that name's price block and list in place with every step control disabled.
  A `.gwei` renewal is one step: a `Renew` button then `the name for <period>.`
  An `.eth` renewal is two: an `Approve` button then `ENS to withdraw <amount>.`, and a `Renew` button then `the name for <period>.`
  The approval is needed whenever your USDC allowance differs from that price, and it is a press of its own: the renewal is enabled only by a re-read that shows the allowance standing, so a name whose allowance already equals the price has the approval disabled and the renewal ready.
- **Reverse (primary name).** The tab shows your account's primary name in each system as two lines, `.gwei` first, then ENSv1: `.gwei primary name: <value>` and `.eth primary name: <value>`.
  A line's value is one of four: `-` when your account has no reverse record in that system and the name box holds no name of it either, the bare name when the chain resolves it back to your account, `<name> (incomplete)` when the name in the box resolves to your account and your account does not show it back, and `<name> (disconnected)` when your account shows a name that does not resolve back to it.
  `incomplete` covers both ways of not showing that name: your account has no reverse record in that system, and a reverse record holds a string that is not a name.
  `incomplete` prints the name in the name box.
  The parenthetical stands alone when the box holds no name of that system, because a name the chain did not confirm never goes on the page.
  `disconnected` covers a forward answer that points at another account, one that is not set, and one the page cannot read, and it prints the name your account's reverse record holds.
  The check is the `.gwei` token's own name with your account as its holder, and the ENSv1 resolver's forward answer for the name.
  Setting one takes up to two transactions in a fixed order, and the tab shows both steps as a numbered list whenever your wallet is connected to Ethereum mainnet: the first press sets the name's Ethereum address record to your account, a `Point` button then `<name> at <account>.`, and the second sets the account's reverse record to the name, a `Point` button then `<account> at <name>.`
  A step the chain already satisfies keeps its sentence and its own button, and that button is disabled, so you find the same list after a reload: the first step is disabled once the name's Ethereum address record points at your account, and the second step is enabled only while it does.
  Where the name you are setting already has an Ethereum address record pointing at another account, that address is printed in full above the two steps, so you can see the account the name resolves to now — but only while the first step is one you may press: a name whose records your account may not write refuses that step, and the address its record holds is printed nowhere then.
  A `.gwei` name your account holds whose Ethereum address record is unset is already past the first step, so only the reverse record is sent.
  A name this page will not set is refused before the step that would write it: a name ENSv2 holds, an inactive `.gwei` name, a name with no resolver, or a name whose records your account may not write.
  A name with no resolver and a name whose records your account may not write belong to the first step alone, because the second writes your own reverse record.
  A `.eth` name whose resolver this app cannot drive is stated as `Unknown resolver configured.`, and neither step is offered.
  Clearing is offered for `.gwei` alone, where a token id of zero is the clear; the ENSv1 path offers no clear.
  The record the first step writes is the Ethereum address record the Records tab edits, and setting a primary name writes nothing else the name holds.
- **Records (edit records).** The tab shows the records the name's own system holds — its Ethereum address, another coin's address when the name holds one or you add the row, its common text records, and its content hash — and changes only the rows you touch.
  One record is one transaction in both systems, so saving three changed rows is three prompts, and no change is no transaction at all.
  A name whose records your account may not write is refused with the account that holds it where the page can determine that account, so you know which one to connect: `<name> is owned by <address>. Reconnect with <address> to change these records.`
  A row you may write states the value the chain holds after the prefix `On chain: `, and a read-only row states the value alone.
  A record holding nothing prints no text at all, except the Ethereum row you may write, which keeps its `On chain: ` prefix with nothing after it because the span an address lands in is on the page in every state.
  That `On chain: ` line keeps its own height whether it holds the wait, the value or nothing at all: the page's stylesheet reserves one line for a text value, a second line on a narrow window whether or not the value takes it, and up to three for an address on a coin row or on the account row as the row narrows.
  So the row keeps its height when a read lands, while a text value long enough to wrap past those lines grows the row.
  The content hash row is the one exception, which "Supported coins" below states.
  An adder puts its button on the line with its field.
  A `.eth` name whose resolver this app cannot drive is stated as `Unknown resolver configured.` in place of its records.
  Record editing also covers an `.eth` subname, through the resolver that subname's own node names; renewal stays second-level only.

One name at a time in either system: the price, the records and the primary name on screen belong to the name that was read, and that is the name a transaction writes.
Typing another name in the name box leaves that name with nothing to renew, save or set until it has been read, and the tab says so.
While a tab is reading a name it draws a spinner where the value will land, and a button whose transaction is pending draws a spinner before its own label and stays disabled until that transaction settles.
The clear of the `.gwei` primary name is the one control that does not wait for the name in the box to be read.
It acts on the `.gwei` primary name your account already shows, which the Reverse tab has read.
So it stays offered while the name box holds a name still waiting to be read.
While a send from this page has not settled, every control that would start another is disabled, the submit above the tabs included, and the name box is frozen with it for the same span, because the name in the box is the name that send was planned from.
That span has two holds: one the page is still waiting on, and one it has stopped waiting on, where reloading the page is how to start again.
The frozen `Read` button carries that same spinner while the page is still waiting on that send.
That spinner states a wait rather than a press of `Read`.
The send the spinner waits on may be one you started from `Approve`, `Renew`, `Save changed records` or a step's `Point`, buttons that draw a spinner of their own.
Once the send settles the box and `Read` are enabled again and the spinner is gone, while a hold the page has stopped waiting on keeps both disabled and draws no spinner.
Every control that draws that spinner asks the same question, so a hold the page has stopped waiting on draws no spinner anywhere on the page: the step controls, `Save changed records` and the primary-name clear keep their own labels, stay disabled, and leave the sentence that states the hold to say why.
The tab that holds the transaction states where that send stands.
Every other tab carries one sentence naming that tab.
The owning tab carries the same sentence when its panel is behind the wallet notice, where that sentence points at the notice instead of naming the tab you are on.
Both sentences state which of the two holds is in place.

A name this page cannot read is refused once, under the name box, and nothing is read: an empty name box, a name the name rules refuse, or a name in neither system.
A refusal that belongs to one tab stays inside that tab, beside the figures it is about, and is stated there alone.

A renewal never transfers the name to you.
Anyone may pay to renew a name in either system, so you can renew one you do not own, and the page tells you who owns it before you do: the owner row prints the owner in full and says whether that owner is your account, as `Owner: You (0x…).` when your account owns the name and `Owner: Someone else (0x…).` otherwise.
An `.eth` renewal is paid from the account that sends it: the contract pulls the quoted USDC from that account.

A `.gwei` name inside its grace period can still be renewed, but its records cannot be written and its primary name cannot be set, and the tab says why.

## Why ENSv1 only

ENS moved to ENSv2 on 27 October 2026, and that migration changed what tooling can rely on.
`.gwei` names belong to GNS, which that migration never touched, and this app deliberately stays with the ENSv1 contracts, because they are what still holds the `.eth` names it renews and edits.
An `.eth` name that ENSv2 holds is refused with one sentence saying this tool is GWEI and ENSv1 only:

- **`.gwei` is a separate system.** `.gwei` names belong to a different set of contracts (GNS), are still renewed with ETH, and have nothing to do with the `.eth` migration or USDC.
- **Registration is closed on ENSv1.** The `.eth` registrar controller that used to register names, at `0x59E16fcCd424Cc24e280Be16E11Bcd56fb0CE547`, was removed by the migration, and its payable `renew` function now reverts.
  This app does not offer registration at all, and cannot: it is not available.
- **Renewal is USDC only, through `ETHRenewerV1`.** Renewals go through the migration's renewal contract, `0x56c447F308F463A01121C41E72b0E7e7557fCb68`, which charges in USDC.
  An ETH payment path for `.eth` names is the obvious expectation and it is not available: the contract takes a payment-token argument, this app passes only USDC, and no ETH path is offered or planned.
- **The renewal price comes from a price oracle, not from this page.** The contract prices a renewal itself when the transaction executes, from a fixed USD price list the price oracle holds, and pulls that price in USDC.
  The page quotes the fee the contract reports and approves exactly it, so a price the contract has moved up to since that quote makes the renewal fail against that allowance — at its dry run before the signature prompt, where the renewal is not sent and costs no gas of its own (an approval the plan sent before it has already spent its gas and left its allowance standing), or on chain after it, where the transaction reverts and the gas is spent — and the name is not renewed either way; the page neither re-quotes the price to approve a larger amount nor retries a renewal that failed that way, and `docs/RESEARCH.md` section 2.2 records the contract's own pricing.
- **The resolver is per name.** `.eth` now resolves through an ENSv2 resolver for some names, so this app asks the registry which resolver a name's own node points at, instead of assuming one address, and it reads and writes the records at that resolver.
  A name whose records your account may not write, and a resolver this app cannot drive, are answered as "Records (edit records)" above states.

## Setup and build

Requirements: Bun 1.3.14 or newer.
No Node.js runtime and no npm are required: everything runs under Bun, which loads TypeScript directly and provides, through its compatibility layer and typed by `@types/node`, the builtin `node:` modules the tests and scripts use — `node:test` and `node:assert/strict` for the suite, and `node:fs`, `node:path`, `node:url`, `node:crypto`, `node:os`, `node:http` and `node:child_process` for the files, paths and processes they drive.
That list is what those files import rather than a closed set: any other `node:` builtin Bun provides reaches a test or a script the same way.
No bundler either.

```sh
bun run setup     # installs dependencies and copies the browser modules into vendor/
bun run build     # compiles to dist/ and injects the import map
bun run serve     # serves dist/ on http://127.0.0.1:4173
```

Open the served page in a browser that has an EIP-1193 wallet (MetaMask, Rabby, Frame, and so on) and switch that wallet to Ethereum mainnet.
`bun run setup` is needed once per checkout; `bun run build` is needed after any source change.
The built `dist/` directory is self-contained and needs neither `node_modules` nor a bundler to run.

`bunfig.toml` sets `frozenLockfile`, so an install here fails rather than rewriting `bun.lock`: to add or update a dependency, run `bun add` or `bun update` with the flag cleared (`--no-frozen-lockfile`), or clear it in `bunfig.toml` deliberately, and commit the updated lockfile with the change.

`dist/` and `vendor/` are build output and are gitignored, so a clean checkout has none of them.
The unit suite is TypeScript, run directly by Bun with no compile step: nothing compiles a test, and no test is ever written into `dist/`.
`bun run build` still comes before `bun run test`, because three unit test files read the built tree rather than the sources — `page-policy.test.ts` compares the policy in `dist/index.html` with the one in `src/index.html`, `specifiers.test.ts` checks the import specifiers of every compiled module under `dist/src/`: that each relative one ends in `.js`, and that none names a `node:` builtin, and `build-output.test.ts` checks the served tree itself: that `dist/` holds only the two files and the two folders the page is served from, that `dist/src/` holds exactly the modules `src/` compiles to, that every one of those modules has a `.js.map` beside it whose `sources` resolve back into `src/` and no map is served without the module and the source behind it, and that every `src` and `href` the page carries resolves to a file inside `dist/`.
`bun run test` therefore needs `dist/` built first: `bun run check` builds it ahead of the unit suite, and `bun run build` on its own puts it there for a bare `bun run test`.
The ordered sequence from a clean checkout is:

```sh
bun run setup
bun run build
bun run test
```

The browser suite adds one step that is not a script and not part of a checkout — `bun x playwright install`, once per machine — and the Tests section below places it in that sequence.
That `bun x` is deliberate where every other use is banned: `test/unit/package-scripts.test.ts` refuses `bun x` inside a `package.json` script, because there it can fetch a tool from the registry and run code `bun.lock` never pinned, while this command downloads the browser binary Playwright launches, which no dependency can pin: `@playwright/test` installs from the lockfile and ships no install or postinstall script that would fetch the binary it launches, so that binary is a download cached outside the checkout.

## Publishing `dist/`

`dist/` is the folder to serve, and publishing is nothing more than serving it: the build writes it directly, and nothing after the build touches it — no copy step between the build and a deployment, no second output folder, no `site/` directory, and no post-processing.
The build itself does copy: it compiles `src/`, copies `src/styles.css` and the vendored tree into `dist/`, and injects the import map, and what it writes there is the whole of what is published.
Nothing in it is developer output.
Its four entries are the whole page:

- `dist/index.html` — the page itself, with its import map injected.
- `dist/styles.css` — the page's stylesheet.
- `dist/src/` — the compiled application modules the page imports, each with a `.js.map` beside it.
- `dist/vendor/` — the vendored third-party code those modules import.

The source maps ship on purpose: each one carries the original TypeScript inline, so a stack trace from the deployed page names a file and a line you can open, and the served tree holds no `.ts` file of its own.
Nothing else gets in — the unit suite is never compiled into `dist/`, and the build's own import map and vendoring metadata are read from the repository rather than published with the page.

Serve that folder whole, with any static file server, with `index.html` as its index document: a bare static server is enough, and it needs no header set by hand and no MIME table extended.
Every module the folder holds is a `.js` file and none is a `.mjs`, because a `.mjs` extension is missing from many a host's MIME table and an ES module answered with anything but a JavaScript type never executes; `scripts/vendor.mjs` therefore serves the one package whose entry is a `.mjs` file, `@adraffy/ens-normalize`, under a `.js` name with its bytes unchanged.
What a plain server derives from the file extension is the whole of what the page needs, and "The page's policy" gives the policy's own reasoning.
Every reference the page makes is relative, so it works at a domain root and under any subpath a host mounts it at.

### What a host must send, and what it may choose

The page asks nothing of a host's headers: its whole policy arrives in its own bytes, as the `<meta>` tag `src/index.html` carries, and whatever a host sends for framing or caching is its own choice, which the page does not depend on.
The one thing a host does have to get right is that a module is answered with a JavaScript content type, which is not a header to configure but what every static file server reads off a `.js` extension, and `.js` is the only extension `dist/` serves a module under.
What ships is `dist/index.html`, `dist/styles.css` and the modules under `dist/src/` and `dist/vendor/`, and every module among them is a `.js` file, so `text/html`, `text/css` and `text/javascript` are the whole of what a host that types files by extension derives for the page.
One limit belongs to the HTML module-script rule rather than to this page: a host that sends no `Content-Type` at all leaves every module script refused with a MIME type of `""`, which no arrangement of files can avoid, and no host that types its files by extension does that.
Framing is allowed rather than refused — a `<meta>` Content-Security-Policy cannot govern who frames the page, because that is a response-header directive, so no byte of this page can refuse a frame, and the page does not try, because an in-app wallet browser legitimately frames dApps — and that is why the page ships no frame-busting JavaScript.
If a deployer adds a `Content-Security-Policy` header anyway, the browser intersects it with the meta policy and the stricter of the two wins for every directive both name, which makes one header the only deployer action that still breaks this page: a header carrying `script-src 'self'` re-breaks every wallet that injects its provider inline, in exactly the half-broken shape "What breaks if you tighten it" below describes.

## The page's policy

### What the page's policy is permissive about

Three directives in the page's own policy are deliberately permissive, and tightening any of them is the easiest way to break this page for most of its users at once: `script-src`, `connect-src`, and `frame-src`.
`script-src` is `'self' 'unsafe-inline' chrome-extension: moz-extension: safari-web-extension:`, and `connect-src` and `frame-src` are both `*`.
Every other directive in the policy is `'self'` or `'none'`.

### Why it is permissive

`script-src` allows `'unsafe-inline'` and the browser extension schemes because a wallet extension injects its EIP-1193 provider into the page's main world as a script element — inline, or served from its own extension origin — and a policy that refuses that script leaves most users with a page that loads, renders, and cannot connect to a wallet at all; a wallet whose provider arrives through a main-world content script would still reach the page, but that is not how most wallets arrive.
A page can load from an extension origin only a resource that extension declares in `web_accessible_resources`, so an extension's internal pages and unlisted files stay unreachable to this page, and any installed extension that declares a script web-accessible can run that script in this page's origin, with this page's access to the wallet: the three schemes are a trust decision about the extensions a visitor has installed, not a narrowing this page controls.

`connect-src` and `frame-src` are permissive for the provider's own traffic rather than for its origin: a provider script the policy admits runs in this page's origin and goes on to make the wallet's own network calls, and some wallets render a signing prompt from a wallet-hosted page in a frame the provider creates, over hosts that differ per wallet and cannot be named in advance, so a policy that blocked either would break signing in wallets this app supports.
`*` in a policy matches network schemes only, so neither directive admits a `chrome-extension:`, `moz-extension:`, or `safari-web-extension:` URL: the extension schemes in `script-src` are what admit the injection itself.
A script that does run here can send what it can read to any host, because `connect-src` is `*`, so `'unsafe-inline'` beside it means the ban on sinks is what keeps such a script from existing rather than anything about where it could send.

### What limits the risk

The limit is a ban rather than the policy: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, a string handed to `setTimeout` or `setInterval`, and a script element built with `document.createElement('script')`, bare or not, are the eight rules banned in `src/`, because `test/unit/inline-script-sinks.test.ts` scans `src/` for them and fails with the file and line, and the project ships no linter to catch them any other way.
The policy refuses `eval`, `new Function` and a string handed to `setTimeout` or `setInterval` on its own: it carries no `'unsafe-eval'`, so such a string does not run even if it reaches one of them, which makes the scan the only enforcement for the four markup sinks and the script-element rule rather than for all eight.
The script-element rule is the one `'unsafe-inline'` makes most directly load-bearing: the element is inert when `createElement` builds it, and the string assigned to its `textContent` or `text` is the inline script the browser runs, which is why the scan reports the bare construction as well as an assignment it can see on that same element, and why the rule sits on the construction — the string that makes the element live can arrive through a `setAttribute` or a wrapped call, through an assignment in another module, or through an `importNode` of an element built elsewhere.
Three of the four markup sinks never write an executable `<script>` element into this document: a script element written by `innerHTML`, `outerHTML` or `insertAdjacentHTML` does not run.
They are still a route to code under this policy, in a nested context: an `<iframe srcdoc>` any of them writes inherits this page's policy container, so an inline script inside the injected frame runs, and a `javascript:` URL that reached an `href` or `src` would execute, while `script-src-attr 'none'` keeps the handler attributes refused.
`document.write` is the most direct of the four: it reparses what it is handed, so a script it writes is parser-inserted and runs in this document rather than in a nested one, which makes its ban the shortest path between a string-splicing bug and code execution.

One directive beside `script-src` is tighter rather than looser: `script-src-attr` is `'none'`, which refuses an inline event-handler attribute and never a `<script>` element, so it cannot refuse a provider script, and the page attaches every listener with `addEventListener` and needs no inline handler.
That directive does not reach `javascript:` URL navigation, though: the inline check for such a URL resolves through `script-src-elem` to `script-src`, which carries `'unsafe-inline'`, so a `javascript:` URL that reached an `href` or `src` would now execute, and no directive blocks that navigation while admitting inline script.
Nothing in `src/` puts one there: nothing in `src/` assigns `location`, `src`, `iframe`, or `srcdoc` from data, and the one `href` the page builds is the anchor in `src/ui/tx-status.ts`, which appends the transaction hash the chain reported to a fixed `https://etherscan.io/tx/` prefix, so the scheme and host are the page's own and the hash is a `Hex` that cannot form a `javascript:` URL.
That anchor carries `rel="noreferrer noopener"` and `target="_blank"`, and its visible text is the sentence `View the transaction hash (0x…) on Etherscan`, followed by an inline external-link icon that is `aria-hidden` and adds nothing to the name, while its `aria-label` is that sentence followed by `, opens in a new tab` and its `title` is `opens in a new tab` alone, so the fact that the link leaves the page is said in the name and on hover rather than in the text you see.
No address the page prints is a link, because an address is one you copy into your wallet rather than a page to open, and no address is shortened either: every one of them is printed whole, as its 42-character checksummed form, so what you copy is what you see.

### What breaks if you tighten it

Tightening `script-src` with a hash, a nonce, or `'strict-dynamic'` breaks wallet connection while leaving the app looking perfectly fine, and the shape that stays silent is the hash or the nonce that still admits the inline import map: a hash or a nonce makes the browser ignore `'unsafe-inline'` for inline checks only and leaves the three extension schemes in place, so it breaks every wallet that injects its provider inline while a wallet that serves its provider from its extension origin keeps working — the page still loads and renders and some wallets still connect, which is the half-breakage that is hardest to diagnose.
A hash or a nonce that does not admit the import map is loud instead: the browser ignores `'unsafe-inline'` once either is present, so the import map is blocked too, and both `test/browser/smoke.spec.ts` and `test/browser/wallet-injection.spec.ts` fail.
`test/unit/page-policy.test.ts` covers both shapes from the directive alone: it pins the whole source list, so it fails on the hash, the nonce, or the `'strict-dynamic'` that did it without needing a browser.
`test/browser/wallet-injection.spec.ts` is the browser's own check of the same break: it installs its violation listener before the page loads, so a refusal the load itself produces is caught, then appends a script element to the built page and fails if the script did not run or the policy reported a violation.
Plainly removing `'unsafe-inline'` is not silent: that also blocks the inline import map, which `test/browser/smoke.spec.ts` reports as a console error and a failed module resolution.

One edit re-tightens script elements without touching that line at all: a `script-src-elem` directive overrides `script-src` for script elements, so as `'self'` it re-breaks every wallet and as `*` or `https:` it admits remote script, and either way the pinned `script-src` line stays as the page writes it, so the policy looks correct while the page either cannot reach a wallet or runs remote script.
`connect-src` and `frame-src` are pinned at `*` by `test/unit/page-policy.test.ts`, so widening or tightening either is a deliberate edit to that file and to `docs/DESIGN.md` ("Page policy"), and neither can execute code in the page, which is `script-src`'s decision alone.

## Tests

The unit suite runs from `test/unit/` under Bun and the browser suite drives the built page in `dist/` with Playwright.
`bun run build` comes first, for the reason "Setup and build" gives.

The browser suite needs one thing the Bun commands do not provide: the Playwright browser binary that `bun x playwright install` downloads, which "Setup and build" above explains no dependency can fetch for a checkout.
The sequence below places that step:

```sh
bun run setup             # once per checkout: installs dependencies and vendors the browser modules
bun x playwright install  # once per machine
bun run typecheck         # the typecheck: covers src/, test/unit/, test/browser/, scripts/check-live.mts, scripts/served-tree.mts and playwright.config.ts
bun run build             # builds dist/, which both suites read
bun run test              # the unit suite (bun test, from the TypeScript in test/unit/)
bun run test:browser      # the browser suite (Playwright, against the built page in dist/)
```

`bun run typecheck` is `tsc -p tsconfig.json --noEmit`, and it is the check that covers `scripts/check-live.mts`, `scripts/served-tree.mts`, `test/browser/`, and `playwright.config.ts`: Bun runs the unit suite without typechecking it, and Playwright transpiles the specs it runs without checking their types, so a type error in any of those surfaces there rather than in a test run, and the served-tree rules are typed parameters rather than remembered ones because `scripts/served-tree.mts` is in that `include`.

`bun run test:browser` owns its own server: `playwright.config.ts` sets `reuseExistingServer: false`, so Playwright starts `bun run serve` on the port it passes rather than adopting one already listening, which means a `bun run serve` left running from a manual look at the page has to be stopped first — otherwise the suite's own server cannot bind the port and the run stops before any test.

`bun run test` is `bun test ./test/unit/`, and two things keep that scope from drifting: `bunfig.toml` sets the `bun test` root to `./test/unit`, so even a bare `bun test` collects the unit suite and never the Playwright specs under `test/browser/` that fail with `Playwright Test did not expect test() to be called here`, and `test/unit/package-scripts.test.ts` pins that scoped command, that test root, and the whole `check` sequence, so a later edit cannot quietly drop or widen a stage.

`bun x playwright install chromium` downloads the one browser `playwright.config.ts` drives, which is what the suite needs.
That cached download — the one "Setup and build" above describes — survives `rm -rf node_modules` and a fresh clone, and needs to run again only after a Playwright version bump.

Skip the download and the browser suite fails at launch rather than at an assertion: every browser test reports `Error: browserType.launch: Executable doesn't exist at …`.
`bun run check` runs the browser suite, so it ends with the same launch failure after a green setup check, typecheck, build and unit suite.
Neither `bun install` nor `bun run setup` mentions the missing browser.

`bun run check` is the setup check, and it installs nothing: its first step runs `bun scripts/setup.mjs --ci-check`, which skips the install, confirms the runtime is Bun at the version `engines.bun` states, proves `package.json` and `bun.lock` agree with a `bun install --frozen-lockfile --dry-run`, and re-vendors the browser modules, and then come the typecheck, the build, the unit suite scoped to `./test/unit/`, and the browser suite, in that order.
On a clean checkout `bun run setup` must have run first, or `bun run check` stops on a missing `node_modules`.
So `bun run setup && bun run check`, with the browser download before the first run, is the whole sequence after a checkout.

Every test runs offline.
The unit suite drives the pure modules, the store and the chain client with a fake wallet provider, and the browser suite drives the built page with a scripted wallet that answers both the reads and the sends — for a `.gwei` name those are the reads and setters of the contract that holds it, called under its own address.
Nothing in the suite touches mainnet, and no test needs a funded account.

The browser suite also holds the layout still, and it states the rule in two halves. One spec reads each of the three tabs at 1280×900, at 1600×900, at 360×640, at 320×640 and at 300×640 while its read is held and again once the answer has landed, and fails if the answer inserted or removed an element — inside a sentence slot too, where the only element it may add is the account span a refusal, a mismatch or a state sentence names — changed any element's class list (the wallet bar's connected line is the one element an answer may restyle, and the comparison names it), changed any element's `role` or `aria-*` attributes, changed any of a control's other attributes but the three a datum travels in (`value`, `disabled` and `aria-invalid`; `aria-describedby` is compared like every other attribute), changed a box between a block and a run of text inside a line, or moved any element's box — every box is measured from the document's own origin, so a change in the wallet bar or the tab strip moves every panel box below it, and nothing may shrink, move sideways or up, or sit anywhere but where the rows above it leave it. On the ordinary path — a normal name's answer in Renew, Reverse or Records — no box may change size at all and the panel must keep its height, so a panel that rearranged itself under you as an answer arrived fails there instead of reaching you. A refusal, a mismatch, a state sentence longer than the ordinary one, or a value of your own that wraps past the line its slot reserved is allowed to take the room it needs, and only inside the slot that states it: that slot is the one box whose size may change, it grows by whole line boxes, and everything above it stays where it was while what is under it moves down by exactly that growth.
A read that fails is one of those cases, and each panel has one: the fault is stated in the region the panel mounted before its round and every value slot and control stays where it was, so nothing but the boxes that state it changes size — one box in Renew and Records, and two in the Reverse panel, which states the fault in the region's first line and its retry in the alert slot below it.
The states where an answer refuses something are cases of their own, because they are the ones a landing used to rearrange, and each of them names the slot it expects to grow: a record read that refuses this account's write keeps the form with its controls disabled and its refusal in the banner slot at the form's head, the Reverse tab's mismatch and its refusal fill slots the panel already held, and a refused renewal decision empties the block's figures in place while its refusal fills the slot at the block's foot.

There is also a developer script that reads real mainnet state for a name and prints what it finds.
It is read-only, it never sends a transaction, and it is not part of the app: it requires its own JSON-RPC endpoint in `--rpc`, because the app itself has none, and it contacts no host that flag does not name.
It runs under Bun straight from `scripts/check-live.mts`, outside the deployable `dist/`, and reads through the app's own chain client and read layer, so `bun run typecheck` checks every field it prints and the snapshot cannot drift from the reads it describes.
A `--from` address adds that account's USDC balance and its record-write answer, then the reverse checks for both systems: `reverseResolve(address)` and `getFullName(tokenId)` on the contract that holds a `.gwei` name, and on the ENSv1 side the registrar's `defaultResolver()`, a `setName` dry run from that address and the `name(bytes32)` at the resolver the registry reports for the address's reverse node, with the primary name each system answers for the account.
Every one of those is an `eth_call` at the round's own block: nothing is signed, nothing is sent, and the dry run costs no gas.

```sh
bun scripts/check-live.mts ens.gwei --from 0xaedc56434676028849627f0b20a32de1a631c840 --rpc <url>
bun scripts/check-live.mts vitalik.eth --rpc <url>
bun scripts/check-live.mts vitalik.eth --from 0xd8da6bf26964af9d7eed9e03e53415d37aa96045 --rpc <url>
```

## Your wallet

Your wallet is the app's only connection to Ethereum.
Every expiry, price, balance, allowance, resolver, record value, block header, dry run, receipt, and nonce is read by asking the wallet's own node, and every transaction is signed by the wallet.
There is no endpoint to configure, no default endpoint to fall back on, and nothing stored in your browser.

That has one consequence you will notice immediately: with no wallet connected, there is nothing to read.
Submit a name and the tabs say so and stay inert rather than showing an error or a stale number, and the name box still takes a name and keeps it without a tab reading it.
The wallet must also be on Ethereum mainnet (chain ID 1) — on any other chain the app reports the wrong network and reads nothing, because every address it uses belongs to mainnet.

The app asks your wallet for three kinds of thing: connect and report accounts and chain changes, sign the transactions you asked for, and answer chain reads.
It never asks for a seed phrase or a private key, and it never asks you to sign a message.

## Supported coins

Address records cover Ethereum (60), Bitcoin (0), Litecoin (2), Dogecoin (3) and Solana (501) out of the box, plus any other SLIP-44 coin type you add by number.
The Ethereum row is always on the form; another coin's row appears only when the record the read fetched holds a value, or when you add that row yourself, so a name holding nothing but an Ethereum address is not offered four empty rows to fill in.
A row you added stays on screen while it is empty, because the row is what you asked for, and a row you empty keeps its place until the clear is written.
A name whose records you may not write is shown the same rows, read-only, with each row's value alone and no line for a record that holds nothing.

Text records cover description, URL, email, Twitter/X, GitHub and avatar out of the box, plus any other key you add.
A content hash accepts a bare CID as well as `ipfs://`, `ipns://` and `bzz://` URIs — `swarm://` is accepted as another name for `bzz://` — and still accepts the stored value as `0x`-prefixed bytes, stores the bytes the record holds, and shows you the value those bytes name: the CID as `ipfs://…`, `ipns://…` or `bzz://…`, and an `ipns://` value whose body is a domain name as `ipns://<domain>`, which is also how you enter it.
A content hash is compared by the content its bytes name rather than by the bytes themselves, so pasting the CID a record already holds is no change and sends nothing, and a resolver holding a second encoding of one CID is not rewritten either.
For a content hash the `On chain: ` line appears only under a box whose contents differ from the record, because that box already shows what its hint would say, and it always appears for a value this app cannot read.

A `.gwei` name uses the same coin table, the same text keys and the same content hash.
Its records live in the contract that holds the name, which has no registry and no resolver to point at, so the editor reads and writes them there.
The Ethereum row of a `.gwei` name starts empty when the contract answers the name's own owner, because that is the getter's fallback rather than an address the name stores: type a different one and it is written as the record.

## Non-goals

- ENSv2: the app reads and writes GNS and ENSv1 alone.
  It reads one thing from ENSv2 — a `.eth` name's own `.eth` registry status — and the Renew (renew a name), Reverse (primary name) and Records (edit records) tabs each make that one read for an `.eth` name they are given, so a name that registry already holds is refused with one sentence saying this tool is GWEI and ENSv1 only.
  A primary-name write asks the registry once more immediately before it signs, so a name that migrated between that tab's read and the click is refused at the click; nothing re-reads the status before a renewal or a record write that is already queued is sent.
  Nothing else of ENSv2 is resolved, read or written.
- Registering a name in either system: this app offers no `.gwei` registration, and `.eth` registration is closed on ENSv1 (see above).
- Renewing subnames such as `sub.name.gwei` or `sub.name.eth`; renewal here is for second-level names only.
- Wrapping or unwrapping names.
- Paying for `.eth` renewals in ETH.
- Setting a resolver: the records are read and written at the resolver the registry reports for a name's node, and a name's own resolver is never changed.
- Finding names you own. Anything that lists your names needs an index or a scan of history that a wallet's node does not serve, so this app requires you to type the name you mean.
  It is the one trade this app makes on purpose: it depends on nothing but access to Ethereum state through your wallet.
- A subgraph, an indexer, a backend, or a third-party host of any kind. The primary-name reads ask your wallet's node and no gateway, and nothing here falls back to one.
- Wallet connectors beyond the wallet your browser injects.
- Any network other than Ethereum mainnet, and any language other than English.
