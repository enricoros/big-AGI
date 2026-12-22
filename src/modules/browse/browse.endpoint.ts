import type { ConnectionTransport } from 'puppeteer-core';


/**
 * Dials a browser endpoint that the caller named. Puppeteer's own socket follows redirects, and with them past the check of
 * the address; the platform's WebSocket refuses them. It ignores credentials in the URL, so they go in the header.
 */
export async function dialCallerEndpoint(endpoint: string, timeoutMs: number): Promise<ConnectionTransport> {
  const url = new URL(endpoint);
  const credentials = !url.username && !url.password ? null : `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
  url.username = url.password = '';

  // [Node] the second argument also takes headers, which the DOM type does not know
  const options = credentials === null ? {} : { headers: { Authorization: `Basic ${Buffer.from(credentials).toString('base64')}` } };
  const ws = new WebSocket(url, options as unknown as string[]);

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('the endpoint did not answer in time.'));
      ws.close();
    }, timeoutMs);
    ws.onopen = () => (clearTimeout(timer), resolve());
    ws.onerror = () => (clearTimeout(timer), reject(new Error('the endpoint did not accept the connection. Check its address and credentials; redirects are not followed.')));
  });

  const transport: ConnectionTransport = { send: message => ws.send(message), close: () => ws.close() };
  ws.onmessage = ({ data }) => transport.onmessage?.(data);
  ws.onclose = () => transport.onclose?.();
  ws.onerror = null; // followed by a close
  return transport;
}
