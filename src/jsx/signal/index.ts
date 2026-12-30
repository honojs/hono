/**
 * @module
 * Signals for Hono JSX.
 *
 * @experimental
 * `hono/jsx/signal` is an experimental feature.
 * The behavior in a component might be changed.
 */

import { SIGNAL, signalHook } from '../constants'
import type { SignalScope } from '../constants'

export interface ReadonlySignal<T> {
  readonly value: T
  /** Read the value without tracking it as a dependency. */
  peek(): T
  /**
   * Call `fn` with the current value and whenever it changes. Returns an unsubscribe function.
   * It is an effect. So in a component, it is kept and disposed like `effect()`.
   */
  subscribe(fn: (value: T) => void): () => void
  readonly [SIGNAL]: true
}

export interface Signal<T> extends ReadonlySignal<T> {
  value: T
}

// A signal has `s`. An effect and a component have `d`. A computed has both.
type Reactive = {
  v: number // version. incremented when the value changes
  s?: Set<Reactive> // subscribers
  d?: Map<Reactive, number> // dependencies, and their versions when they were read
  n?: () => void // notify that a dependency may have changed
  r?: () => void // make the value and the version up to date. only for a computed
  h?: unknown[][] // signals, computeds and effects created in the component. only for a component
  i?: number // index of the next one to be created in the component
  c?: number // number of the ones created in the first render of the component
  p?: Reactive // source that changes whenever the component is re-rendered
}

// The renderer may swallow an error in a re-render, so log it too
const throwOrderError = (): never => {
  const error = new Error(
    'signal(), computed() and effect() must be called in the same order in every render'
  )
  console.error(error)
  throw error
}

// In a component, return the one created by the same call in the first render.
// `getArg` returns the argument of the latest render.
const perComponent = <T, A>(kind: number, create: (getArg: () => A) => T, arg: A): T => {
  const observer = currentObserver
  if (!observer?.h) {
    return create(() => arg)
  }
  const index = observer.i!++
  if (observer.c !== undefined && (index >= observer.c || observer.h[index][2] !== kind)) {
    throwOrderError()
  }
  const slot = (observer.h[index] ||= [undefined, undefined, kind]) as [T?, A?, number?]
  slot[1] = arg
  return (slot[0] ||= create(() => slot[1] as A))
}

let currentObserver: Reactive | undefined
let globalVersion = 0 // incremented when any signal is written
let batchDepth = 0
let isScheduled = false
let isFlushing = false
let isServerRender = false
const pendingEffects: Set<() => void> = new Set()

// A computed subscribes to its dependencies only while it has subscribers. So a computed that
// nobody subscribes to is not referenced by its dependencies, and can be collected.
const subscribe = (source: Reactive, observer: Reactive): void => {
  if (!source.s!.size) {
    source.d?.forEach((_, dependency) => subscribe(dependency, source))
  }
  source.s!.add(observer)
}

const unsubscribe = (source: Reactive, observer: Reactive): void => {
  if (source.s!.delete(observer) && !source.s!.size) {
    source.d?.forEach((_, dependency) => unsubscribe(dependency, source))
  }
}

const track = (source: Reactive): void => {
  const observer = currentObserver
  if (observer) {
    observer.d?.set(source, source.v)
    if (!observer.s || observer.s.size) {
      subscribe(source, observer)
    }
  }
}

const untrack = (observer: Reactive): void => {
  observer.d!.forEach((_, source) => unsubscribe(source, observer))
  observer.d!.clear()
}

const isStale = (observer: Reactive): boolean => {
  for (const [source, version] of observer.d!) {
    source.r?.()
    if (source.v !== version) {
      return true
    }
  }
  return false
}

const runWith = <T>(observer: Reactive | undefined, fn: () => T): T => {
  const prev = currentObserver
  currentObserver = observer
  try {
    return fn()
  } finally {
    currentObserver = prev
  }
}

const flush = (): void => {
  isScheduled = false
  if (isFlushing) {
    return
  }
  isFlushing = true
  let hasError = false
  let error: unknown
  try {
    for (let i = 0; pendingEffects.size; i++) {
      if (i === 100) {
        pendingEffects.clear()
        throw new Error('Cycle detected')
      }
      for (const run of [...pendingEffects]) {
        try {
          // skip the one that was disposed or already run by the others in this loop
          if (pendingEffects.delete(run)) {
            // batch() may be called in a component or a computed, so do not track here
            runWith(undefined, run)
          }
        } catch (e) {
          // run the remaining effects, then throw the first error
          if (!hasError) {
            hasError = true
            error = e
          }
        }
      }
    }
  } finally {
    isFlushing = false
  }
  if (hasError) {
    throw error
  }
}

const notify = (source: Reactive): void => {
  // the subscribers may change while they are notified, so iterate over a copy
  ;[...source.s!].forEach((observer) => observer.n!())
  if (pendingEffects.size && !batchDepth && !isScheduled && !isFlushing) {
    isScheduled = true
    queueMicrotask(flush)
  }
}

const createSubscription = (source: Reactive, fn: () => void): (() => void) => {
  let version: number | undefined
  let disposed = false
  const run = () => {
    if (!disposed) {
      source.r?.()
      if (source.v !== version) {
        version = source.v
        unsubscribe(source, observer)
        runWith(observer, fn)
      }
    }
  }
  const observer: Reactive = { v: 0, n: () => pendingEffects.add(run) }
  run()
  return () => {
    disposed = true
    pendingEffects.delete(run)
    unsubscribe(source, observer)
  }
}

const createSubscribe =
  <T>(source: Reactive & { readonly value: T }) =>
  (fn: (value: T) => void): (() => void) => {
    let initialized = false
    let prev: T
    const run = () => {
      const value = source.value
      if (!initialized || !Object.is(prev, value)) {
        initialized = true
        prev = value
        untracked(() => fn(value))
      }
    }
    return isServerRender || currentObserver?.h ? effect(run) : createSubscription(source, run)
  }

// A signal created outside a component is shared by all requests on the server. The server render
// reads it as it was created.
let hasWarned = false
const warnSharedWrite = (): void => {
  if (!hasWarned) {
    hasWarned = true
    console.warn(
      'A signal created outside a component was written on the server. The server render ignores ' +
        'the written value, because the signal is shared by all requests. Write to it only in the browser.'
    )
  }
}

class SignalNode<T> implements Signal<T> {
  readonly [SIGNAL] = true
  v = 0
  s: Set<Reactive> = new Set()
  a: T // initial value
  b: T // current value
  o = !isServerRender // shared by all requests on the server
  peek = (): T => (this.o && isServerRender ? this.a : this.b)
  subscribe = createSubscribe(this)

  constructor(initialValue: T) {
    this.a = this.b = initialValue
  }

  get value(): T {
    if (this.o && isServerRender) {
      if (this.v) {
        warnSharedWrite()
      }
      return this.a
    }
    track(this)
    return this.b
  }

  set value(newValue: T) {
    if (!Object.is(this.b, newValue)) {
      this.b = newValue
      this.v++
      globalVersion++
      notify(this)
    }
  }

  toJSON(): { value: T } {
    return { value: this.value }
  }
}

class ComputedNode<T> implements ReadonlySignal<T> {
  readonly [SIGNAL] = true
  v = 0
  s: Set<Reactive> = new Set()
  d: Map<Reactive, number> = new Map()
  f: () => T
  b: T | undefined = undefined // current value
  e: unknown = undefined // error
  t = 0 // 0: not computed, 1: computing, 2: has a value, 3: has an error
  m = false // a dependency may have changed. it is notified only while it has subscribers
  g = -1 // `globalVersion` when it was confirmed to be up to date
  o = !isServerRender // shared by all requests on the server
  peek = (): T => untracked(() => this.value)
  subscribe = createSubscribe(this)

  constructor(fn: () => T) {
    this.f = fn
  }

  get value(): T {
    if (this.o && isServerRender) {
      return this.f()
    }
    this.r()
    track(this)
    if (this.t === 3) {
      throw this.e
    }
    return this.b as T
  }

  toJSON(): { value: T } {
    return { value: this.value }
  }

  n(): void {
    if (!this.m) {
      this.m = true
      notify(this)
    }
  }

  r(): void {
    if (this.t === 1) {
      throw new Error('Cycle detected')
    }
    // With subscribers, it is notified of a change. Without them, nothing has changed if no
    // signal was written since the last check.
    if (this.t && (this.s.size ? !this.m : this.g === globalVersion)) {
      return
    }
    if (!this.t || isStale(this)) {
      const prevState = this.t
      const prevValue = this.b
      untrack(this)
      this.t = 1
      try {
        this.b = runWith(this, this.f)
        this.t = 2
      } catch (e) {
        this.e = e
        this.t = 3
      }
      if (this.t === 3 || this.t !== prevState || !Object.is(prevValue, this.b)) {
        this.v++
      }
    }
    this.m = false
    this.g = globalVersion
  }
}

const createEffect = (fn: () => void | (() => void)): (() => void) => {
  let cleanup: void | (() => void)
  let hasRun = false
  let disposed = false
  const runCleanup = () => {
    const c = cleanup
    cleanup = undefined
    if (c) {
      runWith(undefined, c)
    }
  }
  const run = () => {
    // a computed may be notified but not changed, so check the versions
    if (!disposed && (!hasRun || isStale(reactive))) {
      hasRun = true
      runCleanup()
      untrack(reactive)
      cleanup = runWith(reactive, fn)
    }
  }
  const reactive: Reactive = {
    v: 0,
    d: new Map(),
    n: () => pendingEffects.add(run),
  }
  run()
  return () => {
    disposed = true
    pendingEffects.delete(run)
    untrack(reactive)
    runCleanup()
  }
}

/**
 * Apply the updates in `fn` at once. The effects run only once, synchronously at the end of the
 * outermost batch. Outside of a batch, the effects run in a microtask.
 *
 * @experimental
 * `batch` is an experimental feature.
 * The behavior in a component might be changed.
 */
export const batch = <T>(fn: () => T): T => {
  batchDepth++
  try {
    return fn()
  } finally {
    if (!--batchDepth) {
      flush()
    }
  }
}

// for the DOM renderer. `onChange` runs with the effects when a signal read in the scope changes
signalHook.s = (onChange) => {
  const created: unknown[][] = []
  const run = () => isStale(observer) && onChange()
  const rendered: Reactive = { v: 0, s: new Set() }
  const observer: Reactive = {
    v: 0,
    d: new Map(),
    n: () => pendingEffects.add(run),
    h: created,
    p: rendered,
  }
  const dispose = () => {
    // dispose the effects. a signal and a computed are objects
    created.forEach(([item]) => typeof item === 'function' && item())
    created.length = 0
  }
  return ((fn?: () => unknown) => {
    if (fn && observer.c !== undefined) {
      // the props may have changed, so the computeds in the component are evaluated again
      rendered.v++
      globalVersion++
      notify(rendered)
    }
    untrack(observer)
    // it is rendered or unmounted now, so the pending re-render is not needed
    pendingEffects.delete(run)
    if (fn) {
      observer.i = 0
      try {
        const result = runWith(observer, fn)
        if (observer.i !== (observer.c ??= observer.i)) {
          throwOrderError()
        }
        return result
      } catch (e) {
        if (observer.c === undefined) {
          // the component may never be mounted, so do not leave the effects
          dispose()
        }
        throw e
      }
    }
    dispose()
  }) as SignalScope
}

// for the server renderer. `effect()` does nothing in a component on the server, like `useEffect()`
signalHook.r = (fn) => {
  const prev = isServerRender
  isServerRender = true
  try {
    return fn()
  } finally {
    isServerRender = prev
  }
}

/**
 * Create a signal. Reading `.value` in a component, `computed()` or `effect()` tracks it as a
 * dependency, and writing to `.value` re-renders or re-runs them.
 *
 * In a component, the signal is created in the first render and kept until the component is
 * unmounted. `signal()`, `computed()` and `effect()` have to be called in the same order in every
 * render, so do not call them in a condition or a loop. It throws if the order changes.
 *
 * A signal created outside a component is shared by all requests on the server. So the server
 * render reads it as it was created, and ignores a value written to it. Write to it only in the
 * browser. A signal created after `await` in an async component is treated in the same way, so
 * create it before `await`.
 *
 * @experimental
 * `signal` is an experimental feature.
 * The behavior in a component might be changed.
 *
 * @example
 * ```tsx
 * const Counter = () => {
 *   const count = signal(0)
 *   return <button onClick={() => count.value++}>{count}</button>
 * }
 * ```
 */
export const signal = <T>(initialValue: T): Signal<T> =>
  perComponent(0, (getInitialValue) => new SignalNode(getInitialValue()), initialValue)

/**
 * Create a read-only signal derived from other signals.
 * `fn` is evaluated lazily, and the result is cached until a dependency changes.
 *
 * In a component, the computed is created in the first render and kept until the component is
 * unmounted. It is evaluated again with `fn` of the latest render when the component is
 * re-rendered, so it follows the props.
 *
 * @experimental
 * `computed` is an experimental feature.
 * The behavior in a component might be changed.
 */
export const computed = <T>(fn: () => T): ReadonlySignal<T> =>
  perComponent(
    1,
    (getFn) => {
      const rendered = currentObserver?.p
      return new ComputedNode(() => {
        if (rendered) {
          track(rendered)
        }
        return getFn()()
      })
    },
    fn
  )

/**
 * Run `fn` immediately, and re-run it whenever the signals read in it change.
 * If `fn` returns a function, it is called before the next run and on dispose.
 *
 * In a component, the effect is created in the first render and disposed when the component is
 * unmounted. It runs during the first render, so use a `ref` callback to access the DOM.
 * It re-runs only when a signal read in it changes, with `fn` of the latest render. To follow a
 * prop, read it through a `computed()`.
 * On the server, the effect in a component does not run. But the one after `await` in an async
 * component runs and is never disposed, so do not call `effect()` there.
 *
 * @experimental
 * `effect` is an experimental feature.
 * The behavior in a component might be changed.
 *
 * @returns A function to dispose the effect.
 */
export const effect = (fn: () => void | (() => void)): (() => void) =>
  isServerRender ? () => {} : perComponent(2, (getFn) => createEffect(() => getFn()()), fn)

/**
 * Run `fn` without tracking the signals read in it.
 *
 * @experimental
 * `untracked` is an experimental feature.
 * The behavior in a component might be changed.
 */
export const untracked = <T>(fn: () => T): T => runWith(undefined, fn)
