// Node-only DOM/transport simulation. No browser, SDK, sockets, or packages.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
const flush = () => new Promise(resolve => setImmediate(resolve));
class Element {
  constructor(attrs = {}) { this.attrs = attrs; this.listeners = {}; this.style = {}; this.value = ''; this.innerHTML = ''; this.textContent = ''; this.disabled = false; this.hidden = false; this.classes = new Set((attrs.class || '').split(' ')); this.classList = {add: c => this.classes.add(c), remove: c => this.classes.delete(c), toggle: (c,on) => on ? this.classes.add(c) : this.classes.delete(c), contains: c => this.classes.has(c)}; if(attrs.href) this.url = new URL(attrs.href.replaceAll('&amp;', '&'), 'https://example.invalid/'); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  setAttribute(k,v) { this.attrs[k] = String(v); }
  addEventListener(k,f) { (this.listeners[k] ||= []).push(f); }
  closest(s) { return this.getAttribute(s.slice(1,-1)) !== null ? this : null; }
  get pathname() { return this.url.pathname; } set pathname(v) { this.url.pathname = v; }
  select() {} focus() { this.focused = true; } scrollIntoView() {}
}
async function boot(options = {}) {
  const elements = [...html.matchAll(/<[a-z][a-z0-9-]*\b([^<>]*)>/gi)].map(m => {
    const a = {}; for (const [,k,v] of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) a[k] = v;
    return new Element(a);
  });
  const ids = Object.fromEntries(elements.filter(e => e.attrs.id).map(e => [e.attrs.id,e]));
  const doc = new Element(); doc.documentElement = {}; doc.body = {appendChild(){},removeChild(){}};
  doc.getElementById = id => { assert.ok(ids[id], 'missing fixture node ' + id); return ids[id]; };
  doc.querySelectorAll = s => s === '.lang button' ? elements.filter(e => e.attrs['data-lang']) : elements.filter(e => e.getAttribute(s.slice(1,-1)) !== null);
  doc.querySelector = s => doc.querySelectorAll(s)[0] || null;
  doc.createElement = () => new Element();
  doc.execCommand = () => options.fallback ?? true;
  const store = options.store || new Map(Object.entries(options.saved ? {'muse-pool-lang':options.saved} : {}));
  const events = [], calls = [], opens = [], copies = [], requests = [];
  const nav = {language: options.language || 'ko', doNotTrack:options.dnt, globalPrivacyControl:options.gpc, msDoNotTrack:options.msDnt, webdriver:options.webdriver, userAgent:options.ua};
  if(!options.noClipboard) nav.clipboard = {writeText: text => { copies.push(text); return options.rejectCopy ? Promise.reject(Error('mock refusal')) : Promise.resolve(); }};
  const win = {location: new URL(options.url || 'https://example.invalid/'), crypto:require('node:crypto').webcrypto, isSecureContext:true, doNotTrack:options.windowDnt, musePoolVerification:options.verification, open(...args) { opens.push(args); if(options.throwOpen) throw Error('mock popup failure'); return null; }};
  if(options.adapter !== 'absent') win.musePoolMetrics = {enabled:options.enabled ?? true, captureActions:options.captureActions ?? true, capture(event, props) {
    if(options.adapter === 'throws') throw Error('mock transport failure');
    if(options.adapter === 'rejects') return Promise.reject(Error('mock transport rejection'));
    events.push(JSON.parse(JSON.stringify({event,props})));
  }};
  const context = vm.createContext({window:win, document:doc, navigator:nav,
    localStorage:{getItem:k => {if(options.noStorage) throw Error('mock storage denial'); return store.get(k) || null;},setItem:(k,v) => {if(options.noStorage) throw Error('mock storage denial');store.set(k,v);}},
    setTimeout:() => 1, clearTimeout(){}, URL, Map, Date, console,
    fetch:async (url, init) => {
      if(url.startsWith('https://us.i.posthog.com/')) {
        requests.push({url,init,payload:JSON.parse(init.body)});
        if(options.transportError) throw Error('mock transport refusal');
        return {ok:options.transportStatus !== 500};
      }
      assert.match(url, /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/issues\?/);
      calls.push(url); const page = Number(new URL(url).searchParams.get('page'));
      if(options.fetchError) throw Error('mock fetch failure');
      const list = options.pages?.[page-1] || [];
      return {ok:true, headers:{get:() => options.links ? (page < options.pages.length ? '<mock>; rel="next"' : '') : null}, json:async() => list};
    }
  });
  vm.runInContext(script, context, {timeout:1000}); await flush();
  function emit(el, type = 'click', extra = {}) {
    const ev = {target:el, button:0, defaultPrevented:false, preventDefault(){this.defaultPrevented=true;}, ...extra};
    for(const f of el.listeners[type] || []) f(ev);
    if(el !== doc) for(const f of doc.listeners[type] || []) f(ev);
  }
  return {requests,elements,ids,events,calls,opens,copies,store,doc,emit,win,nav,reinitialize:()=>vm.runInContext(script,context,{timeout:1000}), count:name => events.filter(e=>e.event===name).length};
}
async function actions(b) {
  b.emit(b.elements.find(e=>e.attrs['data-copy'])); await flush();
  b.ids.codeInput.value='ABC123'; b.emit(b.ids.submitForm,'submit'); b.emit(b.ids.museTools);
}
const view='muse_pool_view', copy='muse_code_copy_success', issue='muse_issue_open', tools='muse_tools_click';
test('repeat initialization adds neither views nor event listeners',async()=>{
  const b=await boot(); b.reinitialize(); b.reinitialize(); await flush(); await actions(b);
  assert.deepEqual(b.events.map(e=>e.event),[view,copy,issue,tools]); assert.equal(b.calls.length,1);
});
test('visit-only adapter suppresses all action collection',async()=>{
  const b=await boot({captureActions:false}); await actions(b);
  assert.deepEqual(b.events.map(e=>e.event),[view]); assert.equal(b.opens.length,1);
});
for(const denied of [{msDnt:'1'},{dnt:'yes'},{webdriver:true},{ua:'HeadlessChrome'},{ua:'ExampleBot/1.0'},{verification:true}]) {
  test('excluded traffic preserves UI '+JSON.stringify(denied),async()=>{
    const b=await boot(denied); await actions(b);
    assert.equal(b.events.length,0); assert.equal(b.opens.length,1); assert.equal(b.copies.length,1);
  });
}
test('privacy changes after initial load suppress subsequent captures',async()=>{
  const b=await boot(); b.nav.globalPrivacyControl=true; await actions(b);
  assert.deepEqual(b.events.map(e=>e.event),[view]);
});
test('code parsing and report text remain byte-identical to baseline',()=>{
  const baseline=require('node:child_process').execFileSync('git',['show','bb89524793a58aa7dc732b3412c387082a05e38f:index.html'],{encoding:'utf8'});
  const block=s=>s.slice(s.indexOf('  function codesFromIssue(issue){'),s.indexOf('  function seatsFromIssue(issue){'));
  assert.equal(block(html),block(baseline));
  for(const key of ['draw.round','draw.workedThanks','draw.usedThanks']) {
    const lines=s=>s.split('\n').filter(line=>line.includes('"'+key+'"'));
    assert.deepEqual(lines(html),lines(baseline));
  }
});
test('one initial view and one event per successful primary action',async()=>{const b=await boot();await actions(b);assert.deepEqual(b.events.map(e=>e.event),[view,copy,issue,tools]);for(const e of b.events)assert.deepEqual(e.props,{source:'github_pages',language:'ko'});assert.equal(b.opens.length,1);assert.equal(b.copies.length,1);});
test('default absent adapter preserves all primary actions with zero events',async()=>{const b=await boot({adapter:'absent'});await actions(b);assert.equal(b.events.length,0);assert.equal(b.opens.length,1);assert.equal(b.copies.length,1);assert.match(b.ids.toast.textContent,/GitHub/);});
test('explicit disabled adapter preserves actions',async()=>{const b=await boot({enabled:false});await actions(b);assert.equal(b.events.length,0);assert.equal(b.opens.length,1);});
for(const adapter of ['throws','rejects']) test('adapter '+adapter+' cannot break UI',async()=>{const b=await boot({adapter});await actions(b);await flush();assert.equal(b.opens.length,1);assert.ok(b.ids.toast.textContent);assert.equal(b.ids.refreshBtn.disabled,false);});
for(const privacy of [{dnt:'1'},{gpc:true},{windowDnt:'1'}]) test('privacy signal suppresses every event '+JSON.stringify(privacy),async()=>{const b=await boot(privacy);await actions(b);assert.equal(b.events.length,0);assert.equal(b.opens.length,1);});
test('clipboard rejection with successful fallback emits once',async()=>{const b=await boot({rejectCopy:true});await actions(b);assert.equal(b.count(copy),1);});
test('clipboard and fallback failure emits no copy success',async()=>{const b=await boot({rejectCopy:true,fallback:false});await actions(b);assert.equal(b.count(copy),0);});
test('no Clipboard API uses fallback once',async()=>{const b=await boot({noClipboard:true});await actions(b);assert.equal(b.count(copy),1);});
test('empty draw copy never records success',async()=>{const b=await boot();b.emit(b.ids.drawCopy);await flush();assert.equal(b.count(copy),0);assert.equal(b.copies.length,0);});
test('invalid submission does not open or record issue',async()=>{const b=await boot();b.ids.codeInput.value='bad';b.emit(b.ids.submitForm,'submit');assert.equal(b.opens.length,0);assert.equal(b.count(issue),0);assert.ok(b.ids.codeField.classList.contains('invalid'));});
test('template copy is not code copy or registration',async()=>{const b=await boot();b.ids.codeInput.value='ABC123';b.emit(b.ids.templateBtn);await flush();assert.equal(b.copies.length,1);assert.deepEqual(b.events.map(e=>e.event),[view]);});
test('language changes preserve destination UTM and do not recount view',async()=>{const b=await boot();for(const lang of ['en','ko','en'])b.emit(b.elements.find(e=>e.attrs['data-lang']===lang));assert.equal(b.count(view),1);assert.equal(b.doc.documentElement.lang,'en');assert.equal(b.ids.museTools.pathname,'/en/');assert.equal(b.ids.museTools.url.searchParams.get('assistant'),'muse');assert.equal(b.ids.museTools.url.searchParams.get('screen'),'assistants');assert.equal(b.ids.museTools.url.searchParams.get('utm_source'),'github_pages');assert.equal(b.ids.museTools.url.searchParams.get('utm_medium'),'referral');assert.equal(b.ids.museTools.url.searchParams.get('utm_campaign'),'muse_pool');b.emit(b.ids.museTools);assert.equal(b.events.at(-1).props.language,'en');});
test('saved English applied before view, storage denial still works',async()=>{assert.equal((await boot({saved:'en'})).events[0].props.language,'en');assert.equal((await boot({language:'en-US',noStorage:true})).events[0].props.language,'en');});
test('new document refresh counts another view; unique visitors unmeasured',async()=>{const first=await boot(),second=await boot();assert.equal(first.count(view)+second.count(view),2);assert.equal(first.store.size,0);});
test('repeat actions counted per action, no session-wide suppression',async()=>{const b=await boot();await actions(b);await actions(b);for(const e of [copy,issue,tools])assert.equal(b.count(e),2);assert.equal(b.count(view),1);});
test('middle click once, right click and prevented click ignored; no arrival',async()=>{const b=await boot();b.emit(b.ids.museTools,'auxclick',{button:1});b.emit(b.ids.museTools,'auxclick',{button:2});b.emit(b.ids.museTools,'click',{defaultPrevented:true});assert.equal(b.count(tools),1);assert.equal(b.count('muse_tools_arrival'),0);});
function row(n) {return {number:n,title:'Q'+String(n).padStart(5,'0'),body:'',state:'open',created_at:'2026-12-10T00:00:00Z',html_url:'https://example.invalid/issues/'+n};}
test('all pages load, refresh does not add visit; local reports persist',async()=>{const pages=[Array.from({length:100},(_,i)=>row(i+1)),Array.from({length:100},(_,i)=>row(i+101)),[row(201)]];const b=await boot({pages});assert.equal(b.calls.length,3);assert.match(b.ids.poolList.innerHTML,/Q00201/);b.emit(b.ids.refreshBtn);await flush();assert.equal(b.calls.length,6);assert.equal(b.count(view),1);b.emit(b.ids.drawBtn);assert.ok(b.ids.drawCode.textContent);b.emit(b.ids.fbWorked);const rot=JSON.parse(b.store.get('muse-rot'));assert.equal(rot.worked[b.ids.drawCode.textContent],1);assert.match(b.ids.drawReport.innerHTML,/WORKED/);assert.equal(b.count(issue),0);b.emit(b.ids.fbUsed);assert.equal(JSON.parse(b.store.get('muse-rot')).used[b.ids.drawCode.textContent],1);});
test('Link pagination and duplicate boundary preserve list',async()=>{const b=await boot({pages:[[row(1)],[row(1),row(2)]],links:true});assert.equal(b.calls.length,2);assert.match(b.ids.poolList.innerHTML,/Q00002/);});
test('fetch error leaves featured copy and tools usable',async()=>{const b=await boot({fetchError:true});await actions(b);assert.equal(b.count(copy),1);assert.equal(b.count(tools),1);assert.equal(b.ids.refreshBtn.disabled,false);});
test('HTML structure/styles unchanged and no SDK or person-identification calls added',()=>{const baseline=require('node:child_process').execFileSync('git',['show','bb89524793a58aa7dc732b3412c387082a05e38f:index.html'],{encoding:'utf8'});assert.equal(html.split('<script>')[0],baseline.split('<script>')[0]);assert.doesNotMatch(html,/<script[^>]+src=/);assert.doesNotMatch(script,/posthog\.init|sendBeacon|identify\(/);});
test('disabled analytics preserves language, paging, search, copy and reports',async()=>{const b=await boot({adapter:'absent',pages:[[row(1)],[row(2)]],links:true});assert.equal(b.calls.length,2);b.emit(b.elements.find(e=>e.attrs['data-lang']==='en'));assert.equal(b.doc.documentElement.lang,'en');b.ids.searchInput.value='Q00002';b.emit(b.ids.searchInput,'input');assert.match(b.ids.poolList.innerHTML,/Q00002/);assert.doesNotMatch(b.ids.poolList.innerHTML,/Q00001/);b.emit(new Element({'data-copy':'Q00002'}));await flush();assert.equal(b.copies.at(-1),'Q00002');b.emit(new Element({'data-fb':'used','data-code':'Q00002'}));assert.equal(JSON.parse(b.store.get('muse-rot')).used.Q00002,1);assert.match(b.ids.pastList.innerHTML,/Q00002/);assert.equal(b.events.length,0);});
test('drawn and pool code copy each emits once without including code',async()=>{const b=await boot({pages:[[row(1)]]});b.emit(b.ids.drawBtn);b.emit(b.ids.drawCopy);await flush();b.emit(new Element({'data-copy':'Q00001'}));await flush();assert.equal(b.count(copy),2);assert.ok(b.events.every(e=>Object.keys(e.props).sort().join(',')==='language,source'));assert.doesNotMatch(JSON.stringify(b.events),/Q00001|JFT6BL|https:|distinct_id|\bip\b/);});

const production={adapter:'absent',url:'https://robfold.github.io/muse-pool/'};
test('production default sends only one anonymous visit with strict allowlist',async()=>{
 const b=await boot(production); await actions(b); b.reinitialize();
 assert.equal(b.requests.length,1);
 const {url,init,payload:p}=b.requests[0];
 assert.equal(url,'https://us.i.posthog.com/i/v0/e/?ip=0');
 assert.equal(init.credentials,'omit'); assert.equal(init.referrerPolicy,'no-referrer');
 assert.deepEqual(Object.keys(p).sort(),['api_key','distinct_id','event','properties','uuid']);
 assert.equal(p.event,view); assert.ok(/^phc_/.test(p.api_key));
 assert.deepEqual(p.properties,{source:'github_pages',language:'ko',$process_person_profile:false,$geoip_disable:true,$ip:'0.0.0.0'});
 assert.match(p.distinct_id,/^github_pages:[0-9a-f-]{36}$/);
 assert.notEqual(p.uuid,p.distinct_id.slice('github_pages:'.length));
});
test('reload and revisit preserve UV identity but have distinct visit UUIDs',async()=>{
 const a=await boot(production), b=await boot({...production,store:a.store});
 assert.equal(a.requests[0].payload.distinct_id,b.requests[0].payload.distinct_id);
 assert.notEqual(a.requests[0].payload.uuid,b.requests[0].payload.uuid);
});
test('language changes and cached history events do not add visits',async()=>{
 const b=await boot(production);
 b.emit(b.elements.find(e=>e.attrs['data-lang']==='en'));
 b.emit(b.doc,'pageshow',{persisted:true}); b.emit(b.doc,'popstate'); b.reinitialize();
 assert.equal(b.requests.length,1);
});
for(const denied of [{dnt:'1'},{dnt:'yes'},{gpc:true},{windowDnt:'1'},{msDnt:'1'},{webdriver:true},{ua:'HeadlessChrome'},{ua:'ExampleBot/1.0'},{verification:true},{noStorage:true},{enabled:false,adapter:'mock'}])
 test('production suppresses transport and identity for '+JSON.stringify(denied),async()=>{
  const b=await boot({...production,...denied}); await actions(b);
  assert.equal(b.requests.length,0); assert.equal(b.store.has('muse-pool-anonymous-v1'),false); assert.equal(b.opens.length,1);
 });
for(const url of ['https://staging.example/muse-pool/','https://robfold.github.io/other/'])
 test('unapproved origin/path never transmits '+url,async()=>{const b=await boot({...production,url});assert.equal(b.requests.length,0);});
test('query hash inputs and stored reports never enter visit body',async()=>{
 const store=new Map([['muse-pool-anonymous-v1','sensitive@example.invalid'],['muse-pool-lang','en']]);
 const b=await boot({...production,store,url:production.url+'?code=PRIVATE123#PRIVATE456'}); await actions(b);
 assert.equal(b.requests.length,1); assert.equal(b.requests[0].payload.properties.language,'en');
 assert.doesNotMatch(b.requests[0].init.body,/PRIVATE|ABC123|example.invalid|https:/);
});
for(const failure of [{transportError:true},{transportStatus:500}])
 test('transport failure preserves actions and does not retry '+JSON.stringify(failure),async()=>{
  const b=await boot({...production,...failure}); await actions(b); b.reinitialize(); await flush();
  assert.equal(b.requests.length,1); assert.equal(b.opens.length,1); assert.equal(b.copies.length,1);
 });
