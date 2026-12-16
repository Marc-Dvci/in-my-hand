import { Link } from 'react-router';
import { IMPAIRED_SAMPLES, LETTER_SAMPLES } from '../lib/samples';
import { GuardRules } from './Landing';

export function How() {
  return (
    <div className="shell narrow">
      <h1>How In My Hand works</h1>
      <p className="lede">
        A bank of real pen strokes, a reader for shaky handwriting, and a database that decides who may write in whose
        hand.
      </p>

      <section>
        <h2>The bank</h2>
        <p>
          Each letter is written in a ruled box. The app records the pen path itself, point by point, and stores it in
          units of the writer's own letter height, with the baseline at zero. One version is enough. Extra versions let repeated letters vary.
        </p>
        <p>
          With permission, family members can upload photos of old letters. The owner or uploader can ask Amazon Bedrock to read them.
          A relative can trace a missing character over a photo. The owner decides which traces to accept.
        </p>
      </section>

      <section>
        <h2 id="lift">Letters and words from old letters</h2>
        <p>
          Amazon Bedrock reads the photo. The app then fits the text of each line to the ink, letter by letter: an l must
          reach up, a y must reach down, words stand apart. Where the tail of a y runs into the line below, the pen’s path
          decides which ink belongs to which line.
        </p>
        <p>
          Each word is cut where the pen joins one letter to the next. The app learns the shape this hand gives each letter
          from the whole page, then cuts every word again with those shapes. For each letter it keeps the path of the pen and
          the width of the ink at every point, so thick and thin strokes stay as the writer pressed them. This runs in the
          browser, in a few seconds for a full page.
        </p>
        <p>
          The family picks the best copy of each letter from a grid. Words that came out cleanly are also kept whole, with the
          writer’s own joins. A new card is planned word by word, in as few pieces as possible: the whole word where the letter
          has it, a run of letters where it has part of it, single letters in the gaps. Every piece can be traced back to its
          place in the photo. The <Link to="/about">home page</Link> shows this on a letter from 1897.
        </p>
      </section>

      <section>
        <h2 id="samples">One message, two sets of letters</h2>
        <p>Each writer in UJI Pen Characters drew the alphabet twice. Compare the capital L and the shape of the D in these three layouts.</p>
        <figure style={{margin:0}}>
          <a href="/shape-study.svg"><img src="/shape-study.svg" alt="Love, Dad. Two cards use separate sets of letters from UJI-W11. The third uses UJI-W02." /></a>
          <figcaption className="small muted">Cards assembled from individual letters. <Link to="/credits">UJI Pen Characters · CC BY 4.0</Link></figcaption>
        </figure>
        <p>For 59 of 60 writers, the shapes in the first set were closer to that writer’s second set than to the median of the other writers.
          The comparison used the eight distinct characters in “Love, Dad”. It measures how steady a writer’s letters are.</p>
      </section>
      <section>
        <h2>The card</h2>
        <p>
          Writers can type or draw a message. Two vision models on Amazon Bedrock attempt to read the drawing in parallel.
          Kimi K2.5 supplies the draft. Qwen3-VL supplies another reading. A comparison highlights different words and possible omissions.
          The writer can pick a reading or type a correction. With one reader, check every line directly against the original. The layout then places one banked letter after another,
          varies repeated letters when alternatives exist, and lets the baseline wander a little, as a hand
          does. A line too long for the card wraps between words, so the letters keep a natural size. Letters are
          moved and scaled as whole shapes, and ink from an old letter keeps its width. The model supplies text only.
        </p>
        <p>
          The share from stored letters measures path length. New approvals record separate totals for captured letters, accepted traces, sample letters and added marks or joins. Source labels describe how the entries were saved. On approval, the database compares each letter with a stored shape, checks the text and reading order,
          checks that ink from an old letter keeps its stored width, limits joins and marks, and measures the finished paths.
        </p>
      </section>

      <section>
        <h2>How well it reads</h2>
        <p>
          Nine models each read 13 public images three times. Kimi matched nine of 13 after normalization on each run, with a mean
          character error rate of 6.24%. In a separate replay of paired readings, the comparison flagged 39 of 201 returned words.
          It caught 21 of 23 wrong words and flagged 18 correct words. Standalone punctuation is excluded.
          Nine images repeat one Finnish sentence. The four historical samples proved harder.
          These results describe this small set. Always check the full text.
        </p>
      </section>

      <section>
        <h2>The guard</h2>
        <GuardRules />
        <p style={{ marginTop: 18 }}>
          Each rule is a row level security policy, a trigger or a function in the app's PostgreSQL database on AWS
          Amplify. The browser talks to the database directly with the user's own session, so the rules apply to every
          request, whatever page or tool sends it. The only server code reads handwriting with Amazon Bedrock, and it too
          calls the database as the signed-in user.
        </p>
      </section>

      <section>
        <h2>Built on AWS</h2>
        <ul>
          <li>AWS Amplify hosting, with a managed PostgreSQL database, sign-in and the Data API</li>
          <li>Row level security policies, triggers and functions for every rule of the guard</li>
          <li>Amazon Bedrock (Kimi K2.5 and Qwen3-VL) to read handwriting and old letters, using server-side credentials</li>
          <li>A Node.js API route on Amplify compute for the reading calls</li>
        </ul>
        <p>
          <Link to="/credits">Credits and sources</Link>
        </p>
      </section>
    </div>
  );
}

export function Credits() {
  return (
    <div className="shell narrow">
      <h1>Credits</h1>
      <section>
        <h2>Sample hands</h2>
        <p>
          The sample hands are real pen strokes from the UJI Pen Characters data set, version 2: 60 writers, recorded
          at Universitat Jaume I (UJI) and Universitat Politècnica de València (UPV), who each wrote every letter
          twice on a tablet. The four sample hands are writers UJI-W02, UJI-W11, UPV-W18 and UPV-W21. D. Llorens, F. Prat, A. Marzal, J. M. Vilar, UCI Machine Learning
          Repository, <a href="https://doi.org/10.24432/C5FG8S">doi:10.24432/C5FG8S</a>, licensed under{' '}
          <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. The strokes are scaled to each
          writer's letter height and placed on a baseline; their shapes are unchanged. Acute and diaeresis accents are
          the accent strokes of the writer's own “é” and “ü”.
        </p>
      </section>
      <section>
        <h2>Handwriting samples</h2>
        <ul>
          {IMPAIRED_SAMPLES.map((s) => (
            <li key={s.id}>
              {s.title}: {s.credit}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Old letter</h2>
        <ul>
          {LETTER_SAMPLES.map((s) => (
            <li key={s.id}>
              {s.title}: {s.credit}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Reading benchmark samples</h2>
        <ul>
          <li>
            J.-M. Charcot, <em>Leçons sur les maladies du système nerveux</em>, tome 1 (1884), Figs. 30, 31 and 32, and{' '}
            <em>Lectures on the Diseases of the Nervous System</em> (1879), Fig. 7. Public domain.
          </li>
          <li>
            Eklund et al., <em>Journal of Neural Transmission</em> (2022), Fig. 1, <a href="https://doi.org/10.1007/s00702-022-02517-1">doi:10.1007/s00702-022-02517-1</a>, licensed under{' '}
            <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
          </li>
        </ul>
      </section>
      <section>
        <h2>Sources</h2>
        <ul>
          <li>
            Micrographia in Parkinson's disease:{' '}
            <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC7428504/">Kanno et al. (PMC7428504)</a>
          </li>
          <li>
            Cued handwriting training:{' '}
            <a href="https://lirias.kuleuven.be/bitstream/123456789/525546/1/Manuscript-Amplitude%20training%20for%20micrographia_MovDisord_Lirias%20version.pdf">
              Nackaerts et al., Movement Disorders
            </a>
          </li>
        </ul>
      </section>
    </div>
  );
}
