/** The characters the bank asks for, in the order the banking screen prompts them. */
export const LOWER = 'abcdefghijklmnopqrstuvwxyz';
export const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const DIGITS = '0123456789';
export const ACCENTED = 'éèêàçùôîëïâû';
export const MARKS = ['´', '`', '^', '¨', '¸'];
export const PUNCT = ".,!?'-:;()";

export interface BankSection {
  id: string;
  title: string;
  chars: string[];
}

export const BANK_SECTIONS: BankSection[] = [
  { id: 'lower', title: 'Small letters', chars: [...LOWER] },
  { id: 'accents', title: 'Accents', chars: [...ACCENTED] },
  { id: 'upper', title: 'Capital letters', chars: [...UPPER] },
  { id: 'punct', title: 'Punctuation', chars: [...PUNCT] },
  { id: 'digits', title: 'Figures', chars: [...DIGITS] },
];

/** Accented letters the layout can build from a base letter plus a banked accent mark. */
export const COMPOSE: Record<string, [base: string, mark: string]> = {
  é: ['e', '´'],
  è: ['e', '`'],
  ê: ['e', '^'],
  ë: ['e', '¨'],
  à: ['a', '`'],
  â: ['a', '^'],
  ä: ['a', '¨'],
  ù: ['u', '`'],
  û: ['u', '^'],
  ü: ['u', '¨'],
  ô: ['o', '^'],
  ö: ['o', '¨'],
  î: ['i', '^'],
  ï: ['i', '¨'],
  ç: ['c', '¸'],
  É: ['E', '´'],
  È: ['E', '`'],
  Ê: ['E', '^'],
  À: ['A', '`'],
  Ç: ['C', '¸'],
};

/** Letters joined to their neighbours when the hand is a joined (cursive) hand. */
export function isJoinable(ch: string): boolean {
  return /^[a-zà-ÿœ]$/u.test(ch);
}

/** Splits text into user-perceived characters (NFC, so é is one character). */
export function chars(text: string): string[] {
  return Array.from(text.normalize('NFC'));
}

/**
 * Typographic substitutions that keep the writer's words: curly quotes become the straight
 * ones people write by hand.
 */
export function handChar(ch: string): string {
  switch (ch) {
    case '’':
    case '‘':
      return "'";
    case '“':
    case '”':
      return '"';
    case '–':
    case '—':
      return '-';
    default:
      return ch;
  }
}
