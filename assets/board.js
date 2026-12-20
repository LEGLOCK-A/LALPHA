/* LegLock long-stats board — computed client-side from the live data files
   (assets/data-{nba,nhl,nfl}.js, data-*-prev.js, data-teams.js, data-merge.js),
   which the in-repo refresh bot keeps current. No static snapshot. */
(function(){
"use strict";
function $(s,r){return (r||document).querySelector(s);}
function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s));}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function num(v){return (typeof v==="number"&&isFinite(v))?v:null;}
function fmt(v){if(v==null)return "—";return (Math.round(v*10)/10).toString().replace(/\.0$/,"");}
/* Lines move in 0.5 increments only (every stat, yardage included), min 0.5. */
function snapLine(v){v=num(v);return v==null?.5:Math.max(.5,Math.round(v*2)/2);}
function fmtLine(v){return snapLine(v).toFixed(1);}
function initials(n){return String(n||"?").split(/\s+/).map(function(w){return w[0]||"";}).slice(0,2).join("").toUpperCase();}

var COMBOS=[["pra","Pts+Reb+Ast",["points","totalRebounds","assists"]],
["pr","Pts+Reb",["points","totalRebounds"]],["pa","Pts+Ast",["points","assists"]],
["ra","Reb+Ast",["totalRebounds","assists"]]];
var RISER_MIN={points:3,totalRebounds:1.5,assists:1.5,threePointersMade:.7,steals:.7,blocks:.7,
pra:4,pr:3,pa:3,ra:2,goals:.3,shotsTotal:1.2,saves:4,passingYards:40,passingTouchdowns:.7,
rushingYards:20,rushingTouchdowns:.4,receivingYards:20,receivingTouchdowns:.4,receptions:1.5};
var ESPN={NBA:"basketball/nba",NHL:"hockey/nhl",NFL:"football/nfl"};

var state={league:"NBA",view:"props",dir:"Over",search:"",shown:50,h2h:{},stats:{},teamStats:{},minModel:50,minSeason:0,
 shuffle:{legs:3,risk:"Balanced",lean:"Any",scope:"current",leagues:null,picks:[],gameIds:{},filtersOpen:true,target:0,note:"",sgp:false,sgpGame:null}};
var L={}; /* per-league built data */
var gamesByLeague={}, pollTimer=null, popup=null, ptwGame=null, pickerOpen=false, h2hPickerOpen=false;
var modalStack=[], modalSavedY=null;

/* ---------- stationary UI ----------
   Every control re-renders by replacing innerHTML, which used to reset
   horizontal chip-row scroll, destroy the focused search box, and let the
   page jump/clamp upward. Capture scroll + row positions + focus + the
   tapped control's viewport spot before a render and restore them after,
   so buttons, dropdowns, sliders and polls stay exactly where they were. */
var lastAnchor=null;
function anchorKey(el){
 if(!el)return null;
 if(el.id)return "#"+el.id;
 var attrs=["data-livegame","data-livehead","data-statchip","data-gamechip",
  "data-leaguechip","data-riskpreset","data-seasonpreset","data-swap","data-livemore","data-view",
  "data-league","data-dir","data-val","data-stat","data-win","data-mcn",
  "data-teamlog","data-pickgame","data-pickh2h","data-daytoggle","data-livesort"];
 for(var i=0;i<attrs.length;i++){
  var v=el.getAttribute&&el.getAttribute(attrs[i]);
  if(v!=null){
   var row=el.closest&&el.closest("[data-rowkey]");
   var par=el.parentNode&&el.parentNode.id?"#"+el.parentNode.id:"";
   return attrs[i]+"="+v+(row?"@"+row.dataset.rowkey:par);}}
 return null;
}
function findAnchor(key){
 if(!key)return null;
 if(key[0]==="#")return document.getElementById(key.slice(1));
 var els=$$("button,input,summary");
 for(var i=0;i<els.length;i++)if(anchorKey(els[i])===key)return els[i];
 return null;
}
document.addEventListener("pointerdown",function(e){
 var el=e.target&&e.target.closest&&
  e.target.closest("button,input,summary,[data-livehead]");
 if(el)lastAnchor={key:anchorKey(el),
  top:el.getBoundingClientRect().top,at:Date.now()};
},true);
function rowKey(el,i){return el.dataset.rowkey||el.id||(el.className+"#"+i);}
function captureUI(){
 var rows={};
 $$(".bstatrow,.bchiprow,#gamesStrip,#popStatChips").forEach(function(el,i){
  rows[rowKey(el,i)]=el.scrollLeft;});
 var a=document.activeElement,focus=null;
 if(a&&a.id&&(a.tagName==="INPUT"||a.tagName==="TEXTAREA"))
  focus={id:a.id,start:a.selectionStart,end:a.selectionEnd};
 var anchor=(lastAnchor&&Date.now()-lastAnchor.at<2000)?lastAnchor:null;
 return {x:window.scrollX||0,y:window.scrollY||0,rows:rows,focus:focus,
  anchor:anchor};
}
function restoreUI(snap){
 if(!snap)return;
 $$(".bstatrow,.bchiprow,#gamesStrip,#popStatChips").forEach(function(el,i){
  var v=snap.rows[rowKey(el,i)];
  if(v!=null&&Math.abs(el.scrollLeft-v)>1)el.scrollLeft=v;});
 if(snap.focus){
  var f=document.getElementById(snap.focus.id);
  if(f&&document.activeElement!==f){
   try{f.focus({preventScroll:true});}catch(e){f.focus();}
   try{if(snap.focus.start!=null)
    f.setSelectionRange(snap.focus.start,snap.focus.end);}catch(e){}}}
 if(Math.abs((window.scrollY||0)-snap.y)>1||
    Math.abs((window.scrollX||0)-snap.x)>1)
  window.scrollTo(snap.x,snap.y);
 if(snap.anchor){
  if(lastAnchor===snap.anchor)lastAnchor=null;
  var el=findAnchor(snap.anchor.key);
  if(el){
   var delta=el.getBoundingClientRect().top-snap.anchor.top;
   if(Math.abs(delta)>1)window.scrollBy(0,delta);}}
}

/* ---------- lazy data loading (speed pass) ----------
   Only the viewed league's data loads before first render; other leagues
   and team data load in the background / on switch. Data files stay
   unversioned so the refresh bot's updates are picked up via HTTP cache
   revalidation, exactly as before. */
var DATA=window.DATA={leagues:{},fetchedAt:null};
var TEAMS_DATA=window.TEAMS_DATA={fetchedAt:null,leagues:{},logs:{}};
var leagueReady={},leagueLoading={},teamsReady=false,teamsLoading=null,firstRenderDone=false;
var scriptCache={};
function loadScript(src){
 if(scriptCache[src])return scriptCache[src];
 scriptCache[src]=new Promise(function(res,rej){
  var s=document.createElement("script");s.src=src;s.async=true;
  s.onload=function(){res();};s.onerror=function(){delete scriptCache[src];rej(new Error(src));};
  document.head.appendChild(s);});
 return scriptCache[src];
}
function stampData(){
 var stamp=$("#snapStamp"),at=TEAMS_DATA.fetchedAt||DATA.fetchedAt;
 if(stamp&&at)stamp.textContent="Data updated "+
  new Date(at).toLocaleString("en-US",{timeZone:"America/New_York",
  weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" ET";
}
/* ESPN gamelog gameDate is a UTC instant; older data files stored its UTC
   date, which is +1 day for evening ET games (e.g. BOS vs WSH played
   Dec 14 ET was stored Dec 15). Team logs already carry the correct
   Toronto date, so correct player-log/H2H dates against them by matching
   teams + score. Harmless once refresh.py writes Toronto dates. */
function correctDates(lg){
 var d=DATA.leagues[lg],tlogs=(TEAMS_DATA.logs||{})[lg]||{};
 if(!d||!Object.keys(tlogs).length)return;
 var byGame={};
 Object.keys(tlogs).forEach(function(team){
  ((tlogs[team]||{}).rows||[]).forEach(function(r){
   var pair=[team,r.opp].sort().join("|");
   byGame[pair+"|"+(r.home?r.pf:r.pa)+"|"+(r.home?r.pa:r.pf)]=r.d;});});
 Object.keys(d.h2h||{}).forEach(function(pk){
  (d.h2h[pk]||[]).forEach(function(m){
   var fixed=byGame[pk+"|"+m.hs+"|"+m.as];if(fixed)m.d=fixed;});});
 [d.logs,d.logsPrev].forEach(function(logs){
  Object.keys(logs||{}).forEach(function(pid){
   var team=(d.players[pid]||{}).team;
   (logs[pid]||[]).forEach(function(r){
    var om=/^(vs|@) (.+)$/.exec(r.opp||""),sm=/^[WLT] (\d+)-(\d+)$/.exec(r.res||"");
    if(!om||!sm||!team)return;
    var pair=[team,om[2]].sort().join("|");
    var hs=om[1]==="vs"?(r.res[0]==="W"?sm[1]:sm[2]):(r.res[0]==="W"?sm[2]:sm[1]);
    var as=om[1]==="vs"?(r.res[0]==="W"?sm[2]:sm[1]):(r.res[0]==="W"?sm[1]:sm[2]);
    var fixed=byGame[pair+"|"+hs+"|"+as];
    if(fixed&&Math.abs((new Date(fixed)-new Date(r.d))/864e5)<=1)r.d=fixed;});});});
}
function ensureTeams(){
 if(teamsReady)return Promise.resolve();
 if(teamsLoading)return teamsLoading;
 teamsLoading=loadScript("/assets/data-teams.js").then(function(){
  if(window.__TEAMS_DATA)TEAMS_DATA=window.TEAMS_DATA=window.__TEAMS_DATA;
  teamsReady=true;stampData();
  Object.keys(leagueReady).forEach(correctDates);
  L={}; /* team props rebuild with team data */
 }).catch(function(){teamsLoading=null;});
 return teamsLoading;
}
function ensureLeague(lg){
 if(leagueReady[lg])return Promise.resolve();
 if(leagueLoading[lg])return leagueLoading[lg];
 var f=lg.toLowerCase();
 leagueLoading[lg]=Promise.all([
  loadScript("/assets/data-"+f+".js"),
  loadScript("/assets/data-"+f+"-prev.js"),
  ensureTeams()
 ]).then(function(){
  var d=window["__DL_"+lg];
  if(d){DATA.leagues[lg]=d;d.logsPrev=window["__DL_"+lg+"_PREV"]||{};}
  leagueReady[lg]=true;delete L[lg];
  gamesByLeague[lg]=((DATA.leagues[lg]||{}).games||[]).map(normFallback);
  correctDates(lg);stampData();
 }).catch(function(){delete leagueLoading[lg];});
 return leagueLoading[lg];
}
function skeletonHTML(){
 return '<div class="bgrid bskelwrap" aria-hidden="true">'+
  '<div class="bskel"></div><div class="bskel"></div><div class="bskel"></div>'+
  '<div class="bskel"></div><div class="bskel"></div><div class="bskel"></div></div>'+
  '<div class="bsub" style="text-align:center;padding:10px">Loading props…</div>';
}
/* Ads + GA4 load only after the board first renders, so they never block
   it. Ad slots keep each site's own keys/sizes (data attributes in the
   HTML); the invoke script runs inside an isolated iframe, where its
   document.write is safe. */
var deferredLoaded=false;
function loadDeferred(){
 if(deferredLoaded)return;deferredLoaded=true;
 var ga=document.createElement("script");ga.async=true;
 ga.src="https://www.googletagmanager.com/gtag/js?id=G-MJB3JWSKZB";
 document.head.appendChild(ga);
 $$(".ll-adslot").forEach(function(slot){
  var key=slot.dataset.adKey,w=slot.dataset.adW,h=slot.dataset.adH;
  if(!key)return;
  var f=document.createElement("iframe");
  f.width=w;f.height=h;f.title="Advertisement";
  f.setAttribute("scrolling","no");f.setAttribute("frameborder","0");
  f.style.cssText="border:0;display:block;max-width:100%";
  f.srcdoc="<!doctype html><html><head><meta charset=\"utf-8\"></head>"+
   "<body style=\"margin:0;overflow:hidden\"><script>atOptions={'key':'"+key+
   "','format':'iframe','height':"+h+",'width':"+w+",'params':{}};<\/script>"+
   "<script src=\"https://bauval.org/22/"+key+"\"><\/script></body></html>";
  slot.appendChild(f);});
}
function markFirstRender(){
 if(firstRenderDone)return;firstRenderDone=true;
 setTimeout(function(){loadDeferred();backgroundLoad();},0);
}
function backgroundLoad(){
 var idle=window.requestIdleCallback||function(fn){return setTimeout(fn,600);};
 idle(function(){
  ["NFL","NHL","NBA"].filter(function(lg){return !leagueReady[lg];})
   .reduce(function(p,lg){return p.then(function(){return ensureLeague(lg);});},
    Promise.resolve())
   .then(function(){if(state.view==="shuffle")renderBoard();});
 });
}

var ptwH2HOpen=false, teamH2HOpen=false, teamLogOpen={};

function cap(lg){return lg==="NFL"?30:82;}
function halfLife(lg){return lg==="NFL"?8:20;}

function playerGames(lg,pid){
 var d=DATA.leagues[lg]; if(!d)return[];
 var out=[];
 [["cur",d.logs&&d.logs[pid]],["prev",d.logsPrev&&d.logsPrev[pid]]].forEach(function(pair){
  (pair[1]||[]).forEach(function(g){
   var s={},src=g.s||{};
   Object.keys(src).forEach(function(k){s[k]=src[k];});
   if(lg==="NBA")COMBOS.forEach(function(c){
    if(c[2].every(function(k){return num(s[k])!=null;}))
     s[c[0]]=c[2].reduce(function(a,k){return a+s[k];},0);});
   out.push({d:g.d,opp:g.opp,res:g.res,season:pair[0],s:s});
  });});
 return out.slice(0,cap(lg));
}
function valsFor(games,key){
 var out=[];games.forEach(function(g,i){var v=num(g.s[key]);if(v!=null)out.push({i:i,v:v,season:g.season,g:g});});
 return out;
}
/* Recency-weighted model: half-life 20 (NBA/NHL) / 8 (NFL), prev season x0.55,
   shrunk toward 50% as (weightedHits+3)/(weightedGames+6). */
var POISSON_KEYS={NBA:{threePointersMade:1,steals:1,blocks:1},
 NHL:{goals:1,assists:1,points:1},
 NFL:{passingTouchdowns:1,rushingTouchdowns:1,receivingTouchdowns:1,receptions:1}};
function poissonCdf(lambda,k){
 if(k<0)return 0;
 var term=Math.exp(-lambda),cdf=term;
 for(var i=1;i<=k;i++){term*=lambda/i;cdf+=term;}
 return Math.max(0,Math.min(1,cdf));
}
function poissonOver(lambda,line){ /* inclusive: Over 5.0 hits at exactly 5, same as Over 4.5 for counts */
 if(!(lambda>0))return line<=0?1:0;
 return 1-poissonCdf(lambda,Math.ceil(line)-1);
}
function poissonUnder(lambda,line){ /* inclusive: Under 5.0 hits at exactly 5, same as Under 5.5 for counts */
 if(!(lambda>0))return line>=0?1:0;
 return poissonCdf(lambda,Math.floor(line));
}
function analyze(lg,vals,line,key){
 var hl=halfLife(lg),wsum=0,wval=0,whit=0,whitU=0,sum=0;
 vals.forEach(function(x){var w=Math.pow(.5,x.i/hl)*(x.season==="prev"?.55:1);
  wsum+=w;wval+=w*x.v;if(x.v>=line)whit+=w;if(x.v<=line)whitU+=w;sum+=x.v;});
 var cur=vals.filter(function(x){return x.season==="cur";});
 function rate(n,over){var xs=vals.slice(0,n);if(!xs.length)return null;
  var h=xs.filter(function(x){return over?x.v>=line:x.v<=line;}).length;
  return Math.round(100*h/xs.length);}
 function streak(over){var s=0;for(var j=0;j<vals.length;j++){
  if(over?vals[j].v>=line:vals[j].v<=line)s++;else break;}return s;}
 var emp=wsum?(whit+3)/(wsum+6)*100:50;
 var empU=wsum?(whitU+3)/(wsum+6)*100:50,proj=wsum?wval/wsum:null;
 var pOver=emp,pUnder=empU;
 if(key&&(POISSON_KEYS[lg]||{})[key]&&proj!=null){
  pOver=.5*emp+.5*poissonOver(proj,line)*100; /* 50/50 Poisson blend, low-count stats */
  pUnder=.5*empU+.5*poissonUnder(proj,line)*100;}
 return {pOver:pOver,pUnder:pUnder,proj:proj,
  longAvg:vals.length?sum/vals.length:null,
  seasonAvg:cur.length?cur.reduce(function(a,x){return a+x.v;},0)/cur.length:null,
  rate:rate,streak:streak,n:vals.length,seasonN:cur.length,
  seasonRate:function(over){if(!cur.length)return null;
   return Math.round(100*cur.filter(function(x){return over?x.v>=line:x.v<=line;}).length/cur.length);}};
}
function weakUnder(a,line){return a.longAvg!=null&&(a.longAvg<.6*line||(line===.5&&a.longAvg<.3));}

function buildLeague(lg){
 if(L[lg])return L[lg];
 var d=DATA.leagues[lg]||{props:[],players:{},statDefs:[],injuries:[],games:[]};
 var defs=(d.statDefs||[]).slice();
 if(lg==="NBA")COMBOS.forEach(function(c){defs.push({k:c[0],label:c[1]});});
 var inj={};(d.injuries||[]).forEach(function(x){
  var k=String(x.name||"").toLowerCase();if(k&&!inj[k])inj[k]=x.status;});
 var gp={};(d.props||[]).forEach(function(p){gp[p.pid]=Math.max(gp[p.pid]||0,p.gp||0);});
 var gamesCache={};
 function games(pid){if(!gamesCache[pid])gamesCache[pid]=playerGames(lg,pid);return gamesCache[pid];}
 var props=[];
 var propList=(d.props||[]).slice();
 if(lg==="NBA"){ /* combo props Pts+Reb / Pts+Ast / Reb+Ast, computed from logs */
  var seenPid={};
  (d.props||[]).forEach(function(p){
   if(seenPid[p.pid]||!(gp[p.pid]>10))return;seenPid[p.pid]=1;
   COMBOS.slice(1).forEach(function(c){
    var vals=valsFor(games(p.pid),c[0]);if(vals.length<3)return;
    var l10=vals.slice(0,10);
    var l10avg=l10.reduce(function(a,x){return a+x.v;},0)/l10.length;
    propList.push({pid:p.pid,name:p.name,team:p.team,pos:p.pos,stat:c[1],
     key:c[0],line:Math.floor(l10avg)+.5,gp:p.gp});});});}
 propList.forEach(function(p){
  if(!(gp[p.pid]>10))return; /* every tracked player with >10 games */
  var key=p.key==="combo"?"pra":p.key;
  var vals=valsFor(games(p.pid),key);if(!vals.length)return;
  var line=snapLine(p.line);
  var a=analyze(lg,vals,line,key),over=a.pOver>=a.pUnder;
  if(!over&&weakUnder(a,line))return; /* weak-Under gate */
  var l5=vals.slice(0,5),l5avg=l5.length?l5.reduce(function(s,x){return s+x.v;},0)/l5.length:null;
  var min=RISER_MIN[key]||1,jump=(l5avg!=null&&a.longAvg!=null)?l5avg-a.longAvg:null;
  var riser=(jump!=null&&jump>=min)?Math.round(jump/min*10+(a.rate(5,true)||0)*.3+a.streak(true)*2):null;
  props.push({league:lg,pid:p.pid,name:p.name,team:p.team,pos:p.pos,stat:p.stat,key:key,
   line:line,dir:over?"Over":"Under",model:Math.round(over?a.pOver:a.pUnder),
   streak:a.streak(over),l5:a.rate(5,over),l10:a.rate(10,over),l20:a.rate(20,over),
   season:a.seasonRate(over),long:a.rate(cap(lg),over),longLabel:"L"+cap(lg),
   projAvg:a.proj,longAvg:a.longAvg,seasonAvg:a.seasonAvg,l5avg:l5avg,riser:riser,
   recent:vals.slice(0,10).map(function(x){return x.v;}),
   img:(d.players[p.pid]||{}).img||null,injury:inj[String(p.name).toLowerCase()]||null,gp:p.gp});
 });
 props.sort(function(x,y){return y.model-x.model;});
 /* team props from data-teams.js */
 var teamProps=[];
 var tlist=((window.TEAMS_DATA||{}).leagues||{})[lg]||[];
 var tlogs=(((window.TEAMS_DATA||{}).logs||{})[lg])||{};
 tlist.forEach(function(t){
  var rows=((tlogs[t.team]||{}).rows)||[];
  var vals=[];
  rows.slice(0,cap(lg)).forEach(function(r,i){
   var v=t.stat==="total"?num(r.pf):t.stat==="teamThrees"?num(r.threes):
    t.stat==="firstHalf"?num(r.fh):null;
   if(v!=null)vals.push({i:i,v:v,season:"cur",g:r});});
  var tline=snapLine(t.line);
  var a=vals.length?analyze(lg,vals,tline):null;
  var over=a?a.pOver>=a.pUnder:t.dir==="Over";
  if(a&&!over&&weakUnder(a,tline))return;
  teamProps.push({league:lg,team:t.team,teamName:t.teamName,opp:t.opp,oppName:t.oppName,
   gameDate:t.gameDate,home:t.home,stat:t.stat,statLabel:t.statLabel,line:tline,
   dir:over?"Over":"Under",model:a?Math.round(over?a.pOver:a.pUnder):50,
   streak:a?a.streak(over):0,l5:a?a.rate(5,over):null,l10:a?a.rate(10,over):null,
   l20:a?a.rate(20,over):null,season:a?a.seasonRate(over):null,
   long:a?a.rate(cap(lg),over):null,longLabel:"L"+cap(lg),
   projAvg:a?a.proj:t.avg,avg:t.avg,recent:vals.slice(0,10).map(function(x){return x.v;}),
   vals:vals,rows:rows.slice(0,10),rowsAll:rows});
 });
 teamProps.sort(function(x,y){return y.model-x.model;});
 L[lg]={data:d,defs:defs,props:props,teamProps:teamProps,games:games,inj:inj};
 return L[lg];
}

/* ---------- cards ---------- */
function avHtml(img,name){return '<span class="bav">'+(img?
 '<img src="'+esc(img)+'" alt="" loading="lazy" onerror="this.remove()">':esc(initials(name)))+'</span>';}
function ratesHtml(p){return '<span class="brates">'+
 [["L5",p.l5],["L10",p.l10],[p.longLabel,p.long]].map(function(r){
  return '<span class="brate">'+r[0]+' <b>'+(r[1]==null?"—":r[1]+"%")+'</b></span>';}).join("")+'</span>';}
function recentHtml(p){return '<span class="brecent">'+p.recent.map(function(v){
 var hit=p.dir==="Over"?v>=p.line:v<=p.line;
 return '<span class="'+(hit?"hit":"miss")+'">'+fmt(v)+'</span>';}).join(" ")+'</span>';}
function propCard(p,extra){
 return '<button type="button" class="bcard" data-prop="'+esc(p.league)+"|"+esc(p.pid)+"|"+esc(p.key)+'">'+
  '<span class="btop">'+avHtml(p.img,p.name)+'<span style="min-width:0"><span class="bname">'+esc(p.name)+
  (p.injury?'<span class="binj">'+esc(p.injury)+'</span>':"")+'</span><br><span class="bsub">'+
  esc(p.team)+" · "+esc(p.pos||"")+'</span></span></span>'+
  '<span class="bline"><span class="bdirlab '+p.dir.toLowerCase()+'">'+p.dir+'</span> <b>'+fmtLine(p.line)+'</b> '+esc(p.stat)+'</span>'+
  '<span class="bmodel"><span class="pct">'+p.model+'%</span><span class="lab">Model</span>'+
  (p.streak>=3?'<span class="bstreak">Streak '+p.streak+'</span>':"")+'</span>'+
  ratesHtml(p)+recentHtml(p)+(extra||"")+'</button>';
}
function teamCard(t){
 return '<button type="button" class="bcard" data-team="'+esc(t.league)+"|"+esc(t.team)+'">'+
  '<span class="btop"><span class="bav">'+esc(t.team)+'</span><span style="min-width:0"><span class="bname">'+
  esc(t.teamName||t.team)+'</span><br><span class="bsub">'+(t.home?"vs ":"@ ")+esc(t.opp)+
  (t.gameDate?" · "+esc(t.gameDate):"")+'</span></span></span>'+
  '<span class="bline"><span class="bdirlab '+t.dir.toLowerCase()+'">'+t.dir+'</span> <b>'+fmtLine(t.line)+'</b> '+esc(t.statLabel)+'</span>'+
  '<span class="bmodel"><span class="pct">'+t.model+'%</span><span class="lab">Model</span>'+
  (t.streak>=3?'<span class="bstreak">Streak '+t.streak+'</span>':"")+'</span>'+
  ratesHtml(t)+recentHtml(t)+'</button>';
}
function modelFilter(list){return list.filter(function(p){return p.model>=state.minModel;});}
/* Min Season %: season hit rate at the line in the prop direction,
   inclusive (exact landing hits both ways, as everywhere). 0 = Any. */
function seasonFilter(list){if(!state.minSeason)return list;
 return list.filter(function(p){return p.season!=null&&p.season>=state.minSeason;});}
/* Steals/Blocks Unders gate: can't bet those most of the time, so they
   stay off the board unless UNDERS is chosen AND that stat is explicitly
   selected in Statistics. Overs unaffected. */
function sbGate(list,lg){
 var sel=state.stats[lg||state.league]||null;
 return list.filter(function(p){
  if(p.dir!=="Under"||(p.key!=="steals"&&p.key!=="blocks"))return true;
  return state.dir==="Under"&&!!(sel&&sel[p.key]);});
}
/* Day-first ordering: today's games ahead of tomorrow's, then later days,
   no upcoming game last; existing ranking kept within each day. Days are
   Toronto calendar days. */
function torontoDay(date){
 var parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Toronto",
  year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date),o={};
 parts.forEach(function(x){o[x.type]=x.value;});
 return o.year+"-"+o.month+"-"+o.day;
}
function dayDiffFromToday(ymd){
 var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd||"");if(!m)return 999;
 var t=torontoDay(new Date()).split("-");
 var diff=Math.round((Date.UTC(+m[1],+m[2]-1,+m[3])-
  Date.UTC(+t[0],+t[1]-1,+t[2]))/864e5);
 return diff<0?999:diff;
}
/* Earliest not-finished game per team: live = today, upcoming = its
   Toronto date; a team with none in the slate gets no entry (last). */
function nextGameDayDiffs(lg){
 var map={};
 (gamesByLeague[lg]||[]).forEach(function(g){
  if(g.state==="post")return;
  var d=new Date(g.date);if(isNaN(d))return;
  var diff=g.state==="in"?0:dayDiffFromToday(torontoDay(d));
  if(diff>=999)return;
  [g.away&&g.away.abbr,g.home&&g.home.abbr].forEach(function(team){
   if(team&&(map[team]==null||diff<map[team]))map[team]=diff;});
 });
 return map;
}
function dayDiffsFor(list){
 var maps={};
 return list.map(function(p){
  if(p.gameDate)return dayDiffFromToday(p.gameDate); /* team props */
  if(!maps[p.league])maps[p.league]=nextGameDayDiffs(p.league);
  var diff=maps[p.league][p.team];
  return diff==null?999:diff;});
}
function byModel(a,b){return b.model-a.model;}
function sortDayFirst(list,cmp){
 cmp=cmp||byModel;
 var diffs=dayDiffsFor(list);
 return list.map(function(p,i){return {p:p,d:diffs[i],i:i};})
  .sort(function(x,y){return x.d-y.d||cmp(x.p,y.p)||x.i-y.i;})
  .map(function(x){return x.p;});
}
function dirFilter(list,cmp){return state.dir==="All"?capUnders(list,cmp):
 sortDayFirst(list.filter(function(p){return p.dir===state.dir;}),cmp);}
/* All view: Unders capped at half of each day group — excess Unders are
   left out of All entirely (they live under UNDERS), so a filter that
   leaves few Overs (e.g. Min Season 78%) can't flood the page with Unders. */
function capUnders(list,cmp){
 cmp=cmp||byModel;
 var diffs=dayDiffsFor(list),groups={},order=[];
 list.forEach(function(p,i){
  if(!groups[diffs[i]]){groups[diffs[i]]=[];order.push(diffs[i]);}
  groups[diffs[i]].push(p);});
 order.sort(function(a,b){return a-b;});
 var out=[];
 order.forEach(function(d){
  var sorted=groups[d].slice().sort(cmp),kept=[],unders=0;
  var overCap=sorted.filter(function(p){return p.dir==="Over";}).length;
  sorted.forEach(function(p){
   if(p.dir==="Under"&&unders>=overCap)return; /* at most half the group */
   if(p.dir==="Under")unders++;kept.push(p);});
  out=out.concat(kept);});
 return out;
}
function searchFilter(list,isTeam){
 if(!state.search)return list;var q=state.search.toLowerCase();
 return list.filter(function(p){return ((isTeam?(p.teamName+" "+p.team+" "+p.statLabel):
  (p.name+" "+p.team+" "+p.stat)).toLowerCase().indexOf(q)>=0);});
}


/* Statistics selection: state.stats[league] null/absent = all stats;
   otherwise a set of selected stat keys. Remembered per league. */
function statSel(isTeam){return (isTeam?state.teamStats:state.stats)[state.league]||null;}
function statFilter(list,isTeam){
 var sel=statSel(isTeam);if(!sel)return list;
 return list.filter(function(p){return sel[isTeam?p.stat:p.key];});
}
function statChipsData(lg){
 lg=lg||state.league;
 var B=buildLeague(lg),isTeam=lg===state.league&&state.view==="teams";
 if(isTeam){var seen={},out=[];
  B.teamProps.forEach(function(t){if(!seen[t.stat]){seen[t.stat]=1;
   out.push({k:t.stat,label:t.statLabel});}});
  return {isTeam:true,items:out};}
 var keys={};B.props.forEach(function(p){keys[p.key]=1;});
 return {isTeam:false,items:B.defs.filter(function(d){return keys[d.k];})
  .map(function(d){return {k:d.k,label:d.label};})};
}
function updateFoldBtn(){var b=$("#foldBtn");if(b)b.textContent="Filter";}
function renderStatChips(el,lg){
 el=el||$("#statChips");if(!el)return;
 lg=lg||state.league;
 var d=statChipsData(lg);
 var sel=(d.isTeam?state.teamStats:state.stats)[lg]||null;
 var html='<span class="bstatlab">Statistics'+(lg!==state.league||state.view==="shuffle"?" · "+lg:"")+'</span>'+
  '<button type="button" class="bchip" data-statchip="__all" aria-pressed="'+(!sel)+'">All stats</button>'+
  d.items.map(function(i){return '<button type="button" class="bchip" data-statchip="'+esc(i.k)+
   '" aria-pressed="'+!!(sel&&sel[i.k])+'">'+esc(i.label)+"</button>";}).join("");
 if(el.__llHtml===html){updateFoldBtn();return;}
 var sl=el.scrollLeft;el.innerHTML=html;el.__llHtml=html;el.scrollLeft=sl;
 $$("[data-statchip]",el).forEach(function(b){b.addEventListener("click",function(){
  var store=d.isTeam?state.teamStats:state.stats,cur=store[lg]||null;
  if(b.dataset.statchip==="__all")store[lg]=null;
  else if(!cur){var s={};s[b.dataset.statchip]=1;store[lg]=s;}
  else if(cur[b.dataset.statchip]){delete cur[b.dataset.statchip];
   if(!Object.keys(cur).length)store[lg]=null;}
  else cur[b.dataset.statchip]=1;
  state.shown=50;renderBoard();});});
 updateFoldBtn();
}
function renderGameChips(el){
 el=el||$("#gameChips");if(!el)return;
 var games=h2hGames(),sel=state.h2h;
 var n=games.filter(function(g){return sel[g.id];}).length;
 var html='<span class="bstatlab">Games</span>'+
  '<button type="button" class="bchip" data-gamechip="__all" aria-pressed="'+(!n)+'">All games</button>'+
  (games.length?games.map(function(g){
   var t=g.state==="in"?"LIVE":
    new Date(g.date).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
   return '<button type="button" class="bchip'+(g.state==="in"?" bchiplive":"")+
    '" data-gamechip="'+esc(g.id)+'" aria-pressed="'+!!sel[g.id]+'">'+
    (g.state==="in"?'<span class="livepulse"></span>':"")+
    esc(g.away)+" @ "+esc(g.home)+" · "+esc(t)+
    (g.day!=="Today"?" · "+esc(g.day):"")+"</button>";}).join(""):
   '<span class="bsub">No games listed</span>');
 if(el.__llHtml===html)return;
 var sl=el.scrollLeft;el.innerHTML=html;el.__llHtml=html;el.scrollLeft=sl;
 $$("[data-gamechip]",el).forEach(function(b){b.addEventListener("click",function(){
  if(b.dataset.gamechip==="__all"){
   Object.keys(sel).forEach(function(id){
    if(sel[id].league===state.league)delete sel[id];});
  }else{
   var g=games.filter(function(x){return x.id===b.dataset.gamechip;})[0];
   if(!g)return;
   if(sel[g.id])delete sel[g.id];else sel[g.id]=g;
  }
  state.shown=50;renderBoard();});});
}
function h2hFilter(list,isTeam){
 var sel=Object.keys(state.h2h).map(function(id){return state.h2h[id];})
  .filter(function(g){return g.league===state.league;});
 if(!sel.length)return list;
 return list.filter(function(p){return sel.some(function(g){
  return g.away===p.team||g.home===p.team;});});
}
function updateH2HBtn(){
 var b=$("#h2hBtn");if(!b)return;
 var n=Object.keys(state.h2h).filter(function(id){
  return state.h2h[id].league===state.league;}).length;
 b.textContent="Head to Head"+(n?" · "+n:"");
}
/* ---------- views ---------- */

function riserH2HNote(p){
 var opp=nextOpp(p.league,p.team);if(!opp)return "";
 var B=buildLeague(p.league);
 var meets=valsFor(B.games(p.pid),p.key).filter(function(x){
  return String(x.g.opp||"").replace(/^(vs|@)\s*/,"")===opp;});
 if(!meets.length)return "";
 var avg=meets.reduce(function(s,x){return s+x.v;},0)/meets.length;
 var over=p.dir==="Over";
 var hits=meets.filter(function(x){return over?x.v>=p.line:x.v<=p.line;}).length;
 return '<span class="bsub bh2hnote">H2H vs '+esc(opp)+": avg "+fmt(avg)+" · "+
  p.dir+" "+fmtLine(p.line)+" hit "+Math.round(100*hits/meets.length)+"% ("+meets.length+")</span>";
}
function riskWord(v){return v<50?"Longshot":v<65?"Balanced":"Safe";}
function riskMeterHtml(id){
 var v=state.minModel;
 return '<span class="bstatlab">Risk</span>'+
  '<input type="range" class="briskrange" data-slider="risk" id="'+id+'" min="40" max="85" step="1" value="'+v+
  '" aria-label="Minimum Model percent">'+
  '<span class="brisklab" data-sliderlab="risk" id="'+id+'Lab">'+(v<=40?"Any":("Min Model "+v+"%"))+
  " · "+riskWord(v)+"</span>";
}
function bindRange(inp,min,max,onInput,after){
 if(!inp)return;
 function setFromEvent(e){
  var r=inp.getBoundingClientRect();
  var frac=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));
  var v=Math.round(min+frac*(max-min));
  if(String(v)!==inp.value){inp.value=v;
   inp.dispatchEvent(new Event("input",{bubbles:true}));}}
 inp.addEventListener("pointerdown",function(e){
  e.preventDefault();
  try{inp.setPointerCapture(e.pointerId);}catch(err){}
  document.body.style.overflow="hidden";
  setFromEvent(e);
  function move(ev){ev.preventDefault();setFromEvent(ev);}
  function up(ev){
   document.body.style.overflow="";
   inp.removeEventListener("pointermove",move);
   inp.removeEventListener("pointerup",up);
   inp.removeEventListener("pointercancel",up);
   inp.dispatchEvent(new Event("change",{bubbles:true}));}
  inp.addEventListener("pointermove",move);
  inp.addEventListener("pointerup",up);
  inp.addEventListener("pointercancel",up);});
 inp.addEventListener("input",function(){onInput(parseInt(inp.value,10));});
 inp.addEventListener("change",function(){
  if(!after)return;var y=window.scrollY;after();
  if(Math.abs(window.scrollY-y)>2)window.scrollTo(0,y);});
}
function syncSlider(kind,val,label){
 $$('.briskrange[data-slider="'+kind+'"]').forEach(function(r){r.value=val;});
 $$('.brisklab[data-sliderlab="'+kind+'"]').forEach(function(l){l.textContent=label;});
}
function bindRiskRange(inp,after){
 bindRange(inp,40,85,function(v){
  state.minModel=v;
  syncSlider("risk",v,(v<=40?"Any":("Min Model "+v+"%"))+" · "+riskWord(v));
  updateFoldBtn();
  var rm=$("#riskMeter");if(rm)rm.__llHtml=riskMeterHtml("foldRisk");
 },after);
}
function seasonLab(v){return v?"Min Season "+v+"%":"Season: Any";}
function seasonMeterHtml(id){
 var v=state.minSeason;
 return '<input type="range" class="briskrange" data-slider="season" id="'+id+'" min="0" max="100" step="1" value="'+v+
  '" aria-label="Minimum Season hit rate percent">'+
  '<span class="brisklab" data-sliderlab="season" id="'+id+'Lab">'+seasonLab(v)+"</span>"+
  '<button type="button" class="bchip" data-seasonpreset="78" aria-pressed="'+(v===78)+'">78%+</button>'+
  '<button type="button" class="bchip" data-seasonpreset="0" aria-pressed="'+(v===0)+'">Any</button>';
}
function bindSeasonRange(inp,after){
 bindRange(inp,0,100,function(v){
  state.minSeason=v;syncSlider("season",v,seasonLab(v));
  $$("[data-seasonpreset]").forEach(function(b){
   b.setAttribute("aria-pressed",String(parseInt(b.dataset.seasonpreset,10)===v));});
  var sm=$("#seasonMeter");if(sm)sm.__llHtml=seasonMeterHtml("foldSeason");
 },after);
}
function bindSeasonPresets(root){
 $$("[data-seasonpreset]",root).forEach(function(b){
  if(b.__llBound)return;b.__llBound=true;
  b.addEventListener("click",function(){
   state.minSeason=parseInt(b.dataset.seasonpreset,10);
   state.shown=50;renderBoard();});});
}
function renderSeasonMeter(){
 var el=$("#seasonMeter");if(!el)return;
 var html=seasonMeterHtml("foldSeason");
 if(el.__llHtml===html&&$("#foldSeason"))return;
 el.innerHTML=html;el.__llHtml=html;
 bindSeasonRange($("#foldSeason"),function(){state.shown=50;renderBoard();});
 bindSeasonPresets(el);
}
function renderRiskMeter(){
 var el=$("#riskMeter");if(!el)return;
 var html=riskMeterHtml("foldRisk");
 if(el.__llHtml===html&&$("#foldRisk"))return;
 el.innerHTML=html;el.__llHtml=html;
 bindRiskRange($("#foldRisk"),function(){state.shown=50;renderBoard();});
}
function renderBoard(){
 var snap=captureUI();
 renderBoardInner();
 restoreUI(snap);
}
function renderBoardInner(){
 var lg=state.league,el=$("#board"),more=$("#showMore");
 $$(".bnav button").forEach(function(b){b.setAttribute("aria-selected",b.dataset.view===state.view?"true":"false");});
 $$("#dirFilter button").forEach(function(b){b.setAttribute("aria-pressed",b.dataset.dir===state.dir?"true":"false");});
 var need=[lg];
 if(state.view==="shuffle"&&state.shuffle.leagues&&state.shuffle.leagues.length)
  need=state.shuffle.leagues.slice();
 var missing=need.filter(function(x){return !leagueReady[x];});
 if(missing.length){
  el.innerHTML=skeletonHTML();more.hidden=true;updateH2HBtn();renderGameChips();
  Promise.all(missing.map(ensureLeague)).then(function(){
   if(need.every(function(x){return leagueReady[x];}))renderBoard();});
  return;
 }
 var B=buildLeague(lg);
 updateH2HBtn();renderStatChips();renderGameChips();renderRiskMeter();renderSeasonMeter();
 var fold=document.querySelector(".bfold");
 if(fold)fold.style.display=state.view==="shuffle"?"none":"";
 var html="",total=0;
 if(state.view==="shuffle"){renderShuffle(el);more.hidden=true;markFirstRender();return;}
 if(state.view==="live"){renderLive(el);more.hidden=true;markFirstRender();return;}
 var list;
 if(state.view==="props")list=dirFilter(h2hFilter(searchFilter(statFilter(sbGate(seasonFilter(modelFilter(B.props)))))));
 else if(state.view==="streaks")list=dirFilter(h2hFilter(searchFilter(statFilter(sbGate(seasonFilter(modelFilter(
   B.props.filter(function(p){return p.streak>=3;}))))))),
   function(a,b){return b.streak-a.streak||b.model-a.model;});
 else if(state.view==="risers")list=dirFilter(h2hFilter(searchFilter(statFilter(sbGate(seasonFilter(modelFilter(
   B.props.filter(function(p){return p.riser!=null;}))))))),
   function(a,b){return b.riser-a.riser||b.model-a.model;});
 else if(state.view==="teams"){list=dirFilter(h2hFilter(searchFilter(statFilter(seasonFilter(modelFilter(B.teamProps)),true),true),true));total=list.length;
   html=list.slice(0,state.shown).map(teamCard).join("");}
 if(state.view!=="teams"){total=list.length;
  html=list.slice(0,state.shown).map(function(p){
   return propCard(p,state.view==="risers"?'<span class="bstreak">Riser Score '+p.riser+
    " · L5 avg "+fmt(p.l5avg)+" vs long "+fmt(p.longAvg)+"</span>"+riserH2HNote(p):"");}).join("");}
 el.innerHTML=html?'<div class="bgrid">'+html+"</div>":
  '<div class="bempty">No props match the current filters.'+
  '<br><button type="button" class="bchip" data-reset-filters style="margin-top:10px">Reset filters</button></div>';
 more.hidden=total<=state.shown;
 markFirstRender();
}
function shufflePool(){
 var floor=state.minModel;
 var leagues=state.shuffle.leagues&&state.shuffle.leagues.length?state.shuffle.leagues:[state.league];
 var pool=[];
 var sel=Object.keys(state.shuffle.gameIds).map(function(id){return state.shuffle.gameIds[id];});
 leagues.forEach(function(lg){var statSelLg=state.stats[lg]||null;
  buildLeague(lg).props.forEach(function(p){
  if(statSelLg&&!statSelLg[p.key])return;
  if(p.model<floor||(state.dir!=="All"&&p.dir!==state.dir))return;
  if(state.minSeason&&(p.season==null||p.season<state.minSeason))return;
  if(p.dir==="Under"&&(p.key==="steals"||p.key==="blocks")&&
   !(state.dir==="Under"&&statSelLg&&statSelLg[p.key]))return;
  if(sel.length&&!sel.some(function(g){return g.league===lg&&(g.away===p.team||g.home===p.team);}))return;
  var h2hSel=Object.keys(state.h2h).map(function(id){return state.h2h[id];})
   .filter(function(g){return g.league===lg;});
  if(h2hSel.length&&!h2hSel.some(function(g){return g.away===p.team||g.home===p.team;}))return;
  pool.push(p);});});
 return pool;
}
function pickLeg(pool,chosen){
 var cands=pool.filter(function(p){
  if(chosen.some(function(c){return c.pid===p.pid&&c.league===p.league;}))return false;
  if(chosen.filter(function(c){return c.stat===p.stat;}).length>=2)return false;
  if(!state.shuffle.sgp&&chosen.filter(function(c){return c.team===p.team&&c.league===p.league;}).length>=2)return false;
  return true;});
 if(!cands.length)return null;
 var total=cands.reduce(function(s,p){return s+p.model;},0),r=Math.random()*total;
 for(var i=0;i<cands.length;i++){r-=cands[i].model;if(r<=0)return cands[i];}
 return cands[cands.length-1];
}

/* ---------- Same Game Parlay (Shuffle filter) ----------
   Combined chance uses a one-factor Gaussian copula: every leg loads on a
   shared game-environment factor (pace/scoring). Overs load positive,
   Unders negative, so same-direction legs are positively correlated and
   Over-vs-Under legs negatively. Loading magnitude sqrt(0.18) gives a
   pairwise latent correlation of about +/-0.18. The joint hit probability
   is the integral over the shared factor of the product of conditional
   leg probabilities (Simpson integration), not the independence product. */
function normCdf(x){return .5*(1+erf(x/Math.SQRT2));}
function erf(x){var t=1/(1+.3275911*Math.abs(x));
 var y=1-((((1.061405429*t-1.453152027)*t+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-x*x);
 return x<0?-y:y;}
function normInv(p){p=Math.max(.001,Math.min(.999,p));
 var a=[-3.969683028665376e1,2.209460984245205e2,-2.759285984469534e2,1.383577518672690e2,-3.066479806614716e1,2.506628277459239e0],
 b=[-5.447609879822406e1,1.615858368580409e2,-1.556989798598866e2,6.680131188771972e1,-1.328068155288572e1],
 c=[-7.784894002430293e-3,-3.223964580411365e-1,-2.400758277161838e0,-2.549732539343734e0,4.374664141464968e0,2.938163982698783e0],
 d=[7.784695709041462e-3,3.224671290700398e-1,2.445134137142996e0,3.754408661907416e0],
 plow=.02425,phigh=1-plow,q,r;
 if(p<plow){q=Math.sqrt(-2*Math.log(p));
  return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/
         ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
 if(p>phigh){q=Math.sqrt(-2*Math.log(1-p));
  return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/
         ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
 q=p-.5;r=q*q;
 return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/
        (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);}
function sgpProb(picks){
 if(!picks.length)return 0;
 var load=Math.sqrt(.18);
 var legs=picks.map(function(p){return {t:normInv(p.model/100),
  a:(p.dir==="Over"?load:-load)};});
 function cond(g){var prod=1;
  for(var i=0;i<legs.length;i++){
   prod*=normCdf((legs[i].t-legs[i].a*g)/Math.sqrt(1-legs[i].a*legs[i].a));}
  return prod*Math.exp(-g*g/2)/Math.sqrt(2*Math.PI);}
 var n=240,lo=-5,hi=5,h=(hi-lo)/n,sum=cond(lo)+cond(hi);
 for(var i=1;i<n;i++)sum+=cond(lo+i*h)*(i%2?4:2);
 return Math.max(0,Math.min(1,sum*h/3))*100;
}
function sgpGames(){
 var sel=state.shuffle.gameIds,selIds=Object.keys(sel);
 var games=pickerGames();
 if(selIds.length)games=games.filter(function(g){return sel[g.id];});
 return games;
}
function sgpPoolFor(game,pool){
 return pool.filter(function(p){return p.league===game.league&&
  (p.team===game.away||p.team===game.home);});
}
function sgpFeasible(game,pool,legs){
 var gp=sgpPoolFor(game,pool),seen={},statCount={},count=0;
 gp.slice().sort(function(a,b){return b.model-a.model;}).forEach(function(p){
  var pk=p.league+"|"+p.pid;
  if(seen[pk]||(statCount[p.stat]||0)>=2)return;
  seen[pk]=1;statCount[p.stat]=(statCount[p.stat]||0)+1;count++;});
 return count>=legs;
}
function deal(){
 var pool=shufflePool(),s=state.shuffle;
 function oneGroup(fromPool){var chosen=[];
  for(var i=0;i<s.legs;i++){var p=pickLeg(fromPool,chosen);if(!p)break;chosen.push(p);}
  return chosen;}
 function probOf(g){return s.sgp?sgpProb(g):
  g.reduce(function(a,p){return a*p.model/100;},1)*100;}
 function oneDeal(){
  if(!s.sgp)return {game:null,picks:oneGroup(pool)};
  var games=sgpGames().filter(function(g){return sgpFeasible(g,pool,s.legs);});
  if(!games.length)return {game:null,picks:[]};
  var game=games[Math.floor(Math.random()*games.length)];
  return {game:game,picks:oneGroup(sgpPoolFor(game,pool))};
 }
 if(!s.target){var d0=oneDeal();s.picks=d0.picks;s.sgpGame=d0.game;
  s.note=s.sgp&&!d0.picks.length?
   "No upcoming game has enough props for "+s.legs+" legs at these filters.":"";
  renderBoard();return;}
 var cands=[];
 for(var t=0;t<300;t++){var d=oneDeal();if(d.picks.length===s.legs)cands.push(d);}
 if(!cands.length){var d1=oneDeal();s.picks=d1.picks;s.sgpGame=d1.game;
  s.note=s.sgp&&!d1.picks.length?
   "No upcoming game has enough props for "+s.legs+" legs at these filters.":"";
  renderBoard();return;}
 cands.sort(function(a,b){return probOf(b.picks)-probOf(a.picks);});
 var meeting=cands.filter(function(d){return probOf(d.picks)>=s.target;});
 var pickFrom=(meeting.length?meeting:cands).slice(0,10);
 var chosen=pickFrom[Math.floor(Math.random()*pickFrom.length)];
 s.picks=chosen.picks;s.sgpGame=chosen.game;
 s.note=meeting.length?"":"Best found "+probOf(s.picks).toFixed(1)+
  "% — target "+s.target+"% not reachable";
 renderBoard();
}
function renderShuffle(el){
 var s=state.shuffle;
 function chips(name,vals,cur){return '<div class="bchips" data-shuffle="'+name+'">'+vals.map(function(v){
  return '<button type="button" class="bchip" data-val="'+v+'" aria-pressed="'+(String(cur)===String(v))+'">'+v+"</button>";}).join("")+"</div>";}
 var summary=s.legs+" legs · Model "+state.minModel+"%+ · "+
  (state.dir==="All"?"Mixed":state.dir+"S")+
  (Object.keys(s.gameIds).length?" · "+Object.keys(s.gameIds).length+" game(s)":"");
 var html='<div class="bshufflepanel">'+
  '<button type="button" class="bshufflefilters" id="shuffleFiltersBtn" aria-expanded="'+
  s.filtersOpen+'"><span>Filter'+
  '</span><span class="bchev'+(s.filtersOpen?" open":"")+'" aria-hidden="true">▾</span></button>'+
  '<div class="bshufflebar" id="shuffleFiltersBody"'+(s.filtersOpen?"":" hidden")+'>'+
  '<div style="flex-basis:100%"><input class="search" type="search" id="shuffleSearch" '+
  'placeholder="Search players, teams, props…" aria-label="Search players, teams and props" value="'+
  esc(state.search)+'"></div>'+
  '<div><label>Games</label><button type="button" class="bchip" id="addGamesBtn" aria-haspopup="dialog">Add games'+
  (Object.keys(s.gameIds).length?" · "+Object.keys(s.gameIds).length:"")+"</button></div>"+
  '<div><label>Same Game Parlay</label><button type="button" class="bchip" id="sgpBtn" '+
  'aria-pressed="'+s.sgp+'">'+(s.sgp?"SGP on":"SGP off")+"</button></div>"+
  "<div><label>Legs</label>"+chips("legs",[2,3,4,5,6,9],s.legs)+"</div>"+
  '<div><label>Leagues</label><div class="bchips" id="leagueChips">'+
  ["NBA","NHL","NFL"].map(function(lg){
   var selL=(s.leagues&&s.leagues.length?s.leagues:[state.league]).indexOf(lg)>=0;
   return '<button type="button" class="bchip" data-leaguechip="'+lg+
    '" aria-pressed="'+selL+'">'+lg+"</button>";}).join("")+"</div></div>"+
  '<div id="shuffleStatChips" style="flex-basis:100%"></div>'+
  '<div style="flex-basis:100%"><label>Risk meter</label>'+
  '<div class="bchips" id="riskPresets">'+["Safe","Balanced","Longshot"].map(function(v){
   var pv={Safe:65,Balanced:55,Longshot:40}[v];
   return '<button type="button" class="bchip" data-riskpreset="'+pv+
    '" aria-pressed="'+(state.minModel===pv)+'">'+v+" "+pv+"%</button>";}).join("")+"</div>"+
  '<div class="briskrow">'+riskMeterHtml("shuffleRisk")+"</div></div>"+
  '<div style="flex-basis:100%"><label>Season %</label>'+
  '<div class="briskrow">'+seasonMeterHtml("shuffleSeason")+"</div></div>"+
  '<div style="flex-basis:100%"><label>Target combined chance</label>'+
  '<div class="briskrow"><span class="bstatlab">Target</span>'+
  '<input type="range" class="briskrange" data-slider="target" id="targetRange" min="0" max="60" step="1" value="'+
  s.target+'" aria-label="Target combined chance percent">'+
  '<span class="brisklab" id="targetLab">'+(s.target?s.target+"%+":"Any")+'</span></div></div>'+
  '</div></div>'+
  '<div style="margin:0 0 10px"><button type="button" class="bdeal" id="dealBtn">'+
  (s.picks.length?"Shuffle again":"Deal")+"</button></div>";
 if(s.legs===9)html+='<p class="bsub" style="margin:0 0 8px">9-leg Jordan — good luck.</p>';
 if(s.picks.length&&s.picks.length<s.legs)
  html+='<div class="bempty">Not enough props match at Min Model '+state.minModel+'%'+
   (state.minSeason?" and Min Season "+state.minSeason+"%":"")+
   ' to deal '+s.legs+' legs. Lower the meters or widen filters.'+
   '<br><button type="button" class="bchip" data-reset-filters style="margin-top:10px">Reset filters</button></div>';
 if(s.picks.length){
  var prob0=s.picks.reduce(function(a,p){return a*p.model/100;},1);
  var sgpG=s.sgp?s.sgpGame:null;
  var combPct=s.sgp?sgpProb(s.picks):prob0*100;
  html+='<div class="bcombinedbar">Combined chance'+
   (s.sgp?' <span class="bsub">(SGP estimate)</span>':"")+
   ' <span class="big">'+combPct.toFixed(1)+'%</span> · '+s.picks.length+' legs'+
   (sgpG?' · '+esc(sgpG.away)+' @ '+esc(sgpG.home)+
    (sgpG.date?' · '+esc(new Date(sgpG.date).toLocaleString("en-US",
     {weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})):""):"")+
   (s.target?' · target '+s.target+'%+':"")+
   (s.sgp?'<div class="bsub">Correlation-adjusted for one game; independence product would be '+
    (prob0*100).toFixed(1)+'%.</div>':"")+
   (s.note?'<div class="bsub">'+esc(s.note)+"</div>":"")+"</div>";
  html+='<div class="bgrid bshufflegrid">'+s.picks.map(function(p,i){
   return '<div class="blegwrap">'+propCard(p,riserH2HNote(p)||
    '<span class="bh2hnote" aria-hidden="true">&nbsp;</span>')+
    '<button type="button" class="bswap" data-swap="'+i+'">Swap leg</button></div>';
  }).join("")+"</div>";
 }else html+='<div class="bempty">Pick your legs and hit Deal.</div>';
 el.innerHTML=html;
 var db=$("#dealBtn");if(db)db.addEventListener("click",deal);
 (function(){var cont=$("#shuffleStatChips");if(!cont)return;cont.innerHTML="";
  (s.leagues&&s.leagues.length?s.leagues:[state.league]).forEach(function(lg){
   var row=document.createElement("div");row.className="bstatrow";
   row.dataset.rowkey="shuffle-"+lg;cont.appendChild(row);
   renderStatChips(row,lg);});})();
 $$("[data-leaguechip]",el).forEach(function(b){b.addEventListener("click",function(){
  var cur=(s.leagues&&s.leagues.length?s.leagues:[state.league]).slice();
  var lg=b.dataset.leaguechip,i=cur.indexOf(lg);
  if(i>=0){if(cur.length===1)return;cur.splice(i,1);}else cur.push(lg);
  s.leagues=cur;renderBoard();});});
 var ss=$("#shuffleSearch");if(ss)ss.addEventListener("input",function(){
  state.search=ss.value.trim();var main=$("#searchInput");if(main)main.value=ss.value;});

 bindRiskRange($("#shuffleRisk"),null);
 bindSeasonRange($("#shuffleSeason"),null);
 bindSeasonPresets(el);
 (function(){var tr=$("#targetRange");if(!tr)return;
  function setT(e){var r=tr.getBoundingClientRect();
   var frac=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));
   s.target=Math.round(frac*60);tr.value=s.target;
   var lab=$("#targetLab");if(lab)lab.textContent=s.target?s.target+"%+":"Any";}
  tr.addEventListener("pointerdown",function(e){e.preventDefault();
   try{tr.setPointerCapture(e.pointerId);}catch(err){}
   document.body.style.overflow="hidden";setT(e);
   function mv(ev){ev.preventDefault();setT(ev);}
   function up(){document.body.style.overflow="";
    tr.removeEventListener("pointermove",mv);
    tr.removeEventListener("pointerup",up);
    tr.removeEventListener("pointercancel",up);renderBoard();}
   tr.addEventListener("pointermove",mv);
   tr.addEventListener("pointerup",up);
   tr.addEventListener("pointercancel",up);});})();
 var sr=$("#shuffleRisk");if(sr)sr.addEventListener("change",function(){renderBoard();});
 var ssr=$("#shuffleSeason");if(ssr)ssr.addEventListener("change",function(){renderBoard();});
 $$("[data-riskpreset]",el).forEach(function(b){b.addEventListener("click",function(){
  state.minModel=parseInt(b.dataset.riskpreset,10);renderBoard();});});
 var ag=$("#addGamesBtn");if(ag)ag.addEventListener("click",openGamePicker);
 var sgpB=$("#sgpBtn");if(sgpB)sgpB.addEventListener("click",function(){
  s.sgp=!s.sgp;s.picks=[];s.sgpGame=null;s.note="";renderBoard();});
 $$("[data-shuffle] .bchip",el).forEach(function(b){b.addEventListener("click",function(){
  var k=b.parentNode.dataset.shuffle,v=b.dataset.val;
  s[k]=k==="legs"?parseInt(v,10):v;renderBoard();});});
 $$("[data-swap]",el).forEach(function(b){b.addEventListener("click",function(){
  var i=parseInt(b.dataset.swap,10),others=s.picks.filter(function(_,j){return j!==i;});
  var pool=shufflePool();
  if(s.sgp&&s.sgpGame)pool=sgpPoolFor(s.sgpGame,pool);
  var tries=[];
  for(var t=0;t<50;t++){var p=pickLeg(pool,others);if(p)tries.push(p);}
  if(tries.length){tries.sort(function(a,b){return b.model-a.model;});
   s.picks[i]=tries[Math.floor(Math.random()*Math.min(5,tries.length))];}
  renderBoard();});});
}


/* ---------- Shuffle: Add games picker (upcoming games only) ---------- */
function dayKey(d){return d.getFullYear()+"-"+d.getMonth()+"-"+d.getDate();}
function pickerGames(){
 var leagues=state.shuffle.leagues&&state.shuffle.leagues.length?state.shuffle.leagues:[state.league];
 var now=new Date(),today=dayKey(now),
  tomorrow=dayKey(new Date(now.getFullYear(),now.getMonth(),now.getDate()+1));
 var out=[];
 leagues.forEach(function(lg){
  (gamesByLeague[lg]||[]).forEach(function(g){
   if(g.state!=="pre")return; /* upcoming only: no in-play, no finished */
   var d=new Date(g.date);if(isNaN(d))return;
   var dk=dayKey(d),isToday=dk===today,isTomorrow=dk===tomorrow;
   var inSlate=lg==="NFL"?(d-now<5*24*3600*1000&&d>new Date(now.getFullYear(),now.getMonth(),now.getDate()))
                        :(isToday||isTomorrow);
   if(!inSlate)return;
   out.push({id:String(g.id),league:lg,away:g.away.abbr,home:g.home.abbr,date:g.date,
    day:isToday?"Today":isTomorrow?"Tomorrow":
     d.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"})});
  });});
 out.sort(function(a,b){return new Date(a.date)-new Date(b.date);});
 return out;
}
function openGamePicker(){
 pickerOpen=true;
 var leagues=state.shuffle.leagues&&state.shuffle.leagues.length?state.shuffle.leagues:[state.league];
 leagues.forEach(function(lg){fetchGames(lg).then(function(){if(pickerOpen)renderGamePicker(true);});});
 renderGamePicker();
}
function renderGamePicker(keepScroll){
 var games=pickerGames(),sel=state.shuffle.gameIds;
 var days=[];games.forEach(function(g){if(days.indexOf(g.day)<0)days.push(g.day);});
 function dayToggle(day){
  var ids=games.filter(function(g){return g.day===day;});
  var allOn=ids.length&&ids.every(function(g){return sel[g.id];});
  return '<button type="button" class="bchip" data-daytoggle="'+day+'" aria-pressed="'+!!allOn+'">'+
   day+"'s games</button>";}
 var html='<div class="bsheethead"><div><h2>Add games</h2><div class="bsub">'+
  'Upcoming games only — the shuffle pool uses players from the games you pick. '+
  'No games picked = all games.</div></div>'+
  '<button type="button" class="bclose" data-close aria-label="Close">✕</button></div>'+
  '<div class="bchips">'+(days.indexOf("Today")>=0?dayToggle("Today"):"")+
  (days.indexOf("Tomorrow")>=0?dayToggle("Tomorrow"):"")+
  '<button type="button" class="bchip" id="clearGames">Clear</button></div>'+
  '<div class="bsub" id="pickerPool">Pool: '+shufflePool().length+" props"+
  (Object.keys(sel).length?" from "+Object.keys(sel).length+" selected game(s)":" (all games)")+"</div>";
 if(!games.length)html+='<div class="bempty">No upcoming games listed right now.</div>';
 days.forEach(function(day){
  html+='<div class="bsec">'+esc(day)+'</div><div class="bchips">'+
   games.filter(function(g){return g.day===day;}).map(function(g){
    var t=new Date(g.date).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
    var last=h2hMeetings(g.league,g.away,g.home)[0];
    var lastTxt=last?" · last "+esc(last.as)+"–"+esc(last.hs)+" "+
     esc(last.hs>last.as?last.home:last.away):"";
    return '<button type="button" class="bchip" data-pickgame="'+esc(g.id)+
     '" aria-pressed="'+!!sel[g.id]+'">'+
     (state.shuffle.scope==="all"?esc(g.league)+" · ":"")+
     esc(g.away)+" @ "+esc(g.home)+" · "+esc(t)+lastTxt+"</button>";}).join("")+"</div>";});
 html+='<button type="button" class="bdeal" id="pickerDone" style="margin-top:12px">Done</button>';
 openModal(html,keepScroll);
 $$("[data-pickgame]").forEach(function(b){b.addEventListener("click",function(){
  var g=games.filter(function(x){return x.id===b.dataset.pickgame;})[0];
  if(sel[g.id])delete sel[g.id];else sel[g.id]=g;
  renderGamePicker(true);});});
 $$("[data-daytoggle]").forEach(function(b){b.addEventListener("click",function(){
  var ids=games.filter(function(g){return g.day===b.dataset.daytoggle;});
  var allOn=ids.every(function(g){return sel[g.id];});
  ids.forEach(function(g){if(allOn)delete sel[g.id];else sel[g.id]=g;});
  renderGamePicker(true);});});
 $("#clearGames").addEventListener("click",function(){
  state.shuffle.gameIds={};renderGamePicker(true);});
 $("#pickerDone").addEventListener("click",function(){closeModal();renderBoard();});
}


/* ---------- Head to Head matchup picker (board filter) ---------- */
function h2hGames(){
 var lg=state.league,now=new Date(),today=dayKey(now),
  tomorrow=dayKey(new Date(now.getFullYear(),now.getMonth(),now.getDate()+1));
 var out=[];
 (gamesByLeague[lg]||[]).forEach(function(g){
  if(g.state==="post")return;
  var d=new Date(g.date);if(isNaN(d))return;
  var dk=dayKey(d);
  var ok=g.state==="in"||(lg==="NFL"?(d-now<5*24*3600*1000&&
    d>new Date(now.getFullYear(),now.getMonth(),now.getDate())):(dk===today||dk===tomorrow));
  if(!ok)return;
  out.push({id:String(g.id),league:lg,away:g.away.abbr,home:g.home.abbr,date:g.date,
   state:g.state,day:dk===today?"Today":dk===tomorrow?"Tomorrow":
    d.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"})});});
 out.sort(function(a,b){return (a.state==="in"?0:1)-(b.state==="in"?0:1)||
  new Date(a.date)-new Date(b.date);});
 return out;
}
function openH2HPicker(){
 h2hPickerOpen=true;
 fetchGames(state.league).then(function(){if(h2hPickerOpen)renderH2HPicker(true);});
 renderH2HPicker();
}
function renderH2HPicker(keepScroll){
 var games=h2hGames(),sel=state.h2h;
 var days=[];games.forEach(function(g){if(days.indexOf(g.day)<0)days.push(g.day);});
 var n=Object.keys(sel).filter(function(id){return sel[id].league===state.league;}).length;
 var html='<div class="bsheethead"><div><h2>Head to Head</h2><div class="bsub">'+
  'Pick matchups to filter the board to players and teams in those games. '+
  'Nothing picked = every matchup.</div></div>'+
  '<button type="button" class="bclose" data-close aria-label="Close">✕</button></div>'+
  '<div class="bchips"><button type="button" class="bchip" id="clearH2H">Clear</button></div>'+
  '<div class="bsub">'+(n?n+" matchup(s) selected":"No matchups selected — showing all")+"</div>";
 if(!games.length)html+='<div class="bempty">No upcoming or live matchups listed right now.</div>';
 days.forEach(function(day){
  html+='<div class="bsec">'+esc(day)+'</div><div class="bchips">'+
   games.filter(function(g){return g.day===day;}).map(function(g){
    var t=g.state==="in"?"LIVE":
     new Date(g.date).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
    return '<button type="button" class="bchip" data-pickh2h="'+esc(g.id)+
     '" aria-pressed="'+!!sel[g.id]+'">'+esc(g.away)+" @ "+esc(g.home)+" · "+esc(t)+"</button>";
   }).join("")+"</div>";});
 html+='<button type="button" class="bdeal" id="h2hDone" style="margin-top:12px">Done</button>';
 openModal(html,keepScroll);
 $$("[data-pickh2h]").forEach(function(b){b.addEventListener("click",function(){
  var g=games.filter(function(x){return x.id===b.dataset.pickh2h;})[0];
  if(sel[g.id])delete sel[g.id];else sel[g.id]=g;
  renderH2HPicker(true);});});
 $("#clearH2H").addEventListener("click",function(){
  Object.keys(sel).forEach(function(id){if(sel[id].league===state.league)delete sel[id];});
  renderH2HPicker(true);});
 $("#h2hDone").addEventListener("click",function(){closeModal();renderBoard();});
}
function h2hMeetings(lg,a,b){
 var h=(buildLeague(lg).data.h2h)||{};
 var rows=(h[a+"|"+b]||h[b+"|"+a]||[]).slice();
 rows.sort(function(x,y){return x.d<y.d?1:-1;});
 return rows;
}

/* ---------- games slider (ESPN live, data-file fallback) ---------- */
function normFallback(g){return {id:g.id,date:g.date,state:g.state,detail:g.shortDetail||g.detail||"",
 clock:g.clock,period:g.period,home:g.home,away:g.away};}
function sortGames(gs){var rank={in:0,pre:1,post:2}; /* LIVE, upcoming, completed last */
 return gs.slice().sort(function(a,b){var ra=rank[a.state]==null?2:rank[a.state],rb=rank[b.state]==null?2:rank[b.state],r=ra-rb;
  return r||new Date(a.date)-new Date(b.date);});}
function gameStatus(g){
 if(g.state==="in")return '<span class="livepulse"></span>LIVE · '+esc(tickClockText(g));
 if(g.state==="post")return esc(/final/i.test(g.detail||"")?g.detail:"Final");
 var d=new Date(g.date);
 return isNaN(d)?esc(g.detail||""):d.toLocaleString("en-US",{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
}
/* Live slider poller: always running while page open (25s), 1s local clock tick */
var clockAnchor={},prevScores={},gamesUpdatedAt=null;
function anchorClocks(gs){
 var now=Date.now();
 gs.forEach(function(g){
  if(g.state!=="in")return;
  var sec=parseClock(g.clock);
  var hold=/half|intermission|end of|break/i.test(g.detail||"")||sec==null||sec<=0;
  clockAnchor[g.id]={sec:sec,at:now,hold:hold,detail:g.detail||"",period:g.period};
 });}
function tickClockText(g){
 var a=clockAnchor[g.id];
 if(!a||a.sec==null)return g.detail||((g.clock||"")+" - P"+(g.period||""));
 var remain=a.hold?a.sec:Math.max(0,a.sec-(Date.now()-a.at)/1000);
 var m=Math.floor(remain/60),s=Math.floor(remain%60);
 var clock=m+":"+("0"+s).slice(-2);
 if(a.detail&&/\d+:\d+/.test(a.detail))return a.detail.replace(/\d+:\d+(\.\d+)?/,clock);
 return clock+" - P"+(g.period||"");
}
function startGamesPoller(){
 if(window.__llPoller)return;window.__llPoller=true;
 setInterval(function(){
  if(document.hidden)return;
  var leagues={};leagues[state.league]=true;
  Object.keys(gamesByLeague).forEach(function(lg){
   if((gamesByLeague[lg]||[]).some(function(g){return g.state==="in";}))leagues[lg]=true;});
  Object.keys(leagues).forEach(fetchGames);
 },25000);
 setInterval(function(){
  if(document.hidden)return;
  var anyLive=(gamesByLeague[state.league]||[]).some(function(g){return g.state==="in";});
  if(anyLive)renderGames();
 },1000);
}
function ensureGameArrows(strip){
 var row=strip.parentNode; if(!row||row.querySelector(".garrow"))return;
 [["\u2039","Scroll games back",-1],["\u203a","Scroll games forward",1]].forEach(function(cfg){
  var b=document.createElement("button");b.type="button";b.className="garrow";
  b.textContent=cfg[0];b.setAttribute("aria-label",cfg[1]);
  b.style[cfg[2]<0?"left":"right"]="2px";
  b.addEventListener("click",function(){strip.scrollBy({left:cfg[2]*strip.clientWidth*.8,behavior:"smooth"});});
  row.appendChild(b);});
}
function renderGames(){updateLiveDot();renderGameChips();
 var today=dayKey(new Date());
 var gs=sortGames((gamesByLeague[state.league]||[]).filter(function(g){
  return g.state==="in"||dayKey(new Date(g.date))===today||
   (g.state==="post"&&Date.now()-new Date(g.date)<18*3600*1000);}));
 var strip=$("#gamesStrip"),scrollL=strip.scrollLeft;
 ensureGameArrows(strip);
 var existing=$$("#gamesStrip [data-game]");
 if(gs.length&&existing.length===gs.length&&existing.every(function(b,i){
     return b.dataset.gid===String(gs[i].id);})){
  /* same games: tick clock/score in place so the strip never resets
     under the user's thumb or kills momentum scrolling */
  gs.forEach(function(g,i){
   var b=existing[i],live=g.state==="in",showScore=g.state!=="pre";
   var key=state.league+"|"+g.id,scoreKey=g.away.score+"-"+g.home.score;
   var changed=prevScores[key]!=null&&prevScores[key]!==scoreKey;
   prevScores[key]=scoreKey;
   b.className="game"+(live?" is-live":g.state==="post"?" is-final":" is-upcoming")+
    (changed?" scoreflash":"");
   var sc=$$(".gsc",b);
   if(sc[0])sc[0].textContent=showScore?g.away.score:"";
   if(sc[1])sc[1].textContent=showScore?g.home.score:"";
   var tm=$(".time",b);if(tm)tm.innerHTML=gameStatus(g);});
  var gu0=$("#gamesUpdated");
  if(gu0&&gamesUpdatedAt)gu0.textContent="Scores updated "+gamesUpdatedAt;
  return;
 }
 strip.innerHTML=gs.length?gs.map(function(g,i){
  var live=g.state==="in",showScore=g.state!=="pre";
  var key=state.league+"|"+g.id,scoreKey=g.away.score+"-"+g.home.score;
  var changed=prevScores[key]!=null&&prevScores[key]!==scoreKey;
  prevScores[key]=scoreKey;
  function row(t){return '<span class="gteamrow"><span class="gabbr">'+esc(t.abbr)+
   '</span><span class="gsc">'+(showScore?esc(t.score):"")+"</span></span>";}
  return '<button type="button" class="game'+(live?" is-live":g.state==="post"?" is-final":" is-upcoming")+(changed?" scoreflash":"")+
   '" data-game="'+i+'" data-gid="'+esc(g.id)+'">'+
   row(g.away)+row(g.home)+'<span class="time">'+gameStatus(g)+"</span></button>";}).join(""):
  '<div class="bempty">No games listed right now.</div>';
 strip.scrollLeft=scrollL;
 var gu=$("#gamesUpdated");
 if(gu&&gamesUpdatedAt)gu.textContent="Scores updated "+gamesUpdatedAt;
 $$("#gamesStrip [data-game]").forEach(function(b){b.addEventListener("click",function(){
  openPTW(gs[parseInt(b.dataset.game,10)]);});});
}
function fetchGames(lg){
 var base="https://site.api.espn.com/apis/site/v2/sports/"+ESPN[lg]+"/scoreboard";
 var days=lg==="NFL"?7:3,now=new Date(),urls=[];
 /* start yesterday so a late game still live after midnight stays in the slider */
 for(var i=-1;i<days-1;i++){var d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+i);
  var ymd=""+d.getFullYear()+("0"+(d.getMonth()+1)).slice(-2)+("0"+d.getDate()).slice(-2);
  urls.push(base+"?dates="+ymd);}
 return Promise.all(urls.map(function(u){
  return fetch(u).then(function(r){if(!r.ok)throw new Error(r.status);return r.json();})
   .catch(function(){return {events:[]};});}))
 .then(function(js){
  var seen={},events=[];
  js.forEach(function(j){(j.events||[]).forEach(function(ev){
   if(!seen[ev.id]){seen[ev.id]=1;events.push(ev);}});});
  var gs=events.map(function(ev){
   var comp=(ev.competitions||[])[0]||{},st=(ev.status||{}).type||{};
   function team(ha){var c=(comp.competitors||[]).filter(function(x){return x.homeAway===ha;})[0]||{};
    return {abbr:(c.team||{}).abbreviation||"?",name:(c.team||{}).displayName||"",score:c.score!=null?String(c.score):""};}
   return {id:ev.id,date:ev.date,state:st.state||"pre",
    detail:st.shortDetail||st.detail||"",clock:(ev.status||{}).displayClock,
    period:(ev.status||{}).period,home:team("home"),away:team("away")};});
  if(gs.length){var daySigBefore=JSON.stringify(nextGameDayDiffs(lg));
   gamesByLeague[lg]=gs;anchorClocks(gs);
   if(lg===state.league&&JSON.stringify(nextGameDayDiffs(lg))!==daySigBefore&&
    ["props","teams","streaks","risers"].indexOf(state.view)>=0){
    var keepY=window.scrollY;renderBoard();
    if(Math.abs(window.scrollY-keepY)>2)window.scrollTo(0,keepY);}
   gamesUpdatedAt=new Date().toLocaleTimeString("en-US",
    {hour:"numeric",minute:"2-digit",second:"2-digit"});}
  /* a selected game that has tipped off drops out of the shuffle filter */
  var pruned=false;
  Object.keys(state.shuffle.gameIds).forEach(function(id){
   var g=state.shuffle.gameIds[id];if(g.league!==lg)return;
   var live=gs.filter(function(x){return String(x.id)===id;})[0];
   if(live&&live.state!=="pre"){delete state.shuffle.gameIds[id];pruned=true;}});
  if(pruned&&state.view==="shuffle"&&!pickerOpen)renderBoard();
  if(pruned&&pickerOpen)renderGamePicker();
 }).catch(function(){/* keep fallback */})
 .then(function(){if(state.league===lg)renderGames();updateLiveDot();});
}
function schedulePoll(){startGamesPoller();}

/* ---------- games-window filter (popups) ---------- */
function winOptions(lg,isTeam){
 if(isTeam)return lg==="NFL"?[["5","L5"],["10","L10"],["season","Season"]]
  :[["5","L5"],["10","L10"],["20","L20"],["season","Season"]];
 return lg==="NFL"?[["5","L5"],["10","L10"],["long","L30"],["season","Season"]]
  :[["5","L5"],["10","L10"],["20","L20"],["50","L50"],["long","L82"],["season","Season"]];
}
function winVals(vals,win){
 if(win==="season")return vals.filter(function(x){return x.season==="cur";});
 if(win==="long"||!win)return vals;
 return vals.slice(0,parseInt(win,10));
}
function winLabel(lg,win,isTeam){
 var o=winOptions(lg,isTeam).filter(function(x){return x[0]===win;})[0];
 return o?o[1]:win;
}
function winChipsHtml(lg,win,isTeam){
 var opts=winOptions(lg,isTeam);
 return '<div class="bwinrow" id="winChips" role="group" aria-label="Games window" style="grid-template-columns:repeat('+opts.length+',1fr)">'+
  opts.map(function(o){
   return '<button type="button" class="bchip" data-win="'+o[0]+
   '" aria-pressed="'+(o[0]===win)+'">'+o[1]+"</button>";}).join("")+"</div>";
}
function winSummary(vals,line,over,dir,label,statLabel){
 if(!vals.length)return '<div class="bsub">'+esc(label)+": no games in window.</div>";
 var hits=vals.filter(function(x){return over?x.v>=line:x.v<=line;}).length;
 var avg=vals.reduce(function(a,x){return a+x.v;},0)/vals.length;
 var streak=0;for(var j=0;j<vals.length;j++){
  if(over?vals[j].v>=line:vals[j].v<=line)streak++;else break;}
 return '<div class="bsub"><b>'+esc(label)+"</b> · "+dir+" "+fmtLine(line)+" "+esc(statLabel)+
  " hit <b>"+hits+"/"+vals.length+" ("+Math.round(100*hits/vals.length)+"%)</b> · avg "+
  fmt(avg)+(streak>=2?" · streak "+streak:"")+"</div>";
}
/* ---------- popup dropdown sections (Monte Carlo pattern) ---------- */
function dropSec(attrs,title,open,body){
 return '<div class="bsec"><button type="button" class="bmcbtn" '+attrs+
  ' aria-expanded="'+!!open+'">'+title+' <span class="bmcarrow">'+(open?"▴":"▾")+
  "</span></button></div>"+(open?body:"");
}
/* ---------- Monte Carlo (popup) + Elo team ratings ----------
   Upgraded sim: recency-weighted minutes x per-minute rate (NBA; combo
   components come from the same sampled game, so they stay correlated),
   opponent-allowance + pace scaling, negative-binomial noise for count
   stats, calibration shrinkage toward 50%, 10,000 draws, stable seed so
   the numbers do not jitter between taps. Parameters set from the
   walk-forward backtest (see MC_* constants). */
var MC_N=10000,MC_SHRINK=1,MC_OPP_POW=0.5,MC_PACE_POW=0,MC_NB=0;
var MC_COUNTS=[2000,10000,25000,50000];
function mcFmtN(n){return n>=1000000?"1,000,000":String(n).replace(/\B(?=(\d{3})+(?!\d))/g,",");} /* backtest: NB noise, pace and shrinkage hurt out-of-sample; recency weighting + minutes + half-strength opponent allowance helped */
var MC_COUNT={NBA:{threePointersMade:1,steals:1,blocks:1,totalRebounds:1,assists:1},
 NHL:{goals:1,assists:1,points:1,shotsTotal:1,saves:1},
 NFL:{passingTouchdowns:1,rushingTouchdowns:1,receivingTouchdowns:1,receptions:1}};
function mcSeed(str){var h=2166136261;for(var i=0;i<str.length;i++){
 h^=str.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
function mcRng(seed){var a=seed;return function(){a|=0;a=a+0x6D2B79F5|0;
 var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;
 return((t^t>>>14)>>>0)/4294967296;};}
function mcGauss(rng){var u=0,v=0;while(!u)u=rng();while(!v)v=rng();
 return Math.sqrt(-2*Math.log(u))*Math.cos(6.283185307*v);}
function mcGamma(rng,shape){ /* Marsaglia-Tsang, scale 1 */
 if(shape<1)return mcGamma(rng,shape+1)*Math.pow(rng(),1/shape);
 var d=shape-1/3,c=1/Math.sqrt(9*d),x,v,u;
 for(;;){x=mcGauss(rng);v=1+c*x;if(v<=0)continue;v=v*v*v;u=rng();
  if(u<1-.0331*x*x*x*x||Math.log(u)<.5*x*x+d*(1-v+Math.log(v)))return d*v;}}
function mcPoisson(rng,lambda){
 if(lambda<=0)return 0;
 if(lambda>40)return Math.max(0,Math.round(lambda+Math.sqrt(lambda)*mcGauss(rng)));
 var L=Math.exp(-lambda),k=0,pr=1;
 do{k++;pr*=rng();}while(pr>L);return k-1;}
var mcAllowCache={};
function mcOppFactor(lg,key,team){
 var opp=nextOpp(lg,team);if(!opp)return {f:1,opp:null};
 var ck=lg+"|"+key+"|"+opp;
 if(mcAllowCache[ck]!=null)return mcAllowCache[ck];
 var d=DATA.leagues[lg]||{},logs=d.logs||{},sum=0,n=0,osum=0,on=0;
 Object.keys(logs).forEach(function(pid){
  (logs[pid]||[]).forEach(function(g){
   var s={},src=g.s||{};Object.keys(src).forEach(function(kk){s[kk]=src[kk];});
   if(lg==="NBA")COMBOS.forEach(function(c){
    if(c[2].every(function(kk){return num(s[kk])!=null;}))
     s[c[0]]=c[2].reduce(function(a,kk){return a+s[kk];},0);});
   var v=num(s[key]);if(v==null)return;
   sum+=v;n++;
   if(String(g.opp||"").replace(/^(vs|@)\s*/,"")===opp){osum+=v;on++;}});});
 var f=1;
 if(n>=50&&on>=10&&sum>0){
  var league=sum/n,shrunk=(osum+30*league)/(on+30);
  f=Math.min(1.15,Math.max(.85,shrunk/league));}
 /* pace proxy: opponent game totals (pf+pa) vs league, from team logs */
 var tlogs=(((window.TEAMS_DATA||{}).logs||{})[lg])||{},tsum=0,tn=0,psum=0,pn=0;
 Object.keys(tlogs).forEach(function(tm){
  ((tlogs[tm]||{}).rows||[]).forEach(function(r){
   if(num(r.pf)==null||num(r.pa)==null)return;
   tsum+=r.pf+r.pa;tn++;
   if(tm===opp){psum+=r.pf+r.pa;pn++;}});});
 var pf=1;
 if(tn>=50&&pn>=5&&tsum>0){
  var tl=tsum/tn,ps=(psum+20*tl)/(pn+20);
  pf=Math.min(1.05,Math.max(.95,ps/tl));}
 var out={f:Math.pow(f,MC_OPP_POW)*Math.pow(pf,MC_PACE_POW),opp:opp,allow:f,pace:pf};
 mcAllowCache[ck]=out;return out;
}
/* Draw cache: one entry, keyed by player/stat/window. Draws are a nested
   sequence from a stable seed — 2k is a prefix of 10k is a prefix of 50k —
   so raising the count extends the same sims instead of re-rolling, and
   moving the line reuses the draws. Large counts run in time-sliced
   chunks so the phone never freezes; a token cancels the job when the
   stat/window changes or the popup closes. */
var mcCache=null,mcJobToken=0;
function mcContext(p,opt,wvals){
 var vals=(wvals&&wvals.length>=5)?wvals:opt.vals;
 if(vals.length<5)return null;
 var key=p.lg+"|"+p.pid+"|"+opt.key+"|"+p.win+"|"+vals.length+"|"+(vals[0]&&vals[0].g.d);
 if(mcCache&&mcCache.key===key)return mcCache;
 mcJobToken++; /* new context cancels any running job */
 var hl=halfLife(p.lg),weights=[],wsum=0;
 vals.forEach(function(x,i){
  var w=Math.pow(.5,i/hl)*(x.season==="prev"?.55:1);weights.push(w);wsum+=w;});
 var cum=[],acc=0;
 weights.forEach(function(w){acc+=w/wsum;cum.push(acc);});
 var mu=0;vals.forEach(function(x,i){mu+=weights[i]/wsum*x.v;});
 var variance=0;vals.forEach(function(x,i){variance+=weights[i]/wsum*(x.v-mu)*(x.v-mu);});
 var of=mcOppFactor(p.lg,opt.key,p.team);
 var isCount=!!(MC_COUNT[p.lg]||{})[opt.key];
 mcCache={key:key,vals:vals,cum:cum,mu:mu,sd:Math.sqrt(variance),of:of,
  factor:of.f,isCount:isCount,
  rDisp:isCount?Math.min(50,Math.max(.5,mu*mu/Math.max(variance-mu,.1*mu+1e-9))):0,
  hasMin:p.lg==="NBA"&&vals.filter(function(x){return num(x.g.s.minutes)>0;}).length>=5,
  rng:mcRng(mcSeed(key)),draws:new Float64Array(50000),done:0};
 return mcCache;
}
function mcDrawOne(c){
 var rng=c.rng;
 function pick(){var r=rng(),lo=0,hi=c.cum.length-1;
  while(lo<hi){var mid=(lo+hi)>>1;if(c.cum[mid]<r)lo=mid+1;else hi=mid;}return lo;}
 var base;
 if(c.hasMin){
  var a=c.vals[pick()],b=c.vals[pick()];
  var ma=num(a.g.s.minutes),mb=num(b.g.s.minutes);
  base=(ma>0&&mb>0)?ma*(b.v/mb):b.v; /* minutes x rate; combo = same-game rate */
 }else base=c.vals[pick()].v;
 var mean=Math.max(base*c.factor,0);
 if(MC_NB&&c.isCount){
  var lam=mean<=0?0:mcGamma(rng,Math.max(c.rDisp*mean/Math.max(c.mu,1e-9),.05))*(c.mu/c.rDisp);
  return mcPoisson(rng,lam);
 }
 if(MC_NB)return mean+.12*c.sd*mcGauss(rng);
 return mean;
}
function mcFillSync(c,target){
 while(c.done<target){c.draws[c.done]=mcDrawOne(c);c.done++;}
}
function mcRunAsync(c,target,popupRef){
 var token=++mcJobToken;
 function chunk(){
  if(token!==mcJobToken||popup!==popupRef||!popupRef.mcOpen)return; /* cancelled */
  var t0=performance.now();
  while(c.done<target){
   var end=Math.min(target,c.done+4096);
   while(c.done<end){c.draws[c.done]=mcDrawOne(c);c.done++;}
   if(performance.now()-t0>12)break; /* ~12ms slices: page stays responsive */
  }
  var bar=document.getElementById("mcProgBar"),txt=document.getElementById("mcProgTxt");
  if(bar)bar.style.width=Math.round(c.done/target*100)+"%";
  if(txt)txt.textContent="Running "+mcFmtN(target)+" simulations… "+
   mcFmtN(Math.min(c.done,target))+" / "+mcFmtN(target)+
   " ("+Math.round(Math.min(c.done,target)/target*100)+"%)";
  if(c.done<target){setTimeout(chunk,0);return;}
  if(popup===popupRef&&popupRef.mcOpen)renderPlayer(true);
 }
 setTimeout(chunk,0);
}
function mcSimsRow(p){
 return '<div class="bmcsims" id="mcSims" role="group" aria-label="Simulation count">'+
  MC_COUNTS.map(function(n){
   return '<button type="button" class="bchip" data-mcn="'+n+
    '" aria-pressed="'+((p.mcN||MC_N)===n)+'">'+mcFmtN(n)+"</button>";}).join("")+
  '</div><div class="bmcnote">More sims = less sampling noise '+
  '(±1.1% at 2,000 · ±0.5% at 10,000 · ±0.32% at 25,000 · ±0.22% at 50,000), '+
  'not a better model.</div>';
}
function monteCarloHtml(p,opt,model,wvals,wlabel){
 var c=mcContext(p,opt,wvals);
 if(!c)return "";
 var N=p.mcN||MC_N;
 var head='<div class="bsec"><button type="button" class="bmcbtn" id="mcToggle" aria-expanded="'+
  !!p.mcOpen+'">Monte Carlo · '+mcFmtN(N)+' simulations <span class="bmcarrow">'+
  (p.mcOpen?"▴":"▾")+"</span></button></div>";
 if(!p.mcOpen)return head;
 if(c.done<N){
  if(N<=10000)mcFillSync(c,N); /* small counts are instant */
  else{
   mcRunAsync(c,N,p);
   return head+'<div class="bmcbody"><div class="bmcprog">'+
    '<div class="bmcprogtrack"><div class="bmcprogbar" id="mcProgBar" style="width:'+
    Math.round(c.done/N*100)+'%"></div></div>'+
    '<div class="bmcnote" id="mcProgTxt">Running '+mcFmtN(N)+' simulations… '+
    mcFmtN(c.done)+" / "+mcFmtN(N)+" ("+Math.round(c.done/N*100)+"%)</div></div>"+
    mcSimsRow(p)+"</div>";
  }
 }
 var draws=c.draws,overN=0,underN=0,sum=0,i,v;
 for(i=0;i<N;i++){v=draws[i];sum+=v;if(v>=p.line)overN++;if(v<=p.line)underN++;}
 var pOver=.5+(overN/N-.5)*MC_SHRINK,pUnder=.5+(underN/N-.5)*MC_SHRINK;
 var sorted=draws.slice(0,N).sort();
 function pctile(q){return sorted[Math.min(N-1,Math.floor(q*N))];}
 var median=pctile(.5),mean=sum/N,p10=pctile(.1),p90=pctile(.9);
 var lo=sorted[0],hi=sorted[N-1];
 var bins=new Array(12).fill(0),span=(hi-lo)||1;
 for(i=0;i<N;i++)bins[Math.min(11,Math.floor((draws[i]-lo)/span*12))]++;
 var maxB=Math.max.apply(null,bins),modeBin=bins.indexOf(maxB);
 var modeVal=lo+(modeBin+.5)*span/12;
 var linePct=Math.min(100,Math.max(0,(p.line-lo)/span*100));
 function statBox(v2,k,cls){return '<div class="bmcstat'+(cls?" "+cls:"")+
  '"><div class="v">'+v2+'</div><div class="k">'+k+"</div></div>";}
 var note=(c.hasMin?"Minutes drawn from his "+esc(wlabel||"recent")+
    " games × his per-minute rate":"Drawn from his "+esc(wlabel||"recent")+
    " game values (no minutes/TOI in the data for this league)")+
   (c.of.opp?"; scaled for "+esc(c.of.opp)+" allowance (×"+c.factor.toFixed(2)+")":"")+
   ". Recent games weighted more. Model "+model+"%.";
 return head+'<div class="bmcbody">'+
  '<div class="bmcgrid">'+
   statBox(Math.round(pOver*100)+"%","Over "+fmtLine(p.line),"over")+
   statBox(Math.round(pUnder*100)+"%","Under "+fmtLine(p.line),"under")+
   statBox(fmt(median),"Median")+
   statBox(fmt(mean),"Mean")+
   statBox(fmt(modeVal),"Most common")+
   statBox(fmt(p10)+"–"+fmt(p90),"10th–90th %ile")+
  "</div>"+
  '<div class="bmchistwrap"><div class="bmcline" style="left:'+linePct+
   '%"><span>Line '+fmtLine(p.line)+"</span></div>"+
  '<div class="bmchist">'+bins.map(function(cnt,bi){
   var blo=lo+bi*span/12,bhi=lo+(bi+1)*span/12;
   return '<div class="bmccol"><span class="bmcpct">'+
    (cnt/N*100>=4?Math.round(cnt/N*100)+"%":"")+'</span>'+
    '<div class="bmcbar" style="height:'+Math.max(3,cnt/maxB*100)+
    '%" title="'+fmt(blo)+"–"+fmt(bhi)+": "+mcFmtN(cnt)+' sims ('+
    Math.round(cnt/N*100)+'%)"></div></div>';}).join("")+"</div>"+
  '<div class="bmcaxis"><span>'+fmt(lo)+'</span><span>'+fmt(lo+span/3)+
   '</span><span>'+fmt(lo+2*span/3)+'</span><span>'+fmt(hi)+"</span></div>"+
  '<div class="bchartlab">Simulated '+esc(opt.label)+' outcomes · bar % = share of '+
   mcFmtN(N)+' sims · amber line = '+fmtLine(p.line)+"</div>"+
  '<div class="bmcnote">'+note+"</div>"+
  mcSimsRow(p)+"</div>";
}
var eloCache={};
function eloRatings(lg){
 if(eloCache[lg])return eloCache[lg];
 var logs=(((window.TEAMS_DATA||{}).logs||{})[lg])||{};
 var games={},rows=[];
 Object.keys(logs).forEach(function(team){
  ((logs[team]||{}).rows||[]).forEach(function(r){
   if(num(r.pf)==null||num(r.pa)==null||!r.opp)return;
   var key=[r.d,[team,r.opp].sort().join("|")].join("|");
   if(games[key])return;games[key]=1;
   rows.push({d:r.d,home:r.home?team:r.opp,away:r.home?r.opp:team,
    hs:r.home?r.pf:r.pa,as:r.home?r.pa:r.pf});});});
 rows.sort(function(a,b){return a.d<b.d?-1:1;});
 var R={},K=lg==="NFL"?20:12,homeAdv=lg==="NFL"?48:lg==="NBA"?60:35;
 function get(t){return R[t]==null?1500:R[t];}
 rows.forEach(function(g){
  var eh=get(g.home)+homeAdv,ea=get(g.away);
  var exp=1/(1+Math.pow(10,-(eh-ea)/400));
  var actual=g.hs>g.as?1:g.hs<g.as?0:.5;
  var margin=Math.abs(g.hs-g.as);
  var mult=Math.log(margin+1)*(lg==="NHL"?1.4:1);
  var delta=K*mult*(actual-exp);
  R[g.home]=get(g.home)+delta;R[g.away]=get(g.away)-delta;});
 eloCache[lg]={ratings:R,games:rows.length,homeAdv:homeAdv};
 return eloCache[lg];
}
function eloHtml(lg,team,opp,home){
 var e=eloRatings(lg);if(!e.games)return "";
 var rt=e.ratings[team],ro=opp?e.ratings[opp]:null;
 if(rt==null)return "";
 var html='<div class="bsec">Elo rating</div><div class="bsub">'+esc(team)+
  " Elo <b>"+Math.round(rt)+"</b> (margin-adjusted, home advantage included, "+
  e.games+" games)";
 if(ro!=null&&opp){
  var diff=(rt-ro)+(home?e.homeAdv:-e.homeAdv);
  var winP=Math.round(100/(1+Math.pow(10,-diff/400)));
  var expMargin=diff/(lg==="NFL"?25:lg==="NBA"?28:90);
  html+=" · vs "+esc(opp)+" Elo "+Math.round(ro)+" · Elo win chance "+winP+
   "% · expected margin "+(expMargin>=0?"+":"")+fmt(Math.round(expMargin*10)/10);
 }
 return html+". Display only — it does not change Model % yet.</div>";
}

/* ---------- popups ---------- */
function openModal(html,keepScroll){
 var sheet=$(".bsheet"),top=keepScroll&&sheet?sheet.scrollTop:0,winY=window.scrollY||0;
 if(!$("#modal").classList.contains("open"))modalSavedY=winY;
 if(sheet){sheet.style.transition="";sheet.style.transform="";}
 var bd=$("#modalBackdrop");if(bd)bd.style.opacity="";
 $("#modalBody").innerHTML=html;$("#modal").classList.add("open");
 document.body.classList.add("modal-open");
 if(sheet)sheet.scrollTop=top;
 if(keepScroll&&sheet&&lastAnchor&&Date.now()-lastAnchor.at<2000){
  var aEl=findAnchor(lastAnchor.key);
  if(aEl&&sheet.contains(aEl)){
   var aDelta=aEl.getBoundingClientRect().top-lastAnchor.top;
   if(Math.abs(aDelta)>1)sheet.scrollTop+=aDelta;}
  lastAnchor=null;}
 if(keepScroll){
  /* re-render replaced the tapped control: stop focus/anchoring jumping the
     popup or page back to the top, now and on the next frame */
  if((window.scrollY||0)!==winY)window.scrollTo(0,winY);
  requestAnimationFrame(function(){
   if(!$("#modal").classList.contains("open"))return;
   var sh=$(".bsheet");if(sh&&sh.scrollTop!==top)sh.scrollTop=top;
   if((window.scrollY||0)!==winY)window.scrollTo(0,winY);});
 }}
function closeModal(){mcJobToken++;
 if(modalStack.length){var prev=modalStack.pop();popup=null;
  if(prev.ptw){openPTW(prev.ptw);return;}}
 stopPTWLive();
 $("#modal").classList.remove("open");document.body.classList.remove("modal-open");
 var sheet=$(".bsheet");if(sheet){sheet.style.transition="";sheet.style.transform="";}
 var bd=$("#modalBackdrop");if(bd)bd.style.opacity="";
 popup=null;ptwGame=null;
 if(modalSavedY!=null&&(window.scrollY||0)!==modalSavedY)window.scrollTo(0,modalSavedY);
 modalSavedY=null;
 if(pickerOpen){pickerOpen=false, h2hPickerOpen=false;if(state.view==="shuffle")renderBoard();}}
function pushModalStack(){
 if($("#modal").classList.contains("open")&&ptwGame&&!popup)
  modalStack.push({ptw:ptwGame});}
/* swipe-down to close: drag handle/header, or content scrolled to top */
function bindSheetSwipe(){
 var sheet=$(".bsheet");if(!sheet||sheet.__llSwipe)return;sheet.__llSwipe=true;
 var drag=null,suppressClick=false;
 function interactive(t){return t&&t.closest&&t.closest("button,input,select,textarea,a,[data-close]");}
 function start(x,y,t){
  if(!$("#modal").classList.contains("open"))return;
  var onHead=t&&t.closest&&t.closest(".bgrab,.bsheethead");
  if(interactive(t)&&!t.closest(".bgrab"))return;
  if(!onHead&&sheet.scrollTop>0)return;
  drag={x:x,y:y,t:Date.now(),dy:0,active:false,dead:false};}
 function move(x,y,e){
  if(!drag||drag.dead)return;
  var dy=y-drag.y,dx=x-drag.x;
  if(!drag.active){
   if(Math.abs(dx)>10&&Math.abs(dx)>=Math.abs(dy)){drag.dead=true;return;}
   if(dy<-6){drag.dead=true;return;}
   if(dy<8)return;
   drag.active=true;sheet.style.transition="none";}
  if(e&&e.cancelable)e.preventDefault();
  drag.dy=Math.max(0,dy);
  sheet.style.transform="translate(-50%,"+drag.dy+"px)";
  var bd=$("#modalBackdrop");
  if(bd)bd.style.opacity=String(Math.max(.25,1-drag.dy/320));}
 function end(){
  if(!drag)return;var d=drag;drag=null;
  if(!d.active)return;
  suppressClick=true;setTimeout(function(){suppressClick=false;},350);
  var vel=d.dy/Math.max(1,Date.now()-d.t);
  if(d.dy>110||(d.dy>32&&vel>.5)){
   sheet.style.transition="transform .22s ease-in";
   sheet.style.transform="translate(-50%,110%)";
   setTimeout(function(){closeModal();},200);
  }else{
   sheet.style.transition="transform .25s ease";
   sheet.style.transform="translate(-50%,0)";
   var bd=$("#modalBackdrop");if(bd)bd.style.opacity="";
   setTimeout(function(){sheet.style.transition="";sheet.style.transform="";},260);}}
 sheet.addEventListener("touchstart",function(e){
  if(e.touches.length!==1)return;
  start(e.touches[0].clientX,e.touches[0].clientY,e.target);},{passive:true});
 sheet.addEventListener("touchmove",function(e){
  if(e.touches.length!==1)return;
  move(e.touches[0].clientX,e.touches[0].clientY,e);},{passive:false});
 sheet.addEventListener("touchend",end,{passive:true});
 sheet.addEventListener("touchcancel",end,{passive:true});
 sheet.addEventListener("mousedown",function(e){start(e.clientX,e.clientY,e.target);});
 document.addEventListener("mousemove",function(e){if(drag)move(e.clientX,e.clientY,e);});
 document.addEventListener("mouseup",function(){if(drag)end();});
 sheet.addEventListener("click",function(e){
  if(suppressClick){e.preventDefault();e.stopPropagation();}},true);
}
function dirSwitchHtml(id){return '<div class="bdir" id="'+id+'">'+
 ["All","Over","Under"].map(function(d){return '<button type="button" data-dir="'+d+
 '" aria-pressed="'+(state.dir===d)+'">'+(d==="All"?"All":d.toUpperCase()+"S")+"</button>";}).join("")+"</div>";}
function bindDirSwitch(id,after){$$("#"+id+" button").forEach(function(b){
 b.addEventListener("click",function(){state.dir=b.dataset.dir;state.shown=50;renderBoard();after();});});}

var ptwLiveTimer=null,ptwClockTimer=null;
function stopPTWLive(){
 if(ptwLiveTimer){clearInterval(ptwLiveTimer);ptwLiveTimer=null;}
 if(ptwClockTimer){clearInterval(ptwClockTimer);ptwClockTimer=null;}}
function freshGame(g){
 return (gamesByLeague[state.league]||[]).filter(function(x){
  return String(x.id)===String(g.id);})[0]||g;}
function ptwLiveStatusHtml(g){
 return esc(g.away.abbr)+" "+esc(g.away.score)+" @ "+esc(g.home.abbr)+" "+
  esc(g.home.score)+" \u00b7 "+gameStatus(g);}
/* Clicking a live (or finished) game in the slider shows live stat meters
   for that game's players, like the Live tab, instead of pregame props.
   Upcoming games keep the Players to Watch popup below. */
function openLiveGame(g,keepScroll){
 if(!keepScroll)ptwH2HOpen=false;
 ptwGame=g;var live=g.state==="in";
 var html='<div class="bsheethead"><div><h2>'+(live?"Live stats":"Final stats")+
  '</h2><div class="bsub" id="ptwLiveStatus">'+ptwLiveStatusHtml(g)+
  '</div></div><button type="button" class="bclose" data-close aria-label="Close">\u2715</button></div>'+
  dirSwitchHtml("ptwDir");
 [g.away.abbr,g.home.abbr].forEach(function(tm){
  var groups=groupByPlayer(livePropsFor(g).filter(function(p){return p.team===tm;}));
  groups.forEach(function(props){var box=(liveBox[g.id]||{})[props[0].pid];
   props.sort(function(a,b){return closestScore(b,g,box)-closestScore(a,g,box);});});
  groups.sort(function(a,b){
   return closestScore(b[0],g,(liveBox[g.id]||{})[b[0].pid])-
    closestScore(a[0],g,(liveBox[g.id]||{})[a[0].pid]);});
  html+='<div class="bsec">'+esc(tm)+'</div>'+(groups.length?
   '<div class="bmeters">'+groups.slice(0,15).map(function(props){
    return playerMeterCard(props,g,{});}).join("")+"</div>":
   '<div class="bempty">No props for this team under the current filters.</div>');});
 var meetings=h2hMeetings(state.league,g.away.abbr,g.home.abbr);
 html+=dropSec('id="ptwH2HToggle"',"Head to Head",ptwH2HOpen,meetings.length?
  '<table class="blog"><tr><th>Date</th><th>Matchup</th><th>Score</th><th>Winner</th></tr>'+
  meetings.slice(0,6).map(function(m){
   var winner=m.hs>m.as?m.home:m.as>m.hs?m.away:"Tie";
   return "<tr><td>"+esc(m.d)+"</td><td>"+esc(m.away)+" @ "+esc(m.home)+
    "</td><td>"+esc(m.as)+"\u2013"+esc(m.hs)+'</td><td><b>'+esc(winner)+"</b></td></tr>";}).join("")+
  "</table>":'<div class="bsub">No recent meetings in data.</div>');
 openModal(html,keepScroll);bindDirSwitch("ptwDir",function(){if(ptwGame)openPTW(ptwGame,true);});
 var ph=$("#ptwH2HToggle");if(ph)ph.addEventListener("click",function(){
  ptwH2HOpen=!ptwH2HOpen;openPTW(g,true);});
 stopPTWLive();
 if(!liveBox[g.id])fetchBox(g).then(function(){
  if(ptwGame&&String(ptwGame.id)===String(g.id)&&!popup&&
   $("#modal").classList.contains("open"))openLiveGame(freshGame(g),true);});
 if(live){
  ptwClockTimer=setInterval(function(){
   var el=$("#ptwLiveStatus");
   if(el&&ptwGame&&String(ptwGame.id)===String(g.id))
    el.innerHTML=ptwLiveStatusHtml(freshGame(g));},1000);
  ptwLiveTimer=setInterval(function(){
   if(document.hidden||popup||!ptwGame||String(ptwGame.id)!==String(g.id))return;
   fetchGames(state.league).then(function(){return fetchBox(freshGame(g));})
    .then(function(){
     if(ptwGame&&String(ptwGame.id)===String(g.id)&&!popup&&
      $("#modal").classList.contains("open"))openLiveGame(freshGame(g),true);});
  },30000);
 }
}
function openPTW(g,keepScroll){
 g=freshGame(g);
 if(g.state==="in"||g.state==="post"){openLiveGame(g,keepScroll);return;}
 stopPTWLive();
 if(!keepScroll)ptwH2HOpen=false;
 ptwGame=g;var B=buildLeague(state.league);
 var teams=[g.away.abbr,g.home.abbr];
 var html='<div class="bsheethead"><div><h2>Players to Watch</h2><div class="bsub">'+
  esc(g.away.name||g.away.abbr)+" @ "+esc(g.home.name||g.home.abbr)+" · "+gameStatus(g)+
  '</div></div><button type="button" class="bclose" data-close aria-label="Close">✕</button></div>'+
  dirSwitchHtml("ptwDir");
 teams.forEach(function(tm){
  var list=sbGate(B.props.filter(function(p){return p.team===tm;}));
  list=state.dir==="All"?capUnders(list).slice(0,12):
   list.filter(function(p){return p.dir===state.dir;}).slice(0,12);
  html+='<div class="bsec">'+esc(tm)+'</div>'+(list.length?
   '<div class="bgrid">'+list.map(function(p){return propCard(p);}).join("")+"</div>":
   '<div class="bempty">No props for this team under the current filter.</div>');});
 var meetings=h2hMeetings(state.league,g.away.abbr,g.home.abbr);
 html+=dropSec('id="ptwH2HToggle"',"Head to Head",ptwH2HOpen,meetings.length?
  '<table class="blog"><tr><th>Date</th><th>Matchup</th><th>Score</th><th>Winner</th></tr>'+
  meetings.slice(0,6).map(function(m){
   var winner=m.hs>m.as?m.home:m.as>m.hs?m.away:"Tie";
   return "<tr><td>"+esc(m.d)+"</td><td>"+esc(m.away)+" @ "+esc(m.home)+
    "</td><td>"+esc(m.as)+"–"+esc(m.hs)+'</td><td><b>'+esc(winner)+"</b></td></tr>";}).join("")+
  "</table>":'<div class="bsub">No recent meetings in data.</div>');
 var tp=B.teamProps.filter(function(t){return teams.indexOf(t.team)>=0;});
 tp=state.dir==="All"?capUnders(tp):tp.filter(function(t){return t.dir===state.dir;});
 if(tp.length)html+='<div class="bsec">Team props</div><div class="bgrid">'+
  tp.map(teamCard).join("")+"</div>";
 openModal(html,keepScroll);bindDirSwitch("ptwDir",function(){if(ptwGame)openPTW(ptwGame,true);});
 var ph=$("#ptwH2HToggle");if(ph)ph.addEventListener("click",function(){
  ptwH2HOpen=!ptwH2HOpen;openPTW(g,true);});
}
function statOptions(lg,pid){
 var B=buildLeague(lg),games=B.games(pid),out=[];
 B.defs.forEach(function(sd){
  var vals=valsFor(games,sd.k);if(vals.length<3)return;
  var lp=(B.data.props||[]).filter(function(p){return p.pid===pid&&
   (p.key===sd.k||(p.key==="combo"&&sd.k==="pra"));})[0];
  if(!lp&&vals.every(function(x){return x.v===0;}))return;
  var l10=vals.slice(0,10),l10avg=l10.reduce(function(s,x){return s+x.v;},0)/l10.length;
  out.push({key:sd.k,label:sd.label,line:snapLine(lp?lp.line:Math.floor(l10avg)+.5),vals:vals});});
 return out;
}
function openPlayer(lg,pid,key){
 pushModalStack();
 var B=buildLeague(lg),pl=B.data.players[pid]||{};
 var opts=statOptions(lg,pid);if(!opts.length)return;
 var cur=opts.filter(function(o){return o.key===key;})[0]||opts[0];
 var prop=B.props.filter(function(p){return p.pid===pid&&p.key===cur.key;})[0];
 popup={lg:lg,pid:pid,opts:opts,key:cur.key,line:snapLine(cur.line),baseLine:snapLine(cur.line),win:"long",mcOpen:false,mcN:10000,h2hOpen:false,logOpen:false,
  dir:prop?prop.dir:"Over",name:pl.name||(prop&&prop.name)||pid,
  team:pl.team||(prop&&prop.team)||"",pos:pl.pos||"",img:pl.img||null,
  injury:B.inj[String(pl.name||"").toLowerCase()]||null};
 renderPlayer();
}

function nextOpp(lg,team){
 var gs=(gamesByLeague[lg]||[]).filter(function(g){
  return g.state!=="post"&&(g.away.abbr===team||g.home.abbr===team);});
 gs.sort(function(x,y){return new Date(x.date)-new Date(y.date);});
 if(!gs.length)return null;
 return gs[0].away.abbr===team?gs[0].home.abbr:gs[0].away.abbr;
}
function vsOppHtml(p,opt,a,over){
 var opp=nextOpp(p.lg,p.team);
 if(!opp)return dropSec('id="h2hToggle"',"Head to Head",p.h2hOpen,
  '<div class="bsub">No upcoming opponent in the slate for '+esc(p.team)+'.</div>');
 var meets=opt.vals.filter(function(x){
  return String(x.g.opp||"").replace(/^(vs|@)\s*/,"")===opp;});
 var title='Head to Head vs '+esc(opp);
 if(!meets.length)return dropSec('id="h2hToggle"',title,p.h2hOpen,
  '<div class="bsub">No meetings vs '+esc(opp)+' in the data.</div>');
 var avg=meets.reduce(function(s,x){return s+x.v;},0)/meets.length;
 var hits=meets.filter(function(x){return over?x.v>=p.line:x.v<=p.line;}).length;
 return dropSec('id="h2hToggle"',title,p.h2hOpen,'<div class="bsub">'+meets.length+" meeting(s) · H2H avg "+fmt(avg)+" "+
  esc(opt.label)+" · "+p.dir+" "+fmtLine(p.line)+" hit "+hits+"/"+meets.length+
  " ("+Math.round(100*hits/meets.length)+"%)</div>"+
  '<table class="blog"><tr><th>Date</th><th>Opp</th><th>'+esc(opt.label)+
  "</th><th>At "+fmtLine(p.line)+"</th></tr>"+
  meets.map(function(x){var hit=over?x.v>=p.line:x.v<=p.line;
   return "<tr><td>"+esc(x.g.d)+"</td><td>"+esc(x.g.opp)+'</td><td class="'+
    (hit?"hit":"miss")+'">'+fmt(x.v)+"</td><td>"+(x.v===p.line?p.dir:x.v>p.line?"Over":"Under")+
    (x.season==="prev"?" · prev season":"")+"</td></tr>";}).join("")+"</table>");
}
var popChipScroll=null;
function renderPlayer(keepScroll){
 var oldRow=$("#popStatChips");
 if(oldRow)popChipScroll=oldRow.scrollLeft;
 if(!keepScroll)popChipScroll=null;
 var p=popup,opt=p.opts.filter(function(o){return o.key===p.key;})[0];
 var a=analyze(p.lg,opt.vals,p.line,p.key),over=p.dir==="Over";
 var model=Math.round(over?a.pOver:a.pUnder);
 p.line=snapLine(p.line);p.baseLine=snapLine(p.baseLine);
 var step=.5,changed=p.line!==p.baseLine;
 var wvals=winVals(opt.vals,p.win),wlabel=winLabel(p.lg,p.win,false);
 var chart=(p.win==="long"?opt.vals.slice(0,20):wvals).slice().reverse();
 var maxV=Math.max.apply(null,chart.map(function(x){return x.v;}).concat([p.line,1]));
 var linePct=Math.min(100,p.line/maxV*100);
 var html='<div class="bsheethead">'+avHtml(p.img,p.name)+'<div><h2>'+esc(p.name)+
  (p.injury?'<span class="binj">'+esc(p.injury)+'</span>':"")+'</h2><div class="bsub">'+
  esc(p.team)+" · "+esc(p.pos)+'</div></div>'+
  '<button type="button" class="bclose" data-close aria-label="Close">✕</button></div>'+
  '<div class="bmodel"><span class="pct" style="font-size:30px">'+model+'%</span>'+
  '<span class="lab">Model · '+p.dir+" "+fmtLine(p.line)+" "+esc(opt.label)+"</span>"+
  (function(){var st=0;for(var j=0;j<wvals.length;j++){if(over?wvals[j].v>=p.line:wvals[j].v<=p.line)st++;else break;}
   return st>=2?'<span class="bstreak">Streak '+st+"</span>":"";})()+"</div>"+
  '<div class="bstep"><div class="bdir" id="popDir">'+
   ["Over","Under"].map(function(d){return '<button type="button" data-dir="'+d+
   '" aria-pressed="'+(p.dir===d)+'">'+d.toUpperCase()+"</button>";}).join("")+"</div>"+
   '<button type="button" class="bstepbtn" id="lineDown" aria-label="Lower line">−</button>'+
   '<span class="blinewrap"><input class="blineinput" id="lineInput" type="number" step="0.5" min="0.5" value="'+fmtLine(p.line)+'" aria-label="Your line">'+
   (changed?'<span class="byour">Your line</span>':"")+'</span>'+
   '<button type="button" class="bstepbtn" id="lineUp" aria-label="Raise line">+</button>'+
   '<button type="button" class="breset'+(changed?"":" breset-off")+'" id="lineReset"'+(changed?"":' disabled aria-hidden="true" tabindex="-1"')+'>Reset</button>'+
  "</div>"+
  '<div class="bchips bchiprow" id="popStatChips"><span class="bstatlab">Stat</span>'+p.opts.map(function(o){
   return '<button type="button" class="bchip" data-stat="'+esc(o.key)+
   '" aria-pressed="'+(o.key===p.key)+'">'+esc(o.label)+"</button>";}).join("")+"</div>"+
  winChipsHtml(p.lg,p.win,false)+
  winSummary(wvals,p.line,over,p.dir,wlabel,opt.label)+
  '<div class="bstatgrid">'+
   [["L5",a.rate(5,over)],["L10",a.rate(10,over)],["L20",a.rate(20,over)],
    ["Season",a.seasonRate(over)],["L"+cap(p.lg),a.rate(cap(p.lg),over)]].map(function(r){
    return '<div class="bstat"><div class="v">'+(r[1]==null?"—":r[1]+"%")+
     '</div><div class="k">'+r[0]+"</div></div>";}).join("")+
   '<div class="bstat"><div class="v">'+fmt(a.proj)+'</div><div class="k">Proj avg</div></div>'+
   '<div class="bstat"><div class="v">'+fmt(a.seasonAvg)+'</div><div class="k">Season avg</div></div>'+
   '<div class="bstat"><div class="v">'+fmt(a.longAvg)+'</div><div class="k">Long avg</div></div></div>'+
  '<div class="bchart"><div class="bchartline" style="bottom:calc(6px + '+linePct+'% * .78)"></div>'+
   chart.map(function(x){var hit=over?x.v>=p.line:x.v<=p.line;
    return '<div class="bbar'+(hit?" hit":"")+'" style="height:'+
     Math.max(4,x.v/maxV*100)+'%" title="'+esc(x.g.d)+" "+esc(x.g.opp)+": "+fmt(x.v)+'"></div>';}).join("")+
  '</div><div class="bchartlab">'+esc(wlabel)+' · last '+chart.length+' games (oldest → newest) · dashed line = '+fmtLine(p.line)+"</div>"+
  vsOppHtml(p,opt,a,over)+monteCarloHtml(p,opt,model,wvals,wlabel)+
  dropSec('id="logToggle"','Game log · '+esc(wlabel),p.logOpen,'<table class="blog"><tr><th>Date</th><th>Opp</th><th>'+esc(opt.label)+"</th><th></th></tr>"+
   (p.win==="long"?opt.vals.slice(0,20):wvals).map(function(x){var hit=over?x.v>=p.line:x.v<=p.line;
    return "<tr><td>"+esc(x.g.d)+"</td><td>"+esc(x.g.opp)+'</td><td class="'+(hit?"hit":"miss")+'">'+
     fmt(x.v)+"</td><td>"+(x.season==="prev"?"prev season":"")+"</td></tr>";}).join("")+"</table>");
 openModal(html,keepScroll);
 $$("#popStatChips .bchip").forEach(function(b){b.addEventListener("click",function(){
  var o=p.opts.filter(function(x){return x.key===b.dataset.stat;})[0];
  p.key=o.key;p.line=snapLine(o.line);p.baseLine=snapLine(o.line);p.mcOpen=false;p.h2hOpen=false;p.logOpen=false;renderPlayer(true);});});
 $$("#popDir button").forEach(function(b){b.addEventListener("click",function(){
  p.dir=b.dataset.dir;renderPlayer(true);});});
 $("#lineDown").addEventListener("click",function(){p.line=snapLine(p.line-step);renderPlayer(true);});
 $("#lineUp").addEventListener("click",function(){p.line=snapLine(p.line+step);renderPlayer(true);});
 $("#lineInput").addEventListener("change",function(e){
  var v=parseFloat(e.target.value);if(isFinite(v))p.line=snapLine(v);renderPlayer(true);});
 var rs=$("#lineReset");if(rs)rs.addEventListener("click",function(){p.line=p.baseLine;renderPlayer(true);});
 $$("#winChips .bchip").forEach(function(b){b.addEventListener("click",function(){
  p.win=b.dataset.win;renderPlayer(true);});});
 var mcT=$("#mcToggle");if(mcT)mcT.addEventListener("click",function(){
  p.mcOpen=!p.mcOpen;renderPlayer(true);});
 $$("#mcSims .bchip").forEach(function(b){b.addEventListener("click",function(){
  p.mcN=parseInt(b.dataset.mcn,10);renderPlayer(true);});});
 var hT=$("#h2hToggle");if(hT)hT.addEventListener("click",function(){
  p.h2hOpen=!p.h2hOpen;renderPlayer(true);});
 var lT=$("#logToggle");if(lT)lT.addEventListener("click",function(){
  p.logOpen=!p.logOpen;renderPlayer(true);});
 var selChip=$('#popStatChips .bchip[aria-pressed="true"]'),chipRow=$("#popStatChips");
 if(chipRow){
  if(keepScroll&&popChipScroll!=null)chipRow.scrollLeft=popChipScroll;
  else if(selChip)chipRow.scrollLeft=Math.max(0,selChip.offsetLeft-70);
  popChipScroll=chipRow.scrollLeft;}
}

function teamH2HHtml(lg,team,list){
 var opp=(list[0]&&list[0].opp)||nextOpp(lg,team);
 if(!opp)return "";
 var meetings=h2hMeetings(lg,team,opp);
 return dropSec('id="teamH2HToggle"','Head to Head vs '+esc(opp),teamH2HOpen,meetings.length?
  '<table class="blog"><tr><th>Date</th><th>Matchup</th><th>Score</th><th>Winner</th></tr>'+
  meetings.slice(0,6).map(function(m){
   var winner=m.hs>m.as?m.home:m.as>m.hs?m.away:"Tie";
   return "<tr><td>"+esc(m.d)+"</td><td>"+esc(m.away)+" @ "+esc(m.home)+
    "</td><td>"+esc(m.as)+"–"+esc(m.hs)+'</td><td><b>'+esc(winner)+"</b></td></tr>";}).join("")+
  "</table>":'<div class="bsub">No recent meetings in data.</div>');
}
var teamWin="10";
function openTeam(lg,team,keepScroll){
 if(!keepScroll){pushModalStack();teamH2HOpen=false;teamLogOpen={};}
 var B=buildLeague(lg);
 var list=B.teamProps.filter(function(t){return t.team===team;});
 var shown=state.dir==="All"?capUnders(list):list.filter(function(t){return t.dir===state.dir;});
 var name=(list[0]&&list[0].teamName)||team;
 var html='<div class="bsheethead"><span class="bav">'+esc(team)+'</span><div><h2>'+esc(name)+
  '</h2><div class="bsub">Team props · '+esc(winLabel(lg,teamWin,true))+' games shown</div></div>'+
  '<button type="button" class="bclose" data-close aria-label="Close">✕</button></div>'+
  dirSwitchHtml("teamDir")+winChipsHtml(lg,teamWin,true)+teamH2HHtml(lg,team,list)+
  eloHtml(lg,team,(list[0]&&list[0].opp)||nextOpp(lg,team),list[0]&&list[0].home)+
  (shown.length?shown.map(function(t){
   var wv=winVals(t.vals||[],teamWin),over=t.dir==="Over";
   var wrows=teamWin==="season"?(t.rowsAll||t.rows):(t.rowsAll||t.rows).slice(0,parseInt(teamWin,10));
   var rec={dir:t.dir,line:t.line,recent:wv.map(function(x){return x.v;})};
   return '<div class="bsec">'+esc(t.statLabel)+" — "+t.dir+" "+fmtLine(t.line)+
    ' · Model '+t.model+'%</div>'+ratesHtml(t)+
    winSummary(wv,t.line,over,t.dir,winLabel(lg,teamWin,true),t.statLabel)+
    '<div class="brecent" style="margin-top:5px">'+esc(winLabel(lg,teamWin,true))+": "+recentHtml(rec)+"</div>"+
    dropSec('data-teamlog="'+esc(t.statLabel+"|"+t.dir)+'"',
     'Game log · '+esc(winLabel(lg,teamWin,true)),teamLogOpen[t.statLabel+"|"+t.dir],
     '<table class="blog"><tr><th>Date</th><th>Opp</th><th>PF</th><th>PA</th></tr>'+
     wrows.map(function(r){return "<tr><td>"+esc(r.d)+"</td><td>"+(r.home?"vs ":"@ ")+
      esc(r.opp)+"</td><td>"+fmt(r.pf)+"</td><td>"+fmt(r.pa)+"</td></tr>";}).join("")+"</table>");
  }).join(""):'<div class="bempty">No team props under the current filter.</div>');
 openModal(html,keepScroll);bindDirSwitch("teamDir",function(){openTeam(lg,team,true);});
 $$("#winChips .bchip").forEach(function(b){b.addEventListener("click",function(){
  teamWin=b.dataset.win;openTeam(lg,team,true);});});
 var th=$("#teamH2HToggle");if(th)th.addEventListener("click",function(){
  teamH2HOpen=!teamH2HOpen;openTeam(lg,team,true);});
 $$("[data-teamlog]").forEach(function(b){b.addEventListener("click",function(){
  var k=b.dataset.teamlog;teamLogOpen[k]=!teamLogOpen[k];openTeam(lg,team,true);});});
}


/* ---------- Live page: player stat meters ---------- */
var liveBox={},liveTimer=null,liveSort="game",liveShown={},liveUpdated=null,liveErr="",liveOpen={},liveFoldOpen={},liveGameOpen={};
function parseClock(c){var m=String(c||"").match(/(\d+):(\d+)/);
 return m?parseInt(m[1],10)*60+parseInt(m[2],10):null;}
function elapsedFrac(lg,g){
 var perMin=lg==="NBA"?12:lg==="NHL"?20:15,totalPer=lg==="NHL"?3:4;
 var period=g.period||1,remain=parseClock(g.clock);
 if(g.state==="post")return 1;
 if(remain==null)return Math.min(1,(period-1)/totalPer);
 var elapsed=((Math.min(period,totalPer)-1)*perMin+(perMin-remain/60));
 return Math.max(.02,Math.min(1,elapsed/(perMin*totalPer)));
}
function typicalMinutes(lg,pid){
 var logs=buildLeague(lg).games(pid).filter(function(x){return x.season==="cur";}).slice(0,10);
 var mins=logs.map(function(x){return num(x.s.minutes);}).filter(function(v){return v!=null&&v>0;});
 if(!mins.length)return lg==="NBA"?30:null;
 mins.sort(function(a,b){return a-b;});
 return mins[Math.floor(mins.length/2)];
}
function paceFor(lg,p,cur,box,g){
 if(cur==null)return null;
 var frac=elapsedFrac(lg,g);
 if(lg==="NBA"){
  var played=box&&box.minutes!=null?box.minutes:null,typ=typicalMinutes(lg,p.pid)||30;
  if(played==null||played<1)return null;
  var proj=cur/played*typ,w=Math.min(1,played/(.35*typ));
  return cur+(proj-cur)*w;
 }
 if(lg==="NHL"&&p.key!=="saves"){
  var toi=box&&box.toi!=null?box.toi:null;
  var typToi=(p.pos==="D"?22:16);
  if(toi==null||toi<1)return null;
  var proj2=cur/toi*typToi,w2=Math.min(1,toi/(.35*typToi));
  return cur+(proj2-cur)*w2;
 }
 /* NFL + NHL goalie saves: game-clock pace, dampened early */
 if(frac<.08)return null;
 var proj3=cur/frac,w3=Math.min(1,frac/.35);
 return cur+(proj3-cur)*w3;
}
function liveStatus(p,cur,final){
 if(cur==null)return {cls:"pending",label:"—"};
 if(p.dir==="Over")return cur>=p.line?{cls:"cashed",label:"✓ Cashed"}:
  final?{cls:"busted",label:"✗ Short"}:{cls:"pending",label:fmt(p.line-cur)+" to go"};
 return cur>p.line?{cls:"busted",label:"✗ Busted"}:
  final?{cls:"cashed",label:"✓ Cashed"}:{cls:"holding",label:"Holding under"};
}
/* Meter geometry: the bar is progress TO the line, so the white tick sits
   at the bar's end (100%) and the fill reaches it exactly when the line is
   hit — Over at/above the line = full green, Under past the line = full
   red, Under holding = proportional amber, final Under cashed = full.
   Pace marker is pace/line, capped at the tick. */
function meterGeom(p,cur,pace,final){
 var line=p.line||0;
 var fill=0;
 if(cur!=null&&isFinite(cur)&&line>0){
  if(p.dir==="Over")fill=Math.min(100,cur/line*100);
  else if(cur>line||final)fill=100;
  else fill=Math.min(100,cur/line*100);
 }
 var pacePct=(pace==null||!isFinite(pace)||line<=0)?null:Math.max(0,Math.min(100,pace/line*100));
 return {fill:fill,pacePct:pacePct};
}
function paceChip(p,cur,pace,g){
 var st=liveStatus(p,cur,g.state==="post");
 if(st.cls==="cashed")return '<span class="bchipstat good">✓ Cashed</span>';
 if(st.cls==="busted")return '<span class="bchipstat bad">✗ Busted</span>';
 if(p.dir==="Under"){
  var danger=pace!=null?pace>p.line:(cur!=null&&cur/p.line>elapsedFrac(state.league,g)+.25);
  return danger?'<span class="bchipstat bad">▼ In danger</span>':
   '<span class="bchipstat good">▲ Holding</span>';
 }
 var on=pace!=null?pace>=p.line:(cur!=null&&cur/p.line>=elapsedFrac(state.league,g));
 return on?'<span class="bchipstat good">▲ On pace</span>':
  '<span class="bchipstat bad">▼ Behind pace</span>';
}
function statSubRow(p,g,box,highlight){
 var cur=box?box.vals[p.key]:null;if(cur===undefined)cur=null;
 var pace=paceFor(state.league,p,cur,box,g);
 var st=liveStatus(p,cur,g.state==="post");
 var mg=meterGeom(p,cur,pace,g.state==="post");
 var fill=mg.fill,pacePct=mg.pacePct;
 var paceGood=pace!=null&&(p.dir==="Over"?pace>=p.line:pace<=p.line);
 var pctLine=cur==null||!p.line?null:Math.round(cur/p.line*100);
 return '<button type="button" class="bsubrow '+st.cls+(highlight?" hl":"")+'" data-prop="'+
  esc(p.league)+"|"+esc(p.pid)+"|"+esc(p.key)+'">'+
  '<span class="bsubtop"><span class="bsublab">'+p.dir+" "+fmtLine(p.line)+" "+esc(p.stat)+
  '</span>'+paceChip(p,cur,pace,g)+
  '<span class="bcur">'+(cur==null?"—":fmt(cur))+'</span></span>'+
  '<span class="bbarwrap"><span class="bfill" style="width:'+fill+'%"></span>'+
  '<span class="btick" style="left:calc(100% - 2px)"></span>'+
  (pacePct!=null?'<span class="bpacemark '+(paceGood?"good":"bad")+'" style="left:clamp(6px,'+pacePct+'%,calc(100% - 6px))"></span>':"")+
  '</span><span class="bmeterlab"><span class="bstatus">'+st.label+'</span>'+
  (pctLine!=null?'<span>'+pctLine+'% of line</span>':"")+
  (pace!=null?'<span class="bpace '+(paceGood?"good":"bad")+'">on pace for '+fmt(Math.round(pace*10)/10)+"</span>":"")+
  '<span>Model '+p.model+'%</span></span></button>';
}
function groupByPlayer(list){
 var order=[],by={};
 list.forEach(function(p){if(!by[p.pid]){by[p.pid]=[];order.push(p.pid);}by[p.pid].push(p);});
 return order.map(function(pid){return by[pid];});
}
function playerMeterCard(props,g,opts){
 opts=opts||{};var p0=props[0],box=(liveBox[g.id]||{})[p0.pid];
 var key=state.league+"|"+g.id+"|"+p0.pid;
 var open=liveOpen[key]!=null?liveOpen[key]:!!opts.defaultOpen;
 var best=props[0],bcur=box?box.vals[best.key]:null;if(bcur===undefined)bcur=null;
 var bpace=paceFor(state.league,best,bcur,box,g);
 var bfill=meterGeom(best,bcur,bpace,g.state==="post").fill;
 var bst=liveStatus(best,bcur,g.state==="post");
 var bpct=bcur==null||!best.line?null:Math.round(bcur/best.line*100);
 var head='<button type="button" class="bliveplayerhead" data-livehead="'+esc(key)+
  '" aria-expanded="'+open+'">'+avHtml(p0.img,p0.name)+
  '<span class="bheadmeta"><span class="bname">'+esc(p0.name)+
  (p0.injury?'<span class="binj">'+esc(p0.injury)+'</span>':"")+'</span><br><span class="bsub">'+
  esc(p0.team)+
  (box&&box.minutes!=null?" · "+fmt(box.minutes)+" min":"")+
  (box&&box.toi!=null?" · "+fmt(box.toi)+" TOI":"")+
  (opts.showMatchup?" · "+esc(g.away.abbr)+" @ "+esc(g.home.abbr)+" · "+gameStatus(g):"")+
  '</span><span class="bsub bbestline">'+best.dir+" "+fmtLine(best.line)+" "+esc(best.stat)+
  " · "+(bcur==null?"—":fmt(bcur))+(bpct!=null?" ("+bpct+"% of line)":"")+'</span>'+
  '<span class="bbarwrap bminimeter '+bst.cls+'"><span class="bfill" style="width:'+bfill+'%"></span>'+
  '<span class="btick" style="left:calc(100% - 2px)"></span></span></span>'+
  paceChip(best,bcur,bpace,g)+
  '<span class="bchev'+(open?" open":"")+'" aria-hidden="true">▾</span></button>';
 if(!open)return '<div class="bmeter">'+head+"</div>";
 var rows=props.map(function(p,i){return statSubRow(p,g,box,i===0);}).join("");
 return '<div class="bmeter">'+head+rows+"</div>";
}
function closestScore(p,g,box){
 var cur=box?box.vals[p.key]:null;
 if(cur==null)return -9;
 var done=(p.dir==="Over"&&cur>=p.line)||(p.dir==="Under"&&cur>p.line);
 if(done)return -10;
 var prog=p.line?cur/p.line:0,exp=elapsedFrac(state.league,g);
 return p.dir==="Over"?(prog-exp):(exp-prog*.5);
}
function parseBox(lg,j){
 var out={};
 ((j.boxscore||{}).players||[]).forEach(function(t){
  (t.statistics||[]).forEach(function(s){
   var keys=s.keys||[];
   (s.athletes||[]).forEach(function(a){
    var id=String((a.athlete||{}).id||"");if(!id)return;
    if(!out[id])out[id]={vals:{},minutes:null,toi:null};
    keys.forEach(function(k,i){
     var raw=(a.stats||[])[i];if(raw==null)return;
     var key=k==="rebounds"?"totalRebounds":
       k==="threePointFieldGoalsMade-threePointFieldGoalsAttempted"?"threePointersMade":
       k==="saves"||k==="SV"?"saves":k;
     var v=key==="threePointersMade"?parseFloat(String(raw).split("-")[0]):parseFloat(raw);
     if(isFinite(v))out[id].vals[key]=v;
     if(k==="minutes"&&isFinite(parseFloat(raw)))out[id].minutes=parseFloat(raw);
     if(k==="timeOnIce"){var sec=parseClock(raw);if(sec!=null)out[id].toi=sec/60;}
    });
    var v=out[id].vals;
    if(lg==="NHL"&&v.goals!=null&&v.assists!=null)v.points=v.goals+v.assists;
    if(lg==="NBA"&&v.points!=null&&v.totalRebounds!=null&&v.assists!=null){
     v.pra=v.points+v.totalRebounds+v.assists;v.pr=v.points+v.totalRebounds;
     v.pa=v.points+v.assists;v.ra=v.totalRebounds+v.assists;}
   });});});
 return out;
}
function fetchBox(g){
 return fetch("https://site.api.espn.com/apis/site/v2/sports/"+ESPN[state.league]+
  "/summary?event="+encodeURIComponent(g.id))
  .then(function(r){if(!r.ok)throw new Error(r.status);return r.json();})
  .then(function(j){liveBox[g.id]=parseBox(state.league,j);liveErr="";})
  .catch(function(){liveErr="Live boxscore couldn't load — showing last known totals.";});
}
function livePropsFor(g){
 var B=buildLeague(state.league),teams=[g.away.abbr,g.home.abbr];
 var list=sbGate(seasonFilter(modelFilter(B.props))).filter(function(p){return teams.indexOf(p.team)>=0;});
 list=searchFilter(statFilter(list));
 list=state.dir==="All"?capUnders(list):list.filter(function(p){return p.dir===state.dir;});
 return list;
}
function renderLive(el){
 var gs=sortGames(gamesByLeague[state.league]||[]);
 var live=gs.filter(function(g){return g.state==="in";});
 var h2hIds=Object.keys(state.h2h).filter(function(id){
  return state.h2h[id].league===state.league;});
 if(h2hIds.length)live=live.filter(function(g){return h2hIds.indexOf(String(g.id))>=0;});
 var finals=gs.filter(function(g){return g.state==="post";});
 var upcoming=gs.filter(function(g){return g.state==="pre";});
 var html='<div class="blivebar"><div class="bdir" id="liveSort" style="margin:0;flex:1 1 240px">'+
  [["game","By game"],["closest","Closest to cashing"]].map(function(o){
   return '<button type="button" data-livesort="'+o[0]+'" aria-pressed="'+(liveSort===o[0])+'">'+o[1]+"</button>";}).join("")+
  '</div><button type="button" class="bchip" id="liveRefresh">↻ Refresh</button>'+
  '<span class="bsub" id="liveStamp">'+(liveUpdated?"Updated "+liveUpdated:"")+"</span></div>";
 if(liveErr)html+='<div class="bsub" style="margin-bottom:8px">'+esc(liveErr)+"</div>";
 if(!live.length){
  html+='<div class="bempty">No '+state.league+' games live right now.</div>';
  if(upcoming.length)html+='<div class="bsec">Coming up</div>'+upcoming.map(function(g){
   return '<div class="bsub" style="white-space:normal;padding:3px 0">'+esc(g.away.abbr)+
    " @ "+esc(g.home.abbr)+" · "+gameStatus(g)+"</div>";}).join("");
 }else if(liveSort==="closest"){
  var groups=[];
  live.forEach(function(g){
   groupByPlayer(livePropsFor(g)).forEach(function(props){
    var box=(liveBox[g.id]||{})[props[0].pid];
    props.sort(function(a,b){return closestScore(b,g,box)-closestScore(a,g,box);});
    groups.push({props:props,g:g,score:closestScore(props[0],g,box),
     done:props.every(function(p){var c=box?box.vals[p.key]:null;
      return c!=null&&((p.dir==="Over"&&c>=p.line)||(p.dir==="Under"&&c>p.line));})});
   });});
  groups.sort(function(a,b){return (a.done?1:0)-(b.done?1:0)||b.score-a.score;});
  var open=groups.filter(function(r){return !r.done;}),done=groups.filter(function(r){return r.done;});
  html+='<div class="bsec">Closest to cashing</div><div class="bmeters">'+
   open.slice(0,30).map(function(r,i){
    return playerMeterCard(r.props,r.g,{showMatchup:true});}).join("")+"</div>";
  if(done.length)html+='<details class="bmethod" id="cashedFold"'+(liveFoldOpen.cashed?" open":"")+'><summary>Cashed / busted ('+done.length+
   ')</summary><div class="bmeters">'+done.map(function(r){
    return playerMeterCard(r.props,r.g,{showMatchup:true});}).join("")+"</div></details>";
 }else{
  var topKeys={};
  live.forEach(function(g){groupByPlayer(livePropsFor(g)).forEach(function(props){
   var box=(liveBox[g.id]||{})[props[0].pid];
   props.sort(function(a,b){return closestScore(b,g,box)-closestScore(a,g,box);});
   topKeys[state.league+"|"+g.id+"|"+props[0].pid]=
    closestScore(props[0],g,box);});});
  var topSet={};
  Object.keys(topKeys).sort(function(a,b){return topKeys[b]-topKeys[a];})
   .slice(0,3).forEach(function(k){topSet[k]=true;});
  topKeys=topSet;
  live.forEach(function(g){
   var gkey=state.league+"|"+g.id,gopen=!!liveGameOpen[gkey];
   html+='<button type="button" class="blivehead blivegamehead" data-livegame="'+esc(gkey)+
    '" aria-expanded="'+gopen+'"><span class="livepulse"></span><b>'+
    esc(g.away.abbr)+" "+esc(g.away.score)+" @ "+esc(g.home.abbr)+" "+esc(g.home.score)+
    '</b><span class="bsub">'+gameStatus(g)+'</span>'+
    '<span class="bchev'+(gopen?" open":"")+'" aria-hidden="true">\u25be</span></button>';
   if(!gopen)return; /* auto-closed: players hidden until the bar is tapped */
   var list=groupByPlayer(livePropsFor(g)),capN=liveShown[g.id]||12;
   html+=(list.length?'<div class="bmeters">'+list.slice(0,capN).map(function(props){
return playerMeterCard(props,g,{});}).join("")+"</div>"+
     (list.length>capN?'<button type="button" class="bmore" data-livemore="'+esc(g.id)+
      '">Show more ('+(list.length-capN)+' more)</button>':""):
     '<div class="bempty">No props for this game under the current filters.</div>');
  });
 }
 if(finals.length)html+='<details class="bmethod" id="finalsFold"'+(liveFoldOpen.finals?" open":"")+'><summary>Finals today ('+
  finals.length+')</summary>'+finals.map(function(g){
   return '<div class="blivehead"><b>'+esc(g.away.abbr)+" "+esc(g.away.score)+" @ "+
    esc(g.home.abbr)+" "+esc(g.home.score)+'</b><span class="bsub">'+gameStatus(g)+"</span></div>"+
    '<div class="bmeters" data-finalmeters="'+esc(g.id)+'">'+
    (liveBox[g.id]?groupByPlayer(livePropsFor(g)).slice(0,12).map(function(props){
      return playerMeterCard(props,g,{});}).join(""):
     '<div class="bsub">Open to load final totals…</div>')+"</div>";}).join("")+"</details>";
 el.innerHTML=html;
 $$("#liveSort button",el).forEach(function(b){b.addEventListener("click",function(){
  liveSort=b.dataset.livesort;renderBoard();});});
 var rf=$("#liveRefresh",el);if(rf)rf.addEventListener("click",function(){refreshLive(true);});
 $$("[data-livemore]",el).forEach(function(b){b.addEventListener("click",function(){
  liveShown[b.dataset.livemore]=(liveShown[b.dataset.livemore]||12)+12;renderBoard();});});
 var cf=$("#cashedFold",el);
 if(cf)cf.addEventListener("toggle",function(){liveFoldOpen.cashed=cf.open;});
 var ff=$("#finalsFold",el);
 if(ff)ff.addEventListener("toggle",function(){
  liveFoldOpen.finals=ff.open;
  if(!ff.open)return;
  finals.forEach(function(g){if(!liveBox[g.id])fetchBox(g).then(function(){
   if(state.view==="live")renderBoard();});});});
}
function refreshLive(manual){
 fetchGames(state.league).then(function(){
 var live=(gamesByLeague[state.league]||[]).filter(function(g){return g.state==="in";});
 var jobs=[];
 live.forEach(function(g){jobs.push(fetchBox(g));});
 return Promise.all(jobs);}).then(function(){
  liveUpdated=new Date().toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",second:"2-digit"});
  if(state.view==="live")renderBoard();
  scheduleLivePoll();
 });
}
function scheduleLivePoll(){
 if(liveTimer)clearTimeout(liveTimer);
 if(state.view!=="live")return;
 var anyLive=(gamesByLeague[state.league]||[]).some(function(g){return g.state==="in";});
 if(!anyLive)return;
 liveTimer=setTimeout(function(){
  if(document.hidden){scheduleLivePoll();return;}
  refreshLive(false);},30000);
}
function updateLiveDot(){
 var dot=$("#liveDot");if(!dot)return;
 var any=Object.keys(gamesByLeague).some(function(lg){
  return (gamesByLeague[lg]||[]).some(function(g){return g.state==="in";});});
 dot.hidden=!any;
}

/* ---------- init ---------- */
function setLeague(lg){state.league=lg;state.shown=50;
 $$("[data-league]").forEach(function(b){var on=b.dataset.league===lg;
  b.setAttribute("aria-pressed",on?"true":"false");b.classList.toggle("green",on);});
 renderBoard();renderGames();fetchGames(lg);if(state.view==="live")refreshLive(false);}
document.addEventListener("DOMContentLoaded",function(){
 if(window.__llBoardInit)return;window.__llBoardInit=true;
 if(window.__IMG&&window.__IMG.logo){var im=$("#brandLogo");if(im)im.src=window.__IMG.logo;}
 setTimeout(loadDeferred,5000); /* ads/GA even if data stalls */
 $$("[data-league]").forEach(function(b){b.addEventListener("click",function(){setLeague(b.dataset.league);});});
 $$(".bnav button").forEach(function(b){b.addEventListener("click",function(){
  state.view=b.dataset.view;state.shown=50;
  if(state.view==="live")liveGameOpen={}; /* game dropdowns auto-closed on opening Live */
  renderBoard();
  if(state.view==="live")refreshLive(false);else scheduleLivePoll();});});
 document.addEventListener("visibilitychange",function(){
  if(document.hidden)return;
  fetchGames(state.league);
  if(state.view==="live")refreshLive(false);});
 window.addEventListener("focus",function(){fetchGames(state.league);});
 $$("#dirFilter button").forEach(function(b){b.addEventListener("click",function(){
  state.dir=b.dataset.dir;state.shown=50;renderBoard();});});
 var foldBtn=$("#foldBtn"),foldBody=$("#foldBody");
 foldBtn.addEventListener("click",function(){var open=foldBody.hidden;
  foldBody.hidden=!open;foldBtn.setAttribute("aria-expanded",open?"true":"false");});
 $("#searchInput").addEventListener("input",function(e){
  state.search=e.target.value.trim();state.shown=50;renderBoard();});
 $("#showMore").addEventListener("click",function(){state.shown+=50;renderBoard();});
 var hb=$("#h2hBtn");if(hb)hb.addEventListener("click",openH2HPicker);
 document.addEventListener("click",function(e){
  var sf=e.target.closest?e.target.closest("#shuffleFiltersBtn"):null;
  if(sf){var nowT=Date.now();
   if(window.__llSfToggle&&nowT-window.__llSfToggle<150)return;
   window.__llSfToggle=nowT;
   state.shuffle.filtersOpen=!state.shuffle.filtersOpen;
   try{sessionStorage.setItem("ll_shuffle_filters",state.shuffle.filtersOpen?"1":"0");}catch(err){}
   renderBoard();return;}
  var gbtn=e.target.closest?e.target.closest("[data-livegame]"):null;
  if(gbtn){var gk=gbtn.dataset.livegame;
   liveGameOpen[gk]=!liveGameOpen[gk];renderBoard();return;}
  var lh=e.target.closest?e.target.closest("[data-livehead]"):null;
  if(lh){var k=lh.dataset.livehead,wasOpen=lh.getAttribute("aria-expanded")==="true";
   liveOpen={};if(!wasOpen)liveOpen[k]=true; /* accordion: one open at a time */
   renderBoard();
   /* inside the live-game popup, re-render the sheet too so the tap
      expands immediately instead of waiting for the next poll */
   if(ptwGame&&!popup&&$("#modal").classList.contains("open"))
    openPTW(ptwGame,true);
   return;}
  var pc=e.target.closest?e.target.closest("[data-prop]"):null;
  if(pc){var parts=pc.dataset.prop.split("|");openPlayer(parts[0],parts[1],parts[2]);return;}
  var tc=e.target.closest?e.target.closest("[data-team]"):null;
  if(tc){var tp=tc.dataset.team.split("|");openTeam(tp[0],tp[1]);return;}
  if(e.target.closest&&e.target.closest("[data-reset-filters]")){
   state.stats[state.league]=null;state.teamStats[state.league]=null;state.minSeason=0;
   state.search="";var si=$("#searchInput");if(si)si.value="";
   Object.keys(state.h2h).forEach(function(id){
    if(state.h2h[id].league===state.league)delete state.h2h[id];});
   state.shown=50;renderBoard();return;}
  if(e.target.closest&&e.target.closest("[data-close]"))closeModal();});
 $("#modalBackdrop").addEventListener("click",closeModal);
 bindSheetSwipe();
 document.addEventListener("keydown",function(e){if(e.key==="Escape")closeModal();});
 try{var sfv=sessionStorage.getItem("ll_shuffle_filters");
   if(sfv!=null)state.shuffle.filtersOpen=sfv==="1";}catch(err){}
 setLeague("NBA");
 ["NFL","NHL"].forEach(fetchGames);
 startGamesPoller();
});
})();
