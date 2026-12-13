# Dawnstudy community and private messaging

New and existing accounts without setup version `2026-10-30` must read and accept the agreement, then choose a public nickname, icon, optional private gender choice and theme. Acceptance version/time is recorded server-side; study generation, AI chats and social mutations enforce setup independently of the overlay. The agreement remains accessible without sign-in from navigation.

## Storage and deployment

The existing service account creates five additional tabs in its existing spreadsheet: `Profiles`, `Friendships`, `UserBlocks`, `EncryptedMessages`, `GameResults`. No new credentials are required. Keep the sheet private. Existing account columns and study records are preserved; `StudySets` adds `items_json_2` through `items_json_10` for longer sets of up to 100 questions, while older single-cell JSON remains readable. Auth/profile/friend/block reads share a 30-second process cache with immediate invalidation on writes. Message reads share a five-second cache. Presence uses an ephemeral heartbeat and does not write to Sheets.

Continue using **one Uvicorn worker** as configured in `render.yaml`. Quiz rooms are server-authoritative process memory, expire after an hour without activity, and disappear when Render restarts. A shared database/pubsub implementation is required before deploying multiple API workers or instances. Finished standings are appended in one Sheets request per game. This is a low-traffic prototype, not a high-volume messaging backend; monitor Sheets quotas as usage grows.

## Friend and messaging boundaries

- Discovery is explicitly opt-in and defaults to off. Public directory records expose nickname, icon, user ID and a short friend tag, never account email or gender. Presence is visible to accepted friends, not the directory.
- Only the recipient can accept or decline a pending friend request. Users may cancel, unfriend, block and unblock. Unfriending/blocking prevents further private-message reads and sends through the API. Previously delivered ciphertext remains in storage until a deletion request is handled.
- Browser Web Crypto generates P-256 ECDH keys. Shared bits feed HKDF-SHA256 and AES-256-GCM. Every message has a random 32-byte salt and 12-byte IV; sender, recipient and public-key fingerprints are authenticated as additional data.
- Private keys are kept in IndexedDB and never sent to the server. Server models forbid plaintext message fields and private JWK fields. The spreadsheet stores an encrypted envelope, sender/recipient IDs, time and an idempotency identifier. The operator can see this metadata.
- Keys are pinned on first contact. Safety codes can be compared out of band; changed keys interrupt messaging. The server refuses silent public-key replacement. This is trust on first use, not independent identity certification.
- Passphrase-encrypted recovery files use PBKDF2-SHA256 (600,000 iterations) and AES-GCM. At least 12 passphrase characters are required. Recovery files/passphrases are never uploaded to the API. Losing browser data and the backup loses message access; the operator cannot recover it. Web Locks serialize key creation across tabs on supported browsers.
- The implementation does not claim forward secrecy, independent security audit, or protection from a compromised device, recipient screenshots, or malicious same-origin application code. AI companion/voice conversations are separate and are sent in readable form to the configured AI provider.

## Live quizzes

The host chooses a saved scored quiz (multiple-choice, select-all or identification), shares a six-character code or invites accepted friends, then starts with at least two players. Up to 12 players and 30 questions are supported. The server sets 25-second deadlines, accepts one answer per player per question, rejects stale/late answers, and withholds answers/explanations until reveal. Correct answers earn 1,000 points plus up to 500 for speed. Ties share a placement. Clients reconnect using an account-scoped stored room code. Sounds are synthesized locally and opt-in; reduced-motion settings suppress decorative animation.

## Companion, icons and themes

Companion names save explicitly to the account profile; guests can keep local settings. Occasional speech appears every 150 seconds while the page is visible, remains for 9–18 seconds based on length, and dismisses on click/touch. Quiet mode pauses it. Avatar taps open a companion chat with settings available separately. Friendly replies use the existing provider keys. A loneliness cue offers an optional Friends link. History is session-only in the browser, can be cleared, and is not saved to Sheets.

There are 10 animal and 9 stylized character companions, plus 96 portrait variants (two presentation styles, six outfits, eight looks) for 115 profile icons. Sanrio references: [official character brands](https://corporate.sanrio.co.jp/en/business-info/brands). Portraits are labeled **CEU-inspired**, because the [official CEU school pages](https://manila.ceu.edu.ph/static/index.html) do not establish a complete current catalogue of every departmental uniform. The gallery does not claim official uniform accuracy or institutional/character-brand affiliation. All styles are available regardless of gender choice.

The picker has two collections: **Classic** offers Classic (pure monochrome), Ocean (deep teal/turquoise), Forest (emerald/fern), and Sepia (parchment/terracotta); **Characters** offers Cinnamoroll (cloud blue), Pompompurin (buttercream/custard), Kuromi (lavender/plum), and Hello Kitty (rose). Pompompurin dark uses neutral graphite surfaces and custard-yellow accents. Every style has light and dark modes, for sixteen combinations. Classic styles use simple icons and hide the decorative character badge. Pochacco is removed from theme choices; green belongs to Forest, and saved Pochacco themes migrate to the matching Forest mode. Existing avatar/companion choices are independent of the website theme.

The header picker, profile setup/settings and shared study pages use the same choices. Style selection preserves light/dark mode, and mode changes preserve the style. Fresh guests see Kuromi dark before the first paint. Guest choices stay on the device, independently of signed-in profile preferences; signing out restores that guest choice or Kuromi dark. Account preferences sync across devices through the existing profile field. Legacy Morning/Light, Midnight/Dark and Rose Dawn preferences map to Cinnamoroll light, Kuromi dark and Hello Kitty light respectively, without a schema migration. Navigation exposes Study, Library, Friends and Play directly on mobile, with Finder, Voice, Profile, Agreement and About in More.

## Companion safety routing

The companion is a non-clinical AI study tool. Crisis care, therapy, diagnosis, medication advice and emergency dispatch are outside its role. Ordinary loneliness, wanting company and everyday study stress receive a warm invitation to find study friends, without counselling disclaimers, hotlines or clinical referrals. Severe or persistent distress can receive real-world support contacts; explicit therapy/diagnosis requests and urgent danger retain their respective boundaries and responses. Victim disclosures are handled as requests for support, distinct from a user's harmful intent.

`backend/companion_safety_policy.json` is the public, shared registry for responses, contact links and common English/Filipino routing patterns. Both the browser and API use it. Clear self-harm, overdose, violence and urgent danger cues show fixed Philippine help contacts immediately. Browser handling works without AI access, without sign-in and offline after the app has loaded. It interrupts an in-flight AI chat and prevents an older answer from overwriting the help. The server repeats the checks before provider calls and before the conversational rate limiter. These safeguards are routing rules, not diagnoses or an exhaustive understanding of every phrase.

Requests or intent to facilitate crime or harmful conduct use exactly: `I can't engage with that kind of conversation.` An imminent threat to another person retains that refusal and adds emergency contacts. Educational definitions, reporting a crime, victims seeking help, negations and technical phrases such as killing a process are distinguished in the fixtures. Recent context informs short follow-ups, while a clear return to a harmless study topic ends that escalation.

For messages not matched by those rules, providers must return a structured safety category plus a short normal reply. All non-normal categories map to fixed server responses; their generated reply text is discarded. Invalid output is rejected and another configured provider can be tried. Model-invented crisis contact details and therapist/diagnosis scripts are not displayed. This reduces risk; it is not a guarantee that automated classification can identify every possible unsafe message.

Contacts were checked on 30 October 2026. The Philippine emergency number comes from the [government hotline directory](https://ehotlines.e.gov.ph/). The NCMH phone/contact link comes from the dedicated Philippine helpline lookup, not model memory; its linked [service page](https://www.facebook.com/ncmhcrisishotline?mibextid=LQQJ4d&oai_link_source=model_response_hotline) is included in the registry. `gcd@ceu.edu.ph` is the campus contact supplied by the project owner; the [official CEU GCD services page](https://www.ceu.edu.ph/static/campus-life/10.html) provides department context. Do not invent additional numbers, claim guaranteed access or response times, or silently replace these contacts with model-generated text. The UI explicitly states that campus email is not for emergencies and Dawnstudy does not call, email or dispatch help.

Recognized safety messages handled locally are not sent to an AI provider. Browser session history can retain the displayed conversation until cleared; this does not add spreadsheet storage, operator alerts or automatic reports. A permanent help button opens the same contact card. Refresh preserves the card, and emergency rendering scrolls its primary call action into view.

Run `node --test tests/companion-safety.test.mjs` for shared browser-routing fixtures and the backend test suite for matching Python, API bypass and model-output checks. With the local browser QA setup below, `node tests/companion-safety-browser.mjs` verifies urgent interruption, offline/guest access, exact refusal wording, refreshed cards, and mobile/tablet/desktop layout using only mock accounts and requests.

Legacy local assistant replies to recognized safety messages are upgraded on load, and an unfinished urgent user turn receives a local response after refresh. Ordinary saved study conversation stays intact. `GET /api/community/safety-policy` exposes the public contact registry and version without authentication or storage access, for help availability and deployment verification.

## YouTube material extraction

Dawnstudy validates and canonicalizes public watch, short, live and embed links. It tries [caption tracks](https://github.com/jdepoix/youtube-transcript-api) in multiple languages, including automatic captions. If there is no usable track, it sends the canonical URL to [Gemini video understanding](https://aistudio.google.com/docs/video-understanding#youtube) with `store=false` and the existing server-side `GEMINI_API_KEY`. Select “Read the video’s visuals” to reverse that order for demonstrations and slides. The optional `YOUTUBE_GEMINI_MODEL` sets the first reader. The default sequence is 3.5 Flash-Lite, 3.1 Flash-Lite, 3.8 Flash, then 4 Hydrogen. Compatible readers can switch to agentic processing on oversized inputs or after a model reports input-token pressure. Project-wide limits pause the job.

Video answers need a matching quote in a specific caption section or in timestamped AI-extracted notes. Citations link back to the start of the section. The labels distinguish captions from model interpretations. Matching notes cannot prove that every interpretation of a frame is accurate. Generation retries reuse the extracted material within the running job. Repeated reports that all excerpts lack new evidence can return fewer questions with a notice.

Google documents public YouTube links only and an eight-hour daily video allowance on the free tier. A private, unlisted, unavailable or silent video without useful visuals may lack enough accessible material. The YouTube tab lets the student paste an authorized transcript as text. This creates a separate file-based source. It does not use page descriptions as evidence or attempt to bypass access controls.

## Agreement and privacy operations

The in-app agreement references the [Data Privacy Act of 2012](https://privacy.gov.ph/data-privacy-act/) and [NPC implementing rules](https://privacy.gov.ph/wp-content/uploads/2023/06/IRR_RA-10173-as-amended.pdf). It explains processing purposes, public/optional fields, providers, ciphertext versus metadata, retention, access/correction/deletion/objection rights and contact information. This is a project-specific notice, not a claim of legal certification. Handle privacy/export/deletion and abuse requests through the displayed contact, verify ownership, and remove relevant records from every applicable tab. Do not request passwords or private encryption keys. Deleting a connection does not automatically delete messages or an account.

## Verification

Install backend dependencies and `httpx`, then run:

```sh
python -m unittest discover -s backend -p 'test_*.py'
node --test tests/generation-jobs.test.mjs
pnpm build
```

The browser regression suite uses only mocked accounts/API records and real browser Web Crypto/IndexedDB. Install `playwright-core` in a temporary QA directory; run Next dev on port 3033 with `NEXT_PUBLIC_API_URL=http://localhost:8000` (the suite intercepts this address). Set `DAWNSTUDY_PLAYWRIGHT_PATH` to its `index.mjs` and `DAWNSTUDY_BROWSER` to an installed Chromium/Edge executable, then:

```sh
node tests/community-browser.mjs
node tests/themes-browser.mjs
```

The theme suite checks all sixteen style/mode combinations, classic views without character graphics, Pochacco-to-Forest migration, Kuromi before sign-in, separate guest/account persistence, signed-in theme updates from shared pages, text contrast, collection-tab keyboard navigation, and the picker at 320/390/768/1440 pixels. Set `DAWNSTUDY_TEST_URL` to the local server URL when using a port other than the suite's default. Screenshots and color metrics are saved to the temporary `dawnstudy-theme-qa` directory. Theme normalization and API validation also have dedicated unit tests in `tests/themes.test.mjs` and `backend/test_themes.py`. `tests/theme-palettes.test.mjs` checks catalog/CSS consistency, readable token pairs, distinct same-mode accents, and separate surface palettes; visual review complements these numerical checks.

It checks onboarding, account companion rename and history recovery, two independent messaging participants, ciphertext-only transport, encrypted key recovery in a fresh browser, a two-player quiz through the podium, desktop/tablet/mobile overflow, navigation and timed bubble dismissal. Screenshots/recovery files are written to the system temporary directory, never the repository or production storage.
