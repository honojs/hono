import { runTest } from '../common.case.test'
import { TrieRouter } from './router'

describe('TrieRouter - alternation in a constrained param', () => {
  it.each([
    ['/api/login', true],
    ['/api/health', true],
    ['/api/loginX', false],
    ['/api/xhealth', false],
  ])('Should match %s only when it equals an alternative', (path, matched) => {
    const router = new TrieRouter<string>()
    router.add('GET', '/api/:name{login|health}', 'h')
    expect(router.match('GET', path)[0].length).toBe(matched ? 1 : 0)
  })

  it('Should match an alternation followed by a static segment', () => {
    const router = new TrieRouter<string>()
    router.add('GET', '/api/:name{login|health}/x', 'h')
    expect(router.match('GET', '/api/login/x')[0].length).toBe(1)
    expect(router.match('GET', '/api/loginX/x')[0].length).toBe(0)
    expect(router.match('GET', '/api/xhealth/x')[0].length).toBe(0)
  })
})

describe('TrieRouter', () => {
  runTest({
    newRouter: () => new TrieRouter(),
  })

  describe('Capture multiple directories followed by an optional parameter', () => {
    it('Should return the handler once with the longest match', () => {
      const router = new TrieRouter<string>()
      router.add('GET', '/:path{.+}/:id?', 'optional')

      const [res] = router.match('GET', '/a/b')
      expect(res.length).toBe(1)
      expect(res[0][0]).toBe('optional')
      expect(res[0][1]).toEqual({ path: 'a/b' })
    })
  })

  describe('Different routes with the same handler after a split', () => {
    it('Should return every matching route', () => {
      const router = new TrieRouter<string>()
      router.add('GET', '/:x{.+}/:unmatched{[0-9]+}', 'unused')
      router.add('GET', '/:id/:name', 'shared')
      router.add('GET', '/a/:name', 'shared')

      const [res] = router.match('GET', '/a/b')
      expect(res.map(([handler, params]) => [handler, { ...params }])).toEqual([
        ['shared', { id: 'a', name: 'b' }],
        ['shared', { name: 'b' }],
      ])
    })
  })
})

describe('TrieRouter - method names from Object.prototype', () => {
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'Should not match or mutate anything for the method %s',
    (method) => {
      const router = new TrieRouter<string>()
      router.add('GET', '/users/me', 'me')
      router.add('GET', '/users/:id', 'id')

      expect(router.match(method, '/users/me')).toEqual([[]])
      expect(Object.hasOwn(Object.prototype, 'params')).toBe(false)
      expect(router.match('GET', '/users/me')[0].map(([h]) => h)).toEqual(['me', 'id'])
    }
  )

  describe('Split matches', () => {
    const match = (router: TrieRouter<string>, path: string) =>
      router.match('GET', path)[0].map(([handler, params]) => [handler, { ...params }])

    it('Should not drop other routes when a split route does not match', () => {
      const router = new TrieRouter<string>()
      router.add('GET', '/*/:id?', 'optional')
      router.add('GET', '/:folders{.+}/:number{[0-9]+}', 'numbered')

      expect(match(router, '/a/b')).toEqual([
        ['optional', {}],
        ['optional', { id: 'b' }],
      ])
    })

    it('Should capture as much as possible, like a regex', () => {
      const router = new TrieRouter<string>()
      router.add('GET', '/:folder{.+}/:file{.+}', 'file')

      expect(match(router, '/albums/summer/postcard')).toEqual([
        ['file', { folder: 'albums/summer', file: 'postcard' }],
      ])
    })

    it('Should keep the first value of a repeated param name', () => {
      const router = new TrieRouter<string>()
      router.add('GET', '/:id/:id{[a-z]+}/:action', 'action')

      expect(match(router, '/a/b/run')).toEqual([['action', { id: 'a', action: 'run' }]])
    })
  })
})
