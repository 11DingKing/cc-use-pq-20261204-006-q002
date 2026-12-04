import { allowed, actorOf, collectionOf } from '../rights/registry.mjs';
import { fields, id, order, requireFact } from '../rights/values.mjs';
import { releaseOf } from '../distribution/outbox.mjs';
import { selectPage } from '../audit/impact.mjs';
import { chooseWaiver, comboRuleOf, evaluateCollect, seenClues } from './engine.mjs';

// Auditor catalog of registered restricted combinations. Recipients and other
// non-audit actors cannot list rules, so rejection paths never leak the
// protected material map through queries.
export function comboRulesView(state, actor, raw) {
  fields(raw, ['collection'], ['limit', 'after']);
  const group = collectionOf(state, raw.collection);
  allowed(state, actor, 'auditor', group.id);
  const rows = Object.values(state.comboRules ?? {})
    .filter((rule) => rule.collection === group.id)
    .map((rule) => ({
      id: rule.id, name: rule.name, clues: rule.clues, parts: rule.parts,
      seal: rule.seal, by: rule.by, at: rule.at, note: rule.note,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { collection: group.id, ...selectPage(rows, raw) };
}

function recipientIds(state, collection) {
  return Object.values(state.registry.people)
    .filter((person) => person.collections.includes(collection) && person.roles.includes('recipient'))
    .map((person) => person.id)
    .sort(order);
}

function recipientReport(state, rule, recipient, at) {
  const { seen, evidenceByClue } = seenClues(state, recipient, rule);
  const parts = rule.parts.map((clues, index) => ({
    index,
    clues: clues.map((clue) => ({
      id: clue,
      seen: seen.has(clue),
      evidence: (evidenceByClue.get(clue) ?? []).map((entry) => ({
        release: entry.release, request: entry.request, collected: entry.collected,
        withdrawn: entry.invalidated,
      })),
    })),
    covered: clues.every((clue) => seen.has(clue)),
  }));
  const complete = parts.every((part) => part.covered);
  const activeWaiver = chooseWaiver(state, rule, recipient, at);
  const waivers = Object.values(state.comboWaivers ?? {})
    .filter((waiver) => waiver.rule === rule.id && waiver.recipient === recipient)
    .map((waiver) => ({
      id: waiver.id, start: waiver.start, end: waiver.end, by: waiver.by, at: waiver.at,
      note: waiver.note,
      stage: at < waiver.start ? 'scheduled' : at >= waiver.end ? 'expired' : 'active',
    }))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return {
    id: recipient,
    complete,
    decision: !complete ? 'incomplete' : activeWaiver ? 'waived' : 'restricted',
    waiver: activeWaiver?.id ?? null,
    waivers,
    parts,
  };
}

// Auditor evidence: for one rule, show exactly which actual deliveries made
// each part visible to each recipient, which exceptions existed at the query
// time, and whether the next collection would be allowed or blocked.
export function comboEvidenceView(state, actor, raw, at) {
  fields(raw, ['rule'], ['recipient', 'limit', 'after']);
  const rule = comboRuleOf(state, raw.rule);
  allowed(state, actor, 'auditor', rule.collection);
  const people = recipientIds(state, rule.collection);
  if (raw.recipient !== undefined) {
    const recipient = id(raw.recipient, '接收方');
    requireFact(people.includes(recipient), 'unknown_recipient', '接收方不在此资料集');
    return { rule: rule.id, collection: rule.collection, at, ...recipientReport(state, rule, recipient, at) };
  }
  const rows = people.map((recipient) => recipientReport(state, rule, recipient, at));
  return { rule: rule.id, collection: rule.collection, at, ...selectPage(rows, raw) };
}

// Governance preview of the collect-time judgment for one release and one
// recipient. Same engine as `collect`, evaluated at the query clock.
export function comboCheckView(state, actor, raw, at) {
  fields(raw, ['release', 'recipient']);
  const release = releaseOf(state, raw.release);
  const subject = actorOf(state, actor);
  requireFact(subject.collections.includes(release.collection) &&
    (subject.roles.includes('auditor') || subject.roles.includes('curator') ||
      subject.roles.includes('steward')),
  'actor_scope', '无组合领取预判权限');
  const recipient = id(raw.recipient, '接收方');
  allowed(state, recipient, 'recipient', release.collection);
  const decisions = evaluateCollect(state, recipient, release, at);
  return {
    release: release.id, recipient, at,
    blocked: decisions.some((decision) => decision.outcome === 'blocked'),
    decisions,
  };
}
