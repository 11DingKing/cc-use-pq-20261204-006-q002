import { allowed, actorOf, collectionOf } from '../rights/registry.mjs';
import {
  clock, day, digest, fields, hash, id, ids, order, requireFact, text, vector,
} from '../rights/values.mjs';
import { nodeOf } from '../lineage/nodes.mjs';
import { comboRuleOf } from './engine.mjs';

// 资料管理人（steward，兼可由 curator 办理）登记一条经确认的受限组合规则。
// clues：同一保护范围的原始来源线索；parts：合起来构成禁发组合的各个部分，
// 每个部分由若干线索组成（通常每个部分就是一条线索）。
export function registerComboRule(state, actor, raw, context) {
  fields(raw, ['kind', 'collection', 'name', 'clues', 'parts', 'note']);
  const group = collectionOf(state, raw.collection);
  const subject = actorOf(state, actor);
  requireFact(subject.collections.includes(group.id) &&
    (subject.roles.includes('steward') || subject.roles.includes('curator')),
  'actor_scope', '资料管理人无此资料集的组合规则登记权');
  const name = text(raw.name, '规则名称', 80);
  const note = text(raw.note);
  const clues = ids(raw.clues, 2, 20);
  for (const key of clues) {
    const node = nodeOf(state, key);
    requireFact(node.form === 'source' && node.collection === group.id,
      'combo_clue_source', '组合线索须为本资料集已登记的原始资料');
  }
  const parts = vector(raw.parts, 2, 12, (part) =>
    vector(part, 1, 12, (value) => id(value, '组合部分线索')))
    .map((part) => [...new Set(part)].sort(order));
  const partKeys = new Set(parts.map((part) => part.join('+')));
  requireFact(partKeys.size === parts.length, 'duplicate_part', '组合部分重复登记');
  for (const part of parts) {
    requireFact(part.every((clue) => clues.includes(clue)),
      'combo_part_scope', '组合部分引用了保护范围之外的线索');
  }
  const rule = {
    id: context.request,
    collection: group.id,
    name,
    clues,
    parts,
    note,
    seal: hash({ collection: group.id, name, clues, parts, note }),
    by: actor,
    at: context.now,
  };
  state.comboRules[rule.id] = rule;
  return { id: rule.id, status: 'registered', seal: rule.seal, clues: clues.length, parts: parts.length };
}

// 独立审核员在明确的规则组合、接收人与截止时间内授予组合特批。
// 特批只放开所指组合；单独授权（grant）仍由既有领取资格检查把关。
export function approveComboWaiver(state, actor, raw, context) {
  fields(raw, ['kind', 'rule', 'seal', 'recipient', 'starts', 'ends', 'note']);
  const rule = comboRuleOf(state, raw.rule);
  allowed(state, actor, 'reviewer', rule.collection);
  requireFact(actor !== rule.by, 'independent_combo_review',
    '组合特批须由独立于规则登记人的审核员办理');
  requireFact(digest(raw.seal) === rule.seal, 'combo_seal', '特批摘要与受限组合规则不符');
  const recipient = id(raw.recipient, '接收方');
  allowed(state, recipient, 'recipient', rule.collection);
  const start = clock(raw.starts);
  const end = clock(raw.ends);
  requireFact(start >= context.now && end > start && end <= start + 180 * day,
    'combo_waiver_window', '特批窗口须前瞻有效且最长 180 日');
  const note = text(raw.note);
  const waiver = {
    id: context.request,
    rule: rule.id,
    seal: rule.seal,
    collection: rule.collection,
    recipient,
    start,
    end,
    note,
    by: actor,
    at: context.now,
    revoked: null,
  };
  state.comboWaivers[waiver.id] = waiver;
  return { id: waiver.id, status: 'granted', rule: rule.id, recipient, start, end };
}
