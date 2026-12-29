import type { Result, Router } from '../../router'
import { UnsupportedPathError } from '../../router'
import { checkOptionalParameter, hasProtoParam } from '../utils'
import { Node } from './node'

export class TrieRouter<T> implements Router<T> {
  name: string = 'TrieRouter'
  #node: Node<T> = new Node()

  add(method: string, path: string, handler: T) {
    if (hasProtoParam(path)) {
      throw new UnsupportedPathError(path)
    }
    for (const result of checkOptionalParameter(path) || [path]) {
      this.#node.insert(method, result, handler)
    }
  }

  match(method: string, path: string): Result<T> {
    return this.#node.search(method, path)
  }
}
