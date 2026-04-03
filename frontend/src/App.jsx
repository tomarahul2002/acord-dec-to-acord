import React, { useState, useEffect, useRef } from 'react';
import './App.css';
import { GoogleOAuthProvider, GoogleLogin } from '@react-oauth/google';
import ClientQuestionnaire from './ClientQuestionnaire';
import { BrowserRouter, Routes, Route } from 'react-router-dom';

// ── Inject new CSS classes needed for v12 features ──────────────
const _style = document.createElement('style');
_style.textContent = `
  .global-loading-overlay {
    position: fixed; inset: 0; background: rgba(255,255,255,0.95);
    display: flex; flex-direction: column; align-items: center;
    justify-content: center; z-index: 9999;
  }
  .payment-failed-badge {
    display: flex; align-items: center; gap: 6px;
    background: #fef2f2; color: #991b1b; font-size: 13px;
    font-weight: 600; padding: 4px 10px; border-radius: 6px;
    border: 1px solid #fca5a5;
  }
  .upgrade-modal-wide { max-width: 860px !important; width: 92vw !important; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .payment-status-banner { padding:10px 16px; border-radius:8px; font-size:13px; font-weight:500; margin-bottom:10px; }
  .payment-status-banner a { color:inherit; font-weight:700; text-decoration:underline; }
  .payment-status-failed   { background:#fef3c7; color:#92400e; border:1px solid #fcd34d; }
  .payment-status-locked   { background:#fef9c3; color:#713f12; border:1px solid #fde047; }
  .payment-status-suspended{ background:#fee2e2; color:#7f1d1d; border:1px solid #fca5a5; }
  .payment-status-archived { background:#f1f5f9; color:#334155; border:1px solid #cbd5e1; }
  .upload-area-blocked { opacity:0.45; pointer-events:none; filter:grayscale(60%); }
  .upload-blocked-msg { background:#fee2e2; color:#7f1d1d; border:1px solid #fca5a5; border-radius:8px; padding:12px 16px; font-size:13px; font-weight:500; margin-bottom:12px; text-align:center; }
  .upload-blocked-msg a { color:#7f1d1d; font-weight:700; }
  .billing-toggle {
    display: flex; gap: 4px; background: #f1f5f9; border-radius: 8px;
    padding: 4px; margin: 12px auto 20px; width: fit-content;
  }
  .billing-option {
    padding: 6px 18px; border-radius: 6px; border: none; cursor: pointer;
    font-size: 14px; font-weight: 500; color: #64748b; background: transparent;
    transition: all 0.2s;
  }
  .billing-option.billing-active {
    background: #fff; color: #1e293b; font-weight: 600;
    box-shadow: 0 1px 4px rgba(0,0,0,0.12);
  }
  .billing-save {
    font-size: 11px; color: #16a34a; font-weight: 700;
    background: #dcfce7; padding: 1px 5px; border-radius: 4px; margin-left: 4px;
  }
  .plan-cards {
    display: flex; gap: 16px; align-items: stretch; margin: 0 0 16px;
    flex-wrap: wrap; justify-content: center;
  }
  .plan-card {
    flex: 1; min-width: 200px; max-width: 240px; border: 1.5px solid #e2e8f0;
    border-radius: 12px; padding: 20px 16px; position: relative;
    display: flex; flex-direction: column; gap: 6px; background: #fff;
  }
  .plan-card-highlight {
    border-color: #2563eb; box-shadow: 0 0 0 2px #dbeafe;
  }
  .plan-popular {
    position: absolute; top: -12px; left: 50%; transform: translateX(-50%);
    background: #2563eb; color: #fff; font-size: 11px; font-weight: 700;
    padding: 2px 12px; border-radius: 20px; white-space: nowrap;
  }
  .plan-name { font-size: 16px; font-weight: 700; color: #1e293b; }
  .plan-price { display: flex; align-items: baseline; gap: 2px; margin-top: 4px; }
  .plan-price-amount { font-size: 32px; font-weight: 800; color: #1e293b; }
  .plan-price-period { font-size: 14px; color: #64748b; }
  .plan-price-custom { font-size: 24px; font-weight: 700; color: #1e293b; }
  .plan-billed-note { font-size: 11px; color: #64748b; margin-top: -2px; }
  .plan-packages { font-size: 13px; font-weight: 600; color: #2563eb; margin-top: 4px; }
  .plan-overage { font-size: 11px; color: #94a3b8; }
  .plan-features { list-style: none; padding: 0; margin: 10px 0; flex: 1; }
  .plan-features li { font-size: 12px; color: #475569; padding: 2px 0; }
  .upgrade-footer-note { font-size: 11px; color: #94a3b8; text-align: center; }
  
  /* ARQ Modal Styles */
  .arq-modal { max-width: 700px !important; max-height: 85vh; overflow: auto; }
  .arq-icon { font-size: 48px; text-align: center; margin-bottom: 16px; }
  .arq-questions-list { max-height: 400px; overflow-y: auto; margin: 20px 0; }
  .arq-question-item {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 12px;
    margin-bottom: 12px;
  }
  .arq-question-item.arq-question-excluded {
    opacity: 0.6;
    background: #f1f5f9;
  }
  .arq-question-form {
    font-size: 11px;
    color: #e6007a;
    font-weight: 600;
    background: #fdf2f8;
    padding: 2px 8px;
    border-radius: 12px;
    display: inline-block;
    margin-bottom: 8px;
  }
  .arq-question-text {
    width: 100%;
    font-size: 13px;
    padding: 8px;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    font-family: inherit;
    resize: vertical;
  }
  .arq-question-hint {
    font-size: 11px;
    color: #64748b;
    margin-top: 6px;
  }
  .arq-share-section {
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid #e2e8f0;
  }
  .arq-share-link {
    display: flex;
    gap: 8px;
    margin-bottom: 16px;
  }
  .arq-share-link input {
    flex: 1;
    font-size: 12px;
  }
  .btn-small {
    padding: 6px 12px;
    font-size: 12px;
    border-radius: 6px;
    background: #f1f5f9;
    border: 1px solid #e2e8f0;
    cursor: pointer;
  }
`;
if (!document.head.querySelector('#acordly-v12-styles')) {
  _style.id = 'acordly-v12-styles';
  document.head.appendChild(_style);
}

const GOOGLE_CLIENT_ID = "28797353517-dsovdm42dgsu776ug8ad2397amdlus9k.apps.googleusercontent.com";
const API_BASE = 'http://localhost:8000';

// ── Shared Stripe helper ─────────────────────────────────────────
async function startStripeCheckout(token, onError) {
  try {
    const res  = await fetch(`${API_BASE}/api/stripe/create-checkout`, {
      method: 'POST', headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (data.checkout_url) {
      window.location.href = data.checkout_url;
    } else {
      onError('Failed to start checkout. Please try again.');
    }
  } catch {
    onError('Network error. Please try again.');
  }
}




function App() {
  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<AppContent />} />
          <Route path="/client-questionnaire/:token" element={<ClientQuestionnaire />} />
        </Routes>
      </BrowserRouter>
    </GoogleOAuthProvider>
  );
}

function AppContent() {
  const [showModal, setShowModal]               = useState(false);
  const [showAuthModal, setShowAuthModal]       = useState(false);
  const [showCompleteProfile, setShowCompleteProfile] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [signingIn, setSigningIn]               = useState(false);
  const [openFaq, setOpenFaq]                   = useState(null);
  const [user, setUser]                         = useState(null);
  const [token, setToken]                       = useState(localStorage.getItem('acordly_token'));
  const [headerError, setHeaderError]           = useState('');
  const [authLoading, setAuthLoading]           = useState(!!localStorage.getItem('acordly_token'));
  // Session to resume after overage Stripe redirect
  const [resumeSessionId, setResumeSessionId]   = useState(null);

  const faqData = [
    { question: "What services do you offer?", answer: "AI-powered ACORD form automation. Upload any insurance document and we instantly extract, validate, and fill the right ACORD forms." },
    { question: "How do I get started?", answer: "Click 'Get Started for Free', create an account, upload your documents (multiple at once), and our AI handles extraction, form selection, and auto-fill automatically." },
    { question: "What makes you different?", answer: "Carrier-grade validation with hard stops, cross-form checks, and a 6-component SQS score. No more manual re-entry or underwriter back-and-forth." },
    { question: "What's your pricing model?", answer: "Free tier: 3 submission downloads. After that, upgrade to Pro for unlimited processing with priority support." },
  ];

  useEffect(() => {
    if (token) {
      setAuthLoading(true);
      fetch(`${API_BASE}/api/auth/me`, { headers: { 'Authorization': `Bearer ${token}` } })
        .then(res => res.ok ? res.json() : Promise.reject())
        .then(data => { setUser(data); })
        .catch(() => { localStorage.removeItem('acordly_token'); setToken(null); })
        .finally(() => setAuthLoading(false));
    }
  }, [token]);

  // ── Stripe redirect handler ─────────────────────────────────────
  const [upgradeChecking, setUpgradeChecking] = useState(false);
  const [upgradeFailed,   setUpgradeFailed]   = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('upgraded') !== 'true') return;
    window.history.replaceState({}, '', '/');
    if (!token) return;

    setUpgradeChecking(true);
    setUpgradeFailed(false);

    const MAX_POLL    = 8;
    const POLL_DELAY  = 2000;
    let   attempts    = 0;
    const isPaid = (tier) => tier && tier !== 'free';

    const pollMe = () => {
      attempts++;
      fetch(`${API_BASE}/api/auth/me`, { headers: { 'Authorization': `Bearer ${token}` } })
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (!data) { tryVerifyFallback(); return; }
          setUser(data);
          if (isPaid(data.subscription_tier)) {
            setUpgradeChecking(false);
          } else if (attempts < MAX_POLL) {
            setTimeout(pollMe, POLL_DELAY);
          } else {
            tryVerifyFallback();
          }
        })
        .catch(() => { if (attempts < MAX_POLL) setTimeout(pollMe, POLL_DELAY); else tryVerifyFallback(); });
    };


    const tryVerifyFallback = () => {
      fetch(`${API_BASE}/api/stripe/verify-upgrade`, {
        method: 'POST', headers: { 'Authorization': `Bearer ${token}` }
      })
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (data && isPaid(data.subscription_tier)) {
            fetch(`${API_BASE}/api/auth/me`, { headers: { 'Authorization': `Bearer ${token}` } })
              .then(r => r.ok ? r.json() : null)
              .then(me => { if (me) setUser(me); });
            setUpgradeChecking(false);
          } else {
            setUpgradeChecking(false);
            setUpgradeFailed(true);
          }
        })
        .catch(() => { setUpgradeChecking(false); setUpgradeFailed(true); });
    };

    pollMe();
  }, []);

  // ── Overage payment return handler ─────────────────────────────
  const [overageToast, setOverageToast] = useState(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('overage_paid') !== 'true') return;

    const qty             = params.get('qty') || '?';
    const stripeSessionId = params.get('stripe_session_id');
    const savedSid        = localStorage.getItem('acordly_overage_session');
    window.history.replaceState({}, '', '/');
    localStorage.removeItem('acordly_overage_session');
    localStorage.removeItem('acordly_prev_limit');

    if (!token || !stripeSessionId) return;

    fetch(`${API_BASE}/api/stripe/apply-overage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ stripe_session_id: stripeSessionId, qty: parseInt(qty) || 1 }),
    })
      .then(r => r.json())
      .then(data => {
        return fetch(`${API_BASE}/api/auth/me`, { headers: { 'Authorization': `Bearer ${token}` } })
          .then(r => r.ok ? r.json() : null)
          .then(me => {
            if (me) setUser(me);
            const applied = data.credited || data.already_applied;
            setOverageToast(
              applied
                ? `✅ ${qty} extra package${qty !== '1' ? 's' : ''} added! You can continue downloading.`
                : `⚠️ Could not verify payment. Please contact support if packages were not credited.`
            );
            setTimeout(() => setOverageToast(null), 8000);
            if (savedSid && applied) {
              setResumeSessionId(savedSid);
              setShowModal(true);
            }
          });
      })
      .catch(() => {
        setOverageToast(`⚠️ Payment received but could not auto-credit. Please refresh or contact support.`);
        setTimeout(() => setOverageToast(null), 8000);
        if (savedSid) { setResumeSessionId(savedSid); setShowModal(true); }
      });
  }, []);

  
   
    // ── Producer notification resume handler ──────────────────────
    useEffect(() => {
      const params = new URLSearchParams(window.location.search);
      const resumeSid = params.get('resume_session');
      
      console.log('🔍 Checking URL for resume_session:', resumeSid);
      
      if (!resumeSid) return;
      
      console.log('✅ Found resume_session in URL:', resumeSid);
      
      // Remove from URL without page reload
      window.history.replaceState({}, '', '/');
      
      // Check if user is logged in
      if (token && user) {
        console.log('✅ User logged in, opening modal with session:', resumeSid);
        setResumeSessionId(resumeSid);
        setShowModal(true);
      } else if (token) {
        // Token exists but user not loaded yet
        console.log('⏳ Token exists, waiting for user data...');
        const checkUser = setInterval(() => {
          if (user) {
            clearInterval(checkUser);
            console.log('✅ User loaded, opening modal');
            setResumeSessionId(resumeSid);
            setShowModal(true);
          }
        }, 100);
        setTimeout(() => clearInterval(checkUser), 5000);
      } else {
        // Not logged in - save to localStorage and show login
        console.log('🔐 User not logged in, saving to localStorage');
        localStorage.setItem('acordly_resume_session', resumeSid);
        setShowAuthModal(true);
      }
    }, [token, user]);  // ✅ IMPORTANT: Add user to dependency array

    // ── Login ke baad resume session check ─────────────────────────
    useEffect(() => {
      const savedResumeSession = localStorage.getItem('acordly_resume_session');
      console.log('🔍 Checking saved resume session:', savedResumeSession);
      
      if (savedResumeSession && token && user) {
        console.log('🔄 Restoring saved session after login:', savedResumeSession);
        localStorage.removeItem('acordly_resume_session');
        setResumeSessionId(savedResumeSession);
        setShowModal(true);
      }
    }, [token, user]);


    // AppContent component mein yeh useEffect add karo
    useEffect(() => {
      const handleHashChange = () => {
        const hash = window.location.hash;
        if (hash.startsWith('#resume=')) {
          const resumeSid = hash.replace('#resume=', '');
          console.log('✅ Hash resume detected:', resumeSid);
          window.location.hash = '';
          
          if (token && user) {
            setResumeSessionId(resumeSid);
            setShowModal(true);
          } else if (token) {
            localStorage.setItem('acordly_resume_session', resumeSid);
            // Wait for user to load
          } else {
            localStorage.setItem('acordly_resume_session', resumeSid);
            setShowAuthModal(true);
          }
        }
      };
      
      window.addEventListener('hashchange', handleHashChange);
      handleHashChange(); // Check on mount
      
      return () => window.removeEventListener('hashchange', handleHashChange);
    }, [token, user]);

  const handleGetStarted = () => user ? setShowModal(true) : setShowAuthModal(true);

  const handleLogout = () => {
    fetch(`${API_BASE}/api/auth/logout`, { method: 'POST', headers: { 'Authorization': `Bearer ${token}` } })
      .finally(() => { localStorage.removeItem('acordly_token'); setToken(null); setUser(null); });
  };

  return (
    <div className="landing-container">
      {overageToast && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          background: '#10b981', color: '#fff', padding: '12px 24px', borderRadius: 10,
          fontWeight: 600, fontSize: 14, zIndex: 9999, boxShadow: '0 4px 20px rgba(0,0,0,0.18)',
        }}>
          {overageToast}
        </div>
      )}
      {signingIn && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(255,255,255,0.97)',
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', zIndex: 9999,
        }}>
          <div className="loading-spinner" style={{ width: 40, height: 40, marginBottom: 16 }} />
          <p style={{ color: '#64748b', fontSize: '15px', fontWeight: 500 }}>Signing you in...</p>
        </div>
      )}
      <header className="landing-header">
        <div className="header-left">
          <div className="logo">acordly</div>
          <nav className="nav">
            <a href="#about">About</a><a href="#platform">Platform</a>
            <a href="#pricing">Pricing</a><a href="#acord">ACORD®</a>
          </nav>
        </div>

        {user ? (
          <div className="user-menu">
            <span className="user-email">{user.email}</span>
            {upgradeChecking ? (
              <span className="upgrade-checking">⏳ Activating plan...</span>
            ) : upgradeFailed ? (
              <span className="upgrade-failed" title="Payment received but activation pending. Click to retry.">
                ⚠️ Activation pending
                <button
                  className="btn-retry-upgrade"
                  onClick={() => {
                    setUpgradeFailed(false);
                    setUpgradeChecking(true);
                    fetch(`${API_BASE}/api/stripe/verify-upgrade`, {
                      method: 'POST', headers: { 'Authorization': `Bearer ${token}` }
                    })
                      .then(r => r.ok ? r.json() : null)
                      .then(data => {
                        if (data && data.subscription_tier && data.subscription_tier !== 'free') {
                          fetch(`${API_BASE}/api/auth/me`, { headers: { 'Authorization': `Bearer ${token}` } })
                            .then(r => r.ok ? r.json() : null)
                            .then(me => { if (me) setUser(me); });
                          setUpgradeChecking(false);
                        } else {
                          setUpgradeFailed(true);
                          setUpgradeChecking(false);
                        }
                      })
                      .catch(() => { setUpgradeFailed(true); setUpgradeChecking(false); });
                  }}
                >Retry</button>
                <a href="mailto:support@acordly.ai" className="upgrade-support-link">Contact support</a>
              </span>
            ) : user.payment_status === 'archived' ? (
              <span className="payment-failed-badge" style={{ background: '#1e293b', color: '#94a3b8' }}>
                🗄️ Account archived —{' '}
                <a href="mailto:support@acordly.ai" className="upgrade-support-link">Contact support</a>
              </span>
            ) : user.payment_status === 'suspended' ? (
              <span className="payment-failed-badge" style={{ background: '#7f1d1d', color: '#fca5a5' }}>
                🚫 Account suspended —{' '}
                <a href="mailto:billing@acordly.ai" className="upgrade-support-link">Restore billing</a>
              </span>
            ) : user.payment_status === 'soft_locked' ? (
              <span className="payment-failed-badge" style={{ background: '#78350f', color: '#fcd34d' }}>
                🔒 Account locked — uploads disabled —{' '}
                <a href="mailto:billing@acordly.ai" className="upgrade-support-link">Update billing</a>
              </span>
            ) : user.payment_status === 'failed' ? (
              <span className="payment-failed-badge">
                ⚠️ Payment overdue —{' '}
                <a href="mailto:billing@acordly.ai" className="upgrade-support-link">Update billing</a>
              </span>
            ) : user.subscription_tier === 'free' ? (
              <button
                className="btn-upgrade-header"
                onClick={() => setShowUpgradeModal(true)}
              >
                ⭐ Upgrade
              </button>
            ) : (
              <span className="pro-badge">
                ✅ {user.subscription_tier === 'essentials' ? 'Essentials'
                   : user.subscription_tier === 'professional' ? 'Professional'
                   : user.subscription_tier === 'enterprise' ? 'Enterprise'
                   : 'Pro'}
              </span>
            )}
            <button className="btn-dark" onClick={handleLogout}>Sign Out</button>
          </div>
        ) : (
          <button className="btn-dark" onClick={() => setShowAuthModal(true)}>Sign In</button>
        )}
      </header>

      {headerError && (
        <div className="header-error-bar">
          ⚠️ {headerError}
          <button onClick={() => setHeaderError('')}>✕</button>
        </div>
      )}

      <section className="hero">
        <h1 className="hero-h1">ACORD® made easy</h1>
        <p className="hero-p">Commercial insurance, without the paperwork. Instantly convert any insurance documents into completed ACORD forms.</p>
        <button className="btn-primary" onClick={handleGetStarted}>
          {user ? 'UPLOAD DOCUMENTS' : 'GET STARTED FOR FREE'}
        </button>
        <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" target="_blank" rel="noopener noreferrer" className="hero-link">See how it works →</a>
      </section>

      <section className="features">
        {[
          { img: "feature1.webp", title: "AI Infrastructure", desc: "Advanced AI processes your documents with 99% accuracy, reducing manual entry by 95%." },
          { img: "feature2.webp", title: "User Agnostic", desc: "Works for brokers, agents, and underwriters. No training required." },
          { img: "feature3.webp", title: "Transparent Pricing", desc: "3 free downloads. Clear pricing with no hidden fees after." },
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

      {showAuthModal && (
        <AuthModal
          onClose={() => setShowAuthModal(false)}
          onSuccess={(tok, usr, profileIncomplete) => {
            setToken(tok); setUser(usr);
            localStorage.setItem('acordly_token', tok);
            setShowAuthModal(false);
            setSigningIn(true);
            setTimeout(() => {
              setSigningIn(false);
              if (profileIncomplete) {
                setShowCompleteProfile(true);
              } else {
                setShowModal(true);
              }
            }, 80);
          }}
        />
      )}

      {showCompleteProfile && user && (
        <CompleteProfileModal
          token={token}
          user={user}
          onComplete={(updatedUser) => {
            setUser(updatedUser);
            setShowCompleteProfile(false);
            setShowModal(true);
          }}
        />
      )}

      {showModal && user && (
        <AcordModal
          onClose={() => { setShowModal(false); setResumeSessionId(null); }}
          user={user} token={token} onUserUpdate={setUser}
          onShowUpgrade={() => setShowUpgradeModal(true)}
          resumeSessionId={resumeSessionId}
        />
      )}

      {showUpgradeModal && (
        <UpgradeModal
          token={token}
          user={user}
          onClose={() => setShowUpgradeModal(false)}
          onError={(msg) => { setShowUpgradeModal(false); setHeaderError(msg); }}
        />
      )}
    </div>
  );
}

// ─── AUTH MODAL ──────────────────────────────────────────────────
function AuthModal({ onClose, onSuccess }) {
  const [mode, setMode]                       = useState('signin');
  const [email, setEmail]                     = useState('');
  const [password, setPassword]               = useState('');
  const [fullName, setFullName]               = useState('');
  const [orgName, setOrgName]                 = useState('');
  const [disclaimerChecked, setDisclaimerChecked] = useState(false);
  const [needsVerify, setNeedsVerify]         = useState(false);
  const [verifyCode, setVerifyCode]           = useState('');
  const [error, setError]                     = useState('');
  const [loading, setLoading]                 = useState(false);
  const [transitioning, setTransitioning]     = useState(false);

  const [mode2, setMode2]         = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newPass, setNewPass]     = useState('');
  const [resetMsg, setResetMsg]   = useState('');

  const PERSONAL_DOMAINS = ['gmail.com','yahoo.com','hotmail.com','outlook.com',
    'icloud.com','live.com','aol.com','msn.com','ymail.com','mail.com',
    'protonmail.com','proton.me','tutanota.com','zoho.com'];
  const isPersonalEmail = (e) => {
    const d = e.toLowerCase().split('@')[1] || '';
    return PERSONAL_DOMAINS.includes(d);
  };

  const handleEmailAuth = async (e) => {
    e.preventDefault(); setError(''); setLoading(true);
    if (mode === 'signup') {
      if (!disclaimerChecked) {
        setError('You must accept the ACORD disclaimer to create an account.');
        setLoading(false); return;
      }
      if (!orgName.trim()) {
        setError('Organization or agency name is required.');
        setLoading(false); return;
      }
      if (isPersonalEmail(email)) {
        setError('Please use a work email address. Personal email domains are not accepted.');
        setLoading(false); return;
      }
    }
    const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    const body     = mode === 'signup'
      ? { email, password, full_name: fullName,
          organization_name: orgName.trim(),
          acord_disclaimer_accepted: disclaimerChecked }
      : { email, password };
    try {
      const res  = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (res.status === 202 && data.requires_verification) {
        setLoading(false); setNeedsVerify(true);
      } else if (res.ok && data.token) {
        setTransitioning(true);
        onSuccess(data.token, data.user);
      } else if (data.requires_verification) {
        setLoading(false); setNeedsVerify(true);
      } else {
        setLoading(false);
        setError(data.detail || data.message || 'Authentication failed');
      }
    } catch { setLoading(false); setError('Network error. Please try again.'); }
  };

  const handleVerify = async (e) => {
    e.preventDefault(); setError(''); setLoading(true);
    try {
      const res  = await fetch(`${API_BASE}/api/auth/verify-email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: verifyCode })
      });
      const data = await res.json();
      if (res.ok && data.token) {
        setTransitioning(true);
        onSuccess(data.token, data.user);
      } else {
        setLoading(false);
        setError(data.detail || 'Invalid code');
      }
    } catch { setLoading(false); setError('Network error.'); }
  };

  const handleForgotRequest = async (e) => {
    e.preventDefault(); setError(''); setResetMsg(''); setLoading(true);
    try {
      await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      setResetMsg('If that email is registered, a reset code has been sent.');
      setMode2('resetcode');
    } catch { setError('Network error. Please try again.'); }
    finally { setLoading(false); }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault(); setError(''); setLoading(true);
    try {
      const res  = await fetch(`${API_BASE}/api/auth/reset-password`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: resetCode, new_password: newPass })
      });
      const data = await res.json();
      if (res.ok) {
        setResetMsg('Password updated! You can now sign in.');
        setMode2(''); setMode('signin'); setPassword('');
      } else {
        setError(data.detail || 'Reset failed. Please try again.');
      }
    } catch { setError('Network error.'); }
    finally { setLoading(false); }
  };

  const handleGoogleSuccess = async (credentialResponse) => {
    setLoading(true);
    try {
      const res  = await fetch(`${API_BASE}/api/auth/google`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: credentialResponse.credential })
      });
      const data = await res.json();
      if (res.ok && data.token) {
        setTransitioning(true);
        onSuccess(data.token, data.user, data.profile_incomplete === true);
      } else {
        setLoading(false);
        setError(data.detail || data.message || 'Google authentication failed');
      }
    } catch {
      setLoading(false);
      setError('Network error. Please try again.');
    }
  };

  if (needsVerify) {
    return (
      <div className="modal-overlay">
        <div className="modal-content auth-modal">
          <button className="modal-close" onClick={onClose}>✕</button>
          <div className="modal-inner">
            {transitioning ? (
              <div style={{ textAlign:'center', padding:'40px 0' }}>
                <div className="loading-spinner" style={{ margin:'0 auto 12px' }} />
                <p style={{ color:'#64748b', fontSize:'14px' }}>Signing you in...</p>
              </div>
            ) : (
              <>
                <h2 className="step-title">Verify Your Email</h2>
                <p className="step-subtitle">Enter the 6-digit code sent to {email}</p>
                {error && <div className="alert alert-error"><span>⚠️ {error}</span></div>}
                <form onSubmit={handleVerify} className="auth-form">
                  <div className="form-group">
                    <label>Verification Code</label>
                    <input type="text" value={verifyCode} onChange={e => setVerifyCode(e.target.value)}
                      placeholder="123456" required className="form-input" maxLength={6} />
                  </div>
                  <button type="submit" className="btn btn-modal-primary btn-block" disabled={loading}>
                    {loading ? 'Verifying...' : 'Verify Email'}
                  </button>
                </form>
                <div className="auth-switch">
                  <button onClick={async () => {
                    await fetch(`${API_BASE}/api/auth/resend-verification`, {
                      method: 'POST', headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ email })
                    });
                  }}>Resend code</button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (mode2 === 'forgot') {
    return (
      <div className="modal-overlay">
        <div className="modal-content auth-modal">
          <button className="modal-close" onClick={onClose}>✕</button>
          <div className="modal-inner">
            <h2 className="step-title">Reset Your Password</h2>
            <p className="step-subtitle">Enter your email and we'll send a reset code</p>
            {error   && <div className="alert alert-error"><span>⚠️ {error}</span></div>}
            {resetMsg && <div className="alert alert-success"><span>✅ {resetMsg}</span></div>}
            <form onSubmit={handleForgotRequest} className="auth-form">
              <div className="form-group">
                <label>Email Address</label>
                <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@youragency.com" required className="form-input" />
              </div>
              <button type="submit" className="btn btn-modal-primary btn-block" disabled={loading}>
                {loading ? 'Sending...' : 'Send Reset Code'}
              </button>
            </form>
            <div className="auth-switch">
              <button onClick={() => { setMode2(''); setError(''); }}>← Back to Sign In</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode2 === 'resetcode') {
    return (
      <div className="modal-overlay">
        <div className="modal-content auth-modal">
          <button className="modal-close" onClick={onClose}>✕</button>
          <div className="modal-inner">
            <h2 className="step-title">Set New Password</h2>
            <p className="step-subtitle">Enter the code sent to {email} and your new password</p>
            {error   && <div className="alert alert-error"><span>⚠️ {error}</span></div>}
            {resetMsg && <div className="alert alert-success"><span>✅ {resetMsg}</span></div>}
            <form onSubmit={handleResetPassword} className="auth-form">
              <div className="form-group">
                <label>Reset Code</label>
                <input type="text" value={resetCode} onChange={e => setResetCode(e.target.value)}
                  placeholder="123456" required className="form-input" maxLength={6} />
              </div>
              <div className="form-group">
                <label>New Password</label>
                <input type="password" value={newPass} onChange={e => setNewPass(e.target.value)}
                  placeholder="Min 8 chars, 1 uppercase, 1 special" required className="form-input" />
              </div>
              <button type="submit" className="btn btn-modal-primary btn-block" disabled={loading}>
                {loading ? 'Updating...' : 'Set New Password'}
              </button>
            </form>
            <div className="auth-switch">
              <button onClick={() => { setMode2('forgot'); setError(''); }}>← Resend code</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (transitioning) {
    return (
      <div className="modal-overlay">
        <div className="modal-content auth-modal" style={{ display:'flex', alignItems:'center', justifyContent:'center', minHeight:'200px' }}>
          <div style={{ textAlign:'center' }}>
            <div className="loading-spinner" style={{ margin:'0 auto 12px' }} />
            <p style={{ color:'#64748b', fontSize:'14px' }}>Signing you in...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-overlay">
      <div className="modal-content auth-modal">
        <button className="modal-close" onClick={onClose}>✕</button>
        <div className="modal-inner">
          <div className="auth-header">
            <h2 className="step-title">{mode === 'signin' ? 'Welcome Back' : 'Create Account'}</h2>
            <p className="step-subtitle">{mode === 'signin' ? 'Sign in to access your documents' : 'Get started with 3 free downloads'}</p>
          </div>
          {error && (
            <div className="alert alert-error">
              <span>⚠️ {error}</span>
              <button className="alert-close" onClick={() => setError('')}>✕</button>
            </div>
          )}
          {resetMsg && <div className="alert alert-success"><span>✅ {resetMsg}</span></div>}
          <div className="auth-google">
            <GoogleLogin onSuccess={handleGoogleSuccess} onError={() => setError('Google sign-in failed')}
              useOneTap size="large" text={mode === 'signin' ? 'signin_with' : 'signup_with'}
              shape="pill" logo_alignment="left" />
          </div>
          <div className="auth-divider"><span>or continue with email</span></div>
          <form onSubmit={handleEmailAuth} className="auth-form">
            {mode === 'signup' && (
              <>
                <div className="form-group">
                  <label>Full Name</label>
                  <input type="text" value={fullName} onChange={e => setFullName(e.target.value)}
                    placeholder="Jane Smith" required className="form-input" />
                </div>
                <div className="form-group">
                  <label>Organization / Agency Name <span className="field-required">*</span></label>
                  <input type="text" value={orgName} onChange={e => setOrgName(e.target.value)}
                    placeholder="Smith Insurance Agency LLC" required className="form-input" />
                </div>
              </>
            )}
            <div className="form-group">
              <label>Work Email <span className="field-required">*</span></label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                placeholder="you@youragency.com" required className="form-input" />
              {mode === 'signup' && isPersonalEmail(email) && email.length > 4 && (
                <span className="field-warning">⚠ Please use a work email address</span>
              )}
            </div>
            <div className="form-group">
              <label>Password</label>
              <input type="password" value={password} onChange={e => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Min 8 chars, 1 uppercase, 1 special' : '••••••••'}
                required className="form-input" />
            </div>
            {mode === 'signup' && (
              <div className="acord-disclaimer-box">
                <label className="acord-disclaimer-label">
                  <input type="checkbox" checked={disclaimerChecked}
                    onChange={e => setDisclaimerChecked(e.target.checked)}
                    className="acord-disclaimer-checkbox" />
                  <span>
                    By creating an account, you acknowledge that <strong>ACORD® Forms require a
                    separate license from ACORD Corporation</strong> and agree to obtain any
                    required license before exporting or distributing those forms.
                  </span>
                </label>
              </div>
            )}
            <button type="submit" className="btn btn-modal-primary btn-block"
              disabled={loading || (mode === 'signup' && !disclaimerChecked)}>
              {loading ? 'Please wait...' : mode === 'signin' ? 'Sign In' : 'Create Account'}
            </button>
          </form>
          <div className="auth-switch">
            {mode === 'signin' ? (
              <>
                <p>Don't have an account? <button onClick={() => { setMode('signup'); setDisclaimerChecked(false); setResetMsg(''); }}>Sign up</button></p>
                <p style={{ marginTop: '6px' }}>
                  <button style={{ color: '#64748b', fontSize: '13px' }}
                    onClick={() => { setMode2('forgot'); setError(''); setResetMsg(''); }}>
                    Forgot your password?
                  </button>
                </p>
              </>
            ) : (
              <p>Already have an account? <button onClick={() => setMode('signin')}>Sign in</button></p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── ACORD MODAL ─────────────────────────────────────────────────
function AcordModal({ onClose, user, token, onUserUpdate, onShowUpgrade, resumeSessionId }) {
  const dropRef = useRef(null);

  const [files, setFiles]                     = useState([]);
  const [dragging, setDragging]               = useState(false);
  const [loading, setLoading]                 = useState(false);
  const [processingStage, setProcessingStage] = useState('');
  const [step, setStep]                       = useState(resumeSessionId ? 'resuming' : 'upload');
  const [error, setError]                     = useState(null);

  const [sessionId, setSessionId]             = useState(resumeSessionId || null);
  const [docSummary, setDocSummary]           = useState([]);
  const [flags, setFlags]                     = useState({});
  const [hardStops, setHardStops]             = useState([]);
  const [softStops, setSoftStops]             = useState([]);
  const [tier2Score, setTier2Score]           = useState(null);
  const [tier2Missing, setTier2Missing]       = useState([]);
  const [recommendations, setRecommendations] = useState([]);
  const [allAvailableForms, setAllAvailableForms] = useState([]);

  const [checkedFormIds, setCheckedFormIds] = useState(new Set());
  const [showAddForms, setShowAddForms]     = useState(false);

  const [generatedForms, setGeneratedForms] = useState({});
  const [activeFormId, setActiveFormId]     = useState(null);
  const [crossIssues, setCrossIssues]       = useState([]);
  const [pdfLoading, setPdfLoading]         = useState({});

  // ARQ State
  const [showARQModal, setShowARQModal]     = useState(false);
  const [arqQuestions, setArqQuestions]     = useState([]);
  const [arqLoading, setArqLoading]         = useState(false);

  // ACORD license confirmation modal
  const [showAcordModal, setShowAcordModal]         = useState(false);
  const [acordModalAction, setAcordModalAction]     = useState(null);
  const [acordLicenseChecked, setAcordLicenseChecked] = useState(false);
  const [acordModalLoading, setAcordModalLoading]   = useState(false);

  const [showOverageModal, setShowOverageModal] = useState(false);
  const [epicLoading, setEpicLoading] = useState(false);
  const [epicSuccess, setEpicSuccess] = useState(false);

  const [pdfRefreshKey, setPdfRefreshKey] = useState(0);
  const [clientFilledFields, setClientFilledFields] = useState({});
  const pollIntervalRef = useRef(null);
  const prevFieldStateRef = useRef({});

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

  // Load ARQ Questions
  const loadARQQuestions = async () => {
  setArqLoading(true);
  setError(null);
  try {
    const res = await fetch(`${API_BASE}/api/arq/generate-questions/${sessionId}`, {
      method: 'POST',  // ← YEH POST HONA CHAHIYE
      headers: { 
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });
    
    const data = await res.json();
    if (res.ok && data.success) {
      setArqQuestions(data.questions);
      setShowARQModal(true);
    } else {
      setError(data.detail || 'No missing fields to ask about');
    }
  } catch (err) {
    setError('Failed to load questions: ' + err.message);
  } finally {
    setArqLoading(false);
    }
  };
  
  useEffect(() => {
    console.log('🎯 AcordModal resumeSessionId effect triggered:', resumeSessionId);
    
    if (!resumeSessionId) {
      setStep('upload');
      return;
    }
    
    setLoading(true);
    setProcessingStage('Restoring your session...');
    
    fetch(`${API_BASE}/api/session/${resumeSessionId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    })
      .then(r => {
        if (!r.ok) throw new Error('Session not found');
        return r.json();
      })
      .then(data => {
        if (data && data.generated_forms && Object.keys(data.generated_forms).length > 0) {
          const generated = data.generated_forms;
          setGeneratedForms(generated);
          
          // ✅✅✅ YAHAN SE COPY KARO (Client-filled fields detection) ✅✅✅
          const clientFilledFieldsMap = {};
          Object.keys(generated).forEach(fid => {
            const formData = generated[fid];
            const confidence = formData?.confidence || {};
            const clientFilled = Object.keys(confidence).filter(fieldName => confidence[fieldName] === 'filled');
            clientFilledFieldsMap[fid] = clientFilled;
            console.log(`Form ${fid}: ${clientFilled.length} client-filled fields (from confidence map)`);
          });
          setClientFilledFields(clientFilledFieldsMap);
          // ✅✅✅ YAHAN TAK ✅✅✅
          
          const initialState = {};
          Object.keys(generated).forEach(fid => {
            initialState[fid] = generated[fid]?.field_state || generated[fid]?.mapped || {};
          });
          prevFieldStateRef.current = initialState;
          
          setCrossIssues(data.cross_issues || []);
          const firstId = Object.keys(generated)[0];
          setActiveFormId(firstId);
          
          const readyMap = {};
          Object.keys(generated).forEach(fid => { readyMap[fid] = false; });
          setPdfLoading(readyMap);
          
          setSessionId(resumeSessionId);
          setStep('editor');
        } else {
          setStep('upload');
          setSessionId(null);
        }
      })
      .catch(err => {
        console.error('Session restore failed:', err);
        setStep('upload');
        setSessionId(null);
      })
      .finally(() => { 
        setLoading(false); 
        setProcessingStage(''); 
      });
  }, [resumeSessionId, token]);

  useEffect(() => {
    const el = dropRef.current;
    if (!el) return;
    const over  = e => { e.preventDefault(); setDragging(true); };
    const leave = () => setDragging(false);
    const drop  = e => {
      e.preventDefault(); setDragging(false);
      const uploaded = Array.from(e.dataTransfer.files).filter(f =>
        f.type === 'application/pdf' ||
        f.name.toLowerCase().endsWith('.zip') ||
        f.type.startsWith('image/')
      );
      setFiles(prev => [...prev, ...uploaded]);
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

  const reset = () => {
    setFiles([]); setSessionId(null); setStep('upload'); setError(null);
    setDocSummary([]); setFlags({}); setHardStops([]); setSoftStops([]);
    setTier2Score(null); setTier2Missing([]); setRecommendations([]);
    setAllAvailableForms([]); setCheckedFormIds(new Set());
    setGeneratedForms({}); setActiveFormId(null); setCrossIssues([]);
    setPdfLoading({}); setEpicLoading(false); setEpicSuccess(false);
  };

  // YAHAN SE ADD KARO
  const refreshGeneratedForms = async () => {
    if (!sessionId) return;
    try {
      const res = await fetch(`${API_BASE}/api/session/${sessionId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (data && data.generated_forms) {
        
        const newClientFilledFields = {};
        
        Object.keys(data.generated_forms).forEach(fid => {
          const newForm = data.generated_forms[fid];
          const oldState = prevFieldStateRef.current[fid] || {};
          const newState = newForm?.field_state || newForm?.mapped || {};
          const confidence = newForm?.confidence || {};
          
          const clientFilled = [];
          
          // ✅ Track fields that changed from empty to filled
          Object.keys(newState).forEach(fieldName => {
            const oldVal = String(oldState[fieldName] || '').trim();
            const newVal = String(newState[fieldName] || '').trim();
            const confStatus = confidence[fieldName];
            
            const wasEmpty = !oldVal || oldVal === 'null' || oldVal === 'None' || oldVal === '';
            const nowFilled = newVal && newVal !== 'null' && newVal !== 'None' && newVal !== '';
            
            // ✅ Client filled if:
            // 1. Field was empty before AND now has value
            // 2. OR confidence status is 'filled'
            if ((wasEmpty && nowFilled) || confStatus === 'filled') {
              if (!clientFilled.includes(fieldName)) {
                clientFilled.push(fieldName);
                console.log(`🟢 Client filled: ${fid} → ${fieldName} (wasEmpty:${wasEmpty}, nowFilled:${nowFilled}, conf:${confStatus})`);
              }
            }
          });
          
          newClientFilledFields[fid] = clientFilled;
          console.log(`Form ${fid}: ${clientFilled.length} client-filled fields detected`);
        });
        
        setGeneratedForms(data.generated_forms);
        setCrossIssues(data.cross_issues || []);
        setClientFilledFields(newClientFilledFields);
        
        const newPrevState = {};
        Object.keys(data.generated_forms).forEach(fid => {
          newPrevState[fid] = data.generated_forms[fid]?.field_state || 
                            data.generated_forms[fid]?.mapped || {};
        });
        prevFieldStateRef.current = newPrevState;
        
        setPdfRefreshKey(prev => prev + 1);
        
        const totalClientFilled = Object.values(newClientFilledFields).flat().length;
        if (totalClientFilled > 0) {
          setError(`✅ ${totalClientFilled} field(s) updated by client!`);
          setTimeout(() => setError(null), 3000);
        }
      }
    } catch (err) {
      console.error('Refresh failed:', err);
      setError('Failed to refresh forms.');
      setTimeout(() => setError(null), 3000);
    }
  };

  const handleSendToEpic = async (formId) => {
    if (!formId || !sessionId) return;
    setEpicLoading(true); setEpicSuccess(false);
    try {
      const res  = await fetch(`${API_BASE}/api/send-to-epic/${sessionId}/${formId}`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setEpicSuccess(true);
        setTimeout(() => setEpicSuccess(false), 3500);
      } else {
        setError(data.detail || 'Failed to send to EPIC. Check backend terminal.');
      }
    } catch (e) {
      setError('EPIC send failed: ' + e.message);
    } finally {
      setEpicLoading(false);
    }
  };

  const gradeColor = g => ({ A:'#10b981', B:'#14b8a6', C:'#f59e0b', D:'#ef4444', F:'#dc2626' }[g] || '#6b7280');
  const barColor   = v => v >= 80 ? '#10b981' : v >= 60 ? '#f59e0b' : '#ef4444';

  const getPdfPreviewUrl = (formId, sid) =>
  `${API_BASE}/api/get-pdf/${sid || sessionId}/${formId}?token=${token}&t=${Date.now()}-${pdfRefreshKey}`;

  const gatedDownload = (action) => {
    setAcordLicenseChecked(false);
    setAcordModalAction(() => action);
    setShowAcordModal(true);
  };

  const handleAcordConfirm = async () => {
    if (!acordLicenseChecked) return;
    setAcordModalLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/acord/confirm-license`, {
        method: 'POST', headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        onUserUpdate({ ...user, acord_license_confirmed: true });
        setShowAcordModal(false);
        if (acordModalAction) acordModalAction();
      } else {
        setError('License confirmation failed. Please try again.');
      }
    } catch { setError('Network error during license confirmation.'); }
    finally { setAcordModalLoading(false); }
  };

  const _doDownloadOne = async (formId) => {
    setLoading(true); setProcessingStage('Preparing your form...');
    try {
      const res = await fetch(
        `${API_BASE}/api/download-pdf/${sessionId}/${formId}`,
        { headers: { 'Authorization': `Bearer ${token}` } }
      );
      if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        if (data.payment_locked) { setError('Account payment overdue. Please update your billing to continue.'); return; }
        if (data.upgrade_required) {
          const isFree = !user?.subscription_tier || user.subscription_tier === 'free';
          if (!isFree && (data.message || '').toLowerCase().includes('package')) {
            const tier     = user.subscription_tier;
            const rateCents = user?.overage_rate || (tier === 'essentials' ? 150 : 125);
            const rate     = `$${(rateCents / 100).toFixed(2)}`;
            const nextPlan = tier === 'essentials' ? 'Professional (400 packages/mo)' : 'Enterprise';
            setError(`📦 Monthly package limit reached. Overages are billed at ${rate}/package. You can buy extra packages below, or upgrade to ${nextPlan}.`);
            setShowOverageModal(true);
          } else {
            onShowUpgrade();
          }
          return;
        }
        setError(data.message || 'Download blocked'); return;
      }
      if (!res.ok) { setError('Download failed'); return; }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url; a.download = `${formId}_FILLED.pdf`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
      refreshUser();
      setStep('success');
    } catch (err) {
      setError('Download failed: ' + err.message);
    } finally {
      setLoading(false); setProcessingStage('');
    }
  };

  const handleDownloadOne = (formId) => gatedDownload(() => _doDownloadOne(formId));
  const handleDownloadAll = () => gatedDownload(() => _doDownloadAll());

  const _doDownloadAll = async () => {
    setLoading(true); setProcessingStage('Preparing ZIP bundle...');
    try {
      const res = await fetch(
        `${API_BASE}/api/download-all/${sessionId}`,
        { headers: { 'Authorization': `Bearer ${token}` } }
      );
      if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        if (data.payment_locked) { setError('Account payment overdue. Please update your billing to continue.'); return; }
        if (data.upgrade_required) {
          const isFree = !user?.subscription_tier || user.subscription_tier === 'free';
          if (!isFree && (data.message || '').toLowerCase().includes('package')) {
            const tier     = user.subscription_tier;
            const rateCents = user?.overage_rate || (tier === 'essentials' ? 150 : 125);
            const rate     = `$${(rateCents / 100).toFixed(2)}`;
            const nextPlan = tier === 'essentials' ? 'Professional (400 packages/mo)' : 'Enterprise';
            setError(`📦 Monthly package limit reached. Overages are billed at ${rate}/package. You can buy extra packages below, or upgrade to ${nextPlan}.`);
            setShowOverageModal(true);
          } else {
            onShowUpgrade();
          }
          return;
        }
        setError(data.message || 'Download blocked'); return;
      }
      if (!res.ok) { setError('Download failed'); return; }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url; a.download = 'ACORD_Package_Acordly.zip';
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
      refreshUser();
      setStep('success');
    } catch (err) {
      setError('Download failed: ' + err.message);
    } finally {
      setLoading(false); setProcessingStage('');
    }
  };

  const refreshUser = async () => {
    const res = await fetch(`${API_BASE}/api/auth/me`, { headers: { 'Authorization': `Bearer ${token}` } });
    if (res.ok) { const data = await res.json(); onUserUpdate(data); }
  };

  const handleUpload = async () => {
    if (!files.length) { setError('Select at least one file'); return; }
    setLoading(true); setError(null);
    setProcessingStage('Identifying document types and extracting facts...');
    const fd = new FormData();
    files.forEach(f => fd.append('files', f));
    try {
      const res  = await fetch(`${API_BASE}/api/upload-declaration`, {
        method: 'POST', headers: { 'Authorization': `Bearer ${token}` }, body: fd
      });
      const data = await res.json();
      if (res.status === 401) {
        setError('Session expired. Please sign in again.');
        setTimeout(() => { localStorage.removeItem('acordly_token'); window.location.reload(); }, 2000);
        return;
      }
      if (res.status === 403) {
        const msg = data.detail || data.message || 'Access blocked.';
        if (msg.includes('suspended'))   setError('🚫 Your account is suspended due to non-payment. Please restore your billing at billing@acordly.ai to continue.');
        else if (msg.includes('archived')) setError('🗄️ Your account has been archived. Please contact support@acordly.ai to restore access.');
        else if (msg.includes('soft_locked') || msg.includes('soft-locked') || msg.includes('locked')) setError('🔒 Your account is locked due to overdue payment. Uploading is disabled. Please update your billing to continue.');
        else setError(msg);
        return;
      }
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
      setAllAvailableForms(data.all_available_forms || []);
      const recIds = new Set((data.recommendations || []).map(r => r.form_id));
      setCheckedFormIds(recIds);
      setStep('recommendations');
    } catch (e) { setError('Upload failed: ' + e.message); }
    finally { setLoading(false); setProcessingStage(''); }
  };

  const handleGenerateAll = async () => {
    const ids = Array.from(checkedFormIds);
    if (!ids.length) { setError('Select at least one form'); return; }
    setLoading(true); setError(null);
    setProcessingStage(`Generating ${ids.length} form${ids.length > 1 ? 's' : ''}...`);
    try {
      const res = await fetch(`${API_BASE}/api/select-forms-bulk`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ session_id: sessionId, form_ids: ids }),
      });
      const data = await res.json();
      if (res.status === 403) {
        const msg = data.detail || data.message || 'Access blocked.';
        setError('🔒 ' + msg + ' Please update your billing at billing@acordly.ai.');
        return;
      }
      if (!data.success) { setError('Form generation failed'); return; }

      setGeneratedForms(data.generated || {});
      setCrossIssues(data.cross_issues || []);
      const firstId = data.form_ids?.[0] || null;
      setActiveFormId(firstId);
      setStep('editor');
      
      // ✅ FIX: Initialize prevFieldStateRef with ORIGINAL mapped values (field_state doesn't exist yet)
      const initialState = {};
      Object.keys(data.generated || {}).forEach(fid => {
        // ✅ Use mapped values as initial state (field_state will be created after edits)
        initialState[fid] = data.generated[fid]?.mapped || {};
      });
      prevFieldStateRef.current = initialState;
      
      // ✅ Reset clientFilledFields to empty (no client edits yet)
      setClientFilledFields({});
      
      // ✅ Reset pdf loading states
      const readyMap = {};
      (data.form_ids || []).forEach(fid => { readyMap[fid] = false; });
      setPdfLoading(readyMap);

    } catch (e) { setError('Generation failed: ' + e.message); }
    finally { setLoading(false); setProcessingStage(''); }
  };

  const formIdList = Object.keys(generatedForms);
  const activeIdx  = formIdList.indexOf(activeFormId);
  const goNext = () => { if (activeIdx < formIdList.length - 1) setActiveFormId(formIdList[activeIdx + 1]); };
  const goPrev = () => { if (activeIdx > 0) setActiveFormId(formIdList[activeIdx - 1]); };

  const toggleForm = (formId) => {
    setCheckedFormIds(prev => {
      const next = new Set(prev);
      if (next.has(formId)) next.delete(formId); else next.add(formId);
      return next;
    });
  };

  const recommendedIds = new Set(recommendations.map(r => r.form_id));
  const extraForms     = allAvailableForms.filter(f => !recommendedIds.has(f.form_id));
  const activeSqs      = activeFormId && generatedForms[activeFormId]?.sqs;
  const activePdfUrl    = activeFormId ? getPdfPreviewUrl(activeFormId) : null;

  return (
    <div className="modal-overlay">
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>✕</button>
        <div className="modal-inner">

          {user && user.subscription_tier === 'free' && step !== 'upload' && (
            <div className={`freemium-banner ${user.downloads_remaining === 0 ? 'freemium-depleted' : ''}`}>
              {user.downloads_remaining > 0 ? (
                <><span className="freemium-icon">🎉</span>
                  <span className="freemium-text">{user.downloads_remaining} free download{user.downloads_remaining > 1 ? 's' : ''} remaining</span></>
              ) : (
                <><span className="freemium-icon">🚀</span>
                  <span className="freemium-text">Free limit reached — upgrade to continue</span>
                  <button className="freemium-upgrade-btn" onClick={onShowUpgrade}>Upgrade Now</button></>
              )}
            </div>
          )}

          {user && user.subscription_tier !== 'free' && (() => {
            const ps = user.payment_status;
            if (ps === 'archived')   return <div className="payment-status-banner payment-status-archived">🗄️ Account archived — contact <a href="mailto:support@acordly.ai">support@acordly.ai</a> to restore.</div>;
            if (ps === 'suspended')  return <div className="payment-status-banner payment-status-suspended">🚫 Account suspended — all form actions disabled. <a href="mailto:billing@acordly.ai">Restore billing</a>.</div>;
            if (ps === 'soft_locked') return <div className="payment-status-banner payment-status-locked">🔒 Account locked — uploading &amp; generating is disabled. <a href="mailto:billing@acordly.ai">Update billing</a> to restore.</div>;
            if (ps === 'failed')     return <div className="payment-status-banner payment-status-failed">⚠️ Payment overdue — please <a href="mailto:billing@acordly.ai">update your billing</a>. Full access active for now.</div>;
            return null;
          })()}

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

          {step === 'upload' && (() => {
            const ps = user?.payment_status;
            const uploadBlocked = ps === 'soft_locked' || ps === 'suspended' || ps === 'archived';
            const blockMsg = ps === 'archived'   ? '🗄️ Account archived — contact support@acordly.ai to restore access.'
                           : ps === 'suspended'  ? '🚫 Account suspended — uploading is disabled. Restore billing at billing@acordly.ai.'
                           : ps === 'soft_locked' ? '🔒 Account locked — uploading is disabled due to overdue payment. Update billing at billing@acordly.ai.'
                           : null;
            return (
            <div className="modal-step">
              <div className="step-header">
                <h2 className="step-title">Upload Documents</h2>
                <p className="step-subtitle">Dec pages, loss runs, schedules, quotes — upload PDFs, images (JPG/PNG), or ZIP archives</p>
              </div>
              {uploadBlocked && (
                <div className="upload-blocked-msg">
                  {blockMsg} <a href="mailto:billing@acordly.ai">billing@acordly.ai</a>
                </div>
              )}
              <div ref={dropRef} className={`upload-area ${dragging ? 'dragging' : ''} ${uploadBlocked ? 'upload-area-blocked' : ''}`}>
                <div className="upload-icon">📁</div>
                <input
                  type="file" id="file-upload"
                  accept=".pdf,.zip,.jpg,.jpeg,.png,.bmp,.tiff,.webp,application/pdf,application/zip,image/*"
                  multiple
                  disabled={uploadBlocked}
                  onChange={e => setFiles(prev => [...prev, ...Array.from(e.target.files)])}
                  className="file-input"
                />
                <label htmlFor="file-upload" className="upload-label">
                  Drag &amp; drop or <span className="upload-link">browse files</span>
                </label>
                <p className="upload-hint">PDFs, Images (JPG, PNG, BMP, TIFF) and ZIP archives supported</p>
              </div>
              {files.length > 0 && (
                <div className="file-list">
                  {files.map((f, i) => (
                    <div key={i} className="file-chip">
                      <span className="file-icon">{f.name.endsWith('.zip') ? '📦' : f.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                      <span className="file-name">{f.name}</span>
                      <button className="file-remove" onClick={() => setFiles(prev => prev.filter((_,j)=>j!==i))}>✕</button>
                    </div>
                  ))}
                </div>
              )}
              <button className="btn btn-modal-primary btn-block" onClick={handleUpload} disabled={!files.length || loading || uploadBlocked}>
                <span className="btn-icon">🚀</span>
                {loading ? 'Analyzing...' : `Analyze ${files.length > 1 ? files.length + ' Files' : 'File'}`}
              </button>
            </div>
            );
          })()}

          {step === 'stopped' && (
            <div className="modal-step">
              <div className="stop-banner stop-hard">
                <div className="stop-icon">🚫</div>
                <h2 className="stop-title">Submission Blocked — Minimum Fields Missing</h2>
                <p className="stop-subtitle">ACORD 125 cannot be generated. Missing:</p>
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

          {step === 'recommendations' && (
            <div className="modal-step modal-step-wide">
              <div className="step-header">
                <h2 className="step-title">Select Forms to Generate</h2>
                <p className="step-subtitle">All recommended forms are pre-selected. Uncheck any you don't need, then generate all at once.</p>
              </div>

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
                    <span className="tier2-label">Underwriting Readiness</span>
                    <span className="tier2-score" style={{ color: barColor(tier2Score) }}>{tier2Score}%</span>
                  </div>
                  <div className="metric-bar"><div className="metric-fill" style={{ width:`${tier2Score}%`, background: barColor(tier2Score) }} /></div>
                  {tier2Missing.length > 0 && <div className="tier2-missing">Missing: {tier2Missing.join(' · ')}</div>}
                </div>
              )}

              <div className="form-selection-list">
                <div className="form-selection-header">
                  <span className="form-selection-title">Recommended Forms</span>
                  <span className="form-selection-hint">{checkedFormIds.size} selected</span>
                </div>
                {recommendations.map((rec, i) => (
                  <div key={rec.form_id} className={`form-select-row ${checkedFormIds.has(rec.form_id) ? 'form-row-checked' : ''}`}>
                    <label className="form-select-checkbox-label">
                      <input
                        type="checkbox"
                        checked={checkedFormIds.has(rec.form_id)}
                        onChange={() => toggleForm(rec.form_id)}
                        className="form-select-checkbox"
                      />
                      <div className="form-select-info">
                        <div className="form-select-name">
                          <span className="rec-rank">#{i+1}</span>
                          {rec.form_name}
                        </div>
                        <div className="form-select-meta">
                          <span className="confidence-badge">Match {((rec.confidence||0)*100).toFixed(0)}%</span>
                          <span className="form-select-reason">{rec.reason}</span>
                        </div>
                      </div>
                    </label>
                    <button className="btn-icon-only" title="Toggle" onClick={() => toggleForm(rec.form_id)}>
                      {checkedFormIds.has(rec.form_id) ? '✓' : '+'}
                    </button>
                  </div>
                ))}
              </div>

              {extraForms.length > 0 && (
                <div className="add-forms-section">
                  <button className="btn btn-modal-secondary btn-small" onClick={() => setShowAddForms(v => !v)}>
                    {showAddForms ? '▲ Hide' : '▼ Add more ACORD forms'} ({extraForms.length} available)
                  </button>
                  {showAddForms && (
                    <div className="extra-forms-list">
                      {extraForms.map(f => (
                        <div key={f.form_id} className={`form-select-row ${checkedFormIds.has(f.form_id) ? 'form-row-checked' : ''}`}>
                          <label className="form-select-checkbox-label">
                            <input
                              type="checkbox"
                              checked={checkedFormIds.has(f.form_id)}
                              onChange={() => toggleForm(f.form_id)}
                              className="form-select-checkbox"
                            />
                            <div className="form-select-info">
                              <div className="form-select-name">{f.form_name}</div>
                              {f.description && <div className="form-select-reason">{f.description}</div>}
                            </div>
                          </label>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <button
                className="btn btn-modal-primary btn-block btn-large"
                onClick={handleGenerateAll}
                disabled={loading || checkedFormIds.size === 0}
              >
                <span className="btn-icon">⚡</span>
                {loading ? processingStage || 'Generating...' : `Generate ${checkedFormIds.size} Form${checkedFormIds.size !== 1 ? 's' : ''} Now`}
              </button>
              <button className="btn btn-modal-secondary" onClick={reset}>← Start Over</button>
            </div>
          )}

          {step === 'editor' && (
            <div className="editor-layout">
              <div className="editor-sidebar">

                <div className="form-navigator">
                  <div className="form-nav-header">
                    <span className="form-nav-title">Generated Forms</span>
                    <span className="form-nav-count">{formIdList.length} form{formIdList.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className="form-nav-list">
                    {formIdList.map(fid => {
                      const fd = generatedForms[fid];
                      const sq = fd?.sqs;
                      return (
                        <div
                          key={fid}
                          className={`form-nav-item ${activeFormId === fid ? 'form-nav-active' : ''}`}
                          onClick={() => setActiveFormId(fid)}
                        >
                          <div className="form-nav-name">
                            {fd?.form_name || fid}
                            {pdfLoading[fid] && <span className="form-nav-loading"> ⏳</span>}
                            {!pdfLoading[fid] && <span className="form-nav-ready"> ✓</span>}
                          </div>
                          {sq && (
                            <div className="form-nav-meta">
                              <span className="form-nav-score" style={{ color: gradeColor(sq.grade) }}>{sq.sqs_score} {sq.grade}</span>
                              <span className={`form-nav-tier tier-${sq.tier_color}`}>{sq.tier}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="form-nav-arrows">
                    <button className="btn btn-modal-secondary btn-small" onClick={goPrev} disabled={activeIdx <= 0}>← Prev</button>
                    <span className="form-nav-pos">{activeIdx + 1} / {formIdList.length}</span>
                    <button className="btn btn-modal-secondary btn-small" onClick={goNext} disabled={activeIdx >= formIdList.length - 1}>Next →</button>
                  </div>
                </div>

                {activeSqs && (
                  <div className="sqs-display">
                    <div className="sqs-header">
                      <span className="sqs-label">SQS — {generatedForms[activeFormId]?.form_name}</span>
                      <div className="sqs-grade" style={{ background: gradeColor(activeSqs.grade) }}>{activeSqs.grade}</div>
                    </div>
                    <div className="sqs-score-row">
                      <span className="sqs-score-large" style={{ color: gradeColor(activeSqs.grade) }}>{activeSqs.sqs_score}</span>
                      <span className={`sqs-tier-badge tier-${activeSqs.tier_color}`}>{activeSqs.tier}</span>
                    </div>

                    {activeSqs.routing_decision && (
                      <div style={{
                        margin: '8px 0 12px 0',
                        padding: '8px 12px',
                        borderRadius: '6px',
                        fontSize: '12px',
                        fontWeight: '600',
                        textAlign: 'center',
                        background: {
                          auto_quote:  '#dcfce7', review: '#fef9c3',
                          full_review: '#ffedd5', hold: '#fee2e2',
                        }[activeSqs.routing_decision] || '#f1f5f9',
                        color: {
                          auto_quote:  '#166534', review: '#854d0e',
                          full_review: '#9a3412', hold: '#991b1b',
                        }[activeSqs.routing_decision] || '#374151',
                        border: `1px solid ${{
                          auto_quote:  '#86efac', review: '#fde047',
                          full_review: '#fdba74', hold: '#fca5a5',
                        }[activeSqs.routing_decision] || '#e2e8f0'}`,
                      }}>
                        {{
                          auto_quote:  '✅ Auto-Route to Quoting',
                          review:      '🔍 Low-Touch Underwriter Review',
                          full_review: '📋 Full Underwriter Review Required',
                          hold:        '🚫 Hold — Remediation Required',
                        }[activeSqs.routing_decision] || activeSqs.routing_decision}
                      </div>
                    )}

                    <div className="sqs-breakdown">
                      {Object.entries(activeSqs.breakdown || {}).map(([key, val]) => (
                        <div key={key} className="sqs-metric">
                          <div className="metric-header">
                            <span className="metric-name">{SQS_LABELS[key] || key}<span className="metric-weight"> ({SQS_WEIGHTS[key]||0}%)</span></span>
                            <span className="metric-value">{val}%</span>
                          </div>
                          <div className="metric-bar">
                            <div className="metric-fill" style={{ width:`${val}%`, background: barColor(val) }} />
                          </div>
                        </div>
                      ))}
                    </div>

                    {activeSqs.risk_drivers?.length > 0 && (
                      <div className="sqs-drivers">
                        <div className="drivers-title">⚡ Top Risk Drivers</div>
                        {activeSqs.risk_drivers.map((d,i) => (
                          <div key={i} className="driver-item">
                            <span className="driver-rank">#{i+1}</span>
                            <span className="driver-name">{d.component}</span>
                            <span className="driver-score" style={{ color: barColor(d.score) }}>{d.score}%</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {activeSqs.issues?.length > 0 && (
                      <div className="sqs-alerts">
                        <div className="alerts-title">⚠️ Issues</div>
                        <ul className="alerts-list">{activeSqs.issues.map((s,i) => <li key={i}>{s}</li>)}</ul>
                      </div>
                    )}
                    {activeSqs.recommendations?.length > 0 && (
                      <div className="sqs-tips">
                        <div className="tips-title">💡 Remediation Steps</div>
                        <ul className="tips-list">{activeSqs.recommendations.map((s,i) => <li key={i}>{s}</li>)}</ul>
                      </div>
                    )}
                  </div>
                )}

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

                <div className="download-actions">
                  {/* ── NEW: Send to Client Button ── */}
                  <button
                    onClick={loadARQQuestions}
                    disabled={!activeFormId || arqLoading}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                      width: '100%', padding: '8px 14px', borderRadius: 9, marginBottom: 6,
                      background: '#e6007a', color: 'white', border: 'none',
                      fontSize: 13, fontWeight: 600, cursor: (!activeFormId || arqLoading) ? 'wait' : 'pointer',
                      fontFamily: 'inherit', transition: 'all 0.18s',
                      opacity: (!activeFormId || arqLoading) ? 0.55 : 1,
                    }}
                  >
                    {arqLoading ? (
                      <><span style={{ width:12, height:12, border:'2px solid white', borderTopColor:'transparent', borderRadius:'50%', display:'inline-block', animation:'spin 0.7s linear infinite' }} /> Loading questions...</>
                    ) : '📧 Send to Client'}
                  </button>

         
                <button
                  onClick={refreshGeneratedForms}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    width: '100%', padding: '8px 14px', borderRadius: 9, marginBottom: 6,
                    background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0',
                    fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  🔄 Refresh Forms
                </button>

                  <button
                    onClick={() => handleSendToEpic(activeFormId)}
                    disabled={!activeFormId || epicLoading}
                    title="Export form field data as JSON to terminal. EPIC integration coming soon."
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                      width: '100%', padding: '8px 14px', borderRadius: 9, marginBottom: 6,
                      border: epicSuccess ? '1px solid #22c55e' : '1px solid #2a3047',
                      background: epicSuccess ? 'rgba(34,197,94,0.08)' : '#0f172a',
                      color: epicSuccess ? '#22c55e' : '#94a3b8',
                      fontSize: 13, fontWeight: 600, cursor: epicLoading ? 'wait' : 'pointer',
                      fontFamily: 'inherit', transition: 'all 0.18s',
                      opacity: (!activeFormId || epicLoading) ? 0.55 : 1,
                    }}
                  >
                    {epicSuccess ? '✅ Sent to EPIC' : epicLoading
                      ? <><span style={{ width:12, height:12, border:'2px solid currentColor', borderTopColor:'transparent', borderRadius:'50%', display:'inline-block', animation:'spin 0.7s linear infinite' }} /> Sending...</>
                      : '🔗 Send to EPIC'}
                  </button>
                  <button
                    className="btn btn-modal-primary btn-block"
                    onClick={() => handleDownloadOne(activeFormId)}
                    disabled={!activeFormId}
                  >
                    ⬇ Download This Form
                  </button>
                  <button
                    className="btn btn-modal-secondary btn-block"
                    onClick={handleDownloadAll}
                    disabled={!activeFormId}
                    title="Includes branded Acordly cover page with AI summary and SQS scores"
                  >
                    📄 Download with Cover Page
                  </button>
                  {formIdList.length > 1 && (
                    <button className="btn btn-modal-secondary btn-block" onClick={handleDownloadAll}>
                      📦 Download All as ZIP ({formIdList.length} forms + cover page)
                    </button>
                  )}
                  <button className="btn btn-modal-secondary btn-block" onClick={reset}>Start Over</button>
                </div>
              </div>

              <div className="editor-main">
                <PDFJsViewer
                  key={`${activeFormId}-${pdfRefreshKey}`}
                  pdfUrl={activePdfUrl}
                  formName={activeFormId ? (generatedForms[activeFormId]?.form_name || activeFormId) : ''}
                  onFormNav={{ goPrev, goNext, activeIdx, total: formIdList.length }}
                  sessionId={sessionId}
                  formId={activeFormId}
                  token={token}
                  clientFilledFields={clientFilledFields[activeFormId] || []}
                />
              </div>
            </div>
          )}

          {step === 'success' && (
            <div className="modal-step" style={{ textAlign:'center' }}>
              <div className="success-animation"><div className="success-icon">✓</div></div>
              <h2 className="success-title">Download Complete!</h2>
              <p className="success-message">Your filled ACORD forms have been downloaded.</p>
              {user && user.subscription_tier === 'free' && (
                <div className="success-remaining">
                  <p>You have <strong>{Math.max(0, user.downloads_remaining)}</strong> free download{user.downloads_remaining !== 1 ? 's' : ''} remaining</p>
                </div>
              )}
              <div className="success-actions">
                <button className="btn btn-modal-secondary" onClick={() => setStep('editor')}>
                  ← Go Back
                </button>
                <button className="btn btn-modal-primary" onClick={reset}>
                  Upload Another Document
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── ACORD License Confirmation Modal ── */}
      {showAcordModal && (
        <div className="modal-overlay">
          <div className="modal-content acord-license-modal" onClick={e => e.stopPropagation()}>
            <button className="modal-close" onClick={() => { setShowAcordModal(false); setAcordLicenseChecked(false); }}>✕</button>
            <div className="modal-inner">
              <div className="acord-license-icon">⚖️</div>
              <h2 className="acord-license-title">ACORD® License Confirmation</h2>

              <div className="acord-license-body">
                <p>
                  ACORD® Forms are copyrighted material owned by ACORD Corporation and are
                  licensed, not sold. By continuing, you confirm that you or your organization
                  maintain a valid ACORD license permitting the use of these forms.
                </p>
                <p>
                  If your organization does not currently have an ACORD license, you can obtain
                  one{' '}
                  <a
                    href="https://www.acord.org/forms-pages/forms-participation-programs/forms-end-user-licenses"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="acord-license-link"
                  >
                    HERE
                  </a>.
                </p>
              </div>

              <label className="acord-confirm-checkbox-label">
                <input
                  type="checkbox"
                  checked={acordLicenseChecked}
                  onChange={e => setAcordLicenseChecked(e.target.checked)}
                  className="acord-confirm-checkbox"
                />
                <span>My organization holds a valid ACORD license.</span>
              </label>

              <button
                className="btn btn-modal-primary btn-block"
                onClick={handleAcordConfirm}
                disabled={!acordLicenseChecked || acordModalLoading}
              >
                {acordModalLoading ? 'Confirming...' : 'Confirm and Download'}
              </button>

              <div className="acord-stub-actions">
                <span className="acord-stub-label">Coming soon:</span>
                <button className="btn-stub" disabled title="Email — coming soon">✉ Email</button>
                <button className="btn-stub" disabled title="Share — coming soon">🔗 Share</button>
                <button className="btn-stub" disabled title="Fax — coming soon">📠 Fax</button>
              </div>

              <button
                className="btn btn-modal-secondary btn-block"
                onClick={() => { setShowAcordModal(false); setAcordLicenseChecked(false); }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Overage purchase modal ── */}
      {showOverageModal && (
        <OverageModal
          token={token}
          user={user}
          sessionId={sessionId}
          onClose={() => setShowOverageModal(false)}
          onError={(msg) => { setShowOverageModal(false); setError(msg); }}
        />
      )}

      {/* ── ARQ Modal (Send to Client) ── */}
      {showARQModal && (
        <ARQModal
          sessionId={sessionId}
          token={token}
          questions={arqQuestions}
          onClose={() => setShowARQModal(false)}
          onSuccess={() => {
              setShowARQModal(false);
              // ✅ Force multiple refreshes to ensure green highlight appears
              setTimeout(() => {
                refreshGeneratedForms();
                setPdfRefreshKey(prev => prev + 1);
              }, 500);
              setTimeout(() => {
                refreshGeneratedForms();
              }, 2000);
              setError('✅ Questionnaire submitted! Forms updated with client answers.');
              setTimeout(() => setError(null), 5000);
            }}
        />
      )}
    </div>
  );
}

// ─── ARQ MODAL - Send Questionnaire to Client ─────────────────────
function ARQModal({ sessionId, token, questions, onClose, onSuccess }) {
  const [clientEmail, setClientEmail] = useState('');
  const [clientName, setClientName] = useState('');
  const [answers, setAnswers] = useState({});
  const [selectedQuestions, setSelectedQuestions] = useState({}); // NEW: track which questions are selected
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [selectAll, setSelectAll] = useState(true); // NEW: select/deselect all

  useEffect(() => {
    const initialAnswers = {};
    const initialSelected = {};
    questions.forEach(q => {
      initialAnswers[q.field_name] = q.current_value || '';
      initialSelected[q.field_name] = true; // NEW: default all selected
    });
    setAnswers(initialAnswers);
    setSelectedQuestions(initialSelected);
  }, [questions]);

  const handleAnswerChange = (fieldName, value) => {
    setAnswers(prev => ({ ...prev, [fieldName]: value }));
  };

  const handleToggleQuestion = (fieldName) => {
    setSelectedQuestions(prev => ({
      ...prev,
      [fieldName]: !prev[fieldName]
    }));
  };

  const handleSelectAll = () => {
    const newSelectAll = !selectAll;
    const updatedSelected = {};
    questions.forEach(q => {
      updatedSelected[q.field_name] = newSelectAll;
    });
    setSelectedQuestions(updatedSelected);
    setSelectAll(newSelectAll);
  };

  const handleSend = async () => {
    if (!clientEmail) {
      setError('Client email is required');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(clientEmail)) {
      setError('Please enter a valid email address');
      return;
    }

    // Get only selected questions
    const selectedQuestionsList = questions.filter(q => selectedQuestions[q.field_name]);
    
    if (selectedQuestionsList.length === 0) {
      setError('Please select at least one question to send');
      return;
    }

    const questionsWithAnswers = selectedQuestionsList.map(q => ({
      ...q,
      client_answer: answers[q.field_name] || ''
    }));

    setSending(true);
    setError('');

    try {
      const res = await fetch(`${API_BASE}/api/arq/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          session_id: sessionId,
          client_email: clientEmail,
          client_name: clientName,
          questions: questionsWithAnswers
        })
      });

      const data = await res.json();

      if (res.ok && data.success) {
        onSuccess();
      } else {
        setError(data.detail || 'Failed to send questionnaire');
      }
    } catch (err) {
      setError('Network error: ' + err.message);
    } finally {
      setSending(false);
    }
  };

  const isEmailValid = clientEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail);
  const hasSelectedQuestions = Object.values(selectedQuestions).some(v => v === true);
  const canSend = isEmailValid && hasSelectedQuestions;

  const selectedCount = Object.values(selectedQuestions).filter(v => v === true).length;
  const totalCount = questions.length;

  return (
    <div className="modal-overlay">
      <div className="modal-content arq-modal" onClick={e => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>✕</button>
        <div className="modal-inner">
          <div className="arq-icon">📧</div>
          <h2 className="step-title">Send Questionnaire to Client</h2>
          <p className="step-subtitle">
            Select which questions to ask your client. Their responses will automatically populate the forms.
          </p>

          {error && (
            <div className="alert alert-error" style={{ marginBottom: 16 }}>
              ⚠️ {error}
            </div>
          )}

          {/* Email Field - Required */}
          <div className="form-group" style={{ marginBottom: 20 }}>
            <label>Client Email <span className="field-required">*</span></label>
            <input
              type="email"
              value={clientEmail}
              onChange={e => setClientEmail(e.target.value)}
              placeholder="client@theircompany.com"
              className="form-input"
              style={{ fontSize: 14, padding: '10px 12px' }}
            />
            <small>The questionnaire link will be sent to this email</small>
          </div>

          {/* Client Name - Optional */}
          <div className="form-group" style={{ marginBottom: 20 }}>
            <label>Client Name (Optional)</label>
            <input
              type="text"
              value={clientName}
              onChange={e => setClientName(e.target.value)}
              placeholder="John Smith"
              className="form-input"
              style={{ fontSize: 14, padding: '10px 12px' }}
            />
            <small>Personalize the email invitation</small>
          </div>

          {/* Questions Section */}
          <div style={{ 
            borderTop: '1px solid #e2e8f0', 
            paddingTop: 20,
            marginTop: 10
          }}>
            <div style={{ 
              display: 'flex', 
              justifyContent: 'space-between', 
              alignItems: 'center',
              marginBottom: 16
            }}>
              <h3 style={{ fontSize: 16, fontWeight: 600, color: '#1e293b' }}>
                Questions ({selectedCount}/{totalCount} selected)
              </h3>
              <button
                onClick={handleSelectAll}
                style={{
                  background: 'none',
                  border: '1px solid #e2e8f0',
                  borderRadius: 6,
                  padding: '4px 12px',
                  fontSize: 12,
                  cursor: 'pointer',
                  color: '#4f7cff',
                  fontWeight: 500
                }}
              >
                {selectAll ? 'Deselect All' : 'Select All'}
              </button>
            </div>
            
            <div className="arq-questions-list">
              {questions.map((q, idx) => (
                <div 
                  key={idx} 
                  className={`arq-question-item ${!selectedQuestions[q.field_name] ? 'arq-question-excluded' : ''}`}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                    {/* Checkbox for selecting/unselecting this question */}
                    <input
                      type="checkbox"
                      checked={selectedQuestions[q.field_name]}
                      onChange={() => handleToggleQuestion(q.field_name)}
                      style={{
                        marginTop: 2,
                        width: 18,
                        height: 18,
                        cursor: 'pointer',
                        accentColor: '#e6007a'
                      }}
                    />
                    <div style={{ flex: 1 }}>
                      <div className="arq-question-form">{q.form_name}</div>
                      <label style={{ 
                        display: 'block', 
                        fontWeight: 600, 
                        marginBottom: 8, 
                        fontSize: 14,
                        color: selectedQuestions[q.field_name] ? '#0f172a' : '#94a3b8'
                      }}>
                        {q.question}
                      </label>
                      <textarea
                        value={answers[q.field_name] || ''}
                        onChange={e => handleAnswerChange(q.field_name, e.target.value)}
                        placeholder="Type your answer here..."
                        className="arq-question-text"
                        rows={2}
                        style={{
                          opacity: selectedQuestions[q.field_name] ? 1 : 0.6,
                          background: selectedQuestions[q.field_name] ? '#fff' : '#f8fafc'
                        }}
                        disabled={!selectedQuestions[q.field_name]}
                      />
                      {q.current_value && (
                        <div className="arq-question-hint">
                          Current value: {q.current_value}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Send Button - Disabled until email is filled AND at least one question selected */}
          <button
            className="btn btn-modal-primary btn-block"
            onClick={handleSend}
            disabled={!canSend || sending}
            style={{ 
              marginTop: 20,
              opacity: (!canSend || sending) ? 0.6 : 1,
              cursor: (!canSend || sending) ? 'not-allowed' : 'pointer'
            }}
          >
            {sending ? (
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <span style={{ width: 14, height: 14, border: '2px solid white', borderTopColor: 'transparent', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.7s linear infinite' }} />
                Sending...
              </span>
            ) : (
              `📧 Send ${selectedCount} Question${selectedCount !== 1 ? 's' : ''} to Client`
            )}
          </button>

          {!hasSelectedQuestions && clientEmail && (
            <p style={{ fontSize: 11, color: '#f59e0b', textAlign: 'center', marginTop: 12 }}>
              ⚠️ Please select at least one question to send
            </p>
          )}

          <p style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center', marginTop: 16 }}>
            The client will receive an email with a secure link to answer the selected questions.
            Their answers will automatically populate your forms when submitted.
          </p>
        </div>
      </div>
    </div>
  );
}

// ─── PDF.JS VIEWER ───────────────────────────────────────────────
const PDFJS_CDN   = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

function PDFJsViewer({ pdfUrl, formName, onFormNav, sessionId, formId, token, clientFilledFields = [] }) {
  const canvasRef       = useRef(null);
  const containerRef    = useRef(null);
  const renderTask      = useRef(null);
  const overlayRef      = useRef(null);
  const fieldValuesRef  = useRef({});

  const [pdfjsReady, setPdfjsReady] = useState(!!window.pdfjsLib);
  const [pdfDoc,     setPdfDoc]     = useState(null);
  const [pageNum,    setPageNum]    = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [rendering,  setRendering]  = useState(false);
  const [loadError,  setLoadError]  = useState(false);

  const [editMode,     setEditMode]     = useState(false);
  const [fields,       setFields]       = useState([]);
  const [pageDims,     setPageDims]     = useState([]);
  const [fieldValues,  setFieldValues]  = useState({});
  const [saveStatus,   setSaveStatus]   = useState('idle');
  const [fieldsLoaded, setFieldsLoaded] = useState(false);
  const [fieldHighlights, setFieldHighlights] = useState({});
  const [validationRules, setValidationRules] = useState({});

  useEffect(() => {
    if (window.pdfjsLib) { setPdfjsReady(true); return; }
    const s = document.createElement('script');
    s.src = PDFJS_CDN;
    s.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      setPdfjsReady(true);
    };
    s.onerror = () => setLoadError(true);
    document.head.appendChild(s);
  }, []);

  useEffect(() => {
    setPageNum(1);
    setEditMode(false);
    setFields([]);
    setFieldValues({});
    fieldValuesRef.current = {};
    setPageDims([]);
    setFieldsLoaded(false);
    setSaveStatus('idle');
    setPdfDoc(null);
    setTotalPages(0);
    setLoadError(false);
    setFieldHighlights({});
    setValidationRules({});
  }, [formId]);

  useEffect(() => {
    if (!pdfjsReady || !pdfUrl) return;
    setLoadError(false);
    const url = `${pdfUrl}${pdfUrl.includes('?') ? '&' : '?'}_r=${Date.now()}`;
    window.pdfjsLib.getDocument(url).promise
      .then(doc => {
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
      })
      .catch(() => setLoadError(true));
  }, [pdfUrl, pdfjsReady]);

  useEffect(() => {
    if (!sessionId || !formId || !token || fieldsLoaded) return;
    
    fetch(`${API_BASE}/api/fields/${sessionId}/${formId}?token=${token}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (!data?.success) return;
        const vals = {};
        (data.fields || []).forEach(f => { vals[f.name] = f.value || ''; });
        setFields(data.fields || []);
        setPageDims(data.page_dims || []);
        setFieldValues(vals);
        fieldValuesRef.current = vals;
        setFieldsLoaded(true);
      })
      .catch(err => console.error('Failed to load fields:', err));
  }, [sessionId, formId, token, fieldsLoaded]);

  useEffect(() => {
    if (!formId || !token) return;
    
    fetch(`${API_BASE}/api/validation-rules/${formId}?token=${token}`)
      .then(r => r.ok ? r.json() : null)
      .then(rules => {
        if (rules && Object.keys(rules).length > 0) {
          setValidationRules(rules);
        } else {
          setValidationRules({
            "applicant_name": { placeholder: "APPLICANT NAME" },
            "agency_name": { placeholder: "AGENCY NAME" },
            "policy_number": { pattern: "^[A-Z0-9-]+$" },
            "general_aggregate": { pattern: "^\\$?[0-9,]+$" },
            "each_occurrence": { pattern: "^\\$?[0-9,]+$" },
          });
        }
      })
      .catch(err => console.error('Failed to load validation rules:', err));
  }, [formId, token]);

  useEffect(() => {
    if (!fieldsLoaded || !fields.length) return;

    const highlights = {};
    const currentVals = fieldValuesRef.current;
    const requiredFields = ["NamedInsured_Signature_A", "NamedInsured_SignatureDate_A"];

    fields.forEach(field => {
      const fieldName = field.name;
      const fieldValue = (currentVals[fieldName] || '').toString().trim();
      const rules = validationRules[fieldName] || {};
      
      highlights[fieldName] = null;

      if (requiredFields.includes(fieldName)) {
        const isEmpty = fieldValue === '' || fieldValue === 'null' || fieldValue === 'None';
        if (isEmpty) {
          highlights[fieldName] = 'missing';
          return;
        }
      }

      if (fieldValue && fieldValue !== '') {
        const isPlaceholder = rules.placeholder && 
          (fieldValue === rules.placeholder || 
           fieldValue.toUpperCase() === rules.placeholder.toUpperCase());
        
        if (isPlaceholder) {
          highlights[fieldName] = 'questionable';
          return;
        }
        
        const hasSuspiciousPattern = (value) => {
          if (!value) return false;
          if (value === value.toUpperCase() && value.length > 5 && !value.includes(' ')) return true;
          if (/[X_#]{3,}/.test(value)) return true;
          if (/^(test|sample|demo|example|dummy|placeholder)/i.test(value)) return true;
          if (/^(\d)\1{2}-\1{2}-\1{4}$/.test(value) || /^123-45-6789$/.test(value)) return true;
          return false;
        };
        
        if (hasSuspiciousPattern(fieldValue)) {
          highlights[fieldName] = 'questionable';
          return;
        }
        
        if (rules.pattern && !new RegExp(rules.pattern).test(fieldValue)) {
          highlights[fieldName] = 'questionable';
          return;
        }
      }
    });

    setFieldHighlights(highlights);
  }, [fieldsLoaded, validationRules]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    const render = async () => {
      setRendering(true);
      if (renderTask.current) { try { renderTask.current.cancel(); } catch (_) {} }
      try {
        const page      = await pdfDoc.getPage(pageNum);
        const canvas    = canvasRef.current;
        if (!canvas) return;
        const container = containerRef.current;
        const avail     = container ? container.clientWidth - 48 : 720;
        const baseVP    = page.getViewport({ scale: 1 });
        const scale     = Math.min(2.2, Math.max(1.0, avail / baseVP.width));
        const vp        = page.getViewport({ scale });

        canvas.width  = vp.width;
        canvas.height = vp.height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const task = page.render({ canvasContext: ctx, viewport: vp });
        renderTask.current = task;
        await task.promise;

    const buildOverlay = (scale, canvasW, canvasH, liveValues, highlights) => {
      const overlay = overlayRef.current;
      if (!overlay) return;
      overlay.innerHTML = '';
      overlay.style.width = canvasW + 'px';
      overlay.style.height = canvasH + 'px';

      const pd = pageDims[pageNum - 1];
      const pageHeight = pd ? pd.height : canvasH / scale;
      const pageFields = fields.filter(f => f.page === pageNum - 1);

      pageFields.forEach(field => {
        const { x, y, width, height } = field.rect;
        const cx = x * scale;
        const cy = (pageHeight - y - height) * scale;
        const cw = Math.max(width * scale, 18);
        const ch = Math.max(height * scale, 14);
        const fs = Math.max(8, Math.min(ch * 0.58, 13));

        const wrap = document.createElement('div');
        
        const highlightType = highlights[field.name];
        
        // ✅ HIGHEST PRIORITY: Client-filled fields (Green)
        const isClientFilled = clientFilledFields.includes(field.name);
        
        let backgroundColor = 'transparent';
        let borderColor = '#ccc';
        let borderWidth = '1px';
        let borderStyle = 'solid';

        if (isClientFilled) {
          borderColor = '#10b981';   // ✅ Green
          borderWidth = '2px';
          backgroundColor = 'rgba(16, 185, 129, 0.15)';  // Light green background
        }
        else if (highlightType === 'missing') {
          borderColor = '#f59e0b';   // 🟡 Yellow (required fields)
          borderWidth = '2px';
          if (editMode) {
            backgroundColor = 'rgba(245, 158, 11, 0.25)';
          }
        }
        else if (highlightType === 'questionable') {
          borderColor = '#ec489a';   // 🩷 Pink (low confidence)
          borderWidth = '2px';
          if (editMode) {
            backgroundColor = 'rgba(236, 72, 153, 0.2)';
          }
        }

        wrap.style.cssText = `
          position:absolute; left:${cx}px; top:${cy}px;
          width:${cw}px; height:${ch}px;
          pointer-events:${editMode ? 'all' : 'none'};
          border: ${borderWidth} ${borderStyle} ${borderColor};
          border-radius: 2px;
          background-color: ${backgroundColor};
          box-sizing: border-box;
          transition: all 0.1s ease;
        `;
        
        const val = liveValues[field.name] ?? field.value ?? '';

        if (field.type === 'checkbox') {
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = val === 'Yes' || val === 'true' || val === '1' || val === 'On';
          cb.disabled = !editMode;
          cb.style.cssText = `
            position:absolute; top:50%; left:50%;
            transform:translate(-50%,-50%);
            width:${Math.min(ch*0.7,13)}px; height:${Math.min(ch*0.7,13)}px;
            margin:0; cursor:${editMode ? 'pointer' : 'default'};
            opacity:${editMode ? 1 : 0.5};
          `;
          wrap.appendChild(cb);
        } else {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.value = val;
          inp.disabled = !editMode;
          inp.style.cssText = `
            width:100%; height:100%; box-sizing:border-box;
            background: white;
            border: none;
            outline: none;
            border-radius: 2px;
            font-size:${fs}px; font-family:inherit;
            color:${editMode ? '#111' : '#333'};
            padding:2px 4px;
            cursor:${editMode ? 'text' : 'default'};
            position:relative;
            z-index:10;
          `;
          wrap.appendChild(inp);
        }
        overlay.appendChild(wrap);
      });
    };

        buildOverlay(scale, vp.width, vp.height, fieldValuesRef.current, fieldHighlights);
      } catch (e) {
        if (e?.name !== 'RenderingCancelledException') setLoadError(true);
      } finally { setRendering(false); }
    };
    render();
  }, [pdfDoc, pageNum, editMode, fields, pageDims, fieldHighlights]);

  useEffect(() => {
    if (!canvasRef.current || !overlayRef.current || !fieldsLoaded) return;
    const canvas = canvasRef.current;
    const pd     = pageDims[pageNum - 1];
    if (!pd || canvas.width === 0) return;
    const avail = containerRef.current ? containerRef.current.clientWidth - 48 : 720;
    const scale = Math.min(2.2, Math.max(1.0, avail / pd.width));
    
  const buildOverlay = (scale, canvasW, canvasH, liveValues, highlights) => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    overlay.innerHTML = '';
    overlay.style.width = canvasW + 'px';
    overlay.style.height = canvasH + 'px';

    const pd = pageDims[pageNum - 1];
    const pageHeight = pd ? pd.height : canvasH / scale;
    const pageFields = fields.filter(f => f.page === pageNum - 1);

    pageFields.forEach(field => {
      const { x, y, width, height } = field.rect;
      const cx = x * scale;
      const cy = (pageHeight - y - height) * scale;
      const cw = Math.max(width * scale, 18);
      const ch = Math.max(height * scale, 14);
      const fs = Math.max(8, Math.min(ch * 0.58, 13));

      const wrap = document.createElement('div');
      
      const highlightType = highlights[field.name];
      
      // ✅ HIGHEST PRIORITY: Client-filled fields (Green)
      const isClientFilled = clientFilledFields.includes(field.name);
      
      let backgroundColor = 'transparent';
      let borderColor = '#ccc';
      let borderWidth = '1px';
      let borderStyle = 'solid';

      if (isClientFilled) {
        borderColor = '#10b981';   // ✅ Green
        borderWidth = '2px';
        backgroundColor = 'rgba(16, 185, 129, 0.15)';  // Light green background
      }
      else if (highlightType === 'missing') {
        borderColor = '#f59e0b';   // 🟡 Yellow (required fields)
        borderWidth = '2px';
        if (editMode) {
          backgroundColor = 'rgba(245, 158, 11, 0.25)';
        }
      }
      else if (highlightType === 'questionable') {
        borderColor = '#ec489a';   // 🩷 Pink (low confidence)
        borderWidth = '2px';
        if (editMode) {
          backgroundColor = 'rgba(236, 72, 153, 0.2)';
        }
      }

      wrap.style.cssText = `
        position:absolute; left:${cx}px; top:${cy}px;
        width:${cw}px; height:${ch}px;
        pointer-events:${editMode ? 'all' : 'none'};
        border: ${borderWidth} ${borderStyle} ${borderColor};
        border-radius: 2px;
        background-color: ${backgroundColor};
        box-sizing: border-box;
        transition: all 0.1s ease;
      `;
      
      const val = liveValues[field.name] ?? field.value ?? '';

      if (field.type === 'checkbox') {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = val === 'Yes' || val === 'true' || val === '1' || val === 'On';
        cb.disabled = !editMode;
        cb.style.cssText = `
          position:absolute; top:50%; left:50%;
          transform:translate(-50%,-50%);
          width:${Math.min(ch*0.7,13)}px; height:${Math.min(ch*0.7,13)}px;
          margin:0; cursor:${editMode ? 'pointer' : 'default'};
          opacity:${editMode ? 1 : 0.5};
        `;
        wrap.appendChild(cb);
      } else {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = val;
        inp.disabled = !editMode;
        inp.style.cssText = `
          width:100%; height:100%; box-sizing:border-box;
          background: white;
          border: none;
          outline: none;
          border-radius: 2px;
          font-size:${fs}px; font-family:inherit;
          color:${editMode ? '#111' : '#333'};
          padding:2px 4px;
          cursor:${editMode ? 'text' : 'default'};
          position:relative;
          z-index:10;
        `;
        wrap.appendChild(inp);
      }
      overlay.appendChild(wrap);
    });
  };
    
    buildOverlay(scale, canvas.width, canvas.height, fieldValuesRef.current, fieldHighlights);
  }, [pageNum, editMode, fields, fieldsLoaded, pageDims, fieldHighlights, clientFilledFields]);

  const handleToggleEditMode = async () => {
    if (editMode) {
      const allValues = fieldValuesRef.current;
      const dirty = Object.entries(allValues).filter(([, v]) => v !== undefined);

      if (dirty.length > 0) {
        setSaveStatus('saving');
        try {
          const updates = { ...Object.fromEntries(dirty), __form_id__: formId };
          const res = await fetch(`${API_BASE}/api/update-pdf`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ session_id: sessionId, field_updates: updates }),
          });

          if (res.ok) {
            setFieldValues({ ...allValues });
            setSaveStatus('saved');
            setTimeout(() => setSaveStatus('idle'), 2000);
          } else {
            setSaveStatus('error');
            setTimeout(() => setSaveStatus('idle'), 3000);
          }
        } catch {
          setSaveStatus('error');
          setTimeout(() => setSaveStatus('idle'), 3000);
        }
      }
    }
    setEditMode(m => !m);
  };

  const goPage = n => { if (n >= 1 && n <= totalPages) setPageNum(n); };

  const missingCount = Object.values(fieldHighlights).filter(h => h === 'missing').length;
  const questionableCount = Object.values(fieldHighlights).filter(h => h === 'questionable').length;

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', background:'#181c27', borderRadius:8, overflow:'hidden' }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 14px', background:'#1e2436', borderBottom:'1px solid #2a3047', flexShrink:0, gap:8, flexWrap:'wrap' }}>
        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
          <span style={{ color:'#e8eaf2', fontSize:13, fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', maxWidth:'200px' }}>
            📄 {formName}
          </span>
          
          {!editMode && fieldsLoaded && (missingCount > 0 || questionableCount > 0) && (
            <div style={{ display:'flex', gap:6 }}>
              {missingCount > 0 && (
                <span style={{ background:'rgba(245, 158, 11, 0.15)', color:'#f59e0b', fontSize:11, padding:'2px 8px', borderRadius:12, border:'1px solid #f59e0b', fontWeight:500 }}>
                  ⚠️ {missingCount} required field{missingCount !== 1 ? 's' : ''} missing
                </span>
              )}
              {questionableCount > 0 && (
                <span style={{ background:'rgba(236, 72, 153, 0.15)', color:'#ec489a', fontSize:11, padding:'2px 8px', borderRadius:12, border:'1px solid #ec489a', fontWeight:500 }}>
                  ❓ {questionableCount} field{questionableCount !== 1 ? 's' : ''} to review
                </span>
              )}
              {clientFilledFields.length > 0 && (
                <span style={{ 
                  background: 'rgba(16, 185, 129, 0.15)', 
                  color: '#10b981', fontSize: 11, 
                  padding: '2px 8px', borderRadius: 12, 
                  border: '1px solid #10b981', fontWeight: 500 
                }}>
                  ✅ {clientFilledFields.length} field{clientFilledFields.length !== 1 ? 's' : ''} filled by client
                </span>
              )}
            </div>
          )}
        </div>

        <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
          {saveStatus === 'saving' && (
            <span style={{ display:'flex', alignItems:'center', gap:4, color:'#f59e0b', fontSize:11, fontWeight:600 }}>
              <span style={{ width:10, height:10, border:'2px solid #f59e0b', borderTopColor:'transparent', borderRadius:'50%', display:'inline-block', animation:'spin 0.7s linear infinite' }} />
              Saving…
            </span>
          )}
          {saveStatus === 'saved' && <span style={{ color:'#22c55e', fontSize:11, fontWeight:600 }}>✓ Saved</span>}
          {saveStatus === 'error' && <span style={{ color:'#ef4444', fontSize:11, fontWeight:600 }}>⚠ Save failed</span>}

          <button
            onClick={handleToggleEditMode}
            disabled={saveStatus === 'saving'}
            style={{
              display:'flex', alignItems:'center', gap:4,
              padding:'4px 10px', borderRadius:6,
              border:`1px solid ${editMode ? '#f59e0b' : '#2a3047'}`,
              background: editMode ? 'rgba(245, 158, 11, 0.15)' : '#252a3d',
              color: editMode ? '#f59e0b' : '#8b93b0',
              fontSize:12, fontWeight:600, cursor: saveStatus === 'saving' ? 'wait' : 'pointer',
              fontFamily:'inherit', opacity: saveStatus === 'saving' ? 0.7 : 1,
            }}
          >
            ✏️ {editMode ? 'Done Editing' : 'Edit Fields'}
          </button>

          {rendering && <span style={{ color:'#4f7cff', fontSize:11 }}>Rendering…</span>}

          <button onClick={() => goPage(pageNum - 1)} disabled={pageNum <= 1 || rendering}
            style={{ width:28, height:28, borderRadius:6, border:'1px solid #2a3047', background:'#252a3d', color:'#e8eaf2', cursor:'pointer', fontSize:16, display:'flex', alignItems:'center', justifyContent:'center' }}>‹</button>
          <span style={{ color:'#6b7899', fontSize:12, minWidth:48, textAlign:'center' }}>
            {totalPages ? `${pageNum}/${totalPages}` : '—'}
          </span>
          <button onClick={() => goPage(pageNum + 1)} disabled={pageNum >= totalPages || rendering}
            style={{ width:28, height:28, borderRadius:6, border:'1px solid #2a3047', background:'#252a3d', color:'#e8eaf2', cursor:'pointer', fontSize:16, display:'flex', alignItems:'center', justifyContent:'center' }}>›</button>

          {onFormNav?.total > 1 && (<>
            <div style={{ width:1, height:18, background:'#2a3047', margin:'0 2px' }} />
            <button onClick={onFormNav.goPrev} disabled={onFormNav.activeIdx <= 0}
              style={{ width:28, height:28, borderRadius:6, border:'1px solid #2a3047', background:'#252a3d', color:'#e8eaf2', cursor:'pointer', fontSize:13, display:'flex', alignItems:'center', justifyContent:'center' }}>«</button>
            <span style={{ color:'#4f7cff', fontSize:11, fontWeight:600 }}>
              Form {onFormNav.activeIdx + 1}/{onFormNav.total}
            </span>
            <button onClick={onFormNav.goNext} disabled={onFormNav.activeIdx >= onFormNav.total - 1}
              style={{ width:28, height:28, borderRadius:6, border:'1px solid #2a3047', background:'#252a3d', color:'#e8eaf2', cursor:'pointer', fontSize:13, display:'flex', alignItems:'center', justifyContent:'center' }}>»</button>
          </>)}
        </div>
      </div>

      {editMode && (
        <div style={{ padding:'6px 14px', background:'rgba(245, 158, 11, 0.08)', borderBottom:'1px solid rgba(245, 158, 11, 0.2)', display:'flex', gap:20, flexWrap:'wrap', alignItems:'center' }}>
          <span style={{ color:'#f59e0b', fontSize:11, display:'flex', alignItems:'center', gap:4 }}>
            ✏️ Click any field to edit — click "Done Editing" to save all changes
          </span>
          <div style={{ display:'flex', gap:16 }}>
            <span style={{ fontSize:11, display:'flex', alignItems:'center', gap:4 }}>
              <span style={{ width:14, height:14, background:'rgba(245, 158, 11, 0.3)', border:'2px solid #f59e0b', borderRadius:2 }}></span>
              <span style={{ color:'#9aa4bf' }}>🟡 Required (Signature & Date) - must fill</span>
            </span>
            <span style={{ fontSize:11, display:'flex', alignItems:'center', gap:4 }}>
              <span style={{ width:14, height:14, background:'rgba(236, 72, 153, 0.25)', border:'2px solid #ec489a', borderRadius:2 }}></span>
              <span style={{ color:'#9aa4bf' }}>🩷 Questionable - please review</span>
            </span>
          </div>
        </div>
      )}

      <div ref={containerRef} style={{ flex:1, overflow:'auto', display:'flex', justifyContent:'center', alignItems:'flex-start', padding:24, background:'#252a3d', minHeight:0 }}>
        {loadError ? (
          <div style={{ color:'#6b7899', textAlign:'center', marginTop:60 }}>⚠️ Could not load PDF preview.</div>
        ) : !pdfDoc ? (
          <div style={{ color:'#6b7899', textAlign:'center', marginTop:60 }}>
            <div className="loading-spinner" style={{ margin:'0 auto 12px' }} />Loading PDF…
          </div>
        ) : (
          <div style={{ position:'relative', display:'inline-block', lineHeight:0, boxShadow:'0 8px 40px rgba(0,0,0,0.6)', borderRadius:2 }}>
            <canvas ref={canvasRef} style={{ display:'block', maxWidth:'100%' }} />
            <div ref={overlayRef} style={{ position:'absolute', top:0, left:0, pointerEvents: editMode ? 'all' : 'none' }} />

            {saveStatus === 'saving' && (
              <div style={{
                position:'absolute', inset:0,
                background:'rgba(15,23,42,0.65)',
                display:'flex', flexDirection:'column',
                alignItems:'center', justifyContent:'center',
                gap:10, borderRadius:2,
                backdropFilter:'blur(2px)',
                zIndex:100,
              }}>
                <div style={{ width:32, height:32, border:'3px solid rgba(255,255,255,0.2)', borderTopColor:'#f59e0b', borderRadius:'50%', animation:'spin 0.8s linear infinite' }} />
                <span style={{ color:'#fff', fontSize:13, fontWeight:600 }}>Applying edits…</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function UpgradeModal({ token, user, onClose, onError }) {
  const [billing, setBilling]       = useState('annual');
  const [loadingPlan, setLoadingPlan] = useState(null);

  const plans = [
    {
      id: 'essentials',
      name: 'Essentials',
      monthly: 129, annual: 99,
      packages: 100,
      overage: '$1.50/package',
      features: [
        '100 ACORD packages/month',
        'All core ACORD forms',
        'SQS scoring & routing',
        'Cross-form validation',
        'Email support',
      ],
      cta: 'Get Essentials',
      highlight: false,
    },
    {
      id: 'professional',
      name: 'Professional',
      monthly: 449, annual: 399,
      packages: 400,
      overage: '$1.25/package',
      features: [
        '400 ACORD packages/month',
        'All Essentials features',
        'Priority support',
        'API access',
        'Advanced analytics',
        'Custom integrations',
      ],
      cta: 'Get Professional',
      highlight: true,
    },
    {
      id: 'enterprise',
      name: 'Enterprise',
      monthly: null, annual: null,
      packages: 'Unlimited',
      overage: 'Custom',
      features: [
        'Unlimited packages',
        'All Professional features',
        'Dedicated account manager',
        'SLA guarantees',
        'On-premise deployment',
        'Custom contracts',
      ],
      cta: 'Contact Sales',
      highlight: false,
    },
  ];

  const handleSelect = async (planId) => {
    if (planId === 'enterprise') {
      window.location.href = 'mailto:sales@acordly.ai?subject=Enterprise Plan Inquiry';
      return;
    }
    setLoadingPlan(planId);
    try {
      const res  = await fetch(`${API_BASE}/api/stripe/create-checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ plan: planId, billing_cycle: billing }),
      });
      const data = await res.json();
      if (data.checkout_url) {
        window.location.href = data.checkout_url;
      } else {
        setLoadingPlan(null);
        onError(data.detail || 'Failed to start checkout. Please try again.');
      }
    } catch {
      setLoadingPlan(null);
      onError('Network error. Please try again.');
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content upgrade-modal upgrade-modal-wide" onClick={e => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} disabled={!!loadingPlan}>✕</button>
        <div className="modal-inner">
          <div className="upgrade-icon">🚀</div>
          <h2 className="upgrade-title">Choose Your Plan</h2>
          {user?.downloads_remaining <= 0 && (
            <p className="upgrade-message">You've used all 3 free downloads. Upgrade to continue.</p>
          )}

          <div className="billing-toggle">
            <button
              className={`billing-option ${billing === 'monthly' ? 'billing-active' : ''}`}
              onClick={() => setBilling('monthly')}
              disabled={!!loadingPlan}
            >Monthly</button>
            <button
              className={`billing-option ${billing === 'annual' ? 'billing-active' : ''}`}
              onClick={() => setBilling('annual')}
              disabled={!!loadingPlan}
            >Annual <span className="billing-save">Save ~23%</span></button>
          </div>

          <div className="plan-cards">
            {plans.map(plan => {
              const isThisLoading = loadingPlan === plan.id;
              const anyLoading    = !!loadingPlan;
              return (
                <div key={plan.id} className={`plan-card ${plan.highlight ? 'plan-card-highlight' : ''}`}>
                  {plan.highlight && <div className="plan-popular">Most Popular</div>}
                  <div className="plan-name">{plan.name}</div>
                  <div className="plan-price">
                    {plan.monthly === null ? (
                      <span className="plan-price-custom">Custom</span>
                    ) : (
                      <>
                        <span className="plan-price-amount">
                          ${billing === 'annual' ? plan.annual : plan.monthly}
                        </span>
                        <span className="plan-price-period">/mo</span>
                      </>
                    )}
                  </div>
                  {plan.monthly !== null && billing === 'annual' && (
                    <div className="plan-billed-note">billed annually (${(plan.annual * 12).toLocaleString()}/yr)</div>
                  )}
                  <div className="plan-packages">{plan.packages} packages/mo</div>
                  <div className="plan-overage">Overage: {plan.overage}</div>
                  <ul className="plan-features">
                    {plan.features.map((f, i) => <li key={i}>✓ {f}</li>)}
                  </ul>
                  <button
                    className={`btn btn-block ${plan.highlight ? 'btn-modal-primary' : 'btn-modal-secondary'}`}
                    onClick={() => handleSelect(plan.id)}
                    disabled={anyLoading}
                    style={{ opacity: anyLoading && !isThisLoading ? 0.5 : 1 }}
                  >
                    {isThisLoading ? (
                      <span style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
                        <span style={{
                          width: 14, height: 14, border: '2px solid currentColor',
                          borderTopColor: 'transparent', borderRadius: '50%',
                          display: 'inline-block', animation: 'spin 0.7s linear infinite',
                        }} />
                        Redirecting to Stripe...
                      </span>
                    ) : plan.cta}
                  </button>
                </div>
              );
            })}
          </div>

          <p className="upgrade-footer-note">
            All plans include a 5-package grace buffer before overage billing begins. Cancel anytime.
          </p>
        </div>
      </div>
    </div>
  );
}

function OverageModal({ token, user, sessionId, onClose, onError }) {
  const tier          = user?.subscription_tier || 'essentials';
  const rateCents     = user?.overage_rate || (tier === 'essentials' ? 150 : 125);
  const rateNum       = rateCents / 100;
  const rateLabel     = `$${rateNum.toFixed(2)}`;
  const [qty, setQty]           = useState(10);
  const [loadingBuy, setLoadingBuy] = useState(false);

  const total = (qty * rateNum).toFixed(2);

  const handleBuy = async () => {
    setLoadingBuy(true);
    try {
      const res  = await fetch(`${API_BASE}/api/stripe/create-overage-checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ quantity: qty }),
      });
      const data = await res.json();
      if (data.checkout_url) {
        if (sessionId) localStorage.setItem('acordly_overage_session', sessionId);
        localStorage.setItem('acordly_prev_limit', String(user?.packages_limit || 0));
        window.location.href = data.checkout_url;
      } else {
        onError(data.detail || 'Could not start checkout. Please try again.');
        setLoadingBuy(false);
      }
    } catch {
      onError('Network error. Please try again.');
      setLoadingBuy(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} disabled={loadingBuy}>✕</button>
        <div className="modal-inner" style={{ textAlign: 'center', padding: '24px 28px' }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>📦</div>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>Buy Extra Packages</h2>
          <p style={{ color: '#64748b', fontSize: 13, marginBottom: 20 }}>
            Your monthly limit is reached. Purchase additional packages at {rateLabel}/package — credited to your account instantly after payment.
          </p>

          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '16px 20px', marginBottom: 20 }}>
            <label style={{ display: 'block', fontWeight: 600, fontSize: 13, color: '#374151', marginBottom: 8 }}>
              Number of packages
            </label>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
              <button
                onClick={() => setQty(q => Math.max(1, q - 5))}
                disabled={loadingBuy}
                style={{ width: 32, height: 32, borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', fontSize: 18, cursor: 'pointer', fontWeight: 700 }}
              >−</button>
              <input
                type="number" min="1" max="10000" value={qty}
                onChange={e => setQty(Math.max(1, parseInt(e.target.value) || 1))}
                disabled={loadingBuy}
                style={{ width: 72, textAlign: 'center', fontSize: 18, fontWeight: 700, padding: '6px 0', border: '1px solid #d1d5db', borderRadius: 6 }}
              />
              <button
                onClick={() => setQty(q => q + 5)}
                disabled={loadingBuy}
                style={{ width: 32, height: 32, borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', fontSize: 18, cursor: 'pointer', fontWeight: 700 }}
              >+</button>
            </div>
            <div style={{ marginTop: 12, fontSize: 22, fontWeight: 700, color: '#0f172a' }}>
              ${total} <span style={{ fontSize: 13, color: '#64748b', fontWeight: 400 }}>one-time</span>
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>{qty} packages × {rateLabel}</div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexDirection: 'column' }}>
            <button
              className="btn btn-modal-primary btn-block"
              onClick={handleBuy}
              disabled={loadingBuy}
            >
              {loadingBuy ? (
                <span style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
                  <span style={{ width:14, height:14, border:'2px solid currentColor', borderTopColor:'transparent', borderRadius:'50%', display:'inline-block', animation:'spin 0.7s linear infinite' }} />
                  Redirecting to Stripe...
                </span>
              ) : `Pay $${total} — Buy ${qty} Packages`}
            </button>
            <button className="btn btn-modal-secondary btn-block" onClick={onClose} disabled={loadingBuy}>
              Cancel
            </button>
          </div>

          <p style={{ fontSize: 11, color: '#94a3b8', marginTop: 14 }}>
            Packages are credited immediately after payment and expire at your next billing renewal.
            To avoid overages, consider upgrading your plan.
          </p>
        </div>
      </div>
    </div>
  );
}

function CompleteProfileModal({ token, user, onComplete }) {
  const [orgName, setOrgName]                 = useState('');
  const [disclaimerChecked, setDisclaimerChecked] = useState(false);
  const [error, setError]                     = useState('');
  const [loading, setLoading]                 = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault(); setError(''); setLoading(true);
    if (!orgName.trim()) {
      setError('Organization or agency name is required.');
      setLoading(false); return;
    }
    if (!disclaimerChecked) {
      setError('You must accept the ACORD disclaimer to continue.');
      setLoading(false); return;
    }
    try {
      const res  = await fetch(`${API_BASE}/api/auth/complete-profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          organization_name: orgName.trim(),
          acord_disclaimer_accepted: true,
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onComplete({ ...user, organization_name: orgName.trim(), acord_disclaimer_accepted: true });
      } else {
        setError(data.detail || data.message || 'Failed to save profile. Please try again.');
      }
    } catch { setError('Network error. Please try again.'); }
    finally { setLoading(false); }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content auth-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-inner">
          <div className="auth-header">
            <h2 className="step-title">Complete Your Profile</h2>
            <p className="step-subtitle">
              One more step before you get started. We need a couple of details
              to keep your account ACORD-compliant.
            </p>
          </div>

          {error && (
            <div className="alert alert-error">
              <span>⚠️ {error}</span>
              <button className="alert-close" onClick={() => setError('')}>✕</button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="auth-form">
            <div className="form-group">
              <label>Organization / Agency Name <span className="field-required">*</span></label>
              <input
                type="text"
                value={orgName}
                onChange={e => setOrgName(e.target.value)}
                placeholder="Smith Insurance Agency LLC"
                required
                className="form-input"
                autoFocus
              />
              <span style={{fontSize:'12px',color:'#64748b',marginTop:'4px',display:'block'}}>
                The legal name of the agency or organization that holds your ACORD license.
              </span>
            </div>

            <div className="acord-disclaimer-box">
              <label className="acord-disclaimer-label">
                <input
                  type="checkbox"
                  checked={disclaimerChecked}
                  onChange={e => setDisclaimerChecked(e.target.checked)}
                  className="acord-disclaimer-checkbox"
                />
                <span>
                  By continuing, you acknowledge that <strong>ACORD® Forms require a
                  separate license from ACORD Corporation</strong> and agree to obtain
                  any required license before exporting or distributing those forms.
                </span>
              </label>
            </div>

            <button
              type="submit"
              className="btn btn-modal-primary btn-block"
              disabled={loading || !disclaimerChecked || !orgName.trim()}
            >
              {loading ? 'Saving...' : 'Save and Continue →'}
            </button>
          </form>

          <p style={{fontSize:'11px',color:'#94a3b8',textAlign:'center',marginTop:'12px'}}>
            Signed in as {user?.email}
          </p>
        </div>
      </div>
    </div>
  );
}

export default App;