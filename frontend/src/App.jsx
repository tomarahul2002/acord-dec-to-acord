import React, { useState, useEffect, useRef } from 'react';
import './App.css';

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
            <a href="#about">About</a><a href="#platform">Platform</a>
            <a href="#pricing">Pricing</a><a href="#acord">ACORD®</a>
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

// ─── ACORD AutoFill Modal ──────────────────────────────────────────────────
function AcordModal({ onClose }) {
  const API_BASE = 'http://localhost:8000';
  const dropRef = useRef(null);

  const [files, setFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [processingStage, setProcessingStage] = useState('');
  const [step, setStep] = useState('upload');
  const [error, setError] = useState(null);

  const [docSummary, setDocSummary] = useState([]);
  const [flags, setFlags] = useState({});
  const [hardStops, setHardStops] = useState([]);
  const [softStops, setSoftStops] = useState([]);
  const [tier2Score, setTier2Score] = useState(null);
  const [tier2Missing, setTier2Missing] = useState([]);
  const [recommendations, setRecommendations] = useState([]);

  const [selectedForm, setSelectedForm] = useState(null);
  const [sqs, setSqs] = useState(null);
  const [crossIssues, setCrossIssues] = useState([]);
  const [pdfUrl, setPdfUrl] = useState(null);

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

  // Drag and drop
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
    return () => { el.removeEventListener('dragover', over); el.removeEventListener('dragleave', leave); el.removeEventListener('drop', drop); };
  }, []);

  const reset = () => {
    setFiles([]); setSessionId(null); setStep('upload'); setError(null);
    setDocSummary([]); setFlags({}); setHardStops([]); setSoftStops([]);
    setTier2Score(null); setTier2Missing([]); setRecommendations([]);
    setSelectedForm(null); setSqs(null); setCrossIssues([]); setPdfUrl(null);
  };

  const gradeColor = g => ({ A:'#10b981', B:'#14b8a6', C:'#f59e0b', D:'#ef4444', F:'#dc2626' }[g] || '#6b7280');
  const barColor   = v => v >= 80 ? '#10b981' : v >= 60 ? '#f59e0b' : '#ef4444';

  // Upload
  const handleUpload = async () => {
    if (!files.length) { setError('Select at least one PDF'); return; }
    setLoading(true); setError(null);
    setProcessingStage('Identifying document types and extracting facts...');
    const fd = new FormData();
    files.forEach(f => fd.append('files', f));
    try {
      const res  = await fetch(`${API_BASE}/api/upload-declaration`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!data.success) {
        if (data.gate === 'tier1_fail') { setHardStops(data.missing_fields || []); setStep('stopped'); }
        else setError(data.message || 'Upload failed');
        return;
      }
      setSessionId(data.session_id);
      setDocSummary(data.doc_summary || []);
      setFlags(data.flags || {});
      setHardStops(data.hard_stops || []);
      setSoftStops(data.soft_stops || []);
      setTier2Score(data.tier2_score ?? null);
      setTier2Missing(data.tier2_missing || []);
      setRecommendations(data.recommendations || []);
      setStep('recommendations');
    } catch (e) { setError('Upload failed: ' + e.message); }
    finally { setLoading(false); setProcessingStage(''); }
  };

  // Select form
  const handleSelectForm = async (formId) => {
    setLoading(true); setError(null);
    setProcessingStage('Mapping data to form fields...');
    try {
      const res  = await fetch(`${API_BASE}/api/select-form`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, selected_form_id: formId }),
      });
      const data = await res.json();
      if (data.success) {
        setSelectedForm(data.form); setSqs(data.sqs); setCrossIssues(data.cross_issues || []);
        setPdfUrl(`${API_BASE}/api/get-pdf/${sessionId}?t=${Date.now()}`);
        setStep('editor');
      } else { setError('Form selection failed'); }
    } catch (e) { setError('Form selection failed: ' + e.message); }
    finally { setLoading(false); setProcessingStage(''); }
  };

  const handleDownload = () => {
    const fname = (selectedForm?.form_id || "ACORD") + "_FILLED.pdf";
    fetch(`${API_BASE}/api/download-pdf/${sessionId}`)
      .then(res => res.blob())
      .then(blob => {
        const url = window.URL.createObjectURL(blob);
        const a   = document.createElement("a");
        a.href    = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        setStep("success");
      })
      .catch(err => setError("Download failed: " + err.message));
  };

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

              <button className="btn btn-modal-primary" onClick={handleUpload} disabled={!files.length || loading}>
                <span className="btn-icon">🚀</span>
                {loading ? 'Analyzing...' : `Analyze ${files.length > 1 ? files.length + ' Documents' : 'Document'}`}
              </button>
            </div>
          )}

          {/* ── TIER-1 HARD STOP ── */}
          {step === 'stopped' && (
            <div className="modal-step">
              <div className="stop-banner stop-hard">
                <div className="stop-icon">🚫</div>
                <h2 className="stop-title">Submission Blocked — Minimum Fields Missing</h2>
                <p className="stop-subtitle">ACORD 125 cannot be generated. The following required fields were not found in your documents:</p>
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

              {/* Documents processed */}
              <div className="doc-summary">
                <div className="doc-summary-title">📂 Documents Processed</div>
                <div className="doc-chips">
                  {docSummary.map((d,i) => (
                    <div key={i} className={`doc-chip ${d.is_primary ? 'doc-primary' : ''}`}>
                      <span className="doc-type-badge">{d.doc_type.replace(/_/g,' ')}</span>
                      <span className="doc-filename">{d.filename}</span>
                      {d.is_primary && <span className="doc-primary-tag">Primary</span>}
                    </div>
                  ))}
                </div>
              </div>

              {/* Hard stops */}
              {hardStops.length > 0 && (
                <div className="stops-banner stops-hard">
                  <div className="stops-title">🚫 Hard Stops — Must Fix Before Submission</div>
                  {hardStops.map((s,i) => <div key={i} className="stop-item stop-item-hard">✗ {s}</div>)}
                </div>
              )}

              {/* Soft stops */}
              {softStops.length > 0 && (
                <div className="stops-banner stops-soft">
                  <div className="stops-title">⚠️ Warnings — Will Cap Your SQS Score</div>
                  {softStops.map((s,i) => <div key={i} className="stop-item stop-item-soft">⚠ {s}</div>)}
                </div>
              )}

              {/* Tier 2 readiness bar */}
              {tier2Score !== null && (
                <div className="tier2-bar">
                  <div className="tier2-header">
                    <span className="tier2-label">Underwriting Readiness (Tier 2)</span>
                    <span className="tier2-score" style={{ color: barColor(tier2Score) }}>{tier2Score}%</span>
                  </div>
                  <div className="metric-bar"><div className="metric-fill" style={{ width:`${tier2Score}%`, background: barColor(tier2Score) }} /></div>
                  {tier2Missing.length > 0 && (
                    <div className="tier2-missing">Missing for quoting: {tier2Missing.join(' · ')}</div>
                  )}
                </div>
              )}

              {/* Flags */}
              <div className="flags-summary">
                <div className="summary-title">Coverage Detected</div>
                <div className="flags-grid">
                  {Object.entries(flags).map(([k,v]) => (
                    <div key={k} className={`flag-chip ${v ? 'flag-positive' : 'flag-negative'}`}>
                      <span className="flag-indicator">{v ? '✓' : '✗'}</span>
                      <span className="flag-label">{k.replace(/_/g,' ')}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Recommendations */}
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
              <div className="editor-sidebar">

                {/* SQS */}
                {sqs && (
                  <div className="sqs-display">
                    <div className="sqs-header">
                      <span className="sqs-label">Submission Quality Score</span>
                      <div className="sqs-grade" style={{ background: gradeColor(sqs.grade) }}>{sqs.grade}</div>
                    </div>
                    <div className="sqs-score-row">
                      <span className="sqs-score-large" style={{ color: gradeColor(sqs.grade) }}>{sqs.sqs_score}</span>
                      <span className={`sqs-tier-badge tier-${sqs.tier_color}`}>{sqs.tier}</span>
                    </div>

                    <div className="sqs-breakdown">
                      {Object.entries(sqs.breakdown || {}).map(([key, val]) => (
                        <div key={key} className="sqs-metric">
                          <div className="metric-header">
                            <span className="metric-name">
                              {SQS_LABELS[key] || key}
                              <span className="metric-weight"> ({SQS_WEIGHTS[key]||0}%)</span>
                            </span>
                            <span className="metric-value">{val}%</span>
                          </div>
                          <div className="metric-bar">
                            <div className="metric-fill" style={{ width:`${val}%`, background: barColor(val) }} />
                          </div>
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
                            <span className="driver-score" style={{ color: barColor(d.score) }}>{d.score}%</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {sqs.issues?.length > 0 && (
                      <div className="sqs-alerts">
                        <div className="alerts-title">⚠️ Issues</div>
                        <ul className="alerts-list">{sqs.issues.map((s,i) => <li key={i}>{s}</li>)}</ul>
                      </div>
                    )}

                    {sqs.recommendations?.length > 0 && (
                      <div className="sqs-tips">
                        <div className="tips-title">💡 Remediation Steps</div>
                        <ul className="tips-list">{sqs.recommendations.map((s,i) => <li key={i}>{s}</li>)}</ul>
                      </div>
                    )}
                  </div>
                )}

                {/* Cross-form validation */}
                {crossIssues.length > 0 && (
                  <div className="cross-issues">
                    <div className="cross-title">🔗 Cross-Form Validation</div>
                    {crossIssues.map((iss,i) => (
                      <div key={i} className={`cross-item cross-${iss.type}`}>
                        {iss.type === 'hard_stop' ? '🚫' : '⚠️'} {iss.message}
                      </div>
                    ))}
                  </div>
                )}

                {softStops.length > 0 && (
                  <div className="stops-banner stops-soft" style={{ fontSize:'12px' }}>
                    <div className="stops-title">⚠️ Active Warnings</div>
                    {softStops.map((s,i) => <div key={i} className="stop-item stop-item-soft">{s}</div>)}
                  </div>
                )}

                <div className="form-info">
                  <h3 className="info-title">{selectedForm?.form_name}</h3>
                  <p className="info-description">{selectedForm?.description}</p>
                </div>

                <button className="btn btn-modal-secondary btn-block" onClick={reset}>Start Over</button>
              </div>

              <div className="editor-main">
                <div className="pdf-viewer-container">
                  <div className="viewer-toolbar">
                    <span className="toolbar-title">📄 {selectedForm?.form_name}</span>
                   
                  </div>
                  <div className="pdf-embed-wrapper">
                    {pdfUrl
                      ? <iframe src={pdfUrl} className="pdf-iframe" title="PDF Viewer" />
                      : <div className="pdf-loading"><div className="loading-spinner" /><p>Loading PDF...</p></div>
                    }
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── SUCCESS ── */}
          {step === 'success' && (
            <div className="modal-step" style={{ textAlign:'center' }}>
              <div className="success-animation"><div className="success-icon">✓</div></div>
              <h2 className="success-title">Download Complete!</h2>
              <p className="success-message">Your filled ACORD form has been downloaded successfully.</p>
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

export default App;