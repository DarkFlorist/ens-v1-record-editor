import assert from 'node:assert/strict'
import type { Dispatchable, MaybeVNode, TextVNode, VNode } from 'hyperapp'
import type { State } from '../../src/app/state.js'

// The one walker every view test reads a rendered tree through.

export type ElementVNode = Extract<VNode<State>, { readonly type: 1 }>

// Whether a node is an element rather than a run of text: a text node carries its characters in `tag`.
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

// A sentence slot is recorded and not descended into: `panel__slot` holds a sentence rather than a value.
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

// Whether an element is one of a panel's sentence slots: the class is a run of them on one element.
function isSentenceSlot(className: unknown): boolean {
	return typeof className === 'string' && className.split(/\s+/).includes('panel__slot')
}

// The two are one rule kept in two places, because one reads a view and the other reads the browser.
const CONTROL_TAGS: ReadonlySet<string> = new Set(['a', 'button', 'input', 'select', 'textarea'])

// `aria-describedby` is deliberately not one of them, because the line it names is on the page from the first render.
const DATUM_ATTRIBUTES: readonly string[] = ['value', 'disabled', 'aria-invalid']

function controlSuffix(element: ElementVNode): string {
	const tag = element.tag
	if (typeof tag !== 'string' || !CONTROL_TAGS.has(tag)) return ''
	// Event handlers are props rather than attributes: hyperapp attaches them as listeners.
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

// The nodes are joined with a space, because two runs the markup keeps in separate nodes must not read as one word when a case asserts on the sentence.
export function renderedText(vnode: VNode<State> | null): string {
	const collected: string[] = []
	collectText(vnode, collected)
	return collected.join(' ')
}

// A sentence a view splits into several nodes so it can style one run of it reads as one run of characters on screen.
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
