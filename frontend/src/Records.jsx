import React, { useEffect, useRef, useState } from 'react';
import { request } from './api.js';

const types = { lab_report: 'Lab report', prescription: 'Prescription', scan: 'Scan', discharge_summary: 'Discharge summary', other: 'Other' };
const maxBytes = 5 * 1024 * 1024;
const fileContent = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(new Error('Cannot read this file. Please select it again.'));
  reader.readAsDataURL(file);
});

export function Records({ token, onExpired }) {
  const [records, setRecords] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef(true);
  const locked = useRef(false);

  const handleError = err => {
    if (!active.current) return;
    if (err.status === 401) onExpired();
    else setError(err.message || 'The record request failed. Please try again.');
  };

  async function load(before) {
    const data = await request(`/records${before ? `?before=${encodeURIComponent(before)}` : ''}`, { token });
    if (active.current) {
      setRecords(previous => before ? [...previous, ...data.records] : data.records);
      setCursor(data.nextCursor); setLoaded(true);
    }
  }

  useEffect(() => {
    active.current = true;
    load().catch(handleError).finally(() => { if (active.current) setLoading(false); });
    return () => { active.current = false; };
  }, [token]);

  async function perform(action) {
    if (locked.current || loading) return;
    locked.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (err) { handleError(err); }
    finally { locked.current = false; if (active.current) setBusy(false); }
  }

  function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = fields.get('file');
    perform(async () => {
      if (!file?.size || file.size > maxBytes) throw new Error('Choose a non-empty PDF, JPG or PNG up to 5 MiB.');
      const contentBase64 = await fileContent(file);
      await request('/records', { method: 'POST', token, timeoutMs: 45000, body: { fileName: file.name, recordType: fields.get('recordType'), description: fields.get('description'), contentBase64 } });
      if (!active.current) return;
      form.reset(); setNotice('Record uploaded and encrypted.');
      try { await load(); } catch (err) {
        if (err.status === 401) handleError(err);
        else if (active.current) setError('Upload succeeded, but the list could not refresh. Click Refresh records; do not upload again.');
      }
    });
  }

  function download(record) {
    perform(async () => {
      const blob = await request(`/records/${record.id}/download`, { token, responseType: 'blob', timeoutMs: 45000 });
      if (!active.current) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = record.fileName; document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('Download started. The downloaded copy is not encrypted.');
    });
  }

  return <section className="records-section" aria-labelledby="records-title">
    <div className="records-heading"><div><span className="eyebrow">YOUR DOCUMENTS</span><h2 id="records-title">My medical records</h2></div><button className="text-button" disabled={busy || loading} onClick={() => perform(() => load())}>Refresh records</button></div>
    <div aria-live="polite">{error && <p className="alert error" role="alert">{error}</p>}{notice && <p className="alert success">{notice}</p>}</div>
    <div className="records-grid">
      <section className="panel"><h3>Add a record</h3><p className="muted">Upload a report or prescription. Only your account can download it in this version.</p>
        <form onSubmit={upload}><fieldset disabled={busy || loading}>
          <label>Document<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png" required aria-describedby="file-help" /></label>
          <p id="file-help" className="field-help">PDF, JPG or PNG. Maximum 5 MiB. Use sample documents while testing.</p>
          <label>Record type<select name="recordType" required defaultValue="lab_report">{Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Description <span className="muted">(optional)</span><textarea name="description" maxLength={2000} rows={3} placeholder="For example, annual check-up results" /></label>
          <button type="submit" className="primary full upload-button">{busy ? 'Please wait...' : 'Upload record'}</button>
        </fieldset></form><p className="field-help">Files are encrypted on the server before storage. Sharing and AI summaries are coming later.</p>
      </section>
      <section className="panel record-list" aria-label="Saved records" aria-busy={loading || busy}>
        <h3>Saved documents</h3>
        {loading ? <p className="muted">Loading your records...</p> : !loaded ? <p className="muted">Your records could not be loaded. Use Refresh records to retry.</p> : !records.length ? <div className="records-empty"><span className="small-cross">+</span><h3>Your records will appear here</h3><p className="muted">Add your first document using the upload form.</p></div> : <ul>{records.map(record => <li key={record.id}>
          <div className="card-heading"><span className="badge">{types[record.recordType] || record.recordType}</span><span className="field-help">{Math.max(1, Math.ceil(record.sizeBytes / 1024))} KiB</span></div>
          <h4>{record.fileName}</h4>{record.description && <p className="record-description">{record.description}</p>}
          <p className="field-help">{record.storage === 'ipfs-encrypted-v1' ? 'Encrypted in IPFS' : 'Encrypted in local storage'}</p>
          <div className="record-actions"><span className="field-help">Uploaded {new Date(record.createdAt).toLocaleDateString()}</span><button className="secondary" disabled={busy || loading} onClick={() => download(record)}>Download</button></div>
        </li>)}</ul>}
        {cursor && <button className="secondary full" disabled={busy || loading} onClick={() => perform(() => load(cursor))}>Load more</button>}
      </section>
    </div>
  </section>;
}
