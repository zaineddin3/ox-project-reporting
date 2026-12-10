#!/usr/bin/env python3
"""Puts the Claim viewer page (pcview.html) into the app as PCV_HTML (a frame's srcdoc), replacing any earlier copy."""
import json, pathlib, re, sys
app = pathlib.Path(sys.argv[1]); view = pathlib.Path(sys.argv[2])
h = view.read_text(encoding='utf-8').replace('<html lang="en-AU">', '<html lang="en-AU" data-theme="light">', 1)
js = json.dumps(h, ensure_ascii=False).replace('</', '<\\/').replace('<!--', '<\\!--')
s = app.read_text(encoding='utf-8')
block = '<script>/*PCV_HTML: the Claim viewer page (from the Oxford Progress Claims app), made by work/pcview/make_pcview.py*/const PCV_HTML=' + js + ';</script>'
if 'const PCV_HTML=' in s:
    s = re.sub(r'<script>/\*PCV_HTML:.*?;</script>', lambda m: block, s, count=1, flags=re.S)
else:
    a = '\n</script>\n<script>\nconst UNITS_RAW='
    assert s.count(a) == 1, 'anchor'
    s = s.replace(a, '\n</script>\n' + block + '\n<script>\nconst UNITS_RAW=', 1)
app.write_text(s, encoding='utf-8')
print('embedded', len(js))
