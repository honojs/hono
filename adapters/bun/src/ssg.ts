/* eslint-disable @typescript-eslint/ban-ts-comment */
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { toSSG as baseToSSG } from 'hono/ssg'
import type { FileSystemModule, ToSSGAdaptorInterface } from 'hono/ssg'

// @ts-ignore
const { write } = Bun

/**
 * @experimental
 * `bunFileSystemModule` is an experimental feature.
 * The API might be changed.
 */
export const bunFileSystemModule: FileSystemModule = {
  writeFile: async (path, data) => {
    await write(path, data)
  },
  mkdir: async (path, options) => {
    await mkdir(path, { recursive: options?.recursive ?? false })
  },
  realpath: (path) => realpath(path),
  lstat: (path) => lstat(path),
}

/**
 * @experimental
 * `toSSG` is an experimental feature.
 * The API might be changed.
 */
export const toSSG: ToSSGAdaptorInterface = async (app, options) => {
  return baseToSSG(app, bunFileSystemModule, options)
}
