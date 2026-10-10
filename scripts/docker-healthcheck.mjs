import http from 'node:http';

// Use the configured public Host while connecting directly inside the container.
// This also works when localhost is absent from ALLOWED_ORIGINS.
const host = process.env.PUBLIC_ORIGIN
  ? new URL(process.env.PUBLIC_ORIGIN).host
  : '127.0.0.1:4187';
const request = http.get({
  hostname: '127.0.0.1',
  port: 4187,
  path: '/api/bootstrap',
  headers: { Host: host },
  timeout: 5000,
}, response => {
  response.resume();
  response.on('end', () => process.exit(response.statusCode === 200 ? 0 : 1));
});
request.on('timeout', () => request.destroy(new Error('Health check timed out')));
request.on('error', () => process.exit(1));
