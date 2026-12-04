import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  at, comboDraft, comboGrant, comboRegistry, comboRule, comboWaiver, clue, derived,
} from './combo-scenario.mjs';
import { temp } from './scenario.mjs';

// 新的合成资料：南北两条互补线索分开发布，跨用途、跨接收方、跨特批窗口
// 复现“规则登记 -> 跨发布领取被挡 -> 独立特批 -> 过期再挡 ->  renewed ->
// 旧发布撤回后已见线索仍参与判断”的完整办理结果。
const cli = fileURLToPath(new URL('../bin/archive.mjs', import.meta.url));

temp((folder) => {
  const ledger = join(folder, 'combo-case.sqlite');
  function cliCall(command, actor, args, value, status = 0) {
    const result = spawnSync(process.execPath, [cli, ledger, command, actor, ...args],
      { encoding: 'utf8', input: value === undefined ? undefined : JSON.stringify(value) });
    assert.equal(result.status, status, result.stderr);
    return JSON.parse(status ? result.stderr.split('\n').find((line) => line.startsWith('{')) : result.stdout);
  }
  const submit = (request, actor, minute, material, status = 0) => {
    const response = cliCall('submit', actor, [at(minute), request, '-'], material, status);
    return status ? response : response.answer;
  };
  const query = (actor, minute, view, args, status = 0) =>
    cliCall('query', actor, [at(minute), '-'], { view, args }, status);

  cliCall('init', 'audit', [at(0), 'initialize', '-'], comboRegistry());

  // 线索与派生件：north 是中文原始线索，south 是法文互补线索，
  // north-trans 是 north 的同语种转写（同一原始来源关系）。
  submit('clue-north', 'editor', 1, clue('north', 'zh'));
  submit('clue-south', 'editor', 2, clue('south', 'fr'));
  submit('north-trans', 'editor', 3, derived('north-trans', 'transcript', 'zh', ['clue-north']));

  // 单独授权：比较用途覆盖三位接收方且允许派生；另有一份仅 lin 的旧教学授权。
  submit('grant-north-cmp', 'keeper', 4, comboGrant('clue-north'));
  submit('grant-south-cmp', 'keeper', 5, comboGrant('clue-south'));
  submit('grant-north-teach', 'keeper', 6,
    comboGrant('clue-north', { purpose: 'teaching', recipients: ['lin'], starts: at(6), ends: at(18) }));

  // 旧用途发布：lin 在规则登记之前就以 teaching 用途实际领过 north 线索。
  const teach = submit('rel-teach', 'editor', 7, comboDraft({
    purpose: 'teaching', recipients: ['lin'], items: ['clue-north'], languages: ['zh'],
    starts: at(7), ends: at(17), note: '旧用途教学发布',
  }));
  submit('review-teach', 'reviewer', 8, {
    kind: 'approve-release', release: teach.id, seal: teach.seal, decision: 'approve', note: '独立复核',
  });
  submit('publish-teach', 'editor', 9, { kind: 'publish-release', release: teach.id });
  const oldCollect = submit('collect-teach-lin', 'lin', 10, { kind: 'collect', release: teach.id });
  assert.equal(oldCollect.status, 'collected');

  // 资料管理人登记受限组合规则（在旧领取之后）。
  const rule = submit('rule-pair', 'keeper', 11, comboRule());
  assert.equal(rule.status, 'registered');
  assert.equal(rule.clues, 2);

  // 第一条互补部分：以 north 的转写件发布（身份归一到 clue-north）。
  const north = submit('rel-north', 'editor', 12, comboDraft({
    recipients: ['lin', 'qin'], items: ['north-trans'], languages: ['zh'],
    starts: at(12), ends: at(24), note: '转写片段分开发布',
  }));
  submit('review-north', 'reviewer', 13, {
    kind: 'approve-release', release: north.id, seal: north.seal, decision: 'approve', note: '独立复核',
  });
  submit('publish-north', 'editor', 14, { kind: 'publish-release', release: north.id });
  const linNorth = submit('collect-north-lin', 'lin', 15, { kind: 'collect', release: north.id });
  assert.equal(linNorth.combo[0].outcome, 'clear');
  const qinNorth = submit('collect-north-qin', 'qin', 15, { kind: 'collect', release: north.id });
  assert.equal(qinNorth.combo[0].outcome, 'clear');

  // 第二条互补部分：south 原始线索单独成单，各自完全合规。
  const south = submit('rel-south', 'editor', 16, comboDraft());
  submit('review-south', 'reviewer', 17, {
    kind: 'approve-release', release: south.id, seal: south.seal, decision: 'approve', note: '独立复核',
  });
  submit('publish-south', 'editor', 18, { kind: 'publish-release', release: south.id });

  // 审计/管理侧预判：lin 再领 south 即凑齐组合，且当前无特批。
  const preview = query('audit', 19, 'combo-check', { release: south.id, recipient: 'lin' });
  assert.equal(preview.blocked, true);
  assert.equal(preview.decisions[0].outcome, 'blocked');

  // lin 的跨发布领取被挡；拒绝提示只要求联系管理员，不泄露任何受限材料。
  const blockedLin = submit('collect-south-lin', 'lin', 19, { kind: 'collect', release: south.id }, 1);
  assert.equal(blockedLin.code, 'combo_restricted');
  assert.match(blockedLin.message, /管理员/);
  for (const secret of ['rule-pair', 'clue-north', 'clue-south', 'rel-north', 'north-trans']) {
    assert.ok(!JSON.stringify(blockedLin).includes(secret), '拒绝提示泄露了 ' + secret);
  }

  // 其他接收方没有 north 的实际领取，yuan 领 south 不构成组合，放行；
  // 他人的领取绝不能算到 lin 名下。
  const yuanSouth = submit('collect-south-yuan', 'yuan', 19, { kind: 'collect', release: south.id });
  assert.equal(yuanSouth.combo[0].outcome, 'clear');

  // qin 同样只见过 north，首次领 south 被挡。
  const blockedQin = submit('collect-south-qin', 'qin', 20, { kind: 'collect', release: south.id }, 1);
  assert.equal(blockedQin.code, 'combo_restricted');

  // 审计证据：按接收方列出每个部分的实际领取来源与时间。
  const evidence = query('audit', 21, 'combo-evidence', { rule: rule.id });
  assert.equal(evidence.total, 3);
  const report = (id) => evidence.items.find((row) => row.id === id);
  const linReport = report('lin');
  assert.equal(linReport.complete, false);
  assert.deepEqual(linReport.parts.map((part) => part.covered), [true, false]);
  const northEvidence = linReport.parts[0].clues[0].evidence.map((entry) => entry.release).sort();
  assert.deepEqual(northEvidence, ['rel-north', 'rel-teach']);
  assert.equal(report('yuan').parts[1].clues[0].seen, true);
  assert.equal(report('yuan').parts[0].clues[0].seen, false);
  assert.deepEqual(report('qin').parts.map((part) => part.covered), [true, false]);

  // 独立审核员（与规则登记人 keeper 不同）分别给 lin 和 qin 特批，
  // 特批绑定规则摘要、接收人与明确截止时间。
  const waiverLin = submit('waiver-lin', 'reviewer', 22,
    comboWaiver(rule.id, rule.seal, 'lin', { starts: at(22), ends: at(40) }));
  assert.equal(waiverLin.status, 'granted');
  const waiverQinShort = submit('waiver-qin-short', 'reviewer', 22,
    comboWaiver(rule.id, rule.seal, 'qin', { starts: at(22), ends: at(24) }));
  assert.equal(waiverQinShort.status, 'granted');

  // lin 在特批窗口内领取互补部分：放行并记录 waived 依据。
  const linSouth = submit('collect-south-lin-ok', 'lin', 23, { kind: 'collect', release: south.id });
  assert.equal(linSouth.combo[0].outcome, 'waived');
  assert.equal(linSouth.combo[0].waiver, waiverLin.id);

  // qin 的短特批在 t25 已过期：领取仍被挡，而 t15 见过的 north 仍参与判断。
  const expiredQin = submit('collect-south-qin-expired', 'qin', 25,
    { kind: 'collect', release: south.id }, 1);
  assert.equal(expiredQin.code, 'combo_restricted');

  // 重新取得明确特批后，qin 的领取按新特批放行。
  const waiverQinLong = submit('waiver-qin-long', 'reviewer', 26,
    comboWaiver(rule.id, rule.seal, 'qin', { starts: at(26), ends: at(45) }));
  const qinSouth = submit('collect-south-qin-ok', 'qin', 27, { kind: 'collect', release: south.id });
  assert.equal(qinSouth.combo[0].outcome, 'waived');
  assert.equal(qinSouth.combo[0].waiver, waiverQinLong.id);

  const linNow = query('audit', 28, 'combo-evidence', { rule: rule.id, recipient: 'lin' });
  assert.equal(linNow.complete, true);
  assert.equal(linNow.decision, 'waived');
  assert.equal(linNow.waiver, waiverLin.id);
  const qinNow = query('audit', 28, 'combo-evidence', { rule: rule.id, recipient: 'qin' });
  assert.equal(qinNow.decision, 'waived');
  assert.equal(qinNow.waiver, waiverQinLong.id);

  // 审计员按日志位置回放当时状态，仍能核对 lin 在 t28 的组合准许依据。
  const checkpoint = cliCall('audit', 'audit', []);
  const prior = cliCall('as-known', 'audit', [at(28), String(checkpoint.position), '-'], {
    view: 'combo-evidence', args: { rule: rule.id, recipient: 'lin' },
  });
  assert.equal(prior.position, checkpoint.position);
  assert.equal(prior.data.decision, 'waived');
  assert.equal(prior.data.waiver, waiverLin.id);

  // 旧发布 rel-teach 被撤回：停止继续交付并通知实际领取者 lin；
  // 但 lin 此前实际披露的 north 线索仍保留在组合证据中。
  const withdrawn = submit('withdraw-teach', 'keeper', 29, {
    kind: 'withdraw-release', release: teach.id, reason: '旧教学发布随组合台账调整撤回',
  });
  assert.equal(withdrawn.status, 'withdrawn');
  assert.deepEqual(withdrawn.notified, ['lin']);
  const inbox = query('lin', 30, 'notice-inbox', { collection: 'crossmatch' });
  assert.equal(inbox.total, 1);
  assert.equal(inbox.items[0].id, teach.id);
  const oldPacket = query('lin', 30, 'packet', { release: teach.id }, 1);
  assert.equal(oldPacket.code, 'no_current_access');
  const linAfterWithdraw = query('audit', 31, 'combo-evidence', { rule: rule.id, recipient: 'lin' });
  const northAfter = linAfterWithdraw.parts[0].clues[0];
  assert.equal(northAfter.seen, true);
  assert.ok(northAfter.evidence.some((entry) => entry.release === teach.id && entry.withdrawn === true));

  // 审计台账与日志重放一致。
  const state = cliCall('verify-state', 'audit', []);
  assert.equal(state.status, 'consistent');
  assert.equal(state.comboRules, 1);
  assert.equal(state.comboWaivers, 3);
  const audit = cliCall('audit', 'audit', []);
  assert.equal(audit.status, 'verified');

  console.log(JSON.stringify({
    rule: rule.id,
    blockedLin: blockedLin.code,
    yuanOutcome: yuanSouth.combo[0].outcome,
    qinExpiredBlock: expiredQin.code,
    linWaived: linSouth.combo[0].waiver,
    qinRenewed: qinSouth.combo[0].waiver,
    oldReleaseWithdrawn: withdrawn.notified,
    linNorthEvidence: northAfter.evidence.map((entry) => entry.release),
    historicalDecision: prior.data.decision,
    audit: audit.status,
    position: audit.position,
  }));
});
