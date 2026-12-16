/** A word in a comparable form: composed, lower case, without surrounding punctuation. */
export function wordKey(w: string): string {
  if (!/[\p{L}\p{N}]/u.test(w)) return '';
  return w
    .normalize('NFC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^[\s"'«»([]+|[\s"'«».,;:!?)\]–—-]+$/g, '');
}

/** Matching pairs in a longest common subsequence. Anchor equal ends before solving the changed span. */
export function aligned<A, B>(a: A[], b: B[], same: (x: A, y: B) => boolean = (x, y) => (x as unknown) === y): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, j = 0, n = a.length, m = b.length;
  while (i < n && j < m && same(a[i], b[j])) out.push([i++, j++]);
  while (i < n && j < m && same(a[n - 1], b[m - 1])) { n--; m--; }
  const left = i, right = j;
  const dp = Array.from({ length: n - left + 1 }, () => new Uint16Array(m - right + 1));
  for (let x = n - 1; x >= left; x--) {
    const row = dp[x - left], next = dp[x - left + 1];
    for (let y = m - 1; y >= right; y--) {
      const k = y - right;
      row[k] = same(a[x], b[y]) ? next[k + 1] + 1 : Math.max(next[k], row[k + 1]);
    }
  }
  while (i < n && j < m) {
    if (same(a[i], b[j])) out.push([i++, j++]);
    else if (dp[i - left + 1][j - right] >= dp[i - left][j - right + 1]) i++;
    else j++;
  }
  while (n < a.length) out.push([n++, m++]);
  return out;
}

export interface EditableWord {
  text: string;
  crossed: boolean;
  underlined: boolean;
  doubt?: boolean;
  alternative?: string;
}

export function wordsOf(text: string, previous: EditableWord[]): EditableWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const words: EditableWord[] = tokens.map((t) => ({ text: t, crossed: false, underlined: false }));
  for (const [i,j] of aligned(previous.map((w) => w.text), tokens)) words[j] = previous[i];
  return words;
}

/** Anchor a suggestion to the next surviving word when text is inserted or removed. */
export function moveGaps(gaps: { before:number; text:string }[], prior: EditableWord[], next: EditableWord[]) {
  const anchors = aligned(prior.map(w=>w.text),next.map(w=>w.text));
  return gaps.map((gap) => {
    const right = anchors.find(([i]) => i >= gap.before);
    const before = right ? right[1] - (right[0]-gap.before) : next.length - (prior.length-gap.before);
    return { ...gap, before: Math.max(0, before) };
  });
}
