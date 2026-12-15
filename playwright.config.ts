import { defineConfig, devices } from '@playwright/test'

// The port the browser suite serves and drives the built page on, named once so the server command and the base URL cannot drift apart: `bun run serve` starts what `scripts/serve.mjs` serves, and the port it listens on is passed to it here rather than taken from the default that script falls back to for a manual run.
export const PORT = 4173
const BASE_URL = `http://127.0.0.1:${PORT}`

export default defineConfig({
	testDir: './test/browser',
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	retries: 0,
	workers: 1,
	reporter: [['list']],
	use: {
		baseURL: BASE_URL,
		trace: 'retain-on-failure',
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] },
		},
	],
	webServer: {
		command: 'bun run serve',
		env: { PORT: String(PORT) },
		url: `${BASE_URL}/`,
		// Never reused, because the suite asserts what the dev server's own response carries as well as what the page renders — `test/browser/smoke.spec.ts` requires that response to carry no `content-security-policy` and no `x-frame-options` — and a server this repo did not start would answer for those headers instead: a foreign listener on the port fails the run with Playwright naming it, which is the one outcome that cannot pass the suite against the wrong server.
		reuseExistingServer: false,
		timeout: 30_000,
	},
})
