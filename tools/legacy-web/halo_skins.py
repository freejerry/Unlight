#!/usr/bin/env python3
"""Print the Flex 3 Halo CheckBoxIcon and SliderThumbSkin states as CSS custom properties (SVG data URLs).

The geometry and colours follow mx.skins.halo.CheckBoxIcon / SliderThumbSkin with the Flex defaults.css styles and
the Application themeColor #FF0000 of UL.css (roll-over and press). source-login/options.css and quest-map.css hold
the output.

    python3 -B tools/legacy-web/halo_skins.py
"""
from urllib.parse import quote
def svg(body, w, h):
    return "url(\"data:image/svg+xml," + quote(f"<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{h}'>{body}</svg>", safe="/:=' ,.()") + "\")"
def grad(i, c0, c1, a0=1, a1=1):
    return f"<linearGradient id='{i}' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='{c0}' stop-opacity='{a0}'/><stop offset='1' stop-color='{c1}' stop-opacity='{a1}'/></linearGradient>"
CHECK = "<path fill='#2b333c' d='M3 5L5 10L7 10L12 2L13 1L11 1L6.5 7L5 5Z'/>"
def box(state, checked):
    if state == 'up': b, f = ('#b7babc', '#5b5d5e'), ('#fff', '#ccc', .6, .4)
    elif state == 'over': b, f = ('#f00', '#bf0000'), ('#fff', '#eee', .75, .65)
    else: b, f = ('#f00', '#bf0000'), ('#ffd8d8', '#f99', 1, 1)
    hole = state != 'down'
    defs = "<defs>" + grad('b', *b) + grad('f', *f) + grad('h', '#fff', '#fff', .3, 0) + "</defs>"
    border = "<path fill='url(#b)' fill-rule='evenodd' d='M0 0H14V14H0Z" + ("M1 1V13H13V1Z" if hole else "") + "'/>"
    body = defs + border + "<rect x='1' y='1' width='12' height='12' fill='url(#f)'/><rect x='1' y='1' width='12' height='6' fill='url(#h)'/>" + (CHECK if checked else "")
    return svg(body, 14, 14)
OUT = "M6 0Q6 0 4 2L0 10Q0 10 2 12L10 12Q10 12 12 10L8 2Q8 2 6 0Z"
IN = "M6 1Q6 0 5 2L1 11Q1 11 1 11L11 11Q11 11 11 10L7 2Q7 2 6 1Z"
def thumb(state):
    if state == 'up': b, f = ('#919999', '#484c4c'), ('#fff', '#ccc', .6, .4)
    elif state == 'over': b, f = ('#e60000', '#b40000'), ('#fff', '#eee', .75, .65)
    else: b, f = ('#e60000', '#b40000'), ('#ffd8d8', '#f99', 1, 1)
    defs = "<defs>" + grad('b', *b) + grad('f', *f) + grad('w', '#fff', '#fff', .6, .6) + "</defs>"
    backing = f"<path fill='url(#w)' d='{OUT}'/>"
    border = f"<path fill='url(#b)' fill-rule='evenodd' d='{OUT}{IN if state != 'down' else ''}'/>"
    return svg(defs + backing + border + f"<path fill='url(#f)' d='{IN}'/>", 12, 12)
if __name__ == '__main__':
    for k in ('up', 'over', 'down'):
        for c in (False, True):
            print(f"--box-{k}{'-on' if c else ''}: {box(k, c)};")
        print(f"--thumb-{k}: {thumb(k)};")
