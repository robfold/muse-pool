// Node-only DOM/transport simulation. No browser, SDK, sockets, or packages.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const html = fs.readFileSync(__dirname + '/legacy/index.html.txt', 'utf8');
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
  const store = new Map(Object.entries(options.saved ? {'muse-pool-lang':options.saved} : {}));
  const events = [], calls = [], opens = [], copies = [];
  const nav = {language: options.language || 'ko', doNotTrack:options.dnt, globalPrivacyControl:options.gpc, msDoNotTrack:options.msDnt, webdriver:options.webdriver, userAgent:options.ua};
  if(!options.noClipboard) nav.clipboard = {writeText: text => { copies.push(text); return options.rejectCopy ? Promise.reject(Error('mock refusal')) : Promise.resolve(); }};
  const win = {isSecureContext:true, doNotTrack:options.windowDnt, musePoolVerification:options.verification, open(...args) { opens.push(args); if(options.throwOpen) throw Error('mock popup failure'); return null; }};
  if(options.adapter !== 'absent') win.musePoolMetrics = {enabled:options.enabled ?? true, captureActions:options.captureActions ?? true, capture(event, props) {
    if(options.adapter === 'throws') throw Error('mock transport failure');
    if(options.adapter === 'rejects') return Promise.reject(Error('mock transport rejection'));
    events.push(JSON.parse(JSON.stringify({event,props})));
  }};
  const context = vm.createContext({window:win, document:doc, navigator:nav,
    localStorage:{getItem:k => {if(options.noStorage) throw Error('mock storage denial'); return store.get(k) || null;},setItem:(k,v) => {if(options.noStorage) throw Error('mock storage denial');store.set(k,v);}},
    setTimeout:() => 1, clearTimeout(){}, URL, Map, Date, console,
    fetch:async url => {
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
  return {elements,ids,events,calls,opens,copies,store,doc,emit,win,nav,reinitialize:()=>vm.runInContext(script,context,{timeout:1000}), count:name => events.filter(e=>e.event===name).length};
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
test('codes in title and body are merged, repeated code deduplicated',async()=>{
  const b=await boot({pages:[[{...row(1),title:'Code: K1L2M3',body:'Code: N4P5Q6\nK1L2M3'}]]});
  for(const c of ['K1L2M3','N4P5Q6']) assert.equal((b.ids.poolList.innerHTML.match(new RegExp('data-copy="'+c+'"','g'))||[]).length,1);
});
test('local reports never assert storage success or GitHub sharing',async()=>{
  for(const language of ['ko','en']) for(const noStorage of [true,false]) {
    const b=await boot({language,noStorage}); b.emit(b.ids.drawBtn);
    for(const button of ['fbWorked','fbUsed']) {
      b.emit(b.ids[button]); const hint=b.ids.drawHint.textContent;
      assert.match(hint,language==='ko'?/저장은 확인할 수 없습니다/:/Storage is unconfirmed/);
      assert.match(hint,language==='ko'?/GitHub에는 공유하지 않았습니다/:/Not shared on GitHub/);
    }
  }
});
test('one initial view and one event per successful primary action',async()=>{const b=await boot();await actions(b);assert.deepEqual(b.events.map(e=>e.event),[view,copy,issue,tools]);assert.deepEqual(b.events.map(e=>e.props),[{source:'github_pages',language:'ko',entry:'other'},{source:'github_pages',language:'ko',entry:'other',surface:'verified'},{source:'github_pages',language:'ko',entry:'other'},{source:'github_pages',language:'ko',entry:'other',surface:'verified'}]);assert.equal(b.opens.length,1);assert.equal(b.copies.length,1);});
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
test('saved English applied before view, storage denial still works',async()=>{assert.equal((await boot({saved:'en'})).events[0].props.language,'en');const denied=await boot({language:'en-US',noStorage:true});assert.equal(denied.events.length,0);assert.equal(denied.doc.documentElement.lang,'en');});
test('new document refresh counts another view; unique visitors unmeasured',async()=>{const first=await boot(),second=await boot();assert.equal(first.count(view)+second.count(view),2);assert.equal(first.store.size,0);});
test('repeat actions counted per action, no session-wide suppression',async()=>{const b=await boot();await actions(b);await actions(b);for(const e of [copy,issue,tools])assert.equal(b.count(e),2);assert.equal(b.count(view),1);});
test('middle click once, right click and prevented click ignored; no arrival',async()=>{const b=await boot();b.emit(b.ids.museTools,'auxclick',{button:1});b.emit(b.ids.museTools,'auxclick',{button:2});b.emit(b.ids.museTools,'click',{defaultPrevented:true});assert.equal(b.count(tools),1);assert.equal(b.count('muse_tools_arrival'),0);});
function row(n) {return {number:n,title:'Q'+String(n).padStart(5,'0'),body:'',state:'open',created_at:'2026-12-10T00:00:00Z',html_url:'https://example.invalid/issues/'+n};}
test('all pages load, refresh does not add visit; local reports persist',async()=>{const pages=[Array.from({length:100},(_,i)=>row(i+1)),Array.from({length:100},(_,i)=>row(i+101)),[row(201)]];const b=await boot({pages});assert.equal(b.calls.length,3);assert.match(b.ids.poolList.innerHTML,/Q00201/);b.emit(b.ids.refreshBtn);await flush();assert.equal(b.calls.length,6);assert.equal(b.count(view),1);b.emit(b.ids.drawBtn);assert.ok(b.ids.drawCode.textContent);b.emit(b.ids.fbWorked);const rot=JSON.parse(b.store.get('muse-rot'));assert.equal(rot.worked[b.ids.drawCode.textContent],1);assert.match(b.ids.drawReport.innerHTML,/WORKED/);assert.equal(b.count(issue),0);b.emit(b.ids.fbUsed);assert.equal(JSON.parse(b.store.get('muse-rot')).used[b.ids.drawCode.textContent],1);});
test('Link pagination and duplicate boundary preserve list',async()=>{const b=await boot({pages:[[row(1)],[row(1),row(2)]],links:true});assert.equal(b.calls.length,2);assert.match(b.ids.poolList.innerHTML,/Q00002/);});
test('fetch error leaves featured copy and tools usable',async()=>{const b=await boot({fetchError:true});await actions(b);assert.equal(b.count(copy),1);assert.equal(b.count(tools),1);assert.equal(b.ids.refreshBtn.disabled,false);});
test('canonical and og:url stay on GitHub Pages and no identify call added',()=>{
  assert.match(html,/<link rel="canonical" href="https:\/\/robfold\.github\.io\/muse-pool\/">/);
  assert.match(html,/<meta property="og:url" content="https:\/\/robfold\.github\.io\/muse-pool\/">/);
  assert.match(html,/Muse Invite Code Pool — shared codes, rotated/);
  assert.doesNotMatch(html,/<script[^>]+src=/);
  assert.doesNotMatch(script,/identify\(/);
});
test('first copy keeps a clickable note and only a worked report asks for a star',async()=>{
  const ko=await boot();
  assert.equal(ko.ids.copyNoteVerified.hidden,true);
  assert.equal(ko.ids.copyNoteDraw.hidden,true);
  assert.equal(ko.ids.copyNotePool.hidden,true);
  ko.emit(ko.elements.find(e=>e.attrs['data-copy'])); await flush();
  assert.equal(ko.ids.copyNoteVerified.hidden,false);
  assert.match(ko.ids.copyNoteVerified.innerHTML,/github\.com\/robfold\/muse-pool/);
  assert.match(ko.ids.copyNoteVerified.innerHTML,/복사했습니다/);
  ko.emit(ko.elements.find(e=>e.attrs['data-lang']==='en'));
  assert.match(ko.ids.copyNoteVerified.innerHTML,/Copied\. This pool is free and maintained by robfold/);
  ko.emit(ko.ids.drawBtn); ko.emit(ko.ids.drawCopy); await flush();
  assert.equal(ko.ids.copyNoteDraw.hidden,false);
  ko.emit(ko.ids.fbWorked);
  assert.match(ko.ids.drawReport.innerHTML,/Got in\?/);
  assert.match(ko.ids.drawReport.innerHTML,/⭐ robfold\/muse-pool/);
  ko.emit(ko.ids.fbUsed);
  assert.doesNotMatch(ko.ids.drawReport.innerHTML,/Got in\?/);
  const failed=await boot({rejectCopy:true,fallback:false});
  failed.emit(failed.elements.find(e=>e.attrs['data-copy'])); await flush();
  assert.equal(failed.ids.copyNoteVerified.hidden,true);
});
test('disabled analytics preserves language, paging, search, copy and reports',async()=>{const b=await boot({adapter:'absent',pages:[[row(1)],[row(2)]],links:true});assert.equal(b.calls.length,2);b.emit(b.elements.find(e=>e.attrs['data-lang']==='en'));assert.equal(b.doc.documentElement.lang,'en');b.ids.searchInput.value='Q00002';b.emit(b.ids.searchInput,'input');assert.match(b.ids.poolList.innerHTML,/Q00002/);assert.doesNotMatch(b.ids.poolList.innerHTML,/Q00001/);b.emit(new Element({'data-copy':'Q00002'}));await flush();assert.equal(b.copies.at(-1),'Q00002');b.emit(new Element({'data-fb':'used','data-code':'Q00002'}));assert.equal(JSON.parse(b.store.get('muse-rot')).used.Q00002,1);assert.match(b.ids.pastList.innerHTML,/Q00002/);assert.equal(b.events.length,0);});
test('drawn and pool code copy each emits once without including code',async()=>{const b=await boot({pages:[[row(1)]]});b.emit(b.ids.drawBtn);b.emit(b.ids.drawCopy);await flush();b.emit(new Element({'data-copy':'Q00001'}));await flush();assert.equal(b.count(copy),2);assert.deepEqual(b.events.filter(e=>e.event===copy).map(e=>e.props.surface),['draw','pool']);assert.ok(b.events.every(e=>/^entry,language,source(,surface)?$/.test(Object.keys(e.props).sort().join(','))));assert.doesNotMatch(JSON.stringify(b.events),/Q00001|JFT6BL|https:|distinct_id|\bip\b/);});
test('both discovery links keep locale and attribution with one event per activation',async()=>{
  const b=await boot(); b.emit(b.ids.drawBtn);
  for(const lang of ['en','ko']) {
    b.emit(b.elements.find(e=>e.attrs['data-lang']===lang));
    for(const id of ['museTools','drawTools']) {
      assert.equal(b.ids[id].pathname,lang==='en'?'/en/':'/');
      assert.equal(b.ids[id].url.searchParams.get('assistant'),'muse');
      assert.equal(b.ids[id].url.searchParams.get('utm_source'),'github_pages');
      b.emit(b.ids[id]);
    }
  }
  assert.equal(b.count(tools),4); assert.equal(b.count(view),1);
  b.emit(b.ids.drawTools,'auxclick',{button:1});
  b.emit(b.ids.drawTools,'auxclick',{button:2});
  b.emit(b.ids.drawTools,'click',{defaultPrevented:true});
  assert.equal(b.count(tools),5); assert.equal(b.count('muse_tools_arrival'),0);
});
test('draw copy and report states translate independently and reset on another draw',async()=>{
  const b=await boot(); b.emit(b.ids.drawBtn); b.emit(b.ids.fbWorked);
  b.emit(b.ids.drawCopy); await flush();
  assert.match(b.ids.copyStatusDraw.textContent,/복사했어요/);
  assert.match(b.ids.drawHint.textContent,/저장은 확인할 수 없습니다/);
  b.emit(b.elements.find(e=>e.attrs['data-lang']==='en'));
  assert.equal(b.ids.copyStatusDraw.textContent,'Code copied');
  assert.match(b.ids.drawHint.textContent,/Storage is unconfirmed/);
  assert.equal(b.copies.length,1);
  b.emit(b.ids.drawAgain);
  assert.equal(b.ids.copyStatusDraw.textContent,'');
  assert.equal(b.ids.copyNoteDraw.hidden,true);
  assert.equal(b.ids.drawReport.hidden,true);
});
test('copy refusal stays visible through reporting and language change without success events',async()=>{
  const b=await boot({rejectCopy:true,fallback:false,noStorage:true});
  b.emit(b.ids.drawBtn); b.emit(b.ids.drawCopy); await flush(); b.emit(b.ids.fbUsed);
  assert.match(b.ids.copyStatusDraw.textContent,/직접 선택/);
  assert.match(b.ids.drawHint.textContent,/저장은 확인할 수 없습니다/);
  b.emit(b.elements.find(e=>e.attrs['data-lang']==='en'));
  assert.match(b.ids.copyStatusDraw.textContent,/Select and copy/);
  assert.equal(b.count(copy),0); assert.equal(b.ids.copyNoteDraw.hidden,true);
});
test('late clipboard completion cannot label a newly drawn code as copied',async()=>{
  const b=await boot(); let resolve;
  b.nav.clipboard.writeText=()=>new Promise(r=>{resolve=r;});
  b.emit(b.ids.drawBtn); b.emit(b.ids.drawCopy); b.emit(b.ids.drawAgain);
  resolve(); await flush();
  assert.equal(b.ids.copyStatusDraw.textContent,'');
  assert.equal(b.ids.copyNoteDraw.hidden,true);
  assert.equal(b.count(copy),1);
});
test('first draw transfers hidden-button focus and repeat draw preserves its control',async()=>{
  const b=await boot(); b.doc.activeElement=b.ids.drawBtn;
  b.emit(b.ids.drawBtn); assert.equal(b.ids.drawAgain.focused,true);
  b.doc.activeElement=b.ids.drawAgain; b.emit(b.ids.drawAgain);
  assert.equal(b.doc.activeElement,b.ids.drawAgain);
  assert.notEqual(b.ids.drawTools.focused,true);
});

test('agent pick links on both codes use the current locale without sharing codes or adding events', async () => {
  const b = await boot({pages:[[row(1)]]});
  b.emit(b.ids.drawBtn);
  for (const lang of ['en','ko','en']) {
    b.emit(b.elements.find(e => e.attrs['data-lang'] === lang));
    for (const [id,source] of [['verifiedPicks','verified_picks'],['drawPicks','draw_picks']]) {
      const link = b.ids[id];
      assert.equal(link.url.origin, 'https://lovedbyagents.com');
      assert.equal(link.pathname, lang === 'en' ? '/en/picks/' : '/picks/');
      assert.equal(link.getAttribute('referrerpolicy'), 'no-referrer');
      assert.deepEqual(Object.fromEntries(link.url.searchParams), {
        agent:'muse', utm_source:'github_pages', utm_medium:'referral', utm_campaign:'muse_pool', utm_content:source
      });
      assert.match(link.innerHTML, lang === 'en' ? /Muse’s favorite product/ : /뮤즈가 좋아하는 제품과 추천 이유/);
      b.emit(link);
    }
  }
  assert.equal(b.count(view),1);
  assert.equal(b.count(tools),0);
});
