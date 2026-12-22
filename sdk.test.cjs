const {JSDOM}=require('jsdom');
const fs=require('node:fs'),assert=require('node:assert/strict'),{test}=require('node:test');
const html=fs.readFileSync(__dirname+'/legacy/index.html.txt','utf8');
const script=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
const sdk=fs.readFileSync(__dirname+'/vendor/posthog-1.467.1.js','utf8');
const key=html.match(/var metricsKey = "([^"]+)"/)[1];
const tick=()=>new Promise(r=>setTimeout(r,20));
async function boot(o={}){
 const dom=new JSDOM(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,''),{url:o.url||'https://robfold.github.io/muse-pool/?private=SECRET#PRIVATE',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,requests=[],loads=[]; let status=o.status||200;
 w.console={log(){},warn(){},error(...args){console.error(args.map(a=>String(a).replace(/phc_[A-Za-z0-9]+/g,'[REDACTED]')).join(' '))},info(){},debug(){}};
 for(const [k,v] of Object.entries(o.saved||{}))w.localStorage.setItem(k,v);
 if(o.session)w.sessionStorage.setItem('muse_pool_test','1');
 if(o.flag)w.__MUSE_POOL_TEST__=true;
 if(o.cookie)w.document.cookie='__ph_opt_in_out_'+key+'=0';
 for(const [k,v] of Object.entries({language:'ko',...(o.nav||{})}))Object.defineProperty(w.navigator,k,{value:v,configurable:true});
 w.fetch=async(url,init)=>{
   if(String(url).startsWith('https://api.github.com/'))return {ok:true,headers:{get(){return null}},json:async()=>[]};
   requests.push({url,init});
   return {status,ok:status===200,headers:{get(){return null}},text:async()=>'{}',json:async()=>({})};
 };
 w.XMLHttpRequest=class{open(){throw Error('unexpected XHR')}setRequestHeader(){} }; 
 w.navigator.sendBeacon=()=>{throw Error('unexpected beacon')};
 const append=w.document.head.appendChild.bind(w.document.head);
 w.document.head.appendChild=e=>{
   loads.push(e.src);assert.match(e.src,/\/vendor\/posthog-1\.467\.1\.js$/);
   if(o.beforeLoad)o.beforeLoad(w);
   w.eval(sdk);e.onload();return e;
 };
 w.eval(script);await tick();
 return {w,requests,loads,close:()=>w.close(),status:s=>status=s,again:()=>w.eval(script)};
}
function payload(r){const body=JSON.parse(r.init.body);assert.deepEqual(Object.keys(body).sort(),["api_key","batch","sent_at"]);assert.equal(body.batch.length,1);return body.batch[0]}
test('real SDK serializes only allowlisted fields and no secondary requests',async()=>{
 const b=await boot();try{
 assert.equal(b.requests.length,1);const r=b.requests[0],p=payload(r);
 assert.deepEqual(Object.keys(p).sort(),['event','properties','timestamp','uuid'].sort());
 assert.deepEqual(Object.keys(p.properties).sort(),['token','distinct_id','source','lang','entry','$process_person_profile','$geoip_disable','$ip'].sort());
 assert.equal(p.properties.lang,'ko');assert.equal(p.properties.source,'github_pages');assert.equal(p.properties.entry,'other');assert.ok(p.properties.distinct_id);
 assert.equal(p.properties.$ip,'0.0.0.0');assert.equal(p.properties.$geoip_disable,true);
 assert.doesNotMatch(r.init.body,/SECRET|PRIVATE|\$current_url|\$device|\$session|\$set|\$referrer/);
 assert.equal(r.init.referrerPolicy,'no-referrer');assert.equal(r.init.credentials,'omit');
 assert.equal(new URL(r.url).searchParams.get('ip'),'0');assert.equal(b.w.document.cookie,'');
 }finally{b.close()}
});
for(const [name,o]of Object.entries({windowFlag:{flag:true},sessionFlag:{session:true},savedOptOut:{saved:{muse_pool_opt_out:'1'}},sdkConsent:{saved:{muse_pool_consent:'0'}},legacySdkOptOut:{saved:{['__ph_opt_in_out_'+key]:'0'}},cookieOptOut:{cookie:true},dnt:{nav:{doNotTrack:'1'}},gpc:{nav:{globalPrivacyControl:true}},bot:{nav:{userAgent:'ExampleBot'}},automation:{nav:{webdriver:true}},staging:{url:'https://staging.invalid/muse-pool/'}}))test(name+' excluded before SDK initialization',async()=>{const b=await boot(o);try{assert.equal(b.loads.length,0);assert.equal(b.requests.length,0);assert.equal(b.w.posthog,undefined);assert.equal(b.w.localStorage.getItem('ph_muse_pool_pages_posthog'),null)}finally{b.close()}});
test('privacy set while SDK loads suppresses init',async()=>{const b=await boot({beforeLoad:w=>w.__MUSE_POOL_TEST__=true});try{assert.equal(b.requests.length,0);assert.equal(b.w.localStorage.getItem('ph_muse_pool_pages_posthog'),null)}finally{b.close()}});
test('retry queue preserves event UUID and sanitized body',async()=>{const b=await boot({status:503});try{assert.equal(b.requests.length,1);const p=payload(b.requests[0]);const q=b.w.posthog._retryQueue;assert.equal(q._queue.length,1);q._queue[0].retryAt=0;b.status(200);q._flush();await tick();assert.equal(b.requests.length,2);assert.deepEqual(payload(b.requests[1]),p);assert.equal(q._queue.length,0)}finally{b.close()}});
test('reinitialization language switch and bfcache restore add no visit',async()=>{const b=await boot();try{b.again();b.w.document.querySelector('[data-lang="en"]').click();b.w.dispatchEvent(new b.w.PageTransitionEvent('pageshow',{persisted:true}));await tick();assert.equal(b.requests.length,1)}finally{b.close()}});
test('fresh document reuses SDK anonymous identity and has fresh UUID',async()=>{const a=await boot();const saved={};for(let i=0;i<a.w.localStorage.length;i++){const k=a.w.localStorage.key(i);saved[k]=a.w.localStorage.getItem(k)}const p=payload(a.requests[0]);a.close();const b=await boot({saved});try{const q=payload(b.requests[0]);assert.equal(p.properties.distinct_id,q.properties.distinct_id);assert.notEqual(p.uuid,q.uuid)}finally{b.close()}});

for(const method of ['saved','gpc','verification'])test('queued retry respects later '+method,async()=>{const b=await boot({status:503});try{const q=b.w.posthog._retryQueue;assert.equal(q._queue.length,1);if(method==='saved')b.w.localStorage.setItem('muse_pool_consent','0');if(method==='gpc')Object.defineProperty(b.w.navigator,'globalPrivacyControl',{value:true});if(method==='verification')b.w.__MUSE_POOL_TEST__=true;q._queue[0].retryAt=0;q._flush();await tick();assert.equal(b.requests.length,1);assert.equal(q._queue.length,0)}finally{b.close()}});
test('English and private form input never add automatic properties',async()=>{const b=await boot({saved:{'muse-pool-lang':'en'}});try{b.w.document.getElementById('codeInput').value='SECRET';b.w.document.dispatchEvent(new b.w.Event('click'));await tick();assert.equal(b.requests.length,1);assert.equal(payload(b.requests[0]).properties.lang,'en');assert.doesNotMatch(b.requests[0].init.body,/SECRET|PRIVATE/)}finally{b.close()}});

for(const name of ['muse_pool_test','muse_pool_verification','qa']){
 for(const query of [name+'=1',name+'=0&'+name+'=1'])test(query+' blocks real SDK before load',async()=>{
  const b=await boot({url:'https://robfold.github.io/muse-pool/?'+query,nav:{webdriver:false,userAgent:'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'}});
  try{assert.equal(b.loads.length,0);assert.equal(b.requests.length,0);assert.equal(b.w.posthog,undefined);assert.ok(b.w.document.querySelector('[data-lang="en"]'));}finally{b.close()}
 });
 test(name+'=0 remains a normal visit',async()=>{
  const b=await boot({url:'https://robfold.github.io/muse-pool/?'+name+'=0',nav:{webdriver:false,userAgent:'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'}});
  try{assert.equal(b.loads.length,1);assert.equal(b.requests.length,1);assert.equal(payload(b.requests[0]).properties.source,'github_pages');}finally{b.close()}
 });
}
for(const lang of ['ko','en'])test('normal '+lang+' visit control without automation exclusion',async()=>{
 const b=await boot({url:'https://robfold.github.io/muse-pool/',saved:{'muse-pool-lang':lang},nav:{webdriver:false,userAgent:'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'}});
 try{assert.equal(b.loads.length,1);assert.equal(b.requests.length,1);assert.equal(payload(b.requests[0]).properties.lang,lang);}finally{b.close()}
});

for(const [query,entry,lang] of [['from=gh_readme&lang=en','gh_readme','en'],['from=gh_guide&lang=ko','gh_guide','ko'],['from=gh_new_issue','gh_new_issue','ko'],['from=gh_about','gh_about','ko'],['from=evil&lang=fr','other','ko'],['from=ABC123','other','ko']])test('entry '+query+' sends one fixed value and cleans the address',async()=>{
 const b=await boot({url:'https://robfold.github.io/muse-pool/?'+query+'#draw',nav:{webdriver:false,userAgent:'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'}});
 try{assert.equal(b.requests.length,1);const p=payload(b.requests[0]);assert.equal(p.properties.entry,entry);assert.equal(p.properties.lang,lang);
 assert.equal(b.w.location.search,'');assert.equal(b.w.location.hash,'#draw');assert.doesNotMatch(b.requests[0].init.body,/ABC123|evil/);
 assert.equal(b.w.document.documentElement.lang,lang);assert.equal(b.w.localStorage.getItem('muse-pool-lang'),null);}finally{b.close()}
});
test('qa flag still blocks measurement on an entry link',async()=>{const b=await boot({url:'https://robfold.github.io/muse-pool/?from=gh_readme&qa=1',nav:{webdriver:false,userAgent:'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'}});try{assert.equal(b.loads.length,0);assert.equal(b.requests.length,0);assert.equal(b.w.location.search,'?qa=1')}finally{b.close()}});
