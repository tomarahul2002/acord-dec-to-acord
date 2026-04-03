// ClientQuestionnaire.jsx
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';

const API_BASE = 'http://localhost:8000';

function ClientQuestionnaire() {
  const { token } = useParams();
  const navigate = useNavigate();
  
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [expiresAt, setExpiresAt] = useState(null);
  const [clientName, setClientName] = useState('');

  useEffect(() => {
    fetch(`${API_BASE}/api/arq/client-view/${token}`)
      .then(res => res.json())
      .then(data => {
        if (data.success) {
          setQuestions(data.questions);
          setExpiresAt(data.expires_at);
          setClientName(data.client_name || '');
          
          const initialAnswers = {};
          data.questions.forEach(q => {
            initialAnswers[q.field_name] = q.current_value || '';
          });
          setAnswers(initialAnswers);
          setLoading(false);
        } else if (data.error === 'expired') {
          setError('This questionnaire link has expired. Please contact your insurance agent for a new link.');
          setLoading(false);
        } else if (data.error === 'already_submitted') {
          setError('You have already submitted answers for this questionnaire.');
          setLoading(false);
        } else {
          setError(data.message || 'Failed to load questionnaire');
          setLoading(false);
        }
      })
      .catch(err => {
        setError('Network error. Please try again.');
        setLoading(false);
      });
  }, [token]);

  const handleAnswerChange = (fieldName, value) => {
    setAnswers(prev => ({ ...prev, [fieldName]: value }));
  };

  const handleSubmit = async () => {
    const unanswered = questions.filter(q => {
      const answer = answers[q.field_name];
      return !answer || answer.trim() === '';
    });
    
    if (unanswered.length > 0) {
      setError(`Please answer all ${unanswered.length} question(s) before submitting.`);
      return;
    }
    
    setSubmitting(true);
    setError(null);
    
    try {
      const res = await fetch(`${API_BASE}/api/arq/submit/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers })
      });
      
      const data = await res.json();
      
      if (res.ok && data.success) {
        setSubmitted(true);
      } else {
        setError(data.message || 'Failed to submit answers. Please try again.');
      }
    } catch (err) {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  if (loading) {
    return (
      <div style={{ 
        display: 'flex', 
        justifyContent: 'center', 
        alignItems: 'center', 
        height: '100vh',
        flexDirection: 'column',
        gap: 16
      }}>
        <div style={{ 
          width: 40, 
          height: 40, 
          border: '3px solid #e2e8f0', 
          borderTopColor: '#e6007a', 
          borderRadius: '50%', 
          animation: 'spin 0.7s linear infinite' 
        }} />
        <p style={{ color: '#64748b' }}>Loading your questionnaire...</p>
        <style>{`
          @keyframes spin {
            to { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  if (submitted) {
    return (
      <div style={{
        maxWidth: 600,
        margin: '60px auto',
        padding: '40px 32px',
        textAlign: 'center',
        background: '#fff',
        borderRadius: 16,
        boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
        border: '1px solid #e2e8f0'
      }}>
        <div style={{ fontSize: 64, marginBottom: 16 }}>✅</div>
        <h2 style={{ fontSize: 24, fontWeight: 700, marginBottom: 12, color: '#1e293b' }}>
          Thank You!
        </h2>
        <p style={{ fontSize: 16, color: '#475569', marginBottom: 24 }}>
          Your answers have been submitted successfully. Your insurance agent has been notified and the forms will be updated automatically.
        </p>
        <button
          onClick={() => window.close()}
          style={{
            padding: '10px 24px',
            background: '#e6007a',
            color: '#fff',
            border: 'none',
            borderRadius: 8,
            fontSize: 14,
            fontWeight: 600,
            cursor: 'pointer'
          }}
        >
          Close Window
        </button>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{
        maxWidth: 500,
        margin: '60px auto',
        padding: '40px 32px',
        textAlign: 'center',
        background: '#fff',
        borderRadius: 16,
        boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
        border: '1px solid #fee2e2'
      }}>
        <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
        <h2 style={{ fontSize: 20, fontWeight: 600, marginBottom: 12, color: '#dc2626' }}>
          Questionnaire Unavailable
        </h2>
        <p style={{ fontSize: 14, color: '#475569', marginBottom: 24 }}>
          {error}
        </p>
        <button
          onClick={() => window.close()}
          style={{
            padding: '8px 20px',
            background: '#64748b',
            color: '#fff',
            border: 'none',
            borderRadius: 6,
            fontSize: 13,
            cursor: 'pointer'
          }}
        >
          Close
        </button>
      </div>
    );
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: '#f8fafc',
      padding: '40px 20px'
    }}>
      <div style={{
        maxWidth: 700,
        margin: '0 auto',
        background: '#fff',
        borderRadius: 20,
        boxShadow: '0 8px 30px rgba(0,0,0,0.08)',
        overflow: 'hidden'
      }}>
        {/* Header */}
        <div style={{
          padding: '32px 32px 24px',
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          color: '#fff'
        }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📋</div>
          <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 8 }}>
            Insurance Information Needed
          </h1>
          <p style={{ fontSize: 14, opacity: 0.9 }}>
            {clientName ? `Hi ${clientName},` : 'Hello,'} your insurance agent needs a few details to complete your application.
          </p>
          {expiresAt && (
            <p style={{ fontSize: 12, opacity: 0.7, marginTop: 12 }}>
              This link expires on {formatDate(expiresAt)}
            </p>
          )}
        </div>

        {/* Questions */}
        <div style={{ padding: '32px' }}>
          <div style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, fontWeight: 600, color: '#1e293b', marginBottom: 4 }}>
              Questions ({questions.length})
            </h2>
            <p style={{ fontSize: 13, color: '#64748b' }}>
              Please provide accurate information. All fields are required.
            </p>
          </div>

          {error && !error.includes('answer') && (
            <div style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: 8,
              padding: '12px 16px',
              marginBottom: 20,
              color: '#dc2626',
              fontSize: 13
            }}>
              ⚠️ {error}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {questions.map((q, idx) => {
              const fieldType = q.field_type || 'text';
              
              return (
                <div key={idx} style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: '20px',
                  background: '#fff'
                }}>
                  <div style={{ marginBottom: 8 }}>
                    <span style={{
                      fontSize: 11,
                      fontWeight: 600,
                      color: '#e6007a',
                      background: '#fdf2f8',
                      padding: '2px 10px',
                      borderRadius: 20,
                      display: 'inline-block'
                    }}>
                      {q.form_name}
                    </span>
                  </div>
                  
                  <label style={{
                    display: 'block',
                    fontWeight: 600,
                    fontSize: 15,
                    color: '#0f172a',
                    marginBottom: 12
                  }}>
                    {q.question}
                  </label>
                  
                  {fieldType === 'checkbox' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <input
                        type="checkbox"
                        checked={answers[q.field_name] === 'Yes' || answers[q.field_name] === 'true'}
                        onChange={e => handleAnswerChange(q.field_name, e.target.checked ? 'Yes' : 'No')}
                        style={{ width: 18, height: 18, cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: 14, color: '#475569' }}>
                        {answers[q.field_name] === 'Yes' ? 'Yes' : 'No'}
                      </span>
                    </div>
                  ) : (
                    <textarea
                      value={answers[q.field_name] || ''}
                      onChange={e => handleAnswerChange(q.field_name, e.target.value)}
                      placeholder="Type your answer here..."
                      rows={3}
                      style={{
                        width: '100%',
                        padding: '12px',
                        fontSize: 14,
                        border: '1px solid #e2e8f0',
                        borderRadius: 8,
                        fontFamily: 'inherit',
                        resize: 'vertical',
                        transition: 'all 0.2s'
                      }}
                      onFocus={e => e.target.style.borderColor = '#e6007a'}
                      onBlur={e => e.target.style.borderColor = '#e2e8f0'}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* Submit Button */}
          <button
            onClick={handleSubmit}
            disabled={submitting}
            style={{
              width: '100%',
              marginTop: 32,
              padding: '14px',
              background: '#e6007a',
              color: '#fff',
              border: 'none',
              borderRadius: 12,
              fontSize: 16,
              fontWeight: 600,
              cursor: submitting ? 'not-allowed' : 'pointer',
              opacity: submitting ? 0.6 : 1,
              transition: 'all 0.2s'
            }}
          >
            {submitting ? (
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <span style={{
                  width: 16,
                  height: 16,
                  border: '2px solid white',
                  borderTopColor: 'transparent',
                  borderRadius: '50%',
                  display: 'inline-block',
                  animation: 'spin 0.7s linear infinite'
                }} />
                Submitting...
              </span>
            ) : (
              '✓ Submit Answers'
            )}
          </button>

          <p style={{
            fontSize: 11,
            color: '#94a3b8',
            textAlign: 'center',
            marginTop: 20,
            paddingTop: 20,
            borderTop: '1px solid #e2e8f0'
          }}>
            Your answers will be sent directly to your insurance agent. The information will be used to complete your insurance forms.
          </p>
          
          {/* Footer - Powered by Acordly */}
          <footer style={{
            marginTop: '24px',
            paddingTop: '16px',
            textAlign: 'center',
            borderTop: '1px solid #e2e8f0'
          }}>
            <p style={{
              fontSize: '11px',
              color: '#94a3b8',
              margin: 0,
              padding: '8px 0 4px 0'
            }}>
              Powered by{' '}
              <a 
                href="https://acordly.ai" 
                target="_blank" 
                rel="noopener noreferrer"
                style={{
                  color: '#e6007a',
                  textDecoration: 'none',
                  fontWeight: '600'
                }}
                onMouseEnter={(e) => e.target.style.textDecoration = 'underline'}
                onMouseLeave={(e) => e.target.style.textDecoration = 'none'}
              >
                acordly.ai
              </a>
            </p>
          </footer>

        </div>
      </div>
      
      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

export default ClientQuestionnaire;