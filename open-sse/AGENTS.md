# open-sse

The SSE engine routes requests to configured compatible endpoints. The application resolves the provider prefix, model, and connection before it calls the engine.

## Request flow

- `handlers/chatCore.js` prepares the request, selects the executor, translates the reply, and handles streaming or JSON output.
- `executors/default.js` builds upstream requests for OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages. `executors/base.js` handles fetch and retries.
- `handlers/embeddingsCore.js` handles configured embedding endpoints.
- `translator/index.js` selects the request and response translators. Compatible requests can pass through in their original format.
- `services/accountFallback.js` tracks connection availability. `services/combo.js` tries eligible models in fallback order.
- `providers/capabilities.js` supplies model metadata for context and request handling. Configured connections determine which models appear in the catalog.

## Translator changes

Use the enums under `translator/schema/` and reuse the shared logic under `translator/concerns/`. Translators register via `register(from, to, requestFn, responseFn)`. Load them in `translator/index.js`.

OpenAI is the intermediate format for conversions that need two steps. Test reasoning blocks, tool IDs and ordering, image URLs, and system messages when changing a conversion.
