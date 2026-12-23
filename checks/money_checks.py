"""Money checks: sample jobs with known answers, worked out by hand, run through the real app code in a browser with no network.
Any wrong figure stops the update. build.py runs these before it writes anything.   Usage: python3 checks/money_checks.py [app.html]"""
import sys, pathlib
SETUP = r"""
(()=>{db=null;const iso=(y,m,d)=>`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
window.__R=[];const near=(a,b)=>typeof a==='number'&&typeof b==='number'?Math.abs(a-b)<0.005:a===b;
window.__is=(name,got,want)=>__R.push([name,near(got,want),String(got),String(want)]);
window.__job=()=>{blankState();S.info={...S.info,contract:'',startDate:''};S.vars={};S.orders={};S.claim=normClaim(null);S.cash={m:{},start:'2026-01',end:'2026-06'};return claimDoc()};
window.__line=(id,sum,pct,prev='',x={})=>({id,item:id,desc:'Line '+id,sum:String(sum),pct:String(pct),prev:String(prev),apct:'',...x})})()
"""
CASES = {
"Progress claim lines and totals": r"""
 const d=__job();d.secs=[{id:'A',name:'A',lines:[__line('1',100000,50,'20,000.00'),__line('2',50000.55,10)]},{id:'B',name:'B',lines:[{id:'h',head:true,desc:'Head'},__line('3','','','',{subs:[__line('3a',1000,100,250),__line('3b',3000,25)]})]}];
 const T=claimTotals();__is('Contract works add up',T.c.sum,154000.55);__is('Claimed to date',T.all.claimed,50000+5000.055+1000+750);__is('Previously approved',T.all.prev,20250);
 __is('This claim',T.all.this,36500.055);__is('Split line adds up its sub-lines',pcLine(d.secs[1].lines[1]).claimed,1750);
 d.secs[0].lines[0].apct='40';__is('Part-approved line',claimTotals().c.assessed,40000+5000.055+1750);__is('Remaining to claim',pcRem(claimTotals()).rem,154000.55-56750.06+0.0)""",
"Variation build-up": r"""
 __job();const bu={mark:'10',rates:{cl:'60',sl:'95',cs:'70',ss:'110',cp:'80',sp:'130'},lines:[{id:'a',kind:'L',item:'GPO',qty:'10',mat:'25',hrs:'0.5'},{id:'b',kind:'L',item:'Own mark-up',qty:'2',mat:'100',hrs:'1',mk:'20'},{id:'c',kind:'L',item:'Hours override',qty:'4',mat:'0',hrs:'9',hrsOv:'0.25'},{id:'s',kind:'S',item:'Supervision',qty:'1',hrs:'2'},{id:'p',kind:'P',item:'PM',qty:'1',hrs:'1'}]};
 const X=vbuCalc(bu);__is('Material cost',X.mat,450);__is('Mark-up: 10% of 250 and 20% of 200',X.sell.extra,65);__is('Labour hours',X.lh,8);__is('Labour sell',X.sell.lab,760);__is('Supervision and PM sell',X.sell.sup+X.sell.pm,350);
 __is('Variation sell',X.sell.total,1625);__is('Variation cost',X.cost.total,450+480+140+80);__is('Variation margin',X.margin,475);
 const C=vbuCalc({mark:'10',rates:{cl:'60',sl:'95'},lines:[{id:'a',kind:'L',qty:'-2',mat:'50',hrs:'1'}]});__is('A credit has no mark-up and uses the cost rate',C.sell.total,-220);
 const Q=vbuCalc({mark:'0',rates:{cl:'60',sl:'100'},lines:[{id:'a',kind:'L',qty:'3',subs:[{id:'x',qty:'2',mat:'25',hrs:'0.5'},{id:'y',qty:'1',mat:'40',hrs:'1'}]}]});__is('Sub-lines: material',Q.mat,270);__is('Sub-lines: hours',Q.lh,6)""",
"Variations and the contract value": r"""
 const d=__job();d.secs=[{id:'A',name:'A',lines:[__line('1',500000,0)]}];const V=(sell,status)=>({ref:'V',submitted:String(sell),labour:String(sell*0.5),nonLabour:String(sell*0.25),status});
 S.vars={a:V(20000,'Approved'),b:V(-5000,'Approved'),c:V(7000,'Submitted'),e:V(3000,'Draft'),f:V(9999,'Rejected'),g:V(1,'Withdrawn')};const c=calc();
 __is('Original contract',c.contract,500000);__is('Approved variations',c.vApp,15000);__is('Unapproved variations',c.vUn,10000);__is('Rejected and withdrawn',c.vRej,10000);__is('Revised contract',c.revised,515000);
 S.info.contract='480,000';__is('A typed contract value is used',calc().revised,495000)""",
"Claim history and retention": r"""
 const d=__job();d.secs=[{id:'A',name:'A',lines:[__line('1',1000000,30)]}];d.av=[__line('v',200000,0)];
 d.hist=[{no:'1',status:'Approved',submitted:'100000',approved:'90000',ret:'10',date:'2026-01-20'},{no:'2',status:'Submitted',submitted:'50000.50',approved:'',ret:'5',date:'2026-02-20'}];const T=claimTotals();
 __is('Submitted',T.hs,150000.5);__is('Approved',T.ha,90000);__is('Claimed counts the approved amount',T.amt,140000.5);__is('Retention held',T.ret,9000+2500.025);__is('Claims less retention',T.paid,140000.5-11500.025);
 __is('Maximum retention at 5%',relMax(),60000);__is('Job retention figure',calc().retention,11500.025);__is('Invoiced to date',calc().invoiced,140000.5)""",
"Approving a different amount": r"""
 const d=__job();d.secs=[{id:'A',name:'A',lines:[__line('1',1000,33.33),__line('2',1000,33.33),__line('3',1000,33.34)]}];pcCarryApproved(700.01);const L=d.secs[0].lines;
 __is('Approved amount spreads to the cent',Math.round(L.reduce((t,l)=>t+num(l.prev)*100,0))/100,700.01);__is('Rest is claimed next time',claimTotals().all.this,1000-700.01)""",
"Retention release": r"""
 const d=__job();d.secs=[{id:'A',name:'A',lines:[__line('1',1000000,0)]}];d.hist=[{no:'1',status:'Approved',submitted:'600000',approved:'600000',ret:'10',date:'2026-01-20'}];
 d.rel=[{id:'a',by:'held',val:'50',status:'Planned',date:'2099-01-01'},{id:'b',by:'max',val:'25',status:'Planned',date:'2099-01-01'},{id:'c',by:'amt',val:'1,250.50',status:'Planned',date:'2099-01-01'}];
 __is('50% of the retention held',relAmt(d.rel[0]),30000);__is('25% of the maximum',relAmt(d.rel[1]),12500);__is('Typed amount',relAmt(d.rel[2]),1250.5);__is('Planned releases don’t change what’s held',claimTotals().held,60000);
 relSet(0,'status','Claimed');__is('A claimed release comes off',claimTotals().held,30000);d.hist.push({no:'2',status:'Approved',submitted:'100000',approved:'100000',ret:'10',date:'2026-02-20'});
 __is('A claimed release keeps its amount',relAmt(d.rel[0]),30000);__is('Still held after a further claim',claimTotals().held,40000);__is('Cost to complete shows what’s still held',calc().retention,40000);
 relSet(0,'status','Planned');__is('Back to planned: worked out again',relAmt(d.rel[0]),35000)""",
"Cash flow": r"""
 const d=__job();S.info.start='';const k=thisMonth(),p1=addMonths(k,-1),n1=addMonths(k,1),n2=addMonths(k,2);S.cash={m:{},start:p1,end:n2};d.secs=[{id:'A',name:'A',lines:[__line('1',1000000,0)]}];
 d.hist=[{no:'1',status:'Approved',submitted:'100000',approved:'80000',ret:'10',date:p1+'-20'},{no:'2',status:'Submitted',submitted:'50000',approved:'',ret:'10',date:k+'-05'}];
 S.cash.m={[p1]:{sales:'999',act:'30000'},[k]:{act:'20000'},[n1]:{sales:'40000',act:'10000'}};let M=cashMargin();
 __is('Claims to date: approved, or submitted until approved',M.now.cs,130000);__is('Retention to date',M.now.cr,13000);__is('Costs to date',M.now.cc,50000);__is('Margin after retention',cmVal(M.now),67000);__is('A forecast month counts until it is claimed',M.end.cs,170000);
 d.rel=[{id:'a',by:'amt',val:'8000',status:'Planned',date:n1+'-10'}];M=cashMargin();__is('A planned release doesn’t change this month',M.now.cr,13000);__is('It comes off in its month',M.end.cr,5000);__is('Margin after retention at the end',cmVal(M.end),170000-5000-60000);
 d.rel[0].val='50000';__is('Never releases more than is held',cashMargin().end.cr,0)""",
"Orders, invoices and cost": r"""
 const d=__job();S.info.contract='100000';S.orders={a:{po:'10000',anticipated:'500',inv:[{amount:'4000'},{amount:'1000.25'}],retention:true,retPct:'5'},b:{po:'2000',inv:[{amount:'2000'}]}};const c=calc();
 const inv=Object.values(S.orders).flatMap(o=>o.inv).reduce((t,x)=>t+invAmt(x),0);__is('Invoices add up',inv,7000.25);__is('PO total',c.poTotal,12000);__is('Invoiced from orders',c.matInv,7000.25);__is('Left on POs',c.leftPO,4999.75);__is('Materials forecast',c.matFc,12500);
 __is('Retention on the subcontract PO',retOf(S.orders.a).val,500);__is('Retention held so far',retOf(S.orders.a).held,250.0125);__is('Gross profit = revised contract − forecast cost',c.gp,c.revised-c.fcCost);__is('Forecast cost',c.fcCost,12500+c.labFc+c.other+c.alw.add)""",
"Random jobs: every total agrees": r"""
 let sd=7;const rnd=n=>{sd=(sd*16807)%2147483647;return sd%n};let bad=0;for(let j=0;j<60;j++){const d=__job();let sum=0,cl=0,pv=0;d.secs=[];for(let s=0;s<1+rnd(4);s++){const L=[];for(let i=0;i<1+rnd(12);i++){const a=rnd(5000000)/100,p=rnd(101),q=rnd(p*100+1)/10000*a;L.push(__line(s+'.'+i,a,p,q));sum+=a;cl+=a*p/100;pv+=q}d.secs.push({id:'S'+s,name:'S'+s,lines:L})}
  const T=claimTotals();if(Math.abs(T.c.sum-sum)>0.005||Math.abs(T.all.claimed-cl)>0.005||Math.abs(T.all.this-(cl-pv))>0.005)bad++}
 __is('60 random claims',bad,0)""",
}
def run(path):
    try: from playwright.sync_api import sync_playwright
    except ImportError: return None, ["The money checks need Playwright: pip install playwright && playwright install chromium"]
    res, errs = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(); g = b.new_page()
        g.route("**/*", lambda r: r.continue_() if r.request.url.startswith("file:") else r.abort())
        g.goto(pathlib.Path(path).resolve().as_uri()); g.wait_for_function("typeof claimTotals==='function'&&typeof S!=='undefined'")
        g.evaluate(SETUP)
        for name, js in CASES.items():
            try:
                g.evaluate("()=>{__R.length=0;" + js + "}")
                res += [(name, *r) for r in g.evaluate("__R")]
            except Exception as e: res.append((name, "ran without an error", False, str(e).split("\n")[0][:200], "no error"))
        b.close()
    return res, errs
def main(path):
    res, errs = run(path)
    if errs: print("\n".join(errs)); return False
    bad = [r for r in res if not r[2]]
    for c, n, ok, got, want in bad: print(f"FAIL  {c}: {n}. Expected {want}, got {got}")
    print(f"Money checks: {len(res)-len(bad)} of {len(res)} passed.")
    return not bad and len(res) > 40
if __name__ == "__main__":
    sys.exit(0 if main(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).parent.parent / "src" / "app.html") else 1)
