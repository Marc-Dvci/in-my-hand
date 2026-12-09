# Reading handwriting from a tremor: which model?

In My Hand reads what a person writes with the hand they have today, then they confirm each line. This folder
measures which vision model reads that writing best, using the exact reader the app runs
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

| Model | Where | CER (mean of 3 runs) | Range | Samples read exactly, per run | Median time |
|---|---|---|---|---|---|
| qwen3.8-flash | Alibaba Model Studio | 3.2% | 1.9 to 5.3% | 8.3 of 13 | 6.1 s |
| **Kimi K2.5** (`moonshotai.kimi-k2.5`) | **Amazon Bedrock** | **6.2%** | 4.6 to 8.1% | **9.0 of 13** | **1.4 s** |
| **Qwen3-VL 235B** (`qwen.qwen3-vl-235b-a22b-instruct`) | **Amazon Bedrock** | **6.2%** | 6.2 to 6.2% | 6.0 of 13 | 3.0 s |
| qwen3-vl-plus | Alibaba Model Studio | 17.8% | 17.2 to 18.8% | 5.0 of 13 | 2.3 s |
| Ministral 3 14B | Amazon Bedrock | 19.2% | 18.9 to 19.5% | 3.0 of 13 | 1.3 s |
| Gemma 3 27B | Amazon Bedrock | 31.3% | 31.1 to 31.4% | 4.0 of 13 | 3.0 s |
| qwen-vl-ocr | Alibaba Model Studio | 33.6% | 33.6 to 33.6% | 0 of 13 | 1.6 s |
| Mistral Large 3 | Amazon Bedrock | 35.2% | 34.5 to 36.3% | 2.3 of 13 | 1.5 s |
| Nemotron Nano 12B v2 VL | Amazon Bedrock | 37.2% | 36.5 to 38.2% | 1.0 of 13 | 1.5 s |

## Two readers, and the words they disagree on

The app reads every image with Kimi K2.5 and Qwen3-VL at the same time. It keeps Kimi's reading and highlights
each word Qwen3-VL read differently, so the writer checks those first. The comparison is plain code
(`markDoubts` in [`server/reading.ts`](../server/reading.ts)): a word-level longest common subsequence.

[`results/reading-2026-12-08-moonshotai.kimi-k2.5+qwen.qwen3-vl-235b-a22b-instruct.json`](results/reading-2026-12-08-moonshotai.kimi-k2.5+qwen.qwen3-vl-235b-a22b-instruct.json),
3 runs of the 13 samples:

| First reader | Checked by | Wrong words highlighted | Right words highlighted |
|---|---|---|---|
| **Kimi K2.5** | **Qwen3-VL** | **21 of 29 (72%)** | **18 of 178 (10%)** |
| Qwen3-VL | Kimi K2.5 | 25 of 33 (76%) | 11 of 171 (6%) |

Words are counted in the first reader's own readings, so each order has its own total: Kimi K2.5 wrote 207 words
over the three runs (29 wrong, 178 right), Qwen3-VL 204 (33 wrong, 171 right). Both orders leave 8 wrong words
unhighlighted. Kimi K2.5 goes first because its reading needs fewer corrections (29 wrong words against 33, and 9
samples exact per run against 6); with Qwen3-VL first, the writer would see fewer false alarms (11 against 18).

The app runs on Amazon Bedrock. Kimi K2.5 and Qwen3-VL are the two best readers there, and they run in parallel:
the writer waits for the slower of the two: about 3 seconds when both are warm, and 8 to 18 seconds for the first
reading after a quiet spell. Qwen3-VL gets at most 6 seconds after Kimi K2.5 answers; past that, the reading comes back
without highlighted words and the page asks the writer to check every line ([`pairedReader`](../server/mantle.ts)).

## Run it

```bash
AWS_PROFILE=<profile> REPEATS=3 npx tsx evaluation/reading-benchmark.ts
# add DASHSCOPE_API_KEY=<key> to include the Alibaba Model Studio models
# MODELS=moonshotai.kimi-k2.5,qwen.qwen3-vl-235b-a22b-instruct to run a subset
```

The AWS credentials need access to Amazon Bedrock's OpenAI-compatible endpoint (`bedrock-mantle`).
