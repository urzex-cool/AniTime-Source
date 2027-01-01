#!/usr/bin/env python3
# refresh_repo.py - the build step: src/tweak.js + src/package.json -> repo.json (the jinsb source) and
# tweak.built.js (the same script as a plain file, for reading and diffs).
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)

def main():
    script = open(os.path.join(HERE, "tweak.js"), encoding="utf-8").read()
    if "SPRITE_DATA" not in script:
        sys.exit("refresh_repo: src/tweak.js is not the script this build expects")
    pkg = json.load(open(os.path.join(HERE, "package.json"), encoding="utf-8"))
    cc = json.load(open(os.path.join(HERE, 'controlcenter18.json'), encoding='utf-8'))
    cc['script'] = open(os.path.join(HERE, 'controlcenter18.js'), encoding='utf-8').read()
    sb = json.load(open(os.path.join(HERE, 'snowboard.json'), encoding='utf-8'))
    sb['script'] = open(os.path.join(HERE, 'snowboard.js'), encoding='utf-8').read()
    ca = json.load(open(os.path.join(HERE, 'closeall.json'), encoding='utf-8'))
    ca['script'] = open(os.path.join(HERE, 'closeall.js'), encoding='utf-8').read()
    ss = json.load(open(os.path.join(HERE, 'splitscreen.json'), encoding='utf-8'))
    ss['script'] = open(os.path.join(HERE, 'splitscreen.js'), encoding='utf-8').read()
    cc16 = json.load(open(os.path.join(HERE, 'ios16cc.json'), encoding='utf-8'))
    cc16['script'] = open(os.path.join(HERE, 'ios16cc.js'), encoding='utf-8').read()
    gi = json.load(open(os.path.join(HERE, 'glassisland.json'), encoding='utf-8'))
    gi['script'] = open(os.path.join(HERE, 'glassisland.js'), encoding='utf-8').read()
    sp = json.load(open(os.path.join(HERE, 'statuspill.json'), encoding='utf-8'))
    sp['script'] = open(os.path.join(HERE, 'statuspill.js'), encoding='utf-8').read()
    cc15 = json.load(open(os.path.join(HERE, 'controlcenter27.json'), encoding='utf-8'))
    cc15['script'] = open(os.path.join(HERE, 'controlcenter27.js'), encoding='utf-8').read()
    repo = {"name": "AniTime",
            "description": "AniTime, ControlCenter18, SnowBoard, CloseAll, SplitScreen Duo, ClassicCC16, GlassIsland, StatusPill, ControlCenter27 for jinsb",
            "packages": [dict(pkg, script=script), cc, sb, ca, ss, cc16, gi, sp, cc15]}
    path = os.path.join(ROOT, "repo.json")
    json.dump(repo, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    open(os.path.join(ROOT, "tweak.built.js"), "w", encoding="utf-8").write(script)
    print("refresh_repo: %s, %d bytes, script %d bytes" % (path, os.path.getsize(path), len(script)))

if __name__ == "__main__": main()
