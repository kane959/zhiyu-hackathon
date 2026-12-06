(function App(){
"use strict";
// crypto.randomUUID only exists in a secure context (HTTPS or localhost).
// On a plain http://IP page it is undefined and the match/reader flows throw.
// getRandomValues works in every context, so fill in a v4-shaped UUID when needed.
if(globalThis.crypto && !globalThis.crypto.randomUUID){
  globalThis.crypto.randomUUID=()=>{
    const b=globalThis.crypto.getRandomValues(new Uint8Array(16));
    b[6]=(b[6]&0x0f)|0x40; b[8]=(b[8]&0x3f)|0x80;
    const h=[...b].map(x=>x.toString(16).padStart(2,"0"));
    return `${h.slice(0,4).join("")}-${h.slice(4,6).join("")}-${h.slice(6,8).join("")}-${h.slice(8,10).join("")}-${h.slice(10).join("")}`;
  };
}
const root=document.querySelector("#root"),toast=document.querySelector("#toast");
const esc=x=>String(x??"").replace(/[&<>"']/g,v=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[v]));
const repo={get(k){try{return sessionStorage.getItem("zy:"+k)}catch{return null}},set(k,v){try{sessionStorage.setItem("zy:"+k,v)}catch{}},del(k){try{sessionStorage.removeItem("zy:"+k)}catch{}}};
let ws,pid,detail,epoch=0,reader,receipt,editing,restoreVersionFocus=false;
const icon={home:"M3 10l9-7 9 7v10H3z M9 20v-7h6v7",edit:"M4 20l4-1 12-12-3-3L5 16z",match:"M3 6h5l8 12h5 M3 18h5l3-4 M13 10l3-4h5",result:"M4 4v16h17 M8 16v-4 M13 16V7 M18 16v-6"};
const svg=k=>`<svg class="ico" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="${icon[k]}"/></svg>`;
const brand=`<a href="/" class="brand"><img alt="" src="/mark.svg"><span>知遇<small>场景试用工作台</small></span></a>`;
const tag=(t,k="")=>`<span class="tag ${k}">${esc(t)}</span>`;
const btn=(text,id,variant="")=>`<button type="button" data-do="${id}" class="${variant}">${text}</button>`;
const link=(text,href,variant="secondary")=>`<a class="btn ${variant}" href="${esc(href)}">${text}</a>`;
const head=(title,sub,act="")=>`<header class="head"><div><h1>${esc(title)}</h1><p class="sub">${esc(sub)}</p></div><div class="tools">${act}</div></header>`;
const PROJECT_FIELD_LIMIT=2000;
const projectFields=[
 {key:"name",label:"工具名称"},
 {key:"url",label:"工具入口（网址）"},
 {key:"audience",label:"给谁使用",wide:true},
 {key:"material",label:"读者要带什么材料",area:true},
 {key:"task",label:"能完成什么任务",area:true},
 {key:"output",label:"能拿到什么结果",area:true},
 {key:"limits",label:"哪些情况不适用（选填）",area:true,required:false},
];
const field=(k,label,val="",area=false,wide=false,required=true,max=2000)=>{
 const maxlength=max===null?"":` maxlength="${max}"`;
 return `<div class="field ${wide?"wide":""}"><label for="${k}">${esc(label)}</label>${area?`<textarea id="${k}" name="${k}"${maxlength} ${required?"required":""}>${esc(val)}</textarea>`:`<input id="${k}" name="${k}"${maxlength} value="${esc(val)}" ${required?"required":""}>`}</div>`;
};
const summary=rows=>`<dl class="details">${rows.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)||"未填写"}</dd>`).join("")}</dl>`;
const publicLayout=(caption,body)=>`<div class="public-wrap"><header>${brand}<span class="small">${esc(caption)}</span></header><main id="main" class="public-sheet">${body}</main></div>`;
const href=(v,id=pid)=>"#"+v+(id?"/"+id:"");
const here=(v,id=pid)=>{const h=href(v,id); if(location.hash===h) render();else location.hash=h};
const navs=[["home","工作台"],["edit","项目登记"],["match","场景匹配"],["result","读者反馈"]];
function shell(v,body){
 const active=v==="card"||v==="published"?"match":v;
 const name=navs.find(x=>x[0]===active)?.[1]||"工作台";
 return `<div class="shell ${active==="result"?"results-shell":""}"><aside class="rail">${brand}<nav aria-label="开发者导航">${navs.map(([k,l])=>`<a href="${href(k,k==="home"?null:pid)}" ${k===active?'aria-current="page"':""}>${svg(k)}${l}</a>`).join("")}</nav><div class="rail-foot"><b>无敌大战队</b>开发者本地工作区</div></aside><div><div class="top"><span>知遇　/　${esc(name)}</span><span class="mode"><i class="dot"></i> 本地演示</span></div><div class="sheet"><main id="main" class="content">${body}</main></div></div></div>`;
}
async function api(path,payload){
 let r;
 try{
  r=await fetch("/api/"+path,payload===undefined?{cache:"no-store"}:{
   method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
  });
 }catch{
  throw Error("连接暂不可用，请稍后重试。");
 }
 const x=await r.json().catch(()=>{throw Error("服务暂不可用，请稍后重试。")});
 if(!r.ok)throw Error(x.error||"服务暂不可用");
 return x;
}
const projectApi=(suffix,data)=>api("projects/"+encodeURIComponent(pid)+(suffix?"/"+suffix:""),data);
const readerApi=(suffix,data)=>api("cards/"+encodeURIComponent(reader.slug)+"/"+suffix,{version:reader.version,...data});
const formData=f=>Object.fromEntries(new FormData(f));
function say(t){toast.textContent=t;clearTimeout(say.t);say.t=setTimeout(()=>toast.textContent="",3300)}
function alertMsg(msg,container=document.querySelector("main")||root){
 let a=document.querySelector("#alert"); if(!a){a=document.createElement("div");a.id="alert";a.setAttribute("role","alert")}
 container.prepend(a);
 a.className="error";a.textContent=msg;a.scrollIntoView({block:"nearest"});
}
const current=()=>ws?.projects.find(p=>p.projectId===pid);
const selectedProject=()=>ws.projects.length?`<label class="row small">当前工具 <select id="switch-project">${ws.projects.map(p=>`<option value="${esc(p.projectId)}" ${pid===p.projectId?"selected":""}>${esc(p.name)}</option>`).join("")}</select></label>`:"";
const prep=()=>`<p class="empty">先登记工具，告诉知遇它接收什么材料、交付什么结果。</p><div class="tools form-end">${link("登记工具",href("edit","new"),"")}${btn("试跑访谈稿示例","example","secondary")}</div>`;
function home(){
 return head("开发者工作台","为你的工具找到一个合适的试用场景。",link("＋ 登记自己的工具",href("edit","new"),""))+
 `<section class="board"><div class="board-copy"><h2>让工具遇见<br>需要它的人。</h2><p class="sub">拿访谈摘录工具「拾句」试一次：找到需要核对原话的读者，给他一张能照着做的试用卡。</p>${btn("试跑访谈稿示例　→","example")}</div><figure class="folio"><figcaption class="row spread"><b>场景摘录</b><span class="sample-label">合成样例</span></figcaption><blockquote><span class="qmark">“</span>我已经有了逐字稿和初步结论，想回到受访者的原话逐句核对，而不是再要一份摘要。</blockquote><p class="small">材料：访谈文字稿　 /　 任务：核对引文</p></figure></section>
 <p class="band"><a href="/recover">恢复或管理工作区恢复码 →</a></p><div class="band grid"><section class="box"><div class="bandhead"><h2>我的工具</h2><span class="small">${ws.projects.length} 个项目</span></div>${ws.projects.length?ws.projects.map(p=>`<div class="project-row"><a href="${href("match",p.projectId)}">${esc(p.name)} →</a><p class="small">${esc(p.task)}</p></div>`).join(""):`<p class="empty">还没有登记工具。可以从上面的示例走一遍，再换成自己的项目。</p>`}</section><aside class="box quietbox"><h2>一张试用卡怎么用</h2><ol class="process"><li>开发者核对场景与原文证据。</li><li>读者带上材料，到原工具试用。</li><li>返回写下做完了，还是卡在哪一步。</li></ol><p class="small">可运行本地样例，也可在场景匹配页检查真实检索状态。</p></aside></div>`;
}
function edit(id){
 const p=id==="new"?{}:(current()||{});
 const fields=projectFields.map(({key,label,area,wide,required})=>field(key,label,p[key],area,wide,required,null)).join("");
 return head(p.projectId?"编辑工具登记":"登记自己的工具","按读者实际能做的一件事来写。")+`<form id="project" class="box"><p class="hint">每项最多 ${PROJECT_FIELD_LIMIT} 字。工具入口请填写完整的 http 或 https 网址，本机示例可填 /sample。</p><div class="formgrid">${fields}</div><div class="tools form-end"><button>保存并查看场景</button>${link("返回工作台","#home")}</div><div class="formalert" id="alert" role="alert"></div></form>`;
}
const matchFailures={
 not_configured:["真实检索未配置","配置知乎检索及模型后即可重试。"],
 rate_limited:["真实检索暂时限流","请稍后再试。"],
 timeout:["真实检索超时","这次未能在时限内取回结果，请重试。"],
 upstream_error:["真实检索服务暂不可用","上游返回异常，请稍后重试。"],
};
const isSampleCandidate=(run,c)=>run.mode==="synthetic"||c.sourceType==="synthetic";
function candidateSourceLink(c,sample){
 const url=c.url||"";
 if(!/^\/source\/[A-Za-z0-9_-]+$|^https?:\/\//i.test(url))
  return '<span class="small">暂无可打开的来源链接</span>';
 return `<a href="${esc(url)}" target="_blank" rel="noopener">${sample?"查看样例全文":"查看原文"} ↗</a>`;
}
function match(){
 if(!detail)return head("场景匹配","从工具能力出发寻找读者场景。")+prep();
 const p=current(),r=detail.run,stale=r&&Object.keys(r.projectSnapshot).some(k=>r.projectSnapshot[k]!==p[k]);
 let result;
 if(!r||stale)result=`<div class="empty">${stale?"登记内容已变更，请重新匹配。":"还没有匹配记录。运行本地样例即可核对能力和证据。"}</div>`;
 else if(r.status==="failed"){
  const [title,message]=matchFailures[r.errorCode]||["匹配暂未完成","请稍后重试。"];
  result=`<div class="error" role="status"><b>${title}</b><p>${message} 已保留工具登记，也可切回本地样例。${r.errorCode?" 错误码："+esc(r.errorCode):""}</p></div>`;
 }else if(r.status==="empty"||!r.candidates.length){
  const message=r.mode==="live"?"本次真实检索没有找到符合登记条件的结果。可以调整工具描述后重试。":"合成样例库只覆盖访谈引文、录音转写和课程截止时间。可以调整工具描述；这里不会补造结果。";
  result=`<div class="empty" role="status"><b>没有找到相符场景</b><p>${message}</p></div>`;
 }else result=r.candidates.map(c=>{
  const sample=isSampleCandidate(r,c);
  const source=sample?"合成问答 · 非知乎原文":c.author?"真实来源 · "+c.author:"真实来源";
  return `<article class="box"><div class="row spread">${tag(c.judgment,c.judgment==="排除"?"no":c.judgment==="待核实"?"unknown":"")}<span class="small">${esc(source)}</span></div><h3 class="band">${esc(c.title)}</h3><blockquote class="source">${esc(c.evidence)}</blockquote><p>${esc(c.reason)}</p><p class="small">尚需核对：${esc(c.unknown)||"未提供"}</p><div class="tools form-end">${candidateSourceLink(c,sample)}${c.judgment==="适配"?link("选这个场景做卡片",href("card",pid)+"/"+encodeURIComponent(c.id),""):""}</div></article>`;
 }).join("");
 return head("匹配使用场景",p.name,selectedProject())+`<div class="grid"><section><div class="bandhead"><h2>候选场景</h2><span class="small">${r&&!stale&&r.status!=="failed"?`${r.candidates.length} 条 · ${r.mode==="live"?"真实检索":"本地规则"}`:"最多展示 3 条"}</span></div>${result}</section><aside><div class="box quietbox"><h2>登记的工具能力</h2>${summary([["目标用户",p.audience],["输入",p.material],["任务",p.task],["输出",p.output],["边界",p.limits]])}${link("修改登记",href("edit"))}</div><div class="box"><h3>匹配来源</h3><p class="small">本地样例可以立即试用。真实模式需要官方检索及模型。</p><div class="tools form-end">${btn("运行本地匹配","run")}${btn("检查真实模式","live","secondary")}</div></div>${detail.cards.length?`<div class="box"><h3>已发布版本</h3>${detail.cards.map(c=>`<div class="version-row"><a href="${href("published",pid)}/${c.slug}">v${c.version} · ${esc(c.title)}</a> ${c.active?"":"（已撤回）"}</div>`).join("")}</div>`:""}</aside></div>`;
}
function defaultDraft(p,c){
 const interview=c.sourceType==="synthetic"&&c.id==="interview";
 return {title:interview?"从访谈稿里找出支持结论的原话":p.task,material:p.material,steps:interview?"准备一段脱敏文字稿，写下一条想核对的结论。\n在原工具中查找候选引文，逐句回到上下文核对。":"准备好材料，再打开原工具。\n"+p.task+"，核对输出是否符合预期。",criterion:interview?"得到三句能定位到原文的候选引文，并指出哪一句最能支持结论。":p.output,question:interview?"哪句原话最能支持结论？如果不能，具体差在哪里？":"结果哪一处有用，或哪一步让你卡住了？"};
}
const draftKey=(c)=>"draft/"+pid+"/"+detail.run.runId+"/"+c.id;
function cardEditor(cid){
 const c=detail?.run?.candidates.find(x=>x.id===cid&&x.judgment==="适配");
 if(!c)return head("先选择场景","请先在匹配结果中选择一条有原文依据的适配场景。",link("查看场景",href("match")));
 let saved;try{saved=JSON.parse(repo.get(draftKey(c)))}catch{}
 const d=saved||defaultDraft(current(),c);
 const source=isSampleCandidate(detail.run,c)
  ?'<p class="small">合成样例 · 试用材料直接在原工具处理。</p>'
  :`<p class="small">真实来源 · 试用材料直接在原工具处理。</p>${candidateSourceLink(c,false)}`;
 return head("编辑试用卡","写清楚读者带什么、做什么，以及怎样判断有用。",link("返回匹配",href("match")))+`<div class="grid"><form id="card-edit" class="box" data-cid="${esc(cid)}"><div class="formgrid">${field("title","卡片标题",d.title,false,true)}${field("material","所需材料",d.material,true,true)}${field("steps","试用步骤（每行一步）",d.steps,true,true)}${field("criterion","完成标准",d.criterion,true,true)}${field("question","想听读者回答的问题",d.question,true,true)}</div><div class="tools form-end"><button>预览试用卡</button></div></form><aside class="box quietbox"><h2>选中的场景</h2><p>${esc(c.title)}</p><blockquote class="source">${esc(c.evidence)}</blockquote>${source}</aside></div>`;
}
// Strip explicit list markers for display. A dot before a digit stays intact, as in 3.14.
const stepMarker=/^(?:[0-9０-９]{1,3}(?:[.．](?=\s|\p{Script=Han}|$)|[、)）])|[一二三四五六七八九十百零〇]{1,4}、|[（(][0-9０-９]{1,3}[)）])\s*/u;
function stepItems(steps){
 return steps.split(/\r?\n/)
  .map(line=>line.trim().replace(stepMarker,""))
  .filter(Boolean)
  .map(line=>`<li>${esc(line)}</li>`).join("");
}
function cardBody(c,mode=c.mode){
 const sceneType=mode==="live"?"真实场景":"合成场景";
 return `<div class="row spread"><b>${esc(c.tool)}</b><span class="sample-label">${c.version?"试用卡 v"+c.version:"发布前预览"} · ${sceneType}</span></div><h1>${esc(c.title)}</h1><p class="small">适用场景：${esc(c.scene)}</p><hr class="sep"><h2>带什么</h2><p class="copy">${esc(c.material)}</p><div class="band"><h2>怎么试</h2><ol class="process">${stepItems(c.steps)}</ol></div><div class="box quietbox"><h3>做到什么算完成</h3><p class="copy">${esc(c.criterion)}</p></div>`;
}
function published(slug){
 const c=detail?.cards.find(x=>x.slug===slug);if(!c)return head("找不到这个版本","回到场景页查看已发布版本。",link("查看场景",href("match")));
 const url=new URL("/t/"+c.slug,location.origin).href;
 return head(c.active?"试用卡已发布":"试用卡已撤回",`版本 v${c.version} · ${c.title}`)+`<div class="grid"><section class="box"><h2>读者链接</h2><p class="small">本机地址可在这台电脑的另一浏览器打开。外部读者需要公网部署后的链接。</p><input class="urlbox" aria-label="读者链接" readonly value="${esc(url)}"><div class="tools">${c.active?`<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">打开读者页 ↗</a>${btn("复制链接","copy","secondary")}`:""}${link("查看读者反馈",href("result"))}</div></section><aside class="box quietbox"><h2>版本记录</h2><p>这张卡使用发布时的快照。修改内容后再发布会生成新版本。</p>${c.active?`<div class="tools form-end">${btn("撤回此版本","withdraw-check","secondary")}</div>`:""}</aside></div>`;
}
const readerPath=(slug, feedback=false)=>"/t/"+encodeURIComponent(slug)+(feedback?"?view=feedback":"");
const detailTitle=(title, subtitle)=>`<header class="detail-title"><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></header>`;
const a2Tiles=`<div class="a2-tiles" aria-hidden="true">
 <span class="a2-tile upper-left reader-tile outline lift"></span>
 <span class="a2-tile upper-left-inset reader-tile peach wave-two"></span>
 <span class="a2-tile upper-right wave-two"></span>
 <span class="a2-tile upper-right-inset peach outline wave-three"></span>
 <span class="a2-tile edge-left outline wave-three"></span>
 <span class="a2-tile edge-right outline wave-two lift"></span>
 <span class="a2-tile lower-left wave-two lift"></span>
 <span class="a2-tile lower-left-inset peach outline"></span>
 <span class="a2-tile lower-right peach wave-three lift"></span>
 <span class="a2-tile lower-right-inset outline"></span>
</div>`;
// The two ZCOOL KuaiLe glyphs form a fixed wordmark. Font source and OFL: https://github.com/googlefonts/zcool-kuaile
const a2TrialWordmark=`<svg role="img" aria-label="知遇" viewBox="0 0 312 184" width="39" height="23" fill="#203e62">
 <title>知遇</title>
 <path d="M56.85 64.38 50.51 85.26 78.02 87.28 77.01 100.82 46.48 98.51 30.93 149.34 17.97 145.46 32.51 97.5 11.06 95.78 12.21 82.24 36.54 84.11 42.74 63.81 25.46 62.94 19.84 52.86 32.37 30.98 44.18 37.6 37.12 49.98 75.14 51.71 74.56 65.1ZM85.79 127.02 81.62 56.03 87.95 48.83 121.79 46.1 129.14 52.86 129.28 125.3 122.8 131.92 92.99 133.5ZM98.9 119.68 115.6 118.82 115.46 60.35 95.73 61.79ZM48.64 115.07 59.73 107.15 78.02 132.78 66.93 140.56Z"/>
 <path d="M194.19 49.26H200.67L201.68 36.02L208.74 29.68L264.18 31.26L270.66 38.03L271.66 74.18L264.9 81.23H233.07L232.5 86.13L272.38 84.4L279.44 92.32L273.68 126.16L260.43 123.86L264.75 98.22L230.91 99.66L229.9 109.02L240.85 106.86L239.84 103.98L252.51 99.38L259.42 118.67L246.9 123.14L245.6 119.82L223.71 124.14L215.5 116.8L217.38 100.24L203.84 100.82L205.42 122.56L192.03 123.71L189.58 94.91L196.06 87.71L218.96 86.7L219.54 81.23H205.42L198.8 73.74L199.66 62.8H194.34ZM164.82 38.46 177.06 32.56 186.27 51.71 174.03 57.62ZM214.21 49.12 223.28 48.98 223.86 43.79 214.64 43.5ZM235.23 62.37 234.66 67.55H257.84L257.26 44.66L237.39 44.08L236.82 48.83L251.79 48.54L251.94 62.22ZM161.07 148.19 175.76 79.07 157.04 72.16 161.79 59.34 185.98 68.42 190.3 76.19 179.07 128.32 277.71 133.94 276.99 147.47 176.19 141.71 174.32 150.78ZM221.12 67.55 221.7 62.51 213.2 62.66 212.91 67.55Z"/>
</svg>`;
const a2Page=(context, body, classes="", decorations)=>`<main id="main" class="a2-page ${classes}">
 ${decorations ?? (classes ? a2Tiles : '<canvas class="a2-hero-ambient" aria-hidden="true"></canvas>')}
 <header class="site-header"><span class="brand"><img src="/a2-mark.svg" alt="">${classes ? "知遇" : a2TrialWordmark}</span><span class="header-context">${context}</span></header>
 ${body}
</main>`;

function dashboard(data,filter){
 const vs=data.versions,blocks=filter?vs.filter(c=>c.slug===filter):vs;
 const versionOptions=vs.map(v=>`<option value="${esc(v.slug)}" ${filter===v.slug?"selected":""}>v${v.version}${v.active?"":" · 已撤回"}</option>`).join("");
 const stats=[
  ["卡片访问",blocks.reduce((sum,version)=>sum+version.visits,0)],
  ["进入工具",blocks.reduce((sum,version)=>sum+version.opened,0)],
  ["自报完成",blocks.reduce((sum,version)=>sum+version.completed,0)],
  ["具体反馈",blocks.reduce((sum,version)=>sum+version.feedback.length,0)],
 ];
 const rows=blocks.flatMap(c=>c.feedback.map(x=>({...x,version:c.version}))).sort((a,b)=>b.at-a.at);
 const entries=rows.map(row=>`<article class="surface feedback-entry">
  <header class="feedback-entry-head"><span class="state ${row.status==="done"?"done":"blocked"}">${row.status==="done"?"自报做完":"卡住了"}</span>
  <span class="small" title="${esc(new Date(row.at*1000).toLocaleString("zh-CN"))}">v${row.version}</span></header>
  ${row.step?`<p class="feedback-entry-step small">卡住的位置：${esc(row.step)}</p>`:""}
  <blockquote>${esc(row.note)}</blockquote>
 </article>`).join("");
 return a2Page("开发者看板",`<div class="dashboard-inner">
  ${detailTitle("读者反馈",current()?.name||"选择一个工具查看试用记录")}
  ${ws.demoWorkspace?'<p class="demo-label"><span>演示数据</span>来自本地合成试用记录</p>':""}
  ${ws.projects.length>1?`<div class="project-switch">${selectedProject()}</div>`:""}
  <section class="surface stats-card" aria-labelledby="stats-title">
   <div class="section-head"><h2 id="stats-title">试用记录</h2>
    <label class="version-select">卡片版本 <select id="version" ${vs.length?"":"disabled"}><option value="">全部版本</option>${versionOptions}</select></label>
   </div>
   <dl class="metrics">${stats.map(([label,value])=>`<div class="metric"><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
   <p class="small metric-hint">进入工具按点击记录，完成由读者自报。</p>
  </section>
  <section class="entries" aria-labelledby="entries-title">
   <h2 id="entries-title">反馈原文</h2>
   ${entries||'<p class="surface small empty-feedback">这个范围内还没有反馈。</p>'}
  </section>
  <a class="back-link" href="/#home">← 返回工作台</a>
 </div>`,"detail-page dashboard");
}
function showPreview(){
 root.innerHTML=shell("card",head("预览试用卡","确认以下内容可以交给读者，再发布这个版本。")+`<section class="public-sheet">${cardBody(editing,detail.run.mode)}<hr class="sep"><h3>反馈问题</h3><p>${esc(editing.question)}</p><div class="tools form-end">${btn("确认发布","publish")}${btn("继续编辑","back-edit","secondary")}</div></section>`);window.scrollTo(0,0)
}
const feedbackInView=()=>new URLSearchParams(location.search).get("view")==="feedback";
const exampleCard=card=>card.mode==="synthetic"&&card.url==="/sample"&&card.tool==="拾句 · 访谈证据摘录";
function feedbackForm(){
 if(receipt){
  const completed = receipt.status==="done";
  return `<div class="feedback-stack">
   <div class="surface form-card receipt ${completed ? "done" : "blocked"}" role="status" tabindex="-1">
    <strong><span class="feedback-status-icon" aria-hidden="true"></span>反馈已收到 · ${completed ? "做完了" : "卡住了"}</strong>
    <p>开发者可以在看板查看这次反馈。</p>
    <div class="feedback-archive-route">
     <span class="feedback-archive-wire" aria-hidden="true"><i class="feedback-archive-light"></i></span>
     <div class="feedback-archive-card">
      <span class="feedback-archive-icon" aria-hidden="true"></span>
      <span class="feedback-archive-label">已归入 v${esc(reader.version)}</span>
     </div>
    </div>
   </div>
  </div>`;
 }
 let draft={};
 try{draft=JSON.parse(repo.get("feedback/"+reader.slug))||{}}catch{}
 const blocked=draft.status==="blocked";
 const demo=exampleCard(reader);
 return `<form id="feedback" class="surface form-card" novalidate>
  <fieldset>
   <legend>这次任务怎么样？</legend>
   <div class="choices">
    <label class="choice"><input type="radio" name="status" value="done" required ${draft.status==="done"?"checked":""}>做完了</label>
    <label class="choice"><input type="radio" name="status" value="blocked" required ${blocked?"checked":""}>卡住了</label>
   </div>
   <div class="form-field" id="step-wrap" ${blocked?"":"hidden"}>
    <label for="step">卡在哪一步？</label>
    <input id="step" name="step" maxlength="300" value="${esc(draft.step)}" ${blocked?"required":""}>
   </div>
   <div class="form-field">
    <label for="note">${demo?"当时发生了什么？":esc(reader.question)}</label>
    <textarea id="note" name="note" maxlength="1000" aria-describedby="form-hint" placeholder="${demo?(draft.status==="done"?"写下找到的原话行号，或哪一步最费时间。":"写下当时想做什么、页面显示了什么。"):""}" required>${esc(draft.note)}</textarea>
   </div>
   <p class="small form-hint" id="form-hint">只写操作体验，请勿粘贴原始材料或个人信息。</p>
   <p class="feedback-alert" id="feedback-error" role="alert" hidden></p>
   <button type="submit" class="primary form-submit">提交反馈</button>
  </fieldset>
 </form>`;
}
function showFeedbackError(form,message,field=null){
 const box=form.querySelector("#feedback-error");
 box.hidden=false;
 box.textContent=message;
 if(field){
  field.setAttribute("aria-invalid","true");
  const ids=(field.getAttribute("aria-describedby")||"").split(/\s+/).filter(Boolean);
  if(!ids.includes(box.id))field.setAttribute("aria-describedby",[...ids,box.id].join(" "));
  field.focus();
 }
}
function validateFeedback(form,data){
 if(!data.status){showFeedbackError(form,"请选择「做完了」或「卡住了」。",form.elements.status[0]);return false}
 if(data.status==="blocked"&&!data.step.trim()){
  showFeedbackError(form,"请填写卡住的步骤。",form.elements.step);return false;
 }
 if(!data.note.trim()){showFeedbackError(form,"请填写本次的具体反馈。",form.elements.note);return false}
 return true;
}
function readerHeading(c){
 const [tool,...parts]=c.tool.split(" · ");
 const demo=exampleCard(c);
 const localTool=c.url==="/sample"?"/sample?card="+encodeURIComponent(c.slug):c.url;
 const question=demo&&c.scene==="整理访谈时，怎样找到能支撑结论的原话？"
  ?"<span>整理访谈时，怎样找到</span><span>能支撑结论的原话？</span>":esc(c.scene);
 const quote=sampleText.split("\n")[2];
 const excerpt=demo?`<figure class="excerpt">
  <figcaption><span>示例访谈稿</span><span class="line-number">第 3 行</span></figcaption>
  <blockquote>${esc(quote).replace("原文位置","<mark>原文位置</mark>")}</blockquote>
 </figure>`:"";
 return `<div class="trial-first">
  <section class="hero"><h1><span>让问题遇见</span><span>合适的工具</span></h1>
   <p>从一个具体问题开始，试完把反馈交给开发者。</p>
  </section>
  <section class="match" aria-label="问题与工具的匹配">
   <article class="question" aria-labelledby="question-title">
    <div class="question-meta"><span class="question-label"><span class="quote-icon" aria-hidden="true">“</span>问题</span>
     <span class="scene-source">${c.mode==="live"?"真实场景":"本地合成场景"}</span></div>
    <h2 id="question-title">${question}</h2>
   </article>
   <div class="connection" aria-hidden="true"><span></span><canvas class="a2-hero-beam" aria-hidden="true"></canvas></div>
   <article class="invitation" aria-labelledby="invitation-title">
    <header class="invite-header"><div class="invite-name"><span class="tool-icon" aria-hidden="true"><span></span></span>
     <div><p class="invite-label">试用邀请</p><h2 id="invitation-title">${esc(tool)}</h2></div></div>
     ${parts.length?`<span class="tool-type">${esc(parts.join(" · "))}</span>`:""}
    </header>
    <div class="reason">
     <p class="reason-label">${demo?"匹配理由":"试用任务"}</p>
     <p>${demo?'你已有逐字稿，拾句能列出带行号的<span class="keep-together">候选原话</span>，方便回原文核对。':esc(c.title)}</p>
    </div>
    ${excerpt}
   </article>
  </section>
  <div class="actions" aria-describedby="open-tool-hint">
   <a href="${esc(localTool)}" id="open-tool" class="primary" target="_blank" aria-describedby="open-tool-hint" rel="noopener noreferrer">打开${esc(demo?tool:"工具")}试用 <span aria-hidden="true">↗</span></a>
   <a href="${readerPath(c.slug,true)}" class="secondary">已试用，填写反馈 <span aria-hidden="true">↓</span></a>
  </div>
  <p class="preview-note" id="open-tool-hint">工具将在新标签页打开，试完切回此页。</p>
 </div>`;
}
function readerInstructions(c){
 const steps=stepItems(c.steps);
 return `<section class="surface trial-guide" aria-label="试用任务">
  <section><h2>${esc(c.title)}</h2><p>所需材料：${esc(c.material)}</p><ol>${steps}</ol></section>
  <section><h2>完成标准</h2><p>${esc(c.criterion)}</p></section>
  <a href="${readerPath(c.slug,true)}">已试用，填写反馈 <span aria-hidden="true">↓</span></a>
 </section>`;
}
const trialTileClusters = [
  { delay: .05, marks: [[45,59,9], [59,72,12], [48,91,8], [69,95,14], [30,124,10], [49,139,7], [58,113,9]] },
  { delay: 1.48, marks: [[329,61,12], [350,73,8], [335,94,14], [368,111,10], [344,123,9], [354,151,7], [368,178,10]] },
  { delay: 2.76, marks: [[14,191,10], [29,202,9], [13,219,10], [34,231,7], [365,222,13], [373,239,9], [345,245,8]] },
  { delay: 4.05, marks: [[13,554,8], [31,570,10], [14,585,8], [368,591,10], [376,607,6], [371,625,9]] },
  { delay: .76, bottom: true, marks: [[28,754,10], [52,765,14], [70,783,12], [88,795,8], [105,776,11], [127,806,13], [58,810,8], [145,784,7]] },
  { delay: 3.32, bottom: true, marks: [[235,786,10], [256,805,8], [281,780,14], [300,795,10], [322,765,14], [346,782,8], [366,756,11], [371,809,7]] },
];
const trialParticles = [[-.12,26], [-.73,30], [-1.31,32], [-1.94,31], [-2.57,30], [-3.10,25], [.81,22], [2.31,21]];
const trialBlue = "#3479c5";
const trialPeach = "#d67c44";
const trialDeepBlue = "#145bb6";
const trialAmbientStart = 1.5;
const trialAmbientPeriod = 6.4;
const clampUnit = value => Math.min(1, Math.max(0, value));

function smoothTrialMotion(value) {
  const t = clampUnit(value);
  return t * t * (3 - 2 * t);
}

function trialDisc(ctx, x, y, radius, color, alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function trialSquare(ctx, x, y, size, color, alpha, outline, angle) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.roundRect(-size / 2, -size / 2, size, size, Math.min(2, size / 5));
  if (outline) {
    ctx.lineWidth = 1.35;
    ctx.strokeStyle = color;
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.restore();
}

function trialTextBounds(page, selector) {
  const range = document.createRange();
  return [...page.querySelectorAll(selector)].flatMap(node => {
    range.selectNodeContents(node);
    return [...range.getClientRects()];
  });
}

function layoutTrialTiles(box, protectedBounds) {
  const scale = Math.min(1, box.width / 390);
  return trialTileClusters.map(({ delay, bottom, marks }) => ({
    delay,
    marks: marks.map(([sourceX, sourceY, size]) => {
      const onLeft = sourceX < 195;
      const x = onLeft ? sourceX * scale : box.width - (390 - sourceX) * scale;
      const y = bottom ? box.height - (844 - sourceY) : sourceY;
      const extent = (size + 3) * .56 + 2;
      const safe = (cx, cy) => protectedBounds.every(rect =>
        cx + box.left + extent < rect.left - 6 || cx + box.left - extent > rect.right + 6 ||
        cy + box.top + extent < rect.top - 6 || cy + box.top - extent - 5 > rect.bottom + 6
      );
      for (const dy of [0, 14, -14, 28, -28]) {
        for (const inset of [0, 12, 24, 36]) {
          const cx = Math.max(extent, Math.min(box.width - extent, x + (onLeft ? -inset : inset)));
          const cy = y + dy;
          if (cy >= extent && cy + extent <= box.height && safe(cx, cy)) return { x: cx, y: cy, size };
        }
      }
      return null;
    }),
  }));
}

function paintTrialTiles(ctx, clusters, time, reduced) {
  for (const [group, cluster] of clusters.entries()) {
    for (const [index, mark] of cluster.marks.entries()) {
      if (!mark) continue;
      const arrival = reduced ? 1 : smoothTrialMotion((time - .03 - (index % 3) * .09 - group * .045) / .45);
      const elapsed = time - trialAmbientStart - cluster.delay - (index % 5) * .1;
      const local = (elapsed % trialAmbientPeriod + trialAmbientPeriod) % trialAmbientPeriod;
      const pulse = reduced || time < trialAmbientStart ? 0 :
        smoothTrialMotion(local / .48) * (1 - smoothTrialMotion((local - .82) / .59));
      const color = (index + group * 2) % 4 === 0 ? trialPeach : trialBlue;
      const { x, y, size } = mark;
      const lift = index % 3 === 0 ? 5 * pulse : 0;
      trialSquare(ctx, x, y - lift, size + 3 * pulse, color,
        (.27 + (index % 4) * .055 + .50 * pulse) * arrival, index % 3 === 1, pulse * .10);
    }
  }
}

function trialWirePath(wire, canvasBox) {
  const bounds = wire.getBoundingClientRect();
  const radius = parseFloat(getComputedStyle(wire, "::before").borderBottomLeftRadius);
  const middle = bounds.height / 2;
  const endX = bounds.width - .5;
  const points = [
    [.5, -.5], [.5, middle - radius], [.5 + radius * .14, middle - radius * .5],
    [.5 + radius * .5, middle - 1], [.5 + radius, middle],
    [endX - radius, middle], [endX - radius * .43, middle + 1.2],
    [endX - .5, middle + 3.7], [endX, middle + radius], [endX, bounds.height - .5],
  ];
  let distance = 0;
  const path = points.map(([x, y], index) => {
    if (index) distance += Math.hypot(x - points[index - 1][0], y - points[index - 1][1]);
    return { x: x + bounds.left - canvasBox.left, y: y + bounds.top - canvasBox.top, distance };
  });
  return path;
}

function trialPointAt(path, progress) {
  const distance = clampUnit(progress) * path.at(-1).distance;
  const next = path.findIndex((point, index) => index && point.distance >= distance);
  const start = path[next - 1];
  const end = path[next];
  const part = (distance - start.distance) / (end.distance - start.distance);
  return { x: start.x + part * (end.x - start.x), y: start.y + part * (end.y - start.y) };
}

function paintTrialBeam(ctx, path, time) {
  if (time < .10 || time > 1.09) return;
  const progress = smoothTrialMotion((time - .10) / .86);
  const weight = smoothTrialMotion((time - .10) / .12) * (1 - smoothTrialMotion((time - .95) / .14));
  const head = trialPointAt(path, progress);
  const tail = Math.min(progress, .53);
  ctx.lineCap = "round";
  for (let i = 0; i < 26; i++) {
    const u = (i + 1) / 26;
    const start = trialPointAt(path, progress - tail + i / 26 * tail);
    const end = trialPointAt(path, progress - tail + u * tail);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = trialBlue;
    ctx.lineWidth = 5 + 8 * u;
    ctx.globalAlpha = weight * u * .25;
    ctx.stroke();
    ctx.strokeStyle = trialDeepBlue;
    ctx.lineWidth = 1.3 + 4.2 * u;
    ctx.globalAlpha = weight * u * .95;
    ctx.stroke();
  }
  trialDisc(ctx, head.x, head.y, 9, trialBlue, weight * .25);
  trialDisc(ctx, head.x, head.y, 5.8, trialDeepBlue, weight);
  trialDisc(ctx, head.x, head.y, 2.4, "#fbfdff", weight);
}

function paintTrialBurst(ctx, target, time) {
  if (time < .87 || time > 1.49) return;
  const age = clampUnit((time - .87) / .62);
  const reach = 1 - (1 - age) ** 3;
  const strength = smoothTrialMotion(age / .09) * (1 - smoothTrialMotion((age - .46) / .54));
  trialDisc(ctx, target.x, target.y, 8 + 8 * reach, trialBlue, strength * .22);
  trialDisc(ctx, target.x, target.y, 6.7 - 2 * age, trialDeepBlue, strength * .94);
  ctx.globalAlpha = strength * .87;
  ctx.strokeStyle = trialBlue;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(target.x, target.y, 5 + 21 * reach, 0, Math.PI * 2);
  ctx.stroke();
  for (const [index, [angle, radius]] of trialParticles.entries()) {
    const x = target.x + Math.cos(angle) * (6 + radius * reach);
    const y = target.y + Math.sin(angle) * (6 + radius * reach);
    const color = index % 3 === 0 ? trialPeach : trialBlue;
    if (index % 2 === 0) trialSquare(ctx, x, y, 5.3 * (1 - age * .55), color, strength, false, angle + reach * .65);
    else trialDisc(ctx, x, y, 2.3 * (1 - age * .60), color, strength);
  }
}

function startTrialEffects(page) {
  const ambient = page.querySelector(".a2-hero-ambient");
  const beam = page.querySelector(".a2-hero-beam");
  const wire = page.querySelector(".connection");
  const ambientContext = ambient.getContext("2d");
  const beamContext = beam.getContext("2d");
  if (!ambientContext || !beamContext) return () => {};

  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  let clusters, path, ambientBox, beamBox, beamProtection;
  let frame = 0;
  let started = null;
  let endCleared = false;
  let disposed = false;

  function sizeCanvas(canvas, context) {
    const box = canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(box.width * scale);
    canvas.height = Math.round(box.height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    return box;
  }

  function draw(time) {
    ambientContext.clearRect(0, 0, ambientBox.width, ambientBox.height);
    paintTrialTiles(ambientContext, clusters, time, preference.matches);
    if (endCleared) return;
    beamContext.clearRect(0, 0, beamBox.width, beamBox.height);
    if (preference.matches || time >= trialAmbientStart) {
      endCleared = true;
      return;
    }
    beamContext.save();
    beamContext.clip(beamProtection, "evenodd");
    paintTrialBeam(beamContext, path, time);
    paintTrialBurst(beamContext, path.at(-1), time);
    beamContext.restore();
  }

  function measure() {
    const pageTop = page.getBoundingClientRect().top;
    const noteBottom = page.querySelector(".preview-note").getBoundingClientRect().bottom;
    ambient.style.minHeight = Math.ceil(noteBottom - pageTop + 92) + "px";
    ambientBox = sizeCanvas(ambient, ambientContext);
    beamBox = sizeCanvas(beam, beamContext);
    path = trialWirePath(wire, beamBox);
    const protectedBounds = [
      ...trialTextBounds(page, ".site-header, .hero h1 span, .hero p, .preview-note"),
      ...[...page.querySelectorAll(".actions a")].map(node => node.getBoundingClientRect()),
    ];
    clusters = layoutTrialTiles(ambientBox, protectedBounds);
    // Subtract the invitation content from the effect's drawing area.
    beamProtection = new Path2D();
    beamProtection.rect(0, 0, beamBox.width, beamBox.height);
    for (const rect of trialTextBounds(page, ".invite-label, .invite-name h2, .tool-type")) {
      const x = rect.left - beamBox.left - 2;
      const y = rect.top - beamBox.top - 2;
      beamProtection.rect(x, y, rect.width + 4, rect.height + 4);
    }
    draw(started === null ? 0 : (performance.now() - started) / 1000);
  }

  function animate(now) {
    started ??= now;
    draw((now - started) / 1000);
    frame = requestAnimationFrame(animate);
  }

  function applyPreference() {
    cancelAnimationFrame(frame);
    started = null;
    endCleared = false;
    draw(0);
    if (!preference.matches) frame = requestAnimationFrame(animate);
  }

  const resize = new ResizeObserver(measure);
  measure();
  applyPreference();
  resize.observe(ambient);
  resize.observe(wire);
  resize.observe(page.querySelector(".trial-first"));
  document.fonts.ready.then(() => { if (!disposed) measure(); });
  preference.addEventListener("change", applyPreference);
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    preference.removeEventListener("change", applyPreference);
  };
}

let stopTrialEffects;
const feedbackCluster = area => `<div class="feedback-cluster feedback-cluster--${area}" aria-hidden="true">
 <i></i><i></i><i></i><i></i><i></i><i></i>
</div>`;

const feedbackFooterArt = '<div class="feedback-foot-trace" aria-hidden="true"><i></i></div><div class="feedback-foot-mosaic" aria-hidden="true"></div>';
const feedbackTitleArt = '<div class="feedback-title-art" aria-hidden="true"><span class="feedback-status-icon"></span></div>';

function drawReader(){
 if(feedbackInView()){
  root.innerHTML=a2Page("读者试用",`<div class="feedback-inner">
   ${detailTitle("返回反馈",reader.title)}
   <section id="reader-feedback" aria-label="返回反馈">${feedbackForm()}</section>
   <a class="back-link" href="${readerPath(reader.slug)}">← 返回试用卡</a>
  </div>`,"detail-page feedback-page",feedbackCluster("heading")+feedbackCluster("below")+feedbackCluster("corner")+feedbackTitleArt+feedbackFooterArt);
 }else{
  root.innerHTML=a2Page("读者试用",readerHeading(reader)+readerInstructions(reader));
  stopTrialEffects=startTrialEffects(root.querySelector('.a2-page'));
 }
}
const sampleText="甲：我每次读完访谈，只留下摘要，汇报时很难找回原话。\n乙：开会有人问结论从哪里来，我又从头翻了一遍逐字稿。\n丙：如果每句引用都有原文位置，我就能当场核对。\n丁：我习惯把会议安排在下午。";
function shijuSourceRows(transcript) {
  return transcript.split(/\r?\n/).map((text, index) => {
    const line = index + 1;
    return `<li class="source-row" data-source="${line}" tabindex="-1" aria-label="原稿第 ${line} 行">
      <span class="line-id" aria-hidden="true">${String(line).padStart(2, "0")}</span>
      <span class="source-text">${esc(text)}</span>
    </li>`;
  }).join("");
}

function sample() {
  const slug = new URLSearchParams(location.search).get("card");
  const returnLink = slug && /^[A-Za-z0-9_-]{16,64}$/.test(slug)
    ? link("返回试用卡填写反馈", readerPath(slug, true), "shiju-return") : "";
  return `<div id="shiju-layered" lang="zh-CN" data-palette="blue">
    <main id="main" class="sample">
      <div class="dots" aria-hidden="true">
      <div class="cluster nw"><i class="tile type-0"></i><i class="tile type-1"></i><i class="tile type-0"></i><i class="tile type-0"></i><i class="tile type-2"></i><i class="tile type-1"></i></div>
      <div class="cluster ne"><i class="tile type-1"></i><i class="tile type-2"></i><i class="tile type-0"></i><i class="tile type-0"></i><i class="tile type-1"></i><i class="tile type-2"></i></div>
      <div class="cluster west"><i class="tile type-0"></i><i class="tile type-1"></i><i class="tile type-0"></i><i class="tile type-2"></i><i class="tile type-1"></i></div>
      <div class="cluster east"><i class="tile type-2"></i><i class="tile type-0"></i><i class="tile type-1"></i><i class="tile type-2"></i><i class="tile type-0"></i></div>
      <div class="cluster sw"><i class="tile type-1"></i><i class="tile type-0"></i><i class="tile type-0"></i><i class="tile type-2"></i><i class="tile type-1"></i><i class="tile type-0"></i><i class="tile type-2"></i></div>
      <div class="cluster se"><i class="tile type-0"></i><i class="tile type-1"></i><i class="tile type-2"></i><i class="tile type-0"></i><i class="tile type-1"></i><i class="tile type-0"></i><i class="tile type-2"></i></div>
    </div>
      <header class="bar">
        <div class="brand"><img src="/a2-mark.svg" width="28" height="28" alt="">${a2TrialWordmark}</div>
        <span>示例原工具</span>
      </header>
      <div class="column">
        <section class="intro" aria-labelledby="shiju-layered-title">
        <div class="title-text">
          <h1 id="shiju-layered-title" aria-label="拾句 · 访谈证据摘录">拾句</h1>
          <p class="subline">访谈证据摘录</p>
          <p class="intro-note">输入脱敏文字稿和结论，找出候选原话，回到原稿核对。</p>
        </div>
        <div class="hero-ornament" aria-hidden="true">
          <div class="blueprint"></div>
          <div class="guide-line"></div>
          <div class="quote-mark">“</div>
          <div class="peach-square"></div>
          <div class="outline-square"></div>
          <div class="small-square"></div>
        </div>
      </section>
        <form id="extract" class="sheet">
          <header class="sheet-head"><h2 id="shiju-layered-input">访谈文字稿</h2><span>每行一句 · 本地规则示例</span></header>
          <details class="transcript-edit">
            <summary>编辑原稿</summary>
            <label for="transcript" class="sr-only">访谈文字稿（每行一句）</label>
            <textarea id="transcript" name="transcript" maxlength="16000" required>${esc(sampleText)}</textarea>
          </details>
          <ol id="shiju-transcript" class="transcript" aria-labelledby="shiju-layered-input">${shijuSourceRows(sampleText)}</ol>
          <div class="claim-row">
            <div class="claim"><label for="claim">想核对的结论</label>
              <input id="claim" name="claim" value="研究者需要找回访谈原话，核对结论的来源。" maxlength="2000" required>
            </div>
            <button class="submit" type="submit">查找候选原话</button>
          </div>
          <p class="privacy">材料仅在本页处理</p>
        </form>
        <section id="quotes" class="results" aria-label="候选原话" aria-live="polite"></section>
        ${returnLink ? `<div class="shiju-footer">${returnLink}</div>` : ""}
      </div>
      <canvas class="trail" aria-hidden="true"></canvas>
      <span class="sr-only" role="status"></span>
    </main>
  </div>`;
}

function drawShijuResults(rows) {
  const quotes = root.querySelector("#quotes");
  quotes.innerHTML = `<header class="result-head"><h2>候选原话</h2>${rows.length ? "<span>点击行号可回到原稿</span>" : ""}</header>
    ${rows.length ? `<ol class="candidate-list">${rows.map(row => `<li class="candidate">
      <button class="locate" type="button" data-line="${row.i}" aria-pressed="false">第 ${row.i} 行 <span aria-hidden="true">↗</span></button>
      <span class="candidate-text">${esc(row.line)}</span></li>`).join("")}</ol>
    <p class="verify">文字重合不等于支持结论，请结合原文上下文核对。</p>`
      : "<p class=\"verify\">没有文字重合的引文，请调整结论后重试。</p>"}`;
}

function bindShijuPage(page) {
  const list = page.querySelector("#shiju-transcript");
  const editor = page.querySelector("#transcript");
  const form = page.querySelector("#extract");
  const quotes = page.querySelector("#quotes");
  const canvas = page.querySelector(".trail");
  const ink = canvas.getContext("2d");
  const quiet = matchMedia("(prefers-reduced-motion: reduce)");
  const status = page.querySelector("[role=status]");
  let activeFrame = 0;

  function stop() {
    cancelAnimationFrame(activeFrame);
    if (ink) ink.clearRect(0, 0, canvas.width, canvas.height);
  }
  function clearSelection() {
    stop();
    list.querySelector('[data-selected="true"]')?.removeAttribute("data-selected");
    status.textContent = "";
  }
  form.addEventListener("input", event => {
    clearSelection();
    quotes.replaceChildren();
    if (event.target === editor) list.innerHTML = shijuSourceRows(editor.value);
  });
  form.addEventListener("submit", clearSelection);
  editor.addEventListener("invalid", () => { editor.closest("details").open = true; });

  quotes.addEventListener("click", event => {
    const button = event.target.closest("button[data-line]");
    if (!button) return;
    const line = button.dataset.line;
    const target = list.querySelector(`[data-source="${line}"]`);
    if (!target) return;
    clearSelection();
    for (const candidate of quotes.querySelectorAll(".locate")) {
      candidate.setAttribute("aria-pressed", "false");
      candidate.closest(".candidate").removeAttribute("data-selected");
    }
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });

    function land() {
      target.dataset.selected = "true";
      button.setAttribute("aria-pressed", "true");
      button.closest(".candidate").dataset.selected = "true";
      status.textContent = "已定位到原稿第 " + line + " 行";
    }
    if (!ink || quiet.matches) {
      land();
      return;
    }

    const bounds = target.getBoundingClientRect();
    const source = button.getBoundingClientRect();
    const gutter = Math.max(4, bounds.left - 15);
    const targetX = bounds.left + 2;
    const targetY = bounds.top + bounds.height / 2;
    const sourceY = source.top + source.height / 2;
    const startY = sourceY >= 0 && sourceY <= innerHeight ? sourceY : Math.max(10, targetY - 85);
    const dx = targetX - gutter;
    const dy = Math.abs(targetY - startY);
    const direction = Math.sign(targetY - startY);
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * scale);
    canvas.height = Math.round(innerHeight * scale);
    ink.setTransform(scale, 0, 0, scale, 0, 0);
    ink.lineCap = "round";

    function point(distance) {
      if (distance < dy) return [gutter, startY + direction * distance];
      return [gutter + Math.min(dx, distance - dy), targetY];
    }

    const started = performance.now();
    let selected = false;
    function animate(now) {
      ink.clearRect(0, 0, innerWidth, innerHeight);
      if (!page.isConnected) return;
      const elapsed = Math.max(0, now - started);
      if (quiet.matches || elapsed >= 660) {
        if (!selected) land();
        return;
      }
      if (elapsed < 430) {
        const t = elapsed / 430;
        const head = t * t * (3 - 2 * t) * (dx + dy);
        const tail = Math.min(42, head);
        for (let step = 0; step < 12; step++) {
          const brightness = (step + 1) / 12;
          ink.lineWidth = 1 + 3.3 * brightness;
          ink.strokeStyle = "rgba(31,106,193," + brightness * .8 + ")";
          ink.beginPath();
          ink.moveTo(...point(head - tail + step * tail / 12));
          ink.lineTo(...point(head - tail + brightness * tail));
          ink.stroke();
        }
        ink.fillStyle = "#195da8";
        ink.beginPath();
        ink.arc(...point(head), 3.2, 0, Math.PI * 2);
        ink.fill();
      } else {
        if (!selected) { land(); selected = true; }
        const age = (elapsed - 430) / 230;
        ink.strokeStyle = "rgba(40,92,168," + .64 * (1 - age) + ")";
        ink.lineWidth = 1.5;
        ink.beginPath();
        ink.arc(targetX, targetY, 4 + age * 9, 0, Math.PI * 2);
        ink.stroke();
      }
      activeFrame = requestAnimationFrame(animate);
    }
    activeFrame = requestAnimationFrame(animate);
  });
}

async function render(){
 stopTrialEffects?.();
 stopTrialEffects=undefined;
 const seq=++epoch,path=location.pathname,parts=location.hash.slice(1).split("/"),[v="home",id,arg]=parts;
 try{
  if(path==="/sample"){root.innerHTML=sample();bindShijuPage(root.querySelector("#shiju-layered"));return}
  if(path.startsWith("/source/")){const s=await api("sources/"+path.split("/").pop());if(seq===epoch)root.innerHTML=publicLayout("证据样例",`<span class="sample-label">合成全文 · 非知乎原文</span><h1>${esc(s.title)}</h1><p class="copy">${esc(s.body)}</p><hr class="sep"><h2>匹配用的证据</h2><blockquote class="source">${esc(s.evidence)}</blockquote>`);return}
  if(path.startsWith("/t/")){
    const card=await api("cards/"+path.split("/").pop());if(seq!==epoch)return;reader=card;
    receipt=(await readerApi("visit",{})).receipt;if(seq===epoch)drawReader();return
  }
  const workspace=await api("workspace");if(seq!==epoch)return;ws=workspace;
  pid=id&&id!=="new"?id:ws.projects.some(x=>x.projectId===repo.get("project"))?repo.get("project"):ws.projects[0]?.projectId;
  if(pid)repo.set("project",pid);
  const projectDetail=pid&&v!=="home"&&v!==""&&!(v==="edit"&&id==="new")?await projectApi(""):null;if(seq!==epoch)return;detail=projectDetail;
  if(v==="result"){
   const data=detail?await projectApi("results"):{versions:[]};
   if(seq!==epoch)return;
   root.innerHTML=dashboard(data,arg);
   if(restoreVersionFocus){root.querySelector("#version")?.focus();restoreVersionFocus=false}
   return;
  }
  let body;
  if(v==="edit")body=edit(id);else if(v==="match")body=match();else if(v==="card")body=cardEditor(arg===undefined?arg:decodeURIComponent(arg));else if(v==="published")body=published(arg);else body=home();
  root.innerHTML=shell(v||"home",body);
 }catch(e){if(seq===epoch)root.innerHTML=publicLayout("访问提示",`<h1>暂时无法打开</h1><p class="error">${esc(e.message)}</p><div class="tools">${btn("重新读取","retry","secondary")}${link("回到工作台","/")}</div>`)}
}
async function run(mode){
 const seq=epoch,hash=location.hash;
 const stillOnPage=()=>seq===epoch&&hash===location.hash;
 try{await projectApi("runs",{requestId:crypto.randomUUID(),mode})}
 catch(error){if(stillOnPage())throw error;return}
 if(stillOnPage())here("match")
}
root.addEventListener("click",async e=>{
 const a=e.target.closest("[data-do],#open-tool");if(!a)return;
 if(a.id==="open-tool"){readerApi("open",{}).catch(x=>alertMsg("已打开工具，但点击记录未保存："+x.message));return}
 const job=a.dataset.do;a.disabled=true;
 try{
  if(job==="retry")await render();
  if(job==="example"){let p=ws.projects.find(x=>Object.keys(ws.example).every(k=>x[k]===ws.example[k]));if(!p)p=await api("projects",ws.example);pid=p.projectId;await run("synthetic")}
  if(job==="run"||job==="live"){
   const peer=root.querySelector(job==="live"?"[data-do=run]":"[data-do=live]");
   const label=a.textContent;
   if(peer)peer.disabled=true;
   a.textContent="正在匹配…";
   try{await run(job==="live"?"live":"synthetic")}
   finally{a.textContent=label;if(peer)peer.disabled=false}
  }
  if(job==="back-edit")await render();
  if(job==="publish"){const c=await projectApi("publish",editing);say("试用卡已发布");here("published",pid+"/"+c.slug)}
  if(job==="copy"){const input=root.querySelector(".urlbox");try{await navigator.clipboard.writeText(input.value);say("已复制读者链接")}catch{input.focus();input.select();say("已选中链接，可以复制")}}
  if(job==="withdraw-check"){a.parentElement.innerHTML=`<span>撤回后读者将无法打开，历史反馈保留。</span>${btn("确认撤回","withdraw","secondary")}${btn("取消","retry","quiet")}`}
  if(job==="withdraw"){await projectApi("withdraw/"+location.hash.split("/")[2],{});await render()}
 }catch(x){alertMsg(x.message)}finally{a.disabled=false}
});
root.addEventListener("change",e=>{
 if(e.target.id==="switch-project"){here(location.hash.slice(1).split("/")[0],e.target.value);return}
 if(e.target.id==="version"){restoreVersionFocus=true;here("result",pid+(e.target.value?"/"+e.target.value:""));return}
 if(e.target.form?.id==="feedback"&&e.target.name==="status"){
  const blocked=e.target.value==="blocked";
  document.querySelector("#step-wrap").hidden=!blocked;
  document.querySelector("#step").required=blocked;
  if(exampleCard(reader))document.querySelector("#note").placeholder=blocked
   ?"写下当时想做什么、页面显示了什么。":"写下找到的原话行号，或哪一步最费时间。";
 }
});
root.addEventListener("input",e=>{
 const f=e.target.form;if(f?.id==="feedback")repo.set("feedback/"+reader.slug,JSON.stringify(formData(f)));
 if(f?.id==="card-edit")repo.set(draftKey({id:f.dataset.cid}),JSON.stringify(formData(f)))
});
root.addEventListener("submit",async e=>{
 e.preventDefault();const f=e.target,b=f.querySelector("button");if(!b||b.disabled)return;b.disabled=true;
 try{
  const d=formData(f);
  if(f.id==="project"){
   for(const {key,label,required=true} of projectFields){
    const value=d[key].trim();
    let error;
    if(required&&!value)error="请填写"+label+"。";
    else if([...value].length>PROJECT_FIELD_LIMIT)error=`${label}最多 ${PROJECT_FIELD_LIMIT} 字。`;
    if(error){
     const control=f.elements[key];
     alertMsg(error,control.closest(".field"));
     control.focus();
     return;
    }
    d[key]=value;
   }
   const existing=location.hash.split("/")[1]!=="new"?current():null;
   const p=await api("projects",{...d,...(existing?{projectId:existing.projectId}:{})});pid=p.projectId;
   try{await run("synthetic")}catch(error){here("match");say("工具已保存，匹配未完成："+error.message)}
  }
  if(f.id==="card-edit"){
   const cid=f.dataset.cid,c=detail.run.candidates.find(x=>x.id===cid);repo.set(draftKey(c),JSON.stringify(d));editing={...d,tool:current().name,scene:c.title,runId:detail.run.runId,candidateId:cid};showPreview()
  }
  if(f.id==="feedback"){
   const invalid=f.querySelector('[aria-invalid="true"]');
   if(invalid){
    invalid.removeAttribute("aria-invalid");
    if(invalid.name==="note")invalid.setAttribute("aria-describedby","form-hint");
    else invalid.removeAttribute("aria-describedby");
   }
   f.querySelector("#feedback-error").hidden=true;
   if(!validateFeedback(f,d))return;
   const key="sid/"+reader.slug;
   const sid=repo.get(key)||crypto.randomUUID();
   repo.set(key,sid);
   b.textContent="正在提交…";
   receipt=(await readerApi("feedback",{...d,step:d.status==="blocked"?d.step:"",submissionId:sid})).receipt;
   repo.del("feedback/"+reader.slug);
   const section=f.closest("#reader-feedback");
   if(section?.isConnected){
    f.outerHTML=feedbackForm();
    section.classList.add("feedback-fresh-receipt");
    section.querySelector(".receipt").focus();
   }
  }
  if(f.id==="extract"){
   const key=new Set([...d.claim].filter(ch=>/[\p{L}\p{N}]/u.test(ch)));
   const rows=d.transcript.split(/\r?\n/).map((line,i)=>({line:line.trim(),i:i+1,score:[...new Set(line)].filter(ch=>key.has(ch)).length})).filter(x=>x.line&&x.score).sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,3);
   drawShijuResults(rows);
  }
 }catch(x){
  if(f.id==="feedback"){
   showFeedbackError(f,x.message);
   b.textContent="提交反馈";
  }else alertMsg(x.message);
 }finally{b.disabled=false}
});
document.querySelector(".skip").addEventListener("click",event=>{
 const main=document.querySelector("#main");
 if(!main)return;
 event.preventDefault();
 main.tabIndex=-1;
 main.focus();
});
window.addEventListener("hashchange",()=>{render();window.scrollTo(0,0)});render()
})();
