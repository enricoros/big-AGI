/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/browse/browse.endpoint.test.ts`
// The socket to a browser endpoint the caller named, against a real server: a redirect is not followed, a login in the URL
// is sent, and an endpoint that never answers does not hold the call.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

import { dialCallerEndpoint } from './browse.endpoint';


let server: Server;
let base: string;
const sockets: Socket[] = [];
const requests: { path?: string, authorization?: string }[] = [];

before(async () => {
  server = createServer().on('upgrade', (request, socket: Socket) => {
    sockets.push(socket);
    requests.push({ path: request.url, authorization: request.headers.authorization });
    if (request.url === '/silent') return;
    if (request.url === '/redirect') return void socket.end(`HTTP/1.1 302 Found\r\nLocation: ${base}/target\r\nContent-Length: 0\r\n\r\n`);
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    setTimeout(() => socket.write(Buffer.from([0x81, 2, ...Buffer.from('hi')])), 20); // a text frame
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  sockets.forEach(socket => socket.destroy());
  server.close();
});


describe('dialCallerEndpoint', () => {

  it('connects, with the login of the URL, and delivers messages and the close', async () => {
    const transport = await dialCallerEndpoint(base.replace('//', '//user:p%40ss@') + '/devtools', 2000);
    const message = new Promise(resolve => transport.onmessage = resolve);
    const closed = new Promise<void>(resolve => transport.onclose = resolve);
    assert.equal(await message, 'hi');
    transport.close();
    sockets.at(-1)!.end();
    await closed;
    assert.deepEqual(requests.at(-1), { path: '/devtools', authorization: `Basic ${btoa('user:p@ss')}` });
  });

  it('does not follow a redirect', async () => {
    await assert.rejects(dialCallerEndpoint(`${base}/redirect`, 2000), /redirects are not followed/);
    assert.ok(!requests.some(({ path }) => path === '/target'));
  });

  it('gives up on an endpoint that takes the connection and never answers', async () => {
    await assert.rejects(dialCallerEndpoint(`${base}/silent`, 100), /did not answer in time/);
  });

});
