/** @jsxImportSource ../ */
import { JSDOM } from 'jsdom'
import { createPortal, render, useEffect, useLayoutEffect, useState } from '.'
import { signal } from '../signal'
import DefaultExport, { createRoot, hydrateRoot } from './client'
import type { HydrateRootOptions, RootOptions } from './client'

describe('createRoot', () => {
  beforeAll(() => {
    global.requestAnimationFrame = (cb) => setTimeout(cb)
  })

  let dom: JSDOM
  let rootElement: HTMLElement
  beforeEach(() => {
    dom = new JSDOM('<html><body><div id="root"></div></body></html>', {
      runScripts: 'dangerously',
    })
    global.document = dom.window.document
    global.HTMLElement = dom.window.HTMLElement
    global.SVGElement = dom.window.SVGElement
    global.Text = dom.window.Text
    rootElement = document.getElementById('root') as HTMLElement
  })

  it('render / unmount', async () => {
    const cleanup = vi.fn()
    const App = () => {
      useEffect(() => cleanup, [])
      return <h1>Hello</h1>
    }
    const root = createRoot(rootElement)
    root.render(<App />)
    expect(rootElement.innerHTML).toBe('<h1>Hello</h1>')
    await new Promise((resolve) => setTimeout(resolve))
    root.unmount()
    await Promise.resolve()
    expect(rootElement.innerHTML).toBe('')
    expect(cleanup).toHaveBeenCalled()
  })

  it('call render twice', async () => {
    const App = <h1>Hello</h1>
    const App2 = <h1>World</h1>
    const root = createRoot(rootElement)
    root.render(App)
    expect(rootElement.innerHTML).toBe('<h1>Hello</h1>')

    const createElementSpy = vi.spyOn(dom.window.document, 'createElement')

    root.render(App2)
    await Promise.resolve()
    expect(rootElement.innerHTML).toBe('<h1>World</h1>')

    expect(createElementSpy).not.toHaveBeenCalled()
  })

  it('call render after unmount', async () => {
    const App = <h1>Hello</h1>
    const App2 = <h1>World</h1>
    const root = createRoot(rootElement)
    root.render(App)
    expect(rootElement.innerHTML).toBe('<h1>Hello</h1>')
    root.unmount()
    expect(() => root.render(App2)).toThrow('Cannot update an unmounted root')
  })
})

describe('hydrateRoot', () => {
  let dom: JSDOM
  let rootElement: HTMLElement
  beforeEach(() => {
    dom = new JSDOM('<html><body><div id="root"></div></body></html>', {
      runScripts: 'dangerously',
    })
    global.document = dom.window.document
    global.HTMLElement = dom.window.HTMLElement
    global.SVGElement = dom.window.SVGElement
    global.Text = dom.window.Text
    rootElement = document.getElementById('root') as HTMLElement
  })

  it('should return root object', async () => {
    const cleanup = vi.fn()
    const App = () => {
      useEffect(() => cleanup, [])
      return <h1>Hello</h1>
    }
    const root = hydrateRoot(rootElement, <App />)
    expect(rootElement.innerHTML).toBe('<h1>Hello</h1>')
    await new Promise((resolve) => setTimeout(resolve))
    root.unmount()
    await Promise.resolve()
    expect(rootElement.innerHTML).toBe('')
    expect(cleanup).toHaveBeenCalled()
  })

  it('call render', async () => {
    const App = <h1>Hello</h1>
    const App2 = <h1>World</h1>
    const root = hydrateRoot(rootElement, App)
    expect(rootElement.innerHTML).toBe('<h1>Hello</h1>')

    const createElementSpy = vi.spyOn(dom.window.document, 'createElement')

    root.render(App2)
    await Promise.resolve()
    expect(rootElement.innerHTML).toBe('<h1>World</h1>')

    expect(createElementSpy).not.toHaveBeenCalled()
  })

  it('call render after unmount', async () => {
    const App = <h1>Hello</h1>
    const App2 = <h1>World</h1>
    const root = hydrateRoot(rootElement, App)
    expect(rootElement.innerHTML).toBe('<h1>Hello</h1>')
    root.unmount()
    expect(() => root.render(App2)).toThrow('Cannot update an unmounted root')
  })
})

describe('hydrateRoot with adoptText and adoptElement', () => {
  let rootElement: HTMLElement
  const setup = (html: string) => {
    const dom = new JSDOM(`<html><body><div id="root">${html}</div></body></html>`)
    global.document = dom.window.document
    global.HTMLElement = dom.window.HTMLElement
    global.SVGElement = dom.window.SVGElement
    global.Text = dom.window.Text
    rootElement = document.getElementById('root') as HTMLElement
  }
  const query = <T extends Element = HTMLElement>(selector: string) =>
    rootElement.querySelector(selector) as unknown as T

  const adoptInOrder = (applied?: Record<string, unknown>) => {
    const cursors = new Map<unknown, ChildNode | null>([[rootElement, rootElement.firstChild]])
    const take = (parent: unknown, matches: (node: ChildNode) => boolean) => {
      const node = cursors.get(parent)
      if (!node || !matches(node)) {
        return
      }
      cursors.set(parent, node.nextSibling)
      cursors.set(node, node.firstChild)
      return node
    }
    return {
      adoptText: vi.fn<NonNullable<HydrateRootOptions['adoptText']>>(
        (parent, text) => take(parent, (node) => node.nodeValue === text) as Text | undefined
      ),
      adoptElement: vi.fn<NonNullable<HydrateRootOptions['adoptElement']>>((parent, tag) => {
        const element = take(parent, (node) => node.nodeName.toLowerCase() === tag)
        return element && { element: element as unknown as HTMLElement, applied }
      }),
    }
  }

  it('should keep the element, the typed value and the focus of an input', () => {
    setup('<label>Name<input value=""></label>')
    const label = query('label')
    const text = label.firstChild
    const input = query<HTMLInputElement>('input')
    input.focus()
    input.value = 'typed'

    hydrateRoot(
      rootElement,
      <label>
        Name
        <input value='' />
      </label>,
      adoptInOrder({ value: '' })
    )

    expect(query('label')).toBe(label)
    expect(label.firstChild).toBe(text)
    expect(query('input')).toBe(input)
    expect(input.value).toBe('typed')
    expect(document.activeElement).toBe(input)
  })

  it('should create the nodes that are not returned', () => {
    setup('<p>server</p>')
    const p = query('p')
    hydrateRoot(
      rootElement,
      <>
        <p>client</p>
        <b>new</b>
      </>,
      adoptInOrder()
    )
    expect(query('p')).toBe(p)
    expect(rootElement.innerHTML).toBe('<p>serverclient</p><b>new</b>')
  })

  it('should keep a new node where adoptElement() inserted it', () => {
    setup('<p></p><i></i>')
    const adopt = adoptInOrder()
    hydrateRoot(
      rootElement,
      <>
        <p></p>
        <b></b>
        <i></i>
      </>,
      {
        ...adopt,
        adoptElement: (parent, tag, props) =>
          tag === 'b'
            ? { element: parent.insertBefore(document.createElement('b'), query('i')) }
            : adopt.adoptElement(parent, tag, props),
      }
    )
    expect(rootElement.innerHTML).toBe('<p></p><b></b><i></i>')
  })

  it('should write only the props that are not applied', () => {
    setup('<input class="server">')
    const input = query<HTMLInputElement>('input')
    input.value = 'typed'
    const setAttribute = vi.spyOn(input, 'setAttribute')
    hydrateRoot(rootElement, <input class='client' value='' />, adoptInOrder({ value: '' }))
    expect(setAttribute.mock.calls).toEqual([['class', 'client']])
    expect(input.value).toBe('typed')
  })

  it('should write all the props without applied', () => {
    setup('<input>')
    const input = query<HTMLInputElement>('input')
    input.value = 'typed'
    hydrateRoot(rootElement, <input value='' />, adoptInOrder())
    expect(query('input')).toBe(input)
    expect(input.value).toBe('')
  })

  it.each([
    ['a string', () => 'a'],
    ['a signal', () => signal('a')],
  ])('should not write the applied value of a select with %s', (_, getValue) => {
    setup('<select><option value="a"></option><option value="b"></option></select>')
    const select = query<HTMLSelectElement>('select')
    select.value = 'b'
    hydrateRoot(
      rootElement,
      <select value={getValue()}>
        <option value='a'></option>
        <option value='b'></option>
      </select>,
      adoptInOrder({ value: 'a' })
    )
    expect(query('select')).toBe(select)
    expect(select.value).toBe('b')
  })

  it('should update the props and the text bound to a signal', async () => {
    setup('<p>a</p><input>')
    const p = query('p')
    const text = p.firstChild
    const input = query<HTMLInputElement>('input')
    input.value = 'typed'
    const value = signal('a')
    hydrateRoot(
      rootElement,
      <>
        <p>{value}</p>
        <input value={value} />
      </>,
      adoptInOrder({ value: 'a' })
    )
    expect(input.value).toBe('typed')
    value.value = 'b'
    await Promise.resolve()
    expect(input.value).toBe('b')
    expect(p.firstChild).toBe(text)
    expect(p.textContent).toBe('b')
  })

  it('should set the ref and the event handler', () => {
    setup('<button></button>')
    const button = query('button')
    const ref = { current: null }
    const onClick = vi.fn()
    hydrateRoot(rootElement, <button ref={ref} onClick={onClick}></button>, adoptInOrder({}))
    button.click()
    expect(ref.current).toBe(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('should pass the parent, the tag, the props and the namespace', () => {
    setup('<svg><path></path></svg>')
    const svg = query('svg')
    const adopt = adoptInOrder()
    hydrateRoot(
      rootElement,
      <svg>
        <path d='M0 0'></path>text
      </svg>,
      adopt
    )
    const ns = 'http://www.w3.org/2000/svg'
    expect(adopt.adoptElement.mock.calls).toEqual([
      [rootElement, 'svg', expect.anything(), ns],
      [svg, 'path', expect.objectContaining({ d: 'M0 0' }), ns],
    ])
    expect(adopt.adoptText.mock.calls).toEqual([[svg, 'text']])
  })

  it('should use it only for the first render', async () => {
    setup('<button>0</button>')
    const button = query('button')
    const text = button.firstChild
    const App = ({ name }: { name?: string }) => {
      const [count, setCount] = useState(0)
      return (
        <>
          <button onClick={() => setCount(count + 1)}>{count}</button>
          {count > 0 && <p>added</p>}
          {name && <b>{name}</b>}
        </>
      )
    }
    const adopt = adoptInOrder()
    const root = hydrateRoot(rootElement, <App />, adopt)
    adopt.adoptText.mockClear()
    adopt.adoptElement.mockClear()

    button.click()
    await Promise.resolve()
    expect(rootElement.innerHTML).toBe('<button>1</button><p>added</p>')
    root.render(<App name='again' />)
    await Promise.resolve()
    expect(rootElement.innerHTML).toBe('<button>1</button><p>added</p><b>again</b>')

    expect(query('button')).toBe(button)
    expect(button.firstChild).toBe(text)
    expect(adopt.adoptText).not.toHaveBeenCalled()
    expect(adopt.adoptElement).not.toHaveBeenCalled()

    root.unmount()
    await Promise.resolve()
    expect(rootElement.innerHTML).toBe('')
  })

  it('should not be used by render() of another root in a component', () => {
    setup('<p></p><i></i>')
    const roots = ['body', 'ref', 'effect'].map(() => document.createElement('div'))
    const App = () => {
      render(<b>body</b>, roots[0])
      useLayoutEffect(() => render(<b>effect</b>, roots[2]), [])
      return (
        <>
          <p ref={() => render(<b>ref</b>, roots[1])}></p>
          <i></i>
        </>
      )
    }
    const adopt = adoptInOrder()
    hydrateRoot(rootElement, <App />, adopt)
    expect(roots.map((root) => root.innerHTML)).toEqual([
      '<b>body</b>',
      '<b>ref</b>',
      '<b>effect</b>',
    ])
    expect(adopt.adoptElement.mock.calls.map(([, tag]) => tag)).toEqual(['p', 'i'])
    expect(adopt.adoptText).not.toHaveBeenCalled()
  })

  it('should ask for the children of a portal, but not for the portal itself', () => {
    setup('<p></p>')
    const portal = document.createElement('div')
    const adopt = adoptInOrder()
    hydrateRoot(
      rootElement,
      <>
        {createPortal(<b></b>, portal)}
        <p></p>
      </>,
      adopt
    )
    expect(portal.innerHTML).toBe('<b></b>')
    expect(adopt.adoptElement.mock.calls.map(([parent, tag]) => [parent, tag])).toEqual([
      [portal, 'b'],
      [rootElement, 'p'],
    ])
  })

  it('should not be used after an error', () => {
    setup('<p></p>')
    const adopt = adoptInOrder()
    adopt.adoptElement.mockImplementationOnce(() => {
      throw new Error('adopt')
    })
    expect(() => hydrateRoot(rootElement, <p></p>, adopt)).toThrow('adopt')

    hydrateRoot(rootElement, <b>next</b>)
    expect(rootElement.innerHTML).toBe('<b>next</b>')
    expect(adopt.adoptElement).toHaveBeenCalledTimes(1)
    expect(adopt.adoptText).not.toHaveBeenCalled()
  })

  it('should replace the nodes without the option', () => {
    setup('<p>Hello</p>')
    const p = query('p')
    hydrateRoot(rootElement, <p>Hello</p>)
    expect(rootElement.innerHTML).toBe('<p>Hello</p>')
    expect(query('p')).not.toBe(p)
  })

  it('should adopt only the text with adoptText alone', () => {
    setup('Hello<p></p>')
    const text = rootElement.firstChild
    const p = query('p')
    const { adoptText } = adoptInOrder()
    hydrateRoot(
      rootElement,
      <>
        Hello<b></b>
      </>,
      { adoptText }
    )
    expect(rootElement.firstChild).toBe(text)
    expect(query('p')).toBe(p)
    expect(rootElement.innerHTML).toBe('Hello<p></p><b></b>')
  })

  it('should adopt only the elements with adoptElement alone', () => {
    setup('<p></p>')
    const p = query('p')
    const { adoptElement } = adoptInOrder()
    hydrateRoot(rootElement, <p>Hello</p>, { adoptElement })
    expect(query('p')).toBe(p)
    expect(rootElement.innerHTML).toBe('<p>Hello</p>')
  })

  it('should warn and not use them in createRoot()', () => {
    setup('<p></p>')
    const p = query('p')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const adopt = adoptInOrder()
    createRoot(rootElement, adopt).render(<p></p>)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(adopt.adoptElement).not.toHaveBeenCalled()
    expect(query('p')).not.toBe(p)
    warn.mockRestore()
  })

  it('should have the types only in the options of hydrateRoot()', () => {
    expectTypeOf<RootOptions['adoptText']>().toEqualTypeOf<unknown>()
    expectTypeOf<RootOptions['adoptElement']>().toEqualTypeOf<unknown>()
  })

  it('should warn only about the other options', () => {
    setup('')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    hydrateRoot(rootElement, <p></p>, adoptInOrder())
    expect(warn).not.toHaveBeenCalled()
    hydrateRoot(rootElement, <p></p>, { ...adoptInOrder(), other: true })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})

describe('default export', () => {
  ;['createRoot', 'hydrateRoot'].forEach((key) => {
    it(key, () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((DefaultExport as any)[key]).toBeDefined()
    })
  })
})
