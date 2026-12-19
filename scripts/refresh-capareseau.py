#!/usr/bin/env python3
"""Re-scrape les JSON CapaRéseau par région et met à jour data/capareseau/.
Usage: python3 scripts/refresh-capareseau.py [--repo /chemin/clone]
Les UUID des médias tournent côté RTE : on relit window.posts_key sur /region/<code>.
"""
import json, re, sys, os, urllib.request, time

REGIONS = ['11','24','27','28','32','44','52','53','75','76','84','93','94']
BASE = 'https://capareseau.fr'

def fetch(url, timeout=60):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    return urllib.request.urlopen(req, timeout=timeout).read()

def main():
    repo = sys.argv[sys.argv.index('--repo') + 1] if '--repo' in sys.argv else os.getcwd()
    outdir = os.path.join(repo, 'data', 'capareseau')
    os.makedirs(outdir, exist_ok=True)
    changed = []
    for code in REGIONS:
        try:
            html = fetch(BASE + '/region/' + code, timeout=30).decode('utf-8', 'replace')
            m = re.search(r"window\.posts_key\s*=\s*'([^']+)'", html)
            if not m or not m.group(1):
                print(code, 'pas de posts_key (Corse ?) — ignoré'); continue
            key = m.group(1)
            data = fetch(BASE + '/medias/' + key)
            dest = os.path.join(outdir, 'region-' + code + '.json')
            old = open(dest, 'rb').read() if os.path.exists(dest) else b''
            if old != data:
                open(dest, 'wb').write(data)
                changed.append(code)
                print(code, 'MAJ', len(data), 'octets')
            else:
                print(code, 'identique')
            time.sleep(0.3)
        except Exception as e:
            print(code, 'ERREUR', e)
    print('régions mises à jour:', changed or 'aucune')
    return 0 if True else 1

if __name__ == '__main__':
    sys.exit(main())
