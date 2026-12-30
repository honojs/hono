import type { Context } from '../../context'
import { Hono } from '../../hono'
import { methodOverride } from './index'

describe('Method Override Middleware', () => {
  describe('Form', () => {
    const app = new Hono()
    app.use('/posts/*', methodOverride({ app }))
    app.use('/posts-custom/*', methodOverride({ app, form: 'custom-input-name' }))
    app.on(['post', 'delete'], ['/posts', '/posts-custom'], async (c) => {
      const form = await c.req.formData()
      return c.json({
        method: c.req.method,
        message: form.get('message'),
        contentType: c.req.header('content-type') ?? '',
      })
    })

    describe('multipart/form-data', () => {
      it('Should override POST to DELETE', async () => {
        const form = new FormData()
        form.append('message', 'Hello')
        form.append('_method', 'DELETE')
        const res = await app.request('/posts', {
          body: form,
          method: 'POST',
        })
        expect(res.status).toBe(200)
        const data = await res.json()
        expect(data.method).toBe('DELETE')
        expect(data.message).toBe('Hello')
        expect(data.contentType).toMatch(/^multipart\/form-data;/)
      })

      it('Should override POST to DELETE - with a custom form input name', async () => {
        const form = new FormData()
        form.append('message', 'Hello')
        form.append('custom-input-name', 'DELETE')
        const res = await app.request('/posts-custom', {
          body: form,
          method: 'POST',
        })
        expect(res.status).toBe(200)
        const data = await res.json()
        expect(data.method).toBe('DELETE')
        expect(data.message).toBe('Hello')
        expect(data.contentType).toMatch(/^multipart\/form-data;/)
      })

      it('Should override POST to PATCH - not found', async () => {
        const form = new FormData()
        form.append('message', 'Hello')
        form.append('_method', 'PATCH')
        const res = await app.request('/posts', {
          body: form,
          method: 'POST',
        })
        expect(res.status).toBe(404)
      })

      it.each(['Multipart/Form-Data', 'MULTIPART/FORM-DATA'])(
        'Should override POST to DELETE - with %s and a boundary in Content-Type',
        async (mediaType) => {
          const form = new FormData()
          form.append('message', 'Hello')
          form.append('_method', 'DELETE')
          const formRequest = new Request('http://localhost', { method: 'POST', body: form })
          const contentType = formRequest.headers.get('content-type') as string
          const res = await app.request('/posts', {
            body: await formRequest.arrayBuffer(),
            headers: {
              'Content-Type': contentType.replace('multipart/form-data', mediaType),
            },
            method: 'POST',
          })
          expect(res.status).toBe(200)
          const data = await res.json()
          expect(data.method).toBe('DELETE')
          expect(data.message).toBe('Hello')
        }
      )
    })

    describe('application/x-www-form-urlencoded', () => {
      it.each(['tag', 'tag[]'])('Should preserve repeated %s fields', async (field) => {
        const app = new Hono()
        app.use('/posts', methodOverride({ app }))
        app.delete('/posts', async (c) => {
          const form = await c.req.formData()
          return c.json({ values: form.getAll(field), methodField: form.get('_method') })
        })
        const params = new URLSearchParams([
          ['_method', 'DELETE'],
          [field, 'first'],
          [field, 'second'],
        ])
        const res = await app.request('/posts', { method: 'POST', body: params })
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ values: ['first', 'second'], methodField: null })
      })

      it('Should keep the order of the fields', async () => {
        const app = new Hono()
        app.use('/posts', methodOverride({ app }))
        app.delete('/posts', async (c) => c.text(await c.req.text()))
        const fields = [
          ['tag', 'a'],
          ['tag[]', 'x'],
          ['tag', 'b'],
          ['tag[]', 'y'],
        ]
        const res = await app.request('/posts', {
          method: 'POST',
          body: new URLSearchParams([...fields, ['_method', 'DELETE']]),
        })
        expect(res.status).toBe(200)
        expect([...new URLSearchParams(await res.text())]).toEqual(fields)
      })

      it('Should use the last method field when it is repeated', async () => {
        const app = new Hono()
        app.use('/posts', methodOverride({ app }))
        app.on(['put', 'delete'], '/posts', async (c) =>
          c.json({ method: c.req.method, body: await c.req.text() })
        )
        const res = await app.request('/posts', {
          method: 'POST',
          body: new URLSearchParams([
            ['_method', 'PUT'],
            ['message', 'Hello'],
            ['_method', 'DELETE'],
          ]),
        })
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ method: 'DELETE', body: 'message=Hello' })
      })

      it('Should read the field names in the same way as formData()', async () => {
        const app = new Hono()
        app.use('/posts', methodOverride({ app }))
        app.delete('/posts', async (c) => c.json([...(await c.req.formData())]))
        const createRequest = (body: string) =>
          new Request('http://localhost/posts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
          })
        const res = await app.request(createRequest('?a=1&b=2&_method=DELETE'))
        expect(await res.json()).toEqual([...(await createRequest('?a=1&b=2').formData())])
      })

      it('Should override POST to DELETE', async () => {
        const params = new URLSearchParams()
        params.append('message', 'Hello')
        params.append('_method', 'DELETE')
        const res = await app.request('/posts', {
          body: params,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          method: 'POST',
        })
        expect(res.status).toBe(200)
        const data = await res.json()
        expect(data.method).toBe('DELETE')
        expect(data.message).toBe('Hello')
        expect(data.contentType).toBe('application/x-www-form-urlencoded')
      })

      it('Should override POST to DELETE - with a custom form input name', async () => {
        const params = new URLSearchParams()
        params.append('message', 'Hello')
        params.append('custom-input-name', 'DELETE')
        const res = await app.request('/posts-custom', {
          body: params,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          method: 'POST',
        })
        expect(res.status).toBe(200)
        const data = await res.json()
        expect(data.method).toBe('DELETE')
        expect(data.message).toBe('Hello')
        expect(data.contentType).toBe('application/x-www-form-urlencoded')
      })

      it('Should override POST to DELETE - with charset in Content-Type', async () => {
        const params = new URLSearchParams()
        params.append('message', 'Hello')
        params.append('_method', 'DELETE')
        const res = await app.request('/posts', {
          body: params,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          method: 'POST',
        })
        expect(res.status).toBe(200)
        const data = await res.json()
        expect(data.method).toBe('DELETE')
        expect(data.message).toBe('Hello')
      })

      it.each([
        'Application/X-WWW-Form-Urlencoded',
        'APPLICATION/X-WWW-FORM-URLENCODED',
        'Application/X-WWW-Form-Urlencoded; charset=UTF-8',
        'APPLICATION/X-WWW-FORM-URLENCODED;charset=utf-8',
      ])('Should override POST to DELETE - with %s in Content-Type', async (contentType) => {
        const params = new URLSearchParams()
        params.append('message', 'Hello')
        params.append('_method', 'DELETE')
        const res = await app.request('/posts', {
          body: params,
          headers: {
            'Content-Type': contentType,
          },
          method: 'POST',
        })
        expect(res.status).toBe(200)
        const data = await res.json()
        expect(data.method).toBe('DELETE')
        expect(data.message).toBe('Hello')
        expect(data.contentType).toBe(contentType)
      })

      it('Should override POST to PATCH - not found', async () => {
        const form = new FormData()
        form.append('message', 'Hello')
        form.append('_method', 'PATCH')
        const res = await app.request('/posts', {
          body: form,
          method: 'POST',
        })
        expect(res.status).toBe(404)
      })
    })
  })

  describe('Header', () => {
    const app = new Hono()
    app.use('/posts/*', methodOverride({ app, header: 'X-METHOD-OVERRIDE' }))
    app.on(['get', 'post', 'delete'], '/posts', async (c) => {
      return c.json({
        method: c.req.method,
        headerValue: c.req.header('X-METHOD-OVERRIDE') ?? null,
      })
    })

    it('Should override POST to DELETE', async () => {
      const res = await app.request('/posts', {
        method: 'POST',
        headers: {
          'X-METHOD-OVERRIDE': 'DELETE',
        },
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        method: 'DELETE',
        headerValue: null,
      })
    })

    it('Should not override GET request', async () => {
      const res = await app.request('/posts', {
        method: 'GET',
        headers: {
          'X-METHOD-OVERRIDE': 'DELETE',
        },
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        method: 'GET',
        headerValue: 'DELETE', // It does not modify the headers.
      })
    })
  })

  describe('Query', () => {
    const app = new Hono()
    app.use('/posts/*', methodOverride({ app, query: '_method' }))
    app.on(['get', 'post', 'delete'], '/posts', async (c) => {
      return c.json({
        method: c.req.method,
        queryValue: c.req.query('_method') ?? null,
      })
    })

    it('Should override POST to DELETE', async () => {
      const res = await app.request('/posts?_method=delete', {
        method: 'POST',
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        method: 'DELETE',
        queryValue: null,
      })
    })

    it('Should override POST to DELETE when the request has a body', async () => {
      const app = new Hono()
      app.use('/posts/*', methodOverride({ app, query: '_method' }))
      app.on(['post', 'delete'], '/posts', async (c) => {
        return c.json({
          method: c.req.method,
          body: await c.req.text(),
          queryValue: c.req.query('_method') ?? null,
        })
      })
      const res = await app.request('/posts?_method=delete', {
        method: 'POST',
        body: new URLSearchParams({ message: 'Hello' }),
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        method: 'DELETE',
        body: 'message=Hello',
        queryValue: null,
      })
    })

    it('Should not override GET request', async () => {
      const res = await app.request('/posts?_method=delete', {
        method: 'GET',
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        method: 'GET',
        queryValue: 'delete', // It does not modify the queries.
      })
    })
  })

  describe('Override to GET or HEAD', () => {
    const handler = (c: Context) =>
      c.json({
        method: c.req.method,
        contentType: c.req.header('content-type') ?? null,
        contentLength: c.req.header('content-length') ?? null,
      })
    const createApp = (options: Record<string, string>) => {
      const app = new Hono()
      app.use('/posts', methodOverride({ app, ...options }))
      app.on(['get', 'post'], '/posts', handler)
      return app
    }

    it.each(['GET', 'HEAD', 'get'])(
      'Should override POST with a body to %s by header',
      async (method) => {
        const res = await createApp({ header: 'X-METHOD-OVERRIDE' }).request('/posts', {
          method: 'POST',
          headers: { 'X-METHOD-OVERRIDE': method, 'Content-Type': 'text/plain' },
          body: 'Hello',
        })
        expect(res.status).toBe(200)
        if (method !== 'HEAD') {
          expect(await res.json()).toEqual({
            method: 'GET',
            contentType: null,
            contentLength: null,
          })
        }
      }
    )

    it('Should override POST with a body to GET by query', async () => {
      const res = await createApp({ query: '_method' }).request('/posts?_method=GET', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'Hello',
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ method: 'GET', contentType: null, contentLength: null })
    })

    it('Should override POST to GET by multipart/form-data', async () => {
      const form = new FormData()
      form.append('message', 'Hello')
      form.append('_method', 'GET')
      const res = await createApp({}).request('/posts', { method: 'POST', body: form })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ method: 'GET', contentType: null, contentLength: null })
    })

    it('Should override POST to GET by application/x-www-form-urlencoded', async () => {
      const res = await createApp({}).request('/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ message: 'Hello', _method: 'GET' }),
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ method: 'GET', contentType: null, contentLength: null })
    })
  })

  describe('Content-Length after removing the method field', () => {
    it('Should not keep the Content-Length of the original form body', async () => {
      const app = new Hono()
      app.use('/posts', methodOverride({ app }))
      app.delete('/posts', async (c) => {
        const body = await c.req.text()
        const contentLength = c.req.header('content-length')
        return c.json({ body, contentLength: contentLength ?? null })
      })
      const res = await app.request('/posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': '28',
        },
        body: '_method=DELETE&message=Hello',
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ body: 'message=Hello', contentLength: null })
    })
  })

  describe('HEAD and OPTIONS requests', () => {
    const createApp = (options: { header: string } | { query: string } | object) => {
      const app = new Hono()
      app.use('/posts', methodOverride({ app, ...options }))
      app.on(['GET', 'OPTIONS', 'DELETE'], '/posts', (c) => {
        c.header('X-Handled-Method', c.req.method)
        return c.text('ok')
      })
      return app
    }

    it.each(['HEAD', 'OPTIONS'])('Should not override %s request by header', async (method) => {
      const res = await createApp({ header: 'X-METHOD-OVERRIDE' }).request('/posts', {
        method,
        headers: { 'X-METHOD-OVERRIDE': 'DELETE' },
      })
      expect(res.headers.get('X-Handled-Method')).toBe(method)
    })

    it.each(['HEAD', 'OPTIONS'])('Should not override %s request by query', async (method) => {
      const res = await createApp({ query: '_method' }).request('/posts?_method=DELETE', {
        method,
      })
      expect(res.headers.get('X-Handled-Method')).toBe(method)
    })

    it('Should not override OPTIONS request by form', async () => {
      const res = await createApp({}).request('/posts', {
        method: 'OPTIONS',
        body: new URLSearchParams({ _method: 'DELETE' }),
      })
      expect(res.headers.get('X-Handled-Method')).toBe('OPTIONS')
    })
  })
})
