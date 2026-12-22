// Invite-code parsing and seat-claim regression tests. All codes are fictional.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {test, after} = require('node:test');
const windows = [];
after(() => windows.forEach(w => w.close()));
const {JSDOM} = require('jsdom');
const html = fs.readFileSync(__dirname + '/legacy/index.html.txt', 'utf8');

// Pure parser, cut out of the page script.
const start = html.indexOf('  var CODE_LABEL_RE');
const src = html.slice(start, html.indexOf('  function timeAgo('));
const {codesFromIssue, seatsFromIssue} = new Function(src + ';return {codesFromIssue, seatsFromIssue};')();
const parse = (title, body = '') => codesFromIssue({title, body});

test('prose after the word "code" is never a code (pinned-issue and share-template shapes)', () => {
  assert.deepEqual(parse('📌 How this pool works', '- **Used up?** Close your issue and the code leaves the rotation.'), []);
  assert.deepEqual(parse('[Invite Code] Q7RT2K — free code, 3 uses left', 'Notes: save the code before signing up; one redemption per account.'), ['Q7RT2K']);
  assert.deepEqual(parse('x', 'Share a code: open an issue with the code in the title.'), []);
  assert.deepEqual(parse('x', 'The Code Before Signup matters'), []);
});

test('letters-only codes survive when written as codes; capitalised headings do not', () => {
  assert.deepEqual(parse('QWERTZ'), ['QWERTZ']);
  assert.deepEqual(parse('x', 'Invite code: ZXCVBN'), ['ZXCVBN']);
  assert.deepEqual(parse('x', '## Code / 코드\nPLMOKN\n'), ['PLMOKN']);
  assert.deepEqual(parse('x', 'UPDATE: thanks all'), []);
  assert.deepEqual(parse('x', 'NOTICE — read first'), []);
});

test('label followed by words then a colon, and emphasised codes, are recovered', () => {
  assert.deepEqual(parse('Community code submission: 7K2Q9Z', 'Adding my code to the rotation pool: **7K2Q9Z**'), ['7K2Q9Z']);
  assert.deepEqual(parse('Pool entry', 'Grab it while it lasts: **M4N8P2** thanks'), ['M4N8P2']);
});

test('Korean, Simplified/Traditional Chinese and Japanese labels without spaces', () => {
  assert.deepEqual(parse('Muse 邀请码互助：H3J5K7', '新用户欢迎使用我的邀请码：**H3J5K7**'), ['H3J5K7']);
  assert.deepEqual(parse('x', '兩個 Muse 邀請碼：A1S2D3、F4G5H6。'), ['A1S2D3', 'F4G5H6']);
  assert.deepEqual(parse('x', '초대코드: R5T6Y7'), ['R5T6Y7']);
  assert.deepEqual(parse('x', '招待コード：U8I9O1'), ['U8I9O1']);
});

test('multiple-code lists in title, prose and Markdown lists', () => {
  assert.deepEqual(parse('[邀请码] B2C3D4 / WXYZAB / E5F6G7 — 免费'), ['B2C3D4', 'WXYZAB', 'E5F6G7']);
  assert.deepEqual(parse('x', 'Two spare codes: J1K2L3 and MNBVCX. New accounts only.'), ['J1K2L3', 'MNBVCX']);
  assert.deepEqual(parse('x', '免费分享三个 Muse 邀请码，任选一个：\n\n- **P9O8I7**（还可使用 30 次）\n- **LKJHGF**\n1. 5T4R3E'), ['P9O8I7', 'LKJHGF', '5T4R3E']);
  assert.deepEqual(parse('x', 'Code:\nJALANN\nEBELER'), ['JALANN', 'EBELER']);
  assert.deepEqual(parse('x', 'Here are my codes\n\nJALANN\nEBELER\n- QWERTZ'), ['JALANN', 'EBELER', 'QWERTZ']);
  assert.deepEqual(parse('x', 'Code:\nJALANN\n\nTHANKS'), ['JALANN']);
  // Without a code label above, a capitalised word alone in a list stays prose.
  assert.deepEqual(parse('x', 'Status\n- **P9O8I7**\n- LKJHGF'), ['P9O8I7']);
});

test('report examples, format examples and URLs are not shares; duplicates collapse', () => {
  assert.deepEqual(parse('x', 'title `[WORKED] Z9Y8X7` if it worked, or `[USED] Z9Y8X7`.'), []);
  assert.deepEqual(parse('W2E3R4', 'Title = the code only (for example `Z1X2C3`). 제목 (예: `Z1X2C3`)\n## Code / 코드\nW2E3R4'), ['W2E3R4']);
  assert.deepEqual(parse('x', 'Join https://example.invalid/AB12CD then code: AB12CD'), ['AB12CD']);
  assert.deepEqual(parse('code: C0D3AA', 'Code: c0d3aa\nC0D3AA'), ['C0D3AA']);
});

test('all-capitals prose, lone headings and placeholders are not codes', () => {
  assert.deepEqual(parse('x', 'CLOSE YOUR ISSUE AND THE CODE LEAVES THE ROTATION.'), []);
  assert.deepEqual(parse('x', 'PLEASE NOTE: THE CODE EXPIRES: SUNDAY'), []);
  assert.deepEqual(parse('x', 'Thanks all!\n\nTHANKS\nCHEERS\n- ACTIVE'), []);
  assert.deepEqual(parse('x', 'UPDATE (Dec 22): all used'), []);
  assert.deepEqual(parse('x', 'Read **NOTICE** and `README` first.'), []);
  assert.deepEqual(parse('x', 'Your code here: XXXXXX\nSample code: SAMPLE\ncode: QAZWSX (example)'), []);
  assert.deepEqual(parse('x', 'INVITE CODE: QAZWSX'), ['QAZWSX']);
});

test('title must start with the code as written', () => {
  assert.deepEqual(parse('Muse12 rocks'), []);
  assert.deepEqual(parse('Week48 invite drop'), []);
  assert.deepEqual(parse('THANKS everyone'), []);
  assert.deepEqual(parse('WEEK48 invite drop'), ['WEEK48']);
  assert.deepEqual(parse('QWERTZ — free code'), ['QWERTZ']);
});

test('label particles, arrows and emoji between label and code', () => {
  assert.deepEqual(parse('x', '제 초대코드는 K8L9M0 입니다'), ['K8L9M0']);
  assert.deepEqual(parse('x', '招待コードは N1B2V3 です'), ['N1B2V3']);
  assert.deepEqual(parse('x', 'Code → C4X5Z6'), ['C4X5Z6']);
  assert.deepEqual(parse('x', 'Code: 🔥A7S8D9🔥'), ['A7S8D9']);
});

test('hostile bodies parse in linear time', () => {
  for (const body of [' '.repeat(65000) + 'x', '　'.repeat(65000), 'code '.repeat(13000), ':'.repeat(65000), ('- \n').repeat(20000), 'a'.repeat(65000), ('AB12CD, ').repeat(8000)]) {
    const t0 = Date.now(); parse('x', body); assert.ok(Date.now() - t0 < 500, 'took ' + (Date.now() - t0) + 'ms');
  }
});

test('seat number is only the poster\'s claim', () => {
  assert.equal(seatsFromIssue({body: 'Seats: 12'}), 12);
  assert.equal(seatsFromIssue({body: 'no claim'}), null);
});

// Whole page in jsdom: rotation candidates, pool, closed issues, reports, paging, ko/en.
function issue(n, title, body, extra = {}) {
  return {number: n, title, body, state: 'open', created_at: '2026-12-20T00:00:00Z', html_url: 'https://example.invalid/' + n, ...extra};
}
async function page(pages, lang = 'ko') {
  const calls = [];
  const dom = new JSDOM(html, {runScripts: 'dangerously', url: 'https://example.invalid/', beforeParse(win) {
    win.localStorage.setItem('muse-pool-lang', lang);
    win.scrollTo = () => {}; win.HTMLElement.prototype.scrollIntoView = () => {};
    win.fetch = async url => {
      calls.push(url);
      const p = Number(new URL(url).searchParams.get('page'));
      const list = pages[p - 1] || [];
      return {ok: true, headers: {get: () => p < pages.length ? '<x>; rel="next"' : ''}, json: async () => list};
    };
  }});
  windows.push(dom.window);
  for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 5));
  return {dom, doc: dom.window.document, calls};
}
const fixture = () => [
  [
    issue(1, '📌 How this pool works', 'Close your issue and the code leaves the rotation.'),
    issue(2, '[Invite Code] Q7RT2K — free', 'Notes: save the code before signing up.\nSeats: 3'),
    issue(3, 'Community code submission: 7K2Q9Z', 'Adding my code to the rotation pool: **7K2Q9Z**'),
    issue(4, '[WORKED] JFT6BL', 'ok'),
    issue(5, '[USED] Q7RT2K', 'gone'),
  ],
  [
    issue(6, 'Muse 邀请码互助：H3J5K7', '我的邀请码：**H3J5K7**'),
    issue(7, 'H3J5K7', 'duplicate post'),
    issue(8, 'Closed share N0N0N1', 'code: N0N0N1', {state: 'closed'}),
  ],
];

for (const lang of ['ko', 'en']) test('page ' + lang + ': prose words never reach pool or draw; missed codes and reports appear', async () => {
  const {doc, calls} = await page(fixture(), lang);
  assert.equal(calls.length, 2, 'both pages fetched');
  const pool = doc.getElementById('poolList').innerHTML;
  for (const word of ['LEAVES', 'BEFORE']) assert.doesNotMatch(pool + doc.getElementById('pastList').innerHTML, new RegExp(word));
  for (const c of ['Q7RT2K', '7K2Q9Z', 'H3J5K7']) assert.equal((pool.match(new RegExp('data-copy="' + c + '"', 'g')) || []).length, 1, c);
  assert.match(doc.getElementById('pastList').innerHTML, /N0N0N1/, 'closed issue is retired');
  assert.match(pool, lang === 'ko' ? /등록자 주장 3자리/ : /poster says 3 left/);
  assert.match(pool, lang === 'ko' ? /실패 1회/ : /1 failure/);
  // Draw every candidate: none is a prose word.
  const seen = new Set();
  for (let i = 0; i < 8; i++) { doc.getElementById('drawBtn').click(); seen.add(doc.getElementById('drawCode').textContent); }
  assert.deepEqual([...seen].sort(), ['7K2Q9Z', 'H3J5K7', 'JFT6BL', 'Q7RT2K']);
  // Featured card: no fixed seat number; GitHub reports shown as the only evidence.
  const hero = doc.getElementById('verified').textContent;
  assert.doesNotMatch(hero, /28|of 30|30자리/);
  assert.match(hero, lang === 'ko' ? /남은 자리 미확인/ : /Seats left: unconfirmed/);
  assert.equal(doc.getElementById('verifiedReports').textContent, lang === 'ko' ? '성공 신고 1건 · 실패 신고 0건' : '1 worked · 0 failed reports');
  assert.equal(doc.getElementById('seatBar').style.width, '0%');
});

test('featured card without reports says unconfirmed and follows language switch', async () => {
  const {doc} = await page([[issue(1, 'A1B2C3', '')]], 'ko');
  assert.equal(doc.getElementById('verifiedReports').textContent, '사용 확인 없음');
  doc.querySelector('.lang button[data-lang="en"]').click();
  assert.equal(doc.getElementById('verifiedReports').textContent, 'No confirmed uses');
  assert.equal(doc.getElementById('seatBarWrap').getAttribute('aria-label'), 'Seats left unconfirmed');
  doc.getElementById('drawBtn').click();
  assert.equal(doc.getElementById('drawCode').textContent, 'JFT6BL');
  assert.doesNotMatch(doc.getElementById('drawBadges').textContent, /VERIFIED|Worked/);
  // This browser's own report updates the card and the badge together.
  doc.getElementById('fbWorked').click();
  assert.equal(doc.getElementById('verifiedReports').textContent, '1 worked · 0 failed reports');
  assert.match(doc.getElementById('drawBadges').textContent, /Worked report/);
});

test('numeric codes require a code position and cannot be placeholders', () => {
  assert.deepEqual(parse('123456'), ['123456']);
  assert.deepEqual(parse('x', '초대 코드: 001234'), ['001234']);
  assert.deepEqual(parse('x', 'Invite code\n987654'), ['987654']);
  assert.deepEqual(parse('x', 'INVITE CODE:\nQWERTZ'), ['QWERTZ']);
  assert.deepEqual(parse('Update 261222', 'There are 123456 seats left.'), []);
  for (const value of ['000000', 'XXXXXX', 'INVITE']) assert.deepEqual(parse(value), []);
});

for (const lang of ['ko', 'en']) test('submitted codes round-trip through the issue URL in ' + lang, async () => {
  const {dom, doc} = await page([[]], lang);
  const urls = [];
  dom.window.open = href => urls.push(new URL(href));
  for (const value of ['000000', 'XXXXXX', 'INVITE', '001234', 'QWERTZ', 'Q7RT2K']) {
    doc.getElementById('codeInput').value = value;
    doc.getElementById('submitForm').dispatchEvent(new dom.window.Event('submit', {cancelable:true}));
    if (['000000', 'XXXXXX', 'INVITE'].includes(value)) {
      assert.equal(urls.length, 0);
      continue;
    }
    assert.equal(urls.length, 1);
    const url = urls.pop();
    assert.equal(url.origin + url.pathname, 'https://github.com/robfold/muse-pool/issues/new');
    const title = url.searchParams.get('title'), body = url.searchParams.get('body');
    assert.equal(title, value);
    assert.ok(body.includes(lang === 'ko' ? '초대 코드: ' : 'Invite code: '));
    assert.deepEqual(parse(title, body), [value]);
    assert.deepEqual(parse('', body), [value]);
  }
});

test('the page and discovery text do not promise code availability', () => {
  const copy = html + fs.readFileSync(__dirname + '/llms.txt', 'utf8');
  assert.doesNotMatch(copy, /always works|should still work|featured code and the draw still work|지금 바로 되는 코드|돌려 쓰면 계속 나옵니다/i);
});
