import { Hono } from 'hono'
import 'hono/jwk'

export const app = new Hono().get('/', (c) => {
  const jwtPayload: unknown = c.get('jwtPayload')
  return c.json({ jwtPayload: !!jwtPayload })
})
