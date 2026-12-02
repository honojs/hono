/**
 * Constant used to mark a composed handler.
 */
export const COMPOSED_HANDLER = '__COMPOSED_HANDLER'

/**
 * Constant used to mark a handler that the app registers as two or more handlers.
 */
// `Symbol.for()`, so it is the same one even if two copies of hono are loaded
export const HANDLER_PARTS: unique symbol = Symbol.for('hono.handlerParts')
