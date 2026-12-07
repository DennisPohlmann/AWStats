// API reference page (/api-docs), rendered by Scalar from server/openapi.json.
import { createApiReference } from '@scalar/api-reference';
import '@scalar/api-reference/style.css';

// A root-relative server path: test requests stay on this server (Scalar only proxies absolute
// URLs) and keep working under a path prefix like /stats/.
const api = new URL('api', location.href).pathname;
createApiReference('#app', {
  url: `${api}/openapi.json`,
  servers: [{ url: `${api}/v1` }],
  proxyUrl: '',
  // nothing leaves this server: no telemetry, no Scalar AI agent
  telemetry: false,
  agent: { disabled: true },
  hideClientButton: true,
  showDeveloperTools: 'never',
  documentDownloadType: 'json',
});
