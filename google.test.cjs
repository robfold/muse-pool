// All Google requests are intercepted. No production tag or measurement endpoint is used.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {test, afterEach} = require('node:test');
const {JSDOM} = require('jsdom');
const html = fs.readFileSync(__dirname + '/legacy/index.html.txt','utf8');
const code = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
const home = 'https://robfold.github.io/muse-pool/';
const choice = 'muse_pool_ga4_v1';
const fake = 'G-' + 'TESTONLY00';
const windows = [];
const settle = () => new Promise(resolve => setImmediate(resolve));
afterEach(() => windows.splice(0).forEach(w => w.close()));

async function boot(options = {}) {
  const dom = new JSDOM(html,{runScripts:'outside-only',url: options.url || home + '?from=gh_guide&lang=en&code=PRIVATE#draw',referrer:'https://example.org/SECRET'});
  const w = dom.window, d = w.document;
  windows.push(w);
  w.Element.prototype.scrollIntoView = () => {};
  const byId = id => d.getElementById(id);
  const click = id => byId(id).click();
  const tags = [], reads = [], other = [];
  const events = () => Array.from(w.dataLayer || [], a => Array.from(a)).filter(a => a[0] === 'event');
  Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async()=>{}}});
  Object.defineProperty(w,'isSecureContext',{value:true});
  for(const [k,v] of Object.entries({language:'ko',...options.nav}))Object.defineProperty(w.navigator,k,{value:v,configurable:true});
  if(options.saved)w.localStorage.setItem(choice,options.saved);
  if(options.optout)w.localStorage.setItem('muse_pool_opt_out','1');
  if(options.blockStorage)Object.defineProperty(w,'localStorage',{get(){throw Error('no storage')}});
  let release;
  w.fetch = async (url,init) => {
    if(String(url).startsWith('https://api.github.com/'))return {ok:true,headers:{get(){return null}},json:async()=>[]};
    if(url==='./ga4.json'){
      reads.push(init);
      if(options.delay)await new Promise(r=>{release=r});
      return {ok:true,json:async()=>({measurementId:options.id ?? fake})};
    }
    throw Error('unexpected network request');
  };
  w.musePoolMetrics={enabled:true,captureActions:true,capture:name=>other.push(name)};
  d.head.appendChild = node => {tags.push({src:node.src,referrer:node.referrerPolicy});return node};
  w.eval(code);
  await settle();
  return {w,d,click,byId,events,tags,reads,other,release:()=>release()};
}

test('no tag before consent or after decline; pre-consent actions are never replayed',async()=>{
  const b=await boot();
  assert.equal(b.byId('gaChoice').hidden,false);
  b.click('drawBtn');b.click('gaNo');b.click('drawBtn');await settle();
  assert.equal(b.tags.length,0);assert.equal(b.reads.length,0);
  assert.equal(b.w.dataLayer,undefined);assert(b.other.includes('muse_draw_success'));
  assert.equal(b.w.localStorage.getItem(choice),'no');
  b.click('gaSettings');b.click('gaYes');await settle();
  assert.deepEqual(b.events().map(a=>a[1]),['page_view']);
  assert.equal(b.tags.length,1);
  assert.equal(b.tags[0].referrer,'no-referrer');
  assert.equal(b.tags[0].src,'https://www.googletagmanager.com/gtag/js?id='+fake);
});

test('opt-in loads once and records only the fixed entry, language and surface',async()=>{
  const b=await boot({saved:'yes'});
  b.click('drawBtn');b.click('drawCopy');await settle();
  const link=b.byId('drawPicks');b.d.addEventListener('click',e=>e.preventDefault(),{once:true});link.click();
  assert.deepEqual(b.events().map(a=>a[1]),['page_view','muse_draw_success','muse_code_copy_success','muse_picks_click']);
  const cmds=Array.from(b.w.dataLayer,a=>Array.from(a));
  assert.deepEqual(cmds.slice(0,5).map(a=>a[0]),['consent','set','js','config','event']);
  const cfg=cmds.find(a=>a[0]==='config')[2];
  assert.deepEqual(cmds[1][1],cfg);
  assert.equal(cmds[1][1].cookie_prefix,'musepool');
  assert.equal(cmds[1][1].cookie_path,'/muse-pool/');
  assert.equal(cfg.page_location,home);assert.equal(cfg.page_referrer,'');
  assert.equal(cfg.send_page_view,false);assert.equal(cfg.allow_google_signals,false);
  assert.equal(cmds[0][2].ad_storage,'denied');
  for(const [,type,props] of b.events()){
    assert.equal(props.lang,'en');assert.equal(props.entry,'gh_guide');
    assert(Object.keys(props).every(key=>['entry','lang','surface','send_to'].includes(key)),type);
  }
  assert.doesNotMatch(JSON.stringify(cmds),/PRIVATE|SECRET|JFT6BL|example.org/);
  assert.equal(b.events().at(-1)[2].surface,'draw');
});

test('revocation disables the stream and preserves unrelated cookies',async()=>{
  const b=await boot({saved:'yes'});
  b.d.cookie='musepool_ga=test; Path=/muse-pool/';b.d.cookie='other=ok; Path=/';
  b.click('gaSettings');b.click('gaNo');b.click('drawBtn');
  assert.equal(b.w['ga-disable-'+fake],true);assert.equal(b.events().length,1);
  assert.equal(b.d.cookie,'other=ok');
  b.click('gaSettings');b.click('gaYes');b.click('drawBtn');
  assert.equal(b.tags.length,1);assert.equal(b.events().length,2);
});

test('revoking while config loads discards actions and prevents all Google requests',async()=>{
  const b=await boot({saved:'yes',delay:true});
  b.click('drawBtn');b.click('gaSettings');b.click('gaNo');b.release();await settle();
  assert.equal(b.tags.length,0);assert.equal(b.w.dataLayer,undefined);
});
for(const [name,opts] of Object.entries({
  declined:{saved:'no'},otherHost:{url:'https://example.org/muse-pool/'},
  otherPath:{url:'https://robfold.github.io/other/'},qa:{url:home+'?qa=1'},
  dnt:{nav:{doNotTrack:'1'}},gpc:{nav:{globalPrivacyControl:true}},bot:{nav:{webdriver:true}},
  deniedStorage:{blockStorage:true},optOut:{optout:true},badConfig:{id:'G-abc&code=PRIVATE'}
}))test(name+' cannot start analytics',async()=>{
  const b=await boot({saved:'yes',...opts});b.click('drawBtn');await settle();
  assert.equal(b.tags.length,0);assert.equal(b.events().length,0);
  if(name!=='badConfig')assert.equal(b.reads.length,0);
});
