#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const {planTriage} = require('./issue-hygiene.cjs');
const {createClient} = require('./github-issues.cjs');

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('GITHUB_EVENT_PATH is required');
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const issue = event.issue;
  if (!issue) {
    console.log('No issue in event; skipping.');
    return;
  }

  const client = createClient();
  const openIssues = await client.listOpenIssues();
  const comments = await client.listComments(issue.number);
  const plan = planTriage(issue, openIssues, comments);

  console.log(JSON.stringify({
    issue: issue.number,
    skip: plan.skip,
    reason: plan.reason,
    codes: plan.codes || [],
    original: plan.original || null,
    actions: plan.actions.map((action) => action.type),
  }));

  if (plan.skip || !plan.actions.length) return;
  await client.applyActions(issue.number, plan.actions);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
