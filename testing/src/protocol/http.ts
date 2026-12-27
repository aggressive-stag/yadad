// The suite's HTTP layer: one place that sends requests, so the credential is added in one place and
// scrubbed from every message in one place. Nothing here imports React or a DOM.

export interface ConformanceCredential {
  /** The request header that carries the credential, for example `Authorization` or `Cookie`. */
  readonly header: string;
  /** The header's value, for example `Bearer abc` or `session=abc`. It is sent to the base URL only and never printed. */
  readonly value: string;
}

export interface Reply {
  readonly status: number;
  /** The parsed JSON body, or undefined for an empty or non-JSON body. */
  readonly json: unknown;
  readonly text: string;
}

/** Every piece of the credential worth hiding: the whole value, and each `name=value` part of a cookie. */
function secrets(credential: ConformanceCredential | undefined): string[] {
  if (credential === undefined) return [];
  const pieces = credential.value.split(/[;=\s]+/).filter((p) => p.length >= 6);
  return [credential.value, ...pieces].filter((s) => s.length > 0).sort((a, b) => b.length - a.length);
}

export class Http {
  readonly #base: string;
  readonly #credential: ConformanceCredential | undefined;
  readonly #secrets: string[];
  readonly #timeoutMs: number;

  constructor(baseUrl: string, credential: ConformanceCredential | undefined, timeoutMs: number) {
    this.#base = baseUrl.replace(/\/+$/, "");
    this.#credential = credential;
    this.#secrets = secrets(credential);
    this.#timeoutMs = timeoutMs;
  }

  get hasCredential(): boolean {
    return this.#credential !== undefined;
  }

  /** Replaces the credential, wherever it appears in a message, with a marker. */
  scrub(message: string): string {
    let out = message;
    for (const s of this.#secrets) out = out.split(s).join("[credential]");
    return out;
  }

  /**
   * Sends one request. `path` starts with `/`. A redirect is never followed, so the credential cannot leave the
   * base URL's host. A request that cannot be sent throws an error whose message has the credential removed.
   */
  async send(method: string, path: string, options: { body?: unknown; rawBody?: string; query?: Record<string, string>; anonymous?: boolean } = {}): Promise<Reply> {
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = {};
    const raw = options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
    if (raw !== undefined) headers["content-type"] = "application/json";
    if (this.#credential !== undefined && options.anonymous !== true) headers[this.#credential.header] = this.#credential.value;
    try {
      const res = await fetch(url, { method, headers, ...(raw === undefined ? {} : { body: raw }), redirect: "manual", signal: AbortSignal.timeout(this.#timeoutMs) });
      const text = await res.text();
      let json: unknown;
      try {
        json = text === "" ? undefined : JSON.parse(text);
      } catch {
        json = undefined;
      }
      return { status: res.status, json, text };
    } catch (e) {
      const why = e instanceof Error ? `${e.message}${e.cause === undefined ? "" : ` (${String(e.cause)})`}` : String(e);
      // eslint-disable-next-line preserve-caught-error -- the original error is not attached: it may hold the request, and so the credential
      throw new Error(this.scrub(`${method} ${path}: ${why}`));
    }
  }
}
