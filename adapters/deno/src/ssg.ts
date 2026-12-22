import { toSSG as baseToSSG } from 'hono/ssg'
import type { FileSystemModule, ToSSGAdaptorInterface } from 'hono/ssg'

/**
 * @experimental
 * `denoFileSystemModule` is an experimental feature.
 * The API might be changed.
 */
export const denoFileSystemModule: FileSystemModule & {
  realpath?(path: string): Promise<string>
  lstat?(path: string): Promise<{ isSymbolicLink(): boolean }>
} = {
  writeFile: async (path, data) => {
    const uint8Data =
      typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
    await Deno.writeFile(path, uint8Data)
  },
  mkdir: async (path, options) => {
    return Deno.mkdir(path, { recursive: options?.recursive ?? false })
  },
  realpath: (path) => Deno.realPath(path),
  lstat: async (path) => {
    const { isSymlink } = await Deno.lstat(path)
    return { isSymbolicLink: () => isSymlink }
  },
}

/**
 * @experimental
 * `toSSG` is an experimental feature.
 * The API might be changed.
 */
export const toSSG: ToSSGAdaptorInterface = async (app, options) => {
  return baseToSSG(app, denoFileSystemModule, options)
}
