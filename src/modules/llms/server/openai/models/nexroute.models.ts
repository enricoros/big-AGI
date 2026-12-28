import { DModelInterfaceV1, LLM_IF_OAI_Chat } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';

import { wireNexRouteListOutputSchema, type WireNexRouteModel } from '../wiretypes/nexroute.wiretypes';


/* <upkeep>
 * sources    GET nexroute.run/v1/models describes each model, price included, and is public. nexroute.run/docs has the
 *            connection recipes. No OpenAPI file, no changelog
 * keys       none on file, so nothing about the requests is measured. The listing is public
 * list       the whole catalog, every kind: chat, embeddings, images (FLUX) and audio (Whisper, TTS)
 * price      `pricing.unit` is the kind's: per_1m_tokens for chat and embeddings, per_image, per_minute, per_1k_chars.
 *            Prices follow the market and move: the listing is the only source, nothing is copied here
 * fields     not read: `category`, `task`, `is_new`. The list has no context window, no output limit and no
 *            capabilities, so none are declared
 * </upkeep> */


// --- NexRoute Model ID inference (auto-derived from _nexrouteKnownModels) ---
export type LlmsNexRouteModelId = typeof _nexrouteKnownModels[number]['idPrefix'];


/** The request URL or the bare host; matched on the hostname alone, so a name in the path or a suffix of another host does not count */
export function nexrouteHeuristic(urlOrHost: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(urlOrHost.includes('://') ? urlOrHost : `https://${urlOrHost}`).hostname;
  } catch {
    return false;
  }
  return hostname === 'nexroute.run' || hostname.endsWith('.nexroute.run');
}


const _nexrouteKnownModels = llmsDefineManualMappings([
  // NOTE: dynamic-only for now, no manual patching needed
]);


/** Chat models only: the list also carries embeddings, images and audio, none of which takes a chat turn. */
function _nexrouteIsChatModel(model: WireNexRouteModel): boolean {
  return model.type === 'chat' && model.pricing.unit === 'per_1m_tokens';
}

/** $/M tokens as the listing quotes it, or undefined when it quotes nothing */
function _nexroutePerM(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function _nexrouteChatPrice(model: WireNexRouteModel): ModelDescriptionSchema['chatPrice'] {
  const input = _nexroutePerM(model.pricing.input_per_1m_usd);
  const output = _nexroutePerM(model.pricing.output_per_1m_usd);
  if (input === undefined || output === undefined) return undefined;
  if (input === 0 && output === 0) return { input: 'free', output: 'free' };
  return { input, output };
}


export function nexrouteModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  return wireNexRouteListOutputSchema.parse(wireModels).data

    .filter(_nexrouteIsChatModel)

    .map((model): ModelDescriptionSchema => {

      // the list has id and description, no display name
      const label = model.id;
      const description = model.description || 'NexRoute model. No additional information is provided by the API.';
      const contextWindow = null;

      // chat alone: the list says nothing of vision, functions or reasoning, so nothing else is declared
      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];

      return fromManualMapping(_nexrouteKnownModels, model.id, model.created, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        interfaces,
        chatPrice: _nexrouteChatPrice(model),
      });

    });
}
