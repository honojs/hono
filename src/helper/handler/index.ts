/**
 * @module
 * Handler Helper for Hono.
 */

export { defineHandler } from '../factory/define-handler'
export { defineMiddleware } from '../factory/define-middleware'
export { composeHandlers } from '../factory/compose-handlers'
export type {
  DefineHandler,
  StandardSchema,
  ValidationIssue,
  ValidationFailure,
} from '../factory/define-handler'
