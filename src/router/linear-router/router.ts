import type { Params, Result, Router } from '../../router'
import { METHOD_NAME_ALL, UnsupportedPathError } from '../../router'
import { checkOptionalParameter, hasProtoParam } from '../utils'

type RegExpMatchArrayWithIndices = RegExpMatchArray & { indices: [number, number][] }

const emptyParams = Object.create(null)

const splitPathRe = /\/(:\w+(?:{(?:(?:{[\d,]+})|[^}])+})?)|\/[^\/\?]+|\/$|(\?)/g
const splitByStarRe = /\*(?=\/|$)/
export class LinearRouter<T> implements Router<T> {
  name: string = 'LinearRouter'
  #routes: [string, string, T][] = []

  add(method: string, path: string, handler: T) {
    if (hasProtoParam(path)) {
      throw new UnsupportedPathError(path)
    }
    const starIndex = path.indexOf('*')
    if (
      starIndex !== -1 &&
      path.includes(':') &&
      (!path.endsWith('/*') || starIndex !== path.length - 1)
    ) {
      throw new UnsupportedPathError(path)
    }
    for (
      let i = 0, paths = checkOptionalParameter(path) || [path], len = paths.length;
      i < len;
      i++
    ) {
      const p = paths[i]
      if (p.includes(':')) {
        // Text that belongs to no part, such as `.json` in `/:id{[0-9]+}.json`, would be ignored in match().
        const target = p.endsWith('/*') ? p.slice(0, -2) : p
        if ((target.match(splitPathRe) || []).join('') !== target) {
          throw new UnsupportedPathError(path)
        }
      }
      this.#routes.push([method, p, handler])
    }
  }

  match(method: string, path: string): Result<T> {
    const handlers: [T, Params][] = []
    ROUTES_LOOP: for (let i = 0, len = this.#routes.length; i < len; i++) {
      const [routeMethod, routePath, handler] = this.#routes[i]
      if (routeMethod === method || routeMethod === METHOD_NAME_ALL) {
        if (routePath === '*' || routePath === '/*') {
          handlers.push([handler, emptyParams])
          continue
        }

        const hasStar = routePath.indexOf('*') !== -1
        const hasLabel = routePath.indexOf(':') !== -1
        if (!hasStar && !hasLabel) {
          if (routePath === path) {
            handlers.push([handler, emptyParams])
          }
        } else if (hasStar && !hasLabel) {
          const endsWithStar = routePath.charCodeAt(routePath.length - 1) === 42
          const endsWithSlashStar = routePath.endsWith('/*')
          // Split before removing the tail wildcard so a preceding literal `*` stays literal.
          const parts = routePath.split(splitByStarRe)
          if (endsWithStar) {
            parts.pop()
            if (endsWithSlashStar) {
              parts[parts.length - 1] = parts[parts.length - 1].slice(0, -1)
            }
          }

          const lastIndex = parts.length - 1
          for (let j = 0, pos = 0, len = parts.length; j < len; j++) {
            const part = parts[j]
            const index = path.indexOf(part, pos)
            if (index !== pos) {
              continue ROUTES_LOOP
            }
            pos += part.length
            if (j === lastIndex) {
              if (endsWithSlashStar) {
                if (pos !== path.length && path.charCodeAt(pos) !== 47) {
                  continue ROUTES_LOOP
                }
              } else if (!endsWithStar && pos !== path.length) {
                continue ROUTES_LOOP
              }
            } else {
              // A standalone `*` segment consumes at least one character; one with a
              // prefix may consume none.
              const standalone = part.charCodeAt(part.length - 1) === 47
              if (standalone && (pos === path.length || path.charCodeAt(pos) === 47)) {
                continue ROUTES_LOOP
              }
              const index = path.indexOf('/', pos)
              pos = index === -1 ? path.length : index
            }
          }
          handlers.push([handler, emptyParams])
        } else {
          const params: Record<string, string> = Object.create(null)
          const parts = (hasStar ? routePath.slice(0, -2) : routePath).match(
            splitPathRe
          ) as string[]

          const lastIndex = parts.length - 1
          for (let j = 0, pos = 0, len = parts.length; j < len; j++) {
            if (pos === -1 || pos >= path.length) {
              continue ROUTES_LOOP
            }

            const part = parts[j]
            if (part.charCodeAt(1) === 58) {
              if (path.charCodeAt(pos) !== 47) {
                continue ROUTES_LOOP
              }

              // /:label
              let name = part.slice(2)
              let value

              if (name.charCodeAt(name.length - 1) === 125) {
                // :label{pattern}
                const openBracePos = name.indexOf('{')
                const next = parts[j + 1]
                const lookahead =
                  next && next !== '?' && next[1] !== ':' && next[1] !== '*'
                    ? `(?=${next})`
                    : hasStar
                      ? '(?=/|$)'
                      : next
                        ? '(?=/)'
                        : '$'
                const pattern = `(?:${name.slice(openBracePos + 1, -1)})${lookahead}`
                const restPath = path.slice(pos + 1)
                const regexp = new RegExp(pattern, 'd')
                let match = regexp.exec(restPath) as RegExpMatchArrayWithIndices
                if (hasStar && match?.index !== 0) {
                  // Allow end assertions to match the current segment before the wildcard.
                  const slashPos = restPath.indexOf('/')
                  if (slashPos !== -1) {
                    match = regexp.exec(restPath.slice(0, slashPos)) as RegExpMatchArrayWithIndices
                  }
                }
                if (!match || match.indices[0][0] !== 0) {
                  continue ROUTES_LOOP
                }
                name = name.slice(0, openBracePos)
                value = restPath.slice(...match.indices[0])
                pos += match.indices[0][1] + 1
              } else {
                let endValuePos = path.indexOf('/', pos + 1)
                if (endValuePos === -1) {
                  endValuePos = path.length
                }
                if (endValuePos === pos + 1) {
                  // an empty segment, as in `/u/` or `/u//posts`
                  continue ROUTES_LOOP
                }
                value = path.slice(pos + 1, endValuePos)
                pos = endValuePos
              }

              params[name] ||= value as string
            } else {
              const index = path.indexOf(part, pos)
              if (index !== pos) {
                continue ROUTES_LOOP
              }
              pos += part.length
            }

            if (
              j === lastIndex &&
              pos !== path.length &&
              !(hasStar && path.charCodeAt(pos) === 47)
            ) {
              continue ROUTES_LOOP
            }
          }

          handlers.push([handler, params])
        }
      }
    }

    return [handlers]
  }
}
