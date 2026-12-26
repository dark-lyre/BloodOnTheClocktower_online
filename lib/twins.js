// 鏡像雙子局中變更：角色不變、陣營可能改變；配對只能連著能力持有者和一名相反陣營玩家。
import { charOf, fires, fx, impaired, isGoodSeat, keptAbility, label, offline, pick, reallyAlive, roleName, seatById, stLog, tell, whyImpaired } from './util.js';

const waiting = holder => ({ holder: holder.id, evil: isGoodSeat(holder) ? null : holder.id, good: isGoodSeat(holder) ? holder.id : null });
function opponent(room, holder, preferred) {
  const candidates = room.seats.filter(s => s !== holder && s.role && isGoodSeat(s) !== isGoodSeat(holder));
  const living = candidates.filter(reallyAlive);
  return candidates.find(s => s.id === preferred) || pick(living.length ? living : candidates);
}

// 醉毒時仍模擬叫醒持有者，可以給他正確信息，但不能藉此叫醒別人或觸發雙子勝負。
// 恢復後按當時的陣營檢查對手，還是原來那一位時只補告知未收到信息的一方。
// https://wiki.bloodontheclocktower.com/States#Drunkenness_and_Poisoning
export function startTwins(room, holder) {
  const g = room.g, other = opponent(room, holder);
  g.twinHeld = false;
  if (!other) {
    g.twin = waiting(holder);
    return { note: `場上沒有${isGoodSeat(holder) ? '邪惡' : '善良'}玩家`, ack: true };
  }
  const active = fires(room, holder), role = charOf(other);
  g.twin = active ? pairOf(holder, other) : { ...waiting(holder), shown: { id: other.id, role } };
  // 麻臉巫婆把別人變成雙子時直接在這裏互認，不經引擎的常規叫醒步驟。
  if (!g.woke.includes(holder.id)) g.woke.push(holder.id);
  tellTwin(room, holder, other);
  if (active) tellTwin(room, other, holder);
  return { note: active ? `雙子是 ${label(room, other.id)}` : `${whyImpaired(room, holder)}，只告知持有者`,
    e: { k: 'act', src: 'eviltwin', seat: holder.id, to: [other.id], twinRole: role, res: active ? 'master' : 'fail' }, ack: true };
}

// 初次配對仍由夜晚步驟處理。醉毒、普通死亡只暫停能力，保留原配對供恢復時重新核對。
// 官方允許死亡玩家成為雙子；沒有活候選時仍可選死候選，完全沒有相反陣營時等待合法對手出現。
// https://wiki.bloodontheclocktower.com/Evil_Twin
export function syncTwins(room) {
  const g = room.g, t = g?.twin;
  if (!t || room.phase === 'lobby' || room.phase === 'ended') return null;
  const holder = seatById(room, t.holder || t.evil);
  if (holder?.role !== 'eviltwin') {
    g.twin = null;
    g.twinHeld = false;
    return { changed: true, paired: false, reason: 'lost' };
  }
  if (!(reallyAlive(holder) || keptAbility(room, holder)) || impaired(room, holder)) return null;

  const good = isGoodSeat(holder), otherId = t.good === holder.id ? t.evil : t.evil === holder.id ? t.good : null;
  const other = seatById(room, otherId);
  // 對手換了角色不會重新獲知他的角色；兩人同時交換善惡也只重標記，不額外告知身份。
  if (other?.role && other !== holder && isGoodSeat(other) !== good) {
    const pair = pairOf(holder, other);
    if (samePair(t, pair)) return null;
    g.twin = pair;
    return { changed: true, paired: true, reason: 'alignment' };
  }

  const next = opponent(room, holder, t.shown?.id);
  if (!next) {
    const pending = waiting(holder);
    if (samePair(t, pending)) return null;
    g.twin = pending;
    g.twinHeld = false;
    stLog(room, `${label(room, holder.id)} 的鏡像雙子配對暫停：沒有相反陣營的玩家`,
      { k: 'rule', seat: holder.id, role: 'eviltwin', work: false });
    return { changed: true, paired: false, reason: 'opponent' };
  }

  g.twin = pairOf(holder, next);
  g.twinHeld = false;
  // 臨時重新叫醒持有者仍是因為他自己的能力；新對手是因為別人的能力醒，不計入侍女。
  const tells = [];
  if (t.shown?.id !== next.id || t.shown.role !== charOf(next)) {
    if (room.phase === 'night' && !(g.woke ||= []).includes(holder.id)) g.woke.push(holder.id);
    tells.push(tellTwin(room, holder, next));
  }
  tells.push(tellTwin(room, next, holder));
  // 白天改陣營、入夜時酒醒等情況沒有當前能力卡，線下仍要提示說書人私下告知雙方。
  // 若當前夜晚步驟收集到同一條消息，engine 會按 msg 合併到 told，移除這份通用提示。
  if (offline(room)) (g.notice ||= []).push(...tells.map(t => ({ k: 'info', ...t })));
  stLog(room, `${label(room, holder.id)} 的鏡像雙子重新配對為 ${label(room, next.id)}`,
    { k: 'act', src: 'eviltwin', seat: holder.id, to: [next.id], res: 'master' });
  return { changed: true, paired: true, reason: 'repaired', tells };
}

const pairOf = (holder, other) => ({ holder: holder.id, evil: isGoodSeat(holder) ? other.id : holder.id, good: isGoodSeat(holder) ? holder.id : other.id });
const samePair = (a, b) => a.holder === b.holder && a.evil === b.evil && a.good === b.good;

function tellTwin(room, seat, other) {
  const role = charOf(other), f = [{ w: '雙子' }, { s: other.id }, { w: '是' }, { r: role, named: true }];
  tell(room, seat.id, `你的雙子是 ${label(room, other.id)}【${roleName(role)}】`,
    [{ seatId: other.id, r: role, text: roleName(role) }], { src: 'eviltwin', f });
  fx(room, { k: 'info', src: 'eviltwin', id: other.id, role, msg: room.chatSeq }, seat.id);
  return { seatId: seat.id, src: 'eviltwin', f, msg: room.chatSeq };
}
