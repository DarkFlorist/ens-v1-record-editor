import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VNode } from 'hyperapp'
import { createActions } from '../../src/app/actions.js'
import { createInitialState, describeReceiptTimeout, SEND_SLOT_HELD_CLAUSE } from '../../src/app/state.js'
import type { RetainedSend, RetainedSubject, RenewalRead, RenewalStep, SettledTxStatus, State, TxState } from '../../src/app/state.js'
import { toAppError } from '../../src/errors.js'
import type { AppError } from '../../src/errors.js'
import { CHAIN_ID } from '../../src/ens/addresses.js'
import type { Address, Hex } from '../../src/ens/addresses.js'
import { ethRecordStore } from '../../src/ens/record-store.js'
import type { EthNameStatus, GweiNameStatus } from '../../src/ens/reads.js'
import { namehash } from '../../src/ens/names.js'
import { SECONDS_PER_RENEWAL_YEAR } from '../../src/tx/build.js'
import { toWalletError } from '../../src/wallet/eip1193.js'
import type { InjectedProvider } from '../../src/wallet/eip1193.js'
import { formatAddress } from '../../src/ui/address.js'
import { viewRecords } from '../../src/ui/records.js'
import { viewPrimaryName } from '../../src/ui/primary-name.js'
import { viewRenewal } from '../../src/ui/renewal.js'
import { TX_NOTHING_SENT, TX_NOTHING_SENT_UNCHARGED, TX_PENDING, TX_RENEWAL_CONFIRMED, TX_RENEWAL_UNCONFIRMED, TX_SEND_UNREPORTED, txUnconfirmedText, viewRetainedSend } from '../../src/ui/tx-status.js'
import type { ElementVNode } from './vnode-tree.js'
import { attributeOf, childElements, elementTree, elementsWhere, inlineText, isElement, isText, nextState, renderedText } from './vnode-tree.js'

// The cases pin the words a user reads rather than the division the implementation makes, so a bound that moved shows up here as changed copy instead of passing on both sides of the same expression.
// The panel is rendered rather than inspected: what a reader sees is the sentence, so a panel that kept a copy of its own would have to keep this copy exactly to pass.

const WALLET: Address = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const OWNER: Address = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const HASH: Hex = `0x${'11'.repeat(32)}`
const SECOND_HASH: Hex = `0x${'22'.repeat(32)}`
const BLOCK_NUMBER = 26_428_172n
const NOW = 1_794_839_087n
const EXPIRY = 2_463_182_776n
const USDC_BALANCE_UNITS = 20_000_000n
const GWEI_FEE_WEI = 50_000_000_000_000_000n
const GWEI_BALANCE_WEI = 1_000_000_000_000_000_000n
// The clause every sentence about a standing allowance carries, and the figures that separate the statement a receipt confirmed from the one a missing receipt only hedges: the allowance stands for the reader's own next renewal, so no sentence names a contract.
const ALLOWANCE_CLAIM = 'standing for your next renewal'
const ALLOWANCE_CONFIRMED = `an allowance for the quoted amount is now ${ALLOWANCE_CLAIM}`
const ALLOWANCE_HEDGED = `an allowance for the quoted amount is ${ALLOWANCE_CLAIM}`

// The wait a render states whose own sentence says the wallet answered: the send alone holds the slot there, so the closing sentence names no prompt the sentence above it has just said was answered.
const READ_HELD_BY_SEND_ONLY = 'The read cannot start while a send from this page is in progress.'

// The wait a render states for a hold that covers both a send in progress and one the page has stopped waiting on: the sentence names the hold rather than a wait that may have ended, and the reload is the last thing it says.
const READ_HELD_BY_HELD_SLOT = `The read cannot start ${SEND_SLOT_HELD_CLAUSE}.`

// Rendering a panel never dispatches, so the two dependency factories fail loudly instead of standing in for a chain or a wallet.
const actions = createActions({
	focusTab: () => undefined,
	focusNameEntry: () => undefined,
	createChainClient: () => {
		throw new Error('rendering a panel never reaches the chain client')
	},
	createPorts: () => {
		throw new Error('rendering a panel never reaches the transaction executor')
	},
})

function fakeProvider(): InjectedProvider {
	return {
		request: async () => [],
		on: () => undefined,
		removeListener: () => undefined,
	}
}

function ethInfo(): EthNameStatus {
	return {
		name: 'vitalik.eth',
		node: namehash('vitalik.eth'),
		label: 'vitalik',
		tokenId: 1n,
		expiry: EXPIRY,
		state: { status: 'active' },
		clock: { blockNumber: BLOCK_NUMBER, timestampSeconds: NOW },
		gracePeriodSeconds: 7_776_001n,
		remainingUntilExpirySeconds: EXPIRY - NOW,
		remainingGracePeriodSeconds: 0n,
		isRenewable: true,
		ownership: { owner: OWNER, isWrapped: false },
		quote: { name: 'vitalik.eth', durationSeconds: SECONDS_PER_RENEWAL_YEAR, quoteUnits: 8_000_021n, blockNumber: BLOCK_NUMBER },
	}
}

function gweiInfo(): GweiNameStatus {
	return {
		name: 'ens.gwei',
		label: 'ens',
		labelByteLength: 3,
		tokenId: 1n,
		expiry: EXPIRY,
		state: { status: 'active' },
		clock: { blockNumber: BLOCK_NUMBER, timestampSeconds: NOW },
		gracePeriodSeconds: 7_776_000n,
		remainingUntilExpirySeconds: EXPIRY - NOW,
		remainingGracePeriodSeconds: 0n,
		feeWei: GWEI_FEE_WEI,
		owner: OWNER,
	}
}

function connectedState(): State {
	return {
		...createInitialState({ injected: { status: 'available', provider: fakeProvider() } }),
		wallet: { status: 'connected', epoch: 1, account: WALLET, chainId: CHAIN_ID },
	}
}

function withEthRead(state: State, answer: Extract<RenewalRead, { status: 'loaded' }>['answer']): State {
	return { ...state, renewal: { ...state.renewal, subject: { name: 'vitalik.eth', system: 'eth' }, read: { status: 'loaded', blockNumber: BLOCK_NUMBER, answer } } }
}

function ethState(tx: TxState, lastSettled: RetainedSend | null = null, lastChange: RenewalStep = 'approve'): State {
	const state = withEthRead(connectedState(), { kind: 'eth', info: ethInfo(), usdc: { balanceUnits: USDC_BALANCE_UNITS, allowanceUnits: USDC_BALANCE_UNITS } })
	return { ...state, renewal: { ...state.renewal, lastChange }, tx, lastSettled }
}

// The same loaded `.eth` read with a USDC allowance of its own, which is what a refusal resting on the standing grant is read from: the press is named separately, because it is the store's record and not the chain's.
function ethStateWithAllowance(allowanceUnits: bigint, tx: TxState, lastChange: RenewalStep = 'approve'): State {
	const state = withEthRead(connectedState(), { kind: 'eth', info: ethInfo(), usdc: { balanceUnits: USDC_BALANCE_UNITS, allowanceUnits } })
	return { ...state, renewal: { ...state.renewal, lastChange }, tx }
}

function gweiState(tx: TxState): State {
	const state = withGweiRead(connectedState(), { status: 'loaded', blockNumber: BLOCK_NUMBER, answer: { kind: 'gwei', info: gweiInfo(), balanceWei: GWEI_BALANCE_WEI } })
	return { ...state, tx }
}

function withGweiRead(state: State, read: RenewalRead): State {
	return { ...state, renewal: { ...state.renewal, subject: { name: 'ens.gwei', system: 'gwei' }, read } }
}

// The record editor at a settlement's instant: the flow's outcome beside the read the settlement started in place of the one the save was planned from, and the queue the save was written through.
function recordsTxState(tx: TxState, read: State['records']['read'], saveOrder: State['records']['saveOrder'] = []): State {
	const state = connectedState()
	return { ...state, records: { ...state.records, name: 'vitalik.eth', read, saveOrder }, tx }
}

test('the receipt timeout phrase is the executor bound in whole minutes', () => {
	assert.equal(describeReceiptTimeout(), '5 minutes')
})

// A bound that is not a whole number of minutes is stated as the minutes and seconds it is, and one minute is not "1 minutes": the phrase is copy a user reads, so the plural is the sentence's business rather than the caller's.
test('a receipt bound that is not a whole number of minutes is stated honestly', () => {
	assert.equal(describeReceiptTimeout(60_000), '1 minute')
	assert.equal(describeReceiptTimeout(90_000), '1 minute 30 seconds')
	assert.equal(describeReceiptTimeout(30_000), '30 seconds')
	assert.equal(describeReceiptTimeout(1_000), '1 second')
})

test('the unconfirmed sentence states the bound and the clause the flow supplies', () => {
	const sentence = txUnconfirmedText('the records were not saved')
	assert.equal(sentence, `No confirmed receipt within ${describeReceiptTimeout()}, so the records were not saved. Nothing more will be sent. Check the transaction before trying again.`)
	assert.ok(TX_RENEWAL_UNCONFIRMED.includes(describeReceiptTimeout()))
	assert.match(TX_RENEWAL_UNCONFIRMED, /Check the transaction before trying again\.$/)
})

test('the renewal panel shows the shared pending sentence while either flow runs', () => {
	const eth = renderedText(viewRenewal(ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }), actions))
	const gwei = renderedText(viewRenewal(gweiState({ status: 'pending', epoch: 2, flow: 'gwei', sentSteps: [] }), actions))

	assert.ok(eth.includes(TX_PENDING))
	assert.ok(gwei.includes(TX_PENDING))
})

// A read that failed states its own sentence beside the name it read, and asks for no press the page has not offered: the panel holds no second sentence about a read that has already answered.
test('the renewal panel states a failed read in its own sentence and asks for no read', () => {
	const refused: State = {
		...connectedState(),
		renewal: {
			...connectedState().renewal,
			subject: { name: 'vitalik.eth', system: 'eth' },
			read: { status: 'failed', error: { kind: 'input', field: 'name', message: 'You cannot renew or change vitalik.eth: it has moved to ENSv2 and is managed there. This app only reads and writes ENSv1 and .gwei names.' } },
		},
	}
	const rendered = renderedText(viewRenewal(refused, actions))
	assert.ok(rendered.includes('has moved to ENSv2'))
	assert.ok(!rendered.includes('The name in the name box has not been read, so there is no renewal for it.'), 'the read answered with its own refusal, so no line may ask for it to be read')
})

test('the renewal panel shows the shared confirmation once the renewal lands', () => {
	const eth = renderedText(viewRenewal(ethState({ status: 'confirmed', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['other'] }, null, 'renew'), actions))
	const gwei = renderedText(viewRenewal(gweiState({ status: 'confirmed', epoch: 2, flow: 'gwei', hashes: [HASH], sentSteps: ['other'] }), actions))

	assert.equal(TX_RENEWAL_CONFIRMED, 'Renewal confirmed.')
	assert.ok(eth.includes(TX_RENEWAL_CONFIRMED))
	assert.ok(gwei.includes(TX_RENEWAL_CONFIRMED))
	assert.ok(eth.includes(HASH))
})

// The first press is the approval, and its confirmation names that transaction and nothing else: the renewal it makes possible is the next step on the list, never something this page sent.
test('a confirmed approval names the approval and claims no renewal', () => {
	const rendered = renderedText(viewRenewal(ethState({ status: 'confirmed', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['approval'] }, null, 'approve'), actions))

	assert.ok(rendered.includes('USDC approval confirmed.'))
	assert.ok(rendered.includes(HASH))
	assert.ok(!rendered.includes(TX_RENEWAL_CONFIRMED))
	assert.ok(!rendered.includes('may still be mined'))
})

// A flow the store stopped while its signature prompt was unanswered is not a flow with a transaction on its way to being mined: the wallet never answered, so the panel says what is known — it cannot tell whether the wallet will send it — and names reloading the page as the way to start again.
test('a supersede while a signature prompt is unanswered never claims a transaction may be mined', () => {
	const unanswered: TxState = { status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: [], stepsWhenPromptUnanswered: 0 }
	const stopped = nextState(actions.accountsChanged(ethState(unanswered), [OWNER]))
	assert.deepEqual(stopped.tx, { status: 'stopping', epoch: 3, flow: 'eth', cause: 'wallet', stoppedEpoch: 2, awaiting: 'signature', sentSteps: [] })

	const rendered = renderedText(viewRenewal(stopped, actions))
	assert.ok(rendered.includes('Your wallet changed account while this page was waiting for you to approve a transaction, so whether it will still send that transaction is unknown.'))
	assert.ok(rendered.includes('Reload this page to start again'))
	assert.ok(!rendered.includes('may still be mined'))
})

test('a supersede after the wallet returned a hash says the transaction may still be mined', () => {
	const state = ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }, null, 'renew')
	const sent = actions.txStepSent(state, { epoch: 2, steps: ['other'] })
	assert.deepEqual(sent.tx.status === 'pending' ? sent.tx.sentSteps : null, ['other'])

	const stopped = nextState(actions.accountsChanged(sent, [OWNER]))
	const rendered = renderedText(viewRenewal(stopped, actions))
	assert.ok(rendered.includes('Your wallet changed account while this transaction was in progress'))
	assert.ok(rendered.includes('A transaction it already sent may still be mined'))
	assert.ok(rendered.includes(`A transaction it already sent may still be mined. ${READ_HELD_BY_HELD_SLOT} Reload this page to start again.`))
	assert.ok(rendered.trimEnd().endsWith('Reload this page to start again.'), 'the reload is the last thing the panel says, so no sentence follows it')
	assert.ok(!rendered.includes(READ_HELD_BY_SEND_ONLY), 'the page has stopped waiting on the send, so the read may not be told a send is in progress')
	assert.ok(!rendered.includes('never answered that request'))
})

// A flow that was still reading, re-quoting, or dry-running handed the wallet nothing, and the store was told nothing: `pending` alone is not evidence of a transaction, so the panel says the submission status is unknown instead of inventing one.
test('a supersede while nothing has been handed to the wallet claims no transaction and names reloading', () => {
	const pending: TxState = { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }
	const stopped = nextState(actions.accountsChanged(ethState(pending), [OWNER]))

	const rendered = renderedText(viewRenewal(stopped, actions))
	assert.ok(rendered.includes('Your wallet changed account while this transaction was in progress, so whether a transaction reached your wallet is unknown.'))
	assert.ok(rendered.includes('Reload this page to start again'))
	assert.ok(!rendered.includes('may still be mined'))
	assert.ok(!rendered.includes('never answered that request'))
})

test('a hash reported for a flow the store has moved past is dropped', () => {
	const pending: TxState = { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }
	const stopped = nextState(actions.accountsChanged(ethState(pending), [OWNER]))
	assert.equal(actions.txStepSent(stopped, { epoch: pending.epoch, steps: ['other'] }), stopped)
})

// The state a reverted transaction settles in, reached the way the app reaches it: the one step the press sent is recorded as the wallet answers, and the settlement then starts the re-read the panel renders beside the outcome.
// The read is `loading` at that instant, which is exactly why the attribution may not be taken from it.
function settledRevertState(lastChange: RenewalStep, hashes: readonly Hex[], reason: string | null): State {
	const pending: TxState = { status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }
	const reported = nextState(actions.txStepSent(ethState(pending, null, lastChange), { epoch: 2, steps: [lastChange === 'approve' ? 'approval' : 'other'] }))
	return nextState(actions.renewalSettled(reported, { epoch: 2, flow: 'eth', outcome: { status: 'reverted', hashes, reason }, unreportedStep: null }))
}

// A reverted approval granted no allowance, and the sentence says so from the press the store recorded: the settlement has already replaced the prices on screen with a re-read, so nothing here may be attributed from them.
test('a revert at the loading instant is attributed to the approval the flow submitted', () => {
	const state = settledRevertState('approve', [HASH], 'ERC20: approve failed')
	assert.deepEqual(state.renewal.read, { status: 'loading' }, 'the settlement starts a re-read, so no price is on screen')

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('The USDC approval reverted on chain: ERC20: approve failed.'))
	assert.ok(rendered.includes('its gas was consumed and no allowance was granted'))
	assert.ok(!rendered.includes('The renewal reverted on chain'))
	assert.ok(!rendered.includes('no renewal took effect'))
})

test('a revert at the loading instant is attributed to the renewal the flow submitted', () => {
	const state = settledRevertState('renew', [HASH], 'ERC20: transfer amount exceeds allowance')
	assert.deepEqual(state.renewal.read, { status: 'loading' }, 'the settlement starts a re-read, so no price is on screen')

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('The renewal reverted on chain: ERC20: transfer amount exceeds allowance.'))
	assert.ok(rendered.includes('its gas was consumed and no renewal took effect'))
	assert.ok(!rendered.includes('The USDC approval reverted on chain'))
})

// A reverted approval leaves no allowance standing, so no sentence about one may appear beside it: the approval is the only transaction that press sent.
test('a reverted approval claims no standing allowance', () => {
	const rendered = renderedText(viewRenewal(settledRevertState('approve', [HASH], 'ERC20: approve failed'), actions))

	assert.ok(rendered.includes('The USDC approval reverted on chain'))
	assert.ok(!rendered.includes(ALLOWANCE_CLAIM), 'a reverted approval granted nothing, so no allowance may be claimed')
	assert.ok(!rendered.includes('no renewal took effect'), 'no renewal was sent by this press')
})

test('a reverted renewal claims no standing allowance', () => {
	const rendered = renderedText(viewRenewal(settledRevertState('renew', [HASH], 'ERC20: transfer amount exceeds allowance'), actions))

	assert.ok(rendered.includes('The renewal reverted on chain: ERC20: transfer amount exceeds allowance.'))
	assert.ok(rendered.includes('its gas was consumed and no renewal took effect'))
	assert.ok(!rendered.includes(ALLOWANCE_CLAIM), 'a renewal that sent no approval cannot state an allowance for one')
	assert.ok(!rendered.includes('The USDC approval reverted on chain'))
})

test('a settled revert whose post-settlement re-read fails keeps its attribution', () => {
	const error: AppError = { kind: 'transport', message: 'the node did not answer' }
	const state = settledRevertState('approve', [HASH], 'ERC20: approve failed')
	const failed: State = { ...state, renewal: { ...state.renewal, read: { status: 'failed', error } } }

	const rendered = renderedText(viewRenewal(failed, actions))
	assert.ok(rendered.includes('The USDC approval reverted on chain: ERC20: approve failed.'))
	assert.ok(rendered.includes('no allowance was granted'))
})

// The press the store recorded is what names the transaction a settlement reports, and the flow's own record of submitted steps is not asked: a reverted renewal that recorded no step name is still the renewal's, and it claims nothing about an allowance.
test('a reverted settlement names the press the store recorded rather than a step it never recorded', () => {
	const state = ethState({ status: 'reverted', epoch: 2, flow: 'eth', hashes: [HASH], reason: null, sentSteps: [] }, null, 'renew')
	const rendered = renderedText(viewRenewal(state, actions))

	assert.ok(rendered.includes('The renewal reverted on chain: no reason given.'))
	assert.ok(rendered.includes('its gas was consumed and no renewal took effect'))
	assert.ok(!rendered.includes('The USDC approval reverted on chain'))
	assert.ok(!rendered.includes(ALLOWANCE_CLAIM))
})

// What a decision on screen says about the allowance is not what the flow sent: a read that now says no approval is needed must not turn a submitted approval's revert into the renewal's.
test('a reverted approval is named as the approval even when the current read says none was needed', () => {
	const state = ethStateWithAllowance(USDC_BALANCE_UNITS, { status: 'reverted', epoch: 2, flow: 'eth', hashes: [HASH], reason: 'ERC20: approve failed', sentSteps: ['approval'] }, 'approve')

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('The USDC approval reverted on chain: ERC20: approve failed.'))
	assert.ok(rendered.includes('no allowance was granted'))
	assert.ok(!rendered.includes('The renewal reverted on chain'))
})

test('a reverted renewal is named as the renewal even when the current read says an approval is needed', () => {
	const state = ethStateWithAllowance(0n, { status: 'reverted', epoch: 2, flow: 'eth', hashes: [HASH], reason: 'ERC20: transfer amount exceeds allowance', sentSteps: ['other'] }, 'renew')

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('The renewal reverted on chain: ERC20: transfer amount exceeds allowance.'))
	assert.ok(rendered.includes('no renewal took effect'))
	assert.ok(!rendered.includes('The USDC approval reverted on chain'))
})

test('a missing receipt for the approval is named as the approval', () => {
	const pending: State = { ...ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }, null, 'approve') }
	const reported = nextState(actions.txStepSent(pending, { epoch: 2, steps: ['approval'] }))
	const state = nextState(actions.renewalSettled(reported, { epoch: 2, flow: 'eth', outcome: { status: 'unconfirmed', hashes: [HASH] }, unreportedStep: null }))

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes(`No confirmed receipt within ${describeReceiptTimeout()}, so the USDC approval was not confirmed.`))
	assert.ok(!rendered.includes('so the renewal was not confirmed'))
})

test('a missing receipt on the renewal keeps the renewal sentence', () => {
	const pending: State = { ...ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }, null, 'renew') }
	const reported = nextState(actions.txStepSent(pending, { epoch: 2, steps: ['other'] }))
	const state = nextState(actions.renewalSettled(reported, { epoch: 2, flow: 'eth', outcome: { status: 'unconfirmed', hashes: [HASH] }, unreportedStep: null }))

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes(TX_RENEWAL_UNCONFIRMED))
	assert.ok(!rendered.includes('the USDC approval was not confirmed'))
})

// A replacement is reported by the shared sentences, which read the record of what a multi-transaction flow submitted: the record editor's queue is the flow that still sends several, so its second replaced record is the one that names an earlier transaction.
test('a replaced transaction names the step it replaced and reports the earlier one as submitted', () => {
	const state = recordsTxState({ status: 'replaced', epoch: 2, flow: 'records', hashes: [HASH, SECOND_HASH], sentSteps: ['other', 'other'] }, { status: 'loading' })

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('took the place of the transaction this flow sent last, so it did not land'))
	assert.ok(rendered.includes('Before it, the transaction this flow sent last was submitted, and whether that transaction landed is not known here.'))
	assert.ok(rendered.includes(HASH))
	assert.ok(rendered.includes(SECOND_HASH))
})

test('a replaced single-transaction flow names no transaction before it', () => {
	const state = gweiState({ status: 'replaced', epoch: 2, flow: 'gwei', hashes: [HASH], sentSteps: ['other'] })

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('took the place of the transaction this flow sent last, so it did not land'))
	assert.ok(!rendered.includes('Before it,'))
	assert.ok(rendered.includes(HASH))
})

test('a replacement the record cannot account for names no step', () => {
	const state = ethState({ status: 'replaced', epoch: 2, flow: 'eth', hashes: [HASH, SECOND_HASH], sentSteps: ['other'] })

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('took the place of the transaction this flow sent last, so it did not land'))
	assert.ok(rendered.includes('Before it, an earlier transaction of this flow was submitted'))
	assert.ok(!rendered.includes('the USDC approval'))
})

// A wallet rejection is the one send failure that proves nothing left the app, so the panel states the cancellation and claims nothing about a transaction that may be mined.
test('a wallet rejection of the first transaction says nothing was sent', () => {
	const tx: TxState = { status: 'rejected', epoch: 2, flow: 'gwei', hashes: [], sentSteps: [] }

	const rendered = renderedText(viewRenewal(gweiState(tx), actions))
	assert.ok(rendered.includes(TX_NOTHING_SENT))
	assert.ok(!rendered.includes('may have reached the chain'))
	assert.ok(!rendered.includes('check your wallet for it'))
})

// The warning one panel draws for a cancelled send, which is the paragraph carrying the modifier and nothing else.
function cancelledWarning(rendered: VNode<State>): ElementVNode {
	const warnings = elementsWhere(rendered, 'class', 'notice notice--warning')
	assert.equal(warnings.length, 1, 'a cancelled send draws the warning once')
	const warning = warnings[0]
	assert.ok(warning !== undefined)
	return warning
}

// A cancellation is the operation not doing what the reader asked, so the sentence is framed as the warning it is rather than as a line of prose: the mark carries no name of its own, which is what leaves the paragraph's own text the sentence, and the same frame reaches every tab, because one view renders all three.
test('a cancelled send is framed as a warning with the mark before the sentence in every panel', () => {
	const renew = cancelledWarning(viewRenewal(gweiState({ status: 'rejected', epoch: 2, flow: 'gwei', hashes: [], sentSteps: [] }), actions))
	const records = cancelledWarning(viewRecords(recordsTxState({ status: 'rejected', epoch: 2, flow: 'records', hashes: [], sentSteps: [] }, { status: 'loading' }), actions))
	const primary = cancelledWarning(viewPrimaryName({ ...connectedState(), tx: { status: 'rejected', epoch: 2, flow: 'primary', hashes: [], sentSteps: [] } }, actions))

	for (const warning of [renew, records, primary]) {
		assert.equal(warning.tag, 'p')
		const children = warning.children
		assert.equal(children.length, 2, 'the paragraph holds the mark and the sentence and nothing else')
		const mark = children[0]
		assert.ok(mark !== undefined, 'the mark comes first')
		assert.ok(isElement(mark), 'the first child is the mark rather than text')
		assert.equal(mark.tag, 'span')
		assert.equal(attributeOf(mark, 'class'), 'notice__mark')
		assert.equal(attributeOf(mark, 'aria-hidden'), 'true')
		assert.equal(attributeOf(mark, 'aria-label'), undefined, 'the mark adds no name of its own')
		assert.equal(renderedText(mark), '⚠️')
		const sentence = children[1]
		assert.ok(sentence !== undefined, 'the sentence follows the mark')
		assert.ok(isText(sentence), 'the sentence is its own text node')
		assert.equal(renderedText(sentence), TX_NOTHING_SENT)
	}
})

// The refusal the adapter raises for a send says nothing was sent, and that sentence cannot be rendered when the wallet may have broadcast the transaction: the panel states the executor's classification instead.
test('a non-4001 send failure with no hash says the transaction may have reached the chain', () => {
	const error = toAppError(toWalletError({ code: -32603, message: 'Internal JSON-RPC error' }))
	const tx: TxState = { status: 'failed', epoch: 2, flow: 'gwei', hashes: [], sentSteps: [], error, failedStep: 'send-unreported', unreportedStep: 'other' }

	const rendered = renderedText(viewRenewal(gweiState(tx), actions))
	assert.ok(rendered.includes(TX_SEND_UNREPORTED))
	assert.ok(rendered.includes('may have reached the chain'))
	assert.ok(rendered.includes('Check your wallet for it before trying again'))
	assert.ok(!rendered.includes('nothing was sent or changed'), 'a send the wallet may have broadcast cannot be reported as nothing sent')
	assert.ok(!rendered.includes('refused the request'))
	assert.ok(!rendered.includes(TX_NOTHING_SENT))
	assert.ok(!rendered.includes(TX_NOTHING_SENT_UNCHARGED), 'the class that may have reached the chain may not borrow the sentence the class that proves it did not')
})

// A send the wallet answers with something that is not a hash records no step, so the settlement names the one it took: the approval is the press whose step may now stand, and a reader who is not told may retry believing no standing grant exists.
// The approval's mining is not what this state knows, so the allowance is stated as the fact that approval may now have made real, and the sentences that rest on a receipt stay off the state.
test('a renewal whose approval went unreported states the allowance it may have left standing', () => {
	const error: AppError = { kind: 'transport', message: 'your wallet did not answer with a transaction hash' }
	const settled = nextState(actions.renewalSettled(ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }, null, 'approve'), { epoch: 2, flow: 'eth', outcome: { status: 'failed', hashes: [], error, failedStep: 'send-unreported' }, unreportedStep: 'approval' }))
	assert.deepEqual(settled.tx, { status: 'failed', epoch: 2, flow: 'eth', hashes: [], sentSteps: [], error, failedStep: 'send-unreported', unreportedStep: 'approval' })

	const rendered = renderedText(viewRenewal(settled, actions))
	assert.ok(rendered.includes(TX_SEND_UNREPORTED))
	assert.ok(rendered.includes(`The transaction is the USDC approval of this renewal, so an allowance for the quoted amount may now be ${ALLOWANCE_CLAIM}.`))
	assert.ok(!rendered.includes(ALLOWANCE_CONFIRMED), 'the approval may not be reported as one that landed')
	assert.ok(!rendered.includes('No USDC moved'))
})

// The sentence belongs to the press rather than to the flow: the renewal's own send carries no approval, and nothing may claim one for it.
test('a renewal whose only step went unreported claims no allowance', () => {
	const error: AppError = { kind: 'transport', message: 'your wallet did not answer with a transaction hash' }
	const settled = nextState(actions.renewalSettled(ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }, null, 'renew'), { epoch: 2, flow: 'eth', outcome: { status: 'failed', hashes: [], error, failedStep: 'send-unreported' }, unreportedStep: 'other' }))

	const rendered = renderedText(viewRenewal(settled, actions))
	assert.ok(rendered.includes(TX_SEND_UNREPORTED))
	assert.ok(!rendered.includes(ALLOWANCE_CLAIM), 'a renewal that sent no approval cannot state an allowance for one')
	assert.ok(!rendered.includes('so an allowance for the quoted amount'))
})

// A failure that stopped before any wallet was asked for a transaction is the one class that proves nothing reached the chain, so the panel states what it cost and the error sentence beside it says only what went wrong.
test('a failure before the first transaction says nothing was sent and nothing was charged', () => {
	const state = ethState({
		status: 'failed',
		epoch: 2,
		flow: 'eth',
		hashes: [],
		sentSteps: [],
		error: { kind: 'input', field: 'balance', message: 'Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.' },
		failedStep: 'before-send',
	})

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('Your wallet holds less USDC than this renewal costs, so it would revert. Add USDC to your account first.'))
	assert.ok(rendered.includes(TX_NOTHING_SENT_UNCHARGED))
	assert.ok(!rendered.includes('did not report a transaction hash'), 'a step no wallet was asked for cannot be described as possibly broadcast')

	// A flow that already sent a transaction and then failed before its next one has sent something, so the sentence is the one class's alone: the record editor's queue is the flow that still has a next step to stop at.
	const afterSending = recordsTxState({
		status: 'failed',
		epoch: 2,
		flow: 'records',
		hashes: [HASH],
		sentSteps: ['other'],
		error: { kind: 'transport', message: 'the node did not answer' },
		failedStep: 'before-send',
	}, { status: 'loading' })
	assert.ok(!renderedText(viewRecords(afterSending, actions)).includes(TX_NOTHING_SENT_UNCHARGED), 'a flow that already sent a transaction may not say nothing was sent')
})

// The approval's own receipt never answered: the executor recorded the hash and reports what it could not read, so whether that approval was mined is unknown to this page.
// The sentence therefore hedges the allowance rather than stating it, and the claims a confirmation would make are exactly what it may not make.
test('a renewal whose approval receipt could not be read states the approval was sent and an unknown outcome', () => {
	const state = ethState({
		status: 'failed',
		epoch: 2,
		flow: 'eth',
		hashes: [HASH],
		sentSteps: ['approval'],
		error: { kind: 'transport', message: 'the node did not answer' },
		failedStep: 'receipt-unknown',
	}, null, 'approve')

	const rendered = renderedText(viewRenewal(state, actions))
	assert.ok(rendered.includes('The USDC approval was sent and whether it was mined is not known here'))
	assert.ok(rendered.includes(`If it was mined and did not revert, ${ALLOWANCE_HEDGED}`))
	assert.ok(rendered.includes('No USDC moved.'))
	assert.ok(!rendered.includes('USDC approval confirmed.'))
	assert.ok(!rendered.includes(ALLOWANCE_CONFIRMED))
	assert.ok(rendered.includes('Nothing more will be sent'))
	assert.ok(rendered.includes('press Read above the tabs'))
})

// A superseded flow can stop with the approval already sent, and only the record it kept can tell that approval apart from the renewal: without the disclosure the reader sees a hash and a flow that stopped, and nothing about the allowance it may have left standing.
// The receipt that flow was waiting for is not what the state knows, so the allowance is stated as the fact that would make it real, and a record that names the renewal states nothing about one.
test('a superseded renewal whose record names the approval states the allowance it may have left standing', () => {
	const withApproval = renderedText(viewRenewal(ethState({ status: 'superseded', epoch: 3, flow: 'eth', cause: 'wallet', hashes: [HASH], sentSteps: ['approval'] }, null, 'approve'), actions))
	assert.ok(withApproval.includes('The transactions below were sent before it stopped'))
	assert.ok(withApproval.includes(`If the USDC approval below has mined, ${ALLOWANCE_HEDGED}.`))
	assert.ok(withApproval.includes(HASH))

	const withoutApproval = renderedText(viewRenewal(ethState({ status: 'superseded', epoch: 3, flow: 'eth', cause: 'chain', hashes: [HASH], sentSteps: ['other'] }, null, 'renew'), actions))
	assert.ok(withoutApproval.includes('The transactions below were sent before it stopped'))
	assert.ok(!withoutApproval.includes(ALLOWANCE_CLAIM), 'a record naming no approval cannot claim an allowance was granted')

	const neverSent = renderedText(viewRenewal(ethState({ status: 'superseded', epoch: 3, flow: 'eth', cause: 'wallet', hashes: [], sentSteps: [] }), actions))
	assert.ok(neverSent.includes('Nothing was charged.'))
	assert.ok(!neverSent.includes(ALLOWANCE_CLAIM))
})

test('an unanswered prompt with nothing submitted keeps the unknown-submission sentence', () => {
	const held = actions.txSignatureUnanswered(ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }), { epoch: 2 })

	const rendered = renderedText(viewRenewal(held, actions))
	assert.ok(rendered.includes('whether it sent a transaction is unknown'))
	assert.ok(!rendered.includes('already went to your wallet'))
})

// A live region flagged busy has its own content changes withheld, so the flag belongs to the flows the page is still waiting on: the pending line and the receipt wait a late answer leads to keep it, and both terminal holds — a prompt the wallet never answered and a flow a wallet or chain move stopped — carry none, because the sentence naming the reload is the announcement that state exists for.
test('only a line about a flow the page is still waiting on is flagged busy', () => {
	const pending = ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }, null, 'renew')
	const pendingLines = elementsWhere(viewRenewal(pending, actions), 'aria-busy', 'true')
	assert.equal(pendingLines.length, 1, 'the line a running send states is the one busy line')
	assert.equal(renderedText(pendingLines[0] ?? null), TX_PENDING)

	const stuck = actions.txSignatureUnanswered(pending, { epoch: 2 })
	assert.deepEqual(elementsWhere(viewRenewal(stuck, actions), 'aria-busy', 'true'), [], 'a prompt the wallet never answered is a hold the page has stopped waiting on')
	assert.ok(renderedText(viewRenewal(stuck, actions)).includes('has not answered the confirmation prompt'), 'the sentence the flag is withheld from is the one that says reloading is how to start again')

	const answeredLate = nextState(actions.txStepSent(stuck, { epoch: 2, steps: ['other'] }))
	const lateLines = elementsWhere(viewRenewal(answeredLate, actions), 'aria-busy', 'true')
	assert.equal(lateLines.length, 1, 'the receipt wait a late answer leads to is a flow the page is still running')
	assert.ok(renderedText(lateLines[0] ?? null).includes('answered the confirmation prompt after this page had stopped waiting for it'))

	// The other terminal hold: a flow a wallet move superseded, whose line states the transaction that may still be mined and the reload.
	const stopped = ethState({ status: 'stopping', epoch: 3, flow: 'eth', cause: 'wallet', stoppedEpoch: 2, awaiting: 'transaction', sentSteps: ['other'] }, null, 'renew')
	assert.deepEqual(elementsWhere(viewRenewal(stopped, actions), 'aria-busy', 'true'), [], 'a flow the page has stopped driving leaves no region flagged busy')
	assert.ok(renderedText(viewRenewal(stopped, actions)).includes('A transaction it already sent may still be mined'))
})

// The other fact an `unanswered` slice holds: the wallet answered after this page stopped waiting, which the store records as a step that arrived past the count it took when the prompt went unanswered.
test('a wallet that answers after the prompt timed out says so and names what it submitted', () => {
	const held = actions.txSignatureUnanswered(ethState({ status: 'pending', epoch: 2, flow: 'eth', sentSteps: [] }, null, 'renew'), { epoch: 2 })
	assert.deepEqual(held.tx, { status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: [], stepsWhenPromptUnanswered: 0 })

	const answered = nextState(actions.txStepSent(held, { epoch: 2, steps: ['other'] }))
	assert.deepEqual(answered.tx, { status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: ['other'], stepsWhenPromptUnanswered: 0 })

	const rendered = renderedText(viewRenewal(answered, actions))
	assert.ok(rendered.includes('Your wallet answered the confirmation prompt after this page had stopped waiting for it'))
	assert.ok(rendered.includes('The renewal already went to your wallet.'))
	assert.ok(rendered.includes(`Check your wallet for that transaction. Reload this page to start again. ${READ_HELD_BY_SEND_ONLY}`))
	assert.ok(!rendered.includes(SEND_SLOT_HELD_CLAUSE), 'the wallet answered, so this render states the send as in progress: the shared clause would word that one wait a second way')
	// The wait this render states names the send alone, so what this case forbids is the unanswered sentence itself, which claims the wallet never answered and that nothing else can start.
	assert.ok(!rendered.includes('has not answered the confirmation prompt, so whether it sent a transaction is unknown'))
	assert.ok(!rendered.includes('may still be mined'))
	assert.ok(!rendered.includes('Renewal confirmed.'))
})

// The read that shows whether a late transaction landed is the one this render freezes, because the flow is still waiting for that receipt: no panel may name it, and all three state the wait in the one wording.
test('a late answer states in every panel that the read cannot start', () => {
	const records = recordsTxState({ status: 'unanswered', epoch: 2, flow: 'records', sentSteps: ['other'], stepsWhenPromptUnanswered: 0 }, { status: 'loading' })
	const renew = ethState({ status: 'unanswered', epoch: 2, flow: 'eth', sentSteps: ['other'], stepsWhenPromptUnanswered: 0 }, null, 'renew')
	const primary: State = { ...connectedState(), tx: { status: 'unanswered', epoch: 2, flow: 'primary', sentSteps: ['other'], stepsWhenPromptUnanswered: 0 } }

	for (const rendered of [renderedText(viewRecords(records, actions)), renderedText(viewRenewal(renew, actions)), renderedText(viewPrimaryName(primary, actions))]) {
		assert.ok(rendered.includes(READ_HELD_BY_SEND_ONLY))
		assert.ok(!rendered.includes(SEND_SLOT_HELD_CLAUSE), 'every one of these renders says the wallet answered and states the send as in progress, so none may word that one wait with the shared clause')
	}
})

const RECORDS_RESOLVER: Address = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'

// The same panel at a read that refused this account: the banner names the holder, which is the account the page prints as text rather than as a link.
function recordsRefusedState(): State {
	const state = connectedState()
	const node = namehash('vitalik.eth')
	return {
		...state,
		records: {
			...state.records,
			name: 'vitalik.eth',
			read: {
				status: 'loaded',
				system: 'eth',
				blockNumber: BLOCK_NUMBER,
				node,
				permission: { permission: 'no-permission', store: ethRecordStore(node, RECORDS_RESOLVER), reason: 'not-writable' },
				ownership: { owner: OWNER, isWrapped: false },
				inheritedResolver: null,
				values: [],
			},
		},
	}
}

// The editable `.eth` panel at a read that granted writing: the rows it will save, and the name whose records they are, named by the shared entry.
function recordsWritableState(draft: string): State {
	const state = connectedState()
	const node = namehash('vitalik.eth')
	return {
		...state,
		nameEntry: { draft, error: null, filled: null, submitted: null },
		records: {
			...state.records,
			name: 'vitalik.eth',
			read: {
				status: 'loaded',
				system: 'eth',
				blockNumber: BLOCK_NUMBER,
				node,
				permission: { permission: 'writable', store: ethRecordStore(node, RECORDS_RESOLVER) },
				ownership: { owner: OWNER, isWrapped: false },
				inheritedResolver: null,
				values: [{ field: { kind: 'text', key: 'url' }, value: 'https://example.com' }],
			},
		},
	}
}

// The editable rows are the whole statement that the account may write, so the status region above them holds no sentence and no name, and a draft naming another name still disables the save with the reason beside it.
test('the editable .eth rows state no writable sentence and refuse a save under another name', () => {
	const sameName = renderedText(viewRecords(recordsWritableState(''), actions))
	assert.ok(!sameName.includes('Writable:'))
	assert.ok(!sameName.includes('vitalik.eth'))

	const otherName = renderedText(viewRecords(recordsWritableState('other.eth'), actions))
	assert.ok(otherName.includes("The name in the name box has not been read for vitalik.eth's records, and this save writes them. Press Read above the tabs."))
})

// The record editor draws no name field, so a refusal about the name has no control to point at it: it is rendered as `role="alert"` text with no `id` rather than dropped, which is the one placement `docs/STYLE.md` section 7 gives such a message.
test('the records panel renders a refusal about the name with no control of its own', () => {
	const state = recordsWritableState('')
	const message = "The name in the name box has not been read for vitalik.eth's records, and this save writes them. Press Read above the tabs."
	const withError: State = { ...state, records: { ...state.records, draftError: { kind: 'input', field: 'name', message } } }

	const rendered = viewRecords(withError, actions)
	assert.ok(renderedText(rendered).includes(message))
	const alerts = elementTree(rendered).filter((element) => Reflect.get(element.props, 'role') === 'alert' && renderedText(element).includes(message))
	assert.equal(alerts.length, 1)
	assert.equal(Reflect.get(alerts[0]?.props ?? {}, 'id'), undefined)
})

// A settlement that may have moved the chain starts a re-read, so what a panel says about what it sent cannot come from that read: at the loading instant there is no value on screen, and after a failed re-read there never will be.
// The queue is what names the record either way, because the read it was planned from is gone.
test('the records panel names the record a stopped queue stopped at while the re-read is still loading', () => {
	const tx: TxState = { status: 'failed', epoch: 2, flow: 'records', hashes: [HASH], sentSteps: ['other'], error: { kind: 'transport', message: 'the node did not answer' }, failedStep: 'before-send' }
	const state = recordsTxState(tx, { status: 'loading' }, ['text:url', 'contenthash'])

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('1 record went to your wallet before the queue stopped at the url text record, and 2 records of this save were never sent.'))
	assert.ok(rendered.includes('Nothing more will be sent. Check the transactions below. Then re-read the records before trying again.'))
	assert.ok(!rendered.includes('the values above are the ones the re-read answered'))
	assert.ok(rendered.includes(HASH))
})

// A queue that stopped with one record left counts that record in the singular: the count and the verb beside it are the same number.
test('a stopped queue with one record left says that record was never sent', () => {
	const tx: TxState = { status: 'failed', epoch: 2, flow: 'records', hashes: [HASH], sentSteps: ['other'], error: { kind: 'transport', message: 'the node did not answer' }, failedStep: 'before-send' }
	const state = recordsTxState(tx, { status: 'loading' }, ['contenthash'])

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('1 record went to your wallet before the queue stopped at the Content hash record, and 1 record of this save was never sent.'))
	assert.ok(!rendered.includes('1 record of this save were never sent'))
	// The two classes this one is not: nothing reached the wallet here, so no line may say the wallet took the record.
	assert.ok(!rendered.includes('no transaction hash reported'))
	assert.ok(!rendered.includes('whether it was mined is not known here'))
})

// A record the wallet took without reporting a hash may already be broadcast, so the queue may not count it among the records never sent, and the records behind it are still counted.
test('a record the wallet took with no hash is not counted among those never sent', () => {
	const tx: TxState = { status: 'failed', epoch: 2, flow: 'records', hashes: [HASH], sentSteps: ['other'], error: { kind: 'transport', message: 'the node did not answer' }, failedStep: 'send-unreported', unreportedStep: null }
	const state = recordsTxState(tx, { status: 'loading' }, ['contenthash', 'text:url'])

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('The Content hash record went to your wallet with no transaction hash reported, so it may still be mined, and 1 record after it was never sent.'))
	assert.ok(rendered.includes('Nothing more will be sent. Check your wallet for it. Then re-read the records before trying again.'))
	assert.ok(!rendered.includes('went to your wallet before the queue stopped'), 'the record the wallet took may still be mined, so the queue may not count it as never sent')
	assert.ok(!rendered.includes('whether it was mined is not known here'))
	assert.ok(rendered.includes(HASH))
})

// A record whose receipt the failure interrupted was sent and may have been mined, so the queue may not count it among the records never sent either, and the hash it reported stays on screen.
test('a record whose receipt could not be read is not counted among those never sent', () => {
	const tx: TxState = { status: 'failed', epoch: 2, flow: 'records', hashes: [HASH], sentSteps: ['other'], error: { kind: 'transport', message: 'the node did not answer' }, failedStep: 'receipt-unknown' }
	const state = recordsTxState(tx, { status: 'loading' }, ['contenthash'])

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('The Content hash record was sent without a confirmed receipt, so whether it was mined is not known here'))
	assert.ok(!rendered.includes('never sent'), 'a record whose receipt was not read may have been mined')
	assert.ok(!rendered.includes('no transaction hash reported'))
	assert.ok(rendered.includes(HASH))
})

test('the records panel counts what a reverted queue still had to send', () => {
	const tx: TxState = { status: 'reverted', epoch: 2, flow: 'records', hashes: [HASH], sentSteps: ['other'], reason: 'Unauthorised()' }
	const state = recordsTxState(tx, { status: 'failed', error: { kind: 'transport', message: 'the node did not answer' } }, ['text:url', 'contenthash'])

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('The write to the url text record reverted on chain: Unauthorised().'))
	assert.ok(rendered.includes('the record after it was not sent'))
	assert.ok(rendered.includes('the node did not answer'))
	assert.ok(!rendered.includes('the values above are the ones the re-read answered'))
})

// A state the queue cannot name still says what reached the wallet, rather than claiming a record it does not know.
test('a record settlement the queue cannot name reports what was sent without inventing a record', () => {
	const tx: TxState = { status: 'rejected', epoch: 2, flow: 'records', hashes: [HASH], sentSteps: ['other'] }
	const state = recordsTxState(tx, { status: 'loading' })

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('This save was sent without a confirmed receipt, so it may still be mined.'))
	assert.ok(rendered.includes('Nothing more will be sent. Check the transactions below. Then re-read the records before trying again.'))
	assert.ok(rendered.includes(HASH))
})

// The queue's head is the record in flight, and the count is what the queue still holds after it: the submitted steps cannot say this, because a record's receipt wait and the next record's signature prompt record the same count.
test('the records panel names the record in flight and counts the queue behind it', () => {
	const tx: TxState = { status: 'pending', epoch: 2, flow: 'records', sentSteps: ['other'] }
	const state = recordsTxState(tx, { status: 'loading' }, ['text:url', 'contenthash', 'contenthash'])

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('Saving the url text record, 2 records after it…'))
	assert.ok(!rendered.includes('with every other action blocked'))
})

// A queue holding one record names that record as the last one in it, not as one queued behind the record being saved.
test('the last record in the queue is named as the last one', () => {
	const tx: TxState = { status: 'pending', epoch: 2, flow: 'records', sentSteps: ['other', 'other'] }
	const state = recordsTxState(tx, { status: 'loading' }, ['contenthash'])

	const rendered = renderedText(viewRecords(state, actions))
	assert.ok(rendered.includes('Saving the Content hash record, the last record in the queue'))
	assert.ok(!rendered.includes('with the last record in the queue'))
})

test('the .gwei settlement states what it sent while the re-read is still loading', () => {
	const tx: TxState = { status: 'failed', epoch: 2, flow: 'gwei', hashes: [HASH], sentSteps: ['other'], error: { kind: 'transport', message: 'the node did not answer' }, failedStep: 'before-send' }
	const state = withGweiRead(connectedState(), { status: 'loading' })
	const withTx: State = { ...state, tx }

	const rendered = renderedText(viewRenewal(withTx, actions))
	assert.ok(rendered.includes('The transaction carrying this renewal was sent without a confirmed receipt, so it may still be mined.'))
	assert.ok(rendered.includes('Nothing more will be sent. Check the transaction below. Then press Read above the tabs before trying again.'))
	assert.ok(!rendered.includes('the expiry above is the chain answer from the re-read'))
	assert.ok(rendered.includes(HASH))
})

test('the .gwei settlement states the same thing after the re-read fails', () => {
	const tx: TxState = { status: 'rejected', epoch: 2, flow: 'gwei', hashes: [HASH], sentSteps: ['other'] }
	const state = withGweiRead(connectedState(), { status: 'failed', error: { kind: 'transport', message: 'the node did not answer' } })
	const withTx: State = { ...state, tx }

	const rendered = renderedText(viewRenewal(withTx, actions))
	assert.ok(rendered.includes('The transaction carrying this renewal was sent without a confirmed receipt, so it may still be mined.'))
	assert.ok(rendered.includes('the node did not answer'))
	assert.ok(!rendered.includes('the expiry above is the chain answer from the re-read'))
})

// One settlement, not a log: the block names the transaction, says how it settled, and keeps the hashes of what reached the wallet, whatever took the send slot afterwards.
const RENEWAL_RETAINED_SUBJECTS: readonly RetainedSubject[] = ['gwei-renewal', 'eth-approval', 'eth-renewal']
const RETAINED_CASES: readonly (readonly [SettledTxStatus, string])[] = [
	['confirmed', 'the .eth renewal was confirmed on chain'],
	['reverted', 'the .eth renewal was mined and reverted'],
	['rejected', 'the .eth renewal was cancelled in your wallet after sending'],
	['unconfirmed', 'the .eth renewal was sent without a confirmed receipt within 5 minutes'],
	['replaced', 'the .eth renewal was replaced by another transaction from your account after sending'],
	['superseded', 'the .eth renewal stopped when your wallet moved after sending'],
	['failed', 'the .eth renewal failed after sending'],
]

for (const [status, fragment] of RETAINED_CASES) {
	test(`the retained block says what the last send left when it settled as ${status}`, () => {
		const state = ethState({ status: 'idle', epoch: 3, flow: 'eth' }, { subject: 'eth-renewal', status, hashes: [HASH] })
		const rendered = renderedText(viewRetainedSend(state, RENEWAL_RETAINED_SUBJECTS))

		assert.ok(rendered.includes(`Earlier on this page, ${fragment}. What it sent stays listed here:`))
		assert.ok(rendered.includes(HASH))
	})
}

// The approval and the renewal are two presses under one flow tag, so the retained record carries the press: the ordinary two-step path keeps the approval's hash while the renewal is still the panel's pending line, and a sentence keyed by the flow would name that hash as the renewal.
test('a retained approval names the approval rather than the renewal it pays for', () => {
	const state = ethState({ status: 'idle', epoch: 3, flow: 'eth' }, { subject: 'eth-approval', status: 'confirmed', hashes: [HASH] })
	const rendered = renderedText(viewRetainedSend(state, RENEWAL_RETAINED_SUBJECTS))

	assert.ok(rendered.includes(`Earlier on this page, the USDC approval was confirmed on chain. What it sent stays listed here:`))
	assert.ok(!rendered.includes('the .eth renewal'))
})

test('the retained block is rendered only by the panel that reports the transaction', () => {
	const state = ethState({ status: 'idle', epoch: 3, flow: 'eth' }, { subject: 'gwei-renewal', status: 'confirmed', hashes: [HASH] })

	assert.equal(viewRetainedSend(state, ['eth-approval', 'eth-renewal']), null)
	assert.notEqual(viewRetainedSend(state, ['gwei-renewal']), null)
})

test('a page that has not sent anything renders no retained block', () => {
	assert.equal(viewRetainedSend(ethState({ status: 'idle', epoch: 0, flow: 'eth' }), RENEWAL_RETAINED_SUBJECTS), null)
})

// The sentence and the hashes it introduces are announced as one polite region, so a reader learns what the previous flow left without a second announcement per hash.
test('the retained block carries the sentence and the hashes in one live region', () => {
	const state = ethState({ status: 'idle', epoch: 3, flow: 'eth' }, { subject: 'eth-renewal', status: 'unconfirmed', hashes: [HASH] })
	const vnode = viewRetainedSend(state, RENEWAL_RETAINED_SUBJECTS)
	assert.ok(vnode !== null)
	if (vnode.type === 3) assert.fail('the retained block is an element around its sentence, not a bare text node')
	assert.equal(vnode.props.role, 'status')
})

// The link is reached through the settlement that renders it, because the module exports no renderer of its own: `viewTxStatus` is the one caller inside `ui/tx-status.ts`, so a case reads the link a panel shows rather than a second surface beside it.
function settlementLink(): ElementVNode {
	const links = elementTree(viewRenewal(ethState({ status: 'confirmed', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['other'] }), actions)).filter((element) => element.tag === 'a')
	const [link] = links
	if (link === undefined) assert.fail('a settled renewal renders no link for its hash')
	return link
}

// The page links away from itself once: the anchor carries the transaction's Etherscan address, opens it in a new tab, and tells that page nothing about where the reader came from.
test('a transaction hash is a link to Etherscan that opens in a new tab', () => {
	const link = settlementLink()

	assert.equal(link.tag, 'a')
	assert.equal(attributeOf(link, 'href'), `https://etherscan.io/tx/${HASH}`)
	assert.equal(attributeOf(link, 'target'), '_blank')
	assert.equal(attributeOf(link, 'rel'), 'noreferrer noopener')
})

// The visible text says where the link goes; the announcement says the one thing that text cannot, and it repeats the visible sentence first so the accessible name still contains the name the reader sees.
test('the link names the transaction and announces that it leaves the page', () => {
	const link = settlementLink()
	const sentence = `View the transaction hash (${HASH}) on Etherscan`

	assert.equal(inlineText(link), sentence)
	assert.equal(attributeOf(link, 'aria-label'), `${sentence}, opens in a new tab`)
	assert.equal(attributeOf(link, 'title'), 'opens in a new tab')
})

test('the external-link icon adds nothing to the accessible name', () => {
	const link = settlementLink()

	const icon = childElements(link).find((child) => child.tag === 'svg')
	assert.ok(icon !== undefined, 'the link carries its icon after the sentence')
	assert.equal(attributeOf(icon, 'aria-hidden'), 'true')
	assert.equal(attributeOf(icon, 'focusable'), 'false')
	assert.equal(attributeOf(icon, 'class'), 'tx__external')
	assert.equal(renderedText(icon), '', 'an icon inside the link may not add words to its name')
})

// The monospaced face belongs to the value alone: the hash is the one run inside the sentence that a reader compares character by character, so it is the only node carrying the class.
test('the hash alone carries the monospaced class, not the sentence around it', () => {
	const link = settlementLink()

	const marked = childElements(link).filter((child) => attributeOf(child, 'class') === 'tx__hash')
	assert.equal(marked.length, 1, 'the link marks exactly one run as the hash')
	assert.equal(renderedText(marked[0] ?? null), HASH, 'the marked run is the hash and nothing else')
})

// One change covers every settlement, so each block that prints a hash prints this link: the statuses below are every settlement that carries one, and the retained block the one that outlives its flow.
const HASH_SHOWING_CASES: readonly (readonly [SettledTxStatus, TxState])[] = [
	['confirmed', { status: 'confirmed', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['other'] }],
	['reverted', { status: 'reverted', epoch: 2, flow: 'eth', hashes: [HASH], reason: 'no reason given', sentSteps: [] }],
	['rejected', { status: 'rejected', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['other'] }],
	['unconfirmed', { status: 'unconfirmed', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['other'] }],
	['replaced', { status: 'replaced', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['other'] }],
	['superseded', { status: 'superseded', epoch: 3, flow: 'eth', cause: 'wallet', hashes: [HASH], sentSteps: ['other'] }],
	['failed', { status: 'failed', epoch: 2, flow: 'eth', hashes: [HASH], sentSteps: ['other'], error: { kind: 'transport', message: 'your wallet did not answer with a transaction hash' }, failedStep: 'send-unreported', unreportedStep: 'other' }],
]

for (const [status, tx] of HASH_SHOWING_CASES) {
	test(`the ${status} settlement shows its hash as the Etherscan link`, () => {
		const links = elementsWhere(viewRenewal(ethState(tx), actions), 'href', `https://etherscan.io/tx/${HASH}`)

		assert.equal(links.length, 1)
		assert.equal(inlineText(links[0] ?? null), `View the transaction hash (${HASH}) on Etherscan`)
	})
}

test('the retained block shows its hashes as Etherscan links', () => {
	const state = ethState({ status: 'idle', epoch: 3, flow: 'eth' }, { subject: 'eth-renewal', status: 'confirmed', hashes: [HASH, SECOND_HASH] })
	const links = elementsWhere(viewRetainedSend(state, RENEWAL_RETAINED_SUBJECTS), 'target', '_blank')

	assert.deepEqual(
		links.map((link) => attributeOf(link, 'href')),
		[`https://etherscan.io/tx/${HASH}`, `https://etherscan.io/tx/${SECOND_HASH}`],
	)
})

// The refusal copy names addresses the reader connects, so those stay plain text: the panel is rendered at a read that prints the holder, which is what makes the negative a check on the refusal rather than on a page that happens to render no anchor.
test('a panel that names addresses renders no link for them', () => {
	const rendered = viewRecords(recordsRefusedState(), actions)
	const tree = elementTree(rendered)

	assert.ok(renderedText(rendered).includes(formatAddress(OWNER)), 'the refusal prints the account that holds the name')
	assert.deepEqual(tree.filter((element) => element.tag === 'a'), [], 'no anchor wraps the account the refusal names')
})
