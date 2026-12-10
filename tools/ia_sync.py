#!/usr/bin/env python3
"""Copy Invoice Approvals (github.com/stephennicolas/invoice-approval) into Project Reporting's invoices/ folder, with Project Reporting's
two additions, so its Invoice approvals tab always runs the latest version.

    python3 tools/ia_sync.py <checkout of invoice-approval> <invoices folder>

Run by .github/workflows/invoice-approvals-sync.yml every few minutes. The additions:
  - tools/ia-sso.js, as invoices/ox-sso.js, loaded right after lib/supabase.min.js: signs in with the Project Reporting login;
  - tools/ia-bridge.js, put inside index.html's main script block (it uses that block's own names): sends approved invoices to the
    job's Mass Invoice Check in Project Reporting.
If the new version can't take them (the places they go in, or the names the bridge uses, have changed) or a script doesn't parse, nothing
is changed and this exits with an error, so the tab keeps the last version that worked and the failed run shows in GitHub Actions.
Writes invoices/ox-version.json (the version copied), which the app checks to reload the tab when it changes.
"""
import hashlib, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SSO_TAG = '<script src="ox-sso.js"></script>'
# names in Invoice Approvals' main script that the bridge uses (if one goes, the bridge would quietly stop working)
NEEDS = {
    'INV': r'\bINV\s*=', 'S': r'\bS\s*=\s*\(?\s*i\b|\bfunction\s+S\s*\(', 'job': r'\bjob\s*=\s*\(?\s*i\b|\bfunction\s+job\s*\(',
    'pdfBytes': r'\bpdfBytes\b\s*[=(]|function\s+pdfBytes\s*\(', 'ddmm': r'\bddmm\s*=|function\s+ddmm\s*\(', 'BYTES': r'\bBYTES\s*=',
    'refreshAll': r'\brefreshAll\s*=|function\s+refreshAll\s*\(',
}


class SyncError(Exception):
    pass


def git(cwd, *a):
    try:
        return subprocess.run(['git', '-C', cwd, *a], capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return ''


def build_index(html, bridge):
    """index.html with the two additions, or SyncError saying what no longer fits."""
    if 'ox-sso.js' in html or 'oxIaBridge' in html:
        raise SyncError('the new index.html already has Project Reporting additions in it')
    m = re.search(r'<script src="lib/supabase\.min\.js"></script>[ \t]*\r?\n', html)
    if not m:
        raise SyncError('index.html no longer loads lib/supabase.min.js, so the sign-in script has nowhere to go')
    html = html[:m.end()] + SSO_TAG + '\n' + html[m.end():]
    # the main script block ends with a "}" on its own line just before the last </script> ... </body>
    ends = list(re.finditer(r'\n\}[ \t]*\r?\n</script>\s*</body>', html))
    if not ends:
        raise SyncError('the end of index.html’s main script block (a "}" line before </script></body>) wasn’t found')
    at = ends[-1].start() + 1
    html = html[:at] + bridge.rstrip('\n') + '\n' + html[at:]
    return html


def stamp(html, v):
    """the page's own scripts get ?v=<version>, so a reload after an update never runs a cached older script beside the new page"""
    return re.sub(r'(<script\b[^>]*\bsrc=")(?![a-z]+:|//)([^"?#]+\.js)(")', lambda m: f'{m.group(1)}{m.group(2)}?v={v}{m.group(3)}', html)


def main_script(html):
    blocks = re.findall(r'<script>([\s\S]*?)</script>', html)
    return max(blocks, key=len) if blocks else ''


def check_scripts(html, extra_files):
    """every inline script and the added files parse (node --check)"""
    blocks = re.findall(r'<script>([\s\S]*?)</script>', html)
    with tempfile.TemporaryDirectory() as d:
        paths = []
        for n, b in enumerate(blocks):
            p = os.path.join(d, f'inline{n}.js'); open(p, 'w', encoding='utf-8').write(b); paths.append(p)
        paths += extra_files
        for p in paths:
            r = subprocess.run(['node', '--check', p], capture_output=True, text=True)
            if r.returncode:
                raise SyncError(f'a script doesn’t parse ({os.path.basename(p)}): {r.stderr.strip()[:400]}')


def sync(src, dst):
    src, dst = os.path.abspath(src), os.path.abspath(dst)
    up = os.path.join(src, 'index.html')
    if not os.path.isfile(up):
        raise SyncError('no index.html in ' + src)
    html = open(up, encoding='utf-8').read()
    main = main_script(html)
    missing = [k for k, rx in NEEDS.items() if not re.search(rx, main)]
    if not os.path.isfile(os.path.join(src, 'markpdf.js')) or 'approve' not in open(os.path.join(src, 'markpdf.js'), encoding='utf-8').read():
        missing.append('MarkPdf.approve')
    if missing:
        raise SyncError('names the bridge uses aren’t in the new version any more: ' + ', '.join(missing))
    bridge = open(os.path.join(HERE, 'ia-bridge.js'), encoding='utf-8').read()
    sso = os.path.join(HERE, 'ia-sso.js')
    out = build_index(html, bridge)
    check_scripts(out, [sso])
    sha = git(src, 'rev-parse', 'HEAD')
    # the version: Invoice Approvals' commit and Project Reporting's additions (a change to either reloads the tab)
    add = hashlib.sha256(b''.join(open(os.path.join(HERE, f), 'rb').read() for f in ('ia-sso.js', 'ia-bridge.js', 'ia_sync.py'))).hexdigest()[:6]
    v = (sha or hashlib.sha256(html.encode()).hexdigest())[:7] + '-' + add
    out = stamp(out, v)

    # build the new folder beside the old one, then swap, so a failure never leaves half a copy
    tmp = dst + '.new'
    shutil.rmtree(tmp, ignore_errors=True)
    shutil.copytree(src, tmp, ignore=shutil.ignore_patterns('.git', '.github', '.nojekyll', '.gitignore', '.DS_Store'))
    open(os.path.join(tmp, 'index.html'), 'w', encoding='utf-8', newline='').write(out)
    shutil.copyfile(sso, os.path.join(tmp, 'ox-sso.js'))
    ver = {'v': v, 'sha': sha, 'date': git(src, 'log', '-1', '--format=%cI'), 'subject': git(src, 'log', '-1', '--format=%s')}
    open(os.path.join(tmp, 'ox-version.json'), 'w', encoding='utf-8').write(json.dumps(ver, indent=1) + '\n')
    old = dst + '.old'
    shutil.rmtree(old, ignore_errors=True)
    if os.path.isdir(dst):
        os.rename(dst, old)
    os.rename(tmp, dst)
    shutil.rmtree(old, ignore_errors=True)
    return ver


if __name__ == '__main__':
    if len(sys.argv) != 3:
        print(__doc__); sys.exit(2)
    try:
        v = sync(sys.argv[1], sys.argv[2])
        print('Invoice Approvals copied:', v.get('sha', '')[:7], v.get('subject', ''))
    except SyncError as e:
        print('::error::Invoice Approvals not updated: ' + str(e)); sys.exit(1)
