import { compactLayout, INKS, layoutCard, plainText, seedFrom, type Bank, type CardLayout, type CardLine } from '../core';
import type { Backend } from './backend';
import { approveCard, createDraft, type Card, type CardBody } from './data';

export function readyForApproval(layout: CardLayout) {
  return layout.totalLength > 0 && !layout.missing.length && !layout.fallbacks.length && !layout.overflow;
}

export const CARD_SIZES = {
  a6: { label: 'A6 card, 148 × 105 mm', widthMm: 148, heightMm: 105 },
  a5: { label: 'A5 card, 210 × 148 mm', widthMm: 210, heightMm: 148 },
  postcard: { label: 'Postcard, 140 × 90 mm', widthMm: 140, heightMm: 90 },
} as const;

export type CardSize = keyof typeof CARD_SIZES;

/** Lays a card out in the owner's hand. The seed comes from the words, so a card is stable. */
export function renderCard(bank: Bank, body: CardBody, size: CardSize = body.size ?? 'a6', seed?: string): CardLayout {
  const s = CARD_SIZES[size];
  // Ink from an old letter goes on the card brown, as it looks there, unless the owner picks another.
  const ink = INKS[body.ink ?? (bank.hasWords ? 'sepia' : 'blue')].hex;
  return { ink, ...compactLayout(
    layoutCard(body.lines, bank, {
      widthMm: s.widthMm,
      heightMm: s.heightMm,
      joined: body.joined ?? false,
      accentFallback: false,
      wrapBelowMm: 3,
      seed: seedFrom(seed ?? plainText(body.lines)),
    }),
  ) };
}

/** The owner's own path: draft, ink and approval in one go (used by the demo family). */
export async function writeAndApprove(
  db: Backend,
  ownerId: string,
  bank: Bank,
  lines: CardLine[],
  recipient: string | null,
  openAt: string | null,
): Promise<Card> {
  const body: CardBody = { lines };
  const card = await createDraft(db, { ownerId, recipient, body, plainText: plainText(lines) });
  return approveCard(db, card.id, renderCard(bank, body), openAt);
}

export function pct(share: number | null | undefined): string {
  if (share === null || share === undefined) return '–';
  const v = Math.floor(share * 1000) / 10;
  return `${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}%`;
}

export function dateText(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
