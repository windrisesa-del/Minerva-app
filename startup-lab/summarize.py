from pathlib import Path
from collections import defaultdict
import csv, math, statistics
lab=Path(__file__).resolve().parent
results=lab/"results"

def quantile(values, p):
    ordered=sorted(values)
    return ordered[max(0, math.ceil(len(ordered)*p)-1)]

def parse(folder):
    rows=[]
    for file in folder.glob("*.tsv"):
        for line in file.read_text(encoding="utf-8-sig",errors="replace").splitlines():
            try:
                tick,freq,event=line.split("\t",2)
                rows.append((int(tick)*1000/int(freq),event,file.name))
            except ValueError: continue
    starts=[t for t,event,_ in rows if event=="driver.launch"]
    if not starts:return None
    zero=starts[0]
    rows=sorted((t-zero,event,source) for t,event,source in rows)
    marks={}
    for ms,event,source in rows:
        marks.setdefault(event,ms)
    if "host.startup-ready" not in marks or "host.interactive" not in marks:return None
    def gap(a,b):
        return marks[b]-marks[a] if a in marks and b in marks else None
    def first(*events):
        for event in events:
            if event in marks:return event
        return ""
    def summed_pairs(begin,end):
        total=0
        pending=[]
        count=0
        for ms,event,_ in rows:
            if begin(event):pending.append(ms)
            elif end(event) and pending:
                total+=ms-pending.pop(0)
                count+=1
        return total if count else None
    ps=any(k.startswith("ps.") for k in marks)
    prefix="ps" if ps else "native"
    stages={
       "launch_to_main":gap("driver.launch","host.main"),
       "main_to_shown":gap("host.main","host.shown"),
       "webview_environment":gap("host.environment.begin","host.environment.end"),
       "splash_webview":gap("host.splash-webview.begin","host.splash-webview.end"),
       "services":gap("host.services.begin","host.services.end"),
       "powershell_spawn":gap("host.powershell.launch","ps.entry"),
       "relocation":gap(prefix+".relocate.begin",first(prefix+".relocate.end",prefix+".relocate.skipped")),
       "database":gap(prefix+".db.begin",prefix+".db.ready"),
       "db_queries":summed_pairs(lambda e:e=="ps.psql.begin",lambda e:e=="ps.psql.end") if ps else gap("native.db.queries.begin","native.db.queries.end"),
       "netstat_total":summed_pairs(lambda e:e.startswith("ps.listener.") and e.endswith(".begin"),lambda e:e.startswith("ps.listener.") and e.endswith(".end")),
       "next_register":gap(prefix+".web.launch","next.register"),
       "wiki_attempt":gap(prefix+".wiki.begin",first(prefix+".wiki.ready",prefix+".wiki.ready.reused",prefix+".wiki.unavailable",prefix+".api.begin" if ps else "")),
       "api":gap(prefix+".api.begin",first(prefix+".api.ready",prefix+".api.ready.reused")),
       "web":gap(prefix+".web.begin",first(prefix+".web.ready",prefix+".web.ready.reused")),
       "api_imports":gap("api.module.begin","api.imports.end"),
       "api_db_initialize":gap("api.database.begin","api.database.end"),
       "workspace_webview":gap("host.workspace-webview.begin","host.workspace-webview.end"),
       "navigate_to_ready":gap("host.navigate","host.startup-ready"),
       "ready_from_launch":marks["host.startup-ready"],
       "ready_to_interactive":gap("host.startup-ready","host.interactive"),
       "splash_reveal_to_finished":gap("host.reveal","host.splash-finished"),
       "total":marks["host.interactive"],
    }
    return rows,stages

grouped=defaultdict(list)
with (lab/"waterfall.csv").open("w",newline="",encoding="utf-8-sig") as wf, (lab/"samples.csv").open("w",newline="",encoding="utf-8-sig") as sf:
    water=csv.writer(wf); water.writerow(["sample","elapsed_ms","event","source"])
    samples=None
    for folder in sorted(results.iterdir()):
        if not folder.is_dir():continue
        parsed=parse(folder)
        if parsed is None:continue
        rows,stages=parsed
        for t,event,source in rows:water.writerow([folder.name,round(t,3),event,source])
        group=folder.name.rsplit("-",2)[0]
        grouped[group].append(stages)
        if samples is None:
            samples=csv.DictWriter(sf,fieldnames=["sample","group",*stages]);samples.writeheader()
        samples.writerow({"sample":folder.name,"group":group,**{k:round(v,3) if v is not None else None for k,v in stages.items()}})
with (lab/"percentiles.csv").open("w",newline="",encoding="utf-8-sig") as f:
    writer=csv.writer(f);writer.writerow(["group","stage","count","min_ms","p50_ms","p95_ms","max_ms"])
    for group,series in grouped.items():
        for stage in series[0]:
            values=[s[stage] for s in series if s[stage] is not None]
            if values: writer.writerow([group,stage,len(values),*[round(v,3) for v in (min(values),statistics.median(values),quantile(values,.95),max(values))]])
        totals=[s["total"] for s in series]
        print(f"{group}: n={len(totals)}, P50={statistics.median(totals):.1f} ms, P95={quantile(totals,.95):.1f} ms")
