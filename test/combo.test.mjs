import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { inspectState } from '../audit/invariants.mjs';
import { ArchiveLedger } from '../journal/sqlite.mjs';
import {
  at, comboDraft, comboGrant, comboRule, comboWaiver, clue, derived,
} from '../examples/combo-scenario.mjs';
import { comboSetup } from './combo-setup.mjs';

const cli = fileURLToPath(new URL('../bin/archive.mjs', import.meta.url));

test('combo rules validate source scope, distinct parts and manager role', (t) => {
  const f = comboSetup();
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('clue-third', 'editor', 3, clue('third', 'fr'));
  f.write('north-trans', 'editor', 4, derived('north-trans', 'transcript', 'zh', ['clue-north']));

  assert.throws(() => f.write('bad-missing', 'keeper', 10, comboRule({ clues: ['missing-clue', 'clue-south'] })),
    { code: 'unknown_node' });
  assert.throws(() => f.write('bad-derived', 'keeper', 11,
    comboRule({ clues: ['north-trans', 'clue-south'], parts: [['north-trans'], ['clue-south']] })),
    { code: 'combo_clue_source' });
  assert.throws(() => f.write('bad-scope', 'keeper', 12,
    comboRule({ parts: [['clue-north'], ['clue-third']] })), { code: 'combo_part_scope' });
  assert.throws(() => f.write('bad-dup', 'keeper', 13,
    comboRule({ parts: [['clue-north'], ['clue-north']] })), { code: 'duplicate_part' });
  assert.throws(() => f.write('reviewer-rule', 'reviewer', 14, comboRule()), { code: 'actor_scope' });

  const edited = f.write('rule-editor', 'editor', 15, comboRule({ name: '编辑登记的规则' }));
  assert.equal(edited.status, 'registered');
  const rule = f.write('rule-pair', 'keeper', 16, comboRule());
  assert.equal(rule.clues, 2);
  assert.equal(rule.parts, 2);

  assert.throws(() => f.write('w-bad-seal', 'reviewer', 17,
    comboWaiver('rule-pair', 'f'.repeat(64), 'lin')), { code: 'combo_seal' });
  assert.throws(() => f.write('w-bad-recipient', 'reviewer', 18,
    comboWaiver('rule-pair', rule.seal, 'editor')), { code: 'actor_scope' });
  assert.throws(() => f.write('w-bad-window', 'reviewer', 19,
    comboWaiver('rule-pair', rule.seal, 'lin', { starts: at(19), ends: at(12) })),
    { code: 'combo_waiver_window' });
  const waiver = f.write('waiver-lin', 'reviewer', 20,
    comboWaiver('rule-pair', rule.seal, 'lin', { starts: at(20), ends: at(40) }));
  assert.equal(waiver.status, 'granted');
  const state = f.db.state();
  assert.equal(inspectState(state, 'audit').status, 'consistent');
});

test('waiver must be granted by an independent person distinct from the rule registrar', (t) => {
  const f = comboSetup(':memory:', (raw) => {
    const keeper = raw.people.find((person) => person.id === 'keeper');
    keeper.roles.push('reviewer');
  });
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  const rule = f.write('rule-self', 'keeper', 3, comboRule());
  assert.throws(() => f.write('self-waiver', 'keeper', 4,
    comboWaiver('rule-self', rule.seal, 'lin')), { code: 'independent_combo_review' });
});

test('cross-release collections count only the recipient own actual deliveries across purposes', (t) => {
  const f = comboSetup();
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('north-trans', 'editor', 3, derived('north-trans', 'transcript', 'zh', ['clue-north']));
  f.write('grant-north-cmp', 'keeper', 4, comboGrant('clue-north'));
  f.write('grant-south-cmp', 'keeper', 5, comboGrant('clue-south'));
  f.write('grant-north-teach', 'keeper', 6,
    comboGrant('clue-north', { purpose: 'teaching', recipients: ['lin'], starts: at(6), ends: at(18) }));

  const teach = f.write('rel-teach', 'editor', 7, comboDraft({
    purpose: 'teaching', recipients: ['lin'], items: ['clue-north'], languages: ['zh'],
    starts: at(7), ends: at(17),
  }));
  f.write('review-teach', 'reviewer', 8,
    { kind: 'approve-release', release: teach.id, seal: teach.seal, decision: 'approve', note: 'ok' });
  f.write('publish-teach', 'editor', 9, { kind: 'publish-release', release: teach.id });
  f.write('collect-teach', 'lin', 10, { kind: 'collect', release: teach.id });

  const rule = f.write('rule-pair', 'keeper', 11, comboRule());
  const north = f.write('rel-north', 'editor', 12, comboDraft({
    recipients: ['lin', 'qin'], items: ['north-trans'], languages: ['zh'], starts: at(12), ends: at(24),
  }));
  f.write('review-north', 'reviewer', 13,
    { kind: 'approve-release', release: north.id, seal: north.seal, decision: 'approve', note: 'ok' });
  f.write('publish-north', 'editor', 14, { kind: 'publish-release', release: north.id });
  const linNorth = f.write('collect-north-lin', 'lin', 15, { kind: 'collect', release: north.id });
  assert.equal(linNorth.combo[0].outcome, 'clear');
  f.write('collect-north-qin', 'qin', 15, { kind: 'collect', release: north.id });

  const south = f.write('rel-south', 'editor', 16, comboDraft());
  f.write('review-south', 'reviewer', 17,
    { kind: 'approve-release', release: south.id, seal: south.seal, decision: 'approve', note: 'ok' });
  f.write('publish-south', 'editor', 18, { kind: 'publish-release', release: south.id });

  const previewLin = f.read('combo-check', { release: south.id, recipient: 'lin' }, 19);
  assert.equal(previewLin.blocked, true);
  assert.equal(previewLin.decisions[0].outcome, 'blocked');
  assert.equal(f.read('combo-check', { release: south.id, recipient: 'lin' }, 19, 'editor').blocked, true);
  assert.throws(() => f.read('combo-check', { release: south.id, recipient: 'lin' }, 19, 'lin'),
    { code: 'actor_scope' });
  assert.throws(() => f.read('combo-evidence', { rule: rule.id }, 19, 'lin'), { code: 'actor_scope' });
  assert.throws(() => f.read('combo-rules', { collection: 'crossmatch' }, 19, 'lin'), { code: 'actor_scope' });

  try {
    f.write('collect-south-lin', 'lin', 19, { kind: 'collect', release: south.id });
    assert.fail('lin must be blocked');
  } catch (error) {
    assert.equal(error.code, 'combo_restricted');
    assert.match(error.message, /管理员/);
    for (const secret of ['rule-pair', 'clue-north', 'clue-south', 'rel-north']) {
      assert.ok(!error.message.includes(secret));
    }
  }

  const yuanSouth = f.write('collect-south-yuan', 'yuan', 19, { kind: 'collect', release: south.id });
  assert.equal(yuanSouth.combo[0].outcome, 'clear');
  assert.throws(() => f.write('collect-south-qin', 'qin', 20, { kind: 'collect', release: south.id }),
    { code: 'combo_restricted' });

  const evidence = f.read('combo-evidence', { rule: rule.id }, 21);
  assert.equal(evidence.total, 3);
  const report = (id) => evidence.items.find((row) => row.id === id);
  assert.deepEqual(report('lin').parts.map((part) => part.covered), [true, false]);
  assert.deepEqual(report('lin').parts[0].clues[0].evidence.map((entry) => entry.release).sort(),
    ['rel-north', 'rel-teach']);
  assert.deepEqual(report('yuan').parts.map((part) => part.covered), [false, true]);
  assert.deepEqual(report('qin').parts.map((part) => part.covered), [true, false]);

  const state = f.db.state();
  assert.deepEqual(Object.keys(state.releases['rel-south'].deliveries).sort(), ['yuan']);
  assert.equal(inspectState(state, 'audit').status, 'consistent');
});

test('alignments and separate derived registrations normalize to the same clue parts', (t) => {
  const f = comboSetup();
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('pair-align', 'editor', 3, derived('pair-align', 'alignment', 'zh', ['clue-north', 'clue-south']));
  f.write('north-trans', 'editor', 4, derived('north-trans', 'transcript', 'zh', ['clue-north']));
  f.write('grant-north-cmp', 'keeper', 5, comboGrant('clue-north'));
  f.write('grant-south-cmp', 'keeper', 6, comboGrant('clue-south'));
  f.write('rule-pair', 'keeper', 7, comboRule());

  const aligned = f.write('rel-align', 'editor', 8, comboDraft({
    items: ['pair-align'], languages: ['zh', 'fr'], recipients: ['lin'], starts: at(8), ends: at(30),
  }));
  f.write('review-align', 'reviewer', 9,
    { kind: 'approve-release', release: aligned.id, seal: aligned.seal, decision: 'approve', note: 'ok' });
  f.write('publish-align', 'editor', 10, { kind: 'publish-release', release: aligned.id });
  assert.throws(() => f.write('collect-align', 'lin', 11, { kind: 'collect', release: aligned.id }),
    { code: 'combo_restricted' });

  // 同一线索的另外两次派生登记（不同发布）只重复认出 north，不构成新的无关部分。
  f.write('north-again', 'editor', 12, derived('north-again', 'transcript', 'zh', ['clue-north']));
  const again = f.write('rel-north-again', 'editor', 13, comboDraft({
    items: ['north-again'], languages: ['zh'], recipients: ['lin'], starts: at(13), ends: at(30),
  }));
  f.write('review-again', 'reviewer', 14,
    { kind: 'approve-release', release: again.id, seal: again.seal, decision: 'approve', note: 'ok' });
  f.write('publish-again', 'editor', 15, { kind: 'publish-release', release: again.id });
  const first = f.write('collect-again', 'lin', 16, { kind: 'collect', release: again.id });
  assert.equal(first.combo[0].outcome, 'clear');

  const trans = f.write('rel-north-trans', 'editor', 17, comboDraft({
    items: ['north-trans'], languages: ['zh'], recipients: ['lin'], starts: at(17), ends: at(30),
  }));
  f.write('review-trans', 'reviewer', 18,
    { kind: 'approve-release', release: trans.id, seal: trans.seal, decision: 'approve', note: 'ok' });
  f.write('publish-trans', 'editor', 19, { kind: 'publish-release', release: trans.id });
  const second = f.write('collect-trans', 'lin', 20, { kind: 'collect', release: trans.id });
  assert.equal(second.combo[0].outcome, 'clear');
  assert.deepEqual(second.combo[0].exposed, ['clue-north']);

  const evidence = f.read('combo-evidence', { rule: 'rule-pair', recipient: 'lin' }, 21);
  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.parts[0].clues[0].evidence.map((entry) => entry.release).sort(),
    ['rel-north-again', 'rel-north-trans']);
  assert.equal(f.read('combo-check', { release: aligned.id, recipient: 'lin' }, 21).blocked, true);
});

test('waiver is scoped to recipient and window and never replaces individual authorization', (t) => {
  const f = comboSetup();
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('grant-north-cmp', 'keeper', 4, comboGrant('clue-north'));
  f.write('grant-south-cmp', 'keeper', 5, comboGrant('clue-south'));
  const rule = f.write('rule-pair', 'keeper', 6, comboRule());

  const north = f.write('rel-north', 'editor', 7, comboDraft({
    recipients: ['lin'], items: ['clue-north'], languages: ['zh'], starts: at(7), ends: at(40),
  }));
  f.write('review-north', 'reviewer', 8,
    { kind: 'approve-release', release: north.id, seal: north.seal, decision: 'approve', note: 'ok' });
  f.write('publish-north', 'editor', 9, { kind: 'publish-release', release: north.id });
  f.write('collect-north', 'lin', 10, { kind: 'collect', release: north.id });

  const south = f.write('rel-south', 'editor', 11, comboDraft({
    recipients: ['lin'], items: ['clue-south'], languages: ['fr'], starts: at(11), ends: at(40),
  }));
  f.write('review-south', 'reviewer', 12,
    { kind: 'approve-release', release: south.id, seal: south.seal, decision: 'approve', note: 'ok' });
  f.write('publish-south', 'editor', 13, { kind: 'publish-release', release: south.id });

  // A waiver for another recipient does not cover lin.
  f.write('waiver-yuan', 'reviewer', 14,
    comboWaiver(rule.id, rule.seal, 'yuan', { starts: at(14), ends: at(40) }));
  assert.throws(() => f.write('collect-south-lin', 'lin', 15, { kind: 'collect', release: south.id }),
    { code: 'combo_restricted' });

  // Lin's own short exception: valid inside the window, expired afterwards.
  f.write('waiver-lin-short', 'reviewer', 16,
    comboWaiver(rule.id, rule.seal, 'lin', { starts: at(16), ends: at(20) }));
  assert.equal(f.read('combo-check', { release: south.id, recipient: 'lin' }, 18).decisions[0].outcome,
    'waived');
  const waived = f.write('collect-south-lin-ok', 'lin', 18, { kind: 'collect', release: south.id });
  assert.equal(waived.combo[0].outcome, 'waived');
  assert.equal(waived.combo[0].waiver, 'waiver-lin-short');

  // The exception cannot substitute for the separate grant: revoking the
  // south grant invalidates the release and ordinary access checks reject first.
  f.write('revoke-south', 'keeper', 21, { kind: 'withdraw-grant', grant: 'grant-south-cmp', reason: '撤回' });
  assert.throws(() => f.write('collect-again', 'lin', 22, { kind: 'collect', release: south.id }),
    { code: 'no_current_access' });
});

test('expired exception restores blocking while earlier disclosed clues still count', (t) => {
  const f = comboSetup();
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('grant-north-cmp', 'keeper', 4, comboGrant('clue-north'));
  f.write('grant-south-cmp', 'keeper', 5, comboGrant('clue-south'));
  const rule = f.write('rule-pair', 'keeper', 6, comboRule());
  const north = f.write('rel-north', 'editor', 7, comboDraft({
    recipients: ['qin'], items: ['clue-north'], languages: ['zh'], starts: at(7), ends: at(48),
  }));
  f.write('review-north', 'reviewer', 8,
    { kind: 'approve-release', release: north.id, seal: north.seal, decision: 'approve', note: 'ok' });
  f.write('publish-north', 'editor', 9, { kind: 'publish-release', release: north.id });
  f.write('collect-north-qin', 'qin', 10, { kind: 'collect', release: north.id });
  const south = f.write('rel-south', 'editor', 11, comboDraft({
    recipients: ['qin'], items: ['clue-south'], languages: ['fr'], starts: at(11), ends: at(48),
  }));
  f.write('review-south', 'reviewer', 12,
    { kind: 'approve-release', release: south.id, seal: south.seal, decision: 'approve', note: 'ok' });
  f.write('publish-south', 'editor', 13, { kind: 'publish-release', release: south.id });

  f.write('waiver-qin-short', 'reviewer', 22,
    comboWaiver(rule.id, rule.seal, 'qin', { starts: at(22), ends: at(24) }));
  assert.equal(f.read('combo-check', { release: south.id, recipient: 'qin' }, 23).blocked, false);
  assert.equal(f.read('combo-check', { release: south.id, recipient: 'qin' }, 25).blocked, true);
  assert.throws(() => f.write('collect-qin-expired', 'qin', 25, { kind: 'collect', release: south.id }),
    { code: 'combo_restricted' });

  f.write('waiver-qin-long', 'reviewer', 26,
    comboWaiver(rule.id, rule.seal, 'qin', { starts: at(26), ends: at(45) }));
  const ok = f.write('collect-qin-ok', 'qin', 27, { kind: 'collect', release: south.id });
  assert.equal(ok.combo[0].waiver, 'waiver-qin-long');
  const report = f.read('combo-evidence', { rule: rule.id, recipient: 'qin' }, 28);
  assert.equal(report.decision, 'waived');
  assert.equal(report.waiver, 'waiver-qin-long');
});

test('withdrawn old release keeps its disclosed clues in the next combination judgment', (t) => {
  const f = comboSetup();
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('grant-north-teach', 'keeper', 4,
    comboGrant('clue-north', { purpose: 'teaching', recipients: ['lin'], starts: at(4), ends: at(30) }));
  f.write('grant-south-cmp', 'keeper', 5, comboGrant('clue-south'));
  const teach = f.write('rel-teach', 'editor', 6, comboDraft({
    purpose: 'teaching', recipients: ['lin'], items: ['clue-north'], languages: ['zh'],
    starts: at(6), ends: at(20),
  }));
  f.write('review-teach', 'reviewer', 7,
    { kind: 'approve-release', release: teach.id, seal: teach.seal, decision: 'approve', note: 'ok' });
  f.write('publish-teach', 'editor', 8, { kind: 'publish-release', release: teach.id });
  f.write('collect-teach', 'lin', 9, { kind: 'collect', release: teach.id });
  const rule = f.write('rule-pair', 'keeper', 10, comboRule());

  const withdrawn = f.write('withdraw-teach', 'keeper', 11,
    { kind: 'withdraw-release', release: teach.id, reason: '旧发布撤回' });
  assert.deepEqual(withdrawn.notified, ['lin']);
  assert.throws(() => f.read('packet', { release: teach.id }, 12, 'lin'), { code: 'no_current_access' });

  const evidence = f.read('combo-evidence', { rule: rule.id, recipient: 'lin' }, 12);
  assert.equal(evidence.parts[0].clues[0].seen, true);
  assert.ok(evidence.parts[0].clues[0].evidence.some((entry) =>
    entry.release === teach.id && entry.withdrawn === true));
  assert.equal(evidence.decision, 'incomplete');
  assert.equal(f.read('notice-inbox', { collection: 'crossmatch' }, 12, 'lin').total, 1);
});

test('invariant auditor flags tampered combo waiver windows and broken bases', (t) => {
  const f = comboSetup();
  t.after(() => f.db.close());
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('grant-north-cmp', 'keeper', 4, comboGrant('clue-north'));
  f.write('grant-south-cmp', 'keeper', 5, comboGrant('clue-south'));
  const rule = f.write('rule-pair', 'keeper', 6, comboRule());
  const north = f.write('rel-north', 'editor', 7, comboDraft({
    recipients: ['lin'], items: ['clue-north'], languages: ['zh'], starts: at(7), ends: at(40),
  }));
  f.write('review-north', 'reviewer', 8,
    { kind: 'approve-release', release: north.id, seal: north.seal, decision: 'approve', note: 'ok' });
  f.write('publish-north', 'editor', 9, { kind: 'publish-release', release: north.id });
  f.write('collect-north', 'lin', 10, { kind: 'collect', release: north.id });
  const south = f.write('rel-south', 'editor', 11, comboDraft({
    recipients: ['lin'], items: ['clue-south'], languages: ['fr'], starts: at(11), ends: at(40),
  }));
  f.write('review-south', 'reviewer', 12,
    { kind: 'approve-release', release: south.id, seal: south.seal, decision: 'approve', note: 'ok' });
  f.write('publish-south', 'editor', 13, { kind: 'publish-release', release: south.id });
  f.write('waiver-lin', 'reviewer', 14,
    comboWaiver(rule.id, rule.seal, 'lin', { starts: at(14), ends: at(40) }));
  f.write('collect-south', 'lin', 15, { kind: 'collect', release: south.id });

  const state = f.db.state();
  assert.equal(inspectState(state, 'audit').status, 'consistent');
  state.comboWaivers['waiver-lin'].end = state.comboWaivers['waiver-lin'].start;
  const tampered = inspectState(state, 'audit');
  const fields = tampered.issues.map((issue) => issue.field);
  assert.ok(fields.includes('combo_waiver_window'));
  assert.ok(fields.includes('combo_basis_waiver'));
  assert.equal(tampered.status, 'inconsistent');
});

function launchCollect(path, request, material, minute = 19) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, path, 'submit', 'lin', at(minute), request, '-'],
      { encoding: 'utf8' });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ ok: true, result: JSON.parse(stdout) });
      else {
        const line = stderr.split('\n').find((row) => row.startsWith('{'));
        resolve({ ok: false, error: JSON.parse(line) });
      }
    });
    child.stdin.end(JSON.stringify(material));
  });
}

test('concurrent CLI collectors of two waiting complementary releases cannot complete the combo twice', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'combo-concurrent-'));
  const file = join(path, 'shared.sqlite');
  const f = comboSetup(file);
  f.write('clue-north', 'editor', 1, clue('north', 'zh'));
  f.write('clue-south', 'editor', 2, clue('south', 'fr'));
  f.write('grant-north-cmp', 'keeper', 4, comboGrant('clue-north'));
  f.write('grant-south-cmp', 'keeper', 5, comboGrant('clue-south'));
  f.write('rule-pair', 'keeper', 6, comboRule());
  const north = f.write('rel-north', 'editor', 7, comboDraft({
    recipients: ['lin'], items: ['clue-north'], languages: ['zh'], starts: at(7), ends: at(40),
  }));
  f.write('review-north', 'reviewer', 8,
    { kind: 'approve-release', release: north.id, seal: north.seal, decision: 'approve', note: 'ok' });
  f.write('publish-north', 'editor', 9, { kind: 'publish-release', release: north.id });
  const south = f.write('rel-south', 'editor', 10, comboDraft({
    recipients: ['lin'], items: ['clue-south'], languages: ['fr'], starts: at(10), ends: at(40),
  }));
  f.write('review-south', 'reviewer', 11,
    { kind: 'approve-release', release: south.id, seal: south.seal, decision: 'approve', note: 'ok' });
  f.write('publish-south', 'editor', 12, { kind: 'publish-release', release: south.id });
  f.db.close();

  try {
    const [northTry, southTry] = await Promise.all([
      launchCollect(file, 'race-north', { kind: 'collect', release: 'rel-north' }),
      launchCollect(file, 'race-south', { kind: 'collect', release: 'rel-south' }),
    ]);
    const outcomes = [northTry, southTry];
    const succeeded = outcomes.filter((attempt) => attempt.ok);
    const blocked = outcomes.filter((attempt) => !attempt.ok);
    assert.equal(succeeded.length, 1);
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0].error.code, 'combo_restricted');
    assert.match(blocked[0].error.message, /管理员/);

    const db = new ArchiveLedger(file);
    try {
      const audit = db.audit('audit');
      assert.equal(audit.status, 'verified');
      const state = db.state();
      const northDeliveries = Object.keys(state.releases['rel-north'].deliveries);
      const southDeliveries = Object.keys(state.releases['rel-south'].deliveries);
      assert.deepEqual([northDeliveries.length, southDeliveries.length].sort(), [0, 1]);
      assert.equal(inspectState(state, 'audit').status, 'consistent');
    } finally {
      db.close();
    }
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
