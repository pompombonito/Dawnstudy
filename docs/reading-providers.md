# Optional reading services and additional providers

## Model review

Reviewed December 13, 2026. The public API lists configured models. The provider catalogs describe capabilities. Neither confirms spare account quota or a successful generation with the deployment key. The following choices use the project quota snapshot and provider documentation. Quotas can change.

| Provider | Default behavior and reasons |
| --- | --- |
| Ollama | Keep the existing configured local model first. No new download or tag change. |
| Gemini | Prefer 3.5 and 3.1 Flash-Lite for routine batches. The supplied dashboard shows 500 daily requests each. [Gemini 4 Hydrogen](https://aistudio.google.com/docs/whats-new-gemini-4-hydrogen) supports structured outputs, video and low thinking. Its 20 daily requests make it a useful fallback. Keep 3.8 Flash, 3.6 Flash, 3 Flash Preview and 2.5 Flash-Lite for their nonzero allowances. Google restricts 2.5 Flash-Lite access and lists May 7, 2027 for 3.1 Flash-Lite shutdown. The [deprecation schedule](https://aistudio.google.com/docs/deprecations) says 2.5 Flash requests already route to 3.5 Flash-Lite, so saved selections use that ID directly. |
| Gemma on Google | [Gemma 4 31B and 26B A4B](https://gemma.ai/deployment/gemini-api/) use the existing Gemini key. Both have [free access](https://aistudio.google.com/docs/pricing#gemma-4) and substantially more daily requests in this project. Their 16K TPM allowance warrants smaller batches. The app uses minimal thinking, includes the JSON contract and validates the result. These routes are independent of OpenRouter. |
| Groq | Keep GPT-OSS 120B and 20B plus Qwen 3.8 27B. The [catalog](https://console.groq.com/docs/models) lists other general models as enterprise offerings. Speech and moderation models cannot replace a quiz generator. |
| Z.ai | Keep the three [free Flash models](https://docs.z.ai/guides/overview/pricing) including 4.6V for vision. GLM-5.3-Flash has input and output charges. |
| OpenRouter | Add [Nemotron 3.5 Super VL](https://openrouter.ai/nvidia/nemotron-3.5-super-vl:free) and [Muse Ember 1.1](https://openrouter.ai/meta/muse-ember-1.1:free) using explicit free IDs. Both advertise structured output and images in the [catalog](https://openrouter.ai/api/v1/models). Keep the two Gemma 4 free routes with JSON mode. The free router previously returned empty length-limited replies, so the default list uses named routes. These share account limits. |
| Mistral | [Free mode excludes API calls](https://docs.mistral.ai/admin/billing-usage/usage-limits). Existing Mistral routes and [Large 4](https://docs.mistral.ai/models/mistral-large-4-0) require explicit configuration. Review billing first. [Medium 3.5](https://docs.mistral.ai/models) is deprecated with retirement scheduled for April 30, 2027. |

The default catalog excludes Google models with no quota, specialized live/audio/image services and the Antigravity managed agent. The agent and `openrouter:openrouter/free` remain available by explicit configuration. To use Mistral Large 4 on an eligible plan, include `mistral:mistral-large-4-0` in the server allowlist. A provider key alone does not opt in these routes.

### Request budgets

The server tracks separate [Google request and input-token limits](https://ai.google.dev/gemini-api/docs/rate-limits) for each model in [gemini_capacity.py](../backend/gemini_capacity.py). These settings reflect the supplied project dashboard. Update them if the project tier changes. Reservations are shared by concurrent generation jobs, including video reads. A rolling minute uses estimated input until Google returns usage. A video URL has unknown duration, so a single read may still exceed its estimate. A structured daily exhaustion response blocks the affected quota until Pacific midnight. The counters are local to one process and reset on restart. Other deployments and external calls can consume the same project quota.

On routine fallback from Ollama or Gemini, the two Flash-Lite models and both Gemma routes run before the 20-request daily models. An explicit first choice still takes priority. Flashes can group up to 16 or 20 items with more source sections. Gemma keeps batches of four. Validation still checks the full question history and source evidence. Rejected cards leave a gap for the next batch. Imported questions keep their original wording and supplied explanations.

Leave `AI_MODEL_ORDER` blank for the maintained defaults. The two exact former presets from Render and the example environment file migrate automatically. A custom list retains its membership, with the 2.5 Flash alias updated and configured Ollama prepended. See `GEMINI_FALLBACK_ORDER` and `DEFAULT_MODEL_ORDER` in [the backend](../backend/main.py) for the current order. There are no startup catalog calls. Keep the project on free plans if charges must be avoided. A free-tier model can still be billable on a paid account.

## Local Ollama setup

`qwen3:4b` is the documented Dawnstudy default for Ollama. A 4B quantized model is a starting point for the RTX 3050 Ti / 16 GB laptop, not a guarantee of inference speed; keep local concurrency at one and monitor `ollama ps`/VRAM before changing it. Render cannot reach a laptop's loopback interface. Without a domain, the Windows guide describes a temporary Cloudflare Quick Tunnel through a shared-secret, loopback-only proxy (`OLLAMA_API_KEY`); its hostname rotates and it is for testing, not reliable production. A stable named Tunnel requires a domain you control and should use Cloudflare Access Service Auth. Credentials are sent only in server-side request headers, never model URLs or client code. See the [Windows setup guide](../ollama-server/README.md).

The API currently accepts six active generation jobs and runs two generation workers. The local semaphore defaults to one request; another worker that finds Ollama busy falls through to its next provider rather than waiting on a GPU queue. The maximum setting is 10 for future hardware but should not be raised on the laptop without measured headroom.

## SMRY

Create a key in the [SMRY developer console](https://smry.ai/mcp-api-cli?view=keys), then set `SMRY_API_KEY` in **Render → Dawnstudy API service → Environment**. Do not put it in a `NEXT_PUBLIC_` variable, commit it, or paste it into a chat. Locally, set it in the backend process environment.

Dawnstudy uses the documented `POST https://api.smry.ai/v1/articles/extract` as an optional fallback when a publicly accessible webpage returns too little initial HTML text. It reads extracted source text, not a summary. A missing key leaves the existing reader in place; a timeout, quota error, malformed response, or incomplete extraction does not produce invented material. Login walls remain rejected. The integration never saves an article to the owner's SMRY library.

SMRY is a reading service, not an additional quiz-generation model. Its [API contract](https://api.smry.ai/openapi.json) also supports saved library text and original-file uploads. The [library guide](https://smry.ai/docs/guides/library.md) documents a 25 MB cap for files parsed as text, including PDFs. It does not document source page coordinates, highlight-answer preservation, or extracted figure associations, so Dawnstudy keeps its own PDF/questionnaire pipeline for those tasks. This integration does not send uploaded student files to SMRY or claim to fix PDF OCR through it. Private library lookup is not exposed through the app owner's shared key.

SMRY [Free access](https://smry.ai/pricing) includes personal API access; actual account quotas are available through `GET /v1/me`. The key has not been live-tested until it is configured on Render.

## Optional additional providers

Cloudflare Workers AI, Vercel AI Gateway, and Typhoon are wired into generation alongside Groq, Gemini, Z.ai, Mistral, and OpenRouter. Their models join selection and fallback only when the corresponding server-side credentials are configured and their model IDs are added to `AI_MODEL_ORDER`. No key is sent to the browser. Extra keys belonging to one account do not create extra quota.

Set these in **Render → Dawnstudy API service → Environment**:

| Environment variable | Value |
| --- | --- |
| `SMRY_API_KEY` | Optional SMRY public article reading key |
| `CLOUDFLARE_API_TOKEN` | Token with Workers AI access |
| `CLOUDFLARE_ACCOUNT_ID` | The matching 32-character hexadecimal Account ID; this is not an API key |
| `VERCEL_AI_GATEWAY_API_KEY` | Vercel AI Gateway key; existing `AI_GATEWAY_API_KEY` is accepted when the primary name is blank |
| `TYPHOON_API_KEY` | Typhoon key for text generation and OCR recovery; existing `TYPHOON_OCR_API_KEY` is accepted when the primary name is blank |

Add the IDs below to a custom `AI_MODEL_ORDER` alongside the other routes you want to keep. Removing a provider key disables its models. Cloudflare needs both a valid account ID and a token.

### Generation models

| Model selection ID | Task | Access |
| --- | --- | --- |
| `ollama:qwen3:4b` | Local text generation | Self-hosted; configure `OLLAMA_BASE_URL` and keep Ollama local-only |
| `antigravity:antigravity-preview-09-2026` | Managed agent text/image generation | Gemini API key; preview agent with a separate quota bucket |
| `cloudflare:@cf/google/gemma-4-26b-a4b-it` | Text generation and labeled image inspection | Workers AI allowance; eligible for Workers Free |
| `cloudflare:@cf/nvidia/nemotron-3-120b-a12b` | Text generation | Workers AI allowance; eligible for Workers Free |
| `vercel:nvidia/nemotron-3.5-lightning-free` | Text generation | Zero token price in the verified public model catalog; provider limits and promotion availability still apply |
| `vercel:google/gemma-4-26b-a4b-it` | Text generation and labeled image inspection | Uses gateway credits |
| `vercel:openai/gpt-oss-120b` | Text generation | Uses gateway credits |
| `typhoon:typhoon-v2.5-30b-a3b-instruct` | Text generation | Free research-showcase API, subject to account limits |

The [Vercel model catalog](https://ai-gateway.vercel.sh/v1/models) confirms the exact model IDs, modalities, and current prices. Cloudflare's [Gemma model page](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/) documents image input; its [free-plan model announcement](https://developers.cloudflare.com/changelog/post/2026-07-28-models-require-workers-paid/) includes Gemma 4 and Nemotron 3 120B. Typhoon's [model list](https://docs.opentyphoon.ai/en/models/) distinguishes the text model from `typhoon-ocr`.

`typhoon-ocr` is an OCR recovery service, not a quiz-generation choice. Native text/highlight extraction and local OCR stay available; OCR output still goes through Dawnstudy's questionnaire parsing and source-figure binding. Typhoon's chat API does not document JSON mode, so the app supplies the field schema in the prompt and validates returned JSON. Cloudflare and Vercel use documented OpenAI-compatible chat endpoints and JSON object output. Existing answer preservation, source checks, and partial-result recovery still apply.

No live request has been verified with your new credentials until they are added to Render; contract tests use synthetic responses and consume no provider quota.

| Provider | Useful for | Official key page | Free access and practical limits |
| --- | --- | --- | --- |
| Cloudflare Workers AI | A separate generation/vision fallback; Gemma 4 26B A4B IT is available with image input | [Workers AI dashboard](https://dash.cloudflare.com/?to=/:account/ai/workers-ai): Use REST API → Create a Workers AI API Token; also copy Account ID | [10,000 neurons/day](https://developers.cloudflare.com/workers-ai/platform/pricing/), a compute allowance rather than a fixed question count. Some frontier models require billing; use models eligible for Workers Free. [Gemma model documentation](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/). |
| OpenTyphoon | Additional text generation and PDF/image OCR recovery | [Playground API keys](https://playground.opentyphoon.ai/settings/api-key) | [Typhoon OCR](https://docs.opentyphoon.ai/en/ocr/) accepts PNG/JPEG/PDF; [20 OCR requests/minute, 200 text requests/minute](https://docs.opentyphoon.ai/en/rate-limits/). The [FAQ](https://docs.opentyphoon.ai/en/faq/) describes free research-showcase access, not guaranteed production capacity. Figure descriptions still require source-layout binding. |
| Vercel AI Gateway | Another route to supported generation and vision models | [AI Gateway API keys](https://vercel.com/dashboard/ai-gateway/api-keys) | [Free tier includes $5/month](https://vercel.com/docs/ai-gateway/pricing); paid credits change the account tier. A small shared allowance, not unlimited free models. Check the dashboard's eligible models and any account verification requirements before depending on it. |

NVIDIA NIM's hosted free access is documented for [prototyping/research/testing](https://docs.api.nvidia.com/nim/docs/product), so it is not presented as free capacity for current real students. Cohere distinguishes [free evaluation keys from production keys](https://docs.cohere.com/docs/going-live); its trial tier is not a substitute for production capacity. One-time trial credits and unverified third-party relays are not included in the recommended production fallback list.
