from pathlib import Path
import json
from html import escape
from collections import defaultdict
lab=Path(__file__).resolve().parent
# Each bar uses actual QPC start/end marks; overlapping bars retain their true coordinates.
exec((lab/"summarize.py").read_text(encoding="utf-8"),{"__file__":str(lab/"summarize.py")})
import csv
samples=defaultdict(dict)
with (lab/"waterfall.csv").open(encoding="utf-8-sig") as f:
    for row in csv.DictReader(f):
        samples[row["sample"]].setdefault(row["event"],float(row["elapsed_ms"]))
data=[]
def g(m, *names):
    return next((m[n] for n in names if n in m),None)
for name,m in samples.items():
    p="ps" if "ps.entry" in m else "native"
    phases=[
        ("启动进程与窗口","driver.launch","host.shown"),
        ("WebView2 Environment","host.environment.begin","host.environment.end"),
        ("Splash WebView2","host.splash-webview.begin","host.splash-webview.end"),
        ("本地服务编排","host.services.begin","host.services.end"),
        ("PowerShell 启动","host.powershell.launch","ps.entry"),
        ("路径迁移",p+".relocate.begin",(p+".relocate.end",p+".relocate.skipped")),
        ("PostgreSQL",p+".db.begin",p+".db.ready"),
        ("Wiki.js",p+".wiki.begin",(p+".wiki.ready",p+".wiki.ready.reused",p+".wiki.unavailable",p+".api.begin" if p=="ps" else "")),
        ("FastAPI",p+".api.begin",(p+".api.ready",p+".api.ready.reused")),
        ("Python 应用导入","api.module.begin","api.imports.end"),
        ("FastAPI DB 初始化","api.database.begin","api.database.end"),
        ("Next.js",p+".web.begin",(p+".web.ready",p+".web.ready.reused")),
        ("主 WebView2","host.workspace-webview.begin","host.workspace-webview.end"),
        ("主工作台导航与渲染","host.navigate","host.startup-ready"),
        ("遮罩退出及聚焦","host.startup-ready","host.interactive"),
    ]
    bars=[]
    for label,start,end in phases:
        a=g(m,start);b=g(m,*(end if isinstance(end,tuple) else (end,)))
        if a is not None and b is not None and b>=a:bars.append([label,a,b])
    data.append({"name":name,"total":m["host.interactive"],"ready":m["host.startup-ready"],"bars":bars})
page="""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Minerva 冷启动瀑布图</title><style>
body{font:14px 'Microsoft YaHei UI',sans-serif;margin:28px;background:#faf9f5;color:#27241f}h1{font-size:24px;font-weight:600}select{padding:9px;max-width:95%;border:1px solid #ccc;background:white}#meta{margin:18px 0;font-size:15px}table{border-collapse:collapse;width:100%;max-width:1250px}td,th{padding:12px 8px;border-bottom:1px solid #dedbd4;text-align:left;white-space:nowrap}th{color:#666}.barcell{width:58%;padding-right:18px}.track{position:relative;height:21px;background:repeating-linear-gradient(to right,#eeebe4 0,#eeebe4 1px,transparent 1px,transparent 10%);border-left:1px solid #aaa;border-right:1px solid #aaa}.bar{position:absolute;top:2px;height:17px;background:#b96f52;border-radius:3px;min-width:1px}.mark{position:absolute;height:21px;width:2px;background:#397d78;top:0}.hint{color:#67635a;line-height:1.6}td.num{font-variant-numeric:tabular-nums;text-align:right}.legend{display:flex;gap:16px;align-items:center}.swatch{display:inline-block;width:12px;height:12px;margin-right:6px}.axis{display:flex;justify-content:space-between;color:#777;font-size:11px;margin-top:5px}.wrap{overflow-x:auto}
</style><body><h1>Minerva 启动关键路径</h1><p class="hint">选择实际样本。横轴统一为启动进程后的毫秒；重叠区间保留并发关系。蓝绿竖线标记真实 startup-ready，工作台可交互以遮罩撤除、原生聚焦并完成清理为计时终点。</p><select id="sample"></select><div id="meta"></div><div class="legend"><span><i class="swatch" style="background:#b96f52"></i>实测阶段</span><span><i class="swatch" style="background:#397d78"></i>startup-ready</span></div><div class="wrap"><table id="timeline"></table></div><script>
const data=__DATA__;
const sel=document.getElementById('sample'); const timeline=document.getElementById('timeline');
const ms=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:2,minimumFractionDigits:2});
for (const [i,s] of data.entries()){const o=document.createElement('option');o.value=i;o.textContent=s.name;sel.append(o)}
const moved=data.findIndex(s=>s.name.startsWith('baseline-moved'));if(moved>=0)sel.value=moved;
function render(){const s=data[Number(sel.value)];if(!s)return;
document.getElementById('meta').textContent='真实 ready '+ms(s.ready)+' ms，端到端 '+ms(s.total)+' ms';
timeline.replaceChildren();
const head=document.createElement('tr');for(const label of ['阶段','实际时间轴','开始 / ms','结束 / ms','耗时 / ms']){const th=document.createElement('th');th.textContent=label;head.append(th)}timeline.append(head);
for(const [label,a,b] of s.bars){const row=document.createElement('tr');const td=document.createElement('td');td.textContent=label;row.append(td);const plot=document.createElement('td');plot.className='barcell';const track=document.createElement('div');track.className='track';const bar=document.createElement('div');bar.className='bar';bar.style.left=(100*a/s.total)+'%';bar.style.width=(100*(b-a)/s.total)+'%';bar.title=ms(b-a)+' ms';track.append(bar);const mark=document.createElement('div');mark.className='mark';mark.style.left=(100*s.ready/s.total)+'%';track.append(mark);plot.append(track);row.append(plot);for(const n of [a,b,b-a]){const t=document.createElement('td');t.className='num';t.textContent=ms(n);row.append(t)}timeline.append(row)}
}
sel.addEventListener('change',render);render();</script></body></html>"""
(lab/"startup-waterfall.html").write_text(page.replace("__DATA__",json.dumps(data,ensure_ascii=False).replace("</","<\\/")),encoding="utf-8")
