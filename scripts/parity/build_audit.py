#!/usr/bin/env python3
"""Rebuild docs/CAPCUT_FEATURE_AUDIT.md from scripts/parity/sections/*.md (initial audit entries)
and scripts/parity/updates.tsv (status changes per batch). Run: python3 scripts/parity/build_audit.py"""
import re,glob,collections,os
ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SEC=os.path.join(ROOT,'scripts/parity/sections')
files=sorted(glob.glob(SEC+'/[A-Z]-*.md'))
upd={}
for line in open(os.path.join(ROOT,'scripts/parity/updates.tsv')):
    if line.startswith('#') or not line.strip(): continue
    i,st,b,note=(line.rstrip('\n').split('\t')+['',''])[:4]
    upd[i]=(st,b,note)
rows=[];cur=None;cats=[]
for f in files:
    fid=None
    for line in open(f):
        m=re.match(r'^## (.+)',line)
        if m: cur=m.group(1).strip(); cats.append(cur) if cur not in cats else None
        m=re.match(r'^### (\S+) (.+)',line)
        if m: fid,name=m.groups(); st='-'
        m=re.match(r'^- Status:\s*\**([A-Z]+)',line)
        if m and fid: st=m.group(1)
        m=re.search(r'Complexity:\s*([^|]*)\|\s*Priority:\s*(P\d)',line)
        if m and fid: rows.append(dict(id=fid,name=name.strip(),cat=cur,st0=st,pr=m.group(2),cx=m.group(1).strip()))
for r in rows:
    u=upd.get(r['id']); r['st']=u[0] if u else r['st0']; r['batch']=u[1] if u else ''; r['note']=u[2] if u else ''
W={'FULL':1,'PARTIAL':.5,'DEFECTIVE':.25}
S=['FULL','PARTIAL','DEFECTIVE','MISSING','ARCH','EXTERNAL','INFEASIBLE']
def par(c):
    d=sum(v for k,v in c.items() if k!='INFEASIBLE'); return 100*sum(W.get(k,0)*v for k,v in c.items())/d if d else 0
def table(key):
    out=['| Category | Total | '+' | '.join(S)+' | Parity |','|'+'---|'*(len(S)+3)]; tot=collections.Counter()
    for c in cats:
        cc=collections.Counter(r[key] for r in rows if r['cat']==c); tot+=cc
        out.append(f'| {c} | {sum(cc.values())} | '+' | '.join(str(cc[s]) for s in S)+f' | {par(cc):.0f}% |')
    out.append(f'| **Overall** | **{sum(tot.values())}** | '+' | '.join(f'**{tot[s]}**' for s in S)+f' | **{par(tot):.0f}%** |')
    return '\n'.join(out),par(tot)
cur_t,cur_p=table('st'); ini_t,ini_p=table('st0')
hdr=open(os.path.join(ROOT,'scripts/parity/header.md')).read()
o=[hdr.replace('{CURRENT}',cur_t).replace('{INITIAL}',ini_t).replace('{CUR_P}',f'{cur_p:.0f}').replace('{INI_P}',f'{ini_p:.0f}')]
o.append('## Feature index\n\n| ID | Feature | Category | Status now | Status at audit | Batch | Priority | Complexity | Completion note |\n|---|---|---|---|---|---|---|---|---|')
for r in rows: o.append('| '+' | '.join(str(r[k]).replace('|','/') for k in ['id','name','cat','st','st0','batch','pr','cx','note'])+' |')
o.append('\n# Detailed entries (as audited; "Completion" lines show later changes)\n')
for f in files:
    t=open(f).read()
    t=re.sub(r'^# ','### Notes: ',t,flags=re.M)
    def addc(m):
        u=upd.get(m.group(1))
        return m.group(0)+(f'- Completion: **{u[0]}** in batch {u[1]}: {u[2]}\n' if u else '')
    t=re.sub(r'^### (\S+) .*\n',addc,t,flags=re.M)
    o.append(t.strip()+'\n')
open(os.path.join(ROOT,'docs/CAPCUT_FEATURE_AUDIT.md'),'w').write('\n'.join(o))
print(f'{len(rows)} features, parity {ini_p:.0f}% -> {cur_p:.0f}%')
