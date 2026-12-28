#!/usr/bin/env node
'use strict';

const {planStale, parseBool, parseStaleHours, expiredComment, MARKERS, commentHasMarker, labelNames} = require('./issue-hygiene.cjs');
const {createClient} = require('./github-issues.cjs');

async function main() {
  const staleHours = parseStaleHours(process.env.STALE_HOURS, 72);
  const dryRun = parseBool(process.env.DRY_RUN, true);
  const client = createClient();
  const openIssues = await client.listOpenIssues();
  const planned = planStale(openIssues, {now: Date.now(), staleHours});

  console.log(JSON.stringify({
    open_issues: openIssues.length,
    stale_hours: staleHours,
    dry_run: dryRun,
    candidates: planned.length,
    numbers: planned.map((item) => item.number),
  }));

  for (const item of planned) {
    const comments = dryRun ? [] : await client.listComments(item.number);
    const issue = openIssues.find((entry) => entry.number === item.number);
    const actions = [];
    if (dryRun || !commentHasMarker(comments, MARKERS.expired)) {
      actions.push({type: 'comment', body: expiredComment(staleHours)});
    }
    if (dryRun || !labelNames(issue).includes('expired')) {
      actions.push({type: 'label', labels: ['expired']});
    }
    actions.push({type: 'close', state_reason: 'not_planned'});
    await client.applyActions(item.number, actions, {dryRun});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
