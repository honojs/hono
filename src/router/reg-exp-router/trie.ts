import { createNullObject } from '../utils'
import type { Captures, Context, ParamAssocArray } from './node'
import { Node } from './node'

export type ReplacementMap = number[]

export class Trie {
  #context: Context = { varIndex: 0 }
  #root: Node = new Node()
  #index: number = 0
  // path -> [handler index (-1 for a static path), param assoc, node keys along the branch]
  paths: Record<string, [number, ParamAssocArray, string[]]> = createNullObject()

  insert(path: string, isStatic: boolean): void {
    const keys: string[] = []
    if (isStatic) {
      // a static path has no pattern; every character is a literal token
      this.#root.insert(path.split(''), -1, [], this.#context, keys)
      this.paths[path] = [-1, [], keys]
      return
    }

    const paramAssoc: ParamAssocArray = []

    const groups: [string, string][] = [] // [mark, original string]
    let markedPath = path
    for (let i = 0; ;) {
      let replaced = false
      markedPath = markedPath.replace(/\{(?:\{[\d,]+\}|[^}])+\}/g, (m) => {
        const mark = `@\\${i}`
        groups[i] = [mark, m]
        i++
        replaced = true
        return mark
      })
      if (!replaced) {
        break
      }
    }

    /**
     *  - pattern (:label, :label{0-9]+}, ...)
     *  - /* wildcard
     *  - character
     */
    const tokens = markedPath.match(/(?::[^\/]+)|(?:\/\*$)|./gs) || []
    for (let i = groups.length - 1; i >= 0; i--) {
      const [mark] = groups[i]
      for (let j = tokens.length - 1; j >= 0; j--) {
        if (tokens[j].indexOf(mark) !== -1) {
          tokens[j] = tokens[j].replace(mark, groups[i][1])
          break
        }
      }
    }

    this.#root.insert(tokens, this.#index, paramAssoc, this.#context, keys)
    this.paths[path] = [this.#index++, paramAssoc, keys]
  }

  buildRegExp(): [RegExp, ReplacementMap, ReplacementMap] {
    const captures: Captures = { count: 0, handlers: [], params: [] }
    const regexp = this.#root.buildRegExpStr(captures)
    if (regexp === '') {
      return [/^$/, [], []] // never match
    }

    return [new RegExp(`^${regexp}`), captures.handlers, captures.params]
  }
}
