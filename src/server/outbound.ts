/**
 * Where this server connects when a caller names the host (an AI service, a browser endpoint), and the `fetch` that holds
 * to it on every redirect.
 *
 * A server reaches what its callers cannot: itself, its private network, the metadata service of its cloud and, inside a
 * Vercel function, the runtime API of the platform, which asks for no credentials.
 *
 * | Where the code runs             | Public addresses     | Local and private | Cloud metadata |
 * |---------------------------------|----------------------|-------------------|----------------|
 * | The browser (Direct Connection) | yes                  | yes               | yes            |
 * | `next dev`, Docker, own machine | yes                  | yes               | no             |
 * | Vercel                          | yes, except one port | no                | no             |
 *
 * NOT server-only: the tRPC fetchers bring this file into the browser bundle. There the request leaves from the user's
 * own machine, and nothing is refused.
 *
 * A name is checked as written, not by what it resolves to: the edge runtime has no DNS. A public name can point to
 * loopback, so the runtime API is refused by port as well. A server with more than that to protect (a VPS with other
 * services on it) needs a firewall rule too.
 */

/** [Vercel] the port of the function's runtime API, on loopback */
const FUNCTION_RUNTIME_PORT = '9001';

const MAX_REDIRECTS = 20; // as the Fetch standard

/** `connErrorName` of a refused connection, next to the system's codes (ECONNREFUSED, ...) */
export const OUTBOUND_REFUSED_CODE = 'ADDRESS_REFUSED';

/** A connection this server does not make: the message says why, for the user, and leaves the address to the caller. */
export class OutboundRefusedError extends Error {
  override readonly name = 'OutboundRefusedError';
}


/**
 * Whether this server connects to public hosts only: Vercel runs its own API next to our code, and has no private service
 * to offer. Everywhere else, `next dev`, Docker and home servers included, local AI services are the point.
 *
 * Known by the platform's variable, or by the one our build writes in. A Vercel project set to hide its system variables
 * has neither, and is not recognized.
 */
export function outboundIsPublicOnly(): boolean {
  if (process.env.NODE_ENV === 'development') return false;
  return !!process.env.VERCEL || (process.env.NEXT_PUBLIC_DEPLOYMENT_TYPE ?? '').startsWith('vercel');
}

/**
 * Why this server does not connect to `url`, or null when it does.
 * Text that is not a URL is not refused: the connection fails on the same parser.
 */
export function outboundRefusal(url: string): string | null {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null;
  }

  // the parser has already lowercased the name, decoded it, and written every form of an IP address (octal, hex, short) in one way
  const host = target.hostname.replace(/\.+$/, ''); // 'localhost.' is 'localhost'

  if (_isCloudMetadata(host))
    return 'this server does not connect to cloud metadata addresses';
  if (!outboundIsPublicOnly())
    return null;
  if (!_isPublicHost(host))
    return 'this server connects to public addresses only';
  if (target.port === FUNCTION_RUNTIME_PORT)
    return `this server does not connect to port ${FUNCTION_RUNTIME_PORT}`;
  return null;
}


/**
 * `fetch` for an address a caller can name. Redirects are followed here, as the platform does it, so that each target
 * is checked before it is requested.
 *
 * @throws OutboundRefusedError when the address, or one it redirects to, is refused; otherwise what `fetch` throws
 */
export async function outboundFetch(url: string, init: RequestInit): Promise<Response> {
  if (typeof window !== 'undefined')
    return fetch(url, init);

  let target = url;
  let request = init;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const refusal = outboundRefusal(target);
    if (refusal)
      throw new OutboundRefusedError(hop ? `the address redirects, and ${refusal}` : refusal);

    const response = await fetch(target, { ...request, redirect: 'manual' });

    // a runtime that follows the standard to the letter hides the target: not followed, as it cannot be checked
    if (response.type === 'opaqueredirect')
      throw _fetchFailed('the redirect target is hidden');

    const location = [301, 302, 303, 307, 308].includes(response.status) ? response.headers.get('location') : null;
    if (location === null)
      return response;
    void response.body?.cancel().catch(() => undefined); // frees the connection. Not awaited: in the edge runtime it can stay pending

    const next = new URL(location, target);
    if (next.protocol !== 'https:' && next.protocol !== 'http:')
      throw _fetchFailed(`redirect to an unsupported scheme (${next.protocol})`);
    request = _redirectedRequest(request, response.status, next.origin === new URL(target).origin);
    target = next.href;
  }
  throw _fetchFailed('redirect count exceeded');
}

/** The request after a redirect, per the Fetch standard: a POST can become a GET, and another origin does not get the credentials. */
function _redirectedRequest(request: RequestInit, status: number, sameOrigin: boolean): RequestInit {
  const method = request.method ?? 'GET';
  const becomesGet = status === 303 ? method !== 'GET' && method !== 'HEAD' : status <= 302 && method === 'POST';
  const dropped = [
    ...(becomesGet ? ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length'] : []),
    ...(sameOrigin ? [] : ['authorization', 'proxy-authorization', 'cookie', 'host']),
  ];
  const headers = new Headers(request.headers);
  dropped.forEach(name => headers.delete(name));
  return { ...request, headers, ...(becomesGet && { method: 'GET', body: undefined }) };
}

/** The shape of the platform's own failures: a TypeError with the reason as its cause */
function _fetchFailed(reason: string): TypeError {
  return new TypeError('fetch failed', { cause: new Error(reason) });
}


// --- Addresses ---

const METADATA_NAMES = ['metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data', 'instance-data.ec2.internal'];

/** The instance's own cloud credentials and settings, on the same few addresses at every cloud. Never an AI service, so refused on every server. */
function _isCloudMetadata(host: string): boolean {
  const ipv4 = _ipv4Of(host);
  if (ipv4 !== null)
    return _inRange(ipv4, '169.254.0.0', 16) // link-local: AWS, Google Cloud, Azure, Oracle, DigitalOcean, and AWS containers
      || _inRange(ipv4, '100.100.100.200', 32); // Alibaba Cloud
  return /^\[(fe[89ab][0-9a-f]:|fd00:ec2:|fd20:ce:)/.test(host) // link-local, AWS, Google Cloud
    || METADATA_NAMES.includes(host);
}

/** IPv4 ranges that are not on the internet (IANA special-purpose registry) */
const NOT_PUBLIC_IPV4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],       // this host
  ['10.0.0.0', 8],      // private
  ['100.64.0.0', 10],   // carrier-grade NAT
  ['127.0.0.0', 8],     // loopback
  ['169.254.0.0', 16],  // link-local
  ['172.16.0.0', 12],   // private
  ['192.0.0.0', 24],    // protocol assignments
  ['192.168.0.0', 16],  // private
  ['198.18.0.0', 15],   // benchmarks
  ['224.0.0.0', 3],     // multicast, reserved, broadcast
];

function _isPublicHost(host: string): boolean {
  const ipv4 = _ipv4Of(host);
  if (ipv4 !== null)
    return !NOT_PUBLIC_IPV4.some(([base, bits]) => _inRange(ipv4, base, bits));
  if (host.startsWith('['))
    return /^\[[23][0-9a-f]{3}:/.test(host); // 2000::/3, all of the public IPv6 internet
  // a name without a dot is this machine's or this network's (localhost, a container, a hosts file entry), and so are these suffixes
  return host.includes('.') && !/\.(localhost|localdomain|local|internal|lan|home\.arpa)$/.test(host);
}

/** The 32 bits of an IPv4 address, also when written as IPv6 (::ffff:7f00:1), or null */
function _ipv4Of(host: string): number | null {
  const dotted = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (dotted)
    return dotted.slice(1).reduce((bits, byte) => bits * 256 + Number(byte), 0);
  const mapped = /^\[::ffff:([0-9a-f]+):([0-9a-f]+)]$/.exec(host);
  return mapped ? parseInt(mapped[1], 16) * 65536 + parseInt(mapped[2], 16) : null;
}

function _inRange(ipv4: number, base: string, bits: number): boolean {
  const size = 2 ** (32 - bits);
  return Math.floor(ipv4 / size) === Math.floor(_ipv4Of(base)! / size);
}
