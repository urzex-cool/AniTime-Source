#!/usr/bin/env python3
# fetcher.py - puts the AniTime sprites into ./gifs and builds src/tweak.js and repo.json.
#
# This is the step that cannot be done by hand: the 12 GIFs of the package are fetched from the two
# public ports that carry them (AniTime6 by physmathdev, LSClock by hidoxd / free-anitime-ios-18.5), and
# every GIF is cut into its frames (each one a still GIF of its own, with the delay of that frame), which
# is what the script puts into its views one at a time.
#
#   python3 src/fetcher.py
#
import base64, io, json, os, subprocess, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
GIFS = os.path.join(HERE, "gifs")

# the AniTime6 port has animated/0..9.gif, colon.gif, dot.gif; LSClock has 0..9.gif and colon.gif
SPRITES = {str(i): str(i) for i in range(10)}
SPRITES.update({"colon": "colon", "dot": "dot"})

A6 = "https://raw.githubusercontent.com/physmathdev/AniTime6/main/layout/Library/Application%20Support/AniTime6/animated/"
LS = "https://raw.githubusercontent.com/hidoxd/free-anitime-ios-18.5/main/Resources/"

def sprite_url(name):
    return A6 + name + ".gif", LS + name + ".gif"

def fetch(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0: return True
    os.makedirs(os.path.dirname(path), exist_ok=True)
    try:
        with urllib.request.urlopen(url, timeout=60) as r: data = r.read()
    except Exception as e:
        print("  fetch failed: %s (%s)" % (url, e)); return False
    if not data: return False
    open(path, "wb").write(data); return True

def still(gif_path, still_path):
    if os.path.exists(still_path) and os.path.getsize(still_path) > 0: return still_path
    try: from PIL import Image
    except Exception: return None
    try:
        im = Image.open(gif_path); im.seek(0); im.convert("RGBA").save(still_path, "GIF"); return still_path
    except Exception as e:
        print("  still of %s: %s" % (os.path.basename(gif_path), e)); return None

def frames(gif_path):
    """Every frame of the GIF as a still GIF of its own (a data: URI), with the delay of that frame in ms."""
    try:
        from PIL import Image
    except Exception:
        return None
    out, delays = [], []
    try:
        im = Image.open(gif_path)
        for i in range(getattr(im, "n_frames", 1)):
            im.seek(i)
            ms = im.info.get("duration", 100) or 100
            buf = io.BytesIO()
            im.convert("RGBA").save(buf, "GIF")
            out.append("data:image/gif;base64," + base64.b64encode(buf.getvalue()).decode())
            delays.append(int(ms))
    except Exception as e:
        print("  frames of %s: %s" % (os.path.basename(gif_path), e))
        return None
    return {"f": out, "d": delays} if out else None

def uri(path, mime="image/gif"):
    return "data:%s;base64,%s" % (mime, base64.b64encode(open(path, "rb").read()).decode())

def main():
    os.makedirs(GIFS, exist_ok=True)
    sprites = {}
    for name, file in SPRITES.items():
        gif = os.path.join(GIFS, name + ".gif")
        a6, ls = sprite_url(file)
        ok = fetch(a6, gif) or fetch(ls, gif)
        if not ok: sys.exit("fetcher: sprite %s could not be fetched" % name)
        st = still(gif, os.path.join(GIFS, name + "_still.gif"))
        fr = frames(gif)
        entry = {"gifs": uri(gif)}
        if st: entry["still"] = uri(st)
        if fr: entry["frames"] = fr
        sprites[name] = entry
        print("  %s: %d bytes%s%s" % (name, os.path.getsize(gif), " + still" if st else "",
                                       ", %d frame(s)" % len(fr["f"]) if fr else ""))
    json.dump(sprites, open(os.path.join(GIFS, "sprites.json"), "w", encoding="utf-8"))
    # the rest is the repository's own build
    subprocess.run([sys.executable, os.path.join(HERE, "make_payload.py")], check=True)
    subprocess.run([sys.executable, os.path.join(HERE, "refresh_repo.py")], check=True)
    subprocess.run([sys.executable, os.path.join(HERE, "to_pages.py")], check=True)

if __name__ == "__main__": main()
