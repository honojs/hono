import type { Params } from '../../router'
import { METHOD_NAME_ALL } from '../../router'
import type { Pattern } from '../../utils/url'
import { getPattern, splitPath, splitRoutingPath } from '../../utils/url'
import { createNullObject } from '../utils'

type HandlerSet<T> = {
  handler: T
  possibleKeys: string[]
  score: number
  // same object for all paths added by one `router.add()` call (`/:a?` adds two)
  route: object
}

type HandlerParamsSet<T> = HandlerSet<T> & {
  params: Record<string, string>
}

const emptyParams = createNullObject()
let order = 0

type SplitResults<T> = Map<object, { handlerSet: HandlerParamsSet<T>; split: number[] | null }>

// Is split `a` a better match than `b`? Earlier captures first, longer is better.
// No split means the value took the whole rest of the path, which beats any split.
const longerSplit = (a: number[] | null, b: number[] | null): boolean => {
  if (!a) {
    return !!b
  }
  if (!b) {
    return false
  }
  for (let i = 0; i < a.length && i < b.length; i++) {
    if (a[i] !== b[i]) {
      return a[i] > b[i]
    }
  }
  return false
}

export class Node<T> {
  #methods: Record<string, HandlerSet<T>>[] = []

  #children: Record<string, Node<T>> = createNullObject()
  #patterns: Node<T>[] = []
  #pattern?: Pattern | string
  #endAnchored = false
  #params: Record<string, string> = emptyParams
  // lengths of the values captured by splits on the way to this node, null if none
  #split: number[] | null = null
  // results that came through a split, only created when a split happens
  #splitResults: SplitResults<T> | null = null

  insert(method: string, path: string, handler: T, route: object = {}): void {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let curNode: Node<T> = this
    const parts = splitRoutingPath(path)

    const possibleKeys = new Set<string>()

    let i = 0
    for (const p of parts) {
      const nextP = parts[++i]
      const pattern =
        getPattern(p, nextP) ||
        (nextP === undefined && p && p.indexOf('*') === p.length - 1 ? p : null)
      const isParam = Array.isArray(pattern)
      const key = isParam ? pattern[0] : pattern || p

      const child = (curNode.#children[key] ||= new Node())
      if (pattern && !child.#pattern) {
        child.#pattern = pattern
        // e.g. `/:path{.+}/:action` - the regex ends with `$` because the next part is dynamic
        child.#endAnchored = isParam && pattern[2] !== true && pattern[2].source.endsWith('$')
        curNode.#patterns.push(child)
      }
      curNode = child
      if (isParam) {
        possibleKeys.add(pattern[1])
      }
    }

    const methodMap: Record<string, HandlerSet<T>> = createNullObject()
    methodMap[method] = {
      handler,
      possibleKeys: [...possibleKeys],
      score: ++order,
      route,
    }
    curNode.#methods.push(methodMap)
  }

  #pushHandlerSets(
    handlerSets: HandlerParamsSet<T>[],
    split: number[] | null,
    node: Node<T>,
    method: string,
    nodeParams: Record<string, string>,
    params?: Record<string, string>
  ): void {
    for (let i = 0, len = node.#methods.length; i < len; i++) {
      const m = node.#methods[i]
      const handlerSet = (m[method] || m[METHOD_NAME_ALL]) as HandlerParamsSet<T>
      if (handlerSet) {
        // A route that a split went through can be found once per split point.
        // Keep one result per route: the one with the longest captures, like a regex would.
        // Without any split this is skipped, so normal routes cost nothing extra.
        if (split || this.#splitResults) {
          const results = (this.#splitResults ||= new Map())
          let seen = results.get(handlerSet.route)
          if (!seen && split) {
            const found = handlerSets.find((h) => h.route === handlerSet.route)
            if (found) {
              seen = { handlerSet: found, split: null }
            }
          }
          if (seen && (split || seen.split)) {
            if (!longerSplit(split, seen.split)) {
              continue
            }
            handlerSets[handlerSets.indexOf(seen.handlerSet)] = handlerSet
          } else {
            handlerSets.push(handlerSet)
          }
          if (split) {
            results.set(handlerSet.route, { handlerSet, split })
          }
        } else {
          handlerSets.push(handlerSet)
        }
        handlerSet.params = createNullObject()
        for (let i = 0, len = handlerSet.possibleKeys.length; i < len; i++) {
          const key = handlerSet.possibleKeys[i]
          handlerSet.params[key] =
            params?.[key] && !i ? params[key] : (nodeParams[key] ?? params?.[key])
        }
      }
    }
  }

  #withParams(params: Record<string, string>, split: number[]): Node<T> {
    const node = new Node<T>()
    node.#methods = this.#methods
    node.#children = this.#children
    node.#patterns = this.#patterns
    node.#pattern = this.#pattern
    node.#endAnchored = this.#endAnchored
    node.#params = params
    node.#split = split
    return node
  }

  search(method: string, path: string): [[T, Params][]] {
    const handlerSets: HandlerParamsSet<T>[] = []
    this.#params = emptyParams
    this.#split = null
    this.#splitResults = null

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const curNode: Node<T> = this
    let curNodes = [curNode]
    const parts = splitPath(path)
    const curNodesQueue: Node<T>[][] = []

    const len = parts.length
    let partOffsets: number[] | null = null

    for (let i = 0; i < len; i++) {
      const part: string = parts[i]
      const isLast = i === len - 1
      const tempNodes: Node<T>[] = []

      for (let j = 0, len2 = curNodes.length; j < len2; j++) {
        const node = curNodes[j]
        const nextNode = node.#children[part]

        if (nextNode) {
          nextNode.#params = node.#params
          nextNode.#split = node.#split
          if (isLast) {
            // '/hello/*' => match '/hello'
            if (nextNode.#children['*']) {
              this.#pushHandlerSets(
                handlerSets,
                node.#split,
                nextNode.#children['*'],
                method,
                node.#params
              )
            }
            this.#pushHandlerSets(handlerSets, node.#split, nextNode, method, node.#params)
          } else {
            tempNodes.push(nextNode)
          }
        }

        for (const child of node.#patterns) {
          const pattern = child.#pattern!
          const params = node.#params === emptyParams ? {} : { ...node.#params }

          // Wildcard
          // '/hello/*/foo' => match /hello/bar/foo
          if (typeof pattern === 'string') {
            if (pattern === '*' || part.startsWith(pattern.slice(0, -1))) {
              this.#pushHandlerSets(handlerSets, node.#split, child, method, node.#params)
              if (pattern === '*') {
                child.#params = params
                child.#split = node.#split
                tempNodes.push(child)
              }
            }
            continue
          }

          const [, name, matcher] = pattern

          if (!part && matcher === true) {
            continue
          }

          // `/js/:filename{[a-z]+.js}` => match /js/chunk/123.js
          if (matcher !== true) {
            if (!partOffsets) {
              partOffsets = []
              let offset = path[0] === '/' ? 1 : 0
              for (let p = 0; p < len; p++) {
                partOffsets[p] = offset
                offset += parts[p].length + 1
              }
            }
            const restPathString = path.slice(partOffsets[i])
            const endAnchored = child.#endAnchored

            const m = matcher.exec(restPathString)
            if (m) {
              if (!Object.hasOwn(params, name)) {
                params[name] = m[0]
              }
              this.#pushHandlerSets(handlerSets, node.#split, child, method, node.#params, params)

              // '/:id{[0-9]+}/*' => match '/123'
              if (m[0].length === restPathString.length && child.#children['*']) {
                this.#pushHandlerSets(
                  handlerSets,
                  node.#split,
                  child.#children['*'],
                  method,
                  node.#params,
                  params
                )
              }

              if (!endAnchored) {
                for (const _ in child.#children) {
                  child.#params = params
                  child.#split = node.#split
                  const componentCount = m[0].match(/\//g)?.length ?? 0
                  const targetCurNodes = (curNodesQueue[componentCount] ||= [])
                  targetCurNodes.push(child)
                  break
                }

                continue
              }
            }

            // `/:path{.+}/:action` => the regex would eat the whole path,
            // so try every split point and leave the rest for the next segments
            if (endAnchored) {
              for (const _ in child.#children) {
                for (let k = i; k < len - 1; k++) {
                  const value = path.slice(partOffsets[i], partOffsets[k + 1] - 1)
                  if (matcher.test(value)) {
                    // like everywhere else, a value from an earlier segment with the same name wins
                    const splitParams = Object.hasOwn(node.#params, name)
                      ? params
                      : { ...params, [name]: value }
                    const split = [...(node.#split ?? []), value.length]
                    ;(curNodesQueue[k - i] ||= []).push(child.#withParams(splitParams, split))
                  }
                }
                break
              }
              continue
            }
          }

          if (matcher === true || matcher.test(part)) {
            if (!Object.hasOwn(params, name)) {
              params[name] = part
            }
            if (isLast) {
              this.#pushHandlerSets(handlerSets, node.#split, child, method, params, node.#params)
              if (child.#children['*']) {
                this.#pushHandlerSets(
                  handlerSets,
                  node.#split,
                  child.#children['*'],
                  method,
                  params,
                  node.#params
                )
              }
            } else {
              child.#params = params
              child.#split = node.#split
              tempNodes.push(child)
            }
          }
        }
      }

      const shifted = curNodesQueue.shift()
      curNodes = shifted ? tempNodes.concat(shifted) : tempNodes
    }

    if (handlerSets[1]) {
      handlerSets.sort((a, b) => {
        return a.score - b.score
      })
    }

    return [handlerSets.map(({ handler, params }) => [handler, params] as [T, Params])]
  }
}
