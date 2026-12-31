#!/usr/bin/env python3
# make_payload.py - puts the sprites into the script.
#   ./gifs/sprites.json   { "0": {"gifs": "data:image/gif;base64,...", "still": "..."}, ... "colon": ..., "dot": ... }
#                         (made from gifs/montage.jpg with Pillow: README.md)
# into src/tweak.template.js -> src/tweak.js: the @@PAYLOAD@@ marker becomes the SPRITE_DATA object literal.
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
MARK = "@@PAYLOAD@@"

def main():
    # fetcher.py writes gifs/sprites.json next to itself (src/gifs); the old layout had it in the root
    sprites_path = os.path.join(HERE, "gifs", "sprites.json")
    if not os.path.exists(sprites_path):
        sprites_path = os.path.join(ROOT, "gifs", "sprites.json")
    if not os.path.exists(sprites_path):
        sys.exit("make_payload: gifs/sprites.json is missing - run src/fetcher.py (README.md)")
    sprites = json.load(open(sprites_path, encoding="utf-8"))
    names = [str(i) for i in range(10)] + ["colon", "dot"]
    for k in names:
        v = sprites.get(k)
        if not isinstance(v, dict) or not str(v.get("gifs", "")).startswith("data:image/gif;base64,"):
            sys.exit("make_payload: sprite %s in gifs/sprites.json is not a data: URI of a GIF" % k)
    wanted = {"gifs": {k: sprites[k]["gifs"] for k in names},
              "static": {k: (sprites[k].get("still") or sprites[k]["gifs"]) for k in names}}
    literal = json.dumps(wanted, separators=(",", ":"))
    template = open(os.path.join(HERE, "tweak.template.js"), encoding="utf-8").read()
    line = "const SPRITE_DATA = " + MARK + ";"
    if line not in template:
        sys.exit("make_payload: the line %r is missing in the template" % line)
    out = template.replace(line, "const SPRITE_DATA = " + literal + ";", 1)
    if MARK in out:
        sys.exit("make_payload: the %s marker is still in the script after the replacement" % MARK)
    open(os.path.join(HERE, "tweak.js"), "w", encoding="utf-8").write(out)
    print("make_payload: %d sprites -> src/tweak.js (%d bytes)" % (len(names), len(out)))

if __name__ == "__main__": main()
