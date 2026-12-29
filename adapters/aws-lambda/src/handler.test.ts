import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie } from 'hono/cookie'
import type { APIGatewayProxyEventV2, LambdaEvent, LatticeProxyEventV2 } from './handler'
import {
  getProcessor,
  handle,
  isContentEncodingBinary,
  defaultIsContentTypeBinary,
} from './handler'
import type { ApiGatewayRequestContextV2 } from './types'

// Base event objects to reduce duplication
const baseV1Event: LambdaEvent = {
  version: '1.0',
  resource: '/my/path',
  path: '/my/path',
  httpMethod: 'GET',
  headers: {},
  multiValueHeaders: {},
  queryStringParameters: {},
  requestContext: {
    accountId: '123456789012',
    apiId: 'id',
    authorizer: { claims: null, scopes: null },
    domainName: 'id.execute-api.us-east-1.amazonaws.com',
    domainPrefix: 'id',
    extendedRequestId: 'request-id',
    httpMethod: 'GET',
    identity: {
      sourceIp: '192.0.2.1',
      userAgent: 'user-agent',
      clientCert: {
        clientCertPem: 'CERT_CONTENT',
        subjectDN: 'www.example.com',
        issuerDN: 'Example issuer',
        serialNumber: 'a1:a1:a1:a1:a1:a1:a1:a1:a1:a1:a1:a1:a1:a1:a1:a1',
        validity: {
          notBefore: 'May 28 12:30:02 2019 GMT',
          notAfter: 'Aug  5 09:36:04 2021 GMT',
        },
      },
    },
    path: '/my/path',
    protocol: 'HTTP/1.1',
    requestId: 'id=',
    requestTime: '04/Mar/2020:19:15:17 +0000',
    requestTimeEpoch: 1583349317135,
    resourcePath: '/my/path',
    stage: '$default',
  },
  pathParameters: {},
  stageVariables: {},
  body: null,
  isBase64Encoded: false,
}

const baseV2Event: LambdaEvent = {
  version: '2.0',
  routeKey: '$default',
  rawPath: '/my/path',
  rawQueryString: '',
  cookies: [],
  headers: {},
  queryStringParameters: {},
  requestContext: {
    accountId: '123456789012',
    apiId: 'api-id',
    authentication: null,
    authorizer: {},
    domainName: 'id.execute-api.us-east-1.amazonaws.com',
    domainPrefix: 'id',
    http: {
      method: 'POST',
      path: '/my/path',
      protocol: 'HTTP/1.1',
      sourceIp: '192.0.2.1',
      userAgent: 'agent',
    },
    requestId: 'id',
    routeKey: '$default',
    stage: '$default',
    time: '12/Mar/2020:19:03:58 +0000',
    timeEpoch: 1583348638390,
  },
  body: null,
  pathParameters: {},
  isBase64Encoded: false,
  stageVariables: {},
}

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
    expect(defaultIsContentTypeBinary(mimeType)).toBe(expected)
  })
})

describe('isContentEncodingBinary', () => {
  it('Should determine whether it is compressed', () => {
    expect(isContentEncodingBinary('gzip')).toBe(true)
    expect(isContentEncodingBinary('compress')).toBe(true)
    expect(isContentEncodingBinary('deflate')).toBe(true)
    expect(isContentEncodingBinary('br')).toBe(true)
    expect(isContentEncodingBinary('deflate, gzip')).toBe(true)
    expect(isContentEncodingBinary('zstd')).toBe(true)
    expect(isContentEncodingBinary('')).toBe(false)
    expect(isContentEncodingBinary('identity')).toBe(false)
    expect(isContentEncodingBinary(null)).toBe(false)
  })
})

describe('EventProcessor.createResult with contentTypesAsBinary', () => {
  const event = baseV1Event

  it('Should encode as base64 when content-type is in contentTypesAsBinary array', async () => {
    const processor = getProcessor(event)
    const response = new Response('test content', {
      headers: { 'content-type': 'application/custom' },
    })

    const result = await processor.createResult(event, response, {
      isContentTypeBinary: (contentType: string) => contentType === 'application/custom',
    })

    expect(result.isBase64Encoded).toBe(true)
    expect(result.body).toBe('dGVzdCBjb250ZW50')
  })

  it('Should not encode as base64 when content-type is not in isContentTypeBinary array', async () => {
    const processor = getProcessor(event)
    const response = new Response('test content', {
      headers: { 'content-type': 'application/json' },
    })

    const result = await processor.createResult(event, response, {
      isContentTypeBinary: (contentType: string) => contentType === 'application/custom',
    })

    expect(result.isBase64Encoded).toBe(false)
    expect(result.body).toBe('test content')
  })

  it('Should use defaultIsContentTypeBinary when isContentTypeBinary is undefined with binary content', async () => {
    const processor = getProcessor(event)
    const response = new Response('test image content', {
      headers: { 'content-type': 'image/png' },
    })

    // Pass undefined for isContentTypeBinary to test default behavior
    const result = await processor.createResult(event, response, {
      isContentTypeBinary: undefined,
    })

    expect(result.isBase64Encoded).toBe(true)
    expect(result.body).toBe('dGVzdCBpbWFnZSBjb250ZW50')
  })

  it('Should use defaultIsContentTypeBinary when isContentTypeBinary is undefined with non-binary content', async () => {
    const processor = getProcessor(event)
    const response = new Response('test text content', {
      headers: { 'content-type': 'text/plain' },
    })

    // Pass undefined for isContentTypeBinary to test default behavior
    const result = await processor.createResult(event, response, {
      isContentTypeBinary: undefined,
    })

    expect(result.isBase64Encoded).toBe(false)
    expect(result.body).toBe('test text content')
  })

  it('Should keep a leading UTF-8 BOM in a text body', async () => {
    const processor = getProcessor(event)
    const response = new Response('\uFEFFname\r\nexample\r\n', {
      headers: { 'content-type': 'text/csv; charset=utf-8' },
    })

    const result = await processor.createResult(event, response, { isContentTypeBinary: undefined })

    expect(result.isBase64Encoded).toBe(false)
    expect(result.body).toBe('\uFEFFname\r\nexample\r\n')
  })
})

describe('EventProcessor.createRequest', () => {
  it('Should preserve percent-encoded values in query string for version 1.0', () => {
    const event: LambdaEvent = {
      ...baseV1Event,
      // API Gateway provides decoded values
      multiValueQueryStringParameters: {
        path: ['/book/{bookId}/'], // Originally %7BbookId%7D
        name: ['John Doe'], // Originally John%20Doe
        tag: ['日本語'], // Originally %E6%97%A5%E6%9C%AC%E8%AA%9E
      },
    }

    const processor = getProcessor(event)
    const request = processor.createRequest(event)

    // URL should contain properly encoded values
    expect(request.url).toEqual(
      'https://id.execute-api.us-east-1.amazonaws.com/my/path?path=%2Fbook%2F%7BbookId%7D%2F&name=John%20Doe&tag=%E6%97%A5%E6%9C%AC%E8%AA%9E'
    )
  })

  it('Should handle special characters correctly in queryStringParameters for version 1.0', () => {
    const event: LambdaEvent = {
      ...baseV1Event,
      queryStringParameters: {
        'key with spaces': 'value with spaces',
        'special!@#$%^&*()': 'chars!@#$%^&*()',
        equals: 'a=b=c',
        ampersand: 'a&b&c',
      },
    }

    const processor = getProcessor(event)
    const request = processor.createRequest(event)

    // Verify the URL is properly encoded
    const url = new URL(request.url)
    expect(url.searchParams.get('key with spaces')).toBe('value with spaces')
    expect(url.searchParams.get('special!@#$%^&*()')).toBe('chars!@#$%^&*()')
    expect(url.searchParams.get('equals')).toBe('a=b=c')
    expect(url.searchParams.get('ampersand')).toBe('a&b&c')
  })

  it('Should preserve empty query parameters for version 1.0', () => {
    const event: LambdaEvent = {
      ...baseV1Event,
      queryStringParameters: {
        empty: '',
        present: '0',
        omitted: undefined,
      },
    }

    const request = getProcessor(event).createRequest(event)

    expect(request.url).toBe(
      'https://id.execute-api.us-east-1.amazonaws.com/my/path?empty=&present=0'
    )
  })

  it('Should preserve empty query parameters for ALB events', () => {
    const event: LambdaEvent = {
      httpMethod: 'GET',
      path: '/my/path',
      headers: { host: 'example.test' },
      body: null,
      isBase64Encoded: false,
      queryStringParameters: {
        empty: '',
        present: '0',
        omitted: undefined,
      },
      requestContext: {
        elb: { targetGroupArn: 'arn:aws:elasticloadbalancing:...' },
      },
    }

    const request = getProcessor(event).createRequest(event)

    expect(request.url).toBe('https://example.test/my/path?empty=&present=0')
  })

  it('Should return valid Request object from version 1.0 API Gateway event', () => {
    const event: LambdaEvent = {
      ...baseV1Event,
      headers: {
        'content-type': 'application/json',
        header1: 'value1',
        header2: 'value1',
      },
      multiValueHeaders: {
        header1: ['value1'],
        header2: ['value1', 'value2', 'value3'],
      },
      // This value doesn't match multi value's content.
      // We want to assert handler is using the multi value's content when both are available.
      queryStringParameters: {
        parameter2: 'value',
      },
      multiValueQueryStringParameters: {
        parameter1: ['value1', 'value2'],
        parameter2: ['value'],
      },
    }

    const processor = getProcessor(event)
    const request = processor.createRequest(event)

    expect(request.method).toEqual('GET')
    // Note: Values are now properly encoded
    expect(request.url).toEqual(
      'https://id.execute-api.us-east-1.amazonaws.com/my/path?parameter1=value1&parameter1=value2&parameter2=value'
    )
    expect(Object.fromEntries(request.headers)).toEqual({
      'content-type': 'application/json',
      header1: 'value1',
      header2: 'value1, value2, value3',
    })
  })

  it('Should preserve every repeated header value for version 1.0 API Gateway event', () => {
    const event: LambdaEvent = {
      ...baseV1Event,
      headers: {
        'x-forwarded-for': '203.0.113.10',
      },
      multiValueHeaders: {
        'x-forwarded-for': ['203.0.113.1', '203.0.113.10'],
      },
    }

    const processor = getProcessor(event)
    const request = processor.createRequest(event)

    expect(request.headers.get('x-forwarded-for')).toEqual('203.0.113.1, 203.0.113.10')
  })

  it('Should return valid Request object from version 2.0 API Gateway event', () => {
    const event: LambdaEvent = {
      ...baseV2Event,
      rawQueryString: 'parameter1=value1&parameter1=value2&parameter2=value',
      cookies: ['cookie1', 'cookie2'],
      headers: {
        'content-type': 'application/json',
        header1: 'value1',
        header2: 'value1,value2',
      },
      queryStringParameters: {
        parameter1: 'value1,value2',
        parameter2: 'value',
      },
      body: 'Hello from Lambda',
      pathParameters: {
        parameter1: 'value1',
      },
      stageVariables: {
        stageVariable1: 'value1',
        stageVariable2: 'value2',
      },
    }

    const processor = getProcessor(event)
    const request = processor.createRequest(event)

    expect(request.method).toEqual('POST')
    expect(request.url).toEqual(
      'https://id.execute-api.us-east-1.amazonaws.com/my/path?parameter1=value1&parameter1=value2&parameter2=value'
    )
    expect(Object.fromEntries(request.headers)).toEqual({
      'content-length': '17',
      'content-type': 'application/json',
      cookie: 'cookie1; cookie2',
      header1: 'value1',
      header2: 'value1,value2',
    })
  })

  it('Should return valid Request object from version 2.0 Lattice event', async () => {
    const event: LatticeProxyEventV2 = {
      version: '2.0',
      // query string parameters from the path take precedence over the explicit notation below
      path: '/my/path?parameter1=value1&parameter1=value2&parameter2=value',
      method: 'POST',
      headers: {
        cookie: ['cookie1=value1; cookie2=value2'],
        'content-type': ['application/x-www-form-urlencoded'],
        header1: ['value1'],
        header2: ['value1', 'value2'],
        host: ['my-service-a1b2c3.x1y2z3.vpc-lattice-svcs.us-east-1.on.aws'],
      },
      queryStringParameters: {
        parameter1: ['value1', 'value2'],
        parameter2: ['value'],
      },
      body: 'SGVsbG8gZnJvbSBMYW1iZGE=',
      isBase64Encoded: true,
      requestContext: {
        serviceNetworkArn: '',
        serviceArn: '',
        targetGroupArn: '',
        identity: {},
        region: 'us-east-1',
        timeEpoch: '1583348638390123',
      },
    }

    const processor = getProcessor(event)
    const request = processor.createRequest(event)

    expect(await request.text()).toEqual('Hello from Lambda')
    expect(request.method).toEqual('POST')
    expect(request.url).toEqual(
      'https://my-service-a1b2c3.x1y2z3.vpc-lattice-svcs.us-east-1.on.aws/my/path?parameter1=value1&parameter1=value2&parameter2=value'
    )
    expect(Object.fromEntries(request.headers)).toEqual({
      'content-length': '17',
      'content-type': 'application/x-www-form-urlencoded',
      cookie: 'cookie1=value1; cookie2=value2',
      header1: 'value1',
      header2: 'value1, value2',
      host: 'my-service-a1b2c3.x1y2z3.vpc-lattice-svcs.us-east-1.on.aws',
    })
  })

  it('Should preserve every repeated header value for Lattice event', async () => {
    const event: LatticeProxyEventV2 = {
      version: '2.0',
      path: '/my/path',
      method: 'GET',
      headers: {
        host: ['example.test'],
        'x-forwarded-for': ['203.0.113.1', '203.0.113.10'],
      },
      queryStringParameters: {},
      body: null,
      isBase64Encoded: false,
      requestContext: {
        serviceNetworkArn: '',
        serviceArn: '',
        targetGroupArn: '',
        identity: {},
        region: 'us-east-1',
        timeEpoch: '1583348638390123',
      },
    }

    const processor = getProcessor(event)
    const request = processor.createRequest(event)

    expect(request.headers.get('x-forwarded-for')).toEqual('203.0.113.1, 203.0.113.10')
  })

  it('Should join repeated header values with a comma, and only Cookie with a semicolon, for ALB events', () => {
    const event: LambdaEvent = {
      httpMethod: 'GET',
      path: '/my/path',
      multiValueHeaders: {
        host: ['example.test'],
        accept: ['text/html', 'application/json'],
        'x-forwarded-for': ['203.0.113.1', '203.0.113.10'],
        'x-city': ['Paris', '炎'],
        Cookie: ['a=1', 'b=2'],
      },
      body: null,
      isBase64Encoded: false,
      requestContext: {
        elb: { targetGroupArn: 'arn:aws:elasticloadbalancing:...' },
      },
    }

    const { headers } = getProcessor(event).createRequest(event)

    expect(headers.get('accept')).toBe('text/html, application/json')
    expect(headers.get('x-forwarded-for')).toBe('203.0.113.1, 203.0.113.10')
    expect(headers.get('x-city')).toBe(`Paris, ${encodeURIComponent('炎')}`)
    expect(headers.get('cookie')).toBe('a=1; b=2')
  })

  describe('non-ASCII header value processing', () => {
    it('Should encode non-ASCII header values with encodeURIComponent', async () => {
      const event: LambdaEvent = {
        ...baseV1Event,
        headers: {
          'x-city': '炎', // Non-ASCII character
        },
      }

      const processor = getProcessor(event)
      const request = processor.createRequest(event)

      const xCity = request.headers.get('x-city') ?? ''
      expect(decodeURIComponent(xCity)).toBe('炎')
    })

    it('Should encode non-ASCII header values with encodeURIComponent (v2)', async () => {
      const event: LambdaEvent = {
        ...baseV2Event,
        headers: {
          'x-city': '炎', // Non-ASCII character
        },
      }

      const processor = getProcessor(event)
      const request = processor.createRequest(event)

      const xCity = request.headers.get('x-city') ?? ''
      expect(decodeURIComponent(xCity)).toBe('炎')
    })

    const cookie = 'session=abc; city=Køge; name=炎'
    const albContext = { elb: { targetGroupArn: 'arn:aws:elasticloadbalancing:...' } }
    const latticeEvent: LatticeProxyEventV2 = {
      version: '2.0',
      path: '/my/path',
      method: 'GET',
      headers: { host: ['example.test'], cookie: [cookie] },
      queryStringParameters: {},
      body: null,
      isBase64Encoded: false,
      requestContext: {
        serviceNetworkArn: '',
        serviceArn: '',
        targetGroupArn: '',
        identity: {},
        region: 'us-east-1',
        timeEpoch: '1583348638390123',
      },
    }

    it.each<[string, LambdaEvent]>([
      ['v1 headers', { ...baseV1Event, headers: { Cookie: cookie } }],
      ['v1 multiValueHeaders', { ...baseV1Event, multiValueHeaders: { Cookie: [cookie] } }],
      ['v2 headers', { ...baseV2Event, headers: { cookie } }],
      ['v2 cookies', { ...baseV2Event, cookies: cookie.split('; ') }],
      [
        'v2 headers and cookies',
        { ...baseV2Event, headers: { cookie }, cookies: cookie.split('; ') },
      ],
      [
        'ALB headers',
        {
          ...baseV1Event,
          multiValueHeaders: undefined,
          headers: { cookie },
          requestContext: albContext,
        },
      ],
      [
        'ALB multiValueHeaders',
        { ...baseV1Event, multiValueHeaders: { cookie: [cookie] }, requestContext: albContext },
      ],
      ['Lattice', latticeEvent],
    ])(
      'Should keep every cookie readable when one has a non-ASCII value (%s)',
      async (_, event) => {
        const app = new Hono().get('*', (c) => c.json(getCookie(c)))
        const request = new Request(getProcessor(event).createRequest(event), { method: 'GET' })

        expect(await (await app.request(request)).json()).toEqual({
          session: 'abc',
          city: 'Køge',
          name: '炎',
        })
      }
    )
  })
})

describe('handle', () => {
  it('Should route a V1 REST event by its path even when a base path mapping adds rawPath', async () => {
    const app = new Hono()
    app.get('/my/path', (c) => c.text('Hello'))
    const handler = handle(app)

    // A custom domain base path mapping makes API Gateway add a `rawPath` to the
    // V1 (REST API) event, holding the path before the mapping was stripped. The
    // event is still V1: it carries `path` and a V1 request context with no `http`.
    const event: LambdaEvent = {
      ...baseV1Event,
      rawPath: '/base/my/path',
    }

    const result = await handler(event)
    expect(result.statusCode).toBe(200)
    expect(result.body).toBe('Hello')
  })

  it('Should return 400 when request contains invalid header names (v2)', async () => {
    const app = new Hono()
    app.get('/my/path', (c) => c.text('Hello'))
    const handler = handle(app)

    const event: LambdaEvent = {
      ...baseV2Event,
      headers: {
        'valid-header': 'value',
        'a"a': 'invalid header name',
      },
      requestContext: {
        ...baseV2Event.requestContext,
        http: {
          method: 'GET',
          path: '/my/path',
          protocol: 'HTTP/1.1',
          sourceIp: '192.0.2.1',
          userAgent: 'agent',
        },
      },
    }

    const result = await handler(event)
    expect(result.statusCode).toBe(400)
    expect(result.body).toBe('Invalid request')
  })

  it('ALB single-header: emits the first Set-Cookie intact, never comma-joined', async () => {
    const app = new Hono()
    app.get('/multi-cookie', (c) => {
      setCookie(c, 'session', 'abc123', { expires: new Date('2026-06-09T00:00:00Z') })
      setCookie(c, 'csrf', 'xyz789', { expires: new Date('2026-06-10T00:00:00Z') })
      return c.text('ok')
    })
    const handler = handle(app)

    const event = {
      httpMethod: 'GET',
      path: '/multi-cookie',
      headers: { host: 'app.example.com' },
      body: null,
      isBase64Encoded: false,
      requestContext: { elb: { targetGroupArn: 'arn:aws:elasticloadbalancing:...' } },
    } as unknown as LambdaEvent

    const result = await handler(event)

    expect(result.headers!['set-cookie']).toBe(
      'session=abc123; Path=/; Expires=Tue, 09 Jun 2026 00:00:00 GMT'
    )
  })

  it('Lattice v2: emits multiple Set-Cookie as an array', async () => {
    const app = new Hono()
    app.get('/multi-cookie', (c) => {
      setCookie(c, 'session', 'abc123')
      setCookie(c, 'csrf', 'xyz789')
      return c.text('ok')
    })
    const handler = handle(app)

    const event: LatticeProxyEventV2 = {
      version: '2.0',
      path: '/multi-cookie',
      method: 'GET',
      headers: { host: ['app.example.com'] },
      queryStringParameters: {},
      body: null,
      isBase64Encoded: false,
      requestContext: {
        serviceNetworkArn: '',
        serviceArn: 'arn:aws:vpc-lattice:us-east-1:123456789012:service/svc-0a40',
        targetGroupArn: '',
        identity: {},
        region: 'us-east-1',
        timeEpoch: '1583348638390123',
      },
    }

    const result = await handler(event)

    expect(result.headers!['set-cookie']).toEqual(['session=abc123; Path=/', 'csrf=xyz789; Path=/'])
  })

  it('Should return 400 when request contains invalid header names (v1)', async () => {
    const app = new Hono()
    app.get('/my/path', (c) => c.text('Hello'))
    const handler = handle(app)

    const event: LambdaEvent = {
      ...baseV1Event,
      headers: {
        'a"a': 'invalid header name',
      },
      multiValueHeaders: {
        'a"a': ['invalid header name'],
      },
    }

    const result = await handler(event)
    expect(result.statusCode).toBe(400)
    expect(result.body).toBe('Invalid request')
  })

  it('Should enforce bodyLimit when the client understates Content-Length', async () => {
    const app = new Hono()
    app.post(
      '/upload',
      bodyLimit({ maxSize: 1024, onError: (c) => c.text('too large', 413) }),
      async (c) => c.json({ received: (await c.req.text()).length })
    )
    const handler = handle(app)

    const event: LambdaEvent = {
      ...baseV2Event,
      rawPath: '/upload',
      headers: { 'content-type': 'text/plain', 'content-length': '1' },
      body: 'A'.repeat(10000),
      requestContext: {
        ...baseV2Event.requestContext,
        http: {
          method: 'POST',
          path: '/upload',
          protocol: 'HTTP/1.1',
          sourceIp: '192.0.2.1',
          userAgent: 'agent',
        },
      },
    }

    const result = await handler(event)
    expect(result.statusCode).toBe(413)
  })
})

describe('V2 request context authorizer', () => {
  const baseV2RequestContext = baseV2Event.requestContext as ApiGatewayRequestContextV2

  it('Should expose the context of a Lambda (REQUEST) authorizer', async () => {
    const app = new Hono<{ Bindings: { event: APIGatewayProxyEventV2 } }>()
    app.get('/my/path', (c) => c.json(c.env.event.requestContext.authorizer.lambda))
    const handler = handle(app)

    const event: LambdaEvent = {
      ...baseV2Event,
      requestContext: {
        ...baseV2RequestContext,
        http: { ...baseV2RequestContext.http, method: 'GET' },
        authorizer: { lambda: { userId: 'user-123', isAdmin: true } },
      },
    }

    const result = await handler(event)
    expect(result.statusCode).toBe(200)
    expect(JSON.parse(result.body)).toEqual({ userId: 'user-123', isAdmin: true })
  })

  it('Should expose the claims and scopes of a JWT authorizer', async () => {
    const app = new Hono<{ Bindings: { event: APIGatewayProxyEventV2 } }>()
    app.get('/my/path', (c) => c.json(c.env.event.requestContext.authorizer.jwt))
    const handler = handle(app)

    const event: LambdaEvent = {
      ...baseV2Event,
      requestContext: {
        ...baseV2RequestContext,
        http: { ...baseV2RequestContext.http, method: 'GET' },
        authorizer: {
          jwt: { claims: { sub: 'user-123', email_verified: true }, scopes: ['read'] },
        },
      },
    }

    const result = await handler(event)
    expect(result.statusCode).toBe(200)
    expect(JSON.parse(result.body)).toEqual({
      claims: { sub: 'user-123', email_verified: true },
      scopes: ['read'],
    })
  })

  it('Should type each authorizer variant as optional', () => {
    const authorizer: ApiGatewayRequestContextV2['authorizer'] = {}
    expectTypeOf(authorizer.lambda).toEqualTypeOf<Record<string, unknown> | null | undefined>()
    expectTypeOf(authorizer.jwt).toEqualTypeOf<
      | { claims: Record<string, string | number | boolean | string[]>; scopes: string[] | null }
      | undefined
    >()
    // A JWT authorizer reports no scopes as `null`.
    expectTypeOf<null>().toMatchTypeOf<NonNullable<typeof authorizer.jwt>['scopes']>()
  })
})

describe('handle with a host that is not a host', () => {
  const app = new Hono()
  app.get('/public', (c) => c.text(`public ${c.req.url}`))
  app.get('/admin', (c) => c.text('admin'))
  const handler = handle(app)

  const albEvent = (host: string, multiValue = false): LambdaEvent =>
    ({
      requestContext: {
        elb: {
          targetGroupArn: 'arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/t/1',
        },
      },
      httpMethod: 'GET',
      path: '/public',
      ...(multiValue ? { multiValueHeaders: { host: [host] } } : { headers: { host } }),
      body: '',
      isBase64Encoded: false,
    }) as unknown as LambdaEvent

  it.each(['example.com', 'example.com:8443', 'my_service.internal', '127.0.0.1', '[::1]:3000'])(
    'Should accept the host %s',
    async (host) => {
      const result = await handler(albEvent(host))
      expect(result.statusCode).toBe(200)
      expect(result.body).toBe(`public https://${host}/public`)
    }
  )

  it.each(['x/admin#', 'x/admin?', 'a@b', 'x\\admin', 'x y', 'x#', ' example.com', '[::1'])(
    'Should answer 400 for the host %j',
    async (host) => {
      for (const multiValue of [false, true]) {
        const result = await handler(albEvent(host, multiValue))
        expect(result.statusCode).toBe(400)
        expect(result.body).toBe('Invalid request')
      }
    }
  )
})
