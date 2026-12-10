/* ---- Project Reporting: an invoice approved here goes, stamped APPROVED, to its job's project there (Orders & invoices → Mass Invoice
   Check). Only while this page is open in Project Reporting's Invoice approvals tab (website or desktop app, signed in to both); Project
   Reporting remembers what it already has, so each approval arrives once, wherever it was approved. The stamp is the same one the
   "Download approved invoices" zip uses. ---- */
(function(){
  const B=()=>{try{return window.parent!==window&&window.parent.oxIaBridge||null}catch(e){return null}};
  if(!B())return;
  let busy=false,again=false,T=null;const soon=ms=>{clearTimeout(T);T=setTimeout(run,ms==null?3000:ms)};
  const failed={};
  async function run(){const P=B();if(!P)return;if(!P.ready()){soon(15000);return}if(busy){again=true;return}busy=true;
    try{if(typeof INV==='undefined'||!INV.length)return;
      const ok=INV.filter(i=>{const s=S(i);return s.s==='Approved'&&s.at&&s.at>=P.since&&(failed[i.id]||0)<3&&P.pidFor(job(i))&&(i.pdf||i.pdfAsset||BYTES[i.id])});
      if(!ok.length)return;const have=await P.sent(ok.map(job));
      for(const i of ok){if(have.has(i.id))continue;const s=S(i);
        try{const bytes=await pdfBytes(i);let out=bytes;
          try{out=await MarkPdf.approve(window.PDFLib,bytes,`by ${s.by||'project manager'} on ${ddmm(s.at)}`,s.pc||'')}catch(e){console.error(e)}
          const r=await P.add({iaId:i.id,job:job(i),supplier:i.s,ref:i.n,date:i.d,exGst:i.sub,incGst:i.tot,credit:!!i.cr,by:s.by,at:s.at,pc:s.pc||'',
            name:`${i.d||''} ${i.s||''} ${i.cr?'credit ':''}${i.n||''} approved`,bytes:out});
          if(r&&r.ok)have.add(i.id);else failed[i.id]=(failed[i.id]||0)+1}
        catch(e){console.error('Project Reporting: could not send',i.id,e);failed[i.id]=(failed[i.id]||0)+1}}}
    catch(e){console.error(e)}finally{busy=false;if(again){again=false;soon(2000)}}}
  if(typeof refreshAll==='function'){const RA=refreshAll;refreshAll=function(){const r=RA.apply(this,arguments);soon();return r}}
  setInterval(()=>soon(0),60000);soon(5000);
})();
