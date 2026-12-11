// the Claim viewer's model on the four kinds of claim layout the jobs have (synthetic data)
const fs=require('fs');const html=fs.readFileSync(__dirname+'/pcview.html','utf8');const src=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
const M=new Function(src+';return {claimFromPR,setLayout,calc,parseSec,blankState,normW,get T(){return TOWERS},get B(){return BASE},get P(){return PODIUM},get BN(){return BNAME},get LFN(){return LFNAME},hasPicture};')();
let bad=0;const ck=(n,c)=>{if(!c)bad++;console.log((c?'ok   ':'FAIL ')+n)};
let id=0;const L=(desc,sum=1000,pct=0,prev=0,x={})=>({id:'l'+(++id),desc,sum:String(sum),pct:String(pct),prev:String(prev),...x});const H=(desc,lvl)=>({id:'h'+(++id),head:true,lvl:lvl||undefined,desc});
const run=(C,V)=>{const c=M.claimFromPR(C,V||{});M.setLayout(c.secs);const S={v:3,meta:{retention:5,wt:.75},claim:c,w:M.normW(null)};return {c,S,R:M.calc(S),T:M.T.map(t=>`${t.id}:${t.block?'block':t.min+'-'+t.levels}${t.ug?'+UG':''}${t.lg?'+LG':''}`).join(' '),B:M.B.join(','),P:M.P.join(',')}};
// 1. Melrose Park: sections named by level and building
const mel={secs:[{name:'1.01 General Items (Design Works & Preliminaries)',lines:[L('Design'),L('Preliminaries (Site Establishment)')]},{name:'2.01 Basement 3 (Lower Floors)',lines:[L('Deckwork')]},{name:'2.04 Lower Ground (Lower Floors)',lines:[L('Rough in')]},{name:'2.05 Upper Ground (Lower Floors)',lines:[L('Rough in')]},
  {name:'3.00 Temporary Services (Building A)',lines:[L('Temps')]},{name:'3.02 Upper Ground (Building A)',lines:[L('Rough in')]},...[1,2,3].map(k=>({name:`3.0${k+2} Level ${k} (Building A)`,lines:[L('Apartment Rough in x 8',8000,50,4000)]})),
  {name:'5.02 Lower Ground (Building C)',lines:[L('x')]},{name:'5.04 Level 1 (Building C)',lines:[L('x')]},{name:'6.00 Additional Items (Additional Items)',lines:[L('Project management')]}],av:[L('Variation 1',500,100,0,{item:'AV1'})],histV:[{no:'PC1',date:'2026-08-01',submitted:1000,approved:1000,ret:5}]};
let r=run(mel);
ck('Melrose: sections kept as named ('+r.c.secs.length+')',r.c.secs.length===12&&r.c.secs[0].name==='1.01 General Items (Design Works & Preliminaries)');
ck('Melrose: shown by the names it already has: '+r.c.secs[0].label,r.c.secs[0].label==='1.01 General Items (Design Works & Preliminaries)'&&!r.c.secs[0].grp);
ck('Melrose: buildings and levels '+r.T+' · lower floors '+r.B,r.T==='A:1-3+UG C:1-1+LG'&&r.B==='UG,LG,B3'&&r.P==='');
ck('Melrose: line ids kept for writing back, previously approved and %',r.c.secs[6].lines[0]._id&&r.c.secs[6].lines[0].pct===50&&r.c.secs[6].lines[0].prev===4000);
ck('Melrose: variations and history',r.c.av.length===1&&r.c.av[0].id==='AV1'&&r.c.hist[0].no==='PC1');
ck('Melrose: totals ($'+r.R.contract+', claimed $'+r.R.claimed+')',r.R.contract===34000&&r.R.claimed===12000+500);
// 2. Sanctuary: one section, headings for the area (building) and the level
const san={secs:[{name:'Contract works',lines:[H('Design Works & Preliminaries'),H('General Items',2),L('Design'),L('Preliminaries (Site Establishment)'),
  H('Common Area (Carpark & Podium)'),H('Basement 1',2),L('Rough in'),H('Level1',2),L('Rough in'),H('Level 2',2),L('Rough in'),
  H('Building E (East Tower)'),H('Level 7',2),L('Building E Apartment Rough in x 8'),H('Level 8',2),L('Fit Off - Lobby'),H('Level 40 -Roof',2),L('Roof plant'),
  H('Building F (West Tower)'),H('Level 7',2),L('x',1000,0,0,{subs:[L('a',400,50,100),L('b',600,0,0)]}),H('Level 9',2),L('y')]}],av:[],histV:[]};
r=run(san);
const names=r.c.secs.map(s=>s.name);
ck('Sanctuary: split at the headings: '+names.slice(0,5).join(' | '),names[0]==='1.01 General Items'&&names[1]==='1.02 Basement 1 (Lower Floors)'&&names[2]==='1.03 Level 1 (Lower Floors)'&&names.includes('1.05 Level 7 (Building E)')&&names.includes('1.07 Level 40 (Building E)'));
ck('Sanctuary: buildings E and F from their levels, podium L1–L2 full width, B1 below: '+r.T+' · podium '+r.P+' · '+r.B,r.T==='E:7-40 F:7-9'&&r.P==='1,2'&&r.B==='B1');
const sub=r.c.secs.find(s=>s.name==='1.08 Level 7 (Building F)');
ck('Sanctuary: a line with sub-lines is one line per sub-line, with their own ids: '+JSON.stringify(sub.lines.map(l=>[l.desc,l.pct,l.prev])),sub.lines.length===2&&sub.lines[0].desc==='x – a'&&sub.lines[0].pct===50&&sub.lines[0].prev===100&&!!sub.lines[0]._id);
ck('Sanctuary: where each section came from',r.c.secs[4].from==='Contract works › Building E – East Tower › Level 7');
ck('Sanctuary: general items are General',M.parseSec(names[0]).lv==='GEN');
// shown as the Progress claim has it: its own headings, numbers and order
{const hi=(d,i,l)=>({...H(d,l),item:i});
 const c2={secs:[{name:'Contract works',lines:[hi('Design Works & Preliminaries','1'),hi('General Items','1.1',2),L('Design'),hi('Common Area (Carpark & Podium)','2'),hi('Basement 1','2.01',2),L('Rough in'),hi('Level 2','2.0299999999999994',2),L('Rough in'),
   hi('Building E (East Tower)','3'),hi('Level 7','3.01',2),L('Lobby'),hi('Building F (West Tower)','4'),hi('Level 7','4.01',2),L('Lobby')]}],av:[],histV:[]};
 const q=run(c2);const lab=q.c.secs.map(s=>s.label+' ['+s.grp+']');
 ck('labels are the claim\'s own headings and numbers, under its top headings: '+lab.join(' | '),JSON.stringify(lab)===JSON.stringify(['1.1 General Items [1 Design Works & Preliminaries]','2.01 Basement 1 [2 Common Area (Carpark & Podium)]','2.03 Level 2 [2 Common Area (Carpark & Podium)]','3.01 Level 7 [3 Building E (East Tower)]','4.01 Level 7 [4 Building F (West Tower)]']));
 ck('the drawing uses the claim\'s names for the buildings and the lower floors: '+JSON.stringify(M.BN)+' · '+M.LFN,M.BN.E==='Building E (East Tower)'&&M.BN.F==='Building F (West Tower)'&&M.LFN==='Common Area (Carpark & Podium)');
 ck('…and still draws the levels from them: '+q.T+' · '+q.B,q.T==='E:7-7 F:7-7'&&q.B==='B1');}
ck('Sanctuary without numbers: labels are the headings as written: '+r.c.secs.slice(0,3).map(s=>s.label+' ['+s.grp+']').join(' | '),r.c.secs[0].label==='General Items'&&r.c.secs[0].grp==='Design Works & Preliminaries'&&r.c.secs[2].label==='Level1');
// 3. Arncliffe: separable portions by tower
const arn={secs:[{name:'Separable Portion 2 - Basement to Podium ($4,000,000.00)',lines:[L('Main switchboard')]},{name:'Separable Portion 3 - Tower C ($3,102,800.00)',lines:[L('Distribution boards')]},{name:'Separable Portion 3 - Tower D ($2,923,512.00)',lines:[L('Submains')]},{name:'Separable Portion 5 - Tower A additional apartments',lines:[L('x')]},{name:'Separable Portion 6 - Public Park, External Works',lines:[L('y')]}],av:[],histV:[]};
r=run(arn);
ck('Arncliffe: towers drawn as blocks: '+r.T+' · names '+r.c.secs.map(s=>s.name).join(' | '),r.T==='A:block C:block D:block'&&r.c.secs[1].name==='2.01 Separable Portion 3 - Tower C (Building C)'&&r.c.secs[0].name==='1.01 Separable Portion 2 - Basement to Podium');
ck('Arncliffe: a picture',M.hasPicture());
ck('Arncliffe: each section shown by its own name: '+r.c.secs.map(s=>s.label+' ['+s.grp+']').join(' | '),r.c.secs[1].label==='Separable Portion 3 - Tower C ($3,102,800.00)'&&r.c.secs.every(s=>!s.grp));
// 4. Parkes: one flat section
const par={secs:[{name:'Contract works',lines:[L('Main Switchboard Modification works'),L('Distribution Boards (House DB’s) change over'),L('Testing and Commissioning')]}],av:[],histV:[]};
r=run(par);
ck('Parkes: one section, no buildings, no picture: '+r.c.secs.map(s=>s.name).join(' | '),r.c.secs.length===1&&r.c.secs[0].name==='1.01 Contract works'&&!M.hasPicture()&&r.R.lines.length===3);
// notes, done % and typed flags come from the job's saved viewer part
r=run(par,{notes:{[par.secs[0].lines[0].id]:'Board in'},act:{[par.secs[0].lines[1].id]:40},pctSet:{[par.secs[0].lines[1].id]:true}});
ck('saved notes, done-on-site % and typed flags are put on their lines',r.c.secs[0].lines[0].note==='Board in'&&r.c.secs[0].lines[1].act===40&&r.c.secs[0].lines[1].pctSet===true);
console.log(bad?`${bad} FAILED`:'all passed');process.exit(bad?1:0);
