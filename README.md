# GWEI and ENSv1 renewer and record editor

## What this does

This app renews `.gwei` and `.eth` names, edits their records, and sets the primary name your account shows, on Ethereum mainnet and from your own wallet.
It is one static page: no sign-in, no server, no backend, no data collected.
Type a name and read it: Renew and Records act on that one name, so what is on screen is what a transaction writes, while Reverse reads your account's primary name in each system and can clear the `.gwei` one whatever name is entered.

## Features

- **Renew (renew a name).** Renews a `.gwei` name in ETH or an `.eth` name in USDC for a period of one to ten years.
- **Reverse (primary name).** Shows your account's primary name in each system, `.gwei` first, sets one in either system, and clears the `.gwei` one.
- **Records (edit records).** Shows the records a name holds and saves only the rows you changed: one transaction per changed record, none if nothing changed.
- **Coin, text, and content-hash records.** Address records for Ethereum, Bitcoin, Litecoin, Dogecoin, and Solana plus any coin type you add by number; text records for description, URL, email, Twitter/X, GitHub, and avatar plus any key you add; and one content hash.

## Privacy

- No server, just a static website.
- Your wallet is this app's only connection to Ethereum.
- Your wallet has to be on Ethereum mainnet.
- Nothing is stored in your browser.

## Non-goals

- ENSv2, beyond the one "already migrated to ENSv2" check.
- Registration in either system, and renewal of subnames: only second-level names are renewable.
- Wrapping or unwrapping a name, setting a resolver, or paying for an `.eth` renewal in ETH.
- Finding names you own: you type the name you want to modify.
- No backend, indexer, or gateway; no wallet connector beyond the one your browser injects; no network other than Ethereum mainnet; no language other than English.

## Why ENSv1 only

The developers of ENS decided to drop support for management of ENSv1 names from their official tooling when ENSv2 launched.
Users who wish to stay on ENSv1 may do so by using this tool, which is permissionless and doesn't require any backend server component.
If you want to use ENSv2, you may use their official tooling or find someone who has built an immutable/permissionless tooling for it.

## Setup

```sh
bun run setup     # installs dependencies and copies the browser modules into vendor/
bun run build     # compiles the sources to dist/ and injects the import map
bun run serve     # serves dist/ on http://127.0.0.1:4173/
```

`dist/` is the folder to serve: you may serve it from any static file server (e.g., IPFS)
`dist/` and `vendor/` are gitignored, so a clean checkout has neither: `bun run setup` writes `vendor/`, and `bun run build` writes `dist/` and copies the vendored modules into it.

## Tests

```sh
bun run typecheck     # type-checks src/, both suites, two of the scripts, and playwright.config.ts
bun run build         # builds dist/, which both suites read
bun run test          # the unit suite, under Bun
bun run test:browser  # the browser suite, against the built page
bun run check         # every stage in order, after bun run setup
```

`bun run test:browser` needs `bun x playwright install chromium` once per machine; both suites run offline: the browser suite against the fake wallet in `test/browser/harness.ts`, the unit suite against injected provider doubles and scripted chain answers.
`bun scripts/check-live.mts [<name>] [--from <addr>] --rpc <url>` is a read-only developer script that prints what mainnet says about a name; it sends nothing and needs an Ethereum RPC URL.
