import type { JwtVariables } from '../jwt/jwt'
export { jwk } from './jwk'

declare module '../../context' {
  interface ContextVariableMap extends JwtVariables<unknown> {}
}
