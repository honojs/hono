import { HTTPException } from './http-exception'
import { cloneRawRequest, HonoRequest } from './request'
import type { RouterRoute } from './types'

type RecursiveRecord<K extends string, T> = {
  [key in K]: T | RecursiveRecord<K, T>
}

describe('Query', () => {
  test('req.query() and req.queries()', () => {
    const rawRequest = new Request('http://localhost?page=2&tag=A&tag=B')
    const req = new HonoRequest(rawRequest)

    const page = req.query('page')
    expect(page).not.toBeUndefined()
    expect(page).toBe('2')

    const q = req.query('q')
    expect(q).toBeUndefined()

    const tags = req.queries('tag')
    expect(tags).not.toBeUndefined()
    expect(tags).toEqual(['A', 'B'])

    const q2 = req.queries('q2')
    expect(q2).toBeUndefined()
  })

  test('query() preserves the order of encoded and unencoded duplicate keys', () => {
    const req = new HonoRequest(new Request('http://localhost?item%5B%5D=first&item[]=second'))

    expect(req.query('item[]')).toBe('first')
    expect(req.query()).toEqual({ 'item[]': 'first' })
    expect(req.queries('item[]')).toEqual(['first', 'second'])
  })

  test('decode special chars', () => {
    const rawRequest = new Request('http://localhost?mail=framework%40hono.dev&tag=%401&tag=%402')
    const req = new HonoRequest(rawRequest)

    const mail = req.query('mail')
    expect(mail).toBe('framework@hono.dev')

    const tags = req.queries('tag')
    expect(tags).toEqual(['@1', '@2'])
  })
})

describe('Param', () => {
  test('req.param() on an unmatched request', () => {
    const req = new HonoRequest(new Request('http://localhost/'))

    expect(req.param('id')).toBeUndefined()
    expect(req.param()).toEqual({})
  })

  test('req.param() should return empty string for zero-length match', () => {
    // Simulate a route like '/:remaining{.*}' matching '/'
    const rawRequest = new Request('http://localhost/')
    const req = new HonoRequest<'/:remaining{.*}'>(rawRequest, '/', [
      [[[undefined, {} as RouterRoute], { remaining: 0 }]],
      [''], // ParamStash with empty string for remaining
    ])

    // Single param access should be empty string, not undefined
    expect(req.param('remaining')).toBe('')

    // All params should include key with empty string value
    const all = req.param()
    expect(all).toEqual({ remaining: '' })
  })
  test('req.param() with ParamStash', () => {
    const rawRequest = new Request('http://localhost?page=2&tag=A&tag=B')
    const req = new HonoRequest<'/:id/:name'>(rawRequest, '/123/key', [
      [
        [[undefined, {} as RouterRoute], { id: 0 }],
        [[undefined, {} as RouterRoute], { id: 0, name: 1 }],
      ],
      ['123', 'key'],
    ])

    expect(req.param('id')).toBe('123')
    expect(req.param('name')).toBe(undefined)

    req.routeIndex = 1
    expect(req.param('id')).toBe('123')
    expect(req.param('name')).toBe('key')
  })

  test('req.param() without ParamStash', () => {
    const rawRequest = new Request('http://localhost?page=2&tag=A&tag=B')
    const req = new HonoRequest<'/:id/:name'>(rawRequest, '/123/key', [
      [
        [[undefined, {} as RouterRoute], { id: '123' }],
        [[undefined, {} as RouterRoute], { id: '456', name: 'key' }],
      ],
    ])

    expect(req.param('id')).toBe('123')
    expect(req.param('name')).toBe(undefined)

    req.routeIndex = 1
    expect(req.param('id')).toBe('456')
    expect(req.param('name')).toBe('key')
  })

  test('req.param() returns empty string for missing param', () => {
    const rawRequest = new Request('http://localhost')
    const req = new HonoRequest<'/:remaining'>(rawRequest, '/', [
      [[[undefined, {} as RouterRoute], { remaining: 0 }]],
      [''],
    ])
    expect(req.param('remaining')).toBe('')
  })

  test('req.param() without argument returns object with empty string for missing param', () => {
    const rawRequest = new Request('http://localhost')
    const req = new HonoRequest<'/:remaining'>(rawRequest, '/', [
      [[[undefined, {} as RouterRoute], { remaining: 0 }]],
      [''],
    ])
    expect(req.param()).toEqual({ remaining: '' })
  })

  describe('Type', () => {
    it('param() returns string | undefined when P is any (middleware context)', () => {
      // When middleware uses Context without an explicit path type, P defaults to any.
      // param(key) should return string | undefined, not string.
      const rawRequest = new Request('http://localhost/users/123')
      const req = new HonoRequest<any>(rawRequest, '/users/123', [
        [[[undefined, {} as RouterRoute], { id: '123' }]],
      ])
      expectTypeOf(req.param('id')).toEqualTypeOf<string | undefined>()
    })

    it('param() returns string when P is a known route string', () => {
      // When P is a concrete route, named params should still return string (non-optional).
      const rawRequest = new Request('http://localhost/123')
      const req = new HonoRequest<'/:id'>(rawRequest, '/123', [
        [[[undefined, {} as RouterRoute], { id: '123' }]],
      ])
      expectTypeOf(req.param('id')).toEqualTypeOf<string>()
    })
  })
})

describe('Stricter types', () => {
  test('query() and queries() may return undefined for an absent key', () => {
    const req = new HonoRequest(new Request('http://localhost?q=hono'))
    expectTypeOf(req.query()).toEqualTypeOf<Record<string, string | undefined>>()
    expectTypeOf(req.queries()).toEqualTypeOf<Record<string, string[] | undefined>>()
    expectTypeOf(req.query('q')).toEqualTypeOf<string | undefined>()
  })
})

describe('json()', () => {
  test('returns unknown by default', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', { method: 'POST', body: '{"name":"hono"}' })
    )
    expectTypeOf(await req.json()).toEqualTypeOf<unknown>()
    expectTypeOf(await req.json<{ name: string }>()).toEqualTypeOf<{ name: string }>()
  })
})

describe('Wildcard parameter', () => {
  const request = (routePath: string, path: string) =>
    new HonoRequest<'/'>(new Request(`http://localhost${path}`), path, [
      [[[undefined, { basePath: '/', handler: () => {}, method: 'GET', path: routePath }], {}]],
    ])

  test.each([
    ['/a/*', '/a/b', 'b'],
    ['/a/*', '/a/b/c', 'b/c'],
    ['/a/*', '/a/', ''],
    ['/a/*', '/a', ''],
    ['/*', '/a/b', 'a/b'],
    ['*', '/a/b', 'a/b'],
    ['/a/*/b', '/a/x/b', 'x'],
    ['/a/*', '/a/%E3%81%82', 'あ'],
  ])('%s with %s captures %s', (routePath, path, expected) => {
    const req = request(routePath, path)
    expect(req.param('*')).toBe(expected)
    expect(req.param()).toEqual({ '*': expected })
  })

  test('Should not capture for a route without a wildcard segment', () => {
    expect(request('/a*', '/abc').param('*')).toBeUndefined()
    expect(request('/a*', '/abc').param()).toEqual({})
    expect(request('/a', '/a').param('*')).toBeUndefined()
  })

  test('Should work with named parameters', () => {
    const req = new HonoRequest<'/users/:id/*'>(
      new Request('http://localhost/users/123/posts/456'),
      '/users/123/posts/456',
      [
        [
          [
            [undefined, { basePath: '/', handler: () => {}, method: 'GET', path: '/users/:id/*' }],
            { id: '123' },
          ],
        ],
      ]
    )
    expect(req.param('*')).toBe('posts/456')
    expect(req.param()).toEqual({ id: '123', '*': 'posts/456' })
    expectTypeOf(req.param('*')).toEqualTypeOf<string>()
    expectTypeOf(req.param()).toEqualTypeOf<{ id: string; '*': string }>()
  })
})

describe('req.addValidatedData() and req.data()', () => {
  const rawRequest = new Request('http://localhost')

  const payload = {
    title: 'hello',
    author: {
      name: 'young man',
      age: 20,
    },
  }

  test('add data - json', () => {
    const req = new HonoRequest<'/', { json: typeof payload }>(rawRequest)
    req.addValidatedData('json', payload)
    const data = req.valid('json')
    expect(data).toEqual(payload)
  })

  test('replace data - json', () => {
    const req = new HonoRequest<'/', { json: typeof payload }>(rawRequest)
    req.addValidatedData('json', payload)
    req.addValidatedData('json', {
      tag: ['sport', 'music'],
      author: {
        tall: 170,
      },
    })
    const data = req.valid('json')
    expect(data).toEqual({
      author: {
        tall: 170,
      },
      tag: ['sport', 'music'],
    })
  })
})

describe('headers', () => {
  test('empty string is a valid header value', () => {
    const req = new HonoRequest(new Request('http://localhost', { headers: { foo: '' } }))
    const foo = req.header('foo')
    expect(foo).toEqual('')
  })

  test('Keys of the arguments for req.header() are not case-sensitive', () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        headers: {
          'Content-Type': 'application/json',
          apikey: 'abc',
          lowercase: 'lowercase value',
        },
      })
    )
    expect(req.header('Content-Type')).toBe('application/json')
    expect(req.header('ApiKey')).toBe('abc')
  })

  test('req.header() is not affected by a `__proto__` header name', () => {
    const req = new HonoRequest(new Request('http://localhost', { headers: { __proto__: 'evil' } }))
    const headers = req.header()
    expect(Object.getPrototypeOf(headers)).toBeNull()
  })
})

const text = '{"foo":"bar"}'
const json = { foo: 'bar' }
const buffer = new TextEncoder().encode('{"foo":"bar"}').buffer

describe('Body methods with caching', () => {
  test('req.text()', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: text,
      })
    )
    expect(await req.text()).toEqual(text)
    expect(await req.json()).toEqual(json)
    expect(await req.arrayBuffer()).toEqual(buffer)
    expect(await req.bytes()).toEqual(new Uint8Array(buffer))
    expect(await req.blob()).toEqual(
      new Blob([text], {
        type: 'text/plain;charset=utf-8',
      })
    )
  })

  test('req.json()', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: '{"foo":"bar"}',
      })
    )
    expect(await req.json()).toEqual(json)
    expect(await req.text()).toEqual(text)
    expect(await req.arrayBuffer()).toEqual(buffer)
    expect(await req.bytes()).toEqual(new Uint8Array(buffer))
    expect(await req.blob()).toEqual(
      new Blob([text], {
        type: 'text/plain;charset=utf-8',
      })
    )
  })

  test('req.json() should keep the content as is', async () => {
    const text = '{ "foo" : "bar" }'
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: text,
      })
    )
    expect(await req.json()).toEqual(JSON.parse(text))
    expect(await req.text()).toEqual(text)
  })

  test('req.arrayBuffer()', async () => {
    const buffer = new TextEncoder().encode('{"foo":"bar"}').buffer
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: buffer,
      })
    )
    expect(await req.arrayBuffer()).toEqual(buffer)
    expect(await req.text()).toEqual(text)
    expect(await req.json()).toEqual(json)
    expect(await req.bytes()).toEqual(new Uint8Array(buffer))
    expect(await req.blob()).toEqual(
      new Blob([text], {
        type: '',
      })
    )
  })

  test('req.bytes()', async () => {
    const bytes = new TextEncoder().encode('{"foo":"bar"}')
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: bytes,
      })
    )
    const result = await req.bytes()
    expect(result).toBeInstanceOf(Uint8Array)
    expect(result).toEqual(bytes)
    expect(await req.text()).toEqual(text)
    expect(await req.json()).toEqual(json)
    expect(await req.arrayBuffer()).toEqual(buffer)
    expect(await req.blob()).toEqual(
      new Blob([text], {
        type: '',
      })
    )
  })

  test('req.blob()', async () => {
    const blob = new Blob(['{"foo":"bar"}'], {
      type: 'application/json',
    })
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: blob,
      })
    )
    expect(await req.blob()).toEqual(blob)
    expect(await req.text()).toEqual(text)
    expect(await req.json()).toEqual(json)
    expect(await req.arrayBuffer()).toEqual(buffer)
    expect(await req.bytes()).toEqual(new Uint8Array(buffer))
  })

  test('req.formData()', async () => {
    const data = new FormData()
    data.append('foo', 'bar')
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: data,
      })
    )
    expect((await req.formData()).get('foo')).toBe('bar')
    expect(async () => await req.text()).not.toThrow()
    expect(async () => await req.arrayBuffer()).not.toThrow()
    expect(async () => await req.bytes()).not.toThrow()
    expect(async () => await req.blob()).not.toThrow()
  })

  test('req.formData() returns an externally cached value without reading the body', async () => {
    const data = new FormData()
    data.append('foo', 'bar')
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: data,
      })
    )
    req.bodyCache.formData = await req.raw.formData()
    expect((await req.formData()).get('foo')).toBe('bar')
    expect(req.bodyCache.arrayBuffer).toBeUndefined()
  })

  describe('formData() after another representation has been cached', () => {
    const urlencoded = 'application/x-www-form-urlencoded'
    const body = 'foo=bar&baz=qux'

    for (const first of ['text', 'arrayBuffer', 'bytes', 'blob'] as const) {
      test(`req.formData() after req.${first}()`, async () => {
        const req = new HonoRequest(
          new Request('http://localhost', {
            method: 'POST',
            headers: { 'Content-Type': urlencoded },
            body,
          })
        )
        await req[first]()
        const formData = await req.formData()
        expect(formData.get('foo')).toBe('bar')
        expect(formData.get('baz')).toBe('qux')
      })
    }

    test('req.formData() after req.text() for multipart/form-data', async () => {
      const boundary = '----hono-test-boundary'
      const multipart =
        `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="foo"\r\n\r\n' +
        'bar\r\n' +
        `--${boundary}--\r\n`
      const req = new HonoRequest(
        new Request('http://localhost', {
          method: 'POST',
          headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
          body: multipart,
        })
      )
      await req.text()
      expect((await req.formData()).get('foo')).toBe('bar')
    })

    test('the cached representation is still returned unchanged', async () => {
      const req = new HonoRequest(
        new Request('http://localhost', {
          method: 'POST',
          headers: { 'Content-Type': urlencoded },
          body,
        })
      )
      expect(await req.text()).toBe(body)
      expect(await req.text()).toBe(body)
      expect(await req.arrayBuffer()).toEqual(new TextEncoder().encode(body).buffer)
    })

    // https://github.com/honojs/hono/issues/5631
    test('req.text() after req.formData() returns the original body', async () => {
      const req = new HonoRequest(
        new Request('http://localhost', {
          method: 'POST',
          headers: { 'Content-Type': urlencoded },
          body,
        })
      )
      expect((await req.formData()).get('foo')).toBe('bar')
      expect(await req.text()).toBe(body)
      expect(await req.arrayBuffer()).toEqual(new TextEncoder().encode(body).buffer)
    })
  })

  describe('req.parseBody()', async () => {
    it('should parse form data', async () => {
      const data = new FormData()
      data.append('foo', 'bar')
      const req = new HonoRequest(
        new Request('http://localhost', {
          method: 'POST',
          body: data,
        })
      )
      expect((await req.parseBody())['foo']).toBe('bar')
      expect(async () => await req.text()).not.toThrow()
      expect(async () => await req.arrayBuffer()).not.toThrow()
      expect(async () => await req.bytes()).not.toThrow()
      expect(async () => await req.blob()).not.toThrow()
    })

    it('should parse form data even if formData() is called before parseBody()', async () => {
      const data = new FormData()
      data.append('foo', 'bar')
      data.append('file', new File(['hello'], 't.txt', { type: 'text/plain' }))
      const req = new HonoRequest(
        new Request('http://localhost', {
          method: 'POST',
          body: data,
        })
      )
      await req.formData()
      const body = await req.parseBody()
      expect(body['foo']).toBe('bar')
      expect(body['file']).toBeInstanceOf(File)
    })

    describe('should not break body methods after parseBody() with non-form content-type', () => {
      const createReq = () =>
        new HonoRequest(
          new Request('http://localhost', {
            method: 'POST',
            body: JSON.stringify({ event: 'push' }),
            headers: { 'Content-Type': 'application/json' },
          })
        )

      it('text()', async () => {
        const req = createReq()
        await req.parseBody()
        expect(await req.text()).toBe(JSON.stringify({ event: 'push' }))
      })

      it('json()', async () => {
        const req = createReq()
        await req.parseBody()
        expect(await req.json()).toEqual({ event: 'push' })
      })

      it('arrayBuffer()', async () => {
        const req = createReq()
        await req.parseBody()
        expect(await req.arrayBuffer()).toBeInstanceOf(ArrayBuffer)
      })

      it('bytes()', async () => {
        const req = createReq()
        await req.parseBody()
        expect(await req.bytes()).toBeInstanceOf(Uint8Array)
      })

      it('blob()', async () => {
        const req = createReq()
        await req.parseBody()
        expect(await req.blob()).toBeInstanceOf(Blob)
      })

      it('formData()', async () => {
        const req = createReq()
        await req.parseBody()
        // application/json is not a valid formData content-type, so this should throw
        await expect(req.formData()).rejects.toThrow()
      })
    })

    describe('Return type', () => {
      let req: HonoRequest
      beforeEach(() => {
        const data = new FormData()
        data.append('foo', 'bar')
        req = new HonoRequest(
          new Request('http://localhost', {
            method: 'POST',
            body: data,
          })
        )
      })

      it('without options', async () => {
        expectTypeOf((await req.parseBody())['key']).toEqualTypeOf<string | File>()
      })

      it('{all: true}', async () => {
        expectTypeOf((await req.parseBody({ all: true }))['key']).toEqualTypeOf<
          string | File | (string | File)[]
        >()
      })

      it('{dot: true}', async () => {
        expectTypeOf((await req.parseBody({ dot: true }))['key']).toEqualTypeOf<
          string | File | RecursiveRecord<string, string | File>
        >()
      })

      it('{all: true, dot: true}', async () => {
        expectTypeOf((await req.parseBody({ all: true, dot: true }))['key']).toEqualTypeOf<
          | string
          | File
          | (string | File)[]
          | RecursiveRecord<string, string | File | (string | File)[]>
        >()
      })

      it('specify return type explicitly', async () => {
        expectTypeOf(
          await req.parseBody<{ key1: string; key2: string }>({ all: true, dot: true })
        ).toEqualTypeOf<{ key1: string; key2: string }>()
      })
    })
  })
})

describe('cloneRawRequest', () => {
  test('clones unconsumed request object', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Custom-Header': 'custom-value',
        },
        body: text,
        cache: 'no-cache',
        credentials: 'include',
        integrity: 'sha256-test',
        mode: 'cors',
        redirect: 'follow',
        referrer: 'http://example.com',
        referrerPolicy: 'origin',
      })
    )

    const clonedReq = await cloneRawRequest(req)

    expect(clonedReq.method).toBe('POST')
    expect(clonedReq.url).toBe('http://localhost/')
    expect(await clonedReq.text()).toBe(text)
    expect(clonedReq.headers.get('Content-Type')).toBe('application/json')
    expect(clonedReq.headers.get('X-Custom-Header')).toBe('custom-value')
    expect(clonedReq.cache).toBe('no-cache')
    expect(clonedReq.credentials).toBe('include')
    expect(clonedReq.integrity).toBe('sha256-test')
    expect(clonedReq.mode).toBe('cors')
    expect(clonedReq.redirect).toBe('follow')
    expect(clonedReq.referrer).toBe('http://example.com/')
    expect(clonedReq.referrerPolicy).toBe('origin')
    expect(req.raw, 'cloned request should be a different object reference').not.toBe(clonedReq)
    expect(req.raw, 'cloned request should contain the same properties').toMatchObject(clonedReq)
  })

  test('clones consumed request object', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token123',
        },
        body: text,
        mode: 'same-origin',
        credentials: 'same-origin',
      })
    )
    await req.json()

    const clonedReq = await cloneRawRequest(req)

    expect(clonedReq.method).toBe('POST')
    expect(clonedReq.url).toBe('http://localhost/')
    expect(await clonedReq.json()).toEqual(json)
    expect(clonedReq.headers.get('Authorization')).toBe('Bearer token123')
    expect(clonedReq.mode).toBe('same-origin')
    expect(clonedReq.credentials).toBe('same-origin')
    expect(req.raw, 'cloned request should be a different object reference').not.toBe(clonedReq)
    expect(req.raw, 'cloned request should contain the same properties').toMatchObject(clonedReq)
  })

  test('clones consumed multipart request with a matching boundary', async () => {
    const data = new FormData()
    data.append('foo', 'bar')
    data.append('file', new File(['hello'], 't.txt', { type: 'text/plain' }))
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: data,
      })
    )
    await req.formData()

    const clonedReq = await cloneRawRequest(req)

    const contentType = clonedReq.headers.get('Content-Type') ?? ''
    const boundary = contentType.split('boundary=')[1]
    const bodyText = await clonedReq.clone().text()
    expect(bodyText.startsWith(`--${boundary}`)).toBe(true)

    const formData = await clonedReq.formData()
    expect(formData.get('foo')).toBe('bar')
    expect(formData.get('file')).toBeInstanceOf(File)
  })

  test('keeps the original bytes and headers when cloning consumed multipart request', async () => {
    const boundary = 'boundary'
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="foo"',
      '',
      'bar',
      `--${boundary}--`,
      '',
    ].join('\r\n')
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': new TextEncoder().encode(body).byteLength.toString(),
        },
        body,
      })
    )
    await req.formData()

    const clonedReq = await cloneRawRequest(req)

    expect(clonedReq.headers.get('Content-Type')).toBe(`multipart/form-data; boundary=${boundary}`)
    expect(clonedReq.headers.get('Content-Length')).toBe(
      new TextEncoder().encode(body).byteLength.toString()
    )
    expect(await clonedReq.clone().text()).toBe(body)
    expect((await clonedReq.formData()).get('foo')).toBe('bar')
  })

  test('throws when external code populated bodyCache without the bytes', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ foo: 'bar' }),
      })
    )
    await req.raw.json()
    req.bodyCache.blob = new Blob(['{"foo":"bar"}'])

    await expect(cloneRawRequest(req)).rejects.toThrow(HTTPException)
  })

  test('bodyCache has no json slot', () => {
    const req = new HonoRequest(new Request('http://localhost'))
    expectTypeOf(req.bodyCache).not.toHaveProperty('json')
  })

  test('clones GET request without body', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'GET',
        headers: {
          'User-Agent': 'test-agent',
        },
        cache: 'default',
        redirect: 'manual',
        referrerPolicy: 'no-referrer',
      })
    )

    const clonedReq = await cloneRawRequest(req)

    expect(clonedReq.method).toBe('GET')
    expect(clonedReq.url).toBe('http://localhost/')
    expect(clonedReq.headers.get('User-Agent')).toBe('test-agent')
    expect(clonedReq.cache).toBe('default')
    expect(clonedReq.redirect).toBe('manual')
    expect(clonedReq.referrerPolicy).toBe('no-referrer')
    expect(req.raw, 'cloned request should be a different object reference').not.toBe(clonedReq)
    expect(req.raw, 'cloned request should contain the same properties').toMatchObject(clonedReq)
  })

  test('clones request when raw body was consumed directly without HonoRequest methods', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: text,
      })
    )

    // Consume the raw request body directly, bypassing HonoRequest methods
    // This means bodyCache will be empty
    await req.raw.text()

    expect(req.raw.bodyUsed).toBe(true)
    expect(Object.keys(req.bodyCache).length).toBe(0)

    let error: HTTPException | undefined = undefined
    try {
      await cloneRawRequest(req)
    } catch (e) {
      expect(e).toBeInstanceOf(HTTPException)
      error = e as HTTPException
    }

    expect(error).not.toBeUndefined()
    expect((error as HTTPException).status).toBe(500)
    expect((error as HTTPException).message).toContain(
      'Cannot clone request: body was already consumed and not cached'
    )
  })
})

describe('Body cache built from text', () => {
  const encoder = new TextEncoder()
  const createRequest = (body: string | Uint8Array<ArrayBuffer>) =>
    new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'content-length': String(
            typeof body === 'string' ? encoder.encode(body).byteLength : body.byteLength
          ),
        },
      })
    )
  // 0xff is not valid UTF-8, so text() decodes it as U+FFFD and re-encoding changes the length
  const invalidUtf8Json = new Uint8Array([
    ...encoder.encode('{"hello":"'),
    0xff,
    ...encoder.encode('"}'),
  ])

  test('cloneRawRequest() after json() drops a stale Content-Length on every clone', async () => {
    const req = createRequest(invalidUtf8Json)
    expect(await req.json()).toEqual({ hello: '\uFFFD' })

    for (let i = 0; i < 2; i++) {
      const cloned = await cloneRawRequest(req)
      expect(cloned.headers.get('content-length')).toBeNull()
      expect(await cloned.json()).toEqual({ hello: '\uFFFD' })
    }
  })

  test('cloneRawRequest() after json() and arrayBuffer() drops a stale Content-Length', async () => {
    const req = createRequest(invalidUtf8Json)
    await req.json()
    await req.arrayBuffer()

    const cloned = await cloneRawRequest(req)
    expect(cloned.headers.get('content-length')).toBeNull()
    expect(await cloned.json()).toEqual({ hello: '\uFFFD' })
  })

  test('cloneRawRequest() after json() keeps a matching Content-Length on every clone', async () => {
    const body = '{"hello":"こんにちは"}'
    const req = createRequest(body)
    await req.json()

    for (let i = 0; i < 2; i++) {
      const cloned = await cloneRawRequest(req)
      expect(cloned.headers.get('content-length')).toBe(
        String(new TextEncoder().encode(body).byteLength)
      )
      expect(await cloned.text()).toBe(body)
    }
  })

  test.each(['json', 'arrayBuffer'] as const)(
    'json() returns independent objects when the body is first read as %s',
    async (firstRead) => {
      const data = { user: { name: 'Alice' }, tags: ['original'] }
      const body = JSON.stringify(data)
      const req = createRequest(body)
      await req[firstRead]()

      const first = await req.json<typeof data>()
      first.user.name = 'Bob'
      first.tags.push('added')

      const second = await req.json<typeof data>()
      expect(second).toEqual(data)
      expect(second).not.toBe(first)
      expect(await req.text()).toBe(body)
    }
  )

  const binary = new Uint8Array([0xff, 0x00, 0x41])

  test.each(['application/octet-stream', 'image/png', 'text/plain; charset=shift_jis', undefined])(
    'arrayBuffer() after text() keeps the original bytes for %s',
    async (contentType) => {
      const req = new HonoRequest(
        new Request('http://localhost', {
          method: 'POST',
          body: binary,
          headers: contentType ? { 'content-type': contentType } : {},
        })
      )
      await req.text()
      expect(new Uint8Array(await req.arrayBuffer())).toEqual(binary)
    }
  )

  test('formData() after text() keeps the bytes of a multipart body', async () => {
    const data = new FormData()
    data.append('file', new Blob([binary]), 'x.bin')
    const req = new HonoRequest(new Request('http://localhost', { method: 'POST', body: data }))
    await req.text()

    const file = (await req.formData()).get('file') as File
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(binary)
  })

  test.each([
    'application/json',
    'application/json; charset=utf-8',
    'application/problem+json',
    'application/x-www-form-urlencoded',
    'text/plain;charset=UTF-8',
  ])('text() is the source for %s', async (contentType) => {
    const req = new HonoRequest(
      new Request('http://localhost', {
        method: 'POST',
        body: 'a=1',
        headers: { 'content-type': contentType },
      })
    )
    await req.text()
    expect(req.bodyCache.arrayBuffer).toBeUndefined()
  })

  test('arrayBuffer() after text() returns the UTF-8 bytes', async () => {
    const req = new HonoRequest(
      new Request('http://localhost', { method: 'POST', body: 'こんにちは' })
    )
    expect(await req.text()).toBe('こんにちは')
    expect(new TextDecoder().decode(await req.arrayBuffer())).toBe('こんにちは')
  })
})
