#!/usr/bin/env python3
"""Puts the Defects page (defects.html) into the app as DEF_HTML (a frame's srcdoc), replacing any earlier copy."""
import json, pathlib, re, sys
app = pathlib.Path(sys.argv[1]); h = (pathlib.Path(__file__).parent / 'defects.html').read_text(encoding='utf-8')
js = json.dumps(h, ensure_ascii=False).replace('</', '<\\/').replace('<!--', '<\\!--')
s = app.read_text(encoding='utf-8')
block = '<script>/*DEF_HTML: the Defects page, made by tools/defects/embed.py*/const DEF_HTML=' + js + ';</script>'
if 'const DEF_HTML=' in s:
    s = re.sub(r'<script>/\*DEF_HTML:.*?;</script>', lambda m: block, s, count=1, flags=re.S)
else:
    a = '\n<script>\nconst UNITS_RAW='
    assert s.count(a) == 1, 'anchor'
    s = s.replace(a, '\n' + block + a, 1)
app.write_text(s, encoding='utf-8'); print('embedded', len(js))
