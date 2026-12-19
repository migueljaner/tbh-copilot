"""Build every engine data bundle from data/game/ (see engine/extract_game.py).

    python engine/build_from_game.py

Writes engine/gamedata.js, gearnames.js, itemnames.js, materialfx.js, data/farm_stages.json,
data/rune_tree.json and any item/rune icon missing from assets/game/. Replaces the wiki pipeline
(update_data.sh + build_bundle.py), whose source stopped at 1.00.17; the shapes are unchanged.
"""
import collections, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
G = os.path.join(ROOT, 'data', 'game')
load = lambda p: json.load(open(p, encoding='utf-8'))
T, LOC, POS = (load(os.path.join(G, f)) for f in ('tables.json', 'loc.json', 'runepos.json'))
VERSION = load(os.path.join(G, 'version.json'))['version'] or sys.exit('version.json has no version')
LOCALES = ['en-US', 'pt-BR', 'es-ES', 'fr-FR', 'de-DE', 'ja-JP', 'ko-KR', 'zh-Hans', 'zh-Hant',
           'ru-RU', 'pl-PL', 'tr-TR', 'uk-UA', 'id-ID', 'th-TH', 'vi-VN']


def num(v):
    if v is None or v == '':
        return None
    try:
        f = float(v)
    except ValueError:
        return v  # a few fields hold a list, e.g. one value per hit
    return int(f) if f == int(f) else f


n0 = lambda v: num(v) or 0
names = lambda key: {l: LOC[l][key] for l in LOCALES if LOC.get(l, {}).get(key)}
EN = LOC['en-US']


def old_bundle(name):
    """The committed bundle: source of the monster portrait paths, which aren't re-extracted."""
    s = open(os.path.join(ROOT, 'engine', name), encoding='utf-8').read()
    i = s.index('{', s.index('var DB'))
    return json.JSONDecoder().raw_decode(s[i:])[0]


OLD = old_bundle('gamedata.js')
DB = {'locales': LOCALES, 'version': {'wiki': VERSION, 'save': VERSION}}

DB['heroes'] = {h['HeroKey']: {
    'cls': h['ClassType'], 'mainW': h['MainWeaponGearType'], 'subW': h['SubWeaponGearType'],
    **{k: n0(h[k]) for k in ('AttackDamage', 'AttackSpeed', 'CastSpeed', 'CriticalChance', 'CriticalDamage',
                             'MaxHp', 'Armor', 'MovementSpeed', 'CooldownReduction')},
    'name': names(h['HeroNameKey']), 'skillKey': num(h['SkillKey']), 'melee': h['IsMeleeHero'] == 'True', 'icon': OLD['heroes'][h['HeroKey']]['icon'],
} for h in T['HeroInfoData']}

DB['gearTypes'] = {g['GearType']: {'b1s': g['BaseStat1_STATTYPE'], 'b1m': g['BaseStat1_MODTYPE'],
                                   'b2s': g['BaseStat2_STATTYPE'] or None, 'b2m': g['BaseStat2_MODTYPE'] or None}
                   for g in T['GearTypeInfoData']}

DB['gear'] = {}
for g in T['GearInfoData']:
    inh = [[g[f'InherentStat{i}_STATTYPE'], g[f'InherentStat{i}_MODTYPE'], n0(g[f'InherentStat{i}_Value'])]
           for i in (1, 2, 3) if g[f'InherentStat{i}_STATTYPE'] not in ('', 'NONE')]
    DB['gear'][g['GearKey']] = {'b1': n0(g['BaseStat1_Value']), 'b2': num(g['BaseStat2_Value']), 'inh': inh,
                                'uniq': n0(g['UniqueModKey'])}

# ── items. Relics/reliquaries are PARTS of type GEAR in the game, but no hero slot takes them, so
# they get their own type and no gear type. nt:1 = the game doesn't let you list it on Steam. ──
ITEMS = {i['ItemKey']: i for i in T['ItemInfoData']}


def icon_path(i):
    ic = i['IconPath']
    if not ic:
        return None
    if i['PARTS'] in ('RELIC', 'RELIQUARY'):
        return f'/game/relics/{ic}.png'
    if i['ITEMTYPE'] == 'GEAR':
        return f"/game/gear/{i['GEARTYPE'].lower()}/{ic}.png"
    return f"/game/items/{'boxes' if i['ITEMTYPE'] == 'STAGEBOX' else 'materials'}/{ic}.png"


is_relic = lambda i: i['PARTS'] in ('RELIC', 'RELIQUARY')
LOST = {g['GearKey'] for g in T['GearInfoData'] if n0(g['EnchantPresetKey'])}
DB['items'] = {}
for k, i in ITEMS.items():
    rel = is_relic(i)
    e = {'gt': None if rel or i['ITEMTYPE'] != 'GEAR' else i['GEARTYPE'], 'grade': i['GRADE'] or None,
         'lvl': num(i['Level']), 'type': 'RELIC' if rel else i['ITEMTYPE'], 'icon': icon_path(i)}
    if i['CanExchangeMarketable'] != 'True':
        e['nt'] = 1
    # lg: gear retired in the June 2026 reset. It has no market flag at all and no drop, recipe or
    # synthesis gives it any more; the game won't synthesize it. sy: materials the Cube accepts.
    if i['ITEMTYPE'] == 'GEAR' and i['CanExchangeMarketable'] == '':
        e['lg'] = 1
    if i['ItemSynthesisType'] == 'Material':
        e['sy'] = 1
    # lo: rift "Lost" gear, whose stats are rolled per item, so the template says nothing of its worth
    if i['GearKey'] in LOST:
        e['lo'] = 1
    DB['items'][k] = e

DB['skills'] = {s['SkillKey']: {
    'act': s['ACTIVATIONTYPE'], 'cd': num(s['ActivationValue']), 'lvlKey': num(s['SkillLevelKey']),
    'delivery': s['DamageDeliveryType'] or None, 'base': num(s['Value']), 'slot': s['SLOTTYPE'],
    'dmgType': s['DamageType'] or None} for s in T['SkillInfoData']}
DB['skillLevels'] = collections.defaultdict(dict)
for r in T['SkillLevelInfoData']:
    DB['skillLevels'][r['SkillLevelKey']][r['Level']] = num(r['Value'])
DB['passives'] = {p['PassiveSkillKey']: {'st': p['STATTYPE'], 'mt': p['MODTYPE'], 'v': num(p['Value'])}
                  for p in T['PassiveSkillInfoData']}
DB['attributes'] = {a['AttributeKey']: {'hero': num(a['HeroKey']), 'grp': num(a['GroupKey']), 'atype': a['ATTRIBUTETYPE'],
                                        'val': num(a['Value']), 'req': num(a['RequiredPoint']), 'max': num(a['MaxLevel'])}
                    for a in T['AttributeInfoData']}
DB['attributeGroups'] = {g['AttributeGroupKey']: n0(g['RequiredAllocatedPoint']) for g in T['AttributeGroupInfoData']}

# ── runes ──
RUNES = {r['RuneKey']: r for r in T['RuneInfoData']}
DB['runes'] = {k: {'max': num(r['MaxLevel']), 'prevReq': num(r['PrevNodeRequiredLevel']), 'ldk': num(r['LevelDataKey']),
                   'next': (int(r['NextRuneKey']) if r['NextRuneKey'].isdigit() else r['NextRuneKey']) or None,
                   'name': names(r['NameKey'])} for k, r in RUNES.items()}
edges = [[int(k), int(x)] for k, r in RUNES.items() for x in r['NextRuneKey'].split()]
targets = {b for _, b in edges}
starts = [int(k) for k in RUNES if int(k) not in targets]
DB['runeTree'] = {'starts': starts, 'edges': edges}
DB['runeLevels'] = collections.defaultdict(dict)
for r in T['RuneLevelInfoData']:
    DB['runeLevels'][r['LevelKey']][r['Level']] = {'cost': n0(r['CostValue']), 'costItem': num(r['CostItemKey']),
                                                   'st': r['STATTYPE'], 'v': n0(r['Value'])}


def rune_cat(s):
    if s.startswith('AllHero') or any(x in s for x in ('AttackDamage', 'AttackSpeed', 'Armor', 'Critical', 'MoveSpeed')):
        return 'combat'
    if 'OfflineReward' in s: return 'offline'
    if 'Gold' in s: return 'gold'
    if 'Exp' in s: return 'exp'
    if any(x in s for x in ('Chest', 'Drop', 'AutoOpen', 'Cube')) or s.startswith('Open'): return 'loot'
    return 'qol'


DB['runeNodes'] = {}
for k, r in RUNES.items():
    x, y = POS[k]
    st = DB['runeLevels'][r['LevelDataKey']]['1']['st']
    DB['runeNodes'][k] = {'x': round(x), 'y': round(-y) or 0, 'cat': rune_cat(st), 'icon': f"/game/runes/{r['IconPath']}.png"}
xs, ys = ([n[a] for n in DB['runeNodes'].values()] for a in 'xy')
DB['runeBounds'] = {'minX': min(xs), 'maxX': max(xs), 'minY': min(ys), 'maxY': max(ys)}

lv = {int(r['Level']): num(r['ExpForLevelUp']) for r in T['LevelInfoData']}
DB['levels'] = [lv.get(i, 0) or 0 for i in range(1, 101)]

# ── stages. DB.stages (what the farm optimizer ranks) stays the normal campaign; every other area
# (act bosses, Plaguelands, dungeons, rifts, guild bosses) is in DB.areas for labels only. ──
MON = {m['MonsterKey']: m for m in T['MonsterInfoData']}
SL = {r['StageLevel']: {'atk': num(r['MonsterAtkDmgMultiplier']), 'hp': num(r['MonsterHpMultiplier']),
                        'gold': num(r['MonsterGoldMultiplier']), 'exp': num(r['MonsterExpMultiplier'])}
      for r in T['StageLevelInfoData']}
STAGES = sorted(T['StageInfoData'], key=lambda s: int(s['StageKey']))
mons_of = lambda s: [(MON[a], int(w)) for a, w in (x.split('_') for x in s['Monsters'].split()) if a in MON]
MAIN = [s for s in STAGES if s['STAGETYPE'] == 'NORMAL']
label = lambda s: f"{s['Act']}-{s['StageNo']}"


def expected(s):
    """Expected HP / gold / exp of one clear: waves x monsters (spawn-weighted) plus the boss."""
    ms, m = mons_of(s), SL[s['StageLevel']]
    tot, cnt = sum(w for _, w in ms), int(s['WaveAmount']) * int(s['WaveMonsterAmount'])
    boss = MON.get(s['BossMonsterKey'])
    out = {}
    for f, k, b in (('hp', 'MaxLife', 'BossHpMultiplier'), ('gold', 'RewardGold', 'BossGoldMultiplier'),
                    ('exp', 'RewardExp', 'BossExpMultiplier')):
        v = cnt * sum(n0(x[k]) * w for x, w in ms) / tot
        if boss:
            v += n0(boss[k]) * n0(s[b]) / 1000
        out[f] = v * m[f] / 100 / (1 if f == 'hp' else 10)
    return out, cnt


farm = []
DB['stages'], DB['stageThreat'] = {}, {}
CD = lambda k: num(ITEMS[k]['DropCooldown']) if k in ITEMS else None
for s in MAIN:
    k, (e, cnt) = s['StageKey'], expected(s)
    hp, gold, exp = round(e['hp']), round(e['gold']), round(e['exp'])
    row = {'label': label(s), 'act': num(s['Act']), 'no': num(s['StageNo']), 'lvl': num(s['StageLevel']),
           'diff': s['STAGEDIFFICULITY'], 'waves': num(s['WaveAmount']), 'totalHP': hp, 'gold': gold, 'exp': exp,
           'goldPerHP': round(e['gold'] / e['hp'], 4), 'expPerHP': round(e['exp'] / e['hp'], 4), 'name': names(s['StageNameKey'])}
    DB['stages'][k] = row
    farm.append({'key': int(k), 'label': row['label'], 'act': row['act'], 'stageNo': row['no'], 'level': row['lvl'],
                 'difficulty': row['diff'], 'name': row['name'], 'waves': row['waves'], 'perWave': num(s['WaveMonsterAmount']),
                 'monsterTypes': len(mons_of(s)), 'count': cnt, 'totalHP': hp, 'expectedGold': gold, 'expectedEXP': exp,
                 'goldPerHP': row['goldPerHP'], 'expPerHP': row['expPerHP']})
    ms = {m['MonsterKey']: m for m, _ in mons_of(s)}
    if s['BossMonsterKey'] in MON:
        ms[s['BossMonsterKey']] = MON[s['BossMonsterKey']]
    rep = max(sorted(ms.values(), key=lambda m: int(m['MonsterKey'])), key=lambda m: n0(m['AttackDamage']))
    hit = n0(rep['AttackDamage']) * SL[s['StageLevel']]['atk'] / 100
    el = {DB['skills'][x]['dmgType'] for x in rep['SkillKey'].split() if x in DB['skills'] and DB['skills'][x]['dmgType']}
    DB['stageThreat'][k] = {'hit': round(hit, 1), 'dps': round(hit * n0(rep['AttackSpeed']) / 100, 1),
                            'elem': sorted(el) or None, 'nmon': len(ms), 'perWave': num(s['WaveMonsterAmount'])}
DB['stageOrder'] = [int(s['StageKey']) for s in STAGES if s['STAGETYPE'] in ('NORMAL', 'ACTBOSS')]
DB['areas'] = {s['StageKey']: {'t': s['STAGETYPE'], 'label': label(s), 'lvl': num(s['StageLevel']), 'diff': s['STAGEDIFFICULITY'],
                               'name': names(s['StageNameKey'])} for s in STAGES if s['STAGETYPE'] != 'NORMAL'}
# seconds between drops of [monster chest, stage-boss chest], from the chest's own DropCooldown
DB['chestCd'] = {s['StageKey']: [CD(s['MonsterDropItemKey']), CD(s['BossDropItemKey'])] for s in STAGES
                 if CD(s['MonsterDropItemKey']) or CD(s['BossDropItemKey'])}
DB['stageLevels'] = SL

# ── Plaguelands: same expected totals, with the intensity's monster HP / attack bonus (x10 %) ──
plague_mod = collections.defaultdict(dict)
for r in T['PlagueIntensityInfoData']:
    assert r['MODTYPE'] == 'ADDITIVE', r
    plague_mod[int(r['PlagueIntensity'])][r['STATTYPE']] = 1 + n0(r['Value']) / 1000
DB['plague'] = {}
for s in STAGES:
    if s['STAGETYPE'] != 'PLAGUE':
        continue
    mod, (e, _) = plague_mod[int(s['StageNo'])], expected(s)
    ms = {m['MonsterKey']: m for m, _ in mons_of(s)}
    ms.setdefault(s['BossMonsterKey'], MON[s['BossMonsterKey']])
    rep_ = max(sorted(ms.values(), key=lambda m: int(m['MonsterKey'])), key=lambda m: n0(m['AttackDamage']))
    hit = n0(rep_['AttackDamage']) * SL[s['StageLevel']]['atk'] / 100 * mod['AttackDamage']
    DB['plague'][s['StageKey']] = {
        'label': label(s), 'n': num(s['StageNo']), 'lvl': num(s['StageLevel']), 'diff': s['STAGEDIFFICULITY'],
        'waves': num(s['WaveAmount']), 'totalHP': round(e['hp'] * mod['MaxHp']), 'gold': round(e['gold']), 'exp': round(e['exp']),
        'hit': round(hit, 1), 'dps': round(hit * n0(rep_['AttackSpeed']) / 100, 1), 'perWave': num(s['WaveMonsterAmount'])}
DB['offlineRewards'] = {r['StageLevel']: {'gold': num(r['BaseGold']), 'exp': num(r['BaseExp']), 'kills': num(r['KillCount']),
                                          'clears': num(r['ClearCount'])} for r in T['OfflineRewardInfoData']}

# ── stat strings: {name, line} per stat ──
DB['statStrings'] = {}
stats = {m.group(2) for k in EN for m in [re.match(r'^(StatName|AccountStatName)_(\w+)$', k)] if m} | set(OLD['statStrings'])
for st in sorted(stats):
    e = {}
    nm = names('StatName_' + st) or names('AccountStatName_' + st)
    ln = names(f'Stat_{st}_FLAT') or names('AccountStat_' + st)
    if nm: e['name'] = nm
    if ln: e['line'] = ln
    DB['statStrings'][st] = {**OLD['statStrings'].get(st, {}), **e}

DB['grades'] = [g['GRADE'] for g in T['GradeInfoData']]
DB['gradeSlots'] = {}
for g in T['GradeInfoData']:
    d, e, i = (n0(g['ExtraSlotAmount_' + x]) for x in ('Decoration', 'Engraving', 'Inscription'))
    DB['gradeSlots'][g['GRADE']] = {'inherent': n0(g['InherentSlotAmount']), 'deco': d, 'engr': e, 'inscr': i, 'extra': d + e + i}

# ── stat mods; affixRep = the T4 roll the enchant advisor uses as "a typical affix". Only mods that
# gear materials can grant count: 1.3.0 added relic-only mods to the same table. ──
groups = collections.defaultdict(list)
for r in T['StatModGroupInfoData']:
    groups[r['StatModGroupKey']].append(r)
MATS = {m['ItemKey']: m for m in T['MaterialInfoData']}
gear_mods = {r['StatModKey'] for m in MATS.values() if m['StatModGroupKey'] for r in groups[m['StatModGroupKey']]}
DB['statMods'], rep = {}, {}
MODS = {}
for r in T['StatModInfoData']:
    MODS[r['StatModKey'], int(r['Tier'])] = r
    DB['statMods'][f"{r['StatModKey']}:{r['Tier']}"] = {'st': r['STATTYPE'], 'mt': r['MODTYPE'], 'min': num(r['MinValue']), 'max': num(r['MaxValue'])}
    if r['StatModKey'] not in gear_mods:
        continue
    st, v, t, cur = r['STATTYPE'], n0(r['MaxValue']), int(r['Tier']), rep.get(r['STATTYPE'])
    if t == 4:
        if cur is None or cur['tier'] != 4 or v > cur['value']:
            rep[st] = {'value': v, 'mod': r['MODTYPE'], 'tier': 4}
    elif cur is None or (cur['tier'] != 4 and t < cur['tier']):
        rep[st] = {'value': v, 'mod': r['MODTYPE'], 'tier': t}
DB['affixRep'] = rep

DB['petStats'] = collections.defaultdict(list)
for r in T['PetStatInfoData']:
    DB['petStats'][r['PetStatKey']].append({'st': r['STATTYPE'], 'mt': r['MODTYPE'], 'v': num(r['Value'])})
DB['pets'] = {p['PetKey']: {'name': names(p['NameKey']), 'statKey': num(p['StatDataKey']), 'unlock': p['UnlockCondition'],
                            'param1': num(p['Param1'])} for p in T['PetInfoData']}

# ── NPC gold / cube exp of gear: grade base x gear-type scale x level scale (both per 1000) ──
grade = {g['GRADE']: g for g in T['GradeInfoData']}
gts = {g['GearType']: g for g in T['GearTypeScaleInfoData']}
lvs = {g['Level']: g for g in T['ItemLevelScaleInfoData']}
DB['itemSell'], DB['itemCubeExp'] = {}, {}
for k, i in ITEMS.items():
    if i['ITEMTYPE'] != 'GEAR' or is_relic(i) or i['Level'] not in lvs:
        continue
    for dst, base, sc in (('itemSell', 'BaseAlchemyGold', 'AlchemyGoldScale'), ('itemCubeExp', 'BaseCubeExp', 'CubeExpScale')):
        v = n0(grade[i['GRADE']][base]) * n0(gts[i['GEARTYPE']][sc]) * n0(lvs[i['Level']][sc])
        v = (v + 500000) // 1000000
        if dst == 'itemSell' and num(i['GoldOverride']):
            v = num(i['GoldOverride'])
        if v: DB[dst][k] = v

DB['synthesis'] = {}
for r in T['SynthesisRecipeInfoData']:
    if r['ItemSynthesisType'] in ('RELIC', 'RELIQUARY'):
        continue
    cur = DB['synthesis'].get(r['GRADE'])
    if cur is None or int(r['RecipeTier']) < cur['tier']:
        DB['synthesis'][r['GRADE']] = {'amount': num(r['MaterialAmount']), 'tier': int(r['RecipeTier']),
                                       'minLvl': num(r['MinResultLevel']), 'maxLvl': num(r['MaxResultLevel'])}

# ── Cube synthesis: 9 of one grade → 1. rows = [type, tier, lowest material tier, average level needed,
# min/max result level, weights over the obtainable levels in that range]; odds = [same, +1, +2 grade]. ──
w_of = lambda g, p, ks: [n0(g.get(p + k)) for k in ks]
KS = ('SameGradeWeight', 'Higher1GradeWeight', 'Higher2GradeWeight')
rows = {(r['ItemSynthesisType'], num(r['RecipeTier']), num(r['MinMaterialTier']), n0(r['MinMaterialAverageLevel']),
         num(r['MinResultLevel']), num(r['MaxResultLevel']),
         tuple(x for x in (n0(r[f'LevelWeight{j}']) for j in (1, 2, 3, 4)) if x))
        for r in T['SynthesisRecipeInfoData'] if r['ItemSynthesisType'] in ('Gear', 'Accessory')}
DB['synth'] = {
    'rows': [[*r[:6], list(r[6])] for r in sorted(rows)],
    'levels': sorted({int(r['ItemLevel']) for r in T['SynthesisDropInfoData'] if r['ItemSynthesisType'] == 'Gear'}),
    'tierCube': {r['RecipeTier']: num(r['UnlockCubeLevel']) for r in T['CubeSubRecipeInfoData'] if r['RECIPETYPE'] == 'SYNTHESIS'},
    'odds': {g['GRADE']: w_of(g, '', KS) for g in T['GradeInfoData']},
    'relicOdds': {g['GRADE']: w_of(g, 'Relic_', KS) for g in T['GradeInfoData']},
    'cubeLevels': [n0(r['ExpForLevelUp']) for r in sorted(T['CubeLevelInfoData'], key=lambda r: int(r['Level']))]}

# ── drop finder: monster chest of each 5-level band → weighted item groups ──
g2i, drops = collections.defaultdict(list), collections.defaultdict(list)
for r in T['ItemGroupInfoData']: g2i[r['ItemGroupKey']].append(int(r['ItemKey']))
for r in T['DropInfoData']: drops[r['DropKey']].append(r)
DB['boxDrops'], used = {}, {}
for k, i in ITEMS.items():
    if i['ITEMTYPE'] == 'STAGEBOX' and re.match(r'^910\d{3}$', k):
        rows = drops.get(i['DropKey'], [])
        if rows:
            DB['boxDrops'][str(int(k[3:5]))] = [[int(d['RewardKey']), num(d['Weight']), n0(d['HeroKeyCondition'])] for d in rows]
            used.update((d['RewardKey'], 1) for d in rows)
DB['dropGroups'] = {g: [x for x in g2i[g] if DB['items'].get(str(x), {}).get('type') == 'GEAR'] for g in used}

# ── monster art: portraits already shipped, matched by monster key ──
DB['stageMonster'], DB['monsterArt'] = {}, {}
for s in STAGES:
    cand = [(s['BossMonsterKey'], True)] + [(m['MonsterKey'], False) for m, _ in mons_of(s)]
    for mk, boss in cand:
        if mk in OLD['monsterArt']:
            DB['stageMonster'][s['StageKey']] = {'mk': int(mk), 'boss': boss}
            DB['monsterArt'][mk] = {'icon': OLD['monsterArt'][mk]['icon'], 'name': names(MON[mk]['MonsterNameStringKey'])}
            break

# ── crafting recipes: materials + outcome weights by grade ──
DB['craft'] = {}
for r in T['CraftingRecipeInfoData']:
    agg = {}
    for d in drops.get(r['DropKey'], []):
        pick = d['RewardKey'] if d['RewardKey'] in ITEMS else (str(g2i[d['RewardKey']][0]) if g2i.get(d['RewardKey']) else None)
        g = ITEMS[pick]['GRADE'] if pick in ITEMS else None
        if g:
            agg.setdefault(g, {'g': g, 'rep': int(pick), 'w': 0})['w'] += n0(d['Weight'])
    if agg:
        DB['craft'][r['CraftingRecipeKey']] = {'type': r['ItemCraftingType'], 'tier': num(r['RecipeTier']),
            'mats': [[int(x) for x in t.split('_')] for t in r['Material'].split() if '_' in t], 'outs': list(agg.values())}

LABEL = {'MaxHp': 'Max HP', 'AddHpPerHit': 'Add HP Per Hit', 'HpRegenPerSec': 'HP Regen Per Sec', 'HpLeech': 'HP Leech'}
stat_label = lambda st: LABEL.get(st) or re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', st)
fmt = lambda v: ('%.2f' % v).rstrip('0').rstrip('.')


def grant_value(st, mt, lo, hi):
    """Display range. Percent stats are stored x10 (resistances x1), HP regen x100."""
    pct = mt != 'FLAT' or '{0}%' in EN.get(f'Stat_{st}_FLAT', '')
    div = 100 if st == 'HpRegenPerSec' else 10 if pct and not st.endswith('Resistance') else 1
    lo, hi = fmt(lo / div), fmt(hi / div)
    return '+' + (lo if lo == hi else lo + '~' + hi) + ('%' if pct else '')


# ── relics: colour + inherent stat roll; reliquaries only need their name (itemnames.js) ──
DB['relics'] = {}
for r in T['RelicInfoData']:
    m = MODS.get((r['InherentStatModKey'], int(r['InherentStatTier'] or 0)))
    if m:
        DB['relics'][r['ItemKey']] = {'c': r['RelicType'], 'st': m['STATTYPE'], 'mt': m['MODTYPE'],
                                      'v': grant_value(m['STATTYPE'], m['MODTYPE'], num(m['MinValue']), num(m['MaxValue']))}
# some stats have no name of their own in the game, only a line like "Dodge +{0}%": keep its label
for st in {r['st'] for r in DB['relics'].values()}:
    e = DB['statStrings'].setdefault(st, {})
    if 'name' not in e:
        e['short'] = {l: re.sub(r'\s*\+?\s*\{0\}\s*%?\s*', '', v).strip(' :') for l, v in names(f'Stat_{st}_FLAT').items()}
DB['dungeons'] = {d['StageKey']: {'ticket': num(d['SoulstoneItemKey']), 'open': num(d['OpenStageKey']), 'sec': num(d['TimeLimitSec']),
                                  'steps': [int(x) for x in d['RewardSteps'].split()]} for d in T['DungeonInfoData']}

# ── rifts: which bosses open each one, and the grade odds of its chest. Rates are per million.
# Rows tied to a DLC hero (HeroKeyCondition) are left out: they only roll when you own that hero. ──
def grade_odds(box):
    w = collections.Counter()
    for d in drops.get(ITEMS[box]['DropKey'], []):
        pick = d['RewardKey'] if d['RewardKey'] in ITEMS else str((g2i.get(d['RewardKey']) or [''])[0])
        if pick in ITEMS and not n0(d['HeroKeyCondition']):
            w[ITEMS[pick]['GRADE']] += n0(d['Weight'])
    tot = sum(w.values())
    return [[g, round(w[g] / tot * 100, 4)] for g in DB['grades'] if w[g]]


# ── chests per stage: [monster chest, expected drops per clear, boss chest, chance per clear], and what
# each chest holds: grade odds plus the share that is a contaminated relic / reliquary (161xxx, 162xxx) ──
DB['stageChest'], DB['chestLoot'] = {}, {}
for s in STAGES:
    if s['STAGETYPE'] not in ('NORMAL', 'PLAGUE'):
        continue
    a, b = s['MonsterDropItemKey'], s['BossDropItemKey']
    DB['stageChest'][s['StageKey']] = [int(a), round(int(s['WaveAmount']) * int(s['WaveMonsterAmount']) * n0(s['MonsterDropItemRateM']) / 1e6, 4),
                                       int(b), n0(s['BossDropItemRateM']) / 1e6]
    for box in (a, b):
        if box in DB['chestLoot']:
            continue
        free = [d for d in drops[ITEMS[box]['DropKey']] if not n0(d['HeroKeyCondition'])]
        tot = sum(n0(d['Weight']) for d in free)
        rel = sum(n0(d['Weight']) for d in free if (d['RewardKey'] if d['RewardKey'] in ITEMS else str((g2i.get(d['RewardKey']) or [''])[0]))[:3] in ('161', '162'))
        gw = collections.Counter()
        for d in free:
            i = ITEMS.get(d['RewardKey']) or ITEMS[str(g2i[d['RewardKey']][0])]
            # soulstones, coins and the like carry a grade too, but it says nothing about their worth
            if i['ITEMTYPE'] == 'GEAR' or i['ItemSynthesisType'] == 'Material':
                gw[i['GRADE']] += n0(d['Weight'])
        DB['chestLoot'][box] = {'g': {g: round(gw[g] / tot * 100, 5) for g in DB['grades'] if gw[g]}, 'rel': round(rel / tot * 100, 3)}

BYKEY = {s['StageKey']: s for s in STAGES}
DB['rifts'] = []
for s in STAGES:
    if s['STAGETYPE'] != 'CRACK':
        continue
    deep, src = BYKEY[s['CrackDeepStageKey']], [x for x in STAGES if x['CrackStageKey'] == s['StageKey']]
    rates = {int(x['CrackRateM']) for x in src}
    assert len(rates) == 1, (s['StageKey'], rates)
    DB['rifts'].append({'key': int(s['StageKey']), 'deep': int(deep['StageKey']), 'lvl': num(s['StageLevel']),
                        'rate': rates.pop() / 1e6, 'deepRate': int(s['CrackDeepRateM']) / 1e6,
                        'from': [int(x['StageKey']) for x in src],
                        'loot': [[g, round(p, 2)] for g, p in grade_odds(s['BossDropItemKey'])],
                        'deepLoot': [[g, round(p, 2)] for g, p in grade_odds(deep['BossDropItemKey'])]})

# ── exact gear odds: loot[dropKey] = [[group index, weight, DLC hero]], weights per 10 million of the
# rows everyone rolls (hero rows add to the pool only for players who own that hero). lootGroups holds
# the obtainable gear of each group and the group's full size. ──
DB['loot'], DB['lootGroups'], g_index = {}, [], {}


def add_loot(dk):
    if dk in DB['loot']:
        return
    base = sum(n0(d['Weight']) for d in drops[dk] if not n0(d['HeroKeyCondition']))
    out = []
    for d in drops[dk]:
        rk = d['RewardKey']
        keys = g2i.get(rk) or ([int(rk)] if rk in ITEMS else [])
        gear = [k for k in keys if DB['items'][str(k)]['type'] == 'GEAR' and not DB['items'][str(k)].get('lg')]
        w = round(n0(d['Weight']) / base * 1e7)
        if not gear or not w:
            continue
        if rk not in g_index:
            g_index[rk] = len(DB['lootGroups'])
            DB['lootGroups'].append([len(keys), gear])
        out.append([g_index[rk], w] + ([n0(d['HeroKeyCondition'])] if n0(d['HeroKeyCondition']) else []))
    DB['loot'][dk] = out
    DB['lootCond'][dk] = {h: round(sum(n0(d['Weight']) for d in drops[dk] if d['HeroKeyCondition'] == h) / base * 1e7) for h in {d['HeroKeyCondition'] for d in drops[dk] if n0(d['HeroKeyCondition'])}}


DB['lootCond'], DB['boxLoot'], DB['synthLoot'] = {}, {}, {}
for a, _, b, _ in DB['stageChest'].values():
    for box in (str(a), str(b)):
        DB['boxLoot'][box] = ITEMS[box]['DropKey']
        add_loot(ITEMS[box]['DropKey'])
for r in T['CraftingRecipeInfoData']:
    if r['CraftingRecipeKey'] in DB['craft']:
        DB['craft'][r['CraftingRecipeKey']]['k'] = r['DropKey']
        add_loot(r['DropKey'])
for r in T['SynthesisDropInfoData']:
    if r['ItemSynthesisType'] in ('Gear', 'Accessory'):
        DB['synthLoot'][f"{r['ItemSynthesisType']}:{r['ItemLevel']}:{r['GRADE']}"] = r['DropKey']
        add_loot(r['DropKey'])
# act bosses: [chest, [soulstone keys that open the fight]]
DB['bossChest'] = {}
for s in STAGES:
    if s['STAGETYPE'] == 'ACTBOSS':
        DB['bossChest'][s['StageKey']] = [int(s['BossDropItemKey']), [int(x) for x in s['SoulstoneItemKey'].split()]]
        DB['boxLoot'][s['BossDropItemKey']] = ITEMS[s['BossDropItemKey']]['DropKey']
        add_loot(ITEMS[s['BossDropItemKey']]['DropKey'])
DB['craftCube'] = {r['RecipeTier']: num(r['UnlockCubeLevel']) for r in T['CubeSubRecipeInfoData'] if r['RECIPETYPE'] == 'CRAFTING'}

# ── names. Gear names double as Steam market names, so they stay English. ──
gearnames = {k: EN[i['NameKey']] for k, i in ITEMS.items() if DB['items'][k]['type'] == 'GEAR' and i['NameKey'] in EN}
itemnames = {}
for k, i in ITEMS.items():
    if DB['items'][k]['type'] != 'GEAR':
        nm = names(i['NameKey']) or ({'en-US': i['NameKey']} if ' ' in i['NameKey'] else {})
        if nm.get('en-US'): itemnames[k] = nm

# ── materials and what they can grant ──
SLOT = {'COMMON': 'All slots'}
matfx = []
for k, m in MATS.items():
    rows = groups.get(m['StatModGroupKey'])
    if not rows or m['MATERIALTYPE'] not in ('DECORATION', 'ENGRAVING', 'INSCRIPTION'):
        continue
    count, grants = collections.Counter(r['GearGroup'] for r in rows), []
    for r in rows:
        a, b = int(r['MinTier']), int(r['MaxTier'])
        tiers = [MODS[r['StatModKey'], t] for t in range(a, b + 1) if (r['StatModKey'], t) in MODS]
        if not tiers: continue
        st, mt = tiers[0]['STATTYPE'], tiers[0]['MODTYPE']
        n = count[r['GearGroup']]
        grants.append({'slot': SLOT.get(r['GearGroup'], r['GearGroup'].capitalize()), 'stat': stat_label(st),
                       'value': grant_value(st, mt, min(num(x['MinValue']) for x in tiers), max(num(x['MaxValue']) for x in tiers)),
                       'tier': f'T{a}' if a == b else f'T{a}-{b}', 'chance': None if n == 1 else f'{100 / n:.0f}% each'})
    matfx.append({'key': k, 'name': itemnames[k]['en-US'], 'names': itemnames[k], 'grade': ITEMS[k]['GRADE'],
                  'type': m['MATERIALTYPE'].capitalize(), 'grants': grants})


def wrap(name, var, obj, head=''):
    body = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    if var == 'TBH_DB':
        js = (head + ';(function(g){\n  var DB = ' + body + ';\n  g.TBH_DB = DB;\n  if (typeof module !== "undefined" && module.exports) '
              'module.exports = DB;\n})(typeof globalThis !== "undefined" ? globalThis : this);\n')
    else:
        js = (f';(function(x){{x.{var}={body};if(typeof module!=="undefined"&&module.exports)module.exports=x.{var};}})'
              '(typeof globalThis!=="undefined"?globalThis:this);\n')
    with open(os.path.join(ROOT, 'engine', name), 'w', encoding='utf-8') as f: f.write(js)
    print(f'{name}: {len(js.encode()) // 1024} KB')


wrap('gamedata.js', 'TBH_DB', DB, '// AUTO-GENERATED by engine/build_from_game.py — do not edit by hand. Source: the game\'s own data tables\n')
wrap('gearnames.js', 'TBH_GEARNAMES', gearnames)
wrap('itemnames.js', 'TBH_ITEMNAMES', itemnames)
wrap('materialfx.js', 'TBH_MATFX', matfx)
for name, obj in (('farm_stages.json', farm), ('rune_tree.json', {
        'startNodes': starts, 'bounds': DB['runeBounds'], 'edges': [{'from': a, 'to': b} for a, b in edges],
        'nodes': [{'key': int(k), **{a: n[a] for a in ('x', 'y', 'icon')}, 'name': DB['runes'][k]['name']} for k, n in DB['runeNodes'].items()]})):
    with open(os.path.join(ROOT, 'data', name), 'w', encoding='utf-8') as f: json.dump(obj, f, ensure_ascii=False)

copied, missing = 0, set()
for p in {i['icon'] for i in DB['items'].values() if i['icon']} | {n['icon'] for n in DB['runeNodes'].values()}:
    dst, src = os.path.join(ROOT, 'assets', p[1:]), os.path.join(G, 'icons', os.path.basename(p))
    if os.path.exists(dst): continue
    if not os.path.exists(src): missing.add(p); continue
    os.makedirs(os.path.dirname(dst), exist_ok=True); shutil.copyfile(src, dst); copied += 1
print(f'icons: {copied} added, {len(missing)} missing', sorted(missing)[:8])
print({k: len(v) for k, v in DB.items()}, 'materials', len(matfx))
