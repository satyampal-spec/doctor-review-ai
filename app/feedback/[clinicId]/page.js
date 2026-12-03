'use client';

// Standalone patient feedback form — /feedback/<clinic_id>[?rating=N]
// Basic, Google-Forms-style. The review scanner sends 1–2 star ratings here
// (via clinics.feedback_form_url). Answers go to Supabase `review_feedback`
// (anon can insert, not read; view them in the Supabase Table Editor).

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';

const ISSUES = ['Long waiting time', 'Treatment / diagnosis', "Doctor's behaviour", 'Staff behaviour', 'Billing / charges', 'Cleanliness', 'Other'];
const ACCENT = '#673ab7';

const box = { background: '#fff', borderRadius: 8, border: '1px solid #dadce0', padding: '22px 24px', marginBottom: 12 };
const label = { fontSize: 15, color: '#202124', margin: '0 0 14px', fontWeight: 500 };
const field = { width: '100%', border: 'none', borderBottom: '1px solid #dadce0', padding: '8px 0', fontSize: 14, outline: 'none', fontFamily: 'inherit', background: 'transparent', boxSizing: 'border-box' };
const Req = () => <span style={{ color: '#d93025' }}> *</span>;

export default function FeedbackForm({ params, searchParams }) {
  const { clinicId } = params;
  const initialRating = Math.min(5, Math.max(0, parseInt(searchParams?.rating, 10) || 0));
  const [doctor, setDoctor] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', issue: '', details: '', rating: initialRating });
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from('clinics').select('id, doctor_name, specialization, clinic_name').eq('id', clinicId).single();
      if (error || !data) { setNotFound(true); return; }
      setDoctor(data);
    })();
  }, [clinicId]);

  const phoneOk = /^[+\d][\d\s-]{6,}$/.test(f.phone.trim());
  const valid = phoneOk && f.issue && f.rating > 0;

  const submit = async () => {
    setTried(true);
    if (!valid) return;
    setSaving(true); setErr('');
    const { error } = await supabase.from('review_feedback').insert({
      clinic_id: clinicId,
      doctor_name: doctor.doctor_name,
      rating: f.rating,
      patient_name: f.name.trim() || null,
      phone: f.phone.trim(),
      issue: f.issue,
      details: f.details.trim() || null,
    });
    setSaving(false);
    if (error) { setErr('Could not submit. Please try again.'); return; }
    setDone(true);
  };

  const page = (children) => (
    <div style={{ minHeight: '100vh', background: '#f0ebf8', padding: '12px 12px 60px', fontFamily: 'Roboto, Arial, sans-serif' }}>
      <div style={{ maxWidth: 640, margin: '0 auto' }}>{children}</div>
    </div>
  );

  if (notFound) return page(<div style={{ ...box, marginTop: 40 }}>This form was not found.</div>);
  if (!doctor) return page(<div style={{ ...box, marginTop: 40, color: '#5f6368' }}>Loading…</div>);

  const header = (
    <div style={{ ...box, borderTop: `10px solid ${ACCENT}`, padding: '24px' }}>
      <h1 style={{ fontSize: 26, fontWeight: 400, color: '#202124', margin: '0 0 10px' }}>Patient Feedback – {doctor.doctor_name}</h1>
      <p style={{ fontSize: 14, color: '#202124', margin: 0, lineHeight: 1.6 }}>
        We're sorry your visit wasn't good. Please tell us what went wrong. The clinic team will contact you.
      </p>
      {!done && <p style={{ fontSize: 13, color: '#d93025', margin: '14px 0 0' }}>* Indicates required question</p>}
    </div>
  );

  if (done) return page(<>
    {header}
    <div style={box}>
      <p style={{ fontSize: 14, color: '#202124', margin: 0 }}>Your response has been recorded. Thank you — the clinic team will call you soon.</p>
    </div>
  </>);

  const showErr = (cond, msg) => tried && cond ? <p style={{ color: '#d93025', fontSize: 12, margin: '10px 0 0' }}>⚠ {msg}</p> : null;

  return page(<>
    {header}

    <div style={box}>
      <p style={label}>How would you rate your visit?<Req /></p>
      <div style={{ display: 'flex', gap: 6 }}>
        {[1, 2, 3, 4, 5].map(n => (
          <button key={n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setF(x => ({ ...x, rating: n }))}
            style={{ background: 'none', border: 'none', fontSize: 30, cursor: 'pointer', color: n <= f.rating ? '#fbbc04' : '#dadce0', padding: 0 }}>★</button>
        ))}
      </div>
      {showErr(!f.rating, 'This is a required question')}
    </div>

    <div style={box}>
      <p style={label}>Your name</p>
      <input value={f.name} onChange={e => setF(x => ({ ...x, name: e.target.value }))} placeholder="Your answer" style={field} />
    </div>

    <div style={box}>
      <p style={label}>Phone number<Req /></p>
      <input value={f.phone} onChange={e => setF(x => ({ ...x, phone: e.target.value }))} placeholder="Your answer" inputMode="tel" style={field} />
      {showErr(!phoneOk, f.phone.trim() ? 'Enter a valid phone number' : 'This is a required question')}
    </div>

    <div style={box}>
      <p style={label}>What went wrong?<Req /></p>
      {ISSUES.map(i => (
        <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', fontSize: 14, color: '#202124', cursor: 'pointer' }}>
          <input type="radio" name="issue" checked={f.issue === i} onChange={() => setF(x => ({ ...x, issue: i }))} style={{ width: 18, height: 18, accentColor: ACCENT }} />
          {i}
        </label>
      ))}
      {showErr(!f.issue, 'This is a required question')}
    </div>

    <div style={box}>
      <p style={label}>Please share the details</p>
      <textarea value={f.details} onChange={e => setF(x => ({ ...x, details: e.target.value }))} placeholder="Your answer" rows={3} style={{ ...field, resize: 'vertical' }} />
    </div>

    {err && <p style={{ color: '#d93025', fontSize: 13 }}>{err}</p>}
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
      <button onClick={submit} disabled={saving}
        style={{ background: ACCENT, color: '#fff', border: 'none', borderRadius: 4, padding: '10px 24px', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}>
        {saving ? 'Submitting…' : 'Submit'}
      </button>
      <button onClick={() => { setF({ name: '', phone: '', issue: '', details: '', rating: 0 }); setTried(false); }}
        style={{ background: 'none', border: 'none', color: ACCENT, fontSize: 14, cursor: 'pointer' }}>Clear form</button>
    </div>
  </>);
}
