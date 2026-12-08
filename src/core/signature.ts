/**
 * The owner's name and initials are never written in their hand. The database enforces this
 * on every card (private.signature_hit); this mirror lets the page say so before saving.
 */
export function signatureHit(text: string, words: string[]): string | null {
  const hay = text.toLowerCase();
  for (const w of words) {
    const needle = w.trim().toLowerCase();
    if (!needle) continue;
    const escaped = needle.replace(/[.^$*+?()[\]{}|\\-]/g, '\\$&');
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(hay)) return w;
  }
  return null;
}

/** Suggested signature words from a full name: the name, each part, and the initials. */
export function signatureWordsFor(fullName: string): string[] {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return [];
  const initials = parts.map((p) => p[0].toUpperCase());
  const out = new Set<string>([parts.join(' '), ...parts.filter((p) => p.length > 1)]);
  if (initials.length > 1) {
    out.add(initials.join(''));
    out.add(initials.join('.') + '.');
  }
  return [...out];
}
