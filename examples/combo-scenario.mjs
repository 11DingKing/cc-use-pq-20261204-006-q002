import { hash } from '../rights/values.mjs';
import { at } from './scenario.mjs';

export { at };

// 全新的合成资料集：两条可交叉识别同一批材料的原始线索，
// 以及三位接收方，用来重现跨发布、跨用途、跨接收方的组合办理。
export function comboRegistry() {
  return {
    name: '合成交叉识别资料中心',
    collections: [
      { id: 'crossmatch', name: '交叉线索配对台账', languages: ['zh', 'fr'], minimumSources: 1 },
    ],
    people: [
      { id: 'editor', collections: ['crossmatch'], roles: ['curator'] },
      { id: 'keeper', collections: ['crossmatch'], roles: ['steward'] },
      { id: 'reviewer', collections: ['crossmatch'], roles: ['reviewer'] },
      { id: 'audit', collections: ['crossmatch'], roles: ['auditor'] },
      { id: 'lin', collections: ['crossmatch'], roles: ['recipient'] },
      { id: 'yuan', collections: ['crossmatch'], roles: ['recipient'] },
      { id: 'qin', collections: ['crossmatch'], roles: ['recipient'] },
    ],
  };
}

export function clue(label, language, options = {}) {
  return {
    kind: 'node', collection: 'crossmatch', form: 'source', language,
    content: hash({ comboClue: label }), parents: [], name: '交叉线索-' + label, ...options,
  };
}

// 译文/转写/摘要等派生件：沿原始来源关系仍只认作同一条线索。
export function derived(label, form, language, parents, options = {}) {
  return {
    kind: 'node', collection: 'crossmatch', form, language,
    content: hash({ comboDerived: label }), parents, name: '派生片段-' + label, ...options,
  };
}

export function comboGrant(source, options = {}) {
  return {
    kind: 'grant', source, purpose: 'comparison',
    recipients: ['lin', 'yuan', 'qin'],
    starts: at(7), ends: at(120), derivatives: true,
    note: '交叉线索合成授权', ...options,
  };
}

// 一条受限组合规则：保护范围是 north/south 两条原始线索，
// 禁发组合由两个互补部分构成（每部分一条线索）。
export function comboRule(options = {}) {
  return {
    kind: 'register-combo-rule', collection: 'crossmatch',
    name: '南北线索同源配对',
    clues: ['clue-north', 'clue-south'],
    parts: [['clue-north'], ['clue-south']],
    note: '两条原始线索合起来可交叉识别同一批合成材料', ...options,
  };
}

export function comboWaiver(ruleId, seal, recipient, options = {}) {
  return {
    kind: 'approve-combo', rule: ruleId, seal, recipient,
    starts: at(22), ends: at(40),
    note: '独立审核员特批的明确组合使用', ...options,
  };
}

export function comboDraft(options = {}) {
  return {
    kind: 'propose-release', collection: 'crossmatch', purpose: 'comparison',
    recipients: ['lin', 'yuan', 'qin'], items: ['clue-south'], languages: ['fr'],
    starts: at(16), ends: at(48), note: '交叉线索发布单', ...options,
  };
}

export const collectMaterial = (release) => ({ kind: 'collect', release });
