import type { RequestIdVariables } from './request-id'
export type { RequestIdVariables }
export { requestId } from './request-id'

declare module '../../index.js' {
  interface ContextVariableMap extends RequestIdVariables {}
}
