import type { JwtVariables } from '../jwt/jwt'
export { jwk } from './jwk'
import type {} from '../..'

declare module '../..' {
  interface ContextVariableMap extends JwtVariables<unknown> {}
}
