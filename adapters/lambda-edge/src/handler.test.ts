import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { setCookie } from 'hono/cookie'
import { decodeBase64, encodeBase64 } from 'hono/utils/encode'
import { describe } from 'vitest'
import type { Callback, CloudFrontEdgeEvent, CloudFrontRequest } from './handler'
import { createBody, handle, isContentTypeBinary } from './handler'

describe('isContentTypeBinary', () => {
  it.each([
    ['image/png', true],
    ['font/woff2', true],
    ['image/svg+xml', false],
    ['image/svg+xml; charset=UTF-8', false],
    ['text/plain', false],
    ['text/plain; charset=UTF-8', false],
    ['text/css', false],
    ['text/javascript', false],
    ['application/json', false],
    ['application/ld+json', false],
    ['application/json', false],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', true],
    ['application/msword', true],
    ['application/epub+zip', true],
    ['application/ld+json', false],
    ['application/vnd.oasis.opendocument.text', true],
    ['application/vnd.apple.installer+xml', true],
    ['application/vnd.apple.installer+xml; charset=UTF-8', true],
    ['application/vnd.mozilla.xul+xml', true],
    ['APPLICATION/VND.APPLE.INSTALLER+XML', true],
    ['APPLICATION/JSON', false],
    ['TEXT/PLAIN', false],
    ['text/plain; charset=shift_jis', true],
    ['text/html; charset="Shift_JIS"', true],
    ['application/json; charset=iso-8859-1', true],
    ['text/plain;charset=utf8', false],
    ['text/plain; charset="utf-8"', false],
    ['text/plain; x-charset=shift_jis', false],
  ])('Should determine whether %s it is binary', (mimeType: string, expected: boolean) => {
    expect(isContentTypeBinary(mimeType)).toBe(expected)
  })
})

describe('createBody', () => {
  it('Should the request be a GET or HEAD, the Request must not include a Body', () => {
    const encoder = new TextEncoder()
    const data = encoder.encode('test')
    const body = {
      action: 'read-only',
      data: encodeBase64(data.buffer),
      encoding: 'base64',
      inputTruncated: false,
    }

    expect(createBody('GET', body)).toEqual(undefined)
    expect(createBody('GET', body)).not.toEqual(data)
    expect(createBody('HEAD', body)).toEqual(undefined)
    expect(createBody('HEAD', body)).not.toEqual(data)
    expect(createBody('POST', body)).toEqual(data)
    expect(createBody('POST', body)).not.toEqual(undefined)
  })
})

describe('handle', () => {
  const cloudFrontEdgeEvent: CloudFrontEdgeEvent = {
    Records: [
      {
        cf: {
          config: {
            distributionDomainName: 'd111111abcdef8.cloudfront.net',
            distributionId: 'EDFDVBD6EXAMPLE',
            eventType: 'viewer-request',
            requestId: '4TyzHTaYWb1GX1qTfsHhEqV6HUDd_BzoBZnwfnvQc_1oF26ClkoUSEQ==',
          },
          request: {
            clientIp: '1.2.3.4',
            headers: {
              host: [
                {
                  key: 'Host',
                  value: 'hono.dev',
                },
              ],
              accept: [
                {
                  key: 'accept',
                  value: '*/*',
                },
              ],
            },
            method: 'GET',
            querystring: '',
            uri: '/test-path',
          },
        },
      },
    ],
  }

  it('Should support alternate domain names', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => {
      return c.text(c.req.url)
    })
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)

    expect(res.body).toBe('https://hono.dev/test-path')
  })

  it('Should keep a leading UTF-8 BOM in a text body', async () => {
    const app = new Hono()
    app.get('/test-path', (c) =>
      c.body('\uFEFFname\r\nexample\r\n', 200, { 'content-type': 'text/csv; charset=utf-8' })
    )
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)

    expect(res.body).toBe('\uFEFFname\r\nexample\r\n')
  })

  it('Should omit body in a 204 result', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => c.body(null, 204, { 'content-type': 'text/plain' }))
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)

    expect(res).toEqual({
      status: '204',
      headers: { 'content-type': [{ key: 'content-type', value: 'text/plain' }] },
    })
    expect(Object.hasOwn(res, 'body')).toBe(false)
  })

  it('Should keep an empty body in other bodyless results', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => c.body(null, 200))
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)

    expect(res).toMatchObject({ status: '200', body: '' })
  })

  it('Should preserve all values of a multi-value request header', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => c.text(c.req.header('x-forwarded-for') ?? ''))
    const handler = handle(app)

    const event: CloudFrontEdgeEvent = {
      Records: [
        {
          cf: {
            ...cloudFrontEdgeEvent.Records[0].cf,
            request: {
              ...cloudFrontEdgeEvent.Records[0].cf.request,
              headers: {
                host: [{ key: 'Host', value: 'hono.dev' }],
                'x-forwarded-for': [
                  { key: 'X-Forwarded-For', value: '10.0.0.1' },
                  { key: 'X-Forwarded-For', value: '192.168.1.1' },
                  { key: 'X-Forwarded-For', value: '203.0.113.55' },
                ],
              },
            },
          },
        },
      ],
    }

    const res = await handler(event)
    expect(res.body).toBe('10.0.0.1, 192.168.1.1, 203.0.113.55')
  })

  it('Should expose async handler arity compatible with NODEJS_24_X', () => {
    const app = new Hono()
    const handler = handle(app)

    expect(handler.length).toBeLessThanOrEqual(2)
  })

  it('Should preserve positional callback compatibility', async () => {
    type Env = { Bindings: { callback: Callback } }
    const app = new Hono<Env>()
    const callback = vi.fn()

    app.get('/test-path', (c) => {
      c.env.callback?.(null, {
        status: '200',
        headers: {
          'x-test': [{ key: 'x-test', value: 'ok' }],
        },
      })
      return c.text('ok')
    })

    const handler = handle(app)
    await handler(cloudFrontEdgeEvent, undefined, callback)

    expect(callback).toHaveBeenCalledWith(null, {
      status: '200',
      headers: {
        'x-test': [{ key: 'x-test', value: 'ok' }],
      },
    })
  })

  it('Should support multiple cookies', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => {
      setCookie(c, 'cookie1', 'value1')
      setCookie(c, 'cookie2', 'value2')
      return c.text('')
    })
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)

    expect(res.headers).toEqual({
      'content-type': [
        {
          key: 'content-type',
          value: 'text/plain; charset=UTF-8',
        },
      ],
      'set-cookie': [
        {
          key: 'set-cookie',
          value: 'cookie1=value1; Path=/',
        },
        {
          key: 'set-cookie',
          value: 'cookie2=value2; Path=/',
        },
      ],
    })
  })

  it('Should enforce bodyLimit when the client understates Content-Length', async () => {
    const app = new Hono()
    app.post(
      '/upload',
      bodyLimit({ maxSize: 1024, onError: (c) => c.text('too large', 413) }),
      async (c) => c.json({ received: (await c.req.text()).length })
    )
    const handler = handle(app)

    const event: CloudFrontEdgeEvent = {
      Records: [
        {
          cf: {
            ...cloudFrontEdgeEvent.Records[0].cf,
            request: {
              ...cloudFrontEdgeEvent.Records[0].cf.request,
              method: 'POST',
              uri: '/upload',
              headers: {
                host: [{ key: 'Host', value: 'hono.dev' }],
                'content-type': [{ key: 'Content-Type', value: 'text/plain' }],
                'content-length': [{ key: 'Content-Length', value: '1' }],
              },
              body: {
                inputTruncated: false,
                action: 'read-only',
                encoding: 'text',
                data: 'A'.repeat(10000),
              },
            },
          },
        },
      ],
    }

    const res = await handler(event)
    expect(res).toMatchObject({ status: '413' })
  })

  it('Should resolve with the request passed to the callback for origin forwarding', async () => {
    type Env = { Bindings: { callback: Callback; request: CloudFrontRequest } }
    const app = new Hono<Env>()
    const callback = vi.fn()

    app.get('*', async (c, next) => {
      await next()
      c.env.callback(null, c.env.request)
    })

    const handler = handle(app)
    const result = await handler(cloudFrontEdgeEvent, undefined, callback)

    expect(result).toBe(cloudFrontEdgeEvent.Records[0].cf.request)
    expect(callback).toHaveBeenCalledWith(null, cloudFrontEdgeEvent.Records[0].cf.request)
  })

  it('Should resolve with the result passed to the callback over the app response', async () => {
    type Env = { Bindings: { callback: Callback } }
    const app = new Hono<Env>()
    const customResult = {
      status: '302',
      headers: {
        location: [{ key: 'location', value: 'https://example.com' }],
      },
    }

    app.get('/test-path', (c) => {
      c.env.callback(null, customResult)
      return c.text('ok')
    })

    const handler = handle(app)
    const result = await handler(cloudFrontEdgeEvent)

    expect(result).toBe(customResult)
  })

  it('Should only honor the first callback invocation', async () => {
    type Env = { Bindings: { callback: Callback; request: CloudFrontRequest } }
    const app = new Hono<Env>()

    app.get('/test-path', (c) => {
      c.env.callback(null, c.env.request)
      c.env.callback(null, { status: '500' })
      return c.text('ok')
    })

    const handler = handle(app)
    const result = await handler(cloudFrontEdgeEvent)

    expect(result).toBe(cloudFrontEdgeEvent.Records[0].cf.request)
  })

  it('Should reject when the callback is called with an error', async () => {
    type Env = { Bindings: { callback: Callback } }
    const app = new Hono<Env>()
    const error = new Error('edge failure')

    app.get('/test-path', (c) => {
      c.env.callback(error)
      return c.text('ok')
    })

    const handler = handle(app)

    await expect(handler(cloudFrontEdgeEvent)).rejects.toThrow('edge failure')
  })

  it('Should resolve with the app response when the callback is not used', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => c.text('normal'))
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)
    expect(res).toMatchObject({ status: '200', body: 'normal' })
  })

  it('Should base64 encode a compressed response with a textual content-type', async () => {
    const payload = new TextEncoder().encode('a'.repeat(100))
    const gzipped = await new Response(
      new Blob([payload]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer()

    const app = new Hono()
    app.get('/test-path', () => {
      return new Response(gzipped, {
        headers: {
          'content-type': 'text/html; charset=UTF-8',
          'content-encoding': 'gzip',
        },
      })
    })
    const handler = handle(app)

    const body = encodeBase64(gzipped)
    const res = await handler(cloudFrontEdgeEvent)

    expect(res).toMatchObject({ bodyEncoding: 'base64', body })

    const decompressed = await new Response(
      new Blob([decodeBase64(body)]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text()
    expect(decompressed).toBe('a'.repeat(100))
  })

  it('Should base64 encode a response with an unknown content-encoding', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => {
      return c.text('zstd bytes', {
        headers: {
          'content-encoding': 'zstd',
        },
      })
    })
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)

    expect(res).toMatchObject({
      bodyEncoding: 'base64',
      body: encodeBase64(new TextEncoder().encode('zstd bytes').buffer),
    })
  })

  it('Should not base64 encode a response with the identity content-encoding', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => {
      return c.text('plain', {
        headers: {
          'content-encoding': 'identity',
        },
      })
    })
    const handler = handle(app)

    const res = await handler(cloudFrontEdgeEvent)

    expect(res).toMatchObject({ body: 'plain' })
    expect(res).not.toHaveProperty('bodyEncoding')
  })
})

describe('handle with a malformed event', () => {
  const invalidEventMessage =
    'Unable to map the CloudFront event to a Request: expected `Records[0].cf.request` in the Lambda@Edge event.'

  it('Should reject with a descriptive error when Records holds no CloudFront record', async () => {
    const app = new Hono()
    const handler = handle(app)

    // The payload the AWS Lambda console prefills is an array of dummy ids.
    const event = { Records: ['foo', 'bar'] } as unknown as CloudFrontEdgeEvent

    await expect(handler(event)).rejects.toThrow(TypeError)
    await expect(handler(event)).rejects.toThrow(invalidEventMessage)
  })

  it('Should reject with a descriptive error when Records is empty or absent', async () => {
    const app = new Hono()
    const handler = handle(app)

    for (const event of [{ Records: [] }, {}] as unknown as CloudFrontEdgeEvent[]) {
      await expect(handler(event)).rejects.toThrow(invalidEventMessage)
    }
  })

  it('Should reject with a descriptive error when cf carries no request', async () => {
    const app = new Hono()
    const handler = handle(app)

    const event = {
      Records: [{ cf: { config: { distributionDomainName: 'd111111abcdef8.cloudfront.net' } } }],
    } as unknown as CloudFrontEdgeEvent

    await expect(handler(event)).rejects.toThrow(invalidEventMessage)
  })

  it('Should fall back to the distribution domain name when the request has no headers', async () => {
    const app = new Hono()
    app.get('/test-path', (c) => c.text(c.req.url))
    const handler = handle(app)

    const event = {
      Records: [
        {
          cf: {
            config: {
              distributionDomainName: 'd111111abcdef8.cloudfront.net',
              distributionId: 'EDFDVBD6EXAMPLE',
              eventType: 'viewer-request',
              requestId: '4TyzHTaYWb1GX1qTfsHhEqV6HUDd_BzoBZnwfnvQc_1oF26ClkoUSEQ==',
            },
            request: {
              clientIp: '1.2.3.4',
              method: 'GET',
              querystring: '',
              uri: '/test-path',
            },
          },
        },
      ],
    } as unknown as CloudFrontEdgeEvent

    const res = await handler(event)

    expect(res).toMatchObject({
      status: '200',
      body: 'https://d111111abcdef8.cloudfront.net/test-path',
    })
  })
})

describe('handle with a host that is not a host', () => {
  const app = new Hono()
  app.get('/public', (c) => c.text(`public ${c.req.url}`))
  app.get('/admin', (c) => c.text('admin'))
  const handler = handle(app)

  const edgeEvent = (host: string): CloudFrontEdgeEvent =>
    ({
      Records: [
        {
          cf: {
            config: {
              distributionDomainName: 'd111111abcdef8.cloudfront.net',
              distributionId: 'EDFDVBD6EXAMPLE',
              eventType: 'viewer-request',
              requestId: 'id',
            },
            request: {
              clientIp: '1.2.3.4',
              headers: { host: [{ key: 'Host', value: host }] },
              method: 'GET',
              querystring: '',
              uri: '/public',
            },
          },
        },
      ],
    }) as unknown as CloudFrontEdgeEvent

  it.each(['example.com', 'example.com:8443', '[::1]:3000'])(
    'Should accept the host %s',
    async (host) => {
      const res = (await handler(edgeEvent(host))) as { status: string; body?: string }
      expect(res.status).toBe('200')
      expect(res.body).toBe(`public https://${host}/public`)
    }
  )

  it.each(['x/admin#', 'x/admin?', 'a@b', 'x\\admin', 'x y'])(
    'Should answer 400 for the host %j',
    async (host) => {
      const res = (await handler(edgeEvent(host))) as { status: string; body?: string }
      expect(res.status).toBe('400')
      expect(res.body).toBe('Invalid request')
    }
  )
})
