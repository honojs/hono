import { appendTrailingSlash, trimTrailingSlash } from '.'
import { Hono } from '../../hono'

describe('Resolve trailing slash', () => {
  describe('trimTrailingSlash middleware', () => {
    const app = new Hono({ strict: true })
    app.use('*', trimTrailingSlash())

    app.get('/', async (c) => {
      return c.text('ok')
    })
    app.get('/the/example/endpoint/without/trailing/slash', async (c) => {
      return c.text('ok')
    })

    it('should handle GET request for root path correctly', async () => {
      const resp = await app.request('/')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle GET request for path without trailing slash correctly', async () => {
      const resp = await app.request('/the/example/endpoint/without/trailing/slash')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle GET request for path with trailing slash correctly', async () => {
      const resp = await app.request('/the/example/endpoint/without/trailing/slash/')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/without/trailing/slash')
    })

    it('should preserve query parameters when redirecting', async () => {
      const resp = await app.request('/the/example/endpoint/without/trailing/slash/?exampleParam=1')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/without/trailing/slash')
      expect(loc.searchParams.get('exampleParam')).toBe('1')
    })

    it('should handle HEAD request for root path correctly', async () => {
      const resp = await app.request('/', { method: 'HEAD' })

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle HEAD request for path without trailing slash correctly', async () => {
      const resp = await app.request('/the/example/endpoint/without/trailing/slash', {
        method: 'HEAD',
      })

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle HEAD request for path with trailing slash correctly', async () => {
      const resp = await app.request('/the/example/endpoint/without/trailing/slash/', {
        method: 'HEAD',
      })
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/without/trailing/slash')
    })

    it('should preserve query parameters when redirecting HEAD requests', async () => {
      const resp = await app.request(
        '/the/example/endpoint/without/trailing/slash/?exampleParam=1',
        { method: 'HEAD' }
      )
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/without/trailing/slash')
      expect(loc.searchParams.get('exampleParam')).toBe('1')
    })
  })

  describe('trimTrailingSlash middleware with alwaysRedirect option', () => {
    const app = new Hono()
    app.use('*', trimTrailingSlash({ alwaysRedirect: true }))

    app.get('/', async (c) => {
      return c.text('ok')
    })
    app.get('/my-path/*', async (c) => {
      return c.text('wildcard')
    })
    app.get('/exact-path', async (c) => {
      return c.text('exact')
    })

    it('should handle GET request for root path correctly', async () => {
      const resp = await app.request('/')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should redirect wildcard route with trailing slash', async () => {
      const resp = await app.request('/my-path/something/else/')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/my-path/something/else')
    })

    it('should not redirect wildcard route without trailing slash', async () => {
      const resp = await app.request('/my-path/something/else')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
      expect(await resp.text()).toBe('wildcard')
    })

    it('should redirect exact route with trailing slash', async () => {
      const resp = await app.request('/exact-path/')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/exact-path')
    })

    it('should preserve query parameters when redirecting', async () => {
      const resp = await app.request('/my-path/something/?param=1')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/my-path/something')
      expect(loc.searchParams.get('param')).toBe('1')
    })

    it('should handle HEAD request for wildcard route with trailing slash', async () => {
      const resp = await app.request('/my-path/something/', { method: 'HEAD' })
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/my-path/something')
    })
  })

  describe.each([{ alwaysRedirect: false }, { alwaysRedirect: true }])(
    'trimTrailingSlash middleware with multiple trailing slashes and %o',
    (options) => {
      const app = new Hono()
      app.use(trimTrailingSlash(options))
      app.get('/', (c) => c.text('ok'))
      app.get('/foo', (c) => c.text('ok'))

      it.each([
        ['/foo//', '/foo'],
        ['/foo///?a=1&b=/', '/foo?a=1&b=/'],
        ['/foo//bar//', '/foo//bar'],
        ['//', '/'],
        ['///?a=1', '/?a=1'],
        ['//example.com//', '//example.com'],
      ])('should redirect %s to %s at once', async (from, to) => {
        for (const method of ['GET', 'HEAD']) {
          const res = await app.request(`http://localhost${from}`, { method })
          expect(res.status).toBe(301)
          expect(res.headers.get('location')).toBe(`http://localhost${to}`)
          const next = await app.request(res.headers.get('location')!, { method })
          expect(next.status).not.toBe(301)
        }
      })

      it('should not be slow with many slashes in the middle of the path', async () => {
        const path = '/foo' + '/'.repeat(100000) + 'a'
        const start = performance.now()
        const res = await app.request(`http://localhost${path}/`)
        expect(res.headers.get('location')).toBe(`http://localhost${path}`)
        expect(performance.now() - start).toBeLessThan(1000)
      })
    }
  )

  describe('appendTrailingSlash middleware', () => {
    const app = new Hono({ strict: true })
    app.use('*', appendTrailingSlash())

    app.get('/', async (c) => {
      return c.text('ok')
    })
    app.get('/the/example/endpoint/with/trailing/slash/', async (c) => {
      return c.text('ok')
    })
    app.get('/the/example/simulate/a.file', async (c) => {
      return c.text('ok')
    })

    it('should handle GET request for root path correctly', async () => {
      const resp = await app.request('/')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle GET request for file-like paths correctly', async () => {
      const resp = await app.request('/the/example/simulate/a.file')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle GET request for path with trailing slash correctly', async () => {
      const resp = await app.request('/the/example/endpoint/with/trailing/slash/')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should redirect path without trailing slash to one with it', async () => {
      const resp = await app.request('/the/example/endpoint/with/trailing/slash')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/with/trailing/slash/')
    })

    it('should preserve query parameters when redirecting', async () => {
      const resp = await app.request('/the/example/endpoint/with/trailing/slash?exampleParam=1')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/with/trailing/slash/')
      expect(loc.searchParams.get('exampleParam')).toBe('1')
    })

    it('should handle HEAD request for root path correctly', async () => {
      const resp = await app.request('/', { method: 'HEAD' })

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle HEAD request for file-like paths correctly', async () => {
      const resp = await app.request('/the/example/simulate/a.file', { method: 'HEAD' })

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should handle HEAD request for path with trailing slash correctly', async () => {
      const resp = await app.request('/the/example/endpoint/with/trailing/slash/', {
        method: 'HEAD',
      })

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should redirect HEAD request for path without trailing slash to one with it', async () => {
      const resp = await app.request('/the/example/endpoint/with/trailing/slash', {
        method: 'HEAD',
      })
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/with/trailing/slash/')
    })

    it('should preserve query parameters when redirecting HEAD requests', async () => {
      const resp = await app.request('/the/example/endpoint/with/trailing/slash?exampleParam=1', {
        method: 'HEAD',
      })
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/the/example/endpoint/with/trailing/slash/')
      expect(loc.searchParams.get('exampleParam')).toBe('1')
    })
  })

  describe('appendTrailingSlash middleware with skip option', () => {
    const hasExtension = (path: string): boolean => /\.\w+$/.test(path.split('/').at(-1) ?? '')
    const app = new Hono({ strict: true })
    app.use('*', appendTrailingSlash({ skip: hasExtension }))

    app.get('/page/', (c) => c.text('ok'))

    it('should not redirect paths with file extensions', async () => {
      const resp = await app.request('/foo.html')

      expect(resp.status).toBe(404)
    })

    it('should redirect paths without file extensions', async () => {
      const resp = await app.request('/page')

      expect(resp.status).toBe(301)
      const loc = new URL(resp.headers.get('location')!)
      expect(loc.pathname).toBe('/page/')
    })
  })

  describe('appendTrailingSlash middleware with alwaysRedirect and skip options', () => {
    const hasExtension = (path: string): boolean => /\.\w+$/.test(path.split('/').at(-1) ?? '')
    const app = new Hono()
    app.use('*', appendTrailingSlash({ alwaysRedirect: true, skip: hasExtension }))

    app.get('/', (c) => c.text('ok'))
    app.get('/my-path/*', (c) => c.text('wildcard'))

    it('should redirect paths without extensions', async () => {
      const resp = await app.request('/my-path/something')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/my-path/something/')
    })

    it('should not redirect paths with file extensions', async () => {
      const resp = await app.request('/my-path/style.css')

      expect(resp.status).toBe(200)
    })

    it('should not redirect paths with extensions like .html', async () => {
      const resp = await app.request('/my-path/page.html')

      expect(resp.status).toBe(200)
    })

    it('should handle HEAD request for paths with extensions', async () => {
      const resp = await app.request('/my-path/script.js', { method: 'HEAD' })

      expect(resp.status).toBe(200)
    })
  })

  describe('appendTrailingSlash middleware with alwaysRedirect option', () => {
    const app = new Hono()
    app.use('*', appendTrailingSlash({ alwaysRedirect: true }))

    app.get('/', async (c) => {
      return c.text('ok')
    })
    app.get('/my-path/*', async (c) => {
      return c.text('wildcard')
    })
    app.get('/exact-path/', async (c) => {
      return c.text('exact')
    })

    it('should handle GET request for root path correctly', async () => {
      const resp = await app.request('/')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
    })

    it('should redirect wildcard route without trailing slash', async () => {
      const resp = await app.request('/my-path/something/else')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/my-path/something/else/')
    })

    it('should not redirect wildcard route with trailing slash', async () => {
      const resp = await app.request('/my-path/something/else/')

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(200)
      expect(await resp.text()).toBe('wildcard')
    })

    it('should redirect exact route without trailing slash', async () => {
      const resp = await app.request('/exact-path')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/exact-path/')
    })

    it('should preserve query parameters when redirecting', async () => {
      const resp = await app.request('/my-path/something?param=1')
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/my-path/something/')
      expect(loc.searchParams.get('param')).toBe('1')
    })

    it('should handle HEAD request for wildcard route without trailing slash', async () => {
      const resp = await app.request('/my-path/something', { method: 'HEAD' })
      const loc = new URL(resp.headers.get('location')!)

      expect(resp).not.toBeNull()
      expect(resp.status).toBe(301)
      expect(loc.pathname).toBe('/my-path/something/')
    })
  })
})
