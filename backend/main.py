import re
import pdfplumber
from fastapi import FastAPI, UploadFile, File
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware

from pdfrw import PdfReader, PdfWriter, PdfDict, PdfName

app = FastAPI()

# ---------------- CORS ----------------
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------- PDF TEXT EXTRACTION ----------------
def extract_text_from_pdf_local(pdf_path):
    text = ""
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text()
            if page_text:
                text += page_text + "\n"
    return text


# ---------------- FIELD EXTRACTION ----------------
def extract_acord_fields(text):
    data = {}

    insured_match = re.search(r"(Named Insured|Insured):\s*(.+)", text, re.IGNORECASE)
    if insured_match:
        data["named_insured"] = insured_match.group(2).strip()

    policy_match = re.search(r"(Policy Number|Policy No\.?):\s*(\S+)", text, re.IGNORECASE)
    if policy_match:
        data["policy_number"] = policy_match.group(2).strip()

    return data


# ---------------- ACORD 0006 FORM FILL ----------------
from pdfrw import PdfReader, PdfWriter, PdfDict, PdfName

def fill_acord_form(data):
    template_pdf = "ACORD 0006 2009-05 Acroform.pdf"
    output_pdf = "ACORD_0006_Filled.pdf"

    pdf = PdfReader(template_pdf)

    # 🔑 Force PDF viewer to regenerate appearances
    if pdf.Root.AcroForm:
        pdf.Root.AcroForm.update(
            PdfDict(NeedAppearances=PdfName("true"))
        )

    for page in pdf.pages:
        if not page.Annots:
            continue

        for annotation in page.Annots:
            if annotation.Subtype == PdfName.Widget and annotation.T:
                field_name = annotation.T.to_unicode().strip()

                # ✅ CORRECT FIELD MAPPING (FROM YOUR LIST)
                if field_name == "NamedInsured_FullName_A":
                    annotation.V = data.get("named_insured", "")
                    annotation.AP = None

                elif field_name == "Policy_PolicyNumberIdentifier_A":
                    annotation.V = data.get("policy_number", "")
                    annotation.AP = None

    PdfWriter().write(output_pdf, pdf)
    return output_pdf
# ---------------- HOME ----------------
@app.get("/")
def home():
    return {"message": "Backend running"}


# ---------------- MAIN API ----------------
@app.post("/upload-pdf")
async def upload_pdf(file: UploadFile = File(...)):
    contents = await file.read()

    input_pdf = "uploaded.pdf"
    with open(input_pdf, "wb") as f:
        f.write(contents)

    extracted_text = extract_text_from_pdf_local(input_pdf)
    acord_data = extract_acord_fields(extracted_text)

    filled_pdf = fill_acord_form(acord_data)

    return FileResponse(
        filled_pdf,
        media_type="application/pdf",
        filename="ACORD_0006_Filled.pdf"
    )

