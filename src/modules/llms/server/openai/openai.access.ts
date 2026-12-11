/**
 * Isomorphic OpenAI-compatible API access - works on both server and client.
 *
 * This module only imports zod for schema definition and provides access logic
 * that works identically on server and client environments.
 *
 * Supports 21 OpenAI-compatible dialects: alibaba, azure, cerebras, cohere, deepseek, groq, lmstudio,
 * localai, metaai, mistral, modular, moonshot, nvidianim, openai, openrouter, perplexity, sakanaai,
 * togetherai, vuto, xai, zai
 */

import * as z from 'zod/v4';
import { TRPCError } from '@trpc/server';

import { BaseProduct } from '~/common/app.release';

import { env } from '~/server/env.server';

import type { RequestAccessValues } from '../llm.server.types';
import { llmsApiUrl, llmsFixupHost, llmsHostnameMatches, llmsIsNativeDeepseekHost, llmsServerKeyForHost } from '../../shared/llm.isomorphic';


// configuration
const DEFAULT_ALIBABA_HOST = 'https://dashscope-intl.aliyuncs.com/compatible-mode';
const DEFAULT_CEREBRAS_HOST = 'https://api.cerebras.ai';
const DEFAULT_COHERE_HOST = 'https://api.cohere.ai/compatibility';
const DEFAULT_DEEPSEEK_HOST = 'https://api.deepseek.com';
const DEFAULT_GROQ_HOST = 'https://api.groq.com/openai';
const DEFAULT_LMSTUDIO_HOST = 'http://localhost:1234';
const DEFAULT_LOCALAI_HOST = 'http://127.0.0.1:8080';
const DEFAULT_METAAI_HOST = 'https://api.meta.ai'; // Meta AI (the Meta Model API) - Responses, Chat Completions and Messages under /v1
const DEFAULT_MISTRAL_HOST = 'https://api.mistral.ai';
const DEFAULT_MODULAR_HOST = 'https://api.modular.com'; // Modular Cloud - host is user-overridable to point at a self-hosted MAX server
const DEFAULT_MOONSHOT_HOST = 'https://api.moonshot.ai';
const DEFAULT_MOONSHOT_CODING_HOST = 'https://api.kimi.com/coding'; // Kimi Code subscription ('sk-kimi-' keys)
const DEFAULT_NVIDIANIM_HOST = 'https://integrate.api.nvidia.com'; // NVIDIA API Catalog (build.nvidia.com) - host is user-overridable to point at a local NIM/vLLM
const DEFAULT_OPENAI_HOST = 'api.openai.com';
const DEFAULT_OPENROUTER_HOST = 'https://openrouter.ai/api';
const DEFAULT_PERPLEXITY_HOST = 'https://api.perplexity.ai';
const DEFAULT_SAKANA_HOST = 'https://api.sakana.ai';
const DEFAULT_TOGETHERAI_HOST = 'https://api.together.xyz';
const DEFAULT_VUTO_HOST = 'https://vuto.ai/v2'; // Vuto (vuto.ai) - OpenAI-compatible under /v2, so paths lose their own /v1 (llmsApiUrl)
const DEFAULT_XAI_HOST = 'https://api.x.ai';
const DEFAULT_ZAI_HOST = 'https://api.z.ai/api/paas';


// -- Centralized OpenAI-compatible API Paths --
// These are the standard paths used across all OpenAI-compatible dialects.
// Some dialects (perplexity, cloudflare, azure) have custom path handling.
// Dialects with user-configurable hosts (lmstudio, localai, openai, ollama) support
// custom base paths; a host that ends in an API version (.../v1, .../v2) is the base URL: these paths then lose
// their own /v1 (llmsApiUrl).

export const OPENAI_API_PATHS = {
  chatCompletions: '/v1/chat/completions',

  responses: '/v1/responses',

  containers: '/v1/containers', // code-interpreter containers: `/${id}` reads one (and refreshes its idle clock), `/${id}/files/...` serves its files

  models: '/v1/models',

  images: '/v1/images/generations',
  imageEdits: '/v1/images/edits',

  audioSpeech: '/v1/audio/speech',
  realtime: '/v1/realtime', // WebSocket (wss://), model in the query

  // xAI-specific (different models endpoint)
  xaiLanguageModels: '/v1/language-models',
} as const;

// -- OpenRouter-specific API Paths --

export const OPENROUTER_API_PATHS = {
  images: '/v1/images', // dedicated image generation endpoint, not OpenAI-compatible
  key: '/v1/key', // information on the calling key: 401 for a key OpenRouter does not know
  credits: '/v1/credits', // credits bought or granted, and used, by the key's account
} as const;

// -- DeepSeek-specific API Paths --

export const DEEPSEEK_API_PATHS = {
  messages: '/anthropic/v1/messages', // [DeepSeek Messages] the Anthropic-compatible route, off the server root
} as const;


/** Select a random key from a comma-separated list of API keys, used to load balance. */
export function llmsRandomKeyFromMultiKey(multiKeyString: string): string {
  if (!multiKeyString.includes(','))
    return multiKeyString;

  const multiKeys = multiKeyString
    .split(',')
    .map(key => key.trim())
    .filter(Boolean);

  if (!multiKeys.length)
    return '';

  return multiKeys[Math.floor(Math.random() * multiKeys.length)];
}


// --- OpenAI-Compatible Access ---

export type OpenAIDialects = OpenAIAccessSchema['dialect'];
export type OpenAIAccessSchema = z.infer<typeof openAIAccessSchema>;
export const openAIAccessSchema = z.object({
  dialect: z.enum([
    'alibaba', 'azure', 'cerebras', 'cohere', 'deepseek', 'groq', 'lmstudio',
    'localai', 'metaai', 'mistral', 'modular', 'moonshot', 'nvidianim', 'openai',
    'openrouter', 'perplexity', 'sakanaai', 'togetherai', 'vuto', 'xai', 'zai',
  ]),
  clientSideFetch: z.boolean().optional(), // optional: backward compatibility from newer server version - can remove once all clients are updated
  oaiKey: z.string().trim(),
  oaiOrg: z.string().trim(),
  oaiHost: z.string().trim(),

  // [OpenRouter only] Debug/routing service-level settings
  orRequireParameters: z.boolean().optional(), // Only route to providers supporting all request params

  // [DeepSeek only] the service's API protocol; unset is Auto, resolved with the host by llmsDeepseekWire
  dsProtocol: z.enum(['messages', 'chat-completions']).optional(),
});

export function openAIAccess(access: OpenAIAccessSchema, modelRefId: string | null, apiPath: string): { headers: HeadersInit, url: string } {
  // server keys (env) only go to the server's own endpoint - see llmsServerKeyForHost; the 'openai' dialect applies the same rule inline
  switch (access.dialect) {

    case 'alibaba':
      let alibabaOaiKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.ALIBABA_API_KEY, env.ALIBABA_API_HOST || DEFAULT_ALIBABA_HOST);
      const alibabaOaiHost = llmsFixupHost(access.oaiHost || env.ALIBABA_API_HOST || DEFAULT_ALIBABA_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      alibabaOaiKey = llmsRandomKeyFromMultiKey(alibabaOaiKey);

      if (!alibabaOaiKey || !alibabaOaiHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Alibaba API Key. Add it on the UI or server side (your deployment).' });

      return {
        headers: {
          'Authorization': `Bearer ${alibabaOaiKey}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        url: llmsApiUrl(alibabaOaiHost, apiPath),
      };

    case 'azure':
      return _azureOpenAIAccess(access, modelRefId, apiPath);

    case 'cerebras':
      // [Cerebras] OpenAI-compatible, fixed host (no host map): api.cerebras.ai + /v1/...
      let cerebrasKey = access.oaiKey || env.CEREBRAS_API_KEY || '';

      // Use function to select a random key if multiple keys are provided
      cerebrasKey = llmsRandomKeyFromMultiKey(cerebrasKey);

      if (!cerebrasKey)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Cerebras API Key. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${cerebrasKey}`,
        },
        url: llmsFixupHost(DEFAULT_CEREBRAS_HOST, apiPath) + apiPath,
      };

    case 'cohere':
      // [Cohere] OpenAI-compatible endpoint: https://api.cohere.ai/compatibility + /v1/... (verified 2026-07-08). BYO-key only.
      let cohereKey = access.oaiKey || '';
      const cohereHost = llmsFixupHost(access.oaiHost || DEFAULT_COHERE_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      cohereKey = llmsRandomKeyFromMultiKey(cohereKey);

      if (!cohereKey || !cohereHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Cohere API Key. Add it on the UI (Models Setup).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${cohereKey}`,
        },
        url: llmsApiUrl(cohereHost, apiPath),
      };

    case 'deepseek':
      // https://platform.deepseek.com/api-docs/
      let deepseekKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.DEEPSEEK_API_KEY, DEFAULT_DEEPSEEK_HOST);
      let deepseekHost = llmsFixupHost(access.oaiHost || DEFAULT_DEEPSEEK_HOST, apiPath);

      // [DeepSeek Messages] the route hangs off the server root, so a base path in the host does not apply to it: on
      // DeepSeek's own host any path goes ('/beta' is a Chat Completions base), elsewhere a trailing '/anthropic' (the
      // base URL DeepSeek documents for Anthropic SDKs) is already in the route
      if (apiPath === DEEPSEEK_API_PATHS.messages)
        deepseekHost = llmsIsNativeDeepseekHost(access.oaiHost) ? DEFAULT_DEEPSEEK_HOST : deepseekHost.replace(/\/anthropic$/, '');

      // Use function to select a random key if multiple keys are provided
      deepseekKey = llmsRandomKeyFromMultiKey(deepseekKey);

      if (!deepseekKey || !deepseekHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Deepseek API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Authorization': `Bearer ${deepseekKey}`,
          'Content-Type': 'application/json',
        },
        url: llmsApiUrl(deepseekHost, apiPath),
      };

    case 'groq':
      let groqKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.GROQ_API_KEY, DEFAULT_GROQ_HOST);
      const groqHost = llmsFixupHost(access.oaiHost || DEFAULT_GROQ_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      groqKey = llmsRandomKeyFromMultiKey(groqKey);

      if (!groqKey)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Groq API Key. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${groqKey}`,
        },
        url: llmsApiUrl(groqHost, apiPath),
      };

    case 'lmstudio':
      const lmsAIKey = access.oaiKey || '';
      let lmsAIHost = llmsFixupHost(access.oaiHost || DEFAULT_LMSTUDIO_HOST, apiPath);
      return {
        headers: {
          'Content-Type': 'application/json',
          ...(lmsAIKey && { Authorization: `Bearer ${lmsAIKey}` }),
        },
        url: llmsApiUrl(lmsAIHost, apiPath),
      };

    case 'localai':
      const localAIKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.LOCALAI_API_KEY, env.LOCALAI_API_HOST || DEFAULT_LOCALAI_HOST);
      let localAIHost = llmsFixupHost(access.oaiHost || env.LOCALAI_API_HOST || DEFAULT_LOCALAI_HOST, apiPath);
      return {
        headers: {
          'Content-Type': 'application/json',
          ...(localAIKey && { Authorization: `Bearer ${localAIKey}` }),
        },
        url: llmsApiUrl(localAIHost, apiPath),
      };

    case 'metaai':
      // [Meta AI, 2026-09-02] Meta Model API (api.meta.ai): Muse models over the OpenAI Responses API (Chat Completions and
      // Anthropic Messages are also served, but only Responses carries reasoning across turns) - https://dev.meta.ai/docs/api-reference
      // Bearer key; served keys are 'LLM_<digits>_<secret>' (the docs print 'LLM|...'). Unknown top-level request params 400.
      let metaaiKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.METAAI_API_KEY, env.METAAI_API_HOST || DEFAULT_METAAI_HOST);
      const metaaiHost = llmsFixupHost(access.oaiHost || env.METAAI_API_HOST || DEFAULT_METAAI_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      metaaiKey = llmsRandomKeyFromMultiKey(metaaiKey);

      if (!metaaiKey || !metaaiHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Meta AI API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Authorization': `Bearer ${metaaiKey}`,
          'Content-Type': 'application/json',
        },
        url: llmsApiUrl(metaaiHost, apiPath),
      };

    case 'mistral':
      // https://docs.mistral.ai/api
      let mistralKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.MISTRAL_API_KEY, DEFAULT_MISTRAL_HOST);
      const mistralHost = llmsFixupHost(access.oaiHost || DEFAULT_MISTRAL_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      mistralKey = llmsRandomKeyFromMultiKey(mistralKey);

      return {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${mistralKey}`,
        },
        url: llmsApiUrl(mistralHost, apiPath),
      };

    case 'modular':
      // [Modular, 2026-08-13] Modular Cloud (api.modular.com), OpenAI-compatible shared endpoints.
      // Host is user-overridable to target a self-hosted MAX server (same wire protocol, any model).
      let modularKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.MODULAR_API_KEY, DEFAULT_MODULAR_HOST);
      const modularHost = llmsFixupHost(access.oaiHost || DEFAULT_MODULAR_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      modularKey = llmsRandomKeyFromMultiKey(modularKey);

      // NOTE: no key check - the cloud host requires an 'sk-mod-' key, but self-hosted MAX servers run keyless
      if (!modularHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Modular API Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          ...(modularKey && { 'Authorization': `Bearer ${modularKey}` }),
        },
        url: llmsApiUrl(modularHost, apiPath),
      };

    case 'moonshot':
      // https://platform.moonshot.ai/docs/api/chat
      let moonshotKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.MOONSHOT_API_KEY, DEFAULT_MOONSHOT_HOST, DEFAULT_MOONSHOT_CODING_HOST);

      // Use function to select a random key if multiple keys are provided
      moonshotKey = llmsRandomKeyFromMultiKey(moonshotKey);

      // Kimi Code subscription keys ('sk-kimi-...') only work on the coding endpoint (401 on api.moonshot.ai, probe-verified 2026-07-18)
      const moonshotDefaultHost = moonshotKey.startsWith('sk-kimi-') ? DEFAULT_MOONSHOT_CODING_HOST : DEFAULT_MOONSHOT_HOST;
      const moonshotHost = llmsFixupHost(access.oaiHost || moonshotDefaultHost, apiPath);

      if (!moonshotKey || !moonshotHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Moonshot API Key or Host. Add it on the UI or server side.' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${moonshotKey}`,
        },
        url: llmsApiUrl(moonshotHost, apiPath),
      };

    case 'nvidianim':
      // [NVIDIA, 2026-07-25] NVIDIA API Catalog (build.nvidia.com), free rate-limited hosted inference on integrate.api.nvidia.com.
      // Host is user-overridable to target a self-hosted NIM / vLLM endpoint (identical wire protocol and model ids).
      let nvidiaKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.NVIDIANIM_API_KEY, env.NVIDIANIM_API_HOST || DEFAULT_NVIDIANIM_HOST);
      const nvidiaHost = llmsFixupHost(access.oaiHost || env.NVIDIANIM_API_HOST || DEFAULT_NVIDIANIM_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      nvidiaKey = llmsRandomKeyFromMultiKey(nvidiaKey);

      // NOTE: no key check - the default host requires an 'nvapi-' key (403 without), but self-hosted NIM/vLLM endpoints run keyless
      if (!nvidiaHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing NVIDIA API Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          ...(nvidiaKey && { 'Authorization': `Bearer ${nvidiaKey}` }),
        },
        url: llmsApiUrl(nvidiaHost, apiPath),
      };

    case 'openai': {

      // Credential resolution: client-dominated
      // - if the client provides a host, they own the whole request - no server
      // - credentials (API key, org) are sent to client-chosen endpoints
      // - if the client doesn't set a host, they can still override the key (own billing).
      let oaiKey: string;
      let oaiHost: string;
      let oaiOrg: string;
      if (access.oaiHost) {
        // Client controls the endpoint: only client credentials
        oaiHost = access.oaiHost;
        oaiKey = access.oaiKey || ''; // key can be null, e.g. LocalAI
        oaiOrg = access.oaiOrg || '';
      } else {
        // Client hasn't touched the endpoint: server infrastructure
        oaiHost = /* NO access.oaiHost */ env.OPENAI_API_HOST || DEFAULT_OPENAI_HOST;
        oaiKey = access.oaiKey || env.OPENAI_API_KEY || '';
        oaiOrg = access.oaiOrg || env.OPENAI_API_ORG_ID || '';
      }

      oaiHost = llmsFixupHost(oaiHost, apiPath);

      // Require a key when targeting the default OpenAI host
      if (!oaiKey && llmsHostnameMatches(oaiHost, DEFAULT_OPENAI_HOST))
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing OpenAI API Key. Add it on the UI or server side (your deployment).' });

      // [Cloudflare AI Gateway] proxy: adapt API paths for Cloudflare's routing
      if (llmsHostnameMatches(oaiHost, 'gateway.ai.cloudflare.com')) {
        const parsedUrl = new URL(oaiHost);
        const pathSegments = parsedUrl.pathname.split('/').filter(segment => segment.length > 0);

        // Expected: /v1/<ACCOUNT_TAG>/<GATEWAY_URL_SLUG>/<PROVIDER_ENDPOINT>
        if (pathSegments.length < 3 || pathSegments.length > 4 || pathSegments[0] !== 'v1')
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cloudflare AI Gateway API Host is not valid. Please check the API Host field in the Models Setup page.' });

        const [_v1, accountTag, gatewayName, provider] = pathSegments;
        if (provider && provider !== 'openai')
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cloudflare AI Gateway only supports OpenAI as a provider.' });

        if (apiPath.startsWith('/v1'))
          apiPath = apiPath.replace('/v1', '');

        oaiHost = 'https://gateway.ai.cloudflare.com';
        apiPath = `/v1/${accountTag}/${gatewayName}/${provider || 'openai'}${apiPath}`;
      }

      return {
        headers: {
          'Content-Type': 'application/json',
          ...(oaiKey && { Authorization: `Bearer ${oaiKey}` }),
          ...(oaiOrg && { 'OpenAI-Organization': oaiOrg }),
        },
        url: llmsApiUrl(oaiHost, apiPath),
      };
    }

    case 'openrouter':
      let orKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.OPENROUTER_API_KEY, DEFAULT_OPENROUTER_HOST);
      const orHost = llmsFixupHost(access.oaiHost || DEFAULT_OPENROUTER_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      orKey = llmsRandomKeyFromMultiKey(orKey);

      if (!orKey || !orHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing OpenRouter API Key or Host. Add it on the UI or server side (your deployment).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${orKey}`,
          // App attribution (openrouter.ai/docs/app-attribution): drives our app page, rankings and
          // marketplace category. Set here rather than centrally because these must ride the CSF
          // (browser) path too - OpenRouter allowlists all four names for CORS, so they preflight fine.
          // 'X-Title' is the legacy name of 'X-OpenRouter-Title'; both are sent for compatibility.
          'HTTP-Referer': BaseProduct.ProductURL,
          'X-Title': BaseProduct.ProductName,
          'X-OpenRouter-Title': BaseProduct.ProductName,
          'X-OpenRouter-Categories': 'general-chat,personal-agent', // max 2/request, from their fixed vocabulary
        },
        url: llmsApiUrl(orHost, apiPath),
      };

    case 'perplexity':
      let perplexityKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.PERPLEXITY_API_KEY, DEFAULT_PERPLEXITY_HOST);
      const perplexityHost = llmsFixupHost(access.oaiHost || DEFAULT_PERPLEXITY_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      perplexityKey = llmsRandomKeyFromMultiKey(perplexityKey);

      if (!perplexityKey || !perplexityHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Perplexity API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      if (apiPath.startsWith('/v1'))
        apiPath = apiPath.replace('/v1', '');

      return {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${perplexityKey}`,
          // the pair Perplexity's own SDKs send (undocumented; both are on their CORS allowlist, so
          // they also ride the CSF path). Consumption unverified - identity only.
          'X-Source': BaseProduct.ProductName,
          'X-Title': BaseProduct.ProductName,
          // integration attribution (also on Perplexity's CORS allowlist)
          'X-Pplx-Integration': 'big-agi',
        },
        url: llmsApiUrl(perplexityHost, apiPath),
      };

    case 'sakanaai':
      // https://console.sakana.ai/models - OpenAI-compatible (Responses + Chat Completions)
      let sakanaKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.SAKANA_API_KEY, env.SAKANA_API_HOST || DEFAULT_SAKANA_HOST);
      const sakanaHost = llmsFixupHost(access.oaiHost || env.SAKANA_API_HOST || DEFAULT_SAKANA_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      sakanaKey = llmsRandomKeyFromMultiKey(sakanaKey);

      if (!sakanaKey || !sakanaHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Sakana AI API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Authorization': `Bearer ${sakanaKey}`,
          'Content-Type': 'application/json',
        },
        url: llmsApiUrl(sakanaHost, apiPath),
      };

    case 'togetherai':
      let togetherKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.TOGETHERAI_API_KEY, DEFAULT_TOGETHERAI_HOST);
      const togetherHost = llmsFixupHost(access.oaiHost || DEFAULT_TOGETHERAI_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      togetherKey = llmsRandomKeyFromMultiKey(togetherKey);

      if (!togetherKey || !togetherHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing TogetherAI API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Authorization': `Bearer ${togetherKey}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        url: llmsApiUrl(togetherHost, apiPath),
      };

    case 'vuto':
      // [Vuto] OpenAI-compatible under https://vuto.ai/v2: the host carries the version, so '/v1/chat/completions'
      // and '/v1/models' resolve to /v2/chat/completions and /v2/models (llmsApiUrl)
      let vutoKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, env.VUTO_API_KEY, DEFAULT_VUTO_HOST);
      const vutoHost = llmsFixupHost(access.oaiHost || DEFAULT_VUTO_HOST, apiPath);

      // Use function to select a random key if multiple keys are provided
      vutoKey = llmsRandomKeyFromMultiKey(vutoKey);

      if (!vutoKey || !vutoHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Vuto API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${vutoKey}`,
        },
        url: llmsApiUrl(vutoHost, apiPath),
      };

    case 'xai':
      let xaiKey = access.oaiKey || env.XAI_API_KEY || '';

      // Use function to select a random key if multiple keys are provided
      xaiKey = llmsRandomKeyFromMultiKey(xaiKey);

      if (!xaiKey)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing xAI API Key. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${xaiKey}`,
        },
        url: DEFAULT_XAI_HOST + apiPath,
      };

    case 'zai':
      // Z.ai uses /paas/v4/ instead of standard /v1/, the HOST contains up to /api/paas, then we remap /v1 -> /v4
      let zaiKey = access.oaiKey || '';
      const zaiHost = llmsFixupHost(access.oaiHost || DEFAULT_ZAI_HOST, apiPath);
      const zaiPath = apiPath.replace('/v1', '/v4');

      zaiKey = llmsRandomKeyFromMultiKey(zaiKey);
      if (!zaiKey || !zaiHost)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Z.ai API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

      return {
        headers: {
          'Authorization': `Bearer ${zaiKey}`,
          'Content-Type': 'application/json',
        },
        url: llmsApiUrl(zaiHost, zaiPath),
      };

  }
}

function _azureServerSideVars() {
  return {
    apiKey: env.AZURE_OPENAI_API_KEY || '',
    apiEndpoint: env.AZURE_OPENAI_API_ENDPOINT || '',
    // 'v1' is the next-gen API, which doesn't have a monthly version string anymore
    apiEnableV1: env.AZURE_OPENAI_DISABLE_V1 !== 'true',
    // https://learn.microsoft.com/en-us/azure/ai-foundry/openai/api-version-lifecycle?tabs=key
    versionAzureOpenAI: env.AZURE_OPENAI_API_VERSION || '2025-04-01-preview',
    // old-school API used to list deployments - still needed for listing models, as even /v1/models would list any model available on azure and not just the deployed ones
    versionDeployments: env.AZURE_DEPLOYMENTS_API_VERSION || '2023-03-15-preview',
  };
}

function _azureOpenAIAccess(access: OpenAIAccessSchema, modelRefId: string | null, apiPath: string): RequestAccessValues {

  // Server-side configuration, with defaults
  const server = _azureServerSideVars();

  // Client-provided values always take precedence over server env vars
  const azureKey = access.oaiKey || llmsServerKeyForHost(access.oaiHost, server.apiKey, server.apiEndpoint);
  const azureHostFixed = llmsFixupHost(access.oaiHost || server.apiEndpoint || '', apiPath);

  // Normalize to origin only (discard path/query) to prevent malformed URLs
  let azureBase: string;
  try {
    azureBase = new URL(azureHostFixed).origin;
  } catch (e) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: `Azure OpenAI API Host is invalid: ${azureHostFixed || 'missing'}` });
  }

  if (!azureKey || !azureBase)
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing Azure API Key or Host. Add it on the UI (Models Setup) or server side (your deployment).' });

  /**
   * Azure OpenAI API Routing: Convert OpenAI standard paths to Azure-specific paths
   *
   * Azure supports two API patterns:
   * 1. Next-gen v1 API (/openai/v1/...): Direct endpoints without deployment IDs
   *    - Used for GPT-5-like models with advanced features
   *    - Enabled by default, can be disabled via AZURE_OPENAI_DISABLE_V1=true
   * 2. Traditional deployment-based API (/openai/deployments/{id}/...): Legacy pattern
   *    - Required for older models and when v1 API is disabled
   *    - Requires deployment ID for all API calls
   */
  switch (true) {

    // List models
    case apiPath === OPENAI_API_PATHS.models:
      // uses the good old Azure OpenAI Deployments listing API
      apiPath = `/openai/deployments?api-version=${server.versionDeployments}`;
      break;

    // Responses API - next-gen v1 API
    case apiPath === OPENAI_API_PATHS.responses && server.apiEnableV1:
      // Next-gen v1 API: direct endpoint without deployment path
      apiPath = '/openai/v1/responses'; // NOTE: we seem to not need the api-version query param here
      // apiPath = `/openai/v1/responses?api-version=${server.versionResponses}`;
      // console.log('[Azure] Using next-gen v1 API for Responses:', apiPath);
      break;

    // Chat Completions API, and other v1 APIs
    case apiPath === OPENAI_API_PATHS.chatCompletions
    || apiPath === OPENAI_API_PATHS.responses
    || apiPath.startsWith('/v1/'): // all the other /v1/ paths, like images, audio, etc.

      // require the model Id for traditional deployment-based routing
      if (!modelRefId)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Azure OpenAI API needs a deployment id' });
      // the deployment id is client-supplied and goes into the path next to the (possibly server) api-key: one plain segment only
      if (!/^[A-Za-z0-9._-]+$/.test(modelRefId) || /^\.+$/.test(modelRefId))
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Azure OpenAI API deployment id is not valid' });

      const functionName = apiPath.replace('/v1/', ''); // e.g. 'chat/completions'
      apiPath = `/openai/deployments/${modelRefId}/${functionName}?api-version=${server.versionAzureOpenAI}`;
      break;

    default:
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Azure OpenAI API path not supported: ' + apiPath });
  }

  return {
    headers: {
      'Content-Type': 'application/json',
      'api-key': azureKey,
    },
    url: azureBase + apiPath,
  };
}
