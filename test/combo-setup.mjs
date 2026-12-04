import { query } from '../audit/views.mjs';
import { ArchiveLedger } from '../journal/sqlite.mjs';
import { at, comboRegistry } from '../examples/combo-scenario.mjs';

export function comboSetup(path = ':memory:', edit = null) {
  const db = new ArchiveLedger(path);
  const raw = comboRegistry();
  edit?.(raw);
  const write = (request, actor, tick, material) => db.submit(actor, at(tick), request, material).answer;
  write('initialize', 'audit', 0, { kind: 'initialize', registry: raw });
  const read = (view, args, tick, actor = 'audit') =>
    db.transact('read', () => query(db.state(), actor, { view, args }, at(tick)));
  return { db, write, read, at };
}
