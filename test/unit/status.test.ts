import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h, text } from 'hyperapp'
import type { VNode } from 'hyperapp'
import type { State } from '../../src/app/state.js'
import { NOTHING_TO_STATE, SPINNER_LABEL, viewButtonSpinner, viewPendingSpinner, viewReadStatus, viewSlot, viewSlotLine } from '../../src/ui/status.js'
import type { SlotLine } from '../../src/ui/status.js'
import { attributeOf, childElements, elementTree, elementsWhere, inlineText, renderedText } from './vnode-tree.js'
import type { ElementVNode } from './vnode-tree.js'

function onlyElement(vnode: VNode<State>, what: string): ElementVNode {
	const elements = elementTree(vnode)
	assert.equal(elements.length, 1, `${what} is one element`)
	const element = elements[0]
	assert.ok(element !== undefined)
	return element
}

// The region's own type carries the rule: `viewReadStatus` answers a region on every render, so a caller cannot be handed nothing to announce through.
function statusElement(vnode: VNode<State>, what: string): ElementVNode {
	const element = elementTree(vnode)[0]
	assert.ok(element !== undefined, `${what} is an element`)
	return element
}

// A line's element, holding the nodes `viewSlotLine` answers for it: the element is the caller's and is on the page in every state, so a case reads the rule off the children it is given.
function lineElement(line: SlotLine): ElementVNode {
	return h<State>('p', { class: 'line' }, viewSlotLine(line))
}

// The mark is an empty span drawn by the stylesheet: no text child, no image, no `data:` URI, and no `style` attribute, which the page's policy refuses.
test('a pending spinner is one empty span named Loading', () => {
	assert.equal(SPINNER_LABEL, 'Loading')
	const spinner = onlyElement(viewPendingSpinner(), 'a pending spinner')
	assert.equal(spinner.tag, 'span')
	assert.equal(attributeOf(spinner, 'class'), 'spinner')
	assert.equal(attributeOf(spinner, 'role'), 'img')
	assert.equal(attributeOf(spinner, 'aria-label'), SPINNER_LABEL)
	assert.equal(attributeOf(spinner, 'style'), undefined)
	assert.deepEqual(childElements(spinner), [])
	assert.equal(renderedText(spinner), '')
})

// A send button's mark is the same span and the same rule, hidden from the accessibility tree: the button's own label names the wait, so a second name would be spoken twice.
test('a button spinner is the same mark hidden from the accessibility tree', () => {
	const spinner = onlyElement(viewButtonSpinner(), 'a button spinner')
	assert.equal(spinner.tag, 'span')
	assert.equal(attributeOf(spinner, 'class'), 'spinner')
	assert.equal(attributeOf(spinner, 'aria-hidden'), 'true')
	assert.equal(attributeOf(spinner, 'role'), undefined)
	assert.equal(attributeOf(spinner, 'aria-label'), undefined)
	assert.deepEqual(childElements(spinner), [])
	assert.equal(renderedText(spinner), '')
})

// A slot's three contents are the whole of what a read may change: the wait, the value, and nothing at all for a line the answer carries no value for.
test('a slot holds the wait, the value, or nothing', () => {
	assert.deepEqual(
		viewSlot({ status: 'pending' }).map((node) => attributeOf(node as ElementVNode, 'class')),
		['spinner'],
	)
	assert.deepEqual(
		viewSlot({ status: 'value', text: 'a value' }).map((node) => renderedText(node)),
		['a value'],
	)
	assert.deepEqual(viewSlot(NOTHING_TO_STATE), [])
})

// The one rule every labelled value line follows, verified here rather than only through the three panels that call it: a line with a read behind it prints its label, the slot's content and the punctuation that closes the sentence.
test('a labelled line prints its label, the slot and the punctuation', () => {
	assert.equal(inlineText(lineElement({ status: 'labelled', label: 'Owner: ', content: viewSlot({ status: 'value', text: 'an account' }), tail: '.' })), 'Owner: an account.')
	// A line whose sentence ends on its value prints no punctuation of its own.
	assert.equal(inlineText(lineElement({ status: 'labelled', label: '.eth primary name: ', content: viewSlot({ status: 'value', text: 'alice.eth' }) })), '.eth primary name: alice.eth')
})

// A wait is a slot with something in it, so its line states the sentence around the mark rather than the mark alone: the label says which value is outstanding and the full stop closes the sentence the value will finish.
test('a labelled line around a wait states its label and its punctuation', () => {
	const line = lineElement({ status: 'labelled', label: 'Owner: ', content: viewSlot({ status: 'pending' }), tail: '.' })
	assert.equal(inlineText(line), 'Owner: .')
	assert.equal(elementsWhere(line, 'role', 'img').length, 1, 'the wait is the one mark the line holds')
})

// A line with nothing to state prints no sentence at all — no label, no full stop and no mark — which is what keeps a line from printing a label around nothing.
test('a line with nothing to state states nothing', () => {
	const line = lineElement(NOTHING_TO_STATE)
	assert.equal(inlineText(line), '')
	assert.deepEqual(childElements(line), [])
})

// The empty form carries no content, so the type holds the rule rather than a case: the slot element a landing fills is the caller's to keep around the line, and the Renew owner row is the one that does, so a run of text or a mark cannot be passed where the convention says no sentence is stated.
test('a line with nothing to state cannot be given content', () => {
	// @ts-expect-error — the empty line has no content field, so a mark or a run of text is not a line this module takes
	const illegal: SlotLine = { status: 'empty', content: [viewPendingSpinner()] }
	assert.equal(illegal.status, 'empty')
})

// The type is half the rule, so the case holds it too: a labelled line's content is at least one node, which is what makes a label with a full stop around nothing unrepresentable rather than merely unwritten.
test('a labelled line cannot be given a label with nothing after it', () => {
	// @ts-expect-error — a labelled line's content is a non-empty tuple, so an empty array is not a line this module takes
	const illegal: SlotLine = { status: 'labelled', label: 'Owner: ', content: [], tail: '.' }
	assert.equal(illegal.status, 'labelled')
})

// The region is on the page before the round starts, so the mark that states the wait is placed in content the region already holds: a region inserted holding its own announcement is announced by nothing.
// It carries no `aria-busy`, because an element flagged busy has its own content changes withheld from assistive technology, which is exactly the announcement the mark makes.
test('a read-pending region holds the spinner a panel passes it, and flags nothing busy', () => {
	const region = statusElement(viewReadStatus([viewPendingSpinner()]), 'a read-pending region')
	assert.equal(attributeOf(region, 'class'), 'status')
	assert.equal(attributeOf(region, 'aria-live'), 'polite')
	assert.equal(attributeOf(region, 'aria-busy'), undefined, 'the region that announces the mark is never the one flagged busy')
	assert.equal(renderedText(region), '')
	const spinner = childElements(region)[0]
	assert.ok(spinner !== undefined)
	assert.equal(attributeOf(spinner, 'role'), 'img')
	assert.equal(attributeOf(spinner, 'aria-label'), SPINNER_LABEL)
})

// The region is the same element before a read, while it runs and after it lands: only its content changes, so a panel mounts it once and a landing with nothing to say empties it rather than unmounting it.
// The empty region is `NOTHING_TO_STATE` rather than an empty array, and the type refuses the array: an empty region is legal only for a region with nothing to announce.
test('a region with nothing to announce is still rendered, and holds nothing', () => {
	const region = statusElement(viewReadStatus(NOTHING_TO_STATE), 'a region with nothing to announce')
	assert.equal(attributeOf(region, 'class'), 'status')
	assert.equal(attributeOf(region, 'aria-live'), 'polite')
	assert.equal(attributeOf(region, 'aria-busy'), undefined)
	assert.equal(renderedText(region), '')
	assert.deepEqual(childElements(region), [])
})

// A landed line is the region's content, and it replaces the mark rather than joining it: the reader hears the wait and then the answer, once each.
test('a landed line is the whole content of the region', () => {
	const region = statusElement(viewReadStatus('Active: expires in 1 year.'), 'a landed region')

	assert.equal(renderedText(region), 'Active: expires in 1 year.')
	assert.deepEqual(childElements(region), [], 'a one-run line is text in the region rather than a node beside it')
})

// A panel whose wait is stated value by value passes its lines, each carrying `viewPendingSpinner` where its value will land, and the region holds them while it stays mounted: the lines are content the caller placed, so the region is not the spinner alone and a case that read it as one would pin the wrong shape.
test('a read-pending region holds the lines a caller supplies', () => {
	const line = h<State>('span', { class: 'status__line' }, [text('a value: '), viewPendingSpinner()])
	const region = statusElement(viewReadStatus([line]), 'a read-pending region')

	assert.equal(renderedText(region), 'a value: ')
	const [child] = childElements(region)
	assert.ok(child !== undefined, 'the caller\'s line is the region\'s content')
	assert.equal(attributeOf(child, 'class'), 'status__line')
	assert.equal(elementTree(child).filter((element) => attributeOf(element, 'role') === 'img').length, 1, 'the line carries its own mark')
})
