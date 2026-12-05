// The platform globals this client uses, and only those (#1619). It runs in the browser, in Node
// (the web app's server) and in React Native, so `tsconfig.json` leaves out the DOM and Node
// type libraries: either would let code use an API that React Native's Hermes engine lacks, such
// as the DOM's exception class, without a type error. Every member here exists on all three platforms,
// except `AbortSignal.timeout`, which is optional so a call has to check for it first.
//
// This file is only part of this package's own build. Consumers type these names from their own
// libraries (the web app's DOM lib, React Native's globals), so declarations emitted into `dist`
// that name `Blob`, `FormData`, `AbortSignal` or `Response` resolve to the consumer's types.

interface Blob {
  readonly size: number;
  readonly type: string;
}

interface FormData {
  append(name: string, value: string | Blob): void;
  set(name: string, value: string | Blob): void;
}
declare const FormData: { prototype: FormData; new (): FormData };

interface AbortSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}
declare const AbortSignal: {
  prototype: AbortSignal;
  /** Missing on some platforms (#1619): check before calling. */
  timeout?: (milliseconds: number) => AbortSignal;
};

interface AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}
declare const AbortController: { prototype: AbortController; new (): AbortController };

interface URLSearchParams {
  set(name: string, value: string): void;
  toString(): string;
}
declare const URLSearchParams: {
  prototype: URLSearchParams;
  new (init?: Record<string, string>): URLSearchParams;
};

interface RequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | FormData;
  cache?: 'no-store';
  signal?: AbortSignal;
}

interface Response {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  json(): Promise<unknown>;
  blob(): Promise<Blob>;
  clone(): Response;
}

declare function fetch(input: string, init?: RequestInit): Promise<Response>;

declare function setTimeout(handler: () => void, timeout: number): unknown;
declare function clearTimeout(id: unknown): void;
