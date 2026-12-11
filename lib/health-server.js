import { createServer } from 'node:http';

export function createHealthServer() {
  return createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Daily weather bot is running\n');
      return;
    }

    response.writeHead(404);
    response.end('Not found\n');
  });
}
