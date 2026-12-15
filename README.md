# In My Hand

*Write with the hand you have. Your family reads the hand you had.*

When holding a pen gets harder, the familiar “Love, Dad” at the end of a card can be the hardest part to give up. In My Hand lets a writer save individual letters, check a new message and approve a printable card. A relative can help with the words. The writer controls the handwriting.

**[Try one letter](https://in-my-hand.amplify.app/about)** · [Open the demo family](https://in-my-hand.amplify.app/start?demo=1) · [AWS Agent Toolkit evidence](docs/agent-toolkit.md) · [Experiments and data](evaluation/README.md) · [MIT](LICENSE)

AWS Amplify Your Ideas · #personal-expression

![A lowercase e drawn on the pad appears six times on the card. Other letters come from UJI-W11.](docs/screens/landing.png)

## A two-minute tour

1. **Draw one e.** The six highlighted letters change together. Use “Try another writer’s e” for a keyboard alternative. This first experiment runs locally and accepts any shape.
2. **Try the family.** Jean, Léa and Paul are fictional people with separate, real Amplify sessions. Use fictional messages only. The first visit creates the family. Later visits reuse its active sessions. Switch to Léa and open Tom’s draft. Switch back to Jean to review the same draft and approve it.
3. **Check the result.** Compare “Copy the link to send” with “Open the check page”. The latter gives an approval record without the words. The owner can replace the opening link. Try printing at actual size, downloading the PDF or exporting the plotter SVG.
4. **[Read the 1869 scan](https://in-my-hand.amplify.app/start?demo=1&next=%2Fwrite%3Fsample%3Dcharcot-1879-metzger).** Press “Read my writing”. Compare the suggestions with *Catherine Metzger / 13 Octobre 1869*. A live run can return different readings. The family’s bank starts with UJI-W11, a different writer from the scan.

## What survives when the letters change?

![Two sets of letters from UJI-W11 and a third from UJI-W02, assembled into the same message](public/shape-study.svg)

Each of 60 UJI writers supplied two versions of the alphabet. The engine made 120 layouts of “Love, Dad” using one set at a time. For **59 of 60 writers**, the first set was closer to that writer’s second set than to the median of the other writers, averaged across eight distinct characters. This measures geometric similarity between isolated letters. Family recognition and independent use remain open questions. [Method, code and limits](evaluation/README.md#letter-shapes)

## What should the writer check first?

![Replay of a saved comparison. The year differs and both proposed surnames are wrong.](docs/screens/confirm.png)

*Replay of the first paired run from December 8. The readings disagree on 1859 and 1869. Both miss Metzger. The field accepts a third answer.* [Compare the live preview capture](docs/screens/confirm-live.png).

Kimi K2.5 and Qwen3-VL read the same image on Amazon Bedrock. The server aligns the words and shows alternatives and possible omissions. The writer decides every flagged choice, can edit any line and can preserve intentional crossings-out. One reader can answer alone. A failed read leaves the original visible for typing or retry. Typing skips model calls entirely.

On 201 returned words, disagreement flagged **39 words and caught 21 of 23 errors**, including 18 false alarms among the 39 flags. A line confidence threshold of 0.80 caught the same number of errors while highlighting 122 words. This is a retrospective comparison on 13 images read three times. It measures review volume. [Reproduce the scores](evaluation/README.md).

## From words to ink

![A preview account approved the corrected date. The ink is explicitly labeled as sample handwriting.](docs/screens/card.png)

*The sample shapes come from UJI-W11. The date comes from Charcot’s published figure. Jean is the approving demo account.*

- Start with a message. The app asks for only the missing characters. An exact accented letter or its stored components must be available. Captures take priority over accepted traces, then samples.
- The [layout engine](src/core/layout.ts) chooses among variants with a stable seed, keeps the strokes intact and lays out lines in millimetres. Additional paths represent joins, underlines and crossings-out.
- An [approval transaction](migrations/20261214212000_card_sources_and_sharing.sql) checks the stored shapes, positions, character order and allowed added marks in PostgreSQL. It measures the path lengths by source. Older approvals retain their aggregate with an unavailable breakdown.
- Source labels record how the bank entry was saved. The check confirms an account’s approval. It cannot certify who physically drew a shape. Configured names and initials are filtered. Keep signatures out of the bank and remember that exported ink can be copied.

[Helper view](docs/screens/helper-draft.png) · [Check record](docs/screens/check.png) · [Sealed card](docs/screens/sealed.png) · [Family overview](docs/screens/home.png)

## Who can see what?

| Role | Access |
|---|---|
| Owner | Own letter bank, practices, drafts, family archive and released cards. Only the owner approves or replaces a message link. |
| Family | Drafts, released cards, old photos, transcripts and missing character counts. Can suggest traces. Two family confirmations close the hand to new approvals. |
| Carer | Can prepare and view their own active drafts for the hand. Approval changes the opening code. Leaving ends draft access. |
| Anyone with an opening link | The released message and export actions. A sealed card waits until its opening time. |
| Anyone with a check link | Owner display name, status, dates and source totals. No recipient or message. |

Use photos only with permission. Uploading stores the photo in the family archive. Reading sends it to Bedrock. The owner or uploader can delete that photo and transcript. Existing traces and cards remain. Anyone with access to the demo browser can switch between signed-in accounts. Sign out on shared devices. A future seal illustrates a release condition, with no hosting guarantee. Keep copies of released cards.

## How AWS is used

![Browser, Amplify sign-in, PostgreSQL, the Data API, Amplify compute and Bedrock](docs/architecture.png)

The React app uses Amplify Gen 3 hosting and sign-in. Browser requests use the caller’s token and PostgreSQL row-level security. The Node.js [reading route](server/app.ts) on Amplify compute records usage, checks limits and calls Bedrock from the server. The [AWS Amplify skill](docs/agent-toolkit.md) guided the migration and prebuilt deployment workflow. The app and service share one deployment.

The project uses the Amplify Basic plan. The December 9 project cost record shows **$0.285 of Bedrock usage before credits** for December 3–9, including experiments. Of that, $0.187 was attributed to the two selected models. This is a historical development figure. The API defaults to 40 requests per account and 600 across the service per UTC day. PostgreSQL caps the account at 50 recorded requests. Image and output size affect the bill.

## Verification

December 15, 2026 · **101 local tests, 39 preview database checks and 11 preview browser tests passed.** The separate offline browser suite passed. Production passed the signed-out homepage test and read-only health probes. [Release evidence](docs/agent-toolkit.md)

| Check | How to repeat it |
|---|---|
| Engine, API and in-memory PostgreSQL with the real migrations | `npm run test:coverage` |
| Saved model outputs with no network calls | `npm run replay` |
| 320, 390 and 1280 pixel views, failed reads, accent capture, clipboard fallback, transient database errors | `npm run test:offline` |
| Preview Data API as owner, two relatives, carer, stranger and signed-out visitor | `npm run test:guard` with preview credentials |
| Browser flows, accessibility scans and two live Bedrock readings | `npm run test:e2e` with a preview URL |

## Run it

Use Node.js 24 and npm. The first four checks below require no AWS account.

```bash
git clone https://github.com/Marc-Dvci/in-my-hand && cd in-my-hand
npm ci
npm run typecheck
npm run lint
npm run test:coverage
npm run replay
npx playwright install chromium
npm run test:offline
```

For your own Amplify Gen 3 environment, set the two publishable browser values from `aws amplifygen3 backend info --env preview` in `.env.local` as shown in [the example](.env.example). Keep AWS credentials and Bedrock keys server-side. Run `npm run dev` and `npm run dev:api` in separate terminals. Set `READER_OFF=1` for a typing-only backend. Use `npm run build` and `node scripts/package-amplify.mjs` to check the release locally.

The following commands target an existing **preview** environment. Deployment applies pending migrations. Guard and browser tests create disposable accounts. Live readings consume Bedrock usage.

```bash
node scripts/deploy.mjs preview
AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... npm run test:guard
BASE_URL=https://your-preview-host npm run test:e2e
```

## Credits

- The sample hands come from UJI Pen Characters v2 (writers UJI-W02, UJI-W11, UPV-W18 and UPV-W21, recorded at Universitat Jaume I
  and Universitat Politècnica de València), D. Llorens, F. Prat, A. Marzal, J. M. Vilar, UCI Machine Learning
  Repository. The app rescales the strokes, aligns baselines and extracts accents. [doi:10.24432/C5FG8S](https://doi.org/10.24432/C5FG8S), CC BY 4.0.
- Handwriting samples come from J.-M. Charcot, *Leçons sur les maladies du système nerveux* (1884) and *Lectures on the
  Diseases of the Nervous System* (1879), public domain. Additional benchmark images come from Eklund et al., *J Neural Transm* 2022, Fig. 1,
  [CC BY 4.0](https://doi.org/10.1007/s00702-022-02517-1).
- Atkinson Hyperlegible Next and Fraunces are distributed under the SIL Open Font License.

The code is available under the [MIT license](LICENSE).
