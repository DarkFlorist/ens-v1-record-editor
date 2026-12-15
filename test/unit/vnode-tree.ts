import assert from 'node:assert/strict'
import type { Dispatchable, MaybeVNode, TextVNode, VNode } from 'hyperapp'
import type { State } from '../../src/app/state.js'

// The one walker every view test reads a rendered tree through: hyperapp marks a text node with type 3, so anything a text node is not is an element whose props and children a case can assert on.

export type ElementVNode = Extract<VNode<State>, { readonly type: 1 }>

// Whether a node is an element rather than a run of text: a text node carries its characters in `tag`, so the type is what tells the two apart, and a case reading a container's children narrows them with this pair before it asserts on attributes.
// Both take a child as a container holds it, because a conditional branch is `null`, `undefined` or `false` in the same list.
export function isElement(node: MaybeVNode<State>): node is ElementVNode {
	return typeof node === 'object' && node !== null && node.type !== 3
}

export function isText(node: MaybeVNode<State>): node is TextVNode {
	return typeof node === 'object' && node !== null && node.type === 3
}

// The element children of one element, so a case reads the order a container's own children sit in rather than every element below it.
export function childElements(element: ElementVNode): readonly ElementVNode[] {
	return element.children.filter(isElement)
}

// The elements a view renders, depth first, so a case reads the document order a reader would see.
export function elementTree(vnode: VNode<State> | null): readonly ElementVNode[] {
	if (vnode === null || vnode.type === 3) return []
	return [vnode, ...childElements(vnode).flatMap((child) => elementTree(child))]
}

// The element skeleton a panel renders, one line per element with its depth: the depth-first tag names with the spinners elided, plus every attribute of every control except its event handlers and the three a datum travels in, because those are what a control is reached by and what a landing may change.
// A value slot's mark is elided because the landing replaces it: the comparison is what a read may not change, and text, a slot's child, `disabled` and the attributes carrying a datum are all outside it.
// A sentence slot is recorded and not descended into: `panel__slot` holds a sentence rather than a value, and the nodes a sentence is composed from — the runs of text around an account's own span — are the sentence's composition rather than the panel's layout. `panelSkeleton` in `test/browser/harness.ts` reads the rendered page by the same rule.
export function elementSkeleton(vnode: VNode<State> | null): readonly string[] {
	const entries: string[] = []
	collectSkeleton(vnode, 0, entries)
	return entries
}

function collectSkeleton(vnode: VNode<State> | null, depth: number, entries: string[]): void {
	if (vnode === null || vnode.type === 3) return
	const className = Reflect.get(vnode.props, 'class')
	if (className === 'spinner') return
	entries.push(`${'  '.repeat(depth)}${vnode.tag}${controlSuffix(vnode)}`)
	if (isSentenceSlot(className)) return
	for (const child of childElements(vnode)) collectSkeleton(child, depth + 1, entries)
}

// Whether an element is one of a panel's sentence slots: the class is a run of them on one element, so the rule reads the list rather than matching the whole attribute.
function isSentenceSlot(className: unknown): boolean {
	return typeof className === 'string' && className.split(/\s+/).includes('panel__slot')
}

// A control is reached by every attribute it carries, so those are part of the skeleton where a case has to find the same control in both states: the tags and the three attributes left out are the rule `panelSkeleton` in `test/browser/harness.ts` states for the rendered page, written here against hyperapp's nodes instead of the DOM.
// The two are one rule kept in two places, because one reads a view and the other reads the browser; a change to either list belongs in both, or two auditors can disagree about whether the same panel held its skeleton — a control that is an `<a>` or a `<select>` losing its id in one reading and keeping it in the other is the disagreement this alignment removes.
const CONTROL_TAGS: ReadonlySet<string> = new Set(['a', 'button', 'input', 'select', 'textarea'])

// The three attributes a datum travels in, which an answer may change without the layout moving: `value` and `disabled` are the datum itself, and `aria-invalid` is a save's refusal about the box.
// `aria-describedby` is deliberately not one of them, because the line it names is on the page from the first render: a control that dropped the reference when its line emptied would be describing itself with less than it had.
const DATUM_ATTRIBUTES: readonly string[] = ['value', 'disabled', 'aria-invalid']

function controlSuffix(element: ElementVNode): string {
	const tag = element.tag
	if (typeof tag !== 'string' || !CONTROL_TAGS.has(tag)) return ''
	// Event handlers are props rather than attributes: hyperapp attaches them as listeners, so the rendered element does not carry them and neither does this reading.
	const attributes = Object.entries(element.props)
		.filter(([name, value]) => value !== undefined && value !== null && !name.startsWith('on') && !DATUM_ATTRIBUTES.includes(name))
		.map(([name, value]) => `${name}=${String(value)}`)
		.sort()
		.join(' ')
	return attributes === '' ? '' : ` ${attributes}`
}

export function elementsWhere(vnode: VNode<State> | null, attribute: string, value: string): readonly ElementVNode[] {
	return elementTree(vnode).filter((element) => Reflect.get(element.props, attribute) === value)
}

export function attributeOf(element: ElementVNode, name: string): unknown {
	return Reflect.get(element.props, name)
}

// The text a reader sees, in document order: a text node carries its characters in `tag`, and its parents carry the elements around it.
export function collectText(vnode: VNode<State> | null, collected: string[]): void {
	if (vnode === null) return
	if (vnode.type === 3) {
		collected.push(vnode.tag)
		return
	}
	for (const child of vnode.children) {
		if (typeof child === 'object' && child !== null) collectText(child, collected)
	}
}

// The nodes are joined with a space, because two runs the markup keeps in separate nodes must not read as one word when a case asserts on the sentence they compose.
export function renderedText(vnode: VNode<State> | null): string {
	const collected: string[] = []
	collectText(vnode, collected)
	return collected.join(' ')
}

// A sentence a view splits into several nodes so it can style one run of it reads as one run of characters on screen, so a case that pins the words as the reader hears them joins them without a separator.
export function inlineText(vnode: VNode<State> | null): string {
	const collected: string[] = []
	collectText(vnode, collected)
	return collected.join('')
}

export function isState(value: unknown): value is State {
	return typeof value === 'object' && value !== null && 'activeTab' in value && 'nameEntry' in value && 'wallet' in value
}

// An action answers its next state, or a `[state, ...effects]` pair whose first element is that state.
export function nextState(result: Dispatchable<State>): State {
	if (!Array.isArray(result)) {
		assert.ok(isState(result), 'expected an action to answer a state')
		return result
	}
	const [state] = result
	assert.ok(isState(state), 'expected an action pair to answer the state first')
	return state
}

// A real keydown is cancelable in the browser, so the fake is too: a strip consuming a key is observable on it.
export function keyEvent(key: string, modifier: 'altKey' | 'ctrlKey' | 'metaKey' | null = null): Event {
	const event = new Event('keydown', { cancelable: true })
	Object.defineProperty(event, 'key', { value: key })
	if (modifier !== null) Object.defineProperty(event, modifier, { value: true })
	return event
}
