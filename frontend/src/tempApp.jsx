import React, { useState, useEffect, useRef } from 'react';
import './App.css';
import { PDFDocument } from 'pdf-lib';

const App = () => {
  const [file, setFile] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('Analyzing structure...');
  const [logs, setLogs] = useState(['> System Ready', '> GPU: Online', '> Waiting...']);
  const [error, setError] = useState('');
  const [recentUploads, setRecentUploads] = useState([]);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [showPdfViewer, setShowPdfViewer] = useState(false);
  const [pdfBlob, setPdfBlob] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const iframeRef = useRef(null);
  const fileInputRef = useRef(null);
  const progressIntervalRef = useRef(null);
  const [formData, setFormData] = useState({});
  const [isTrackingChanges, setIsTrackingChanges] = useState(false);
  const [changeCount, setChangeCount] = useState(0);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [editablePdfBytes, setEditablePdfBytes] = useState(null);

  const idleLogs = [
    "> Monitoring...",
    "> Optimizing GPU...",
    "> API Gateway OK...",
    "> Waiting..."
  ];

  // Clean up interval and URLs on unmount
  useEffect(() => {
    return () => {
      if (progressIntervalRef.current) {
        clearInterval(progressIntervalRef.current);
      }
      if (pdfUrl) {
        URL.revokeObjectURL(pdfUrl);
      }
    };
  }, [pdfUrl]);

  // Simulate idle logs
  useEffect(() => {
    const interval = setInterval(() => {
      if (!isUploading && !showPdfViewer) {
        const randomLog = idleLogs[Math.floor(Math.random() * idleLogs.length)];
        addLog(randomLog);
      }
    }, 1500);

    return () => clearInterval(interval);
  }, [isUploading, showPdfViewer]);

  // Update recent uploads timestamps
  useEffect(() => {
    const interval = setInterval(() => {
      setRecentUploads(prev => 
        prev.map(upload => ({
          ...upload,
          time: formatTimeAgo(upload.timestamp)
        }))
      );
    }, 60000);

    return () => clearInterval(interval);
  }, []);

  // Setup form tracking when PDF loads
  useEffect(() => {
    if (showPdfViewer && iframeRef.current) {
      setTimeout(() => {
        startFormTracking();
      }, 2000);
    }
  }, [showPdfViewer]);

  const addLog = (text, color = '#94a3b8') => {
    setLogs(prev => {
      const newLogs = [...prev, text];
      if (newLogs.length > 10) {
        return newLogs.slice(-10);
      }
      return newLogs;
    });
  };

  const formatTimeAgo = (timestamp) => {
    if (!timestamp) return 'Never';
    const now = new Date();
    const updateTime = new Date(timestamp);
    const diffInSeconds = Math.floor((now - updateTime) / 1000);
    
    if (diffInSeconds < 60) return 'Just now';
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m ago`;
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h ago`;
    return `${Math.floor(diffInSeconds / 86400)}d ago`;
  };

  const startProgressSimulation = () => {
    if (progressIntervalRef.current) {
      clearInterval(progressIntervalRef.current);
    }

    let currentProgress = 0;
    setProgress(0);
    
    progressIntervalRef.current = setInterval(() => {
      currentProgress += Math.random() * 3;
      
      if (currentProgress < 40) {
        setStatusText('Uploading to server...');
      } else if (currentProgress < 80) {
        setStatusText('AI Model Processing...');
        if (Math.random() > 0.9) {
          const analysisColors = ['#8b5cf6', '#06b6d4', '#10b981'];
          const randomColor = analysisColors[Math.floor(Math.random() * analysisColors.length)];
          addLog("> Analyzing document structure...", randomColor);
        }
      } else if (currentProgress < 95) {
        setStatusText('Generating filled PDF...');
      } else {
        setStatusText('Finalizing...');
      }

      if (currentProgress >= 95) {
        currentProgress = 95;
        setProgress(95);
      } else {
        setProgress(currentProgress);
      }
    }, 200);
  };

  const startFormTracking = () => {
    if (!iframeRef.current) return;
    
    try {
      const iframe = iframeRef.current;
      
      const trackingScript = `
        (function() {
          console.log('Starting form tracking...');
          
          let currentValues = {};
          let changeCount = 0;
          
          function extractAllFormValues() {
            const values = {};
            const inputs = document.querySelectorAll('input, textarea, select');
            
            inputs.forEach((input, index) => {
              const name = input.name || input.id || \`field_\${index}\`;
              let value;
              
              if (input.type === 'checkbox' || input.type === 'radio') {
                value = input.checked ? input.value || 'checked' : '';
              } else {
                value = input.value || '';
              }
              
              values[name] = value;
              
              if (currentValues[name] !== value) {
                currentValues[name] = value;
                changeCount++;
                
                window.parent.postMessage({
                  type: 'FORM_VALUE_CHANGED',
                  field: name,
                  value: value,
                  changeCount: changeCount,
                  timestamp: Date.now()
                }, '*');
              }
            });
            
            return values;
          }
          
          function setupEventListeners() {
            document.addEventListener('input', function(e) {
              setTimeout(() => {
                const values = extractAllFormValues();
                window.parent.postMessage({
                  type: 'FORM_SNAPSHOT',
                  values: values,
                  timestamp: Date.now()
                }, '*');
              }, 100);
            });
            
            document.addEventListener('change', function(e) {
              setTimeout(() => {
                const values = extractAllFormValues();
                window.parent.postMessage({
                  type: 'FORM_SNAPSHOT',
                  values: values,
                  timestamp: Date.now()
                }, '*');
              }, 100);
            });
            
            document.addEventListener('blur', function(e) {
              if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') {
                setTimeout(() => {
                  const values = extractAllFormValues();
                  window.parent.postMessage({
                    type: 'FORM_SNAPSHOT',
                    values: values,
                    timestamp: Date.now()
                  }, '*');
                }, 100);
              }
            }, true);
            
            setInterval(() => {
              const values = extractAllFormValues();
              window.parent.postMessage({
                type: 'FORM_POLL',
                values: values,
                timestamp: Date.now()
              }, '*');
            }, 2000);
          }
          
          function waitForPDF() {
            const pdfViewer = document.querySelector('embed') || document.querySelector('object');
            
            if (pdfViewer && pdfViewer.readyState === 4) {
              console.log('PDF loaded, setting up tracking');
              setupEventListeners();
              
              setTimeout(() => {
                const initialValues = extractAllFormValues();
                window.parent.postMessage({
                  type: 'FORM_INITIAL',
                  values: initialValues,
                  timestamp: Date.now()
                }, '*');
              }, 2000);
            } else {
              setTimeout(waitForPDF, 500);
            }
          }
          
          waitForPDF();
          
          window.getCurrentFormData = function() {
            return extractAllFormValues();
          };
          
        })();
      `;
      
      const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
      const scriptEl = iframeDoc.createElement('script');
      scriptEl.textContent = trackingScript;
      iframeDoc.head.appendChild(scriptEl);
      
      setIsTrackingChanges(true);
      addLog("> Enhanced form tracking started", '#10b981');
      
    } catch (err) {
      console.error('Form tracking error:', err);
      addLog(`> Form tracking error: ${err.message}`, '#ef4444');
    }
  };

  useEffect(() => {
    const handleMessage = (event) => {
      if (event.data && event.data.type === 'FORM_SNAPSHOT') {
        setFormData(event.data.values);
        setChangeCount(prev => prev + 1);
        setLastUpdated(new Date().toISOString());
      } 
      else if (event.data && event.data.type === 'FORM_VALUE_CHANGED') {
        setFormData(prev => ({
          ...prev,
          [event.data.field]: event.data.value
        }));
        setChangeCount(event.data.changeCount);
        setLastUpdated(new Date().toISOString());
      }
      else if (event.data && event.data.type === 'FORM_INITIAL') {
        setFormData(event.data.values);
        addLog("> Initial form data captured", '#06b6d4');
      }
      else if (event.data && event.data.type === 'PDF_LOADED') {
        setTotalPages(event.data.totalPages || 1);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleUpload = async (uploadedFile) => {
    if (!uploadedFile) return;

    setError('');
    setIsUploading(true);
    setShowPdfViewer(false);
    if (pdfUrl) {
      URL.revokeObjectURL(pdfUrl);
      setPdfUrl(null);
    }
    setPdfBlob(null);
    setFormData({});
    setChangeCount(0);
    setLastUpdated(null);
    setIsTrackingChanges(false);
    setProgress(0);
    setStatusText('Starting upload...');
    setCurrentPage(1);
    setScale(1);
    setRotation(0);
    
    addLog(`> Selected: ${uploadedFile.name}`, '#ec4899');
    addLog("> Connecting to server...", '#6366f1');
    
    startProgressSimulation();

    const formData = new FormData();
    formData.append("file", uploadedFile);

    try {
      addLog("> Uploading file to backend...", '#8b5cf6');
      
      const response = await fetch("http://localhost:8000/upload-pdf", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`Server error: ${response.status}`);
      }

      setProgress(100);
      setStatusText('Loading PDF...');
      addLog("> Processing complete. Loading document...", '#10b981');

      const blob = await response.blob();
      setPdfBlob(blob);
      
      const arrayBuffer = await blob.arrayBuffer();
      setEditablePdfBytes(arrayBuffer);
      
      const url = window.URL.createObjectURL(blob);
      setPdfUrl(url);
      
      if (progressIntervalRef.current) {
        clearInterval(progressIntervalRef.current);
      }
      
      const newUpload = {
        type: uploadedFile.name.split('.').pop().toUpperCase(),
        name: uploadedFile.name,
        time: 'Just now',
        originalName: uploadedFile.name,
        timestamp: new Date().toISOString()
      };
      
      setRecentUploads(prev => [newUpload, ...prev.slice(0, 9)]);
      
      setIsUploading(false);
      setShowPdfViewer(true);
      addLog("> Document loaded successfully!", '#22c55e');
      addLog("> You can now edit form fields", '#06b6d4');
      
    } catch (err) {
      if (progressIntervalRef.current) {
        clearInterval(progressIntervalRef.current);
      }
      
      setError(err.message);
      setIsUploading(false);
      setShowPdfViewer(false);
      addLog(`> Error: ${err.message}`, '#ef4444');
    }
  };

  const handleDownload = async () => {
    if (!editablePdfBytes) {
      addLog("> No document available for download", '#ef4444');
      return;
    }
    
    try {
      addLog("> Extracting current form values from PDF...", '#8b5cf6');
      
      const pdfDoc = await PDFDocument.load(editablePdfBytes);
      const form = pdfDoc.getForm();
      const fields = form.getFields();
      
      addLog(`> Found ${fields.length} form fields in document`, '#06b6d4');
      
      let extractedValues = {};
      
      if (iframeRef.current) {
        try {
          const iframe = iframeRef.current;
          iframe.contentWindow.postMessage({ type: 'GET_FORM_DATA' }, '*');
          
          await new Promise((resolve) => {
            const timeout = setTimeout(() => {
              addLog("> Using browser print method for edited PDF", '#f59e0b');
              resolve();
            }, 1000);
            
            const handler = (event) => {
              if (event.data && event.data.type === 'FORM_DATA_RESPONSE') {
                clearTimeout(timeout);
                extractedValues = event.data.values || {};
                window.removeEventListener('message', handler);
                resolve();
              }
            };
            
            window.addEventListener('message', handler);
          });
          
        } catch (err) {
          console.log("Could not extract from iframe:", err);
        }
      }
      
      if (Object.keys(extractedValues).length === 0) {
        addLog("> Opening print dialog for best results", '#06b6d4');
        addLog("> Choose 'Save as PDF' to preserve all edits", '#10b981');
        
        if (iframeRef.current) {
          iframeRef.current.contentWindow.print();
        }
        return;
      }
      
      addLog("> Filling PDF with extracted values...", '#8b5cf6');
      
      for (const field of fields) {
        const fieldName = field.getName();
        if (extractedValues[fieldName]) {
          try {
            if (field.constructor.name === 'PDFTextField') {
              field.setText(String(extractedValues[fieldName]));
            } else if (field.constructor.name === 'PDFCheckBox') {
              if (extractedValues[fieldName]) field.check();
              else field.uncheck();
            } else if (field.constructor.name === 'PDFRadioGroup') {
              field.select(extractedValues[fieldName]);
            }
          } catch (err) {
            console.log(`Could not fill field ${fieldName}:`, err);
          }
        }
      }
      
      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      
      const a = document.createElement("a");
      const originalName = file?.name || 'document';
      const nameWithoutExt = originalName.replace(/\.[^/.]+$/, "");
      const timestamp = new Date().getTime();
      
      a.href = url;
      a.download = `${nameWithoutExt}_edited_${timestamp}.pdf`;
      document.body.appendChild(a);
      a.click();
      
      setTimeout(() => {
        window.URL.revokeObjectURL(url);
        a.remove();
      }, 100);
      
      addLog(`> Successfully downloaded edited PDF!`, '#22c55e');
      
    } catch (err) {
      addLog(`> Error: ${err.message}`, '#ef4444');
      addLog("> Falling back to print method...", '#f59e0b');
      
      if (iframeRef.current) {
        iframeRef.current.contentWindow.print();
        addLog("> Use 'Save as PDF' in print dialog", '#06b6d4');
      }
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) {
      const uploadedFile = e.dataTransfer.files[0];
      setFile(uploadedFile);
      handleUpload(uploadedFile);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const handleFileInputChange = (e) => {
    if (e.target.files.length) {
      const uploadedFile = e.target.files[0];
      setFile(uploadedFile);
      handleUpload(uploadedFile);
    }
  };

  const resetUpload = () => {
    setFile(null);
    setShowPdfViewer(false);
    if (pdfUrl) {
      URL.revokeObjectURL(pdfUrl);
      setPdfUrl(null);
    }
    setPdfBlob(null);
    setEditablePdfBytes(null);
    setFormData({});
    setChangeCount(0);
    setLastUpdated(null);
    setIsTrackingChanges(false);
    setProgress(0);
    setError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (progressIntervalRef.current) {
      clearInterval(progressIntervalRef.current);
    }
  };

  const goToPage = (page) => {
    if (page < 1 || page > totalPages) return;
    setCurrentPage(page);
    if (iframeRef.current) {
      iframeRef.current.contentWindow.postMessage({ 
        type: 'GO_TO_PAGE', 
        page: page 
      }, '*');
    }
  };

  const zoomIn = () => {
    setScale(prev => Math.min(prev + 0.25, 3));
  };

  const zoomOut = () => {
    setScale(prev => Math.max(prev - 0.25, 0.5));
  };

  const rotate = () => {
    setRotation(prev => (prev + 90) % 360);
  };

  const handleIframeLoad = () => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    
    try {
      const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
      
      const script = `
        (function() {
          console.log('PDF viewer initialized');
          
          try {
            const toolbar = document.querySelector('#toolbar');
            if (toolbar) toolbar.style.display = 'none';
            
            const secondaryToolbar = document.querySelector('#secondaryToolbar');
            if (secondaryToolbar) secondaryToolbar.style.display = 'none';
          } catch (e) {}
          
          function extractFormData() {
            const formData = {};
            const inputs = document.querySelectorAll('input, textarea, select');
            
            inputs.forEach((input, index) => {
              const name = input.name || input.id || 'field_' + index;
              
              if (input.type === 'checkbox' || input.type === 'radio') {
                formData[name] = input.checked ? (input.value || 'checked') : '';
              } else {
                formData[name] = input.value || '';
              }
            });
            
            return formData;
          }
          
          window.addEventListener('message', function(event) {
            if (event.data && event.data.type === 'GET_FORM_DATA') {
              const formData = extractFormData();
              window.parent.postMessage({
                type: 'FORM_DATA_RESPONSE',
                values: formData
              }, '*');
            }
          });
          
          window.getCurrentFormData = extractFormData;
          
          window.parent.postMessage({
            type: 'PDF_LOADED',
            message: 'PDF loaded successfully'
          }, '*');
          
        })();
      `;
      
      const scriptEl = iframeDoc.createElement('script');
      scriptEl.textContent = script;
      iframeDoc.head.appendChild(scriptEl);
      
    } catch (err) {
      console.error('Error setting up PDF viewer:', err);
    }
  };

  return (
    <div className="app-container">
      <div className="corner-decor top-left"></div>
      <div className="corner-decor top-right"></div>
      <div className="corner-decor bottom-left"></div>
      <div className="corner-decor bottom-right"></div>

      <div className="brand-header">
        <span className="acord-text">ACORD</span>
        <span className="ai-engine-text">AI Engine</span>
      </div>

      <div className="dashboard-grid">
        {/* LEFT: Processing Log */}
        <div className="hud-panel log-panel">
          <div className="hud-title">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="4 17 10 11 4 5"></polyline>
              <line x1="12" y1="19" x2="20" y2="19"></line>
            </svg>
            Processing Log
          </div>
          <div className="log-terminal">
            {logs.map((log, index) => (
              <div 
                key={index} 
                className="log-line"
                style={{ 
                  color: log.includes('Selected') ? '#ec4899' : 
                         log.includes('Connecting') ? '#6366f1' :
                         log.includes('Uploading') ? '#8b5cf6' :
                         log.includes('Processing complete') ? '#10b981' :
                         log.includes('downloaded successfully') ? '#22c55e' :
                         log.includes('Downloaded PDF with') ? '#22c55e' :
                         log.includes('Document loaded') ? '#22c55e' :
                         log.includes('Form tracking initialized') ? '#10b981' :
                         log.includes('Ready to track') ? '#06b6d4' :
                         log.includes('First form field') ? '#8b5cf6' :
                         log.includes('Preparing download') ? '#8b5cf6' :
                         log.includes('total changes made') ? '#06b6d4' :
                         log.includes('Using fallback') ? '#f59e0b' :
                         log.includes('Original document') ? '#22c55e' :
                         log.includes('You can now edit') ? '#06b6d4' :
                         log.includes('Analyzing') ? '#8b5cf6' :
                         log.includes('API Gateway') ? '#f59e0b' :
                         log.includes('Optimizing') ? '#06b6d4' :
                         log.includes('Monitoring') ? '#10b981' :
                         log.includes('Error') ? '#ef4444' :
                         '#94a3b8'
                }}
              > 
                {log}
              </div>
            ))}
          </div>
          
          {error && (
            <div className="error-message">
              Error: {error}
            </div>
          )}
        </div>

        {/* CENTER: Upload or PDF Viewer */}
        <div className="center-content">
          {!showPdfViewer ? (
            <div className="glass-card">
              <h1>AI Processor</h1>
              <p>Drag & drop documents for analysis.</p>

              {!isUploading && (
                <div 
                  className="upload-zone"
                  onClick={() => fileInputRef.current?.click()}
                  onDrop={handleDrop}
                  onDragOver={handleDragOver}
                >
                  <div className="icon-circle">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                      <polyline points="17 8 12 3 7 8"></polyline>
                      <line x1="12" y1="3" x2="12" y2="15"></line>
                    </svg>
                  </div>
                  <div className="upload-text">
                    Upload Document
                  </div>
                  <div className="upload-subtext">
                    PDF, DOCX, TXT
                  </div>
                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handleFileInputChange}
                    style={{display: 'none'}} 
                    accept="application/pdf"
                  />
                </div>
              )}

              {isUploading && (
                <div className="progress-container">
                  <div className="status-text">{statusText}</div>
                  <div className="progress-bg">
                    <div 
                      className="progress-fill" 
                      style={{width: `${progress}%`}}
                    ></div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="pdf-viewer-container">
              <div className="pdf-viewer-header">
                <div className="pdf-title-section">
                  <h2>Editable Document</h2>
                 
                  {changeCount > 0 && (
                    <div className="change-count">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                        <polyline points="22 4 12 14.01 9 11.01"></polyline>
                      </svg>
                      {changeCount} change{changeCount !== 1 ? 's' : ''} made
                    </div>
                  )}
                </div>
                
                <div className="pdf-controls">
                  <button 
                    className="control-btn btn-download-main"
                    onClick={handleDownload}
                    title="Download current PDF (or use Ctrl+P / Cmd+P to save with edits)"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                      <polyline points="7 10 12 15 17 10"></polyline>
                      <line x1="12" y1="15" x2="12" y2="3"></line>
                    </svg>
                    Save PDF
                  </button>
                  
                  <div className="control-group">
                    <button 
                      className="control-btn"
                      onClick={zoomOut}
                      disabled={scale <= 0.5}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="10"></circle>
                        <line x1="8" y1="12" x2="16" y2="12"></line>
                      </svg>
                    </button>
                    <span className="scale-display">{Math.round(scale * 100)}%</span>
                    <button 
                      className="control-btn"
                      onClick={zoomIn}
                      disabled={scale >= 3}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="10"></circle>
                        <line x1="12" y1="8" x2="12" y2="16"></line>
                        <line x1="8" y1="12" x2="16" y2="12"></line>
                      </svg>
                    </button>
                  </div>
                  
                  <button 
                    className="control-btn"
                    onClick={rotate}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M23 4v6h-6"></path>
                      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
                    </svg>
                  </button>
                  
                  <div className="page-controls">
                    <button 
                      className="control-btn"
                      onClick={() => goToPage(currentPage - 1)}
                      disabled={currentPage <= 1}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="15 18 9 12 15 6"></polyline>
                      </svg>
                    </button>
                    <div className="page-input">
                      <input 
                        type="number" 
                        value={currentPage}
                        min="1"
                        max={totalPages}
                        onChange={(e) => goToPage(parseInt(e.target.value) || 1)}
                      />
                      <span>/ {totalPages}</span>
                    </div>
                    <button 
                      className="control-btn"
                      onClick={() => goToPage(currentPage + 1)}
                      disabled={currentPage >= totalPages}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="9 18 15 12 9 6"></polyline>
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
              
              <div className="pdf-viewer-wrapper">
                <div className="pdf-frame-container" style={{ transform: `scale(${scale}) rotate(${rotation}deg)` }}>
                  {pdfUrl && (
                    <iframe
                      ref={iframeRef}
                      src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
                      title="PDF Editor"
                      className="pdf-iframe"
                      onLoad={handleIframeLoad}
                    />
                  )}
                </div>
                
                <div className="edit-mode-overlay">
                  <div className="edit-mode-indicator">
                    <div className="edit-pulse"></div>
                    <span>EDIT MODE ACTIVE</span>
                  </div>
                </div>
              </div>
              
              <div className="pdf-footer">
                <div className="pdf-footer-left">
                  <button 
                    className="btn-reset-alt"
                    onClick={resetUpload}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                      <path d="M3 3v5h5"></path>
                    </svg>
                    Upload New Document
                  </button>
                </div>
                <div className="pdf-footer-right">
                  <div className="file-info">
                    <span className="file-name">{file?.name || 'document.pdf'}</span>
                    <span className="file-size">{pdfBlob ? `${(pdfBlob.size / 1024 / 1024).toFixed(1)} MB` : 'Processing...'}</span>
                    {changeCount > 0 && (
                      <span className="file-status">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path>
                        </svg>
                        {changeCount} edit{changeCount !== 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: Recent Uploads */}
        <div className="hud-panel recent-uploads-panel">
          <div className="hud-title">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
            Recent Uploads
          </div>
          <div className="file-list">
            {recentUploads.length > 0 ? (
              recentUploads.map((upload, index) => (
                <div key={index} className="file-item">
                  <div className="file-icon">{upload.type}</div>
                  <div className="file-info">
                    <h4>{upload.originalName}</h4>
                    <span>{upload.time}</span>
                  </div>
                </div>
              ))
            ) : (
              <div className="empty-uploads">
                No uploads yet
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default App;