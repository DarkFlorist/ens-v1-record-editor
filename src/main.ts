import { app } from 'hyperapp'
import type { Dispatch, Subscription } from 'hyperapp'
import { createChainClient } from './chain/chain-client.js'
import { createActions } from './app/actions.js'
import { createInitialState } from './app/state.js'
import type { State } from './app/state.js'
import { parseInjectedProvider } from './wallet/eip1193.js'
import type { InjectedProvider } from './wallet/eip1193.js'
import { createProviderPorts } from './wallet/provider-ports.js'
import { NAME_ENTRY_INPUT_ID } from './ui/name-entry.js'
import { viewShell } from './ui/shell.js'
import { tabElementId } from './ui/tabs.js'

// The composition root: the only module that reads a browser global.

const mount = document.getElementById('app')
if (mount === null) throw new Error('src/index.html is missing the #app mount node')

const injected = parseInjectedProvider(Reflect.get(window, 'ethereum'))

const actions = createActions({
	createChainClient: (provider) => createChainClient({ provider, setTimer: startTimer }),
	createPorts: (options) => createProviderPorts({ ...options, setTimer: startTimer, sleep }),
	focusTab: (tab) => document.getElementById(tabElementId(tab))?.focus(),
	// A control removed with the tab area, or with the panel body a gate replaces, takes the reader's focus with it, and the browser answers that by putting focus on the page body: that is the one case this moves focus itself, and it is read from the document because it is a fact about the page rather than about the store's state.
	// The read waits for the frame the render happens in, because hyperapp patches the DOM from an animation frame that is already queued when this effect runs: before that frame the focused control is still on the page, and the store's check would see it and stand down.
	focusNameEntry: () => {
		window.requestAnimationFrame(() => {
			if (document.activeElement !== null && document.activeElement !== document.body) return
			document.getElementById(NAME_ENTRY_INPUT_ID)?.focus()
		})
	},
})

function startTimer(millis: number, onElapsed: () => void): () => void {
	const handle = window.setTimeout(onElapsed, millis)
	return () => {
		window.clearTimeout(handle)
	}
}

async function sleep(millis: number): Promise<void> {
	return new Promise((resolve) => {
		window.setTimeout(resolve, millis)
	})
}

// Browser-pushed wallet events only: polling and request sequencing belong to the flow that owns them.
const providerEvents = (dispatch: Dispatch<State>, provider: InjectedProvider): (() => void) => {
	const onAccountsChanged = (payload: unknown): void => {
		dispatch(actions.accountsChanged, payload)
	}
	const onChainChanged = (payload: unknown): void => {
		dispatch(actions.chainChanged, payload)
	}
	const onDisconnect = (): void => {
		dispatch(actions.walletDisconnected)
	}

	provider.on('accountsChanged', onAccountsChanged)
	provider.on('chainChanged', onChainChanged)
	provider.on('disconnect', onDisconnect)

	return () => {
		provider.removeListener('accountsChanged', onAccountsChanged)
		provider.removeListener('chainChanged', onChainChanged)
		provider.removeListener('disconnect', onDisconnect)
	}
}

const subscriptions = (state: State): readonly (false | Subscription<State>)[] => {
	if (state.provider === null) return []
	return [[providerEvents, state.provider]]
}

app({
	init: createInitialState({ injected }),
	view: (state) => viewShell(state, actions),
	node: mount,
	subscriptions,
})
