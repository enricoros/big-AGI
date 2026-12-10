---
description: Periodic audit - LLM vendor integrations: count and cross-check registry, server backends, model files, and README claims
---

Audit all LLM vendor integrations for consistency across the codebase. Cross-check the three layers
and report discrepancies against README claims.

## Sources of truth (read all in parallel)

1. **Vendor Registry** (UI-facing, authoritative count): `src/modules/llms/vendors/vendors.registry.ts`
   - Count entries in `ModelVendorId` union type
   - Count entries in `MODEL_VENDOR_REGISTRY` object
   - These should match

2. **Vendor UI directories**: glob `src/modules/llms/vendors/*/`
   - Each dir = a vendor with UI setup component
   - Should 1:1 match registry entries

3. **Server protocol directories**: `src/modules/llms/server/*/`
   - Native protocol implementations (anthropic, bedrock, gemini, ollama, openai)
   - These are the distinct API protocols; openai/ hosts all OpenAI-compatible vendors; `gen/` holds generated defs, not a protocol

4. **OpenAI-compatible model definitions**: glob `src/modules/llms/server/openai/models/*.models.ts`
   - Each file defines models for one vendor/backend
   - Some are "dynamic" backends (not in registry) - used by aggregator vendors like OpenRouter

5. **README vendor table**: `README.md` lines containing vendor names in the "AI Models & Vendors" section

## Audit steps

### Step 1: Count and list

For each source above, extract the list of vendor names/IDs. Present as a table:

| Vendor | Registry | UI Dir | Model File | Server Protocol | README |
|--------|----------|--------|------------|-----------------|--------|

Mark each cell with the vendor ID or "-" if absent.

### Step 2: Identify discrepancies

Flag:
- **Registry vs UI dirs**: any vendor in one but not the other
- **Registry vs model files**: model files without registry entries are "dynamic backends" - list them separately
- **README vs Registry**: vendors claimed in README but missing from registry, or registry vendors missing from README
- **README count claim**: README says "20+ LLM Services" - compare against actual registry count

### Step 3: Check speech/TTS vendors separately

Glob `src/modules/speex/vendors/*.vendor.ts` and cross-check against README speech services list.

### Step 4: Check additional integrations

Verify these README claims against actual code:
- Web Browse: Browserless, Puppeteer (check `src/modules/browse/`)
- Web Search: Google CSE (check `src/modules/google/`)
- Image services: check `src/modules/t2i/`

### Step 5: Report

Present:
1. **Vendor count summary**: registered (registry) vs total backends (model files) vs README claim
2. **Discrepancy list**: anything out of sync
3. **Suggested README updates**: if counts or vendor lists need updating