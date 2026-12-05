(async()=>{
const o=window.__ops, wait=(ms)=>new Promise(r=>setTimeout(r,ms)), out=[];
const all=['hosts','claude','docker','ansible','repos','files','journal'];
for(const theme of ['dark','light'])for(const nav of ['top','rail','side'])for(const density of ['compact','spacious'])for(const m of ['hosts','docker','journal']){
  o.setD({theme,nav,density,modes:all}); o.setMode(m); await wait(250);
  const de=document.documentElement; const bad=[];
  if(de.scrollWidth>de.clientWidth+1) bad.push('hscroll '+de.scrollWidth+'>'+de.clientWidth);
  if(document.body.scrollHeight>innerHeight+1) bad.push('vscroll');
  for(const e of document.querySelectorAll('#top *, .rail *, #side *, .tabs *')){const r=e.getBoundingClientRect(); if(r.width>0&&(r.right>innerWidth+1||r.left<-1)){bad.push('offscreen '+(e.id||e.className||e.tagName));break;}}
  if(bad.length) out.push([theme,nav,density,m,bad.join(';')]);
}
o.setD({theme:'dark',nav:'top',density:'auto',modes:all});
return JSON.stringify({w:innerWidth,out});
})()
