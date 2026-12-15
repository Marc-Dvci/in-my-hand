/** Offline test of geometric consistency. The two repetitions are normalized independently. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildHand, parseUji, type SampleHand } from '../scripts/build-sample-hands';
import { layoutCard, linesFromTyped, pathsByKind, type Stroke } from '../src/core';
import { sampleBank } from '../src/lib/samples';

const message = 'Love, Dad';
const letters = [...new Set(message.replace(/\s/g,''))];
const data = parseUji(readFileSync(process.argv[2] ?? '../data/uji/ujipenchars2.txt','utf8'));
assert.equal(data.size,60);

// Equal arc-length samples. No segment is drawn across the gap between pen strokes.
function points(strokes: Stroke[]) {
  const edges = strokes.flatMap(s=>s.slice(1).map((b,j)=>{
    const a=s[j];
    return { a,b,d:Math.hypot(a[0]-b[0],a[1]-b[1]) };
  })).filter(e=>e.d>0);
  const length = edges.reduce((total,e)=>total+e.d,0);
  if (!length) return [strokes[0][0]];
  return Array.from({length:32},(_,i)=>{
    let t = i*length/31;
    for(const {a,b,d} of edges){
      if(t<=d) return [a[0]+(b[0]-a[0])*t/d,a[1]+(b[1]-a[1])*t/d];
      t-=d;
    }
    return edges[edges.length-1].b;
  });
}
function distance(a: Stroke, b: Stroke){
  const oneWay = (p: Stroke,q: Stroke) => p.reduce((n,[x,y])=>n+Math.sqrt(Math.min(...q.map(([u,v])=>(x-u)**2+(y-v)**2))),0)/p.length;
  return (oneWay(a,b)+oneWay(b,a))/2;
}
function sample(hand:SampleHand) {
  const bank=sampleBank(hand);
  const card=layoutCard(linesFromTyped(message),bank,{seed:17,widthMm:106,heightMm:40,maxXHeightMm:6,marginMm:9});
  assert.deepEqual(card.missing,[]);
  assert.equal(card.overflow,false);
  const strokes = letters.map(ch=>points(bank.variants(ch)[0].strokes));
  return {strokes, d:pathsByKind(card).glyph};
}
const writers = [...data].map(([id,rows])=>({
  id, first:sample(buildHand(id,rows.filter(r=>r.rep===1))), second:sample(buildHand(id,rows.filter(r=>r.rep===2))),
}));
const distances = writers.map(a=>writers.map(b=>a.first.strokes.reduce((sum,s,i)=>sum+distance(s,b.second.strokes[i]),0)/letters.length));
const median = (a:number[])=>{
  const sorted=[...a].sort((a,b)=>a-b);
  return (sorted[Math.floor((a.length-1)/2)]+sorted[Math.floor(a.length/2)])/2;
};
const same = distances.map((d,i)=>d[i]);
const other = distances.map((d,i)=>median(d.filter((_,j)=>i!==j)));
const result = {
  message, characters:letters.length, writers:writers.length, cardsChecked:2*writers.length,
  medianSame:+median(same).toFixed(4), medianOther:+median(other).toFixed(4),
  closerThanMedianOther:same.filter((d,i)=>d<other[i]).length,
};
console.log(result);
if(process.argv.includes('--report')){
  const w = writers.find(w=>w.id==='UJI-W11')!;
  const panels=[w.first,w.second,writers.find(w=>w.id==='UJI-W02')!.second];
  const labels=['W11 · first set','W11 · second set','W02 · second set'];
  const body=panels.map((p,i)=>'<g transform="translate('+ (i*112+2) +' 0)"><text x="53" y="12" text-anchor="middle" fill="#334370" font-family="sans-serif" font-size="5">'+labels[i]+'</text><rect y="17" width="106" height="40" fill="#fff"/><path transform="translate(0 17)" d="'+p.d+'" stroke="#1b2f6b" fill="none" stroke-width=".55" stroke-linecap="round" stroke-linejoin="round"/></g>').join('');
  writeFileSync('public/shape-study.svg','<svg xmlns="http://www.w3.org/2000/svg" width="1002" height="180" viewBox="0 0 334 60"><title>Love, Dad. Layouts from UJI Pen Characters, CC BY 4.0, doi:10.24432/C5FG8S</title><rect width="334" height="60" fill="#eef2fb"/>'+body+'</svg>\n');
  writeFileSync('evaluation/results/shape-study.json',JSON.stringify(result,null,2)+'\n');
}
