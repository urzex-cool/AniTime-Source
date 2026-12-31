#!/usr/bin/env python3
# make_payload.py - puts the sprites into the script.
#   ./gifs/sprites.json   { "0": {"gifs": "data:image/gif;base64,...", "frames": {"f": [...], "d": [...]}, ...}, ... }
#                         (made from gifs/montage.jpg with Pillow: README.md)
# into src/tweak.template.js -> src/tweak.js: the @@PAYLOAD@@ marker becomes the SPRITE_DATA object literal.
# SPRITE_DATA.frames["0"]..["9"], ["colon"], ["dot"] = { f: [a GIF of each frame], d: [its delay in ms] } — the
# script plays the frames one at a time (it does not ask SpringBoard for the frames of an animated UIImage).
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
    frames = {}
    for k in names:
        v = sprites.get(k)
        if not isinstance(v, dict) or not str(v.get("gifs", "")).startswith("data:image/gif;base64,"):
            sys.exit("make_payload: sprite %s in gifs/sprites.json is not a data: URI of a GIF" % k)
        fr = v.get("frames")
        if not (isinstance(fr, dict) and isinstance(fr.get("f"), list) and fr["f"] and isinstance(fr.get("d"), list)):
            fr = {"f": [v["gifs"]], "d": [100]}          # no frames were cut out (Pillow missing): the still only
        for u in fr["f"]:
            if not str(u).startswith("data:image/gif;base64,"):
                sys.exit("make_payload: sprite %s has a frame that is not a data: URI of a GIF" % k)
        delays = [int(x) for x in fr["d"][:len(fr["f"])]]
        delays += [100] * (len(fr["f"]) - len(delays))
        frames[k] = {"f": list(fr["f"]), "d": delays}
    wanted = {"frames": frames}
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
