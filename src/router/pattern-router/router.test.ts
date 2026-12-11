import { UnsupportedPathError } from '../../router'
import { runTest } from '../common.case.test'
import { PatternRouter } from './router'

describe('Pattern', () => {
  runTest({
    skip: [
      {
        reason: 'UnsupportedPath',
        tests: [
          'Duplicate param name > self',
          'Duplicate param name > self with trailing static',
          'Duplicate param name > self three times',
        ],
      },
    ],
    newRouter: () => new PatternRouter(),
  })

  describe('Duplicate param name', () => {
    it('self', () => {
      const router = new PatternRouter<string>()
      expect(() => {
        router.add('GET', '/:id/:id', 'foo')
      }).toThrowError(UnsupportedPathError)
    })

    it('Should have the route as the error message', () => {
      const router = new PatternRouter<string>()
      expect(() => router.add('GET', '/:id/:id', 'foo')).toThrowError(
        new UnsupportedPathError('/:id/:id')
      )
    })
  })
})

describe('A parameter named __proto__', () => {
  test.each([
    '/:__proto__',
    '/:a/:__proto__',
    '/:__proto__{[0-9]+}',
    '/a/:__proto__?',
    '/:__proto__.json',
  ])('Should throw UnsupportedPathError for %s', (route) => {
    const router = new PatternRouter<string>()
    expect(() => router.add('GET', route, 'handler')).toThrowError(new UnsupportedPathError(route))
  })
})

describe('A regex parameter that starts with ^', () => {
  it.each(['/:x{^[0-9]+$}', '/:x{^[0-9]+}', '/u/:x{^[0-9]+}/y'])(
    'Should throw UnsupportedPathError for %s',
    (route) => {
      const router = new PatternRouter<string>()
      expect(() => router.add('GET', route, 'handler')).toThrowError(
        new UnsupportedPathError(route)
      )
    }
  )

  it('Should accept a regex parameter that ends with $', () => {
    const router = new PatternRouter<string>()
    router.add('GET', '/:x{[0-9]+$}', 'handler')
    const [res] = router.match('GET', '/123')
    expect(res.length).toBe(1)
  })
})

describe('A regex parameter that has a backreference or a named group', () => {
  it.each([
    '/:x{(a)\\1}',
    '/u/:x{(a)(b)\\2}/y',
    '/:x{(?<n>a)\\k<n>}',
    '/:x{(?<n>[0-9]+)}',
    '/:x{[(?<]+}',
    '/:x{[\\1a]+}',
  ])('Should throw UnsupportedPathError for %s', (route) => {
    const router = new PatternRouter<string>()
    expect(() => router.add('GET', route, 'handler')).toThrowError(new UnsupportedPathError(route))
  })

  it.each([
    ['/:x{\\\\1}', '/\\1'],
    ['/:x{\\(?<a}', '/(<a'],
    ['/:x{(?<=a)b|a}', '/a'],
    ['/:x{(?<!a)b}', '/b'],
  ])('Should accept %s', (route, path) => {
    const router = new PatternRouter<string>()
    router.add('GET', route, 'handler')
    const [res] = router.match('GET', path)
    expect(res.length).toBe(1)
  })
})
