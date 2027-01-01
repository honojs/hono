import { replaceUrlParam } from '../../client/utils'
import type { Hono } from '../../hono'
import { HonoBase } from '../../hono-base'
import { TrieRouter } from '../../router/trie-router'
import type { Env, H, RouterRoute, Schema } from '../../types'
import { createPool } from '../../utils/concurrent'
import { findTargetHandler, isMiddleware } from '../../utils/handler'
import { getExtension } from '../../utils/mime'
import type { AddedSSGDataRequest, SSGParams } from './middleware'
import { SSG_CONTEXT, X_HONO_DISABLE_SSG_HEADER_KEY } from './middleware'
import { defaultPlugin } from './plugins'
import {
  dirname,
  ensureWithinOutDir,
  filterStaticGenerateRoutes,
  isDynamicRoute,
  joinPaths,
  removeParamRegExp,
} from './utils'

const DEFAULT_CONCURRENCY = 2 // default concurrency for ssg

// 'default_content_type' is designed according to Bun's performance optimization,
//  which omits Content-Type by default for text responses.
//  This is based on benchmarks showing performance gains without Content-Type.
//  In Hono, using `c.text()` without a Content-Type implicitly assumes 'text/plain; charset=UTF-8'.
//  This approach maintains performance consistency across different environments.
//  For details, see GitHub issues: oven-sh/bun#8530 and https://github.com/honojs/hono/issues/2284.
const DEFAULT_CONTENT_TYPE = 'text/plain'

export const DEFAULT_OUTPUT_DIR = './static'

/**
 * @experimental
 * `FileSystemModule` is an experimental feature.
 * The API might be changed.
 */
export interface FileSystemModule {
  writeFile(path: string, data: string | Uint8Array): Promise<void>
  mkdir(path: string, options: { recursive: boolean }): Promise<void | string>
  /**
   * Resolves symlinks. When it is given, files are not written through
   * a symlink that points outside the output directory.
   */
  realpath?(path: string): Promise<string>
  /**
   * Reads the status of a path without following a symlink. When it is given
   * with `realpath`, files are not written through a file symlink that points
   * outside the output directory.
   */
  lstat?(path: string): Promise<{ isSymbolicLink(): boolean }>
}

/**
 * @experimental
 * `ToSSGResult` is an experimental feature.
 * The API might be changed.
 */
export interface ToSSGResult {
  success: boolean
  files: string[]
  error?: Error
}

const generateFilePath = (
  routePath: string,
  outDir: string,
  mimeType: string,
  extensionMap?: Record<string, string>
): string => {
  const extension = determineExtension(mimeType, extensionMap)

  let filePath: string
  if (routePath.endsWith(`.${extension}`)) {
    filePath = joinPaths(outDir, routePath)
  } else if (routePath === '/') {
    filePath = joinPaths(outDir, `index.${extension}`)
  } else if (routePath.endsWith('/')) {
    filePath = joinPaths(outDir, routePath, `index.${extension}`)
  } else {
    filePath = joinPaths(outDir, `${routePath}.${extension}`)
  }

  ensureWithinOutDir(outDir, filePath)

  return filePath
}

const parseResponseContent = async (response: Response): Promise<string | ArrayBuffer> => {
  const contentType = response.headers.get('Content-Type')

  try {
    if (contentType?.includes('text') || contentType?.includes('json')) {
      return await response.text()
    } else {
      return await response.arrayBuffer()
    }
  } catch (error) {
    throw new Error(
      `Error processing response: ${error instanceof Error ? error.message : 'Unknown error'}`
    )
  }
}

export const defaultExtensionMap: Record<string, string> = {
  'text/html': 'html',
  'text/xml': 'xml',
  'application/xml': 'xml',
  'application/atom+xml': 'xml',
  'application/rss+xml': 'xml',
  'application/yaml': 'yaml',
}

const determineExtension = (
  mimeType: string,
  userExtensionMap?: Record<string, string>
): string => {
  const extensionMap = userExtensionMap || defaultExtensionMap
  if (mimeType in extensionMap) {
    return extensionMap[mimeType]
  }
  const lowerCasedMimeType = mimeType.toLowerCase()
  if (lowerCasedMimeType in extensionMap) {
    return extensionMap[lowerCasedMimeType]
  }
  return getExtension(mimeType) || 'html'
}

export type BeforeRequestHook = (req: Request) => Request | false | Promise<Request | false>
export type AfterResponseHook = (res: Response) => Response | false | Promise<Response | false>
export type AfterGenerateHook = (
  result: ToSSGResult,
  fsModule: FileSystemModule,
  options?: ToSSGOptions
) => void | Promise<void>

export const combineBeforeRequestHooks = (
  hooks: BeforeRequestHook | BeforeRequestHook[]
): BeforeRequestHook => {
  if (!Array.isArray(hooks)) {
    return hooks
  }
  return async (req: Request): Promise<Request | false> => {
    let currentReq = req
    for (const hook of hooks) {
      const result = await hook(currentReq)
      if (result === false) {
        return false
      }
      if (result instanceof Request) {
        currentReq = result
      }
    }
    return currentReq
  }
}

export const combineAfterResponseHooks = (
  hooks: AfterResponseHook | AfterResponseHook[]
): AfterResponseHook => {
  if (!Array.isArray(hooks)) {
    return hooks
  }
  return async (res: Response): Promise<Response | false> => {
    let currentRes = res
    for (const hook of hooks) {
      const result = await hook(currentRes)
      if (result === false) {
        return false
      }
      if (result instanceof Response) {
        currentRes = result
      }
    }
    return currentRes
  }
}

export const combineAfterGenerateHooks = (
  hooks: AfterGenerateHook | AfterGenerateHook[],
  fsModule: FileSystemModule,
  options?: ToSSGOptions
): AfterGenerateHook => {
  if (!Array.isArray(hooks)) {
    return hooks
  }
  return async (result: ToSSGResult): Promise<void> => {
    for (const hook of hooks) {
      await hook(result, fsModule, options)
    }
  }
}

export interface SSGPlugin {
  beforeRequestHook?: BeforeRequestHook | BeforeRequestHook[]
  afterResponseHook?: AfterResponseHook | AfterResponseHook[]
  afterGenerateHook?: AfterGenerateHook | AfterGenerateHook[]
}

export interface ToSSGOptions {
  dir?: string
  concurrency?: number
  extensionMap?: Record<string, string>
  plugins?: SSGPlugin[]
}

const collectRegExpRoutes = <E extends Env, S extends Schema, BasePath extends string>(
  app: Hono<E, S, BasePath>
): Set<string> => {
  const regExpRoutes = new Set<string>()
  for (const { method, path, handler } of app.routes) {
    if (path !== removeParamRegExp(path) && !isMiddleware(findTargetHandler(handler))) {
      regExpRoutes.add(`${method} ${path}`)
    }
  }
  return regExpRoutes
}

const createGetInfoApp = <E extends Env, S extends Schema, BasePath extends string>(
  app: Hono<E, S, BasePath>,
  regExpRoutes: Set<string>,
  targetPath?: string,
  path: string = ''
): HonoBase<E> => {
  const router = new TrieRouter<[H, RouterRoute]>()
  for (const route of app.routes) {
    if (route.path === targetPath) {
      router.add(route.method, path, [route.handler, route])
    } else if (!regExpRoutes.has(`${route.method} ${route.path}`)) {
      router.add(route.method, route.path, [route.handler, route])
    }
  }
  const getInfoApp = new HonoBase<E>({ router, getPath: app.getPath })
  getInfoApp.onError(app['errorHandler'])
  return getInfoApp
}

/**
 * @experimental
 * `fetchRoutesContent` is an experimental feature.
 * The API might be changed.
 */
export const fetchRoutesContent = function* <
  E extends Env = Env,
  S extends Schema = {},
  BasePath extends string = '/',
>(
  app: Hono<E, S, BasePath>,
  beforeRequestHook?: BeforeRequestHook,
  afterResponseHook?: AfterResponseHook,
  concurrency?: number
): Generator<
  Promise<
    | Generator<
        Promise<{ routePath: string; mimeType: string; content: string | ArrayBuffer } | undefined>
      >
    | undefined
  >
> {
  const baseURL = 'http://localhost'
  const pool = createPool({ concurrency })
  const regExpRoutes = collectRegExpRoutes(app)
  const plainGetInfoApp = regExpRoutes.size > 0 ? createGetInfoApp(app, regExpRoutes) : app

  for (const route of filterStaticGenerateRoutes(app)) {
    // GET Route Info
    const path = removeParamRegExp(route.path)
    const getInfoApp =
      path === route.path ? plainGetInfoApp : createGetInfoApp(app, regExpRoutes, route.path, path)
    const thisRouteBaseURL = new URL(path, baseURL).toString()

    let forGetInfoURLRequest = new Request(thisRouteBaseURL) as AddedSSGDataRequest

    // eslint-disable-next-line no-async-promise-executor
    yield new Promise(async (resolveGetInfo, rejectGetInfo) => {
      try {
        if (beforeRequestHook) {
          const maybeRequest = await beforeRequestHook(forGetInfoURLRequest)
          if (!maybeRequest) {
            resolveGetInfo(undefined)
            return
          }
          forGetInfoURLRequest = maybeRequest as unknown as AddedSSGDataRequest
        }

        await pool.run(() => getInfoApp.fetch(forGetInfoURLRequest, { [SSG_CONTEXT]: true }))

        if (!forGetInfoURLRequest.ssgParams) {
          if (isDynamicRoute(path)) {
            resolveGetInfo(undefined)
            return
          }
          forGetInfoURLRequest.ssgParams = [{}]
        }

        const requestInit = {
          method: forGetInfoURLRequest.method,
          headers: forGetInfoURLRequest.headers,
        }

        resolveGetInfo(
          (function* () {
            for (const param of forGetInfoURLRequest.ssgParams as SSGParams) {
              // eslint-disable-next-line no-async-promise-executor
              yield new Promise(async (resolveReq, rejectReq) => {
                try {
                  const replacedUrlParam = replaceUrlParam(path, param)
                  let response = await pool.run(() =>
                    app.request(replacedUrlParam, requestInit, {
                      [SSG_CONTEXT]: true,
                    })
                  )
                  if (response.headers.get(X_HONO_DISABLE_SSG_HEADER_KEY)) {
                    resolveReq(undefined)
                    return
                  }
                  if (afterResponseHook) {
                    const maybeResponse = await afterResponseHook(response)
                    if (!maybeResponse) {
                      resolveReq(undefined)
                      return
                    }
                    response = maybeResponse
                  }
                  const mimeType =
                    response.headers.get('Content-Type')?.split(';')[0] || DEFAULT_CONTENT_TYPE
                  const content = await parseResponseContent(response)
                  resolveReq({
                    routePath: replacedUrlParam,
                    mimeType,
                    content,
                  })
                } catch (error) {
                  rejectReq(error)
                }
              })
            }
          })()
        )
      } catch (error) {
        rejectGetInfo(error)
      }
    })
  }
}

/**
 * @experimental
 * `saveContentToFile` is an experimental feature.
 * The API might be changed.
 */
export const saveContentToFile = async (
  data: Promise<{ routePath: string; content: string | ArrayBuffer; mimeType: string } | undefined>,
  fsModule: FileSystemModule,
  outDir: string,
  extensionMap?: Record<string, string>,
  // Directories already created by the current run. It must not outlive the run:
  // the output may be removed between runs, and a stale entry would skip `mkdir`.
  createdDirs: Set<string> = new Set()
): Promise<string | undefined> => {
  const awaitedData = await data
  if (!awaitedData) {
    return
  }
  const { routePath, content, mimeType } = awaitedData
  const filePath = generateFilePath(routePath, outDir, mimeType, extensionMap)
  const dirPath = dirname(filePath)

  // `dirPath` is empty when outDir itself is the current directory
  if (dirPath !== '' && !createdDirs.has(dirPath)) {
    await fsModule.mkdir(dirPath, { recursive: true })
    createdDirs.add(dirPath)
  }
  if (fsModule.realpath) {
    const realFilePath = (await fsModule.lstat?.(filePath).catch(() => undefined))?.isSymbolicLink()
      ? await fsModule.realpath(filePath)
      : joinPaths(await fsModule.realpath(dirPath || '.'), filePath.slice(dirPath.length))
    ensureWithinOutDir(await fsModule.realpath(outDir), realFilePath)
  }
  if (typeof content === 'string') {
    await fsModule.writeFile(filePath, content)
  } else if (content instanceof ArrayBuffer) {
    await fsModule.writeFile(filePath, new Uint8Array(content))
  }
  return filePath
}

/**
 * @experimental
 * `ToSSGInterface` is an experimental feature.
 * The API might be changed.
 */
export interface ToSSGInterface {
  (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    app: Hono<any, any, any>,
    fsModule: FileSystemModule,
    options?: ToSSGOptions
  ): Promise<ToSSGResult>
}

/**
 * @experimental
 * `ToSSGAdaptorInterface` is an experimental feature.
 * The API might be changed.
 */
export interface ToSSGAdaptorInterface<
  E extends Env = Env,
  S extends Schema = {},
  BasePath extends string = '/',
> {
  (app: Hono<E, S, BasePath>, options?: ToSSGOptions): Promise<ToSSGResult>
}

/**
 * @experimental
 * `toSSG` is an experimental feature.
 * The API might be changed.
 */
export const toSSG: ToSSGInterface = async (app, fs, options) => {
  let result: ToSSGResult | undefined
  const getInfoPromises: Promise<unknown>[] = []
  const savePromises: Promise<string | undefined>[] = []
  const plugins = options?.plugins || [defaultPlugin()]
  const beforeRequestHooks: BeforeRequestHook[] = []
  const afterResponseHooks: AfterResponseHook[] = []
  const afterGenerateHooks: AfterGenerateHook[] = []
  for (const plugin of plugins) {
    if (plugin.beforeRequestHook) {
      beforeRequestHooks.push(
        ...(Array.isArray(plugin.beforeRequestHook)
          ? plugin.beforeRequestHook
          : [plugin.beforeRequestHook])
      )
    }
    if (plugin.afterResponseHook) {
      afterResponseHooks.push(
        ...(Array.isArray(plugin.afterResponseHook)
          ? plugin.afterResponseHook
          : [plugin.afterResponseHook])
      )
    }
    if (plugin.afterGenerateHook) {
      afterGenerateHooks.push(
        ...(Array.isArray(plugin.afterGenerateHook)
          ? plugin.afterGenerateHook
          : [plugin.afterGenerateHook])
      )
    }
  }
  try {
    const outputDir = options?.dir ?? DEFAULT_OUTPUT_DIR
    if (/^[\\/]+$/.test(outputDir)) {
      throw new Error('The root directory cannot be used as the output directory')
    }
    const concurrency = options?.concurrency ?? DEFAULT_CONCURRENCY

    const combinedBeforeRequestHook = combineBeforeRequestHooks(
      beforeRequestHooks.length > 0 ? beforeRequestHooks : [(req) => req]
    )
    const combinedAfterResponseHook = combineAfterResponseHooks(
      afterResponseHooks.length > 0 ? afterResponseHooks : [(req) => req]
    )
    const createdDirs: Set<string> = new Set()
    const getInfoGen = fetchRoutesContent(
      app,
      combinedBeforeRequestHook,
      combinedAfterResponseHook,
      concurrency
    )
    for (const getInfo of getInfoGen) {
      getInfoPromises.push(
        getInfo.then((getContentGen) => {
          if (!getContentGen) {
            return
          }
          for (const content of getContentGen) {
            savePromises.push(
              saveContentToFile(content, fs, outputDir, options?.extensionMap, createdDirs).catch(
                (e) => e
              )
            )
          }
        })
      )
    }
    await Promise.all(getInfoPromises)
    const files: string[] = []
    for (const savePromise of savePromises) {
      const fileOrError = await savePromise
      if (typeof fileOrError === 'string') {
        files.push(fileOrError)
      } else if (fileOrError) {
        throw fileOrError
      }
    }
    result = { success: true, files }
  } catch (error) {
    const errorObj = error instanceof Error ? error : new Error(String(error))
    result = { success: false, files: [], error: errorObj }
  }
  if (afterGenerateHooks.length > 0) {
    const combinedAfterGenerateHooks = combineAfterGenerateHooks(afterGenerateHooks, fs, options)
    await combinedAfterGenerateHooks(result, fs, options)
  }
  return result
}
