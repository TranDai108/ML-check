import React, { useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { Activity, ArrowDown, ArrowRight, ArrowUpRight, CheckCircle2, CircleHelp, Clock3, FileSpreadsheet, FileText, Github, LoaderCircle, Search, ShieldCheck, Sparkles, Upload, X } from 'lucide-react';
import './style.css';

type View = 'new' | 'results';
type JobInfo = { job_id: string; status: string; conclusion?: string | null; html_url?: string; artifact_ready?: boolean; message?: string };
const parseTextUrls = (text: string) => text.split(/\r?\n/).map(v => v.trim()).filter(v => v && !v.startsWith('#'));
const isMlUrl = (value: unknown) => /mercadolibre|mercadolivre/i.test(String(value ?? ''));
function parseFile(buffer: ArrayBuffer, name: string): string[] {
  if (name.toLowerCase().endsWith('.txt')) return parseTextUrls(new TextDecoder().decode(buffer));
  const book = XLSX.read(buffer, { type: 'array' });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet) throw new Error('The uploaded workbook is empty.');
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  if (!rows.length) throw new Error('No data rows were found in the first worksheet.');
  const cols = Object.keys(rows[0]);
  const urlCol = cols.find(c => /url|link|listing/i.test(c)) || cols.map(c => ({ c, score: rows.filter(r => isMlUrl(r[c])).length })).sort((a,b) => b.score-a.score)[0]?.c;
  if (!urlCol || !rows.some(r => isMlUrl(r[urlCol]))) throw new Error('No Mercado Libre URLs found. Use a column named URL, Link or Listing URL.');
  return rows.map(r => String(r[urlCol] ?? '').trim()).filter(Boolean);
}
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as {error?:string}).error || `Request failed (${res.status})`);
  return data as T;
}
function App() {
  const [view,setView] = useState<View>('new');
  const [pasted,setPasted] = useState('');
  const [fileName,setFileName] = useState('');
  const [fileUrls,setFileUrls] = useState<string[]>([]);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState<{kind:'ok'|'error'|'info';text:string}|null>(null);
  const [jobId,setJobId] = useState('');
  const [job,setJob] = useState<JobInfo|null>(null);
  const [resultRows,setResultRows] = useState<string[][]>([]);
  const [dragging,setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const urls = useMemo(() => [...new Set([...fileUrls,...parseTextUrls(pasted)])], [fileUrls,pasted]);
  async function loadFile(file?: File) {
    if (!file) return;
    try { const values = parseFile(await file.arrayBuffer(),file.name); setFileUrls(values); setFileName(file.name); setNotice({kind:'ok',text:`Imported ${values.length} URL(s) from ${file.name}.`}); }
    catch(e) { setNotice({kind:'error',text:e instanceof Error?e.message:'Could not read that file.'}); }
  }
  async function submitJob() {
    if (!urls.length) return;
    setBusy(true); setNotice(null);
    try { const data = await api<{job_id:string;message:string}>('/api/jobs',{method:'POST',body:JSON.stringify({urls})}); setJobId(data.job_id); setJob({job_id:data.job_id,status:'queued'}); setView('results'); setNotice({kind:'ok',text:data.message}); }
    catch(e) { setNotice({kind:'error',text:e instanceof Error?e.message:'Could not submit this job.'}); }
    finally { setBusy(false); }
  }
  async function checkJob() {
    if (!jobId.trim()) return;
    setBusy(true); setNotice(null);
    try { const data = await api<JobInfo>(`/api/jobs/${encodeURIComponent(jobId.trim())}`); setJob(data); setNotice({kind:data.status==='completed'&&data.conclusion==='success'?'ok':'info',text:data.message||`Workflow status: ${data.status}`}); }
    catch(e) { setNotice({kind:'error',text:e instanceof Error?e.message:'Could not retrieve this job.'}); }
    finally { setBusy(false); }
  }
  async function downloadResults() {
    if (!jobId.trim()) return;
    setBusy(true); setNotice(null);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId.trim())}/results`);
      if (!res.ok) { const body=await res.json().catch(()=>({})); throw new Error(body.error||`Download failed (${res.status})`); }
      const zip = await JSZip.loadAsync(await res.blob());
      const csvFile = Object.values(zip.files).find(f=>!f.dir&&f.name.toLowerCase().endsWith('.csv'));
      if (!csvFile) throw new Error('No CSV file was found in the downloaded artifact.');
      const csv = await csvFile.async('text');
      const workbook = XLSX.read(csv,{type:'string'}); const sheet=workbook.Sheets[workbook.SheetNames[0]];
      const values = XLSX.utils.sheet_to_json<string[]>(sheet,{header:1,defval:''}).map(row=>row.map(v=>String(v??'')));
      setResultRows(values);
      const blob = new Blob([csv],{type:'text/csv;charset=utf-8'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`${jobId}-results.csv`; a.click(); URL.revokeObjectURL(a.href);
      setNotice({kind:'ok',text:`Downloaded ${Math.max(0,values.length-1)} result row(s).`});
    } catch(e) { setNotice({kind:'error',text:e instanceof Error?e.message:'Could not download results.'}); }
    finally { setBusy(false); }
  }
  const statusLabel = job?.status==='completed' ? (job.conclusion==='success'?'Completed':'Finished with issues') : job?.status==='in_progress'?'Running':job?.status==='queued'?'Queued':'Waiting';
  return <div className="shell">
    <div className="ticker"><span>✳ LISTING CHECKER CLUB</span><span>MARKETPLACE SIGNALS, MADE SIMPLE</span><span>✳ MERCADO LIBRE MONITOR</span><span>MARKETPLACE SIGNALS, MADE SIMPLE</span></div>
    <header className="topbar"><button className="brand" onClick={()=>setView('new')}><span className="brand-mark">ML</span><span>CHECK<span className="red-dot">.</span></span></button><nav><button className={view==='new'?'selected':''} onClick={()=>{setView('new');setNotice(null)}}><span>01</span> New check</button><button className={view==='results'?'selected':''} onClick={()=>{setView('results');setNotice(null)}}><span>02</span> Job results</button></nav><div className="system"><i/> SYSTEM READY <CircleHelp size={17}/></div></header>
    <main>
      <section className="hero">
        <div className="hero-copy"><div className="eyebrow"><Sparkles size={15}/> YOUR MARKETPLACE SIDEKICK</div><h1>KEEP AN EYE<br/><em>ON THE</em> <span>LISTINGS.</span></h1><p>Drop your Mercado Libre URLs. We’ll do the checking while you get on with your day.</p><button className="hero-button" onClick={()=>document.getElementById('workbench')?.scrollIntoView({behavior:'smooth'})}>LET’S CHECK <ArrowDown size={16}/></button></div>
        <div className="hero-art" aria-hidden="true"><div className="sunburst"/><div className="orbit orbit-a"/><div className="orbit orbit-b"/><div className="art-card"><div className="art-card-top"><span>ML / 01</span><span>MONITORING CLUB</span></div><div className="magnifier"><Search size={90} strokeWidth={3}/><b>✳</b></div><div className="art-card-bottom">LISTINGS<br/><strong>UNDER WATCH</strong></div></div><div className="sticker sticker-yellow">GOOD<br/>FINDS!</div><div className="sticker sticker-blue">CHECK<br/>IT OUT ↗</div><div className="spark spark-one">✳</div><div className="spark spark-two">✦</div><div className="art-caption">A LITTLE LESS GUESSWORK. A LOT MORE CHECKING.</div></div>
        <div className="hero-vertical">EST. FOR CURIOUS CHECKERS · VOL. 01</div>
      </section>
      <section className="workbench" id="workbench"><div className="section-head"><div><div className="eyebrow ink">✳ THE CHECKING DESK</div><h2>{view==='new'?'Ready, set, check.':'Your job, your results.'}</h2><p>{view==='new'?'One place to add listings and send them off for a check.':'Look up a job, see its progress and grab the results.'}</p></div><div className="issue"><span>FIELD NOTES</span><b>NO. 001</b><small>ML MONITOR</small></div></div>
        <div className="desk-grid"><section className="form-panel">
          {view==='new'?<><div className="panel-title"><div className="step">01</div><div><h3>Bring your listings</h3><p>Upload a file or paste URLs below.</p></div><span className="title-star">✳</span></div>
            <div className={`dropzone ${dragging?'dragging':''}`} onDragOver={e=>{e.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);void loadFile(e.dataTransfer.files[0])}}><input ref={fileRef} hidden type="file" accept=".csv,.xlsx,.xls,.txt" onChange={e=>void loadFile(e.target.files?.[0])}/><div className="upload-icon"><Upload size={22}/></div><div className="drop-copy"><b>{fileName||'Drop your file right here'}</b><span>CSV · XLSX · XLS · TXT</span></div><button className="browse" onClick={()=>fileRef.current?.click()}>BROWSE FILES <ArrowUpRight size={14}/></button></div>
            <div className="or-line"><span>OR PASTE YOUR URLS</span></div><label className="field-label" htmlFor="urls">LISTING URLS <small>ONE PER LINE</small></label><textarea id="urls" value={pasted} onChange={e=>setPasted(e.target.value)} placeholder={'https://www.mercadolibre.com.ar/...\nhttps://articulo.mercadolibre.com.mx/...'} rows={5}/><div className="input-meta"><span>✓ &nbsp;Duplicate URLs are automatically removed.</span><b>{urls.length} UNIQUE URL{urls.length===1?'':'S'}</b></div><div className="submit-line"><div className="privacy"><ShieldCheck size={16}/> Sent securely to your checking workflow.</div><button className="primary" disabled={!urls.length||busy} onClick={()=>void submitJob()}>{busy?<><LoaderCircle className="spin" size={17}/> SENDING</>:<>START CHECKING <ArrowRight size={17}/></>}</button></div>
          </>:<><div className="panel-title"><div className="step blue-step">02</div><div><h3>Find your job</h3><p>Enter the Job ID from your submission.</p></div><span className="title-star blue-star">✳</span></div><label className="field-label" htmlFor="jobid">JOB ID</label><input className="job-input" id="jobid" value={jobId} onChange={e=>setJobId(e.target.value)} placeholder="ml-20261225-..."/><div className="submit-line result-line"><button className="primary" disabled={!jobId.trim()||busy} onClick={()=>void checkJob()}>{busy?<LoaderCircle className="spin" size={17}/>:<Search size={17}/>} CHECK STATUS</button>{job?.artifact_ready&&<button className="secondary" disabled={busy} onClick={()=>void downloadResults()}><ArrowDown size={16}/> DOWNLOAD CSV</button>}</div>{job&&<div className="job-card"><div className="job-card-head"><span>WORKFLOW STATUS</span><b className={`status ${job.status}`}>{statusLabel}</b></div><strong>{job.job_id}</strong><p>{job.message||'Check again in a moment for the latest status.'}</p>{job.html_url&&<a href={job.html_url} target="_blank" rel="noreferrer">OPEN GITHUB ACTIONS <ArrowUpRight size={13}/></a>}</div>}</>}
          {notice&&<div className={`notice ${notice.kind}`}><span>{notice.kind==='ok'?<CheckCircle2 size={17}/>:notice.kind==='error'?<X size={17}/>:<Activity size={17}/>}</span>{notice.text}</div>}
        </section><aside className="side-panel"><div className="tip-card"><div className="tip-top"><span>THE QUICK GUIDE</span><span>✳ 03 STEPS</span></div><h3>Easy as<br/><em>one, two,</em><br/>check.</h3><ol><li><b>01</b><span><strong>Add URLs</strong><small>Paste them in or upload a file.</small></span></li><li><b>02</b><span><strong>Start checking</strong><small>We send your list to GitHub Actions.</small></span></li><li><b>03</b><span><strong>Get your results</strong><small>Track the job and download its CSV.</small></span></li></ol><div className="tip-doodle">✳</div></div><div className="side-note"><span className="note-icon"><FileSpreadsheet size={19}/></span><div><b>FILE TIP</b><p>For spreadsheets, use a column titled URL, Link or Listing URL.</p></div></div><div className="side-note blue-note"><span className="note-icon"><Clock3 size={19}/></span><div><b>GOOD TO KNOW</b><p>Longer lists may take a little time. You can return with your Job ID.</p></div></div></aside></div>
        {resultRows.length>0&&view==='results'&&<div className="preview"><div className="preview-head"><div><span>RESULT PREVIEW</span><h3>Fresh from the checker.</h3></div><span>{resultRows.length-1} ROWS</span></div><div className="table-wrap"><table><thead><tr>{(resultRows[0]||[]).map((c,i)=><th key={i}>{c||`Column ${i+1}`}</th>)}</tr></thead><tbody>{resultRows.slice(1,11).map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table></div></div>}
      </section>
    </main><footer><div className="footer-brand">ML CHECK<span>.</span></div><p>BUILT FOR BETTER LISTING VISIBILITY.</p><div className="footer-mark">✳</div></footer>
  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
