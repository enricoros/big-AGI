import { hasGoogleAnalytics, sendGAEvent } from '~/common/components/3rdparty/GoogleAnalytics';

import type { DModelsService, DModelsServiceId } from '~/common/stores/llms/llms.service.types';
import { DLLM, DLLMId, DModelInterfaceV1, LLM_IF_NoTemperature, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn } from '~/common/stores/llms/llms.types';
import { DModelsChangelogVia, llmsChangelogErrorText } from '~/common/stores/llms/llms.changelog';
import { abortSignalReason } from '~/common/util/abortUtils';
import { agiCustomId } from '~/common/util/idUtils';
import { applyModelParameterSpecsInitialValues, DModelParameterSpecAny } from '~/common/stores/llms/llms.parameters';
import { isLLMChatPricingFree } from '~/common/stores/llms/llms.pricing';
import { llmsStoreActions } from '~/common/stores/llms/store-llms';

import type { ListModelsResponse, ModelDescriptionSchema } from './server/llm.server.types';
import { findServiceAccessOrThrow } from './vendors/vendor.helpers';
import { llmsDefsVersionFor } from './llm.client.defs';


// configuration

/**
 * DO NOT EXPORT TO THE SERVER, as the server knows already but we don't want to cross bundles.
 * When this prefix is used, then the variant ID will not be prefixed with a dash.
 */
export const LLMS_VARIANT_SEPARATOR = '::' as const;

// Cap for the *initial* llmResponseTokens default to avoid runaway defaults on huge-context models.
// The model's maxOutputTokens is unchanged (vendor-reported cap remains true); users can still raise
// llmResponseTokens via the slider up to maxOutputTokens. On reset, this capped initial is used.
// A listing can declare a lower cap for its models (initialResponseTokensCap).
const _INITIAL_RESPONSE_TOKENS_CAP = 128_000;


function _clientIdWithVariant(id: string, idVariant?: string): string {
  return !idVariant ? id
    : idVariant.startsWith(LLMS_VARIANT_SEPARATOR) ? `${id}${idVariant}`
      : `${id}-${idVariant}`;
}


// LLM Model Updates Client Functions

/**
 * react-query key of one service's model listing. Shared by the per-service hook (menu item,
 * vendor setups) and the refresh session, so concurrent listings of a service dedupe into one request
 * and `useIsFetching` reports either. A missing service maps to a sentinel, never to a prefix.
 */
export function llmsListServiceModelsQueryKey(serviceId: DModelsServiceId | null | undefined) {
  return ['list-models', serviceId || 'missing-service'] as const;
}

/**
 * Lists one service's models into the store, logging a changelog entry (a failure entry on error) and
 * stamping the service's defs version on success. A `signal` aborted while the listing is in flight
 * drops the result: nothing is written, nothing is logged.
 */
export async function llmsUpdateModelsForServiceOrThrow(
  serviceId: DModelsServiceId,
  changelog: { at: number; via: DModelsChangelogVia },
  signal?: AbortSignal,
): Promise<{ models: ModelDescriptionSchema[] }> {

  // get the access, assuming there's no client config and the server will do all
  const { service, vendor, transportAccess } = findServiceAccessOrThrow(serviceId);

  // fetch models
  let models: ModelDescriptionSchema[];
  let accessStatus: ListModelsResponse['accessStatus'];

  // a listing failure is logged as an entry, then rethrown verbatim (callers match the messages)
  try {

    // [CSF] Pre-load client-side executor if needed
    let clientSideListModels: typeof import('./llm.client.direct-listModels').clientSideListModels | undefined;
    if (!!transportAccess && typeof transportAccess === 'object' && (transportAccess as any).clientSideFetch)
      try {
        clientSideListModels = (await import('./llm.client.direct-listModels')).clientSideListModels;
      } catch (error) {
        throw new Error(`Direct model listing issue: ${(error as any)?.message || 'unknown loading error'}`, { cause: error });
      }

    // LLMs [CSM] Direct Execution
    if (clientSideListModels)
      ({ models, accessStatus } = await clientSideListModels(transportAccess));

    // LLMs tRPC Execution
    else
      ({ models, accessStatus } = await vendor.rpcUpdateModelsOrThrow(transportAccess));

  } catch (error) {
    if (!signal?.aborted)
      llmsStoreActions().appendModelsChangelog({ at: changelog.at, sId: serviceId, via: changelog.via, err: llmsChangelogErrorText(error) });
    throw error;
  }

  // stopped while in flight: drop the result
  if (signal?.aborted)
    throw abortSignalReason(signal);


  // the host serves no models list: a distinct outcome, not an empty list - the service keeps its listed models, user
  // edits and custom models untouched (an empty list would drop them); the setup words it from the access status
  if (accessStatus?.modelsListUnavailable) {
    llmsStoreActions().setServiceAccessStatus(service.id, accessStatus);
    llmsStoreActions().stampServiceDefs(service.id, llmsDefsVersionFor(vendor.id, service.setup));
    return { models: [] };
  }

  // update the global models store
  const factoryLLMs: ReadonlyArray<DLLM> = models.map(
    (model: ModelDescriptionSchema) => _createDLLMFromModelDescription(model, service),
  );
  llmsStoreActions().setServiceLLMs(
    service.id,
    factoryLLMs,
    true,
    false,
    changelog,
  );

  // what the vendor told about the key is stored with the service, as its models are
  llmsStoreActions().setServiceAccessStatus(service.id, accessStatus);

  // the service is now listed with the current model definitions (see llm.client.defs.ts)
  llmsStoreActions().stampServiceDefs(service.id, llmsDefsVersionFor(vendor.id, service.setup));

  // figure out which vendors are actually used and useful
  hasGoogleAnalytics && sendGAEvent('event', 'app_models_updated', {
    app_models_source_id: service.id,
    app_models_source_label: service.label,
    app_models_updated_count: models.length || 0,
    app_models_update_via: changelog.via,
    app_models_vendor_id: vendor.id,
    app_models_vendor_label: vendor.name,
  });

  // return the fetched models
  return { models };
}

const _fallbackInterfaces = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn];

function _createDLLMFromModelDescription(d: ModelDescriptionSchema, service: DModelsService): DLLM {

  // null means unknown context/output tokens
  const contextTokens = d.contextWindow || null;
  const maxOutputTokens = d.maxCompletionTokens || (contextTokens ? Math.round(contextTokens / 2) : null); // fallback to half context window

  // initial (user overridable) response tokens setting: equal to the max, if the max is given, or to 1/8th of the context window (when max is set to 1/2 of context); clamped to cap
  const llmResponseTokens = !maxOutputTokens ? null
    : Math.min(d.maxCompletionTokens ?? Math.round(maxOutputTokens / 4), _INITIAL_RESPONSE_TOKENS_CAP, d.initialResponseTokensCap ?? Infinity);

  const interfaces = d.interfaces?.length ? d.interfaces as DModelInterfaceV1[] : _fallbackInterfaces;


  // DLLM is a fundamental type in our application
  const dllm: DLLM = {

    // this id is Big-AGI specific, not the vendor's
    id: `${service.id}-${_clientIdWithVariant(d.id, d.idVariant)}`,

    // factory properties
    label: d.label,
    created: d.created || 0,
    updated: d.updated || 0,
    ...(d.pubDate && { pubDate: d.pubDate }),
    description: d.description,
    hidden: !!d.hidden,

    // hard properties
    contextTokens,
    maxOutputTokens,
    interfaces,
    benchmark: d.benchmark,
    // pricing?: ..., // set below, since it needs some adaptation

    // parameters system (spec and initial values)
    parameterSpecs: d.parameterSpecs?.length
      ? d.parameterSpecs as DModelParameterSpecAny[] // NOTE: our force cast, assume the server (simple zod type) sent valid specs to the client (TS discriminated type)
      : [],
    initialParameters: {
      llmRef: d.id, // CONST - this is the vendor model id
      llmResponseTokens: llmResponseTokens, // number | null
      ...(interfaces.includes(LLM_IF_NoTemperature) && {
        // `llmTemperature: null` used only as a flag on the models that take none - synonym of having the NoTemperature interface
        llmTemperature: null,
      }),
    },

    // references
    sId: service.id,
    vId: service.vId,

    // user edited properties: not set
    // userLabel: undefined,
    // userHidden: undefined
    // userStarred: undefined,
    // userContextTokens: undefined,
    // userMaxOutputTokens: undefined,
    // userPricing: undefined,
    // userParameters: undefined,

    // clone metadata
    // isUserClone: false,
    // cloneSourceId: undefined,
  };

  // set the pricing
  if (d.chatPrice && typeof d.chatPrice === 'object') {
    // drop the wire-compat cache tag (the server emits it for older clients; not stored) - TODO: delete after 2026-12-03
    const { cache, ...chatPrice } = d.chatPrice;
    const cacheNoTag = cache ? { ...cache } : undefined;
    if (cacheNoTag) delete cacheNoTag.cType;
    dllm.pricing = {
      chat: {
        ...chatPrice,
        ...(cacheNoTag && { cache: cacheNoTag }),
        // compute the free status
        _isFree: isLLMChatPricingFree(d.chatPrice),
      },
    };
  }

  // set other params from spec's initialValues
  if (dllm.parameterSpecs?.length)
    applyModelParameterSpecsInitialValues(dllm.initialParameters, dllm.parameterSpecs, false);

  return dllm;
}


// LLM Clone Creation

/**
 * Creates a clone DLLM object from a source LLM.
 * The clone has its own ID and label but inherits all settings from the source.
 *
 * @param sourceLlm - The source LLM to clone
 * @param cloneLabel - Display label for the clone
 * @param cloneVariant - Variant suffix for the clone ID (will be appended as `::{variant}`)
 * @returns The new DLLM object ready to be added to the store
 */
export function createDLLMUserClone(sourceLlm: DLLM, cloneLabel: string, cloneVariant: string): DLLM {
  const cloneId = getDLLMCloneId(sourceLlm.id, cloneVariant);

  return {
    ...sourceLlm,
    id: cloneId,
    label: cloneLabel,

    // -- Inherited Factory Properties
    // created
    // updated
    // description
    // hidden

    // -- Inherited Hard Properties
    // contextTokens
    // maxOutputTokens
    // interfaces
    // benchmark
    // pricing

    // -- Inherited Parameters
    // parameterSpecs
    // initialParameters

    // references(!)
    // sId
    // vId

    // copy user customizations as the clone's own
    userLabel: undefined, // use the cloneLabel as label directly
    userHidden: sourceLlm.userHidden,
    userStarred: false, // don't auto-star clones
    userContextTokens: sourceLlm.userContextTokens,
    userMaxOutputTokens: sourceLlm.userMaxOutputTokens,
    userPricing: sourceLlm.userPricing ? { ...sourceLlm.userPricing } : undefined,
    userParameters: sourceLlm.userParameters ? { ...sourceLlm.userParameters } : undefined,

    // clone metadata
    isUserClone: true,
    cloneSourceId: sourceLlm.id,
  };
}

/**
 * Creates a custom DLLM for a service: a model the service does not list (e.g. a host with no /v1/models), added by
 * its Model ID. Capabilities are unknown: chat + function calling, no context/output limits, the vendor's default temperature.
 *
 * Persisted shape: `isUserCustom: true` names it; `isUserClone: true` keeps it a user-made model everywhere (kept across
 * listings, removed with the user models, editable Model ID), in this build and in builds that predate the marker.
 * The id is opaque and never derived from the Model ID, which stays editable: `<serviceId>::custom-<nanoid>`.
 */
export function createDLLMUserCustom(service: Pick<DModelsService, 'id' | 'vId'>, label: string, llmRef: string): DLLM {
  return {
    id: `${service.id}::custom-${agiCustomId(10)}` as DLLMId,
    label,
    created: 0,
    updated: 0,
    description: '',
    hidden: false,

    contextTokens: null,
    maxOutputTokens: null,
    interfaces: [..._fallbackInterfaces],
    parameterSpecs: [],
    initialParameters: {
      llmRef,
      llmResponseTokens: null,
      // llmTemperature: unset, as on listed models: not sent, the vendor's default applies
    },

    sId: service.id,
    vId: service.vId,

    isUserClone: true,
    isUserCustom: true,
  };
}

/** The custom model of a service that calls this Model ID, if any: one custom model per Model ID and service. */
export function findDLLMUserCustomByRef(llms: ReadonlyArray<DLLM>, serviceId: DModelsServiceId, llmRef: string): DLLM | undefined {
  return llms.find(llm => llm.sId === serviceId && llm.isUserCustom === true && llm.initialParameters?.llmRef === llmRef);
}

/**
 * Generates the clone ID that would be created for a given source and variant.
 * Useful for checking uniqueness before creating a clone.
 */
export function getDLLMCloneId(sourceId: DLLMId, cloneVariant: string): DLLMId {
  return `${sourceId}::${cloneVariant}` as DLLMId;
}
