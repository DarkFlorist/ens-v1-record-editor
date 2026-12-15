import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { AppActions } from '../app/actions.js'
import { sendSlotHold, showsTabArea, shownConnectedName } from '../app/state.js'
import type { State } from '../app/state.js'
import { viewNameEntry } from './name-entry.js'
import { viewTabs } from './tabs.js'
import { viewWalletBar } from './wallet-bar.js'

// One wallet bar, one name entry and three tabs: the entry is above the strip because the name it holds is what every tab reads, and the strip renders the one panel that is selected.
// The tab area is the store's decision and this module only places it: `showsTabArea` answers whether a name has been submitted or a transaction is anything but idle, so the heading, the wallet bar and the entry stay where they are while the strip, the panel and the notices are absent until a read is asked for — and they stay gone after a wallet move that empties the box, unless a flow still holds the send slot and its notice has something to say there.
export function viewShell(state: State, actions: AppActions): VNode<State> {
	return h<State>('main', { class: 'app' }, [
		h<State>('h1', { class: 'app__title' }, text('GWEI and ENSv1 renewer and record editor')),
		viewWalletBar(state.wallet, shownConnectedName(state.connectedName), actions),
		viewNameEntry({
			value: state.nameEntry.draft,
			onInput: actions.nameChanged,
			onSubmit: actions.nameSubmitted,
			onKeyDown: actions.nameEntryKeyPressed,
			error: state.nameEntry.error,
			sendSlot: sendSlotHold(state.tx),
		}),
		showsTabArea(state) ? viewTabs(state, actions) : null,
	])
}
