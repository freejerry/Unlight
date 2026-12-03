#!/usr/bin/env python3
"""Run check_source_lobby.py unchanged except that the reveal geometry waits until the dealt backs were replaced
(the stock check can sample a back canvas mid-flip; it fails that way on original Ruby too)."""
import sys
P = "/tmp/fe-latest/tools/legacy-web/check_source_lobby.py"
sys.path.insert(0, "/tmp/fe-latest/tools/legacy-web")
src = open(P).read()
old = '        expect(revealed.locator("canvas")).to_have_count(len(known))\n        geometry = revealed.evaluate_all('
new = ('        expect(revealed.locator("canvas")).to_have_count(len(known))\n'
       '        expect(revealed.locator("canvas.quest-battle-card-full-back")).to_have_count(0)\n'
       '        page.wait_for_timeout(400)\n'
       '        geometry = revealed.evaluate_all(')
# newer checkers wait for the flip themselves: run them unchanged
print("patched sites:", src.count(old), flush=True)
src = src.replace(old, new)
sys.argv[0] = P
exec(compile(src, P, "exec"), {"__name__": "__main__", "__file__": P})
