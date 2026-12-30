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
    repo = {"name": "AniTime",
            "description": "AniTime - the animated anime-girl clock on the lock screen. Port of AniTime 1.0.3 to jinsb (iOS 27.0 - 27.2.x).",
            "packages": [dict(pkg, script=script)]}
    path = os.path.join(ROOT, "repo.json")
    json.dump(repo, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    open(os.path.join(ROOT, "tweak.built.js"), "w", encoding="utf-8").write(script)
    print("refresh_repo: %s, %d bytes, script %d bytes" % (path, os.path.getsize(path), len(script)))

if __name__ == "__main__": main()
