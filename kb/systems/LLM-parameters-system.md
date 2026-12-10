# LLM Parameters System

This document describes how parameters flow through Big-AGI's LLM parameters system, from definition to API invocation.

## System Overview

The LLM parameters system operates across five layers that transform parameters from global definitions to vendor-specific API calls. Each layer serves a specific purpose in the parameter resolution pipeline.

## Parameter Flow Architecture

### Layer 1: Parameter Registry
**File**: `src/common/stores/llms/llms.parameters.ts`

The `DModelParameterRegistry` defines all available parameters with their constraints and metadata. Each parameter includes type information, validation rules, and default behavior.

**Default Value System**: The registry supports multiple default mechanisms:
- `nullable` - Parameters that can be explicitly null to skip API transmission
- `initialValue` - Parameter's base default (e.g., `llmVndOaiRestoreMarkdown: true`)

### Layer 2: Model Specifications
**File**: `src/modules/llms/server/llm.server.types.ts`

Models declare which parameters they support through `parameterSpecs` arrays. Each spec can override registry defaults:

```typescript
parameterSpecs: [
  { paramId: 'llmVndAntThinkingBudget', initialValue: 1024 }, // Override default
  { paramId: 'llmVndGeminiThinkingBudget', rangeOverride: [0, 8192] }, // Custom range
]
```

**Parameter Visibility**: The `hidden` flag removes parameters from the UI while keeping them functional. Models can also mark parameters as `required`.

### Layer 3: Client Configuration

The system provides two UI configurators with different scopes:

#### Full Model Configuration Dialog
**File**: `src/modules/llms/models-modal/LLMParametersEditor.tsx`
Shows all non-hidden parameters from model's `parameterSpecs`. Used in the models modal for complete configuration.

#### ChatPanel Quick Controls
**File**: `src/apps/chat/components/layout-panel/ChatPanelModelParameters.tsx`
Shows only parameters that are:
- In model's `parameterSpecs`
- Listed in `_interestingParameters` array
- Not marked as `hidden`

**Value Resolution**: Both UIs use `getAllModelParameterValues()` to merge:
1. **Fallback values** - Implicit parameters get their `LLMImplicitParametersRuntimeFallback` values (`llmResponseTokens`; temperature has none)
2. **Initial values** - Model's `initialParameters` (populated during model creation)
3. **User values** - User's `userParameters` (highest priority)

### Layer 4: AIX Translation
**File**: `src/modules/aix/client/aix.client.ts`

The AIX client transforms DLLM parameters to wire protocol format. This layer handles parameter precedence rules and name transformations.

**Client Options**: one resolution gives the values of a request, last wins: the model's values, with `llmUserParametersReplacement` (a persona or chat configuration) replacing `userParameters` whole; then `llmParamsWrite`, per-call writes of single values that never change `llmRef`. The same values build the wire model and price the reply.

### Layer 5: Vendor Adaptation
**Files**: `src/modules/aix/server/dispatch/chatGenerate/adapters/*.ts`

Server-side adapters translate AIX parameters to vendor APIs. Each vendor may interpret parameters differently:

- **OpenAI Chat Completions**: `reasoningEffort` -> `reasoning_effort`. GPT-6 there: `max` 400s, and function tools need effort `none` (Sol, Luna) or fail at any effort (Astra)
- **Perplexity**: Reuses OpenAI parameter format
- **OpenAI Responses API**: Maps to structured reasoning config with additional logic (`reasoning.effort`, `summary`, `context: 'all_turns'` on gpt-5.4+, `mode`, `service_tier`; see `kb/modules/LLM-openai-responses.md`)

## Parameter Initialization Process

When a model is loaded:

1. **Model Creation**: `_createDLLMFromModelDescription()` creates the DLLM with empty `initialParameters`
2. **Initial Value Application**: `applyModelParameterSpecsInitialValues()` populates initial values from:
   - Model spec `initialValue` (highest priority)
   - Registry `initialValue` (fallback)
3. **Runtime Resolution**: `getAllModelParameterValues()` creates final parameter set:
   - Required fallbacks (for missing required parameters)
   - Initial parameters (model defaults)
   - User parameters (user overrides)

## Special Parameter Behaviors

**Hidden Parameters**: Parameters like `llmRef` are marked `hidden: true` in the registry and never appear in the UI, but remain functional for system use.

**Nullable Parameters**: Parameters with `nullable` configuration can be explicitly set to `null` to prevent transmission to the API, distinct from being undefined.

**Temperature**: `llmTemperature` has three states. A number is sent, unless a rule drops it (Anthropic thinking on, a top-p in its place). Unset, nothing is sent and the vendor's default applies: this is what a listed model starts with, as no model definition names a temperature. `null` is also not sent, and is what the listing writes for the models that take no temperature: those carry `LLM_IF_NoTemperature`, which locks the control and drops any value when the request is built, the user's or a per-call write (OpenAI effort 'none' lifts both, see Parameter Interactions). Stored models can still hold a 0.5 that earlier versions wrote: a listing replaces it, and a user's duplicate of a model, which is never listed again, keeps it. On the AIX wire the model's `temperature` is a number, `null` (written by that gate) or absent (not set): adapters treat the last two alike, clients send either, and the schema accepts both.

**Output limit**: `llmResponseTokens` is a number, sent as the limit, or `null`, not sent. A listed model starts at its declared maximum, or at a quarter of its ceiling when none is declared (the ceiling is then half the context), and at 128,000 at most: a listing lowers that cap with `initialResponseTokensCap`. OpenRouter's listing sets it to 65,536, as a limit sent there is priced against the balance before the request runs (HTTP 402 when it does not fit) and held while it runs. The ceiling is not lowered: the user can raise the limit to it. Stored models hold what their last listing wrote: a listing replaces it and keeps the user's own value.

**Range Overrides**: Models can override parameter ranges (e.g., different Gemini models support different thinking budget ranges).

**Parameter Interactions**: The UI implements business logic like disabling web search when reasoning effort is 'minimal' (GPT-5.0 and earlier; GPT-5.6 and GPT-6 reject 'minimal'), and unlocking temperature on OpenAI reasoning models at effort 'none'.

## Type Safety Mechanisms

The system maintains type safety through:
- `DModelParameterId` union from registry keys
- `DModelParameterValue<T>` conditional types for values
- `DModelParameterSpecAny` interfaces for specifications
- Runtime validation via Zod schemas at API boundaries

## Model Variant Pattern

Some vendors use model variants to enable features, for instance:
- **Anthropic**: Creates separate `idVariant: 'thinking'` entries forcing value of hidden parameters
- **Google/OpenAI**: Parameters directly on base models

## Migration and Compatibility

The architecture supports parameter evolution:
- **Precedence Rules**: Newer parameters take priority during AIX translation
- **Graceful Degradation**: Unknown parameters log warnings but don't break functionality

## Key Implementation Files

- **Registry**: `src/common/stores/llms/llms.parameters.ts`
- **Specifications**: `src/modules/llms/server/llm.server.types.ts`
- **UI Controls**: `src/modules/llms/models-modal/LLMParametersEditor.tsx`
- **AIX Translation**: `src/modules/aix/client/aix.client.ts`
- **Wire Types**: `src/modules/aix/server/api/aix.wiretypes.ts`
- **Vendor Adapters**: `src/modules/aix/server/dispatch/chatGenerate/adapters/*.ts`
