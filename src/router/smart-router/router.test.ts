import { runTest } from '../common.case.test'
import { RegExpRouter } from '../reg-exp-router'
import { TrieRouter } from '../trie-router'
import { SmartRouter } from './router'

describe('SmartRouter', () => {
  runTest({
    skip: [
      {
        reason: 'SmartRouter throws UnsupportedPathError at match(), not at add()',
        tests: ['A parameter named __proto__'],
      },
    ],
    newRouter: () =>
      new SmartRouter({
        routers: [new RegExpRouter(), new TrieRouter()],
      }),
  })
})
