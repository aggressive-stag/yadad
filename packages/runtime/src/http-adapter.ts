import type { BatchOperations, BatchResult, DataAdapter, DataRecord, DocumentError, Page, PageNotice, Query } from "@yadad/core";
import {
  ForbiddenError,
  NetworkError,
  RecordConflictError,
  RecordNotFoundError,
  RecordValidationError,
  UnauthorizedError,
} from "@yadad/core";
import { assertQueryHasNoViewer, validCan } from "./adapter-guards.js";
import { resolveRelativeDates } from "./condition.js";

/** A same-origin fetch's credentials mode, mirroring the browser's RequestCredentials. */
export type FetchCredentials = "omit" | "same-origin" | "include";

/**
 * A structural stand-in for `fetch`, so a test can serve the protocol without a
 * DOM. The environment's global `fetch` satisfies this type as-is.
 */
export type FetchLike = (
  input: string,
  init?: {
    readonly method?: string;
    readonly body?: string;
    readonly headers?: Record<string, string>;
    readonly credentials?: FetchCredentials;
  },
) => Promise<{ readonly status: number; readonly json: () => Promise<unknown> }>;

/** Options for {@link createHttpAdapter}. The base URL is host configuration only. */
export interface HttpAdapterOptions {
  /** The protocol base, e.g. "/api/records". A trailing slash is ignored. */
  readonly baseUrl: string;
  /** The fetch to call; defaults to the environment's global fetch. */
  readonly fetch?: FetchLike;
  /** Same-origin by default, so session cookies work without CORS. */
  readonly credentials?: FetchCredentials;
  /** Extra request headers, merged over the JSON defaults. */
  readonly headers?: Record<string, string>;
  /**
   * Called whenever a response has status 401 (not signed in or session
   * expired), e.g. to send the viewer to a sign-in page. The call still
   * rejects with an `UnauthorizedError` as usual; an exception thrown by this
   * hook is ignored.
   */
  readonly onUnauthorized?: () => void;
}

/** One item of the protocol's error body. */
interface ErrorItem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
  readonly hint: string;
}

/** The protocol's non-2xx body: `{ errors: [...] }`, with `"current"` added on 409. */
interface ErrorBody {
  readonly errors?: readonly ErrorItem[];
  readonly current?: DataRecord | null;
}

/**
 * A DataAdapter that speaks the HTTP records protocol (docs/records-protocol.md)
 * to a same-origin backend. Reads build query strings; writes send JSON and are
 * never retried. Every non-2xx status maps to a typed error.
 */
// The runtime compiles without the DOM or node typings; every JS host has a console.
declare const console: { warn(...args: unknown[]): void };

const isPageNotice = (value: unknown): value is PageNotice => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    Object.keys(v).length === 2 && (v.tone === "info" || v.tone === "warning") && typeof v.text === "string" && v.text.length > 0
  );
};

export function createHttpAdapter(options: HttpAdapterOptions): DataAdapter {
  const base = options.baseUrl.replace(/\/+$/, "");
  const credentials = options.credentials ?? "same-origin";
  // Prefer an injected fetch (tests); otherwise the environment's global fetch.
  const fetchFn: FetchLike = options.fetch ?? (globalThis as unknown as { fetch: FetchLike }).fetch;

  const requestHeaders = (hasBody: boolean): Record<string, string> => ({
    Accept: "application/json",
    ...(hasBody ? { "Content-Type": "application/json" } : {}),
    ...options.headers,
  });

  async function send(method: string, url: string, body?: string): Promise<{ status: number; body: unknown }> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await fetchFn(url, {
        method,
        credentials,
        headers: requestHeaders(body !== undefined),
        ...(body !== undefined ? { body } : {}),
      });
    } catch (error) {
      throw noAnswer(error) ? new NetworkError(undefined, { cause: error }) : error;
    }
    if (res.status === 401) {
      try {
        options.onUnauthorized?.();
      } catch {
        // A failing hook must not hide the UnauthorizedError the caller gets.
      }
    }
    if (res.status === 204) return { status: res.status, body: undefined };
    let json: unknown;
    try {
      json = await res.json();
    } catch (error) {
      // A success whose body never arrived is not an answer. A refusal's status already is one.
      if (res.status >= 200 && res.status < 300) {
        if (errorName(error) === "AbortError") throw error;
        if (noAnswer(error)) throw new NetworkError(undefined, { cause: error });
      }
      json = undefined;
    }
    return { status: res.status, body: json };
  }

  function throwForStatus(status: number, body: unknown): never {
    const rawErrors: readonly ErrorItem[] | undefined = isObject(body) ? (body as ErrorBody).errors : undefined;
    const errors: readonly ErrorItem[] = Array.isArray(rawErrors) ? rawErrors : [];
    const message = errors[0]?.message ?? `The request failed with status ${status}.`;
    switch (status) {
      case 400:
      case 422: // what many frameworks send for the same thing
        throw new RecordValidationError(
          "The server rejected the request.",
          errors.map((e) => ({ path: e.path, code: e.code as DocumentError["code"], message: e.message, hint: e.hint })),
        );
      case 401:
        throw new UnauthorizedError(message);
      case 403:
        throw new ForbiddenError(message);
      case 404:
        throw new RecordNotFoundError(message);
      case 409: {
        const bodyObj = isObject(body) ? (body as ErrorBody) : undefined;
        // A 409 for a value that must be unique has no `current` and answers at /values/<field>
        // (docs/records-protocol.md, "Values that must be unique"). Show the server's message on
        // the field, as a 400 is shown. A version conflict carries `current` — the record, or null
        // if it was deleted — and stays a conflict, even when a taken name is also reported.
        const hasCurrent = bodyObj !== undefined && "current" in bodyObj;
        if (!hasCurrent && errors.some((e) => e.path.startsWith("/values/"))) {
          throw new RecordValidationError(
            message,
            errors.map((e) => ({ path: e.path, code: e.code as DocumentError["code"], message: e.message, hint: e.hint })),
          );
        }
        const current = bodyObj?.current;
        throw new RecordConflictError(message, isObject(current) ? readRecord(current as unknown as DataRecord) : null);
      }
      default:
        throw new Error(errors[0]?.message ?? `The server responded with status ${status}.`);
    }
  }

  /** A success whose body is not what the protocol promises: a sign-in page or a proxy's HTML, most often. */
  const unexpected = (expected: string): never => {
    throw new Error(`The server's answer was not ${expected}. You may need to sign in again, or the data address may be wrong.`);
  };
  const recordFrom = (body: unknown): DataRecord => (isObject(body) && typeof body.id === "string" ? readRecord(body as unknown as DataRecord) : unexpected("a record"));
  const warnedMissing = new Set<string>();

  const post = async <T>(url: string, payload: unknown): Promise<T> => {
    const { status, body } = await send("POST", url, JSON.stringify(payload));
    if (status < 200 || status >= 300) throwForStatus(status, body);
    return body as T;
  };
  const sendPatch = async <T>(url: string, payload: unknown): Promise<T> => {
    const { status, body } = await send("PATCH", url, JSON.stringify(payload));
    if (status < 200 || status >= 300) throwForStatus(status, body);
    return body as T;
  };
  const del = async (url: string): Promise<void> => {
    const { status, body } = await send("DELETE", url);
    if (status < 200 || status >= 300) throwForStatus(status, body);
  };

  return {
    async find(entity, query) {
      assertQueryHasNoViewer(query);
      const { status, body } = await send("GET", `${base}/${entity}${queryString(query)}`);
      // An unknown entity is a 404; the in-process adapters surface it as an empty page.
      if (status === 404) {
        // A mistyped base URL ends up here too and looks like an empty app, so say it once.
        if (!warnedMissing.has(entity)) {
          warnedMissing.add(entity);
          console.warn(`yadad: ${base}/${entity} answered 404, so "${entity}" is shown as empty. Check the adapter's baseUrl if it should have records.`);
        }
        return { items: [], total: 0 };
      }
      if (status < 200 || status >= 300) throwForStatus(status, body);
      const page = body as Page<DataRecord>;
      if (!Array.isArray(page?.items)) return unexpected("a list of records");
      const { notice, ...rest } = page;
      const valid = isPageNotice(notice);
      if (notice !== undefined && !valid) console.warn("yadad: dropped a malformed notice from a list response");
      return { ...rest, items: page.items.map(readRecord), ...(valid ? { notice } : {}) };
    },
    async findOne(entity, id) {
      const { status, body } = await send("GET", `${base}/${entity}/${encodeURIComponent(id)}`);
      // A missing record (or another user's record) is a 404, read as "not found".
      if (status === 404) return null;
      if (status < 200 || status >= 300) throwForStatus(status, body);
      return recordFrom(body);
    },
    async create(entity, values, meta) {
      return recordFrom(await post<unknown>(`${base}/${entity}`, { values, entityRevision: meta.entityRevision }));
    },
    async update(entity, id, patch, meta) {
      return recordFrom(
        await sendPatch<unknown>(`${base}/${entity}/${encodeURIComponent(id)}`, {
          values: patch,
          entityRevision: meta.entityRevision,
          baseVersion: meta.baseVersion,
        }),
      );
    },
    async delete(entity, id, meta) {
      const url = `${base}/${entity}/${encodeURIComponent(id)}${meta?.baseVersion !== undefined ? `?baseVersion=${encodeURIComponent(meta.baseVersion)}` : ""}`;
      await del(url);
    },
    async batch(entity, ops: BatchOperations, meta): Promise<BatchResult> {
      const payload: Record<string, unknown> = { entityRevision: meta.entityRevision };
      if (ops.create && ops.create.length > 0) payload.create = ops.create.map((values) => ({ values }));
      if (ops.delete && ops.delete.length > 0) payload.delete = ops.delete;
      const updates = ops.update !== undefined && ops.update.length > 0;
      if (updates) payload.update = ops.update;
      const { status, body } = await send("POST", `${base}/${entity}/_batch`, JSON.stringify(payload));
      // A server from before `update`, or with no `_batch`, answers as if the path were not there. That is
      // not "a record is gone", which a server that knows `update` reports at the item's path.
      if (updates && (status === 405 || status === 501 || (status === 404 && !namesAnItem(body)))) {
        throw new Error(`The server cannot update several records in one step (it answered ${status}).`);
      }
      if (status < 200 || status >= 300) throwForStatus(status, body);
      const result = body as BatchResult;
      if (!Array.isArray(result?.created)) return result;
      return { ...result, created: result.created.map(readRecord), ...(Array.isArray(result.updated) ? { updated: result.updated.map(readRecord) } : {}) };
    },
    // The HTTP adapter speaks the protocol, so act is always available: an
    // unknown entity, record or action is the server's 404, not a missing
    // host handler (that case is the in-process adapters).
    async act(entity, id, action, request): Promise<DataRecord | null> {
      const { status, body } = await send(
        "POST",
        `${base}/${entity}/${encodeURIComponent(id)}/actions/${encodeURIComponent(action)}`,
        JSON.stringify({ input: request.input ?? {}, entityRevision: request.meta.entityRevision, baseVersion: request.meta.baseVersion }),
      );
      if (status === 204) return null; // the action removed the record
      if (status < 200 || status >= 300) throwForStatus(status, body);
      return recordFrom(body);
    },
  };
}

/** Whether a batch's error body points at one of its items. */
const namesAnItem = (body: unknown): boolean => {
  const path = isObject(body) && Array.isArray(body.errors) ? (body.errors[0] as ErrorItem | undefined)?.path : undefined;
  return typeof path === "string" && /^\/(create|delete|update)\/\d/.test(path);
};

const errorName = (error: unknown): unknown => (isObject(error) ? error.name : undefined);

/**
 * What `fetch` rejects with when no answer came: a TypeError (offline, DNS, refused, CORS), or a
 * TimeoutError or NetworkError. A cancelled request (AbortError) and anything a host's own fetch wrapper
 * throws are left as they are.
 */
function noAnswer(error: unknown): boolean {
  const name = errorName(error);
  return name === "TypeError" || name === "TimeoutError" || name === "NetworkError";
}

/** A record from the server with its `can` checked: a valid one is kept as is, a malformed one is dropped. */
function readRecord(record: DataRecord): DataRecord {
  if (!isObject(record) || !("can" in record)) return record;
  const { can, ...rest } = record;
  const valid = validCan(can);
  return valid === undefined ? rest : { ...rest, can: valid };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Encodes a Query as the protocol's filter/sort/offset/limit query string. */
function queryString(query: Query): string {
  const parts: string[] = [];
  // The protocol only carries fixed values; callers resolve relative dates first, this keeps a stray one off the wire.
  if (query.filter !== undefined) parts.push(`filter=${encodeURIComponent(JSON.stringify(resolveRelativeDates(query.filter)))}`);
  if (query.sort !== undefined) parts.push(`sort=${encodeURIComponent(JSON.stringify(query.sort))}`);
  if (query.page !== undefined) {
    parts.push("cursor" in query.page ? `cursor=${encodeURIComponent(query.page.cursor)}` : `offset=${encodeURIComponent(String(query.page.offset))}`);
    parts.push(`limit=${encodeURIComponent(String(query.page.limit))}`);
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}
