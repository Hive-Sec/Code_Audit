// Ambiente de navegador mínimo para testar o cliente HTTP sem DOM:
// `fetch` simulado que grava as chamadas, `document.cookie` e `window.location`.

export interface RecordedCall {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
}

export interface FakeBrowser {
  calls: RecordedCall[];
  assigned: string[];
  respond: (handler: (call: RecordedCall) => Response) => void;
  restore: () => void;
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function installFakeBrowser(
  options: { cookie?: string; path?: string } = {},
): FakeBrowser {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = {
    fetch: g.fetch,
    document: g.document,
    window: g.window,
  };
  const calls: RecordedCall[] = [];
  const assigned: string[] = [];
  let handler: (call: RecordedCall) => Response = () =>
    new Response(null, { status: 204 });

  const url = new URL(options.path ?? "/", "http://console.test");
  g.document = { cookie: options.cookie ?? "" };
  g.window = {
    location: {
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      assign: (to: string) => assigned.push(to),
    },
  };
  g.fetch = async (input: string, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call = { url: String(input), init, headers };
    calls.push(call);
    return handler(call);
  };

  return {
    calls,
    assigned,
    respond: (h) => {
      handler = h;
    },
    restore: () => {
      g.fetch = saved.fetch;
      g.document = saved.document;
      g.window = saved.window;
    },
  };
}
