import { UnsupportedPathError } from '../../router'
import { runTest } from '../common.case.test'
import { LinearRouter } from './router'

describe('LinearRouter', () => {
  runTest({
    skip: [
      {
        reason: 'UnsupportedPath',
        tests: [
          'Multi match > `params` per a handler > GET /entry/123/show',
          'Wildcard route /v1/*/:id/* with a parameter route',
          'Wildcard route /v1/:first/*/:last/* with a parameter route',
          'Overlapping wildcard routes',
          'Parameter middleware with a wildcard route',
          'Parameter middleware /prefix/:x{a}/* with static route /prefix/a/static',
          'Parameter middleware /prefix/:x{a}/* with static route /prefix/a',
          'Parameter middleware /prefix/:x{a}/:y{b}/* with static route /prefix/a/b/static',
          'Middleware paths that do not nest',
          'Equivalent parameter syntax in wildcard coverage',
          'Static middleware parameter stashes across methods',
          'Capture regex pattern has trailing wildcard > GET /foo/bar/file.html',
          'Capture regex param with trailing wildcard on empty remainder > GET /123',
          'Capture regex param with trailing wildcard and sibling route > GET /regex-abc/123/ghi',
          'Trailing wildcard after a label > GET /abc',
          'Trailing wildcard after a label > GET /abc/sub',
          'Trailing wildcard after a pattern label > GET /abc',
          'Trailing wildcard after a pattern label > GET /reverse/abc in reverse registration order',
          'Trailing wildcard after a pattern label > POST /all/abc with ALL middleware',
          'Trailing wildcard after a pattern label > GET /posts/2024/comments with nested braces',
          'Trailing wildcard after a pattern label > GET /files/foo/detail with regexp meta characters',
          'Trailing wildcard after a pattern label > GET /user/123/profile with the default pattern',
          'Trailing wildcard after a pattern label > GET /user/123/profile with the default pattern in reverse registration order',
          'Complex > Parameter with {.*} regexp',
        ],
      },
      {
        reason: 'LinearRouter allows trailing slashes',
        tests: ['Trailing slash > GET /book/'],
      },
    ],
    newRouter: () => new LinearRouter(),
  })

  describe('Multi match', () => {
    describe('`params` per a handler', () => {
      const router = new LinearRouter<string>()

      beforeEach(() => {
        router.add('ALL', '*', 'middleware a')
        router.add('GET', '/entry/:id/*', 'middleware b')
        router.add('GET', '/entry/:id/:action', 'action')
      })

      it('GET /entry/123/show', () => {
        expect(() => {
          router.match('GET', '/entry/123/show')
        }).toThrowError(UnsupportedPathError)
      })
    })
  })

  describe('Trailing slash', () => {
    const router = new LinearRouter<string>()

    beforeEach(() => {
      router.add('GET', '/book', 'GET /book')
      router.add('GET', '/book/:id', 'GET /book/:id')
    })

    it('GET /book/', () => {
      const [res] = router.match('GET', '/book/')
      expect(res.length).toBe(1)
      expect(res[0][0]).toBe('GET /book')
    })
  })

  describe('Pattern whose first match is shorter than the segment', () => {
    it.each([
      ['/exports/:name{.+\\.(?:json|jsonl)}', '/exports/users.jsonl', 'users.jsonl'],
      ['/api/:v{v1|v10}/admin', '/api/v10/admin', 'v10'],
      ['/:lang{en|en-US}/:page', '/en-US/account', 'en-US'],
    ])('%s matches %s', (route, path, value) => {
      const router = new LinearRouter<string>()
      router.add('GET', route, 'handler')
      const [res] = router.match('GET', path)
      expect(res.length).toBe(1)
      expect(Object.values(res[0][1])[0]).toBe(value)
    })

    it.each([
      ['/:lang{en|fr}', '/english'],
      ['/api/:v{v1|v10}/admin', '/api/v100/admin'],
    ])('%s does not match %s', (route, path) => {
      const router = new LinearRouter<string>()
      router.add('GET', route, 'handler')
      const [res] = router.match('GET', path)
      expect(res.length).toBe(0)
    })
  })

  describe('Skip part', () => {
    const router = new LinearRouter<string>()

    beforeEach(() => {
      router.add('GET', '/products/:id{d+}', 'GET /products/:id{d+}')
    })

    it('GET /products/list', () => {
      const [res] = router.match('GET', '/products/list')
      expect(res.length).toBe(0)
    })
  })
})
