import { Bank, type Glyph, type NormalizedGlyph } from '../core';

export interface SampleHandFile {
  id: string;
  name: string;
  credit: string;
  licence: string;
  source: string;
  glyphs: (NormalizedGlyph & { ch: string; note: string })[];
}

export interface SampleHandInfo {
  id: string;
  name: string;
  credit: string;
  glyphs: number;
}

const cache = new Map<string, Promise<SampleHandFile>>();

export async function sampleHands(): Promise<SampleHandInfo[]> {
  const r = await fetch('/hands/index.json');
  return r.json();
}

export function sampleHand(id: string): Promise<SampleHandFile> {
  let p = cache.get(id);
  if (!p) {
    p = fetch(`/hands/${id}.json`).then((r) => {
      if (!r.ok) throw new Error(`Sample hand ${id} not found`);
      return r.json();
    });
    cache.set(id, p);
    void p.catch(() => cache.delete(id));
  }
  return p;
}

export function sampleBank(hand: SampleHandFile): Bank {
  const glyphs: Glyph[] = hand.glyphs.map((g, i) => ({ ...g, id: String(i + 1), source: 'sample' }));
  return new Bank(glyphs);
}

/** Real handwriting by people with Parkinson's disease, free to use, offered as test input. */
export const IMPAIRED_SAMPLES = [
  {
    id: 'charcot-1884-fig30',
    src: '/samples/charcot-1884-fig30.png',
    title: 'A patient with Parkinson’s disease, 18 November 1877',
    text: "J'ai changé mon écriture depuis quelques mois au point / qu'il m'est devenu très pénible d'écrire mes lettres",
    english: 'My handwriting has changed over the last few months, so much that writing my letters has become very painful.',
    credit: 'Jean-Martin Charcot, Leçons sur les maladies du système nerveux, tome 1 (1884), Appendix III, p. 421, Fig. 30. Public domain.',
  },
  {
    id: 'charcot-1879-metzger',
    src: '/samples/charcot-1879-metzger.png',
    title: 'Catherine Metzger, 13 October 1869',
    text: 'Catherine Metzger / 13 Octobre 1869',
    english: 'A name and a date, written by a patient with Parkinson’s disease.',
    credit: 'Jean-Martin Charcot, Lectures on the Diseases of the Nervous System (1879), Lecture V, Fig. 7. Public domain.',
  },
] as const;
