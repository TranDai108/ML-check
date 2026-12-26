import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { Activity, ArrowDown, ArrowRight, ArrowUpRight, CheckCircle2, CircleHelp, Clock3, FileSpreadsheet, LoaderCircle, Search, ShieldCheck, Sparkles, Upload, X, Download, Filter, RefreshCw } from 'lucide-react';
import './style.css';

type View = 'new' | 'results';
type JobInfo = { job_id: string; status: string; conclusion?: string | null; artifact_ready?: boolean; message?: string };
type ResultRecord = Record<string, string>;
type SignalKind = 'possible-removed' | 'active' | 'review';
type ClassifiedRecord = ResultRecord & {
  _kind: SignalKind;
};
const parseTextUrls = (text: string) => text.split(/\r?\n/).map(v => v.trim()).filter(v => v && !v.startsWith('#'));
const isMlUrl = (value: unknown) => /mercadolibre|mercadolivre/i.test(String(value ?? ''));
function parseFile(buffer: ArrayBuffer, name: string): string[] {
  if (name.toLowerCase().endsWith('.txt')) return parseTextUrls(new TextDecoder().decode(buffer));
  const book = XLSX.read(buffer, { type: 'array' }); const sheet = book.Sheets[book.SheetNames[0]];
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
function classify(r: ResultRecord): SignalKind {
  const verdict = (r.Verdict || '').toUpperCase(); const availability = (r.Schema_Availability || '').toLowerCase();
  if (verdict === 'PURCHASE_SIGNAL_FOUND_REVIEW' || verdict === 'PAGE_REACHABLE_BUY_SIGNAL') return 'active';
  if (verdict === 'UNAVAILABLE_WORDING_FOUND_REVIEW' || verdict === 'STRUCTURED_DATA_UNAVAILABLE_REVIEW' || verdict === 'HTTP_404_NOT_FOUND' || verdict === 'HTTP_GONE_SIGNAL' || /outofstock|soldout|discontinued/.test(availability)) return 'possible-removed';
  return 'review';
}
function normalizeResultRecord(record: ResultRecord): ResultRecord {
  const normalized: ResultRecord = {};
  for (const [key, value] of Object.entries(record)) {
    normalized[key.replace(/^\uFEFF/, '')] = value;
  }
  return normalized;
}
const signalLabel = (k: SignalKind) => k === 'active' ? 'Likely active' : k === 'possible-removed' ? 'Possible unavailable' : 'Needs review';

function shortUrl(value?: string) {
  if (!value || typeof value !== 'string') {
    return 'URL unavailable';
  }

  try {
    const u = new URL(value);
    const path = u.pathname.length > 32
      ? `${u.pathname.slice(0, 29)}…`
      : u.pathname;

    return `${u.hostname}${path}`;
  } catch {
    return value.length > 44
      ? `${value.slice(0, 41)}…`
      : value;
  }
}

function googleTranslatedUrl(original: string): string {
  try {
    const source = new URL(original);
    if (source.hostname.endsWith('.translate.goog')) {
      return source.toString();
    }

    if (
      !['http:', 'https:'].includes(source.protocol) ||
      (!/(^|\.)mercadolibre\./i.test(source.hostname) &&
        !/(^|\.)mercadolivre\./i.test(source.hostname))
    ) {
      return '';
    }

    const translatedHost = `${source.hostname.replace(/\./g, '-')}.translate.goog`;
    const params = new URLSearchParams(source.search);
    params.set('_x_tr_sl', 'auto');
    params.set('_x_tr_tl', 'en');
    params.set('_x_tr_hl', 'en');
    return `https://${translatedHost}${source.pathname}?${params.toString()}`;
  } catch {
    return '';
  }
}

async function copyText(text: string): Promise<void> {
  if (!text) return;
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}


function App() {
  const [view,setView] = useState<View>('new'); const [pasted,setPasted] = useState(''); const [fileName,setFileName] = useState('');
  const [fileUrls,setFileUrls] = useState<string[]>([]); const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState<{kind:'ok'|'error'|'info';text:string}|null>(null); const [jobId,setJobId] = useState('');
  const [job,setJob] = useState<JobInfo|null>(null); const [records,setRecords] = useState<ResultRecord[]>([]); const [csvContent,setCsvContent] = useState('');
  const [dragging,setDragging] = useState(false); const [query,setQuery] = useState(''); const [signalFilter,setSignalFilter] = useState('all'); const [page,setPage] = useState(1);
  const [copiedKey,setCopiedKey] = useState('');
  const [estimatedUrlCount,setEstimatedUrlCount] = useState(0);
  const [startedAt,setStartedAt] = useState<number|null>(null);
  const [elapsedSeconds,setElapsedSeconds] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null); const urls = useMemo(() => [...new Set([...fileUrls,...parseTextUrls(pasted)])], [fileUrls,pasted]);
  const classified = useMemo<ClassifiedRecord[]>(
    () => records.map((r): ClassifiedRecord => {
      const normalized = normalizeResultRecord(r);
      return {
        ...normalized,
        _kind: classify(normalized),
      };
    }),
  [records]
  );
  const counts = useMemo(() => ({removed:classified.filter(r=>r._kind==='possible-removed').length,active:classified.filter(r=>r._kind==='active').length,review:classified.filter(r=>r._kind==='review').length}),[classified]);
  const filtered = useMemo(() => classified.filter(r => { const text=[r.Original_URL,r.Country,r.URL_Identifier,r.Page_Title,r.Product_Names,r.Verdict,r.Schema_Prices].join(' ').toLowerCase(); return (!query || text.includes(query.toLowerCase())) && (signalFilter==='all'||r._kind===signalFilter); }),[classified,query,signalFilter]);
  const pageSize=10; const pageCount=Math.max(1,Math.ceil(filtered.length/pageSize)); const visibleRows=filtered.slice((page-1)*pageSize,page*pageSize);
  const formattedUrls = useMemo(() => urls.map((original, index) => ({
    index,
    original,
    translated: googleTranslatedUrl(original),
  })), [urls]);

  useEffect(() => {
    if (!startedAt || job?.status === 'completed') return;
    const updateElapsed = () => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt, job?.status]);

  useEffect(() => {
    if (!jobId.trim() || job?.status === 'completed') return;
    let cancelled = false;

    const poll = async () => {
      try {
        const d = await api<JobInfo>(`/api/jobs/${encodeURIComponent(jobId.trim())}`);
        if (!cancelled) setJob(d);
      } catch (e) {
        if (!cancelled) setNotice({kind:'error', text:e instanceof Error ? e.message : 'Could not retrieve this check.'});
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobId, job?.status]);

  useEffect(() => {
    if (jobId && job?.status === 'completed' && job.conclusion === 'success' && records.length === 0) {
      void loadResults();
    }
  }, [jobId, job?.status, job?.conclusion, records.length]);

  async function loadFile(file?: File) { if(!file)return; try { const values=parseFile(await file.arrayBuffer(),file.name);setFileUrls(values);setFileName(file.name);setNotice({kind:'ok',text:`${values.length} listing URLs added.`}); } catch(e){setNotice({kind:'error',text:e instanceof Error?e.message:'Could not read that file.'});} }
  async function submitJob(){if(!urls.length)return;setBusy(true);setNotice(null);setRecords([]);setCsvContent('');setEstimatedUrlCount(urls.length);setStartedAt(Date.now());setElapsedSeconds(0);try{const d=await api<{job_id:string}>('/api/jobs',{method:'POST',body:JSON.stringify({urls})});setJobId(d.job_id);setJob({job_id:d.job_id,status:'queued'});setView('results');setNotice({kind:'ok',text:`Your check has started automatically. ${urls.length} unique listing URLs received.`});}catch(e){setNotice({kind:'error',text:e instanceof Error?e.message:'Could not start this check.'});}finally{setBusy(false);}}
  async function checkJob(){if(!jobId.trim())return;setBusy(true);setNotice(null);try{const d=await api<JobInfo>(`/api/jobs/${encodeURIComponent(jobId.trim())}`);setJob(d);const message=d.status==='completed'?(d.conclusion==='success'?'Your results are ready to review.':'The check finished with issues. Please review its status.'):d.status==='in_progress'?'Your listings are being checked. Check back shortly.':'Your check is in the queue.';setNotice({kind:d.status==='completed'&&d.conclusion==='success'?'ok':'info',text:message});}catch(e){setNotice({kind:'error',text:e instanceof Error?e.message:'Could not retrieve this check.'});}finally{setBusy(false);}}
  async function loadResults(){if(!jobId.trim())return;setBusy(true);setNotice(null);try{const res=await fetch(`/api/jobs/${encodeURIComponent(jobId.trim())}/results`);if(!res.ok){const b=await res.json().catch(()=>({}));throw new Error(b.error||`Could not load results (${res.status})`);}const zip=await JSZip.loadAsync(await res.blob());const file=Object.values(zip.files).find(f=>!f.dir&&f.name.toLowerCase().endsWith('.csv'));if(!file)throw new Error('The report file was not found.');const csv=await file.async('text');const wb=XLSX.read(csv,{type:'string'});const sheet=wb.Sheets[wb.SheetNames[0]];const rows=XLSX.utils.sheet_to_json<Record<string,unknown>>(sheet,{defval:''});const parsed=rows.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,String(v??'')])) as ResultRecord);setCsvContent(csv);setRecords(parsed);setPage(1);setQuery('');setSignalFilter('all');setNotice({kind:'ok',text:`${parsed.length} results are ready. Review them below before downloading.`});setTimeout(()=>document.getElementById('results-preview')?.scrollIntoView({behavior:'smooth',block:'start'}),80);}catch(e){setNotice({kind:'error',text:e instanceof Error?e.message:'Could not load the results.'});}finally{setBusy(false);}}
  function downloadCsv(){if(!csvContent)return;const blob=new Blob([csvContent],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`${jobId||'ml-check'}-full-report.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice({kind:'ok',text:'Your full report has been downloaded.'});}
  async function copyOne(key: string, text: string) {
    try {
      await copyText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(current => current === key ? '' : current), 1800);
    } catch {
      setNotice({kind:'error', text:'Copying was blocked by the browser. Please copy the link manually.'});
    }
  }
  async function copyAll() {
    const text = formattedUrls.map(({original, translated}) => `Original: ${original}\nGoogle Translate: ${translated}`).join('\n\n');
    await copyOne('all', text);
  }
  const statusLabel=job?.status==='completed'?(job.conclusion==='success'?'Completed':'Finished with issues'):job?.status==='in_progress'?'In progress':job?.status==='queued'?'Queued':'Waiting';
  const estimatedSeconds = Math.max(estimatedUrlCount * 2, 20);
  const progressPercent = job?.status === 'completed'
    ? 100
    : job?.status === 'in_progress'
      ? Math.min(92, Math.max(12, Math.round((elapsedSeconds / estimatedSeconds) * 100)))
      : Math.min(10, estimatedUrlCount ? 8 : 0);
  const remainingSeconds = job?.status === 'completed'
    ? 0
    : Math.max(0, estimatedSeconds - elapsedSeconds);

  return <div className="shell">
    <div className="ticker"><span>✳ LISTING CHECKER CLUB</span><span>MARKETPLACE SIGNALS, MADE SIMPLE</span><span>✳ MERCADO LIBRE MONITOR</span><span>MARKETPLACE SIGNALS, MADE SIMPLE</span></div>
    <header className="topbar"><button className="brand" onClick={()=>setView('new')}><span className="brand-mark">ML</span><span>CHECK<span className="red-dot">.</span></span></button><nav><button className={view==='new'?'selected':''} onClick={()=>{setView('new');setNotice(null)}}><span>01</span> New check</button><button className={view==='results'?'selected':''} onClick={()=>{setView('results');setNotice(null)}}><span>02</span> Check results</button></nav><div className="system"><i/> READY <CircleHelp size={17}/></div></header>
    <main><section className="hero"><div className="hero-copy"><div className="eyebrow"><Sparkles size={15}/> YOUR MARKETPLACE SIDEKICK</div><h1>KEEP AN EYE<br/><em>ON THE</em> <span>LISTINGS.</span></h1><p>Drop your Mercado Libre URLs. We’ll do the checking while you get on with your day.</p><button className="hero-button" onClick={()=>document.getElementById('workbench')?.scrollIntoView({behavior:'smooth'})}>LET’S CHECK <ArrowDown size={16}/></button></div><div className="hero-art" aria-hidden="true"><div className="sunburst"/><div className="orbit orbit-a"/><div className="orbit orbit-b"/><div className="art-card"><div className="art-card-top"><span>ML / 01</span><span>MONITORING CLUB</span></div><div className="magnifier"><Search size={90} strokeWidth={3}/><b>✳</b></div><div className="art-card-bottom">LISTINGS<br/><strong>UNDER WATCH</strong></div></div><div className="sticker sticker-yellow">GOOD<br/>FINDS!</div><div className="sticker sticker-blue">CHECK<br/>IT OUT ↗</div><div className="spark spark-one">✳</div><div className="spark spark-two">✦</div><div className="art-caption">A LITTLE LESS GUESSWORK. A LOT MORE CHECKING.</div></div><div className="hero-vertical">EST. FOR CURIOUS CHECKERS · VOL. 01</div></section>
    <section className="workbench" id="workbench"><div className="section-head"><div><div className="eyebrow ink">✳ THE CHECKING DESK</div><h2>{view==='new'?'Ready, set, check.':'Your check, your results.'}</h2><p>{view==='new'?'Add your listings and we’ll take it from here.':'Follow your check and review the results.'}</p></div><div className="issue"><span>FIELD NOTES</span><b>NO. 001</b><small>ML MONITOR</small></div></div>
    <nav className="workbench-switcher" aria-label="Switch between check sections"><button type="button" className={view==='new'?'selected':''} aria-current={view==='new'?'page':undefined} onClick={()=>{setView('new');setNotice(null)}}><span>01</span> New check</button><button type="button" className={view==='results'?'selected':''} aria-current={view==='results'?'page':undefined} onClick={()=>{setView('results');setNotice(null)}}><span>02</span> Check results</button></nav>
    <div className="desk-grid"><section className="form-panel">{view==='new'?<><div className="panel-title"><div className="step">01</div><div><h3>Bring your listings</h3><p>Upload a file or paste URLs below.</p></div><span className="title-star">✳</span></div><div className={`dropzone ${dragging?'dragging':''}`} onDragOver={e=>{e.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);void loadFile(e.dataTransfer.files[0])}}><input ref={fileRef} hidden type="file" accept=".csv,.xlsx,.xls,.txt" onChange={e=>void loadFile(e.target.files?.[0])}/><div className="upload-icon"><Upload size={22}/></div><div className="drop-copy"><b>{fileName||'Drop your file right here'}</b><span>CSV · XLSX · XLS · TXT</span></div><button className="browse" onClick={()=>fileRef.current?.click()}>BROWSE FILES <ArrowUpRight size={14}/></button></div><div className="or-line"><span>OR PASTE YOUR URLS</span></div><label className="field-label" htmlFor="urls">LISTING URLS <small>ONE PER LINE</small></label><textarea id="urls" value={pasted} onChange={e=>setPasted(e.target.value)} placeholder={'https://www.mercadolibre.com.ar/...\nhttps://articulo.mercadolibre.com.mx/...'} rows={5}/>    <div className="input-meta"><span>✓ &nbsp;Duplicate URLs are automatically removed.</span><b>{urls.length} UNIQUE URL{urls.length===1?'':'S'}</b></div>
    {formattedUrls.length>0&&<div className="formatted-links"><div className="formatted-links-head"><div><b>Formatted links</b><span>Original and Google Translate links for manual checking</span></div><button type="button" className="copy-all" onClick={()=>void copyAll()}>{copiedKey==='all'?'COPIED ✓':'COPY ALL LINKS'}</button></div><div className="formatted-links-list">{formattedUrls.map(({index,original,translated})=>{const key=`url-${index}`;return <div className="formatted-link-row" key={original}><span className="formatted-index">{String(index+1).padStart(2,'0')}</span><div className="formatted-link-values"><div><small>ORIGINAL</small><a href={original} target="_blank" rel="noreferrer">{original}</a></div><div><small>GOOGLE TRANSLATE</small>{translated?<a href={translated} target="_blank" rel="noreferrer">{translated}</a>:<span>Unable to format this URL</span>}</div></div><button type="button" className="copy-link" onClick={()=>void copyOne(key,translated?`Original: ${original}\nGoogle Translate: ${translated}`:`Original: ${original}`)}>{copiedKey===key?'COPIED':'COPY'}</button></div>})}</div></div>}
    <div className="submit-line"><div className="privacy"><ShieldCheck size={16}/> Your listing links are handled securely.</div><button className="primary" disabled={!urls.length||busy} onClick={()=>void submitJob()}>{busy?<><LoaderCircle className="spin" size={17}/> STARTING</>:<>START CHECKING <ArrowRight size={17}/></>}</button></div></>:<><div className="panel-title"><div className="step blue-step">02</div><div><h3>Find your check</h3><p>Enter the reference from your submission.</p></div><span className="title-star blue-star">✳</span></div><label className="field-label" htmlFor="jobid">CHECK REFERENCE</label><input className="job-input" id="jobid" value={jobId} onChange={e=>setJobId(e.target.value)} placeholder="Enter your check reference"/><div className="submit-line result-line"><button className="primary" disabled={!jobId.trim()||busy} onClick={()=>void checkJob()}>{busy?<LoaderCircle className="spin" size={17}/>:<RefreshCw size={16}/>} CHECK PROGRESS</button>{job?.artifact_ready&&<button className="secondary" disabled={busy} onClick={()=>void loadResults()}>{busy?<LoaderCircle className="spin" size={16}/>:<Search size={16}/>} VIEW RESULTS</button>}</div>{job&&<div className="job-card"><div className="job-card-head"><span>CHECK STATUS</span><b className={`status ${job.status}`}>{statusLabel}</b>    </div><strong>{job.job_id}</strong><div className="progress-block"><div className="progress-meta"><span>{job.status==='completed'?'Finished':'Checking automatically'}</span><b>{job.status==='completed'?'100%':`${progressPercent}%`}</b></div><div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}><div className="progress-fill" style={{width:`${progressPercent}%`}}/></div><small>{job.status==='completed'?'Results are ready.':`Elapsed ${elapsedSeconds}s · estimated ${remainingSeconds}s remaining`}</small></div><p>{job.status==='completed'&&job.conclusion==='success'?'Your check is complete. Your results are ready to review.':job.status==='in_progress'?'Your listings are being checked automatically.':'Your check is in the queue. It updates automatically.'}</p></div>}</>}{notice&&<div className={`notice ${notice.kind}`}><span>{notice.kind==='ok'?<CheckCircle2 size={17}/>:notice.kind==='error'?<X size={17}/>:<Activity size={17}/>}</span>{notice.text}</div>}</section>
    <aside className="side-panel"><div className="tip-card"><div className="tip-top"><span>THE QUICK GUIDE</span><span>✳ 03 STEPS</span></div><h3>Easy as<br/><em>one, two,</em><br/>check.</h3><ol><li><b>01</b><span><strong>Add URLs</strong><small>Paste them in or upload a file.</small></span></li><li><b>02</b><span><strong>Start checking</strong><small>We review each listing page.</small></span></li><li><b>03</b><span><strong>Review your results</strong><small>Preview first, then download your report.</small></span></li></ol><div className="tip-doodle">✳</div></div><div className="side-note"><span className="note-icon"><FileSpreadsheet size={19}/></span><div><b>FILE TIP</b><p>For spreadsheets, use a column titled URL, Link or Listing URL.</p></div></div><div className="side-note blue-note"><span className="note-icon"><Clock3 size={19}/></span><div><b>GOOD TO KNOW</b><p>Longer lists may take a little time. You can return with your check reference.</p></div></div></aside></div>
    {records.length > 0 && view === 'results' && (
      <section className="preview" id="results-preview">
        <div className="preview-head">
          <div>
            <span>YOUR RESULTS</span>
            <h3>Fresh from the checker.</h3>
            <p>Review the signals below. Possible unavailable results should be independently confirmed.</p>
          </div>
          <span className="row-total">{records.length} LISTINGS</span>
        </div>
        <div className="result-summary">
          <div className="summary-tile summary-green"><strong>{counts.removed}</strong><span>Possible unavailable</span></div>
          <div className="summary-tile summary-red"><strong>{counts.active}</strong><span>Likely active</span></div>
          <div className="summary-tile summary-amber"><strong>{counts.review}</strong><span>Needs review</span></div>
        </div>
        <div className="result-toolbar">
          <label className="result-search"><Search size={16}/><input value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}} placeholder="Search URL, product, ID or country"/></label>
          <label className="result-filter"><Filter size={15}/><select value={signalFilter} onChange={e=>{setSignalFilter(e.target.value);setPage(1)}}><option value="all">All results</option><option value="possible-removed">Possible unavailable</option><option value="active">Likely active</option><option value="review">Needs review</option></select></label>
        </div>
        <div className="table-wrap">
          <table className="results-table">
            <thead>
              <tr><th>ORIGINAL URL</th><th>GOOGLE TRANSLATE URL</th><th>COUNTRY</th><th>PRODUCT ID</th><th>HTTP</th><th>RESULT</th><th>PRODUCT / PAGE TITLE</th><th>PRICE FOUND</th></tr>
            </thead>
            <tbody>
              {visibleRows.map((r, i) => {
                const kind = r._kind as SignalKind;
                const originalUrl = r.Original_URL || '';
                const translatedUrl = googleTranslatedUrl(originalUrl || r.Final_URL || '');
                return (
                  <tr key={`${originalUrl || r.URL_Identifier || 'listing'}-${i}`}>
                    <td className="url-cell">
                      {originalUrl
                        ? <a className="listing-link" href={originalUrl} target="_blank" rel="noreferrer" title={originalUrl}>{originalUrl} <ArrowUpRight size={12}/></a>
                        : <span className="missing-link">Not available</span>}
                    </td>
                    <td className="url-cell">
                      {translatedUrl
                        ? <a className="listing-link" href={translatedUrl} target="_blank" rel="noreferrer" title={translatedUrl}>{translatedUrl} <ArrowUpRight size={12}/></a>
                        : <span className="missing-link">Not available</span>}
                    </td>
                    <td>{r.Country || '—'}</td>
                    <td className="mono-cell">{r.URL_Identifier || '—'}</td>
                    <td><span className="http-code">{r.HTTP_Status || '—'}</span></td>
                    <td><span className={`signal-pill ${kind}`}><i/>{signalLabel(kind)}</span><small className="verdict-detail">{(r.Verdict || '').replaceAll('_', ' ').toLowerCase()}</small></td>
                    <td className="product-cell">{r.Product_Names || r.Page_Title || '—'}</td>
                    <td>{r.Schema_Prices || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && <div className="empty-results">No results match your search or filter.</div>}
        </div>
        <div className="table-footer">
          <span>Showing {filtered.length ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, filtered.length)} of {filtered.length} listings</span>
          <div className="pagination">
            <button disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>PREVIOUS</button>
            <span>{page} / {pageCount}</span>
            <button disabled={page >= pageCount} onClick={() => setPage(p => Math.min(pageCount, p + 1))}>NEXT</button>
          </div>
        </div>
        <div className="download-panel">
          <div><b>Your full report is ready</b><span>Includes all collected evidence fields, not just the preview columns.</span></div>
          <button className="download-report" onClick={downloadCsv}><Download size={17}/> DOWNLOAD FULL CSV</button>
        </div>
        <p className="classification-note"><strong>How to read these signals:</strong> Green indicates wording or structured data suggesting a listing may be unavailable. Red indicates a purchase or availability signal was found. These are indicators, not definitive proof of removal or successful checkout. Blocked pages and unclear results are marked for review.</p>
      </section>
    )}
    </section></main><footer><div className="footer-brand">ML CHECK<span>.</span></div><p>BUILT FOR BETTER LISTING VISIBILITY.</p><div className="footer-mark">✳</div></footer></div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
