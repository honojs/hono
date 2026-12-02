import type { Env, HandlerResponse, Input, MiddlewareHandler } from '../../types'

/**
 * `defineMiddleware()` defines a middleware with the types.
 *
 * @see {@link https://hono.dev/docs/helpers/factory#definemiddleware}
 *
 * @example
 * ```ts
 * const auth = defineMiddleware<{ Variables: { user: User } }>(async (c, next) => {
 *   c.set('user', await getUser(c))
 *   await next()
 * })
 * ```
 */
export const defineMiddleware = <
  E extends Env = any,
  P extends string = string,
  I extends Input = {},
  R extends HandlerResponse<any> | void = void,
>(
  middleware: MiddlewareHandler<E, P, I, R extends void ? Response : R>
): MiddlewareHandler<E, P, I, R extends void ? Response : R> => middleware
