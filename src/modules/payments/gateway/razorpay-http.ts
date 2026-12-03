import { GatewayError } from './razorpay.types';

export interface HttpOptions {
  baseUrl: string;
  keyId: string;
  keySecret: string;
  timeoutMs?: number;
  /** Test seam; defaults to global fetch. */
  fetchFn?: typeof fetch;
}

export interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Unknown outcomes are retried. Only safe for GETs and for POSTs carrying a provider idempotency key. */
  retryable?: boolean;
}

const MAX_ATTEMPTS = 3;

/**
 * Minimal JSON client. Guarantees: hard timeout, credentials only in the Authorization header,
 * and errors reduced to {definite, code} so nothing sensitive is ever thrown or logged.
 */
export class RazorpayHttp {
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly authHeader: string;

  constructor(private readonly opts: HttpOptions) {
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.authHeader =
      'Basic ' + Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64');
  }

  get<T>(path: string, query?: RequestOptions['query']): Promise<T> {
    return this.request<T>('GET', path, { query, retryable: true });
  }

  post<T>(path: string, body: unknown, opts: Omit<RequestOptions, 'body'> = {}): Promise<T> {
    return this.request<T>('POST', path, { ...opts, body });
  }

  private async request<T>(method: 'GET' | 'POST', path: string, o: RequestOptions): Promise<T> {
    let last: GatewayError | undefined;
    const attempts = o.retryable ? MAX_ATTEMPTS : 1;
    for (let i = 0; i < attempts; i++) {
      try {
        return await this.once<T>(method, path, o);
      } catch (e) {
        last = e as GatewayError;
        if (last.definite) throw last;
      }
    }
    throw last as GatewayError;
  }

  private async once<T>(method: string, path: string, o: RequestOptions): Promise<T> {
    const url = new URL(this.opts.baseUrl + path);
    for (const [k, v] of Object.entries(o.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method,
        signal: ctrl.signal,
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
          ...o.headers,
        },
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
      });
    } catch (err) {
      const aborted = (err as Error)?.name === 'AbortError';
      throw new GatewayError(
        aborted ? 'Payment provider timed out' : 'Payment provider unreachable',
        false,
        aborted ? 'GATEWAY_TIMEOUT' : 'GATEWAY_NETWORK',
      );
    } finally {
      clearTimeout(timer);
    }

    let json: any;
    try {
      json = await res.json();
    } catch {
      json = undefined;
    }
    if (res.ok) {
      if (json === undefined) {
        throw new GatewayError('Invalid provider response', false, 'GATEWAY_UNKNOWN', res.status);
      }
      return json as T;
    }
    // 4xx (except 408/429) = provider rejected it, nothing happened. 5xx/408/429 = unknown outcome.
    const definite = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
    const code = typeof json?.error?.code === 'string' ? json.error.code : 'GATEWAY_UNKNOWN';
    throw new GatewayError(`Payment provider error (${code})`, definite, code, res.status);
  }
}
