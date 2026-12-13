import { createServer } from 'node:http';

const MAX_WEBHOOK_BYTES = 1024 * 1024;

// onGithubWebhook({ body, signature, event }) returns the HTTP status to answer with.
export function createHealthServer({ onGithubWebhook } = {}) {
  return createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Daily weather bot is running\n');
      return;
    }

    if (request.method === 'POST' && request.url === '/github-webhook' && onGithubWebhook) {
      const chunks = [];
      let size = 0;
      request.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_WEBHOOK_BYTES) {
          response.writeHead(413);
          response.end();
          request.destroy();
          return;
        }
        chunks.push(chunk);
      });
      request.on('end', () => {
        if (response.headersSent) return;
        const status = onGithubWebhook({
          body: Buffer.concat(chunks),
          signature: request.headers['x-hub-signature-256'],
          event: request.headers['x-github-event'],
        });
        response.writeHead(status);
        response.end();
      });
      return;
    }

    response.writeHead(404);
    response.end('Not found\n');
  });
}
