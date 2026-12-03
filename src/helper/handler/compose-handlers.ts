import { toError } from '../../compose'
import type { Context } from '../../context'
import type {
  Env,
  H,
  Handler,
  HandlerResponse,
  Input,
  IntersectNonAnyTypes,
  MiddlewareHandler,
  Next,
} from '../../types'
import { HANDLER_PARTS } from '../../utils/constants'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyMiddleware = MiddlewareHandler<any, any, any>

// The Env of each middleware, e.g. `Variables` set by `c.set()`
export type MiddlewareEnvs<M extends AnyMiddleware[]> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [K in keyof M]: M[K] extends MiddlewareHandler<infer ME, any, any> ? ME : never
}

// The Input of the middleware, e.g. the one a validator adds
type MiddlewareInput<M extends unknown[]> = M extends [infer First, ...infer Rest]
  ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (First extends MiddlewareHandler<any, any, infer I> ? I : {}) & MiddlewareInput<Rest>
  : {}

export interface ComposeHandlers<E extends Env, P extends string> {
  <
    E2 extends Env = E,
    P2 extends string = P,
    M extends AnyMiddleware[] = [],
    I extends Input = MiddlewareInput<M>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    R extends HandlerResponse<any> = any,
  >(
    ...handlers: [
      ...middleware: M,
      handler: H<IntersectNonAnyTypes<[E2, ...MiddlewareEnvs<M>]>, P2, I, R>,
    ]
  ): Handler<E2, P2, I, R>
  // Only middleware
  <M extends AnyMiddleware[]>(
    ...middleware: M
  ): MiddlewareHandler<IntersectNonAnyTypes<MiddlewareEnvs<M>>, P, MiddlewareInput<M>>
}

/**
 * `composeHandlers()` makes one handler from middleware and a handler.
 * The app registers them one by one, so they run in the same way as `app.get(path, ...handlers)`.
 *
 * @experimental
 *
 * @example
 * ```ts
 * const handler = composeHandlers(auth, logger(), (c) => c.json({ user: c.var.user }))
 * app.get('/me', handler)
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const composeHandlers: ComposeHandlers<any, any> = (...handlers: H[]): any => {
  if (handlers.length === 1) {
    return handlers[0]
  }
  // Used only when it is called without the app.
  // It handles an error as the app does, so the code after `await next()` runs
  const composed = async (c: Context, next?: Next): Promise<Response> => {
    const dispatch = async (i: number): Promise<void> => {
      if (i === handlers.length) {
        return next?.()
      }
      let res
      try {
        res = await handlers[i](c, () => dispatch(i + 1))
      } catch (err) {
        if (!c.errorHandler) {
          throw err
        }
        c.error = toError(err)
        res = await c.errorHandler(c.error, c)
      }
      if (res) {
        c.res = res
      }
    }
    await dispatch(0)
    return c.res
  }
  return Object.assign(composed, { [HANDLER_PARTS]: handlers })
}
