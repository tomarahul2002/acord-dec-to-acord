import os, json, io, logging, uuid, re
from typing import Dict, List, Optional, Tuple
from pdf2image import convert_from_path
import pytesseract
import pdfplumber
import pikepdf
from groq import Groq
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse, Response
from pdfrw import PdfReader, PdfWriter, PdfDict, PdfName
from pdfrw.objects.pdfstring import PdfString
from pydantic import BaseModel
import os
from services.epic_service import (
    create_client,
    create_contact,
    create_opportunity,
    create_activity,
    upload_document
)

# ================== OCR IMPORTS ==================
from pdf2image import convert_from_path
import pytesseract

logging.basicConfig(level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

load_dotenv()
client = Groq(api_key=os.getenv("GROQ_API_KEY"))

app = FastAPI(title="Acordly API", version="4.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"],
    allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

BASE_DIR     = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR   = os.path.join(BASE_DIR, "tmp");  os.makedirs(UPLOAD_DIR, exist_ok=True)
TEMPLATE_DIR = os.path.join(BASE_DIR, "templates")
FORMS_DB_DIR = os.path.join(BASE_DIR, "forms_database")
FORMS_INDEX  = os.path.join(FORMS_DB_DIR, "forms_index.json")

# ================== OCR CONFIG ==================
# Windows paths — update these if your installation paths are different
POPPLER_PATH = os.getenv("POPPLER_PATH", r"D:\poppler-25.12.0\Library\bin")
TESSERACT_CMD = os.getenv("TESSERACT_CMD", r"C:\Program Files\Tesseract-OCR\tesseract.exe")

pytesseract.pytesseract.tesseract_cmd = TESSERACT_CMD


class FormSelectionRequest(BaseModel):
    session_id: str
    selected_form_id: str

class PDFUpdateRequest(BaseModel):
    session_id: str
    field_updates: Dict[str, str]


_sessions: Dict[str, dict] = {}

def new_session(data: dict) -> str:
    sid = str(uuid.uuid4())
    _sessions[sid] = data
    logger.info(f"Session created: {sid}")
    return sid

def get_session(sid: str) -> dict:
    if sid not in _sessions:
        raise HTTPException(404, "Session not found")
    return _sessions[sid]

def upd_session(sid: str, data: dict):
    if sid not in _sessions:
        raise HTTPException(404, "Session not found")
    _sessions[sid].update(data)


# ══════════════════════════════════════════════════════════════════
#  FORMS DATABASE
# ══════════════════════════════════════════════════════════════════
def load_index() -> dict:
    if not os.path.exists(FORMS_INDEX):
        return {"forms": []}
    with open(FORMS_INDEX) as f:
        idx = json.load(f)
    logger.info(f"Forms index: {len(idx.get('forms', []))} entries")
    return idx

def load_form_detail(form_id: str) -> Optional[dict]:
    p = os.path.join(FORMS_DB_DIR, f"{form_id}.json")
    if not os.path.exists(p):
        logger.warning(f"No detail JSON for {form_id}")
        return None
    with open(p) as f:
        return json.load(f)

def load_all_forms() -> List[dict]:
    idx   = load_index()
    forms = [d for ref in idx.get("forms", [])
             if (d := load_form_detail(ref["form_id"])) is not None]
    logger.info(f"Loaded {len(forms)} form details")
    return forms


# ══════════════════════════════════════════════════════════════════
#  DOCUMENT TYPE IDENTIFICATION
# ══════════════════════════════════════════════════════════════════
DOC_TYPE_KEYWORDS = {
    "dec_page":    ["declarations", "dec page", "policy declarations", "named insured",
                    "policy period", "coverage summary", "insuring agreement", "policy number"],
    "certificate": ["certificate of liability", "certificate of insurance", "acord 25",
                    "certificate holder", "evidence of insurance", "this is to certify"],
    "loss_run":    ["loss run", "loss history", "incurred", "reserve",
                    "paid losses", "claimant", "date of loss"],
    "schedule":    ["schedule of", "vehicle schedule", "equipment schedule",
                    "location schedule", "driver schedule"],
    "quote":       ["quote", "proposal", "indication", "estimated premium", "quoted premium"],
    "application": ["application", "acord 125", "acord 126", "acord 130", "prior application"],
    "endorsement": ["endorsement", "additional insured", "waiver of subrogation", "mortgagee"],
}

def identify_doc_type(text: str) -> str:
    tl     = text.lower()
    scores = {dt: sum(1 for kw in kws if kw in tl) for dt, kws in DOC_TYPE_KEYWORDS.items()}
    best   = max(scores, key=scores.get)
    result = best if scores[best] > 0 else "unknown"
    logger.info(f"Doc type detected: {result} (score {scores.get(result, 0)})")
    return result

def select_primary_truth(docs: List[dict]) -> dict:
    priority = ["dec_page", "application", "quote", "schedule",
                "endorsement", "certificate", "loss_run", "unknown"]
    by_type  = {}
    for d in docs:
        by_type.setdefault(d["doc_type"], d)
    for p in priority:
        if p in by_type:
            logger.info(f"Primary truth: {by_type[p]['filename']} ({p})")
            return by_type[p]
    return docs[0]


# ══════════════════════════════════════════════════════════════════
#  OCR — SCANNED PDF TEXT EXTRACTION
# ══════════════════════════════════════════════════════════════════
def extract_text_from_scanned_pdf(pdf_path: str) -> str:
    """
    Fallback OCR extractor for scanned / image-based PDFs.
    Uses pdf2image (Poppler) to render pages, then pytesseract to read text.
    """
    text = ""
    try:
        images = convert_from_path(
            pdf_path,
            dpi=300,
            poppler_path=POPPLER_PATH if os.name == "nt" else None  # Windows only
        )
        logger.info(f"OCR: converted {len(images)} pages from {os.path.basename(pdf_path)}")
    except Exception as e:
        logger.error(f"OCR pdf2image failed for {os.path.basename(pdf_path)}: {e}")
        return ""

    for i, img in enumerate(images):
        try:
            page_text = pytesseract.image_to_string(img)
            if page_text:
                text += page_text + "\n"
        except Exception as e:
            logger.warning(f"OCR tesseract failed on page {i+1}: {e}")

    result = text.strip()
    logger.info(f"OCR extracted {len(result)} chars from {os.path.basename(pdf_path)}")
    return result


# ══════════════════════════════════════════════════════════════════
#  PDF TEXT EXTRACTION  (pdfplumber first → OCR fallback)
# ══════════════════════════════════════════════════════════════════
def extract_text(pdf_path: str) -> str:
    """
    Primary extractor using pdfplumber.
    If less than 50 chars are returned (scanned/image PDF), automatically
    falls back to OCR via pytesseract.
    """
    text = ""
    try:
        with pdfplumber.open(pdf_path) as pdf:
            for page in pdf.pages:
                t = page.extract_text()
                if t:
                    text += t + "\n"
        text = text.strip()
        logger.info(f"pdfplumber extracted {len(text)} chars from {os.path.basename(pdf_path)}")
    except Exception as e:
        logger.warning(f"pdfplumber failed for {os.path.basename(pdf_path)}: {e}")

    # ── OCR fallback ──────────────────────────────────────────────
    if len(text) < 50:
        logger.info(f"Insufficient text ({len(text)} chars) — falling back to OCR for {os.path.basename(pdf_path)}")
        text = extract_text_from_scanned_pdf(pdf_path)

    return text


# ══════════════════════════════════════════════════════════════════
#  FIX #4 — FIELD VALIDATORS
# ══════════════════════════════════════════════════════════════════
US_STATES = {
    "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA",
    "KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ",
    "NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT",
    "VA","WA","WV","WI","WY","DC","PR","VI","GU","MP","AS",
}

def validate_address(addr: str) -> Tuple[bool, str]:
    if not addr:
        return True, ""
    parts       = addr.upper().split()
    state_found = any(p.strip(",.") in US_STATES for p in parts)
    zip_found   = bool(re.search(r'\b\d{5}(-\d{4})?\b', addr))
    if not state_found:
        return False, f"Address may be missing a valid US state: '{addr}'"
    if not zip_found:
        return False, f"Address may be missing a ZIP code: '{addr}'"
    return True, ""

def validate_phone(phone: str) -> Tuple[bool, str]:
    if not phone:
        return True, ""
    digits = re.sub(r'\D', '', phone)
    if len(digits) not in (10, 11):
        return False, f"Phone '{phone}' should be 10 digits (or 11 with country code)"
    return True, ""

def validate_email(email: str) -> Tuple[bool, str]:
    if not email:
        return True, ""
    pattern = r'^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$'
    if not re.match(pattern, email.strip()):
        return False, f"Email '{email}' does not appear to be valid"
    return True, ""

def run_field_validations(facts: dict) -> Tuple[List[str], List[str]]:
    hard, soft = [], []

    ok, msg = validate_address(facts.get("mailing_address", ""))
    if not ok:
        soft.append(msg)

    ok, msg = validate_phone(facts.get("contact_phone", ""))
    if not ok:
        soft.append(msg)

    ok, msg = validate_email(facts.get("contact_email", ""))
    if not ok:
        soft.append(msg)

    eff = facts.get("effective_date", "")
    exp = facts.get("expiration_date", "")
    if eff and exp:
        try:
            from datetime import datetime
            fmts = ["%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"]
            def parse_date(d):
                for fmt in fmts:
                    try:
                        return datetime.strptime(d.strip(), fmt)
                    except ValueError:
                        pass
                return None
            d_eff, d_exp = parse_date(eff), parse_date(exp)
            if d_eff and d_exp and d_eff >= d_exp:
                hard.append("Effective date is on or after expiration date")
        except Exception:
            pass

    logger.info(f"Field validation — hard: {len(hard)}, soft: {len(soft)}")
    return hard, soft


# ══════════════════════════════════════════════════════════════════
#  CANONICAL FACTS EXTRACTION
# ══════════════════════════════════════════════════════════════════
def extract_facts(text: str) -> dict:
    if len(text) < 30:
        return {"facts": {}, "flags": {}}

    prompt = (
        'You are an insurance document analyzer. Extract all data from this document.\n\n'
        'Return ONLY a valid JSON object with exactly these two top-level keys:\n\n'
        '"facts": {\n'
        '  "producer_name": string or null,\n'
        '  "applicant_name": string or null,\n'
        '  "mailing_address": string or null,\n'
        '  "contact_name": string or null,\n'
        '  "contact_phone": string or null,\n'
        '  "contact_email": string or null,\n'
        '  "fein": string or null,\n'
        '  "entity_type": string or null,\n'
        '  "effective_date": string or null,\n'
        '  "expiration_date": string or null,\n'
        '  "policy_number": string or null,\n'
        '  "lines_of_business": [],\n'
        '  "total_revenue": string or null,\n'
        '  "total_payroll": string or null,\n'
        '  "num_employees": string or null,\n'
        '  "locations": [],\n'
        '  "operations_description": string or null,\n'
        '  "prior_carrier": string or null,\n'
        '  "gl_limits": string or null,\n'
        '  "gl_aggregate": string or null,\n'
        '  "gl_each_occurrence": string or null,\n'
        '  "gl_class_codes": [],\n'
        '  "property_building_value": string or null,\n'
        '  "property_bpp_value": string or null,\n'
        '  "auto_liability_limit": string or null,\n'
        '  "wc_payroll": string or null,\n'
        '  "umbrella_limit": string or null,\n'
        '  "construction_type": string or null,\n'
        '  "occupancy_type": string or null,\n'
        '  "year_built": string or null,\n'
        '  "roof_year": string or null,\n'
        '  "sprinkler_system": string or null,\n'
        '  "fire_protection_class": string or null,\n'
        '  "valuation_method": string or null,\n'
        '  "coinsurance_percentage": string or null,\n'
        '  "business_income_limit": string or null,\n'
        '  "period_of_restoration": string or null,\n'
        '  "num_claims": string or null,\n'
        '  "certificate_holder": string or null,\n'
        '  "additional_insured": string or null\n'
        '},\n\n'
        '"flags": {\n'
        '  "is_commercial_policy": boolean,\n'
        '  "has_general_liability": boolean,\n'
        '  "has_property_coverage": boolean,\n'
        '  "has_auto_coverage": boolean,\n'
        '  "has_workers_comp": boolean,\n'
        '  "has_umbrella": boolean,\n'
        '  "has_multiple_locations": boolean,\n'
        '  "has_loss_history": boolean,\n'
        '  "is_contractor": boolean,\n'
        '  "has_certificate_request": boolean,\n'
        '  "is_certificate_doc": boolean\n'
        '}\n\n'
        'IMPORTANT RULES:\n'
        '- Set is_certificate_doc=true if this IS a certificate or evidence of insurance\n'
        '- Set has_certificate_request=true if a certificate is being requested\n'
        '- Set has_general_liability=true if ANY GL coverage, limits, or class codes appear\n'
        '- Set is_commercial_policy=true for any commercial, business, or professional policy\n'
        '- Extract ALL dollar amounts, dates, names, addresses, class codes you can find\n'
        '- Return ONLY the JSON object, no markdown, no extra text\n\n'
        f'Text:\n"""\n{text[:7000]}\n"""'
    )

    try:
        r = client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[{"role": "user", "content": prompt}],
            temperature=0
        )
        raw = (r.choices[0].message.content or "").strip()
        logger.info("=" * 60)
        logger.info("FACTS EXTRACTION")
        logger.info(raw[:1500])
        logger.info("=" * 60)

        if raw.startswith("```"):
            raw = raw.replace("```json", "").replace("```", "").strip()
        s, e = raw.find("{"), raw.rfind("}")
        if s != -1 and e != -1:
            raw = raw[s:e+1]
        result = json.loads(raw)
        logger.info(f"Extracted {len(result.get('facts', {}))} facts, "
                    f"{len(result.get('flags', {}))} flags")
        return result
    except Exception as ex:
        logger.error(f"Facts extraction error: {ex}")
        return {"facts": {}, "flags": {}}


def merge_facts(docs: List[dict], primary: dict) -> Tuple[dict, dict]:
    merged_facts, merged_flags = {}, {}
    for doc in docs:
        if doc["filename"] != primary["filename"]:
            merged_facts.update({k: v for k, v in doc["facts"].items() if v})
            merged_flags.update({k: v for k, v in doc["flags"].items() if v})
    merged_facts.update({k: v for k, v in primary["facts"].items() if v})
    merged_flags.update({k: v for k, v in primary["flags"].items() if v})
    return merged_facts, merged_flags


# ══════════════════════════════════════════════════════════════════
#  FIX #3 — TIER 1: LOOSENED FOR CERTIFICATES
# ══════════════════════════════════════════════════════════════════
TIER1_FIELDS = {
    "producer_name":     "Producer / Agency name",
    "applicant_name":    "Applicant legal name",
    "mailing_address":   "Applicant mailing address",
    "effective_date":    "Proposed effective date",
    "lines_of_business": "Lines of business requested",
}
TIER1_CONTACT = ("contact_name", "contact_phone", "contact_email")

def check_tier1(facts: dict, flags: dict) -> Tuple[bool, List[str]]:
    # Certificates bypass the strict gate — they don't carry all 125 fields
    if flags.get("is_certificate_doc") or flags.get("has_certificate_request"):
        logger.info("Tier 1: BYPASSED — certificate or evidence document")
        return True, []

    missing = []
    for field, label in TIER1_FIELDS.items():
        val = facts.get(field)
        if not val or (isinstance(val, list) and len(val) == 0):
            missing.append(label)
    if not any(facts.get(f) for f in TIER1_CONTACT):
        missing.append("Contact information (name, phone, or email)")

    ok = len(missing) == 0
    logger.info(f"Tier 1: {'PASS' if ok else 'FAIL'} — missing: {missing}")
    return ok, missing


# ══════════════════════════════════════════════════════════════════
#  TIER 2
# ══════════════════════════════════════════════════════════════════
TIER2_FIELDS = {
    "fein":                   "FEIN / Tax ID",
    "entity_type":            "Business entity type",
    "operations_description": "Operations description",
    "total_revenue":          "Annual revenue",
    "prior_carrier":          "Prior carrier name",
    "num_employees":          "Number of employees",
}

def check_tier2(facts: dict) -> Tuple[int, List[str]]:
    missing = [label for field, label in TIER2_FIELDS.items() if not facts.get(field)]
    score   = 100 - (len(missing) * (100 // max(len(TIER2_FIELDS), 1)))
    logger.info(f"Tier 2 score: {score}%")
    return score, missing


# ══════════════════════════════════════════════════════════════════
#  HARD / SOFT STOPS
# ══════════════════════════════════════════════════════════════════
def evaluate_stops(facts: dict, flags: dict) -> Tuple[List[str], List[str]]:
    hard, soft = run_field_validations(facts)

    if flags.get("has_umbrella") and not facts.get("gl_limits") and not facts.get("auto_liability_limit"):
        hard.append("Umbrella detected but no underlying GL or Auto limits found")

    if flags.get("has_property_coverage"):
        # ── Minimum Viable COPE (hard stop if any of the 4 are missing) ──────
        min_cope = {
            "locations":           bool(facts.get("locations")),
            "occupancy_type":      bool(facts.get("occupancy_type")),
            "construction_type":   bool(facts.get("construction_type")),
            "building_or_bpp_value": bool(
                facts.get("property_building_value") or facts.get("property_bpp_value")
            ),
        }
        missing_min = [k for k, v in min_cope.items() if not v]
        if missing_min:
            hard.append(
                "Property Minimum Viable COPE incomplete — missing: "
                + ", ".join(missing_min)
            )
        else:
            # ── Carrier-Grade COPE (soft warning, caps SQS at 85) ────────────
            carrier_cope = {
                "year_built":             bool(facts.get("year_built")),
                "roof_year":              bool(facts.get("roof_year")),
                "sprinkler_system":       bool(facts.get("sprinkler_system")),
                "fire_protection_class":  bool(facts.get("fire_protection_class")),
                "valuation_method":       bool(facts.get("valuation_method")),
                "coinsurance_percentage": bool(facts.get("coinsurance_percentage")),
            }
            missing_carrier = [k for k, v in carrier_cope.items() if not v]
            if missing_carrier:
                soft.append(
                    "Carrier-Grade COPE incomplete — SQS will be capped at 85. Missing: "
                    + ", ".join(missing_carrier)
                )

    if flags.get("has_workers_comp") and not facts.get("wc_payroll") and not facts.get("total_payroll"):
        soft.append("Workers Comp detected but payroll is missing")

    if flags.get("has_general_liability") and not facts.get("total_revenue") and not facts.get("total_payroll"):
        soft.append("GL coverage detected but no revenue or payroll found")

    logger.info(f"Stops — hard: {len(hard)}, soft: {len(soft)}")
    return hard, soft


# ══════════════════════════════════════════════════════════════════
#  FIX #3 — 2-STAGE FORM MATCHING (ACORD 25 now works)
# ══════════════════════════════════════════════════════════════════
def stage1_filter(flags: dict, all_forms: List[dict]) -> List[dict]:
    active     = {k for k, v in flags.items() if v}
    candidates = []
    seen       = set()

    for form in all_forms:
        fid = form["form_id"]
        if fid in seen:
            continue
        if form.get("always_include"):
            candidates.append(form)
            seen.add(fid)
            continue
        form_flags = set(form.get("matching_flags", []))
        if form_flags & active:
            candidates.append(form)
            seen.add(fid)

    logger.info(f"Stage 1: {len(all_forms)} → {len(candidates)} candidates "
                f"(active flags: {active})")
    return candidates


def stage2_ai_match(facts: dict, flags: dict, candidates: List[dict]) -> List[dict]:
    slim = [
        {
            "form_id": f["form_id"],
            "form_name": f["form_name"],
            "description": f.get("description", ""),
            "matching_keywords": f.get("matching_keywords", []),
        }
        for f in candidates
    ]

    prompt = (
        "You are an insurance form matching expert.\n"
        "Rank these candidate forms by how well they match the document data.\n\n"
        f"Facts: {json.dumps(facts, indent=2)}\n"
        f"Flags: {json.dumps(flags, indent=2)}\n"
        f"Candidates: {json.dumps(slim, indent=2)}\n\n"
        "RULES:\n"
        "- Return ONLY a raw JSON array, no other text before or after\n"
        "- Confidence 0.0 to 1.0, order descending\n"
        "- Always include ACORD_125 for commercial policies\n"
        "- Include ACORD_25 if has_certificate_request=true or is_certificate_doc=true\n"
        "- Only include forms that genuinely match\n\n"
        '[{"form_id":"ACORD_XXX","form_name":"...","confidence":0.95,"reason":"one sentence"}]'
    )

    try:
        r = client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[{"role": "user", "content": prompt}],
            temperature=0
        )
        raw = (r.choices[0].message.content or "").strip()
        logger.info("=" * 60)
        logger.info("FORM MATCHING (stage 2 AI)")
        logger.info(raw)
        logger.info("=" * 60)

        if raw.startswith("```"):
            raw = raw.replace("```json", "").replace("```", "").strip()
        s, e = raw.find("["), raw.rfind("]")
        if s == -1 or e == -1:
            raise ValueError("No JSON array in AI response")
        recs = json.loads(raw[s:e+1])
        if not isinstance(recs, list):
            recs = []

        # Always guarantee ACORD_125 for non-cert-only docs
        is_cert_only = flags.get("is_certificate_doc") and not flags.get("is_commercial_policy")
        if not is_cert_only and not any(r.get("form_id") == "ACORD_125" for r in recs):
            a125 = next((f for f in candidates if f["form_id"] == "ACORD_125"), None)
            if a125:
                recs.append({
                    "form_id": "ACORD_125",
                    "form_name": a125["form_name"],
                    "confidence": 0.88,
                    "reason": "Always required for commercial submissions",
                })

        recs.sort(key=lambda x: x.get("confidence", 0), reverse=True)
        for rec in recs:
            logger.info(f"  {rec['form_id']}: {rec.get('confidence', 0)*100:.0f}%")
        return recs

    except Exception as ex:
        logger.error(f"Stage 2 error: {ex}")
        return [{
            "form_id": "ACORD_125",
            "form_name": "ACORD 125 - Commercial Insurance Application",
            "confidence": 0.85,
            "reason": "Default — always required for commercial submissions",
        }]


def match_forms(facts: dict, flags: dict, all_forms: List[dict]) -> List[dict]:
    candidates = stage1_filter(flags, all_forms)
    if not candidates:
        candidates = all_forms  # fallback: let AI pick from everything
    return stage2_ai_match(facts, flags, candidates)


# ══════════════════════════════════════════════════════════════════
#  CROSS-FORM VALIDATION
# ══════════════════════════════════════════════════════════════════
def cross_validate(facts: dict, flags: dict, selected_form_ids: List[str]) -> List[dict]:
    issues = []

    def _num(s):
        if not s:
            return None
        try:
            return float(str(s).replace(",", "").replace("$", "").strip())
        except Exception:
            return None

    wc_pay  = _num(facts.get("wc_payroll"))
    tot_pay = _num(facts.get("total_payroll"))
    if wc_pay and tot_pay and abs(wc_pay - tot_pay) / max(tot_pay, 1) > 0.20:
        issues.append({"type": "warning",
            "message": f"WC payroll (${wc_pay:,.0f}) differs from total payroll (${tot_pay:,.0f}) by >20%"})

    if "ACORD_131" in selected_form_ids and not facts.get("gl_limits"):
        issues.append({"type": "hard_stop",
            "message": "Umbrella selected but GL limits missing — underlying coverage required"})

    if "ACORD_140" in selected_form_ids and not facts.get("locations"):
        issues.append({"type": "hard_stop",
            "message": "ACORD 140 selected but no property locations found"})

    if "ACORD_141" in selected_form_ids:
        locs = facts.get("locations", [])
        if isinstance(locs, list) and len(locs) < 2:
            issues.append({"type": "warning",
                "message": "ACORD 141 typically requires multiple locations"})

    if flags.get("has_general_liability") and "ACORD_126" not in selected_form_ids:
        issues.append({"type": "warning",
            "message": "GL coverage detected — consider also selecting ACORD 126"})

    # GL class code checks
    if "ACORD_126" in selected_form_ids:
        gl_codes = facts.get("gl_class_codes", [])
        ops      = (facts.get("operations_description") or "").lower()
        if not gl_codes:
            issues.append({"type": "warning",
                "message": "GL class codes not found — required for ACORD 126 rating"})
        elif ops:
            contractor_codes = {"91342", "91583", "96053", "97447", "99003"}
            has_contractor_code = any(str(c) in contractor_codes for c in gl_codes)
            is_contractor_ops   = any(w in ops for w in
                ["contractor", "construction", "install", "renovate", "build"])
            if has_contractor_code and not is_contractor_ops:
                issues.append({"type": "warning",
                    "message": "GL class codes suggest contractor exposure "
                               "but operations description does not mention contracting — "
                               "consider adding ACORD 186"})

    # Location count reconciliation
    if "ACORD_140" in selected_form_ids or "ACORD_141" in selected_form_ids:
        locs   = facts.get("locations", [])
        n_locs = len(locs) if isinstance(locs, list) else 0
        if n_locs > 1 and "ACORD_141" not in selected_form_ids:
            issues.append({"type": "warning",
                "message": f"{n_locs} locations detected — consider adding "
                            "ACORD 141 Property Schedule for multi-location coverage"})

    logger.info(f"Cross-validation: {len(issues)} issues")
    return issues


# ══════════════════════════════════════════════════════════════════
#  6-COMPONENT SQS
# ══════════════════════════════════════════════════════════════════
def calculate_sqs(facts, flags, mapped_data, form_schema,
                  selected_form_ids, hard_stops, soft_stops, tier2_score) -> dict:
    breakdown       = {}
    issues          = []
    recommendations = []

    # Certificate-only workflows score structural completeness differently
    # Cert-mode: treat as cert if the SELECTED form is ACORD 25, regardless of commercial flag
    is_cert_only = (
        flags.get("is_certificate_doc") or
        (len(selected_form_ids) == 1 and selected_form_ids[0] == "ACORD_25")
    )
    if is_cert_only:
        # ACORD 25 cert: structural completeness based on cert fields present
        cert_checks = [
            bool(facts.get("applicant_name") or facts.get("certificate_holder")),
            bool(facts.get("effective_date")),
            bool(facts.get("policy_number")),
            bool(facts.get("gl_limits") or facts.get("gl_aggregate")),
        ]
        struct = int(sum(cert_checks) / len(cert_checks) * 100)
    else:
        required_present = "ACORD_125" in selected_form_ids
        line_expected = sum([
            flags.get("has_general_liability", False),
            flags.get("has_property_coverage", False),
            flags.get("has_auto_coverage", False),
            flags.get("has_workers_comp", False),
        ])
        line_selected = sum([
            "ACORD_126" in selected_form_ids and flags.get("has_general_liability", False),
            ("ACORD_140" in selected_form_ids or "ACORD_141" in selected_form_ids) and flags.get("has_property_coverage", False),
            "ACORD_127" in selected_form_ids and flags.get("has_auto_coverage", False),
            "ACORD_130" in selected_form_ids and flags.get("has_workers_comp", False),
        ])
        struct = 0
        if required_present:
            struct = 50 + (int((line_selected / line_expected) * 50) if line_expected > 0 else 50)
    breakdown["structural_completeness"] = struct

    exp_checks = [
        bool(facts.get("total_revenue") or facts.get("total_payroll")),
        bool(facts.get("operations_description")),
        bool(facts.get("num_employees")),
        not (flags.get("has_workers_comp") and
             not facts.get("wc_payroll") and not facts.get("total_payroll")),
    ]
    breakdown["exposure_consistency"] = int(sum(exp_checks) / len(exp_checks) * 100)

    if flags.get("has_property_coverage"):
        # Tier 1 — Minimum Viable COPE (hard stop → component score = 0)
        min_cope = [
            bool(facts.get("locations")),
            bool(facts.get("occupancy_type")),
            bool(facts.get("construction_type")),
            bool(facts.get("property_building_value") or facts.get("property_bpp_value")),
        ]
        if not all(min_cope):
            prop = 0
            issues.append("Minimum Viable COPE incomplete — property submission blocked")
            recommendations.append(
                "Required: street address, occupancy type, construction type, and building/BPP value"
            )
        else:
            # Tier 2 — Carrier-Grade COPE (soft cap at 85 if incomplete)
            carrier_cope = [
                bool(facts.get("year_built")),
                bool(facts.get("roof_year")),
                bool(facts.get("sprinkler_system")),
                bool(facts.get("fire_protection_class")),
                bool(facts.get("valuation_method")),
                bool(facts.get("coinsurance_percentage")),
            ]
            carrier_score = int(sum(carrier_cope) / len(carrier_cope) * 100)
            # Min viable = ~60 baseline; each carrier field adds up to 40 pts
            prop = int(60 + (carrier_score * 0.40))
            if carrier_score < 100:
                missing_c = [f for f, v in zip(
                    ["year_built","roof_year","sprinkler_system",
                     "fire_protection_class","valuation_method","coinsurance_percentage"],
                    carrier_cope) if not v]
                if missing_c:
                    recommendations.append(
                        "For Carrier-Grade COPE (SQS 90+) add: " + ", ".join(missing_c)
                    )
    else:
        prop = 100
    breakdown["property_integrity"] = prop

    has_loss = facts.get("num_claims") or flags.get("has_loss_history")
    breakdown["loss_history_alignment"] = 80 if has_loss else 50

    if flags.get("has_umbrella"):
        umb = 100 if (facts.get("gl_limits") or facts.get("auto_liability_limit")) else 0
    else:
        umb = 100
    breakdown["umbrella_limit_adequacy"] = umb

    breakdown["narrative_quality"] = min(tier2_score, 100)

    weights = {
        "structural_completeness": 0.25, "exposure_consistency": 0.25,
        "property_integrity": 0.15,      "loss_history_alignment": 0.15,
        "umbrella_limit_adequacy": 0.10, "narrative_quality": 0.10,
    }
    raw_score = int(sum(breakdown[k] * w for k, w in weights.items()))

    if hard_stops or prop == 0 or umb == 0:
        raw_score = min(raw_score, 60)
    elif soft_stops:
        raw_score = min(raw_score, 85)

    if raw_score >= 90:   tier, tc = "Carrier-Ready",  "green"
    elif raw_score >= 75: tier, tc = "Review-Ready",   "yellow"
    elif raw_score >= 60: tier, tc = "At-Risk",        "orange"
    else:                 tier, tc = "Decline-Prone",  "red"

    sorted_c     = sorted(breakdown.items(), key=lambda x: x[1])
    risk_drivers = [{"component": k.replace("_", " ").title(), "score": v}
                    for k, v in sorted_c[:3] if v < 90]

    logger.info(f"SQS: {raw_score} ({tier})")
    return {
        "sqs_score": raw_score, "tier": tier, "tier_color": tc,
        "breakdown": breakdown, "risk_drivers": risk_drivers,
        "issues": issues, "recommendations": recommendations,
        "grade": ("A" if raw_score >= 90 else "B" if raw_score >= 80 else
                  "C" if raw_score >= 70 else "D" if raw_score >= 60 else "F"),
    }


# ══════════════════════════════════════════════════════════════════
#  FIX #2 — FORM SCHEMA EXTRACTION (warns on flat PDFs)
# ══════════════════════════════════════════════════════════════════
def _collect_fields_pikepdf(arr, results: dict):
    """Recursively walk AcroForm /Fields + /Kids to collect all leaf field names."""
    for item in arr:
        try:
            t    = item.get("/T", None)
            kids = item.get("/Kids", None)
            ft   = str(item.get("/FT", ""))
            tu   = str(item.get("/TU", ""))[:80]   # tooltip = human label
            if t:
                name = str(t)
                results[name] = {"ft": ft, "tu": tu}
            if kids:
                _collect_fields_pikepdf(kids, results)
        except Exception:
            pass


def extract_form_schema(path: str) -> dict:
    """
    Returns {field_name: {ft, tu}} for every named field in the PDF.
    Uses pikepdf which correctly walks parent/child AcroForm hierarchies
    that pdfrw misses entirely.
    """
    if not os.path.exists(path):
        logger.error(f"Template not found: {path}")
        return {}
    try:
        pdf = pikepdf.open(path)
        if "/AcroForm" not in pdf.Root:
            logger.warning(f"No AcroForm — flat/scanned PDF: {os.path.basename(path)}")
            pdf.close()
            return {}
        fields_arr = pdf.Root["/AcroForm"]["/Fields"]
        schema = {}
        _collect_fields_pikepdf(fields_arr, schema)
        pdf.close()
        if len(schema) == 0:
            logger.warning(f"AcroForm present but 0 named fields: {os.path.basename(path)}")
        else:
            logger.info(f"Schema: {len(schema)} fields from {os.path.basename(path)}")
            logger.info(f"Sample fields: {list(schema.keys())[:8]}")
        return schema
    except Exception as ex:
        logger.error(f"extract_form_schema error: {ex}")
        return {}


# ══════════════════════════════════════════════════════════════════
#  FIX #2 — AI MAPPING (richer prompt, handles cryptic field names)
# ══════════════════════════════════════════════════════════════════
_ACORD_FIELD_RULES = [
    # Producer / Agency
    ("Producer_FullName",                    "producer_name"),
    ("Producer_CustomerIdentifier",          "producer_name"),
    ("Producer_ContactPerson_FullName",      "contact_name"),
    ("Producer_ContactPerson_Phone",         "contact_phone"),
    ("Producer_ContactPerson_Email",         "contact_email"),
    ("Producer_MailingAddress_LineOne",      "_addr_line1"),
    ("Producer_MailingAddress_LineTwo",      "_addr_line2"),
    ("Producer_MailingAddress_CityName",     "_addr_city"),
    ("Producer_MailingAddress_StateOrProv",  "_addr_state"),
    ("Producer_MailingAddress_PostalCode",   "_addr_zip"),
    # Named Insured
    ("NamedInsured_FullName",                "applicant_name"),
    ("NamedInsured_MailingAddress_LineOne",  "_addr_line1"),
    ("NamedInsured_MailingAddress_LineTwo",  "_addr_line2"),
    ("NamedInsured_MailingAddress_CityName", "_addr_city"),
    ("NamedInsured_MailingAddress_StateOrProv", "_addr_state"),
    ("NamedInsured_MailingAddress_PostalCode",  "_addr_zip"),
    # Policy
    ("Policy_PolicyNumberIdentifier",        "policy_number"),
    ("Policy_EffectiveDate",                 "effective_date"),
    ("Policy_ExpirationDate",                "expiration_date"),
    ("Form_CompletionDate",                  "effective_date"),
    # Insurer
    ("Insurer_FullName",                     "prior_carrier"),
    ("Insurer_NAICCode",                     None),
    # GL
    ("GeneralLiability_EachOccurrence",      "gl_each_occurrence"),
    ("GeneralLiability_GeneralAggregate",    "gl_aggregate"),
    ("GeneralLiability_Aggregate",           "gl_aggregate"),
    ("GeneralLiability_PersonalInjury",      "gl_limits"),
    ("GeneralAggregate",                     "gl_aggregate"),
    ("EachOccurrence",                       "gl_each_occurrence"),
    # Property / COPE
    ("CommercialStructure_PhysicalAddress_LineOne",        "_loc_line1"),
    ("CommercialStructure_PhysicalAddress_LineTwo",        "_loc_line2"),
    ("CommercialStructure_PhysicalAddress_CityName",       "_loc_city"),
    ("CommercialStructure_PhysicalAddress_StateOrProv",    "_loc_state"),
    ("CommercialStructure_PhysicalAddress_PostalCode",     "_loc_zip"),
    ("CommercialProperty_Premises_LimitAmount",            "property_building_value"),
    ("CommercialProperty_Premises_CoinsurancePercent",     "coinsurance_percentage"),
    ("CommercialProperty_Premises_ValuationCode",          "valuation_method"),
    ("CommercialStructure_Construction_TypeCode",          "construction_type"),
    ("CommercialStructure_YearBuilt",                      "year_built"),
    ("CommercialStructure_Roof_Year",                      "roof_year"),
    ("CommercialStructure_Roof",                           "roof_year"),
    ("CommercialStructure_Sprinkler",                      "sprinkler_system"),
    ("CommercialStructure_FireProtection",                 "fire_protection_class"),
    ("CommercialStructure_Occupancy",                      "occupancy_type"),
    ("CommercialStructure_NumberOfStories",                None),
    # Cert holder
    ("CertificateHolder_FullName",                         "certificate_holder"),
    ("CertificateHolder_MailingAddress_LineOne",           "_cert_line1"),
    ("CertificateHolder_MailingAddress_CityName",          "_cert_city"),
    ("CertificateHolder_MailingAddress_StateOrProv",       "_cert_state"),
    ("CertificateHolder_MailingAddress_PostalCode",        "_cert_zip"),
    # Auto
    ("AutoLiability_CombinedSingleLimit",                  "auto_liability_limit"),
    ("AutoLiability",                                      "auto_liability_limit"),
    # WC
    ("WorkersCompensation_Payroll",                        "wc_payroll"),
    ("WorkersCompensation_EachAccident",                   None),
    # Umbrella
    ("Umbrella_EachOccurrence",                            "umbrella_limit"),
    ("UmbrellaLiab_EachOccurrence",                        "umbrella_limit"),
]


def _parse_address(addr: str):
    """Split 'Line1, City, ST ZIP' into components."""
    if not addr:
        return {}
    parts  = [p.strip() for p in addr.split(",")]
    result = {}
    if len(parts) >= 1: result["line1"]  = parts[0]
    if len(parts) >= 2: result["line2"]  = ""
    if len(parts) >= 3:
        last = parts[-1].strip().split()
        if len(last) >= 2:
            result["state"] = last[-2]
            result["zip"]   = last[-1]
            result["city"]  = parts[-2]
        else:
            result["city"]  = parts[-2]
    return result


def _resolve_special(special_key: str, facts: dict, prefix: str) -> str:
    """Resolve _addr_*, _loc_*, _cert_* tokens to actual values."""
    if prefix == "_addr":
        raw = facts.get("mailing_address", "")
    elif prefix == "_loc":
        locs = facts.get("locations", [])
        raw  = locs[0] if isinstance(locs, list) and locs else facts.get("mailing_address", "")
    elif prefix == "_cert":
        raw  = facts.get("certificate_holder", "") or facts.get("mailing_address", "")
    else:
        return ""

    parsed = _parse_address(raw)
    suffix = special_key.split("_")[-1]  # line1, line2, city, state, zip
    return parsed.get(suffix, "") or ""


def _deterministic_map(field_name: str, facts: dict) -> str:
    """Return mapped value using rule table. Returns None if no rule matches."""
    for pattern, fact_key in _ACORD_FIELD_RULES:
        if pattern in field_name:
            if fact_key is None:
                return None  # explicitly unmapped
            if fact_key.startswith("_"):
                prefix = "_" + fact_key.split("_")[1]
                return _resolve_special(fact_key, facts, prefix) or None
            val = facts.get(fact_key)
            if isinstance(val, list):
                return str(val[0]) if val else None
            return str(val) if val is not None else None
    return "UNMATCHED"  # sentinel — send to AI


def map_facts_to_form(facts: dict, schema: dict) -> dict:
    if not schema:
        logger.warning("Schema empty — skipping mapping (flat/scanned PDF)")
        return {}

    schema_keys = list(schema.keys())
    mapped      = {}
    unmatched   = {}

    # ── Pass 1: deterministic rules ──────────────────────────────
    for field in schema_keys:
        result = _deterministic_map(field, facts)
        if result == "UNMATCHED":
            unmatched[field] = schema[field]
        else:
            mapped[field] = result

    det_filled = sum(1 for v in mapped.values() if v is not None and str(v).strip())
    logger.info(f"Deterministic map: {det_filled}/{len(schema_keys)} fields filled, "
                f"{len(unmatched)} sent to AI")

    # ── Pass 2: AI for remaining fields ──────────────────────────
    if unmatched:
        BATCH = 40
        unmatched_keys  = list(unmatched.keys())
        ai_mapped: dict = {}

        for batch_start in range(0, len(unmatched_keys), BATCH):
            batch_keys  = unmatched_keys[batch_start:batch_start + BATCH]
            batch_hints = []
            for k in batch_keys:
                info = unmatched[k] if isinstance(unmatched[k], dict) else {}
                tu   = info.get("tu", "")[:60] if info else ""
                batch_hints.append(f"{k}" + (f"  # {tu}" if tu else ""))

            prompt = (
                "Map these PDF form field names to the insurance facts below. "
                "Return ONLY a JSON object. Use null if no match. Do not fabricate.\n\n"
                f"Facts: {json.dumps(facts, indent=2)}\n\n"
                f"Fields to map: {json.dumps(batch_hints)}\n\n"
                "Output (use exact field names as keys):"
            )
            try:
                r = client.chat.completions.create(
                    model="llama-3.1-8b-instant",
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0
                )
                raw = (r.choices[0].message.content or "").strip()
                if raw.startswith("```"):
                    raw = raw.replace("```json","").replace("```","").strip()
                s, e = raw.find("{"), raw.rfind("}")
                if s != -1 and e != -1:
                    ai_result = json.loads(raw[s:e+1])
                    ai_mapped.update(ai_result)
            except Exception as ex:
                logger.warning(f"AI batch {batch_start//BATCH + 1} failed: {ex}")

        mapped.update(ai_mapped)

    total_filled = sum(1 for v in mapped.values()
                       if v is not None and str(v).strip() not in ("", "null", "None"))
    logger.info(f"Final mapped: {total_filled}/{len(schema_keys)} fields with values")
    return mapped


# ══════════════════════════════════════════════════════════════════
#  PDF FILLING
# ══════════════════════════════════════════════════════════════════
def _fill_fields_pikepdf(arr, data: dict, counter: list):
    """Recursively walk fields and write values to leaf nodes."""
    for item in arr:
        try:
            t    = item.get("/T", None)
            kids = item.get("/Kids", None)
            if t:
                name = str(t)
                val  = data.get(name)
                if val is not None and str(val).strip() not in ("", "null", "None"):
                    item["/V"] = pikepdf.String(str(val))
                    if "/AP" in item:
                        del item["/AP"]
                    counter[0] += 1
            if kids:
                _fill_fields_pikepdf(kids, data, counter)
        except Exception:
            pass


def fill_pdf(template_path: str, data: dict) -> bytes:
    """
    Fill PDF form fields using pikepdf.
    Handles both flat (page-annotation) and hierarchical (AcroForm/Kids) field structures.
    Falls back gracefully for flat/scanned PDFs.
    """
    try:
        pdf = pikepdf.open(template_path)

        if "/AcroForm" in pdf.Root:
            acro = pdf.Root["/AcroForm"]
            acro["/NeedAppearances"] = pikepdf.Boolean(True)

            fields_arr = acro.get("/Fields", [])
            counter    = [0]
            _fill_fields_pikepdf(fields_arr, data, counter)
            logger.info(f"fill_pdf (pikepdf): wrote {counter[0]} field values")
        else:
            logger.warning("fill_pdf: no AcroForm — returning original PDF bytes")

        buf = io.BytesIO()
        pdf.save(buf)
        pdf.close()
        buf.seek(0)
        return buf.getvalue()

    except Exception as ex:
        logger.error(f"fill_pdf error: {ex}")
        with open(template_path, "rb") as f:
            return f.read()


# ══════════════════════════════════════════════════════════════════
#  API ENDPOINTS
# ══════════════════════════════════════════════════════════════════
@app.get("/")
def home():
    return {"message": "Acordly API v4.0", "status": "operational"}

@app.get("/api/health")
def health():
    return {"status": "healthy", "forms": len(load_all_forms()), "sessions": len(_sessions)}


@app.post("/api/upload-declaration")
async def upload_declaration(files: List[UploadFile] = File(...)):
    try:
        processed_docs = []
        for f in files:
            path = os.path.join(UPLOAD_DIR, f.filename)
            with open(path, "wb") as fp:
                fp.write(await f.read())

            # extract_text() now handles OCR fallback internally
            text = extract_text(path)

            if len(text) < 30:
                logger.warning(f"Skipping {f.filename} — insufficient text even after OCR")
                continue
            doc_type  = identify_doc_type(text)
            extracted = extract_facts(text)
            processed_docs.append({
                "filename": f.filename, "path": path, "doc_type": doc_type,
                "text": text, "facts": extracted.get("facts", {}),
                "flags": extracted.get("flags", {}),
            })
            logger.info(f"Processed: {f.filename} → {doc_type}")

        if not processed_docs:
            raise HTTPException(400, "No readable text found in uploaded files")

        primary                   = select_primary_truth(processed_docs)
        merged_facts, merged_flags = merge_facts(processed_docs, primary)

        tier1_ok, tier1_missing   = check_tier1(merged_facts, merged_flags)
        if not tier1_ok:
            return JSONResponse({
                "success": False, "gate": "tier1_fail",
                "message": "Submission missing required fields for ACORD 125",
                "missing_fields": tier1_missing, "flags": merged_flags,
            })

        tier2_score, tier2_missing = check_tier2(merged_facts)
        hard_stops, soft_stops     = evaluate_stops(merged_facts, merged_flags)
        all_forms                  = load_all_forms()
        recommendations            = match_forms(merged_facts, merged_flags, all_forms)
        doc_summary = [
            {"filename": d["filename"], "doc_type": d["doc_type"],
             "is_primary": d["filename"] == primary["filename"]}
            for d in processed_docs
        ]
        sid = new_session({
            "docs": processed_docs, "primary_doc": primary["filename"],
            "facts": merged_facts, "flags": merged_flags,
            "tier2_score": tier2_score, "tier2_missing": tier2_missing,
            "hard_stops": hard_stops, "soft_stops": soft_stops,
            "all_forms": all_forms, "recommendations": recommendations,
        })
        return JSONResponse({
            "success": True, "session_id": sid,
            "doc_summary": doc_summary, "primary_doc": primary["filename"],
            "flags": merged_flags, "tier2_score": tier2_score,
            "tier2_missing": tier2_missing, "hard_stops": hard_stops,
            "soft_stops": soft_stops, "recommendations": recommendations,
        })

    except Exception as ex:
        logger.error(f"Upload error: {ex}")
        raise HTTPException(500, str(ex))


@app.post("/api/select-form")
async def select_form(req: FormSelectionRequest):
    try:
        session   = get_session(req.session_id)
        form_meta = next((f for f in session["all_forms"]
                          if f["form_id"] == req.selected_form_id), None)
        if not form_meta:
            raise HTTPException(404, "Form not found in database")

        tpl = os.path.join(TEMPLATE_DIR, form_meta["template_file"])
        if not os.path.exists(tpl):
            raise HTTPException(404, f"PDF template not found: {form_meta['template_file']}")

        schema       = extract_form_schema(tpl)
        mapped_data  = map_facts_to_form(session["facts"], schema)
        selected_ids = session.get("selected_form_ids", []) + [req.selected_form_id]
        cross_issues = cross_validate(session["facts"], session["flags"], selected_ids)
        sqs = calculate_sqs(
            facts=session["facts"], flags=session["flags"],
            mapped_data=mapped_data, form_schema=schema,
            selected_form_ids=selected_ids,
            hard_stops=session.get("hard_stops", []),
            soft_stops=session.get("soft_stops", []),
            tier2_score=session.get("tier2_score", 50),
        )
        pdf_bytes = fill_pdf(tpl, mapped_data)

        upd_session(req.session_id, {
            "selected_form": form_meta, "selected_form_ids": selected_ids,
            "template_path": tpl, "form_schema": schema,
            "mapped_data": mapped_data, "sqs": sqs,
            "cross_issues": cross_issues, "current_pdf": pdf_bytes,
        })
        return JSONResponse({
            "success": True, "form": form_meta, "sqs": sqs,
            "cross_issues": cross_issues,
            "fields_mapped": sum(1 for v in mapped_data.values() if v is not None),
            "schema_size": len(schema),
        })

    except Exception as ex:
        logger.error(f"Select-form error: {ex}")
        raise HTTPException(500, str(ex))


@app.get("/api/get-pdf/{session_id}")
async def get_pdf(session_id: str):
    session = get_session(session_id)
    if "current_pdf" not in session:
        raise HTTPException(400, "No PDF available")
    return StreamingResponse(
        io.BytesIO(session["current_pdf"]),
        media_type="application/pdf",
        headers={"Content-Disposition": "inline; filename=preview.pdf"},
    )


@app.post("/api/update-pdf")
async def update_pdf(req: PDFUpdateRequest):
    try:
        session   = get_session(req.session_id)
        mapped    = {**session.get("mapped_data", {}), **req.field_updates}
        pdf_bytes = fill_pdf(session["template_path"], mapped)
        sqs = calculate_sqs(
            facts=session["facts"], flags=session["flags"],
            mapped_data=mapped, form_schema=session["form_schema"],
            selected_form_ids=session.get("selected_form_ids", []),
            hard_stops=session.get("hard_stops", []),
            soft_stops=session.get("soft_stops", []),
            tier2_score=session.get("tier2_score", 50),
        )
        upd_session(req.session_id, {"mapped_data": mapped, "current_pdf": pdf_bytes, "sqs": sqs})
        return JSONResponse({"success": True, "sqs": sqs})
    except Exception as ex:
        logger.error(f"Update-pdf error: {ex}")
        raise HTTPException(500, str(ex))


@app.get("/api/download-pdf/{session_id}")
async def download_pdf(session_id: str):
    session   = get_session(session_id)
    if "current_pdf" not in session:
        raise HTTPException(400, "No PDF available")
    fname     = session["selected_form"]["form_id"] + "_FILLED.pdf"
    pdf_bytes = session["current_pdf"]
    return Response(
        content=pdf_bytes,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": "attachment; filename=" + fname,
            "Content-Length": str(len(pdf_bytes)),
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
        },
    )

@app.post("/api/send-to-epic/{session_id}")
def send_to_epic(session_id: str):
    session = get_session(session_id)

    if "current_pdf" not in session:
        raise HTTPException(400, "No PDF available to send")

    pdf_bytes      = session["current_pdf"]
    facts          = session.get("facts", {})
    mapped_data    = session.get("mapped_data", {})  # ← filled ACORD 126 fields
    selected_form  = session.get("selected_form", {})
    form_id        = selected_form.get("form_id", "UNKNOWN")
    form_name      = selected_form.get("form_name", "ACORD Form")

    # ── Data priority: mapped_data (filled form) > facts (extracted) > fallback ──
    def get_val(*keys):
        """Try multiple keys from mapped_data first, then facts"""
        for k in keys:
            v = mapped_data.get(k) or facts.get(k)
            if v and str(v).strip() not in ("", "null", "None"):
                return str(v).strip()
        return None

    applicant_name = get_val(
        "NamedInsured_FullName", "applicant_name", "Producer_FullName"
    ) or "Unknown Applicant"

    email = get_val(
        "Producer_ContactPerson_Email", "contact_email"
    ) or "noreply@acordly.ai"

    policy_number = get_val(
        "Policy_PolicyNumberIdentifier", "policy_number"
    ) or ""

    effective_date = get_val(
        "Policy_EffectiveDate", "effective_date"
    ) or ""

    description = (
        f"{form_name} submitted via Acordly | "
        f"Policy: {policy_number} | "
        f"Effective: {effective_date} | "
        f"Form ID: {form_id}"
    )

    logger.info(f"send_to_epic → applicant='{applicant_name}' email='{email}' form='{form_id}'")

    def extract_id(resp: dict):
        if not isinstance(resp, dict):
            return None
        for v in resp.values():
            if isinstance(v, (int, str)) and v:
                return v
            if isinstance(v, dict):
                result = extract_id(v)
                if result is not None:
                    return result
        return None

    try:
        # 1. Create Client
        client_resp = create_client(applicant_name)
        logger.info(f"create_client response: {client_resp}")
        client_id = extract_id(client_resp)
        if not client_id:
            raise HTTPException(500, f"client_id not found: {client_resp}")
        logger.info(f"✓ client_id = {client_id}")

        # 2. Create Contact
        contact_resp = create_contact(client_id, email)
        logger.info(f"create_contact response: {contact_resp}")

        # 3. Create Opportunity
        opp_resp = create_opportunity(client_id)
        logger.info(f"create_opportunity response: {opp_resp}")
        opp_id = extract_id(opp_resp)
        if not opp_id:
            raise HTTPException(500, f"opportunity_id not found: {opp_resp}")
        logger.info(f"✓ opportunity_id = {opp_id}")

        # 4. Create Activity — description mein form details
        activity_resp = create_activity(opp_id, description)
        logger.info(f"create_activity response: {activity_resp}")
        activity_id = extract_id(activity_resp)
        if not activity_id:
            raise HTTPException(500, f"activity_id not found: {activity_resp}")
        logger.info(f"✓ activity_id = {activity_id}")

        # 5. Upload filled ACORD PDF
        upload_resp = upload_document(activity_id, pdf_bytes)
        logger.info(f"upload_document response: {upload_resp}")

        return {
            "success":        True,
            "form_id":        form_id,
            "form_name":      form_name,
            "applicant_name": applicant_name,
            "client_id":      client_id,
            "opportunity_id": opp_id,
            "activity_id":    activity_id,
            "upload":         upload_resp,
        }

    except HTTPException:
        raise
    except Exception as ex:
        logger.error(f"send_to_epic error: {ex}")
        raise HTTPException(500, str(ex))
from services.epic_auth import get_epic_token
import requests as req

@app.get("/test-epic/clients")
def test_clients():
    token = get_epic_token()
    r = req.get("https://api.mock.myappliedproducts.com/sdk/v1/clients", 
                headers={"Authorization": f"Bearer {token}"}, timeout=20)
    return r.json()

@app.get("/test-epic/opportunities")
def test_opportunities():
    token = get_epic_token()
    r = req.get("https://api.mock.myappliedproducts.com/sdk/v1/opportunities",
                headers={"Authorization": f"Bearer {token}"}, timeout=20)
    return r.json()

@app.get("/test-epic/activities")
def test_activities():
    token = get_epic_token()
    r = req.get("https://api.mock.myappliedproducts.com/sdk/v1/activities",
                headers={"Authorization": f"Bearer {token}"}, timeout=20)
    return r.json()

@app.get("/test-epic/attachments")
def test_attachments():
    token = get_epic_token()
    r = req.get("https://api.mock.myappliedproducts.com/sdk/v1/attachments",
                headers={"Authorization": f"Bearer {token}"}, timeout=20)
    return r.json()