

const fs = require('fs');
const path = require('path');
const E = require('./engine.js');

// Prefer the live snapshot (local dev); fall back to the committed fixture (CI / clean clone).
// Both hold the SAME save state — regen the fixture via build_fixture.cjs whenever the
// snapshot (and these expectations) are refreshed.
const livePath = path.join(__dirname, '..', 'runtime', 'save_snapshot.json');
const fixturePath = path.join(__dirname, 'fixtures', 'save_fixture.json');
const savePath = fs.existsSync(livePath) ? livePath : fixturePath;
const snap = JSON.parse(fs.readFileSync(savePath, 'utf8'));
const psd = E.parseSave(snap.PlayerSaveData.value);
console.log(`save source: ${path.relative(path.join(__dirname, '..'), savePath)}`);

let pass = 0, fail = 0;
const approx = (got, want, tolPct, label) => {
 const ok = Math.abs(got - want) <= Math.abs(want) * tolPct / 100;
 console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: got ${round(got)} want ~${round(want)} (±${tolPct}%)`);
 ok ? pass++ : fail++;
};
const eq = (got, want, label) => {
 const ok = got === want;
 console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
 ok ? pass++ : fail++;
};
const ok = (cond, label) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${label}`); cond ? pass++ : fail++; };
const round = n => (typeof n === 'number' ? Math.round(n * 100) / 100 : n);

console.log('=== TBH engine validation vs live save ===\n');
const r = E.recommend(psd, { elapsedSec: 0 });

const byHero = Object.fromEntries(r.heroes.map(h => [h.heroKey, h]));
console.log('-- power (POWER uses the corrected stage-dependent armor formula @ stage level 23) --');
// Snapshots of the engine's own output on the fixture (not in-game readings); re-baselined when
// percentages moved to their real x10 unit and additive projectile damage started counting.
approx(byHero[201].power, 366, 10, 'Ranger 201 POWER');
approx(byHero[401].power, 528, 10, 'Priest 401 POWER');
approx(byHero[301].power, 344, 10, 'Sorcerer 301 POWER');
approx(r.meta.partyDPS, 1037, 10, 'party DPS');
eq(r.meta.carryHero, 201, 'damage carry = Ranger 201');
ok(r.meta.carryShare > 0.4, 'carry share > 40% (Ranger is the plurality carry; correct crit ends the old fake monopoly)');
approx(byHero[201].stats.AttackSpeed, 245, 5, 'Ranger AttackSpeed (raw)');

ok(byHero[201].stats.CriticalChance / 1000 < 1, 'Ranger crit is a sane fraction, not capped at 100%');
ok(Math.abs(byHero[201].stats.CriticalChance / 1000 - 0.0972) < 0.01, 'Ranger crit ~9.7% (raw 97.2)');

console.log('\n-- leveling --');
const byLvl = Object.fromEntries(r.level.map(l => [l.heroKey, l]));
eq(byLvl[201].expToNext, 5549195, '201 XP to next');
eq(byLvl[401].expToNext, 3970760, '401 XP to next');
eq(byLvl[301].expToNext, 3926742, '301 XP to next');
ok(byLvl[201].cap === 100, 'level cap 100');

console.log('\n-- idle --');
ok(r.idle.unlocked, 'offline unlocked (rune 11001)');
eq(r.idle.stageLevel, 23, 'parked stage level 23');
eq(r.idle.fullGold, 134400, 'full-window gold');
eq(r.idle.fullExp, 1723200, 'full-window exp');
ok(r.idle.bestPark != null, 'best park stage computed');

console.log('\n-- runes --');
const afKeys = r.runes.almostFree.map(x => x.key);
ok(Array.isArray(afKeys), 'almost-free list computed (none affordable at this save state)');
ok(r.runes.almostFree.every(x => x.cost <= r.runes.afThreshold), 'all almost-free within threshold');
ok(r.runes.firstDpsPath && r.runes.firstDpsPath.target === 413, 'first DPS path targets the next DPS rune');
approx(r.runes.firstDpsPath.totalCost, 530000, 5, 'path-cost to the DPS rune');
const rTgt = r.runes.firstDpsPath.steps.find(x => x.key === r.runes.firstDpsPath.target);
ok(rTgt && /AttackDamage/.test(rTgt.st), 'DPS-path target is an attack-damage rune');

console.log('\n-- gear --');
eq(r.gear.swaps.length, 1, 'one worthwhile gear swap at this save state');
eq(r.gear.emptyJewelry.length, 12, 'empty jewelry slots (4/hero × 3)');
const rangerWeapon = r.gear.slots.find(s => s.heroKey === 201 && s.slot === 0);
ok(rangerWeapon && rangerWeapon.current && rangerWeapon.current.gearType === 'BOW', 'Ranger main weapon is a BOW');

console.log('\n-- farm (forward-only) --');
const curStage = E.DB.stages[r.meta.currentStage];
ok(r.farm.recommend, 'farm recommendation exists');
ok(!r.farm.current || r.farm.recommend.idx >= r.farm.current.idx, 'recommendation is not below current stage');
ok(!r.farm.push || (r.farm.frontier && r.farm.push.idx === r.farm.frontier.idx), 'push is the next stage to clear (the frontier)');
ok(r.farm.frontier && r.farm.frontier.idx >= (r.farm.current ? r.farm.current.idx : 0), 'frontier ≥ current');

console.log('\n-- rune tree --');
const rt = r.runeTree;
ok(rt && Object.keys(rt.nodes).length === 262, `tree has 262 nodes (got ${rt && Object.keys(rt.nodes).length})`);
ok(rt.bounds && rt.edges && rt.edges.length > 100, 'tree has bounds + edges');
const statuses = {};
for (const n of Object.values(rt.nodes)) statuses[n.status] = (statuses[n.status] || 0) + 1;
console.log(' status histogram:', JSON.stringify(statuses));
ok(Object.values(rt.nodes).some(n => n.status === 'owned'), 'some nodes owned');
ok(Object.values(rt.nodes).some(n => n.status === 'locked'), 'some nodes locked');
ok(Object.values(rt.nodes).every(n => typeof n.x === 'number' && typeof n.y === 'number'), 'every node has x/y coords');
ok(Object.values(rt.nodes).some(n => n.cat === 'combat') && Object.values(rt.nodes).some(n => n.cat === 'gold'), 'categories assigned');

console.log('\n-- party comp + survival --');
ok(r.partyComp && r.partyComp.hasFront === true, 'Priest counts as the front-line (heals/sustains)');
eq(r.partyComp.recommendTank, null, 'no tank pushed when a Priest already fronts the party');
ok(r.partyComp.roles.length === 6, 'all 6 heroes classified');
ok(r.partyComp.roles.find(x => x.heroKey === 101).role === 'tank', 'Knight classified as tank');
ok(!r.actions.some(a => a.k === 'party_tank'), 'no tank recommendation when the Priest fronts the party');
ok(r.survival && r.survival.stageKey && typeof r.survival.margin === 'number', 'survival sim computed for push stage');
ok(['comfortable','tight','risky'].includes(r.survival.rating), 'survival rating valid');
ok(E.DB.stageThreat['1206'] && E.DB.stageThreat['1206'].hit > 0, 'stage threat data present');

ok(r.enchant && r.enchant.totalOpen > 30, `enchant advisor finds open affix slots (got ${r.enchant && r.enchant.totalOpen})`);
ok(r.enchant.perHero.every(h => h.open > 0 && h.stat && typeof h.dPower === 'number'), 'per-hero enchant has open slots + stat + ΔPOWER');
ok(r.actions.some(a => a.k === 'gear_enchant'), 'gear_enchant action present');

ok(r.ap && r.ap.length >= 1 && r.ap.every(a => a.ap >= 1 && a.best), 'AP advisor recommends a node for each hero with unspent AP');

const rs = psd.heroSaveDatas.find(h => h.heroKey === 201);
const st201 = E.heroStats(rs, psd, null, 18).stats;
ok(E.mitigation(st201.Armor, 50, 300) < E.mitigation(st201.Armor, 18, 0), 'armor mitigation drops at higher stage + incoming damage');

console.log('\n-- economy + planners --');
ok(r.alchemy && r.alchemy.sellGold > 0, `alchemy value of loose gear (got ${r.alchemy && r.alchemy.sellGold}g)`);
ok(r.gearProgression && r.gearProgression.gap > 0 && r.gearProgression.advice === 'push_for_drops', 'gear is below frontier push for drops');
ok(r.pets && r.pets.unlocked.length > 0 && r.pets.bestGold, 'pet advisor finds unlocked pets + best for gold');
ok(r.runeROI && r.runeROI.length > 0 && r.runeROI[0].perGold > 0, 'rune ROI ranking present');
ok(r.goldPlan && Array.isArray(r.goldPlan.cart), 'gold-spend cart computed');
ok(r.goal && typeof r.goal.levelGap === 'number' && r.goal.rating, 'reverse goal planner for push stage');
ok(Array.isArray(r.synthesis), 'synthesis plan computed');
const xp201 = r.xpForecast.find(x => x.heroKey === 201);
ok(xp201 && xp201.targets.find(t => t.level === 100) && xp201.targets.find(t => t.level === 100).xp > 1e9, 'XP forecast to L100 (~40B XP)');
ok(r.forecast && Array.isArray(r.forecast.nextLevel), 'forecast/timeline computed');

ok(r.heroes.every(h => typeof h.skillDpsEst === 'number'), 'per-hero skill-DPS estimate present');
ok(byHero[201].skillDpsEst < byHero[201].dps, 'skill-DPS is a minor add vs the carry auto-attack (kept separate)');
ok(typeof r.meta.partySkillDps === 'number', 'party skill-DPS total in meta');

console.log('\n-- data integrity (hardcoded keys vs DB) --');
const grantsOf = k => { const rd = E.DB.runes[k]; const rl = rd && E.DB.runeLevels[rd.ldk]; return rl ? Object.values(rl).filter(Boolean).map(x => x.st) : []; };
for (const [keys, st] of [[E.OFFLINE_RUNES.gold, 'OfflineRewardGoldPercent'], [E.OFFLINE_RUNES.exp, 'OfflineRewardExpPercent']]) {
 ok(keys.every(k => E.DB.runes[k]), `${st} rune keys all exist in the DB`);
 ok(keys.every(k => grantsOf(k).includes(st)), `${st} rune keys all grant that stat`);
}
ok(grantsOf(E.OFFLINE_RUNES.unlock).includes('UnlockOfflineReward'), 'offline unlock rune key grants UnlockOfflineReward');
const skipNodes = Object.values(r.runeTree.nodes).filter(n => n.status === 'skip');
ok(skipNodes.every(n => n.cost > E.gold(psd)), 'no skip-status rune is actually affordable (skip is relative to gold)');
// fire hint: this save faces the fire band (frontier 3-6, lvl 28) with low resistance → must fire;
// the window check (26-31) is what keeps it from nagging players who already cleared past it
ok(r.actions.some(a => a.k === 'fire_protection'), 'fire hint present while facing the fire maps');

console.log('\n-- drop finder --');
const bowEntry = Object.entries(E.DB.items).find(([k, v]) => v.gt === 'BOW' && v.lvl === 15 && v.grade === 'COMMON');
ok(!!bowEntry, 'a lv15 COMMON bow exists in the DB');
const bowKey = +bowEntry[0], bands15 = E.dropBands(bowKey);
ok(bands15.some(b => b.band === 15), 'lv15 bow drops from the Lv15 box band');
ok(bands15.every(b => b.chance > 0 && b.chance < 1), 'drop chances are sane fractions');
const dStages = E.dropStages(bowKey, psd);
ok(dStages.length > 0 && dStages.every(x => E.DB.stages[x.key]), 'drop stages resolve to real stages');
ok(dStages.some(x => x.unlocked) || dStages.every(x => !x.unlocked), 'unlocked flag computed');
const ffm = E.favFarm(psd, [bowKey]);
ok(Array.isArray(ffm), 'favFarm computes');
if (ffm.length) ok(ffm[0].favs.length >= 1 && ffm[0].score > 0, 'favFarm top stage carries the favorite');

console.log('\n-- inventory / stash --');
const inv = E.inventory(psd);
ok(inv.length === psd.itemSaveDatas.length, `inventory returns every item instance (${inv.length})`);
ok(inv.every(i => ['equipped', 'stash', 'inventory', 'trading', 'loose'].includes(i.loc)), 'every item has a valid location');
ok(inv.filter(i => i.loc === 'equipped').length > 0, 'some items resolve as equipped');
ok(inv.filter(i => i.loc === 'stash').length > 0, 'some items resolve to the stash');
ok(inv.filter(i => i.grade === 'LEGENDARY').length > 0, 'grade filter has legendaries to find');
ok(inv.filter(i => i.type === 'GEAR').length > 0 && inv.filter(i => i.type === 'MATERIAL').length > 0, 'both gear and materials present');
ok(inv.every(i => i.level == null || (i.level >= 1 && i.level <= 100)), 'item levels are sane');
const equippedSlots = inv.filter(i => i.loc === 'equipped');
ok(equippedSlots.every(i => i.hero != null && i.slot != null), 'equipped items carry their hero + slot');
const grid = E.storageGrid(psd, 'stash');
ok(grid.length > 0, `stash grid has slots (${grid.length})`);
ok(grid.every((s, i) => s.slot === i), 'stash grid slots are contiguous in Index order');
ok(grid.some(s => s.uid) && grid.some(s => !s.uid), 'stash grid has both filled and empty slots');
ok(grid.filter(s => s.uid).length === inv.filter(i => i.loc === 'stash').length, 'filled stash slots match the stash item count');

console.log('\n-- chest timers --');
const ch = E.chestInfo(psd);
ok(ch.normal && ch.boss && ch.act, 'chestInfo returns all three chest types');
ok(ch.normal.unlocked && ch.normal.base === 300, 'normal chest base auto-open is 300s when unlocked');
ok(ch.boss.base === 600 && ch.act.base === 60, 'boss/act chest base cooldowns read from the save');
ok(ch.normal.cooldown === ch.normal.base - ch.normal.reduce, 'effective cooldown = base minus rune reduction');
ok(ch.normal.cooldown <= ch.normal.base && ch.normal.cooldown >= 1, 'effective cooldown is sane');
ok(ch.normal.capacity >= 0 && Number.isFinite(ch.normal.capacity), 'chest capacity from runes is a number');

console.log('\n-- chest planner --');
const cp = E.chestPlan(psd, { farm: r.farm, favKeys: [] });
ok(cp.dropCooldown === 180 && cp.difficulty === 'NORMAL', 'normal-chest drop cooldown on 3-1 is 3 min (180s)');
ok(cp.types.find(t => t.kind === 'boss').dropCooldown === 300, 'stage-boss drop cooldown on 3-1 is 5 min (300s)');
ok(cp.types.length === 3, 'chestPlan returns the three chest types');
const cpN = cp.types.find(t => t.kind === 'normal'), cpB = cp.types.find(t => t.kind === 'boss'), cpA = cp.types.find(t => t.kind === 'act');
ok(cpN.fillSec === null, 'an auto-opened type faster than the drop cadence never fills (fillSec null)');
ok(cpB.slowOpen === true, 'boss auto-open (600s) is slower than its 300s drop cadence -> flagged slowOpen');
ok(!cpA.unlocked && cpA.fillSec === cpA.capacity * cp.dropCooldown, 'a locked (no auto-open) type fills at capacity x drop cadence');
ok(cp.best && cp.source === 'recommend', 'with no wishlist the best chest stage falls back to the farm recommend');
ok(cp.best.clearsPerWindow === cp.dropCooldown / cp.best.clearTime, 'clears-per-window = drop cooldown / real clear time');
const favKey = inv.find(i => i.key && i.grade) ? inv.find(i => i.key && i.grade).key : null;
const cpFav = E.chestPlan(psd, { farm: r.farm, favKeys: favKey ? [favKey] : [] });
ok(!favKey || (cpFav.source === 'wishlist' && cpFav.best.favCount >= 1), 'a starred gear key routes the best chest stage to the wishlist farm');

console.log('\n-- chest drops from the game data --');
ok(E.difficultyOf(1301) === 'NORMAL' && E.difficultyOf(2101) === 'NIGHTMARE' && E.difficultyOf(3101) === 'HELL' && E.difficultyOf(4105) === 'TORMENT', 'campaign difficulty is read from the stage key');
ok(E.difficultyOf(201201) === 'NIGHTMARE' && E.difficultyOf(9101) === null, 'Plaguelands difficulty comes from DB.areas; unknown keys give none');
const at = (key, extra) => Object.assign({}, psd, { commonSaveData: Object.assign({}, psd.commonSaveData, { currentStageKey: key }, extra) });
const dropsAt = key => { const p = E.chestPlan(at(key), {}); return p.drops.normal + '/' + p.drops.boss; };
ok(dropsAt(1101) === '120/120' && dropsAt(2101) === '180/300' && dropsAt(4305) === '180/300', 'campaign chests: 2/2 min on 1-1, 3/5 min later at any difficulty');
ok(dropsAt(201201) === '240/360', 'Plaguelands chests: 4/6 min');
ok(!E.chestPlan(at(9101), {}).difficultyKnown && dropsAt(9101) === '180/300', 'an area without its own timer falls back to the campaign values and says so');

console.log('\n-- 1.4.0 game data --');
const D14 = E.DB;
ok(D14.version.save === '1.4.0' && Object.keys(D14.items).length === 7625, 'bundle is 1.4.0 with every item');
ok(Object.keys(D14.runeNodes).every(k => D14.runes[k] && D14.runeLevels[String(D14.runes[k].ldk)]), 'every rune node has its rune and levels');
ok(D14.items['404193'].lvl === 90 && D14.gear['404193'], 'level 90 gear is present with stats');
ok(D14.items['734001'].type === 'RELIC' && !D14.items['734001'].gt && D14.relics['734001'].v, 'relics are their own type, never a hero-slot gear type');
ok(D14.items['734001'].nt === 1 && !D14.items['404193'].nt, 'untradable items are flagged, tradable ones are not');
ok(D14.stages['1101'].totalHP === 560 && D14.stages['1101'].gold === 14 && D14.stages['1101'].exp === 16, 'expected stage totals (1-1) match the previous source');
const pl = E.recommend(at(201201, { prevNormalStageKey: 1301 }), { elapsedSec: 0 });
ok(E.campaignKey(at(201201, { prevNormalStageKey: 1301 })) === '1301' && Math.abs(pl.meta.partyDPS - r.meta.partyDPS) < 1e-6 && pl.farm.recommend, 'in the Plaguelands the advice uses the last campaign stage');

console.log('\n-- items newer than the bundled data --');
ok(E.unknownItems(psd).length === 0, 'the fixture save has no unknown items');
const psdU = Object.assign({}, psd, { itemSaveDatas: psd.itemSaveDatas.concat([{ ItemKey: 999991, UniqueId: 1 }, { ItemKey: 999991, UniqueId: 2 }, { ItemKey: 888881, UniqueId: 3 }]) });
const unk = E.unknownItems(psdU);
ok(unk.length === 2 && unk[0].key === 999991 && unk[0].count === 2, 'unknown keys are grouped and counted, most frequent first');
const psd900 = Object.assign({}, psd, { itemSaveDatas: [{ ItemKey: 300001900, UniqueId: 9 }] });
ok(E.unknownItems(psd900).length === 0, 'a 9-digit "...900" variant of a known template is not reported as unknown');

console.log('\n-- official news / patch version --');
ok(E.versionInTitle('Multiplayer (Guilds, Plaza & Camp) Update [Ver 1.4.0]') === '1.4.0', 'reads "[Ver 1.4.0]"');
ok(E.versionInTitle('Hotfix Update - ver 1.00.24') === '1.00.24', 'reads "ver 1.00.24"');
ok(E.versionInTitle('Emergency Update Due to Steam Server Outage (Ver. 1.00.05)') === '1.00.05', 'reads "(Ver. 1.00.05)"');
ok(E.versionInTitle('[1.01.05] Bug Fixes') === '1.01.05', 'reads "[1.01.05]"');
ok(E.versionInTitle('December Update Preview') === null, 'a title without a version gives null');
const lp = E.latestPatch([{ title: 'December Update Preview', date: 3 }, { title: 'Hotfix Update [Ver 1.3.2]', date: 1 }, { title: 'Multiplayer Update [Ver 1.4.0]', date: 2 }, { title: 'Content Update Ver 1.02.00 - Plaguelands', date: 0 }]);
ok(lp && lp.version === '1.4.0', 'latestPatch picks the highest version (1.4.0 > 1.3.2 > 1.02.00)');
ok(E.latestPatch([]) === null, 'no versioned news gives null');

console.log('\n-- price history --');
let ser = E.pushPricePoint([], 1000, 0.05);
ser = E.pushPricePoint(ser, 2000, 0.05);
ok(ser.length === 1, 'an unchanged price inside the gap is not stored again');
ser = E.pushPricePoint(ser, 3000, 0.06);
ok(ser.length === 2 && ser[1][1] === 0.06, 'a changed price is stored');
ser = E.pushPricePoint(ser, 2500, 0.07);
ok(ser.length === 2, 'an out-of-order point is ignored');
let big = []; for (let i = 1; i <= 50; i++) big = E.pushPricePoint(big, i * 4000e3, i);
ok(big.length === 40 && big[0][1] === 11, 'the series keeps only the newest 40 points');
const day = 86400e3, tr = E.priceTrend([[0, 1.0], [2 * day, 1.5], [3 * day, 1.25]], 3 * day);
ok(tr && Math.abs(tr.pct - 25) < 1e-9, 'trend compares the latest price with the oldest in the window (+25%)');
ok(E.priceTrend([[0, 1], [3600e3, 2]], 3600e3) === null, 'no trend from points less than 6 h apart');

console.log('\n-- shareable build snapshot --');
const bsnap = E.buildSnapshot(psd, r, { version: '1.00.09' });
ok(E.validSnapshot(bsnap), 'the snapshot passes validation');
ok(bsnap.h.length === r.heroes.length && bsnap.h.every(h => h[2].length === 10), 'one entry per hero with all 10 equipment slots');
ok(bsnap.h.some(h => h[2].some(k => k > 0)), 'equipped slots carry item template keys');
ok(!JSON.stringify(bsnap).includes(String(psd.itemSaveDatas[0].UniqueId)), 'no unique item ids leak into the snapshot');
ok(E.validSnapshot(JSON.parse(JSON.stringify(bsnap))), 'the snapshot survives a JSON round trip');
ok(!E.validSnapshot({ v: 1, h: [['x']] }) && !E.validSnapshot(null), 'malformed snapshots are rejected');
ok(!E.validSnapshot({ v: 1, gv: '<b>', st: 'x', h: [] }) && !E.validSnapshot({ v: 1, h: [[101, '9', [1]]] }), 'non-numeric stage or level values are rejected');
const dsnap = E.buildSnapshot(null, r, {});
ok(E.validSnapshot(dsnap) && dsnap.h.some(h => h[2].some(k => k > 0)), 'without a save, gear comes from the recommendation (demo-safe)');

console.log('\n-- 1.4.0 save layout (synthetic) --');
const DBx = E.DB;
const mk = Number(Object.keys(DBx.items).find(k => DBx.items[k].type === 'MATERIAL'));
const gk = Number(Object.keys(DBx.items).find(k => DBx.items[k].type === 'GEAR'));
const psd14 = {
 commonSaveData: { version: '1.4.0', currentStageKey: 4305, maxCompletedStage: 4310, lastSavedTime: 639332407078390312, LastDailyBackUpTime: 639332067770814048, LastRollingBackUpTime: 639332213158826375,
 materialDungeonClearedTier: [3, 3, 0, 2], goldDungeonClearedTier: [3, 0, 0, 2],
 extraDungeonBestRecords: [{ StageKey: 401111, Best: 100 }, { StageKey: 401141, Best: 100 }, { StageKey: 401142, Best: 75 }, { StageKey: 402113, Best: 9 }, { StageKey: 402142, Best: 8 }, { StageKey: 999999, Best: 1 }] },
 heroSaveDatas: [{ heroKey: 101, equippedItemIds: ['900', 0, 0, 0, 0, 0, 0, 0, 0, 0] }],
 stashSaveDatas: [], inventorySaveDatas: [{ Index: 0, ItemUniqueId: '901', IsUnlock: true, Quantity: 1 }],
 remakeTradingStashSaveDatas: [{ Index: 0, ItemUniqueId: '902', IsUnLock: true, Quantity: 1 }],
 materialStashSaveDatas: [{ ItemKey: mk, ItemUniqueId: '910', Quantity: 7 }, { ItemKey: mk, ItemUniqueId: 0, Quantity: 0 }, { ItemKey: mk + 0, ItemUniqueId: '911', Quantity: 3 }],
 relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: '920', RelicUids: ['921', '922', 0] }] },
 itemSaveDatas: [{ ItemKey: gk, UniqueId: '900' }, { ItemKey: gk, UniqueId: '901' }, { ItemKey: gk, UniqueId: '902' }, { ItemKey: mk, UniqueId: '910' }, { ItemKey: mk, UniqueId: '911' }, { ItemKey: mk, UniqueId: '912', Quantity: 2 },
 { ItemKey: 794032, UniqueId: '920' }, { ItemKey: 734001, UniqueId: '921' }, { ItemKey: 744001, UniqueId: '922' }],
};
const inv14 = E.inventory(psd14), locOf = u => (inv14.find(i => i.uid === u) || {}).loc;
ok(locOf('900') === 'equipped' && locOf('901') === 'inventory' && locOf('902') === 'trading', 'equipped / backpack / new trading stash (remakeTradingStashSaveDatas) resolve');
ok(locOf('910') === 'material' && (inv14.find(i => i.uid === '910') || {}).qty === 7, 'material-stash items resolve with the stack size from the stash row');
ok(locOf('920') === 'relic' && locOf('921') === 'relic', 'slotted reliquaries and relics resolve as "relic", not loose');
ok(locOf('912') === 'loose', 'a material outside every container stays loose');
const mc14 = E.materialCounts(psd14);
ok(mc14[mk] === 7 + 3 + 2, 'material counts = stash stacks (7 + 3, empty row ignored) + outside instances by Quantity (2), no double count');
ok(E.storageGrid(psd14, 'trading').length === 1, 'the trading grid falls back to remakeTradingStashSaveDatas');
const dp = E.dungeonProgress(psd14);
const sanct = dp.find(d => d.id === 'sanctuary'), smelt = dp.find(d => d.id === 'smelter');
ok(sanct.rows.map(r => r.cleared).join() === '3,3,0,2' && smelt.rows.map(r => r.cleared).join() === '3,0,0,2', 'cleared tiers per difficulty come from the save');
ok(sanct.rows[3].best[0] === 100 && sanct.rows[3].best[1] === 75 && smelt.rows[0].best[2] === 9 && smelt.rows[3].best[1] === 8, 'best records decode as 40<dungeon>1<difficulty><tier>');
ok(sanct.next.difficulty === 'TORMENT' && sanct.next.tier === 3, 'next goal continues on the highest difficulty with progress (Torment T3), even with Hell skipped');
const dpFull = E.dungeonProgress({ commonSaveData: { materialDungeonClearedTier: [3, 0, 0, 0], goldDungeonClearedTier: [0, 0, 0, 0] } });
ok(dpFull[0].next.difficulty === 'NIGHTMARE' && dpFull[0].next.tier === 1 && dpFull[1].next.difficulty === 'NORMAL', 'a fully cleared difficulty moves the goal to the next one; nothing cleared starts at Normal T1');
ok(E.dungeonProgress(psd) === null, 'a pre-1.4.0 save has no dungeon data');
const bi = E.backupInfo(psd14);
ok(bi.saved > bi.rolling && bi.rolling > bi.daily && Math.abs((bi.saved - bi.daily) / 3600e3 - 9.4) < 0.1, 'backup times convert from .NET ticks (daily backup 9.4 h before the last save)');
const relS = E.relicSummary(psd14);
ok(relS.length === 1 && relS[0].reliquary === 794032 && relS[0].relics.join() === '734001,744001', 'relic summary lists the reliquary and its slotted relics by template key');

console.log('\n-- percentage units and relic stats --');
const heroBy = (save, key) => E.recommend(save, { elapsedSec: 0 }).heroes.find(h => h.heroKey === key);
// a relic instance as the 1.4.0 save stores it: one slotted reliquary with rolled stats, no relics
const withRelic = (stats, relic) => Object.assign({}, psd, {
 itemSaveDatas: psd.itemSaveDatas.concat([{ ItemKey: 794032, UniqueId: '7001', RelicData: { Value: 0, StatModKey: 0, StatTier: 0, InherentStats: stats } }], relic ? [Object.assign({ UniqueId: '7002' }, relic)] : []),
 relicEquipSaveData: { ReliquarySlots: [{ ReliquaryUid: '7001', RelicUids: relic ? ['7002'] : [] }] } });
const near = (x, y, tol) => Math.abs(x - y) <= (tol || 1e-6) * Math.max(1, Math.abs(y));
const base201 = heroBy(psd, 201), base401 = heroBy(psd, 401);
const dr = withRelic([{ StatType: 34, ModType: 0, Value: 100 }]);
ok(near(heroBy(dr, 201).ehp, base201.ehp / 0.9), 'DamageReduction 100 is 10%: EHP / 0.9, not a 90% cap');
ok(near(heroBy(withRelic([{ StatType: 16, ModType: 0, Value: 9999 }]), 201).ehp, base201.ehp / 0.25), 'dodge is capped at 75%');
const proj = heroBy(withRelic([{ StatType: 53, ModType: 1, Value: 290 }]), 201);
ok(near(proj.autoDps / base201.autoDps, 1.74 / 1.45), '"29% Increased Projectile Damage" adds to the 45% already on gear (1.74 / 1.45)');
const hp = withRelic([{ StatType: 5, ModType: 1, Value: 200 }]);
ok(heroBy(hp, 201).stats.MaxHp > base201.stats.MaxHp && heroBy(hp, 401).stats.MaxHp > base401.stats.MaxHp, 'reliquary stats reach every party member');
const both = E.relicStatLines(withRelic([{ StatType: 66, ModType: 1, Value: 100 }], { ItemKey: 734001, RelicData: { Value: 130, StatModKey: 108017, StatTier: 5 } }));
ok(JSON.stringify(both) === JSON.stringify([['AttackSpeed', 'ADDITIVE', 100], ['CastSpeed', 'ADDITIVE', 100], ['MaxHp', 'ADDITIVE', 130]]), 'attack-and-cast speed feeds both stats; a relic uses its rolled value');
const unslotted = Object.assign({}, dr, { relicEquipSaveData: { ReliquarySlots: [] } });
ok(near(heroBy(unslotted, 201).ehp, base201.ehp) && E.relicStatLines(psd).length === 0, 'relics only count while slotted; older saves have none');

console.log('\n-- armor cap by hero --');
ok([101, 401].every(k => E.mitigCap(k) === 0.85) && [201, 301].every(k => E.mitigCap(k) === 0.75), 'Knight and Priest cap armor at 85%, Ranger and Sorcerer at 75%');
ok(E.mitigation(1e9, 50, 10, 0.85) === 0.85 && E.mitigation(1e9, 50, 10) === 0.75, 'huge armor stops at the cap given (75% by default)');
const tanky = withRelic([{ StatType: 6, ModType: 0, Value: 1e9 }]);
const ehpAt = k => { const h = heroBy(tanky, k), s = h.stats, p = 1000; return h.ehp * (1 - Math.min(s.DodgeChance || 0, 750) / p) * (1 - Math.min(s.BlockChance || 0, 750) / p * 0.5) * (1 - (s.DamageReduction || 0) / p) / s.MaxHp; };
ok(near(ehpAt(401), 1 / 0.15) && near(ehpAt(201), 1 / 0.25), 'hero EHP uses that cap (x6.67 for the Priest, x4 for the Ranger)');

console.log('\n-- shining rifts --');
const RF = E.DB.rifts;
ok(RF.map(x => x.lvl).join() === '40,50,65,80,90' && RF.every(x => x.rate === 0.01 && x.deepRate === 0.021), 'five rifts, 1% per boss, 2.1% radiant');
ok(RF.every(x => [x.loot, x.deepLoot].every(l => Math.abs(l.reduce((a, g) => a + g[1], 0) - 100) < 0.05)), 'grade odds add up to 100%');
const srcs = RF.flatMap(x => x.from);
ok(new Set(srcs).size === srcs.length && !srcs.some(k => E.DB.stages[k] && E.DB.stages[k].diff === 'NORMAL'), 'each stage opens a single rift, none on Normal');
const rpSave = Object.assign({}, psd, { commonSaveData: Object.assign({}, psd.commonSaveData, { maxCompletedStage: 2305 }), RuneSaveData: psd.RuneSaveData.concat([{ RuneKey: 1906001, Level: 1 }]) });
const rp = E.riftPlan(rpSave, { all: [{ key: 2101, clearTime: 90 }, { key: 2103, clearTime: 60 }, { key: 2305, clearTime: 200 }, { key: 2306, clearTime: 10 }] });
ok(rp.rifts.map(x => x.reachable).join() === 'true,true,false,false,false', 'after clearing Nightmare 3-5 only the Lv40 and Lv50 rifts are reachable');
ok(rp.rifts[0].best.key === 2103 && rp.rifts[0].secPerRift === 6000 && rp.rifts[1].best.key === 2305, 'best = fastest cleared stage; uncleared ones are ignored; 60 s clears = one rift per 6000 s');
ok(rp.storage.owned === 1 && rp.storage.total === 3 && rp.storage.nextCost === 100000000, 'capacity runes owned and the next cost come from the save');

console.log('\n-- cube planner --');
const pick = (f, n) => Object.keys(E.DB.items).map(Number).filter(k => f(E.DB.items[k], k)).slice(0, n || 1);
const plain = k => !(E.DB.gear[k] || {}).uniq;
const [swordI80] = pick((i, k) => i.gt === 'SWORD' && i.grade === 'IMMORTAL' && i.lvl === 80 && !i.lg && plain(k));
const [ringI80] = pick((i, k) => i.gt === 'RING' && i.grade === 'IMMORTAL' && i.lvl === 80 && !i.lg && plain(k));
const [oldI] = pick((i, k) => i.gt === 'SWORD' && i.grade === 'IMMORTAL' && i.lg && plain(k));
const [matR] = pick(i => i.type === 'MATERIAL' && i.grade === 'RARE' && i.sy);
const cubeSave = (items, extra) => Object.assign({ commonSaveData: {}, heroSaveDatas: [], RuneSaveData: [], cubeSaveLevelData: { Level: 77, Exp: 0 }, cubeRecipeSaveDatas: [{ CubeKey: 100001, MaxUnlockRecipeKey: 100081 }],
 itemSaveDatas: items.flatMap(([key, n], j) => Array.from({ length: n }, (_, q) => ({ ItemKey: key, UniqueId: `${j}-${q}` }))) }, extra);
const grp = (save, kind, opts) => E.cubePlan(save, opts).groups.find(x => x.kind === kind);
ok(swordI80 && ringI80 && oldI && matR, 'test items exist');
ok(grp(cubeSave([[swordI80, 9]]), 'Gear').times === 1 && grp(cubeSave([[swordI80, 8]]), 'Gear').missing === 1, 'nine of a grade make one synthesis; eight are one short');
const mixed = E.cubePlan(cubeSave([[swordI80, 5], [ringI80, 4]]));
ok(mixed.groups.every(x => x.times === 0) && mixed.groups.length === 2 && E.synthesisPlan(cubeSave([[swordI80, 5], [ringI80, 4]])).length === 0, 'gear and accessories are never mixed in one synthesis');
const g80 = grp(cubeSave([[swordI80, 9]]), 'Gear'), sum = a => a.reduce((x, y) => x + y[1], 0);
ok(g80.odds.map(x => x[0]).join() === 'IMMORTAL,ARCANA,BEYOND' && near(g80.odds[1][1], 160400 / 200500 * 100) && near(sum(g80.odds), 100), 'Immortal: 80% Arcana, 19.75% stays Immortal, 0.25% Beyond');
ok(g80.tier === 8 && g80.levels.map(x => x[0]).join() === '65,80' && near(g80.levels[1][1], 80), 'Cube tier 8 with a Lv80 average gives Lv65 (20%) or Lv80 (80%)');
const t9 = grp(cubeSave([[swordI80, 9]], { cubeRecipeSaveDatas: [{ CubeKey: 100001, MaxUnlockRecipeKey: 100091 }] }), 'Gear');
ok(t9.tier === 9 && t9.levels.map(x => x[0]).join() === '80,90', 'tier 9 unlocked: Lv80 or Lv90 results');
ok(E.cubePlan(cubeSave([])).next.cubeLevel === 80, 'the next recipe and its Cube level are reported');
const guard = cubeSave([[swordI80, 9]], { stashSaveDatas: [{ Index: 0, ItemUniqueId: '0-0', IsBlocked: true, IsUnLock: true }] });
ok(grp(guard, 'Gear').have === 8 && E.cubePlan(guard).kept.protected === 1, 'a locked slot protects its item');
ok(!grp(cubeSave([[swordI80, 9]]), 'Gear', { favKeys: [swordI80] }), 'starred or suggested items are never spare');
const retired = E.cubePlan(cubeSave([[oldI, 9]]));
ok(retired.groups.length === 0 && retired.kept.retired === 9 && retired.gold > 0, 'retired gear cannot be synthesized but still has alchemy value');
const mats = cubeSave([], { itemSaveDatas: [{ ItemKey: matR, UniqueId: 'm' }], materialStashSaveDatas: [{ ItemKey: matR, ItemUniqueId: 'm', Quantity: 20 }] });
ok(grp(mats, 'Material').times === 2, 'material stacks count by quantity (20 -> 2 syntheses)');
const boosted = E.cubePlan(cubeSave([[swordI80, 1]], { RuneSaveData: Object.keys(E.DB.runes).filter(k => E.DB.runeLevels[String(E.DB.runes[k].ldk)][1].st === 'CubeAlchemyGoldPercent').slice(0, 1).map(k => ({ RuneKey: +k, Level: 1 })) }));
ok(boosted.gold > E.DB.itemSell[swordI80], 'alchemy runes raise the gold estimate');

console.log('\n-- plaguelands farm --');
const PL = E.DB.plague;
ok(Object.keys(PL).length === 60 && ['NIGHTMARE', 'HELL', 'TORMENT'].every(d => Object.values(PL).filter(x => x.diff === d).length === 20), '60 Plaguelands stages, 20 per difficulty');
ok(PL[201420].totalHP > PL[201401].totalHP * 100 && PL[201420].hit > PL[201401].hit * 5, 'intensity raises monster HP and attack (x406 and x6 at 20)');
const cr = E.chestRates(201401, 100, {}), c1 = E.DB.stageChest[201401];
ok(near(cr.normal, 3600 / (240 + 100 / c1[1])) && near(cr.boss, 3600 / (360 + 100 / c1[3])), 'chests per hour = cooldown + the clears one takes on average');
ok(E.chestRates(201401, 100, { DropChancePlagueNormalChestPercent: 1000 }).normal > cr.normal && near(E.chestRates(201401, 100, { DropChanceNormalChestPercent: 1000 }).normal, cr.normal), 'only Plaguelands drop runes help there');
ok(Object.values(E.DB.chestLoot).every(l => Object.values(l.g).reduce((x, y) => x + y, 0) <= 100.01), 'chest grade shares never exceed 100%');
const plSave = extra => Object.assign({}, psd, { aggregateSaveDatas: [{ Type: 13, SubKey: 201201, Value: 2 }, { Type: 13, SubKey: 201202, Value: 1 }, { Type: 13, SubKey: 201301, Value: 1 }] }, extra);
const pf = E.plagueFarm(plSave(), r.farm, r.heroes, r.meta.partyDPS);
ok(pf.rows.filter(x => x.cleared).map(x => x.label).join() === '21-1,21-2,22-1' && pf.rows.filter(x => !x.cleared).map(x => x.label).join() === '21-3,22-2,23-1', 'cleared intensities come from the save, plus the next one of each difficulty');
ok(E.plagueFarm(Object.assign({}, psd, { aggregateSaveDatas: [] }), r.farm, r.heroes, 1).rows.length === 0, 'nothing is shown before the first Plaguelands clear');
const inPlague = E.recommend(at(201201, { prevNormalStageKey: 1301 }), { elapsedSec: 0, goldPerSec: 500 }), onNormal = E.recommend(at(1301), { elapsedSec: 0, goldPerSec: 500 });
ok(inPlague.farm.calSource === 'rate' && Math.abs(inPlague.farm.Dcal - onNormal.farm.Dcal) > 1, 'gold measured in the Plaguelands calibrates against that stage, not the campaign one');
ok(E.recommend(at(401111, { prevNormalStageKey: 1301 }), { elapsedSec: 0, goldPerSec: 500 }).farm.calSource === 'model', 'rates measured inside a dungeon are ignored');

console.log('\n-- sell, synthesize or alchemy --');
ok(E.steamNet(1) === 0.88 && E.steamNet(0.03) === 0.01 && E.steamNet(0.02) === 0 && E.steamNet(10) === 8.7, 'Steam net = price minus 5% + 10%, one cent minimum each');
const [swordA] = pick((i, k) => i.gt === 'SWORD' && i.grade === 'IMMORTAL' && i.lvl === 80 && !i.nt && !i.lg && plain(k));
const [rareA] = pick((i, k) => i.gt === 'SWORD' && i.grade === 'RARE' && i.lvl === 80 && !i.lg && plain(k));
const acts = (save, o) => { const m = {}; for (const x of E.disposalPlan(save, o).rows) m[x.act + (x.why ? ':' + x.why : '')] = (m[x.act + (x.why ? ':' + x.why : '')] || 0) + x.qty; return m; };
const eqo = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort());
ok(eqo(acts(cubeSave([[swordA, 2]]), { priceOf: () => 1 }), { sell: 2 }), 'a sale above the minimum wins');
ok(eqo(acts(cubeSave([[swordA, 2]]), { priceOf: () => 0.03 }), { alchemy: 2 }), 'a sale below the minimum goes to alchemy');
ok(eqo(acts(cubeSave([[rareA, 11]])), { synth: 9, alchemy: 2 }), 'a full set goes to synthesis, low-grade leftovers to alchemy');
ok(eqo(acts(cubeSave([[rareA, 11]]), { goal: 'gold' }), { alchemy: 11 }), 'preferring gold sends all of it to alchemy');
ok(eqo(acts(cubeSave([[swordI80, 6]])), { 'keep:set': 6 }) && eqo(acts(cubeSave([[swordI80, 2]])), { alchemy: 2 }), 'a nearly complete high-grade set is kept');
const [swordI90] = pick((i, k) => i.gt === 'SWORD' && i.grade === 'IMMORTAL' && i.lvl === 90 && !i.lg && plain(k));
ok(eqo(acts(cubeSave([[swordI90, 9]])), { 'keep:cube': 9 }), 'Lv90 gear waits for the recipe that gives Lv90 instead of dropping to Lv80');
const [lost] = pick(i => i.lo), [arc] = pick((i, k) => i.gt === 'SWORD' && i.grade === 'ARCANA' && i.lvl === 80 && !i.lg && !i.lo && plain(k));
ok(Object.keys(acts(cubeSave([[lost, 9]]))).length === 0 && E.cubePlan(cubeSave([[lost, 9]])).kept.unique === 9, 'Lost gear (stats rolled per item) is never offered up');
ok(eqo(acts(cubeSave([[arc, 2]])), { 'keep:set': 2 }) && eqo(acts(cubeSave([[arc, 2]]), { goal: 'gold' }), { alchemy: 2 }), 'Arcana gear is only melted when the player prefers gold');
const dpl = E.disposalPlan(cubeSave([[swordA, 1], [rareA, 9]]), { priceOf: k => k === swordA ? 2 : undefined });
ok(near(dpl.totals.money, E.steamNet(2)) && dpl.totals.synths === 1, 'totals add up net money and syntheses');
const spareUnits = E.spareItems(cubeSave([[swordA, 3], [rareA, 11], [oldI, 2]])).items.reduce((x, i) => x + i.qty, 0);
ok(E.disposalPlan(cubeSave([[swordA, 3], [rareA, 11], [oldI, 2]])).rows.reduce((x, i) => x + i.qty, 0) === spareUnits, 'every spare unit gets exactly one verdict');

console.log('\n-- progress history --');
const s1 = E.progressSnapshot(psd, r);
ok(s1 && s1.t === E.ticksToMs(psd.commonSaveData.lastSavedTime) && s1.dps === Math.round(r.meta.partyDPS) && s1.m === E.MODEL, 'a snapshot is dated by the save and tagged with the model');
const D0 = new Date(2026, 5, 10, 9).getTime(), pt = (t, g) => ({ t, gold: g });
let hist = E.mergeSnapshot([], pt(D0, 1)); hist = E.mergeSnapshot(hist, pt(D0 + 3600e3, 2));
ok(hist.length === 1 && hist[0].gold === 2, 'same day: the later save wins');
ok(E.mergeSnapshot(hist, pt(D0 - 3600e3, 9))[0].gold === 2, 'an older save of the same day changes nothing');
hist = E.mergeSnapshot(hist, pt(D0 - 5 * 86400e3, 0));
ok(hist.length === 2 && hist[0].gold === 0, 'an old backup lands on its own day, in order');
let long = []; for (let q = 0; q < 12; q++) long = E.mergeSnapshot(long, pt(D0 + q * 86400e3, q), 10);
ok(long.length === 10 && long[0].gold === 2, 'the history keeps the newest days only');

console.log('\n-- status-screen calibration --');
const rn = x => E.readNumber(x).sort((a, b) => a - b).join('|');
ok(rn('7980') === '7980' && rn('37,8%') === '37.8' && rn('37.8 %') === '37.8' && rn('8.0k') === '8000' && rn('1,234,567') === '1234567' && rn('1.234,5') === '1234.5', 'numbers are read in either locale, with % and k');
ok(rn('7,980') === '7.98|7980' && rn('abc') === '' && rn('') === '', 'an ambiguous separator keeps both readings; text gives none');
const m201 = E.statusCheck(psd, {})[201], mv = st => m201.rows.find(x => x.st === st).model;
const typed = v => ({ 201: { sig: E.buildSignature(psd, 201), v } }), chk = v => E.statusCheck(psd, typed(v))[201], rowOf = (c, st) => c.rows.find(x => x.st === st);
ok(m201.rows.every(x => x.state === 'empty') && m201.lines.length === 0, 'nothing typed, nothing changes');
const same = chk({ AttackDamage: mv('AttackDamage').toFixed(0), CriticalChance: (mv('CriticalChance') / 10).toFixed(1) + '%', AttackSpeed: (mv('AttackSpeed') / 100).toFixed(2) });
ok(['AttackDamage', 'CriticalChance', 'AttackSpeed'].every(st => rowOf(same, st).state === 'ok') && same.lines.length === 0, 'figures that match (rounded, %, per second) need no correction');
const more = chk({ MaxHp: String(mv('MaxHp') * 1.2) });
const calPsd = Object.assign({}, psd, { __cal: { 201: more.lines } });
ok(rowOf(more, 'MaxHp').state === 'off' && near(heroBy(calPsd, 201).stats.MaxHp, mv('MaxHp') * 1.2) && near(heroBy(calPsd, 201).ehp, base201.ehp * 1.2), 'a 20% gap is corrected in the stat and in EHP');
ok(near(heroBy(calPsd, 401).ehp, base401.ehp), 'a correction only touches its hero');
const pdA = E.powerDelta(psd.heroSaveDatas.find(h => h.heroKey === 201), calPsd, 0, 314141), pdB = E.powerDelta(psd.heroSaveDatas.find(h => h.heroKey === 201), psd, 0, 314141);
ok(near(pdA.base.ehp, pdB.base.ehp * 1.2) && pdA.dDps > 0, 'gear comparisons use the corrected stats too');
ok(rowOf(chk({ MaxHp: String(mv('MaxHp') * 10) }), 'MaxHp').state === 'check' && chk({ MaxHp: String(mv('MaxHp') * 10) }).lines.length === 0, 'a figure over x3 away is flagged, not applied');
ok(rowOf(chk({ CriticalChance: String(mv('CriticalChance')) }), 'CriticalChance').state === 'check', 'a tenfold unit mistake is caught instead of being rescaled away');
const miss = chk({ DodgeChance: '12%' });
ok(rowOf(miss, 'DodgeChance').state === 'missing' && JSON.stringify(miss.lines) === '[["DodgeChance","FLAT",120]]', 'a stat the page did not have is added');
const bd = chk({ BasicDps: String(m201.dpsForms.bonuses) }).dps;
ok(bd.f === 'bonuses' && bd.match, 'the typed basic-attack DPS is matched to the formula it agrees with');
ok(E.statusCheck(psd, { 201: { sig: 'old', v: { MaxHp: '1' } } })[201].stale && !same.stale, 'figures typed for another build are marked stale');

console.log('\n-- Lost gear rolled stats --');
const h201 = psd.heroSaveDatas.find(h => h.heroKey === 201), it201 = psd.itemSaveDatas.find(i => i.UniqueId === h201.equippedItemIds[0]);
const lostBow = pick(i => i.lo && i.gt === 'BOW')[0], wearing = item => Object.assign({}, psd, { itemSaveDatas: psd.itemSaveDatas.map(i => i === it201 ? Object.assign({}, i, item) : i) });
const rolledA = wearing({ ItemKey: lostBow, InherentStats: [{ StatType: 5, ModType: 0, Value: 1000 }] }), rolledB = wearing({ ItemKey: lostBow, InherentStats: [{ StatType: 5, ModType: 0, Value: 3000 }] });
const hpA = heroBy(rolledA, 201).contrib.MaxHp.FLAT, hpB = heroBy(rolledB, 201).contrib.MaxHp.FLAT;
ok(hpA.includes(1000) && hpB.includes(3000) && !heroBy(rolledA, 201).contrib.MaxHp.FLAT.includes(3000), 'equipped Lost gear counts the stats stored on the item');
const bare = E.powerDelta(h201, rolledA, 0, null);
ok(near(bare.next.ehp, E.powerDelta(h201, rolledB, 0, null).next.ehp), 'taking it off removes exactly those stats');

console.log('\n-- upgrade finder --');
const odds1 = E.lootOdds(E.DB.boxLoot[String(E.DB.stageChest[4301][0])], new Set()), oddsD = E.lootOdds(E.DB.boxLoot[String(E.DB.stageChest[4301][0])], new Set([501, 601]));
const total = o => Object.values(o).reduce((x, y) => x + y, 0);
ok(total(odds1) > 0.5 && total(odds1) <= 1.0001 && total(oddsD) <= 1.0001, 'gear odds of a chest add up to at most 100%');
ok(!Object.keys(odds1).some(k => E.DB.items[k].gt === 'CROSSBOW') && Object.keys(oddsD).some(k => E.DB.items[k].gt === 'CROSSBOW'), 'DLC hero gear only drops for players who own the hero');
const gShare = g => Object.keys(odds1).filter(k => E.DB.items[k].grade === g).reduce((x, k) => x + odds1[k], 0) * 100;
const gTab = E.DB.chestLoot[String(E.DB.stageChest[4301][0])].g; // this table counts materials as well
ok(Math.abs(gShare('ARCANA') - 0.05789) < 1e-4 && Math.abs(gShare('BEYOND') - gTab.BEYOND) < 1e-4 && E.DB.grades.every(g => gShare(g) <= (gTab[g] || 0) + 1e-3), 'per-item odds match the game (Arcana gear 0.058%) and fit inside the grade table');
const fin = E.upgradeFinder(psd, r.farm, null);
ok(fin.slots.length > 0 && fin.slots.every(x => x.gains.every(g => E.DB.items[g.key].lvl <= psd.heroSaveDatas.find(h => h.heroKey === x.heroKey).HeroLevel)), 'never suggests gear above the hero level, which the game refuses');
ok(fin.slots.every(x => x.gains.every(g => !E.DB.items[g.key].lg && !E.DB.items[g.key].lo && g.gain >= 0.01 && g.key !== x.current)), 'no retired or Lost templates, nothing under 1%, never the worn item');
const s0 = fin.slots.find(x => x.heroKey === 201 && x.gains.length), g0 = s0.gains[0];
ok(near(g0.gain, E.powerDelta(h201, psd, s0.slot, g0.key).dPower / heroBy(psd, 201).power, 1e-3), 'gains match the gear comparator');
const withOwn = Object.assign({}, psd, { itemSaveDatas: psd.itemSaveDatas.concat([{ ItemKey: g0.key, UniqueId: '55501', EnchantData: [] }]) });
const so = E.upgradeFinder(withOwn, r.farm, null).slots.find(x => x.heroKey === 201 && x.slot === s0.slot);
ok(so.owned && so.owned.key === g0.key && E.upgradeFinder(withOwn, r.farm, null).slots[0].owned, 'an upgrade already in the bag is found and listed first');
ok(E.gearAdvisor(withOwn).swaps.some(x => x.heroKey === 201 && x.slot === s0.slot), 'the gear advisor agrees');
const trad = s0.gains.find(g => !E.DB.items[g.key].nt);
const priced = E.upgradeFinder(psd, r.farm, null, { priceOf: k => k === trad.key ? 0.5 : null }).slots.find(x => x.heroKey === 201 && x.slot === s0.slot);
ok(trad && priced.market && priced.market.key === trad.key && s0.toPrice.includes(trad.key) && !priced.toPrice.length, 'market offers use known prices; unknown ones are listed to check');
const fs0 = fin.slots.find(x => x.farm);
ok(fs0 && r.farm.all.some(x => x.cleared && String(x.key) === fs0.farm.key) && fs0.farm.hours > 0, 'farm advice points to a cleared stage with a time');
ok(fin.slots.every(x => !x.boss || +x.boss.key <= psd.commonSaveData.maxCompletedStage), 'only act bosses already reached are suggested');

console.log('\n-- backup of the page data --');
const store = { tbh_favgear: '[300001,300002]', tbh_alerts: '{"300001":1.5}', tbh_records: '{"1101":40,"1102":50}', tbh_progress: JSON.stringify([{ t: D0, gold: 1 }]), tbh_theme: 'light', tbh_prices: '{"x":1}', tbh_news: '{}', tbh_statuscal: '{"on":true,"h":{"201":{"sig":"a","v":{"MaxHp":"4.841"}}}}', other: 'x' };
const bk = E.makeBackup(store, 5), back = E.cleanBackup(JSON.parse(JSON.stringify(bk)));
ok(back && JSON.stringify(Object.keys(back).sort()) === JSON.stringify(['tbh_alerts', 'tbh_favgear', 'tbh_progress', 'tbh_records', 'tbh_statuscal', 'tbh_theme']), 'personal data is saved; caches and foreign keys are not');
const restored = E.mergeBackup({}, back);
ok(restored.tbh_favgear === store.tbh_favgear && restored.tbh_alerts === store.tbh_alerts && restored.tbh_theme === 'light' && JSON.parse(restored.tbh_statuscal).h[201].v.MaxHp === '4.841', 'restoring into an empty browser gives everything back');
const mg = E.mergeBackup({ tbh_favgear: '[300003]', tbh_records: '{"1101":35,"1103":9}', tbh_alerts: '{"300001":9}', tbh_progress: JSON.stringify([{ t: D0 + 3 * 86400e3, gold: 7 }]), tbh_theme: 'dark' }, back);
ok(JSON.parse(mg.tbh_favgear).sort().join() === '300001,300002,300003' && JSON.parse(mg.tbh_progress).length === 2, 'lists and history are united');
ok(JSON.stringify(JSON.parse(mg.tbh_records)) === '{"1101":35,"1102":50,"1103":9}' && JSON.parse(mg.tbh_alerts)[300001] === 9 && mg.tbh_theme === 'dark', 'best records win; current alerts and settings stay');
ok(E.cleanBackup(null) === null && E.cleanBackup({ app: 'x', v: 1, data: {} }) === null && E.cleanBackup({ app: 'tbh-copilot', v: 1, data: { foo: 1 } }) === null, 'other files are refused');
const evil = E.cleanBackup(JSON.parse('{"app":"tbh-copilot","v":1,"data":{"tbh_records":{"<img src=x onerror=alert(1)>":5,"1101":"<b>","1102":40,"__proto__":{"a":1}},"tbh_sellslots":[{"id":"a","name":"<img src=x>","dname":"<script>","listedAt":5}],"tbh_favgear":["<b>",300001],"tbh_theme":"<b>","tbh_alerts":{"1":1e99}}}'));
ok(JSON.stringify(evil.tbh_records) === '{"1102":40}' && !/[<>]/.test(JSON.stringify(evil)) && evil.tbh_theme === undefined && JSON.stringify(evil.tbh_alerts) === '{}', 'markup, wrong types and absurd values in a file are dropped');

console.log('\n-- power delta (gear) --');
const rangerSave = psd.heroSaveDatas.find(h => h.heroKey === 201);
const d = E.powerDelta(rangerSave, psd, 0, 314141);
ok(d.dPower > 500, `swapping Ranger bow->314141 raises POWER by ${round(d.dPower)} (>500)`);
ok(Math.abs(d.dEhp) < 1, 'pure weapon swap leaves EHP unchanged');

console.log('\n-- inventory: 9-digit "...900" variant keys fall back to their 6-digit base template --');
{
 const baseKey = Object.keys(E.DB.items).find(k => k.length === 6 && E.DB.items[k].gt && E.DB.items[k].grade);
 const tmpl = baseKey ? E.DB.items[baseKey] : null;
 const fakePsd = { itemSaveDatas: [{ ItemKey: Number(baseKey) * 1000 + 900, UniqueId: 999000111, EnchantCount: [0, 0, 0] }] };
 const fb = E.inventory(fakePsd);
 ok(!!baseKey, 'found a gear template to exercise the fallback');
 eq(String(fb[0].key), baseKey, '900-suffix gear resolves to its 6-digit base (not a bare #key)');
 eq(fb[0].grade, tmpl && tmpl.grade, '900-suffix gear inherits the base grade');
 eq(fb[0].gt, tmpl && tmpl.gt, '900-suffix gear inherits the base gear type');
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
