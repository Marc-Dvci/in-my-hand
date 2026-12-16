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

/** Old letters in the public domain, for trying the letter finder without a family archive. */
export const LETTER_SAMPLES = [
  {
    id: 'tuskegee-1897',
    src: '/samples/tuskegee-1897.jpg',
    title: 'A letter from Tuskegee, 8 January 1897',
    credit:
      'Unsigned letter from a Tuskegee Institute administrator to Alice Mary Longfellow, 8 January 1897. Longfellow House–Washington’s Headquarters National Historic Site (National Park Service), archives 1007.001/002.003-001#047, via Wikimedia Commons. Public domain. Handwritten part shown.',
    lines: [
      'Dear Miss Longfellow.',
      'Accompanying this letter',
      'of mine is one from Robert Williams a',
      'young man who is being benefitted by your',
      'gifts to our work.',
      'You will see by this letter that he is not',
      'ready to leave school but he is doing hard',
      'and earnest work to make him self fit to',
      'go out after graduating and pass on others',
      'what he has got here. This is what we hope',
      'to accomplish for these young people, to give',
      'them the lessons of helping their fellow men',
      'who are less fortunate than themselves',
      'This young man tells to you his own story',
      'and I feel that I ought to thank you especially',
      'for your interest in us and those you aid.',
      'The burden here is certainly a heavy one',
      'but as long as we can bear up and do good',
      'we shall press on.',
      'Our work for the year is moving on well',
      'we hope we shall prove our selves worthy',
      'of the friends in the North.',
    ],
  },
] as const;
