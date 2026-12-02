import { composeHandlers, defineHandler, defineMiddleware } from '.'
import { Hono } from '../../hono'
import * as factory from '../factory'

describe('hono/handler', () => {
  it('Should export the same functions as hono/factory', () => {
    expect(defineHandler).toBe(factory.defineHandler)
    expect(defineMiddleware).toBe(factory.defineMiddleware)
    expect(composeHandlers).toBe(factory.composeHandlers)
  })

  it('Should define a handler with middleware', async () => {
    const auth = defineMiddleware<{ Variables: { user: string } }>(async (c, next) => {
      c.set('user', 'u1')
      await next()
    })
    const app = new Hono().get(
      '/',
      defineHandler(auth, (c) => ({ user: c.var.user }))
    )
    expect(await (await app.request('/')).json()).toEqual({ user: 'u1' })
  })
})
