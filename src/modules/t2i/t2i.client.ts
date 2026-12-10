import * as React from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { AixParts_InlineImagePart } from '~/modules/aix/server/api/aix.wiretypes';

import { addDBImageAsset, DBlobAssetId, DBlobDBScopeId, getImageAsset } from '~/common/stores/blob/dblobs-portability';
import { nanoidToUuidV4 } from '~/common/util/idUtils';

import type { CapabilityTextToImage, TextToImageProvider } from '~/common/components/useCapabilities';
import { convert_Base64WithMimeType_To_Blob } from '~/common/util/blobUtils';
import { createDMessageDataRefDBlob, createZyncAssetReferenceContentFragment, DMessageContentFragment } from '~/common/stores/chat/chat.fragments';
import { llmsStoreState, useModelsStore } from '~/common/stores/llms/store-llms';

// IMPORTANT: Import TYPE (!)
import type { T2iCreateImageOutput } from './protocol/imageGenerate.wiretypes';
import type { DT2IEngineAny, DT2IEngineId, T2iGenerateOptions, T2IImageTask } from './t2i.types';
import { t2iAreCredentialsValid, t2iFindEngineById, useT2IStore } from './store-module-t2i';
import { t2iEngineIsDirect, t2iImageGenerateForEngine, t2iImageTaskForEngine } from './t2i.client.imageGenerate';
import { t2iEngineGeneratorName, t2iFindVendor, t2iListVendors } from './vendors/vendors.registry';


// Capabilities API - used by Settings, and whomever wants to check if this is available

export function useCapabilityTextToImage(): CapabilityTextToImage {

  // external state - engine instances, and the LLM models (for the 'configured' state of linked engines)
  const { engines, activeEngineId } = useT2IStore(useShallow(({ engines, activeEngineId }) => ({ engines, activeEngineId })));
  // stable signature: only re-render when the set of services-with-models changes, not on every llms edit
  const servicesWithModels = useModelsStore(useShallow(state => state.sources.filter(s => state.llms.some(m => m.sId === s.id)).map(s => s.id)));


  // memo

  const { mayWork, mayEdit, providers, activeProvider } = React.useMemo(() => {
    const providers = _getTextToImageProviders(engines, servicesWithModels);
    const activeProvider = _resolveActiveT2IProvider(activeEngineId, providers);
    const mayWork = providers.some(p => p.configured);
    const activeEngine = activeProvider ? engines[activeProvider.providerId] ?? null : null;
    const mayEdit = !!activeEngine && (activeEngine.vendorType === 't2i-openai' /* every GPT Image model edits */ || activeEngine.vendorType === 't2i-googleai');
    return {
      mayWork,
      mayEdit,
      providers,
      activeProvider,
    };
  }, [activeEngineId, engines, servicesWithModels]);


  return {
    mayWork,
    mayEdit,
    providers,
    activeProviderId: activeProvider?.providerId || null,
    setActiveProviderId: useT2IStore.getState().setActiveEngineId,
  };
}

/**
 * The image tasks (e.g. upscale) an image of this size can take, and the engine that runs them: the active engine when
 * it offers any, else the first configured one that does. Run one with t2iImageTaskContentFragment.
 * - null: the engines that take tasks offer none for this image.
 * - `engineId: null`: no configured engine takes tasks; `vendorNames` are the vendors whose engines do.
 */
export function useT2IImageTasks(width: number | undefined, height: number | undefined, bytes: number | undefined): { engineId: DT2IEngineId, tasks: T2IImageTask[] } | { engineId: null, vendorNames: string[] } | null {
  const { providers, activeProviderId } = useCapabilityTextToImage();
  return React.useMemo(() => {
    const configured = providers.filter(p => p.configured);
    const active = configured.find(p => p.providerId === activeProviderId);
    let hasTaskEngine = false;
    for (const { providerId: engineId } of active ? [active, ...configured] : configured) {
      const engine = t2iFindEngineById(engineId);
      const tasks = engine && t2iFindVendor(engine.vendorType)?.imageTasks?.(engine as never, { width, height, bytes }, t2iEngineIsDirect(engine));
      if (tasks?.length) return { engineId, tasks };
      if (tasks) hasTaskEngine = true;
    }
    return hasTaskEngine ? null : { engineId: null, vendorNames: t2iListVendors().filter(vendor => vendor.imageTasks).map(vendor => vendor.name) };
  }, [activeProviderId, bytes, height, providers, width]);
}


// T2I API

export function getActiveTextToImageProviderOrThrow() {

  // get the engines and resolve the active provider using the same pure functions as the hook
  const { engines, activeEngineId } = useT2IStore.getState();
  const { llms, sources } = llmsStoreState();
  const servicesWithModels = sources.filter(s => llms.some(m => m.sId === s.id)).map(s => s.id);
  const providers = _getTextToImageProviders(engines, servicesWithModels);
  const activeProvider = _resolveActiveT2IProvider(activeEngineId, providers);

  if (!activeProvider)
    throw new Error('No Text-to-Image providers are configured');
  if (!activeProvider.configured) // e.g. an engine just added, still without its key
    throw new Error(`${activeProvider.label} is not ready: complete its setup, or pick another engine`);

  return activeProvider;
}

/**
 * Low-level T2I generation that returns raw image outputs (base64 + metadata)
 * - NOTE: MINIMIZE - the app wants to use the other version, instead, which creates the DBlob/Assets directly
 */
export async function t2iGenerateImagesOrThrow(
  provider: TextToImageProvider | null, // null: auto-detect active provider
  prompt: string,
  aixInlineImageParts: AixParts_InlineImagePart[],
  count: number,
  options: T2iGenerateOptions,
): Promise<T2iCreateImageOutput[]> {

  // use the active provider if null
  if (!provider)
    provider = getActiveTextToImageProviderOrThrow();

  // resolve the engine instance behind the provider (providerId = engineId)
  const engine = t2iFindEngineById(provider.providerId);
  if (!engine)
    throw new Error('The selected image engine is no longer available');

  return await t2iImageGenerateForEngine(engine, prompt, aixInlineImageParts, count, options);
}

/**
 * Generate image content fragments using the provided TextToImageProvider
 * If t2iprovider is null, the active provider will be used
 */
export async function t2iGenerateImageContentFragments(
  t2iProvider: TextToImageProvider | null,
  prompt: string,
  aixInlineImageParts: AixParts_InlineImagePart[],
  count: number,
  scopeId: DBlobDBScopeId,
  options: T2iGenerateOptions,
): Promise<DMessageContentFragment[]> {

  // T2I: Generate using low-level function
  const generatedImages = await t2iGenerateImagesOrThrow(t2iProvider, prompt, aixInlineImageParts, count, options);
  if (!generatedImages?.length)
    throw new Error('No image generated');

  return _storeImagesAsContentFragments(generatedImages, prompt, scopeId);
}

/**
 * Runs an image task (IT2IVendor.imageTasks, e.g. upscale) on a stored image, and stores the image it returns under
 * the label of its source, with no prompt: none was sent.
 */
export async function t2iImageTaskContentFragment(
  engineId: DT2IEngineId,
  imageTask: T2IImageTask,
  dblobAssetId: DBlobAssetId,
  scopeId: DBlobDBScopeId,
  abortSignal: AbortSignal | undefined,
): Promise<DMessageContentFragment> {
  const engine = t2iFindEngineById(engineId);
  if (!engine)
    throw new Error('The selected image engine is no longer available');
  const source = await getImageAsset(dblobAssetId);
  if (!source)
    throw new Error('The image is missing');

  const image = await t2iImageTaskForEngine(engine, imageTask, { pt: 'inline_image', mimeType: source.data.mimeType, base64: source.data.base64 }, abortSignal);
  return (await _storeImagesAsContentFragments([image], source.label, scopeId))[0];
}

/**
 * Stores images as assets, and returns their content fragments. The label is what was asked (the prompt), or for an
 * image made from another, the label of that one. The image's own text is saved as its prompt: none, for a task.
 */
async function _storeImagesAsContentFragments(generatedImages: T2iCreateImageOutput[], label: string, scopeId: DBlobDBScopeId): Promise<DMessageContentFragment[]> {

  const imageFragments: DMessageContentFragment[] = [];
  for (const _i of generatedImages) {

    // base64 -> blob conversion
    const imageBlob = await convert_Base64WithMimeType_To_Blob(_i.base64Data, _i.mimeType, 't2iGenerateImageContentFragments');

    // NOTE: no resize/type conversion, store as-is

    // add the image to the DBlobs DB
    // FIXME: [ASSET] use the Asset Store
    const dblobAssetId = await addDBImageAsset(scopeId, imageBlob, {
      label,
      metadata: {
        width: _i.width || 0,
        height: _i.height || 0,
        // description: '',
        // inputTokens: _i.inputTokens,
        // outputTokens: _i.outputTokens,
      },
      origin: {
        ot: 'generated',
        source: 'ai-text-to-image',
        generatorName: _i.generatorName,
        prompt: _i.altText,
        parameters: _i.parameters,
        generatedAt: _i.generatedAt,
      },
    });

    // Create a Zync Image Asset Reference *Content* fragment, as this is image content from the LLM
    const imageText = _i.altText || label; // its own text (a revised prompt, a description) if it has one, else the label
    const zyncImageAssetFragmentWithLegacy = createZyncAssetReferenceContentFragment(
      nanoidToUuidV4(dblobAssetId, 'convert-dblob-to-dasset'),
      imageText,
      'image',
      {
        pt: 'image_ref' as const,
        dataRef: createDMessageDataRefDBlob(dblobAssetId, imageBlob.type, imageBlob.size),
        ...(imageText ? { altText: imageText } : {}),
        ...(_i.width ? { width: _i.width } : {}),
        ...(_i.height ? { height: _i.height } : {}),
      },
    );

    imageFragments.push(zyncImageAssetFragmentWithLegacy);
  }
  return imageFragments;
}


/// Private

/**
 * Build the TextToImageProvider view over the engine instances.
 * providerId is the engineId - the provider list is a UI/capability projection of the engines.
 */
function _getTextToImageProviders(engines: Record<DT2IEngineId, DT2IEngineAny>, servicesWithModels: ReadonlyArray<string>): TextToImageProvider[] {
  const providers: TextToImageProvider[] = [];

  for (const engineId in engines) {
    const engine = engines[engineId];
    if (engine.isDeleted) continue;

    const vendor = t2iFindVendor(engine.vendorType);
    if (!vendor) continue; // a vendor this build does not know (a newer build's engine): kept in the store, not listed

    const serviceId = engine.credentials.type === 'llms-service' ? engine.credentials.serviceId : undefined;

    providers.push({
      providerId: engine.engineId,
      modelServiceId: serviceId,
      vendor: vendor.llmVendorId,
      priority: vendor.priority,
      label: engine.label,
      painter: t2iEngineGeneratorName(engine), // recognized by t2iIsPainterName
      description: vendor.description,
      // configured: credentials resolve AND the linked service has models loaded
      configured: t2iAreCredentialsValid(engine) && (!serviceId || servicesWithModels.includes(serviceId)),
    });
  }

  // Sort providers by vendor priority (then by label for deterministic ordering)
  return providers.sort((a, b) => {
    const priorityA = a.priority ?? 999;
    const priorityB = b.priority ?? 999;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return a.label.localeCompare(b.label);
  });
}

function _resolveActiveT2IProvider(userSelectedId: string | null, prioritizedProviders: TextToImageProvider[]): TextToImageProvider | null {

  // if user explicitly chose an engine, respect the choice (even if currently unconfigured)
  if (userSelectedId) {
    const chosen = prioritizedProviders.find(p => p.providerId === userSelectedId);
    if (chosen) return chosen;
  }

  return t2iAutoProvider(prioritizedProviders);
}

/**
 * Auto: the highest priority configured provider (providers come sorted), falling back to any provider so the
 * configuration UI keeps a focus.
 */
export function t2iAutoProvider(prioritizedProviders: TextToImageProvider[]): TextToImageProvider | null {
  return prioritizedProviders.find(p => p.configured) || prioritizedProviders[0] || null;
}
