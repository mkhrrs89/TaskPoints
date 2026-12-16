const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('matchups.html', 'utf8');

function createHarness(html) {
  const start=html.indexOf("function renderMatchups(){"), end=html.indexOf("function normalizeHexColor",start);
  if(start<0||end<=start)throw Error("render function not found");
  let createdRows=0, dateReads=0;
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.handlers={};this.classes=new Set();this.ownText="";this.classList={contains:(name)=>this.classes.has(name),add:(name)=>this.classes.add(name),toggle:(name,force)=>force?this.classes.add(name):this.classes.delete(name)};}
    appendChild(node){this.children.push(node);return node;}
    append(...nodes){nodes.forEach(n=>this.appendChild(n));}
    setAttribute(k,v){this.attrs[k]=v;}
    getAttribute(k){return this.attrs[k];}
    addEventListener(k,fn){this.handlers[k]=fn;}
    click(){if(!this.disabled)this.handlers.click?.({preventDefault(){},stopPropagation(){}});}
    set innerHTML(value){this.children=[];this.ownText=value;}
    set textContent(value){this.children=[];this.ownText=String(value);}
    get textContent(){return this.ownText+this.children.map(n=>n.textContent).join("");}
    cloneNode(){const n=new Element(this.tag);n.ownText=this.ownText;return n;}
  }
  const chrono=new Element("section"), player=new Element("section"), saves=[], syncs=[], alerts=[], timings=[];
  player.classList.add("hidden");
  let source={youName:"You",players:[{id:"A",name:"Alpha"},{id:"B",name:"Beta"},{id:"C",name:"Gamma"},{id:"X",name:"Retired X",active:false},{id:"Y",name:"Retired Y",active:false}],currentSeason:{series:{s:{}}},matchups:[
    {id:"t",dateKey:"2026-12-01",playerAId:"A",playerBId:"X",scoreA:10,scoreB:5,matchupType:"tournament",seasonMatchupLabel:"Finals",seriesId:"s",playerAEffects:{streakyBonus:2,streakyStreak:3}},
    {id:"d",dateKey:"2026-12-01",playerAId:"YOU",playerBId:"B",scoreA:8,scoreB:4,matchupType:"exhibition"},
    {id:"a",dateKey:"2026-12-02",playerAId:"YOU",playerBId:"A",scoreA:9,scoreB:6},
    {id:"hidden",dateKey:"2026-12-02",playerAId:"X",playerBId:"Y",scoreA:8,scoreB:1},
    {id:"future",dateKey:"2026-12-16",playerAId:"B",playerBId:"C",scoreA:999,scoreB:888}
  ]};
  const args={
    $:id=>id==="matchupsChronological"?chrono:player,
    load:()=>source,
    syncYouMatchupsWithCompletions:(s,options)=>{syncs.push(options);return s;},
    activePlayerIds:s=>new Set(["YOU",...s.players.filter(p=>p.active!==false).map(p=>p.id)]),
    getMatchupDateKey:m=>{dateReads++;return m.dateKey;},
    formatLongDate:k=>k,formatShortDate:k=>k,
    getYouName:s=>s.youName,
    formatScore:n=>String(n),shouldRevealMatchup:m=>m.dateKey<"2026-12-15",
    document:{createElement:tag=>{if(tag==="li")createdRows++;return new Element(tag);},createTextNode:t=>{const n=new Element("#text");n.textContent=t;return n;}},
    window:{PointerEvent:true,TaskPointsPerf:{span(name,detail){return ()=>timings.push({name,...detail});}},TaskPointsCore:{getSeriesStatusText:()=>"Series tied",isSeasonEliminationGame:()=>true}},
    TaskPointsCore:{getSeriesStatusText:()=>"Series tied",isSeasonEliminationGame:()=>true},
    requestScoreInput:(_name,n)=>n+2,
    upsertGameHistoryEntry(){},removeOpponentDripSchedule(){},
    save:(s,path)=>{saves.push(path);source=s;return s;},
    alert:m=>alerts.push(m),setTimeout:fn=>fn(),console:{warn(){}}
  };
  const render=new Function(...Object.keys(args),"let state;\n"+html.slice(start,end)+"\nreturn renderMatchups;")(...Object.values(args));
  const descendants=(node,fn)=>[...(fn(node)?[node]:[]),...node.children.flatMap(n=>descendants(n,fn))];
  const find=(node,fn)=>{const n=descendants(node,fn)[0];if(!n)throw Error("element not found");return n;};
  const section=(root,label)=>find(root,n=>n.tag==="section"&&n.children[0]?.tag==="button"&&n.children[0].textContent===label);
  const toggle=n=>n.children[0].click();
  const showPlayer = () => {render.ensurePlayerView?.();player.classList.toggle("hidden",false);chrono.classList.toggle("hidden",true);};
  const showChrono = () => {player.classList.toggle("hidden",true);chrono.classList.toggle("hidden",false);};
  return {render,chrono,player,section,toggle,find,descendants,showPlayer,showChrono,source:()=>source,saves,syncs,alerts,timings,rows:()=>createdRows,reads:()=>dateReads};
}

test("collapsed histories build no rows, then retain each section after first expansion", () => (function(h,assert){
 h.render();assert.equal(h.rows(),0);assert.equal(h.chrono.children.length,3);assert.equal(h.player.children.length,0);assert.equal(h.syncs.length,1);assert.equal(h.syncs[0].persist,false);
 const day=h.section(h.chrono,"2026-12-01");assert.equal(day.children[0].getAttribute("aria-expanded"),"false");h.toggle(day);const count=h.rows();assert.ok(count>0);assert.equal(day.children[0].getAttribute("aria-expanded"),"true");h.toggle(day);h.toggle(day);assert.equal(h.rows(),count);
 h.showPlayer();assert.equal(h.player.children.length,5);const header=h.player.children[0];h.showChrono();h.showPlayer();assert.equal(h.player.children[0],header);
 const you=h.section(h.player,"You");h.toggle(you);assert.ok(h.rows()>count);assert.ok(you.textContent.includes("2026-12-02 - def Alpha, 9–6"));assert.equal(h.syncs.length,1);
})(createHarness(html), assert));

test("grouped daily missing list handles inactive opponents and does not rescan other dates", () => (function(h,assert){
 h.render();const before=h.reads();const day=h.section(h.chrono,"2026-12-02");h.toggle(day);const reads=h.reads()-before;
 assert.ok(day.textContent.includes("• Beta"));assert.ok(day.textContent.includes("• Gamma"));assert.ok(!day.textContent.includes("• Alpha"));assert.ok(!day.textContent.includes("Retired"));assert.equal(reads,0);
 const retro=h.find(day,n=>n.tag==="button"&&n.textContent==="Generate retro matchups");assert.equal(Boolean(retro.disabled),false);
 h.source().matchups.push({id:"new",dateKey:"2026-12-02",playerAId:"B",playerBId:"C"});
 retro.click();assert.equal(h.alerts[0],"Not enough players without matchups for that day.");assert.equal(h.syncs.at(-1).persist,true);assert.equal(h.saves.length,0);
})(createHarness(html), assert));

test("expanded histories retain tournament details, pending scores and descending order", () => (function(h,assert){
 h.render();const day=h.section(h.chrono,"2026-12-01");h.toggle(day);
 for(const label of ["June Championship Games","Exhibition Games","Finals","Alpha beat Retired X, 10–5","Alpha Streaky +2.0 (W3)","Series tied","Elimination game","You beat Beta, 8–4"])assert.ok(day.textContent.includes(label),label);
 assert.equal(h.find(day,n=>n.tag==="button"&&n.textContent==="Generate retro matchups").disabled,true);
 const pending=h.section(h.chrono,"2026-12-16");h.toggle(pending);assert.ok(pending.textContent.includes("Matchup pending"));assert.ok(!pending.textContent.includes("999"));
 h.showPlayer();const beta=h.section(h.player,"Beta");h.toggle(beta);assert.ok(beta.textContent.indexOf("2026-12-16")<beta.textContent.indexOf("2026-12-01"));assert.ok(!beta.textContent.includes("888"));
})(createHarness(html), assert));

test("score edit retains protected save path and rebuilds lazy sections with updated values", () => (function(h,assert){
 h.render();const day=h.section(h.chrono,"2026-12-02");h.toggle(day);h.find(day,n=>n.tag==="button"&&n.textContent==="Edit scores").click();
 assert.equal(h.saves[0],"matchups-edit-result");assert.equal(h.source().matchups.find(m=>m.id==="a").scoreB,8);const next=h.section(h.chrono,"2026-12-02");assert.ok(next!==day);assert.equal(next.children[0].getAttribute("aria-expanded"),"false");h.toggle(next);assert.ok(next.textContent.includes("You beat Alpha, 9–8"));h.showPlayer();const alpha=h.section(h.player,"Alpha");h.toggle(alpha);assert.ok(alpha.textContent.includes("2026-12-02 - lost to You, 8–9"));
})(createHarness(html), assert));

test("editing in the selected By Player tab rebuilds its headers and current scores",()=>{
 const h=createHarness(html);h.render();h.showPlayer();
 const alpha=h.section(h.player,"Alpha");h.toggle(alpha);
 h.find(alpha,n=>n.tag==="button"&&n.textContent==="Edit scores").click();
 const next=h.section(h.player,"Alpha");assert.notEqual(next,alpha);
 assert.equal(next.children[0].getAttribute("aria-expanded"),"false");
 h.toggle(next);assert.ok(next.textContent.includes("2026-12-02 - lost to You, 8–9"));
 assert.equal(h.saves[0],"matchups-edit-result");
});

test("Matchups timings distinguish first expansion, collapse and repeat expansion for both views",()=>{
 const h=createHarness(html);h.render();
 const date=h.section(h.chrono,"2026-12-02");
 h.toggle(date);h.toggle(date);h.toggle(date);
 h.showPlayer();const player=h.section(h.player,"You");
 h.toggle(player);h.toggle(player);h.toggle(player);
 assert.deepEqual(h.timings,[
  {name:"matchups.section.toggle",view:"date",action:"expand",firstBuild:true},
  {name:"matchups.section.toggle",view:"date",action:"collapse",firstBuild:false},
  {name:"matchups.section.toggle",view:"date",action:"expand",firstBuild:false},
  {name:"matchups.section.toggle",view:"player",action:"expand",firstBuild:true},
  {name:"matchups.section.toggle",view:"player",action:"collapse",firstBuild:false},
  {name:"matchups.section.toggle",view:"player",action:"expand",firstBuild:false}
 ]);
 assert.equal(h.saves.length,0);
});
