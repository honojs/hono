import { raw } from '../helper/html'
import { escapeToBuffer, resolveCallbackSync, stringBufferToString } from '../utils/html'
import type {
  HtmlEscaped,
  HtmlEscapedString,
  StringBuffer,
  StringBufferWithCallbacks,
} from '../utils/html'
import { DOM_RENDERER, DOM_MEMO, RENDERED_JSX, SIGNAL, signalHook } from './constants'
import {
  captureRenderContext,
  createContext,
  globalContexts,
  runWithRenderContext,
  useContext,
} from './context'
import type { Context } from './context'
import { domRenderers } from './intrinsic-element/common'
import * as intrinsicElementTags from './intrinsic-element/components'
import type { JSX as HonoJSX } from './intrinsic-elements'
import {
  isValidAttributeName,
  isValidTagName,
  normalizeIntrinsicElementKey,
  styleObjectForEach,
} from './utils'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Props = Record<string, any>
// what a component may return, sync or async: anything a child can be
type FunctionComponentValue = HtmlEscapedString | Child
type FunctionComponentResult = FunctionComponentValue | Promise<FunctionComponentValue>
export type FC<P = Props> = {
  (props: P): FunctionComponentResult
  defaultProps?: Partial<P> | undefined
  displayName?: string | undefined
}
export type DOMAttributes = HonoJSX.HTMLAttributes

// The shape of a signal created by `hono/jsx/signal`. The renderers depend only on this shape.
export type SignalLike<T = unknown> = {
  readonly value: T
  peek(): T
  subscribe(fn: (value: T) => void): () => void
  readonly [SIGNAL]: true
}
type SignalChild = SignalLike<string | number | boolean | null | undefined>
// The value of a signal passed as a child or an attribute is read on the server, like in a component
const readSignal = <T>(signal: SignalLike<T>): T =>
  signalHook.r ? signalHook.r(() => signal.value) : signal.value
type WithSignal<T> = {
  [K in keyof T]: K extends 'children' | 'ref' | 'dangerouslySetInnerHTML' | `on${string}`
    ? T[K]
    : T[K] | SignalLike<T[K]>
}
type IntrinsicElementsWithSignal = {
  [K in keyof HonoJSX.IntrinsicElements]: WithSignal<HonoJSX.IntrinsicElements[K]>
}

// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace JSX {
  export type Element = HtmlEscapedString | Promise<HtmlEscapedString>
  export type ElementType = string | ((props: never) => FunctionComponentResult)
  export interface ElementChildrenAttribute {
    children: Child
  }
  // `HonoJSX.IntrinsicElements`, not the top-level alias: the bundled dts emit renames the namespace
  // import correctly but drops an import alias that collides with this member name (TS2310).
  export interface IntrinsicElements extends IntrinsicElementsWithSignal {
    [tagName: string]: Props
  }
  export interface IntrinsicAttributes {
    key?: string | number | bigint | null | undefined
  }
}

let nameSpaceContext: Context<string> | undefined = undefined
export const getNameSpaceContext = () => nameSpaceContext

const toSVGAttributeName = (key: string): string =>
  /[A-Z]/.test(key) &&
  // Presentation attributes are findable in style object. "clip-path", "font-size", "stroke-width", etc.
  // Or other un-deprecated kebab-case attributes. "overline-position", "paint-order", "strikethrough-position", etc.
  key.match(
    /^(?:al|basel|clip(?:Path|Rule)$|co|do|fill|fl|fo|gl|let|lig|i|marker[EMS]|o|pai|pointe|sh|st[or]|text[^L]|tr|u|ve|w)/
  )
    ? key.replace(/([A-Z])/g, '-$1').toLowerCase()
    : key

const emptyTags = [
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'keygen',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]
export const booleanAttributes = new Set([
  'allowfullscreen',
  'async',
  'autofocus',
  'autoplay',
  'checked',
  'controls',
  'default',
  'defer',
  'disabled',
  'download',
  'formnovalidate',
  'hidden',
  'inert',
  'ismap',
  'itemscope',
  'loop',
  'multiple',
  'muted',
  'nomodule',
  'novalidate',
  'open',
  'playsinline',
  'readonly',
  'required',
  'reversed',
  'selected',
  'shadowrootclonable',
  'shadowrootdelegatesfocus',
  'shadowrootserializable',
])

type SuspendedContext = <T>(callback: () => T) => T

const resolveFunctionComponentResult = (
  result: Promise<string | JSXNode | Child[]>,
  suspendedContext?: SuspendedContext
): Promise<string> =>
  result.then((resolved) => {
    if (
      typeof resolved !== 'string' &&
      !Array.isArray(resolved) &&
      !(resolved instanceof JSXNode) &&
      !(resolved as SignalChild)?.[SIGNAL]
    ) {
      return resolved
    }
    const children = Array.isArray(resolved) ? resolved : [resolved as Child]
    const render = () => {
      const buffer: StringBufferWithCallbacks = [''] as StringBufferWithCallbacks
      childrenToStringToBuffer(children, buffer)
      return buffer.length === 1
        ? raw(buffer[0], buffer.callbacks)
        : stringBufferToString(buffer, buffer.callbacks)
    }
    return suspendedContext ? suspendedContext(render) : runWithRenderContext(render)
  })

// Rendered JSX is escaped for use as child content, but still contains markup.
export const markRenderedJSX = (value: HtmlEscapedString): HtmlEscapedString => {
  ;(value as unknown as Record<symbol, boolean>)[RENDERED_JSX] = true
  return value
}

const isEscapedAttribute = (value: unknown): value is HtmlEscapedString =>
  value instanceof String && (value as unknown as HtmlEscaped).isEscaped && !(RENDERED_JSX in value)

const objectToAttributeString = (v: object): string | Promise<string> => {
  const s = v.toString() as string | Promise<string>
  return s instanceof Promise ? s.then(String) : String(s)
}

export const attributeToBuffer = (
  buffer: StringBuffer,
  prefix: string,
  key: string,
  v: unknown,
  tag?: string
): void => {
  // refs only make sense in the DOM
  if (key === 'ref' || v === null || v === undefined) {
    return
  }
  if (typeof v === 'boolean' && booleanAttributes.has(key)) {
    if (v) {
      buffer[0] += `${prefix}${key}=""`
    }
    return
  }
  if (typeof v === 'function') {
    if (!key.startsWith('on')) {
      throw new Error(
        `Invalid prop '${key}' of type 'function' supplied to ${tag ? `'${tag}'` : 'a JSX element'}.`
      )
    }
    // maybe event handler for client components, just ignore in server components
    return
  }

  buffer[0] += `${prefix}${key}="`
  if (key === 'style' && typeof v === 'object') {
    // object to style strings
    let styleStr = ''
    styleObjectForEach(v as Record<string, unknown>, (property, value) => {
      if (value != null) {
        styleStr += `${styleStr ? ';' : ''}${property}:${value}`
      }
    })
    escapeToBuffer(styleStr, buffer)
  } else if (typeof v === 'string') {
    escapeToBuffer(v, buffer)
  } else if (typeof v === 'number' || isEscapedAttribute(v)) {
    buffer[0] += `${v}`
  } else {
    const s =
      v instanceof Promise
        ? v.then((r) =>
            typeof r === 'object' && r !== null && !isEscapedAttribute(r)
              ? objectToAttributeString(r)
              : r
          )
        : objectToAttributeString(v as object)
    if (s instanceof Promise) {
      buffer.unshift('"', s)
      return
    }
    escapeToBuffer(s, buffer)
  }
  buffer[0] += '"'
}

const childrenToStringToBuffer = (children: Child[], buffer: StringBufferWithCallbacks): void => {
  for (let i = 0, len = children.length; i < len; i++) {
    const child = children[i]
    if (typeof child === 'string') {
      escapeToBuffer(child, buffer)
    } else if (typeof child === 'boolean' || child === null || child === undefined) {
      continue
    } else if (child instanceof JSXNode) {
      child.toStringToBuffer(buffer)
    } else if (typeof child === 'number') {
      ;(buffer[0] as string) += child
    } else if ((child as unknown as HtmlEscaped).isEscaped) {
      ;(buffer[0] as string) += child
      const callbacks = (child as unknown as HtmlEscapedString).callbacks
      if (callbacks) {
        buffer.callbacks ||= []
        buffer.callbacks.push(...callbacks)
      }
    } else if (child instanceof Promise) {
      buffer.unshift('', child)
    } else if (Array.isArray(child)) {
      childrenToStringToBuffer(child, buffer)
    } else if ((child as SignalLike)[SIGNAL]) {
      childrenToStringToBuffer([readSignal(child as SignalLike<Child>)], buffer)
    }
  }
}

export type Child =
  | string
  | Promise<string>
  | number
  | JSXNode
  | null
  | undefined
  | boolean
  | SignalChild
  | Child[]

export const renderChildren = (children: Child[]): HtmlEscapedString | Promise<HtmlEscapedString> =>
  runWithRenderContext(() => {
    const buffer: StringBufferWithCallbacks = [''] as StringBufferWithCallbacks
    childrenToStringToBuffer(children, buffer)
    return buffer.length === 1
      ? raw(buffer[0], buffer.callbacks)
      : stringBufferToString(buffer, buffer.callbacks)
  })

export const isUntrustedObject = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof JSXNode) &&
  !(value instanceof Promise) &&
  !(value as HtmlEscaped).isEscaped &&
  typeof (value as { toString?: unknown }).toString === 'function'

export const renderUntrustedObject = (
  value: unknown
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const stringified = (value as { toString(): unknown }).toString()
  const escape = (result: unknown) => renderChildren([String(result)])
  return stringified instanceof Promise ? stringified.then(escape) : escape(stringified)
}

export class JSXNode implements HtmlEscaped {
  tag: string | Function
  props: Props
  key?: string
  children: Child[]
  isEscaped: true = true as const
  constructor(tag: string | Function, props: Props, children: Child[]) {
    if (typeof tag !== 'function' && !isValidTagName(tag)) {
      throw new Error(`Invalid JSX tag name: ${tag}`)
    }
    this.tag = tag
    this.props = props
    this.children = children
  }

  get type(): string | Function {
    return this.tag as string
  }

  // Added for compatibility with libraries that rely on React's internal structure
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get ref(): any {
    return this.props.ref || null
  }

  toString(): string | Promise<string> {
    const render = () => {
      const buffer: StringBufferWithCallbacks = [''] as StringBufferWithCallbacks
      this.toStringToBuffer(buffer)
      return buffer.length === 1
        ? 'callbacks' in buffer
          ? resolveCallbackSync(raw(buffer[0], buffer.callbacks)).toString()
          : buffer[0]
        : stringBufferToString(buffer, buffer.callbacks).then(markRenderedJSX)
    }
    return runWithRenderContext(render)
  }

  toStringToBuffer(buffer: StringBufferWithCallbacks): void {
    const tag = this.tag as string
    const props = this.props
    let { children } = this

    buffer[0] += `<${tag}`

    const normalizeKey: (key: string) => string =
      tag === 'svg' || (nameSpaceContext && useContext(nameSpaceContext) === 'svg')
        ? (key) => toSVGAttributeName(normalizeIntrinsicElementKey(key))
        : (key) => normalizeIntrinsicElementKey(key)
    for (let [key, v] of Object.entries(props)) {
      key = normalizeKey(key)
      if (!isValidAttributeName(key)) {
        continue
      }
      if (typeof v === 'object' && v !== null && v[SIGNAL]) {
        v = readSignal(v)
      }
      if (key === 'children') {
        // skip children
      } else if (
        key === 'dangerouslySetInnerHTML' &&
        typeof v === 'object' &&
        v !== null &&
        '__html' in v
      ) {
        if (children.length > 0) {
          throw new Error('Can only set one of `children` or `props.dangerouslySetInnerHTML`.')
        }

        children = [raw(v.__html)]
      } else {
        attributeToBuffer(buffer, ' ', key, v, tag)
      }
    }

    if (emptyTags.includes(tag as string) && children.length === 0) {
      buffer[0] += '/>'
      return
    }

    buffer[0] += '>'

    childrenToStringToBuffer(children, buffer)

    buffer[0] += `</${tag}>`
  }
}

class JSXFunctionNode extends JSXNode {
  override toStringToBuffer(buffer: StringBufferWithCallbacks): void {
    const { children } = this

    const props = { ...this.props }
    if (children.length) {
      props.children = children.length === 1 ? children[0] : children
    }

    const run = signalHook.r
    const res = run
      ? run(() => (this.tag as Function).call(null, props))
      : (this.tag as Function).call(null, props)

    if (typeof res === 'boolean' || res == null) {
      // boolean or null or undefined
      return
    } else if (res instanceof Promise) {
      if (globalContexts.length === 0) {
        buffer.unshift('', resolveFunctionComponentResult(res))
      } else {
        // save the current context state for resuming the suspended subtree
        buffer.unshift('', resolveFunctionComponentResult(res, captureRenderContext()))
      }
    } else if (res instanceof JSXNode) {
      res.toStringToBuffer(buffer)
    } else if (Array.isArray(res) || res[SIGNAL]) {
      childrenToStringToBuffer([res], buffer)
    } else if (typeof res === 'number' || (res as HtmlEscaped).isEscaped) {
      buffer[0] += res
      if (res.callbacks) {
        buffer.callbacks ||= []
        buffer.callbacks.push(...res.callbacks)
      }
    } else {
      escapeToBuffer(res, buffer)
    }
  }
}

export class JSXFragmentNode extends JSXNode {
  override toStringToBuffer(buffer: StringBufferWithCallbacks): void {
    childrenToStringToBuffer(this.children, buffer)
  }
}

export const jsx = (tag: string | Function, props: Props | null, ...children: Child[]): JSXNode => {
  props ??= {}
  if (children.length) {
    props.children = children.length === 1 ? children[0] : children
  }

  const key = props.key
  delete props['key']

  const node = jsxFn(tag, props, children)
  node.key = key
  return node
}

let initDomRenderer = false
export const jsxFn = (tag: string | Function, props: Props, children: Child[]): JSXNode => {
  if (!initDomRenderer) {
    for (const k in domRenderers) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(intrinsicElementTags[k as keyof typeof intrinsicElementTags] as any)[DOM_RENDERER] =
        domRenderers[k]
    }
    initDomRenderer = true
  }

  if (typeof tag === 'function') {
    return new JSXFunctionNode(tag, props, children)
  } else if (intrinsicElementTags[tag as keyof typeof intrinsicElementTags]) {
    return new JSXFunctionNode(
      intrinsicElementTags[tag as keyof typeof intrinsicElementTags],
      props,
      children
    )
  } else if (tag === 'svg' || tag === 'head') {
    nameSpaceContext ||= createContext('')
    return new JSXNode(tag, props, [
      new JSXFunctionNode(
        nameSpaceContext,
        {
          value: tag,
        },
        children
      ),
    ])
  } else {
    return new JSXNode(tag, props, children)
  }
}

export const shallowEqual = (a: Props, b: Props): boolean => {
  if (a === b) {
    return true
  }

  const aKeys = Object.keys(a).sort()
  const bKeys = Object.keys(b).sort()
  if (aKeys.length !== bKeys.length) {
    return false
  }

  for (let i = 0, len = aKeys.length; i < len; i++) {
    if (
      aKeys[i] === 'children' &&
      bKeys[i] === 'children' &&
      !a.children?.length &&
      !b.children?.length
    ) {
      continue
    } else if (a[aKeys[i]] !== b[aKeys[i]]) {
      return false
    }
  }

  return true
}

export type MemorableFC<T> = FC<T> & {
  [DOM_MEMO]: (prevProps: Readonly<T>, nextProps: Readonly<T>) => boolean
}
export const memo = <T>(
  component: FC<T>,
  propsAreEqual: (prevProps: Readonly<T>, nextProps: Readonly<T>) => boolean = shallowEqual
): FC<T> => {
  const wrapper: MemorableFC<T> = ((props: T) => component(props)) as MemorableFC<T>

  // This function is for toString(), but it can also be used for DOM renderer.
  // So, set DOM_MEMO and DOM_RENDERER for DOM renderer.
  wrapper[DOM_MEMO] = propsAreEqual
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(wrapper as any)[DOM_RENDERER] = component

  return wrapper as FC<T>
}

export const Fragment = ({
  children,
}: {
  key?: string
  children?: Child | HtmlEscapedString
}): HtmlEscapedString => {
  return new JSXFragmentNode(
    '',
    {
      children,
    },
    Array.isArray(children) ? children : children ? [children] : []
  ) as never
}

export const isValidElement = (element: unknown): element is JSXNode => {
  return !!(element && typeof element === 'object' && 'tag' in element && 'props' in element)
}

export const cloneElement = <T extends JSXNode | JSX.Element>(
  element: T,
  props: Partial<Props>,
  ...children: Child[]
): T => {
  let childrenToClone
  if (children.length > 0) {
    childrenToClone = children
  } else {
    const c = (element as JSXNode).props.children
    childrenToClone = c !== undefined ? (Array.isArray(c) ? c : [c]) : []
  }
  return jsx(
    (element as JSXNode).tag,
    { ...(element as JSXNode).props, ...props },
    ...childrenToClone
  ) as T
}

export const reactAPICompatVersion = '19.0.0-hono-jsx'
