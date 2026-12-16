# What the readers catch, and how well a rebuilt hand reads

Run `npm run replay` from the repository root to verify both saved reading runs without credentials. The [read-back test](#read-back) measures cards written in the hand of the 1897 letter. The [shape experiment](#letter-shapes) uses a separate public dataset.

In My Hand reads what a person writes with the hand they have today, then they confirm each line. This folder
measures which vision model reads that writing best, using the app’s reading code
([`server/mantle.ts`](../server/mantle.ts)).

## The samples

13 images of real handwriting by people with Parkinson's disease (PD) or essential tremor (ET), with known text
([`ground-truth.json`](ground-truth.json), written before any model was scored):

| Images | Writers | Text | Source |
|---|---|---|---|
| `fin_a1` to `fin_c3` | 9 people (7 PD, 2 ET), aged 57 to 80: no micrographia, consistent micrographia, progressive micrographia | "Tänään on kaunis päivä" (Finnish) | Eklund et al., J Neural Transm 2022, Fig. 1, [CC BY 4.0](https://doi.org/10.1007/s00702-022-02517-1) |
| `fig30` | A patient with PD, 18 November 1877, two lines | "J'ai changé mon écriture depuis quelques mois au point qu'il m'est devenu très pénible d'écrire ma lettre" (two readings of the last words accepted) | Charcot, *Leçons sur les maladies du système nerveux*, tome 1, 1884, p. 421, public domain |
| `fig31`, `fig32` | Patients with PD | "La démarche est aussi gênée La démarche", "Que voulez-vous ?" | Same, Figs. 31 and 32 |
| `metzger` | A patient with PD, 1869 | "Catherine Metzger 13 Octobre 1869" | Charcot, *Lectures on the Diseases of the Nervous System*, 1879, Fig. 7, public domain |

## The score

Character error rate (CER): edits between what the model read and what the person wrote, divided by the length of
the text, after composing accents, straightening apostrophes and collapsing spaces. Case and accents count. Every
model read every image three times at temperature 0.

## Results

[`results/reading-2026-12-08.json`](results/reading-2026-12-08.json), 3 runs of 13 samples per model:

| Model | Where | CER (mean of 3 runs) | Range | Normalized matches per run | Median single-reader time |
|---|---|---|---|---|---|
| qwen3.8-flash | – | 3.2% | 1.9 to 5.3% | 8.3 of 13 | 6.1 s |
| **Kimi K2.5** (`moonshotai.kimi-k2.5`) | **Amazon Bedrock** | **6.2%** | 4.6 to 8.1% | **9.0 of 13** | **1.4 s** |
| **Qwen3-VL 235B** (`qwen.qwen3-vl-235b-a22b-instruct`) | **Amazon Bedrock** | **6.2%** | 6.2 to 6.2% | 6.0 of 13 | 3.0 s |
| qwen3-vl-plus | – | 17.8% | 17.2 to 18.8% | 5.0 of 13 | 2.3 s |
| Ministral 3 14B | Amazon Bedrock | 19.2% | 18.9 to 19.5% | 3.0 of 13 | 1.3 s |
| Gemma 3 27B | Amazon Bedrock | 31.3% | 31.1 to 31.4% | 4.0 of 13 | 3.0 s |
| qwen-vl-ocr | – | 33.6% | 33.6 to 33.6% | 0 of 13 | 1.6 s |
| Mistral Large 3 | Amazon Bedrock | 35.2% | 34.5 to 36.3% | 2.3 of 13 | 1.5 s |
| Nemotron Nano 12B v2 VL | Amazon Bedrock | 37.2% | 36.5 to 38.2% | 1.0 of 13 | 1.5 s |

In the nine-model comparison Kimi matched 24/39 readings literally and 27/39 after normalization. The normalized split was 24/27 for the nine Finnish samples and 3/12 for four historical samples. The character error rate is the mean of per-image edit rates, capped at 100% per image. The nine-model comparison gave Kimi 6.24%. The separate [paired rerun](results/reading-2026-12-08-moonshotai.kimi-k2.5+qwen.qwen3-vl-235b-a22b-instruct.json) gave 6.54%. The 1.4 seconds in the table describes Kimi alone.

## Review volume

The [replay](replay.ts) recomputes the original character metrics and applies the version 2 [word scorer](reading-benchmark.ts) to the 78 detailed readings. All results reuse the same 13 images. The thresholds were selected after viewing the results. Repeated images and the shared Finnish sentence limit generalization.

The old comparison counted standalone punctuation, including three dashes and three question marks. It reported 21 of 29 wrong tokens flagged out of 207 returned tokens, with 18 false alarms. The saved files retain that original result.

Version 2 removes standalone punctuation on both sides, folds case, normalizes apostrophes and preserves accents. It uses minimum edit distance against the nearest accepted reference, counting substitutions, inserted words and missing words separately. Backtracking prefers equal words, then substitutions, then extra returned words. The reviewer aligns the two model outputs using a longest common subsequence. It shows a gap if the second model alone returned words. Flag counts below cover returned words only.

| First reader | Returned | Substitutions | Insertions | Deletions | Reference words | Possible gaps shown |
|---|---:|---:|---:|---:|---:|---:|
| Kimi | 201 | 23 | 0 | 0 | 201 | 0 |
| Qwen | 198 | 27 | 0 | 3 | 201 | 3 |

| Review rule | Words flagged | Errors flagged | Correct words flagged | Wrong returned words missed |
|---|---:|---:|---:|---:|
| Kimi confidence ≤ 0.70, whole line | 35 | 18 | 17 | 5 |
| Kimi confidence ≤ 0.80, whole line | 122 | 21 | 101 | 2 |
| Kimi checked by Qwen | 39 | 21 | 18 | 2 |
| Qwen checked by Kimi | 36 | 25 | 11 | 2 |

The pair highlighted 83 fewer words than the 0.80 rule at the same error count. Just 21 of the 39 highlighted words were actually wrong. This supports offering alternatives and allowing free edits. No time savings or accuracy on new writers were measured. Kimi remains first because it returned fewer wrong words and no deletions here.

The first paired run on Metzger illustrates why manual review stays available. It proposed “Montagu” and “Montgomer”. The reference says “Metzger”. All three paired runs disagreed on 1859 versus 1869. A [later live run](../docs/screens/confirm-live.png) agreed on 1869 and disagreed elsewhere. Individual results vary.

## Read back

Can a card written in a hand rebuilt from an old letter be read? [`read-back.ts`](read-back.ts) finds the letters of the 1897 letter with the app's own letter finder, writes 12 card messages in that hand as the app does, and has both Amazon Bedrock readers read a picture of each card without being told what it says. It uses the app's own reader and waits (`card` mode in [`server/mantle.ts`](../server/mantle.ts)). A word counts as read when either reader saw it, as in the app. Words read as something else are written once more with other ink, as **Write it with other letters** does, and read again.

| Letters found with | Words read on the first pass | After one rewrite | Cards with every word read | Reads with both readers |
|---|---:|---:|---:|---:|
| The checked transcription | **157 of 166** (94.6%) | 158 | 6 of 12, then 8 | 18 of 18 |
| Bedrock's reading, uncorrected | 155 of 166 (93.4%) | 161 | 5 of 12, then 8 | 19 of 19 |

Results: [checked](results/read-back-2026-12-16-checked.json), [uncorrected](results/read-back-2026-12-16-bedrock.json). The uncorrected reading is the one Bedrock returned in the production app on 16 December ([`samples/tuskegee-1897-bedrock-reading.json`](samples/tuskegee-1897-bedrock-reading.json)): it reads "gift" for "gifts", "pass on to others" for "pass on others" and "lesson" for "lessons", so a few letters carry the wrong label. The median reading time was 4.0 s for Kimi K2.5 and 8.3 s for Qwen3-VL. Four of the nine misses of the first run were names (Rose, Nora, Tom, Wes), which the letter never writes. Readings vary from run to run; one run per condition is shown.

```bash
AWS_PROFILE=<profile> npx tsx evaluation/read-back.ts            # checked transcription
AWS_PROFILE=<profile> npx tsx evaluation/read-back.ts --reading bedrock
```

## Letter shapes

![The same words built from three different sets of strokes](../public/shape-study.svg)

Download [UJI Pen Characters v2](https://doi.org/10.24432/C5FG8S) and extract `ujipenchars2.txt`. From the repository root run

```bash
node --import tsx evaluation/shape-study.ts /path/to/ujipenchars2.txt
```

The [script](shape-study.ts) separates repetitions before computing each bank’s x-height. For the 60 writers, it renders “Love, Dad” twice and checks for gaps and overflow. All 120 layouts passed. For the geometry test, each of eight distinct characters contributes equally. It resamples pen paths at 32 equal arc-length positions without connecting pen lifts, then averages nearest-point distances in both directions. Each first set is compared with all 60 second sets.

The median within-writer distance was **0.0978** in x-height units. The median of the 60 other-writer medians was **0.1417**. In [59 of 60 cases](results/shape-study.json) the within-writer distance was below the corresponding other-writer median. This is an exploratory test on letters collected in one protocol, using one short message. It does not measure recognition, identity, disability outcomes or long-term changes. The graphic assembles isolated characters. Neither writer wrote this message as a sentence.

UJI Pen Characters v2, D. Llorens, F. Prat, A. Marzal and J. M. Vilar, UCI Machine Learning Repository, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The graphic uses independently rescaled and positioned strokes from UJI-W11 and UJI-W02.

## Run a new reading benchmark

These calls require credentials and incur model usage. The saved December results stay unchanged.


```bash
AWS_PROFILE=<profile> REPEATS=3 npx tsx evaluation/reading-benchmark.ts
# add DASHSCOPE_API_KEY=<key> to include qwen3.8-flash, qwen3-vl-plus and qwen-vl-ocr
# MODELS=moonshotai.kimi-k2.5,qwen.qwen3-vl-235b-a22b-instruct to run a subset
```

The AWS credentials need access to Amazon Bedrock's OpenAI-compatible endpoint (`bedrock-mantle`).
