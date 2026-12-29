import { Hono as QuickHono } from 'hono/quick'
import { Hono } from 'hono/tiny'
import 'hono/jwk'
import 'hono/jwt'
import 'hono/language'
import 'hono/request-id'
import 'hono/secure-headers'
import 'hono/timing'

export const app = new Hono().get('/', (c) => {
  const jwtPayload: unknown = c.get('jwtPayload')
  const language: string = c.get('language')
  const requestId: string = c.var.requestId
  const nonce: string | undefined = c.get('secureHeadersNonce')
  const metric: object | undefined = c.get('metric')
  // @ts-expect-error unknown keys stay invalid
  c.get('unknownKey')
  return c.json({ jwtPayload: !!jwtPayload, language, requestId, nonce, hasMetric: !!metric })
})

export const quickApp = new QuickHono().get('/', (c) => c.text(c.get('requestId')))
