// Issue-pool hygiene: parse codes with the same reader as the site, then
// decide triage / stale-close actions. GitHub I/O lives in the runners.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OWNER = 'robfold';
const GUIDE_ISSUES = new Set([391]);
const POOL_URL = 'https://muse.robfold.dev/';
const SITE_URL = 'https://robfold.dev';
const REPO_SLUG = 'robfold/muse-pool';

const SKIP_LABELS = new Set([
  'bug',
  'question',
  'documentation',
  'enhancement',
  'help wanted',
  'good first issue',
  'accessibility',
  'wontfix',
  'report',
]);

const MARKERS = {
  confirmed: '<!-- muse-pool:confirmed -->',
  duplicate: '<!-- muse-pool:duplicate -->',
  invalid: '<!-- muse-pool:invalid -->',
  expired: '<!-- muse-pool:expired -->',
};

const REPORT_TITLE_RE = /^\s*\[(USED|WORKED|FAIL|OK)\]\s*[A-Z0-9]{6}(?![A-Z0-9])/i;
const SHARE_TEMPLATE_RE = /##\s*Code\s*\/\s*코드|Title = the 6-character code|제목은 6자리 코드만|Share a code: open an issue/i;
const REPORT_TEMPLATE_RE = /Title must be `\[WORKED\] CODE`|제목은 `\[WORKED\] CODE`|##\s*Report\s*\/\s*신고/i;
const CODE_TITLE_RE = /^[A-Za-z0-9]{6}$/;
const CODE_PREFIX_RE = /^[A-Za-z0-9]{6}(?![A-Za-z0-9])/;

function loadParser(root = ROOT) {
  const html = fs.readFileSync(path.join(root, 'legacy/index.html.txt'), 'utf8');
  const start = html.indexOf('  var CODE_LABEL_RE');
  const end = html.indexOf('  function timeAgo(');
  if (start < 0 || end < 0 || end <= start) {
    throw new Error('Could not load codesFromIssue from legacy/index.html.txt');
  }
  const src = html.slice(start, end);
  return new Function(src + ';return {codesFromIssue, seatsFromIssue, isCodeValue};')();
}

const parser = loadParser();

function codesFromIssue(issue) {
  return parser.codesFromIssue({
    title: issue && issue.title ? String(issue.title) : '',
    body: issue && issue.body ? String(issue.body) : '',
  });
}

function labelNames(issue) {
  return (issue && issue.labels ? issue.labels : []).map((label) =>
    typeof label === 'string' ? label : label && label.name
  ).filter(Boolean);
}

function issueAuthor(issue) {
  return issue && issue.user && issue.user.login ? issue.user.login : '';
}

function isPullRequest(issue) {
  return Boolean(issue && issue.pull_request);
}

function isReportIssue(issue) {
  const labels = labelNames(issue);
  if (labels.includes('report')) return true;
  const title = issue && issue.title ? String(issue.title) : '';
  const body = issue && issue.body ? String(issue.body) : '';
  return REPORT_TITLE_RE.test(title) || REPORT_TEMPLATE_RE.test(body);
}

function isGuideIssue(issue) {
  if (!issue) return false;
  if (GUIDE_ISSUES.has(issue.number)) return true;
  const title = issue.title ? String(issue.title) : '';
  return /📌/.test(title) || /how this pool works/i.test(title);
}

function isOwnerIssue(issue) {
  return issueAuthor(issue).toLowerCase() === OWNER;
}

function hasSkipLabel(issue) {
  return labelNames(issue).some((name) => SKIP_LABELS.has(name));
}

function isProtectedIssue(issue) {
  if (!issue || isPullRequest(issue)) return true;
  if (issue.state && issue.state !== 'open') return true;
  if (isOwnerIssue(issue) || isGuideIssue(issue) || hasSkipLabel(issue) || isReportIssue(issue)) {
    return true;
  }
  return false;
}

function looksLikeShareTemplate(issue) {
  const labels = labelNames(issue);
  if (labels.includes('code')) return true;
  const title = issue && issue.title ? String(issue.title).trim() : '';
  const body = issue && issue.body ? String(issue.body) : '';
  if (SHARE_TEMPLATE_RE.test(body)) return true;
  if (CODE_TITLE_RE.test(title)) return true;
  if (CODE_TITLE_RE.test(body.trim())) return true;
  return false;
}

function looksLikeCodeAttempt(issue) {
  if (looksLikeShareTemplate(issue)) return true;
  const title = issue && issue.title ? String(issue.title).trim() : '';
  const match = title.match(CODE_PREFIX_RE);
  if (!match) return false;
  const token = match[0];
  // Mixed letter+digit prefixes look like attempted codes ("H9JDCM还有三次").
  // Title-case words such as "Thanks for the pool" stay ordinary discussion.
  return /[0-9]/.test(token) && /[A-Za-z]/.test(token);
}

function commentHasMarker(comments, marker) {
  return (comments || []).some((comment) => String(comment.body || '').includes(marker));
}

function originalOpenIssue(code, currentNumber, openIssues) {
  const matches = (openIssues || []).filter((issue) => {
    if (!issue || isPullRequest(issue) || issue.state === 'closed') return false;
    if (issue.number === currentNumber) return false;
    return codesFromIssue(issue).includes(code);
  });
  if (!matches.length) return null;
  matches.sort((a, b) => a.number - b.number);
  const oldestOther = matches[0];
  if (oldestOther.number < currentNumber) return oldestOther;
  return null;
}

function duplicateOriginal(codes, currentNumber, openIssues) {
  if (!codes.length) return null;
  const originals = codes.map((code) => originalOpenIssue(code, currentNumber, openIssues));
  if (originals.some((issue) => !issue)) return null;
  originals.sort((a, b) => a.number - b.number);
  return originals[0];
}

function confirmationComment(codes) {
  const list = codes.join(', ');
  return [
    MARKERS.confirmed,
    '`' + list + '` is in the pool at ' + POOL_URL + '. Close this issue once all 3 uses are redeemed so the code leaves the rotation.',
    '',
    'If this helped, a ⭐ on ' + REPO_SLUG + ' or a look at ' + SITE_URL + ' is appreciated.',
    '',
    '`' + list + '` 코드가 풀에 올라갔습니다. 3회 사용이 끝나면 이 이슈를 닫아 주세요.',
  ].join('\n');
}

function duplicateComment(original) {
  const ref = '#' + original.number;
  return [
    MARKERS.duplicate,
    'This code is already open in ' + ref + '. Closing this duplicate so the pool keeps one issue per code.',
    '',
    '같은 코드가 이미 ' + ref + '에 열려 있어 이 이슈는 중복으로 닫습니다.',
  ].join('\n');
}

function invalidComment() {
  return [
    MARKERS.invalid,
    'Could not read a 6-character Muse invite code from this issue. Put only the code in the title (for example `ABC123`) and keep one code per issue. Need a code? Draw one at ' + POOL_URL + '.',
    '',
    '제목에 6자리 코드만 적어 주세요. 예: `ABC123`',
  ].join('\n');
}

function expiredComment(staleHours) {
  return [
    MARKERS.expired,
    'Closing this code after ' + staleHours + ' hours so the pool stays current. If uses remain, open a new issue with the same 6-character code.',
    '',
    staleHours + '시간이 지나 풀에서 내리기 위해 이슈를 닫습니다. 남은 사용이 있으면 같은 코드로 새 이슈를 열어 주세요.',
  ].join('\n');
}

function planTriage(issue, openIssues, comments) {
  const actions = [];
  if (!issue || isPullRequest(issue)) {
    return {skip: true, reason: 'pull_request', actions};
  }
  if (issue.state && issue.state !== 'open') {
    return {skip: true, reason: 'closed', actions};
  }
  if (isOwnerIssue(issue)) return {skip: true, reason: 'owner', actions};
  if (isGuideIssue(issue)) return {skip: true, reason: 'guide', actions};
  if (hasSkipLabel(issue) || isReportIssue(issue)) {
    return {skip: true, reason: 'non_code', actions};
  }

  const codes = codesFromIssue(issue);
  if (!codes.length) {
    if (!looksLikeCodeAttempt(issue)) {
      return {skip: true, reason: 'not_code_submission', actions};
    }
    if (!commentHasMarker(comments, MARKERS.invalid) && !commentHasMarker(comments, MARKERS.confirmed)) {
      actions.push({type: 'comment', body: invalidComment()});
    }
    if (!labelNames(issue).includes('invalid')) {
      actions.push({type: 'label', labels: ['invalid']});
    }
    return {skip: false, reason: 'invalid', codes, actions};
  }

  const original = duplicateOriginal(codes, issue.number, openIssues);
  if (original) {
    if (!commentHasMarker(comments, MARKERS.duplicate)) {
      actions.push({type: 'comment', body: duplicateComment(original)});
    }
    if (!labelNames(issue).includes('duplicate')) {
      actions.push({type: 'label', labels: ['duplicate']});
    }
    actions.push({type: 'close', state_reason: 'not_planned'});
    return {skip: false, reason: 'duplicate', codes, original: original.number, actions};
  }

  if (!commentHasMarker(comments, MARKERS.confirmed)) {
    actions.push({type: 'comment', body: confirmationComment(codes)});
  }
  if (!labelNames(issue).includes('code')) {
    actions.push({type: 'label', labels: ['code']});
  }
  return {skip: false, reason: 'confirmed', codes, actions};
}

function isStaleCodeIssue(issue, now, staleHours) {
  if (isProtectedIssue(issue)) return false;
  const codes = codesFromIssue(issue);
  const labeledCode = labelNames(issue).includes('code');
  if (!codes.length && !labeledCode) return false;
  const created = Date.parse(issue.created_at);
  if (!created) return false;
  return now - created >= staleHours * 60 * 60 * 1000;
}

function planStale(openIssues, {now = Date.now(), staleHours = 72} = {}) {
  return (openIssues || [])
    .filter((issue) => isStaleCodeIssue(issue, now, staleHours))
    .sort((a, b) => a.number - b.number)
    .map((issue) => ({
      number: issue.number,
      codes: codesFromIssue(issue),
      created_at: issue.created_at,
      actions: [
        {type: 'comment', body: expiredComment(staleHours)},
        {type: 'label', labels: ['expired']},
        {type: 'close', state_reason: 'not_planned'},
      ],
    }));
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function parseStaleHours(value, fallback = 72) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}

module.exports = {
  OWNER,
  GUIDE_ISSUES,
  MARKERS,
  POOL_URL,
  SITE_URL,
  loadParser,
  codesFromIssue,
  labelNames,
  isPullRequest,
  isReportIssue,
  isGuideIssue,
  isOwnerIssue,
  isProtectedIssue,
  looksLikeShareTemplate,
  looksLikeCodeAttempt,
  commentHasMarker,
  originalOpenIssue,
  duplicateOriginal,
  confirmationComment,
  duplicateComment,
  invalidComment,
  expiredComment,
  planTriage,
  isStaleCodeIssue,
  planStale,
  parseBool,
  parseStaleHours,
};
