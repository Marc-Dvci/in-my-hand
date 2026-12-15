import { readFileSync, writeFileSync } from 'node:fs';
import { layoutCard, linesFromTyped, pathsByKind } from '../src/core';
import { sampleBank } from '../src/lib/samples';

const hand = JSON.parse(readFileSync('public/hands/uji-w11.json', 'utf8'));
const card = layoutCard(linesFromTyped('Dear Mia,\nSee you by the sea.\n\nLove, Dad'), sampleBank(hand),
  { seed: 17, widthMm: 148, heightMm: 94, marginMm: 13, maxXHeightMm: 6, penMm: 0.54, lineSpacing: 2.55 });
writeFileSync('public/example.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 148 94"><title>UJI-W11, UJI Pen Characters, CC BY 4.0, doi:10.24432/C5FG8S</title><rect width="148" height="94" fill="white"/><path fill="none" stroke="#1b2f6b" stroke-width=".54" stroke-linecap="round" stroke-linejoin="round" d="' + pathsByKind(card).glyph + '"/></svg>\n');
