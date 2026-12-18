# Design — GWEI and ENSv1 renewer and record editor

## Goals

The app is one static page that reads GNS and ENSv1 state, builds transactions, and sends them through an injected EIP-1193 wallet.
There is no server, no backend, and no indexer, so the served folder is the whole deployment.

- **Wallet-only chain access.** Every read, dry run, send, and receipt is one request to the node the connected wallet uses, and the app carries no endpoint of its own: no default, no configuration, and no persisted choice.
- **GNS and ENSv1 only.** One ENSv2 read refuses a `.eth` name the migration holds, and nothing else in the app knows ENSv2.
- **No bundler and no runtime dependency outside the vendored set.** Plain `tsc` to browser ESM, one renderer, and the third-party code the page loads comes from `vendor/`.
- **One name at a time.** The Renew and Records tabs act on the one shared name, and every transaction they build belongs to that name alone; the Reverse tab reads the connected account's primary name in both systems and offers the `.gwei` clear whatever the entry holds.
- **One render skeleton per panel.** Every panel keeps the same elements before and after an answer, so a landing fills slots rather than moving the page under the reader.

## Design strategy

Dependencies point downward through a fixed chain of tiers, stated once in `docs/STYLE.md` §3.
The strategy keeps every effectful edge outside the logic that decides what a transaction writes, so that logic can be tested with no wallet, no network, and no clock.

- **Pure core, effectful edges.** Deterministic logic sits in the pure tiers, and every effect arrives through an injected port.
- **One store, pure actions, pure views.** One store holds the page state, its actions are synchronous transitions, and its views read the state they are handed.
- **Per-flow epochs.** One flow's late answer cannot overwrite another's state.
- **One block per read.** Every figure a read collects comes from one block.
- **One error channel.** Failure reaches a reader as one typed kind.
- **A send is planned from the printed figures.**
- **Every step is dry-run first.** A step is simulated before its signature prompt and waited on under a bounded timeout.

## Page policy

The page carries its whole Content-Security-Policy as one `<meta>` tag, and the build copies it into the served folder unchanged, so a host configures no headers and the policy edited in the source is the policy the browser enforces.
`'unsafe-eval'` is absent.
Framing is allowed: a `<meta>` policy cannot refuse a frame, because that is a response-header directive, and an in-app wallet browser legitimately frames dApps.
A host `Content-Security-Policy` header is the one deployer action that can break the page, since the browser intersects the header with the meta policy and the stricter of the two wins for every directive both name.
With `script-src` permissive because a wallet injects its provider inline, the guard the policy cannot provide is the ban on markup and script sinks in `docs/STYLE.md` §12, which keeps a string from becoming executable markup in the first place.

## Repository layout and workflow

The committed tree, one line per top-level entry:

- `src/` — the app's TypeScript modules, its one stylesheet, and the page's `index.html` with its policy.
- `test/` — `test/unit/` under `bun test` and `test/browser/` under Playwright, which drives the built page with a scripted wallet.
- `scripts/` — the Bun scripts behind the `package.json` commands, including `vendor.mjs`, which `setup.mjs` runs to copy the browser modules out of `node_modules/` into `vendor/`, the read-only `check-live.mts` developer script, and `served-tree.mts`, the shared helper that the build, the dev server, and five unit files all read for its served-tree rules.
- `docs/` — this document and the repository style guide.
- `README.md` — usage, for a reader who is not a contributor.
- `package.json` — the dependency set and the scripts behind the workflow's `bun run` commands.
- `bun.lock` — the pinned dependency tree.
- `bunfig.toml` — Bun configuration, including the test root that keeps a bare `bun test` on the unit suite.
- `tsconfig.json` — the typecheck program, which emits nothing.
- `tsconfig.build.json` — the one emit config, which writes `dist/`.
- `playwright.config.ts` — the browser suite's single project.
- `.editorconfig` — the repository's formatting settings.
- `.gitignore` — the generated folders and `.DS_Store`.
- `LICENSE` — the Unlicense.

Generated and gitignored: `node_modules/`, `vendor/`, `dist/`, `test-results/`, `playwright-report/`, and `blob-report/`.
`vendor/` holds the browser modules the page loads, copied from `node_modules/` by `bun run setup`, and `dist/` is the deployable output a host serves.

The command sequence a contributor runs:

```sh
bun run setup         # installs dependencies and copies the browser modules into vendor/
bun run typecheck     # type-checks src/, both suites, two of the scripts, and playwright.config.ts
bun run build         # writes the served folder dist/
bun run test          # the unit suite, under Bun
bun run test:browser  # the browser suite, against the built page
```

`bun run build` comes before `bun run test` because some unit tests read `dist/` rather than the sources, so a `dist/` left from before an edit fails the suite instead of passing it.
`bun run check` runs the whole sequence in order: the setup check, the typecheck, the build, the unit suite, and the browser suite.
`bun scripts/check-live.mts [<name>] [--from <addr>] --rpc <url>` runs the app's own read modules against a node named on the command line and prints each answer; the name defaults to `vitalik.eth`.
