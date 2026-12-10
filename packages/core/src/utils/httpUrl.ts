/**
 * The parts of an `http:` or `https:` link that core reads, parsed by core itself rather than by
 * the platform's `URL` (#1649). React Native installs a partial `URL` as the global: its setters
 * are missing, its constructor doesn't validate, and its getters are regex reads that differ from
 * the WHATWG URL standard (https://url.spec.whatwg.org/) on Node and in the browser. Parsing here
 * gives the same answer on every platform core runs on.
 *
 * On the links it accepts, the result agrees with WHATWG `URL` (httpUrl.test.ts checks this
 * against Node's): the scheme and host are lower-cased, a user name and password are dropped, and
 * a default port is removed. It refuses, rather than repairs, the input where WHATWG parsing gets
 * subtle: whitespace and control characters (which WHATWG strips), a backslash (which WHATWG reads
 * as `/`), the ASCII characters WHATWG percent-encodes in a path (`"`, `<`, `>`, `` ` ``, `{`, `}`)
 * or forbids in a host (`^`, `|`), wherever they appear, a `%` in the host (which WHATWG decodes),
 * a bracketed IPv6 host, and a port out of range. It doesn't resolve `.` and `..` path
 * segments, convert a non-ASCII host to punycode, or read IPv4 shorthand such as `0x7f.1`.
 */
export interface HttpUrl {
  protocol: 'http:' | 'https:';
  /** Lower case. Not percent-decoded or converted to punycode. */
  hostname: string;
  /** Empty when absent or the scheme's default (80 for http, 443 for https). */
  port: string;
  /** Starts with `/`; `/` when the link has no path. */
  pathname: string;
  /** Empty, or the query with its leading `?`. */
  search: string;
}

const REFUSED = /[\s\u0000-\u001f\u007f\\"<>^`{|}]/;
const HTTP_URL = /^(https?):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(?:#.*)?$/i;
const HOST_PORT = /^([^:@[\]%]+)(?::(\d*))?$/;
const DEFAULT_PORT = { 'http:': '80', 'https:': '443' } as const;

/** UTF-8 percent-encodes what WHATWG encodes in a path or query that `REFUSED` lets through. */
function encode(text: string, inQuery: boolean): string {
  const nonAscii = text.replace(/[^\u0000-\u007f]+/g, (run) => encodeURIComponent(run));
  return inQuery ? nonAscii.replace(/'/g, '%27') : nonAscii;
}

export function parseHttpUrl(raw: string): HttpUrl | undefined {
  if (REFUSED.test(raw)) return undefined;
  const parts = HTTP_URL.exec(raw);
  if (!parts) return undefined;
  const [, scheme = '', authority = '', path = '', query = ''] = parts;
  const hostPort = HOST_PORT.exec(authority.slice(authority.lastIndexOf('@') + 1));
  if (!hostPort) return undefined;
  const protocol = scheme.toLowerCase() === 'https' ? 'https:' : 'http:';
  const portNumber = hostPort[2] ? Number(hostPort[2]) : undefined;
  if (portNumber !== undefined && portNumber > 65535) return undefined;
  const port = portNumber === undefined || String(portNumber) === DEFAULT_PORT[protocol] ? '' : String(portNumber);
  try {
    return {
      protocol,
      hostname: (hostPort[1] ?? '').toLowerCase(),
      port,
      pathname: encode(path, false) || '/',
      search: query === '?' ? '' : encode(query, true),
    };
  } catch {
    // encodeURIComponent throws URIError on a lone surrogate.
    return undefined;
  }
}
