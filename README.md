# In My Hand

*Write with the hand you have. Your family reads the hand you had.*

In My Hand is for anyone whose handwriting has changed with Parkinson's, a stroke or a tremor. Photograph a letter you wrote years ago. The app finds the words and letters in its ink, and whatever you write today comes out in that hand, with the pen strokes and the pressure of that page.

**[Open the live app](https://in-my-hand.amplify.app)** · [Try the demo family](https://in-my-hand.amplify.app/start?demo=1) · [Watch the film](https://youtu.be/6qTBZkRJ-Zs) · [AWS Agent Toolkit evidence](docs/agent-toolkit.md) · [Experiments and data](evaluation/README.md) · [MIT](LICENSE)

AWS Amplify Your Ideas · #personal-expression

[![Watch the film (2:38): a letter from 1897 and a new birthday card in the same hand](docs/screens/film.jpg)](https://youtu.be/6qTBZkRJ-Zs)

## For judges: three minutes

![The home page: the 1897 letter beside a new card in the same hand. Every letter on the card is ink from the photo.](docs/screens/landing.png)

1. **[Open the home page](https://in-my-hand.amplify.app)** and press **Find the letters and write your own**. Your browser follows the ink of a public-domain letter from 1897 and finds 655 letters in about six seconds. Type anything in **Write something new**. Tick **Show where each piece comes from** to see where each word and letter of the card sits in the photo. No account is needed and nothing is stored.
2. **[Open the demo family](https://in-my-hand.amplify.app/start?demo=1)**. Jean owns the hand. Léa, his daughter, and Paul are family members. All three are fictional people with real Amplify accounts. As Léa, open **Family**, choose **Try a letter from 1897**, then **Read this letter** (Amazon Bedrock reads it) and **Use the published transcription**. Press **Find the letters** and send them for Jean: the best copies of each character (50 letters) and the 160 words that came out whole (639 letters). Switch to Jean and accept them. Only the owner can.
3. As Jean, open **Write**, type a card and press **Write it in my hand**. Amazon Bedrock reads the finished card back and marks any word that came out differently. Approve it, then print it at true size, download the PDF or the pen plotter SVG.
4. **[Read a shaky sample](https://in-my-hand.amplify.app/start?demo=1&next=%2Fwrite%3Fsample%3Dcharcot-1879-metzger)**: a name and a date written in 1869 by a patient with Parkinson's disease. Two readers on Amazon Bedrock read it, and the writer chooses the words where they disagree.

## From a photo to a hand

![The 1897 letter with the pen's path traced in blue over every word, and the letters found, grouped by character](docs/screens/letter-found.jpg)

- **Reading.** Amazon Bedrock reads the photographed page line by line. The family checks the transcription, or uses a published one.
- **Finding the letters.** The [letter finder](src/core/lift.ts) fits each line's text to its ink, separates lines that touch, learns the shape this writer gave each letter, then cuts every word where the pen joins one letter to the next. For each letter it keeps the path of the pen and the width of the ink at every point. It runs in a Web Worker in the browser: on the 1897 letter it finds 655 letters, and 160 of its 168 words come out clean enough to keep whole.
- **Writing something new.** The [layout engine](src/core/layout.ts) writes each word in as few pieces as it can: the whole word when the letter has it, runs of letters with their own joins, single letters in the gaps. On the home page card, "hope" is the writer's own word, and "today" is built from "to", the "d" of "and", "a", and the "y" of "ready". Every letter on the card is ink from the photo. The models only read text.
- **Checking the ink.** On approval, [PostgreSQL checks every stroke](migrations/20261216150000_cards_keep_the_width_of_the_ink.sql) against the owner's saved letters: the same shape and the [same ink width](migrations/20261216180000_old_ink_keeps_its_width.sql), moved and scaled as one, in the order of the card's words. A card whose strokes, positions or widths differ from the saved letters is refused.

## Read back before approval

![Amazon Bedrock read the card back and marked four words. After rewrites, every word matches.](docs/screens/read-back.png)

A card written from an old letter is read back before the owner approves it; any other card can be read back with one button. Both readers on Amazon Bedrock read a picture of the finished card without being told what it says. Words that came out differently are marked, with **Write it with other letters** and **Go back to the version before**.

On 12 test cards in the hand of the 1897 letter, the readers read **157 of 166 words** on the first pass. A word counts as read when either reader saw it; capitals and punctuation are ignored. Four of the nine misses were names. With the letter's reading left uncorrected, they read 155 of 166, and 161 after one rewrite. [Method and results](evaluation/README.md#read-back)

## Writing with the hand you have today

![Two readers disagree on one word of a shaky 1869 sample. The writer chooses.](docs/screens/confirm-live.png)

The writer can type, or write by hand however shaky. Kimi K2.5 and Qwen3-VL read the same image on Amazon Bedrock. The server aligns the two readings and marks the words they read differently. The writer chooses each marked word, can edit any line and can keep intentional crossings-out. Typing skips model calls entirely.

On 13 images of handwriting by people with Parkinson's disease or essential tremor, each read three times, the disagreements marked **21 of 23 reading errors**, with 18 correct words also marked among 39. [Reproduce the scores](evaluation/README.md)

## Who can see what?

| Role | Access |
|---|---|
| Owner | Own letter bank, practices, drafts, family archive and released cards. Only the owner accepts letters into the hand, approves a card or replaces a message link. |
| Family | Drafts, released cards, old photos, transcripts and missing character counts. Can add old letters and send letters found in them for the owner to accept. Two family confirmations close the hand to new approvals. |
| Carer | Can prepare and view their own active drafts for the hand. Approval changes the opening code. Leaving ends draft access. |
| Anyone with an opening link | The released message and export actions. A sealed card waits until its opening time. |
| Anyone with a check link | Owner display name, status, dates and source totals. No recipient or message. |

[Helper view](docs/screens/helper-draft.png) · [Check record](docs/screens/check.png) · [Sealed card](docs/screens/sealed.png) · [Family overview](docs/screens/home.png)

The tasks that need a steady hand, like picking letters from a grid or tracing a missing one, are for the family. The writer types or writes as they can, and approves.

Use photos only with permission. Uploading stores the photo in the family archive, and reading sends it to Amazon Bedrock. The owner or uploader can delete a photo and its transcript. Letters already accepted and cards already approved remain. Sign out on shared devices.

## How AWS is used

![Browser, Amplify sign-in, PostgreSQL, the Data API, Amplify compute and Amazon Bedrock](docs/architecture.png)

The React app uses Amplify Gen 3 hosting and sign-in. Browser requests use the caller's token and PostgreSQL row level security. The Node.js [reading route](server/app.ts) on Amplify compute records usage, checks limits and calls Amazon Bedrock from the server. The [AWS Amplify skill](docs/agent-toolkit.md) of the AWS Agent Toolkit guided the migrations and the prebuilt deployment workflow.

The project runs on the Amplify Basic plan, the free tier: hosting, compute, sign-in and the database cost nothing. Amazon Bedrock (us-east-1) is the only charge: development up to December 9, including the nine-model reading comparison, cost **$0.285 before credits**, and a paired reading of one image costs roughly a third of a cent. Each account can make 40 readings a day and the service 600; PostgreSQL also caps each account at 50 recorded requests a day.

## Verification

December 16, 2026 · **148 unit and server tests**, **39 database guard tests** through the real Data API as five users, and **12 browser tests** on preview and production, with axe accessibility checks and live Bedrock readings. [Release evidence](docs/agent-toolkit.md)

| Check | How to repeat it |
|---|---|
| Engine, letter finder, API and in-memory PostgreSQL with the real migrations | `npm run test:coverage` |
| Saved model outputs with no network calls | `npm run replay` |
| 320, 390 and 1280 pixel views, failed reads, accent capture, clipboard fallback, transient database errors | `npm run test:offline` |
| Preview Data API as owner, two relatives, carer, stranger and signed-out visitor | `npm run test:guard` with preview credentials |
| Browser flows, accessibility scans and live Bedrock readings | `npm run test:e2e` with a preview URL |
| Read-back of 12 cards in the 1897 hand | `npx tsx evaluation/read-back.ts` with AWS credentials |

## Run it

Use Node.js 24 and npm. The first checks below need no AWS account.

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

- The 1897 letter: unsigned letter from a Tuskegee Institute administrator to Alice Mary Longfellow, 8 January 1897. Longfellow House–Washington's Headquarters National Historic Site (National Park Service), via Wikimedia Commons. Public domain.
- Handwriting by patients with Parkinson's disease: J.-M. Charcot, *Leçons sur les maladies du système nerveux* (1884) and *Lectures on the Diseases of the Nervous System* (1879), public domain. Benchmark images: Eklund et al., *J Neural Transm* 2022, Fig. 1, [CC BY 4.0](https://doi.org/10.1007/s00702-022-02517-1).
- Sample hands for accounts without an old letter: UJI Pen Characters v2 (writers UJI-W02, UJI-W11, UPV-W18 and UPV-W21), D. Llorens, F. Prat, A. Marzal, J. M. Vilar, UCI Machine Learning Repository, [doi:10.24432/C5FG8S](https://doi.org/10.24432/C5FG8S), CC BY 4.0. The app rescales the strokes, aligns baselines and extracts accents.
- Atkinson Hyperlegible Next and Fraunces are distributed under the SIL Open Font License.

The code is available under the [MIT license](LICENSE).
