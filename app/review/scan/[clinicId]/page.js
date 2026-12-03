'use client';

// Doctor review scanner (QR target) — /review/scan/<clinic_id>
//
// Flow:
//   1. Patient taps a star rating.
//   2. 1–2 stars → private feedback form, saved to Supabase `review_feedback`
//      so the clinic can follow up. A small "post on Google anyway" link is
//      kept on that screen: Google's review policy forbids "review gating"
//      (only steering happy patients to Google), so the public option must
//      stay available to everyone.
//   3. 3–5 stars → choose "Write with AI assistant" (tap chips, we write it)
//      or "Write it myself" (keep as written / fix grammar / fix grammar + AI touch).
//   4. Result is editable, then Copy & Open Google Review.
//
// Reads the same `clinics` row as /review/doctor/<id>, so any onboarded
// doctor works here too. Specialty-specific chips exist for gynecology;
// other specialties get generic chips.

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';

const THEME = {
  primary: '#db2777',
  dark: '#be185d',
  gradient: 'linear-gradient(135deg,#ec4899 0%,#be185d 100%)',
  light: '#fdf2f8',
  ring: '#fbcfe8',
  bg: 'linear-gradient(160deg,#fdf2f8 0%,#fce7f3 50%,#f5f3ff 100%)',
};

// ── Seeded RNG ───────────────────────────────────────────────
function seeded(seed) {
  let s = ((seed + 1) * 2654435761) >>> 0;
  return () => { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}
const pick = (a, r) => a[Math.floor(r() * a.length)];
function shuffle(a, r) {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; }
  return x;
}

function areaOf(loc) {
  const parts = (loc || '').split(',').map(s => s.trim()).filter(p => p && !/^\d+$/.test(p) && !/^(no\.?|#|shop)\b/i.test(p));
  return parts[0] || 'Bengaluru';
}

// ── Mechanical cleanup (capitals, "i" → "I", Dr. formatting, end punctuation)
function cleanTypedText(rawText) {
  let text = (rawText || '').trim();
  if (!text) return '';
  text = text.replace(/\bdr\.?\s*([a-z])/gi, (_, first) => `Dr. ${first.toUpperCase()}`);
  text = text.replace(/\bi\s+m\b/gi, "I'm");
  text = text.replace(/\bi\b/g, 'I');
  text = text.replace(/\s+([,.!?])/g, '$1');
  text = text.replace(/([,.!?])(?=[A-Za-z])/g, '$1 ');
  text = text.replace(/(^|[.!?]\s+)([a-z])/g, (m, p1, p2) => p1 + p2.toUpperCase());
  if (!/[.!?]$/.test(text)) text += '.';
  text = text.replace(/\s{2,}/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Spelling/grammar via the free /api/polish route (LanguageTool), then the
// mechanical pass. Falls back to the mechanical pass alone on any failure.
async function fixGrammar(rawText) {
  try {
    const res = await fetch('/api/polish', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: rawText }),
    });
    if (!res.ok) throw new Error('polish failed');
    const data = await res.json();
    if (!data.polished) throw new Error('empty');
    return cleanTypedText(data.polished);
  } catch {
    return cleanTypedText(rawText);
  }
}

// ── Chips ────────────────────────────────────────────────────
// `phrase` is how the chip reads inside a sentence. `surgical` marks chips
// whose wording is only used when the patient actually picked them.
const GYN_REASONS = [
  { key: 'pregnancy', label: '🤰 Pregnancy care', phrase: 'my pregnancy care' },
  { key: 'delivery', label: '👶 Normal delivery', phrase: 'my normal delivery' },
  { key: 'csection', label: '🏥 C-section', phrase: 'my C-section delivery', surgical: true },
  { key: 'pcos', label: '🩺 PCOS / PCOD', phrase: 'my PCOS treatment' },
  { key: 'periods', label: '📅 Period problems', phrase: 'my irregular periods' },
  { key: 'fertility', label: '🌱 Fertility', phrase: 'fertility treatment' },
  { key: 'checkup', label: "✅ Routine check-up", phrase: "a routine women's health check-up" },
  { key: 'surgery', label: '🔬 Surgery / procedure', phrase: 'my gynecological surgery', surgical: true },
];

const GENERIC_REASONS = [
  { key: 'consult', label: '🩺 Consultation', phrase: 'my consultation' },
  { key: 'followup', label: '🔁 Follow-up', phrase: 'my follow-up visits' },
  { key: 'checkup', label: '✅ Check-up', phrase: 'a routine check-up' },
  { key: 'surgery', label: '🔬 Surgery / procedure', phrase: 'my procedure', surgical: true },
];

const LIKED = [
  { key: 'listened', label: '👂 Listened patiently', lines: ['listened patiently to every concern I had', 'gave me time without rushing me', 'heard me out completely before suggesting anything'] },
  { key: 'explained', label: '💬 Explained clearly', lines: ['explained everything in simple, clear language', 'took the time to explain each step of the treatment', 'answered all my questions without making me feel silly for asking'] },
  { key: 'comfortable', label: '🤝 Made me comfortable', lines: ['made me feel comfortable from the very first visit', 'put me at ease when I was nervous', 'made what could have been an awkward visit feel completely comfortable'] },
  { key: 'caring', label: '💗 Gentle & caring', lines: ['was gentle, warm and genuinely caring', 'treated me with real kindness', 'showed genuine care and empathy throughout'] },
  { key: 'diagnosis', label: '🎯 Accurate diagnosis', lines: ['got to the root of the problem quickly', 'diagnosed the issue accurately', 'did not prescribe unnecessary tests or medicines'] },
  { key: 'staff', label: '👩‍⚕️ Helpful staff', lines: ['the staff were polite and helpful', 'the support staff were kind and well organised', 'the nurses and front desk were very supportive'] },
  { key: 'wait', label: '⏱️ Short waiting time', lines: ['the waiting time was short', 'the appointment ran on time', 'I did not have to wait long'] },
  { key: 'followup', label: '📞 Good follow-up', lines: ['was reachable for follow-up questions', 'followed up properly after the visit', 'checked on my progress at every follow-up'] },
];

const isGyn = (spec) => /gyn|obstet|women/i.test(spec || '');

// ── AI-assistant review writer ───────────────────────────────
function writeAssistedReview({ doctor, stars, reasonKeys, likedKeys, ownWords, variant }) {
  const r = seeded(variant);
  const name = doctor.doctor_name || 'The doctor';
  const area = areaOf(doctor.location);
  const gyn = isGyn(doctor.specialization);
  const role = gyn ? pick(['gynecologist', 'gynaecologist', 'gynecologist and obstetrician'], r) : (doctor.specialization || 'doctor').toLowerCase();
  const reasons = (gyn ? GYN_REASONS : GENERIC_REASONS).filter(x => reasonKeys.includes(x.key));
  const liked = LIKED.filter(x => likedKeys.includes(x.key));
  const reasonPhrase = reasons.length
    ? reasons.map(x => x.phrase).slice(0, 2).join(' and ')
    : (gyn ? 'a gynecology concern' : 'a health concern');

  const sentences = [];

  // Opener
  if (stars === 5) {
    sentences.push(pick([
      `I consulted ${name} for ${reasonPhrase} and had a wonderful experience.`,
      `Visited ${name} for ${reasonPhrase}, and I'm so glad I did.`,
      `${name} looked after me for ${reasonPhrase} and I couldn't have asked for a better doctor.`,
      `Very happy with ${name}, whom I consulted for ${reasonPhrase}.`,
      `My experience with ${name} for ${reasonPhrase} was excellent from start to finish.`,
    ], r));
  } else if (stars === 4) {
    sentences.push(pick([
      `I consulted ${name} for ${reasonPhrase} and had a good experience overall.`,
      `Visited ${name} for ${reasonPhrase} and was quite satisfied.`,
      `Good experience with ${name} for ${reasonPhrase}.`,
    ], r));
  } else {
    sentences.push(pick([
      `I consulted ${name} for ${reasonPhrase}. The experience was okay overall.`,
      `Visited ${name} for ${reasonPhrase}. A decent experience, with some room for improvement.`,
    ], r));
  }

  // What they liked (up to 3 chips, each its own varied line)
  const likedLines = shuffle(liked, r).slice(0, 3).map(l => pick(l.lines, r));
  const doctorLines = likedLines.filter(l => !/^(the |I )/.test(l));
  const otherLines = likedLines.filter(l => /^(the |I )/.test(l));
  if (doctorLines.length === 1) {
    sentences.push(`${pick(['The doctor', name.split(' ').slice(0, 2).join(' ')], r)} ${doctorLines[0]}.`);
  } else if (doctorLines.length >= 2) {
    sentences.push(`The doctor ${doctorLines.slice(0, -1).join(', ')} and ${doctorLines[doctorLines.length - 1]}.`);
  }
  otherLines.forEach(l => sentences.push(l.charAt(0).toUpperCase() + l.slice(1) + '.'));

  // Patient's own words (already grammar-fixed)
  if (ownWords) sentences.push(ownWords);

  // Closing — keyword + area, tone matched to stars
  if (stars === 5) {
    sentences.push(pick([
      `Highly recommend ${name} to anyone looking for a good ${role} in ${area}.`,
      `One of the best ${plural(role)} in ${area}, in my experience.`,
      `If you're looking for a caring ${role} in ${area}, I'd recommend ${name} without hesitation.`,
      `Grateful for the care, and happy to recommend ${name} to other women in ${area}.`,
    ].filter(s => gyn || !/women/.test(s)), r));
  } else if (stars === 4) {
    sentences.push(pick([
      `Would recommend ${name} if you need a ${role} in ${area}.`,
      `A good ${role} to consult in ${area}.`,
    ], r));
  } else {
    sentences.push(pick([
      `The consultation itself was fine.`,
      `Would consider visiting again.`,
    ], r));
  }

  return sentences.join(' ').replace(/\s{2,}/g, ' ').trim();
}

// ── "Fix grammar + AI touch": the patient's own (grammar-fixed) words, plus
// one or two keyword sentences. Surgery wording only if they mention it.
function addAITouch(text, doctor, stars, variant) {
  const r = seeded(variant);
  const name = doctor.doctor_name || 'the doctor';
  const area = areaOf(doctor.location);
  const gyn = isGyn(doctor.specialization);
  const role = gyn ? pick(['gynecologist', 'gynaecologist', 'gynecologist and obstetrician'], r) : (doctor.specialization || 'doctor').toLowerCase();
  // Only name a treatment the patient actually wrote about; otherwise stay generic.
  const t = text.toLowerCase();
  const topics = gyn ? [
    [/pregnan|baby|antenatal|prenatal/, 'pregnancy care'],
    [/deliver|labou?r/, 'delivery'],
    [/c-?section|caesar|cesar/, 'C-section delivery'],
    [/pcos|pcod/, 'PCOS treatment'],
    [/period|menstru|cycle/, 'period problems'],
    [/fertil|ivf|conceiv|iui/, 'fertility treatment'],
    [/surger|operat|laparo|hysterec/, 'gynecological surgery'],
  ] : [[/surger|operat|procedure/, 'surgery']];
  const hit = topics.find(([re]) => re.test(t));
  const service = hit ? hit[1] : (gyn ? pick(["women's health", 'gynecology care'], r) : 'consultation and treatment');
  const shortName = name.split(' ').slice(0, 2).join(' ');
  const firstName = (name.replace(/^Dr\.?\s*/i, '').split(' ')[0] || '').toLowerCase();
  const named = firstName && t.includes(firstName);
  const who = named ? 'the doctor' : shortName;
  const Who = who.charAt(0).toUpperCase() + who.slice(1);
  const middle = stars >= 4 ? [
    `${Who} explained everything clearly and never rushed the consultation.`,
    `${Who} listened patiently and made me feel comfortable.`,
    `The care and attention from ${who} really stood out.`,
    `${Who} was warm, thorough and easy to talk to.`,
    `${Who} answered all my questions patiently.`,
    `${Who} made sure I understood every step of the treatment.`,
    `I felt genuinely cared for by ${who}.`,
    `${Who} was very approachable and reassuring.`,
    `${Who} took the time to understand my concerns properly.`,
    `The way ${who} explained things put me completely at ease.`,
    `${Who} was calm, kind and very professional.`,
    `I never felt rushed with ${who}.`,
  ] : [
    `${Who} explained things clearly.`,
    `The consultation itself was handled well.`,
    `${Who} answered my questions.`,
    `The treatment advice from ${who} was clear.`,
    `${Who} was professional during the consultation.`,
  ];
  const closing = stars === 5 ? [
    `Highly recommend ${name} for ${service} in ${area}.`,
    `One of the best ${plural(role)} in ${area}, in my experience.`,
    `If you need a good ${role} in ${area}, I'd recommend ${name}.`,
    `Truly one of the most caring ${plural(role)} in ${area}.`,
    `I would recommend ${name} to anyone looking for ${service} in ${area}.`,
    `Glad I chose ${name} for ${service}.`,
    `Five stars for ${name} and the team in ${area}.`,
    `Would definitely go back to ${name} for ${service}.`,
    `Grateful to have found such a good ${role} in ${area}.`,
  ] : stars === 4 ? [
    `Would recommend ${name} for ${service} in ${area}.`,
    `A good ${role} to consult in ${area}.`,
    `Overall a good experience with ${name} in ${area}.`,
    `Would visit ${name} again for ${service}.`,
    `A reliable ${role} in ${area}.`,
    `Happy with the ${service} I received from ${name}.`,
  ] : [
    `Would consider visiting again.`,
    `Overall an okay experience.`,
    `There is some room for improvement, but the consultation was fine.`,
    `An average visit overall.`,
  ];
  const extra = (r() < 0.7 ? [pick(middle, r)] : []).concat(pick(closing, r));
  return `${text} ${extra.join(' ')}`.replace(/\s{2,}/g, ' ').trim();
}

const plural = (role) => role.split(' and ').map(w => w + 's').join(' and ');
const normText = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// ── UI bits ──────────────────────────────────────────────────
const ANIM = `
  @keyframes fadeInUp { from{opacity:0;transform:translateY(20px)} to{opacity:1;transform:translateY(0)} }
  @keyframes spin{to{transform:rotate(360deg)}}
  .anim-up{animation:fadeInUp 0.4s ease-out both}
  @media(max-width:640px){ .card{ padding:20px !important; } }
`;
const card = { background: '#fff', borderRadius: 24, padding: 28, boxShadow: '0 8px 40px rgba(219,39,119,0.10)', border: `1px solid ${THEME.ring}` };
const h2 = { fontSize: 20, fontWeight: 800, color: '#0f172a', margin: '0 0 6px', textAlign: 'center' };
const sub = { color: '#64748b', fontSize: 14, margin: '0 0 20px', textAlign: 'center' };
const input = { width: '100%', padding: '12px 14px', borderRadius: 12, border: '2px solid #e2e8f0', fontSize: 14, fontFamily: 'inherit', color: '#0f172a', boxSizing: 'border-box', outline: 'none' };
const primaryBtn = (enabled = true) => ({ width: '100%', padding: 16, borderRadius: 14, background: enabled ? THEME.gradient : '#e2e8f0', color: '#fff', border: 'none', fontWeight: 800, fontSize: 15, cursor: enabled ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 });
const ghostBtn = { width: '100%', padding: 12, borderRadius: 14, background: 'transparent', color: '#94a3b8', border: 'none', fontWeight: 500, fontSize: 13, cursor: 'pointer' };
const Spinner = () => <div style={{ width: 18, height: 18, border: '3px solid rgba(255,255,255,0.35)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />;

function Chip({ active, onClick, children }) {
  return (
    <button onClick={onClick} style={{ padding: '9px 14px', borderRadius: 100, border: `2px solid ${active ? THEME.primary : '#e2e8f0'}`, background: active ? THEME.light : '#fff', color: active ? THEME.dark : '#475569', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
      {children}
    </button>
  );
}

const STAR_LABELS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent'];

export default function DoctorScanPage({ params }) {
  const { clinicId } = params;
  const [doctor, setDoctor] = useState(null);
  const [notFound, setNotFound] = useState(false);

  // 'rate' | 'feedback' | 'feedbackDone' | 'choose' | 'assist' | 'normal' | 'result'
  const [step, setStep] = useState('rate');
  const [stars, setStars] = useState(0);
  const [hoverStars, setHoverStars] = useState(0);

  // Low-rating feedback form
  const [fb, setFb] = useState({ name: '', phone: '', issue: '', details: '' });
  const [fbSaving, setFbSaving] = useState(false);
  const [fbError, setFbError] = useState('');

  // AI assistant
  const [reasonKeys, setReasonKeys] = useState([]);
  const [likedKeys, setLikedKeys] = useState([]);
  const [ownWords, setOwnWords] = useState('');
  const [ownWordsFixed, setOwnWordsFixed] = useState('');

  // Normal
  const [manualText, setManualText] = useState('');
  const [normalFixed, setNormalFixed] = useState('');
  // Every review already given for this doctor (normalized), so no text is
  // ever handed out twice — checked across all review types.
  const [usedTexts, setUsedTexts] = useState(() => new Set());
  const [dupWarning, setDupWarning] = useState(false);
  // This visit's own rows/texts — a patient going back and re-picking must
  // not be told their own earlier text is a repeat.
  const mine = useRef({ ids: new Set(), texts: new Set() });

  const [busy, setBusy] = useState(false);
  const [resultType, setResultType] = useState(null); // 'assisted' | 'normal'
  const [resultText, setResultText] = useState('');
  const [variant, setVariant] = useState(() => Math.floor(Math.random() * 1e9));
  const [generatedReviewId, setGeneratedReviewId] = useState(null);
  const [copied, setCopied] = useState(false);

  const GOOGLE_REVIEW_URL = doctor?.google_profile_url || '';

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from('clinics').select('*').eq('id', clinicId).single();
      if (error || !data) { setNotFound(true); return; }
      setDoctor(data);
      const { data: past } = await supabase.from('generated_reviews').select('review_text').eq('clinic_id', clinicId).neq('review_type', 'feedback');
      setUsedTexts(new Set((past || []).map(x => normText(x.review_text))));
      await supabase.from('clinics').update({ scans: (data.scans || 0) + 1 }).eq('id', clinicId);
    })();
  }, [clinicId]);

  const bump = async (col) => {
    const { data: fresh } = await supabase.from('clinics').select(col).eq('id', clinicId).single();
    await supabase.from('clinics').update({ [col]: (fresh?.[col] || 0) + 1 }).eq('id', clinicId);
  };

  const logGenerated = async (type, text) => {
    mine.current.texts.add(normText(text));
    const { data } = await supabase.from('generated_reviews')
      .insert({ clinic_id: clinicId, review_type: type, review_text: text })
      .select('id').single();
    if (data) { setGeneratedReviewId(data.id); mine.current.ids.add(data.id); }
  };

  const chooseStars = (n) => {
    setStars(n);
    // Below 3 stars: send the patient to the doctor's Google Form when one is
    // set (clinics.feedback_form_url); otherwise use the built-in form below.
    if (n < 3 && doctor.feedback_form_url) {
      const u = doctor.feedback_form_url;
      // Our own /feedback form gets the star rating pre-filled.
      window.location.href = u.startsWith('/') ? `${u}${u.includes('?') ? '&' : '?'}rating=${n}` : u;
      return;
    }
    setStep(n < 3 ? 'feedback' : 'choose');
  };

  const submitFeedback = async () => {
    if (!fb.details.trim() && !fb.issue) return;
    setFbSaving(true);
    setFbError('');
    const { error } = await supabase.from('review_feedback').insert({
      clinic_id: clinicId,
      doctor_name: doctor.doctor_name,
      rating: stars,
      patient_name: fb.name.trim() || null,
      phone: fb.phone.trim() || null,
      issue: fb.issue || null,
      details: fb.details.trim() || null,
    });
    if (error) {
      // `review_feedback` table not created yet (needs an owner to run
      // supabase/review_scanner.sql). Fall back to `generated_reviews`, which
      // already accepts inserts. Name/phone are deliberately left out there:
      // that table is readable with the public key, so personal details
      // would be exposed.
      const summary = `[${stars}★ FEEDBACK] ${fb.issue ? 'Issue: ' + fb.issue + '. ' : ''}${fb.details.trim()}`.trim();
      const { error: e2 } = await supabase.from('generated_reviews')
        .insert({ clinic_id: clinicId, review_type: 'feedback', review_text: summary });
      if (e2) { setFbSaving(false); setFbError('Could not send right now. Please try again.'); return; }
    }
    setFbSaving(false);
    setStep('feedbackDone');
  };

  // Unique auto text: re-roll on an exact match already logged for this doctor.
  // Re-rolls until the text has never been given for this doctor (any type,
  // ignoring case/punctuation). Re-reads the table first so reviews made by
  // other patients since this page opened are counted too.
  const isUsed = async (text) => {
    const n = normText(text);
    if (usedTexts.has(n) && !mine.current.texts.has(n)) return true;
    const { data: dup } = await supabase.from('generated_reviews')
      .select('id').eq('clinic_id', clinicId).ilike('review_text', text.replace(/[%_\\]/g, '')).limit(5);
    return !!(dup && dup.some(row => !mine.current.ids.has(row.id)));
  };
  const makeUnique = async (make) => {
    let v = variant, text = '';
    for (let i = 0; i < 40; i++) {
      text = make(v);
      if (!(await isUsed(text))) break;
      v = v + 1 + Math.floor(Math.random() * 100000);
    }
    setVariant(v + 1);
    return text;
  };
  const uniqueAssisted = (fixedOwn) =>
    makeUnique(v => writeAssistedReview({ doctor, stars, reasonKeys, likedKeys, ownWords: fixedOwn, variant: v }));

  const handleAssist = async () => {
    if (!reasonKeys.length && !likedKeys.length && !ownWords.trim()) return;
    setBusy(true);
    const fixedOwn = ownWords.trim() ? await fixGrammar(ownWords) : '';
    setOwnWordsFixed(fixedOwn);
    const text = await uniqueAssisted(fixedOwn);
    setDupWarning(false);
    setResultText(text);
    setResultType('assisted');
    setBusy(false);
    setStep('result');
    await bump('reviews_generated');
    await logGenerated('assisted', text);
  };

  const regenerate = async () => {
    const text = await uniqueAssisted(ownWordsFixed);
    setResultText(text);
    await logGenerated('assisted', text);
  };

  // mode: 'raw' = exactly as typed | 'grammar' = spelling/grammar fixed |
  // 'grammar_ai' = grammar fixed + one or two AI keyword sentences.
  const handleNormal = async (mode) => {
    if (!manualText.trim()) return;
    setBusy(mode);
    let text = manualText.trim();
    if (mode !== 'raw') {
      const fixed = await fixGrammar(manualText);
      setNormalFixed(fixed);
      text = mode === 'grammar_ai' ? await makeUnique(v => addAITouch(fixed, doctor, stars, v)) : fixed;
    }
    // Patient's own words can't be re-rolled — warn instead if it's a repeat.
    setDupWarning(mode !== 'grammar_ai' && await isUsed(text));
    setResultText(text);
    setResultType(mode);
    setBusy(false);
    setStep('result');
    await bump('reviews_generated');
    await logGenerated(mode, text);
  };

  const regenerateAITouch = async () => {
    const text = await makeUnique(v => addAITouch(normalFixed, doctor, stars, v));
    setResultText(text);
    await logGenerated('grammar_ai', text);
  };

  const copyAndOpen = async () => {
    try { await navigator.clipboard.writeText(resultText); } catch {}
    setCopied(true);
    await bump('reviews_submitted');
    if (generatedReviewId) {
      await supabase.from('generated_reviews').update({ submitted: true, review_text: resultText }).eq('id', generatedReviewId);
    }
    setTimeout(() => {
      if (GOOGLE_REVIEW_URL) window.open(GOOGLE_REVIEW_URL, '_blank');
      setCopied(false);
    }, 600);
  };

  const toggle = (setter) => (key) => setter(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);

  if (notFound) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: THEME.light }}>
      <div style={{ textAlign: 'center', padding: 32 }}>
        <div style={{ fontSize: 64, marginBottom: 16 }}>🩺</div>
        <h2 style={{ fontSize: 22, fontWeight: 700 }}>Doctor not found</h2>
        <p style={{ color: '#6b7280', marginTop: 8 }}>Please check the link and try again.</p>
      </div>
    </div>
  );

  if (!doctor) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: THEME.light }}>
      <style>{ANIM}</style>
      <div style={{ width: 40, height: 40, border: `4px solid ${THEME.ring}`, borderTopColor: THEME.primary, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
    </div>
  );

  const gyn = isGyn(doctor.specialization);
  const reasons = gyn ? GYN_REASONS : GENERIC_REASONS;
  const subtitle = [doctor.specialization, doctor.clinic_name].filter(Boolean).join(' · ');
  const initial = (doctor.doctor_name || 'D').replace(/^Dr\.?\s*/i, '')[0];
  const shownStars = hoverStars || stars;

  return (
    <div style={{ minHeight: '100vh', background: THEME.bg, padding: '0 0 80px', fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif' }}>
      <style>{ANIM}</style>

      {/* Header */}
      <div style={{ background: THEME.gradient, padding: '0 20px' }}>
        <div style={{ maxWidth: 560, margin: '0 auto', padding: '28px 0 32px', textAlign: 'center' }}>
          <div style={{ width: 84, height: 84, borderRadius: '50%', background: 'rgba(255,255,255,0.2)', border: '3px solid rgba(255,255,255,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>
            <span style={{ color: '#fff', fontSize: 28, fontWeight: 800 }}>{initial}</span>
          </div>
          <h1 style={{ color: '#fff', fontSize: 22, fontWeight: 800, margin: '0 0 6px' }}>{doctor.doctor_name}</h1>
          {subtitle && (
            <div style={{ display: 'inline-block', background: 'rgba(255,255,255,0.18)', borderRadius: 100, padding: '5px 14px', fontSize: 12, color: '#fff', fontWeight: 600 }}>{subtitle}</div>
          )}
        </div>
      </div>

      <div style={{ maxWidth: 560, margin: '0 auto', padding: '28px 16px 0' }}>

        {/* ══ 1. Rating ══ */}
        {step === 'rate' && (
          <div className="anim-up card" style={card}>
            <h2 style={h2}>How was your visit?</h2>
            <p style={sub}>Tap a star to rate {doctor.doctor_name}</p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginBottom: 10 }} onMouseLeave={() => setHoverStars(0)}>
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} aria-label={`${n} star${n > 1 ? 's' : ''}`}
                  onMouseEnter={() => setHoverStars(n)} onClick={() => chooseStars(n)}
                  style={{ background: 'none', border: 'none', fontSize: 44, lineHeight: 1, cursor: 'pointer', color: n <= shownStars ? '#fbbf24' : '#e5e7eb', padding: 2, transition: 'transform 0.15s', transform: n <= shownStars ? 'scale(1.08)' : 'none' }}>
                  ★
                </button>
              ))}
            </div>
            <p style={{ textAlign: 'center', color: '#94a3b8', fontSize: 14, fontWeight: 600, minHeight: 20, margin: 0 }}>{STAR_LABELS[shownStars] || ''}</p>
          </div>
        )}

        {/* ══ 2a. Low rating → private feedback ══ */}
        {step === 'feedback' && (
          <div className="anim-up card" style={card}>
            <div style={{ textAlign: 'center', fontSize: 36, marginBottom: 8 }}>🙏</div>
            <h2 style={h2}>We're sorry it wasn't a good experience</h2>
            <p style={sub}>Tell us what went wrong. This goes straight to the clinic team so they can fix it and get back to you.</p>

            <p style={{ fontSize: 13, fontWeight: 700, color: '#374151', margin: '0 0 8px' }}>What was the main issue?</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
              {['Long waiting time', 'Treatment / diagnosis', "Doctor's behaviour", 'Staff behaviour', 'Billing / charges', 'Cleanliness', 'Other'].map(i => (
                <Chip key={i} active={fb.issue === i} onClick={() => setFb(f => ({ ...f, issue: f.issue === i ? '' : i }))}>{i}</Chip>
              ))}
            </div>

            <textarea value={fb.details} onChange={e => setFb(f => ({ ...f, details: e.target.value }))}
              placeholder="Please share the details…" style={{ ...input, minHeight: 110, resize: 'vertical', marginBottom: 12 }} />
            <input value={fb.name} onChange={e => setFb(f => ({ ...f, name: e.target.value }))} placeholder="Your name (optional)" style={{ ...input, marginBottom: 12 }} />
            <input value={fb.phone} onChange={e => setFb(f => ({ ...f, phone: e.target.value }))} placeholder="Phone number, so we can call you back (optional)" inputMode="tel" style={{ ...input, marginBottom: 16 }} />

            {fbError && <p style={{ color: '#dc2626', fontSize: 13, margin: '0 0 12px', textAlign: 'center' }}>{fbError}</p>}
            <button onClick={submitFeedback} disabled={fbSaving || (!fb.details.trim() && !fb.issue)} style={primaryBtn(!!(fb.details.trim() || fb.issue))}>
              {fbSaving ? <><Spinner /> Sending…</> : 'Send feedback to the clinic'}
            </button>
            <button onClick={() => { setStars(0); setStep('rate'); }} style={{ ...ghostBtn, marginTop: 6 }}>← Change rating</button>
            {GOOGLE_REVIEW_URL && (
              <p style={{ textAlign: 'center', fontSize: 12, color: '#94a3b8', margin: '10px 0 0' }}>
                Prefer to post publicly? <a href={GOOGLE_REVIEW_URL} target="_blank" rel="noreferrer" style={{ color: '#94a3b8' }}>Review on Google</a>
              </p>
            )}
          </div>
        )}

        {step === 'feedbackDone' && (
          <div className="anim-up card" style={{ ...card, textAlign: 'center' }}>
            <div style={{ fontSize: 48, marginBottom: 8 }}>💌</div>
            <h2 style={h2}>Thank you for telling us</h2>
            <p style={{ ...sub, marginBottom: 0 }}>The clinic team has your feedback{fb.phone.trim() ? ' and will call you back soon' : ''}. We're sorry again, and we'll work on it.</p>
          </div>
        )}

        {/* ══ 2b. Good rating → choose how to write ══ */}
        {step === 'choose' && (
          <div className="anim-up card" style={card}>
            <div style={{ textAlign: 'center', color: '#fbbf24', fontSize: 26, marginBottom: 6 }}>{'★'.repeat(stars)}<span style={{ color: '#e5e7eb' }}>{'★'.repeat(5 - stars)}</span></div>
            <h2 style={h2}>Thank you! How would you like to write your review?</h2>
            <p style={sub}>Pick whichever is easier for you.</p>

            <button onClick={() => setStep('assist')} style={{ ...primaryBtn(), flexDirection: 'column', gap: 4, marginBottom: 12, padding: '18px 16px' }}>
              <span>✨ Write with AI assistant</span>
              <span style={{ fontWeight: 500, fontSize: 12, opacity: 0.9 }}>Tap a few options and we'll write it for you</span>
            </button>
            <button onClick={() => setStep('normal')} style={{ width: '100%', padding: '18px 16px', borderRadius: 14, background: '#fff', color: THEME.dark, border: `2px solid ${THEME.primary}`, fontWeight: 800, fontSize: 15, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              <span>✏️ Write it myself</span>
              <span style={{ fontWeight: 500, fontSize: 12, color: '#64748b' }}>Keep it as is, fix grammar, or add an AI touch</span>
            </button>
            <button onClick={() => { setStars(0); setStep('rate'); }} style={{ ...ghostBtn, marginTop: 6 }}>← Change rating</button>
          </div>
        )}

        {/* ══ 3a. AI assistant ══ */}
        {step === 'assist' && (
          <div className="anim-up card" style={card}>
            <h2 style={h2}>✨ AI review assistant</h2>
            <p style={sub}>Pick what applies. Everything is optional.</p>

            <p style={{ fontSize: 13, fontWeight: 700, color: '#374151', margin: '0 0 8px' }}>What did you visit for?</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
              {reasons.map(x => <Chip key={x.key} active={reasonKeys.includes(x.key)} onClick={() => toggle(setReasonKeys)(x.key)}>{x.label}</Chip>)}
            </div>

            <p style={{ fontSize: 13, fontWeight: 700, color: '#374151', margin: '0 0 8px' }}>What did you like?</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
              {LIKED.map(x => <Chip key={x.key} active={likedKeys.includes(x.key)} onClick={() => toggle(setLikedKeys)(x.key)}>{x.label}</Chip>)}
            </div>

            <p style={{ fontSize: 13, fontWeight: 700, color: '#374151', margin: '0 0 8px' }}>Anything to add in your own words? <span style={{ fontWeight: 500, color: '#94a3b8' }}>(optional)</span></p>
            <textarea value={ownWords} onChange={e => setOwnWords(e.target.value)} placeholder="e.g. she guided me through my whole pregnancy"
              style={{ ...input, minHeight: 80, resize: 'vertical', marginBottom: 18 }} />

            <button onClick={handleAssist} disabled={busy || (!reasonKeys.length && !likedKeys.length && !ownWords.trim())}
              style={primaryBtn(!!(reasonKeys.length || likedKeys.length || ownWords.trim()))}>
              {busy ? <><Spinner /> Writing…</> : 'Write my review'}
            </button>
            <button onClick={() => setStep('choose')} style={{ ...ghostBtn, marginTop: 6 }}>← Back</button>
          </div>
        )}

        {/* ══ 3b. Normal ══ */}
        {step === 'normal' && (
          <div className="anim-up card" style={card}>
            <h2 style={h2}>✏️ Write your review</h2>
            <p style={sub}>Write in your own words, then choose what to do with it.</p>
            <textarea value={manualText} onChange={e => setManualText(e.target.value)} placeholder="What was your experience like?"
              style={{ ...input, minHeight: 140, resize: 'vertical', marginBottom: 16 }} />
            <button onClick={() => handleNormal('raw')} disabled={!!busy || !manualText.trim()} style={{ ...primaryBtn(!!manualText.trim()), marginBottom: 10 }}>
              {busy === 'raw' ? <><Spinner /> Preparing…</> : '📝 Keep it as I wrote it'}
            </button>
            <button onClick={() => handleNormal('grammar')} disabled={!!busy || !manualText.trim()}
              style={{ width: '100%', padding: 14, borderRadius: 14, background: '#fff', color: manualText.trim() ? THEME.dark : '#94a3b8', border: `2px solid ${manualText.trim() ? THEME.primary : '#e2e8f0'}`, fontWeight: 700, fontSize: 14, cursor: manualText.trim() ? 'pointer' : 'not-allowed', marginBottom: 10 }}>
              {busy === 'grammar' ? 'Fixing grammar…' : '✔️ Fix grammar only'}
            </button>
            <button onClick={() => handleNormal('grammar_ai')} disabled={!!busy || !manualText.trim()}
              style={{ width: '100%', padding: 14, borderRadius: 14, background: manualText.trim() ? THEME.light : '#fff', color: manualText.trim() ? THEME.dark : '#94a3b8', border: `2px solid ${manualText.trim() ? THEME.ring : '#e2e8f0'}`, fontWeight: 700, fontSize: 14, cursor: manualText.trim() ? 'pointer' : 'not-allowed' }}>
              {busy === 'grammar_ai' ? 'Writing…' : '✨ Fix grammar + add AI touch'}
            </button>
            <button onClick={() => setStep('choose')} style={{ ...ghostBtn, marginTop: 6 }}>← Back</button>
          </div>
        )}

        {/* ══ 4. Result ══ */}
        {step === 'result' && (
          <div className="anim-up">
            <div style={{ textAlign: 'center', marginBottom: 20 }}>
              <div style={{ fontSize: 48 }}>🎉</div>
              <h2 style={{ ...h2, marginTop: 8 }}>Your review is ready!</h2>
              <p style={{ ...sub, marginBottom: 0 }}>You can still edit it below before posting.</p>
            </div>
            <div className="card" style={{ ...card, marginBottom: 14 }}>
              <div style={{ color: '#fbbf24', fontSize: 20, marginBottom: 10 }}>{'★'.repeat(stars)}<span style={{ color: '#e5e7eb' }}>{'★'.repeat(5 - stars)}</span></div>
              {dupWarning && (
                <p style={{ background: '#fef3c7', color: '#92400e', borderRadius: 10, padding: '10px 12px', fontSize: 13, margin: '0 0 12px' }}>
                  This exact review has already been posted by someone else. Please change a few words, or use "Fix grammar + add AI touch".
                </p>
              )}
              <textarea value={resultText} onChange={e => setResultText(e.target.value)}
                style={{ ...input, minHeight: 150, resize: 'vertical', lineHeight: 1.7, fontSize: 15, marginBottom: 16 }} />
              <button onClick={copyAndOpen} disabled={!resultText.trim()}
                style={{ ...primaryBtn(), background: '#16a34a' }}>
                {copied ? '✅ Copied! Opening Google…' : '📋 Copy & Open Google Review'}
              </button>
              <p style={{ fontSize: 12, color: '#94a3b8', textAlign: 'center', margin: '10px 0 0' }}>On Google, select {stars} star{stars > 1 ? 's' : ''} and paste your review.</p>
            </div>
            {(resultType === 'assisted' || resultType === 'grammar_ai') && (
              <button onClick={resultType === 'assisted' ? regenerate : regenerateAITouch} style={{ width: '100%', padding: 13, borderRadius: 14, background: 'transparent', color: '#64748b', border: '2px solid #e2e8f0', fontWeight: 600, fontSize: 14, cursor: 'pointer', marginBottom: 8 }}>
                🔄 Write a different version
              </button>
            )}
            <button onClick={() => { setStep(resultType === 'assisted' ? 'assist' : 'normal'); setGeneratedReviewId(null); }} style={ghostBtn}>← Edit my answers</button>
          </div>
        )}

      </div>
    </div>
  );
}
