# In My Hand

[![CI](https://github.com/Marc-Dvci/in-my-hand/actions/workflows/ci.yml/badge.svg)](https://github.com/Marc-Dvci/in-my-hand/actions/workflows/ci.yml)
[![Live](https://img.shields.io/badge/live-in--my--hand.amplify.app-1b2f6b)](https://in-my-hand.amplify.app)
[![Tests](https://img.shields.io/badge/tests-94%20unit%20%C2%B7%2038%20guard%20%C2%B7%2010%20end--to--end-1d7448)](#evidence)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<p align="center"><img src="docs/screens/landing.png" width="860" alt="In My Hand: on the left, shaky handwriting written in 1877 by a patient with Parkinson's disease; on the right, a card in neat handwriting laid out from real pen strokes"></p>

**In My Hand keeps your handwriting for you, so that after Parkinson's disease, a stroke or a tremor you can still
write cards to your family: you write as you can today, and the card comes out in your own handwriting from before.**

*Write with the hand you have. Your family reads the hand you had.*

| | |
|---|---|
| Live app | **[in-my-hand.amplify.app](https://in-my-hand.amplify.app)**: press *Try it with a demo family*, no email needed |
| Category | #personal-expression, AWS Amplify Your Ideas |
| Built with | AWS Amplify (hosting, PostgreSQL, Data API, sign-in, Node.js compute, secrets), Amazon Bedrock (Kimi K2.5, Qwen3-VL), React, Hono |
| Headline | Every letter on a card is a pen stroke the person really wrote: **100% own strokes** on a print hand. On real handwriting by people with Parkinson's disease or essential tremor, Bedrock reads **9 of 13 samples exactly**, and a second model highlights **21 of its 29** wrong words for the writer |

[See it](#see-it-work) · [How it works](#how-it-works) · [AWS](#how-aws-is-used) · [The guard](#the-guard) · [Evidence](#evidence) · [Run it](#run-it)

## For judges

| Criterion | Where to look |
|---|---|
| Technical innovation and originality | [The guard](#the-guard): every rule about who may write in whose hand is a PostgreSQL policy, trigger or function ([migration](migrations/20261208213723_hands_bank_and_cards.sql)), and before an approval counts the database checks every stroke on the card against the owner's bank and measures the own-stroke share itself ([ink check](migrations/20261209115257_the_database_checks_the_ink.sql)). [Two readers](#how-it-works): disagreement between two Bedrock models, compared in code, points the writer at likely mistakes ([`markDoubts`](server/reading.ts)). The [handwriting engine](src/core/layout.ts) places real strokes and never draws one |
| Craft and execution | 142 tests ([Evidence](#evidence)): engine property tests, the guard attacked through the real Data API as five users, end-to-end runs on the deployed site with axe-core. Live at [in-my-hand.amplify.app](https://in-my-hand.amplify.app) |
| Usefulness and impact | [The problem](#the-problem): micrographia affects 30% to 60% of people with Parkinson's disease. [Reading benchmark](evaluation/README.md) on real Parkinson's and tremor handwriting |
| Creativity and storytelling | The [landing page](https://in-my-hand.amplify.app) opens with a sentence a patient wrote in 1877: *"my handwriting has changed over the last few months, so much that writing my letters has become very painful."* |

## See it work

<p align="center"><img src="docs/screens/write-to-card.gif" width="860" alt="Recorded on the live site: the 1877 handwriting read by Amazon Bedrock, the two words the readers disagreed on in yellow, the writer's correction, then the same words as a card in the banked hand"></p>

| Write as you can; two models read it | The card, in the banked hand |
|---|---|
| <img src="docs/screens/confirm.png" width="420" alt="The reading screen: the 1877 handwriting above, each line read by Amazon Bedrock below in an editable field, words as chips"> | <img src="docs/screens/card.png" width="420" alt="The approved card: the same words in neat handwriting, 100% of the ink the person's own strokes, with print, PDF and pen plotter buttons"> |
| **A helper drafts; only the owner can ink it** | **Anyone can check a card, never read it** |
| <img src="docs/screens/helper-draft.png" width="420" alt="Léa's view of a draft for her father: the words, and a note that only Jean's own session can read his letters and approve the card"> | <img src="docs/screens/check.png" width="420" alt="The public check page: whose hand wrote the card, approved on which date, and the share of own strokes, with no words shown"> |

## The problem

Micrographia, handwriting that shrinks and becomes hard to read, affects between 30% and 60% of people with
Parkinson's disease in most studies ([review](https://pmc.ncbi.nlm.nih.gov/articles/PMC7428504/)). A stroke often
takes the writing hand. People who will lose their voice are advised to bank it while they can. Nobody banks their
handwriting, yet a family keeps it longer than almost anything else a person makes. A handwriting font is not that:
it draws one shape per letter, and anyone can type with it. In My Hand keeps the pen strokes themselves, several of each
letter, and only their owner can write with them.

In My Hand is for the person who still wants to write the Christmas card to their grandchildren themselves:

- **They keep writing**, shaky, small, slow, or with the other hand. The input is their writing, not a keyboard. On
  days when writing is not possible, they type or dictate the words, and the card still comes out in their hand.
- **The card comes out in the hand they had**: their own banked letters, chosen so no two neighbours repeat, placed
  with a little natural drift. Each card reports its **own-stroke share**: the ink that is their real strokes,
  divided by all the ink on the card. The database checks every stroke and measures that share when the card is
  approved.
- **A family can rebuild a hand** from old letters and postcards: Bedrock reads each letter, so it becomes
  searchable, and points at words holding the characters the hand lacks; a relative traces them over the photo, and
  the owner decides what enters the hand.
- **Optional guide lines** invite bigger writing, with a private record of letter size and steadiness. Visually cued
  writing training improved writing size in a randomised trial in Parkinson's disease
  ([Nackaerts et al.](https://lirias.kuleuven.be/bitstream/123456789/525546/1/Manuscript-Amplitude%20training%20for%20micrographia_MovDisord_Lirias%20version.pdf)).

## How it works

<p align="center"><img src="docs/architecture.png" width="760" alt="Architecture: the browser captures pen strokes and lays out cards; AWS Amplify hosts the site, the PostgreSQL database whose policies guard every hand, sign-in, and a Node.js API route; the route sends handwriting to Amazon Bedrock, where Kimi K2.5 reads and Qwen3-VL checks"></p>

1. **Bank.** Each letter is written three times in a ruled box. The app records the pen path point by point
   ([`InkPad`](src/components/InkPad.tsx)) and stores it in units of the writer's own letter height, with the
   baseline at zero ([`normalizeCapture`](src/core/glyph.ts)).
2. **Write.** The person writes the card as they can. The page splits the strokes into lines
   ([`segmentLines`](src/core/lines.ts)), which works on shrinking and shaking lines because it needs no baseline.
3. **Read.** The API route sends the image to two vision models on Amazon Bedrock at once
   ([`pairedReader`](server/mantle.ts)): Kimi K2.5 gives the reading and Qwen3-VL checks it. Code compares them word
   by word and highlights each word they read differently. The writer confirms every line, marks crossed-out words,
   and keeps their own line breaks and indents.
4. **Lay out.** [`layoutCard`](src/core/layout.ts) places one banked glyph after another, scaled and moved whole:
   no point of a stroke is redrawn. A line too long for the card wraps between words, so letters keep a natural
   size. Accents missing from the bank are built from the writer's own accent strokes. Name and initials are refused.
5. **Approve and send.** Only the owner's session can read the bank, so only the owner can put ink on a card and
   approve it. The approved card prints at true size, downloads as a vector PDF, exports as a pen plotter SVG
   ([`layoutToPlotterSvg`](src/core/render.ts)), or opens from a link. A card can be sealed until a date.

**Where the models stop.** Models read handwriting. Code decides everything else: which letters go on the card,
where, the own-stroke share, and every access rule.

## How AWS is used

| Service | What it does here |
|---|---|
| AWS Amplify hosting | The React site on the CDN, client routes, the Open Graph card |
| Amplify PostgreSQL and Data API | The browser reads and writes hands, letters, cards and traces directly, as the signed-in user. 11 tables, all with row level security ([migrations](migrations)) |
| Amplify sign-in | Email and password; the demo keeps three family members signed in side by side in one browser |
| Amplify compute (Node.js adapter) | One Hono route, `/api/read`, packaged by [`scripts/package-amplify.mjs`](scripts/package-amplify.mjs). It records each reading in the database with the user's own token, so the daily count it checks is one a user can neither erase nor write for someone else |
| Amplify secrets and integrations | The Bedrock API key lives in an encrypted Amplify secret; the Bedrock integration sets the region |
| Amazon Bedrock | Kimi K2.5 and Qwen3-VL 235B on Bedrock's OpenAI-compatible endpoint, chosen on [real Parkinson's handwriting](evaluation/README.md) |
| AWS Agent Toolkit, `aws-amplify` skill | The app, its backend, migrations, deployments, integration, secrets and logs were built and operated with the skill (v3): [what it built, with a production deploy log](docs/agent-toolkit.md) |

Running cost: the Amplify Basic plan, free. Amazon Bedrock is the only metered part: AWS Cost Explorer shows $0.28 of
Bedrock usage up to 9 December 2026, the whole benchmark and every test reading included. Each reading sends one image
to two Bedrock models, about 1,000 tokens each, about a third of a cent. The database caps each user at 50 readings a
day and the API route stops the whole service at 600 (about $2), so a busy day cannot cost more. On the Basic plan the
database holds 1 GB per environment; photos of old letters are its largest rows (up to 1.5 MB each), so a hand rebuilt
from a hundred letters stays well inside it.

## The guard

Handwriting works like a signature, so the database treats each hand like one. Every rule below is enforced by
PostgreSQL on every request, whatever sends it, and [tested through the Data API](tests/guard/guard.test.ts):

| Rule | How |
|---|---|
| Only the owner can read or use their letters | `glyphs` policies: `owner_id = auth.uid()` and the hand still open |
| A helper drafts; only the owner inks and approves | `cards` and `card_content` policies, and the `content_guard` and `cards_guard` triggers |
| Every stroke on an approved card is one of the owner's, moved and scaled whole; the database measures the own-stroke share | `cards_guard` calls `private.ink_share`: each glyph path against the owner's `glyphs` row, joins short, marks level |
| The ink writes the card's words: every letter, in order, each word on its line, words apart, nothing missing | `private.ink_share` compares the letters of the ink with `plain_text`, the text the name check reads |
| Never a signature | `content_guard` refuses card text holding the owner's name or initials (`private.signature_hit`) |
| An approved card never changes | `cards_guard` and `content_guard` refuse any later update |
| Anyone can check a card; nobody can browse cards | `check_card(code)` returns whose hand and the approval date, never the words; the check link has its own code, which `open_card` refuses |
| Sealed until a date, for everyone, the owner included | `content_select` hides the content; `open_card` returns it only from that date |
| Family traces enter the hand only when the owner accepts | `traces` policies and the `trace_accept` trigger |
| The hand closes when two family members confirm a death | `private.hand_open` in every policy that reads or writes ink |
| The family sees which letters are missing, never the strokes | `bank_coverage(owner)` returns counts only |
| At most 50 reading calls a day per user, however they are sent | the `ai_calls_cap` trigger |

## Evidence

| What | Result | Command |
|---|---|---|
| Engine and API unit tests (property tests with fast-check, random order) | 94 pass; 98.8% lines, 90.6% branches of the engine and reading code | `npm test -- --coverage` |
| Every letter on a card is a bank stroke, point for point | Property test over random texts and seeds; at approval the database refuses a changed stroke, another person's letter, or a letter drawn with marks | [`layout.test.ts`](tests/unit/layout.test.ts), [`guard.test.ts`](tests/guard/guard.test.ts) |
| The strokes of two lines never touch | Property test: a tall letter under a descender gets room, as a writer leaves it | [`layout.test.ts`](tests/unit/layout.test.ts) |
| The guard, through the real Data API, as owner, two family members, a carer and a stranger | 38 pass on the preview and production backends | `npm run test:guard` |
| The deployed site, end to end, with axe-core | 10 pass on production, no serious or critical accessibility issue | `npm run test:e2e` |
| Reading real Parkinson's and tremor handwriting, 9 models, 3 runs | Kimi K2.5 on Bedrock: 6.2% character error rate, 9 of 13 samples exact, 1.4 s median | [`evaluation/`](evaluation/README.md) |
| Two readers | 21 of 29 wrong words highlighted, 18 of 178 right words | [`evaluation/`](evaluation/README.md) |

> [!IMPORTANT]
> Every letter on the demo cards is a pen stroke written by a real person: four writers of the UJI Pen Characters
> data set (CC BY 4.0). The reading samples are real handwriting by people with Parkinson's disease or essential
> tremor.

## Run it

Node.js 22.12 or later.

```bash
git clone https://github.com/Marc-Dvci/in-my-hand && cd in-my-hand
npm ci
npm test                 # 94 tests, no network, no keys
npm run typecheck && npm run lint
```

Against your own Amplify backend (AWS CLI 2.43 or later, with `aws amplifygen3`):

```bash
aws amplifygen3 local run                    # Docker: local PostgreSQL, sign-in and Data API, then the dev server
# or deploy a preview and point the dev server at it:
node scripts/deploy.mjs preview
aws amplifygen3 backend info --env preview   # put the URL and key in .env.local (see .env.example)
npm run dev & npm run dev:api
```

Reading needs Amazon Bedrock: set `BEDROCK_API_KEY` (a Bedrock API key) or AWS credentials allowed to call the
`bedrock-mantle` endpoint. Without them the app offers typing instead.

```bash
AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... npm run test:guard   # creates throwaway users
BASE_URL=https://<your app> npm run test:e2e
AWS_PROFILE=<profile> REPEATS=3 npx tsx evaluation/reading-benchmark.ts
```

## Layout

| Path | What |
|---|---|
| `src/core/` | The handwriting engine: glyphs, layout, line segmentation, measures, SVG and plotter output |
| `src/pages/`, `src/components/` | The app |
| `server/` | The reading route: readers, doubt marking, allowance |
| `migrations/` | The schema and every rule of the guard |
| `scripts/` | Sample hands from UJI Pen Characters, packaging, deployment, screenshots |
| `evaluation/` | The reading benchmark: samples, ground truth, results |
| `tests/` | Unit, guard and end-to-end tests |

## Credits

- Sample hands: UJI Pen Characters v2 (writers UJI-W02, UJI-W11, UPV-W18 and UPV-W21, recorded at Universitat Jaume I
  and Universitat Politècnica de València), D. Llorens, F. Prat, A. Marzal, J. M. Vilar, UCI Machine Learning
  Repository, [doi:10.24432/C5FG8S](https://doi.org/10.24432/C5FG8S), CC BY 4.0.
- Handwriting samples: J.-M. Charcot, *Leçons sur les maladies du système nerveux* (1884) and *Lectures on the
  Diseases of the Nervous System* (1879), public domain; Eklund et al., *J Neural Transm* 2022, Fig. 1,
  [CC BY 4.0](https://doi.org/10.1007/s00702-022-02517-1).
- Fonts: Atkinson Hyperlegible Next and Fraunces, SIL Open Font License.

Code: [MIT](LICENSE).
