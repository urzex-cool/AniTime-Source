#!/usr/bin/env python3
# to_pages.py - puts the source on disk for GitHub Pages. The published folder (build/pages) holds the
# same source under three names, so any of these addresses can be added in jinsb's Sources tab:
#
#   https://<owner>.github.io/<repo>/stable.json     the released source (what you paste in jinsb)
#   https://<owner>.github.io/<repo>/beta.json       the development source: the same packages, marked
#   https://<owner>.github.io/<repo>/repo.json       the name jinsb's own template gives it
#   https://<owner>.github.io/<repo>/cc15.json       ClassicCC15 alone (com.pups.classiccc15), nothing else
#
# plus index.html, which shows the address to copy. Run by the workflow (or by src/fetcher.py).
import json, os, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
PAGES = os.path.join(ROOT, "build", "pages")
CHANNELS = ("stable", "beta", "repo")

INDEX = """<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AniTime Source for jinsb</title>
<style>
  body { font: 16px -apple-system, system-ui, sans-serif; margin: 2em auto; max-width: 42em; padding: 0 1em; line-height: 1.5; }
  code, pre { background: #f2f2f7; border-radius: 8px; padding: .1em .35em; }
  pre { padding: .8em; overflow-wrap: anywhere; white-space: pre-wrap; user-select: all; }
</style>
<h1>AniTime Source for jinsb</h1>
<p>Script tweaks for jinsb on iOS 27.0 - 27.2.x: the AniTime lock screen clock, ControlCenter18,
SnowBoard, CloseAll, SplitScreen Duo (a vertical split of two independent windows), ClassicCC16
(the iOS 16 look for Control Center), GlassIsland (notifications inside a glass Dynamic Island),
StatusPill (a status bar battery widget with a VPN badge) and ControlCenter27 (an iOS 15 Control
Center instead of the stock one, by Pups).</p>
<p>In jinsb: <b>Sources</b> tab &rarr; <b>+</b> &rarr; paste this address:</p>
<pre id="url">%s</pre>
<p>Then open the tweak you want in that source and tap <b>Get</b>.</p>
<p>Other names of the same source:
<a href="stable.json">stable.json</a> &middot;
<a href="beta.json">beta.json</a> &middot;
<a href="repo.json">repo.json</a></p>
<p>And <a href="cc15.json">cc15.json</a>: ClassicCC15 alone, nothing else.</p>
"""

def main():
    src = os.path.join(ROOT, "repo.json")
    if not os.path.exists(src): sys.exit("to_pages: repo.json is missing - run src/fetcher.py first")
    os.makedirs(PAGES, exist_ok=True)
    repo = json.load(open(src, encoding="utf-8"))
    # stable.json: the source as released. beta.json: the same, its name and description say it is the
    # development channel (jinsb shows the name in the Sources list, so they stay apart at a glance).
    stable = repo
    beta = dict(repo)
    beta["name"] = repo.get("name", "AniTime") + " (beta)"
    beta["description"] = "Development channel of " + repo.get("description", "")
    for name, doc in (("stable.json", stable), ("beta.json", beta), ("repo.json", repo)):
        json.dump(doc, open(os.path.join(PAGES, name), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    # cc15.json: ClassicCC15 alone, as a source of its own (id com.pups.classiccc15): the same script the
    # ControlCenter27 package carries, for whoever wants only that tweak
    solo = dict([p for p in repo.get("packages", []) if p.get("id") == "com.urzex.controlcenter27"] or [{}])
    if solo.get("script"):
        solo.update({"id": "com.pups.classiccc15", "name": "ClassicCC15", "author": "Pups"})
        json.dump({"name": "Pups CC15",
                   "description": "ClassicCC15: Пункт управления iOS 15 для jinsb",
                   "packages": [solo]},
                  open(os.path.join(PAGES, "cc15.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    # the address the served index.html lives at: the workflow passes it in
    url = os.environ.get("SOURCE_URL") or "https://<owner>.github.io/<repo>/stable.json"
    open(os.path.join(PAGES, "index.html"), "w", encoding="utf-8").write(INDEX % url)
    # .nojekyll: Pages must serve the files as they are (no Jekyll pass)
    open(os.path.join(PAGES, ".nojekyll"), "w").write("")
    print("to_pages: %s (%s)" % (PAGES, ", ".join(CHANNELS) + " + index.html"))

if __name__ == "__main__": main()
