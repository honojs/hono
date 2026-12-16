import type { RequestIdVariables } from './request-id'
export type { RequestIdVariables }
export { requestId } from './request-id'

declare module '../../context' {
  interface ContextVariableMap extends RequestIdVariables {}
}
