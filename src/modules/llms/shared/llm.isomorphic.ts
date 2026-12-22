// Shared LLM helpers; work and safe to bundle on both server and client
// This file is pure: no server env, no trpc client, just string/URL manipulation

/**
 * Add https if missing, and remove trailing slash if present and the path starts with a slash.
 */
export function llmsFixupHost(host: string, apiPath: string): string {
  if (!host)
    return '';
  if (!host.startsWith('http'))
    host = `https://${host}`;
  if (host.endsWith('/') && apiPath.startsWith('/'))
    host = host.slice(0, -1);
  return host;
}

/**
 * The URL of an API call on a host a user can set. `host` is fixed up already (llmsFixupHost); `apiPath` is the vendor's
 * path from the server root, e.g. '/v1/chat/completions', '/api/tags'.
 *
 * A host may end in an API version (.../v1, .../v2, .../paas/v4, .../v1beta): the base URL, as SDKs and vendor docs give it.
 * - a path that starts with a version takes the host's in place of its own: '.../v2' + '/v1/models' -> '.../v2/models'
 * - a path from the server root drops the host's version: '.../v1' + '/api/tags' -> '.../api/tags'
 * A host that does not end in a version takes the path as it is.
 */
export function llmsApiUrl(host: string, apiPath: string): string {
  const hostVersion = _HOST_VERSION_RE.exec(host);
  if (!hostVersion)
    return host + apiPath;
  const pathVersion = _PATH_VERSION_RE.exec(apiPath);
  return pathVersion ? host + pathVersion[1] : hostVersion[1] + apiPath;
}

// an API version is a whole path segment: v1, v2, v1beta, v1alpha, v1beta1. In a host it follows something: 'https://v2' is a hostname
const _HOST_VERSION_RE = /^(.*[^/])\/v\d+(?:(?:alpha|beta)\d*)?$/;
const _PATH_VERSION_RE = /^\/v\d+(?:(?:alpha|beta)\d*)?(\/.*)$/;

/**
 * Safely check if a host URL's hostname matches the expected hostname.
 * Prevents DNS spoofing where hosts like "api.openai.com.evil.com" pass naive `.includes()` checks.
 */
export function llmsHostnameMatches(hostUrl: string | undefined, expectedHostname: string): boolean {
  if (!hostUrl)
    return false;
  try {
    const url = new URL(hostUrl.startsWith('http') ? hostUrl : `https://${hostUrl}`);
    return url.hostname === expectedHostname;
  } catch {
    return false;
  }
}

/**
 * The server key, only for requests to the server's own endpoint: no client host, or a client host equal to one of
 * `serverHosts` (the env host, else the vendor default) after normalization - same origin AND same path, no query,
 * fragment or credentials. The request URL is `clientHost + apiPath`, so matching the origin alone would let a caller
 * steer the deployment's key to any path on the vendor API; a client-set host elsewhere must bring its own key.
 */
export function llmsServerKeyForHost(clientHost: string | null | undefined, serverKey: string | undefined, ...serverHosts: string[]): string {
  return serverKey && llmsIsServerHost(clientHost, ...serverHosts) ? serverKey : '';
}

/** No client host, or one equal to one of `serverHosts`, compared as described for llmsServerKeyForHost. */
export function llmsIsServerHost(clientHost: string | null | undefined, ...serverHosts: string[]): boolean {
  if (!clientHost) return true;
  const clientBase = _hostNormalizedBase(clientHost);
  return !!clientBase && serverHosts.some(host => _hostNormalizedBase(host) === clientBase);
}

/**
 * `origin + path` (one trailing slash dropped, as llmsFixupHost does), or null for anything that could alter the request URL.
 * A trailing API version is dropped too: llmsApiUrl sends 'https://h/openai/v1' and 'https://h/openai' to the same URLs, and
 * vendor docs give the versioned form.
 */
function _hostNormalizedBase(host: string): string | null {
  // only printable ASCII, and no '?', '#', '@', '\\', '%': those would change how `host + apiPath` resolves
  if (/[^\x21-\x7e]|[?#@\\%]/.test(host)) return null;
  try {
    const url = new URL(host.startsWith('http') ? host : `https://${host}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    const path = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
    const base = url.origin + path;
    return _HOST_VERSION_RE.exec(base)?.[1] ?? base;
  } catch {
    return null;
  }
}

/**
 * True when the configured host points at the real OpenAI API (empty = use default = native, or explicitly api.openai.com).
 * False for OpenAI-compatible proxies configured via `oaiHost` (MiniMax, ChutesAI, Fireworks, Novita, self-hosted, ...).
 */
export function llmsIsNativeOpenAIHost(oaiHost: string | undefined): boolean {
  return !oaiHost || llmsHostnameMatches(oaiHost, 'api.openai.com');
}

/**
 * True when the configured host points at the real Anthropic API (empty = use default = native).
 * False for gateways and Anthropic-compatible services configured via `anthropicHost`.
 */
export function llmsIsNativeAnthropicHost(anthropicHost: string | null | undefined): boolean {
  return !anthropicHost || llmsHostnameMatches(anthropicHost, 'api.anthropic.com');
}

/**
 * True when the configured host points at the real Gemini API (empty = use default = native).
 * False for Gemini-compatible proxies configured via `geminiHost`.
 */
export function llmsIsNativeGeminiHost(geminiHost: string | undefined): boolean {
  return !geminiHost || llmsHostnameMatches(geminiHost, 'generativelanguage.googleapis.com');
}

/**
 * True when the configured host points at the real DeepSeek API (empty = use default = native), at any path:
 * 'https://api.deepseek.com/beta' and '.../anthropic' are DeepSeek's own bases.
 */
export function llmsIsNativeDeepseekHost(deepseekHost: string | undefined): boolean {
  return !deepseekHost || llmsHostnameMatches(deepseekHost, 'api.deepseek.com');
}

/** The API protocols of a DeepSeek service - persisted in its setup: add values, never rename */
export type LlmsDeepseekWire = 'messages' | 'chat-completions';

/**
 * The wire a DeepSeek service speaks. A protocol the user set wins; unset is Auto: Anthropic Messages on DeepSeek's own
 * host, Chat Completions on any other - a proxy is taken to serve the OpenAI-compatible route only.
 *
 * The one answer for the chat dispatch (per request), the models listing (which parameters a model gets), the setup UI
 * and the model-defs version (a change re-lists): none of them looks at the host on its own.
 */
export function llmsDeepseekWire(protocol: LlmsDeepseekWire | null | undefined, deepseekHost: string | undefined): LlmsDeepseekWire {
  return protocol || (llmsIsNativeDeepseekHost(deepseekHost) ? 'messages' : 'chat-completions');
}
