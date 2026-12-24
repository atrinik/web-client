import { ProtocolError } from './protocol/packet.ts';

/** Classic typed-stream roles. */
export const StreamKind = { GAME: 1, ASSET: 2, FACE_BATCH: 3 } as const;
export type StreamKind = (typeof StreamKind)[keyof typeof StreamKind];

export interface StreamHandlers {
  data(chunk: Uint8Array): void;
  /** The server finished (no code) or reset (code) the stream. */
  end?(code?: number): void;
}

export interface TransportStream {
  send(data: Uint8Array): void;
  finish(): void;
  reset(code: number): void;
}

/** A connection carrying independent byte streams to one server. */
export interface Transport {
  open(kind: StreamKind, handlers: StreamHandlers): TransportStream;
  close(): void;
  /** Resolves with a readable reason once the connection is gone. */
  readonly closed: Promise<string>;
}

export const SUBPROTOCOL = 'atrinik-web.v1';
const Op = { HELLO: 0, OPEN: 1, DATA: 2, FIN: 3, RESET: 4 } as const;
const MUX_VERSION = 1;
/** Longer than the gateway itself waits for the server. */
const HELLO_MS = 15_000;

function message(op: number, stream: number, payload: Uint8Array = new Uint8Array()) {
  const out = new Uint8Array(3 + payload.length);
  out.set([op, stream >>> 8, stream & 0xff]);
  out.set(payload, 3);
  return out;
}

/** The part of WebSocket used here, so tests can supply their own. */
export interface SocketLike {
  binaryType: string;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: Uint8Array<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
}

/** The WebSocket address of a gateway, seen from this page. */
export function gatewayUrl(gateway: string, page: string): string {
  const url = new URL(gateway, page);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  if (url.protocol !== 'wss:' && url.protocol !== 'ws:') throw new Error('invalid gateway address');
  return url.href;
}

/** Connects through a gateway; docs/GATEWAY.md is the contract. */
export function connectGateway(
  url: string,
  create: (url: string, protocol: string) => SocketLike = (u, p) => new WebSocket(u, p),
): Promise<Transport> {
  const socket = create(url, SUBPROTOCOL);
  socket.binaryType = 'arraybuffer';
  const streams = new Map<number, StreamHandlers>();
  let next = 1;
  let ready = false;
  let failure = '';

  return new Promise((resolve, reject) => {
    let settleClosed: (reason: string) => void;
    const closed = new Promise<string>((done) => (settleClosed = done));
    const deadline = setTimeout(() => fail('the gateway did not answer'), HELLO_MS);
    const fail = (reason: string) => {
      failure ||= reason;
      socket.close(4000, 'protocol error');
      // A socket that does not even close would keep everyone waiting.
      if (!ready) reject(new Error(reason));
    };
    const transport: Transport = {
      closed,
      close: () => socket.close(1000, ''),
      open(kind, handlers) {
        while (streams.has(next)) next = (next % 0xffff) + 1;
        const id = next;
        next = (next % 0xffff) + 1;
        streams.set(id, handlers);
        socket.send(message(Op.OPEN, id, Uint8Array.of(kind)));
        let open = true;
        return {
          send(data) {
            if (open && streams.has(id)) socket.send(message(Op.DATA, id, data));
          },
          finish() {
            if (open && streams.has(id)) socket.send(message(Op.FIN, id));
            open = false;
          },
          reset(code) {
            if (!streams.has(id)) return;
            const payload = new Uint8Array(4);
            new DataView(payload.buffer).setUint32(0, code);
            socket.send(message(Op.RESET, id, payload));
            open = false;
          },
        };
      },
    };

    socket.onclose = (event) => {
      clearTimeout(deadline);
      const reason = failure || event.reason || (ready ? 'connection lost' : 'could not reach the gateway');
      streams.clear();
      settleClosed(reason);
      if (!ready) reject(new Error(reason));
    };
    socket.onmessage = (event) => {
      if (failure) return;
      const data = event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : new Uint8Array();
      if (data.length < 3) return fail('invalid gateway message');
      const op = data[0]!;
      const id = (data[1]! << 8) | data[2]!;
      const payload = data.subarray(3);
      if (!ready) {
        if (op !== Op.HELLO || payload[0] !== MUX_VERSION) return fail('unsupported gateway version');
        ready = true;
        clearTimeout(deadline);
        resolve(transport);
        return;
      }
      const handlers = streams.get(id);
      if (handlers === undefined) return fail('gateway used an unknown stream');
      try {
        if (op === Op.DATA) handlers.data(payload);
        else if (op === Op.FIN && payload.length === 0) {
          streams.delete(id);
          handlers.end?.();
        } else if (op === Op.RESET && payload.length === 4) {
          streams.delete(id);
          handlers.end?.(new DataView(payload.buffer, payload.byteOffset).getUint32(0));
        } else fail('invalid gateway message');
      } catch (error) {
        fail(error instanceof ProtocolError ? error.message : 'internal error');
      }
    };
  });
}
