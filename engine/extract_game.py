"""Read the game's own data tables from a local install (or a zip of TaskBarHero_Data).

    python engine/extract_game.py <TaskBarHero_Data folder or .zip> [Version.txt]

Writes data/game/ (gitignored): tables.json (every CSV TextAsset in sharedassets0.assets),
loc.json (string tables per locale), runepos.json (rune-page layout) and icons/. Read-only on
the game; needs `pip install UnityPy`. Then run engine/build_from_game.py.
Approach to the CSV TextAssets and localization bundles learned from GRB/tbh-analizer (MIT).
"""
import csv, io, json, os, re, shutil, sys, tempfile, zipfile
import UnityPy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'game')
ICON = re.compile(r'^(Item_\d+|(?:[A-Z]+|RELIC|RELIQUARY)_\d{6})$')


def open_source(src, tmp):
    """Return the data folder, unpacking only the files needed when given a zip."""
    if os.path.isdir(src):
        return src
    with zipfile.ZipFile(src) as z:
        for i in z.infolist():
            base = i.filename.replace('\\', '/').split('/')[-1]
            if base in ('sharedassets0.assets', 'sharedassets0.assets.resS', 'level0',
                        'globalgamemanagers', 'globalgamemanagers.assets') or base.startswith('localization-'):
                with z.open(i) as a, open(os.path.join(tmp, base), 'wb') as b:
                    shutil.copyfileobj(a, b)
    return tmp


def find(folder, pred):
    return sorted(os.path.join(d, f) for d, _, fs in os.walk(folder) for f in fs if pred(f))


def dump(name, obj):
    with open(os.path.join(OUT, name), 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False)


def main():
    src = sys.argv[1]
    os.makedirs(os.path.join(OUT, 'icons'), exist_ok=True)
    with tempfile.TemporaryDirectory(dir=os.path.join(ROOT, 'data')) as tmp:
        d = open_source(src, tmp)
        env = UnityPy.load(os.path.join(d, 'sharedassets0.assets'))
        tables, sprites = {}, {}
        for o in env.objects:
            if o.type.name == 'TextAsset':
                t = o.read()
                text = t.m_Script if isinstance(t.m_Script, str) else bytes(t.m_Script).decode('utf-8')
                r = csv.DictReader(io.StringIO(text.lstrip('\ufeff'), newline=''))
                if r.fieldnames and len(r.fieldnames) > 1:
                    tables[t.m_Name] = list(r)
            elif o.type.name == 'Sprite':
                sprites.setdefault(o.peek_name(), o)
        rune_icons = {r['IconPath'] for r in tables['RuneInfoData']}
        n = 0
        for name, o in sprites.items():
            if ICON.match(name) or name in rune_icons:
                o.read().image.save(os.path.join(OUT, 'icons', name + '.png'))
                n += 1
        shared, rows = {}, []
        for p in find(d, lambda f: f.startswith('localization-')):
            for o in UnityPy.load(p).objects:
                if o.type.name != 'MonoBehaviour':
                    continue
                t = o.read_typetree()
                if 'm_TableCollectionName' in t:
                    shared[o.path_id] = {e['m_Id']: e['m_Key'] for e in t['m_Entries']}
                elif 'm_LocaleId' in t:
                    rows.append(t)
        loc = {}
        for t in rows:
            keys = shared.get(t['m_SharedData']['m_PathID'], {})
            dst = loc.setdefault(t['m_LocaleId']['m_Code'], {})
            for e in t['m_TableData']:
                if e['m_Id'] in keys:
                    dst[keys[e['m_Id']]] = e['m_Localized']
        pos = {}
        lvl = UnityPy.load(os.path.join(d, 'level0'))
        for o in lvl.objects:
            if o.type.name == 'RectTransform':
                t = o.read()
                m = re.match(r'^RuneNode_(\d+)$', t.m_GameObject.read().m_Name)
                if m:
                    pos[m.group(1)] = [t.m_AnchoredPosition.x, t.m_AnchoredPosition.y]
    dump('tables.json', tables); dump('loc.json', loc); dump('runepos.json', pos)
    ver = open(sys.argv[2], encoding='utf-8-sig').read().strip() if len(sys.argv) > 2 else None
    dump('version.json', {'version': ver})
    print(f'version {ver}: {len(tables)} tables, {len(loc)} locales, {len(pos)} rune nodes, {n} icons')


main()
