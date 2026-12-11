import type { Params, Result, Router } from '../../router'
import { METHOD_NAME_ALL, UnsupportedPathError } from '../../router'

type Route<T> = [RegExp, string, T] // [pattern, method, handler]

const emptyParams = Object.create(null)

const hasGroupReference = (regexpStr: string): boolean => {
  let inClass = false
  for (let i = 0; i < regexpStr.length; i++) {
    const c = regexpStr[i]
    if (c === '\\') {
      const next = regexpStr[i + 1]
      if (!inClass && ((next >= '1' && next <= '9') || regexpStr.startsWith('k<', i + 1))) {
        return true
      }
      i++
    } else if (inClass) {
      inClass = c !== ']'
    } else if (c === '[') {
      inClass = true
    } else if (regexpStr.startsWith('(?<', i) && !/[=!]/.test(regexpStr[i + 3])) {
      return true
    }
  }
  return false
}

export class PatternRouter<T> implements Router<T> {
  name: string = 'PatternRouter'
  #routes: Route<T>[] = []

  add(method: string, path: string, handler: T) {
    const routePath = path
    const suffix = path.endsWith('/*')
      ? '(?:$|/)'
      : path.endsWith('*')
        ? ''
        : path.endsWith('/')
          ? '/$'
          : '$'
    path = path.replace(/\*$/, '')
    if (path.at(-1) === '?') {
      const parent = path.slice(0, -1).replace(/\/[^/]+$/, '') || '/'
      if (parent.endsWith('*')) {
        // the shorter route would turn the wildcard into a trailing one
        throw new UnsupportedPathError(path)
      }
      path = path.slice(0, -1)
      this.add(method, parent, handler)
    }

    const parts = (path.match(/\/?(:\w+(?:{(?:(?:{[\d,]+})|[^}])+})?)|\/?[^\/\?]+/g) || []).map(
      (part) => {
        const match = part.match(/^\/:([^{]+)(?:{(.*)})?/)
        if (match?.[2] && (match[2].startsWith('^') || hasGroupReference(match[2]))) {
          throw new UnsupportedPathError(routePath)
        }
        return match
          ? `/(?<${match[1]}>${match[2] || '[^/]+'})`
          : part === '/*'
            ? '/[^/]+'
            : part.endsWith('*')
              ? part.slice(0, -1).replace(/[.\\+*[^\]$()]/g, '\\$&') + '[^/]*'
              : part.replace(/[.\\+*[^\]$()]/g, '\\$&')
      }
    )

    try {
      this.#routes.push([new RegExp(`^${parts.join('')}${suffix}`), method, handler])
    } catch {
      throw new UnsupportedPathError(routePath)
    }
  }

  match(method: string, path: string): Result<T> {
    const handlers: [T, Params][] = []

    for (let i = 0, len = this.#routes.length; i < len; i++) {
      const [pattern, routeMethod, handler] = this.#routes[i]

      if (routeMethod === method || routeMethod === METHOD_NAME_ALL) {
        const match = pattern.exec(path)
        if (match) {
          handlers.push([handler, match.groups || emptyParams])
        }
      }
    }

    return [handlers]
  }
}
