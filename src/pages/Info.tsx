import { Link } from 'react-router';
import { IMPAIRED_SAMPLES } from '../lib/samples';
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
          units of the writer's own letter height, with the baseline at zero. Three versions of each letter is best:
          nobody writes the same “e” twice, and a card that repeats one shape looks like a font.
        </p>
        <p>
          A family can also rebuild a hand that can no longer write. They photograph old letters; Amazon Bedrock reads
          them, so the family can search them, and the app points at words that hold the missing characters. A relative
          traces the letter over the photo, and it enters the bank only when the owner accepts it.
        </p>
      </section>

      <section>
        <h2>The card</h2>
        <p>
          The writer writes as they can. Two vision models on Amazon Bedrock read the writing at the same time: Kimi
          K2.5 gives the reading, and Qwen3-VL checks it. Code compares the two word by word and highlights every word
          they read differently, and the writer confirms each line, so the words, line breaks and crossings-out are
          theirs. The layout then places one banked letter after another,
          chooses among the versions so no two neighbours repeat, and lets the baseline wander a little, as a hand
          does. A line too long for the card wraps between words, so the letters keep a natural size. Letters are
          moved and scaled whole: no point of a stroke is redrawn, and no model draws anything.
        </p>
        <p>
          Every card reports its <strong>own-stroke share</strong>: the length of ink that comes from the person's
          strokes, divided by all the ink on the card. Joins between letters of a joined hand, crossing-out lines and
          underlines are the only other ink. When the owner approves a card, the database checks that every stroke on
          it is one of the owner's banked strokes, in its order, moved and scaled whole; that the letters of the ink are
          the card's words, in order, each word on its line and apart from the next; that joins stay short and marks
          stay level. It then measures the share from the ink itself.
        </p>
      </section>

      <section>
        <h2>How well it reads</h2>
        <p>
          Nine vision models read 13 samples of real handwriting by people with Parkinson's disease or essential tremor,
          three times each. On Amazon Bedrock, Kimi K2.5 read 9 of the 13 samples exactly, with a character error rate
          of 6.2%. With Qwen3-VL checking it, 21 of its 29 wrong words were highlighted for the writer, against 18 of
          178 right words.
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
          <li>Amazon Bedrock (Kimi K2.5 and Qwen3-VL) to read handwriting and old letters, with its API key in an Amplify secret</li>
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
            <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC7428504/">Thomas et al., review (PMC7428504)</a>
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
