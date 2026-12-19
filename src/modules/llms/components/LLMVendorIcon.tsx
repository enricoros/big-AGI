import * as React from 'react';

import type { SvgIconProps } from '@mui/joy';

import type { ModelVendorId } from '../vendors/vendors.registry';

// fallback icon
import { PhRobot } from '~/common/components/icons/phosphor/PhRobot';


// direct imports for all vendor icons - given we use them frequently, we won't consider lazy loading them
import { AlibabaCloudIcon } from '~/common/components/icons/vendors/AlibabaCloudIcon';
import { AnthropicIcon } from '~/common/components/icons/vendors/AnthropicIcon';
import { AzureIcon } from '~/common/components/icons/vendors/AzureIcon';
import { BedrockIcon } from '~/common/components/icons/vendors/BedrockIcon';
import { CerebrasIcon } from '~/common/components/icons/vendors/CerebrasIcon';
import { CohereIcon } from '~/common/components/icons/vendors/CohereIcon';
import { DeepseekIcon } from '~/common/components/icons/vendors/DeepseekIcon';
import { GeminiIcon } from '~/common/components/icons/vendors/GeminiIcon';
import { GroqIcon } from '~/common/components/icons/vendors/GroqIcon';
import { ImagineArtIcon } from '~/common/components/icons/vendors/ImagineArtIcon';
import { LMStudioIcon } from '~/common/components/icons/vendors/LMStudioIcon';
import { LocalAIIcon } from '~/common/components/icons/vendors/LocalAIIcon';
import { MetaAIIcon } from '~/common/components/icons/vendors/MetaAIIcon';
import { MistralIcon } from '~/common/components/icons/vendors/MistralIcon';
import { ModularIcon } from '~/common/components/icons/vendors/ModularIcon';
import { MoonshotIcon } from '~/common/components/icons/vendors/MoonshotIcon';
import { NvidiaIcon } from '~/common/components/icons/vendors/NvidiaIcon';
import { OllamaIcon } from '~/common/components/icons/vendors/OllamaIcon';
import { OpenAIIcon } from '~/common/components/icons/vendors/OpenAIIcon';
import { OpenRouterIcon } from '~/common/components/icons/vendors/OpenRouterIcon';
import { PerplexityIcon } from '~/common/components/icons/vendors/PerplexityIcon';
import { SakanaAIIcon } from '~/common/components/icons/vendors/SakanaAIIcon';
import { TogetherIcon } from '~/common/components/icons/vendors/TogetherIcon';
import { XAIIcon } from '~/common/components/icons/vendors/XAIIcon';
import { ZAIIcon } from '~/common/components/icons/vendors/ZAIIcon';


/**
 * Add to this registry to register a new Vendor Icon.
 *
 * They are used throughout the app and frequently.
 */
// 'imagineart' is image-only (no AI service), but its image engine shows the same mark
const vendorIcons: Record<ModelVendorId | 'imagineart', React.FunctionComponent<SvgIconProps>> = {
  alibaba: AlibabaCloudIcon,
  anthropic: AnthropicIcon,
  azure: AzureIcon,
  bedrock: BedrockIcon,
  cerebras: CerebrasIcon,
  cohere: CohereIcon,
  deepseek: DeepseekIcon,
  googleai: GeminiIcon,
  groq: GroqIcon,
  imagineart: ImagineArtIcon,
  lmstudio: LMStudioIcon,
  localai: LocalAIIcon,
  metaai: MetaAIIcon,
  mistral: MistralIcon,
  modular: ModularIcon,
  moonshot: MoonshotIcon,
  nvidianim: NvidiaIcon,
  ollama: OllamaIcon,
  openai: OpenAIIcon,
  openrouter: OpenRouterIcon,
  perplexity: PerplexityIcon,
  sakanaai: SakanaAIIcon,
  togetherai: TogetherIcon,
  xai: XAIIcon,
  zai: ZAIIcon,
};


/**
 * Get the icon component for a vendor ID
 * @param vendorId - The vendor ID to get the icon for
 * @returns The icon component or undefined if not found
 */
export function llmsGetVendorIcon(vendorId: ModelVendorId | 'imagineart' | undefined): React.FunctionComponent<SvgIconProps> {
  return vendorId ? vendorIcons[vendorId] ?? PhRobot : PhRobot;
}

/**
 * Render a vendor icon with optional props
 * @param vendorId - The vendor ID to render the icon for
 * @param props - Optional SVG icon props to pass to the icon component
 * @returns The rendered icon element or null if vendor not found
 */
export function LLMVendorIcon({ vendorId, ...props }: { vendorId: ModelVendorId | undefined } & SvgIconProps): React.ReactElement {
  const Icon = llmsGetVendorIcon(vendorId);
  return <Icon {...props} />;
}


/**
 * Type guard to check if a vendor has an icon
 * @param vendorId - The vendor ID to check
 * @returns True if the vendor has an icon
 */
export function hasVendorIcon(vendorId: ModelVendorId | undefined): boolean {
  return !!vendorId && !!vendorIcons[vendorId];
}


/**
 * Get all vendor icons as an array
 * @returns Array of {vendorId, Icon} objects
 */
export function getAllVendorIcons(): Array<{ vendorId: ModelVendorId; Icon: React.FunctionComponent<SvgIconProps> }> {
  return Object.entries(vendorIcons).map(([vendorId, Icon]) => ({
    vendorId: vendorId as ModelVendorId,
    Icon,
  }));
}
