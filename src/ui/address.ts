import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { State } from '../app/state.js'
import { isAddress } from '../ens/addresses.js'
import type { Address } from '../ens/addresses.js'
import { keccak256Hex } from '../eth/hex.js'

// How an address is printed, for every surface that prints one: this module's whole contract is the functions below, and its two rules are that an account is checksummed and that it is whole.
// An account a sentence names is one the reader copies into their wallet, so no shortened form exists and no `title` stands in for the characters a short form would drop (docs/STYLE.md, section 6.8).

// EIP-55 display casing.
// The precondition is a programmer error rather than input from anywhere: every `Address` in state comes from a literal or from `parseAddress`, and the type itself carries no length, so a run that is not 42 characters cannot be printed whole and is refused here rather than coming out short.
// It is the one assertion this module makes, and it is the shape that docs/STYLE.md, section 7.2 sanctions: a formatter throws on a mistake this repository can make, never on anything a reader typed.
export function formatAddress(address: Address): string {
	// Held as a plain string, because the guard narrows an `Address` to `never` on the failing side and the message states what arrived.
	const run: string = address
	if (!isAddress(run)) throw new Error(`formatAddress prints a 42-character address, so it cannot print ${run.length} characters.`)
	const lower = run.toLowerCase().slice(2)
	const digest = keccak256Hex(lower).slice(2)
	let checksummed = ''
	for (let index = 0; index < lower.length; index += 1) {
		const character = lower.charAt(index)
		const nibble = digest.charAt(index)
		checksummed += Number.parseInt(nibble, 16) >= 8 ? character.toUpperCase() : character
	}
	return `0x${checksummed}`
}

// One helper keeps every surface that names an account printing it the way every other surface does — the wallet bar's connected-as line included while that line states the address — so the monospaced face and the `overflow-wrap: anywhere` that keeps a 42-character run inside a narrow panel are one rule rather than one per surface.
// The span is the slot an account lands in, so a row waiting on one holds the wait inside this element: its tag and class are on the page before the answer, and the landing replaces what is inside it rather than inserting the span.
// It holds the children a slot holds, which are none for a record that names no account, so the span is on the page whether or not there is an address to put in it.
export function addressSlot(content: readonly VNode<State>[]): VNode<State> {
	return h<State>('span', { class: 'panel__address' }, content)
}

export function addressSpan(address: Address): VNode<State> {
	return addressSlot([text(formatAddress(address))])
}
