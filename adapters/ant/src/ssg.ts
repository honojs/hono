import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises'
import { toSSG as baseToSSG } from 'hono/ssg'
import type { FileSystemModule, ToSSGAdaptorInterface } from 'hono/ssg'

/**
 * @experimental
 * `antFileSystemModule` is an experimental feature.
 * The API might be changed.
 */
export const antFileSystemModule: FileSystemModule = {
  writeFile: async (path, data) => {
    await writeFile(path, data)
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
  return baseToSSG(app, antFileSystemModule, options)
}
