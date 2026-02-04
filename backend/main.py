import os
import json
import pdfplumber
from groq import Groq
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pdfrw import PdfReader, PdfWriter, PdfDict, PdfName
from pdfrw.objects.pdfstring import PdfString
from pdf2image import convert_from_path
import pytesseract

# ================== ENV ==================
load_dotenv()
client = Groq(api_key=os.getenv("GROQ_API_KEY"))

# ================== FASTAPI ==================
app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # dev only
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from pdf2image import convert_from_path
import pytesseract

POPPLER_PATH = r"D:\poppler-25.12.0\Library\bin"

import pytesseract

pytesseract.pytesseract.tesseract_cmd = r"C:\Program Files\Tesseract-OCR\tesseract.exe"

def extract_text_from_scanned_pdf(pdf_path: str) -> str:
    text = ""

    try:
        images = convert_from_path(
            pdf_path,
            dpi=300,
            poppler_path=POPPLER_PATH
        )
    except Exception as e:
        print("❌ OCR failed at pdf2image:", e)
        return ""

    for img in images:
        page_text = pytesseract.image_to_string(img)
        if page_text:
            text += page_text + "\n"

    return text.strip()


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "tmp")
# Auto-create tmp folder if not exists
os.makedirs(UPLOAD_DIR, exist_ok=True)
TEMPLATE_DIR = os.path.join(BASE_DIR, "templates")

os.makedirs(UPLOAD_DIR, exist_ok=True)

# ================== PDF TEXT EXTRACTION ==================
def extract_text_from_pdf_local(pdf_path: str) -> str:
    text = ""
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text()
            if page_text:
                text += page_text + "\n"
    return text.strip()

# ================== AI DECLARATION EXTRACTION ==================
def extract_declaration_json(text: str) -> dict:
    if not text or len(text) < 50:
        return {
            "_error": "No readable text extracted from PDF",
            "_raw_text_length": len(text)
        }

    text = text[:8000]

    prompt = f"""
You are an insurance document data extractor.

Extract ALL useful insurance-related information from the text.

Rules:
- Do NOT guess values
- If unsure, omit the field
- Return ONLY valid JSON
- No explanations
- No markdown

Text:
\"\"\"
{text}
\"\"\"
"""

    response = client.chat.completions.create(
        model="llama-3.1-8b-instant",
        messages=[{"role": "user", "content": prompt}],
        temperature=0
    )

    raw = (response.choices[0].message.content or "").strip()

    print("\n===== RAW EXTRACTION OUTPUT =====")
    print(raw)
    print("===== END RAW EXTRACTION OUTPUT =====\n")

    if raw.startswith("```"):
        raw = raw.replace("```json", "").replace("```", "").strip()

    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {
            "_error": "Invalid JSON from extraction AI",
            "_raw_output": raw[:500]
        }

# ================== ACORD FORM SCHEMA EXTRACTION ==================
def extract_acord_form_schema(template_pdf_path: str) -> dict:
    if not os.path.exists(template_pdf_path):
        return {
            "_error": "ACORD template not found",
            "_expected_path": template_pdf_path
        }

    pdf = PdfReader(template_pdf_path)
    schema = {}

    for page in pdf.pages:
        if not page.Annots:
            continue
        for annot in page.Annots:
            if annot.Subtype == PdfName.Widget and annot.T:
                schema[annot.T.to_unicode().strip()] = None

    return schema

# ================== AI MAPPING (JSON A → JSON B) ==================
def map_json_with_ai(json_a: dict, json_b: dict) -> dict:
    prompt = f"""
You are a data-mapping engine.

JSON A is extracted insurance data.
JSON B is the ACORD form schema.

Instructions:
- Populate JSON B using values from JSON A
- Match semantically, not by key name
- Do NOT add or remove keys
- If value not found, keep null
- Do NOT guess values
- Return ONLY valid JSON
- No explanations or markdown

JSON A:
{json.dumps(json_a, indent=2)}

JSON B:
{json.dumps(json_b, indent=2)}
"""

    response = client.chat.completions.create(
        model="llama-3.1-8b-instant",
        messages=[{"role": "user", "content": prompt}],
        temperature=0
    )

    raw = (response.choices[0].message.content or "").strip()

    print("\n===== RAW MAPPING OUTPUT =====")
    print(raw)
    print("===== END RAW MAPPING OUTPUT =====\n")

    if raw.startswith("```"):
        raw = raw.replace("```json", "").replace("```", "").strip()

    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {
            "_error": "Invalid JSON from mapping AI",
            "_raw_output": raw[:500]
        }

# ================== PDF FILLING ==================
def fill_acord_pdf(template_path: str, output_path: str, data: dict):
    pdf = PdfReader(template_path)

    if pdf.Root.AcroForm:
        pdf.Root.AcroForm.update(
            PdfDict(NeedAppearances=PdfName("true"))
        )

    for page in pdf.pages:
        if not page.Annots:
            continue
        for annot in page.Annots:
            if annot.Subtype == PdfName.Widget and annot.T:
                field_name = annot.T.to_unicode().strip()
                if field_name in data and data[field_name] is not None:
                    annot.V = PdfString.encode(str(data[field_name]))
                    annot.AP = None

    PdfWriter().write(output_path, pdf)
def flatten_pdf(input_path: str, output_path: str):
    pdf = PdfReader(input_path)

    # Remove AcroForm (this locks the fields)
    if pdf.Root.AcroForm:
        pdf.Root.AcroForm = None

    PdfWriter().write(output_path, pdf)
# ================== HOME ==================
@app.get("/")
def home():
    return {"message": "Backend running"}

# ================== MAIN API ==================
@app.post("/upload-pdf")
async def upload_pdf(file: UploadFile = File(...)):
    file_path = os.path.join(UPLOAD_DIR, file.filename)

    with open(file_path, "wb") as f:
        f.write(await file.read())

    extracted_text = extract_text_from_pdf_local(file_path)

    # Fallback to OCR if scanned PDF
    if not extracted_text or len(extracted_text) < 50:
        print("⚠️ No readable text found, running OCR...")
        extracted_text = extract_text_from_scanned_pdf(file_path)
    print("TEXT LENGTH:", len(extracted_text))

    declaration_json = extract_declaration_json(extracted_text)

    acord_template_path = os.path.join(
        TEMPLATE_DIR,
        "ACORD_0006_2009_05_Acroform.pdf"
    )

    acord_schema_json = extract_acord_form_schema(acord_template_path)

    mapped_acord_json = map_json_with_ai(
        declaration_json,
        acord_schema_json
    )

    print("\n===== FINAL MAPPED ACORD DATA =====")
    print(json.dumps(mapped_acord_json, indent=2))
    print("===== END FINAL MAPPED DATA =====\n")

    output_pdf_path = os.path.join(
        UPLOAD_DIR,
        "ACORD_0006_FILLED.pdf"
    )

    fill_acord_pdf(
        acord_template_path,
        output_pdf_path,
        mapped_acord_json
    )

    return FileResponse(
        output_pdf_path,
        media_type="application/pdf",
        filename="ACORD_0006_Filled.pdf"
    )

from database import SessionLocal, AcordForm

@app.get("/test-forms")
def test_forms():
    db = SessionLocal()
    forms = db.query(AcordForm).all()
    db.close()

    result = []
    for f in forms:
        result.append({
            "id": f.id,
            "form_code": f.form_code,
            "form_name": f.form_name,
            "insurance_type": f.insurance_type,
            "template_path": f.template_path
        })

    return result
@app.post("/analyze-dec")
async def analyze_dec(file: UploadFile = File(...)):
    # 1. Save uploaded DEC
    file_path = os.path.join(UPLOAD_DIR, file.filename)
    with open(file_path, "wb") as f:
        f.write(await file.read())

    # 2. Extract text from DEC
    extracted_text = extract_text_from_pdf_local(file_path)

    # Fallback to OCR if scanned PDF
    if not extracted_text or len(extracted_text) < 50:
        print("⚠️ No readable text found, running OCR...")
        extracted_text = extract_text_from_scanned_pdf(file_path)

    # 3. (Optional) Still detect insurance type – only for display
    classification_prompt = f"""
You are an insurance classifier.

From this declaration page text, identify:
- insurance_type (General Liability, Aviation, Property, Workers Comp, etc.)

If unsure, return:
{{ "insurance_type": null }}

Return ONLY JSON.

Text:
\"\"\"
{extracted_text[:6000]}
\"\"\"
"""

    response = client.chat.completions.create(
        model="llama-3.1-8b-instant",
        messages=[{"role": "user", "content": classification_prompt}],
        temperature=0
    )

    raw = response.choices[0].message.content.strip()

    if raw.startswith("```"):
        raw = raw.replace("```json", "").replace("```", "").strip()

    try:
        classification = json.loads(raw)
    except:
        classification = {"insurance_type": None, "_raw": raw}

    detected_type = classification.get("insurance_type")

    # 4. TEMP FOR TESTING: Fetch ALL ACORD forms (no filtering)
    db = SessionLocal()
    forms = db.query(AcordForm).all()

    matched_forms = []
    for f in forms:
        matched_forms.append({
            "id": f.id,
            "form_code": f.form_code,
            "form_name": f.form_name,
            "insurance_type": f.insurance_type
        })

    db.close()

    return {
        "detected_insurance_type": detected_type,
        "matched_forms": matched_forms,
        "used_fallback": False
    }

@app.post("/fill-selected-acord")
async def fill_selected_acord(
    file: UploadFile = File(...),
    form_id: int = Form(...)
):
    # 1. Save uploaded DEC
    file_path = os.path.join(UPLOAD_DIR, file.filename)
    with open(file_path, "wb") as f:
        f.write(await file.read())

    # 2. Extract text from DEC
    extracted_text = extract_text_from_pdf_local(file_path)

    # Fallback to OCR if scanned PDF
    if not extracted_text or len(extracted_text) < 50:
        print("⚠️ No readable text found, running OCR...")
        extracted_text = extract_text_from_scanned_pdf(file_path)

    # 3. Extract declaration JSON
    declaration_json = extract_declaration_json(extracted_text)

    # 4. Get selected ACORD form from DB
    db = SessionLocal()
    form = db.query(AcordForm).filter(AcordForm.id == form_id).first()
    db.close()

    if not form:
        return {"error": "Selected ACORD form not found in database"}

    template_path = os.path.join(BASE_DIR, form.template_path)

    # 5. Extract ACORD schema
    acord_schema_json = extract_acord_form_schema(template_path)

    # 6. Map DEC → ACORD
    mapped_acord_json = map_json_with_ai(
        declaration_json,
        acord_schema_json
    )

        # Preview editable PDF
    editable_pdf_path = os.path.join(
        UPLOAD_DIR,
        f"FILLED_{form.form_code}_EDITABLE.pdf"
    )

    fill_acord_pdf(
            template_path,
            editable_pdf_path,
            mapped_acord_json
        )

        # Final locked PDF for download
    locked_pdf_path = os.path.join(
            UPLOAD_DIR,
            f"FILLED_{form.form_code}_LOCKED.pdf"
        )

    flatten_pdf(editable_pdf_path, locked_pdf_path)

    return FileResponse(
            locked_pdf_path,
            media_type="application/pdf",
            filename=f"{form.form_code}_Final.pdf"
        )
