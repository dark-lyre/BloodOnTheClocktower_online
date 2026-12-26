// 用社區頁實際載入的《欲蓋彌彰》走完整首夜，避免測試只認簡寫的角色 id。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoom } from '../lib/store.js';
import { applyStOp, applyPlayerAction, joinPlayer } from '../lib/ops.js';
import { viewFor } from '../lib/view.js';
import { isBuiltin, registerScript } from '../lib/script.js';
import { OFFICIAL } from '../lib/official.js';
import { ROLES } from '../public/js/roles.js';
import { addEff, isPoisoned, seatTags, tagWhy, tick } from '../lib/util.js';
import { killSeat } from '../lib/rules.js';
import { startNight } from '../lib/engine.js';
import { ok, S } from './helpers.js';

const entries = JSON.parse(readFileSync(new URL('../public/community/s/5f051c3d87.json', import.meta.url)));
const host = (r, op, args) => applyStOp(r, { op, ...args });
const pick = (r, s, ids, role) => applyPlayerAction(r, s.pid, { act: 'pick', ids, role });
const view = (r, s) => viewFor(r, { pid: s.pid });
const grim = m => m.src === 'widow' && m.f?.[0]?.grim;
const call = m => m.src === 'widow' && m.text === '寡婦在場';
// 魔典按座次顯示，桌面標記按 seatId 匹配。純數字 id 在物件中的枚舉順序與座次無關。
function shownRoles(r, msg) {
  const rows = msg.f[0].grim;
  assert.deepEqual(rows.map(([id]) => id), r.seats.map(s => s.id));
  for (const [id, role] of rows) assert.equal(msg.marks.find(m => m.seatId === id)?.r ?? null, role);
  return rows.map(([, role]) => role);
}
const base = ['fanggu', 'widow', 'savant', 'ravenkeeper', 'chambermaid', 'mutant', 'fisherman'];
function game(roles = base, devices = null, extra = []) {
  const r = createRoom();
  r.settings.pretend = false;
  if (devices) ok(host(r, 'venue', { venue: 'offline', devices }));
  assert.equal(host(r, 'upload', { entries: [...entries, ...extra] }).name, '欲盖弥彰');
  if (devices === 'one') ok(host(r, 'addSeats', { names: roles.map((_, i) => 'n' + i) }));
  else roles.forEach((_, i) => ok(joinPlayer(r, 'p' + i, 'n' + i)));
  roles.forEach((roleId, i) => ok(host(r, 'setRole', { seatId: r.seats[i].id, roleId, fakeRole: roleId === 'drunk' ? 'general' : undefined })));
  ok(host(r, 'next'));
  while (['minioninfo', 'demoninfo'].includes(r.g.step?.roleId)) ok(host(r, 'ack'));
  return r;
}
function show(r, good) {
  const w = S(r, 'widow');
  assert.equal(r.g.step.decide?.kind, 'widowKnow');
  assert.equal(typeof host(r, 'decide', { choice: r.seats[0].id }), 'string');
  ok(host(r, 'decide', { choice: good.id }));
  assert.equal(r.g.step.status, 'confirm');
  assert.equal(r.g.step.form.kind, 'text');
  assert.equal(typeof pick(r, w, [good.id]), 'string', '展示前不能直接選人');
  ok(host(r, 'confirm', { fields: {} }));
  assert.equal(r.g.step.status, 'choose');
  assert.equal(r.g.step.seatId, w.id);
  assert.equal(typeof host(r, 'confirm', { fields: {} }), 'string', '不能重複發送');
  return r.chat.filter(grim).at(-1);
}

// 存檔中的舊角色不能污染本房間或新房間的內置夜序。
{
  const old = { script: { defs: { widow: { ...OFFICIAL.widow } } } };
  registerScript(old);
  assert.ok(isBuiltin('widow') && !old.script.defs.widow);
  assert.ok(ROLES.poisoner.first < ROLES.widow.first && ROLES.widow.first < ROLES.courtier.first);
}
{
  const r = game(), [d, w, good, victim, maid] = r.seats;
  assert.equal(r.script.roles.length, 24);
  assert.deepEqual(r.script.skipped, []);
  assert.equal(view(r, w).prompt, null);
  const msg = show(r, good);
  assert.equal(view(r, w).prompt.grimMsg, msg.seq);
  assert.equal(view(r, w).chat.filter(grim).length, 1);
  assert.deepEqual(shownRoles(r, msg), base);
  assert.ok(msg.f[0].grim[2][2].tags.includes('寡婦·得知'));
  assert.equal(r.chat.some(call), false);
  for (const p of [d, ...r.seats.slice(2), { pid: 'watcher' }]) {
    const v = view(r, p);
    assert.ok(!v.prompt && !v.chat.some(grim) && !v.fx.some(e => e.grim));
  }
  assert.equal(typeof pick(r, d, [good.id]), 'string');
  assert.equal(typeof pick(r, w, []), 'string');
  ok(pick(r, w, [victim.id]));
  assert.equal(isPoisoned(r, victim), true);
  assert.equal(tagWhy(r, victim)['中毒'][0].by, w.id);
  assert.deepEqual(r.chat.filter(call).map(m => m.to), [good.id]);
  assert.deepEqual(view(r, good).chat.find(call).marks, []);
  assert.ok(!view(r, victim).chat.some(call) && !view(r, d).chat.some(call));
  assert.deepEqual(r.g.woke, [w.id]);
  assert.deepEqual(msg.f[0].grim[3][2].tags, [], '已發魔典不能隨下毒而改變');
  ok(host(r, 'ack'));
  ok(pick(r, maid, [w.id, good.id]));
  assert.equal(r.g.step.form.truth.n, 1, '寡婦算一次，收到通知的善良玩家不算');
  ok(host(r, 'confirm', { fields: { n: 1 } }));
  ok(host(r, 'dawn'));
  ok(host(r, 'next'));
  assert.equal(r.g.step.roleId, 'fanggu');
  assert.equal(r.g.order.includes('widow'), false);
  assert.ok(isPoisoned(r, victim), '次夜毒仍在');
  addEff(r, w.id, 'drunk', 'sailor', tick(r) + 1);
  assert.ok(!isPoisoned(r, victim), '寡婦醉酒時暫停');
  startNight(r);
  assert.ok(isPoisoned(r, victim), '酒醒後恢復');
  killSeat(r, w, '寡婦死亡');
  assert.ok(!isPoisoned(r, victim));
  assert.equal(r.chat.filter(grim).length, 1);
}
{
  const r = game(), [, w, good] = r.seats;
  show(r, good);
  ok(pick(r, w, [w.id]));
  assert.ok(isPoisoned(r, w));
  assert.ok(!r.chat.some(call) && !seatTags(r, good).includes('寡婦·得知'), '自毒沒有人得知');
}
for (const cure of [false, true]) {
  const r = game(), [, w, good] = r.seats;
  ok(host(r, 'decide', { choice: good.id }));
  ok(host(r, 'setPoison', { seatId: w.id }));
  assert.equal(r.g.step.form.simulated, true);
  if (cure) ok(host(r, 'setPoison', { seatId: null }));
  const preview = r.g.step.form.text;
  assert.equal(r.g.step.form.simulated, !cure);
  ok(host(r, 'confirm', { fields: {} }));
  const msg = r.chat.find(grim);
  assert.equal(msg.text, preview, '發送時不得重新洗牌');
  assert.equal(shownRoles(r, msg).every((role, i) => role === base[i]), cure);
}
// 其他劇本中的魔典相剋只改變查看權限，不影響寡婦選人及正常通知。
for (const role of ['poppygrower', 'magician']) {
  const r = game([...base.slice(0, 6), role], null, [role]), [d, w, good, victim] = r.seats;
  if (r.g.step.roleId === role) ok(host(r, 'ack'));
  if (role === 'poppygrower') {
    ok(host(r, 'decide', { choice: good.id }));
    assert.equal(r.g.step.status, 'choose');
    assert.ok(!r.chat.some(grim) && !view(r, w).prompt.grimMsg);
  } else {
    const msg = show(r, good);
    assert.deepEqual(msg.f[0].grim.filter(([, token]) => token === null).map(([id]) => id), [d.id, S(r, role).id]);
    assert.ok(!msg.marks.some(m => m.r === role || m.r === d.role));
  }
  ok(pick(r, w, [victim.id]));
  assert.ok(isPoisoned(r, victim) && r.chat.some(call));
}
{
  const r = game([...base.slice(0, 6), 'sailor']), [, w, good] = r.seats;
  ok(pick(r, S(r, 'sailor'), [w.id]));
  ok(host(r, 'decide', { choice: w.id }));
  const msg = show(r, good);
  assert.ok(!msg.text.includes('醉酒'));
  assert.notDeepEqual(shownRoles(r, msg), r.seats.map(s => s.role));
  ok(pick(r, w, [good.id]));
  ok(host(r, 'decide', { choice: 'fail' }));
  assert.ok(!isPoisoned(r, good) && !r.chat.some(call));
}
for (const dev of ['one', 'many']) {
  const r = game([...base.slice(0, 5), 'drunk', 'fortuneteller'], dev), [, w, good] = r.seats;
  const msg = show(r, good);
  assert.equal(msg.f[0].grim[5][2].fake, 'general');
  assert.match(msg.text, /紅鯡魚/);
  assert.equal(view(r, w).prompt, null);
  ok(host(r, 'pick', { ids: [good.id] }));
  assert.ok(isPoisoned(r, good));
  assert.equal(r.g.step.status, 'ack');
  assert.deepEqual(r.g.step.told.map(t => t.seatId), [good.id], '線下提示叫醒善良玩家');
  assert.equal(r.g.step.told[0].f[0].r, 'widow');
  assert.equal(r.chat.filter(call).length, 1);
}
{
  const r = game([...base.slice(0, 5), 'barber', 'goblin']), [d, w, good, victim, , barber, goblin] = r.seats;
  show(r, good);
  ok(pick(r, w, [victim.id]));
  ok(host(r, 'ack'));
  ok(host(r, 'skip'));
  ok(host(r, 'dawn'));
  killSeat(r, barber, '被處決');
  ok(host(r, 'next'));
  ok(pick(r, d, [barber.id]));
  ok(host(r, 'ack'));
  assert.equal(r.g.step.roleId, 'barber');
  ok(pick(r, d, [w.id, goblin.id]));
  ok(host(r, 'ack'));
  assert.ok(!isPoisoned(r, victim));
  assert.equal(show(r, good).to, goblin.id, '理髮師換出的新寡婦當夜看魔典');
  ok(pick(r, goblin, [victim.id]));
  assert.equal(tagWhy(r, victim)['中毒'][0].by, goblin.id);
}
for (const role of ['noble', 'pixie', 'balloonist', 'general']) {
  const r = game(['fanggu', 'goblin', 'philosopher', ...base.slice(3)]), ph = S(r, 'philosopher');
  ok(pick(r, ph, [], role));
  ok(host(r, 'ack'));
  assert.equal(r.g.step.roleId, role);
  assert.equal(r.g.step.status, 'mark');
  assert.equal(view(r, ph).prompt.roleId, role);
  ok(host(r, 'ack'));
  assert.equal(r.g.step.roleId, 'chambermaid');
}
{
  const r = game(['fanggu', 'widow', 'philosopher', ...base.slice(3)]), ph = S(r, 'philosopher');
  ok(pick(r, ph, [], 'savant'));
  ok(host(r, 'ack'));
  const msg = show(r, ph);
  assert.equal(shownRoles(r, msg)[2], 'philosopher');
  assert.ok(msg.f[0].grim[2][2].tags.includes('能力·博學者'));
}
// 痢蛭比寡婦先選宿主。中毒的寡婦仍會選人，但不能真的下毒或通知善良玩家。
{
  const r = game(['lleech', 'widow', 'savant', 'ravenkeeper', 'mutant']), [d, w, good] = r.seats;
  assert.equal(r.g.step.roleId, 'lleech');
  assert.ok(r.g.step.choose.alive);
  ok(pick(r, d, [w.id]));
  ok(host(r, 'ack'));
  assert.ok(isPoisoned(r, w) && !w.dead);
  const msg = show(r, good);
  assert.notDeepEqual(shownRoles(r, msg), r.seats.map(s => s.role));
  ok(pick(r, w, [good.id]));
  ok(host(r, 'decide', { choice: 'fail' }));
  assert.ok(!isPoisoned(r, good) && !r.chat.some(call));
  ok(host(r, 'dawn'));
  ok(host(r, 'execute', { seatId: d.id }));
  assert.ok(!d.dead, '宿主健在時處決痢蛭不死');
  ok(host(r, 'next'));
  assert.ok(isPoisoned(r, w) && !r.g.step.choose.host);
  ok(pick(r, d, [good.id]));
  assert.ok(good.dead && !isPoisoned(r, good) && isPoisoned(r, w));
  ok(host(r, 'ack'));
  ok(host(r, 'dawn'));
  ok(host(r, 'execute', { seatId: w.id }));
  assert.ok(w.dead && d.dead);
  assert.equal(d.deathBy, 'lleech');
  assert.equal(r.winner, 'good', '宿主和痢蛭死亡後只剩兩人，仍應先判惡魔死亡');
}
{
  const r = game(['lleech', 'widow', 'savant', 'ravenkeeper', 'mutant']), [d, w, good, hostSeat] = r.seats;
  ok(pick(r, d, [hostSeat.id]));
  ok(host(r, 'ack'));
  assert.match(show(r, good).text, /中毒/);
  ok(pick(r, w, [d.id]));
  ok(host(r, 'ack'));
  assert.ok(!isPoisoned(r, hostSeat), '寡婦毒痢蛭，宿主的毒暫停');
  ok(host(r, 'dawn'));
  ok(host(r, 'execute', { seatId: d.id }));
  assert.equal(r.winner, 'good', '痢蛭中毒時宿主存活也不能免死');
}
{
  const r = game(['lleech', 'goblin', 'savant', 'ravenkeeper', 'mutant']), [d, , hostSeat] = r.seats;
  ok(pick(r, d, [hostSeat.id]));
  ok(host(r, 'ack'));
  ok(host(r, 'dawn'));
  addEff(r, d.id, 'drunk', 'sailor', tick(r));
  ok(host(r, 'execute', { seatId: hostSeat.id }));
  assert.ok(hostSeat.dead && !d.dead);
  ok(host(r, 'next'));
  assert.ok(d.dead && r.winner === 'good', '痢蛭恢復能力時，宿主已死，不能再攻擊');
}
{
  const r = game(['lleech', 'goblin', 'savant', 'ravenkeeper', 'barber', 'mutant', 'fisherman']);
  const [d, next, oldHost, newHost, barber] = r.seats;
  ok(pick(r, d, [oldHost.id]));
  ok(host(r, 'ack'));
  ok(host(r, 'dawn'));
  ok(host(r, 'execute', { seatId: barber.id }));
  ok(host(r, 'next'));
  ok(pick(r, d, [barber.id]));
  ok(host(r, 'ack'));
  ok(pick(r, d, [d.id, next.id]));
  ok(host(r, 'ack'));
  assert.ok(!isPoisoned(r, oldHost));
  assert.ok(r.g.step.choose.host && r.g.step.seatId === next.id, '理髮師換出的痢蛭應重選宿主');
  assert.equal(typeof pick(r, next, [barber.id]), 'string', '不能選已死的宿主');
  ok(pick(r, next, [newHost.id]));
  assert.ok(isPoisoned(r, newHost) && !newHost.dead);
}
console.log('欲蓋彌彰：寡婦首夜、私信隔離、醉毒、侍女、理髮師、痢蛭與哲學家聯動通過');
