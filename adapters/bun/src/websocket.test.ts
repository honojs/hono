import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test'
import { Context } from 'hono'
import type { BunWebSocketData, BunServerWebSocket } from './websocket'
import { createWSContext, websocket, upgradeWebSocket, createBunWebSocket } from './websocket'

describe('createWSContext()', () => {
  it('Should send() and close() works', () => {
    const send = mock()
    const close = mock()
    const ws = createWSContext({
      send(data) {
        send(data)
      },
      close(code, reason) {
        close(code, reason)
      },
      data: {},
    } as BunServerWebSocket<BunWebSocketData>)
    ws.send('message')
    expect(send).toBeCalled()
    ws.close()
    expect(close).toBeCalled()
  })
})
describe('upgradeWebSocket()', () => {
  beforeAll(() => {
    // @ts-expect-error patch global
    globalThis.CloseEvent = Event
  })
  afterAll(() => {
    // @ts-expect-error patch global
    delete globalThis.CloseEvent
  })
  it('Should throw error when server is null', async () => {
    const run = async () =>
      await upgradeWebSocket(() => ({}))(
        new Context(new Request('http://localhost'), {
          env: {
            server: null,
          },
        }),
        () => Promise.resolve()
      )

    await expect(run()).rejects.toThrowError(/env has/)
  })
  it('Should response null when upgraded', async () => {
    const upgraded = await upgradeWebSocket(() => ({}))(
      new Context(new Request('http://localhost'), {
        env: {
          upgrade: () => true,
        },
      }),
      () => Promise.resolve()
    )
    expect(upgraded).toBeTruthy()
    expect((upgraded as Response).status).toBe(101)
  })
  it('Should response undefined when upgrade failed', async () => {
    const upgraded = await upgradeWebSocket(() => ({}))(
      new Context(new Request('http://localhost'), {
        env: {
          upgrade: () => undefined,
        },
      }),
      () => Promise.resolve()
    )
    expect(upgraded).toBeFalsy()
  })
  it('Should expose the requested subprotocol on WSContext.protocol', async () => {
    let data: BunWebSocketData | undefined
    await upgradeWebSocket(() => ({}))(
      new Context(
        new Request('http://localhost/ws', {
          headers: { 'sec-websocket-protocol': 'chat, superchat' },
        }),
        {
          env: {
            upgrade(_req: Request, options: { data: BunWebSocketData }) {
              data = options.data
              return true
            },
          },
        }
      ),
      () => Promise.resolve()
    )

    const ws = createWSContext({ data, readyState: 1 } as BunServerWebSocket<BunWebSocketData>)
    expect(ws.protocol).toBe('chat')
  })
  it('Should set protocol to an empty string when no subprotocol is requested', async () => {
    let data: BunWebSocketData | undefined
    await upgradeWebSocket(() => ({}))(
      new Context(new Request('http://localhost/ws'), {
        env: {
          upgrade(_req: Request, options: { data: BunWebSocketData }) {
            data = options.data
            return true
          },
        },
      }),
      () => Promise.resolve()
    )

    const ws = createWSContext({ data, readyState: 1 } as BunServerWebSocket<BunWebSocketData>)
    expect(ws.protocol).toBe('')
  })
  it('Should events are called', async () => {
    const open = mock()
    const message = mock()
    const close = mock()

    const ws = {
      data: {
        events: {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          onOpen(evt, ws) {
            open()
          },
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          onMessage(evt, ws) {
            message()
            if (evt.data instanceof ArrayBuffer) {
              receivedArrayBuffer = evt.data
            }
          },
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          onClose(evt, ws) {
            close()
          },
        },
      },
    } as BunServerWebSocket<BunWebSocketData>

    let receivedArrayBuffer: ArrayBuffer | undefined = undefined
    await upgradeWebSocket(() => ({}))(
      new Context(new Request('http://localhost'), {
        env: {
          upgrade() {
            return true
          },
        },
      }),
      () => Promise.resolve()
    )

    websocket.open(ws)
    expect(open).toBeCalled()

    websocket.message(ws, 'message')
    expect(message).toBeCalled()

    websocket.message(ws, new Uint8Array(16))
    expect(receivedArrayBuffer).toBeInstanceOf(ArrayBuffer)
    expect(receivedArrayBuffer!.byteLength).toBe(16)
    websocket.close(ws)
    expect(close).toBeCalled()
  })

  describe('onError', () => {
    const createSocket = (events: BunWebSocketData['events']) =>
      ({
        data: { events, url: new URL('http://localhost'), protocol: '' },
        readyState: 1,
      }) as BunServerWebSocket<BunWebSocketData>

    it('Should pass an error thrown by a handler to onError', () => {
      const onError = mock()
      const error = new Error('boom')
      const ws = createSocket({
        onOpen: () => {
          throw error
        },
        onMessage: () => {
          throw error
        },
        onClose: () => {
          throw error
        },
        onError,
      })

      websocket.open(ws)
      websocket.message(ws, 'message')
      websocket.close(ws)

      expect(onError).toHaveBeenCalledTimes(3)
      const [evt, context] = onError.mock.calls[0]
      expect(evt.type).toBe('error')
      expect(evt.error).toBe(error)
      expect(context.raw).toBe(ws)
    })

    it('Should pass a rejection of an async handler to onError', async () => {
      const onError = mock()
      const error = new Error('boom')
      const ws = createSocket({
        onMessage: async () => {
          throw error
        },
        onError,
      })

      websocket.message(ws, 'message')
      await Promise.resolve()

      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][0].error).toBe(error)
    })

    it('Should rethrow an error when onError is not set', () => {
      const error = new Error('boom')
      const ws = createSocket({
        onMessage: () => {
          throw error
        },
      })

      expect(() => websocket.message(ws, 'message')).toThrow(error)
    })
  })
})

describe('createBunWebSocket()', () => {
  it('Should return upgradeWebSocket and websocket', () => {
    const result = createBunWebSocket()
    expect(result.upgradeWebSocket).toBe(upgradeWebSocket)
    expect(result.websocket).toBe(websocket)
  })
})
