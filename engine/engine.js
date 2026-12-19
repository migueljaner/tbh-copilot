

;(function (g) {
 'use strict';
 const DB = (typeof g.TBH_DB !== 'undefined') ? g.TBH_DB
 : (typeof require !== 'undefined') ? require('./gamedata.js') : null;
 if (!DB) throw new Error('TBH_DB not loaded (include engine/gamedata.js before engine.js)');

 const PARAMS = {
 // From the decompiled binary via wiki/mechanics (HIGH confidence):
 MITIG_CAP: 0.75, MITIG_CAP_MELEE: 0.85, // armor reduction cap; melee heroes got 85% in 1.01.00
 ARMOR_PIERCE: 0.4,
 CRITDMG_DIVISOR: 1000,
 PERCENT_DIVISOR: 1000,
 BASIC_ATTACK_MULT: 1.9,
 OFFLINE_CAP_SECONDS: 28800,
 // Clear-time priors, empirically tuned against measured stage clears (2026-06; the
 // docs' first estimate was 1.2/2.0). Only the *ranking* depends weakly on them — live
 // calibration (clearSamples/clearSec) replaces them whenever the player has data.
 T_WAVE: 5.1, T_FIXED: 1.0,
 CLEAR_DUTY: 0.65, // fraction of wall-clock actually spent clearing; matches sustained rates
 CLEAR_CAP: 90, // soft kill-speed cap (s) so one-shot stages don't divide by ~0
 ALMOST_FREE_FRACTION: 0.1, // a rune is "almost free" if it costs <=10% of the gold balance
 SKIP_COST: 1e6, // mega-priced rune nodes are "skip" — but only while the player can't afford them
 SAFE_DANGER: 0.6, DANGER_TOL: 1.15, // survival-margin bands (comfortable / tight)
 SKILL_SCALE: 1.0, // labeled estimate: active-skill damage assumed proportional to AD
 SLOT_TYPES: [null, null, 'HELMET', 'ARMOR', 'GLOVES', 'BOOTS', 'AMULET', 'EARING', 'RING', 'BRACER'],
 };
 const GOLD_KEY = 100001;
 // Rune keys that grant OfflineReward{Gold,Exp}Percent / unlock offline rewards, from
 // data/wiki/runes.json. test.cjs asserts they exist in the DB and grant exactly these
 // stats, so a game update that renumbers runes fails loudly instead of summing zeros.
 const OFFLINE_GOLD_RUNES = [110011, 15002, 180201, 180401];
 const OFFLINE_EXP_RUNES = [110012, 150021, 180301, 180501];
 const OFFLINE_UNLOCK_RUNE = 11001;
 const BASE_STATS = ['AttackDamage','AttackSpeed','CastSpeed','CriticalChance','CriticalDamage','MaxHp','Armor','MovementSpeed','CooldownReduction'];
 const RUNE_MAP = {
 AllHeroAttackDamage: ['AttackDamage','FLAT'], AllHeroAttackDamagePercent: ['AttackDamage','ADDITIVE'],
 AllHeroAttackSpeed: ['AttackSpeed','ADDITIVE'], AllHeroArmor: ['Armor','FLAT'],
 AllHeroArmorPercent: ['Armor','ADDITIVE'], AllHeroMoveSpeed: ['MovementSpeed','ADDITIVE'],
 };

 function parseSave(raw) {
 const fixed = String(raw).replace(/([:\[,])(\s*)(\d{16,})(?=\s*[,\]}])/g, (m, p, sp, num) => p + sp + '"' + num + '"');
 return JSON.parse(fixed);
 }

 const gold = psd => { const c = (psd.currenySaveDatas||[]).find(x => x.Key === GOLD_KEY); return c ? c.Quantity : 0; };
 const party = psd => ((psd.commonSaveData||{}).arrangedHeroKey || []).filter(k => k != null && Number(k) > 0);
 const heroSaveMap = psd => Object.fromEntries((psd.heroSaveDatas||[]).map(h => [h.heroKey, h]));
 const itemSaveMap = psd => Object.fromEntries((psd.itemSaveDatas||[]).map(it => [it.UniqueId, it]));
 const maxPartyLevel = psd => { const m = heroSaveMap(psd); return Math.max(1, ...party(psd).map(k => (m[k]||{}).HeroLevel||1)); };

 function runeContrib(psd) {
 const out = {};
 for (const rs of psd.RuneSaveData || []) {
 if (!rs.Level || rs.Level <= 0) continue;
 const rd = DB.runes[rs.RuneKey]; if (!rd) continue;
 const rl = DB.runeLevels[rd.ldk]; if (!rl) continue;
 for (let L = 1; L <= rs.Level; L++) { const row = rl[L]; if (row) out[row.st] = (out[row.st]||0) + (row.v||0); }
 }
 return out;
 }

 // item = the save's instance, when there is one: Lost gear stores its own rolled inherent stats
 function gearStatLines(gearKey, item) {
 const gr = DB.gear[gearKey]; if (!gr) return [];
 const idb = DB.items[gearKey];
 const gt = idb ? DB.gearTypes[idb.gt] : null;
 const out = [];
 if (gt && gt.b1s && gr.b1 != null) out.push([gt.b1s, gt.b1m, gr.b1]);
 if (gt && gt.b2s && gr.b2 != null) out.push([gt.b2s, gt.b2m, gr.b2]);
 const rolled = item && Array.isArray(item.InherentStats) ? item.InherentStats.filter(i => i && i.Value && STAT_TYPES[i.StatType]) : [];
 if (rolled.length) for (const i of rolled) out.push([STAT_TYPES[i.StatType], MOD_TYPES[i.ModType] || 'FLAT', i.Value]);
 else for (const [st, mt, v] of gr.inh || []) out.push([st, mt, v]);
 return out;
 }

 function collect(heroSave, psd, runeStats) {
 const c = {};
 const add = (st, mt, v) => { (c[st] = c[st] || {})[mt] = (c[st][mt] || []); c[st][mt].push(v); };
 const hero = DB.heroes[heroSave.heroKey] || {};
 for (const st of BASE_STATS) add(st, 'FLAT', hero[st] || 0);
 const ism = itemSaveMap(psd);
 for (const uid of heroSave.equippedItemIds || []) {
 if (!uid) continue;
 const si = ism[uid]; if (!si) continue;
 for (const [st, mt, v] of gearStatLines(si.ItemKey, si)) add(st, mt, v);

 for (const e of si.EnchantData || []) {
 if (e && e.StatModKey) { const sm = DB.statMods[`${e.StatModKey}:${e.Tier}`]; if (sm) add(sm.st, sm.mt, e.Value || 0); }
 }
 }
 for (const a of psd.attributeSaveDatas || []) {
 if (!a.Level || a.Level <= 0) continue;
 const node = DB.attributes[a.Key];
 if (!node || node.hero !== heroSave.heroKey || node.atype !== 'PASSIVESKILL') continue;
 const p = DB.passives[node.val]; if (p) add(p.st, p.mt, p.v * a.Level);
 }
 for (const [rst, val] of Object.entries(runeStats || {})) {
 if (RUNE_MAP[rst] && val) add(RUNE_MAP[rst][0], RUNE_MAP[rst][1], val);
 }
 // slotted relics and reliquaries apply to every party member (1.3.0 notes)
 for (const [st, mt, v] of relicStatLines(psd, ism)) add(st, mt, v);
 // corrections from the player's own status screen (see statusCheck)
 for (const [st, mt, v] of ((psd.__cal || {})[heroSave.heroKey] || [])) add(st, mt, v);
 return c;
 }

 // Reliquaries store their rolled stats as the game's own StatType / ModType enum numbers.
 const STAT_TYPES = { 1: 'AttackDamage', 2: 'AttackSpeed', 3: 'CriticalChance', 4: 'CriticalDamage', 5: 'MaxHp', 6: 'Armor', 7: 'MovementSpeed',
 8: 'AreaOfEffect', 9: 'BaseAttackCountReduction', 18: 'MaxDodgeChance', 19: 'MaxBlockChance', 59: 'AddAllSkillLevel', 10: 'CooldownReduction', 12: 'FireResistance', 13: 'ColdResistance', 14: 'LightningResistance', 15: 'ChaosResistance',
 16: 'DodgeChance', 17: 'BlockChance', 20: 'Multistrike', 21: 'HpLeech', 22: 'ProjectileCount', 23: 'HpRegenPerSec', 24: 'PhysicalDamagePercent',
 25: 'FireDamagePercent', 26: 'ColdDamagePercent', 27: 'LightningDamagePercent', 28: 'ChaosDamagePercent', 33: 'AddHpPerHit', 34: 'DamageReduction',
 40: 'DamageAbsorption', 47: 'IncreaseExpAmount', 49: 'CastSpeed', 50: 'SkillHealIncrease', 51: 'SkillDurationIncrease', 52: 'AllElementalResistance',
 53: 'IncreaseProjectileDamage', 54: 'IncreaseMeleeDamage', 55: 'IncreaseAreaOfEffectDamage', 56: 'IncreaseSummonDamage', 58: 'AddHpPerKill',
 60: 'ElementalBlockChance', 61: 'ElementalDodgeChance', 66: 'AttackAndCastSpeed', 74: 'GoldAmount' };
 const MOD_TYPES = ['FLAT', 'ADDITIVE', 'MULTIPLICATIVE'];
 // The rolled stats of one relic or reliquary instance: [[stat, mod, value], ...]
 function relicItemStats(item) {
 const rd = item && item.RelicData, out = []; if (!rd) return out;
 const sm = rd.StatModKey ? DB.statMods[`${rd.StatModKey}:${rd.StatTier}`] : null;
 if (sm && rd.Value) out.push([sm.st, sm.mt, rd.Value]);
 for (const i of rd.InherentStats || []) if (STAT_TYPES[i.StatType] && MOD_TYPES[i.ModType] && i.Value) out.push([STAT_TYPES[i.StatType], MOD_TYPES[i.ModType], i.Value]);
 return out;
 }
 function relicStatLines(psd, ism) {
 const uids = relicUids(psd); if (!uids.length) return [];
 ism = ism || itemSaveMap(psd);
 const out = [];
 for (const u of uids) for (const [st, mt, v] of relicItemStats(ism[u])) {
 if (st === 'AttackAndCastSpeed') out.push(['AttackSpeed', mt, v], ['CastSpeed', mt, v]); else out.push([st, mt, v]);
 }
 return out;
 }

 // Percentages are stored x10 (33.6% = 336), so they divide by PERCENT_DIVISOR. These stats have
 // no base value for an ADDITIVE line to scale: "30% Increased Projectile Damage" is the stat.
 const PURE_PERCENT = /^Increase|^Skill(Duration|Heal)Increase$|DamagePercent$/;
 function aggregate(c) {
 const out = {};
 for (const [st, mods] of Object.entries(c)) {
 const flat = (mods.FLAT || []).reduce((a, b) => a + b, 0);
 const add = (mods.ADDITIVE || []).reduce((a, b) => a + b, 0);
 let mult = 1; for (const v of mods.MULTIPLICATIVE || []) mult *= (1 + v / PARAMS.PERCENT_DIVISOR);
 out[st] = (PURE_PERCENT.test(st) ? flat + add : flat * (1 + add / PARAMS.PERCENT_DIVISOR)) * mult;
 }
 return out;
 }

 const atkPerSec = s => (s.AttackSpeed || 0) / 100;
 const critChance = s => Math.min((s.CriticalChance || 0) / PARAMS.PERCENT_DIVISOR, 1);
 const critMult = s => (s.CriticalDamage || 0) / PARAMS.CRITDMG_DIVISOR;
 const avgHit = s => (s.AttackDamage || 0) * (1 - critChance(s) + critChance(s) * critMult(s));

 const DELIVERY = { Knight: 'Melee', Slayer: 'Melee', Ranger: 'Projectile', Hunter: 'Projectile', Sorcerer: 'AOE', Priest: 'AOE' };
 const INC_KEY = { Melee: 'IncreaseMeleeDamage', Projectile: 'IncreaseProjectileDamage', AOE: 'IncreaseAreaOfEffectDamage', Summon: 'IncreaseSummonDamage' };
 const ELEM_KEY = { Physical: 'PhysicalDamagePercent', Fire: 'FireDamagePercent', Cold: 'ColdDamagePercent', Lightning: 'LightningDamagePercent', Chaos: 'ChaosDamagePercent' };
 const deliveryOf = heroKey => DELIVERY[(DB.heroes[String(heroKey)] || {}).cls] || 'Melee';

 const autoElementOf = heroKey => { const bk = (DB.heroes[String(heroKey)] || {}).skillKey; const bs = bk && DB.skills[String(bk)]; return (bs && (bs.dmgType || bs.DamageType)) || 'Physical'; };

 function dmgMult(s, delivery, element) {
 const elemPct = s[ELEM_KEY[element] || 'PhysicalDamagePercent'] || 0;
 const P = PARAMS.PERCENT_DIVISOR;
 return (1 + (s.Multistrike || 0) / 100) * (1 + (s[INC_KEY[delivery]] || 0) / P) * (1 + elemPct / P);
 }
 const dps = s => avgHit(s) * atkPerSec(s) * PARAMS.BASIC_ATTACK_MULT;
 const dpsOf = (s, delivery, element) => dps(s) * dmgMult(s, delivery, element);
 // The farm/survival math only knows campaign stages. While the player is elsewhere (Plaguelands,
 // a dungeon, a rift), use the last campaign stage the save remembers.
 function campaignKey(psd) {
 const cs = psd.commonSaveData || {};
 return String(DB.stages[String(cs.currentStageKey)] || !DB.stages[String(cs.prevNormalStageKey)] ? cs.currentStageKey : cs.prevNormalStageKey);
 }
 const refStageLevel = psd => (DB.stages[campaignKey(psd)] || {}).lvl || 1;
 const refDamage = psd => ((DB.stageThreat||{})[campaignKey(psd)] || {}).hit || 0;
 const mitigCap = heroKey => (DB.heroes[String(heroKey)] || {}).melee ? PARAMS.MITIG_CAP_MELEE : PARAMS.MITIG_CAP;
 function mitigation(armor, stageLevel, damage, cap) {
 stageLevel = stageLevel || 1; damage = damage || 0;
 const a = armor || 0, T = 14 * stageLevel + 12;
 const denom = a * a + T * (a + PARAMS.ARMOR_PIERCE * damage);
 const red = denom > 0 ? (a * a) / denom : 0;
 return Math.min(red, cap || PARAMS.MITIG_CAP);
 }
 function mitigMult(s, sl, dmg, cap) {
 const P = PARAMS.PERCENT_DIVISOR;
 const dodge = Math.min(s.DodgeChance || 0, 750 + (s.MaxDodgeChance || 0)) / P;
 const block = Math.min(s.BlockChance || 0, 750 + (s.MaxBlockChance || 0)) / P;
 const armorRed = mitigation(s.Armor || 0, sl, dmg, cap);
 const dr = Math.min(s.DamageReduction || 0, 900) / P;
 return Math.max(0.01, (1 - dodge) * (1 - block * 0.5) * (1 - armorRed) * (1 - dr));
 }
 const ehp = (s, sl, dmg, cap) => (s.MaxHp || 0) / mitigMult(s, sl, dmg, cap);
 const power = (s, sl, dmg, delivery) => Math.sqrt(Math.max(0, dpsOf(s, delivery)) * Math.max(0, ehp(s, sl, dmg)));

 const DELIVERY_STR = { Melee: 'Melee', Projectile: 'Projectile', AOE: 'AOE', Summon: 'Summon' };
 function skillLevelOf(heroSave, psd, skillKey) {
 let lvl = 1; const alloc = {}; for (const a of psd.attributeSaveDatas || []) alloc[a.Key] = a.Level;
 for (const [ak, node] of Object.entries(DB.attributes)) if (node.hero === heroSave.heroKey && node.atype === 'ACTIVESKILL' && node.val === skillKey) lvl += alloc[ak] || 0;
 return lvl;
 }
 function skillDpsEst(heroSave, psd, stats) {
 const AD = stats.AttackDamage || 0, defD = deliveryOf(heroSave.heroKey);
 const cc = critChance(stats), critF = 1 - cc + cc * critMult(stats), cdr = (stats.CooldownReduction || 0) / PARAMS.PERCENT_DIVISOR;
 let total = 0;
 for (const sk of heroSave.equippedSKillKey || []) {
 if (sk <= 0) continue; const s = DB.skills[String(sk)];
 if (!s || s.slot !== 'SKILL' || s.act !== 'COOLDOWN' || !(s.cd > 0)) continue;
 const lvls = DB.skillLevels[String(s.lvlKey)]; if (!lvls) continue;
 const lvl = skillLevelOf(heroSave, psd, sk);
 const val = lvls[String(lvl)] || lvls[String(Object.keys(lvls).length)] || 0;
 const del = (s.delivery && DELIVERY_STR[String(s.delivery).split(',')[0].trim()]) || defD;
 total += ((val / 1000) * AD * critF * dmgMult(stats, del, s.dmgType || s.DamageType)) / (s.cd / Math.max(0.1, 1 - cdr));
 }
 return total;
 }

 function effDpsOf(heroSave, psd, s, delivery) { return dpsOf(s, delivery, autoElementOf(heroSave.heroKey)) + skillDpsEst(heroSave, psd, s) * (PARAMS.SKILL_SCALE || 1); }
 function effPower(heroSave, psd, s, sl, dmg, delivery) { return Math.sqrt(Math.max(0, effDpsOf(heroSave, psd, s, delivery)) * Math.max(0, ehp(s, sl, dmg, mitigCap(heroSave.heroKey)))); }

 function heroStats(heroSave, psd, runeStats, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const dmg = refDamage(psd), delivery = deliveryOf(heroSave.heroKey);
 const c = collect(heroSave, psd, runeStats || runeContrib(psd));
 const s = aggregate(c);

 const autoDps = dpsOf(s, delivery, autoElementOf(heroSave.heroKey));
 const skillDps = skillDpsEst(heroSave, psd, s) * (PARAMS.SKILL_SCALE || 1);
 const effDps = autoDps + skillDps;
 const eHp = ehp(s, stageLevel, dmg, mitigCap(heroSave.heroKey));
 return { heroKey: heroSave.heroKey, cls: (DB.heroes[heroSave.heroKey]||{}).cls, level: heroSave.HeroLevel,
 stats: s, dps: effDps, autoDps, skillDpsEst: skillDps,
 ehp: eHp, power: Math.sqrt(Math.max(0, effDps) * Math.max(0, eHp)),
 delivery, contrib: c, stageLevel };
 }

 function powerDelta(heroSave, psd, slot, newGearKey, runeStats, stageLevel, known) {
 stageLevel = stageLevel || refStageLevel(psd);
 const dmg = refDamage(psd), delivery = deliveryOf(heroSave.heroKey);
 runeStats = runeStats || runeContrib(psd);
 // known = { base, ism }: lets a caller comparing many items for one hero compute them once
 const base = known ? known.base : heroStats(heroSave, psd, runeStats, stageLevel);
 const ism = known ? known.ism : itemSaveMap(psd);
 const oldUid = (heroSave.equippedItemIds || [])[slot];
 const oldKey = oldUid ? (ism[oldUid] || {}).ItemKey : null;

 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [mt, arr] of Object.entries(mods)) c[st][mt] = arr.slice(); }
 const rm = (st, mt, v) => { if (c[st] && c[st][mt]) { const i = c[st][mt].indexOf(v); if (i >= 0) c[st][mt].splice(i, 1); } };
 if (oldKey) for (const [st, mt, v] of gearStatLines(oldKey, ism[oldUid])) rm(st, mt, v);
 const newItem = newGearKey && typeof newGearKey === 'object' ? newGearKey : null; // a key, or an owned instance
 if (newGearKey) for (const [st, mt, v] of gearStatLines(newItem ? newItem.ItemKey : newGearKey, newItem)) { (c[st] = c[st]||{})[mt] = (c[st][mt]||[]); c[st][mt].push(v); }
 const s2 = aggregate(c);
 const next = { dps: effDpsOf(heroSave, psd, s2, delivery), ehp: ehp(s2, stageLevel, dmg, mitigCap(heroSave.heroKey)), power: effPower(heroSave, psd, s2, stageLevel, dmg, delivery) };
 return { base: { dps: base.dps, ehp: base.ehp, power: base.power },
 next, dPower: next.power - base.power, dDps: next.dps - base.dps, dEhp: next.ehp - base.ehp };
 }

 const cumXP = (() => { const cum = [0]; for (let i = 0; i < DB.levels.length; i++) cum.push(cum[i] + (DB.levels[i]||0)); return cum; })();
 function expToNext(level, heroExp) { const inc = DB.levels[level-1] || 0; return Math.max(0, inc - (heroExp||0)); }
 function partyExp(psd) { const hsm = heroSaveMap(psd); let t = 0; for (const k of party(psd)) { const h = hsm[k]; if (h) t += (cumXP[(h.HeroLevel||1)-1]||0) + (h.HeroExp||0); } return t; }
 function aggVal(psd, type, sub) { const a = (psd.aggregateSaveDatas||[]).find(x => x.Type === type && x.SubKey === sub); return a ? a.Value : null; }
 function totalClears(psd) { return aggVal(psd, 15, 0); }
 function levelInfo(heroSave, eps) {
 const L = heroSave.HeroLevel || 1, cap = 100, maxed = L >= cap;
 const need = maxed ? 0 : expToNext(L, heroSave.HeroExp || 0);
 const incr = DB.levels[L-1] || 0;
 return { heroKey: heroSave.heroKey, level: L, cap, heroExp: heroSave.HeroExp || 0,
 expToNext: Math.round(need), pct: maxed ? 1 : (incr ? Math.min(1, (heroSave.HeroExp||0) / incr) : 1),
 ap: heroSave.AbilityPoint || 0, etaSec: (maxed || !(eps > 0)) ? null : need / eps };
 }

 const stageLevelOf = key => (DB.stages[key] || {}).lvl;
 function stageUnlocked(key, maxCompleted) {
 const ord = DB.stageOrder, iMax = ord.indexOf(Number(maxCompleted));
 const iS = ord.indexOf(Number(key));
 if (iS < 0) return false;
 return iMax < 0 ? true : iS <= iMax + 1;
 }
 function clearTime(s, D) { return (s.totalHP / Math.max(1, D)) + PARAMS.T_WAVE * s.waves + PARAMS.T_FIXED; }
 // EXP falloff when over-leveled for a stage: logistic curve centered 8 levels above the
 // stage, slope 2/3 per level. Both values were hand-fit to observed sustained EXP rates
 // (see the 2026-06 EXP-rate validation); clamped to [0.01, 1].
 function fitFactor(partyLevel, stageLvl) {
 return Math.min(1, Math.max(0.01, 1 / (1 + Math.exp((partyLevel - stageLvl - 8) * (2 / 3)))));
 }
 function projectLevel(startLevel, startExp, expPerSec, stageLvl, hours) {
 if (!(expPerSec > 0)) return startLevel;
 const f0 = fitFactor(startLevel, stageLvl) || 1e-6;
 let L = startLevel, eil = startExp || 0, t = 0; const cap = hours * 3600;
 while (t < cap) {
 const rate = expPerSec * fitFactor(L, stageLvl) / f0;
 if (!(rate > 0)) break;
 const inc = DB.levels[L - 1]; if (!inc) break;
 const tl = (inc - eil) / rate;
 if (t + tl <= cap) { t += tl; L++; eil = 0; if (L > 200) break; }
 else { eil += rate * (cap - t); t = cap; }
 }
 return L + (DB.levels[L - 1] ? eil / DB.levels[L - 1] : 0);
 }
 function farmBonuses(psd) {
 const rc = runeContrib(psd);
 return { goldMult: 1 + (rc.IncreaseGoldAmount || 0) / PARAMS.PERCENT_DIVISOR,
 expMult: 1 + (rc.IncreaseExpAmount || 0) / PARAMS.PERCENT_DIVISOR };
 }
 function fitClearModel(samples) {
 const pts = (samples || []).filter(s => s && s.clearSec > 0 && s.hp > 0 && s.waves > 0);
 if (pts.length < 2) return null;
 let Sww = 0, Swh = 0, Shh = 0, Swy = 0, Shy = 0;
 for (const s of pts) { const w = s.waves, h = s.hp, y = s.clearSec - PARAMS.T_FIXED; Sww += w*w; Swh += w*h; Shh += h*h; Swy += w*y; Shy += h*y; }
 const det = Sww * Shh - Swh * Swh;
 if (Math.abs(det) > 1e-9) {
 const tWave = (Swy * Shh - Shy * Swh) / det, invD = (Sww * Shy - Swh * Swy) / det;
 if (invD > 1e-12 && tWave >= 0) return { tWave, D: 1 / invD, n: pts.length };
 }
 if (Shh > 1e-9) { const invD0 = Shy / Shh; if (invD0 > 1e-12) return { tWave: 0, D: 1 / invD0, n: pts.length }; }
 return null;
 }
 function stageRates(s, t, goldMult, expMult, fit) {
 fit = fit == null ? 1 : fit;
 return { clearTime: t, fit, goldPerSec: s.gold * (goldMult || 1) / t, expPerSec: s.exp * fit * (expMult || 1) / t };
 }

 const playedStage = psd => { const k = String((psd.commonSaveData || {}).currentStageKey); return DB.stages[k] || (DB.plague || {})[k] || null; };

 // Chests per hour on a stage. A chest can drop again only after its cooldown, then takes on
 // average clearTime / p more, p being the drops expected per clear (runes included).
 function chestRates(stageKey, clearSec, rc) {
 const c = (DB.stageChest || {})[String(stageKey)]; if (!c || !(clearSec > 0)) return null;
 const cd = (DB.chestCd || {})[String(stageKey)] || [], P = PARAMS.PERCENT_DIVISOR, pl = DB.plague[String(stageKey)] ? 'Plague' : '';
 const per = (p, wait, rune) => { const q = p * (1 + (rc[`DropChance${pl}${rune}ChestPercent`] || 0) / P); return q > 0 ? 3600 / ((wait || 0) + clearSec / q) : 0; };
 const n = per(c[1], cd[0], 'Normal'), b = per(c[3], cd[1], 'StageBoss');
 const top = DB.grades.slice(DB.grades.indexOf('ARCANA')), share = box => top.reduce((a, g) => a + ((DB.chestLoot[String(box)] || { g: {} }).g[g] || 0), 0) / 100;
 const rel = box => ((DB.chestLoot[String(box)] || {}).rel || 0) / 100;
 return { normal: n, boss: b, total: n + b, highPerHour: n * share(c[0]) + b * share(c[2]), relicPerHour: n * rel(c[0]) + b * rel(c[2]) };
 }

 // ── Plaguelands farm ──────────────────────────────────────────────────────
 // Ranks the intensities cleared so far (the save counts clears per stage) plus the next one,
 // with the same clear model as the campaign. Monster HP and attack include the intensity bonus.
 // The save does not expose Contamination, so how long a stay can last is not modeled.
 function plagueFarm(psd, farm, heroes, D) {
 const clears = {};
 for (const a of (psd && psd.aggregateSaveDatas) || []) if (a.Type === 13 && DB.plague[String(a.SubKey)]) clears[a.SubKey] = Math.max(clears[a.SubKey] || 0, a.Value || 0);
 const rc = runeContrib(psd), rows = [], order = ['NIGHTMARE', 'HELL', 'TORMENT'];
 const ct = s => (PARAMS.T_FIXED + farm.tWave * s.waves + s.totalHP / Math.max(1, farm.Dcal)) * (farm.dutyMul || 1);
 const mk = (key, s, extra) => { const t = ct(s), r = stageRates(s, t, farm.goldMult, farm.expMult, fitFactor(farm.partyLevel, s.lvl));
 return Object.assign({ key: String(key), label: s.label, lvl: s.lvl, diff: s.diff, clearTime: t, goldPerHour: r.goldPerSec * 3600, expPerHour: r.expPerSec * 3600, chests: chestRates(key, t, rc) }, extra); };
 let prevDiffOpen = true;
 for (const d of order) {
 const all = Object.keys(DB.plague).filter(k => DB.plague[k].diff === d).sort((a, b) => a - b);
 const done = all.filter(k => clears[k] > 0), last = done[done.length - 1];
 for (const k of done) rows.push(mk(k, DB.plague[k], { cleared: true, clears: clears[k] }));
 const next = last ? all[all.indexOf(last) + 1] : (prevDiffOpen && rows.length ? all[0] : null);
 if (next) { const sv = heroes && heroes.length ? survival(psd, heroes, D, next, last || null) : null; rows.push(mk(next, DB.plague[next], { cleared: false, clears: 0, rating: last && sv ? sv.rating : null })); }
 prevDiffOpen = done.length > 0;
 }
 const ok = rows.filter(r => r.cleared), top = f => ok.slice().sort((a, b) => f(b) - f(a))[0] || null;
 const camp = farm.recommend ? mk(farm.recommend.key, DB.stages[String(farm.recommend.key)], { cleared: true, campaign: true }) : null;
 return { rows, campaign: camp, bestGold: top(r => r.goldPerHour), bestExp: top(r => r.expPerHour), bestLoot: top(r => r.chests ? r.chests.highPerHour : 0) };
 }

 function bestFarm(psd, D, opts) {
 opts = opts || {};
 const stat = farmBonuses(psd);
 const partyLevel = maxPartyLevel(psd);
 const partySize = Math.max(1, party(psd).length);
 const maxC = psd.commonSaveData.maxCompletedStage, curKey = campaignKey(psd);
 const ord = DB.stageOrder;
 const idxOf = k => ord.indexOf(Number(k));
 let idxMax = idxOf(maxC) - 1;
 if (idxMax < 0) idxMax = idxOf(curKey);
 // measured rates describe the stage being played, which may be a Plaguelands one; anywhere else
 // (dungeon, rift, act boss) they say nothing about farming, so they are ignored
 const curStage = playedStage(psd);
 if (!curStage) opts = Object.assign({}, opts, { measuredGoldPerSec: null, measuredExpPerSec: null, measuredClearSec: null });

 let Dcal = Math.max(1, D), tWave = PARAMS.T_WAVE, calibrated = false, calSource = 'model';
 let goldMult = stat.goldMult, expMult = stat.expMult;
 const mgps = opts.measuredGoldPerSec, meps = opts.measuredExpPerSec, mcs = opts.measuredClearSec;
 const fitM = fitClearModel(opts.clearSamples);
 const ovh = w => tWave * w + PARAMS.T_FIXED;
 if (fitM) {
 tWave = fitM.tWave; Dcal = fitM.D; calibrated = true; calSource = 'fit';
 } else if (mcs && curStage && curStage.totalHP > 0 && mcs > ovh(curStage.waves)) {
 Dcal = curStage.totalHP / Math.max(0.5, mcs - ovh(curStage.waves)); calibrated = true; calSource = 'clears';
 } else if (mgps && mgps > 0 && curStage && curStage.gold > 0) {
 const mct = (curStage.gold * goldMult) / mgps;
 Dcal = curStage.totalHP / Math.max(0.1, mct - ovh(curStage.waves)); calibrated = true; calSource = 'rate';
 }
 const dutyMul = (calSource === 'fit' || calSource === 'clears') ? 1 / PARAMS.CLEAR_DUTY : 1;
 const ct = s => (PARAMS.T_FIXED + tWave * s.waves + s.totalHP / Dcal) * dutyMul;
 if (calibrated && curStage) {
 const cc = ct(curStage);
 if (mgps > 0 && curStage.gold > 0) goldMult = (mgps * cc) / curStage.gold;
 if (meps > 0 && curStage.exp > 0) { const cf = Math.max(0.01, fitFactor(partyLevel, curStage.lvl)); expMult = (meps / partySize * cc) / (curStage.exp * cf); }
 }
 const rows = [];
 for (const [key, s] of Object.entries(DB.stages)) {
 const iS = idxOf(key);
 const unlocked = iS >= 0 && (idxMax < 0 || iS <= idxMax + 1);
 if (!unlocked) continue;
 const fit = fitFactor(partyLevel, s.lvl);
 const r = stageRates(s, ct(s), goldMult, expMult, fit);
 rows.push({ key, label: s.label, lvl: s.lvl, diff: s.diff, idx: iS, gold: s.gold, exp: s.exp,
 goldPerSec: r.goldPerSec, expPerSec: r.expPerSec, clearTime: r.clearTime, fit: r.fit,
 goldPerHour: r.goldPerSec * 3600, expPerHour: r.expPerSec * 3600,
 expDensity: s.totalHP ? s.exp / s.totalHP : 0, goldDensity: s.totalHP ? s.gold / s.totalHP : 0,
 totalHP: s.totalHP, waves: s.waves,
 cleared: idxMax < 0 || iS <= idxMax });
 }
 rows.sort((a, b) => a.idx - b.idx);
 const current = rows.find(r => r.key === curKey) || null;
 const frontier = rows.length ? rows[rows.length - 1] : null;
 const push = (frontier && (idxMax < 0 || frontier.idx > idxMax)) ? frontier : null;

 const minLvl = current ? current.lvl : 0;
 const farmable = rows.filter(r => (r.cleared && r.lvl >= minLvl) || (current && r.key === current.key));
 const pool = farmable.length ? farmable : rows;
 const bestGold = pool.slice().sort((a, b) => b.goldPerSec - a.goldPerSec)[0] || null;
 const bestExp = pool.slice().sort((a, b) => b.expPerSec - a.expPerSec)[0] || null;
 const recommend = bestGold;
 const onBest = !!(current && recommend && recommend.key === current.key);
 const stagesMeasured = fitM ? fitM.n : (calSource === 'clears' ? 1 : 0);
 return { current, recommend, frontier, push, onBest, calibrated, calSource, Dcal, tWave, goldMult, expMult, dutyMul, partyLevel, stagesMeasured,
 goldBonusPct: Math.round((goldMult - 1) * 100), expBonusPct: Math.round((expMult - 1) * 100),
 goldOptimal: bestGold, expOptimal: bestExp, bestGold, bestExp, all: rows };
 }

 function offlineBonuses(psd) {
 let g_ = 0, e_ = 0;
 const rs = Object.fromEntries((psd.RuneSaveData||[]).map(r => [r.RuneKey, r.Level]));
 const sum = (keys, st) => { let v = 0; for (const k of keys) { const lv = rs[k]||0; const rd = DB.runes[k]; if (!lv||!rd) continue; const rl = DB.runeLevels[rd.ldk]; for (let L=1;L<=lv;L++){ const row=rl&&rl[L]; if(row&&row.st===st) v+=row.v||0; } } return v; };
 g_ = sum(OFFLINE_GOLD_RUNES, 'OfflineRewardGoldPercent');
 e_ = sum(OFFLINE_EXP_RUNES, 'OfflineRewardExpPercent');
 return { goldBonus: g_/100, expBonus: e_/100 };
 }
 const offlineUnlocked = psd => ((psd.RuneSaveData||[]).find(r => r.RuneKey === OFFLINE_UNLOCK_RUNE)||{}).Level > 0;
 function idleInfo(psd, elapsedSec) {
 const sl = stageLevelOf(campaignKey(psd));
 const row = DB.offlineRewards[sl];
 const cap = PARAMS.OFFLINE_CAP_SECONDS;
 if (!row || !offlineUnlocked(psd)) return { unlocked: offlineUnlocked(psd), stageLevel: sl, cap, fullGold: 0, fullExp: 0 };
 const { goldBonus, expBonus } = offlineBonuses(psd);
 const fullGold = Math.round(row.gold * row.kills * (1 + goldBonus));
 const fullExp = Math.round(row.exp * row.kills * (1 + expBonus));
 const frac = elapsedSec != null ? Math.min(1, Math.max(0, elapsedSec) / cap) : null;
 return {
 unlocked: true, stageLevel: sl, cap, capHours: cap/3600, goldBonus, expBonus,
 fullGold, fullExp, goldPerSec: fullGold / cap, expPerSec: fullExp / cap,
 accruedGold: frac != null ? Math.round(fullGold * frac) : null,
 accruedExp: frac != null ? Math.round(fullExp * frac) : null,
 frac, secsToCap: frac != null ? Math.max(0, cap - Math.min(cap, elapsedSec)) : null,
 };
 }
 function bestParkStage(psd, D) {
 const f = bestFarm(psd, D);
 let best = null;
 for (const r of (f.all || [])) { const row = DB.offlineRewards[r.lvl]; if (!row) continue; const fg = row.gold*row.kills; if (!best || fg > best.fullGold) best = { key: r.key, label: r.label, lvl: r.lvl, fullGold: fg, fullExp: row.exp*row.kills }; }
 return best;
 }

 const runeParent = (() => { const p = {}; for (const [from, to] of DB.runeTree.edges) p[to] = from; return p; })();
 const runeReq = key => { const r = DB.runes[key]; return (r && r.prevReq != null) ? r.prevReq : 1; };
 function ownedRuneLevels(psd) { const m = {}; for (const r of psd.RuneSaveData||[]) m[r.RuneKey] = r.Level||0; return m; }
 function runeUnlocked(key, owned) {
 if ((DB.runeTree.starts||[]).includes(Number(key)) || runeParent[key] == null) return true;
 const par = runeParent[key];
 return (owned[par]||0) >= runeReq(key);
 }

 function runePartyPowerDelta(psd, statType, value, stageLevel) {
 if (!RUNE_MAP[statType] || !value) return 0;
 stageLevel = stageLevel || refStageLevel(psd);
 const [stat, mt] = RUNE_MAP[statType];
 const rstats = runeContrib(psd), hsm = heroSaveMap(psd);
 let d = 0;
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 const base = heroStats(hs, psd, rstats, stageLevel);
 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [m, arr] of Object.entries(mods)) c[st][m] = arr.slice(); }
 (c[stat] = c[stat]||{})[mt] = (c[stat][mt]||[]); c[stat][mt].push(value);
 d += effPower(hs, psd, aggregate(c), stageLevel, refDamage(psd), deliveryOf(hk)) - base.power;
 }
 return d;
 }
 function runePlan(psd, goldPerSec, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const owned = ownedRuneLevels(psd), have = gold(psd);
 const afThreshold = have * PARAMS.ALMOST_FREE_FRACTION;
 const cands = [];
 for (const [key, rd] of Object.entries(DB.runes)) {
 const lv = owned[key] || 0;
 if (lv >= rd.max) continue;
 const isNew = lv === 0;
 if (isNew && !runeUnlocked(key, owned)) continue;
 const rl = DB.runeLevels[rd.ldk]; const row = rl && rl[lv + 1]; if (!row) continue;
 const isCombat = !!RUNE_MAP[row.st];
 const dPower = isCombat ? runePartyPowerDelta(psd, row.st, row.v, stageLevel) : 0;
 cands.push({ key: Number(key), name: rd.name, level: lv, nextLevel: lv + 1, max: rd.max,
 cost: row.cost, st: row.st, value: row.v, isNew, isCombat, dPower,
 affordable: row.cost <= have, almostFree: row.cost <= afThreshold,
 farmSeconds: (goldPerSec && goldPerSec > 0) ? row.cost / goldPerSec : null,
 valuePerGold: isCombat && dPower > 0 ? dPower / row.cost : null });
 }
 const almostFree = cands.filter(c => c.almostFree).sort((a, b) => a.cost - b.cost);
 const combat = cands.filter(c => c.isCombat).sort((a, b) => (b.valuePerGold||0) - (a.valuePerGold||0) || a.cost - b.cost);
 const pathTo = (target) => {
 const steps = []; let cur = Number(target); const chain = [];
 while (cur != null) { chain.unshift(cur); cur = runeParent[cur]; }
 let total = 0;
 for (let i = 0; i < chain.length; i++) {
 const k = chain[i], rd = DB.runes[k], rl = DB.runeLevels[rd.ldk];
 const haveLv = owned[k] || 0;
 const needLv = (i === chain.length - 1) ? Math.max(haveLv, 1) : Math.max(haveLv, runeReq(chain[i+1]));
 for (let L = haveLv + 1; L <= needLv; L++) { const row = rl[L]; if (row) { total += row.cost; steps.push({ key: k, level: L, cost: row.cost, st: row.st, value: row.v, name: rd.name }); } }
 }
 return { target: Number(target), totalCost: total, steps };
 };

 let firstDpsPath = null;
 for (const [key, rd] of Object.entries(DB.runes)) {
 const rl = DB.runeLevels[rd.ldk]; const row1 = rl && rl['1'];
 if (!row1 || row1.st !== 'AllHeroAttackDamagePercent') continue;
 if ((owned[key] || 0) >= 1) continue;
 const p = pathTo(Number(key));
 if (p.totalCost > 0 && (!firstDpsPath || p.totalCost < firstDpsPath.totalCost)) firstDpsPath = p;
 }
 return { almostFree, combat, all: cands, afThreshold, gold: have, goldPerSec: goldPerSec || null,
 firstDpsPath, pathTo };
 }

 function runeTreeStatus(psd, goldPerSec, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const owned = ownedRuneLevels(psd), have = gold(psd);
 const af = have * PARAMS.ALMOST_FREE_FRACTION;
 const plan = runePlan(psd, goldPerSec, stageLevel);
 const dpsPath = new Set(plan.firstDpsPath ? plan.firstDpsPath.steps.map(s => s.key) : []);
 const nodes = {};
 for (const [key, pos] of Object.entries(DB.runeNodes)) {
 const rd = DB.runes[key];
 const base = { x: pos.x, y: pos.y, cat: pos.cat, level: owned[key] || 0 };
 if (!rd) { nodes[key] = Object.assign(base, { status: 'available', max: 1 }); continue; }
 const lv = owned[key] || 0, maxL = rd.max, rl = DB.runeLevels[rd.ldk];
 const nextRow = (lv < maxL && rl) ? rl[lv + 1] : null;
 const unlockable = lv > 0 || runeUnlocked(key, owned);
 const isCombat = nextRow && !!RUNE_MAP[nextRow.st];
 const dPower = isCombat ? runePartyPowerDelta(psd, nextRow.st, nextRow.v, stageLevel) : 0;
 let status;
 if (maxL > 0 && lv >= maxL) status = 'maxed';
 else if (lv > 0) status = 'owned';
 else if (!unlockable) status = 'locked';
 else if (nextRow && nextRow.cost >= PARAMS.SKIP_COST && nextRow.cost > have) status = 'skip';
 else if (dpsPath.has(Number(key)) || (isCombat && dPower > 0)) status = 'recommended';
 else if (nextRow && nextRow.cost <= af) status = 'almostfree';
 else status = 'available';
 nodes[key] = Object.assign(base, {
 status, max: maxL, name: rd.name,
 cost: nextRow ? nextRow.cost : null, st: nextRow ? nextRow.st : (rl && rl['1'] ? rl['1'].st : null),
 value: nextRow ? nextRow.v : null, dPower, affordable: nextRow ? nextRow.cost <= have : false,
 onDpsPath: dpsPath.has(Number(key)),
 important: !!(isCombat && /AttackDamage|AttackSpeed/.test(nextRow.st || '')),
 farmSeconds: nextRow && goldPerSec > 0 ? nextRow.cost / goldPerSec : null,
 });
 }
 return { nodes, bounds: DB.runeBounds, edges: DB.runeTree.edges, firstDpsPath: plan.firstDpsPath };
 }

 function decodeItem(itemKey) {
 const idb = DB.items[itemKey] || {};
 return { itemKey, gearType: idb.gt, grade: idb.grade, level: idb.lvl, lines: gearStatLines(itemKey) };
 }
 function slotGearType(heroKey, slot) {
 const h = DB.heroes[heroKey] || {};
 if (slot === 0) return h.mainW; if (slot === 1) return h.subW;
 return PARAMS.SLOT_TYPES[slot];
 }
 function gearAdvisor(psd, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), rstats = runeContrib(psd);

 const equippedUids = new Set();
 for (const hk of party(psd)) for (const u of (hsm[hk]||{}).equippedItemIds||[]) if (u) equippedUids.add(u);
 const result = [];
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 for (let slot = 0; slot < 10; slot++) {
 const gt = slotGearType(hk, slot); if (!gt) continue;
 const curUid = (hs.equippedItemIds||[])[slot] || 0;
 const curKey = curUid ? (ism[curUid]||{}).ItemKey : null;

 const cands = [];
 for (const it of psd.itemSaveDatas||[]) {
 const idb = DB.items[it.ItemKey]; if (!idb || idb.gt !== gt || idb.lvl > (hs.HeroLevel || 1)) continue; // the game won't equip gear above the hero's level
 if (it.UniqueId !== curUid && equippedUids.has(it.UniqueId)) continue;
 cands.push(it);
 }

 let best = { key: curKey, dPower: 0 };
 for (const it of cands) {
 const ck = it.ItemKey; if (it.UniqueId === curUid) continue;
 const d = powerDelta(hs, psd, slot, it, rstats, stageLevel);
 if (d.dPower > best.dPower + 1e-6) best = { key: ck, uid: it.UniqueId, dPower: d.dPower, detail: d };
 }
 result.push({
 heroKey: hk, slot, gearType: gt,
 current: curKey ? decodeItem(curKey) : null,
 best: best.uid ? Object.assign(decodeItem(best.key), { dPower: best.dPower }) : null,
 empty: !curKey,
 worth: !!(best.uid && best.dPower > 0),
 });
 }
 }

 const emptyJewelry = result.filter(r => r.empty && ['AMULET','EARING','RING','BRACER'].includes(r.gearType));
 const swaps = result.filter(r => r.worth);
 return { slots: result, swaps, emptyJewelry };
 }

 function apAdvisor(psd, stageLevel) {
 stageLevel = stageLevel || refStageLevel(psd);
 const hsm = heroSaveMap(psd), rstats = runeContrib(psd);
 const out = [];
 for (const hk of Object.keys(DB.heroes).map(Number)) {
 const hs = hsm[hk]; if (!hs || !(hs.AbilityPoint > 0)) continue;
 const allocated = hs.AllocatedHeroAbilityPoint || 0;
 const attrLevels = {}; for (const a of psd.attributeSaveDatas || []) attrLevels[a.Key] = a.Level;
 const base = heroStats(hs, psd, rstats, stageLevel);
 let best = null;
 for (const [ak, node] of Object.entries(DB.attributes)) {
 if (node.hero !== hk || node.atype !== 'PASSIVESKILL') continue;
 if ((attrLevels[ak] || 0) >= node.max) continue;
 if (allocated < (DB.attributeGroups[node.grp] || 0)) continue;
 const p = DB.passives[node.val]; if (!p) continue;
 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [m, arr] of Object.entries(mods)) c[st][m] = arr.slice(); }
 (c[p.st] = c[p.st] || {})[p.mt] = (c[p.st][p.mt] || []); c[p.st][p.mt].push(p.v);
 const dP = effPower(hs, psd, aggregate(c), stageLevel, refDamage(psd), deliveryOf(hk)) - base.power;
 if (!best || dP > best.dPower) best = { attrKey: Number(ak), stat: p.st, mod: p.mt, value: p.v, dPower: dP };
 }
 out.push({ heroKey: hk, ap: hs.AbilityPoint, best });
 }
 return out;
 }

 function enchantAdvisor(psd, stageLevel, affixFactor) {
 stageLevel = stageLevel || refStageLevel(psd);
 affixFactor = affixFactor || 0.25;
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), rstats = runeContrib(psd), comp = partyComp(psd);
 const roleStat = role => (role === 'tank' || role === 'bruiser' || role === 'support') ? 'MaxHp' : 'AttackDamage';
 const perHero = []; let totalOpen = 0;
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue;
 let open = 0;
 for (const uid of hs.equippedItemIds || []) {
 if (!uid) continue; const it = ism[uid]; if (!it) continue;
 const idb = DB.items[it.ItemKey], gs = idb && DB.gradeSlots[idb.grade];
 const used = (it.EnchantData || []).filter(e => e && e.StatModKey).length;
 if (gs) open += Math.max(0, gs.extra - used);
 }
 totalOpen += open;
 const role = (comp.roles.find(r => r.heroKey === hk) || {}).role || 'dps';
 const stat = roleStat(role), aff = DB.affixRep[stat] || { value: 0, mod: 'FLAT' };
 const perSlot = Math.round(aff.value * affixFactor);
 const base = heroStats(hs, psd, rstats, stageLevel);
 const c = {}; for (const [st, mods] of Object.entries(base.contrib)) { c[st] = {}; for (const [m, arr] of Object.entries(mods)) c[st][m] = arr.slice(); }
 (c[stat] = c[stat] || {})[aff.mod] = (c[stat][aff.mod] || []); for (let i = 0; i < open; i++) c[stat][aff.mod].push(perSlot);
 const estPower = effPower(hs, psd, aggregate(c), stageLevel, refDamage(psd), deliveryOf(hk));
 perHero.push({ heroKey: hk, open, stat, mod: aff.mod, perSlot, basePower: base.power, estPower, dPower: estPower - base.power });
 }
 return { perHero, totalOpen, affixFactor };
 }

 function stageDanger(psd, heroes, D, stageKey) {
 const pl = (DB.plague || {})[String(stageKey)];
 const s = DB.stages[String(stageKey)] || pl, threat = (DB.stageThreat || {})[String(stageKey)] || pl;
 if (!s || !threat) return null;
 const partyEHP = heroes.reduce((a, h) => a + ehp(h.stats, s.lvl, threat.hit, mitigCap(h.heroKey)), 0);
 const incomingDps = threat.dps * Math.min(threat.perWave || 1, 4);
 const ct = clearTime(s, D);
 return { stageKey: String(stageKey), lvl: s.lvl, partyEHP, incomingDps, clearTime: ct,
 danger: (incomingDps * ct) / Math.max(1, partyEHP), elem: threat.elem };
 }

 function survival(psd, heroes, D, pushKey, refKey) {
 const push = stageDanger(psd, heroes, D, pushKey); if (!push) return null;
 const ref = refKey ? stageDanger(psd, heroes, D, refKey) : null;
 const readiness = (ref && ref.danger > 0) ? ref.danger / push.danger : (push.danger <= 1 ? 2 : 0.5);
 return Object.assign(push, {
 readiness, margin: readiness, refStage: ref ? ref.stageKey : null,
 rating: readiness >= 1 ? 'comfortable' : readiness >= 0.6 ? 'tight' : 'risky',
 survivable: readiness >= 0.8,
 });
 }

 const ROLE = { Knight: 'tank', Slayer: 'bruiser', Priest: 'support', Ranger: 'dps', Hunter: 'dps', Sorcerer: 'caster' };
 const tankiness = hk => { const h = DB.heroes[String(hk)] || {}; return (h.MaxHp || 0) + (h.Armor || 0) * 10; };
 function partyComp(psd) {
 const fielded = party(psd), solo = fielded.length <= 1;
 const inParty = new Set(fielded), hsm = heroSaveMap(psd);
 const roles = Object.keys(DB.heroes).map(k => Number(k)).map(hk => ({
 heroKey: hk, cls: DB.heroes[String(hk)].cls, role: ROLE[DB.heroes[String(hk)].cls] || 'dps',
 fielded: inParty.has(hk), tank: tankiness(hk), level: (hsm[hk] || {}).HeroLevel || 0,
 }));
 const hasFront = roles.some(r => r.fielded && (r.role === 'tank' || r.role === 'bruiser' || r.role === 'support'));
 const bench = roles.filter(r => !r.fielded && (r.role === 'tank' || r.role === 'bruiser')).sort((a, b) => b.tank - a.tank);
 return { roles, hasFront, solo, recommendTank: (!solo && !hasFront && bench[0]) ? bench[0].heroKey : null };
 }

 function xpForecast(psd, eps) {
 const hsm = heroSaveMap(psd);
 const xpTo = (L, prog, target) => { if (target <= L) return 0; let xp = (DB.levels[L-1] || 0) - prog; for (let l = L + 1; l < target; l++) xp += DB.levels[l-1] || 0; return Math.max(0, xp); };
 return party(psd).map(hk => { const hs = hsm[hk] || {}, L = hs.HeroLevel || 1, prog = hs.HeroExp || 0;
 return { heroKey: hk, level: L, targets: [20, 30, 50, 100].filter(t => t > L).map(t => { const xp = xpTo(L, prog, t); return { level: t, xp, etaSec: eps > 0 ? xp / eps : null }; }) }; });
 }

 function petAdvisor(psd) {
 const BAT_KEY = 1001;
 const unlockedSet = new Set((psd.PetSaveData || []).filter(p => p.IsUnlock).map(p => p.PetKey));
 const unlocked = [...unlockedSet];
 const arranged = (psd.commonSaveData || {}).ArrangedPetKey;
 const locked = Object.keys(DB.pets).map(Number).filter(k => !unlockedSet.has(k));
 const score = (pk, stType) => { const pet = DB.pets[String(pk)]; if (!pet) return 0; const s = (DB.petStats[String(pet.statKey)] || []).find(x => x.st === stType); return s ? s.v : 0; };
 const rank = stType => unlocked.map(pk => ({ petKey: pk, name: DB.pets[String(pk)] && DB.pets[String(pk)].name, value: score(pk, stType) })).filter(x => x.value > 0).sort((a, b) => b.value - a.value);
 const batUnlocked = unlockedSet.has(BAT_KEY);
 return { arranged, unlocked, locked, passive: true, batUnlocked,
 unlockNext: !batUnlocked ? BAT_KEY : (locked[0] || null), // Bat first, then the rest naturally
 bestGold: rank('IncreaseGoldAmount')[0] || null, bestExp: rank('IncreaseExpAmount')[0] || null, bestDrop: rank('DropChanceNormalChestPercent')[0] || null };
 }

 function alchemyValue(psd) {
 const equipped = new Set(); for (const h of psd.heroSaveDatas || []) for (const u of h.equippedItemIds || []) if (u) equipped.add(u);
 let sellGold = 0, cubeExp = 0, count = 0;
 for (const it of psd.itemSaveDatas || []) { if (equipped.has(it.UniqueId)) continue; const g = DB.itemSell[String(it.ItemKey)]; if (g != null) { sellGold += g; count++; } cubeExp += DB.itemCubeExp[String(it.ItemKey)] || 0; }
 const rc = runeContrib(psd), P = PARAMS.PERCENT_DIVISOR;
 return { looseItems: count, sellGold: Math.round(sellGold * (1 + (rc.CubeAlchemyGoldPercent || 0) / P)), cubeExp: Math.round(cubeExp * (1 + (rc.CubeExpPercent || 0) / P)) };
 }

 function gearProgression(psd, frontierLvl) {
 const ism = itemSaveMap(psd), hsm = heroSaveMap(psd), levels = [];
 for (const hk of party(psd)) for (const u of (hsm[hk] && hsm[hk].equippedItemIds) || []) { if (!u) continue; const it = ism[u]; const idb = it && DB.items[it.ItemKey]; if (idb && idb.lvl != null) levels.push(idb.lvl); }
 const avg = levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length : 0;
 return { avgItemLevel: Math.round(avg), frontierLevel: frontierLvl || 0, gap: Math.max(0, (frontierLvl || 0) - Math.round(avg)), advice: (frontierLvl > avg + 3) ? 'push_for_drops' : 'on_par' };
 }

 // ── drop finder ────────────────────────────────────────────────────────────
 // Stages drop the monster box of their 5-level band; DB.boxDrops holds each band's
 // weighted item-group table and DB.dropGroups the gear items per group. An item's
 // chance = its groups' weight share of the box, split across each group's items.
 // Hero-conditioned (DLC) rows are counted for everyone — the skew is tiny and only
 // relative ranking matters here.
 const dropBandKeys = () => Object.keys(DB.boxDrops || {}).map(Number).sort((a, b) => a - b);
 function bandOfLevel(lvl) { let b = null; for (const x of dropBandKeys()) if (x <= lvl) b = x; return b; }
 function dropBands(itemKey) {
 const k = Number(itemKey), out = [];
 for (const band in DB.boxDrops || {}) {
 let total = 0, mine = 0;
 for (const [g, w] of DB.boxDrops[band]) { total += w; const its = DB.dropGroups[g] || []; if (its.indexOf(k) >= 0) mine += w / its.length; }
 if (mine > 0 && total > 0) out.push({ band: +band, chance: mine / total });
 }
 return out.sort((a, b) => a.band - b.band);
 }
 function dropStages(itemKey, psd) {
 const bands = {}; for (const b of dropBands(itemKey)) bands[b.band] = b.chance;
 const maxC = psd ? psd.commonSaveData.maxCompletedStage : null;
 const out = [];
 for (const [key, s] of Object.entries(DB.stages)) {
 const b = bandOfLevel(s.lvl);
 if (b != null && bands[b] != null) out.push({ key: Number(key), lvl: s.lvl, label: s.label, diff: s.diff, chance: bands[b], unlocked: psd ? stageUnlocked(key, maxC) : true });
 }
 return out.sort((a, b) => a.lvl - b.lvl);
 }
 // rank the player's reachable stages by how much of the wishlist drops there
 function favFarm(psd, favKeys) {
 const infos = (favKeys || []).map(k => { const m = {}; for (const b of dropBands(k)) m[b.band] = b.chance; return { key: Number(k), bands: m }; });
 const maxC = psd.commonSaveData.maxCompletedStage, rows = [];
 for (const [key, s] of Object.entries(DB.stages)) {
 if (!stageUnlocked(key, maxC)) continue;
 const b = bandOfLevel(s.lvl); if (b == null) continue;
 const favs = infos.filter(f => f.bands[b]).map(f => ({ key: f.key, chance: f.bands[b] }));
 if (favs.length) rows.push({ key: Number(key), lvl: s.lvl, favs, score: favs.reduce((a, f) => a + f.chance, 0) });
 }
 rows.sort((a, b) => b.score - a.score || b.lvl - a.lvl);
 return rows;
 }

 // ── chest auto-open timers ───────────────────────────────────────────────
 // The game auto-opens one chest of each type every N seconds. The Unlock rune's
 // value IS that base cooldown (Normal 300s, Stage-boss 600s, Act-boss 60s) and is 0
 // when the player hasn't unlocked auto-open; the Reduce runes shave seconds off it.
 // Capacity = how many chests the player can stockpile before the backpack overflows
 // and new drops stop. All of it comes straight from the save's rune contributions.
 const CHEST_BASE = { normal: 300, boss: 600, act: 60 };
 function chestInfo(psd) {
 const rc = runeContrib(psd);
 const one = (kind, unlockKey, reduceKey, capKey) => {
 const unlockVal = rc[unlockKey] || 0, unlocked = unlockVal > 0;
 const base = unlockVal || CHEST_BASE[kind], reduce = rc[reduceKey] || 0;
 return { kind, unlocked, base, reduce, cooldown: Math.max(1, base - reduce), capacity: rc[capKey] || 0 };
 };
 return {
 normal: one('normal', 'UnlockAutoOpenNormalChest', 'ReduceAutoOpenNormalChestTime', 'MaxAmountNormalChest'),
 boss: one('boss', 'UnlockAutoOpenStageBossChest', 'ReduceAutoOpenStageBossChestTime', 'MaxAmountStageBossChest'),
 act: one('act', 'UnlockAutoOpenActBossChest', 'ReduceAutoOpenActBossChestTime', 'MaxAmountActBossChest'),
 };
 }

 // A save-driven chest planner. Three honest, save-grounded pieces:
 //  (1) the per-type AUTO-OPEN cooldown + stockpile capacity (from chestInfo / runes);
 //  (2) the FIELD-DROP cooldown — the minimum time between two drops of a chest type. It
 //      depends on the chest type and the area you farm (see chestDrop below);
 //  (3) the best reachable stage to farm for chest loot — the wishlist farm (favFarm) when
 //      the player has starred gear, else the recommended farm — annotated with the player's
 //      real clear time and how many clears fit inside one drop window.
 // Fill-time is only estimated for a type with NO auto-open (it then piles up at the drop
 // cadence: capacity * dropCooldown). With auto-open faster than the drop cadence a stockpile
 // never fills; an auto-open SLOWER than drops (boss) only slowly stockpiles — flagged, not
 // given a false precise countdown.
 //
 // Field-drop minimums are each chest's own DropCooldown in the game's item table, looked up by
 // stage (DB.chestCd): 3 min / 5 min for monster / stage-boss chests across the campaign (2-4 min
 // on the first stages) and 4 / 6 min in the Plaguelands. Act-boss chests have no cooldown of
 // their own; they use the monster-chest figure as a cadence for the fill estimate.
 // Campaign keys carry the difficulty in the thousands digit (2101 = Nightmare 1-1); other areas
 // (Plaguelands, dungeons, rifts) list theirs in DB.areas.
 const DIFFICULTIES = { 1: 'NORMAL', 2: 'NIGHTMARE', 3: 'HELL', 4: 'TORMENT' };
 function difficultyOf(stageKey) {
 const area = (DB.areas || {})[String(stageKey)]; if (area) return area.diff;
 return DIFFICULTIES[Math.floor((+stageKey || 0) / 1000)] || null;
 }
 const CHEST_DROP_COOLDOWN = 180, BOSS_DROP_COOLDOWN = 300;
 function chestDrop(stageKey) {
 const cd = (DB.chestCd || {})[String(stageKey)] || [];
 const normal = cd[0] || CHEST_DROP_COOLDOWN;
 return { normal, boss: cd[1] || BOSS_DROP_COOLDOWN, act: normal };
 }
 function chestPlan(psd, opts) {
 opts = opts || {};
 const cs = (psd && psd.commonSaveData) || {};
 const difficulty = difficultyOf(cs.currentStageKey) || difficultyOf(cs.maxCompletedStage);
 const known = !!(DB.chestCd || {})[String(cs.currentStageKey)];
 const ci = chestInfo(psd), drops = chestDrop(cs.currentStageKey), drop = drops.normal;
 const types = ['normal', 'boss', 'act'].map(k => {
 const c = ci[k], dk = drops[k];
 const slowOpen = c.unlocked && c.cooldown > dk;
 const fillSec = (!c.unlocked && c.capacity > 0) ? c.capacity * dk : null;
 return { kind: k, unlocked: c.unlocked, cooldown: c.cooldown, base: c.base, reduce: c.reduce, capacity: c.capacity, dropCooldown: dk, slowOpen, fillSec };
 });
 let best = null, source = null;
 const favKeys = (opts.favKeys || []).map(Number).filter(Boolean);
 const farm = opts.farm || null;
 const byKey = {}; if (farm && farm.all) for (const r of farm.all) byKey[String(r.key)] = r;
 if (favKeys.length) {
 const ff = favFarm(psd, favKeys);
 if (ff.length) { const top = ff[0], row = byKey[String(top.key)], st = DB.stages[String(top.key)] || {};
 best = { key: top.key, lvl: top.lvl, label: (row && row.label) || st.label || null, clearTime: row ? row.clearTime : null, favCount: top.favs.length }; source = 'wishlist'; }
 }
 if (!best && farm) { const r = farm.recommend || farm.current || farm.frontier;
 if (r) { best = { key: r.key, lvl: r.lvl, label: r.label, clearTime: r.clearTime }; source = 'recommend'; } }
 if (best && best.clearTime > 0) best.clearsPerWindow = drop / best.clearTime;
 return { dropCooldown: drop, difficulty: difficulty || 'NORMAL', difficultyKnown: known, drops, types, best, source };
 }

 // ── items the bundled data doesn't know ───────────────────────────────────
 // The game ships content faster than the wiki dump this bundle is built from (Plaguelands
 // gear, relics, rift "Lost Equipment"…). Those items still sit in the save; list them so the
 // UI can say "N items are newer than the data" instead of silently showing bare #keys.
 // Uses the same 9-digit "...900" variant fallback as inventory().
 function unknownItems(psd) {
 const by = {};
 for (const it of (psd && psd.itemSaveDatas) || []) {
 const key = it.ItemKey; if (!key) continue;
 if (DB.items[String(key)] || DB.items[String(Math.floor(key / 1000))]) continue;
 (by[key] = by[key] || { key: key, count: 0 }).count++;
 }
 return Object.values(by).sort((a, b) => b.count - a.count || a.key - b.key);
 }

 // ── official Steam news ───────────────────────────────────────────────────
 // Pick the newest game version announced in Steam news items ({title, date, url}). Titles
 // spell it "[Ver 1.4.0]", "ver 1.00.24", "Ver. 1.00.05" or "[1.01.05]"; returns null if none.
 function versionInTitle(title) {
 const m = String(title || '').match(/(?:\bver(?:sion)?\.?\s*|\[)(\d+\.\d+(?:\.\d+)?)/i);
 return m ? m[1] : null;
 }
 function cmpVersion(a, b) {
 const A = String(a).split('.').map(Number), B = String(b).split('.').map(Number);
 for (let i = 0; i < Math.max(A.length, B.length); i++) { const d = (A[i] || 0) - (B[i] || 0); if (d) return d; }
 return 0;
 }
 function latestPatch(items) {
 let best = null;
 for (const n of items || []) {
 const v = versionInTitle(n.title); if (!v) continue;
 if (!best || cmpVersion(v, best.version) > 0) best = { version: v, title: n.title, date: n.date, url: n.url };
 }
 return best;
 }

 // ── price history ─────────────────────────────────────────────────────────
 // Append a price point ([ms, number]) to a series, keeping it short: a new point is stored when
 // the price changed or the last point is at least minGapMs old; the series keeps the newest max.
 function pushPricePoint(series, t, price, opts) {
 opts = opts || {}; const minGap = opts.minGapMs != null ? opts.minGapMs : 3600e3, max = opts.max || 40;
 series = Array.isArray(series) ? series.slice() : [];
 if (!(price >= 0) || !Number.isFinite(price) || !(t > 0)) return series;
 const last = series[series.length - 1];
 if (last && t <= last[0]) return series;
 if (last && last[1] === price && t - last[0] < minGap) return series;
 series.push([t, price]);
 return series.length > max ? series.slice(series.length - max) : series;
 }
 // Change of the latest point against the oldest point inside the window (default 7 days);
 // null until there are two points at least minSpanMs apart.
 function priceTrend(series, now, opts) {
 opts = opts || {}; const win = opts.windowMs || 7 * 86400e3, minSpan = opts.minSpanMs != null ? opts.minSpanMs : 6 * 3600e3;
 if (!Array.isArray(series) || series.length < 2) return null;
 const last = series[series.length - 1], from = series.find(p => p[0] >= (now || last[0]) - win);
 if (!from || from === last || last[0] - from[0] < minSpan || !(from[1] > 0)) return null;
 return { from: from[1], to: last[1], pct: (last[1] - from[1]) / from[1] * 100, spanMs: last[0] - from[0] };
 }

 // ── shareable build ───────────────────────────────────────────────────────
 // A compact, save-free snapshot of the party for a share link: hero class key, level, the
 // template key of each equipped slot, and the headline numbers. No ids, names or Steam data.
 function buildSnapshot(psd, rec, meta) {
 const heroes = [];
 const byUid = {}; for (const it of (psd && psd.itemSaveDatas) || []) byUid[String(it.UniqueId)] = it.ItemKey;
 const saveHero = {}; for (const h of (psd && psd.heroSaveDatas) || []) saveHero[h.heroKey] = h;
 // without a save (demo), fall back to the recommendation's per-slot current gear
 const recGear = {}; for (const sl of (rec && rec.gear && rec.gear.slots) || []) if (sl.current && sl.current.itemKey) (recGear[sl.heroKey] = recGear[sl.heroKey] || {})[sl.slot] = sl.current.itemKey;
 for (const h of (rec && rec.heroes) || []) {
 const sh = saveHero[h.heroKey], rg = recGear[h.heroKey];
 const gear = sh ? (sh.equippedItemIds || []).map(u => (u && byUid[String(u)]) || 0) : (rg ? Array.from({ length: 10 }, (_, i) => +rg[i] || 0) : []);
 heroes.push([h.heroKey, h.level || 0, gear, Math.round(h.dps || 0), Math.round(h.ehp || 0)]);
 }
 const cs = (psd && psd.commonSaveData) || {};
 return { v: 1, gv: (meta && meta.version) || cs.version || null, st: +(cs.maxCompletedStage || (rec && rec.meta && rec.meta.currentStage)) || null, h: heroes };
 }
 function validSnapshot(o) {
 const num = x => x == null || Number.isFinite(x);
 return !!(o && o.v === 1 && Array.isArray(o.h) && o.h.length <= 8 && (o.gv == null || typeof o.gv === 'string') && num(o.st)
 && o.h.every(h => Array.isArray(h) && Number.isFinite(h[0]) && num(h[1]) && num(h[3]) && num(h[4]) && Array.isArray(h[2]) && h[2].length <= 12 && h[2].every(Number.isFinite)));
 }

 // ── inventory / stash browser ────────────────────────────────────────────
 // Join every item instance (itemSaveDatas) with its slot (equipped on a hero, stash,
 // backpack, or the trading stash) and its template (DB.items → name/grade/level/type),
 // so the UI can reproduce the stash and filter it — something the game itself can't do.
 const GRADE_ORDER = { COMMON: 0, UNCOMMON: 1, RARE: 2, LEGENDARY: 3, IMMORTAL: 4, ARCANA: 5, BEYOND: 6, CELESTIAL: 7, DIVINE: 8, COSMIC: 9 };
 function inventory(psd) {
 const loc = {}, slotOf = {}, heroOf = {};
 for (const h of psd.heroSaveDatas || []) {
 const eq = h.equippedItemIds || [];
 for (let s = 0; s < eq.length; s++) { const u = eq[s]; if (u && u !== '0') { loc[String(u)] = 'equipped'; slotOf[String(u)] = s; heroOf[String(u)] = h.heroKey; } }
 }
 const mark = (rows, name) => { for (const r of rows || []) { const u = r.ItemUniqueId; if (u && u !== '0' && u !== 0 && !loc[String(u)]) { loc[String(u)] = name; slotOf[String(u)] = r.Index; } } };
 mark(psd.stashSaveDatas, 'stash'); mark(psd.inventorySaveDatas, 'inventory'); mark(psd.tradingStashSaveDatas, 'trading');
 // 1.4.0 containers: the trading stash was replaced by remakeTradingStashSaveDatas, materials
 // live in their own stash (with the stack size on the stash row), and relics sit in reliquaries.
 mark(psd.remakeTradingStashSaveDatas, 'trading');
 const stackOf = {};
 for (const r of psd.materialStashSaveDatas || []) { const u = r.ItemUniqueId; if (u && u !== '0' && u !== 0 && (r.Quantity || 0) > 0) { if (!loc[String(u)]) loc[String(u)] = 'material'; stackOf[String(u)] = r.Quantity; } }
 for (const u of relicUids(psd)) if (!loc[u]) loc[u] = 'relic';
 const items = [];
 for (const it of psd.itemSaveDatas || []) {
 // some gear instances carry a 9-digit ItemKey = <6-digit template>*1000 + a 900 variant suffix the item DB doesn't list; fall back to the base template so name/grade/type/icon resolve instead of a bare "#<key>" with a broken icon.
   let key = it.ItemKey, idb = DB.items[String(key)];
   if (!idb) { const base = Math.floor(key / 1000); if (DB.items[String(base)]) { key = base; idb = DB.items[String(base)]; } }
   idb = idb || {};
 const u = String(it.UniqueId);
 const enchants = Array.isArray(it.EnchantCount) ? it.EnchantCount.reduce((a, b) => a + (b || 0), 0) : 0;
 items.push({
 uid: u, key: key, name: idb.name || null, grade: idb.grade || null,
 gradeRank: GRADE_ORDER[idb.grade] != null ? GRADE_ORDER[idb.grade] : -1,
 level: idb.lvl != null ? idb.lvl : null, type: idb.type || null, gt: idb.gt || null,
 icon: idb.icon || null, loc: loc[u] || 'loose', slot: slotOf[u] != null ? slotOf[u] : null,
 hero: heroOf[u] != null ? heroOf[u] : null, enchants, blocked: !!it.IsBlocked, chaotic: !!it.IsChaotic,
 qty: stackOf[u] || it.Quantity || 1,
 });
 }
 return items;
 }

 // Every relic and reliquary uid currently slotted (1.3.0+ relicEquipSaveData).
 function relicUids(psd) {
 const out = [];
 for (const sl of ((psd && psd.relicEquipSaveData) || {}).ReliquarySlots || []) {
 if (sl.ReliquaryUid && sl.ReliquaryUid !== '0') out.push(String(sl.ReliquaryUid));
 for (const r of sl.RelicUids || []) if (r && r !== '0') out.push(String(r));
 }
 return out;
 }

 // Owned quantity per material template key. Since 1.4.0 most materials sit in the material
 // stash, whose rows carry the stack size (Quantity); a row with Quantity 0 is an empty slot.
 // Materials elsewhere (backpack, stash) still count their own Quantity, or 1. Each instance
 // is counted once, so a stash row whose uid is also an itemSaveDatas entry isn't doubled.
 function materialCounts(psd, isMaterial) {
 isMaterial = isMaterial || (k => { const i = DB.items[String(k)]; return !!(i && i.type === 'MATERIAL'); });
 const counts = {}, seen = new Set();
 for (const r of (psd && psd.materialStashSaveDatas) || []) {
 const q = r.Quantity || 0; if (q <= 0 || !r.ItemKey) continue;
 counts[r.ItemKey] = (counts[r.ItemKey] || 0) + q;
 if (r.ItemUniqueId && r.ItemUniqueId !== '0') seen.add(String(r.ItemUniqueId));
 }
 for (const it of (psd && psd.itemSaveDatas) || []) {
 if (seen.has(String(it.UniqueId)) || !isMaterial(it.ItemKey)) continue;
 counts[it.ItemKey] = (counts[it.ItemKey] || 0) + (it.Quantity || 1);
 }
 return counts;
 }

 // ── dungeons (1.4.0): Resource Sanctuary + Gold Smelter ──────────────────
 // commonSaveData.materialDungeonClearedTier / goldDungeonClearedTier hold the highest tier
 // (0-3) cleared per difficulty [Normal, Nightmare, Hell, Torment]. extraDungeonBestRecords
 // holds the best run per stage, keyed 40<dungeon><1><difficulty><tier> (401123 = Sanctuary,
 // Nightmare, tier 3). Sanctuary "Best" is the % of the Ore Golem's HP removed (chest
 // thresholds 10-100%), Smelter "Best" is goblin waves defeated.
 const DUNGEONS = [{ id: 'sanctuary', code: 1, tiersKey: 'materialDungeonClearedTier' }, { id: 'smelter', code: 2, tiersKey: 'goldDungeonClearedTier' }];
 const DIFF_ORDER = ['NORMAL', 'NIGHTMARE', 'HELL', 'TORMENT'];
 function dungeonProgress(psd) {
 const cs = (psd && psd.commonSaveData) || {};
 if (!Array.isArray(cs.materialDungeonClearedTier) && !Array.isArray(cs.goldDungeonClearedTier)) return null;
 const best = {};
 for (const r of cs.extraDungeonBestRecords || []) {
 const k = String(r.StageKey || ''); if (!/^40\d1\d\d$/.test(k)) continue;
 const d = +k[2], diff = +k[4], tier = +k[5];
 ((best[d] = best[d] || {})[diff] = best[d][diff] || {})[tier] = r.Best;
 }
 return DUNGEONS.map(D => {
 const tiers = Array.isArray(cs[D.tiersKey]) ? cs[D.tiersKey] : [];
 const rows = DIFF_ORDER.map((diff, i) => {
 const cleared = Math.max(0, Math.min(3, +tiers[i] || 0)), b = (best[D.code] || {})[i + 1] || {};
 return { difficulty: diff, cleared, best: [1, 2, 3].map(t => b[t] != null ? b[t] : null) };
 });
 // next goal: continue on the highest difficulty you've cleared anything in (players skip
 // difficulties, e.g. Torment before Hell); once all three tiers are done, the next difficulty
 let next = null, top = -1;
 rows.forEach((r, i) => { if (r.cleared > 0) top = i; });
 if (top < 0) next = { difficulty: rows[0].difficulty, tier: 1 };
 else if (rows[top].cleared < 3) next = { difficulty: rows[top].difficulty, tier: rows[top].cleared + 1 };
 else if (top + 1 < rows.length) next = { difficulty: rows[top + 1].difficulty, tier: 1 };
 return { id: D.id, rows, next };
 });
 }

 // ── Shining Rifts (1.4.0) ────────────────────────────────────────────────
 // Every boss from Nightmare up has the same small chance (DB.rifts[].rate) to open a portal,
 // and the stage decides the rift's level. So for each rift: the stages that open it, the
 // fastest of them the player has cleared, and the chest's grade odds. Stored portals are not
 // in the save; only the capacity runes are.
 function riftPlan(psd, farm) {
 const maxC = ((psd && psd.commonSaveData) || {}).maxCompletedStage, ord = DB.stageOrder, iMax = ord.indexOf(Number(maxC));
 const rowOf = {}; for (const r of (farm && farm.all) || []) rowOf[String(r.key)] = r;
 const rifts = (DB.rifts || []).map(rf => {
 const campaign = rf.from.filter(k => DB.stages[String(k)]), plague = rf.from.filter(k => !DB.stages[String(k)]);
 const open = campaign.filter(k => { const i = ord.indexOf(k); return i >= 0 && i <= iMax; });
 let best = null;
 for (const k of open) { const row = rowOf[String(k)]; if (row && row.clearTime > 0 && (!best || row.clearTime < best.clearTime)) best = { key: k, clearTime: row.clearTime }; }
 if (!best && open.length) best = { key: open[0], clearTime: null };
 return { key: rf.key, deep: rf.deep, lvl: rf.lvl, rate: rf.rate, deepRate: rf.deepRate, loot: rf.loot, deepLoot: rf.deepLoot,
 campaign, plague, reachable: open.length > 0, best, clears: Math.round(1 / rf.rate), secPerRift: best && best.clearTime ? best.clearTime / rf.rate : null };
 });
 const runes = Object.keys(DB.runes).filter(k => ((DB.runeLevels[String(DB.runes[k].ldk)] || {})[1] || {}).st === 'CrackPortalStorage').map(Number).sort((a, b) => a - b);
 const lvlOf = {}; for (const r of (psd && psd.RuneSaveData) || []) lvlOf[r.RuneKey] = r.Level;
 const missing = runes.filter(k => !(lvlOf[k] > 0));
 return { rifts, storage: { owned: runes.length - missing.length, total: runes.length, nextCost: missing.length ? DB.runeLevels[String(DB.runes[missing[0]].ldk)][1].cost : null } };
 }

 // .NET ticks (commonSaveData.*Time) → unix ms; null when missing.
 function ticksToMs(t) { const n = Number(t); return n > 0 ? Math.round((n / 1e7 - 62135596800) * 1000) : null; }
 function backupInfo(psd) {
 const cs = (psd && psd.commonSaveData) || {};
 return { saved: ticksToMs(cs.lastSavedTime), daily: ticksToMs(cs.LastDailyBackUpTime), rolling: ticksToMs(cs.LastRollingBackUpTime) };
 }

 // Slotted reliquaries and their relics as template keys and rolled stats.
 function relicSummary(psd) {
 const byId = {}; for (const it of (psd && psd.itemSaveDatas) || []) byId[String(it.UniqueId)] = it;
 const ids = sl => (sl.RelicUids || []).filter(r => r && r !== '0').map(r => byId[String(r)]), keyOf = it => (it ? it.ItemKey : null);
 return (((psd && psd.relicEquipSaveData) || {}).ReliquarySlots || []).filter(sl => sl.ReliquaryUid && sl.ReliquaryUid !== '0').map(sl => ({
 reliquary: keyOf(byId[String(sl.ReliquaryUid)]), relics: ids(sl).map(keyOf),
 stats: relicItemStats(byId[String(sl.ReliquaryUid)]), relicStats: ids(sl).map(relicItemStats),
 }));
 }

 // the raw slot grid of a storage container (stash / backpack / trading), in Index order,
 // so the UI can reproduce the in-game layout: each slot is empty, locked, or holds an item.
 // (The grid's column count is NOT in the game data — only the slot Index is, which is exact.)
 const STORAGE_KEY = { stash: 'stashSaveDatas', inventory: 'inventorySaveDatas', trading: 'tradingStashSaveDatas' };
 function storageGrid(psd, which) {
 const rows = psd[STORAGE_KEY[which]] || (which === 'trading' ? psd.remakeTradingStashSaveDatas : null) || [];
 return rows.slice().sort((a, b) => a.Index - b.Index).map(s => {
 const u = s.ItemUniqueId, has = u && u !== '0' && u !== 0;
 return { slot: s.Index, locked: !(s.IsUnLock || s.IsUnlock), uid: has ? String(u) : null };
 });
 }

 function runeROI(psd, goldPerSec, stageLevel) {
 const plan = runePlan(psd, goldPerSec, stageLevel);
 return plan.combat.filter(c => c.dPower > 0).map(c => ({ key: c.key, name: c.name, st: c.st, value: c.value, cost: c.cost, dPower: c.dPower, perGold: c.dPower / c.cost, affordable: c.affordable })).sort((a, b) => b.perGold - a.perGold);
 }

 function goldPlan(psd, goldPerSec, stageLevel) {
 const have = gold(psd), roi = runeROI(psd, goldPerSec, stageLevel);
 const cart = []; let spent = 0;
 for (const r of roi) { if (spent + r.cost <= have) { cart.push(r); spent += r.cost; } }
 return { gold: have, cart, totalCost: spent, totalPower: cart.reduce((a, c) => a + c.dPower, 0) };
 }

 function lastClearedKey(psd) {
 const cs = psd.commonSaveData || {}, ord = DB.stageOrder;
 const i = ord.indexOf(Number(cs.maxCompletedStage));
 if (i > 0) return String(ord[i - 1]);
 const ic = ord.indexOf(Number(campaignKey(psd)));
 return ic >= 0 ? String(ord[ic]) : null;
 }

 function goalPlan(psd, heroes, D, targetKey) {
 const s = DB.stages[String(targetKey)]; if (!s) return null;
 const refKey = lastClearedKey(psd);
 const sv = survival(psd, heroes, D, targetKey, DB.stages[refKey] ? refKey : targetKey);
 return { stage: String(targetKey), label: s.label, level: s.lvl, levelGap: Math.max(0, s.lvl - maxPartyLevel(psd)),
 readiness: sv ? sv.readiness : null, rating: sv ? sv.rating : null, needsMorePower: sv ? sv.readiness < 0.8 : false };
 }

 // ── Cube planner ──────────────────────────────────────────────────────────
 // Synthesis turns 9 spare items of one grade and one kind (gear, accessory, material, relic,
 // reliquary) into 1 of a higher grade. Grade odds and result levels are the game's own weights;
 // the recipe tier is capped by what the save has unlocked. Alchemy turns items into gold.
 // Never counted as spare: equipped or slotted items, locked ones, starred templates, anything
 // in opts.keepUids (suggested upgrades), gear with a unique stat, and retired gear.
 const ACCESSORY = { AMULET: 1, EARING: 1, RING: 1, BRACER: 1 }, SYNTH_NEED = 9, SYNTH_CUBE = { IMMORTAL: 10, CELESTIAL: 50 };
 function synthKind(key) {
 const i = DB.items[String(key)]; if (!i || i.lg) return null;
 if (i.type === 'GEAR') return ACCESSORY[i.gt] ? 'Accessory' : 'Gear';
 if (i.type === 'MATERIAL') return i.sy ? 'Material' : null;
 if (i.type === 'RELIC') return DB.relics[String(key)] ? 'Relic' : 'Reliquary';
 return null;
 }
 const pct = (ws, names) => { const t = ws.reduce((a, b) => a + b, 0); return t ? ws.map((w, i) => [names[i], w / t * 100]).filter(x => x[0] != null && x[1] > 0) : []; };
 // the best unlocked recipe nine of these items can feed: highest tier, then highest average row
 function synthRecipe(kind, levels, maxTier) {
 const rows = DB.synth.rows.filter(r => r[0] === kind && r[1] <= maxTier).sort((a, b) => b[1] - a[1] || b[3] - a[3]);
 const floorOf = t => Math.min(...DB.synth.rows.filter(r => r[0] === kind && r[1] === t).map(r => r[4]));
 for (const r of rows) {
 const ok = levels.filter(l => l >= floorOf(r[2])); if (ok.length < SYNTH_NEED) continue;
 if (ok.reduce((a, b) => a + b, 0) / ok.length < r[3]) continue;
 const lv = DB.synth.levels.filter(l => l >= r[4] && l <= r[5]);
 return { tier: r[1], usable: ok.length, levels: pct(r[6].slice(0, lv.length), lv) };
 }
 return null;
 }
 // Items free to use up, with what one unit gives in alchemy (rune bonuses included).
 function spareItems(psd, opts) {
 opts = opts || {};
 const fav = new Set((opts.favKeys || []).map(String)), keepU = new Set((opts.keepUids || []).map(String)), locked = new Set();
 for (const k of ['stashSaveDatas', 'inventorySaveDatas', 'materialStashSaveDatas']) for (const r of psd[k] || []) if (r.IsBlocked && r.ItemUniqueId) locked.add(String(r.ItemUniqueId));
 const rc = runeContrib(psd), P = PARAMS.PERCENT_DIVISOR, goldX = 1 + (rc.CubeAlchemyGoldPercent || 0) / P, expX = 1 + (rc.CubeExpPercent || 0) / P;
 const kept = { unique: 0, retired: 0, protected: 0 }, items = [];
 for (const i of inventory(psd)) {
 if (i.loc === 'equipped' || i.loc === 'relic' || i.loc === 'trading') continue;
 const idb = DB.items[String(i.key)]; if (!idb) continue;
 const gear = idb.type === 'GEAR';
 if (i.blocked || locked.has(i.uid) || keepU.has(i.uid) || fav.has(String(i.key))) { if (gear) kept.protected++; continue; }
 if (gear && (idb.lo || (DB.gear[String(i.key)] || {}).uniq)) { kept.unique++; continue; }
 if (idb.lg) kept.retired++;
 items.push({ uid: i.uid, key: i.key, qty: i.qty, kind: synthKind(i.key), type: idb.type, grade: idb.grade, level: idb.lvl, retired: !!idb.lg,
 gold: (DB.itemSell[String(i.key)] || 0) * goldX, exp: (DB.itemCubeExp[String(i.key)] || 0) * expX });
 }
 return { items, kept };
 }

 // What the seller receives from a Steam price: the buyer pays seller + 5% Steam + 10% game fee,
 // each fee rounded down to the cent but at least one cent.
 function steamNet(price) {
 const total = Math.round((price || 0) * 100); if (!(total >= 3)) return 0;
 const paid = r => r + Math.max(1, Math.floor(r * 0.05)) + Math.max(1, Math.floor(r * 0.1));
 let r = Math.ceil(total / 1.15) + 1; while (r > 0 && paid(r) > total) r--;
 return r / 100;
 }

 // ── Sell, synthesize or alchemy? ───────────────────────────────────────────
 // One verdict per spare item. Money and gold can't be compared, and market slots are scarce, so
 // the player sets the least a sale must pay (minNet) and what they want otherwise: 'grade'
 // (complete sets of 9 go to synthesis) or 'gold' (gear goes to alchemy). Near-complete high-grade
 // sets, and sets whose result would be lower level than the items, are worth keeping for now.
 function disposalPlan(psd, opts) {
 opts = Object.assign({ minNet: 0.05, goal: 'grade', priceOf: () => null }, opts);
 const { items, kept } = spareItems(psd, opts), cube = cubePlan(psd, opts), by = {};
 for (const i of items) { const e = by[i.key] = by[i.key] || { key: i.key, kind: i.kind, type: i.type, grade: i.grade, level: i.level, retired: i.retired, qty: 0, gold: i.gold }; e.qty += i.qty; }
 const rows = [], rest = [];
 for (const e of Object.values(by)) {
 const tradable = !DB.items[String(e.key)].nt, price = tradable ? opts.priceOf(e.key) : null;
 e.pending = tradable && price === undefined; e.net = price > 0 ? steamNet(price) : 0;
 if (e.net > 0 && e.net >= opts.minNet) rows.push(Object.assign(e, { act: 'sell', why: null })); else rest.push(e);
 }
 const groups = {}; for (const e of rest) if (e.kind) (groups[e.kind + e.grade] = groups[e.kind + e.grade] || []).push(e); else rows.push(Object.assign(e, { act: e.gold > 0 ? 'alchemy' : 'keep', why: null }));
 const GI = g => DB.grades.indexOf(g), synths = [];
 for (const list of Object.values(groups)) {
 const { kind, grade } = list[0], gear = kind === 'Gear' || kind === 'Accessory', have = list.reduce((a, e) => a + e.qty, 0);
 const plan = cube.groups.find(g => g.kind === kind && g.grade === grade);
 const put = (e, qty, act, why) => { if (qty > 0) rows.push(Object.assign({}, e, { qty, act, why: why || null })); };
 const spare = e => (gear && e.gold > 0 ? 'alchemy' : 'keep');
 if (gear && opts.goal === 'gold') { for (const e of list) put(e, e.qty, spare(e)); continue; }
 const levels = []; for (const e of list) for (let n = 0; n < e.qty; n++) if (e.level != null) levels.push(e.level);
 const rec = gear ? synthRecipe(kind, levels, cube.maxTier) : null, usable = gear ? (rec ? rec.usable : 0) : have;
 const times = plan && !plan.needCube && grade !== 'COSMIC' ? Math.floor(usable / SYNTH_NEED) : 0;
 if (!times) {
 const near = GI(grade) >= GI('ARCANA') || (have >= 5 && grade === 'IMMORTAL');
 for (const e of list) put(e, e.qty, gear && !near ? spare(e) : 'keep', gear && !near ? null : 'set'); continue;
 }
 const avg = levels.reduce((a, b) => a + b, 0) / (levels.length || 1), best = rec ? Math.max(...rec.levels.map(l => l[0])) : 0;
 if (gear && cube.next && best < avg - 2 && cube.next.maxLvl >= avg - 2) { for (const e of list) put(e, e.qty, 'keep', 'cube'); continue; }
 let left = times * SYNTH_NEED; synths.push({ kind, grade, times });
 for (const e of list.slice().sort((a, b) => (a.level || 0) - (b.level || 0) || a.gold - b.gold)) { const q = Math.min(left, e.qty); left -= q; put(e, q, 'synth'); put(e, e.qty - q, gear && GI(grade) < GI('IMMORTAL') ? spare(e) : 'keep', gear && GI(grade) < GI('IMMORTAL') ? null : 'set'); }
 }
 const ORDER = { sell: 0, synth: 1, alchemy: 2, keep: 3 };
 rows.sort((a, b) => ORDER[a.act] - ORDER[b.act] || (a.act === 'sell' ? b.net * b.qty - a.net * a.qty : GI(b.grade) - GI(a.grade) || b.gold - a.gold));
 const sum = (act, f) => rows.filter(r => r.act === act).reduce((a, r) => a + f(r), 0);
 return { rows, kept, synths, pending: rows.filter(r => r.pending).length, nextCube: cube.next,
 totals: { money: sum('sell', r => r.net * r.qty), gold: Math.round(sum('alchemy', r => r.gold * r.qty)), synths: synths.reduce((a, x) => a + x.times, 0) } };
 }

 // ── Upgrade finder ─────────────────────────────────────────────────────────
 // Odds of each gear item in a drop table, for a player who owns the given DLC heroes.
 const ownedHeroes = psd => new Set((psd.heroSaveDatas || []).filter(h => h.IsUnLock !== false).map(h => h.heroKey));
 function lootOdds(dropKey, owned) {
 const rows = DB.loot[String(dropKey)], out = {}; if (!rows) return out;
 const cond = DB.lootCond[String(dropKey)] || {}; let total = 1e7;
 for (const h in cond) if (owned.has(+h)) total += cond[h];
 for (const [g, w, h] of rows) { if (h && !owned.has(h)) continue; const [size, keys] = DB.lootGroups[g]; for (const k of keys) out[k] = (out[k] || 0) + w / total / size; }
 return out;
 }
 const MIN_GAIN = 0.01; // ignore gains under 1% of the hero's power: below the model's own noise
 // For every slot of the party: what would improve it and the ways to get it. Gains compare base and
 // inherent stats only, with the enchantments now on the slot kept as they are; unique effects and
 // Lost gear (stats rolled per item) can't be valued. opts.priceOf(key): number, null = not listed,
 // undefined = unknown.
 function upgradeFinder(psd, farm, plague, opts) {
 opts = Object.assign({ priceOf: () => undefined }, opts);
 const hsm = heroSaveMap(psd), ism = itemSaveMap(psd), rstats = runeContrib(psd), sl = refStageLevel(psd), owned = ownedHeroes(psd), slots = [];
 const byType = {}; for (const k in DB.items) { const i = DB.items[k]; if (i.type === 'GEAR' && !i.lg && !i.lo) (byType[i.gt] = byType[i.gt] || []).push(+k); }
 const worn = new Set(); for (const h of psd.heroSaveDatas || []) for (const u of h.equippedItemIds || []) if (u) worn.add(String(u));
 const bag = (psd.itemSaveDatas || []).filter(it => !worn.has(String(it.UniqueId)) && (DB.items[it.ItemKey] || {}).type === 'GEAR');
 const bestGain = {}; // item → best relative gain anywhere in the party
 for (const hk of party(psd)) {
 const hs = hsm[hk]; if (!hs) continue; const known = { base: heroStats(hs, psd, rstats, sl), ism }, pw = known.base.power || 1;
 for (let slot = 0; slot < 10; slot++) {
 const gt = slotGearType(hk, slot); if (!gt) continue;
 const cur = (ism[(hs.equippedItemIds || [])[slot]] || {}).ItemKey || null, gains = [];
 for (const k of byType[gt] || []) {
 if (k === cur || DB.items[k].lvl > (hs.HeroLevel || 1)) continue;
 const g = powerDelta(hs, psd, slot, k, rstats, sl, known).dPower / pw;
 if (g >= MIN_GAIN) { gains.push({ key: k, gain: g }); if (!(bestGain[k] >= g)) bestGain[k] = g; }
 }
 gains.sort((a, b) => b.gain - a.gain);
 let mine = null; for (const it of bag) { const i = DB.items[it.ItemKey]; if (i.gt !== gt || i.lvl > (hs.HeroLevel || 1)) continue; const g = powerDelta(hs, psd, slot, it, rstats, sl, known).dPower / pw; if (g >= MIN_GAIN && (!mine || g > mine.gain)) mine = { key: it.ItemKey, uid: String(it.UniqueId), gain: g }; }
 if (gains.length || mine) slots.push({ heroKey: hk, slot, gt, current: cur, unique: !!(cur && (DB.gear[cur] || {}).uniq), gains, owned: mine });
 }
 }
 // drops per hour of every item on every stage already cleared
 const stages = [], oddsOf = {}, odds = box => (oddsOf[box] = oddsOf[box] || lootOdds(DB.boxLoot[String(box)], owned));
 for (const r of [...((farm && farm.all) || []).filter(r => r.cleared), ...((plague && plague.rows) || []).filter(r => r.cleared)]) {
 const c = DB.stageChest[String(r.key)], cr = chestRates(r.key, r.clearTime, rstats); if (!c || !cr) continue;
 const a = odds(c[0]), b = odds(c[2]), rate = k => (a[k] || 0) * cr.normal + (b[k] || 0) * cr.boss;
 let perHour = 0, score = 0; for (const k in bestGain) { const x = rate(k); perHour += x; score += x * bestGain[k]; } if (perHour > 0) stages.push({ key: String(r.key), perHour, score, gain: score / perHour, rate });
 }
 const craftRec = (psd.cubeRecipeSaveDatas || []).find(r => r.CubeKey === 600001), craftTier = craftRec ? Math.floor((craftRec.MaxUnlockRecipeKey % 1000) / 10) : 0, mats = materialCounts(psd);
 const crafts = Object.values(DB.craft).filter(c => c.k && c.tier <= craftTier).map(c => ({ type: c.type, tier: c.tier, odds: lootOdds(c.k, owned), can: c.mats.length ? Math.min(...c.mats.map(([k, q]) => Math.floor((mats[k] || 0) / q))) : 0 }));
 // act bosses already beaten; their chests are the main source of accessories. The save keeps the
 // tradable and untradable soulstone apart (and some as "...900" variants): any of them opens the fight.
 const maxI = DB.stageOrder.indexOf(Number((psd.commonSaveData || {}).maxCompletedStage)), stones = materialCounts(psd, () => true);
 const bosses = Object.keys(DB.bossChest).filter(k => DB.stageOrder.indexOf(+k) <= maxI).map(k => ({ key: k, odds: odds(DB.bossChest[k][0]), have: DB.bossChest[k][1].reduce((a, x) => a + (stones[x] || 0) + (stones[x * 1000 + 900] || 0), 0) }));
 const sum = (list, f) => list.reduce((a, x) => a + f(x), 0), avg = (list, f) => { const w = sum(list, f); return w > 0 ? sum(list, x => f(x) * x.gain) / w : 0; };
 for (const s of slots) {
 const own = s.owned;
 const trade = s.gains.filter(g => !DB.items[g.key].nt).slice(0, 4).map(g => Object.assign({ price: opts.priceOf(g.key) }, g));
 s.market = trade.find(g => g.price > 0) || null; s.toPrice = s.market ? [] : trade.filter(g => g.price === undefined).map(g => g.key);
 let f = null; for (const st of stages) { const h = sum(s.gains, g => st.rate(g.key)); if (h > 0) { const gain = avg(s.gains, g => st.rate(g.key)), score = h * gain; if (!f || score > f.score) f = { key: st.key, hours: 1 / h, gain, score }; } } s.farm = f;
 let c = null; for (const k of crafts) { const p = sum(s.gains, g => k.odds[g.key] || 0); if (p > 0 && (!c || (k.can > 0) - (c.can > 0) > 0 || ((k.can > 0) === (c.can > 0) && p > c.p))) c = { type: k.type, tier: k.tier, p, can: k.can, gain: avg(s.gains, g => k.odds[g.key] || 0) }; } s.craft = c;
 let b = null; for (const x of bosses) { const p = sum(s.gains, g => x.odds[g.key] || 0); if (p > 0) { const gain = avg(s.gains, g => x.odds[g.key] || 0), score = p * gain; if (!b || (x.have > 0) - (b.have > 0) > 0 || ((x.have > 0) === (b.have > 0) && score > b.score)) b = { key: x.key, p, gain, have: x.have, score }; } } s.boss = b;
 s.top = s.gains.length ? s.gains[0].gain : own.gain;
 s.reach = Math.max(own ? own.gain : 0, s.market ? s.market.gain : 0, f ? f.gain : 0, c && c.can > 0 ? c.gain : 0, b && b.have > 0 ? b.gain : 0);
 }
 slots.sort((a, b) => (b.owned ? 1 : 0) - (a.owned ? 1 : 0) || b.reach - a.reach || b.top - a.top);
 stages.sort((a, b) => b.score - a.score); // often and good, not just often
 // chance that a synthesis the player can do right now gives something useful
 const synths = cubePlan(psd, opts).groups.filter(g => g.times > 0 && g.levels.length).map(g => {
 let p = 0; for (const [gr, x] of g.odds) for (const [lv, y] of g.levels) { const dk = DB.synthLoot[`${g.kind}:${lv}:${gr}`]; if (dk) { const o = lootOdds(dk, owned); for (const k in o) if (bestGain[k]) p += o[k] * x / 100 * y / 100; } }
 return { kind: g.kind, grade: g.grade, times: g.times, p };
 }).filter(x => x.p > 0);
 return { slots, stages: stages.slice(0, 3).map(x => ({ key: x.key, perHour: x.perHour, gain: x.gain })), synths };
 }

 // ── Backup of the page's own data ──────────────────────────────────────────
 // Everything the player would miss if the browser's storage were cleared. Caches (prices, news)
 // are left out. cleanBackup() rebuilds each entry from scratch, so a damaged or hand-made file
 // can only bring in values of the expected shape.
 const num = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi, BIG = 1e15;
 const mapOf = (o, key, val) => { const r = {}; if (o && typeof o === 'object' && !Array.isArray(o)) for (const k of Object.keys(o).slice(0, 5000)) if (key.test(k) && k !== '__proto__') { const v = val(o[k]); if (v !== undefined) r[k] = v; } return r; };
 const listOf = (a, val, max) => (Array.isArray(a) ? a.slice(-(max || 2000)).map(val).filter(x => x !== undefined) : []);
 const numIn = (lo, hi) => x => (num(x, lo, hi) ? x : undefined), text = (x, n) => String(x == null ? '' : x).replace(/[<>&"'`]/g, '').slice(0, n), pair = p => (Array.isArray(p) && num(p[0], 1, BIG) && num(p[1], 0, BIG) ? [p[0], p[1]] : undefined), KEY = /^\d{1,9}$/;
 const word = x => (/^[\w.-]{1,20}$/.test(String(x)) ? String(x) : undefined);
 const BACKUP = {
 tbh_favgear: a => listOf(a, x => (KEY.test(String(x)) ? +x : undefined)), tbh_rscart: a => listOf(a, x => (KEY.test(String(x)) ? String(x) : undefined)),
 tbh_alerts: o => mapOf(o, KEY, numIn(0, 1e9)), tbh_records: o => mapOf(o, KEY, numIn(1, 1e5)), tbh_clearcal: o => mapOf(o, KEY, numIn(1, 1e5)),
 tbh_clearmodel: o => mapOf(o, KEY, x => (x && num(x.hp, 1, BIG) && num(x.waves, 0, 1e4) && num(x.clearSec, 1, 1e5) ? { hp: x.hp, waves: x.waves, clearSec: x.clearSec } : undefined)),
 tbh_progress: a => listOf(a, p => (p && num(p.t, 1, BIG) ? Object.fromEntries(['t', 'h', 'dps', 'ehp', 'gold', 'lvl', 'cube', 'stage', 'm'].filter(k => num(p[k], 0, BIG)).map(k => [k, p[k]])) : undefined), 400),
 tbh_pricehist: o => mapOf(o, /^\d+\|[^<>"&]{1,120}$/, a => listOf(a, pair, 40)), tbh_worthhist: o => mapOf(o, /^\w{1,8}$/, a => listOf(a, pair, 60)),
 tbh_statuscal: o => ({ on: !(o && o.on === false), h: mapOf(o && o.h, KEY, x => ({ sig: text(x && x.sig, 12), v: mapOf(x && x.v, /^[A-Za-z]{1,30}$/, y => text(y, 24)) })) }),
 tbh_sellslots: a => (Array.isArray(a) ? a.slice(0, 20).map(s => (s && num(s.listedAt, 1, BIG) ? { id: text(s.id, 120), name: text(s.name, 80), dname: text(s.dname, 80), type: s.type === 'mat' ? 'mat' : 'gear', key: +s.key || 0, grade: text(s.grade, 20), listedAt: s.listedAt } : null)) : []),
 };
 const SETTINGS = ['tbh_loc', 'tbh_cur', 'tbh_theme', 'tbh_farmhz', 'tbh_farmsort', 'tbh_sellonly', 'tbh_chestvol', 'tbh_cubetier', 'tbh_dispmin', 'tbh_dispgoal'];
 // raw: { storageKey: string } as read from localStorage
 function makeBackup(raw, now) {
 const data = {}; for (const k in BACKUP) if (raw[k] != null) { try { data[k] = BACKUP[k](JSON.parse(raw[k])); } catch (e) { /* unreadable entry: nothing to save */ } }
 for (const k of SETTINGS) if (raw[k] != null && word(raw[k]) !== undefined) data[k] = word(raw[k]);
 return { app: 'tbh-copilot', v: 1, at: now, data };
 }
 function cleanBackup(o) {
 if (!o || o.app !== 'tbh-copilot' || o.v !== 1 || !o.data || typeof o.data !== 'object') return null;
 const out = {}; for (const k in BACKUP) if (Object.prototype.hasOwnProperty.call(o.data, k)) out[k] = BACKUP[k](o.data[k]);
 for (const k of SETTINGS) if (typeof o.data[k] === 'string' && word(o.data[k]) !== undefined) out[k] = o.data[k];
 return Object.keys(out).length ? out : null;
 }
 // Combine a cleaned backup with what is stored now. Nothing is deleted: lists are united, the
 // better record and the longer history win, and for single values the current one stays.
 function mergeBackup(raw, inc) {
 const cur = cleanBackup(makeBackup(raw, 0)) || {}, out = {};
 for (const k in inc) {
 const a = cur[k], b = inc[k];
 if (a === undefined) out[k] = b;
 else if (k === 'tbh_favgear' || k === 'tbh_rscart') out[k] = [...new Set([...a, ...b])];
 else if (k === 'tbh_progress') out[k] = b.reduce((l, p) => mergeSnapshot(l, p), a);
 else if (k === 'tbh_records') { out[k] = Object.assign({}, b, a); for (const s in b) if (a[s] > b[s]) out[k][s] = b[s]; }
 else if (k === 'tbh_pricehist' || k === 'tbh_worthhist') { out[k] = Object.assign({}, b, a); for (const s in b) if (a[s]) { const t = new Map([...b[s], ...a[s]].map(p => [p[0], p])); out[k][s] = [...t.values()].sort((x, y) => x[0] - y[0]).slice(-(k === 'tbh_pricehist' ? 40 : 60)); } }
 else if (k === 'tbh_statuscal') out[k] = { on: a.on, h: Object.assign({}, b.h, a.h) };
 else if (k === 'tbh_sellslots') out[k] = a.some(Boolean) ? a : b;
 else if (typeof a === 'string') out[k] = a;
 else out[k] = Object.assign({}, b, a);
 }
 const raws = {}; for (const k in out) raws[k] = typeof out[k] === 'string' ? out[k] : JSON.stringify(out[k]); return raws;
 }

 // ── Calibration against the in-game status screen ───────────────────────────
 // The player types what the game shows; each figure is converted to the stored unit and compared
 // with the model. unit = stored units per displayed one; speeds may be shown raw or per second.
 const STATUS_FIELDS = { AttackDamage: [1], AttackSpeed: [1, 100], CriticalChance: [10], CriticalDamage: [10], CastSpeed: [1, 100], CooldownReduction: [10],
 MaxHp: [1], Armor: [1], DodgeChance: [10], BlockChance: [10], DamageReduction: [10] };
 const CAL_OK = 0.01, CAL_MAX = 3; // within 1% = same (the screen rounds); beyond x3 = more likely a typo
 // "7,980" / "7.980" / "377,9" / "8.0k": a separator can mean thousands or decimals, so return every reading
 function readNumber(text) {
 const m = String(text == null ? '' : text).trim().replace(/[\s\u00a0%+]/g, '').match(/^(\d[\d.,]*)([kKmM]?)$/); if (!m) return [];
 const mul = m[2] ? (/k/i.test(m[2]) ? 1e3 : 1e6) : 1, raw = m[1], seps = raw.match(/[.,]/g) || [], out = new Set();
 if (!seps.length) out.add(+raw);
 else {
 const last = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(',')), digits = raw.slice(last + 1).length;
 if (seps.length === 1 || seps[seps.length - 1] !== seps[0]) out.add(+(raw.slice(0, last).replace(/[.,]/g, '') + '.' + raw.slice(last + 1)));
 if (digits === 3 && (seps.length === 1 || seps.every(c => c === seps[0]))) out.add(+raw.replace(/[.,]/g, ''));
 }
 return [...out].filter(Number.isFinite).map(n => n * mul);
 }
 // a short fingerprint of everything that feeds a hero's stats, to tell when typed figures are stale
 function buildSignature(psd, heroKey) {
 const h = heroSaveMap(psd)[heroKey]; if (!h) return null;
 const ism = itemSaveMap(psd), it = u => { const i = ism[u]; return i ? [i.ItemKey, (i.EnchantData || []).map(e => e ? [e.StatModKey, e.Tier, e.Value] : 0)] : 0; };
 const txt = JSON.stringify([h.HeroLevel, (h.equippedItemIds || []).map(it), (psd.attributeSaveDatas || []).filter(a => a.Level > 0 && (DB.attributes[a.Key] || {}).hero === heroKey).map(a => [a.Key, a.Level]), relicStatLines(psd, ism), Object.keys(RUNE_MAP).map(k => runeContrib(psd)[k] || 0)]);
 let x = 5381; for (let i = 0; i < txt.length; i++) x = ((x * 33) ^ txt.charCodeAt(i)) >>> 0; return x.toString(36);
 }
 // typed = { heroKey: { sig, v: { Stat: "text", BasicDps: "text" } } } → per hero: rows to show, and
 // `lines` to put in psd.__cal so every calculation uses the corrected stats.
 function statusCheck(psd, typed) {
 const clean = Object.assign({}, psd, { __cal: null }), hsm = heroSaveMap(clean), out = {};
 for (const hk of party(clean)) {
 if (!hsm[hk]) continue;
 const base = heroStats(hsm[hk], clean), t = (typed || {})[hk] || {}, v = t.v || {}, rows = [], lines = [];
 const pick = (cands, model) => cands.slice().sort((a, b) => model > 0 ? Math.abs(Math.log((a || 1e-9) / model)) - Math.abs(Math.log((b || 1e-9) / model)) : a - b)[0];
 for (const st in STATUS_FIELDS) {
 const model = base.stats[st] || 0, nums = readNumber(v[st]), typedIt = String(v[st] == null ? '' : v[st]).trim() !== '';
 const row = { st, model, shown: null, state: typedIt ? 'unreadable' : 'empty', ratio: null };
 if (nums.length) {
 row.shown = pick(nums.flatMap(n => STATUS_FIELDS[st].map(u => n * u)), model);
 if (!model) { row.state = row.shown > 0 ? 'missing' : 'ok'; if (row.shown > 0) lines.push([st, 'FLAT', row.shown]); }
 else {
 row.ratio = row.shown / model; const off = Math.abs(row.ratio - 1);
 row.state = off <= CAL_OK ? 'ok' : row.ratio > CAL_MAX || row.ratio < 1 / CAL_MAX ? 'check' : 'off';
 if (row.state === 'off') lines.push([st, 'MULTIPLICATIVE', (row.ratio - 1) * PARAMS.PERCENT_DIVISOR]);
 }
 }
 rows.push(row);
 }
 // the game's "Basic Attack DPS": report which of our formulas it agrees with; never applied
 const fixed = heroStats(hsm[hk], Object.assign({}, psd, { __cal: { [hk]: lines } })), s = fixed.stats, el = autoElementOf(hk), mult = dmgMult(s, deliveryOf(hk), el), hit = avgHit(s) * atkPerSec(s);
 const forms = { plain: hit, bonuses: hit * mult, attack: hit * PARAMS.BASIC_ATTACK_MULT, full: hit * PARAMS.BASIC_ATTACK_MULT * mult }, dn = readNumber(v.BasicDps);
 let dps = null;
 if (dn.length) { const best = dn.flatMap(n => Object.keys(forms).map(f => ({ f, shown: n, ratio: n / forms[f] }))).sort((a, b) => Math.abs(Math.log(a.ratio)) - Math.abs(Math.log(b.ratio)))[0]; dps = Object.assign(best, { model: forms[best.f], full: forms.full, match: Math.abs(best.ratio - 1) <= 0.03 }); }
 out[hk] = { heroKey: hk, cls: base.cls, rows, lines, dps, dpsForms: forms, stale: !!(t.sig && rows.some(x => x.state !== 'empty') && t.sig !== buildSignature(clean, hk)) };
 }
 return out;
 }

 // ── Progress history ───────────────────────────────────────────────────────
 // A few numbers per save, dated by the save itself, so loading an old backup fills in its own
 // day. MODEL marks how DPS/EHP were computed: points from another model aren't comparable.
 const MODEL = 3; // 3: Lost gear uses its own rolled stats
 function progressSnapshot(psd, rec) {
 const cs = psd.commonSaveData || {}, t = ticksToMs(cs.lastSavedTime); if (!t) return null;
 const i = DB.stageOrder.indexOf(Number(cs.maxCompletedStage));
 return { t, h: Math.round((cs.playTime || 0) / 360) / 10, dps: Math.round(rec.meta.partyDPS), ehp: Math.round(rec.heroes.reduce((a, h) => a + h.ehp, 0)),
 gold: gold(psd), lvl: maxPartyLevel(psd), cube: (psd.cubeSaveLevelData || {}).Level || 0, stage: i >= 0 ? DB.stageOrder[i] : null, m: MODEL };
 }
 // one point per calendar day (the latest save of that day wins), oldest first
 function mergeSnapshot(list, snap, max) {
 const day = t => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
 const out = (Array.isArray(list) ? list : []).filter(p => p && p.t > 0); if (!snap) return out;
 const j = out.findIndex(p => day(p.t) === day(snap.t));
 if (j < 0) out.push(snap); else if (snap.t >= out[j].t) out[j] = snap; else return out;
 out.sort((a, b) => a.t - b.t);
 return out.length > (max || 400) ? out.slice(out.length - (max || 400)) : out;
 }

 function cubePlan(psd, opts) {
 opts = opts || {};
 const lvl = (psd.cubeSaveLevelData || {}).Level || 1, exp = (psd.cubeSaveLevelData || {}).Exp || 0;
 const syn = (psd.cubeRecipeSaveDatas || []).find(r => r.CubeKey === 100001);
 const maxTier = syn ? Math.floor((syn.MaxUnlockRecipeKey % 1000) / 10) : 1;
 const sp = spareItems(psd, opts), kept = sp.kept, groups = {}; let gold = 0, cubeExp = 0;
 for (const i of sp.items) {
 gold += i.gold * i.qty; cubeExp += i.exp * i.qty;
 if (!i.kind || !i.grade || i.grade === 'COSMIC') continue;
 const e = groups[i.kind + i.grade] = groups[i.kind + i.grade] || { kind: i.kind, grade: i.grade, have: 0, levels: [], gold: 0 };
 e.have += i.qty; e.gold += i.gold * i.qty; if (i.level != null) for (let n = 0; n < i.qty; n++) e.levels.push(i.level);
 }
 const out = Object.values(groups).map(e => {
 const gi = DB.grades.indexOf(e.grade), relic = e.kind === 'Relic' || e.kind === 'Reliquary';
 const odds = pct((relic ? DB.synth.relicOdds : DB.synth.odds)[e.grade], [gi, gi + 1, gi + 2].map(n => DB.grades[n]));
 const rec = e.levels.length && !relic ? synthRecipe(e.kind, e.levels, maxTier) : null;
 const usable = e.kind === 'Gear' || e.kind === 'Accessory' ? (rec ? rec.usable : Math.min(e.have, SYNTH_NEED - 1)) : e.have;
 const needCube = Object.keys(SYNTH_CUBE).filter(g => gi >= DB.grades.indexOf(g)).reduce((a, g) => Math.max(a, SYNTH_CUBE[g]), 1);
 const times = lvl >= needCube ? Math.floor(usable / SYNTH_NEED) : 0;
 return { kind: e.kind, grade: e.grade, have: e.have, times, missing: times ? 0 : Math.max(0, SYNTH_NEED - usable), needCube: lvl < needCube ? needCube : null,
 odds, levels: rec ? rec.levels : [], tier: rec ? rec.tier : null, goldPerSynth: e.gold ? Math.round(e.gold / e.have * SYNTH_NEED) : 0 };
 }).sort((a, b) => (b.times > 0) - (a.times > 0) || DB.grades.indexOf(b.grade) - DB.grades.indexOf(a.grade) || a.kind.localeCompare(b.kind));
 const nextTier = DB.synth.tierCube[String(maxTier + 1)] ? maxTier + 1 : null, at = nextTier ? DB.synth.tierCube[String(nextTier)] : null;
 const range = nextTier ? DB.synth.rows.filter(r => r[0] === 'Gear' && r[1] === nextTier) : [];
 const expLeft = at && at > lvl ? Math.max(0, DB.synth.cubeLevels.slice(lvl - 1, at - 1).reduce((a, b) => a + b, 0) - exp) : 0;
 return { level: lvl, maxTier, groups: out, kept, gold: Math.round(gold), cubeExp: Math.round(cubeExp),
 next: nextTier ? { tier: nextTier, cubeLevel: at, expLeft: Math.round(expLeft), minLvl: Math.min(...range.map(r => r[4])), maxLvl: Math.max(...range.map(r => r[5])) } : null };
 }

 function synthesisPlan(psd) {
 return cubePlan(psd).groups.filter(g => g.times > 0 && (g.kind === 'Gear' || g.kind === 'Accessory'))
 .map(g => ({ kind: g.kind, grade: g.grade, have: g.have, need: SYNTH_NEED, fuses: g.times, nextGrade: DB.grades[DB.grades.indexOf(g.grade) + 1] }));
 }


 function forecast(psd, level, idle, goldPerSec) {
 return { nextLevel: level.map(l => ({ heroKey: l.heroKey, etaSec: l.etaSec })).filter(x => x.etaSec),
 idleCapSec: idle && idle.unlocked ? idle.cap : null, goldPerSec: goldPerSec || null,
 gold100kSec: goldPerSec > 0 ? Math.max(0, 100000 - gold(psd)) / goldPerSec : null };
 }

 function recommend(psd, opts) {
 opts = opts || {};
 const rstats = runeContrib(psd), hsm = heroSaveMap(psd);
 const refSL = refStageLevel(psd);
 const heroes = party(psd).map(hk => hsm[hk] ? heroStats(hsm[hk], psd, rstats, refSL) : null).filter(Boolean);
 const D = heroes.reduce((a, h) => a + h.dps, 0);
 const partySkillDps = heroes.reduce((a, h) => a + (h.skillDpsEst || 0), 0);
 const partyEHP = heroes.length ? Math.min(...heroes.map(h => h.ehp)) : 0;
 const farm = bestFarm(psd, D, { heroes, measuredGoldPerSec: opts.goldPerSec, measuredExpPerSec: opts.expPerSec, measuredClearSec: opts.clearSec, clearSamples: opts.clearSamples });
 const epsCur = farm.current ? farm.current.expPerSec : (farm.bestExp ? farm.bestExp.expPerSec : 0);
 const gpsCur = farm.current ? farm.current.goldPerSec : (farm.bestGold ? farm.bestGold.goldPerSec : 0);
 const level = party(psd).map(hk => levelInfo(hsm[hk], epsCur));
 const elapsed = opts.elapsedSec != null ? opts.elapsedSec
 : (psd.commonSaveData.lastSavedTime ? (Date.now()/1000 - ticksToUnix(psd.commonSaveData.lastSavedTime)) : null);
 const idle = idleInfo(psd, elapsed);
 idle.bestPark = bestParkStage(psd, D);

 const runes = runePlan(psd, opts.goldPerSec, refSL);
 const runeTree = runeTreeStatus(psd, opts.goldPerSec, refSL);
 const gear = gearAdvisor(psd, refSL);
 const pushKey = farm.push ? farm.push.key : (farm.frontier && farm.frontier.key);
 const refKey = lastClearedKey(psd);
 const surv = pushKey ? survival(psd, heroes, D, pushKey, DB.stages[refKey] ? refKey : null) : null;
 const comp = partyComp(psd);
 const enchant = enchantAdvisor(psd, refSL);
 const ap = apAdvisor(psd, refSL);
 const pets = petAdvisor(psd);
 const alchemy = alchemyValue(psd);
 const gearProg = gearProgression(psd, farm.frontier ? farm.frontier.lvl : refSL);
 const roi = runeROI(psd, opts.goldPerSec, refSL);
 const goldShop = goldPlan(psd, opts.goldPerSec, refSL);
 const goal = farm.push ? goalPlan(psd, heroes, D, farm.push.key) : null;
 const synth = synthesisPlan(psd);
 const xp = xpForecast(psd, epsCur);
 const fc = forecast(psd, level, idle, gpsCur);
 const carry = heroes.slice().sort((a, b) => b.dps - a.dps)[0] || null;
 const actions = buildActions({ farm, runes, gear, idle, heroes, carry, comp, enchant, pets, synth });
 return {
 meta: { party: party(psd), gold: gold(psd), maxPartyLevel: maxPartyLevel(psd),
 currentStage: String(psd.commonSaveData.currentStageKey),
 partyDPS: D, partySkillDps, partyEHP, carryHero: carry ? carry.heroKey : null,
 carryShare: carry && D ? carry.dps / D : null },
 heroes, farm, level, idle, runes, runeTree, gear, survival: surv, partyComp: comp, enchant, ap,
 pets, alchemy, gearProgression: gearProg, runeROI: roi, goldPlan: goldShop, goal, synthesis: synth, xpForecast: xp, forecast: fc,
 actions, coach: actions[0] || null,
 params: PARAMS,
 };
 }

 function buildActions(x) {
 const a = [];
 if (x.runes.almostFree.length) a.push({ k: 'rune_almostfree', n: x.runes.almostFree.length,
 items: x.runes.almostFree.slice(0, 4).map(r => r.key) });
 if (x.farm.recommend && x.farm.current && x.farm.recommend.key !== x.farm.current.key)
 a.push({ k: 'farm_switch', from: x.farm.current.key, to: x.farm.recommend.key });
 else if (x.farm.push) a.push({ k: 'farm_push', to: x.farm.push.key, lvl: x.farm.push.lvl });
 // Beginner hint for the fire wall: stages 3-6..3-9 (lvl 28-31) deal fire damage. Only
 // warn while the frontier is approaching or inside that band — a player who already
 // cleared past it obviously survived and the hint would just be noise.
 { const fr = x.farm || {}, reach = Math.max((fr.current && fr.current.lvl) || 0, (fr.frontier && fr.frontier.lvl) || 0);
 if (reach >= 26 && reach <= 31 && (x.heroes || []).length) { let front = null; for (const h of x.heroes) if (!front || (h.ehp || 0) > (front.ehp || 0)) front = h;
 const st = (front && front.stats) || {}, res = (st.FireResistance || 0) + (st.AllElementalResistance || 0);
 if (res < 30) a.push({ k: 'fire_protection', lvl: reach, res: Math.round(res), hero: front && front.heroKey }); } }
 if (x.runes.firstDpsPath) a.push({ k: 'rune_dps_path', target: x.runes.firstDpsPath.target, cost: x.runes.firstDpsPath.totalCost });
 if (x.comp && x.comp.recommendTank) a.push({ k: 'party_tank', hero: x.comp.recommendTank });
 if (x.enchant && x.enchant.totalOpen > 0) a.push({ k: 'gear_enchant', n: x.enchant.totalOpen });
 if (x.gear.swaps.length) a.push({ k: 'gear_swap', n: x.gear.swaps.length });
 if (x.gear.emptyJewelry.length) a.push({ k: 'gear_jewelry', n: x.gear.emptyJewelry.length });
 if (x.synth && x.synth.length) a.push({ k: 'synthesis', grade: x.synth[0].grade, n: x.synth[0].fuses });
 if (x.pets && x.pets.bestGold && x.pets.arranged !== x.pets.bestGold.petKey) a.push({ k: 'pet_swap', pet: x.pets.bestGold.petKey });
 return a;
 }

 function ticksToUnix(ticks) { return Number(ticks) / 1e7 - 62135596800; }

 const API = { DB, PARAMS, parseSave, recommend, heroStats, powerDelta, runePlan, runeTreeStatus, gearAdvisor,
 bestFarm, idleInfo, levelInfo, survival, stageDanger, partyComp, enchantAdvisor, apAdvisor,
 xpForecast, petAdvisor, alchemyValue, gearProgression, runeROI, goldPlan, goalPlan, synthesisPlan, cubePlan, synthRecipe, spareItems, upgradeFinder, lootOdds, makeBackup, cleanBackup, mergeBackup, statusCheck, readNumber, buildSignature, STATUS_FIELDS, steamNet, disposalPlan, progressSnapshot, mergeSnapshot, MODEL, plagueFarm, chestRates, forecast,
 collect, aggregate, dps, ehp, power, mitigation,
 runeContrib, gold, party, heroSaveMap, gearStatLines, expToNext, partyExp, totalClears, cumXP, ticksToUnix, stageUnlocked,
 bestParkStage, refStageLevel, refDamage, projectLevel, fitFactor,
 bandOfLevel, dropBands, dropStages, favFarm, chestInfo, chestPlan, relicStatLines, campaignKey, difficultyOf, chestDrop, CHEST_DROP_COOLDOWN, unknownItems, versionInTitle, latestPatch, pushPricePoint, priceTrend, buildSnapshot, validSnapshot, relicUids, materialCounts, dungeonProgress, riftPlan, mitigCap, ticksToMs, backupInfo, relicSummary, inventory, storageGrid,
 OFFLINE_RUNES: { gold: OFFLINE_GOLD_RUNES, exp: OFFLINE_EXP_RUNES, unlock: OFFLINE_UNLOCK_RUNE } };
 g.TBHEngine = API;
 if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
