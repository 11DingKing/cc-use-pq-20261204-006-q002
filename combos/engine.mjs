import { id, own, order, requireFact } from '../rights/values.mjs';
import { nodeOf } from '../lineage/nodes.mjs';

export function comboRuleOf(state, key) {
  const rule = own(state.comboRules ?? {}, id(key, '组合规则'));
  requireFact(rule, 'unknown_combo_rule', '没有此受限组合规则');
  return rule;
}

export function comboWaiverOf(state, key) {
  const waiver = own(state.comboWaivers ?? {}, id(key, '组合特批'));
  requireFact(waiver, 'unknown_combo_waiver', '没有此组合特批');
  return waiver;
}

// A clue is identified by the confirmed original source it traces to.
// Transcripts, translations/summaries and alignments all normalize to their
// original-source ids, so a derived copy of a clue is never a new part.
export function exposedClues(state, nodeIds, rule) {
  const scope = new Set(rule.clues);
  const exposed = new Set();
  for (const key of nodeIds) {
    const node = nodeOf(state, key);
    for (const source of node.sources) {
      if (scope.has(source)) exposed.add(source);
    }
  }
  return [...exposed].sort(order);
}

// Actual disclosures for one recipient only: a clue counts as seen exactly
// when a release carrying it has a delivery record for that recipient.
// Purpose and release lineage are deliberately not filtered, so facts from
// older purposes and older releases still participate in every later rule.
export function seenClues(state, recipient, rule) {
  const seen = new Set();
  const evidenceByClue = new Map();
  for (const release of Object.values(state.releases)) {
    const delivery = own(release.deliveries, recipient);
    if (!delivery) continue;
    const clues = exposedClues(state, release.items, rule);
    if (!clues.length) continue;
    for (const clue of clues) {
      seen.add(clue);
      const list = evidenceByClue.get(clue) ?? [];
      list.push({
        release: release.id, request: delivery.request, collected: delivery.collected,
        invalidated: Boolean(release.invalidated), clues,
      });
      evidenceByClue.set(clue, list);
    }
  }
  for (const list of evidenceByClue.values()) {
    list.sort((a, b) => a.collected - b.collected || (a.release < b.release ? -1 : 1));
  }
  return { seen, evidenceByClue };
}

export function waiverCovers(waiver, rule, recipient, now) {
  return waiver.rule === rule.id && waiver.recipient === recipient && !waiver.revoked &&
    waiver.start <= now && now < waiver.end;
}

export function chooseWaiver(state, rule, recipient, now) {
  const valid = Object.values(state.comboWaivers ?? {})
    .filter((waiver) => waiverCovers(waiver, rule, recipient, now));
  valid.sort((a, b) => b.end - a.end || a.at - b.at || (a.id < b.id ? -1 : 1));
  return valid[0] ?? null;
}

// Judge one prospective collection. Returns one decision per rule whose
// protection scope touches the release's lineage. `blocked` means the
// collection leaves the recipient holding every part of the combination
// without a currently valid independent exception.
export function evaluateCollect(state, recipient, release, now) {
  const decisions = [];
  const rules = Object.values(state.comboRules ?? {}).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const rule of rules) {
    const exposed = exposedClues(state, release.items, rule);
    if (!exposed.length) continue;
    const { seen } = seenClues(state, recipient, rule);
    const after = new Set(seen);
    for (const clue of exposed) after.add(clue);
    const parts = rule.parts.map((clues) => ({
      clues: [...clues],
      covered: clues.every((clue) => after.has(clue)),
    }));
    const complete = parts.every((part) => part.covered);
    const waiver = complete ? chooseWaiver(state, rule, recipient, now) : null;
    decisions.push({
      rule: rule.id, exposed, complete, parts,
      outcome: !complete ? 'clear' : waiver ? 'waived' : 'blocked',
      waiver: waiver?.id ?? null,
    });
  }
  return decisions;
}

// Enforcement choke point used by `collect`. The rejection text stays generic:
// it never names a rule, clue or other restricted material to the recipient.
export function assertComboCollect(state, recipient, release, now) {
  const decisions = evaluateCollect(state, recipient, release, now);
  const blocked = decisions.find((decision) => decision.outcome === 'blocked');
  requireFact(!blocked, 'combo_restricted',
    '该领取会凑齐受保护的交叉识别组合；请联系资料管理员办理组合特批，未获有效特批前不能领取');
  return decisions.map(({ rule, outcome, waiver, exposed }) => ({ rule, outcome, waiver, exposed }));
}
