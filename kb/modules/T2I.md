# T2I - Image Generation

The module layout, engines, their settings, the image protocol and the saved data. Code: `src/modules/t2i/`.

## Layout

- Root: the public API (`t2i.client`), the engine runner behind it (`t2i.client.imageGenerate`), the types and the
  store.
- `protocol/`: the request code. It runs on both sides: under the server route, and in the browser on the direct
  path. Server-only code does not belong in it.
- `server/`: server only. Today, the route.
- `vendors/`: the vendor interface and registry, and one folder per image family (`gptimage` holds OpenAI and
  Azure): its vendors, its models file (what the family has of: catalog, Auto values, labels, pricing) and its
  settings panel. `vendors.painters` recognizes the names the vendors give their images: a leaf, since message
  rendering imports it.
- `components/`: the Settings screens.
- Names start with the narrowest subject their place does not already say: `t2i` at the root and on what leaves
  the module, the family in its folder, `imageGenerate` in `protocol/` and `server/`. Subject first, then the verb.

## Engines

- An engine is a vendor, credentials and settings, saved in `app-module-t2i`. Vendors: `t2i-openai`, `t2i-azure`,
  `t2i-localai`, `t2i-openrouter`, `t2i-googleai`; each names its AI service vendor (`llmVendorId`), which supplies
  auto-links, icons and `TextToImageProvider.vendor`.
- Credentials:
  - `llms-service`: auto-linked to a configured AI service of the vendor. The sync with the AI services creates,
    restores and soft-deletes these engines.
  - `api-key`: an own key, added with '+ Add' in Settings (OpenAI, Gemini, OpenRouter, LocalAI; LocalAI needs the
    host, not the key). Hard delete.
  - `none`: declared for system-provided engines; no vendor uses it on main.
- The active engine is the user's pin (`activeEngineId`), or Auto when null: the configured engine of the highest
  vendor priority. Settings lists Auto first, showing the engine it resolves to.

## Settings

- Typed by the engine's vendor, with no tag of their own. Every field is optional: unset is Auto, filled in per
  request (`GPT_IMAGE_AUTO`, `LOCALAI_IMAGE_AUTO`; Gemini: the service's first image model, with ratio, size and
  background left to the model; OpenRouter: the first curated model).
- A saved profile holds only real picks: a pick set back to Auto leaves no key, and Reset stores `{}`.
- A model pick that its vendor's catalog no longer lists resolves as Auto (`GPT_IMAGE_MODELS`, per vendor).
- Gemini options follow the model: the engine reads each image model's aspect ratios and sizes from its model
  definition, shows only what the resolved model takes, and drops a saved pick the model lacks at request time.
  Background (transparent, opaque) is Nano Banana 3 only and an engine setting only: the other models 400 on it, and
  in chat a prompt that asks for a transparent background gets one without it.

## Image protocol

- `protocol/`: one request per vendor API (`api`: `openai` for GPT Image, `localai`, `openrouter`, `gemini`).
  `access` is that vendor's AI service access schema, reused as is.
- `imageGenerate.core` runs on the server route `t2i.imageGenerate`, which sends heartbeats while the vendor works,
  and in the browser on the direct path. `access.clientSideFetch` decides between them.
- Access: a linked engine uses its service's transport access, so Direct Connection on the service means direct. An
  own key builds the same access through the vendor's `getTransportAccess` with `csf: true`: always direct.
- Requests per batch: GPT Image and LocalAI up to 10 images each, OpenRouter and Gemini one each.
- CORS: the `csf-cors-checker` t2i rows pass the preflight and error path for the OpenAI (generations and edits),
  Gemini and OpenRouter image endpoints (2026-12-04).
- Image tasks (`T2IImageTask`): an engine works on one stored image and returns a new one, inserted after its source.
  Not a generation: no prompt, no count, none of the engine's settings; it shares the engine's access, the route
  (server or direct) and the store step. A vendor lists the tasks it offers for an image (`IT2IVendor.imageTasks`,
  each with its menu label); the image viewer shows them as 'Enhance', from the active engine when it offers any, else
  the first configured one that does. `t2iImageTaskContentFragment` runs one and stores the result under the label of
  its source, with no prompt, so Recreate is not offered on it. Closing the viewer aborts a running task.
  - Without a configured engine that takes tasks, the menu has one entry, 'Add a <vendor> engine' (the vendors that
    have tasks), which opens the image settings: the same way Draw and Speak lead to theirs. With such an engine
    and nothing to offer for the image (too large, or already at the largest size) there is no button.
  - Offered on the images of a message: the ones a model made, and the attached ones. From an attachment the new
    image is an attachment too, with the title of its source; like every attachment it is sent as stored on
    later turns (a 2K upscale is 3.4 MB, a 4K one 11 MB).
  - Gemini, `upscale` (Nano Banana 3, `generationConfig.task`): the same image at 2K, 4K or 8K; the prompt is not
    sent. A 1K image grows 2x at 2K and 4x at 4K; 8K takes a 2K image or larger (a 1K one 400s).
    - Limits: the source is at most 3 MB through the server route (4.5 MB request) and 14 MB direct; 8K is direct
      only (a 41 MB answer).
    - Measured 2026-12-09: 2K in 13 s, 4K in 17 s (11 MB), 8K in 38 s.
- The engine Test in Settings generates as the engine does (its settings, server route or direct), with the context
  `settings-engine-test`; only the prompt can be changed for it. A test lives in the React Query cache under what it
  sends (engine, credentials, the resolved requests of `t2iImageGenerateRequests`), so Auto and a pick of what Auto
  uses are one test. A started one is never cancelled, since the image is paid for either way, and going back to a
  tested setup shows it still running, or its result. A result is dropped 5 minutes after its setup was last on
  screen. The image is a data URL: nothing to revoke.

## Saved data

- `app-module-t2i` v4: v3 vendor ids gained the `t2i-` prefix and every profile reset to `{}`, its `dialect` tag gone.
  Engine ids, labels, credentials and the pin are kept; an engine of a v3 vendor that is gone is dropped. Before v2:
  reset.
- Export puts the store in the credentials group ('Image services and keys'); importing an older file migrates it.
- A build older than v4 lists none of the `t2i-*` engines but keeps them, and writes the data back as v3: the v4 step
  leaves engines with a `t2i-` id alone, so the next newer build finds them intact. That includes engines of a vendor
  this build does not know (added by a newer build): kept in the store, not listed.

## Gaps

- Nano Banana 3 also makes layers, layered SVG and masked edits; none has a control. Layers work from a prompt alone.
  SVG has no home: stored images are PNG, JPEG or WebP. An image as a layered SVG (`imageConfig.task: 'SVG_LAYERING'`,
  the image alone in; an SVG part and a PNG rendering of it out, in 54-85 s, 5-7 MB of SVG from a 1K image; measured
  2026-12-09) is not offered: the SVG names web fonts by `@import`, which an SVG shown as an image cannot load, so it
  needs a stored vector form next to its rendering.
- Image tasks are offered on the images of a message only: the composer's attachment drafts and the Draw gallery do
  not show them.
- LocalAI's model is free text; the server's model gallery is not listed.
- Azure engines are linked only.
- An own-key engine cannot go through the server: for a host only the server can reach, or one that refuses
  browser calls, link an AI service instead.
- Linked Azure and LocalAI engines go direct when their service has Direct Connection on; the CORS checker cannot
  cover hosts that are the user's own.
