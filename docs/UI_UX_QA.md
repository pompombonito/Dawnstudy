# Dawnstudy UI release checks

12 December 2026 · [Design decisions and references](UI_UX_RESEARCH.md)

## What changed for a student

The first screen now offers a clear choice between new questions and an existing questionnaire. Upload, website and YouTube share a source selector. A questionnaire still requires files. The file dialog lists only extensions the app accepts. Optional page ranges, topic focus, TOS, difficulty, model and enrichment settings remain available. The final step links back to the source and format. Guests see the light desk and can prepare a request before signing in. The app still requires authentication to generate.

Study, Library and Finder are always in the mobile bar. More opens a native dialog with the remaining destinations. The companion has its own space beside navigation. It still shows generation status, counts, retries, reconnect and cancellation. Automatic companion lines pause during card study, voice review and games. The library has a title search, an explicit retry on sync failure and separate controls for opening, sharing and deleting sets. Review answers keep diagrams, explanations and source information together. Incorrect multiple-choice feedback spells out the answer.

## Visual record

These are actual Edge screenshots of production builds. Signed-in views use synthetic API responses in the browser only. Mobile screenshots show the visible viewport, including the fixed bar. The feedback comparison shows the selected answer in the original view and the explanation and controls after scrolling in the new one.

| Screen | Desktop 1440 px | Mobile 390 px |
| --- | --- | --- |
| Guest landing | [Before](ui-rework/before/landing-1440.png) · [After](ui-rework/after/landing-1440.png) | [Before](ui-rework/before/landing-390.png) · [After](ui-rework/after/landing-390.png) |
| Signed-in desk | [Before](ui-rework/before/desk-1440.png) · [After](ui-rework/after/desk-1440.png) | [Before](ui-rework/before/desk-390.png) · [After](ui-rework/after/desk-390.png) |
| Library | [Before](ui-rework/before/library-1440.png) · [After](ui-rework/after/library-1440.png) | [Before](ui-rework/before/library-390.png) · [After](ui-rework/after/library-390.png) |
| Answer feedback | [Before](ui-rework/before/feedback-1440.png) · [After](ui-rework/after/feedback-1440.png) | [Before](ui-rework/before/feedback-390.png) · [After](ui-rework/after/feedback-390.png) |

[Mobile appearance picker](ui-rework/after/appearance-390.png)

## Results

| Check | Result |
| --- | --- |
| Release scope | Frontend, tests, documentation and a licensed local DM Sans variable font. Production base b45ed5c. Existing backend and proxy work excluded. No API, database, build configuration or package changes. |
| Build and static analysis | Frozen pnpm install, Next 15.5.28 production build and TypeScript no-emit check passed. ESLint 9 with the TypeScript parser and recommended core rules passed on the 17 changed TS, TSX and MJS files. The project has no lint configuration. This external check excluded the core undeclared, unused and redeclaration rules that do not account for TypeScript types. |
| Automated tests | 205 Node tests and 491 Python backend tests passed. All 12 browser scripts passed on the production build. |
| Responsive workflow | 213 state and viewport combinations in Edge Chromium 158, Playwright WebKit 27.2 and Firefox 162. Widths of 320, 375, 390, 430, 768, 1024, 1440 and 1920 CSS pixels. No horizontal page overflow, unhandled page exceptions or unlabeled visible buttons detected in those states. Additional guest navigation checks covered all nine destinations at 320, 390, 768, 901, 1024 and 1440 px. |
| Accessibility | axe-core 4.14.1 WCAG A/AA tags through WCAG 2.2. The original 12 scans reported 30 repeated label/name mismatch instances. All 24 revised scans at 390 and 1440 px had zero reported violations. Also checked keyboard entry, Escape and focus return for sign-in and More, picker navigation, reduced motion, long prompts and feedback. The Cinnamoroll light description contrast issue found during testing was fixed. Sampled text contrast met 4.5 to 1 in all 16 palettes. |
| Accounts and customization | Tested signed-out entry on dark OS, mocked session restore, sign-out, onboarding, saved theme migration and persistence, shared-page appearance, profile icons, companion settings, prompts and chat. |
| Study workflows | Covered notes, page scoping, a 200-question request, TOS and statement combinations, questionnaire wording, images and answer keys, private and shared cards, practice scoring, explanations, scheduled reviews, library search, encrypted chat recovery and multiplayer rooms. Retry checks retained 18/50 during a zero-count update and 22/50 through a simulated host restart. |
| Boundaries | Automated browser integration tests use local API fixtures. These checks cannot establish production provider availability or successful generation for every document. No real Google login, live generation, microphone recording, physical iOS/Android devices, assistive technology user testing or student research sessions. WebKit coverage is a proxy for Safari. No certification of WCAG conformance. |

## Performance and reachability

Two local production builds used the same Windows machine, Edge, dark system preference, reduced motion, local API fixtures and no throttling. The baseline used 490eb2a, whose only differences from the release base were two backend files. External requests were blocked for both runs, so the old Google font stylesheet could not load. The new build serves DM Sans locally. The browser measured encoded response sizes for local HTML, JS, CSS and fonts. Dependency versions stayed fixed.

| Initial guest load | Before | After |
| --- | ---: | ---: |
| JavaScript | 230,544 B | 186,769 B |
| CSS | 28,536 B | 37,302 B |
| Local font | 0 B | 36,932 B |
| HTML | 11,544 B | 9,208 B |
| Total measured bytes | 270,624 B | 270,211 B |

Loading community views and specialized avatar renderers on demand cut initial JavaScript by 19%. The new stylesheet and local font used nearly all those savings. Font loading no longer depends on an external request. The app also avoids the second routine fetch of sets, progress and shares when a signed-in profile finishes loading.

[Paired samples](ui-rework/paint-samples.json) cover ten fresh browser contexts per build and width after warm-up, alternating which build ran first. FCP and LCP had the same medians. CLS was zero across these runs. Coordinates measure CSS pixels from the top of the guest page to the top of each button.

| Viewport | Median LCP before → after | Browse files before → after | Choose practice before → after |
| --- | ---: | ---: | ---: |
| 390 × 844 | 100 → 176 ms | 1,101 → 493 px | 1,403 → 692 px |
| 1440 × 960 | 120 → 202 ms | 1,008 → 574 px | 1,286 → 827 px |

The desk took 76–82 ms longer to paint in this paired local sample. Both controls are now visible without scrolling on these screens. These are local timings, with no field Core Web Vitals, INP, or controlled estimate of task completion time. Network, device and font availability can change the results.

## Repeating the checks

Build with NEXT_PUBLIC_API_URL set to http://localhost:8000 and run the production server on loopback. Set DAWNSTUDY_TEST_URL to its URL. Install Playwright, its three browser engines and axe-core in a test environment. Point DAWNSTUDY_PLAYWRIGHT_PATH to the Playwright entry module and DAWNSTUDY_AXE_PATH to axe.min.js when installed externally. DAWNSTUDY_BROWSER can select the Chromium executable. Run `node tests/ui-rework-browser.mjs` and the other browser scripts against the local build. The responsive suite writes screenshots, a matrix of checked states, accessibility results and five cold-load samples per width after warm-up. Use `--before` against the baseline to capture the original flows. The paired comparison above used separate alternating runs to reduce order effects.
