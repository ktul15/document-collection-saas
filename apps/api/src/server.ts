import { createApp } from './app.js';

// Validated runtime configuration and lifecycle handling arrive in issue #4.
const host = '127.0.0.1';
const port = 3001;

createApp().listen(port, host, () => {
  console.info(`API scaffold listening on http://${host}:${port}`);
});
