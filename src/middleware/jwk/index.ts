import type { JwtVariables } from '../jwt/jwt'
export { jwk } from './jwk'

declare module '../..' {
  interface ContextVariableMap extends JwtVariables<unknown> {}
}
