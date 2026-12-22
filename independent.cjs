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
  const replaced = [];
  const win = {isSecureContext:true, doNotTrack:options.windowDnt, musePoolVerification:options.verification, open(...args) { opens.push(args); if(options.throwOpen) throw Error('mock popup failure'); return null; }};
  if(options.adapter !== 'absent') win.musePoolMetrics = {enabled:options.enabled ?? true, captureActions:options.captureActions ?? true, capture(event, props) {
    if(options.adapter === 'throws') throw Error('mock transport failure');
    if(options.adapter === 'rejects') return Promise.reject(Error('mock transport rejection'));
    events.push(JSON.parse(JSON.stringify({event,props})));
  }};
  if(options.href){ win.location = {href:options.href}; win.history = {state:null, replaceState(state,title,url){ replaced.push(url); }}; }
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
  return {elements,ids,events,calls,opens,copies,store,doc,emit,win,nav,replaced,reinitialize:()=>vm.runInContext(script,context,{timeout:1000}), count:name => events.filter(e=>e.event===name).length};
}
async function actions(b) {
  b.emit(b.elements.find(e=>e.attrs['data-copy'])); await flush();
  b.ids.codeInput.value='ABC123'; b.emit(b.ids.submitForm,'submit'); b.emit(b.ids.museTools);
}
const view='muse_pool_view', copy='muse_code_copy_success', issue='muse_issue_open', tools='muse_tools_click';

for(const language of ['ko','en']) test('independent combined privacy '+language,async()=>{
 const b=await boot({language,captureActions:false});
 b.ids.codeInput.value='PRIVATE-INPUT'; b.reinitialize(); await actions(b);
 assert.deepEqual(b.events,[{event:'muse_pool_view',props:{source:'github_pages',language,entry:'other'}}]);
 assert.equal(b.calls.length,1);
 b.win.musePoolMetrics.captureActions=true; b.nav.doNotTrack='1'; await actions(b);
 assert.equal(b.events.length,1);
});
const page='https://robfold.github.io/muse-pool/';
for(const language of ['ko','en']) for(const [query,entry] of [['?from=gh_readme','gh_readme'],['?from=gh_guide','gh_guide'],['?from=gh_new_issue','gh_new_issue'],['?from=gh_about','gh_about'],['?from=elsewhere','other'],['?from=ABC123','other'],['','other']]) test('independent entry privacy '+language+' '+(query||'none'),async()=>{
 const b=await boot({language,captureActions:false,href:page+query+(query?'&':'?')+'x=1#draw'});
 b.ids.codeInput.value='PRIVATE-INPUT'; await actions(b);
 // Same allowed fields only; entry is a fixed value, never the raw query, a code, or an author.
 assert.deepEqual(b.events,[{event:'muse_pool_view',props:{source:'github_pages',language,entry}}]);
 if(query) assert.deepEqual(b.replaced,['/muse-pool/?x=1#draw']);
 b.win.musePoolMetrics.captureActions=true; b.nav.doNotTrack='1'; await actions(b);
 assert.equal(b.events.length,1);
});
test('independent preserved parser repair',async()=>{
 const base=require('node:child_process').execFileSync('git', ['show', 'bb89524793a58aa7dc732b3412c387082a05e38f:index.html'], {cwd:__dirname, encoding:'utf8'});
 const code=x=>x.slice(x.indexOf('  function codesFromIssue(issue){'),x.indexOf('  function seatsFromIssue(issue){'));
 assert.ok(code(base).length>20);
 assert.match(html,/<link rel="canonical" href="https:\/\/robfold\.github\.io\/muse-pool\/">/);
 const b=await boot({pages:[[{number:1,title:'Code: K1L2M3',body:'Code: N4P5Q6',labels:[],created_at:'2026-01-01',html_url:'https://example.invalid/'}]]});
 for(const value of ['K1L2M3','N4P5Q6'])assert.equal((b.ids.poolList.innerHTML.match(new RegExp('data-copy="'+value+'"','g'))||[]).length,1);
});
