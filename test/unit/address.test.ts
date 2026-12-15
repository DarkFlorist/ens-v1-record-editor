import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VNode } from 'hyperapp'
import type { Address } from '../../src/ens/addresses.js'
import type { State } from '../../src/app/state.js'
import { addressSpan, formatAddress } from '../../src/ui/address.js'
import { attributeOf, elementTree, inlineText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

// EIP-55 test vectors, from the EIP itself: an address whose casing does not match one of these is a wrong checksum, not a display preference.
const EIP_55_VECTORS: readonly (readonly [Address, string])[] = [
	['0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'],
	['0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359', '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'],
	['0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB'],
	['0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb', '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb'],
]

for (const [lowercase, checksummed] of EIP_55_VECTORS) {
	test(`formatAddress renders ${lowercase} with EIP-55 casing`, () => {
		assert.equal(formatAddress(lowercase), checksummed)
	})
}

// The module's contract is that an account is printed whole, and a run that is not 40 hex characters cannot be: it refuses one instead of printing the part of it a checksum can reach, which is the silent short address this module exists to prevent.
// The type is `0x${string}` and carries no length, so this is the one case a caller could hand it by mistake, and the assertion names the figure it expected rather than a message about the account.
test('formatAddress refuses a run that is not a 42-character address rather than printing part of one', () => {
	assert.throws(() => formatAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae'), /42-character address/u)
	assert.throws(() => formatAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed00'), /42-character address/u)
})

function onlyElement(vnode: VNode<State>, what: string): ElementVNode {
	const elements = elementTree(vnode)
	assert.equal(elements.length, 1, `${what} is one element`)
	const element = elements[0]
	assert.ok(element !== undefined)
	return element
}

// An account a sentence names is printed whole in the one span the sheet gives it, so the monospaced face and the wrap rule that keeps a 42-character run inside a narrow panel reach every surface that names one.
test('addressSpan prints the whole checksummed address in the span every surface names an account with', () => {
	for (const [lowercase, checksummed] of EIP_55_VECTORS) {
		const span = onlyElement(addressSpan(lowercase), 'an address span')
		assert.equal(span.tag, 'span')
		assert.equal(attributeOf(span, 'class'), 'panel__address')
		const printed = inlineText(span)
		assert.equal(printed, checksummed)
		assert.equal(printed.length, 42, 'an account is printed whole rather than in a shortened form')
	}
})
