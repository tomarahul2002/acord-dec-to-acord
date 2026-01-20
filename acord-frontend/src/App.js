import React, { useState, useRef } from "react";
import "./App.css";
import uploadIcon from "./upload-image.webp";
import mainImage from "./main-image.png";

function App() {
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [pdfUrl, setPdfUrl] = useState(null);
  const [showPreview, setShowPreview] = useState(false);

  const fileInputRef = useRef(null);

  const handleUpload = async () => {
    if (!file) {
      alert("Please select a PDF file");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    setLoading(true);
    setMessage("");

    try {
      const response = await fetch("http://127.0.0.1:8000/upload-pdf", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        throw new Error("Upload failed");
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);

      setPdfUrl(url);
      setShowPreview(true);
      setMessage("ACORD PDF generated successfully. Please review below.");

    } catch (error) {
      console.error(error);
      setMessage("Error generating ACORD PDF");
    }

    setLoading(false);
  };

  // 🔹 BACK BUTTON → file retain
  const handleBackOnly = () => {
    setShowPreview(false);
    setPdfUrl(null);
    setMessage("");
    // ❌ file clear nahi karna
  };

  // 🔹 DOWNLOAD BUTTON → file clear
  const handleDownload = () => {
    if (!pdfUrl) return;

    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = "ACORD_Filled.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();

    // 🔹 After download → full reset
    setShowPreview(false);
    setPdfUrl(null);
    setFile(null);
    setMessage("");

    if (fileInputRef.current) {
      fileInputRef.current.value = ""; // clear file input
    }
  };

  return (
    <>
      {/* 🔹 MAIN UPLOAD UI */}
      {!showPreview && (
        <div className="app-container">
          <h1 className="main-heading">
            Automated DEC to ACORD Form Conversion
          </h1>

          <p className="sub-heading">
            Upload your insurance declaration page and instantly generate a validated ACORD form with AI-powered accuracy.

          </p>

          <div className="content-row">

  {/* LEFT IMAGE */}
  <div className="left-image">
    <img src={mainImage} alt="Main Visual" />
  </div>

  {/* RIGHT UPLOAD CARD */}
  <div className="upload-card">
    <label className="upload-label">
      Upload Declaration Page (PDF)
    </label>

    <input
      type="file"
      accept="application/pdf"
      onChange={(e) => setFile(e.target.files[0])}
      id="file-upload"
      ref={fileInputRef}
      style={{ display: "none" }}
    />

    <label htmlFor="file-upload" className="custom-upload">
      <img src={uploadIcon} alt="Upload" className="upload-icon" />
      <p>Click to upload PDF</p>
    </label>

    {file && (
      <p className="file-name">
        Selected File: <strong>{file.name}</strong>
      </p>
    )}

    <button
      onClick={handleUpload}
      disabled={loading}
      className="upload-button"
    >
      {loading ? "Processing..." : "Upload & Generate ACORD"}
    </button>

    {message && (
      <p
        className={
          message.includes("success")
            ? "success-text"
            : "error-text"
        }
      >
        {message}
      </p>
    )}
  </div>
</div>

        </div>
      )}

      {/* 🔹 FULLSCREEN PDF PREVIEW */}
      {showPreview && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            backgroundColor: "#111827",
            zIndex: 9999,
            display: "flex",
            flexDirection: "column",
          }}
        >
          {/* Top Bar */}
          <div
            style={{
              padding: "10px 20px",
              backgroundColor: "#1f2937",
              color: "white",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>ACORD Form Preview</span>

            <div style={{ display: "flex", gap: "10px" }}>
              <button
                onClick={handleDownload}
                style={{
                  padding: "8px 14px",
                  backgroundColor: "#2563eb",
                  color: "white",
                  border: "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                }}
              >
                Download
              </button>

              <button
                onClick={handleBackOnly}
                style={{
                  padding: "8px 14px",
                  backgroundColor: "#6b7280",
                  color: "white",
                  border: "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                }}
              >
                Back
              </button>
            </div>
          </div>

          {/* PDF Viewer */}
          <iframe
            src={pdfUrl}
            title="ACORD Full Preview"
            style={{
              flex: 1,
              width: "100%",
              border: "none",
              backgroundColor: "white",
            }}
          />
        </div>
      )}
    </>
  );
}

export default App;
