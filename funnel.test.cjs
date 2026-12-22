// Funnel measurement with the pinned real SDK in JSDOM. Network is intercepted;
// nothing leaves the process.
const {JSDOM}=require('jsdom');
const fs=require('node:fs'),assert=require('node:assert/strict'),{test}=require('node:test');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const script=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
const sdk=fs.readFileSync(__dirname+'/vendor/posthog-1.467.1.js','utf8');
const tick=()=>new Promise(r=>setTimeout(r,20));
const HUMAN={webdriver:false,userAgent:'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'};
async function boot(o={}){
 const dom=new JSDOM(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,''),{url:o.url||'https://robfold.github.io/muse-pool/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,requests=[];let pending=null;
 w.console={log(){},warn(){},error(){},info(){},debug(){}};
 w.Element.prototype.scrollIntoView=function(){};
 for(const [k,v] of Object.entries(o.saved||{}))w.localStorage.setItem(k,v);
 for(const [k,v] of Object.entries(o.session||{}))w.sessionStorage.setItem(k,v);
 for(const [k,v] of Object.entries({language:'ko',...HUMAN,...(o.nav||{})}))Object.defineProperty(w.navigator,k,{value:v,configurable:true});
 if(o.clipboard!==false)Object.defineProperty(w.navigator,'clipboard',{value:{writeText:()=>o.clipboard==='reject'?Promise.reject(Error('mock')):Promise.resolve()},configurable:true});
 Object.defineProperty(w,'isSecureContext',{value:true,configurable:true});
 w.document.execCommand=()=>false;
 w.fetch=async(url,init)=>{
   if(String(url).startsWith('https://api.github.com/'))return {ok:true,headers:{get(){return null}},json:async()=>[]};
   requests.push({url,init});
   return {status:200,ok:true,headers:{get(){return null}},text:async()=>'{}',json:async()=>({})};
 };
 w.XMLHttpRequest=class{open(){throw Error('unexpected XHR')}setRequestHeader(){}};
 w.navigator.sendBeacon=()=>{throw Error('unexpected beacon')};
 w.document.head.appendChild=e=>{
   const load=()=>{w.eval(sdk);e.onload();};
   if(o.defer)pending=load;else load();
   return e;
 };
 w.eval(script);await tick();
 const sent=()=>requests.map(r=>{const b=JSON.parse(r.init.body);assert.equal(b.batch.length,1);return {raw:r.init.body,...b.batch[0]}});
 const click=async el=>{el.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true,button:0}));await tick();};
 return {w,d:w.document,sent,click,load:async()=>{pending();await tick();},close:()=>w.close()};
}
const names=b=>b.sent().map(p=>p.event);
const FORBIDDEN=/JFT6BL|https?:|muse_pool_entry|from=|\$current_url|\$referrer|\$device|\$session|\$set/;

test('fixed GitHub entry is kept as a label only and removed from the address',async()=>{
 const b=await boot({url:'https://robfold.github.io/muse-pool/?from=gh_readme&lang=en#draw'});
 try{
  const [v]=b.sent();assert.equal(v.event,'muse_pool_view');assert.equal(v.properties.entry,'gh_readme');assert.equal(v.properties.lang,'en');
  assert.equal(b.w.location.search,'');assert.equal(b.w.location.hash,'#draw');
  assert.equal(b.w.sessionStorage.getItem('muse_pool_entry'),'gh_readme');
  assert.doesNotMatch(v.raw,FORBIDDEN);
 }finally{b.close()}
});
test('unknown or missing entry label is other',async()=>{
 for(const [url,want] of [['?from=%3Cscript%3Ealert(1)','other'],['?from=readme','other'],['?from=gh_readme_x','other'],['?from=constructor','other'],['','other']]){
  const b=await boot({url:'https://robfold.github.io/muse-pool/'+url});
  try{assert.equal(b.sent()[0].properties.entry,want);assert.doesNotMatch(b.sent()[0].raw,/script|readme_x|constructor/)}finally{b.close()}
 }
});
test('refresh in the same tab keeps the entry without the query',async()=>{
 const b=await boot({session:{muse_pool_entry:'gh_issue_share'}});
 try{assert.equal(b.sent()[0].properties.entry,'gh_issue_share')}finally{b.close()}
 const c=await boot({session:{muse_pool_entry:'tampered'}});
 try{assert.equal(c.sent()[0].properties.entry,'other')}finally{c.close()}
});
// The real GitHub addresses: README (#713), guide issue, repo About,
// new-issue chooser (config.yml), and both issue forms.
const REAL=[
 ['https://robfold.github.io/muse-pool/?from=gh_readme&lang=ko#draw','gh_readme','ko','#draw'],
 ['https://robfold.github.io/muse-pool/?from=gh_readme&lang=en#draw','gh_readme','en','#draw'],
 ['https://robfold.github.io/muse-pool/?from=gh_readme#submit','gh_readme','ko','#submit'],
 ['https://robfold.github.io/muse-pool/?from=gh_new_issue#draw','gh_new_issue','ko','#draw'],
 ['https://robfold.github.io/muse-pool/?from=gh_guide&lang=ko#draw','gh_guide','ko','#draw'],
 ['https://robfold.github.io/muse-pool/?from=gh_guide&lang=en#draw','gh_guide','en','#draw'],
 ['https://robfold.github.io/muse-pool/?from=gh_about#draw','gh_about','ko','#draw'],
 ['https://robfold.github.io/muse-pool/?from=gh_issue_share#draw','gh_issue_share','ko','#draw'],
 ['https://robfold.github.io/muse-pool/?from=gh_issue_report#draw','gh_issue_report','ko','#draw']];
for(const [url,entry,lang,hash] of REAL) test('real address '+url.split('?')[1]+' sends visit, draw, copy and clicks with entry '+entry,async()=>{
 const b=await boot({url});
 try{
  const $=id=>b.d.getElementById(id);
  assert.equal(b.w.location.search,'');assert.equal(b.w.location.hash,hash);assert.equal(b.d.documentElement.lang,lang);
  await b.click($('drawBtn'));await b.click($('drawCopy'));await b.click(b.d.querySelector('.copy-main[data-copy="JFT6BL"]'));
  await b.click(b.d.querySelector('[data-measure="join"][data-surface="draw"]'));
  await b.click($('drawTools'));await b.click($('verifiedPicks'));
  const p=b.sent();
  assert.deepEqual(p.map(e=>e.event),['muse_pool_view','muse_draw_success','muse_code_copy_success','muse_code_copy_success','muse_join_click','muse_tools_click','muse_picks_click']);
  for(const e of p){assert.equal(e.properties.entry,entry);assert.equal(e.properties.lang,lang);assert.doesNotMatch(e.raw,FORBIDDEN)}
  assert.deepEqual(p.filter(e=>e.event==='muse_code_copy_success').map(e=>e.properties.surface),['draw','verified']);
 }finally{b.close()}
});
test('the repo files link with exactly the allowed entry values',()=>{
 const files=['README.md','.github/ISSUE_TEMPLATE/config.yml','.github/ISSUE_TEMPLATE/share-code.md','.github/ISSUE_TEMPLATE/report-code.md'];
 const seen=new Set();
 for(const f of files)for(const m of fs.readFileSync(__dirname+'/'+f,'utf8').matchAll(/robfold\.github\.io\/muse-pool\/\?from=([a-z_]+)/g))seen.add(m[1]);
 assert.deepEqual([...seen].sort(),['gh_issue_report','gh_issue_share','gh_new_issue','gh_readme']);
});
test('a later visit from another entrance is attributed to that entrance, not the first',async()=>{
 // Same browser (shared localStorage identity), new tab from another entrance.
 const a=await boot({url:'https://robfold.github.io/muse-pool/?from=gh_readme'});
 let saved;
 try{await a.click(a.d.getElementById('drawBtn'));saved={};for(let i=0;i<a.w.localStorage.length;i++){const k=a.w.localStorage.key(i);saved[k]=a.w.localStorage.getItem(k)}}finally{a.close()}
 const first=a.sent();
 const b=await boot({url:'https://robfold.github.io/muse-pool/?from=gh_guide',saved});
 try{
  await b.click(b.d.getElementById('drawBtn'));
  const second=b.sent();
  assert.equal(second[0].properties.distinct_id,first[0].properties.distinct_id);
  assert.deepEqual(first.map(e=>e.properties.entry),['gh_readme','gh_readme']);
  assert.deepEqual(second.map(e=>e.properties.entry),['gh_guide','gh_guide']);
 }finally{b.close()}
 // Same tab: a new ?from= replaces the kept entry.
 const c=await boot({url:'https://robfold.github.io/muse-pool/?from=gh_about',session:{muse_pool_entry:'gh_readme'}});
 try{assert.equal(c.sent()[0].properties.entry,'gh_about');assert.equal(c.w.sessionStorage.getItem('muse_pool_entry'),'gh_about')}finally{c.close()}
});
test('draw, copy success, join, tools and picks each send one sanitized event',async()=>{
 const b=await boot({url:'https://robfold.github.io/muse-pool/?from=gh_issue_report'});
 try{
  const $=id=>b.d.getElementById(id);
  await b.click($('drawBtn'));
  await b.click($('drawCopy'));
  await b.click(b.d.querySelector('[data-measure="join"][data-surface="draw"]'));
  await b.click(b.d.querySelector('[data-measure="join"][data-surface="draw"] span'));
  await b.click($('drawTools'));await b.click($('drawPicks'));
  await b.click($('museTools'));await b.click($('verifiedPicks'));
  await b.click(b.d.querySelector('[data-measure="join"][data-surface="verified"]'));
  await b.click(b.d.querySelector('[data-measure="join"][data-surface="footer"]'));
  const p=b.sent();
  assert.deepEqual(p.map(e=>e.event+':'+(e.properties.surface||'')),[
   'muse_pool_view:','muse_draw_success:','muse_code_copy_success:draw','muse_join_click:draw','muse_join_click:draw',
   'muse_tools_click:draw','muse_picks_click:draw','muse_tools_click:verified','muse_picks_click:verified',
   'muse_join_click:verified','muse_join_click:footer']);
  const ids=new Set(p.map(e=>e.properties.distinct_id));assert.equal(ids.size,1);
  assert.equal(new Set(p.map(e=>e.uuid)).size,p.length);
  for(const e of p){
   assert.deepEqual(Object.keys(e).filter(k=>k!=='raw').sort(),['event','properties','timestamp','uuid']);
   const keys=['token','distinct_id','source','lang','entry','$process_person_profile','$geoip_disable','$ip'];
   if(e.properties.surface)keys.push('surface');
   assert.deepEqual(Object.keys(e.properties).sort(),keys.sort());
   assert.equal(e.properties.entry,'gh_issue_report');assert.equal(e.properties.source,'github_pages');
   assert.doesNotMatch(e.raw,FORBIDDEN);
  }
 }finally{b.close()}
});
test('footer join link survives a language switch and reports the new language',async()=>{
 const b=await boot();
 try{
  await b.click(b.d.querySelector('[data-lang="en"]'));
  await b.click(b.d.querySelector('[data-measure="join"][data-surface="footer"]'));
  const last=b.sent().at(-1);assert.equal(last.event,'muse_join_click');assert.equal(last.properties.lang,'en');
 }finally{b.close()}
});
test('copy refusal sends copy_fail and never copy_success',async()=>{
 const b=await boot({clipboard:'reject'});
 try{
  await b.click(b.d.getElementById('drawBtn'));await b.click(b.d.getElementById('drawCopy'));
  assert.deepEqual(names(b),['muse_pool_view','muse_draw_success','muse_code_copy_fail']);
  assert.equal(b.sent().at(-1).properties.surface,'draw');
 }finally{b.close()}
});
test('actions before the SDK loads are sent once after the visit',async()=>{
 const b=await boot({defer:true});
 try{
  await b.click(b.d.getElementById('drawBtn'));assert.equal(b.sent().length,0);
  await b.load();
  assert.deepEqual(names(b),['muse_pool_view','muse_draw_success']);
 }finally{b.close()}
});
test('opt-out after load stops actions, including queued ones',async()=>{
 const b=await boot();
 try{
  b.w.localStorage.setItem('muse_pool_opt_out','1');
  await b.click(b.d.getElementById('drawBtn'));await b.click(b.d.getElementById('museTools'));
  assert.deepEqual(names(b),['muse_pool_view']);
 }finally{b.close()}
 const c=await boot({defer:true});
 try{
  await c.click(c.d.getElementById('drawBtn'));c.w.__MUSE_POOL_TEST__=true;await c.load();
  assert.equal(c.sent().length,0);
 }finally{c.close()}
});
for(const [name,o] of Object.entries({dnt:{nav:{doNotTrack:'1'}},gpc:{nav:{globalPrivacyControl:true}},qa:{url:'https://robfold.github.io/muse-pool/?from=gh_readme&qa=1'},bot:{nav:{userAgent:'ExampleBot'}}}))
 test(name+' sends no visit and no actions',async()=>{
  const b=await boot(o);
  try{await b.click(b.d.getElementById('drawBtn'));await b.click(b.d.getElementById('drawCopy'));await b.click(b.d.getElementById('museTools'));assert.equal(b.sent().length,0);assert.equal(b.w.posthog,undefined)}finally{b.close()}
 });
test('Loved by Agents links carry a fixed surface label and keep locale paths',async()=>{
 const b=await boot();
 try{
  for(const [id,content] of [['museTools','verified_tools'],['drawTools','draw_tools'],['verifiedPicks','verified_picks'],['drawPicks','draw_picks']]){
   const u=new URL(b.d.getElementById(id).href);
   assert.equal(u.searchParams.get('utm_source'),'github_pages');assert.equal(u.searchParams.get('utm_campaign'),'muse_pool');
   assert.equal(u.searchParams.get('utm_content'),content);assert.equal(u.searchParams.get('from'),null);
  }
  await b.click(b.d.querySelector('[data-lang="en"]'));
  assert.equal(new URL(b.d.getElementById('drawTools').href).pathname,'/en/');
 }finally{b.close()}
});
test('a forged action with an unlisted surface or event is dropped before send',async()=>{
 const b=await boot();
 try{
  b.w.posthog.capture('muse_join_click',{surface:'https://evil.invalid',lang:'ko',entry:'gh_readme'});
  b.w.posthog.capture('muse_signup',{lang:'ko'});
  b.w.posthog.capture('constructor',{lang:'ko'});
  b.w.posthog.capture('muse_tools_click',{surface:'draw',lang:'xx',entry:'nope',code:'JFT6BL'});
  await tick();
  const p=b.sent();assert.deepEqual(p.map(e=>e.event),['muse_pool_view','muse_tools_click']);
  assert.equal(p[1].properties.lang,'ko');assert.equal(p[1].properties.entry,'other');assert.doesNotMatch(p[1].raw,/JFT6BL|code/);
 }finally{b.close()}
});
