import React, { useState, useEffect, useRef } from 'react';
import './App.css';

// ─── pdf-lib CDN loader ───────────────────────────────────────────────────────
let pdfLibPromise = null;
function getPdfLib() {
  if (!pdfLibPromise) {
    pdfLibPromise = new Promise((resolve, reject) => {
      if (window.PDFLib) { resolve(window.PDFLib); return; }
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';
      script.onload = () => resolve(window.PDFLib);
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return pdfLibPromise;
}

// ─── Build filled PDF bytes from fieldValues (NOT flattened — editable preview) ───
async function buildEditablePdf(originalPdfBytes, fieldValues) {
  const { PDFDocument } = await getPdfLib();
  const pdfDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
  const form = pdfDoc.getForm();

  form.getFields().forEach(field => {
    const name = field.getName();
    const val = fieldValues[name];
    if (val === undefined || val === null || val === '') return;
    try {
      const type = field.constructor.name;
      if (type === 'PDFTextField') {
        field.setText(String(val));
      } else if (type === 'PDFCheckBox') {
        (val === true || val === 'Yes' || val === 'true' || val === 'On')
          ? field.check() : field.uncheck();
      } else if (type === 'PDFDropdown' || type === 'PDFOptionList') {
        try { field.select(String(val)); } catch {}
      } else if (type === 'PDFRadioGroup') {
        try { field.select(String(val)); } catch {}
      }
    } catch {}
  });

  try {
    const acroForm = form.acroForm;
    if (acroForm) {
      acroForm.set(pdfDoc.context.obj('NeedAppearances'), pdfDoc.context.obj(true));
    }
  } catch {}

  return await pdfDoc.save();
}

// ─── Build FLATTENED PDF for final download (locks values permanently) ───────
async function buildFlattenedPdf(originalPdfBytes, fieldValues) {
  const { PDFDocument } = await getPdfLib();
  const pdfDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
  const form = pdfDoc.getForm();

  form.getFields().forEach(field => {
    const name = field.getName();
    const val = fieldValues[name];
    if (val === undefined || val === null || val === '') return;
    try {
      const type = field.constructor.name;
      if (type === 'PDFTextField') {
        field.setText(String(val));
      } else if (type === 'PDFCheckBox') {
        (val === true || val === 'Yes' || val === 'true' || val === 'On')
          ? field.check() : field.uncheck();
      } else if (type === 'PDFDropdown' || type === 'PDFOptionList') {
        try { field.select(String(val)); } catch {}
      } else if (type === 'PDFRadioGroup') {
        try { field.select(String(val)); } catch {}
      }
    } catch {}
  });

  // Flatten — bakes all values into static content, makes download clean
  try { form.flatten(); } catch {}

  return await pdfDoc.save();
}

// ─── Extract all AcroForm fields + their current values from PDF bytes ────────
async function extractFieldsFromPdf(pdfBytes) {
  try {
    const { PDFDocument } = await getPdfLib();
    const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const form = pdfDoc.getForm();
    return form.getFields().map(field => {
      const name = field.getName();
      const type = field.constructor.name;
      let value = '';
      try {
        if (type === 'PDFTextField')   value = field.getText() || '';
        else if (type === 'PDFCheckBox')   value = field.isChecked() ? 'Yes' : '';
        else if (type === 'PDFDropdown')   value = field.getSelected()?.[0] || '';
        else if (type === 'PDFRadioGroup') value = field.getSelected() || '';
      } catch {}
      return { name, type, value };
    });
  } catch (e) {
    console.error('extractFieldsFromPdf:', e);
    return [];
  }
}

// ─── Landing Page ─────────────────────────────────────────────────────────────
function App() {
  const [showModal, setShowModal] = useState(false);
  const [openFaq, setOpenFaq] = useState(null);

  const faqData = [
    { question: "What services do you offer?", answer: "AI-powered ACORD form automation. Upload any insurance document and we instantly extract, validate, and fill the right ACORD forms." },
    { question: "How do I get started?", answer: "Click 'Get Started for Free', upload your documents (multiple at once), and our AI handles extraction, form selection, and auto-fill automatically." },
    { question: "What makes you different?", answer: "Carrier-grade validation with hard stops, cross-form checks, and a 6-component SQS score. No more manual re-entry or underwriter back-and-forth." },
    { question: "What's your pricing model?", answer: "Free tier for up to 10 submissions/month. Professional and Enterprise plans for unlimited processing with priority support and API access." },
  ];

  return (
    <div className="landing-container">
      <header className="landing-header">
        <div className="header-left">
          <div className="logo">acordly</div>
          <nav className="nav">
            <a href="#about">About</a>
            <a href="#platform">Platform</a>
            <a href="#pricing">Pricing</a>
            <a href="#acord">ACORD®</a>
          </nav>
        </div>
        <a href="#contact" className="btn-dark">GET IN TOUCH</a>
      </header>

      <section className="hero">
        <h1 className="hero-h1">ACORD® made easy</h1>
        <p className="hero-p">Commercial insurance, without the paperwork. Instantly convert any insurance documents into completed ACORD forms.</p>
        <button className="btn-primary" onClick={() => setShowModal(true)}>GET STARTED FOR FREE</button>
        <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" target="_blank" rel="noopener noreferrer" className="hero-link">See how it works →</a>
      </section>

      <section className="features">
        {[
          { img: "feature1.webp", title: "AI Infrastructure", desc: "Advanced AI processes your documents with 99% accuracy, reducing manual entry by 95%." },
          { img: "feature2.webp", title: "User Agnostic", desc: "Works for brokers, agents, and underwriters. No training required." },
          { img: "feature3.webp", title: "Transparent Pricing", desc: "Clear pricing with no hidden fees. Pay only for what you use." },
        ].map((f, i) => (
          <div key={i} className="feature">
            <img src={f.img} alt={f.title} className="feature-image" />
            <h3 className="feature-h3">{f.title}</h3>
            <p className="feature-p">{f.desc}</p>
          </div>
        ))}
      </section>

      <section className="quote">
        <img src="quote-image.webp" alt="Quote" className="quote-image" />
        <blockquote className="blockquote">
          "Getting to underwriting shouldn't require retyping the same data five times in a row..."
          <span className="blockquote-span">— Michelle Smith, Co-Founder &amp; CIO</span>
        </blockquote>
      </section>

      <section className="banner">
        <h2 className="banner-h2">Innovation without compromise</h2>
        <img src="https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1200&h=500&fit=crop" alt="Innovation" className="banner-image" />
        <p className="banner-p">Cutting-edge technology that moves your business forward—securely, efficiently, and at scale.</p>
      </section>

      <section className="faq">
        <div>
          <h3 className="faq-h3">What is acordly.ai?</h3>
          <p className="faq-p">We bridge the gap between insurance documents and carrier-ready ACORD submissions.</p>
        </div>
        <div className="faq-list">
          {faqData.map((item, i) => (
            <div key={i} className="faq-item-wrapper">
              <div className="faq-item" onClick={() => setOpenFaq(openFaq === i ? null : i)}>
                <span>{item.question}</span>
                <span className={`faq-icon ${openFaq === i ? 'open' : ''}`}>+</span>
              </div>
              {openFaq === i && <div className="faq-answer">{item.answer}</div>}
            </div>
          ))}
        </div>
      </section>

      <footer className="footer">
        <div><h4 className="footer-h4">About Us</h4><p className="footer-p">123 Demo Street<br />New York, NY</p></div>
        <div><h4 className="footer-h4">Contact Us</h4><p className="footer-p">email@example.com<br />(555) 555-5555</p></div>
        <div>
          <h4 className="footer-h4">Follow Us</h4>
          <p className="footer-p">
            <a href="https://instagram.com" target="_blank" rel="noopener noreferrer">Instagram</a><br />
            <a href="https://twitter.com" target="_blank" rel="noopener noreferrer">Twitter</a><br />
            <a href="https://pinterest.com" target="_blank" rel="noopener noreferrer">Pinterest</a>
          </p>
        </div>
        <div>
          <h4 className="footer-h4">Newsletter</h4>
          <p className="footer-p">Join our mailing list for the latest insights and product updates.</p>
          <input className="footer-input" placeholder="Email Address" />
          <button className="footer-button">Sign Up</button>
        </div>
      </footer>

      {showModal && <AcordModal onClose={() => setShowModal(false)} />}
    </div>
  );
}

// ─── ACORD Modal ──────────────────────────────────────────────────────────────
function AcordModal({ onClose }) {
  const API_BASE = 'http://localhost:8000';
  const dropRef  = useRef(null);

  const [files, setFiles]                     = useState([]);
  const [dragging, setDragging]               = useState(false);
  const [sessionId, setSessionId]             = useState(null);
  const [loading, setLoading]                 = useState(false);
  const [processingStage, setProcessingStage] = useState('');
  const [step, setStep]                       = useState('upload');
  const [error, setError]                     = useState(null);

  const [docSummary, setDocSummary]           = useState([]);
  const [flags, setFlags]                     = useState({});
  const [hardStops, setHardStops]             = useState([]);
  const [softStops, setSoftStops]             = useState([]);
  const [tier2Score, setTier2Score]           = useState(null);
  const [tier2Missing, setTier2Missing]       = useState([]);
  const [recommendations, setRecommendations] = useState([]);
  const [selectedForm, setSelectedForm]       = useState(null);
  const [sqs, setSqs]                         = useState(null);
  const [crossIssues, setCrossIssues]         = useState([]);

  // PDF state
  const [originalPdfBytes, setOriginalPdfBytes] = useState(null);
  const [pdfFields, setPdfFields]               = useState([]);

  // ── KEY STATE: fieldValues is the single source of truth for ALL edits ──────
  // Sidebar edits → fieldValues update → preview auto-rebuilds → download uses fieldValues
  // This ensures download ALWAYS reflects exactly what user typed in sidebar
  const [fieldValues, setFieldValues]           = useState({});
  const [previewUrl, setPreviewUrl]             = useState(null);
  const [previewLoading, setPreviewLoading]     = useState(false);
  const [downloading, setDownloading]           = useState(false);
  const [zoom, setZoom]                         = useState(100);
  const [showEditModal, setShowEditModal]       = useState(false);

  // Debounce ref for preview rebuild
  const rebuildTimer = useRef(null);

  const SQS_LABELS = {
    structural_completeness: 'Structural Completeness',
    exposure_consistency:    'Exposure Consistency',
    property_integrity:      'Property Integrity',
    loss_history_alignment:  'Loss History',
    umbrella_limit_adequacy: 'Umbrella Adequacy',
    narrative_quality:       'Narrative Quality',
  };
  const SQS_WEIGHTS = {
    structural_completeness: 25, exposure_consistency: 25,
    property_integrity: 15,      loss_history_alignment: 15,
    umbrella_limit_adequacy: 10, narrative_quality: 10,
  };

  // ─── Drag & drop ────────────────────────────────────────────────────────────
  useEffect(() => {
    const el = dropRef.current;
    if (!el) return;
    const over  = e => { e.preventDefault(); setDragging(true); };
    const leave = () => setDragging(false);
    const drop  = e => {
      e.preventDefault(); setDragging(false);
      const pdfs = Array.from(e.dataTransfer.files).filter(f => f.type === 'application/pdf');
      setFiles(prev => [...prev, ...pdfs]);
    };
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    return () => {
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
    };
  }, []);

  // ─── Auto-rebuild preview whenever fieldValues change (debounced 400ms) ─────
  // This is the CORE of the fix: any sidebar edit triggers a fresh PDF render
  useEffect(() => {
    if (!originalPdfBytes || step !== 'editor') return;
    clearTimeout(rebuildTimer.current);
    rebuildTimer.current = setTimeout(() => rebuildPreview(fieldValues), 400);
    return () => clearTimeout(rebuildTimer.current);
  }, [fieldValues, originalPdfBytes, step]);

  const gradeColor = g => ({ A:'#10b981',B:'#14b8a6',C:'#f59e0b',D:'#ef4444',F:'#dc2626' }[g]||'#6b7280');
  const barColor   = v => v >= 80 ? '#10b981' : v >= 60 ? '#f59e0b' : '#ef4444';

  const reset = () => {
    setFiles([]); setSessionId(null); setStep('upload'); setError(null);
    setDocSummary([]); setFlags({}); setHardStops([]); setSoftStops([]);
    setTier2Score(null); setTier2Missing([]); setRecommendations([]);
    setSelectedForm(null); setSqs(null); setCrossIssues([]);
    setOriginalPdfBytes(null); setPdfFields([]); setFieldValues({});
    setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
    setZoom(100);
  };

  // ─── Rebuild preview from current fieldValues (editable, not flattened) ─────
  // Uses buildEditablePdf so iframe shows filled but still-editable form
  // ─── REBUILD PREVIEW (Using Backend API instead of pdf-lib) ─────────
  // ─── REBUILD PREVIEW (Using Backend API instead of pdf-lib) ─────────
  async function rebuildPreview(values) {
    if (!sessionId) return;
    setPreviewLoading(true);
    try {
      const safeValues = {};
      Object.keys(values).forEach(key => {
        safeValues[key] = values[key] === null || values[key] === undefined ? "" : String(values[key]);
      });

      // 1. Sidebar/Modal ke changes Python backend ko bhejo
      const res = await fetch(`${API_BASE}/api/update-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, field_updates: safeValues }),
      });

      if (!res.ok) throw new Error("Backend API Error 422/500");

      // 2. Wahan se ekdum taaza (fresh) PDF bytes fetch karo
      const pdfRes = await fetch(`${API_BASE}/api/get-pdf/${sessionId}?t=${Date.now()}`);
      const pdfBytes = await pdfRes.arrayBuffer(); // <-- Yahan change hai

      // 3. ✨ NAYA LOGIC: PDF ko frontend par hi FLATTEN (Lock) kar do ✨
      const { PDFDocument } = await getPdfLib();
      const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const form = pdfDoc.getForm();
      
      try { 
        form.flatten(); // Yeh saare editable fields ko hamesha ke liye lock kar dega
      } catch (e) {
        console.warn("Flatten warning:", e);
      }
      
      const flatBytes = await pdfDoc.save();
      const blob = new Blob([flatBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      
      // 4. Iframe ko update kar do
      setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return url; });
    } catch (e) {
      console.error('rebuildPreview error:', e);
    } finally {
      setPreviewLoading(false);
    }
  }

  // ─── Upload handler ──────────────────────────────────────────────────────────
  const handleUpload = async () => {
    if (!files.length) { setError('Select at least one PDF'); return; }
    setLoading(true); setError(null);
    setProcessingStage('Identifying document types and extracting facts...');
    const fd = new FormData();
    files.forEach(f => fd.append('files', f));
    try {
      const res  = await fetch(`${API_BASE}/api/upload-declaration`, { method:'POST', body:fd });
      const data = await res.json();
      if (!data.success) {
        if (data.gate === 'tier1_fail') { setHardStops(data.missing_fields||[]); setStep('stopped'); }
        else setError(data.message || 'Upload failed');
        return;
      }
      setSessionId(data.session_id);
      setDocSummary(data.doc_summary||[]);
      setFlags(data.flags||{});
      setHardStops(data.hard_stops||[]);
      setSoftStops(data.soft_stops||[]);
      setTier2Score(data.tier2_score??null);
      setTier2Missing(data.tier2_missing||[]);
      setRecommendations(data.recommendations||[]);
      setStep('recommendations');
    } catch (e) { setError('Upload failed: '+e.message); }
    finally { setLoading(false); setProcessingStage(''); }
  };

  // ─── Select form handler ─────────────────────────────────────────────────────
  // ─── Select form handler ─────────────────────────────────────────────────────
  // ─── Select form handler ─────────────────────────────────────────────────────
  const handleSelectForm = async (formId) => {
    setLoading(true); setError(null);
    setProcessingStage('Mapping data to form fields...');
    try {
      const res  = await fetch(`${API_BASE}/api/select-form`, {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ session_id:sessionId, selected_form_id:formId }),
      });
      const data = await res.json();
      if (!data.success) { setError('Form selection failed'); return; }
      setSelectedForm(data.form); setSqs(data.sqs); setCrossIssues(data.cross_issues||[]);

      setProcessingStage('Loading PDF for editing...');
      const pdfRes   = await fetch(`${API_BASE}/api/get-pdf/${sessionId}`);
      const pdfBytes = await pdfRes.arrayBuffer();
      setOriginalPdfBytes(pdfBytes);

      const backendSchema = data.form_schema || {};
      const backendMappedData = data.mapped_data || {};

      // 🚨 FIX: Data mein se saare null values hata do
      const safeMappedData = {};
      Object.keys(backendMappedData).forEach(k => {
        safeMappedData[k] = backendMappedData[k] === null ? "" : String(backendMappedData[k]);
      });

      const fields = Object.keys(backendSchema).map(key => {
        const ft = backendSchema[key].ft;
        let type = 'PDFTextField';
        if (ft === '/Btn') type = 'PDFCheckBox'; 
        else if (ft === '/Ch') type = 'PDFDropdown'; 
        
        return { 
          name: key, 
          type: type, 
          value: safeMappedData[key] || '' 
        };
      });

      setPdfFields(fields);
      setFieldValues(safeMappedData);

      // Preview build karo (safe data ke sath)
      await rebuildPreview(safeMappedData);
      setStep('editor');
    } catch (e) { setError('Form selection failed: '+e.message); }
    finally { setLoading(false); setProcessingStage(''); }
  };

  // ─── DOWNLOAD HANDLER ─────────────────────────────────────────────────────────
  // CRITICAL FIX: Uses fieldValues (the sidebar state) to build flattened PDF.
  // Whatever user typed in sidebar fields = exactly what gets downloaded.
  // Example: If policy number was "PAC10127" but user changed it to "PAC1012",
  //          fieldValues['policyNumber'] = "PAC1012", so download has "PAC1012".
  // ─── DOWNLOAD HANDLER ─────────────────────────────────────────────────────────
  // ─── DOWNLOAD HANDLER (Option 1: Print / Save as PDF workaround) ────────────
  // ─── DOWNLOAD HANDLER ─────────────────────────────────────────────────────────
  // ─── DOWNLOAD HANDLER ───────────────────────────────────────────────
  const handleDownload = () => {
    if (!previewUrl) return;
    const a = document.createElement("a");
    a.href = previewUrl;
    a.download = (selectedForm?.form_id || "ACORD") + "_FORM_UPDATED.pdf";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };
  // ─── Sidebar field change ────────────────────────────────────────────────────
  // This is the ONLY way to edit values. Updating fieldValues triggers:
  // 1. State update (React re-render shows new value in sidebar input)
  // 2. useEffect fires → debounced rebuildPreview → iframe shows updated PDF
  // 3. handleDownload uses same fieldValues → downloaded PDF matches exactly
  const handleFieldChange = (name, value) => {
    setFieldValues(prev => ({ ...prev, [name]: value }));
  };

  // Filter out system/signature fields from sidebar
  const visibleFields = pdfFields.filter(f => {
    if (!f.name) return false;
    if (f.type === 'PDFSignatureField') return false;
    const n = f.name.toLowerCase();
    if (n === 'submit' || n === 'reset' || n === 'print') return false;
    return true;
  });

  const filledCount = visibleFields.filter(f =>
    fieldValues[f.name] && fieldValues[f.name] !== ''
  ).length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>✕</button>
        <div className="modal-inner">

          {error && (
            <div className="alert alert-error">
              <span>⚠️ {error}</span>
              <button className="alert-close" onClick={() => setError(null)}>✕</button>
            </div>
          )}

          {loading && (
            <div className="loading-overlay">
              <div className="loading-spinner" />
              <p className="loading-text">{processingStage || 'Processing...'}</p>
            </div>
          )}

          {/* ── UPLOAD ── */}
          {step === 'upload' && (
            <div className="modal-step">
              <div className="step-header">
                <h2 className="step-title">Upload Documents</h2>
                <p className="step-subtitle">Dec pages, loss runs, schedules, quotes — upload everything at once</p>
              </div>
              <div ref={dropRef} className={`upload-area ${dragging ? 'dragging' : ''}`}>
                <div className="upload-icon">📁</div>
                <input type="file" id="file-upload" accept="application/pdf" multiple
                  onChange={e => setFiles(prev => [...prev, ...Array.from(e.target.files)])}
                  className="file-input" />
                <label htmlFor="file-upload" className="upload-label">
                  Drag &amp; drop PDFs here or <span className="upload-link">browse files</span>
                </label>
                <p className="upload-hint">Multiple files supported • Dec pages, loss runs, schedules, quotes</p>
              </div>
              {files.length > 0 && (
                <div className="file-list">
                  {files.map((f, i) => (
                    <div key={i} className="file-chip">
                      <span className="file-icon">📄</span>
                      <span className="file-name">{f.name}</span>
                      <button className="file-remove" onClick={() => setFiles(prev => prev.filter((_,j)=>j!==i))}>✕</button>
                    </div>
                  ))}
                </div>
              )}
              <button className="btn btn-modal-primary" onClick={handleUpload} disabled={!files.length||loading}>
                <span className="btn-icon">🚀</span>
                {loading ? 'Analyzing...' : `Analyze ${files.length > 1 ? files.length+' Documents' : 'Document'}`}
              </button>
            </div>
          )}

          {/* ── TIER-1 HARD STOP ── */}
          {step === 'stopped' && (
            <div className="modal-step">
              <div className="stop-banner stop-hard">
                <div className="stop-icon">🚫</div>
                <h2 className="stop-title">Submission Blocked — Minimum Fields Missing</h2>
                <p className="stop-subtitle">ACORD 125 cannot be generated. The following required fields were not found:</p>
              </div>
              <div className="stop-fields">
                {hardStops.map((f,i) => (
                  <div key={i} className="stop-field-item"><span className="stop-field-icon">✗</span><span>{f}</span></div>
                ))}
              </div>
              <p className="stop-advice">Upload documents that include these fields, then try again.</p>
              <button className="btn btn-modal-primary" onClick={reset}>← Upload New Documents</button>
            </div>
          )}

          {/* ── RECOMMENDATIONS ── */}
          {step === 'recommendations' && (
            <div className="modal-step modal-step-wide">
              <div className="step-header">
                <h2 className="step-title">Form Recommendations</h2>
                <p className="step-subtitle">Select a form to fill — ACORD 125 is always required first</p>
              </div>
              <div className="doc-summary">
                <div className="doc-summary-title">📂 Documents Processed</div>
                <div className="doc-chips">
                  {docSummary.map((d,i) => (
                    <div key={i} className={`doc-chip ${d.is_primary?'doc-primary':''}`}>
                      <span className="doc-type-badge">{d.doc_type.replace(/_/g,' ')}</span>
                      <span className="doc-filename">{d.filename}</span>
                      {d.is_primary && <span className="doc-primary-tag">Primary</span>}
                    </div>
                  ))}
                </div>
              </div>
              {hardStops.length > 0 && (
                <div className="stops-banner stops-hard">
                  <div className="stops-title">🚫 Hard Stops — Must Fix Before Submission</div>
                  {hardStops.map((s,i) => <div key={i} className="stop-item stop-item-hard">✗ {s}</div>)}
                </div>
              )}
              {softStops.length > 0 && (
                <div className="stops-banner stops-soft">
                  <div className="stops-title">⚠️ Warnings — Will Cap Your SQS Score</div>
                  {softStops.map((s,i) => <div key={i} className="stop-item stop-item-soft">⚠ {s}</div>)}
                </div>
              )}
              {tier2Score !== null && (
                <div className="tier2-bar">
                  <div className="tier2-header">
                    <span className="tier2-label">Underwriting Readiness (Tier 2)</span>
                    <span className="tier2-score" style={{color:barColor(tier2Score)}}>{tier2Score}%</span>
                  </div>
                  <div className="metric-bar"><div className="metric-fill" style={{width:`${tier2Score}%`,background:barColor(tier2Score)}} /></div>
                  {tier2Missing.length > 0 && (
                    <div className="tier2-missing">Missing for quoting: {tier2Missing.join(' · ')}</div>
                  )}
                </div>
              )}
              <div className="flags-summary">
                <div className="summary-title">Coverage Detected</div>
                <div className="flags-grid">
                  {Object.entries(flags).map(([k,v]) => (
                    <div key={k} className={`flag-chip ${v?'flag-positive':'flag-negative'}`}>
                      <span className="flag-indicator">{v?'✓':'✗'}</span>
                      <span className="flag-label">{k.replace(/_/g,' ')}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="recommendations-grid">
                {recommendations.map((rec,i) => (
                  <div key={rec.form_id||i} className="recommendation-card">
                    <div className="rec-rank">#{i+1}</div>
                    <div className="rec-content">
                      <h3 className="rec-title">{rec.form_name}</h3>
                      <p className="rec-reason">{rec.reason}</p>
                      <div className="rec-footer">
                        <div className="confidence-badge">
                          <span className="confidence-label">Match</span>
                          <span className="confidence-value">{((rec.confidence||0)*100).toFixed(0)}%</span>
                        </div>
                        <button className="btn btn-modal-primary btn-small"
                          onClick={() => handleSelectForm(rec.form_id)} disabled={loading}>
                          Select Form
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <button className="btn btn-modal-secondary" onClick={reset}>← Start Over</button>
            </div>
          )}

          {/* ── EDITOR ── */}
          {step === 'editor' && (
            <div className="editor-layout">
              {/* ── LEFT SIDEBAR (Sirf SQS aur Issues, Input fields hata diye hain) ── */}
              <div className="editor-sidebar" style={{
                display: 'flex', flexDirection: 'column', gap: '12px',
                width: '350px', minWidth: '350px', flexShrink: 0, overflowY: 'auto'
              }}>

                {sqs && (
                  <div className="sqs-display">
                    <div className="sqs-header">
                      <span className="sqs-label">Submission Quality Score</span>
                      <div className="sqs-grade" style={{background:gradeColor(sqs.grade)}}>{sqs.grade}</div>
                    </div>
                    <div className="sqs-score-row">
                      <span className="sqs-score-large" style={{color:gradeColor(sqs.grade)}}>{sqs.sqs_score}</span>
                      <span className={`sqs-tier-badge tier-${sqs.tier_color}`}>{sqs.tier}</span>
                    </div>
                    <div className="sqs-breakdown">
                      {Object.entries(sqs.breakdown||{}).map(([key,val]) => (
                        <div key={key} className="sqs-metric">
                          <div className="metric-header">
                            <span className="metric-name">{SQS_LABELS[key]||key}<span className="metric-weight"> ({SQS_WEIGHTS[key]||0}%)</span></span>
                            <span className="metric-value">{val}%</span>
                          </div>
                          <div className="metric-bar"><div className="metric-fill" style={{width:`${val}%`,background:barColor(val)}} /></div>
                        </div>
                      ))}
                    </div>
                    {sqs.risk_drivers?.length > 0 && (
                      <div className="sqs-drivers">
                        <div className="drivers-title">⚡ Top Risk Drivers</div>
                        {sqs.risk_drivers.map((d,i) => (
                          <div key={i} className="driver-item">
                            <span className="driver-rank">#{i+1}</span>
                            <span className="driver-name">{d.component}</span>
                            <span className="driver-score" style={{color:barColor(d.score)}}>{d.score}%</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {sqs.issues?.length > 0 && (
                      <div className="sqs-alerts">
                        <div className="alerts-title">⚠️ Issues</div>
                        <ul className="alerts-list">{sqs.issues.map((s,i)=><li key={i}>{s}</li>)}</ul>
                      </div>
                    )}
                    {sqs.recommendations?.length > 0 && (
                      <div className="sqs-tips">
                        <div className="tips-title">💡 Remediation Steps</div>
                        <ul className="tips-list">{sqs.recommendations.map((s,i)=><li key={i}>{s}</li>)}</ul>
                      </div>
                    )}
                  </div>
                )}

                {crossIssues.length > 0 && (
                  <div className="cross-issues">
                    <div className="cross-title">🔗 Cross-Form Validation</div>
                    {crossIssues.map((iss,i) => (
                      <div key={i} className={`cross-item cross-${iss.type}`}>
                        {iss.type==='hard_stop'?'🚫':'⚠️'} {iss.message}
                      </div>
                    ))}
                  </div>
                )}

                {softStops.length > 0 && (
                  <div className="stops-banner stops-soft" style={{fontSize:'12px'}}>
                    <div className="stops-title">⚠️ Active Warnings</div>
                    {softStops.map((s,i)=><div key={i} className="stop-item stop-item-soft">{s}</div>)}
                  </div>
                )}

              </div>
              {/* ── RIGHT: PDF Viewer ── */}
              <div className="editor-main" style={{display:'flex',flexDirection:'column',overflow:'hidden'}}>

                {/* Toolbar */}
                <div style={{
                  display:'flex',alignItems:'center',justifyContent:'space-between',
                  padding:'0 16px',height:'52px',background:'#3a3a3a',
                  borderBottom:'1px solid #2a2a2a',flexShrink:0,gap:'12px',
                  boxShadow:'0 2px 6px rgba(0,0,0,0.3)',
                }}>
                  <div style={{display:'flex',alignItems:'center',gap:'8px',minWidth:0,flex:1}}>
                    <span style={{fontSize:'18px'}}>📄</span>
                    <span style={{color:'#e8e8e8',fontSize:'13px',fontWeight:500,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>
                      {selectedForm?.form_name||'ACORD Form'}
                    </span>
                    {previewLoading && (
                      <span style={{color:'#f59e0b',fontSize:'11px',display:'flex',alignItems:'center',gap:'4px'}}>
                        <span style={{
                          width:'10px',height:'10px',border:'2px solid #f59e0b',
                          borderTopColor:'transparent',borderRadius:'50%',display:'inline-block',
                          animation:'spin 0.8s linear infinite',
                        }}/>
                        Updating preview...
                      </span>
                    )}
                  </div>

                  {/* Zoom controls */}
                  <div style={{display:'flex',alignItems:'center',gap:'6px',flexShrink:0}}>
                    <button onClick={()=>setZoom(z=>Math.max(50,z-10))} style={zBtnSty}>−</button>
                    <div style={zLblSty}>{zoom}%</div>
                    <button onClick={()=>setZoom(z=>Math.min(200,z+10))} style={zBtnSty}>+</button>
                    <button onClick={()=>setZoom(100)} style={zShortSty}>FIT</button>
                    <button onClick={()=>setZoom(150)} style={zShortSty}>150%</button>
                  </div>

                  {/* Action buttons */}
                  <div style={{display:'flex',alignItems:'center',gap:'8px',flexShrink:0}}>
                    <button
                      onClick={()=>previewUrl&&window.open(previewUrl,'_blank')}
                      style={{background:'transparent',color:'#bbb',border:'1px solid #555',borderRadius:'4px',padding:'0 10px',height:'32px',fontSize:'13px',cursor:'pointer'}}
                    >
                      ↗ Open
                    </button>

                    <button
                      onClick={() => setShowEditModal(true)}
                      style={{
                        background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '6px',
                        padding: '0 18px', height: '34px', fontSize: '13px', fontWeight: 700,
                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                        boxShadow: '0 2px 6px rgba(59,130,246,0.35)', transition: 'background 0.15s'
                      }}
                    >
                      ✏️ Edit PDF
                    </button>
                    {/* ── DOWNLOAD BUTTON ──
                        Clicking this calls handleDownload() which:
                        1. Takes originalPdfBytes (the clean server PDF)
                        2. Applies current fieldValues (everything user typed in sidebar)
                        3. Flattens the PDF (locks values permanently)
                        4. Triggers browser download
                        So if user changed "PAC10127" → "PAC1012" in sidebar,
                        fieldValues has "PAC1012", and that's what downloads.
                    */}
                    <button
                      onClick={handleDownload}
                      disabled={downloading||!originalPdfBytes}
                      style={{
                        background:downloading?'#888':'#e8372a',
                        color:'#fff',border:'none',borderRadius:'6px',
                        padding:'0 18px',height:'34px',fontSize:'13px',fontWeight:700,
                        cursor:downloading?'not-allowed':'pointer',
                        display:'flex',alignItems:'center',gap:'6px',
                        boxShadow:'0 2px 6px rgba(232,55,42,0.35)',transition:'background 0.15s',
                      }}
                    >
                      {downloading ? '⏳ Saving...' : '⬇ Download PDF'}
                    </button>
                  </div>
                </div>

                {/* PDF Canvas — iframe shows editable preview built from fieldValues */}
                <div style={{
                  flex:1,overflow:'auto',background:'#525659',
                  display:'flex',justifyContent:'center',alignItems:'flex-start',padding:'24px 16px',
                }}>
                  {previewUrl ? (
                    <div style={{
                      width:`${zoom}%`,maxWidth:'100%',minWidth:'300px',
                      background:'#fff',boxShadow:'0 4px 24px rgba(0,0,0,0.45)',
                      borderRadius:'2px',overflow:'hidden',transition:'width 0.2s ease',
                    }}>
                      {/*
                        IMPORTANT: iframe shows preview only. DO NOT edit in iframe.
                        All editing must happen via the sidebar fields above.
                        Sidebar edit → fieldValues state update → rebuildPreview → this iframe updates.
                        iframe direct edits are NOT captured by React state, so they would be LOST on download.
                        The sidebar is the single source of truth.
                      */}
                   <embed
                    src={previewUrl + "#toolbar=0&navpanes=0&scrollbar=0"}
                    type="application/pdf"
                    width="100%"
                    height="500vh"
                  />
                    </div>
                  ) : (
                    <div style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:'16px',color:'#aaa',height:'300px'}}>
                      <div className="loading-spinner"/>
                      <p style={{fontSize:'14px'}}>Loading PDF preview...</p>
                    </div>
                  )}
                </div>

                {/* Status bar */}
                <div style={{
                  height:'32px',background:'#3a3a3a',borderTop:'1px solid #2a2a2a',
                  display:'flex',alignItems:'center',padding:'0 16px',gap:'16px',flexShrink:0,
                }}>
                  <span style={{color:'#888',fontSize:'11px'}}>{selectedForm?.form_id}</span>
                  {sqs && <span style={{color:gradeColor(sqs.grade),fontSize:'11px',fontWeight:600}}>SQS: {sqs.sqs_score}/100 ({sqs.grade})</span>}
                  <span style={{color:'#6dbf7a',fontSize:'11px'}}>✓ {filledCount} / {visibleFields.length} fields filled</span>
                  {previewLoading
                    ? <span style={{color:'#f59e0b',fontSize:'11px'}}>⟳ Rebuilding preview...</span>
                    : <span style={{color:'#6dbf7a',fontSize:'11px'}}>✓ Preview synced</span>
                  }
                  <span style={{color:'#888',fontSize:'11px',marginLeft:'auto'}}>Zoom: {zoom}%</span>
                </div>
              </div>

              {/* ── EDIT MODAL (Popup) ── */}
              {showEditModal && (
                <div className="modal-overlay" style={{ zIndex: 9999 }} onClick={() => setShowEditModal(false)}>
                  <div className="modal-content" style={{ maxWidth: '500px', width: '90%', padding: 0 }} onClick={e => e.stopPropagation()}>
                    
                    <div style={{ background: '#1e3a8a', color: '#fff', padding: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h3 style={{ margin: 0, fontSize: '16px' }}>✏️ Edit Form Fields</h3>
                      <button onClick={() => setShowEditModal(false)} style={{ background: 'transparent', color: '#fff', border: 'none', fontSize: '18px', cursor: 'pointer' }}>✕</button>
                    </div>

                    <div style={{ padding: '12px 16px', background: '#eff6ff', fontSize: '12px', color: '#1e40af', borderBottom: '1px solid #dbeafe' }}>
                      Changes auto-sync to your PDF. Click 'Done' when finished.
                    </div>

                    <div style={{ padding: '16px', maxHeight: '55vh', overflowY: 'auto' }}>
                      {visibleFields.map(field => (
                        <div key={field.name} style={{ marginBottom: '12px' }}>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#4b5563', marginBottom: '4px', textTransform: 'uppercase' }}>
                            {field.name.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim()}
                          </label>

                          {field.type === 'PDFCheckBox' ? (
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={fieldValues[field.name] === 'Yes' || fieldValues[field.name] === true}
                                onChange={e => handleFieldChange(field.name, e.target.checked ? 'Yes' : '')}
                                style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                              />
                              <span style={{ fontSize: '13px', color: '#374151' }}>
                                {fieldValues[field.name] === 'Yes' ? '✓ Checked' : 'Unchecked'}
                              </span>
                            </label>
                          ) : (
                            <input
                              type="text"
                              value={fieldValues[field.name] || ''}
                              onChange={e => handleFieldChange(field.name, e.target.value)}
                              style={{
                                width: '100%', padding: '8px 10px', border: '1px solid #d1d5db',
                                borderRadius: '6px', fontSize: '13px', outline: 'none'
                              }}
                              onFocus={e => e.target.style.borderColor = '#3b82f6'}
                              onBlur={e => e.target.style.borderColor = '#d1d5db'}
                            />
                          )}
                        </div>
                      ))}
                    </div>

                    <div style={{ padding: '16px', borderTop: '1px solid #e5e7eb', textAlign: 'right', background: '#f9fafb' }}>
                      <button 
                        onClick={() => setShowEditModal(false)}
                        style={{ background: '#10b981', color: '#fff', border: 'none', padding: '8px 20px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
                      >
                        ✓ Done
                      </button>
                    </div>

                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── SUCCESS ── */}
          {step === 'success' && (
            <div className="modal-step" style={{textAlign:'center'}}>
              <div className="success-animation"><div className="success-icon">✓</div></div>
              <h2 className="success-title">Download Complete!</h2>
              <p className="success-message">Your ACORD form with all edits has been downloaded successfully.</p>
              <div className="success-actions">
                <button className="btn btn-modal-primary" onClick={reset}>Process Another Document</button>
                <button className="btn btn-modal-secondary" onClick={handleDownload}>Download Again</button>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

// ─── Toolbar button styles ────────────────────────────────────────────────────
const zBtnSty   = { background:'#555',color:'#fff',border:'1px solid #666',borderRadius:'4px',width:'28px',height:'28px',fontSize:'18px',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',fontWeight:700 };
const zLblSty   = { background:'#555',border:'1px solid #666',borderRadius:'4px',padding:'0 10px',height:'28px',display:'flex',alignItems:'center',color:'#fff',fontSize:'13px',fontWeight:600,minWidth:'54px',justifyContent:'center' };
const zShortSty = { background:'#555',color:'#ccc',border:'1px solid #666',borderRadius:'4px',padding:'0 10px',height:'28px',fontSize:'11px',cursor:'pointer',fontWeight:600 };

export default App;