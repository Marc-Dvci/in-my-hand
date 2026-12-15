import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, afterEach, expect, it } from 'vitest';
import { Bank, compactLayout, layoutCard, linesFromTyped, makeGlyph, normalizeCapture } from '../../src/core';
import { sampleBank } from '../../src/lib/samples';

// PostgreSQL in memory. Only the identity provider is stubbed.
let db: PGlite;
const asUser = async (id: string) => {
  await db.exec('reset role');
  await db.query("select set_config('app.user', $1, false)", [id]);
  await db.exec(id ? 'set role authenticated' : 'set role anon');
};
async function rows(sql: string, values: unknown[] = []) {
  return (await db.query<Record<string, any>>(sql, values)).rows;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns text language sql stable as $$
      select nullif(current_setting('app.user', true),'')
    $$;
    grant usage on schema auth to anon, authenticated;`);
  for (const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync('migrations/' + file,'utf8'));
  }
  await db.exec(`
    insert into hands(owner_id,display_name) values ('owner','Owner');
    insert into members(owner_id,member_id,role,member_name) values
      ('owner','helper','carer','Carer'), ('owner','family','family','Family');
    insert into letter_pages(owner_id,added_by,image) values ('owner','owner','data:image/png;base64,AAAA');
  `);
}, 30000);
beforeEach(async () => { await db.exec('begin'); });
afterEach(async () => { await db.exec('rollback'); });
afterAll(async () => { await db?.close(); });

async function draft(text: string) {
  const [{ id }] = await rows("insert into cards(owner_id) values ('owner') returning id");
  await rows("insert into card_content(card_id,owner_id,body,plain_text) values ($1,'owner',$2,$3)", [id,{ lines: linesFromTyped(text) },text]);
  return id;
}
async function approve(id: number, render: unknown) {
  return (await rows('select * from approve_inked_card($1,$2,null)',[id,render]))[0];
}
it('carers work only on their own active drafts, and leaving ends that access',async()=>{
  await asUser('owner');
  const unrelated = await draft('Other words');
  await asUser('helper');
  const mine = await draft('For you');
  expect(await rows('select id from cards where id = $1',[unrelated])).toEqual([]);
  expect(await rows('select plain_text from card_content')).toEqual([{plain_text:'For you'}]);
  expect(await rows('select * from letter_pages')).toEqual([]);
  await asUser('family');
  expect(await rows('select * from letter_pages')).toHaveLength(1);
  await asUser('owner');
  await rows("delete from members where member_id='helper'");
  await asUser('helper');
  expect(await rows('select id from cards where id=$1',[mine])).toEqual([]);
  expect(await rows('select * from card_content')).toEqual([]);
});
it('stores measured source lengths and keeps approval checks separate after replacing a link',async()=>{
  await asUser('owner');
  const n=normalizeCapture([[[0,0],[1,-1],[2,0]]],{baselineY:0,xHeightPx:1});
  const letters=[];
  for(const [ch,source] of [['a','written'],['b','sample'],['c','traced']] as const){
    const [{id}]=await rows('insert into glyphs(ch, strokes,width,top,bottom,ink_length,source) values ($1,$2,2,-1,0,3,$3) returning id',[ch,JSON.stringify(n.strokes),source]);
    letters.push(makeGlyph(String(id),ch,n,source));
  }
  const id = await draft('abc');
  const ink=compactLayout(layoutCard(linesFromTyped('~abc~'),new Bank(letters),{}));
  const [before] = await rows('select code from cards where id=$1',[id]);
  const card=await approve(id,{...ink,realShare:1,inkMm:null});
  expect(card.code).not.toEqual(before.code);
  expect(card.real_share).toBeLessThan(1);
  for(const k of ['written','traced','sample','added'])expect(card.ink_mm[k]).toBeGreaterThan(0);
  await rows('delete from glyphs');
  await asUser('family');
  await db.exec('savepoint denied');
  await expect(rows('select rotate_card_link($1)',[id])).rejects.toThrow(/owner/);
  await db.exec('rollback to denied');
  await asUser('');
  const open=(code:string)=>rows('select * from open_card($1)',[code]);
  const check=await rows('select * from check_card($1)',[card.check_code]);
  expect(check[0].ink_mm).toEqual(card.ink_mm);
  expect(check[0]).not.toHaveProperty('body');
  expect((await open(card.code))[0].check_code).toEqual(card.check_code);
  expect(await open(card.check_code)).toEqual([]);
  await asUser('owner');
  const [{fresh}]=await rows('select rotate_card_link($1) as fresh',[id]);
  await asUser('');
  expect(await open(card.code)).toEqual([]);
  expect((await open(fresh))[0].ink_mm).toEqual(card.ink_mm);
});
it('checks real sample paths, accented letters and the draft text together',async()=>{
  await asUser('owner');
  const hand=JSON.parse(readFileSync('public/hands/uji-w11.json','utf8'));
  const glyphs=[];
  for (const g of hand.glyphs) {
    const [{id}]=await rows('insert into glyphs(ch, strokes,width,top,bottom,ink_length,source,source_note) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',[g.ch,JSON.stringify(g.strokes),g.width,g.top,g.bottom,g.inkLength,'sample',hand.credit]);
    glyphs.push(makeGlyph(String(id),g.ch,g,'sample'));
  }
  expect(sampleBank(hand).size).toBe(glyphs.length);
  const bank=new Bank(glyphs);
  const text='Joyeux Noël Léa,\nThe book about birds.';
  const ink=compactLayout(layoutCard(linesFromTyped(text),bank,{}));
  const card=await approve(await draft(text),ink);
  expect(card.ink_mm.sample).toBeGreaterThan(0);
  expect(card.ink_mm.written).toBe(0);
  expect(card.ink_mm.sampleWriters).toEqual(['UJI-W11']);
  const later = await draft(text);
  const [sealed] = await rows("select * from approve_inked_card($1,$2,now()+interval '1 day')",[later,ink]);
  expect(await rows('select * from card_content where card_id=$1',[later])).toEqual([]);
  await asUser('helper');
  expect(await rows('select * from cards')).toEqual([]);
  await asUser('');
  expect(await rows('select * from open_card($1)',[sealed.code])).toEqual([]);
  expect((await rows('select * from check_card($1)',[sealed.check_code]))[0].sealed_until).toBeTruthy();
  await asUser('owner');
  const bad=compactLayout(layoutCard(linesFromTyped('très'),bank,{accentFallback:true}));
  expect(bad.fallbacks).toEqual(['è']);
  const refused = await draft('très');
  await db.exec('savepoint refused');
  await expect(approve(refused,bad)).rejects.toThrow(/composed/);
  await db.exec('rollback to refused');
  expect(await rows('select render from card_content where card_id=$1',[refused])).toEqual([{render:null}]);
});
