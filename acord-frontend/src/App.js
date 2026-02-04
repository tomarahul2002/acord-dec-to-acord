import React, { useState, useRef } from "react";
import "./App.css";

function App() {
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  const [matchedForms, setMatchedForms] = useState([]);
  const [detectedType, setDetectedType] = useState(null);
  const [selectedForm, setSelectedForm] = useState(null);

  const [pdfUrl, setPdfUrl] = useState(null);
  const [showPreview, setShowPreview] = useState(false);

  // ✅ NEW: Modal state
  const [showModal, setShowModal] = useState(false);

  // ✅ NEW: Drag and drop state
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef(null);

  // ===================== STEP 1: ANALYZE DEC =====================
  const handleAnalyze = async () => {
    if (!file) {
      alert("Please select a PDF file");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    setLoading(true);
    setMessage("");
    setMatchedForms([]);
    setSelectedForm(null);

    try {
      const response = await fetch("http://127.0.0.1:8000/analyze-dec", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        throw new Error("Analyze failed");
      }

      const data = await response.json();

      setDetectedType(data.detected_insurance_type);
      setMatchedForms(data.matched_forms);

      if (data.matched_forms.length === 0) {
        setMessage("No matching ACORD forms found.");
      } else {
        // ✅ Open modal when forms are found
        setShowModal(true);
      }

    } catch (error) {
      console.error(error);
      setMessage("Error analyzing DEC");
    }

    setLoading(false);
  };

  // ===================== STEP 2: GENERATE SELECTED ACORD =====================
  const handleGenerateSelected = async () => {
    if (!file || !selectedForm) {
      alert("Please select an ACORD form");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("form_id", selectedForm.id);

    setLoading(true);
    setMessage("");

    try {
      const response = await fetch("http://127.0.0.1:8000/fill-selected-acord", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        throw new Error("Generate failed");
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);

      setPdfUrl(url);
      
      // ✅ Close modal and show preview
      setShowModal(false);
      setShowPreview(true);

    } catch (error) {
      console.error(error);
      setMessage("Error generating selected ACORD");
    }

    setLoading(false);
  };

  // ===================== UI HELPERS =====================
  const handleBackOnly = () => {
    setShowPreview(false);
    setPdfUrl(null);
  };

  const handleDownload = () => {
    if (!pdfUrl) return;

    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = "ACORD_Filled.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setSelectedForm(null);
  };

  // ===================== DRAG AND DROP HANDLERS =====================
  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const droppedFile = e.dataTransfer.files[0];
    
    if (droppedFile && droppedFile.type === "application/pdf") {
      setFile(droppedFile);
    } else {
      alert("Please drop a PDF file only");
    }
  };

  // ===================== RENDER =====================
  return (
    <>
      {!showPreview && (
        <div className="app-wrapper">
          <div className="app-container">

            <div className="header-section">
              <h1 className="main-heading">
                Automated DEC to ACORD<br />Form Conversion
              </h1>
              <p className="sub-heading">
                Upload DEC, analyze, select ACORD form, and generate filled PDF.
              </p>
            </div>

            <div className="upload-section">
              <div className="upload-card">

                <h3 className="card-title">Upload Declaration Page</h3>

                <input
                  type="file"
                  accept="application/pdf"
                  onChange={(e) => setFile(e.target.files[0])}
                  id="file-upload"
                  ref={fileInputRef}
                  style={{ display: "none" }}
                />

                <label 
                  htmlFor="file-upload" 
                  className={`upload-zone ${isDragging ? 'dragging' : ''}`}
                  onDragEnter={handleDragEnter}
                  onDragLeave={handleDragLeave}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                >
                  {/* Upload Icon */}
                  <div className="upload-icon-wrapper">
                    <svg 
                      className="upload-icon" 
                      fill="none" 
                      stroke="currentColor" 
                      viewBox="0 0 24 24"
                    >
                      <path 
                        strokeLinecap="round" 
                        strokeLinejoin="round" 
                        strokeWidth={2} 
                        d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" 
                      />
                    </svg>
                  </div>

                  <p className="upload-text">
                    {isDragging 
                      ? "Drop PDF here" 
                      : file 
                        ? file.name 
                        : "Click or drag & drop DEC PDF"}
                  </p>
                  
                  {!file && (
                    <p className="upload-subtext">
                      Supports PDF files only
                    </p>
                  )}
                </label>

                {/* ANALYZE BUTTON */}
                <button
                  onClick={handleAnalyze}
                  disabled={loading}
                  className="upload-button"
                >
                  {loading ? "Analyzing..." : "Analyze DEC"}
                </button>

                {message && (
                  <div style={{ marginTop: "12px", color: "red" }}>
                    {message}
                  </div>
                )}

              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL FOR ACORD FORM SELECTION ===================== */}
      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal-container" onClick={(e) => e.stopPropagation()}>
            
            {/* Modal Header */}
            <div className="modal-header">
              <h2 className="modal-title">Select ACORD Form</h2>
              <button className="modal-close-btn" onClick={handleCloseModal}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Detected Type */}
            <div className="modal-detected-type">
              <span className="type-label">Detected Insurance Type:</span>
              <span className="type-value">{detectedType || "Unknown"}</span>
            </div>

            {/* Form Selection */}
            <div className="modal-forms-list">
              {matchedForms.map((form) => (
                <label 
                  key={form.id} 
                  className={`form-option ${selectedForm?.id === form.id ? 'selected' : ''}`}
                >
                  <input
                    type="radio"
                    name="acordForm"
                    value={form.id}
                    checked={selectedForm?.id === form.id}
                    onChange={() => setSelectedForm(form)}
                  />
                  <div className="form-details">
                    <div className="form-code">{form.form_code}</div>
                    <div className="form-name">{form.form_name}</div>
                  </div>
                </label>
              ))}
            </div>

            {/* Generate Button */}
            <button
              onClick={handleGenerateSelected}
              disabled={!selectedForm || loading}
              className="modal-generate-btn"
            >
              {loading ? "Generating..." : "Generate ACORD Form"}
            </button>

          </div>
        </div>
      )}

      {/* ===================== FULLSCREEN PDF PREVIEW ===================== */}
      {showPreview && (
        <div className="preview-overlay">
          <div className="preview-header">
            <span>ACORD Form Preview</span>

            <div className="preview-actions">
              <button onClick={handleDownload} className="btn-download">
                Download
              </button>

              <button onClick={handleBackOnly} className="btn-back">
                Back
              </button>
            </div>
          </div>

          <iframe
            src={pdfUrl}
            title="ACORD Full Preview"
            className="preview-iframe"
          />
        </div>
      )}
    </>
  );
}

export default App;