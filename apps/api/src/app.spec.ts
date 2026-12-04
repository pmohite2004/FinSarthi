import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { createApp } from './app';

describe('Express API boundary', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer(createApp());
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}/api`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });

  it('exposes an unauthenticated health check', async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', simulationOnly: true });
  });

  it('requires an access token for protected routes', async () => {
    const response = await fetch(`${baseUrl}/dashboard`);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: 'Login required' });
  });

  it('rejects invalid registration input before database access', async () => {
    const response = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: 'short' }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: 'Invalid request' });
  });
});
