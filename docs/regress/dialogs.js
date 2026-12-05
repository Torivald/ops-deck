(async()=>{
const o=window.__ops, errs=[], wait=(ms)=>new Promise(r=>setTimeout(r,ms));
window.addEventListener('error',e=>errs.push('ERR '+(e.message||e)));
window.addEventListener('unhandledrejection',e=>errs.push('REJ '+(e.reason&&e.reason.stack||e.reason)));
const origErr=console.error; console.error=(...a)=>{errs.push('CON '+a.join(' ').slice(0,200));};
const clean=()=>{document.querySelectorAll('.od-scrim').forEach(x=>x.remove());};
const res=[];
const names=['hostNotesDialog','compareHostsDialog','sessionsOverview','ansibleSecrets','workspaceDialog','dockerDialog','ansibleDialog','sourcesDialog','snippetsDialog','broadcastDialog','settingsDialog','handoffQueueDialog','worklogDialog','backlogDialog','gitlabDialog','integrationsDialog','usageDialog','resetDialog','reviewDialog','deleteHostsDialog','wizard','providersDialog','claudeManager','actionJournal','fileBrowserDialog'];
for(const n of names){
  const before=errs.length; let t0=Date.now(), threw=null;
  try{ const p=o[n](); if(p&&p.catch) p.catch(e=>errs.push('ASYNC '+n+' '+(e&&e.stack||e)).toString()); }catch(e){threw=String(e&&e.stack||e).slice(0,300);}
  await wait(900);
  const boxes=document.querySelectorAll('.od-box,#page.on').length;
  const overflow=[...document.querySelectorAll('.od-box')].some(b=>b.scrollWidth>b.clientWidth+2);
  res.push({n,boxes,overflow,threw,errs:errs.slice(before)});
  clean();
}
for(const m of ['hosts','claude','docker','ansible','repos','files','journal']){
  const before=errs.length; let threw=null;
  try{ o.setD({modes:['hosts','claude','docker','ansible','repos','files','journal']}); o.setMode(m);}catch(e){threw=String(e).slice(0,200);}
  await wait(1200); clean();
  res.push({n:'mode:'+m,threw,errs:errs.slice(before)});
}
return JSON.stringify(res.filter(r=>r.threw||r.errs.length||r.overflow||r.boxes===0));
})()
