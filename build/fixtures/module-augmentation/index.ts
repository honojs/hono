import { Hono } from 'hono'
import 'hono/jwt'
import 'hono/language'
import 'hono/request-id'
import 'hono/secure-headers'
import 'hono/timing'

// These middleware add their variables to `ContextVariableMap` with `declare module`.
// The augmentation must reach `hono` under `moduleResolution: NodeNext` too.
export const app = new Hono().get('/', (c) => {
  const jwtPayload: unknown = c.get('jwtPayload')
  const language: string = c.get('language')
  const requestId: string = c.get('requestId')
  const nonce: string | undefined = c.get('secureHeadersNonce')
  const metric: object | undefined = c.get('metric')
  const userId: string = c.get('user').id
  return c.json({
    jwtPayload: !!jwtPayload,
    language,
    requestId,
    nonce,
    userId,
    hasMetric: !!metric,
  })
})
