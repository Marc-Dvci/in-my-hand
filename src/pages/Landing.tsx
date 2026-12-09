import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CardView, ShareMeter } from '../components/CardView';
import { layoutCard, linesFromTyped, type CardLayout } from '../core';
import { DEMO_HAND } from '../lib/demo';
import { IMPAIRED_SAMPLES, sampleBank, sampleHand } from '../lib/samples';

export function GuardRules() {
  return (
    <ul className="guard-list">
      <li>
        <strong>Only the owner can use their hand.</strong> The letters are readable by the owner's own session and by
        nobody else, family included.
      </li>
      <li>
        <strong>A helper drafts, the owner approves.</strong> A daughter or a carer can prepare a card. Only the owner's
        approval puts their ink on it, and only approved cards print or send.
      </li>
      <li>
        <strong>The ink is checked.</strong> Before an approval counts, the database compares every stroke on the card
        with the owner's bank, checks that the ink writes the card's words letter by letter, and measures the share of
        the ink that is their own strokes.
      </li>
      <li>
        <strong>Never a signature.</strong> A card cannot contain the owner's name or initials, so the hand cannot be
        used to sign anything.
      </li>
      <li>
        <strong>Every card has a check link.</strong> Anyone can confirm whose hand wrote it and that the owner approved
        it on that date. The check link has its own code and never opens the card.
      </li>
      <li>
        <strong>Cards for later.</strong> A card can be sealed until a date, such as a granddaughter's eighteenth
        birthday. Until then nobody can read it, the owner included.
      </li>
      <li>
        <strong>The hand closes.</strong> When two family members confirm the owner has died, no new card can be made
        in their hand. Sealed cards still open on their dates.
      </li>
    </ul>
  );
}

export function Landing() {
  const [card, setCard] = useState<CardLayout | null>(null);
  const sample = IMPAIRED_SAMPLES[0];

  useEffect(() => {
    sampleHand(DEMO_HAND).then((hand) =>
      setCard(
        layoutCard(linesFromTyped('Joyeux Noël Léa,\nI hope you like the book\nabout birds.\n\nLove, Grandpa'), sampleBank(hand), {
          seed: 11,
          widthMm: 148,
          heightMm: 105,
          accentFallback: true,
        }),
      ),
    );
  }, []);

  return (
    <div className="shell">
      <section className="hero">
        <div>
          <h1>In My Hand</h1>
          <p className="tagline">Write with the hand you have. Your family reads the hand you had.</p>
          <p className="lede">
            For people whose handwriting is changing with Parkinson's disease, a tremor, or after a stroke. You keep
            writing cards as you can today, shaky, small or with the other hand. The card comes out in your own
            handwriting from before: every letter on it is a stroke you really wrote.
          </p>
          <div className="row" style={{ marginTop: 24 }}>
            <Link className="btn" to="/start?demo=1">
              Try it with a demo family
            </Link>
            <Link className="btn ghost" to="/start">
              Keep my own hand
            </Link>
          </div>
          <p className="small muted" style={{ marginTop: 14 }}>
            The demo creates a family of three in your browser in a few seconds. No email needed.
          </p>
        </div>
        <div className="hero-art">
          <figure>
            <img src={sample.src} alt="Shaky handwriting in French that shrinks along the line" width={1400} height={281} />
            <figcaption>
              “My handwriting has changed over the last few months, so much that writing my letters has become very
              painful.” Written by a patient with Parkinson's disease, 18 November 1877.
            </figcaption>
          </figure>
          <div className="arrow-down" aria-hidden="true">
            ↓ with In My Hand
          </div>
          <figure>
            {card ? (
              <CardView layout={card} label="A card in neat handwriting: Joyeux Noël Léa, I hope you like the book about birds. Love, Grandpa." />
            ) : (
              <div className="card-sheet" style={{ aspectRatio: '148 / 105' }} />
            )}
            <figcaption>
              A card laid out from real pen strokes of a writer in the UJI Pen Characters set.{' '}
              {card && <ShareMeter share={card.realShare} />}
            </figcaption>
          </figure>
        </div>
      </section>

      <section>
        <h2>How it works</h2>
        <div className="steps">
          <div>
            <h3>Keep the hand you had</h3>
            <p>
              While you still can, write each letter a few times on a phone or tablet. The app keeps the pen strokes
              themselves. If it is too late for that, your family rebuilds your hand by tracing letters from your old
              postcards.
            </p>
          </div>
          <div>
            <h3>Write with the hand you have</h3>
            <p>
              Write the card as you can. Two models on Amazon Bedrock read it, and any word they read differently is
              highlighted for you to check. Your words, line breaks and crossings-out stay yours. Only the hand is
              restored.
            </p>
          </div>
          <div>
            <h3>Send it in ink</h3>
            <p>
              Print it at true size, send a pen plotter the stroke file, or share a link. Each card shows how much of
              its ink is your own strokes, and carries a link anyone can use to check it.
            </p>
          </div>
        </div>
      </section>

      <section className="two">
        <div>
          <h2>Only you can write in your hand</h2>
          <p className="muted">
            Handwriting works like a signature, so In My Hand guards it like one. Each rule below is a rule of the
            database itself, enforced on every request.
          </p>
          <GuardRules />
        </div>
        <div>
          <h2>Why it matters</h2>
          <p>
            Micrographia, writing that shrinks and becomes hard to read, affects between 30% and 60% of people with
            Parkinson's disease in most studies.{' '}
            <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC7428504/">Source</a>. A stroke often takes the writing
            hand. People who are told they will lose their voice are advised to bank it while they can. Nobody banks
            their handwriting, yet it is one of the most personal things a family keeps.
          </p>
          <p>
            In My Hand comes with optional guide lines on the writing screen that invite bigger letters, and a private
            record of your own writing over time.
          </p>
          <Link to="/how">How it is built</Link>
        </div>
      </section>
    </div>
  );
}
