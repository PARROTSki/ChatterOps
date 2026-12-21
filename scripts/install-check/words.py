"""For mac.sh: what macOS says in questions that can't be reached on GitHub's machines, from its own files:
python3 words.py <phrase>… prints each English text that has one of the phrases, with the program it belongs to."""
import os
import plistlib
import sys
import time

ROOTS = ['/System/Library/ExtensionKit', '/System/Library/CoreServices', '/System/Library/PrivateFrameworks', '/System/Library/Frameworks', '/usr/libexec']
phrases = [p.lower() for p in sys.argv[1:]]
until = time.time() + 150
seen = set()


def texts(value):
    if isinstance(value, dict):
        for v in value.values():
            yield from texts(v)
    elif isinstance(value, str):
        yield value


for root in ROOTS:
    for folder, _, files in os.walk(root):
        for name in files:
            if not name.endswith(('.loctable', '.strings')) or time.time() > until:
                continue
            if name.endswith('.strings') and not folder.endswith(('en.lproj', 'English.lproj', 'Base.lproj')):
                continue
            path = os.path.join(folder, name)
            try:
                with open(path, 'rb') as f:
                    table = plistlib.load(f)
            except Exception:
                continue
            for text in texts(table.get('en', table) if name.endswith('.loctable') else table):
                if any(p in text.lower() for p in phrases) and text not in seen:
                    seen.add(text)
                    print(f'{path.split("/Contents/")[0].split("/")[-1]}: {text!r}')
