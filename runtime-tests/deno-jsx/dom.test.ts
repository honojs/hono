import { assertEquals, assertStrictEquals } from '@std/assert'
import { jsx } from '../../src/jsx/dom'
import { hydrateRoot } from '../../src/jsx/dom/client'

Deno.test('JSX DOM: hydrateRoot() uses the nodes that are returned', () => {
  const root = {} as HTMLElement
  const select = { nodeName: 'SELECT', parentNode: root } as unknown as HTMLSelectElement
  const text = { nodeValue: 'Hello', parentNode: root } as unknown as Text
  const ref: { current: HTMLElement | null } = { current: null }
  const calls: unknown[] = []

  hydrateRoot(root, ['Hello', jsx('select', { value: 'a', ref })], {
    adoptText: (parent, value) => {
      calls.push([parent, value])
      return text
    },
    adoptElement: (parent, tag) => {
      calls.push([parent, tag])
      return { element: select, applied: { value: 'a' } }
    },
  })

  assertStrictEquals(ref.current, select)
  assertEquals(calls, [
    [root, 'Hello'],
    [root, 'select'],
  ])
  assertEquals('value' in select, false)
})
