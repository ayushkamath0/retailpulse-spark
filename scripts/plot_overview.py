"""Rebuild the historical benchmark report figure from archived CSVs."""
import csv
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT=Path(__file__).resolve().parents[1]
p=ROOT/"results/historical"
def read(name):
    with (p/name).open(encoding="utf-8") as f:
        return list(csv.DictReader(f))
def main():
    a,b,c=map(read,["e1-strong.csv","e3-shuffle.csv","e5-stream.csv"])
    plt.rcParams.update({"font.family":"DejaVu Sans","axes.spines.top":False,"axes.spines.right":False,"font.size":11})
    fig,ax=plt.subplots(1,3,figsize=(13.2,4.3),layout="constrained")
    navy,blue,orange="#184C78","#2477B2","#B65D2E"
    ax[0].bar([r["slots"] for r in a],[float(r["runtime_s"]) for r in a],color=blue)
    ax[0].set(title="Strong scaling",xlabel="Spark local slots",ylabel="Runtime (s)")
    for j,r in enumerate(a):
        ax[0].text(j,float(r["runtime_s"])+.55,f"{float(r['runtime_s']):.1f}",ha="center",fontsize=10)
    ax[1].plot([int(r["shuffle_partitions"]) for r in b],[float(r["runtime_s"]) for r in b],"o-",color=navy)
    ax[1].set(title="Shuffle overhead",xlabel="Shuffle partitions (log)",ylabel="Runtime (s)",xscale="log")
    ax[2].scatter([int(r["source_rate"]) for r in c],[float(r["p95_trigger_ms"])/1000 for r in c],
                  c=["#267A63" if r["keeps_up"]=="True" else orange for r in c],s=55)
    ax[2].axhline(10,color="#687684",linestyle="--",label="10 s trigger limit")
    ax[2].set(title="Short streaming sweep",xlabel="Offered sales/s (log)",ylabel="p95 trigger (s)",xscale="log")
    ax[2].legend(frameon=False,fontsize=9)
    for axis in ax:
        axis.grid(axis="y",alpha=.2);axis.set_axisbelow(True)
    fig.suptitle("ShopFast | Historical local benchmark · single run per configuration",fontsize=15,fontweight="bold",color=navy)
    fig.savefig(ROOT/"docs/benchmark-overview.png",dpi=160,facecolor="white")
if __name__=="__main__":
    main()
