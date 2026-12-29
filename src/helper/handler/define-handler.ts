import type { Context } from '../../context'
import { HTTPException } from '../../http-exception'
import type {
  Env,
  FormValue,
  Handler,
  Input,
  IntersectNonAnyTypes,
  TypedResponse,
  ValidationTargets,
} from '../../types'
import type { HtmlEscaped } from '../../utils/html'
import type { ContentfulStatusCode } from '../../utils/http-status'
import type { JSONParsed } from '../../utils/types'
import type { InferInput } from '../../validator/utils'
import { getValidationTarget, isFormContentType } from '../../validator/validator'
import { composeHandlers } from './compose-handlers'
import type { AnyMiddleware, MiddlewareEnvs } from './compose-handlers'

type StandardSchemaIssue = {
  readonly message: string
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
}

type StandardSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardSchemaIssue> }

/**
 * The part of the Standard Schema interface used by `defineHandler()`.
 * @see {@link https://standardschema.dev/}
 */
export type StandardSchema<Input = unknown, Output = Input> = {
  readonly '~standard': {
    readonly validate: (
      value: unknown
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>
    readonly types?: { readonly input: Input; readonly output: Output } | undefined
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStandardSchema = StandardSchema<any, any>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyResponse = Response | TypedResponse<any, any, any>

/**
 * A Standard Schema or a validation function for `Value`.
 * `T` is the schema itself, or the output of the function. It is `never` when not specified.
 */
type Validation<Value, T> =
  | (T & AnyStandardSchema)
  // A callable schema (e.g. ArkType) matches this branch too, so `SchemaOr` types it by the schema
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | ((value: Value, c: Context<any, any, any>) => T | Promise<T>)

type SchemaOr<O, K extends PropertyKey, T> = K extends keyof O
  ? O[K] extends AnyStandardSchema
    ? O[K]
    : T
  : T

type ResponseValidation<In, Out> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | (Out & StandardSchema<In, any>)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | ((value: In, c: Context<any, any, any>) => Out | Promise<Out>)

/**
 * A Response the handler can return. A JSON Response by `c.json()` is not accepted,
 * because it bypasses the response validation. Return the value instead.
 */
type NonJSONResponse = Response & { readonly _format?: 'text' | 'redirect' | 'body' }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InputOf<T> = T extends StandardSchema<infer I, any> ? I : Exclude<T, AnyResponse>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OutputOf<T> = T extends StandardSchema<any, infer O> ? O : Exclude<T, AnyResponse>

type RequestTarget = keyof ValidationTargets

type Target = RequestTarget | 'body'

type Targets = { [K in Target]: unknown }

type ValidatedTarget<T extends Targets> = {
  [K in Target]: [T[K]] extends [never] ? never : K
}[Target]

type ValidatedInput<T extends Targets> = {
  in: {
    [K in ValidatedTarget<T> as K extends 'body' ? 'json' : K]: K extends 'json' | 'body'
      ? InputOf<T[K]>
      : InferInput<InputOf<T[K]>, K & RequestTarget, FormValue>
  }
  out: { [K in Exclude<ValidatedTarget<T>, 'body'>]: OutputOf<T[K]> }
}

/** The validated values, passed to the handler as the second argument */
type HandlerInput<T extends Targets> = { [K in ValidatedTarget<T>]: OutputOf<T[K]> }

type JSONResponseOf<T> = Response & TypedResponse<JSONParsed<T>, ContentfulStatusCode, 'json'>

/** The Response that `toResponse()` converts a returned value to */
type ConvertedResponse<R> = [unknown] extends [R]
  ? Response
  : R extends AnyResponse
    ? R
    : R extends null | undefined | void
      ? Response & TypedResponse<null, 204, 'body'>
      : R extends string | HtmlEscaped
        ? Response
        : JSONResponseOf<R>

/**
 * An issue in the failure response. `path` is dot-joined, e.g. `user.email`.
 * The input value is not included.
 */
export type ValidationIssue = { message: string; path?: string }

/** The issues of one validation target in the failure response */
export type ValidationFailure = { slot: Target | 'response'; issues: ValidationIssue[] }

type ValidatedHandlerOptions<
  Param,
  Query,
  Header,
  Cookie,
  Form,
  Json,
  Body,
  ResponseIn,
  ResponseOut,
> = {
  param?: Validation<ValidationTargets['param'], Param>
  query?: Validation<ValidationTargets['query'], Query>
  header?: Validation<ValidationTargets['header'], Header>
  cookie?: Validation<ValidationTargets['cookie'], Cookie>
  form?: Validation<ValidationTargets['form'], Form>
  json?: Validation<ValidationTargets['json'], Json>
  body?: Validation<ValidationTargets['json'] | ValidationTargets['form'], Body>
  response?: ResponseValidation<ResponseIn, ResponseOut>
}

const requestTargets: Target[] = ['param', 'query', 'header', 'cookie', 'form', 'json', 'body']

const isStandardSchema = (v: unknown): v is AnyStandardSchema =>
  (typeof v === 'object' || typeof v === 'function') && v !== null && '~standard' in v

const toValidationIssues = (issues: ReadonlyArray<StandardSchemaIssue>): ValidationIssue[] =>
  issues.map(({ message, path }) =>
    path
      ? { message, path: path.map((p) => String(typeof p === 'object' ? p.key : p)).join('.') }
      : { message }
  )

const bodyTargetOf = (c: Context): 'form' | 'json' =>
  isFormContentType(c.req.header('Content-Type')) ? 'form' : 'json'

type Validator = {
  target: Target
  schema?: AnyStandardSchema['~standard']['validate']
  fn?: (value: unknown, c: Context) => unknown
}

const toValidator = (target: Target, v: Validation<unknown, unknown>): Validator =>
  isStandardSchema(v) ? { target, schema: v['~standard'].validate } : { target, fn: v }

type RespondWith<E extends Env, P extends string, I extends Input, R, V> = {
  /**
   * Returns the same handler, but with `respond` converting what the handler returns to a Response.
   * A Response from the handler is passed too.
   */
  respondWith<Res extends Response>(
    respond: (
      c: Context<E, P, I>,
      value: V | Extract<Awaited<R>, AnyResponse>
    ) => Res | Promise<Res>
  ): Handler<E, P, I, Promise<Res>>
}

type ValidatedHandler<E extends Env, P extends string, T extends Targets, ResponseOut, R> = Handler<
  E,
  P,
  ValidatedInput<T>,
  Promise<
    [ResponseOut] extends [never]
      ? ConvertedResponse<Awaited<R>>
      : JSONResponseOf<OutputOf<ResponseOut>>
  >
> &
  RespondWith<
    E,
    P,
    ValidatedInput<T>,
    R,
    [ResponseOut] extends [never] ? Exclude<Awaited<R>, AnyResponse> : OutputOf<ResponseOut>
  >

export interface DefineHandler<E extends Env, P extends string> {
  /**
   * Defines a handler, with middleware before it. The returned value is converted to a Response.
   */
  <E2 extends Env = E, P2 extends string = P, M extends AnyMiddleware[] = [], R = unknown>(
    ...args: [
      ...middleware: M,
      handler: (c: Context<IntersectNonAnyTypes<[E2, ...MiddlewareEnvs<M>]>, P2>) => R,
    ]
  ): Handler<E2, P2, {}, Promise<ConvertedResponse<Awaited<R>>>> &
    RespondWith<E2, P2, {}, R, Exclude<Awaited<R>, AnyResponse>>
  /**
   * Defines a handler with request and response validation, with middleware before it.
   */
  <
    Param = never,
    Query = never,
    Header = never,
    Cookie = never,
    Form = never,
    Json = never,
    Body = never,
    // Not inferred without `response`, so the handler can return anything
    ResponseIn = unknown,
    ResponseOut = never,
    O extends ValidatedHandlerOptions<
      Param,
      Query,
      Header,
      Cookie,
      Form,
      Json,
      Body,
      ResponseIn,
      ResponseOut
    > = {},
    T extends Targets = {
      param: SchemaOr<O, 'param', Param>
      query: SchemaOr<O, 'query', Query>
      header: SchemaOr<O, 'header', Header>
      cookie: SchemaOr<O, 'cookie', Cookie>
      form: SchemaOr<O, 'form', Form>
      json: SchemaOr<O, 'json', Json>
      body: SchemaOr<O, 'body', Body>
    },
  >(
    options: ValidatedHandlerOptions<
      Param,
      Query,
      Header,
      Cookie,
      Form,
      Json,
      Body,
      ResponseIn,
      ResponseOut
    > &
      O &
      Record<Exclude<keyof O, Target | 'response'>, never>
  ): <
    E2 extends Env = E,
    P2 extends string = P,
    M extends AnyMiddleware[] = [],
    R extends ResponseIn | NonJSONResponse | Promise<ResponseIn | NonJSONResponse> = ResponseIn,
  >(
    ...args: [
      ...middleware: M,
      handler: (
        c: Context<IntersectNonAnyTypes<[E2, ...MiddlewareEnvs<M>]>, P2, ValidatedInput<T>>,
        input: HandlerInput<T>
      ) => R,
    ]
  ) => ValidatedHandler<E2, P2, T, SchemaOr<O, 'response', ResponseOut>, R>
}

const toResponse = (c: Context, result: unknown): Response | Promise<Response> => {
  if (result instanceof Response) {
    return result
  }
  if (result === null || result === undefined) {
    return c.body(null, 204)
  }
  // JSX and `html` tagged templates are HtmlEscaped objects
  return typeof result === 'string' || (result as HtmlEscaped).isEscaped
    ? c.html(result as string)
    : c.json(result as never)
}

/**
 * `defineHandler()` defines a handler. A value returned from the handler is converted to a
 * Response: an object is returned as JSON, a string or JSX as HTML, and `null` or `undefined`
 * as `204 No Content`. A `Response` is returned as is. The status is set with `c.status()`, and
 * it is not in the types. Return `c.json()` to have the status in the types.
 *
 * With options, each request target (`param`, `query`, `json`, `form`, `header`, `cookie`)
 * is validated before the handler runs. The validated values are passed to the handler as
 * the second argument, and are also available through `c.req.valid()`.
 * `body` is the request body as JSON or as a form, read by `Content-Type`. It accepts a form
 * from another site, so use the CSRF middleware with it.
 * A value returned from the handler is validated with `response` and returned as JSON.
 *
 * Each validation accepts a Standard Schema or a validation function.
 * When a Standard Schema fails, an `HTTPException` is thrown with status 400 for the request
 * and 500 for the response, so `onError` can handle it. Its `res` is a JSON response of
 * `{ error, issues }`, and its `cause` is `{ issues }` with the raw Standard Schema issues.
 *
 * `handler.respondWith(fn)` returns the same handler, but `fn` converts the value to a Response.
 *
 * Middleware passed before the handler runs first, around the validation. Its Env flows into
 * the handler, so `c.get()` is typed. Otherwise, use `createFactory<Env>().defineHandler`, or
 * pass the Env and the path as type arguments.
 *
 * @see {@link https://hono.dev/docs/helpers/factory#definehandler}
 *
 * @experimental
 * `defineHandler()` is an experimental feature.
 * The API might be changed.
 *
 * @example
 * ```ts
 * app.get('/ping', defineHandler(() => ({ pong: true })))
 * app.get('/me', defineHandler(auth, (c) => c.get('user')))
 *
 * app.post(
 *   '/users/:id',
 *   defineHandler({
 *     param: ParamSchema,
 *     json: BodySchema,
 *     response: UserSchema,
 *   })(async (c, { param, json }) => {
 *     c.status(201)
 *     return { id: param.id, ...json }
 *   })
 * )
 *
 * const loader = defineHandler(() => ({ at: new Date() }))
 * app.get('/data', loader)
 * app.get('/page', loader.respondWith((c, value) => c.html(<Page at={value.at} />)))
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const defineHandler: DefineHandler<any, any> = ((
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ...args: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any => {
  if (typeof args[0] === 'function') {
    return withRespond(
      args,
      async (c, respond) => respond(c, await args[args.length - 1](c)),
      toResponse
    )
  }
  const options = args[0]
  const validators = requestTargets
    .filter((target) => options[target])
    .map((target) => toValidator(target, options[target]))
  const response = options.response && toValidator('json', options.response)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (...args: any[]) => {
    const handler: (c: Context, input: unknown) => unknown = args[args.length - 1]
    const run = async (c: Context, respond: Respond): Promise<Response> => {
      const input: Record<string, unknown> = {}
      const failures: ValidationFailure[] = []
      const issues: { slot: string; issues: ReadonlyArray<StandardSchemaIssue> }[] = []

      for (const { target, schema, fn } of validators) {
        const read = target === 'body' ? bodyTargetOf(c) : target
        let value = getValidationTarget(c, read)
        if (value instanceof Promise) {
          value = await value
        }
        if (schema) {
          let result = schema(value)
          if (result instanceof Promise) {
            result = await result
          }
          if (result.issues) {
            failures.push({ slot: target, issues: toValidationIssues(result.issues) })
            issues.push({ slot: target, issues: result.issues })
            continue
          }
          value = result.value
        } else {
          value = fn!(value, c)
          if (value instanceof Promise) {
            value = await value
          }
          if (value instanceof Response) {
            return value
          }
        }
        c.req.addValidatedData(read, value as never)
        input[target] = value
      }

      if (failures.length) {
        throw new HTTPException(400, {
          res: c.json({ error: 'Validation failed', issues: failures }, 400),
          cause: { issues },
        })
      }

      let result: unknown = handler(c, input)
      if (result instanceof Promise) {
        result = await result
      }
      if (result instanceof Response) {
        return respond(c, result)
      }

      if (response) {
        if (response.schema) {
          let validated = response.schema(result)
          if (validated instanceof Promise) {
            validated = await validated
          }
          if (validated.issues) {
            throw new HTTPException(500, {
              res: c.json({ error: 'Response validation failed' }, 500),
              cause: { issues: [{ slot: 'response', issues: validated.issues }] },
            })
          }
          result = validated.value
        } else {
          result = response.fn!(result, c)
          if (result instanceof Promise) {
            result = await result
          }
        }
      }
      return respond(c, result)
    }

    return withRespond(
      args,
      run,
      response
        ? (c, value) => (value instanceof Response ? value : c.json(value as never))
        : toResponse,
      { validations: options }
    )
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as DefineHandler<any, any>

type Respond = (c: Context, value: unknown) => Response | Promise<Response>

const withRespond = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  args: any[],
  run: (c: Context, respond: Respond) => Response | Promise<Response>,
  defaultRespond: Respond,
  // Readable from `app.routes`, e.g. by an OpenAPI generator.
  // With middleware, the app registers the last part, so it has them too
  validations?: { validations: unknown }
) => {
  const build = (respond: Respond) =>
    Object.assign(
      composeHandlers(
        ...args.slice(0, -1),
        Object.assign(async (c: Context) => run(c, respond), validations)
      ),
      validations
    )
  return Object.assign(build(defaultRespond), { respondWith: build })
}
