"""
Fit the preflop defend model (src/lib/poker/defend.ts) to real decisions.

Input: the spots written by sim/preflopcheck.ts (every decision facing exactly one raise
in the Pluribus hands, with what was actually played). Trains on hands 0-4,999 only and
reports agreement on hands 5,000-9,999, which it never sees.

  node sim/dist/preflopcheck.mjs --dir sim/data/phh-dataset/data/pluribus --hands 10000 --out sim/out/pf-base.json
  ~/miniconda3/envs/pokerml/bin/python -I sim/fit_defend.py sim/out/pf-base.json sim/out/defend-model.json

The features must match defendChance in defend.ts exactly.
"""
import json, math, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
import lightgbm as lgb
rows=json.load(open(sys.argv[1]))
NAMES=["logPct","pct","pair","pairRank","high","low","suited","connected","suitedConnected","ace","bothBroadway",
       "bb","sb","bbLogPct","sbLogPct","logPrice","bbLogPrice","logRaiserTop","extraPlayers","extraLogPct"]
def feats(r):
    a,b=divmod(r['hi'],100)
    ra,rb=a>>2,b>>2
    hi,lo=max(ra,rb),min(ra,rb)
    suited=float((a&3)==(b&3)); pair=float(ra==rb)
    gap=hi-lo
    conn=0.0 if pair else max(0,4-gap)/3
    bb=float(r['seat']=='BB'); sb=float(r['seat']=='SB')
    lp=math.log(max(r['hand'],0.005))
    lpr=math.log(r['need']); c=r['callers2']-1
    return [lp, r['hand'], pair, pair*lo/12, hi/12, lo/12, suited, conn, suited*conn, float(hi==12), float(lo>=8),
            bb, sb, bb*lp, sb*lp, lpr, bb*lpr, math.log(r['raiserTop']), c, c*lp]
X=np.array([feats(r) for r in rows]); y=np.array([r['actual']!='fold' for r in rows])
tr=np.array([r['handIndex']<5000 for r in rows]); te=~tr
eng=np.array([r['engine']!='fold' for r in rows]); app=np.array([r['app']!='fold' for r in rows])
print("train spots %d test spots %d"%(tr.sum(),te.sum()))
for C in [0.1,1,10]:
    m=LogisticRegression(C=C,max_iter=5000).fit(X[tr],y[tr])
    print("logistic C=%g test agree %.4f"%(C,np.mean((m.predict_proba(X[te])[:,1]>0.5)==y[te])))
g=lgb.LGBMClassifier(n_estimators=300,learning_rate=0.03,num_leaves=15,min_child_samples=40,verbose=-1).fit(X[tr],y[tr])
print("lightgbm test agree %.4f"%np.mean((g.predict_proba(X[te])[:,1]>0.5)==y[te]))
print("engine test agree %.4f, app (with learned layer) %.4f"%(np.mean(eng[te]==y[te]),np.mean(app[te]==y[te])))
m=LogisticRegression(C=1,max_iter=5000).fit(X[tr],y[tr])
pr=m.predict_proba(X[te])[:,1]
for nm,c in zip(NAMES,m.coef_[0]): print(f"  {nm:16} {c:+.3f}")
print("  intercept", m.intercept_[0])
# Pluribus only
who=np.array([r['who']=='pluribus' for r in rows])[te]
print("Pluribus-only test: engine %.4f model %.4f"%(np.mean(eng[te][who]==y[te][who]),np.mean((pr[who]>0.5)==y[te][who])))
# stack depth check
st=np.array([r['stackBb'] for r in rows])[te]
print("stack bb range in data: %.0f-%.0f median %.0f"%(st.min(),st.max(),np.median(st)))
json.dump({"names":NAMES,"coef":m.coef_[0].tolist(),"intercept":float(m.intercept_[0])},open(sys.argv[2],"w"))
