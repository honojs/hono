import { Hono } from 'hono'
import { createFactory } from 'hono/factory'
import { testClient } from 'hono/testing'
import type { JSONValue } from 'hono/utils/types'

// Inferred types like these mention internal aliases from hono's declarations
// (for example the return type of `c.json()`). Consumers that build with
// `declaration: true` must be able to emit them without naming those aliases.
export const handlers = createFactory().createHandlers((c) => c.json({ ok: true }))

export const app = new Hono().get('/', (c) => c.json({ ok: true }))
export type AppType = typeof app

// `testClient()` returns a client whose members are `ClientRequest` from `hono/client`.
// It must stay nameable even though this file never imports `hono/client`.
export const client = testClient(app)

// Each `JSONValue` in a response must be emitted by name, or this type exceeds the limit of TS7056.
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
declare const values: Record<`key${Digit}${Digit}${0 | 1}`, JSONValue>
export const jsonValueApp = new Hono().get('/', (c) => c.json(values))
