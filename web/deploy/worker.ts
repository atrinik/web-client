import { DurableObject } from 'cloudflare:workers';

interface Env {
  readonly GATEWAY: DurableObjectNamespace<Gateway>;
  readonly ASSETS: Fetcher;
  /** The one page origin that may connect. */
  readonly ORIGIN: string;
  /** The Classic server, host:port, and the SHA-256 of its certificate. */
  readonly SERVER: string;
  readonly SERVER_ID: string;
  /** Set in the preview of a branch: its own page may connect, to the gateway of the live site. */
  readonly PREVIEW?: string;
}

const PORT = 8730;
const READY_MS = 12_000; // less than the page waits
const WATCH_MS = 20_000;
/** Unanswered questions in a row, five minutes of them, before the watch gives up. */
const MISSES = 15;
/** How long the container outlives its last visitor. */
const IDLE_MS = 5 * 60_000;

/** Runs the gateway's container and passes connections to it. There is one, so that the gateway's limits hold for everybody. */
export class Gateway extends DurableObject<Env> {
  /** Settles when the container answers; everybody who comes meanwhile shares it. */
  #ready: Promise<void> | undefined;
  #up = false;
  #failures = 0;
  /** Connections so far, and whether somebody watches over them. */
  #visits = 0;
  #watching = false;

  override async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container!;
    if (this.#up && !container.running) this.#ready = undefined;
    const ready = (this.#ready ??= this.#start());
    try {
      await ready;
      // Inside, the container speaks plain HTTP; an https address would fail.
      const answer = await container.getTcpPort(PORT).fetch(new Request('http://gateway/v1/connect', request));
      this.#visits += 1;
      if (!this.#watching) this.ctx.waitUntil(this.#watch());
      return answer;
    } catch (error) {
      // The next visitor tries again, unless another one already does.
      if (this.#ready === ready) this.#ready = undefined;
      console.error('gateway unavailable', error instanceof Error ? error.message : 'unknown error');
      return new Response('the gateway is not available', { status: 503 });
    }
  }

  /**
   * Stays awake while anybody is connected. Cloudflare does not count an open
   * connection as activity and would stop the container under the players.
   */
  async #watch(): Promise<void> {
    this.#watching = true;
    for (let misses = 0; misses < MISSES; ) {
      const visits = this.#visits;
      await scheduler.wait(WATCH_MS);
      if (!this.ctx.container!.running) break;
      try {
        const answer = await this.#health();
        misses = 0;
        if (answer.headers.get('Atrinik-Sessions') === '0' && visits === this.#visits) break;
      } catch {
        misses += 1;
      }
    }
    this.#watching = false;
  }

  async #health(): Promise<Response> {
    const answer = await this.ctx.container!.getTcpPort(PORT).fetch('http://gateway/healthz', { signal: AbortSignal.timeout(1000) });
    await answer.body?.cancel();
    if (!answer.ok) throw new Error(`the gateway answered ${answer.status}`);
    return answer;
  }

  async #start(): Promise<void> {
    const container = this.ctx.container!;
    this.#up = false;
    const image = container.images!['gateway']!;
    const settings = JSON.stringify([image, this.env.ORIGIN, this.env.SERVER, this.env.SERVER_ID]);
    // A deployment ends the sessions but leaves the container, which may be an
    // older one. One that is slow gets a second chance, one that is stuck does not.
    if (container.running && (this.#failures > 1 || (await this.ctx.storage.get('settings')) !== settings)) await container.destroy();
    if (!container.running) {
      this.#failures = 0;
      await this.ctx.storage.put('settings', settings);
      container.start({
        image,
        instance: 'basic',
        enableInternet: true,
        entrypoint: [
          '/gateway', '-listen', `0.0.0.0:${PORT}`, '-origins', this.env.ORIGIN,
          '-server', this.env.SERVER, '-server-id', this.env.SERVER_ID,
          // Every request comes through Cloudflare, which writes this header itself.
          '-client-ip-header', 'CF-Connecting-IP',
        ],
      });
    }
    await container.setInactivityTimeout(IDLE_MS);
    for (const deadline = Date.now() + READY_MS; ; await scheduler.wait(100)) {
      try {
        await this.#health();
        break;
      } catch {
        // Not listening yet.
      }
      if (!container.running) throw new Error('the container stopped at once');
      if (Date.now() > deadline) {
        this.#failures += 1;
        throw new Error('the container did not get ready');
      }
    }
    this.#failures = 0;
    this.#up = true;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/') {
      if (url.protocol !== 'http:') return env.ASSETS.fetch(request);
      // Over plain HTTP the page would load, but the gateway refuse it.
      url.protocol = 'https:';
      url.port = '';
      return Response.redirect(url.href, 301);
    }
    if (url.pathname !== '/v1/connect') return new Response('not found', { status: 404 });
    const own = env.PREVIEW ? `https://${url.host}` : env.ORIGIN;
    // The gateway checks this too; here it keeps strangers from starting a container.
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('a WebSocket is needed', { status: 426 });
    if (request.headers.get('Origin') !== own) return new Response('origin not allowed', { status: 403 });
    const passed = new Request(request);
    passed.headers.set('Origin', env.ORIGIN); // the only one that the gateway knows
    // East of North America, near the server's public address.
    return env.GATEWAY.getByName('official', { locationHint: 'enam' }).fetch(passed);
  },
} satisfies ExportedHandler<Env>;
