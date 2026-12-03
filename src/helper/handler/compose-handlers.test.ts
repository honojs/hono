import { expectTypeOf } from 'vitest'
import { hc } from '../../client'
import type { InferResponseType } from '../../client'
import { Context } from '../../context'
import { Hono } from '../../hono'
import { validator } from '../../validator'
import { composeHandlers } from './compose-handlers'
import { defineMiddleware } from './define-middleware'

describe('composeHandlers', () => {
  const order: string[] = []
  const auth = defineMiddleware<{ Variables: { user: string } }>(async (c, next) => {
    order.push('auth:before')
    c.set('user', 'u1')
    await next()
    order.push(`auth:after:${c.res.status}`)
    c.header('X-After', 'yes')
  })
  const count = defineMiddleware<{ Variables: { count: number } }>(async (c, next) => {
    order.push('count')
    c.set('count', 1)
    await next()
  })
  beforeEach(() => {
    order.length = 0
  })

  it('Should run the middleware and the handler in order', async () => {
    const handler = composeHandlers(auth, count, (c) => {
      expectTypeOf(c.var.user).toEqualTypeOf<string>()
      expectTypeOf(c.var.count).toEqualTypeOf<number>()
      order.push('handler')
      return c.json({ user: c.var.user, count: c.var.count })
    })
    const app = new Hono().get('/', handler)
    const res = await app.request('/')
    expect(await res.json()).toEqual({ user: 'u1', count: 1 })
    expect(res.headers.get('X-After')).toBe('yes')
    expect(order).toEqual(['auth:before', 'count', 'handler', 'auth:after:200'])
  })

  it('Should be registered one by one', () => {
    const handler = (c: { text: (s: string) => Response }) => c.text('hi')
    const app = new Hono().get('/', composeHandlers(auth, count, handler))
    expect(app.routes.map((r) => r.handler)).toEqual([auth, count, handler])
  })

  it('Should return the handler as it is when it is the only one', () => {
    const handler = () => new Response('hi')
    expect(composeHandlers(handler)).toBe(handler)
  })

  it('Should run the code after next() when the handler throws', async () => {
    const app = new Hono().get(
      '/',
      composeHandlers(auth, () => {
        throw new Error('boom')
      })
    )
    app.onError((_e, c) => c.text('handled', 500))
    const res = await app.request('/')
    expect(await res.text()).toBe('handled')
    expect(res.headers.get('X-After')).toBe('yes')
    expect(order).toEqual(['auth:before', 'auth:after:500'])
  })

  it('Should compose only middleware', async () => {
    const both = composeHandlers(auth, count)
    const app = new Hono().use(both).get('/', (c) => c.text('hi'))
    const res = await app.request('/')
    expect(await res.text()).toBe('hi')
    expect(order).toEqual(['auth:before', 'count', 'auth:after:200'])
  })

  it('Should work when it is called without an app', async () => {
    const handler = composeHandlers(auth, (c) => c.text(c.var.user))
    const app = new Hono().get('/', (c, next) => handler(c as never, next))
    const res = await app.request('/')
    expect(await res.text()).toBe('u1')
    expect(res.headers.get('X-After')).toBe('yes')
  })

  it('Should call the next handler when only middleware are called without an app', async () => {
    const both = composeHandlers(auth, count)
    const app = new Hono()
      .use((c, next) => both(c as never, next))
      .get('/', (c) => {
        order.push('handler')
        return c.text('ok')
      })
    const res = await app.request('/')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
    expect(res.headers.get('X-After')).toBe('yes')
    expect(order).toEqual(['auth:before', 'count', 'handler', 'auth:after:200'])
  })

  describe('Error handling when it is called without an app', () => {
    const boom = composeHandlers(auth, () => {
      throw new Error('boom')
    })

    it('Should run the code after next() when the handler throws', async () => {
      const app = new Hono().get('/', (c, next) => boom(c as never, next))
      app.onError((e, c) => c.text(`root: ${e.message}`, 500))
      const res = await app.request('/')
      expect(res.status).toBe(500)
      expect(await res.text()).toBe('root: boom')
      expect(res.headers.get('X-After')).toBe('yes')
      expect(order).toEqual(['auth:before', 'auth:after:500'])
    })

    it('Should throw when the Context does not have the error handler', async () => {
      const c = new Context(new Request('http://localhost/'))
      await expect(boom(c as never, async () => {})).rejects.toThrow('boom')
      expect(order).toEqual(['auth:before'])
    })

    it('Should use the error handler of the sub app', async () => {
      const sub = new Hono().get('/', (c, next) => boom(c as never, next))
      sub.onError((e, c) => c.text(`sub: ${e.message}`, 500))
      const app = new Hono()
      app.onError((e, c) => c.text(`root: ${e.message}`, 500))
      app.route('/sub', sub)
      app.get('/', (c, next) => boom(c as never, next))

      let res = await app.request('/sub')
      expect(await res.text()).toBe('sub: boom')
      expect(res.headers.get('X-After')).toBe('yes')

      res = await app.request('/')
      expect(await res.text()).toBe('root: boom')
    })

    it('Should use the error handler of the nested sub app', async () => {
      const inner = new Hono().get('/', (c, next) => boom(c as never, next))
      inner.onError((e, c) => c.text(`inner: ${e.message}`, 500))
      const sub = new Hono()
      sub.onError((e, c) => c.text(`sub: ${e.message}`, 500))
      sub.route('/inner', inner)
      const app = new Hono().route('/sub', sub)

      const res = await app.request('/sub/inner')
      expect(await res.text()).toBe('inner: boom')
    })

    it('Should use the error handler of the sub app whose middleware is around it', async () => {
      const sub = new Hono().use(async (_c, next) => {
        await next()
      })
      sub.onError((e, c) => c.text(`sub: ${e.message}`, 500))
      const app = new Hono()
      app.onError((e, c) => c.text(`root: ${e.message}`, 500))
      app.route('/', sub)
      app.get('/', (c, next) => boom(c as never, next))

      const res = await app.request('/')
      expect(await res.text()).toBe('sub: boom')
    })

    it('Should not use the error handler of the sub app that it has left', async () => {
      const inner = new Hono().get('/', (c) => c.text('inner'))
      inner.onError((e, c) => c.text(`inner: ${e.message}`, 500))
      const sub = new Hono().use(async (c, next) => {
        await next()
        return boom(c as never, next)
      })
      sub.onError((e, c) => c.text(`sub: ${e.message}`, 500))
      const app = new Hono()
      app.onError((e, c) => c.text(`root: ${e.message}`, 500))
      app.route('/', sub)
      app.route('/', inner)

      const res = await app.request('/')
      expect(await res.text()).toBe('sub: boom')
    })
  })

  it('Should keep the types for the client', () => {
    const query = validator('query', () => ({ page: '1' }))
    const handler = composeHandlers(auth, query, (c) =>
      c.json({ page: c.req.valid('query').page, user: c.var.user })
    )
    const app = new Hono().get('/posts', handler)
    const client = hc<typeof app>('http://localhost')
    expectTypeOf<Parameters<typeof client.posts.$get>[0]>().toEqualTypeOf<{
      query: { page: string | string[] }
    }>()
    expectTypeOf<InferResponseType<typeof client.posts.$get>>().toEqualTypeOf<{
      page: string
      user: string
    }>()
  })
})
