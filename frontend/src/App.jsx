import React, { useState, useEffect, useRef, useCallback } from 'react';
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

// ─── FIX: Human-readable field name converter ─────────────────────────────────
// Brent: "remove technical names of the fields for normal users"
function toHumanLabel(fieldName) {
  if (!fieldName) return '';
  // Split on CamelCase, underscores, and common ACORD prefixes
  let label = fieldName
    // Remove common ACORD prefixes that mean nothing to users
    .replace(/^(NamedInsured_|Producer_|Policy_|GeneralLiability_|CommercialStructure_|CommercialProperty_|CertificateHolder_|AutoLiability_|WorkersCompensation_|Umbrella_|UmbrellaLiab_)/, '')
    // Split CamelCase
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    // Replace underscores
    .replace(/_/g, ' ')
    // Remove trailing _A, _B etc
    .replace(/\s+[A-Z]$/, '')
    .trim();

  // Common substitutions for clearer labels
  const substitutions = {
    'Full Name': 'Full Name',
    'Mailing Address Line One': 'Street Address',
    'Mailing Address Line Two': 'Address Line 2',
    'Mailing Address City Name': 'City',
    'Mailing Address State Or Prov': 'State',
    'Mailing Address Postal Code': 'ZIP Code',
    'Physical Address Line One': 'Street Address',
    'Physical Address City Name': 'City',
    'Physical Address State Or Prov': 'State',
    'Physical Address Postal Code': 'ZIP Code',
    'Contact Person Full Name': 'Contact Name',
    'Contact Person Phone': 'Phone Number',
    'Contact Person Email': 'Email Address',
    'Policy Number Identifier': 'Policy Number',
    'Effective Date': 'Effective Date',
    'Expiration Date': 'Expiration Date',
    'Each Occurrence': 'Each Occurrence Limit',
    'General Aggregate': 'General Aggregate Limit',
    'N A I C Code': 'NAIC Code',
    'Customer Identifier': 'Agency ID',
    'Combined Single Limit': 'Combined Single Limit',
    'Year Built': 'Year Built',
    'Number Of Stories': 'Number of Stories',
  };

  return substitutions[label] || label;
}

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
      if (type === 'PDFTextField') field.setText(String(val));
      else if (type === 'PDFCheckBox') {
        (val === true || val === 'Yes' || val === 'true' || val === 'On') ? field.check() : field.uncheck();
      } else if (type === 'PDFDropdown' || type === 'PDFOptionList') {
        try { field.select(String(val)); } catch {}
      } else if (type === 'PDFRadioGroup') {
        try { field.select(String(val)); } catch {}
      }
    } catch {}
  });
  try { form.flatten(); } catch {}
  return await pdfDoc.save();
}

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
        if (type === 'PDFTextField')       value = field.getText() || '';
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

async function extractFieldPositions(pdfBytes) {
  try {
    const { PDFDocument } = await getPdfLib();
    const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const pages  = pdfDoc.getPages();
    const form   = pdfDoc.getForm();
    const result = [];

    const widgetPageMap = new Map();
    for (let pi = 0; pi < pages.length; pi++) {
      try {
        const annotsRef = pages[pi].node.get(pdfDoc.context.obj('Annots'));
        if (!annotsRef) continue;
        const annots = pdfDoc.context.lookup(annotsRef);
        if (!annots?.array) continue;
        for (const ref of annots.array) {
          try { widgetPageMap.set(ref.objectNumber, pi); } catch {}
        }
      } catch {}
    }

    form.getFields().forEach(field => {
      try {
        const name    = field.getName();
        const type    = field.constructor.name;
        field.acroField.getWidgets().forEach(widget => {
          try {
            const rectArr   = widget.getRectangle();
            const pageIndex = widgetPageMap.get(widget.ref?.objectNumber) ?? 0;
            const page      = pages[pageIndex];
            const { width: pageWidth, height: pageHeight } = page.getSize();
            result.push({
              name,
              type,
              page: pageIndex,
              rect: {
                x:      rectArr.x,
                y:      pageHeight - rectArr.y - rectArr.height,
                width:  rectArr.width,
                height: rectArr.height,
              },
              pageHeight,
              pageWidth,
            });
          } catch {}
        });
      } catch {}
    });

    return result;
  } catch (e) {
    console.error('extractFieldPositions:', e);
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
  const [fieldValues, setFieldValues]           = useState({});
  const [previewUrl, setPreviewUrl]             = useState(null);

  // FIX #3: previewLoading is now a counter to handle concurrent saves
  // If user saves field A then quickly field B, both are tracked independently
  const [pendingSaves, setPendingSaves]         = useState(0);
  const previewLoading = pendingSaves > 0;

  const [downloading, setDownloading]           = useState(false);
  const [zoom, setZoom]                         = useState(100);
  const [editModalOpen, setEditModalOpen]       = useState(false);
  const [tempFieldValues, setTempFieldValues]   = useState({});

  // Click-to-edit state
  const [fieldPositions, setFieldPositions]     = useState([]);
  const [clickedField, setClickedField]         = useState(null);
  const [inlineEditValue, setInlineEditValue]   = useState('');
  const [showClickHints, setShowClickHints]     = useState(true);
  const [pdfPageCount, setPdfPageCount]         = useState(1);

  // FIX #3: Save queue — stores latest pending values per field
  // So if user edits field A, B, C rapidly, we only send the latest value for each
  const pendingFieldUpdates = useRef({});
  const debounceTimer        = useRef(null);
  // Track if a rebuild is in-flight; if so, schedule another when done
  const rebuildInFlight      = useRef(false);
  const rebuildQueued        = useRef(false);

  const iframeContainerRef = useRef(null);
  const inlineModalRef     = useRef(null);

  // FIX #4: Cost tracking ref (counts rebuilds per session for awareness)
  const rebuildCount = useRef(0);

  // Show/hide enterprise field names toggle (Brent: enterprise admins need it, normal users don't)
  const [showTechnicalNames, setShowTechnicalNames] = useState(false);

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

  // ─── Drag & drop ───────────────────────────────────────────────────────────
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

  // Close inline modal on click outside
  useEffect(() => {
    if (!clickedField) return;
    const handleOutside = (e) => {
      if (inlineModalRef.current && !inlineModalRef.current.contains(e.target)) {
        setClickedField(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [clickedField]);

  const gradeColor = g => ({ A:'#10b981',B:'#14b8a6',C:'#f59e0b',D:'#ef4444',F:'#dc2626' }[g]||'#6b7280');
  const barColor   = v => v >= 80 ? '#10b981' : v >= 60 ? '#f59e0b' : '#ef4444';

  const reset = () => {
    setFiles([]); setSessionId(null); setStep('upload'); setError(null);
    setDocSummary([]); setFlags({}); setHardStops([]); setSoftStops([]);
    setTier2Score(null); setTier2Missing([]); setRecommendations([]);
    setSelectedForm(null); setSqs(null); setCrossIssues([]);
    setOriginalPdfBytes(null); setPdfFields([]); setFieldValues({});
    setFieldPositions([]); setClickedField(null); setPdfPageCount(1);
    setPendingSaves(0);
    pendingFieldUpdates.current = {};
    rebuildInFlight.current = false;
    rebuildQueued.current = false;
    rebuildCount.current = 0;
    setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
    setZoom(100);
  };

  // ─── FIX #3 + #4: Core rebuild function — atomic, queued, debounced ─────────
  // Only ONE rebuild runs at a time. If another save comes in while rebuilding,
  // it's queued and runs immediately after. This prevents race conditions AND
  // reduces unnecessary API calls (cost savings for Brent).
  const performRebuild = useCallback(async (valuesToSend, sid) => {
    if (!sid) return;
    rebuildInFlight.current = true;
    rebuildCount.current += 1;
    setPendingSaves(c => c + 1);

    try {
      const safeValues = {};
      Object.keys(valuesToSend).forEach(k => {
        const v = valuesToSend[k];
        safeValues[k] = (v === null || v === undefined) ? '' : String(v);
      });

      await fetch(`${API_BASE}/api/update-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sid, field_updates: safeValues }),
      });

      const pdfRes   = await fetch(`${API_BASE}/api/get-pdf/${sid}?t=${Date.now()}`);
      const pdfBytes = await pdfRes.arrayBuffer();

      const { PDFDocument } = await getPdfLib();
      const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      try { pdfDoc.getForm().flatten(); } catch {}
      const flatBytes = await pdfDoc.save();

      const blob = new Blob([flatBytes], { type: 'application/pdf' });
      const url  = URL.createObjectURL(blob);
      setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return url; });
      setOriginalPdfBytes(pdfBytes);

    } catch (e) {
      console.error('performRebuild error:', e);
    } finally {
      setPendingSaves(c => Math.max(0, c - 1));
      rebuildInFlight.current = false;

      // If another save was queued while we were rebuilding, run it now
      if (rebuildQueued.current) {
        rebuildQueued.current = false;
        const queuedValues = { ...pendingFieldUpdates.current };
        pendingFieldUpdates.current = {};
        performRebuild(queuedValues, sid);
      }
    }
  }, [API_BASE]);

  // FIX #3: Debounced rebuild — waits 400ms after last edit before rebuilding.
  // User can type quickly, only ONE rebuild fires per "burst" of edits.
  // This directly addresses Brent's concern about rapid sequential edits.
  const scheduleRebuild = useCallback((updatedValues, sid) => {
    // Always store latest values for each field
    pendingFieldUpdates.current = { ...pendingFieldUpdates.current, ...updatedValues };

    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
    }

    debounceTimer.current = setTimeout(() => {
      const valuesToSend = { ...pendingFieldUpdates.current };
      pendingFieldUpdates.current = {};

      if (rebuildInFlight.current) {
        // A rebuild is already running — queue this one
        rebuildQueued.current = true;
        console.log(`Rebuild queued (rebuild #${rebuildCount.current + 1} will run after current)`);
      } else {
        performRebuild(valuesToSend, sid);
      }
    }, 400); // 400ms debounce — feels instant but batches rapid changes
  }, [performRebuild]);

  // Simple immediate rebuild (used on initial load only, not for user edits)
  const rebuildPreview = useCallback(async (values, sid) => {
    await performRebuild(values, sid || sessionId);
  }, [performRebuild, sessionId]);

  // ─── Upload ────────────────────────────────────────────────────────────────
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

  // ─── Select Form ───────────────────────────────────────────────────────────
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

      const backendMapped = data.mapped_data || {};
      const backendSchema = data.form_schema || {};

      let initVals = {};

      if (Object.keys(backendMapped).length > 0) {
        Object.keys(backendMapped).forEach(k => {
          const v = backendMapped[k];
          initVals[k] = (v === null || v === undefined || v === 'null' || v === 'None') ? '' : String(v);
        });
        const fields = Object.keys(backendSchema).map(key => {
          const ft = backendSchema[key]?.ft || '';
          let type = 'PDFTextField';
          if (ft === '/Btn') type = 'PDFCheckBox';
          else if (ft === '/Ch') type = 'PDFDropdown';
          return { name: key, type, value: initVals[key] || '' };
        });
        setPdfFields(fields);
      } else {
        const fields = await extractFieldsFromPdf(pdfBytes);
        setPdfFields(fields);
        fields.forEach(f => { initVals[f.name] = f.value; });
      }

      setFieldValues(initVals);

      setProcessingStage('Preparing click-to-edit overlay...');
      try {
        const positions = await extractFieldPositions(pdfBytes);
        setFieldPositions(positions);
        if (positions.length > 0) {
          const maxPage = Math.max(...positions.map(p => p.page));
          setPdfPageCount(maxPage + 1);
        }
      } catch (posErr) {
        console.warn('Field position extraction failed (non-critical):', posErr);
        setFieldPositions([]);
        setPdfPageCount(1);
      }

      await rebuildPreview(initVals, sessionId);
      setStep('editor');
    } catch (e) { setError('Form selection failed: '+e.message); }
    finally { setLoading(false); setProcessingStage(''); }
  };

  // ─── Download ──────────────────────────────────────────────────────────────
  const handleDownload = async () => {
    if (!sessionId) return;
    setDownloading(true);
    try {
      const pdfRes   = await fetch(`${API_BASE}/api/get-pdf/${sessionId}?t=${Date.now()}`);
      const pdfBytes = await pdfRes.arrayBuffer();
      const { PDFDocument } = await getPdfLib();
      const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      try { pdfDoc.getForm().flatten(); } catch {}
      const flatBytes = await pdfDoc.save();
      const blob = new Blob([flatBytes], { type:'application/pdf' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = (selectedForm?.form_id || 'ACORD') + '_FILLED.pdf';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStep('success');
    } catch (e) {
      setError('Download failed: ' + e.message);
    } finally {
      setDownloading(false);
    }
  };

  // ─── Send to Epic ──────────────────────────────────────────────────────────
  const sendToEpic = async () => {
    try {
      const res  = await fetch(`${API_BASE}/api/send-to-epic/${sessionId}`, { method: 'POST' });
      const data = await res.json();
      if (data.success) alert('Data successfully sent to Epic!');
      else alert('Epic integration failed');
    } catch (err) {
      console.error(err);
      alert('Error sending to Epic');
    }
  };

  // ─── Handle click on a field hotspot ─────────────────────────────────────
  const handleFieldHotspotClick = useCallback((e, fieldName, fieldType) => {
    e.preventDefault();
    e.stopPropagation();
    const rect   = e.currentTarget.getBoundingClientRect();
    const modalX = rect.left + rect.width / 2;
    const modalY = rect.top;
    setInlineEditValue(fieldValues[fieldName] ?? '');
    setClickedField({ name: fieldName, type: fieldType, x: modalX, y: modalY });
  }, [fieldValues]);

  // ─── FIX #3: Save inline edit — uses debounced rebuild, never blocks UI ──
  const handleInlineSave = useCallback(async () => {
    if (!clickedField) return;
    const updated = { ...fieldValues, [clickedField.name]: inlineEditValue };
    setFieldValues(updated);
    setClickedField(null); // Close modal IMMEDIATELY — user can move to next field
    // Schedule debounced rebuild — won't interfere with next field edit
    scheduleRebuild({ [clickedField.name]: inlineEditValue }, sessionId);
  }, [clickedField, fieldValues, inlineEditValue, sessionId, scheduleRebuild]);

  const handleInlineKeyDown = useCallback((e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleInlineSave();
    }
    if (e.key === 'Escape') {
      setClickedField(null);
    }
  }, [handleInlineSave]);

  const visibleFields = pdfFields.filter(f => {
    if (!f.name) return false;
    if (f.type === 'PDFSignatureField') return false;
    const n = f.name.toLowerCase();
    if (n === 'submit' || n === 'reset' || n === 'print') return false;
    return true;
  });

  const filledCount = Object.values(fieldValues).filter(v => v && v !== '').length;

  // Collect cover page data from session
  const coverPageData = {
    agentName:     fieldValues['Producer_ContactPerson_FullName'] || fieldValues['contact_name'] || '',
    agencyName:    fieldValues['Producer_FullName'] || fieldValues['producer_name'] || '',
    applicantName: fieldValues['NamedInsured_FullName'] || fieldValues['applicant_name'] || '',
    lines:         flags ? Object.entries(flags)
      .filter(([k,v]) => v && k.startsWith('has_') && k !== 'has_loss_history' && k !== 'has_multiple_locations' && k !== 'has_certificate_request')
      .map(([k]) => k.replace('has_','').replace(/_/g,' ').replace(/\b\w/g, c => c.toUpperCase()))
      : [],
    forms:         recommendations.map(r => r.form_name),
    sqs,
  };

  return (
    <div className="landing-container">
      <div className="modal-overlay" onClick={onClose} style={{display: step ? 'flex' : 'none'}}>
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

                {/* LEFT SIDEBAR */}
                <div className="editor-sidebar" style={{display:'flex',flexDirection:'column',gap:'12px'}}>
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

                  <div className="form-info">
                    <h3 className="info-title">{selectedForm?.form_name}</h3>
                    <p className="info-description">{selectedForm?.description}</p>
                  </div>

                  {/* Cover Page Preview Button */}
                  <button
                    className="btn btn-modal-secondary btn-block"
                    onClick={() => setStep('coverpage')}
                    style={{background:'#1e3a8a',color:'#fff',border:'none',fontWeight:700}}
                  >
                    📋 View Cover Page
                  </button>

                  <button className="btn btn-modal-secondary btn-block" onClick={reset}>Start Over</button>
                </div>

                {/* RIGHT: PDF Viewer */}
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
                      {/* FIX #3: Show saving indicator with count */}
                      {previewLoading && (
                        <span style={{color:'#f59e0b',fontSize:'11px',display:'flex',alignItems:'center',gap:'4px'}}>
                          <span style={{
                            width:'10px',height:'10px',border:'2px solid #f59e0b',
                            borderTopColor:'transparent',borderRadius:'50%',display:'inline-block',
                            animation:'spin 0.8s linear infinite',
                          }}/>
                          Saving...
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
                      >↗ Open</button>

                      {/* Toggle click hints */}
                      <button
                        onClick={() => setShowClickHints(v => !v)}
                        title={showClickHints ? 'Hide click-to-edit hints' : 'Show click-to-edit hints'}
                        style={{
                          background: showClickHints ? '#d97706' : '#555',
                          color:'#fff', border:'none', borderRadius:'6px',
                          padding:'0 12px', height:'34px', fontSize:'12px', fontWeight:600,
                          cursor:'pointer', display:'flex', alignItems:'center', gap:'5px',
                          transition:'background 0.15s',
                        }}
                      >
                        {showClickHints ? '👆 Hints ON' : '👆 Hints OFF'}
                      </button>

                      {/* Edit All Fields button */}
                      <button
                        onClick={() => { setTempFieldValues({...fieldValues}); setEditModalOpen(true); }}
                        style={{
                          background:'#059669',color:'#fff',border:'none',borderRadius:'6px',
                          padding:'0 18px',height:'34px',fontSize:'13px',fontWeight:700,
                          cursor:'pointer',display:'flex',alignItems:'center',gap:'6px',
                          boxShadow:'0 2px 6px rgba(5,150,105,0.35)',
                        }}
                      >✏️ Edit All Fields</button>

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
                        {downloading?'⏳ Saving...':'⬇ Download PDF'}
                      </button>

                      <button
                        onClick={sendToEpic}
                        style={{
                          background:'#2563eb',color:'#fff',border:'none',borderRadius:'6px',
                          padding:'0 18px',height:'34px',fontSize:'13px',fontWeight:700,
                          cursor:'pointer',display:'flex',alignItems:'center',gap:'6px',
                          boxShadow:'0 2px 6px rgba(37,99,235,0.35)',
                        }}
                      >🚀 Send to Epic</button>
                    </div>
                  </div>

                  {/* FIX #1: PDF Canvas — single scroll container, no nested scrollbars
                      overflow:hidden on inner div, scroll only on this outer container */}
                  <div style={{
                    flex:1,
                    overflowY:'auto',   // ONE scrollbar here
                    overflowX:'hidden',
                    background:'#525659',
                    display:'flex',
                    justifyContent:'center',
                    alignItems:'flex-start',
                    padding:'24px 16px',
                  }}>
                    {previewUrl ? (
                      <div
                        ref={iframeContainerRef}
                        style={{
                          width:`${zoom}%`,maxWidth:'100%',minWidth:'300px',
                          background:'#fff',boxShadow:'0 4px 24px rgba(0,0,0,0.45)',
                          borderRadius:'2px',
                          // FIX #1: overflow:hidden prevents iframe's own scrollbar from showing
                          overflow:'hidden',
                          transition:'width 0.2s ease',
                          position:'relative',
                        }}
                      >
                        {/* FIX #1: iframe has no scrollbars — outer div handles scrolling
                            scrollbar=0 in URL params + overflow:hidden on container */}
                        <iframe
                          key={previewUrl}
                          src={`${previewUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH&page=1`}
                          title="PDF Preview"
                          style={{
                            width:'100%',
                            // Height = full content, no internal scroll needed
                            height:`${Math.max(900, pdfPageCount * 950)}px`,
                            border:'none',
                            display:'block',
                            // Prevent iframe from creating its own scroll context
                            overflow:'hidden',
                          }}
                          scrolling="no"
                        />

                        {/* Click-to-edit field hotspot overlay */}
                        {showClickHints && fieldPositions.length > 0 && (
                          <FieldClickOverlay
                            fieldPositions={fieldPositions}
                            fieldValues={fieldValues}
                            iframeContainerRef={iframeContainerRef}
                            onFieldClick={handleFieldHotspotClick}
                          />
                        )}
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
                    <span style={{color:'#6dbf7a',fontSize:'11px'}}>✓ {filledCount} fields filled</span>
                    {previewLoading
                      ? <span style={{color:'#f59e0b',fontSize:'11px'}}>⟳ Saving changes...</span>
                      : <span style={{color:'#6dbf7a',fontSize:'11px'}}>✓ Preview synced</span>
                    }
                    {showClickHints && fieldPositions.length > 0 && (
                      <span style={{color:'#d97706',fontSize:'11px'}}>
                        👆 {fieldPositions.length} fields clickable
                      </span>
                    )}
                    {/* FIX #4: Show rebuild count in status bar for monitoring */}
                    <span style={{color:'#555',fontSize:'10px',marginLeft:'auto'}}>
                      Rebuilds: {rebuildCount.current} | Zoom: {zoom}% | Pages: {pdfPageCount}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* ── COVER PAGE ── */}
            {step === 'coverpage' && (
              <div style={{display:'flex',flexDirection:'column',height:'100%',overflow:'hidden'}}>
                <div style={{
                  display:'flex',alignItems:'center',justifyContent:'space-between',
                  padding:'12px 20px',background:'#1e3a8a',flexShrink:0,
                }}>
                  <span style={{color:'#fff',fontWeight:700,fontSize:'15px'}}>📋 Submission Cover Page Preview</span>
                  <button
                    onClick={() => setStep('editor')}
                    style={{background:'rgba(255,255,255,0.15)',color:'#fff',border:'none',borderRadius:'6px',padding:'6px 16px',cursor:'pointer',fontSize:'13px'}}
                  >← Back to Editor</button>
                </div>
                <div style={{flex:1,overflowY:'auto',background:'#f1f5f9',padding:'24px',display:'flex',justifyContent:'center'}}>
                  <CoverPage data={coverPageData} />
                </div>
              </div>
            )}

            {/* ── SUCCESS ── */}
            {step === 'success' && (
              <div className="modal-step" style={{textAlign:'center'}}>
                <div className="success-animation"><div className="success-icon">✓</div></div>
                <h2 className="success-title">Download Complete!</h2>
                <p className="success-message">Your filled ACORD form with all edits has been downloaded.</p>
                <div className="success-actions">
                  <button className="btn btn-modal-primary" onClick={reset}>Process Another Document</button>
                  <button className="btn btn-modal-secondary" onClick={handleDownload}>Download Again</button>
                </div>
              </div>
            )}

          </div>
        </div>
      </div>

      {/* Edit All Fields Modal */}
      {editModalOpen && (
        <EditFieldsModal
          visibleFields={visibleFields}
          tempFieldValues={tempFieldValues}
          setTempFieldValues={setTempFieldValues}
          filledCount={filledCount}
          showTechnicalNames={showTechnicalNames}
          setShowTechnicalNames={setShowTechnicalNames}
          onSave={(saved) => {
            setFieldValues(saved);
            setEditModalOpen(false);
            // FIX #4: Batch all field changes into ONE rebuild (not N rebuilds)
            scheduleRebuild(saved, sessionId);
          }}
          onClose={() => setEditModalOpen(false)}
        />
      )}

      {/* Inline single-field edit modal */}
      {clickedField && (
        <InlineFieldModal
          ref={inlineModalRef}
          fieldName={clickedField.name}
          fieldType={clickedField.type}
          value={inlineEditValue}
          anchorX={clickedField.x}
          anchorY={clickedField.y}
          onChange={setInlineEditValue}
          onSave={handleInlineSave}
          onClose={() => setClickedField(null)}
          onKeyDown={handleInlineKeyDown}
          isSaving={previewLoading}
          showTechnicalName={showTechnicalNames}
        />
      )}
    </div>
  );
}

// ─── Cover Page Component ─────────────────────────────────────────────────────
// Brent: Agency logo placeholder (left), agent/user, agency, applicant,
// insurance lines, ACORD forms, package summary, SQS score, "Powered by acordly.ai" (pink, right)
function CoverPage({ data }) {
  const { agentName, agencyName, applicantName, lines, forms, sqs } = data;
  const today = new Date().toLocaleDateString('en-US', { year:'numeric', month:'long', day:'numeric' });

  const gradeColor = g => ({ A:'#10b981',B:'#14b8a6',C:'#f59e0b',D:'#ef4444',F:'#dc2626' }[g]||'#6b7280');
  const tierBg     = t => ({ green:'#d1fae5',yellow:'#fef9c3',orange:'#ffedd5',red:'#fee2e2' }[t]||'#f3f4f6');
  const tierFg     = t => ({ green:'#065f46',yellow:'#713f12',orange:'#7c2d12',red:'#7f1d1d' }[t]||'#111');

  // AI-generated package summary based on available data
  const summaryLines = [];
  if (applicantName) summaryLines.push(`This submission package has been prepared for ${applicantName}.`);
  if (lines?.length) summaryLines.push(`Coverage lines included: ${lines.join(', ')}.`);
  if (forms?.length) summaryLines.push(`${forms.length} ACORD form${forms.length > 1 ? 's' : ''} auto-filled and validated.`);
  if (sqs) summaryLines.push(`Submission Quality Score: ${sqs.sqs_score}/100 (${sqs.tier}).`);
  const summary = summaryLines.join(' ') || 'Submission package prepared by Acordly AI.';

  return (
    <div style={{
      width:'720px',maxWidth:'100%',
      background:'#fff',
      boxShadow:'0 4px 32px rgba(0,0,0,0.12)',
      borderRadius:'4px',
      fontFamily:'Georgia, "Times New Roman", serif',
      overflow:'hidden',
    }}>
      {/* Header */}
      <div style={{
        background:'#1e3a8a',
        padding:'28px 36px',
        display:'flex',
        alignItems:'center',
        justifyContent:'space-between',
      }}>
        {/* Left: Agency Logo placeholder */}
        <div style={{
          width:'140px',height:'70px',
          border:'2px dashed rgba(255,255,255,0.35)',
          borderRadius:'6px',
          display:'flex',flexDirection:'column',
          alignItems:'center',justifyContent:'center',
          color:'rgba(255,255,255,0.5)',
          fontSize:'11px',textAlign:'center',gap:'4px',
          cursor:'pointer',
        }}>
          <span style={{fontSize:'22px'}}>🏢</span>
          <span>Agency Logo</span>
          <span style={{fontSize:'9px',opacity:0.7}}>(click to upload)</span>
        </div>

        {/* Center: Title */}
        <div style={{textAlign:'center',flex:1,padding:'0 24px'}}>
          <div style={{color:'rgba(255,255,255,0.7)',fontSize:'11px',letterSpacing:'3px',textTransform:'uppercase',marginBottom:'6px'}}>
            Insurance Submission Package
          </div>
          <div style={{color:'#fff',fontSize:'22px',fontWeight:700,letterSpacing:'0.5px'}}>
            {agencyName || 'Agency Name'}
          </div>
          <div style={{color:'rgba(255,255,255,0.6)',fontSize:'12px',marginTop:'4px'}}>{today}</div>
        </div>

        {/* Right: Powered by acordly.ai */}
        <div style={{textAlign:'right',minWidth:'120px'}}>
          <div style={{color:'rgba(255,255,255,0.5)',fontSize:'9px',letterSpacing:'1px',textTransform:'uppercase',marginBottom:'3px'}}>
            Powered by
          </div>
          <div style={{
            color:'#f472b6',   /* Pink — Brent's request */
            fontSize:'15px',
            fontWeight:700,
            fontFamily:'system-ui, sans-serif',
            letterSpacing:'0.5px',
          }}>
            acordly.ai
          </div>
        </div>
      </div>

      {/* Key details row */}
      <div style={{
        display:'grid',gridTemplateColumns:'1fr 1fr 1fr',
        borderBottom:'1px solid #e5e7eb',
      }}>
        {[
          { label:'Agent / User', value: agentName || '—' },
          { label:'Agency / Company', value: agencyName || '—' },
          { label:'Applicant / Client', value: applicantName || '—' },
        ].map((item, i) => (
          <div key={i} style={{
            padding:'18px 24px',
            borderRight: i < 2 ? '1px solid #e5e7eb' : 'none',
          }}>
            <div style={{fontSize:'10px',color:'#9ca3af',textTransform:'uppercase',letterSpacing:'1px',marginBottom:'5px',fontFamily:'system-ui,sans-serif'}}>
              {item.label}
            </div>
            <div style={{fontSize:'14px',color:'#111827',fontWeight:600,fontFamily:'system-ui,sans-serif'}}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* Body */}
      <div style={{padding:'28px 36px',display:'grid',gridTemplateColumns:'1fr 1fr',gap:'24px'}}>

        {/* Insurance Lines */}
        <div>
          <div style={{fontSize:'11px',color:'#6b7280',textTransform:'uppercase',letterSpacing:'1.5px',marginBottom:'10px',fontFamily:'system-ui,sans-serif',fontWeight:600}}>
            Insurance Lines
          </div>
          {lines?.length > 0 ? lines.map((line, i) => (
            <div key={i} style={{
              display:'flex',alignItems:'center',gap:'8px',
              padding:'7px 0',borderBottom:'1px solid #f3f4f6',
              fontSize:'13px',color:'#374151',fontFamily:'system-ui,sans-serif',
            }}>
              <span style={{
                width:'8px',height:'8px',borderRadius:'50%',
                background:'#1e3a8a',flexShrink:0,
              }}/>
              {line}
            </div>
          )) : (
            <div style={{fontSize:'13px',color:'#9ca3af',fontFamily:'system-ui,sans-serif',fontStyle:'italic'}}>No lines detected</div>
          )}
        </div>

        {/* ACORD Forms */}
        <div>
          <div style={{fontSize:'11px',color:'#6b7280',textTransform:'uppercase',letterSpacing:'1.5px',marginBottom:'10px',fontFamily:'system-ui,sans-serif',fontWeight:600}}>
            ACORD Forms Included
          </div>
          {forms?.length > 0 ? forms.map((form, i) => (
            <div key={i} style={{
              display:'flex',alignItems:'center',gap:'8px',
              padding:'7px 0',borderBottom:'1px solid #f3f4f6',
              fontSize:'13px',color:'#374151',fontFamily:'system-ui,sans-serif',
            }}>
              <span style={{fontSize:'14px'}}>📄</span>
              {form}
            </div>
          )) : (
            <div style={{fontSize:'13px',color:'#9ca3af',fontFamily:'system-ui,sans-serif',fontStyle:'italic'}}>No forms selected</div>
          )}
        </div>
      </div>

      {/* Package Summary */}
      <div style={{
        margin:'0 36px 24px',padding:'16px 20px',
        background:'#f8fafc',borderRadius:'8px',
        border:'1px solid #e2e8f0',
      }}>
        <div style={{fontSize:'11px',color:'#6b7280',textTransform:'uppercase',letterSpacing:'1.5px',marginBottom:'8px',fontFamily:'system-ui,sans-serif',fontWeight:600}}>
          📝 Package Summary
        </div>
        <p style={{margin:0,fontSize:'13px',lineHeight:'1.7',color:'#374151',fontFamily:'system-ui,sans-serif'}}>
          {summary}
        </p>
      </div>

      {/* SQS Score */}
      {sqs && (
        <div style={{
          margin:'0 36px 28px',
          background: tierBg(sqs.tier_color),
          borderRadius:'8px',padding:'16px 20px',
          border:`1px solid ${sqs.tier_color === 'green' ? '#a7f3d0' : sqs.tier_color === 'yellow' ? '#fde68a' : sqs.tier_color === 'orange' ? '#fed7aa' : '#fca5a5'}`,
        }}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'10px'}}>
            <div style={{fontSize:'11px',textTransform:'uppercase',letterSpacing:'1.5px',color:tierFg(sqs.tier_color),fontFamily:'system-ui,sans-serif',fontWeight:600}}>
              Submission Quality Score (SQS)
            </div>
            <div style={{display:'flex',alignItems:'center',gap:'10px'}}>
              <span style={{
                fontSize:'26px',fontWeight:700,
                color: gradeColor(sqs.grade),
                fontFamily:'system-ui,sans-serif',
              }}>
                {sqs.sqs_score}
                <span style={{fontSize:'14px',color:'#9ca3af'}}>/100</span>
              </span>
              <span style={{
                background: gradeColor(sqs.grade),
                color:'#fff',borderRadius:'6px',
                padding:'2px 10px',fontSize:'15px',fontWeight:700,
                fontFamily:'system-ui,sans-serif',
              }}>{sqs.grade}</span>
              <span style={{
                background: tierFg(sqs.tier_color),
                color: tierBg(sqs.tier_color),
                borderRadius:'20px',padding:'3px 12px',
                fontSize:'11px',fontWeight:700,
                fontFamily:'system-ui,sans-serif',
                letterSpacing:'0.5px',
              }}>{sqs.tier}</span>
            </div>
          </div>
          {/* Score breakdown bars */}
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'6px 20px'}}>
            {Object.entries(sqs.breakdown||{}).map(([key, val]) => {
              const labels = {
                structural_completeness:'Structural',exposure_consistency:'Exposure',
                property_integrity:'Property',loss_history_alignment:'Loss History',
                umbrella_limit_adequacy:'Umbrella',narrative_quality:'Narrative',
              };
              return (
                <div key={key} style={{display:'flex',alignItems:'center',gap:'8px'}}>
                  <span style={{fontSize:'11px',color:tierFg(sqs.tier_color),width:'80px',fontFamily:'system-ui,sans-serif',flexShrink:0}}>
                    {labels[key]||key}
                  </span>
                  <div style={{flex:1,height:'6px',background:'rgba(0,0,0,0.1)',borderRadius:'3px',overflow:'hidden'}}>
                    <div style={{
                      width:`${val}%`,height:'100%',borderRadius:'3px',
                      background: val>=80?'#10b981':val>=60?'#f59e0b':'#ef4444',
                    }}/>
                  </div>
                  <span style={{fontSize:'11px',color:tierFg(sqs.tier_color),width:'30px',textAlign:'right',fontFamily:'system-ui,sans-serif'}}>
                    {val}%
                  </span>
                </div>
              );
            })}
          </div>
          {sqs.recommendations?.length > 0 && (
            <div style={{marginTop:'10px',paddingTop:'10px',borderTop:`1px solid rgba(0,0,0,0.08)`}}>
              <div style={{fontSize:'11px',color:tierFg(sqs.tier_color),fontWeight:600,marginBottom:'4px',fontFamily:'system-ui,sans-serif'}}>
                Remediation:
              </div>
              {sqs.recommendations.slice(0,2).map((r,i) => (
                <div key={i} style={{fontSize:'12px',color:tierFg(sqs.tier_color),fontFamily:'system-ui,sans-serif',opacity:0.85,marginBottom:'2px'}}>
                  • {r}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Footer */}
      <div style={{
        borderTop:'1px solid #e5e7eb',
        padding:'14px 36px',
        display:'flex',alignItems:'center',justifyContent:'space-between',
        background:'#f9fafb',
      }}>
        <span style={{fontSize:'11px',color:'#9ca3af',fontFamily:'system-ui,sans-serif'}}>
          Generated {today} · For producer use only
        </span>
        <span style={{
          fontSize:'12px',fontWeight:700,
          color:'#f472b6',
          fontFamily:'system-ui,sans-serif',
        }}>
          acordly.ai
        </span>
      </div>
    </div>
  );
}

// ─── FieldClickOverlay ────────────────────────────────────────────────────────
function FieldClickOverlay({ fieldPositions, fieldValues, iframeContainerRef, onFieldClick }) {
  const overlayRef = useRef(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = iframeContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        setContainerSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    ro.observe(el);
    setContainerSize({ width: el.offsetWidth, height: el.offsetHeight });
    return () => ro.disconnect();
  }, [iframeContainerRef]);

  const byPage = {};
  fieldPositions.forEach(fp => {
    if (!byPage[fp.page]) byPage[fp.page] = [];
    byPage[fp.page].push(fp);
  });
  const pages = Object.keys(byPage).map(Number).sort((a,b) => a-b);

  const firstPage = fieldPositions[0];
  if (!firstPage || containerSize.width === 0) return null;

  const nativePageWidth  = firstPage.pageWidth  || 612;
  const nativePageHeight = firstPage.pageHeight || 792;
  const scaleX           = containerSize.width / nativePageWidth;
  const scaleY           = scaleX;
  const scaledPageHeight = nativePageHeight * scaleY;

  return (
    <div
      ref={overlayRef}
      style={{
        position:      'absolute',
        top:           0,
        left:          0,
        width:         '100%',
        height:        `${scaledPageHeight * pages.length}px`,
        pointerEvents: 'none',
        zIndex:        10,
      }}
    >
      {pages.map(pageIdx =>
        byPage[pageIdx].map((fp, i) => {
          const left   = fp.rect.x      * scaleX;
          const top    = (fp.rect.y     * scaleY) + (pageIdx * scaledPageHeight);
          const width  = fp.rect.width  * scaleX;
          const height = fp.rect.height * scaleY;
          const hasValue = Boolean(fieldValues[fp.name] && fieldValues[fp.name] !== '');

          return (
            <div
              key={`${fp.name}-${pageIdx}-${i}`}
              onClick={(e) => onFieldClick(e, fp.name, fp.type)}
              title={`Click to edit: ${toHumanLabel(fp.name)}`}
              style={{
                position:      'absolute',
                left:          `${left}px`,
                top:           `${top}px`,
                width:         `${Math.max(width, 20)}px`,
                height:        `${Math.max(height, 16)}px`,
                pointerEvents: 'auto',
                cursor:        'pointer',
                border:        hasValue
                  ? '1.5px solid rgba(16, 185, 129, 0.5)'
                  : '1.5px dashed rgba(245, 158, 11, 0.6)',
                borderRadius:  '2px',
                background:    hasValue
                  ? 'rgba(16, 185, 129, 0.06)'
                  : 'rgba(245, 158, 11, 0.05)',
                transition:    'all 0.1s ease',
                boxSizing:     'border-box',
              }}
              onMouseEnter={e => {
                e.currentTarget.style.background = hasValue
                  ? 'rgba(16, 185, 129, 0.18)'
                  : 'rgba(245, 158, 11, 0.18)';
                e.currentTarget.style.borderColor = hasValue
                  ? 'rgba(16, 185, 129, 0.9)'
                  : 'rgba(245, 158, 11, 0.9)';
              }}
              onMouseLeave={e => {
                e.currentTarget.style.background = hasValue
                  ? 'rgba(16, 185, 129, 0.06)'
                  : 'rgba(245, 158, 11, 0.05)';
                e.currentTarget.style.borderColor = hasValue
                  ? 'rgba(16, 185, 129, 0.5)'
                  : 'rgba(245, 158, 11, 0.6)';
              }}
            />
          );
        })
      )}
    </div>
  );
}

// ─── InlineFieldModal ─────────────────────────────────────────────────────────
// FIX #2: showTechnicalName prop controls whether the raw field ID is shown.
// For normal users: only human-readable label shown.
// For enterprise admin (showTechnicalName=true): both labels shown.
const InlineFieldModal = React.forwardRef(function InlineFieldModal(
  { fieldName, fieldType, value, anchorX, anchorY, onChange, onSave, onClose, onKeyDown, isSaving, showTechnicalName },
  ref
) {
  const inputRef = useRef(null);
  const MODAL_W  = 320;
  const MODAL_H  = 160;

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, []);

  const vpW = window.innerWidth;
  const vpH = window.innerHeight;
  let left  = anchorX - MODAL_W / 2;
  let top   = anchorY - MODAL_H - 12;

  if (left < 8)               left = 8;
  if (left + MODAL_W > vpW - 8) left = vpW - MODAL_W - 8;
  if (top < 8)                top = anchorY + 24;

  const humanLabel  = toHumanLabel(fieldName);
  const isCheckbox  = fieldType === 'PDFCheckBox';

  return (
    <div
      ref={ref}
      style={{
        position:     'fixed',
        left:         `${left}px`,
        top:          `${top}px`,
        width:        `${MODAL_W}px`,
        zIndex:       99999,
        background:   '#1e1e1e',
        border:       '1px solid #3a3a3a',
        borderRadius: '10px',
        boxShadow:    '0 8px 32px rgba(0,0,0,0.55)',
        overflow:     'hidden',
      }}
      onClick={e => e.stopPropagation()}
    >
      {/* Header */}
      <div style={{
        background:     '#2a2a2a',
        padding:        '10px 14px',
        display:        'flex',
        alignItems:     'center',
        justifyContent: 'space-between',
        borderBottom:   '1px solid #3a3a3a',
      }}>
        <div style={{flex:1, minWidth:0}}>
          {/* FIX #2: Always show human-readable label prominently */}
          <div style={{color:'#f0f0f0',fontSize:'13px',fontWeight:700,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>
            ✏️ {humanLabel}
          </div>
          {/* FIX #2: Technical name only visible for enterprise admins */}
          {showTechnicalName && (
            <div style={{color:'#666',fontSize:'10px',marginTop:'2px',fontFamily:'monospace',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>
              {fieldName}
            </div>
          )}
        </div>
        <button
          onClick={onClose}
          style={{background:'transparent',border:'none',color:'#888',cursor:'pointer',fontSize:'16px',padding:'0',marginLeft:'8px',lineHeight:1}}
        >✕</button>
      </div>

      {/* Input area */}
      <div style={{padding:'12px 14px'}}>
        {isCheckbox ? (
          <label style={{display:'flex',alignItems:'center',gap:'10px',cursor:'pointer',padding:'4px 0'}}>
            <input
              type="checkbox"
              checked={value === 'Yes' || value === true}
              onChange={e => onChange(e.target.checked ? 'Yes' : '')}
              style={{width:'18px',height:'18px',cursor:'pointer',accentColor:'#10b981'}}
            />
            <span style={{color:'#f0f0f0',fontSize:'14px'}}>
              {(value === 'Yes' || value === true) ? '✓ Checked' : 'Unchecked'}
            </span>
          </label>
        ) : (
          <input
            ref={inputRef}
            type="text"
            value={value}
            onChange={e => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Enter value..."
            style={{
              width:        '100%',
              padding:      '8px 10px',
              background:   '#2a2a2a',
              border:       '1.5px solid #4a4a4a',
              borderRadius: '6px',
              color:        '#f0f0f0',
              fontSize:     '13px',
              outline:      'none',
              boxSizing:    'border-box',
            }}
            onFocus={e => { e.target.style.borderColor = '#10b981'; }}
            onBlur={e  => { e.target.style.borderColor = '#4a4a4a'; }}
          />
        )}
        <div style={{fontSize:'10px',color:'#666',marginTop:'6px'}}>
          {!isCheckbox && 'Press Enter to save • Esc to cancel'}
        </div>
      </div>

      {/* Footer */}
      <div style={{
        padding:        '10px 14px',
        borderTop:      '1px solid #2a2a2a',
        display:        'flex',
        gap:            '8px',
        justifyContent: 'flex-end',
      }}>
        <button
          onClick={onClose}
          style={{background:'transparent',color:'#aaa',border:'1px solid #444',borderRadius:'6px',padding:'0 14px',height:'32px',fontSize:'12px',cursor:'pointer'}}
        >Cancel</button>
        <button
          onClick={onSave}
          disabled={isSaving}
          style={{
            background:  isSaving ? '#555' : '#10b981',
            color:       '#fff',
            border:      'none',
            borderRadius:'6px',
            padding:     '0 18px',
            height:      '32px',
            fontSize:    '12px',
            fontWeight:  700,
            cursor:      isSaving ? 'not-allowed' : 'pointer',
            display:     'flex',
            alignItems:  'center',
            gap:         '6px',
            transition:  'background 0.15s',
          }}
        >
          {/* FIX #3: "Saving..." no longer blocks UI — modal closes immediately on save */}
          {isSaving ? (
            <>
              <span style={{
                width:'10px',height:'10px',
                border:'2px solid rgba(255,255,255,0.4)',
                borderTopColor:'#fff',borderRadius:'50%',
                display:'inline-block',animation:'spin 0.7s linear infinite',
              }}/>
              Updating...
            </>
          ) : '💾 Save'}
        </button>
      </div>
    </div>
  );
});

// ─── EditFieldsModal ──────────────────────────────────────────────────────────
// FIX #2: Shows human-readable labels. Enterprise toggle shows technical names.
function EditFieldsModal({ visibleFields, tempFieldValues, setTempFieldValues, filledCount, showTechnicalNames, setShowTechnicalNames, onSave, onClose }) {
  const handleChange = (name, value) => {
    setTempFieldValues(prev => ({ ...prev, [name]: value }));
  };
  const filledInModal = Object.values(tempFieldValues).filter(v => v && v !== '').length;

  return (
    <div style={{
      position:'fixed',top:0,left:0,right:0,bottom:0,
      background:'rgba(0,0,0,0.65)',zIndex:9999,
      display:'flex',alignItems:'center',justifyContent:'center',
    }} onClick={onClose}>
      <div style={{
        background:'#fff',borderRadius:'14px',width:'560px',maxWidth:'95vw',
        maxHeight:'85vh',display:'flex',flexDirection:'column',
        boxShadow:'0 20px 60px rgba(0,0,0,0.4)',overflow:'hidden',
      }} onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{
          background:'#1e3a8a',color:'#fff',padding:'16px 20px',
          display:'flex',alignItems:'center',justifyContent:'space-between',flexShrink:0,
        }}>
          <div>
            <div style={{fontSize:'16px',fontWeight:700}}>✏️ Edit All Form Fields</div>
            <div style={{fontSize:'12px',opacity:0.8,marginTop:'2px'}}>
              {filledInModal} / {visibleFields.length} fields filled
            </div>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:'12px'}}>
            {/* FIX #2: Enterprise toggle for technical field names */}
            <label style={{display:'flex',alignItems:'center',gap:'6px',cursor:'pointer',fontSize:'11px',color:'rgba(255,255,255,0.7)'}}>
              <input
                type="checkbox"
                checked={showTechnicalNames}
                onChange={e => setShowTechnicalNames(e.target.checked)}
                style={{accentColor:'#f472b6'}}
              />
              Show field IDs
            </label>
            <button onClick={onClose} style={{
              background:'rgba(255,255,255,0.15)',border:'none',color:'#fff',
              borderRadius:'6px',width:'32px',height:'32px',fontSize:'18px',
              cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',
            }}>✕</button>
          </div>
        </div>

        {/* Info bar */}
        <div style={{
          background:'#eff6ff',borderBottom:'1px solid #dbeafe',
          padding:'8px 16px',fontSize:'12px',color:'#1e40af',flexShrink:0,
        }}>
          ℹ️ Edit fields below, then click <strong>Save Changes</strong> to update the PDF preview.
          You can also click directly on any highlighted field in the PDF.
        </div>

        {/* Fields */}
        <div style={{overflowY:'auto',padding:'16px',flex:1}}>
          {visibleFields.map(field => (
            <div key={field.name} style={{marginBottom:'14px'}}>
              <label style={{
                display:'block',fontSize:'11px',fontWeight:700,color:'#374151',
                marginBottom:'4px',
              }}>
                {/* FIX #2: Human-readable label always shown first */}
                {toHumanLabel(field.name)}
                {/* Technical name only shown when toggle is on */}
                {showTechnicalNames && (
                  <span style={{
                    marginLeft:'6px',fontSize:'9px',color:'#9ca3af',
                    fontFamily:'monospace',fontWeight:400,
                  }}>
                    ({field.name})
                  </span>
                )}
              </label>
              {field.type === 'PDFCheckBox' ? (
                <label style={{display:'flex',alignItems:'center',gap:'8px',cursor:'pointer',padding:'4px 0'}}>
                  <input
                    type="checkbox"
                    checked={tempFieldValues[field.name]==='Yes'||tempFieldValues[field.name]===true}
                    onChange={e => handleChange(field.name, e.target.checked?'Yes':'')}
                    style={{width:'16px',height:'16px',cursor:'pointer',accentColor:'#1e3a8a'}}
                  />
                  <span style={{fontSize:'13px',color:'#374151'}}>
                    {tempFieldValues[field.name]==='Yes' ? '✓ Checked' : 'Unchecked'}
                  </span>
                </label>
              ) : (
                <input
                  type="text"
                  value={tempFieldValues[field.name]||''}
                  onChange={e => handleChange(field.name, e.target.value)}
                  placeholder="—"
                  style={{
                    width:'100%',padding:'8px 10px',
                    border:`1.5px solid ${tempFieldValues[field.name]?'#86efac':'#d1d5db'}`,
                    borderRadius:'6px',fontSize:'13px',color:'#111827',
                    background:tempFieldValues[field.name]?'#f0fdf4':'#fafafa',
                    outline:'none',boxSizing:'border-box',transition:'all 0.15s',
                  }}
                  onFocus={e=>{e.target.style.borderColor='#1e3a8a';e.target.style.background='#fff';}}
                  onBlur={e=>{
                    e.target.style.borderColor=tempFieldValues[field.name]?'#86efac':'#d1d5db';
                    e.target.style.background=tempFieldValues[field.name]?'#f0fdf4':'#fafafa';
                  }}
                />
              )}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div style={{
          padding:'14px 20px',borderTop:'1px solid #e5e7eb',
          display:'flex',gap:'10px',justifyContent:'flex-end',flexShrink:0,
          background:'#f9fafb',
        }}>
          <button onClick={onClose} style={{
            background:'#fff',color:'#374151',border:'1.5px solid #d1d5db',
            borderRadius:'8px',padding:'0 20px',height:'38px',fontSize:'14px',
            cursor:'pointer',fontWeight:600,
          }}>Cancel</button>
          <button onClick={() => onSave(tempFieldValues)} style={{
            background:'#1e3a8a',color:'#fff',border:'none',
            borderRadius:'8px',padding:'0 28px',height:'38px',fontSize:'14px',
            cursor:'pointer',fontWeight:700,
            boxShadow:'0 2px 8px rgba(30,58,138,0.35)',
          }}>💾 Save Changes</button>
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