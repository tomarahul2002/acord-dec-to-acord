"""
Acordly API v12.1
=================
✅ PostgreSQL (psycopg2) — ALL state persisted, including processing sessions
✅ OCR: EasyOCR (no system deps) | Google Vision | AWS Textract
✅ Backend single source of truth — field_state, on-demand PDF regen
✅ Processing sessions in PostgreSQL JSONB — survives restarts, scales horizontally
✅ Bulk form generation + ZIP download
✅ Stripe 3-tier billing: Essentials ($129/mo or $99/mo annual) | Professional ($449/mo or $399/mo annual) | Enterprise (contact)
✅ Package-based limits with 5% silent soft buffer (packages_used incremented on paid downloads)
✅ Payment failure lifecycle: webhook-driven state machine (day 1/7/10/21/60)
✅ Email verification, Google OAuth, Forgot Password
✅ ACORD compliance: disclaimer at signup, license confirmation checkbox on download
✅ Cover page: AI narrative summary + machine-readable JSON block, prepended to ZIP bundle
"""

import os, json, io, logging, uuid, re, zipfile, secrets, random, textwrap
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

import bcrypt
import psycopg2
import psycopg2.extras
import pdfplumber
import pikepdf
from PIL import Image
from groq import Groq
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, HTTPException, Depends, Header, Request, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse, Response
from pydantic import BaseModel, EmailStr
from google.oauth2 import id_token
from google.auth.transport import requests as google_requests
import stripe

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

load_dotenv()

# ── OCR provider setup ──────────────────────────────────────────
# Set OCR_PROVIDER=easyocr (default, no system deps)
#                 =google  (production, best accuracy)
#                 =aws     (production, best for forms)
OCR_PROVIDER = os.getenv("OCR_PROVIDER", "easyocr").lower()

# Lazy-load easyocr reader (heavy, only init once)
_easyocr_reader = None
def _get_easyocr():
    global _easyocr_reader
    if _easyocr_reader is None:
        try:
            import easyocr
            _easyocr_reader = easyocr.Reader(['en'], gpu=False, verbose=False)
            logger.info("EasyOCR reader initialized")
        except Exception as ex:
            logger.error(f"EasyOCR init failed: {ex}")
    return _easyocr_reader

client = Groq(api_key=os.getenv("GROQ_API_KEY"))
stripe.api_key = os.getenv("STRIPE_SECRET_KEY", "")
STRIPE_WEBHOOK_SECRET = os.getenv("STRIPE_WEBHOOK_SECRET", "")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "tmp");    os.makedirs(UPLOAD_DIR, exist_ok=True)
TEMPLATE_DIR  = os.path.join(BASE_DIR, "templates")
FORMS_DB_DIR  = os.path.join(BASE_DIR, "forms_database")
FORMS_INDEX   = os.path.join(FORMS_DB_DIR, "forms_index.json")

DATABASE_URL    = os.getenv("DATABASE_URL", "")
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")

# ── Stripe pricing — 3 tiers ────────────────────────────────────────
# Essentials: $129/mo or $99/mo billed annually ($1188/yr)
# Professional: $449/mo or $399/mo billed annually ($4788/yr)
# Enterprise: contact sales (no self-service checkout)
STRIPE_CURRENCY = "usd"

PLANS = {
    "essentials": {
        "monthly":  {"amount": 12900,  "interval": "month", "packages": 100,  "overage_rate": 150},   # $129/mo, 100 pkgs, $1.50 overage
        "annual":   {"amount": 118800, "interval": "year",  "packages": 1200, "overage_rate": 150},   # $99/mo × 12 = $1188/yr
    },
    "professional": {
        "monthly":  {"amount": 44900,  "interval": "month", "packages": 400,  "overage_rate": 125},   # $449/mo, 400 pkgs, $1.25 overage
        "annual":   {"amount": 478800, "interval": "year",  "packages": 4800, "overage_rate": 125},   # $399/mo × 12 = $4788/yr
    },
}
# Soft buffer: 5% grace on top of package limit (silent — not shown to user)
SOFT_BUFFER_PCT = 0.05

# Legacy constant kept for backward compatibility
STRIPE_YEARLY_AMOUNT = 30000

app = FastAPI(title="Acordly API", version="12.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], allow_credentials=True,
    allow_methods=["*"], allow_headers=["*"],
)


# ══════════════════════════════════════════════════════════════════
#  POSTGRESQL DATABASE
# ══════════════════════════════════════════════════════════════════
def get_db():
    conn = psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)
    return conn


def init_db():
    conn = get_db()
    cur  = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id                            TEXT PRIMARY KEY,
            email                         TEXT UNIQUE NOT NULL,
            password_hash                 TEXT,
            full_name                     TEXT,
            organization_name             TEXT,
            auth_provider                 TEXT DEFAULT 'email',
            google_id                     TEXT UNIQUE,
            email_verified                INTEGER DEFAULT 0,
            verification_code             TEXT,
            verification_expires          TEXT,
            subscription_tier             TEXT DEFAULT 'free',
            stripe_customer_id            TEXT,
            stripe_subscription_id        TEXT,
            downloads_used                INTEGER DEFAULT 0,
            packages_used                 INTEGER DEFAULT 0,
            packages_limit                INTEGER DEFAULT 0,
            billing_cycle                 TEXT DEFAULT 'monthly',
            billing_period_start          TEXT,
            overage_rate                  INTEGER DEFAULT 0,
            payment_status                TEXT DEFAULT 'ok',
            payment_failed_at             TEXT,
            acord_disclaimer_accepted     INTEGER DEFAULT 0,
            acord_disclaimer_accepted_at  TEXT,
            acord_license_confirmed       INTEGER DEFAULT 0,
            acord_license_confirmed_at    TEXT,
            created_at                    TEXT,
            last_login                    TEXT
        )
    """)

    # Safe migration — add new columns to existing users table if not present
    for col, definition in [
        ("organization_name",            "TEXT"),
        ("acord_disclaimer_accepted",    "INTEGER DEFAULT 0"),
        ("acord_disclaimer_accepted_at", "TEXT"),
        ("acord_license_confirmed",      "INTEGER DEFAULT 0"),
        ("acord_license_confirmed_at",   "TEXT"),
        ("packages_used",                "INTEGER DEFAULT 0"),
        ("packages_limit",               "INTEGER DEFAULT 0"),
        ("billing_cycle",                "TEXT DEFAULT 'monthly'"),
        ("billing_period_start",         "TEXT"),
        ("overage_rate",                 "INTEGER DEFAULT 0"),
        ("payment_status",               "TEXT DEFAULT 'ok'"),
        ("payment_failed_at",            "TEXT"),
    ]:
        try:
            cur.execute(f"ALTER TABLE users ADD COLUMN {col} {definition}")
            conn.commit()
            logger.info(f"Migration: added column users.{col}")
        except Exception:
            conn.rollback()  # column already exists — ignore

    cur.execute("""
        CREATE TABLE IF NOT EXISTS sessions (
            id         TEXT PRIMARY KEY,
            user_id    TEXT NOT NULL,
            token      TEXT UNIQUE NOT NULL,
            expires_at TEXT NOT NULL,
            created_at TEXT
        )
    """)

    # Processing sessions — persisted in DB instead of in-memory dict
    # pdf_bytes stored separately (binary) to avoid huge JSONB payloads
    cur.execute("""
        CREATE TABLE IF NOT EXISTS processing_sessions (
            id         TEXT PRIMARY KEY,
            user_id    TEXT NOT NULL,
            data       JSONB NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)

    # Store pdf_bytes per form separately (binary, not in JSONB)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS session_pdf_bytes (
            session_id TEXT NOT NULL,
            form_id    TEXT NOT NULL,
            pdf_bytes  BYTEA NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (session_id, form_id)
        )
    """)

    # Pending signups — stored here until email verified, then moved to users table
    cur.execute("""
        CREATE TABLE IF NOT EXISTS pending_signups (
            id                            TEXT PRIMARY KEY,
            email                         TEXT UNIQUE NOT NULL,
            password_hash                 TEXT NOT NULL,
            full_name                     TEXT,
            organization_name             TEXT,
            verification_code             TEXT,
            verification_expires          TEXT,
            acord_disclaimer_accepted     INTEGER DEFAULT 0,
            acord_disclaimer_accepted_at  TEXT,
            created_at                    TEXT
        )
    """)

    # ACORD compliance audit log — keep detailed records for audits up to 3x/year
    cur.execute("""
        CREATE TABLE IF NOT EXISTS acord_audit_log (
            id                      TEXT PRIMARY KEY,
            user_id                 TEXT NOT NULL,
            user_email              TEXT NOT NULL,
            organization_name       TEXT,
            action                  TEXT NOT NULL,
            form_id                 TEXT,
            form_name               TEXT,
            session_id              TEXT,
            ip_address              TEXT,
            acord_license_confirmed INTEGER DEFAULT 0,
            timestamp               TEXT NOT NULL
        )
    """)

    conn.commit()
    cur.close()
    conn.close()
    logger.info("✅ PostgreSQL database initialized")


try:
    init_db()
except Exception as e:
    logger.error(f"DB init error: {e}")


# ══════════════════════════════════════════════════════════════════
#  PYDANTIC MODELS
# ══════════════════════════════════════════════════════════════════
class SignupRequest(BaseModel):
    email: EmailStr
    password: str
    full_name: str
    organization_name: str
    acord_disclaimer_accepted: bool = False

class LoginRequest(BaseModel):
    email: EmailStr
    password: str

class VerifyEmailRequest(BaseModel):
    email: EmailStr
    code: str

class GoogleAuthRequest(BaseModel):
    credential: str

class FormSelectionRequest(BaseModel):
    session_id: str
    selected_form_id: str

class BulkFormSelectionRequest(BaseModel):
    session_id: str
    form_ids: List[str]

class PDFUpdateRequest(BaseModel):
    session_id: str
    field_updates: Dict[str, str]

class CheckoutRequest(BaseModel):
    plan: str = "essentials"          # essentials | professional
    billing_cycle: str = "monthly"    # monthly | annual


# ══════════════════════════════════════════════════════════════════
#  EMAIL VERIFICATION
# ══════════════════════════════════════════════════════════════════
def generate_verification_code() -> str:
    return str(random.randint(100000, 999999))

def send_verification_email(email: str, code: str) -> bool:
    """
    Send verification email via configured provider.
    Set EMAIL_PROVIDER in .env to one of: resend | sendgrid | smtp
    Falls back to console logging if not configured (dev mode).

    Required env vars by provider:
      resend:    RESEND_API_KEY, EMAIL_FROM
      sendgrid:  SENDGRID_API_KEY, EMAIL_FROM
      smtp:      SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM
    """
    provider = os.getenv("EMAIL_PROVIDER", "").lower()
    from_addr = os.getenv("EMAIL_FROM", "noreply@acordly.ai")

    subject  = "Your Acordly Verification Code"
    body_txt = f"Your Acordly verification code is: {code}\n\nThis code expires in 10 minutes.\n\nIf you did not create an account, please ignore this email."
    body_html = f"""
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
      <h2 style="color:#1e293b;margin-bottom:8px;">Verify your Acordly account</h2>
      <p style="color:#475569;margin-bottom:24px;">Enter the code below to complete your sign-up.</p>
      <div style="background:#f1f5f9;border-radius:8px;padding:24px;text-align:center;margin-bottom:24px;">
        <span style="font-size:36px;font-weight:700;letter-spacing:8px;color:#0f172a;">{code}</span>
      </div>
      <p style="color:#64748b;font-size:13px;">This code expires in <strong>10 minutes</strong>.</p>
      <p style="color:#64748b;font-size:13px;">If you did not create an account, you can safely ignore this email.</p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
      <p style="color:#94a3b8;font-size:11px;">Acordly &mdash; AI-powered ACORD form automation</p>
    </div>
    """

    # ── Resend (recommended — free 3k/month, simplest setup) ────────
    if provider == "resend":
        try:
            import urllib.request, urllib.error
            api_key = os.getenv("RESEND_API_KEY", "")
            if not api_key:
                logger.error("RESEND_API_KEY not set"); return False
            payload = json.dumps({
                "from": from_addr,
                "to": [email],
                "subject": subject,
                "html": body_html,
                "text": body_txt,
            }).encode()
            req = urllib.request.Request(
                "https://api.resend.com/emails",
                data=payload,
                headers={"Authorization": f"Bearer {api_key}",
                         "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                result = json.loads(resp.read())
                logger.info(f"Resend: verification email sent to {email} (id={result.get('id')})")
                return True
        except Exception as ex:
            logger.error(f"Resend email failed for {email}: {ex}")
            return False

    # ── SendGrid ─────────────────────────────────────────────────────
    elif provider == "sendgrid":
        try:
            import urllib.request
            api_key = os.getenv("SENDGRID_API_KEY", "")
            if not api_key:
                logger.error("SENDGRID_API_KEY not set"); return False
            payload = json.dumps({
                "personalizations": [{"to": [{"email": email}]}],
                "from": {"email": from_addr},
                "subject": subject,
                "content": [
                    {"type": "text/plain", "value": body_txt},
                    {"type": "text/html",  "value": body_html},
                ],
            }).encode()
            req = urllib.request.Request(
                "https://api.sendgrid.com/v3/mail/send",
                data=payload,
                headers={"Authorization": f"Bearer {api_key}",
                         "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                logger.info(f"SendGrid: verification email sent to {email} (status={resp.status})")
                return True
        except Exception as ex:
            logger.error(f"SendGrid email failed for {email}: {ex}")
            return False

    # ── SMTP (Gmail App Password / any SMTP server) ───────────────────
    elif provider == "smtp":
        try:
            import smtplib
            from email.mime.multipart import MIMEMultipart
            from email.mime.text import MIMEText
            host = os.getenv("SMTP_HOST", "smtp.gmail.com")
            port = int(os.getenv("SMTP_PORT", "587"))
            user = os.getenv("SMTP_USER", "")
            pw   = os.getenv("SMTP_PASS", "")
            if not user or not pw:
                logger.error("SMTP_USER or SMTP_PASS not set"); return False
            msg = MIMEMultipart("alternative")
            msg["Subject"] = subject
            msg["From"]    = from_addr
            msg["To"]      = email
            msg.attach(MIMEText(body_txt, "plain"))
            msg.attach(MIMEText(body_html, "html"))
            with smtplib.SMTP(host, port, timeout=10) as server:
                server.ehlo()
                server.starttls()
                server.login(user, pw)
                server.sendmail(from_addr, [email], msg.as_string())
            logger.info(f"SMTP: verification email sent to {email}")
            return True
        except Exception as ex:
            logger.error(f"SMTP email failed for {email}: {ex}")
            return False

    # ── Dev fallback — log code to console ───────────────────────────
    else:
        logger.warning(f"EMAIL_PROVIDER not set — verification code for {email}: {code}")
        return True


# ══════════════════════════════════════════════════════════════════
#  AUTH UTILITIES
# ══════════════════════════════════════════════════════════════════
def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()

def verify_password(password: str, hashed: str) -> bool:
    return bcrypt.checkpw(password.encode(), hashed.encode())

# Personal email domains — work email required for signup
PERSONAL_EMAIL_DOMAINS = {
    "gmail.com","yahoo.com","hotmail.com","outlook.com","icloud.com",
    "live.com","aol.com","msn.com","ymail.com","mail.com",
    "protonmail.com","proton.me","tutanota.com","zoho.com",
}

def validate_work_email(email: str) -> Tuple[bool, str]:
    """Soft check — warns if personal domain, hard blocks if obviously not work."""
    domain = email.lower().split("@")[-1] if "@" in email else ""
    if domain in PERSONAL_EMAIL_DOMAINS:
        return False, f"Please use a work email address. Personal email domains ({domain}) are not accepted."
    return True, ""

def validate_password(password: str) -> Tuple[bool, str]:
    if len(password) < 8:
        return False, "Password must be at least 8 characters"
    if not re.search(r'[A-Z]', password):
        return False, "Password must contain at least one uppercase letter"
    if not re.search(r'[!@#$%^&*(),.?":{}|<>]', password):
        return False, "Password must contain at least one special character"
    return True, ""

def create_session_token(user_id: str) -> str:
    conn   = get_db()
    cur    = conn.cursor()
    token  = secrets.token_urlsafe(32)
    exp    = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    cur.execute(
        "INSERT INTO sessions (id, user_id, token, expires_at, created_at) VALUES (%s,%s,%s,%s,%s)",
        (str(uuid.uuid4()), user_id, token, exp, datetime.now(timezone.utc).isoformat())
    )
    conn.commit(); cur.close(); conn.close()
    return token

def _user_row(cur, user_id: str) -> Optional[dict]:
    cur.execute("SELECT * FROM users WHERE id = %s", (user_id,))
    row = cur.fetchone()
    return dict(row) if row else None

def get_current_user(authorization: str = Header(None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Not authenticated")
    token = authorization.replace("Bearer ", "")
    conn  = get_db(); cur = conn.cursor()

    cur.execute("SELECT * FROM sessions WHERE token = %s", (token,))
    session = cur.fetchone()
    if not session:
        cur.close(); conn.close(); raise HTTPException(401, "Invalid token")

    session = dict(session)
    if datetime.fromisoformat(session['expires_at']) < datetime.now(timezone.utc):
        cur.close(); conn.close(); raise HTTPException(401, "Session expired")

    user = _user_row(cur, session['user_id'])
    cur.close(); conn.close()
    if not user:
        raise HTTPException(401, "User not found")

    provider  = user.get('auth_provider', 'email') or 'email'
    verified  = int(user.get('email_verified', 0) or 0)
    if provider == 'email' and not verified:
        raise HTTPException(403, "Email not verified.")
    return user


# ══════════════════════════════════════════════════════════════════
#  PROCESSING SESSIONS — PostgreSQL JSONB
#  pdf_bytes stored in separate BYTEA table (not serialised into JSON)
#  All other session data (facts, flags, mapped, field_state, sqs, etc.)
#  stored in the `data` JSONB column.
# ══════════════════════════════════════════════════════════════════

def _session_to_db(data: dict) -> dict:
    """Strip pdf_bytes from session data before writing to JSONB.
    Returns a clean copy safe for JSON serialisation."""
    clean = {}
    generated = data.get("generated_forms", {})
    clean_gen  = {}
    for fid, form_data in generated.items():
        fd_copy = {k: v for k, v in form_data.items() if k != "pdf_bytes"}
        clean_gen[fid] = fd_copy
    clean = {k: v for k, v in data.items() if k != "generated_forms"}
    clean["generated_forms"] = clean_gen
    return clean


def _session_from_db(data: dict, sid: str) -> dict:
    """Restore pdf_bytes into session data from the BYTEA table."""
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT form_id, pdf_bytes FROM session_pdf_bytes WHERE session_id = %s", (sid,))
    rows = cur.fetchall()
    cur.close(); conn.close()
    pb_map = {r["form_id"]: bytes(r["pdf_bytes"]) for r in rows}
    generated = data.get("generated_forms", {})
    for fid, form_data in generated.items():
        if fid in pb_map:
            form_data["pdf_bytes"] = pb_map[fid]
    return data


def new_processing_session(data: dict) -> str:
    """Create a new processing session in PostgreSQL."""
    sid  = str(uuid.uuid4())
    now  = datetime.now(timezone.utc).isoformat()
    # Save pdf_bytes separately before writing JSONB
    _save_pdf_bytes(sid, data.get("generated_forms", {}))
    clean = _session_to_db(data)
    conn = get_db(); cur = conn.cursor()
    cur.execute(
        "INSERT INTO processing_sessions (id, user_id, data, created_at, updated_at) VALUES (%s,%s,%s,%s,%s)",
        (sid, data.get("user_id",""), json.dumps(clean), now, now)
    )
    conn.commit(); cur.close(); conn.close()
    logger.info(f"Processing session created: {sid}")
    return sid


def get_processing_session(sid: str) -> dict:
    """Load a processing session from PostgreSQL."""
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT data FROM processing_sessions WHERE id = %s", (sid,))
    row = cur.fetchone()
    cur.close(); conn.close()
    if not row:
        raise HTTPException(404, f"Processing session {sid} not found")
    data = dict(row["data"]) if isinstance(row["data"], dict) else json.loads(row["data"])
    return _session_from_db(data, sid)


def upd_processing_session(sid: str, updates: dict):
    """Merge updates into an existing processing session."""
    current = get_processing_session(sid)
    # Deep-merge generated_forms if present
    if "generated_forms" in updates:
        existing_gen = current.get("generated_forms", {})
        for fid, form_data in updates["generated_forms"].items():
            if fid not in existing_gen:
                existing_gen[fid] = form_data
            else:
                existing_gen[fid].update(form_data)
        current["generated_forms"] = existing_gen
        # Save pdf_bytes for any new/updated forms
        _save_pdf_bytes(sid, current["generated_forms"])
    # Merge remaining keys
    for k, v in updates.items():
        if k != "generated_forms":
            current[k] = v
    clean = _session_to_db(current)
    now   = datetime.now(timezone.utc).isoformat()
    conn  = get_db(); cur = conn.cursor()
    cur.execute(
        "UPDATE processing_sessions SET data = %s, updated_at = %s WHERE id = %s",
        (json.dumps(clean), now, sid)
    )
    conn.commit(); cur.close(); conn.close()


def _save_pdf_bytes(sid: str, generated: dict):
    """Upsert pdf_bytes for all forms that have them."""
    if not generated:
        return
    now  = datetime.now(timezone.utc).isoformat()
    conn = get_db(); cur = conn.cursor()
    for fid, form_data in generated.items():
        pb = form_data.get("pdf_bytes")
        if pb is not None:
            cur.execute("""
                INSERT INTO session_pdf_bytes (session_id, form_id, pdf_bytes, updated_at)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (session_id, form_id)
                DO UPDATE SET pdf_bytes = EXCLUDED.pdf_bytes, updated_at = EXCLUDED.updated_at
            """, (sid, fid, psycopg2.Binary(pb), now))
    conn.commit(); cur.close(); conn.close()


# ══════════════════════════════════════════════════════════════════
#  AUTH ENDPOINTS
# ══════════════════════════════════════════════════════════════════
@app.post("/api/auth/signup")
async def signup(req: SignupRequest):
    # Require ACORD disclaimer acceptance before account creation
    if not req.acord_disclaimer_accepted:
        raise HTTPException(400, "You must accept the ACORD disclaimer to create an account.")

    # Work email required
    ok_email, email_msg = validate_work_email(req.email)
    if not ok_email:
        raise HTTPException(400, email_msg)

    # Require organization name
    if not req.organization_name or not req.organization_name.strip():
        raise HTTPException(400, "Organization or agency name is required.")

    ok, msg = validate_password(req.password)
    if not ok:
        raise HTTPException(400, msg)

    conn = get_db(); cur = conn.cursor()

    # Block if already a fully verified user
    cur.execute("SELECT id, email_verified FROM users WHERE email = %s", (req.email,))
    existing = cur.fetchone()
    if existing:
        cur.close(); conn.close()
        raise HTTPException(400, "Email already registered")

    now     = datetime.now(timezone.utc).isoformat()
    code    = generate_verification_code()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()
    pending_id = str(uuid.uuid4())

    try:
        # Upsert into pending_signups — overwrites if they re-attempt signup
        cur.execute("""
            INSERT INTO pending_signups
              (id, email, password_hash, full_name, organization_name,
               verification_code, verification_expires,
               acord_disclaimer_accepted, acord_disclaimer_accepted_at,
               created_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,1,%s,%s)
            ON CONFLICT (email) DO UPDATE SET
              password_hash            = EXCLUDED.password_hash,
              full_name                = EXCLUDED.full_name,
              organization_name        = EXCLUDED.organization_name,
              verification_code        = EXCLUDED.verification_code,
              verification_expires     = EXCLUDED.verification_expires,
              acord_disclaimer_accepted_at = EXCLUDED.acord_disclaimer_accepted_at
        """, (pending_id, req.email, hash_password(req.password),
              req.full_name, req.organization_name.strip(),
              code, expires, now, now))
        conn.commit()
    except Exception as ex:
        cur.close(); conn.close()
        raise HTTPException(500, f"Database error: {ex}")
    finally:
        cur.close(); conn.close()

    send_verification_email(req.email, code)
    # 202 = pending verification. No user row created in `users` table yet.
    return JSONResponse({
        "success": True,
        "message": f"Verification code sent to {req.email}.",
        "email": req.email,
        "requires_verification": True,
    }, status_code=202)


@app.post("/api/auth/verify-email")
async def verify_email(req: VerifyEmailRequest):
    conn = get_db(); cur = conn.cursor()

    # Check if already a verified user (e.g. re-submitting code)
    cur.execute("SELECT * FROM users WHERE email = %s", (req.email,))
    existing = cur.fetchone()
    if existing and int(dict(existing).get('email_verified', 0) or 0):
        cur.close(); conn.close()
        raise HTTPException(400, "Email already verified. Please sign in.")

    # Look up pending signup
    cur.execute("SELECT * FROM pending_signups WHERE email = %s", (req.email,))
    row = cur.fetchone()
    if not row:
        cur.close(); conn.close()
        raise HTTPException(404, "No pending signup found. Please sign up again.")
    pending = dict(row)

    # Validate code
    if pending.get('verification_code') != req.code:
        cur.close(); conn.close()
        raise HTTPException(400, "Invalid verification code.")

    # Check expiry
    exp = pending.get('verification_expires', '')
    if exp and datetime.fromisoformat(exp) < datetime.now(timezone.utc):
        cur.close(); conn.close()
        raise HTTPException(400, "Code has expired. Please request a new one.")

    # All good — create the real user now
    now     = datetime.now(timezone.utc).isoformat()
    user_id = pending['id']  # reuse the id generated at signup
    try:
        cur.execute("""
            INSERT INTO users
              (id, email, password_hash, full_name, organization_name,
               auth_provider, email_verified,
               acord_disclaimer_accepted, acord_disclaimer_accepted_at,
               subscription_tier, downloads_used,
               created_at, last_login)
            VALUES (%s,%s,%s,%s,%s,'email',1,%s,%s,'free',0,%s,%s)
        """, (
            user_id,
            pending['email'],
            pending['password_hash'],
            pending.get('full_name', ''),
            pending.get('organization_name', ''),
            int(pending.get('acord_disclaimer_accepted', 0) or 0),
            pending.get('acord_disclaimer_accepted_at', now),
            pending.get('created_at', now),
            now,  # last_login
        ))
        # Remove from pending
        cur.execute("DELETE FROM pending_signups WHERE email = %s", (req.email,))
        conn.commit()
    except Exception as ex:
        conn.rollback(); cur.close(); conn.close()
        raise HTTPException(500, f"Account creation failed: {ex}")
    finally:
        cur.close(); conn.close()

    token = create_session_token(user_id)
    return {
        "success": True, "token": token,
        "user": {
            "id":                      user_id,
            "email":                   pending['email'],
            "full_name":               pending.get('full_name', ''),
            "organization_name":       pending.get('organization_name', ''),
            "subscription_tier":       'free',
            "downloads_remaining":     3,
            "acord_license_confirmed": False,
        }
    }


@app.post("/api/auth/resend-verification")
async def resend_verification(request: Request):
    body  = await request.json()
    email = body.get("email")
    if not email:
        raise HTTPException(400, "Email required")
    conn  = get_db(); cur = conn.cursor()

    # Must exist in pending_signups (not yet verified)
    cur.execute("SELECT * FROM pending_signups WHERE email = %s", (email,))
    row = cur.fetchone()
    if not row:
        # Check if already verified
        cur.execute("SELECT email_verified FROM users WHERE email = %s", (email,))
        u = cur.fetchone()
        cur.close(); conn.close()
        if u and int(dict(u).get('email_verified', 0) or 0):
            raise HTTPException(400, "Email already verified. Please sign in.")
        raise HTTPException(404, "No pending signup found. Please sign up again.")

    code    = generate_verification_code()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()
    cur.execute(
        "UPDATE pending_signups SET verification_code=%s, verification_expires=%s WHERE email=%s",
        (code, expires, email)
    )
    conn.commit(); cur.close(); conn.close()
    send_verification_email(email, code)
    return {"success": True, "message": "Code resent"}


@app.post("/api/auth/login")
async def login(req: LoginRequest):
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE email = %s", (req.email,))
    row = cur.fetchone()
    if not row or not dict(row).get('password_hash'):
        cur.close(); conn.close(); raise HTTPException(401, "Invalid credentials")
    user = dict(row)

    if not verify_password(req.password, user['password_hash']):
        cur.close(); conn.close(); raise HTTPException(401, "Invalid credentials")

    if not int(user.get('email_verified', 0) or 0):
        cur.close(); conn.close()
        return JSONResponse({
            "success": False, "requires_verification": True,
            "email": req.email,
            "message": "Please verify your email first."
        }, status_code=403)

    cur.execute("UPDATE users SET last_login=%s WHERE id=%s",
                (datetime.now(timezone.utc).isoformat(), user['id']))
    conn.commit(); cur.close(); conn.close()

    token = create_session_token(user['id'])
    sub   = user.get('subscription_tier', 'free') or 'free'
    used  = int(user.get('downloads_used', 0) or 0)
    return {
        "success": True, "token": token,
        "user": {
            "id": user['id'], "email": user['email'],
            "full_name": user.get('full_name', ''),
            "subscription_tier": sub,
            "downloads_remaining": 3 - used if sub == 'free' else -1
        }
    }


@app.post("/api/auth/forgot-password")
async def forgot_password(request: Request):
    """
    Step 1 of password reset.
    - For email users: sends a 6-digit reset code.
    - For Google-only users (no password_hash): sends a 'set your password' code.
    Always returns 200 with a generic message (no account enumeration).
    """
    body  = await request.json()
    email = (body.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(400, "Email required")

    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE email = %s", (email,))
    row = cur.fetchone()
    cur.close(); conn.close()

    if row:
        user = dict(row)
        code    = generate_verification_code()
        expires = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()

        conn2 = get_db(); cur2 = conn2.cursor()
        # Store reset code in verification_code / verification_expires columns
        cur2.execute(
            "UPDATE users SET verification_code=%s, verification_expires=%s WHERE email=%s",
            (code, expires, email)
        )
        conn2.commit(); cur2.close(); conn2.close()

        provider = user.get('auth_provider', 'email') or 'email'
        is_google_only = provider == 'google' and not user.get('password_hash')

        if is_google_only:
            subject  = "Set a password for your Acordly account"
            body_txt = (f"Use this code to set a password for your Acordly account: {code}\n\n"
                        f"This code expires in 15 minutes.")
            body_html = f"""
            <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
              <h2 style="color:#1e293b;">Set your Acordly password</h2>
              <p style="color:#475569;">You signed up with Google. Use this code to set a password.</p>
              <div style="background:#f1f5f9;border-radius:8px;padding:24px;text-align:center;margin:24px 0;">
                <span style="font-size:36px;font-weight:700;letter-spacing:8px;color:#0f172a;">{code}</span>
              </div>
              <p style="color:#64748b;font-size:13px;">Expires in <strong>15 minutes</strong>.</p>
              <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
              <p style="color:#94a3b8;font-size:11px;">Acordly &mdash; AI-powered ACORD form automation</p>
            </div>"""
        else:
            subject  = "Reset your Acordly password"
            body_txt = (f"Your Acordly password reset code is: {code}\n\n"
                        f"This code expires in 15 minutes.\n\nIf you did not request this, ignore this email.")
            body_html = f"""
            <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
              <h2 style="color:#1e293b;">Reset your Acordly password</h2>
              <p style="color:#475569;">Enter the code below to reset your password.</p>
              <div style="background:#f1f5f9;border-radius:8px;padding:24px;text-align:center;margin:24px 0;">
                <span style="font-size:36px;font-weight:700;letter-spacing:8px;color:#0f172a;">{code}</span>
              </div>
              <p style="color:#64748b;font-size:13px;">Expires in <strong>15 minutes</strong>.</p>
              <p style="color:#64748b;font-size:13px;">If you did not request this, you can safely ignore this email.</p>
              <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
              <p style="color:#94a3b8;font-size:11px;">Acordly &mdash; AI-powered ACORD form automation</p>
            </div>"""

        # Send using existing email infrastructure
        provider_cfg = os.getenv("EMAIL_PROVIDER", "").lower()
        from_addr    = os.getenv("EMAIL_FROM", "noreply@acordly.ai")
        _send_generic_email(email, subject, body_txt, body_html)

    # Always return 200 — never reveal whether account exists
    return {"success": True, "message": "If that email is registered, a reset code has been sent."}


def _send_generic_email(to_email: str, subject: str, body_txt: str, body_html: str) -> bool:
    """Shared email sender — reuses same provider config as send_verification_email."""
    provider  = os.getenv("EMAIL_PROVIDER", "").lower()
    from_addr = os.getenv("EMAIL_FROM", "noreply@acordly.ai")

    if provider == "resend":
        try:
            import urllib.request
            api_key = os.getenv("RESEND_API_KEY", "")
            if not api_key: return False
            payload = json.dumps({"from": from_addr, "to": [to_email], "subject": subject,
                                  "html": body_html, "text": body_txt}).encode()
            req = urllib.request.Request("https://api.resend.com/emails", data=payload,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(req, timeout=10): return True
        except Exception as ex:
            logger.error(f"Resend generic email failed: {ex}"); return False

    elif provider == "sendgrid":
        try:
            import urllib.request
            api_key = os.getenv("SENDGRID_API_KEY", "")
            if not api_key: return False
            payload = json.dumps({"personalizations":[{"to":[{"email":to_email}]}],
                "from":{"email":from_addr},"subject":subject,
                "content":[{"type":"text/plain","value":body_txt},{"type":"text/html","value":body_html}]}).encode()
            req = urllib.request.Request("https://api.sendgrid.com/v3/mail/send", data=payload,
                headers={"Authorization":f"Bearer {api_key}","Content-Type":"application/json"}, method="POST")
            with urllib.request.urlopen(req, timeout=10): return True
        except Exception as ex:
            logger.error(f"SendGrid generic email failed: {ex}"); return False

    elif provider == "smtp":
        try:
            import smtplib
            from email.mime.multipart import MIMEMultipart
            from email.mime.text import MIMEText
            host = os.getenv("SMTP_HOST","smtp.gmail.com"); port = int(os.getenv("SMTP_PORT","587"))
            user = os.getenv("SMTP_USER",""); pw = os.getenv("SMTP_PASS","")
            if not user or not pw: return False
            msg = MIMEMultipart("alternative")
            msg["Subject"] = subject; msg["From"] = from_addr; msg["To"] = to_email
            msg.attach(MIMEText(body_txt,"plain")); msg.attach(MIMEText(body_html,"html"))
            with smtplib.SMTP(host, port, timeout=10) as server:
                server.ehlo(); server.starttls(); server.login(user, pw)
                server.sendmail(from_addr, [to_email], msg.as_string())
            return True
        except Exception as ex:
            logger.error(f"SMTP generic email failed: {ex}"); return False
    else:
        logger.warning(f"EMAIL not configured — code for {to_email}: (check logs)")
        return True


@app.post("/api/auth/reset-password")
async def reset_password(request: Request):
    """
    Step 2: verify code + set new password.
    Works for both email users (reset) and Google-only users (first password set).
    """
    body     = await request.json()
    email    = (body.get("email") or "").strip().lower()
    code     = (body.get("code") or "").strip()
    new_pass = body.get("new_password") or ""

    if not email or not code or not new_pass:
        raise HTTPException(400, "email, code, and new_password are required")

    valid_pw, pw_msg = validate_password(new_pass)
    if not valid_pw:
        raise HTTPException(400, pw_msg)

    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE email = %s", (email,))
    row = cur.fetchone()
    if not row:
        cur.close(); conn.close(); raise HTTPException(404, "Account not found")

    user = dict(row)

    # Validate code
    stored_code    = user.get("verification_code", "")
    stored_expires = user.get("verification_expires", "")
    if not stored_code or stored_code != code:
        cur.close(); conn.close(); raise HTTPException(400, "Invalid reset code")
    try:
        if datetime.fromisoformat(stored_expires) < datetime.now(timezone.utc):
            cur.close(); conn.close(); raise HTTPException(400, "Reset code has expired — please request a new one")
    except Exception:
        cur.close(); conn.close(); raise HTTPException(400, "Reset code invalid")

    # Set new password, clear reset code, mark email verified (covers Google-only users)
    new_hash = hash_password(new_pass)
    cur.execute(
        "UPDATE users SET password_hash=%s, verification_code=NULL, verification_expires=NULL, email_verified=1 WHERE email=%s",
        (new_hash, email)
    )
    conn.commit(); cur.close(); conn.close()

    return {"success": True, "message": "Password updated successfully. You can now sign in."}


@app.post("/api/auth/google")
async def google_auth(req: GoogleAuthRequest):
    try:
        cid = GOOGLE_CLIENT_ID.lstrip("G") if GOOGLE_CLIENT_ID.startswith("G") and not GOOGLE_CLIENT_ID.startswith("Go") else GOOGLE_CLIENT_ID
        idinfo = id_token.verify_oauth2_token(req.credential, google_requests.Request(), cid, clock_skew_in_seconds=10)
        if idinfo.get('iss') not in ['accounts.google.com', 'https://accounts.google.com']:
            raise ValueError('Invalid issuer')
        if idinfo.get('aud') != cid:
            raise ValueError('Invalid audience')

        google_id = idinfo['sub']
        email     = idinfo.get('email')
        name      = idinfo.get('name', email)
        if not email:
            raise ValueError('No email in token')

        conn = get_db(); cur = conn.cursor()
        cur.execute("SELECT * FROM users WHERE google_id = %s", (google_id,))
        row = cur.fetchone()

        if not row:
            cur.execute("SELECT * FROM users WHERE email = %s", (email,))
            row = cur.fetchone()
            if row:
                uid = dict(row)['id']
                cur.execute("UPDATE users SET google_id=%s, auth_provider='google', email_verified=1 WHERE id=%s",
                            (google_id, uid))
                conn.commit()
                cur.execute("SELECT * FROM users WHERE id=%s", (uid,))
                row = cur.fetchone()
            else:
                uid = str(uuid.uuid4())
                now = datetime.now(timezone.utc).isoformat()
                cur.execute("""
                    INSERT INTO users (id, email, google_id, full_name, auth_provider,
                                       email_verified, created_at, last_login)
                    VALUES (%s,%s,%s,%s,'google',1,%s,%s)
                """, (uid, email, google_id, name, now, now))
                conn.commit()
                cur.execute("SELECT * FROM users WHERE id=%s", (uid,))
                row = cur.fetchone()

        user = dict(row)
        cur.execute("UPDATE users SET last_login=%s WHERE id=%s",
                    (datetime.now(timezone.utc).isoformat(), user['id']))
        conn.commit(); cur.close(); conn.close()

        token = create_session_token(user['id'])
        sub   = user.get('subscription_tier', 'free') or 'free'
        used  = int(user.get('downloads_used', 0) or 0)

        # Flag if org name or ACORD disclaimer missing (Google users skip signup form)
        org_name   = user.get('organization_name') or ''
        disclaimer = int(user.get('acord_disclaimer_accepted', 0) or 0)
        profile_incomplete = not org_name.strip() or not disclaimer

        return {
            "success": True, "token": token,
            "profile_incomplete": profile_incomplete,
            "user": {
                "id":                        user['id'],
                "email":                     user['email'],
                "full_name":                 user.get('full_name', ''),
                "organization_name":         org_name,
                "subscription_tier":         sub,
                "downloads_remaining":       3 - used if sub == 'free' else -1,
                "acord_license_confirmed":   bool(int(user.get('acord_license_confirmed', 0) or 0)),
                "acord_disclaimer_accepted": bool(disclaimer),
            }
        }
    except ValueError as e:
        raise HTTPException(401, f"Invalid Google token: {e}")
    except Exception as e:
        raise HTTPException(401, f"Google auth failed: {e}")




class CompleteProfileRequest(BaseModel):
    organization_name: str
    acord_disclaimer_accepted: bool = False


@app.post("/api/auth/complete-profile")
async def complete_profile(
    req: CompleteProfileRequest,
    current_user: dict = Depends(get_current_user)
):
    """
    Called after Google sign-in when organization_name or acord_disclaimer missing.
    Frontend blocks all app access until this is submitted — cannot be skipped.
    """
    if not req.acord_disclaimer_accepted:
        raise HTTPException(400, "You must accept the ACORD disclaimer to continue.")
    if not req.organization_name or not req.organization_name.strip():
        raise HTTPException(400, "Organization or agency name is required.")

    now = datetime.now(timezone.utc).isoformat()
    conn = get_db(); cur = conn.cursor()
    cur.execute("""
        UPDATE users
        SET organization_name            = %s,
            acord_disclaimer_accepted    = 1,
            acord_disclaimer_accepted_at = %s
        WHERE id = %s
    """, (req.organization_name.strip(), now, current_user['id']))
    conn.commit(); cur.close(); conn.close()
    logger.info(f"Profile completed: user={current_user['id']} org='{req.organization_name.strip()}'")
    return {"success": True, "message": "Profile updated."}

@app.get("/api/auth/me")
async def get_me(current_user: dict = Depends(get_current_user)):
    sub  = current_user.get('subscription_tier', 'free') or 'free'
    used = int(current_user.get('downloads_used', 0) or 0)
    pkgs_used  = int(current_user.get('packages_used', 0) or 0)
    pkgs_limit = int(current_user.get('packages_limit', 0) or 0)
    return {
        "id":                       current_user['id'],
        "email":                    current_user['email'],
        "full_name":                current_user.get('full_name', ''),
        "organization_name":        current_user.get('organization_name', ''),
        "subscription_tier":        sub,
        "billing_cycle":            current_user.get('billing_cycle', 'monthly') or 'monthly',
        "downloads_remaining":      3 - used if sub == 'free' else -1,
        "packages_used":            pkgs_used,
        "packages_limit":           pkgs_limit,
        "email_verified":           bool(int(current_user.get('email_verified', 0) or 0)),
        "acord_license_confirmed":  bool(int(current_user.get('acord_license_confirmed', 0) or 0)),
        "acord_disclaimer_accepted": bool(int(current_user.get('acord_disclaimer_accepted', 0) or 0)),
        "payment_status":           current_user.get('payment_status', 'ok') or 'ok',
        "payment_failed_at":        current_user.get('payment_failed_at'),
    }


@app.post("/api/auth/logout")
async def logout(authorization: str = Header(None)):
    if authorization and authorization.startswith("Bearer "):
        token = authorization.replace("Bearer ", "")
        conn  = get_db(); cur = conn.cursor()
        cur.execute("DELETE FROM sessions WHERE token = %s", (token,))
        conn.commit(); cur.close(); conn.close()
    return {"success": True}


# ══════════════════════════════════════════════════════════════════
#  ACORD COMPLIANCE ENDPOINTS
# ══════════════════════════════════════════════════════════════════

def write_audit_log(user: dict, action: str, form_id: str = None,
                    form_name: str = None, session_id: str = None,
                    ip_address: str = None):
    """Write one row to acord_audit_log. Called on every download/export action."""
    try:
        conn = get_db(); cur = conn.cursor()
        cur.execute("""
            INSERT INTO acord_audit_log
              (id, user_id, user_email, organization_name, action,
               form_id, form_name, session_id, ip_address,
               acord_license_confirmed, timestamp)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (
            str(uuid.uuid4()),
            user.get('id'),
            user.get('email'),
            user.get('organization_name', ''),
            action,
            form_id,
            form_name,
            session_id,
            ip_address,
            int(user.get('acord_license_confirmed', 0) or 0),
            datetime.now(timezone.utc).isoformat(),
        ))
        conn.commit(); cur.close(); conn.close()
    except Exception as ex:
        logger.error(f"audit_log write failed: {ex}")


@app.post("/api/acord/confirm-license")
async def confirm_acord_license(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """
    Called when the ACORD license info modal is shown before download.
    Now purely informational — just records the notification timestamp.
    Does NOT block downloads. User sees the notice; we log it for audit.
    Idempotent — safe to call multiple times.
    """
    now = datetime.now(timezone.utc).isoformat()
    conn = get_db(); cur = conn.cursor()
    cur.execute(
        "UPDATE users SET acord_license_confirmed=1, acord_license_confirmed_at=%s WHERE id=%s",
        (now, current_user['id'])
    )
    conn.commit(); cur.close(); conn.close()
    logger.info(f"ACORD license notification acknowledged: user={current_user['id']}")

    write_audit_log(
        user={**current_user, 'acord_license_confirmed': 1},
        action='license_confirmed',
        ip_address=request.client.host if request.client else None
    )
    return {"success": True, "acord_license_confirmed": True}


@app.get("/api/acord/audit-log")
async def get_audit_log(
    current_user: dict = Depends(get_current_user),
    limit: int = 100,
    offset: int = 0
):
    """
    Returns audit log for the current user.
    In production this endpoint would be admin-only.
    """
    conn = get_db(); cur = conn.cursor()
    cur.execute("""
        SELECT * FROM acord_audit_log
        WHERE user_id = %s
        ORDER BY timestamp DESC
        LIMIT %s OFFSET %s
    """, (current_user['id'], limit, offset))
    rows = [dict(r) for r in cur.fetchall()]
    cur.close(); conn.close()
    return {"success": True, "entries": rows, "count": len(rows)}


# ══════════════════════════════════════════════════════════════════
#  STRIPE — $300/year
# ══════════════════════════════════════════════════════════════════
@app.post("/api/stripe/create-checkout")
async def create_checkout(req: CheckoutRequest, current_user: dict = Depends(get_current_user)):
    """Create a Stripe Checkout session for the selected plan and billing cycle."""
    plan  = req.plan.lower()
    cycle = req.billing_cycle.lower()

    if plan == "enterprise":
        raise HTTPException(400, "Enterprise plan requires contacting sales. Email sales@acordly.ai")

    if plan not in PLANS:
        raise HTTPException(400, f"Unknown plan '{plan}'. Choose: essentials, professional")

    if cycle not in ("monthly", "annual"):
        raise HTTPException(400, "billing_cycle must be 'monthly' or 'annual'")

    plan_cfg = PLANS[plan][cycle]
    plan_label = f"Acordly {plan.title()} — {'Annual' if cycle == 'annual' else 'Monthly'}"

    try:
        session = stripe.checkout.Session.create(
            payment_method_types=["card"],
            line_items=[{
                "price_data": {
                    "currency": STRIPE_CURRENCY,
                    "product_data": {"name": plan_label},
                    "unit_amount": plan_cfg["amount"],
                    "recurring": {"interval": plan_cfg["interval"]},
                },
                "quantity": 1,
            }],
            mode="subscription",
            success_url="http://localhost:5173?upgraded=true",
            cancel_url="http://localhost:5173?upgraded=false",
            client_reference_id=current_user['id'],
            customer_email=current_user['email'],
            metadata={"plan": plan, "billing_cycle": cycle},
        )
        return {"checkout_url": session.url}
    except Exception as e:
        logger.error(f"Stripe checkout error: {e}")
        raise HTTPException(500, f"Stripe error: {e}")


@app.post("/api/stripe/webhook")
async def stripe_webhook(request: Request):
    payload = await request.body()
    sig     = request.headers.get("stripe-signature", "")

    try:
        if STRIPE_WEBHOOK_SECRET:
            event = stripe.Webhook.construct_event(payload, sig, STRIPE_WEBHOOK_SECRET)
        else:
            logger.warning("STRIPE_WEBHOOK_SECRET not set — skipping signature verification")
            event = stripe.Event.construct_from(json.loads(payload), stripe.api_key)
    except stripe.error.SignatureVerificationError as e:
        logger.error(f"Webhook signature verification failed: {e}")
        raise HTTPException(400, "Invalid webhook signature")
    except Exception as e:
        logger.error(f"Webhook parse error: {e}")
        raise HTTPException(400, f"Webhook error: {e}")

    logger.info(f"Stripe webhook received: {event['type']}")

    # ── Helper: resolve user_id from event object ─────────────────
    def _resolve_user(obj):
        user_id = obj.get('client_reference_id')
        email   = obj.get('customer_email') or obj.get('customer_details', {}).get('email')
        conn = get_db(); cur = conn.cursor()
        if user_id:
            cur.execute("SELECT id FROM users WHERE id = %s", (user_id,))
            row = cur.fetchone()
            if not row: user_id = None
        if not user_id and email:
            cur.execute("SELECT id FROM users WHERE email = %s", (email,))
            row = cur.fetchone()
            if row: user_id = dict(row)['id']
        cur.close(); conn.close()
        return user_id

    # ── checkout.session.completed → activate subscription OR credit overage ──
    if event['type'] == 'checkout.session.completed':
        obj      = event['data']['object']
        user_id  = _resolve_user(obj)
        metadata = obj.get('metadata', {})

        # ── Overage top-up payment ────────────────────────────────
        if metadata.get('type') == 'overage':
            qty      = int(metadata.get('qty', 0))
            uid      = metadata.get('user_id') or user_id
            sid      = obj.get('id', '')   # Stripe checkout session ID
            if uid and qty > 0 and sid:
                conn = get_db(); cur = conn.cursor()
                # Ensure idempotency table exists
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS applied_overage_sessions (
                        stripe_session_id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        qty INTEGER NOT NULL,
                        applied_at TEXT NOT NULL
                    )
                """)
                conn.commit()
                # Check if already credited by direct apply-overage call
                cur.execute("SELECT stripe_session_id FROM applied_overage_sessions WHERE stripe_session_id = %s", (sid,))
                if cur.fetchone():
                    logger.info(f"Webhook overage skip (already applied): session={sid} user={uid}")
                    cur.close(); conn.close()
                    return {"received": True}
                # Credit and mark as applied
                now = datetime.now(timezone.utc).isoformat()
                cur.execute("UPDATE users SET packages_limit = packages_limit + %s WHERE id = %s", (qty, uid))
                cur.execute(
                    "INSERT INTO applied_overage_sessions (stripe_session_id, user_id, qty, applied_at) VALUES (%s,%s,%s,%s)",
                    (sid, str(uid), qty, now)
                )
                conn.commit(); cur.close(); conn.close()
                logger.info(f"✅ Webhook overage credited: user={uid} +{qty} packages session={sid}")
            return {"received": True}

        # ── New subscription activation ───────────────────────────
        sub_id   = obj.get('subscription')
        plan     = metadata.get('plan', 'essentials')
        cycle    = metadata.get('billing_cycle', 'monthly')

        if user_id and plan in PLANS and cycle in PLANS[plan]:
            cfg = PLANS[plan][cycle]
            now = datetime.now(timezone.utc).isoformat()
            conn = get_db(); cur = conn.cursor()
            cur.execute("""
                UPDATE users SET
                    subscription_tier    = %s,
                    stripe_subscription_id = %s,
                    packages_limit       = %s,
                    packages_used        = 0,
                    billing_cycle        = %s,
                    billing_period_start = %s,
                    overage_rate         = %s,
                    payment_status       = 'ok',
                    payment_failed_at    = NULL
                WHERE id = %s
            """, (plan, sub_id, cfg["packages"], cycle, now, cfg["overage_rate"], user_id))
            conn.commit(); cur.close(); conn.close()
            logger.info(f"✅ Subscription activated: user={user_id} plan={plan} cycle={cycle}")
        else:
            logger.error(f"Webhook checkout.completed: could not resolve user or plan (user_id={user_id} plan={plan})")

    # ── invoice.paid → reset package counter each billing period ──
    elif event['type'] == 'invoice.paid':
        sub_id = event['data']['object'].get('subscription')
        if sub_id:
            now = datetime.now(timezone.utc).isoformat()
            conn = get_db(); cur = conn.cursor()
            cur.execute("""
                UPDATE users SET
                    packages_used        = 0,
                    billing_period_start = %s,
                    payment_status       = 'ok',
                    payment_failed_at    = NULL
                WHERE stripe_subscription_id = %s
            """, (now, sub_id))
            conn.commit(); cur.close(); conn.close()
            logger.info(f"Invoice paid — package counter reset for sub={sub_id}")

    # ── invoice.payment_failed → begin payment failure lifecycle ──
    elif event['type'] == 'invoice.payment_failed':
        sub_id = event['data']['object'].get('subscription')
        if sub_id:
            now = datetime.now(timezone.utc).isoformat()
            conn = get_db(); cur = conn.cursor()
            # Only set payment_failed_at on FIRST failure (don't overwrite retries)
            cur.execute("""
                UPDATE users SET
                    payment_status    = 'failed',
                    payment_failed_at = COALESCE(payment_failed_at, %s)
                WHERE stripe_subscription_id = %s
            """, (now, sub_id))
            conn.commit()
            # Send day-1 notification email
            cur.execute("SELECT email, full_name FROM users WHERE stripe_subscription_id = %s", (sub_id,))
            row = cur.fetchone()
            cur.close(); conn.close()
            if row:
                row = dict(row)
                _send_payment_failed_email(row['email'], row.get('full_name',''), day=1)
            logger.info(f"Payment failed (day 1) for sub={sub_id}")

    # ── customer.subscription.updated → plan change ───────────────
    elif event['type'] == 'customer.subscription.updated':
        obj    = event['data']['object']
        sub_id = obj.get('id')
        status = obj.get('status')
        if sub_id and status in ('active', 'trialing'):
            conn = get_db(); cur = conn.cursor()
            cur.execute(
                "UPDATE users SET payment_status='ok', payment_failed_at=NULL WHERE stripe_subscription_id=%s",
                (sub_id,)
            )
            conn.commit(); cur.close(); conn.close()
            logger.info(f"Subscription updated to active: sub={sub_id}")

    # ── customer.subscription.deleted → downgrade to free ────────
    elif event['type'] == 'customer.subscription.deleted':
        sub_id = event['data']['object'].get('id')
        if sub_id:
            conn = get_db(); cur = conn.cursor()
            cur.execute("""
                UPDATE users SET
                    subscription_tier = 'free',
                    packages_limit    = 0,
                    packages_used     = 0,
                    payment_status    = 'ok',
                    payment_failed_at = NULL
                WHERE stripe_subscription_id = %s
            """, (sub_id,))
            conn.commit(); cur.close(); conn.close()
            logger.info(f"Subscription cancelled — downgraded to free: sub={sub_id}")

    return {"received": True}


def _send_payment_failed_email(email: str, name: str, day: int):
    """Send payment failure notification email for the given day in the lifecycle."""
    if day == 1:
        subject  = "Action required: Payment failed for your Acordly subscription"
        body_txt = (f"Hi {name or 'there'},\n\nWe were unable to process your Acordly subscription payment. "
                    f"Please update your payment method to avoid any interruption to your service.\n\n"
                    f"Your account remains fully active while we retry payment.\n\nThe Acordly Team")
        body_html = f"""
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="color:#1e293b;">Payment failed</h2>
          <p>Hi {name or 'there'},</p>
          <p>We were unable to process your Acordly subscription payment.</p>
          <p>Please update your payment method in your billing settings to avoid interruption.</p>
          <p>Your account remains fully active while we retry.</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
          <p style="color:#94a3b8;font-size:11px;">Acordly — AI-powered ACORD form automation</p>
        </div>"""
    elif day == 7:
        subject  = "Important: Your Acordly payment is still overdue"
        body_txt = (f"Hi {name or 'there'},\n\nYour Acordly subscription payment is still outstanding. "
                    f"Please update your payment method immediately to avoid account restrictions.\n\nThe Acordly Team")
        body_html = f"""
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="color:#dc2626;">Payment still overdue</h2>
          <p>Hi {name or 'there'},</p>
          <p style="color:#dc2626;font-weight:bold;">Your account will be restricted if payment is not received soon.</p>
          <p>Please update your payment method in your billing settings immediately.</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
          <p style="color:#94a3b8;font-size:11px;">Acordly — AI-powered ACORD form automation</p>
        </div>"""
    elif day == 10:
        subject  = "Account locked: Uploads disabled due to overdue payment"
        body_txt = (f"Hi {name or 'there'},\n\nYour Acordly account has been soft-locked due to non-payment. "
                    f"You can still access your dashboard and download previously generated forms, "
                    f"but uploading new documents and generating new forms is now disabled.\n\n"
                    f"Please update your payment method immediately at billing@acordly.ai to restore full access.\n\nThe Acordly Team")
        body_html = f"""
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="color:#b45309;">🔒 Account locked — uploads disabled</h2>
          <p>Hi {name or 'there'},</p>
          <p>Your Acordly account has been soft-locked because your payment is now 10 days overdue.</p>
          <ul>
            <li>✅ Dashboard access: <strong>active</strong></li>
            <li>✅ Download existing forms: <strong>active</strong></li>
            <li>🚫 Upload new documents: <strong>disabled</strong></li>
            <li>🚫 Generate new forms: <strong>disabled</strong></li>
          </ul>
          <p><strong>Please update your payment method immediately</strong> to restore full access.</p>
          <p><a href="mailto:billing@acordly.ai">billing@acordly.ai</a></p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
          <p style="color:#94a3b8;font-size:11px;">Acordly — AI-powered ACORD form automation</p>
        </div>"""
    elif day == 21:
        subject  = "Account suspended: Acordly access restricted due to non-payment"
        body_txt = (f"Hi {name or 'there'},\n\nYour Acordly account has been suspended due to non-payment. "
                    f"You can still access your dashboard, but all form actions are now disabled.\n\n"
                    f"Please contact support@acordly.ai to reinstate your account.\n\nThe Acordly Team")
        body_html = f"""
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="color:#dc2626;">🚫 Account suspended</h2>
          <p>Hi {name or 'there'},</p>
          <p>Your Acordly account has been <strong>suspended</strong> due to 21 days of non-payment.</p>
          <ul>
            <li>✅ Dashboard access: <strong>active</strong></li>
            <li>🚫 All form actions: <strong>disabled</strong></li>
            <li>🚫 Downloads: <strong>disabled</strong></li>
          </ul>
          <p>To reinstate your account, please contact <a href="mailto:support@acordly.ai">support@acordly.ai</a>.</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
          <p style="color:#94a3b8;font-size:11px;">Acordly — AI-powered ACORD form automation</p>
        </div>"""
    elif day == 60:
        subject  = "Your Acordly account data has been archived"
        body_txt = (f"Hi {name or 'there'},\n\nYour Acordly account has been archived after 60 days of non-payment. "
                    f"Your data is retained for 90 days and can be restored by contacting support@acordly.ai.\n\nThe Acordly Team")
        body_html = f"""
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;">
          <h2 style="color:#475569;">🗄️ Account archived</h2>
          <p>Hi {name or 'there'},</p>
          <p>Your Acordly account has been archived after 60 days of non-payment.</p>
          <p>Your data is retained for 90 days. To restore access, contact <a href="mailto:support@acordly.ai">support@acordly.ai</a>.</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
          <p style="color:#94a3b8;font-size:11px;">Acordly — AI-powered ACORD form automation</p>
        </div>"""
    else:
        return
    _send_generic_email(email, subject, body_txt, body_html)


@app.post("/api/billing/payment-lifecycle")
async def run_payment_lifecycle():
    """
    Lightweight daily job endpoint — call via cron or scheduler once per day.
    Only processes accounts where payment_failed_at IS NOT NULL.
    Transitions account state based on days since first failure.
    Stripe handles actual retry logic via its built-in smart retry system.
    """
    now  = datetime.now(timezone.utc)
    conn = get_db(); cur = conn.cursor()
    cur.execute("""
        SELECT id, email, full_name, payment_failed_at, payment_status
        FROM users
        WHERE payment_failed_at IS NOT NULL
    """)
    rows = [dict(r) for r in cur.fetchall()]
    cur.close(); conn.close()

    processed = 0
    for row in rows:
        try:
            failed_at      = row['payment_failed_at']
            if hasattr(failed_at, 'tzinfo') and failed_at.tzinfo is None:
                failed_at  = failed_at.replace(tzinfo=timezone.utc)
            elif isinstance(failed_at, str):
                failed_at  = datetime.fromisoformat(failed_at)
                if failed_at.tzinfo is None:
                    failed_at = failed_at.replace(tzinfo=timezone.utc)
            days_since     = (now - failed_at).days
            current_status = row.get('payment_status', 'failed') or 'failed'

            new_status   = current_status
            email_day    = None  # which day email to send this transition

            if days_since >= 60 and current_status != 'archived':
                new_status = 'archived'
                email_day  = 60
                logger.info(f"Day 60: archiving data for user={row['id']}")

            elif days_since >= 21 and current_status not in ('suspended', 'archived'):
                new_status = 'suspended'
                email_day  = 21
                logger.info(f"Day 21: suspending user={row['id']}")

            elif days_since >= 10 and current_status not in ('soft_locked', 'suspended', 'archived'):
                new_status = 'soft_locked'
                email_day  = 10
                logger.info(f"Day 10: soft-locking user={row['id']}")

            elif days_since >= 7 and current_status == 'failed':
                # Day 7 — warning email only, no status change
                email_day  = 7

            # Persist status change
            if new_status != current_status:
                conn2 = get_db(); cur2 = conn2.cursor()
                cur2.execute("UPDATE users SET payment_status=%s WHERE id=%s", (new_status, row['id']))
                conn2.commit(); cur2.close(); conn2.close()
                logger.info(f"Payment lifecycle: user={row['id']} {current_status}→{new_status} (day {days_since})")

            # Send email (after DB update so state is consistent)
            if email_day:
                _send_payment_failed_email(row['email'], row.get('full_name', ''), day=email_day)

            processed += 1
        except Exception as ex:
            logger.error(f"Payment lifecycle error for user={row['id']}: {ex}")

    return {"processed": processed, "checked_at": now.isoformat()}


@app.post("/api/stripe/verify-upgrade")
async def verify_upgrade(current_user: dict = Depends(get_current_user)):
    """
    Safety-net endpoint called by frontend when webhook polling times out.
    Queries Stripe directly for the latest subscription status and updates DB.
    """
    user_email = current_user.get('email')
    user_id    = current_user.get('id')

    # Already on a paid plan — nothing to do
    if current_user.get('subscription_tier') not in ('free', None):
        return {"subscription_tier": current_user['subscription_tier'], "upgraded": False, "reason": "already_subscribed"}

    try:
        customers = stripe.Customer.list(email=user_email, limit=5)
        if not customers.data:
            return {"subscription_tier": "free", "upgraded": False, "reason": "no_stripe_customer"}

        for customer in customers.data:
            subs = stripe.Subscription.list(customer=customer.id, status="active", limit=5)
            if subs.data:
                sub      = subs.data[0]
                sub_id   = sub.id
                metadata = sub.get('metadata', {})
                plan     = metadata.get('plan', 'essentials')
                cycle    = metadata.get('billing_cycle', 'monthly')
                cfg      = PLANS.get(plan, {}).get(cycle, PLANS['essentials']['monthly'])
                now      = datetime.now(timezone.utc).isoformat()

                conn = get_db(); cur = conn.cursor()
                cur.execute("""
                    UPDATE users SET
                        subscription_tier      = %s,
                        stripe_subscription_id = %s,
                        packages_limit         = %s,
                        billing_cycle          = %s,
                        billing_period_start   = %s,
                        overage_rate           = %s,
                        payment_status         = 'ok',
                        payment_failed_at      = NULL
                    WHERE id = %s
                """, (plan, sub_id, cfg["packages"], cycle, now, cfg["overage_rate"], user_id))
                conn.commit(); cur.close(); conn.close()
                logger.info(f"verify-upgrade: manually activated user {user_id} plan={plan} (sub={sub_id})")
                return {"subscription_tier": plan, "upgraded": True, "reason": "stripe_verified"}

        return {"subscription_tier": "free", "upgraded": False, "reason": "no_active_subscription"}

    except stripe.error.AuthenticationError:
        raise HTTPException(500, "Stripe API key not configured")
    except Exception as e:
        logger.error(f"verify-upgrade error: {e}")
        raise HTTPException(500, f"Stripe verification failed: {e}")


class OverageCheckoutRequest(BaseModel):
    quantity: int  # number of extra packages to purchase

@app.post("/api/stripe/create-overage-checkout")
async def create_overage_checkout(
    req: OverageCheckoutRequest,
    current_user: dict = Depends(get_current_user)
):
    """
    Creates a Stripe one-time payment checkout session for extra packages.
    Overage rate: Essentials=$1.50/pkg, Professional=$1.25/pkg.
    On success, Stripe redirects to /?overage_paid=true&qty=N.
    The webhook (checkout.session.completed with metadata.type=overage)
    increments the user's packages_limit for the current billing period.
    """
    if not stripe.api_key:
        raise HTTPException(500, "Stripe not configured")

    tier         = current_user.get('subscription_tier', 'free')
    # overage_rate is stored in DB as cents (150 = $1.50, 125 = $1.25) — matching PLANS dict
    overage_rate_cents = int(current_user.get('overage_rate') or (150 if tier == 'essentials' else 125))
    overage_rate_dollars = overage_rate_cents / 100  # for display only
    qty          = max(1, min(req.quantity, 10000))

    tier_label   = 'Essentials' if tier == 'essentials' else 'Professional'
    description  = f"Acordly {tier_label} — {qty} additional ACORD packages @ ${overage_rate_dollars:.2f}/pkg"

    try:
        session = stripe.checkout.Session.create(
            payment_method_types=["card"],
            mode="payment",
            client_reference_id=str(current_user['id']),  # ensures _resolve_user always finds the user
            line_items=[{
                "price_data": {
                    "currency": "usd",
                    "unit_amount": overage_rate_cents,
                    "product_data": {
                        "name": f"Acordly Extra Packages ({tier_label})",
                        "description": description,
                    },
                },
                "quantity": qty,
            }],
            metadata={
                "type":    "overage",
                "user_id": str(current_user['id']),
                "qty":     str(qty),
            },
            success_url=f"{os.getenv('FRONTEND_URL', 'http://localhost:5173')}/?overage_paid=true&qty={qty}&user_id={current_user['id']}&stripe_session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{os.getenv('FRONTEND_URL', 'http://localhost:5173')}/",
        )
        logger.info(f"Overage checkout created: user={current_user['id']} qty={qty} rate=${overage_rate_cents/100:.2f}")
        return {"checkout_url": session.url}
    except stripe.error.AuthenticationError:
        raise HTTPException(500, "Stripe not configured")
    except Exception as e:
        logger.error(f"Overage checkout error: {e}")
        raise HTTPException(500, str(e))


class ApplyOverageRequest(BaseModel):
    stripe_session_id: str   # Stripe checkout session ID from return URL
    qty: int                 # expected quantity — verified against Stripe session

@app.post("/api/stripe/apply-overage")
async def apply_overage(
    req: ApplyOverageRequest,
    current_user: dict = Depends(get_current_user)
):
    """
    Called directly from the frontend on return from Stripe (overage purchase).
    Verifies the Stripe checkout session is paid, then credits packages_limit.
    This is the primary credit path — the webhook is a backup.
    Idempotent: marks the stripe_session_id as applied so double-credit is prevented.
    """
    if not stripe.api_key:
        raise HTTPException(500, "Stripe not configured")

    try:
        # Retrieve session from Stripe to confirm payment status
        cs = stripe.checkout.Session.retrieve(req.stripe_session_id)
    except Exception as e:
        logger.error(f"apply-overage: could not retrieve stripe session: {e}")
        raise HTTPException(400, f"Could not verify payment: {e}")

    # Verify it's actually paid
    if cs.get('payment_status') != 'paid':
        raise HTTPException(400, f"Payment not completed (status={cs.get('payment_status')})")

    # Verify it belongs to this user
    session_user_id = cs.get('client_reference_id') or cs.get('metadata', {}).get('user_id')
    if str(session_user_id) != str(current_user['id']):
        logger.warning(f"apply-overage: user mismatch session={session_user_id} token={current_user['id']}")
        raise HTTPException(403, "Session does not belong to this user")

    # Verify it's an overage session
    if cs.get('metadata', {}).get('type') != 'overage':
        raise HTTPException(400, "Not an overage session")

    qty = int(cs.get('metadata', {}).get('qty', 0))
    if qty <= 0:
        raise HTTPException(400, "Invalid quantity in session metadata")

    # Idempotency: check if this stripe session has already been applied
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT id, packages_limit FROM users WHERE id = %s", (current_user['id'],))
    user_row = cur.fetchone()
    if not user_row:
        cur.close(); conn.close()
        raise HTTPException(404, "User not found")
    user_row = dict(user_row)

    # Use a simple check: store applied stripe sessions in a separate table
    cur.execute("""
        CREATE TABLE IF NOT EXISTS applied_overage_sessions (
            stripe_session_id TEXT PRIMARY KEY,
            user_id           TEXT NOT NULL,
            qty               INTEGER NOT NULL,
            applied_at        TEXT NOT NULL
        )
    """)
    conn.commit()

    cur.execute("SELECT stripe_session_id FROM applied_overage_sessions WHERE stripe_session_id = %s",
                (req.stripe_session_id,))
    already_applied = cur.fetchone()

    if already_applied:
        # Already credited — just return current limit (webhook may have done it)
        cur.close(); conn.close()
        logger.info(f"apply-overage: already applied session={req.stripe_session_id} user={current_user['id']}")
        conn2 = get_db(); cur2 = conn2.cursor()
        cur2.execute("SELECT packages_limit FROM users WHERE id = %s", (current_user['id'],))
        row = dict(cur2.fetchone())
        cur2.close(); conn2.close()
        return {"credited": False, "already_applied": True, "packages_limit": row['packages_limit']}

    # Credit the packages and record the session as applied
    now = datetime.now(timezone.utc).isoformat()
    cur.execute("UPDATE users SET packages_limit = packages_limit + %s WHERE id = %s", (qty, current_user['id']))
    cur.execute(
        "INSERT INTO applied_overage_sessions (stripe_session_id, user_id, qty, applied_at) VALUES (%s,%s,%s,%s)",
        (req.stripe_session_id, str(current_user['id']), qty, now)
    )
    conn.commit()

    # Fetch updated limit
    cur.execute("SELECT packages_limit FROM users WHERE id = %s", (current_user['id'],))
    updated = dict(cur.fetchone())
    cur.close(); conn.close()

    logger.info(f"✅ apply-overage: credited user={current_user['id']} +{qty} packages → limit={updated['packages_limit']}")
    return {"credited": True, "qty": qty, "packages_limit": updated['packages_limit']}



def load_index() -> dict:
    if not os.path.exists(FORMS_INDEX):
        return {"forms": []}
    with open(FORMS_INDEX) as f:
        return json.load(f)

def load_form_detail(form_id: str) -> Optional[dict]:
    p = os.path.join(FORMS_DB_DIR, f"{form_id}.json")
    if not os.path.exists(p):
        return None
    with open(p) as f:
        return json.load(f)

def load_all_forms() -> List[dict]:
    idx   = load_index()
    forms = [d for ref in idx.get("forms", [])
             if (d := load_form_detail(ref["form_id"])) is not None]
    return forms

def filter_available_forms(forms: List[dict]) -> List[dict]:
    return [f for f in forms
            if os.path.exists(os.path.join(TEMPLATE_DIR, f.get("template_file", "")))]


# ══════════════════════════════════════════════════════════════════
#  ZIP EXTRACTION
# ══════════════════════════════════════════════════════════════════
SUPPORTED_IMG = {'.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif', '.webp'}

def extract_zip(zip_path: str) -> List[str]:
    """Extract PDFs and images from a ZIP archive."""
    extracted = []
    with zipfile.ZipFile(zip_path, 'r') as zf:
        for name in zf.namelist():
            ext = os.path.splitext(name.lower())[1]
            if ext in {'.pdf'} | SUPPORTED_IMG:
                out = os.path.join(UPLOAD_DIR, os.path.basename(name))
                with open(out, 'wb') as fh:
                    fh.write(zf.read(name))
                extracted.append(out)
    logger.info(f"Extracted {len(extracted)} files from ZIP")
    return extracted


# ══════════════════════════════════════════════════════════════════
#  OCR — images → text  (provider-abstracted, no system deps)
# ══════════════════════════════════════════════════════════════════
def ocr_image_file(img_path: str) -> str:
    """Route OCR to correct provider based on OCR_PROVIDER env var."""
    provider = OCR_PROVIDER
    if provider == "google":
        return _ocr_google_vision(img_path)
    elif provider == "aws":
        return _ocr_aws_textract(img_path)
    else:
        return _ocr_easyocr(img_path)   # default — no system dependency


def _ocr_easyocr(img_path: str) -> str:
    """EasyOCR — pure Python, no system Tesseract needed."""
    try:
        reader = _get_easyocr()
        if reader is None:
            return ""
        results = reader.readtext(img_path, detail=0, paragraph=True)
        text    = "\n".join(results)
        logger.info(f"EasyOCR: {len(text)} chars from {os.path.basename(img_path)}")
        return text.strip()
    except Exception as ex:
        logger.error(f"EasyOCR error on {img_path}: {ex}")
        return ""


def _ocr_google_vision(img_path: str) -> str:
    """Google Cloud Vision — set OCR_PROVIDER=google in production."""
    try:
        from google.cloud import vision as gvision
        client   = gvision.ImageAnnotatorClient()
        with open(img_path, 'rb') as f:
            content = f.read()
        image    = gvision.Image(content=content)
        response = client.document_text_detection(image=image)
        text     = response.full_text_annotation.text
        logger.info(f"Google Vision: {len(text)} chars from {os.path.basename(img_path)}")
        return text.strip()
    except Exception as ex:
        logger.error(f"Google Vision error: {ex}")
        return ""


def _ocr_aws_textract(img_path: str) -> str:
    """AWS Textract — set OCR_PROVIDER=aws in production."""
    try:
        import boto3
        client = boto3.client('textract', region_name=os.getenv('AWS_REGION', 'us-east-1'))
        with open(img_path, 'rb') as f:
            content = f.read()
        response = client.detect_document_text(Document={'Bytes': content})
        lines    = [b['Text'] for b in response['Blocks'] if b['BlockType'] == 'LINE']
        text     = "\n".join(lines)
        logger.info(f"AWS Textract: {len(text)} chars from {os.path.basename(img_path)}")
        return text.strip()
    except Exception as ex:
        logger.error(f"AWS Textract error: {ex}")
        return ""


def extract_images_from_pdf(pdf_path: str) -> List[str]:
    """Extract embedded images from a PDF into tmp files."""
    out_paths = []
    try:
        pdf = pikepdf.open(pdf_path)
        for page_num, page in enumerate(pdf.pages):
            resources = page.get("/Resources", None)
            if resources is None:
                continue
            xobjects = resources.get("/XObject", None)
            if xobjects is None:
                continue
            for name, obj in xobjects.items():
                try:
                    if obj.get("/Subtype", "") == "/Image":
                        img_data = bytes(obj.read_raw_bytes())
                        ext      = ".jpg"
                        ct       = str(obj.get("/ColorSpace", ""))
                        if "/DCTDecode" in str(obj.get("/Filter", "")):
                            ext = ".jpg"
                        elif "/FlateDecode" in str(obj.get("/Filter", "")):
                            ext = ".png"
                        fname = os.path.join(UPLOAD_DIR, f"embed_{uuid.uuid4().hex[:8]}{ext}")
                        with open(fname, 'wb') as fh:
                            fh.write(img_data)
                        out_paths.append(fname)
                except Exception:
                    pass
        pdf.close()
    except Exception as ex:
        logger.warning(f"Image extraction from PDF failed: {ex}")
    return out_paths


# ══════════════════════════════════════════════════════════════════
#  TEXT EXTRACTION (PDF + images)
# ══════════════════════════════════════════════════════════════════
def extract_text_from_pdf(pdf_path: str) -> str:
    text = ""
    try:
        with pdfplumber.open(pdf_path) as pdf:
            for page in pdf.pages:
                t = page.extract_text()
                if t:
                    text += t + "\n"
    except Exception as ex:
        logger.error(f"pdfplumber error: {ex}")

    # If very little text extracted, try OCR on embedded images
    if len(text.strip()) < 100:
        logger.info(f"Low text yield from {os.path.basename(pdf_path)}, trying embedded image OCR")
        img_paths = extract_images_from_pdf(pdf_path)
        for ip in img_paths:
            text += ocr_image_file(ip) + "\n"

    logger.info(f"Extracted {len(text)} chars from {os.path.basename(pdf_path)}")
    return text.strip()


def extract_text(file_path: str) -> str:
    """Universal text extractor: PDF or image."""
    ext = os.path.splitext(file_path.lower())[1]
    if ext == '.pdf':
        return extract_text_from_pdf(file_path)
    elif ext in SUPPORTED_IMG:
        return ocr_image_file(file_path)
    return ""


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
    return best if scores[best] > 0 else "unknown"

def select_primary_truth(docs: List[dict]) -> dict:
    priority = ["dec_page", "application", "quote", "schedule",
                "endorsement", "certificate", "loss_run", "unknown"]
    by_type  = {}
    for d in docs:
        by_type.setdefault(d["doc_type"], d)
    for p in priority:
        if p in by_type:
            return by_type[p]
    return docs[0]


# ══════════════════════════════════════════════════════════════════
#  VALIDATORS
# ══════════════════════════════════════════════════════════════════
US_STATES = {
    "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA",
    "KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ",
    "NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT",
    "VA","WA","WV","WI","WY","DC","PR","VI","GU","MP","AS",
}

def validate_address(addr: str) -> Tuple[bool, str]:
    if not addr: return True, ""
    parts       = addr.upper().split()
    state_found = any(p.strip(",.") in US_STATES for p in parts)
    zip_found   = bool(re.search(r'\b\d{5}(-\d{4})?\b', addr))
    if not state_found: return False, f"Address missing valid US state: '{addr}'"
    if not zip_found:   return False, f"Address missing ZIP code: '{addr}'"
    return True, ""

def validate_phone(phone: str) -> Tuple[bool, str]:
    if not phone: return True, ""
    digits = re.sub(r'\D', '', phone)
    if len(digits) not in (10, 11):
        return False, f"Phone '{phone}' should be 10 digits"
    return True, ""

def validate_email_format(email: str) -> Tuple[bool, str]:
    if not email: return True, ""
    if not re.match(r'^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$', email.strip()):
        return False, f"Email '{email}' is invalid"
    return True, ""

def run_field_validations(facts: dict) -> Tuple[List[str], List[str]]:
    hard, soft = [], []
    for fn, fv in [("mailing_address", validate_address),
                   ("contact_phone",   validate_phone),
                   ("contact_email",   validate_email_format)]:
        ok, msg = fv(facts.get(fn, ""))
        if not ok: soft.append(msg)

    eff, exp = facts.get("effective_date", ""), facts.get("expiration_date", "")
    if eff and exp:
        fmts = ["%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"]
        def parse(d):
            for fmt in fmts:
                try: return datetime.strptime(d.strip(), fmt)
                except ValueError: pass
            return None
        d_e, d_x = parse(eff), parse(exp)
        if d_e and d_x and d_e >= d_x:
            hard.append("Effective date is on or after expiration date")
    return hard, soft


# ══════════════════════════════════════════════════════════════════
#  FACTS EXTRACTION
# ══════════════════════════════════════════════════════════════════
def extract_facts(text: str) -> dict:
    if len(text) < 30:
        return {"facts": {}, "flags": {}}

    prompt = (
        'You are a carrier-grade insurance document analyzer. Extract every available data point.\n\n'
        'Return ONLY a valid JSON object with exactly these two top-level keys:\n\n'
        '"facts": {\n'
        '  "producer_name": string or null, "applicant_name": string or null,\n'
        '  "dba_name": string or null, "mailing_address": string or null,\n'
        '  "physical_address": string or null, "contact_name": string or null,\n'
        '  "contact_phone": string or null, "contact_email": string or null,\n'
        '  "fein": string or null, "entity_type": string or null,\n'
        '  "effective_date": string or null, "expiration_date": string or null,\n'
        '  "policy_number": string or null, "lines_of_business": [],\n'
        '  "total_revenue": string or null, "total_payroll": string or null,\n'
        '  "num_employees": string or null, "locations": [],\n'
        '  "operations_description": string or null, "prior_carrier": string or null,\n'
        '  "naics_code": string or null, "sic_code": string or null,\n'
        '  "years_in_business": string or null,\n'
        '  "gl_limits": string or null, "gl_aggregate": string or null,\n'
        '  "gl_each_occurrence": string or null, "gl_class_codes": [],\n'
        '  "gl_deductible": string or null,\n'
        '  "gl_form_type": string or null (occurrence or claims-made),\n'
        '  "retro_date": string or null, "additional_insured": string or null,\n'
        '  "property_building_value": string or null, "property_bpp_value": string or null,\n'
        '  "construction_type": string or null, "occupancy_type": string or null,\n'
        '  "year_built": string or null, "roof_year": string or null,\n'
        '  "sprinkler_system": string or null, "fire_protection_class": string or null,\n'
        '  "valuation_method": string or null (RCV or ACV),\n'
        '  "coinsurance_percentage": string or null,\n'
        '  "business_income_limit": string or null, "period_of_restoration": string or null,\n'
        '  "property_deductible_aop": string or null,\n'
        '  "property_deductible_wind": string or null,\n'
        '  "property_deductible_earthquake": string or null,\n'
        '  "property_deductible_flood": string or null,\n'
        '  "mortgagee_name": string or null,\n'
        '  "auto_liability_limit": string or null,\n'
        '  "auto_liability_structure": string or null (CSL or split),\n'
        '  "auto_deductible_comp": string or null,\n'
        '  "auto_deductible_collision": string or null,\n'
        '  "auto_vin_schedule": [], "auto_garaging_addresses": [],\n'
        '  "wc_payroll": string or null, "wc_payroll_by_state": {},\n'
        '  "wc_class_codes": [], "wc_xmod": string or null,\n'
        '  "wc_officer_exclusions": string or null,\n'
        '  "umbrella_limit": string or null, "umbrella_sir": string or null,\n'
        '  "umbrella_attachment_point": string or null,\n'
        '  "percent_subcontracted": string or null,\n'
        '  "contractor_type": string or null,\n'
        '  "num_claims": string or null, "loss_history_years": string or null,\n'
        '  "certificate_holder": string or null\n'
        '},\n\n'
        '"flags": {\n'
        '  "is_commercial_policy": boolean, "has_general_liability": boolean,\n'
        '  "has_property_coverage": boolean, "has_auto_coverage": boolean,\n'
        '  "has_workers_comp": boolean, "has_umbrella": boolean,\n'
        '  "has_multiple_locations": boolean, "has_loss_history": boolean,\n'
        '  "is_contractor": boolean, "has_certificate_request": boolean,\n'
        '  "is_certificate_doc": boolean,\n'
        '  "gl_is_claims_made": boolean,\n'
        '  "auto_has_physical_damage": boolean,\n'
        '  "auto_split_limits": boolean,\n'
        '  "wc_multi_state": boolean,\n'
        '  "wc_has_monopolistic_state": boolean,\n'
        '  "property_has_bi_coverage": boolean,\n'
        '  "property_has_peril_deductibles": boolean\n'
        '}\n\n'
        'Rules: Set wc_has_monopolistic_state=true if any location is in ND, OH, WA, or WY.\n'
        'Set wc_multi_state=true if payroll spans more than one state.\n'
        'Set gl_is_claims_made=true if GL policy form is claims-made.\n'
        'Set auto_split_limits=true if auto liability uses split limits (BI/person, BI/accident, PD).\n'
        'Set property_has_peril_deductibles=true if wind/hail, earthquake, or flood deductibles referenced.\n'
        'Return ONLY the JSON object, no markdown, no extra text.\n\n'
        f'Text:\n"""\n{text[:7000]}\n"""'
    )

    try:
        r   = client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[{"role": "user", "content": prompt}],
            temperature=0
        )
        raw = (r.choices[0].message.content or "").strip()
        if raw.startswith("```"):
            raw = raw.replace("```json", "").replace("```", "").strip()
        s, e = raw.find("{"), raw.rfind("}")
        if s != -1 and e != -1:
            raw = raw[s:e+1]
        result = json.loads(raw)
        return result
    except Exception as ex:
        logger.error(f"Facts extraction error: {ex}")
        return {"facts": {}, "flags": {}}

def merge_facts(docs: List[dict], primary: dict) -> Tuple[dict, dict]:
    mf, mg = {}, {}
    for d in docs:
        if d["filename"] != primary["filename"]:
            mf.update({k: v for k, v in d["facts"].items() if v})
            mg.update({k: v for k, v in d["flags"].items() if v})
    mf.update({k: v for k, v in primary["facts"].items() if v})
    mg.update({k: v for k, v in primary["flags"].items() if v})
    return mf, mg


# ══════════════════════════════════════════════════════════════════
#  TIER 1 / 2
# ══════════════════════════════════════════════════════════════════
TIER1_FIELDS  = {
    "producer_name": "Producer / Agency name",
    "applicant_name": "Applicant legal name",
    "mailing_address": "Applicant mailing address",
    "effective_date": "Proposed effective date",
    "lines_of_business": "Lines of business requested",
}
TIER1_CONTACT = ("contact_name", "contact_phone", "contact_email")

def check_tier1(facts: dict, flags: dict) -> Tuple[bool, List[str]]:
    if flags.get("is_certificate_doc") or flags.get("has_certificate_request"):
        return True, []
    missing = []
    for field, label in TIER1_FIELDS.items():
        val = facts.get(field)
        if not val or (isinstance(val, list) and not val):
            missing.append(label)
    if not any(facts.get(f) for f in TIER1_CONTACT):
        missing.append("Contact information")
    return len(missing) == 0, missing

TIER2_FIELDS = {
    "fein": "FEIN / Tax ID", "entity_type": "Business entity type",
    "operations_description": "Operations description", "total_revenue": "Annual revenue",
    "prior_carrier": "Prior carrier name", "num_employees": "Number of employees",
}

def check_tier2(facts: dict) -> Tuple[int, List[str]]:
    missing = [label for field, label in TIER2_FIELDS.items() if not facts.get(field)]
    score   = 100 - (len(missing) * (100 // max(len(TIER2_FIELDS), 1)))
    return score, missing


# ══════════════════════════════════════════════════════════════════
#  STOPS
# ══════════════════════════════════════════════════════════════════
def evaluate_stops(facts: dict, flags: dict) -> Tuple[List[str], List[str]]:
    hard, soft = run_field_validations(facts)

    # ── ACORD 125: always required for commercial submissions ─────────────────
    # (enforced upstream in tier1 gate — soft reminder here for cross-doc check)

    # ── ACORD 126 GL: claims-made requires retro date ─────────────────────────
    if flags.get("gl_is_claims_made"):
        if not facts.get("retro_date"):
            soft.append("GL policy is claims-made — retro date is required for carrier submission")
    if flags.get("has_general_liability") and not facts.get("total_revenue") and not facts.get("total_payroll"):
        soft.append("GL coverage detected but no revenue or payroll found — required for exposure rating")

    # ── ACORD 140 Property: Minimum Viable COPE = hard stop ───────────────────
    if flags.get("has_property_coverage"):
        min_cope = {
            "locations":             bool(facts.get("locations")),
            "occupancy_type":        bool(facts.get("occupancy_type")),
            "construction_type":     bool(facts.get("construction_type")),
            "building_or_bpp_value": bool(facts.get("property_building_value") or facts.get("property_bpp_value")),
        }
        missing_min = [k.replace("_", " ") for k, v in min_cope.items() if not v]
        if missing_min:
            hard.append("Property Minimum Viable COPE incomplete — missing: " + ", ".join(missing_min))
        else:
            # Carrier-grade COPE soft stops
            carrier_cope = {
                "year_built":            bool(facts.get("year_built")),
                "roof_year":             bool(facts.get("roof_year")),
                "sprinkler_system":      bool(facts.get("sprinkler_system")),
                "fire_protection_class": bool(facts.get("fire_protection_class")),
                "valuation_method":      bool(facts.get("valuation_method")),
                "coinsurance_percentage":bool(facts.get("coinsurance_percentage")),
            }
            missing_c = [k.replace("_", " ") for k, v in carrier_cope.items() if not v]
            if missing_c:
                soft.append("Carrier-Grade COPE incomplete — SQS capped at 85. Missing: " + ", ".join(missing_c))

        # BI coverage: if BI limit present, period of restoration required
        if flags.get("property_has_bi_coverage"):
            if facts.get("business_income_limit") and not facts.get("period_of_restoration"):
                soft.append("Business Income limit present but Period of Restoration is missing — required by carriers")
            elif not facts.get("business_income_limit"):
                soft.append("Business Income coverage detected — BI limit and Period of Restoration should be provided")

        # Peril deductibles referenced but undefined — per decision tree this is a hard stop
        if flags.get("property_has_peril_deductibles"):
            missing_perils = []
            if not facts.get("property_deductible_wind"):
                missing_perils.append("wind/hail")
            if not facts.get("property_deductible_earthquake"):
                missing_perils.append("earthquake")
            if not facts.get("property_deductible_flood"):
                missing_perils.append("flood")
            if missing_perils:
                soft.append("Peril-specific deductibles referenced — please define amounts for: " + ", ".join(missing_perils))

        # Valuation method missing — soft block
        if not facts.get("valuation_method"):
            soft.append("Property valuation method not specified — select RCV (Replacement Cost Value) or ACV (Actual Cash Value)")

    # ── Workers Comp: payroll required ────────────────────────────────────────
    if flags.get("has_workers_comp"):
        if not facts.get("wc_payroll") and not facts.get("total_payroll"):
            soft.append("Workers Comp detected but payroll is missing — required for WC rating")
        # Monopolistic WC states — soft warning (middle-ground mode)
        if flags.get("wc_has_monopolistic_state"):
            soft.append("Monopolistic WC state detected (ND/OH/WA/WY) — WC for these states must be handled through the state fund, not private carriers")
        # Multi-state payroll breakdown
        if flags.get("wc_multi_state") and not facts.get("wc_payroll_by_state"):
            soft.append("Multi-state WC exposure detected — payroll breakdown by state and class code is required")

    # ── Umbrella: underlying limits required ──────────────────────────────────
    if flags.get("has_umbrella"):
        if not facts.get("gl_limits") and not facts.get("auto_liability_limit"):
            hard.append("Umbrella detected but no underlying GL or Auto limits found — umbrella cannot attach without required underlying")

    # ── ACORD 126 GL: class code advisory ─────────────────────────────────────
    if flags.get("has_general_liability"):
        codes = facts.get("gl_class_codes", [])
        if isinstance(codes, list) and not codes:
            soft.append("GL coverage detected but no class codes found — class codes are required for exposure rating")

    return hard, soft


# ══════════════════════════════════════════════════════════════════
#  FORM MATCHING
# ══════════════════════════════════════════════════════════════════
def stage1_filter(flags: dict, all_forms: List[dict]) -> List[dict]:
    """
    Filter candidate forms based on active flags.
    Only returns forms we have PDF templates for (handled by filter_available_forms upstream).
    Always includes ACORD_125 for commercial submissions.
    """
    active     = {k for k, v in flags.items() if v}
    candidates = []
    seen       = set()

    for form in all_forms:
        fid = form["form_id"]
        if fid in seen: continue
        include = False

        # Always include ACORD 125 for commercial submissions
        if form.get("always_include"):
            include = True
        # Match against declared flags
        elif set(form.get("matching_flags", [])) & active:
            include = True
        # Decision-tree specific rules for available forms
        elif fid == "ACORD_126" and (flags.get("has_general_liability") or flags.get("is_contractor")):
            include = True
        elif fid == "ACORD_140" and flags.get("has_property_coverage"):
            include = True
        elif fid == "ACORD_25" and (flags.get("has_certificate_request") or flags.get("is_certificate_doc")):
            include = True

        if include:
            candidates.append(form)
            seen.add(fid)

    return candidates

def stage2_ai_match(facts: dict, flags: dict, candidates: List[dict]) -> List[dict]:
    """
    AI ranking of candidate forms. Only ranks forms we have PDF templates for.
    ACORD 125 is always first for commercial submissions.
    """
    slim = [{"form_id": f["form_id"], "form_name": f["form_name"],
             "description": f.get("description", ""),
             "matching_keywords": f.get("matching_keywords", [])} for f in candidates]

    prompt = (
        "You are a carrier-grade insurance submission expert.\n"
        "Rank these candidate ACORD forms by relevance to the extracted document data.\n"
        "Only recommend forms from the provided candidate list — do not invent new form IDs.\n\n"
        "Rules:\n"
        "- ACORD_125 is ALWAYS required first for any commercial submission\n"
        "- ACORD_126 if GL coverage present\n"
        "- ACORD_140 if property coverage, buildings, or locations present\n"
        "- ACORD_25 only if certificate holder explicitly requested\n\n"
        f"Facts: {json.dumps(facts, indent=2)}\n"
        f"Flags: {json.dumps(flags, indent=2)}\n"
        f"Candidates: {json.dumps(slim, indent=2)}\n\n"
        "Return ONLY a raw JSON array sorted by confidence descending.\n"
        '[{"form_id":"ACORD_XXX","form_name":"...","confidence":0.95,"reason":"one sentence"}]'
    )
    try:
        r   = client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[{"role": "user", "content": prompt}], temperature=0)
        raw = (r.choices[0].message.content or "").strip()
        if raw.startswith("```"):
            raw = raw.replace("```json","").replace("```","").strip()
        s, e = raw.find("["), raw.rfind("]")
        recs = json.loads(raw[s:e+1]) if s != -1 and e != -1 else []
        if not isinstance(recs, list): recs = []

        # Filter to only valid candidate form IDs
        valid_ids = {f["form_id"] for f in candidates}
        recs = [r for r in recs if r.get("form_id") in valid_ids]

        # Always ensure ACORD_125 for commercial submissions
        is_cert_only = flags.get("is_certificate_doc") and not flags.get("is_commercial_policy")
        if not is_cert_only and not any(r.get("form_id") == "ACORD_125" for r in recs):
            a125 = next((f for f in candidates if f["form_id"] == "ACORD_125"), None)
            if a125:
                recs.insert(0, {"form_id":"ACORD_125","form_name":a125["form_name"],
                                 "confidence":0.99,"reason":"Always required for commercial submissions (ACORD decision tree master rule)"})

        recs.sort(key=lambda x: x.get("confidence", 0), reverse=True)
        return recs
    except Exception as ex:
        logger.error(f"Stage 2 error: {ex}")
        return [{"form_id":"ACORD_125","form_name":"ACORD 125 - Commercial Insurance Application",
                 "confidence":0.99,"reason":"Default — always required for commercial submissions"}]

def match_forms(facts: dict, flags: dict, all_forms: List[dict]) -> List[dict]:
    candidates = stage1_filter(flags, all_forms) or all_forms
    return stage2_ai_match(facts, flags, candidates)


# ══════════════════════════════════════════════════════════════════
#  CROSS-FORM VALIDATION
# ══════════════════════════════════════════════════════════════════
def cross_validate(facts: dict, flags: dict, selected_form_ids: List[str]) -> List[dict]:
    issues = []
    def _num(s):
        try: return float(str(s).replace(",","").replace("$","").strip()) if s else None
        except: return None

    # ── Identity consistency (ACORD 125 anchor) ───────────────────────────────
    # Named insured must be present (checked in tier1 — reminder here)
    if not facts.get("applicant_name"):
        issues.append({"type":"hard_stop","message":"Named insured missing — required on all forms"})

    # FEIN consistency: if present it must not be ambiguous
    fein = facts.get("fein", "")
    if fein and len(str(fein).replace("-","").replace(" ","")) not in (9, 0):
        issues.append({"type":"warning","message":f"FEIN format appears invalid: '{fein}' — verify before submission"})

    # Effective date must be present
    if not facts.get("effective_date"):
        issues.append({"type":"warning","message":"Policy effective date missing — required for all ACORD forms"})

    # Location count: if ACORD 140 selected, locations must be present
    if "ACORD_140" in selected_form_ids and not facts.get("locations"):
        issues.append({"type":"hard_stop","message":"ACORD 140 selected but no property locations found — address required per Minimum Viable COPE"})

    # ── ACORD 126 GL cross-checks ─────────────────────────────────────────────
    if flags.get("has_general_liability"):
        if "ACORD_126" not in selected_form_ids:
            issues.append({"type":"warning","message":"GL coverage detected — ACORD 126 should be included for complete submission"})
        # GL class codes vs operations alignment
        codes = facts.get("gl_class_codes", [])
        ops   = facts.get("operations_description", "")
        if isinstance(codes, list) and codes and not ops:
            issues.append({"type":"warning","message":"GL class codes present but no operations description — carriers require operations narrative to validate class codes"})
        # Contractor: subcontractor check
        if flags.get("is_contractor"):
            pct = _num(facts.get("percent_subcontracted"))
            wc  = _num(facts.get("wc_payroll") or facts.get("total_payroll"))
            if pct and pct > 30 and not wc:
                issues.append({"type":"warning","message":f"High subcontracting ({pct:.0f}%) with no WC payroll — possible exposure gap; verify subcontractor COIs"})

    # ── WC payroll vs total payroll ────────────────────────────────────────────
    wc_pay, tot_pay = _num(facts.get("wc_payroll")), _num(facts.get("total_payroll"))
    if wc_pay and tot_pay and tot_pay > 0:
        diff_pct = abs(wc_pay - tot_pay) / tot_pay
        if diff_pct > 0.20:
            issues.append({"type":"warning","message":f"WC payroll (${wc_pay:,.0f}) differs from total payroll (${tot_pay:,.0f}) by {diff_pct*100:.0f}% — reconcile before submission"})

    # ── Revenue vs payroll sanity ──────────────────────────────────────────────
    rev = _num(facts.get("total_revenue"))
    if rev and tot_pay and tot_pay > 0 and rev > 0:
        ratio = tot_pay / rev
        if ratio > 0.85:
            issues.append({"type":"warning","message":f"Payroll (${tot_pay:,.0f}) is {ratio*100:.0f}% of revenue (${rev:,.0f}) — unusually high; verify figures"})

    # ── ACORD 140 Property cross-checks ───────────────────────────────────────
    if "ACORD_140" in selected_form_ids:
        if flags.get("property_has_bi_coverage") and not facts.get("business_income_limit"):
            issues.append({"type":"warning","message":"Business Income coverage detected on ACORD 140 — BI limit and Period of Restoration required"})
        if not facts.get("valuation_method"):
            issues.append({"type":"warning","message":"Property valuation method not specified on ACORD 140 — select RCV or ACV"})

    # ── Umbrella underlying limits ─────────────────────────────────────────────
    if "ACORD_131" in selected_form_ids and not facts.get("gl_limits"):
        issues.append({"type":"hard_stop","message":"Umbrella selected but GL limits missing — umbrella cannot attach without underlying GL"})

    # ── GL coverage: advisory to add ACORD 126 ────────────────────────────────
    # (already checked above — no duplicate)

    return issues


# ══════════════════════════════════════════════════════════════════
#  SQS
# ══════════════════════════════════════════════════════════════════
def calculate_sqs(facts, flags, mapped_data, form_schema,
                  selected_form_ids, hard_stops, soft_stops, tier2_score,
                  form_id=None, schema_size=None, fields_mapped=None) -> dict:
    """Per-form SQS: each form gets scored on its own specific fields."""
    breakdown     = {}
    issues        = []
    recommendations = []
    fraud_penalty = 0

    fid = form_id or (selected_form_ids[0] if selected_form_ids else "UNKNOWN")
    is_cert_only = fid == "ACORD_25" or flags.get("is_certificate_doc", False)

    total_fields  = schema_size  if schema_size  is not None else len(form_schema)
    filled_fields = fields_mapped if fields_mapped is not None else sum(
        1 for v in mapped_data.values()
        if v is not None and str(v).strip() not in ("", "null", "None")
    )
    fill_rate = int((filled_fields / total_fields) * 100) if total_fields > 0 else 0

    # ── 1. Structural Completeness (25%) ──────────────────────────────────────
    if is_cert_only:
        cert_checks = [
            bool(facts.get("applicant_name") or facts.get("certificate_holder")),
            bool(facts.get("effective_date")),
            bool(facts.get("policy_number")),
            bool(facts.get("gl_limits") or facts.get("gl_aggregate")),
        ]
        struct = int(sum(cert_checks) / len(cert_checks) * 100)

    elif fid == "ACORD_125":
        chks = [
            bool(facts.get("applicant_name")),
            bool(facts.get("mailing_address")),
            bool(facts.get("effective_date")),
            bool(facts.get("lines_of_business")),
            bool(facts.get("contact_name") or facts.get("contact_phone") or facts.get("contact_email")),
            bool(facts.get("producer_name")),
        ]
        struct = int(sum(chks) / len(chks) * 100)
        missing = [l for l, ok in zip(
            ["applicant name","mailing address","effective date","lines of business","contact info","producer name"],
            chks) if not ok]
        if missing:
            recommendations.append("ACORD 125 missing required fields: " + ", ".join(missing))

    elif fid == "ACORD_126":
        chks = [
            bool(facts.get("gl_limits") or facts.get("gl_aggregate") or facts.get("gl_each_occurrence")),
            bool(facts.get("gl_class_codes")),
            bool(facts.get("operations_description")),
            bool(facts.get("total_payroll") or facts.get("total_revenue")),
            bool(facts.get("gl_form_type")),
        ]
        struct = int(sum(chks) / len(chks) * 100)
        if not facts.get("gl_class_codes"):
            issues.append("GL class codes missing — required for ACORD 126")
            recommendations.append("Provide GL class codes for each operation")
        if not facts.get("gl_form_type"):
            recommendations.append("Specify GL form type: occurrence or claims-made")

    elif fid == "ACORD_140":
        min_cope = [
            bool(facts.get("locations")), bool(facts.get("occupancy_type")),
            bool(facts.get("construction_type")),
            bool(facts.get("property_building_value") or facts.get("property_bpp_value")),
        ]
        if not all(min_cope):
            struct = 0
            issues.append("Minimum Viable COPE incomplete — ACORD 140 submission blocked")
            recommendations.append("Required: street address, occupancy, construction type, building/BPP value")
        else:
            carrier_cope = [bool(facts.get(k)) for k in
                ["year_built","roof_year","sprinkler_system",
                 "fire_protection_class","valuation_method","coinsurance_percentage"]]
            struct = int(60 + (sum(carrier_cope) / len(carrier_cope)) * 40)
            mc = [l for l, ok in zip(
                ["year built","roof year","sprinkler system","fire protection class",
                 "valuation method","coinsurance %"], carrier_cope) if not ok]
            if mc:
                recommendations.append("For Carrier-Grade COPE provide: " + ", ".join(mc))
    else:
        struct = fill_rate
    breakdown["structural_completeness"] = struct

    # ── 2. Exposure Consistency (25%) ─────────────────────────────────────────
    if fid == "ACORD_125":
        chks = [
            bool(facts.get("total_revenue") or facts.get("total_payroll")),
            bool(facts.get("operations_description")),
            bool(facts.get("num_employees")),
            bool(facts.get("fein")),
            bool(facts.get("entity_type")),
        ]
        exp_score = int(sum(chks) / len(chks) * 100)
        if facts.get("naics_code") or facts.get("sic_code"):
            exp_score = min(100, exp_score + 5)
    elif fid == "ACORD_126":
        chks = [
            bool(facts.get("gl_class_codes")),
            bool(facts.get("total_payroll") or facts.get("total_revenue")),
            bool(facts.get("operations_description")),
            bool(facts.get("gl_limits")),
        ]
        exp_score = int(sum(chks) / len(chks) * 100)
        if isinstance(facts.get("gl_class_codes"), list) and facts.get("gl_class_codes"):
            exp_score = min(100, exp_score + 10)
        else:
            exp_score = max(0, exp_score - 15)
            recommendations.append("Add GL class codes — critical for exposure rating")
    elif fid == "ACORD_140":
        chks = [
            bool(facts.get("valuation_method")),
            bool(facts.get("coinsurance_percentage") or facts.get("property_deductible_aop")),
            bool(facts.get("property_building_value") or facts.get("property_bpp_value")),
            bool(facts.get("occupancy_type")),
        ]
        exp_score = int(sum(chks) / len(chks) * 100)
        if not facts.get("valuation_method"):
            exp_score = max(0, exp_score - 15)
            recommendations.append("Specify RCV or ACV valuation method on ACORD 140")
    else:
        chks = [
            bool(facts.get("total_revenue") or facts.get("total_payroll")),
            bool(facts.get("operations_description")),
        ]
        exp_score = int(sum(chks) / len(chks) * 100)
    breakdown["exposure_consistency"] = exp_score

    # ── 3. Property Integrity (15%) ───────────────────────────────────────────
    if fid == "ACORD_140":
        prop = struct   # COPE completeness IS the property integrity score
        if flags.get("property_has_bi_coverage") and facts.get("business_income_limit") and not facts.get("period_of_restoration"):
            prop = max(0, prop - 8)
            recommendations.append("Business Income: add Period of Restoration to ACORD 140")
        if flags.get("property_has_peril_deductibles"):
            d = sum(bool(facts.get(f)) for f in ["property_deductible_wind","property_deductible_earthquake","property_deductible_flood"])
            if d == 0:
                prop = max(0, prop - 10)
                recommendations.append("Define peril deductibles: wind/hail, earthquake, flood")
    elif flags.get("has_property_coverage"):
        min_ok = all([bool(facts.get("locations")), bool(facts.get("occupancy_type")),
                      bool(facts.get("construction_type")),
                      bool(facts.get("property_building_value") or facts.get("property_bpp_value"))])
        if not min_ok:
            prop = 0
            issues.append("Minimum Viable COPE incomplete — property blocked")
        else:
            cc = [bool(facts.get(k)) for k in ["year_built","roof_year","sprinkler_system","fire_protection_class","valuation_method","coinsurance_percentage"]]
            prop = int(60 + (sum(cc)/len(cc))*40)
    else:
        prop = 100
    breakdown["property_integrity"] = prop

    # ── 4. Loss History Alignment (15%) ──────────────────────────────────────
    has_loss    = flags.get("has_loss_history") or bool(facts.get("num_claims"))
    has_carrier = bool(facts.get("prior_carrier"))
    loss_score  = 90 if (has_loss and has_carrier) else 80 if has_loss else 65 if has_carrier else 50
    if not has_loss:
        recommendations.append("Attach 3–5 years of loss runs to improve SQS")
    breakdown["loss_history_alignment"] = loss_score

    # ── 5. Umbrella & Limit Adequacy (10%) ────────────────────────────────────
    if flags.get("has_umbrella"):
        has_underlying = bool(facts.get("gl_limits") or facts.get("auto_liability_limit"))
        umbrella_score = 100 if has_underlying else 0
        if not has_underlying:
            issues.append("Umbrella detected but no underlying GL/Auto limits found")
            recommendations.append("Provide underlying GL/Auto limits for umbrella attachment")
    else:
        umbrella_score = 100
    breakdown["umbrella_limit_adequacy"] = umbrella_score

    # ── 6. Narrative Quality (10%) ────────────────────────────────────────────
    narrative_score = min(tier2_score, 100)
    if len(str(facts.get("operations_description") or "")) > 50:
        narrative_score = min(100, narrative_score + 10)
    breakdown["narrative_quality"] = narrative_score

    # ── Weights ───────────────────────────────────────────────────────────────
    weights = {"structural_completeness":0.25,"exposure_consistency":0.25,
               "property_integrity":0.15,"loss_history_alignment":0.15,
               "umbrella_limit_adequacy":0.10,"narrative_quality":0.10}
    raw_score = int(sum(breakdown[k] * w for k, w in weights.items()))

    cope_hard  = fid == "ACORD_140" and prop == 0
    umb_fail   = flags.get("has_umbrella") and umbrella_score == 0
    if hard_stops or cope_hard or umb_fail:
        raw_score = min(raw_score, 60)
    elif soft_stops:
        raw_score = min(raw_score, 85)
    raw_score = max(0, raw_score - fraud_penalty)

    tier, tc = (("Carrier-Ready","green") if raw_score>=90 else
                ("Review-Ready","yellow") if raw_score>=75 else
                ("At-Risk","orange")      if raw_score>=60 else ("Decline-Prone","red"))
    routing = ("auto_quote" if raw_score>=85 else "review" if raw_score>=65
               else "full_review" if raw_score>=40 else "hold")

    # Top 3 risk drivers — score only, no pts
    risk_drivers = [
        {"component": k.replace("_"," ").title(), "score": v}
        for k, v in sorted(breakdown.items(), key=lambda x: x[1])[:3] if v < 90
    ]

    return {
        "sqs_score": raw_score, "tier": tier, "tier_color": tc,
        "grade": "A" if raw_score>=90 else "B" if raw_score>=80 else "C" if raw_score>=70 else "D" if raw_score>=60 else "F",
        "routing_decision": routing,
        "breakdown": breakdown, "risk_drivers": risk_drivers,
        "issues": issues, "recommendations": recommendations,
        "fraud_penalty": fraud_penalty, "fill_rate": fill_rate, "form_id": fid,
    }

def _collect_fields_pikepdf(arr, results: dict):
    for item in arr:
        try:
            t    = item.get("/T", None)
            kids = item.get("/Kids", None)
            ft   = str(item.get("/FT", ""))
            tu   = str(item.get("/TU", ""))[:80]
            ff   = int(item.get("/Ff", 0) or 0)   # field flags — bit 2 = required
            if t:
                results[str(t)] = {"ft": ft, "tu": tu, "required": bool(ff & 2)}
            if kids:
                _collect_fields_pikepdf(kids, results)
        except Exception:
            pass

def extract_form_schema(path: str) -> dict:
    if not os.path.exists(path):
        return {}
    try:
        pdf = pikepdf.open(path)
        if "/AcroForm" not in pdf.Root:
            pdf.close(); return {}
        schema = {}
        _collect_fields_pikepdf(pdf.Root["/AcroForm"]["/Fields"], schema)
        pdf.close()
        logger.info(f"Schema: {len(schema)} fields from {os.path.basename(path)}")
        return schema
    except Exception as ex:
        logger.error(f"extract_form_schema error: {ex}")
        return {}


# ══════════════════════════════════════════════════════════════════
#  AI MAPPING + CONFIDENCE TAGGING
# ══════════════════════════════════════════════════════════════════
_ACORD_FIELD_RULES = [
    ("Producer_FullName","producer_name"),("Producer_CustomerIdentifier","producer_name"),
    ("Producer_ContactPerson_FullName","contact_name"),("Producer_ContactPerson_Phone","contact_phone"),
    ("Producer_ContactPerson_Email","contact_email"),
    ("Producer_MailingAddress_LineOne","_addr_line1"),("Producer_MailingAddress_LineTwo","_addr_line2"),
    ("Producer_MailingAddress_CityName","_addr_city"),("Producer_MailingAddress_StateOrProv","_addr_state"),
    ("Producer_MailingAddress_PostalCode","_addr_zip"),
    ("NamedInsured_FullName","applicant_name"),
    ("NamedInsured_MailingAddress_LineOne","_addr_line1"),("NamedInsured_MailingAddress_LineTwo","_addr_line2"),
    ("NamedInsured_MailingAddress_CityName","_addr_city"),("NamedInsured_MailingAddress_StateOrProv","_addr_state"),
    ("NamedInsured_MailingAddress_PostalCode","_addr_zip"),
    ("Policy_PolicyNumberIdentifier","policy_number"),
    ("Policy_EffectiveDate","effective_date"),("Policy_ExpirationDate","expiration_date"),
    ("Form_CompletionDate","effective_date"),("Insurer_FullName","prior_carrier"),
    ("GeneralLiability_EachOccurrence","gl_each_occurrence"),
    ("GeneralLiability_GeneralAggregate","gl_aggregate"),("GeneralLiability_Aggregate","gl_aggregate"),
    ("GeneralAggregate","gl_aggregate"),("EachOccurrence","gl_each_occurrence"),
    ("CommercialProperty_Premises_LimitAmount","property_building_value"),
    ("CommercialStructure_Construction_TypeCode","construction_type"),
    ("CommercialStructure_YearBuilt","year_built"),("CommercialStructure_Roof_Year","roof_year"),
    ("CommercialStructure_Occupancy","occupancy_type"),
    ("CertificateHolder_FullName","certificate_holder"),
    ("AutoLiability_CombinedSingleLimit","auto_liability_limit"),
    ("WorkersCompensation_Payroll","wc_payroll"),("Umbrella_EachOccurrence","umbrella_limit"),
]

def _parse_address(addr: str) -> dict:
    if not addr: return {}
    parts  = [p.strip() for p in addr.split(",")]
    result = {}
    if len(parts) >= 1: result["line1"] = parts[0]
    if len(parts) >= 3:
        last = parts[-1].strip().split()
        if len(last) >= 2:
            result["state"] = last[-2]; result["zip"] = last[-1]
        result["city"] = parts[-2]
    return result

def _resolve_special(key: str, facts: dict, prefix: str) -> str:
    if prefix == "_addr":
        raw = facts.get("mailing_address", "")
    elif prefix == "_loc":
        locs = facts.get("locations", [])
        raw  = locs[0] if isinstance(locs, list) and locs else facts.get("mailing_address","")
    else:
        raw = facts.get("mailing_address", "")
    parsed = _parse_address(raw)
    suffix = key.split("_")[-1]
    return parsed.get(suffix, "") or ""

def _deterministic_map(field_name: str, facts: dict):
    for pattern, fact_key in _ACORD_FIELD_RULES:
        if pattern in field_name:
            if fact_key is None: return None
            if fact_key.startswith("_"):
                return _resolve_special(fact_key, facts, "_" + fact_key.split("_")[1]) or None
            val = facts.get(fact_key)
            if isinstance(val, list): return str(val[0]) if val else None
            return str(val) if val is not None else None
    return "UNMATCHED"


def map_facts_to_form(facts: dict, schema: dict) -> Tuple[dict, dict]:
    """Returns (mapped_data, confidence_map).
    confidence_map values: 'filled' | 'missing_required' | 'low_confidence'
    """
    if not schema:
        return {}, {}

    mapped      = {}
    unmatched   = {}
    confidence  = {}

    for field in schema.keys():
        result = _deterministic_map(field, facts)
        if result == "UNMATCHED":
            unmatched[field] = schema[field]
        else:
            mapped[field] = result

    # AI batch for unmatched fields
    if unmatched:
        BATCH         = 40
        unmatched_keys = list(unmatched.keys())
        ai_mapped: dict = {}
        for batch_start in range(0, len(unmatched_keys), BATCH):
            batch_keys  = unmatched_keys[batch_start:batch_start + BATCH]
            batch_hints = []
            for k in batch_keys:
                info = unmatched[k] if isinstance(unmatched[k], dict) else {}
                tu   = info.get("tu","")[:60] if info else ""
                batch_hints.append(k + (f"  # {tu}" if tu else ""))

            prompt = (
                "Map these PDF form fields to insurance facts. "
                "Return ONLY JSON. Use null if no match. Do not fabricate.\n\n"
                f"Facts: {json.dumps(facts, indent=2)}\n\n"
                f"Fields: {json.dumps(batch_hints)}\n\n"
                "Output:"
            )
            try:
                r   = client.chat.completions.create(
                    model="llama-3.1-8b-instant",
                    messages=[{"role":"user","content":prompt}], temperature=0)
                raw = (r.choices[0].message.content or "").strip()
                if raw.startswith("```"):
                    raw = raw.replace("```json","").replace("```","").strip()
                s, e = raw.find("{"), raw.rfind("}")
                if s != -1 and e != -1:
                    ai_mapped.update(json.loads(raw[s:e+1]))
            except Exception as ex:
                logger.warning(f"AI batch failed: {ex}")
        mapped.update(ai_mapped)

    # Build confidence map
    for field, meta in schema.items():
        val       = mapped.get(field)
        has_value = val is not None and str(val).strip() not in ("", "null", "None")
        is_req    = meta.get("required", False) if isinstance(meta, dict) else False

        # Fields filled from unmatched (AI-mapped) are "low_confidence"
        was_ai = field in unmatched and field in mapped and mapped[field] is not None

        if has_value:
            confidence[field] = "low_confidence" if was_ai else "filled"
        elif is_req:
            confidence[field] = "missing_required"
        else:
            confidence[field] = "low_confidence"   # optional but empty

    total_filled = sum(1 for v in mapped.values()
                       if v is not None and str(v).strip() not in ("","null","None"))
    logger.info(f"Mapped {total_filled}/{len(schema)} fields")
    return mapped, confidence


# ══════════════════════════════════════════════════════════════════
#  PDF FILLING
# ══════════════════════════════════════════════════════════════════


def _fill_and_highlight(arr, data: dict, confidence: dict, counter: list):
    """
    Fill fields and apply highlight colors based on confidence:
      - filled / manually edited : no highlight (white background)
      - missing_required         : yellow  (#FFFF00) — user must complete
      - low_confidence           : pink    (#FFB6C1) — user should review
    """
    YELLOW = pikepdf.Array([pikepdf.Real(1.0), pikepdf.Real(1.0), pikepdf.Real(0.0)])   # RGB yellow
    PINK   = pikepdf.Array([pikepdf.Real(1.0), pikepdf.Real(0.71), pikepdf.Real(0.76)]) # RGB light pink
    WHITE  = pikepdf.Array([pikepdf.Real(1.0), pikepdf.Real(1.0), pikepdf.Real(1.0)])   # RGB white

    for item in arr:
        try:
            t    = item.get("/T", None)
            kids = item.get("/Kids", None)
            if t:
                name = str(t)
                val  = data.get(name)
                conf = confidence.get(name, "low_confidence")

                # Fill value
                if val is not None and str(val).strip() not in ("", "null", "None"):
                    item["/V"] = pikepdf.String(str(val))
                    if "/AP" in item:
                        del item["/AP"]
                    counter[0] += 1

                # Apply background color based on confidence
                if conf == "filled":
                    item["/MK"] = pikepdf.Dictionary(**{"/BG": WHITE})
                elif conf == "missing_required":
                    item["/MK"] = pikepdf.Dictionary(**{"/BG": YELLOW})
                else:
                    # low_confidence — pink highlight to flag for review
                    item["/MK"] = pikepdf.Dictionary(**{"/BG": PINK})

            if kids:
                _fill_and_highlight(kids, data, confidence, counter)
        except Exception:
            pass




def fill_pdf(template_path: str, data: dict, confidence: Optional[dict] = None) -> bytes:
    try:
        pdf  = pikepdf.open(template_path)
        if "/AcroForm" in pdf.Root:
            acro = pdf.Root["/AcroForm"]
            acro["/NeedAppearances"] = pikepdf.Boolean(True)
            counter = [0]
            _fill_and_highlight(
                acro.get("/Fields", []),
                data,
                confidence or {},
                counter
            )
            logger.info(f"fill_pdf: wrote {counter[0]} field values with highlights")
        else:
            logger.warning("fill_pdf: no AcroForm")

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
#  BULK FORM PROCESSING HELPER
# ══════════════════════════════════════════════════════════════════
def process_single_form(form_meta: dict, session: dict) -> dict:
    """Process one form: schema → map → fill → per-form SQS. Returns result dict."""
    tpl       = os.path.join(TEMPLATE_DIR, form_meta["template_file"])
    schema    = extract_form_schema(tpl)
    mapped, confidence = map_facts_to_form(session["facts"], schema)
    selected_ids = session.get("selected_form_ids", []) + [form_meta["form_id"]]
    cross     = cross_validate(session["facts"], session["flags"], selected_ids)

    # Per-form SQS: pass just this form's ID so scoring reflects this form's completeness
    sqs = calculate_sqs(
        facts=session["facts"], flags=session["flags"],
        mapped_data=mapped, form_schema=schema,
        selected_form_ids=[form_meta["form_id"]],   # ← single form for per-form score
        hard_stops=session.get("hard_stops", []),
        soft_stops=session.get("soft_stops", []),
        tier2_score=session.get("tier2_score", 50),
        form_id=form_meta["form_id"],               # ← form-specific scoring context
        schema_size=len(schema),
        fields_mapped=sum(1 for v in mapped.values()
                          if v is not None and str(v).strip() not in ("","null","None")),
    )
    pdf_bytes = fill_pdf(tpl, mapped, confidence)
    return {
        "form_id":    form_meta["form_id"],
        "form_name":  form_meta["form_name"],
        "form":       form_meta,
        "schema":     schema,
        "mapped":     mapped,
        "confidence": confidence,
        "sqs":        sqs,
        "cross":      cross,
        "pdf_bytes":  pdf_bytes,
    }


# ══════════════════════════════════════════════════════════════════
#  API ENDPOINTS
# ══════════════════════════════════════════════════════════════════
@app.get("/")
def home():
    return {"message": "Acordly API v11.0", "status": "operational"}

@app.get("/api/health")
def health():
    try:
        conn = get_db(); cur = conn.cursor()
        cur.execute("SELECT COUNT(*) as c FROM users")
        count = cur.fetchone()['c']
        cur.close(); conn.close()
        cur.execute("SELECT COUNT(*) as c FROM processing_sessions")
        ps_count = cur.fetchone()['c']
        cur.close(); conn.close()
        return {"status":"healthy","users":count,"active_sessions":ps_count}
    except Exception as e:
        return {"status":"error","detail":str(e)}


@app.post("/api/upload-declaration")
async def upload_declaration(
    files: List[UploadFile] = File(...),
    current_user: dict = Depends(get_current_user)
):
    # ── Payment gate — re-fetch fresh from DB ─────────────────────
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT payment_status, subscription_tier FROM users WHERE id = %s", (current_user['id'],))
    row = cur.fetchone(); cur.close(); conn.close()
    if row:
        ps = dict(row).get('payment_status', 'ok') or 'ok'
        if ps == 'suspended':
            raise HTTPException(403, "Account suspended due to non-payment. Please contact billing@acordly.ai.")
        if ps == 'archived':
            raise HTTPException(403, "Account archived. Please contact support@acordly.ai to restore your data.")
        if ps == 'soft_locked':
            raise HTTPException(403, "Account soft-locked due to overdue payment. You can still download existing forms but cannot upload new content. Please update your billing.")

    try:
        all_paths = []
        for f in files:
            path = os.path.join(UPLOAD_DIR, f.filename)
            with open(path, "wb") as fp:
                fp.write(await f.read())
            ext = os.path.splitext(f.filename.lower())[1]
            if ext == '.zip':
                all_paths.extend(extract_zip(path))
            elif ext == '.pdf' or ext in SUPPORTED_IMG:
                all_paths.append(path)

        if not all_paths:
            raise HTTPException(400, "No supported files found")

        processed_docs = []
        for path in all_paths:
            text = extract_text(path)
            if len(text) < 30:
                logger.warning(f"Skipping {os.path.basename(path)} — insufficient text")
                continue
            doc_type  = identify_doc_type(text)
            extracted = extract_facts(text)
            processed_docs.append({
                "filename": os.path.basename(path),
                "path":     path,
                "doc_type": doc_type,
                "text":     text,
                "facts":    extracted.get("facts", {}),
                "flags":    extracted.get("flags", {}),
            })

        if not processed_docs:
            raise HTTPException(400, "No readable text found in uploaded files")

        primary            = select_primary_truth(processed_docs)
        merged_facts, mflags = merge_facts(processed_docs, primary)
        tier1_ok, tier1_missing = check_tier1(merged_facts, mflags)

        if not tier1_ok:
            return JSONResponse({
                "success": False, "gate": "tier1_fail",
                "message": "Submission missing required fields",
                "missing_fields": tier1_missing, "flags": mflags,
            })

        tier2_score, tier2_missing = check_tier2(merged_facts)
        hard_stops, soft_stops     = evaluate_stops(merged_facts, mflags)
        all_forms                  = load_all_forms()
        available_forms            = filter_available_forms(all_forms)
        recommendations            = match_forms(merged_facts, mflags, available_forms)

        sid = new_processing_session({
            "user_id":       current_user['id'],
            "docs":          processed_docs,
            "primary_doc":   primary["filename"],
            "facts":         merged_facts,
            "flags":         mflags,
            "tier2_score":   tier2_score,
            "tier2_missing": tier2_missing,
            "hard_stops":    hard_stops,
            "soft_stops":    soft_stops,
            "all_forms":     available_forms,
            "recommendations": recommendations,
            "selected_form_ids": [],
            "generated_forms":   {},   # form_id → result dict
        })

        return JSONResponse({
            "success":       True,
            "session_id":    sid,
            "doc_summary":   [{"filename":d["filename"],"doc_type":d["doc_type"],
                               "is_primary":d["filename"]==primary["filename"]} for d in processed_docs],
            "primary_doc":   primary["filename"],
            "flags":         mflags,
            "tier2_score":   tier2_score,
            "tier2_missing": tier2_missing,
            "hard_stops":    hard_stops,
            "soft_stops":    soft_stops,
            "recommendations": recommendations,
            "all_available_forms": [{"form_id":f["form_id"],"form_name":f["form_name"],
                                      "description":f.get("description","")} for f in available_forms],
        })
    except Exception as ex:
        logger.error(f"Upload error: {ex}")
        raise HTTPException(500, str(ex))


@app.post("/api/select-forms-bulk")
async def select_forms_bulk(
    req: BulkFormSelectionRequest,
    current_user: dict = Depends(get_current_user)
):
    """Generate all selected forms. Per-form SQS + single deduplicated cross-validation."""
    # ── Payment gate ───────────────────────────────────────────────
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT payment_status FROM users WHERE id = %s", (current_user['id'],))
    row = cur.fetchone(); cur.close(); conn.close()
    if row:
        ps = dict(row).get('payment_status', 'ok') or 'ok'
        if ps in ('soft_locked', 'suspended', 'archived'):
            raise HTTPException(403, "Account locked due to non-payment. Please update your billing to generate new forms.")

    session = get_processing_session(req.session_id)

    results      = {}
    combined_ids = req.form_ids

    for form_id in req.form_ids:
        form_meta = next((f for f in session["all_forms"] if f["form_id"] == form_id), None)
        if not form_meta:
            logger.warning(f"Form {form_id} not found, skipping")
            continue
        tpl = os.path.join(TEMPLATE_DIR, form_meta["template_file"])
        if not os.path.exists(tpl):
            logger.warning(f"Template missing for {form_id}, skipping")
            continue
        try:
            result = process_single_form(form_meta, session)
            results[form_id] = result
        except Exception as ex:
            logger.error(f"Error processing {form_id}: {ex}")

    if not results:
        raise HTTPException(400, "No forms could be generated")

    # Cross-validation runs ONCE across all selected forms (deduped by message)
    cross_issues_raw = cross_validate(session["facts"], session["flags"], combined_ids)
    seen_msgs = set()
    cross_issues_deduped = []
    for issue in cross_issues_raw:
        msg = issue.get("message", "")
        if msg not in seen_msgs:
            seen_msgs.add(msg)
            cross_issues_deduped.append(issue)

    upd_processing_session(req.session_id, {
        "selected_form_ids": combined_ids,
        "generated_forms":   results,
        "active_form_id":    combined_ids[0] if combined_ids else None,
        "cross_issues_last": cross_issues_deduped,
    })

    summary = {}
    for fid, r in results.items():
        summary[fid] = {
            "form_id":       r["form_id"],
            "form_name":     r["form_name"],
            "form":          r["form"],
            "sqs":           r["sqs"],
            "fields_mapped": sum(1 for v in r["mapped"].values() if v is not None),
            "schema_size":   len(r["schema"]),
        }

    return JSONResponse({
        "success":      True,
        "generated":    summary,
        "form_ids":     combined_ids,
        "cross_issues": cross_issues_deduped,
    })


@app.post("/api/select-form")
async def select_form(
    req: FormSelectionRequest,
    current_user: dict = Depends(get_current_user)
):
    """Single-form selection (kept for compatibility)."""
    bulk_req = BulkFormSelectionRequest(
        session_id=req.session_id,
        form_ids=[req.selected_form_id]
    )
    return await select_forms_bulk(bulk_req, current_user)


def _validate_token_from_request(token_query: Optional[str], authorization: Optional[str]) -> bool:
    """Validate token from either Authorization header or ?token= query param."""
    raw_token = None
    if authorization and authorization.startswith("Bearer "):
        raw_token = authorization.replace("Bearer ", "")
    elif token_query:
        raw_token = token_query
    if not raw_token:
        return False
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT expires_at FROM sessions WHERE token = %s", (raw_token,))
    sess = cur.fetchone()
    cur.close(); conn.close()
    if not sess:
        return False
    return datetime.fromisoformat(dict(sess)['expires_at']) >= datetime.now(timezone.utc)


def _regenerate_pdf_for_form(proc_session: dict, form_id: str, force: bool = False) -> bytes:
    """
    Single PDF generation point used by both get-pdf and download-pdf.
    Uses field_state if present (contains user edits), falls back to mapped.
    For preview (get-pdf): serves cached bytes if field_state is unchanged.
    For download: force=True always regenerates fresh.
    """
    generated = proc_session.get("generated_forms", {})
    if form_id not in generated:
        raise HTTPException(404, f"Form {form_id} not generated")
    r          = generated[form_id]
    tpl        = os.path.join(TEMPLATE_DIR, r["form"]["template_file"])
    field_data = r.get("field_state") or r.get("mapped", {})
    confidence = r.get("confidence", {})

    if not force:
        # Build a lightweight hash of the current field_state to detect changes
        import hashlib
        state_hash = hashlib.md5(json.dumps(field_data, sort_keys=True).encode()).hexdigest()
        cached_hash  = r.get("_pdf_cache_hash")
        cached_bytes = r.get("pdf_bytes")
        if cached_bytes and cached_hash == state_hash:
            # Field state unchanged — serve cached PDF, no fill_pdf call
            return cached_bytes if isinstance(cached_bytes, bytes) else bytes(cached_bytes)

    # Regenerate
    pdf_bytes = fill_pdf(tpl, field_data, confidence)
    import hashlib
    state_hash = hashlib.md5(json.dumps(field_data, sort_keys=True).encode()).hexdigest()
    generated[form_id]["pdf_bytes"]       = pdf_bytes
    generated[form_id]["_pdf_cache_hash"] = state_hash
    return pdf_bytes


def extract_form_fields_with_positions(path: str) -> List[dict]:
    """
    Walk every page's /Annots array and collect Widget annotations with
    their bounding rect, field name, type, and current value.
    This approach finds ALL fields including those not in the AcroForm tree root.

    Returns list of:
      { name, page (0-based), rect:{x,y,width,height}, type, value }
    """
    fields: List[dict] = []
    if not os.path.exists(path):
        return fields
    try:
        pdf = pikepdf.open(path)
        for page_idx, page in enumerate(pdf.pages):
            raw_annots = page.get("/Annots", None)
            if raw_annots is None:
                continue
            try:
                annot_list = list(raw_annots)
            except Exception:
                continue
            for annot_ref in annot_list:
                try:
                    annot   = annot_ref
                    subtype = str(annot.get("/Subtype", ""))
                    if "/Widget" not in subtype:
                        continue
                    # Field name: on widget or inherited from parent
                    t = annot.get("/T")
                    if t is None:
                        parent = annot.get("/Parent")
                        if parent:
                            t = parent.get("/T")
                    if t is None:
                        continue
                    name = str(t)
                    # Bounding rect
                    rect = annot.get("/Rect")
                    if rect is None:
                        continue
                    x1, y1, x2, y2 = float(rect[0]), float(rect[1]), float(rect[2]), float(rect[3])
                    if x1 > x2: x1, x2 = x2, x1
                    if y1 > y2: y1, y2 = y2, y1
                    # Field type
                    ft_raw = annot.get("/FT")
                    if ft_raw is None:
                        parent = annot.get("/Parent")
                        if parent:
                            ft_raw = parent.get("/FT")
                    ft_str = str(ft_raw) if ft_raw else "/Tx"
                    if "/Btn" in ft_str:
                        field_type = "checkbox"
                    elif "/Ch" in ft_str:
                        field_type = "dropdown"
                    else:
                        field_type = "text"
                    # Current value
                    v = annot.get("/V")
                    if v is None:
                        parent = annot.get("/Parent")
                        if parent:
                            v = parent.get("/V")
                    val = ""
                    if v is not None:
                        sv = str(v)
                        if sv.startswith("/"):
                            sv = sv[1:]
                        val = sv if sv not in ("Off", "null", "None") else ""
                    fields.append({
                        "name":  name,
                        "page":  page_idx,
                        "rect":  {
                            "x":      round(x1, 2),
                            "y":      round(y1, 2),
                            "width":  round(x2 - x1, 2),
                            "height": round(y2 - y1, 2),
                        },
                        "type":  field_type,
                        "value": val,
                    })
                except Exception:
                    pass
        pdf.close()
        logger.info(f"extract_form_fields_with_positions: {len(fields)} widgets from {os.path.basename(path)}")
    except Exception as ex:
        logger.error(f"extract_form_fields_with_positions error: {ex}")
    return fields


def get_page_dims_pikepdf(path: str) -> List[dict]:
    """Extract page dimensions (MediaBox) using pikepdf — no extra deps."""
    dims = []
    try:
        pdf = pikepdf.open(path)
        for page in pdf.pages:
            mb = page.get("/MediaBox", None)
            if mb:
                dims.append({
                    "width":  float(mb[2]) - float(mb[0]),
                    "height": float(mb[3]) - float(mb[1]),
                })
            else:
                dims.append({"width": 612.0, "height": 792.0})
        pdf.close()
    except Exception as ex:
        logger.error(f"get_page_dims_pikepdf error: {ex}")
    return dims


@app.get("/api/fields/{session_id}/{form_id}")
async def get_form_fields(
    session_id: str,
    form_id: str,
    token: Optional[str] = Query(default=None),
    authorization: str   = Header(default=None),
):
    """
    Returns all AcroForm widget positions + current field values for
    a generated form so the frontend PDFJsViewer can render editable overlays.
    Reads directly from /Annots Widget annotations — finds every field.
    """
    if not _validate_token_from_request(token, authorization):
        raise HTTPException(401, "Not authenticated")

    proc_session = get_processing_session(session_id)
    generated    = proc_session.get("generated_forms", {})
    if form_id not in generated:
        raise HTTPException(404, f"Form '{form_id}' not found. Available: {list(generated.keys())}")

    r   = generated[form_id]
    tpl = os.path.join(TEMPLATE_DIR, r["form"]["template_file"])
    if not os.path.exists(tpl):
        raise HTTPException(404, f"Template not found: {r['form']['template_file']}")

    fields    = extract_form_fields_with_positions(tpl)
    page_dims = get_page_dims_pikepdf(tpl)

    # Merge current field_state values (user edits override template defaults)
    field_state = r.get("field_state") or r.get("mapped", {})
    for f in fields:
        if f["name"] in field_state:
            sv = field_state[f["name"]]
            f["value"] = str(sv) if sv is not None and str(sv) not in ("null", "None") else ""

    return JSONResponse({"success": True, "fields": fields, "page_dims": page_dims})




@app.get("/api/get-pdf/{session_id}/{form_id}")
async def get_pdf(
    session_id: str,
    form_id: str,
    token: Optional[str] = Query(default=None),
    authorization: str = Header(default=None),
):
    """
    TASK 1: Regenerates PDF on every preview request from field_state.
    Accepts token as Authorization header or ?token= query param (needed for iframe src).
    """
    if not _validate_token_from_request(token, authorization):
        raise HTTPException(401, "Not authenticated")

    proc_session = get_processing_session(session_id)
    pdf_bytes    = _regenerate_pdf_for_form(proc_session, form_id)

    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f"inline; filename={form_id}_preview.pdf"},
    )


@app.post("/api/update-pdf")
async def update_pdf(
    req: PDFUpdateRequest,
    current_user: dict = Depends(get_current_user)
):
    """
    TASK 1: Store field edits in field_state only.
    Do NOT regenerate PDF here — /api/get-pdf and /api/download-pdf
    regenerate on-demand so backend is always the single source of truth.
    """
    session   = get_processing_session(req.session_id)
    generated = session.get("generated_forms", {})
    active_id = session.get("active_form_id")

    form_id = req.field_updates.pop("__form_id__", active_id)
    if not form_id or form_id not in generated:
        raise HTTPException(400, "No active form to update")

    r = generated[form_id]

    # Merge edits into field_state (persistent edit layer)
    current_state = r.get("field_state", dict(r.get("mapped", {})))
    current_state.update(req.field_updates)

    # Update confidence map — manually edited = "filled"
    confidence = r.get("confidence", {})
    for k in req.field_updates:
        confidence[k] = "filled"

    # Recalculate SQS against updated field state (no PDF regeneration)
    sqs = calculate_sqs(
        facts=session["facts"], flags=session["flags"],
        mapped_data=current_state, form_schema=r.get("schema", {}),
        selected_form_ids=session.get("selected_form_ids", []),
        hard_stops=session.get("hard_stops", []),
        soft_stops=session.get("soft_stops", []),
        tier2_score=session.get("tier2_score", 50),
    )

    # Persist field_state and confidence — clear PDF cache so next preview regenerates
    generated[form_id].update({
        "field_state":      current_state,
        "confidence":       confidence,
        "sqs":              sqs,
        "_pdf_cache_hash":  None,   # invalidate cache — forces regeneration on next get-pdf
        "pdf_bytes":        None,   # clear stale bytes
    })
    upd_processing_session(req.session_id, {"generated_forms": generated})
    return JSONResponse({"success": True, "sqs": sqs})


@app.get("/api/session/{session_id}")
async def get_session(
    session_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Return lightweight session data for frontend session resume."""
    proc_session = get_processing_session(session_id)
    generated = proc_session.get("generated_forms", {})
    
    # ✅ Ensure user_id matches
    if proc_session.get('user_id') != current_user['id']:
        raise HTTPException(403, "Session does not belong to this user")
    
    summary = {}
    for fid, r in generated.items():
        summary[fid] = {
            "form_id":   r.get("form_id", fid),
            "form_name": r.get("form_name", fid),
            "form":      r.get("form", {}),
            "sqs":       r.get("sqs", {}),
            "field_state": r.get("field_state") or r.get("mapped", {}),
        }
    return JSONResponse({
        "session_id":     session_id,
        "generated_forms": summary,
        "cross_issues":   proc_session.get("cross_issues_last", []),
    })

@app.get("/api/download-pdf/{session_id}/{form_id}")
async def download_pdf(
    session_id: str,
    form_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """
    TASK 1: Regenerates PDF from field_state before download.
    Re-fetches fresh user from DB to prevent stale freemium bypass.
    ACORD: checks license confirmation, writes audit log on every download.
    """
    # Always re-fetch user from DB — prevents stale cached download count bypass
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE id = %s", (current_user['id'],))
    fresh = cur.fetchone()
    cur.close(); conn.close()
    if not fresh:
        raise HTTPException(401, "User not found")
    fresh      = dict(fresh)
    sub        = fresh.get('subscription_tier', 'free') or 'free'
    used       = int(fresh.get('downloads_used', 0) or 0)
    pkgs_used  = int(fresh.get('packages_used', 0) or 0)
    pkgs_limit = int(fresh.get('packages_limit', 0) or 0)

    # ── Payment gate ──────────────────────────────────────────────
    if fresh.get('payment_status') in ('soft_locked', 'suspended'):
        return JSONResponse({
            "success": False, "payment_locked": True,
            "message": "Account payment overdue. Please update your billing to continue."
        }, status_code=403)

    # ── Free tier gate ────────────────────────────────────────────
    if sub == 'free' and used >= 3:
        return JSONResponse({
            "success": False, "upgrade_required": True,
            "message": "Free limit reached. Upgrade to continue."
        }, status_code=403)

    # ── Paid tier: soft-buffer package gate ───────────────────────
    if sub in ('essentials', 'professional'):
        # Fall back to plan default if DB limit not set (e.g. webhook missed)
        default_limit = 100 if sub == 'essentials' else 400
        effective_limit = pkgs_limit if pkgs_limit > 0 else default_limit
        soft_ceil = int(effective_limit * (1 + SOFT_BUFFER_PCT))
        if pkgs_used >= soft_ceil:
            return JSONResponse({
                "success": False, "upgrade_required": True,
                "message": f"Monthly package limit reached ({effective_limit} packages + 5% grace). Upgrade or wait for next billing period."
            }, status_code=403)
        # If limit was missing from DB, backfill it now
        if pkgs_limit == 0:
            conn2 = get_db(); cur2 = conn2.cursor()
            cur2.execute("UPDATE users SET packages_limit = %s WHERE id = %s", (default_limit, fresh['id']))
            conn2.commit(); cur2.close(); conn2.close()
            logger.info(f"Backfilled packages_limit={default_limit} for user={fresh['id']} tier={sub}")

    # Regenerate PDF from latest field_state (force=True — always fresh for downloads)
    proc_session = get_processing_session(session_id)
    generated    = proc_session.get("generated_forms", {})
    form_name    = generated.get(form_id, {}).get("form_name", form_id)
    pdf_bytes    = _regenerate_pdf_for_form(proc_session, form_id, force=True)

    # ── Increment appropriate counter ─────────────────────────────
    conn = get_db(); cur = conn.cursor()
    if sub == 'free':
        cur.execute("UPDATE users SET downloads_used = downloads_used + 1 WHERE id = %s", (fresh['id'],))
    elif sub in ('essentials', 'professional'):
        cur.execute("UPDATE users SET packages_used = packages_used + 1 WHERE id = %s", (fresh['id'],))
    conn.commit(); cur.close(); conn.close()

    # Write ACORD audit log
    write_audit_log(
        user=fresh, action='download',
        form_id=form_id, form_name=form_name,
        session_id=session_id,
        ip_address=request.client.host if request.client else None
    )

    return Response(
        content=pdf_bytes,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename={form_id}_FILLED.pdf",
            "Content-Length": str(len(pdf_bytes)),
            "Cache-Control": "no-cache",
        },
    )


# ══════════════════════════════════════════════════════════════════
#  COVER PAGE — AI NARRATIVE SUMMARY + MACHINE-READABLE JSON BLOCK
#  Prepended to every ZIP bundle download.
#  Uses reportlab for PDF generation (pure Python, no system deps).
#  Falls back to a plain-text PDF if reportlab not installed.
# ══════════════════════════════════════════════════════════════════

def _generate_ai_cover_narrative(facts: dict, flags: dict, sqs_results: dict,
                                  form_ids: List[str], org_name: str,
                                  user: dict = None) -> dict:
    """
    Call Groq to produce:
      1. A 3-5 paragraph human-readable narrative summary.
      2. A structured machine-readable JSON block for carrier AI intake.
      3. A one-paragraph SQS reasoning explanation.
    Returns {"narrative": str, "ai_block": dict, "sqs_reasoning": str}
    """
    sqs_summary = []
    for fid, sqs in sqs_results.items():
        sqs_summary.append({
            "form":       fid,
            "score":      sqs.get("sqs_score"),
            "grade":      sqs.get("grade"),
            "tier":       sqs.get("tier"),
            "routing":    sqs.get("routing_decision"),
            "breakdown":  sqs.get("breakdown", {}),
            "issues":     sqs.get("issues", []),
            "recommendations": sqs.get("recommendations", []),
        })

    avg_sqs = int(sum(s.get("sqs_score", 0) for s in sqs_results.values()) / max(len(sqs_results), 1))

    prompt = f"""You are an expert commercial insurance underwriting analyst at Acordly.
Generate a professional cover page summary for this ACORD submission package.

SUBMISSION DATA:
Agent/User: {user.get('full_name', '') if user else ''}
Agency/Org: {org_name}
Applicant: {facts.get('applicant_name', 'Unknown')}
Lines of Business: {facts.get('lines_of_business', [])}
Effective Date: {facts.get('effective_date', 'Not specified')}
Expiration Date: {facts.get('expiration_date', 'Not specified')}
Operations: {facts.get('operations_description', 'Not provided')}
Revenue: {facts.get('total_revenue', 'Not provided')}
Employees: {facts.get('num_employees', 'Not provided')}
Prior Carrier: {facts.get('prior_carrier', 'Not provided')}
Entity Type: {facts.get('entity_type', 'Not provided')}
FEIN: {facts.get('fein', 'Not provided')}
Forms Generated: {', '.join(form_ids)}
Overall Average SQS: {avg_sqs}/100
SQS Results: {json.dumps(sqs_summary)}

Respond with ONLY a valid JSON object with exactly three keys:

"narrative": A 3-4 paragraph professional narrative (plain text, no markdown) covering:
  Para 1: Applicant overview — who they are, operations, entity type, years in business
  Para 2: Coverage profile — lines requested, key limits, effective dates
  Para 3: Submission quality overview — overall SQS, routing recommendation
  Para 4: Risk notes — any flags, missing data, items needing underwriter attention

"sqs_reasoning": A single paragraph (plain text, 3-5 sentences) explaining the SQS score
  in plain English — what drove the score up, what dragged it down, what the underwriter
  should focus on. Mention specific components if they stand out.

"ai_block": A machine-readable structured JSON object with these fields:
  submission_id, generated_at (ISO timestamp), agent_name, applicant_name, org_name,
  lines_of_business (array), effective_date, expiration_date,
  total_revenue, total_payroll, num_employees, entity_type,
  fein, naics_code, sic_code, years_in_business,
  primary_location, prior_carrier, num_claims,
  gl_limits, gl_aggregate, property_building_value,
  auto_liability_limit, umbrella_limit, wc_payroll,
  forms_included (array of form_ids),
  sqs_scores (object: form_id -> score),
  sqs_grades (object: form_id -> grade),
  sqs_breakdowns (object: form_id -> breakdown dict),
  overall_avg_sqs, overall_routing_recommendation,
  package_completeness_pct (0-100 integer based on average SQS),
  hard_stops (array), soft_stops (array),
  risk_flags (array of strings — key issues for underwriter attention),
  acordly_version: "12.1",
  a2a_schema_version: "1.0"

Return ONLY the JSON object. No markdown, no backticks, no extra text."""

    try:
        r = client.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[{"role": "user", "content": prompt}],
            temperature=0,
        )
        raw = (r.choices[0].message.content or "").strip()
        if raw.startswith("```"):
            raw = raw.replace("```json", "").replace("```", "").strip()
        s, e = raw.find("{"), raw.rfind("}")
        if s != -1 and e != -1:
            result = json.loads(raw[s:e+1])
            return {
                "narrative":     result.get("narrative", ""),
                "sqs_reasoning": result.get("sqs_reasoning", ""),
                "ai_block":      result.get("ai_block", {}),
            }
    except Exception as ex:
        logger.error(f"Cover page AI generation failed: {ex}")

    # Fallback
    avg_sqs = int(sum(s.get("sqs_score", 0) for s in sqs_results.values()) / max(len(sqs_results), 1))
    return {
        "narrative": (
            f"This ACORD submission package was prepared by {org_name} for applicant "
            f"{facts.get('applicant_name', 'Unknown')}. "
            f"The package includes {len(form_ids)} completed ACORD form(s): {', '.join(form_ids)}. "
            f"The overall Submission Quality Score average is {avg_sqs}/100."
        ),
        "sqs_reasoning": (
            f"The submission achieved an average SQS of {avg_sqs}/100 across {len(form_ids)} form(s). "
            f"Please review individual form scores and routing recommendations in the table above."
        ),
        "ai_block": {
            "agent_name":        (user.get("full_name", "") if user else ""),
            "applicant_name":    facts.get("applicant_name"),
            "org_name":          org_name,
            "forms_included":    form_ids,
            "sqs_scores":        {fid: sqs_results[fid].get("sqs_score") for fid in sqs_results},
            "overall_avg_sqs":   avg_sqs,
            "acordly_version":   "12.1",
            "a2a_schema_version":"1.0",
        },
    }


def _build_cover_page_pdf(facts: dict, flags: dict, sqs_results: dict,
                           form_ids: List[str], org_name: str,
                           narrative: str, ai_block: dict,
                           sqs_reasoning: str = "",
                           user: dict = None) -> bytes:
    """
    Build the Acordly cover page PDF.
    Includes:
      - Agency logo placeholder (top left)
      - "Powered by acordly.ai" pink branding (top right)
      - Agent name, agency, applicant, lines, forms list
      - AI narrative summary paragraphs
      - SQS score table + reasoning
      - A2A disclaimer at bottom
      - White-on-white hidden A2A JSON block (invisible to humans)
    """
    generated_at = datetime.now(timezone.utc).strftime("%B %d, %Y at %H:%M UTC")

    try:
        from reportlab.lib.pagesizes import letter
        from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
        from reportlab.lib.units import inch
        from reportlab.lib import colors
        from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer,
                                         Table, TableStyle, HRFlowable, KeepTogether)
        from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_RIGHT, TA_JUSTIFY

        buf = io.BytesIO()
        doc = SimpleDocTemplate(
            buf, pagesize=letter,
            leftMargin=0.65*inch, rightMargin=0.65*inch,
            topMargin=0.65*inch, bottomMargin=0.65*inch,
        )

        # ── Colour palette ────────────────────────────────────────
        NAVY      = colors.HexColor("#0f172a")
        PINK      = colors.HexColor("#e6007a")    # acordly brand pink
        PINK_LIGHT= colors.HexColor("#fdf2f8")
        BLUE      = colors.HexColor("#3b82f6")
        SLATE     = colors.HexColor("#64748b")
        LIGHT     = colors.HexColor("#f8fafc")
        LIGHTER   = colors.HexColor("#f1f5f9")
        WHITE     = colors.white
        GREEN     = colors.HexColor("#10b981")
        YELLOW    = colors.HexColor("#f59e0b")
        RED       = colors.HexColor("#ef4444")
        BORDER    = colors.HexColor("#e2e8f0")
        TEXT_MAIN = colors.HexColor("#1e293b")
        TEXT_MUTE = colors.HexColor("#64748b")
        TEXT_HINT = colors.HexColor("#94a3b8")
        # White-on-white for hidden A2A block
        HIDDEN_BG = colors.white
        HIDDEN_FG = colors.white

        def sqs_color(score):
            if score is None: return SLATE
            if score >= 90: return GREEN
            if score >= 75: return YELLOW
            return RED

        styles = getSampleStyleSheet()

        def S(name, **kw):
            return ParagraphStyle(name, parent=styles["Normal"], **kw)

        # Style definitions
        h2_style      = S("H2",    fontSize=12, textColor=NAVY,      fontName="Helvetica-Bold", leading=17, spaceAfter=3)
        body_style    = S("Body",  fontSize=9,  textColor=TEXT_MAIN, fontName="Helvetica",      leading=14, spaceAfter=3, alignment=TA_JUSTIFY)
        label_s       = S("Lbl",   fontSize=8,  textColor=SLATE,     fontName="Helvetica-Bold")
        val_s         = S("Val",   fontSize=8,  textColor=NAVY,      fontName="Helvetica")
        small_s       = S("Sm",    fontSize=7,  textColor=TEXT_HINT, fontName="Helvetica",      leading=10)
        mono_style    = S("Mono",  fontSize=6,  textColor=HIDDEN_FG, fontName="Courier",        leading=9,  backColor=HIDDEN_BG)
        disclaimer_s  = S("Disc",  fontSize=7,  textColor=TEXT_MUTE, fontName="Helvetica-BoldOblique", leading=10)
        pink_s        = S("Pink",  fontSize=8,  textColor=PINK,      fontName="Helvetica-Bold")
        reasoning_s   = S("Rsn",   fontSize=9,  textColor=TEXT_MAIN, fontName="Helvetica-Oblique", leading=14, spaceAfter=3)

        story = []

        # ── HEADER BANNER ─────────────────────────────────────────
        # Left: logo placeholder | Right: "Powered by acordly.ai"
        logo_cell = Paragraph(
            '<font color="#e6007a"><b>acordly</b></font>',
            S("Logo", fontSize=26, textColor=PINK, fontName="Helvetica-Bold",
               leading=32)
       ) 
        powered_cell = Paragraph(
            f'<font color="#e6007a"><b>Powered by acordly.ai</b></font>'
            f'<br/><font color="#94a3b8" size="7">{generated_at}</font>',
            S("Pwr", fontSize=9, fontName="Helvetica", alignment=TA_RIGHT)
        )
        header_data = [[logo_cell, powered_cell]]
        header_tbl  = Table(header_data, colWidths=[3.5*inch, 3.5*inch])
        header_tbl.setStyle(TableStyle([
            ("BACKGROUND",   (0,0), (-1,-1), NAVY),
            ("VALIGN",       (0,0), (-1,-1), "MIDDLE"),
            ("LEFTPADDING",  (0,0), (-1,-1), 14),
            ("RIGHTPADDING", (0,0), (-1,-1), 14),
            ("TOPPADDING",   (0,0), (-1,-1), 16),
            ("BOTTOMPADDING",(0,0), (-1,-1), 16),
        ]))
        story.append(header_tbl)
        story.append(Spacer(1, 0.14*inch))

        # ── SUBMISSION DETAILS TABLE ───────────────────────────────
        agent_name  = (user.get("full_name", "") if user else "") or "—"
        applicant   = facts.get("applicant_name", "—") or "—"
        eff_date    = facts.get("effective_date", "—") or "—"
        exp_date    = facts.get("expiration_date", "—") or "—"
        entity      = facts.get("entity_type", "—") or "—"
        revenue     = facts.get("total_revenue", "—") or "—"
        employees   = str(facts.get("num_employees", "—") or "—")
        lobs_raw    = facts.get("lines_of_business", [])
        lobs        = ", ".join(lobs_raw) if lobs_raw else "—"
        addr        = facts.get("mailing_address", "—") or "—"
        prior_carr  = facts.get("prior_carrier", "—") or "—"
        forms_list  = ", ".join(form_ids) if form_ids else "—"

        info_rows = [
            [Paragraph("AGENT / USER",     label_s), Paragraph(agent_name,    val_s),
             Paragraph("POLICY PERIOD",    label_s), Paragraph(f"{eff_date} – {exp_date}", val_s)],
            [Paragraph("AGENCY",           label_s), Paragraph(org_name,      val_s),
             Paragraph("ENTITY TYPE",      label_s), Paragraph(entity,        val_s)],
            [Paragraph("APPLICANT",        label_s), Paragraph(applicant,     val_s),
             Paragraph("ANNUAL REVENUE",   label_s), Paragraph(revenue,       val_s)],
            [Paragraph("LINES OF BUSINESS",label_s), Paragraph(lobs,          val_s),
             Paragraph("EMPLOYEES",        label_s), Paragraph(employees,     val_s)],
            [Paragraph("FORMS INCLUDED",   label_s), Paragraph(forms_list,    val_s),
             Paragraph("PRIOR CARRIER",    label_s), Paragraph(prior_carr,    val_s)],
            [Paragraph("MAILING ADDRESS",  label_s), Paragraph(addr,          val_s),
             Paragraph("PREPARED BY",      label_s), Paragraph(f"acordly.ai · {generated_at}", small_s)],
        ]
        info_tbl = Table(info_rows, colWidths=[1.2*inch, 2.25*inch, 1.3*inch, 2.25*inch])
        info_tbl.setStyle(TableStyle([
            ("ROWBACKGROUNDS", (0,0), (-1,-1), [LIGHT, WHITE]),
            ("LEFTPADDING",    (0,0), (-1,-1), 8),
            ("RIGHTPADDING",   (0,0), (-1,-1), 8),
            ("TOPPADDING",     (0,0), (-1,-1), 5),
            ("BOTTOMPADDING",  (0,0), (-1,-1), 5),
            ("GRID",           (0,0), (-1,-1), 0.25, BORDER),
        ]))
        story.append(info_tbl)
        story.append(Spacer(1, 0.14*inch))

        # ── SQS SCORES TABLE ─────────────────────────────────────
        story.append(Paragraph("Submission Quality Scores (SQS)", h2_style))
        sqs_header = [
            Paragraph("<b>Form</b>",     S("TH", fontSize=8, textColor=WHITE, fontName="Helvetica-Bold")),
            Paragraph("<b>Score</b>",    S("TH", fontSize=8, textColor=WHITE, fontName="Helvetica-Bold")),
            Paragraph("<b>Grade</b>",    S("TH", fontSize=8, textColor=WHITE, fontName="Helvetica-Bold")),
            Paragraph("<b>Tier</b>",     S("TH", fontSize=8, textColor=WHITE, fontName="Helvetica-Bold")),
            Paragraph("<b>Routing</b>",  S("TH", fontSize=8, textColor=WHITE, fontName="Helvetica-Bold")),
        ]
        sqs_rows = [sqs_header]
        routing_labels = {
            "auto_quote":  "✅ Auto-Quote",
            "review":      "🔍 Light Review",
            "full_review": "📋 Full Review",
            "hold":        "🚫 Hold",
        }
        for fid, sqs in sqs_results.items():
            score   = sqs.get("sqs_score", 0)
            sc      = sqs_color(score)
            routing = routing_labels.get(sqs.get("routing_decision",""), sqs.get("routing_decision","—"))
            sqs_rows.append([
                Paragraph(fid.replace("_"," "),    S("Cell", fontSize=8, fontName="Helvetica")),
                Paragraph(f"<b>{score}/100</b>",   S("Cell", fontSize=9, fontName="Helvetica-Bold", textColor=sc)),
                Paragraph(sqs.get("grade","—"),    S("Cell", fontSize=8, fontName="Helvetica-Bold", textColor=sc)),
                Paragraph(sqs.get("tier","—"),     S("Cell", fontSize=7, fontName="Helvetica")),
                Paragraph(routing,                 S("Cell", fontSize=7, fontName="Helvetica")),
            ])
        sqs_tbl = Table(sqs_rows, colWidths=[1.6*inch, 0.75*inch, 0.65*inch, 1.4*inch, 2.6*inch])
        sqs_tbl.setStyle(TableStyle([
            ("BACKGROUND",     (0,0), (-1,0),  NAVY),
            ("ROWBACKGROUNDS", (0,1), (-1,-1), [WHITE, LIGHTER]),
            ("LEFTPADDING",    (0,0), (-1,-1), 7),
            ("RIGHTPADDING",   (0,0), (-1,-1), 7),
            ("TOPPADDING",     (0,0), (-1,-1), 5),
            ("BOTTOMPADDING",  (0,0), (-1,-1), 5),
            ("GRID",           (0,0), (-1,-1), 0.25, BORDER),
        ]))
        story.append(sqs_tbl)
        story.append(Spacer(1, 0.10*inch))

        # ── SQS REASONING ────────────────────────────────────────
        if sqs_reasoning and sqs_reasoning.strip():
            story.append(Paragraph("SQS Score Explanation", h2_style))
            story.append(HRFlowable(width="100%", thickness=0.5, color=BORDER))
            story.append(Spacer(1, 0.05*inch))
            story.append(Paragraph(sqs_reasoning.strip(), reasoning_s))
            story.append(Spacer(1, 0.10*inch))

        # ── AI NARRATIVE ─────────────────────────────────────────
        story.append(Paragraph("Package Summary", h2_style))
        story.append(HRFlowable(width="100%", thickness=0.5, color=BORDER))
        story.append(Spacer(1, 0.05*inch))
        for para_text in narrative.split("\n"):
            para_text = para_text.strip()
            if para_text:
                story.append(Paragraph(para_text, body_style))
                story.append(Spacer(1, 0.04*inch))

        story.append(Spacer(1, 0.10*inch))

        # ── A2A DISCLAIMER ───────────────────────────────────────
        disclaimer_text = (
            "IMPORTANT — Hidden within this page is carrier-grade AI-to-AI (A2A) data that is "
            "invisible to human readers but interpretable by next-generation carrier AI ingestion "
            "engines. Please include this page in your underwriting submission package for a faster "
            "and more robust submission experience."
        )
        disclaimer_data = [[
            Paragraph("🤖", S("DIcon", fontSize=14, fontName="Helvetica")),
            Paragraph(disclaimer_text, disclaimer_s),
        ]]
        disclaimer_tbl = Table(disclaimer_data, colWidths=[0.3*inch, 6.7*inch])
        disclaimer_tbl.setStyle(TableStyle([
            ("BACKGROUND",   (0,0), (-1,-1), PINK_LIGHT),
            ("LEFTPADDING",  (0,0), (-1,-1), 8),
            ("RIGHTPADDING", (0,0), (-1,-1), 8),
            ("TOPPADDING",   (0,0), (-1,-1), 7),
            ("BOTTOMPADDING",(0,0), (-1,-1), 7),
            ("VALIGN",       (0,0), (-1,-1), "TOP"),
            ("LINEABOVE",    (0,0), (-1,-1), 1, PINK),
            ("LINEBELOW",    (0,0), (-1,-1), 1, PINK),
        ]))
        story.append(disclaimer_tbl)
        story.append(Spacer(1, 0.10*inch))

        # ── HIDDEN A2A JSON BLOCK (white on white) ────────────────
        # Text color = white, background = white.
        # Invisible to humans in PDF viewers.
        # Parseable by AI ingestion systems that extract raw PDF text.
        ai_json_str  = json.dumps(ai_block, indent=2, default=str)
        wrapped_lines = []
        for line in ai_json_str.split("\n"):
            wrapped_lines.extend(textwrap.wrap(line, width=110, subsequent_indent="    ") if len(line) > 110 else [line])
        json_display = "\n".join(wrapped_lines)

        hidden_json_data = [[
            Paragraph(
                json_display.replace("\n", "<br/>").replace(" ", "&nbsp;"),
                mono_style
            )
        ]]
        hidden_tbl = Table(hidden_json_data, colWidths=[7*inch])
        hidden_tbl.setStyle(TableStyle([
            ("BACKGROUND",   (0,0), (-1,-1), HIDDEN_BG),
            ("LEFTPADDING",  (0,0), (-1,-1), 4),
            ("RIGHTPADDING", (0,0), (-1,-1), 4),
            ("TOPPADDING",   (0,0), (-1,-1), 2),
            ("BOTTOMPADDING",(0,0), (-1,-1), 2),
        ]))
        story.append(hidden_tbl)
        story.append(Spacer(1, 0.06*inch))

        # ── FOOTER ────────────────────────────────────────────────
        footer_data = [[
            Paragraph(
                'Generated by <font color="#e6007a"><b>acordly.ai</b></font> · AI-powered ACORD form automation',
                S("Ft", fontSize=7, textColor=TEXT_HINT, fontName="Helvetica")
            ),
            Paragraph(
                f"Confidential · {generated_at}",
                S("FtR", fontSize=7, textColor=TEXT_HINT, fontName="Helvetica", alignment=TA_RIGHT)
            ),
        ]]
        footer_tbl = Table(footer_data, colWidths=[3.5*inch, 3.5*inch])
        footer_tbl.setStyle(TableStyle([
            ("TOPPADDING",  (0,0), (-1,-1), 6),
            ("LINEABOVE",   (0,0), (-1,-1), 0.5, BORDER),
        ]))
        story.append(footer_tbl)

        doc.build(story)
        buf.seek(0)
        logger.info(f"Cover page PDF generated ({buf.getbuffer().nbytes} bytes)")
        return buf.getvalue()

    except ImportError:
        logger.warning("reportlab not installed — generating plain-text cover page")
        return _build_cover_page_fallback(
            facts, sqs_results, form_ids, org_name,
            narrative, ai_block, generated_at
        )
    except Exception as ex:
        logger.error(f"Cover page build error: {ex}")
        return _build_cover_page_fallback(
            facts, sqs_results, form_ids, org_name,
            narrative, ai_block, generated_at
        )

def _build_cover_page_fallback(facts, sqs_results, form_ids, org_name,
                                narrative, ai_block, generated_at) -> bytes:
    """Minimal plain-text PDF cover page using pikepdf (no extra deps)."""
    try:
        lines = [
            "ACORDLY SUBMISSION PACKAGE COVER PAGE",
            f"Generated: {generated_at}",
            f"Prepared by: {org_name}",
            f"Applicant: {facts.get('applicant_name','Unknown')}",
            f"Forms: {', '.join(form_ids)}",
            "",
            "SQS SCORES:",
        ]
        for fid, sqs in sqs_results.items():
            lines.append(f"  {fid}: {sqs.get('sqs_score',0)}/100 ({sqs.get('grade','?')}) — {sqs.get('routing_decision','')}")
        lines += ["", "SUMMARY:", narrative[:1000], "", "AI DATA BLOCK:", json.dumps(ai_block, indent=2)[:2000]]
        content = "\n".join(lines)

        # Build a minimal PDF manually (no external lib needed)
        pdf_content = f"""%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length {len(content) + 50}>>
stream
BT /F1 8 Tf 40 750 Td 12 TL
"""
        for line in content.split("\n")[:80]:
            safe_line = line.replace("(","\\(").replace(")","\\)").replace("\\","\\\\")
            pdf_content += f"({safe_line}) Tj T*\n"
        pdf_content += "ET\nendstream\nendobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\nxref\n0 6\n0000000000 65535 f\ntrailer<</Size 6/Root 1 0 R>>\n%%EOF"
        return pdf_content.encode("latin-1", errors="replace")
    except Exception as ex:
        logger.error(f"Fallback cover page error: {ex}")
        return b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\nxref\n0 2\ntrailer<</Size 2/Root 1 0 R>>\n%%EOF"


@app.get("/api/download-all/{session_id}")
async def download_all(
    session_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """
    Regenerates each PDF from field_state, prepends Acordly cover page, builds ZIP.
    Re-fetches fresh user from DB to prevent freemium bypass.
    Increments packages_used for paid tier users.
    """
    # Fresh DB fetch — prevents stale download count
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE id = %s", (current_user['id'],))
    fresh = cur.fetchone()
    cur.close(); conn.close()
    if not fresh:
        raise HTTPException(401, "User not found")
    fresh = dict(fresh)
    sub          = fresh.get('subscription_tier', 'free') or 'free'
    used         = int(fresh.get('downloads_used', 0) or 0)
    pkgs_used    = int(fresh.get('packages_used', 0) or 0)
    pkgs_limit   = int(fresh.get('packages_limit', 0) or 0)

    # ── Payment gate ─────────────────────────────────────────────
    if fresh.get('payment_status') in ('soft_locked', 'suspended'):
        status = fresh.get('payment_status')
        msg = ("Account soft-locked due to overdue payment. You can download existing forms "
               "but cannot create new content. Please update your billing." if status == 'soft_locked'
               else "Account suspended due to non-payment. Please contact billing@acordly.ai.")
        return JSONResponse({"success": False, "payment_locked": True, "message": msg}, status_code=403)

    proc_session = get_processing_session(session_id)
    generated    = proc_session.get("generated_forms", {})
    if not generated:
        raise HTTPException(400, "No forms generated yet")

    # ── Free tier gate ────────────────────────────────────────────
    if sub == 'free':
        if used >= 3:
            return JSONResponse({
                "success": False, "upgrade_required": True,
                "message": "Free limit reached. Upgrade to continue."
            }, status_code=403)
        conn = get_db(); cur = conn.cursor()
        cur.execute("UPDATE users SET downloads_used = downloads_used + 1 WHERE id = %s", (fresh['id'],))
        conn.commit(); cur.close(); conn.close()

    # ── Paid tier: package counting with 5% soft buffer ──────────
    elif sub in ('essentials', 'professional'):
        default_limit   = 100 if sub == 'essentials' else 400
        effective_limit = pkgs_limit if pkgs_limit > 0 else default_limit
        soft_ceil       = int(effective_limit * (1 + SOFT_BUFFER_PCT))
        if pkgs_used >= soft_ceil:
            return JSONResponse({
                "success": False, "upgrade_required": True,
                "message": f"Monthly package limit reached ({effective_limit} packages + 5% grace). "
                           "Upgrade your plan or wait for next billing period."
            }, status_code=403)
        # Backfill missing limit
        if pkgs_limit == 0:
            conn2 = get_db(); cur2 = conn2.cursor()
            cur2.execute("UPDATE users SET packages_limit = %s WHERE id = %s", (default_limit, fresh['id']))
            conn2.commit(); cur2.close(); conn2.close()
            logger.info(f"Backfilled packages_limit={default_limit} for user={fresh['id']} tier={sub}")
        conn = get_db(); cur = conn.cursor()
        cur.execute("UPDATE users SET packages_used = packages_used + 1 WHERE id = %s", (fresh['id'],))
        conn.commit(); cur.close(); conn.close()

    # ── Regenerate each ACORD PDF from field_state (force=True for downloads) ──
    acord_pdfs = {}
    for fid in generated.keys():
        try:
            acord_pdfs[fid] = _regenerate_pdf_for_form(proc_session, fid, force=True)
        except Exception as ex:
            logger.error(f"Skipping {fid} in ZIP: {ex}")

    # ── Build Acordly cover page ──────────────────────────────────
    sqs_results  = {fid: generated[fid].get("sqs", {}) for fid in generated}
    facts        = proc_session.get("facts", {})
    flags        = proc_session.get("flags", {})
    org_name     = fresh.get("organization_name") or fresh.get("full_name") or "Acordly User"

    ai_content = _generate_ai_cover_narrative(
        facts=facts, flags=flags,
        sqs_results=sqs_results,
        form_ids=list(generated.keys()),
        org_name=org_name,
        user=fresh,              # passes agent name
    )
    cover_pdf = _build_cover_page_pdf(
        facts=facts, flags=flags,
        sqs_results=sqs_results,
        form_ids=list(generated.keys()),
        org_name=org_name,
        narrative=ai_content["narrative"],
        ai_block=ai_content["ai_block"],
        sqs_reasoning=ai_content.get("sqs_reasoning", ""),
        user=fresh,              # passes agent name for header
    )

    # ── Build ZIP: cover page first, then ACORD forms ─────────────
    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, 'w', zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("00_Acordly_Cover_Page.pdf", cover_pdf)
        for fid, pdf_bytes in acord_pdfs.items():
            zf.writestr(f"{fid}_FILLED.pdf", pdf_bytes)
    zip_buf.seek(0)

    # ── ACORD audit log ───────────────────────────────────────────
    write_audit_log(
        user=fresh, action='download_zip',
        form_id=", ".join(generated.keys()),
        form_name=f"ZIP Bundle ({len(generated)} forms + cover page)",
        session_id=session_id,
        ip_address=request.client.host if request.client else None
    )

    return Response(
        content=zip_buf.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": "attachment; filename=ACORD_Package_Acordly.zip",
            "Cache-Control": "no-cache",
        },
    )


@app.post("/api/count-download")
async def count_download(current_user: dict = Depends(get_current_user)):
    """Lightweight endpoint — called by frontend after client-side operations."""
    conn = get_db(); cur = conn.cursor()
    cur.execute("SELECT subscription_tier, downloads_used FROM users WHERE id = %s", (current_user['id'],))
    row  = cur.fetchone()
    if not row:
        cur.close(); conn.close(); raise HTTPException(404, "User not found")
    row  = dict(row)
    sub  = row.get('subscription_tier', 'free') or 'free'
    used = int(row.get('downloads_used', 0) or 0)
    if sub == 'free' and used >= 3:
        cur.close(); conn.close()
        return JSONResponse({"success": False, "upgrade_required": True}, status_code=403)
    if sub == 'free':
        cur.execute("UPDATE users SET downloads_used = downloads_used + 1 WHERE id = %s",
                    (current_user['id'],))
        conn.commit()
    cur.close(); conn.close()
    return {"success": True}


# ══════════════════════════════════════════════════════════════════
#  SEND TO EPIC — export form field data as structured JSON to terminal
#  Interim integration: logs payload to terminal until EPIC API is wired.
#  Pass form_id = "all" to export every generated form in the session.
# ══════════════════════════════════════════════════════════════════
@app.get("/api/send-to-epic/{session_id}/{form_id}")
async def send_to_epic(
    session_id: str,
    form_id: str,
    current_user: dict = Depends(get_current_user)
):
    """
    Export form field data (with user-edited values) as structured JSON.
    Logs the full payload to the terminal — EPIC system integration to be wired here.
    form_id = "all" exports every generated form in the session.
    """
    proc_session = get_processing_session(session_id)
    generated    = proc_session.get("generated_forms", {})
    facts        = proc_session.get("facts", {})
    org_name     = current_user.get("organization_name") or current_user.get("full_name") or "Unknown Org"
    timestamp    = datetime.now(timezone.utc).isoformat() + "Z"

    def _build_form_payload(fid: str, r: dict) -> dict:
        """Build clean field payload for one form — uses field_state (edited) over mapped."""
        field_data = r.get("field_state") or r.get("mapped", {})
        sqs        = r.get("sqs", {})
        return {
            "form_id":          fid,
            "form_name":        r.get("form_name", fid),
            "sqs": {
                "score":            sqs.get("sqs_score"),
                "grade":            sqs.get("grade"),
                "tier":             sqs.get("tier"),
                "routing_decision": sqs.get("routing_decision"),
                "breakdown":        sqs.get("breakdown", {}),
            },
            # Only non-empty fields — clean output for EPIC ingestion
            "fields": {
                k: v for k, v in field_data.items()
                if v is not None and str(v).strip() not in ("", "null", "None")
            },
        }

    if form_id == "all":
        forms_payload = {fid: _build_form_payload(fid, r) for fid, r in generated.items()}
        epic_payload = {
            "source":            "acordly",
            "version":           "12.1",
            "export_type":       "bulk",
            "timestamp":         timestamp,
            "session_id":        session_id,
            "user_email":        current_user.get("email"),
            "organization":      org_name,
            "applicant":         facts.get("applicant_name"),
            "effective_date":    facts.get("effective_date"),
            "expiration_date":   facts.get("expiration_date"),
            "lines_of_business": facts.get("lines_of_business", []),
            "mailing_address":   facts.get("mailing_address"),
            "contact_name":      facts.get("contact_name"),
            "contact_phone":     facts.get("contact_phone"),
            "contact_email":     facts.get("contact_email"),
            "prior_carrier":     facts.get("prior_carrier"),
            "total_revenue":     facts.get("total_revenue"),
            "total_payroll":     facts.get("total_payroll"),
            "num_employees":     facts.get("num_employees"),
            "forms":             forms_payload,
        }
    elif form_id in generated:
        r = generated[form_id]
        epic_payload = {
            "source":            "acordly",
            "version":           "12.1",
            "export_type":       "single_form",
            "timestamp":         timestamp,
            "session_id":        session_id,
            "user_email":        current_user.get("email"),
            "organization":      org_name,
            "applicant":         facts.get("applicant_name"),
            "effective_date":    facts.get("effective_date"),
            "expiration_date":   facts.get("expiration_date"),
            "lines_of_business": facts.get("lines_of_business", []),
            "mailing_address":   facts.get("mailing_address"),
            "contact_name":      facts.get("contact_name"),
            "contact_phone":     facts.get("contact_phone"),
            "contact_email":     facts.get("contact_email"),
            "fein":              facts.get("fein"),
            "entity_type":       facts.get("entity_type"),
            "naics_code":        facts.get("naics_code"),
            "prior_carrier":     facts.get("prior_carrier"),
            "total_revenue":     facts.get("total_revenue"),
            "total_payroll":     facts.get("total_payroll"),
            "num_employees":     facts.get("num_employees"),
            **_build_form_payload(form_id, r),
        }
    else:
        raise HTTPException(404, f"Form '{form_id}' not found. Available: {list(generated.keys())} or 'all'")

    sep = "=" * 72
    logger.info(
        f"\n{sep}\n"
        f"🔗  EPIC EXPORT  ·  form={form_id}  ·  session={session_id[:8]}…\n"
        f"    user={current_user.get('email')}  ·  org={org_name}\n"
        f"{sep}\n"
        f"{json.dumps(epic_payload, indent=2, default=str)}\n"
        f"{sep}\n"
    )

    return JSONResponse({
        "success": True,
        "message": f"✅ Exported to terminal ({'all forms' if form_id == 'all' else form_id}). EPIC integration coming soon.",
        "form_id": form_id,
        "payload": epic_payload,
    })



@app.get("/api/validation-rules/{form_id}")
async def get_validation_rules(form_id: str, user: dict = Depends(get_current_user)):
    """
    Get validation rules for a specific form.
    Rules define which fields are required and have patterns/placeholders.
    """
    
    # Example rules for Commercial General Liability form
    form_rules = {
        "ACORD125": {  # Commercial General Liability
            "agency_customer_id": {"required": True, "extraction_confidence": 0.95},
            "date": {"required": True, "pattern": "^\\d{2}/\\d{2}/\\d{4}$", "extraction_confidence": 0.85},
            "agency_name": {"required": True, "placeholder": "AGENCY NAME", "extraction_confidence": 0.90},
            "carrier_name": {"required": True, "extraction_confidence": 0.85},
            "policy_number": {"required": True, "pattern": "^[A-Z0-9-]+$", "extraction_confidence": 0.95},
            "effective_date": {"required": True, "pattern": "^\\d{2}/\\d{2}/\\d{4}$", "extraction_confidence": 0.90},
            "applicant_name": {"required": True, "placeholder": "APPLICANT NAME", "extraction_confidence": 0.95},
            "general_aggregate": {"required": True, "pattern": "^\\$?[0-9,]+$", "extraction_confidence": 0.85},
            "products_aggregate": {"required": True, "pattern": "^\\$?[0-9,]+$", "extraction_confidence": 0.85},
            "personal_advertising_injury": {"required": True, "pattern": "^\\$?[0-9,]+$", "extraction_confidence": 0.85},
            "each_occurrence": {"required": True, "pattern": "^\\$?[0-9,]+$", "extraction_confidence": 0.85},
            "property_damage_deductible": {"required": False, "pattern": "^\\$?[0-9,]+$", "extraction_confidence": 0.70},
            "bodily_injury_deductible": {"required": False, "pattern": "^\\$?[0-9,]+$", "extraction_confidence": 0.70},
        },
        # Add more forms as needed
    }
    
    # Get rules for this form, or return empty object if not found
    rules = form_rules.get(form_id, {})
    
    return JSONResponse(rules)


# ============================================================
# ARQ ENDPOINTS - Applicant Remediation Questionnaire
# ============================================================

async def _apply_answers_to_session(session_id: str, answers: dict, form_mapping: dict):
    proc_session = get_processing_session(session_id)
    generated_forms = proc_session.get("generated_forms", {})
    
    for field_name, answer in answers.items():
        if not answer or str(answer).strip() in ("", "null", "None"):
            continue
        
        for fid, form_data in generated_forms.items():
            if field_name in form_data.get("mapped", {}):
                current_state = form_data.get("field_state", form_data.get("mapped", {}))
                current_state[field_name] = answer.strip()
                
                confidence = form_data.get("confidence", {})
                confidence[field_name] = "filled"
                
                generated_forms[fid]["field_state"] = current_state
                generated_forms[fid]["confidence"] = confidence
                generated_forms[fid]["_pdf_cache_hash"] = None
                break
    
    upd_processing_session(session_id, {"generated_forms": generated_forms})
    logger.info(f"Applied answers to session {session_id}")


@app.get("/api/arq/generate-questions/{session_id}")
async def generate_arq_questions(
    session_id: str,
    current_user: dict = Depends(get_current_user)
):
    proc_session = get_processing_session(session_id)
    generated_forms = proc_session.get("generated_forms", {})
    
    if not generated_forms:
        raise HTTPException(400, "No forms generated yet")
    
    missing_fields = []
    
    for form_id, form_data in generated_forms.items():
        confidence = form_data.get("confidence", {})
        field_state = form_data.get("field_state", form_data.get("mapped", {}))
        
        for field_name, conf_status in confidence.items():
            current_value = field_state.get(field_name, "")
            is_empty = not current_value or str(current_value).strip() in ("", "null", "None")
            
            if is_empty or conf_status == "low_confidence":
                missing_fields.append({
                    "field_name": field_name,
                    "form_name": form_data.get("form_name", form_id),
                    "field_label": field_name.replace("_", " ").replace("/", " "),
                    "current_value": current_value,
                    "confidence": conf_status
                })
    
    if not missing_fields:
        raise HTTPException(400, "No missing fields found! All information is complete.")
    
    # Generate simple questions
    questions = []
    for f in missing_fields:
        label = f["field_label"].lower()
        if "name" in label:
            question = f"What is the {label}?"
        elif "date" in label:
            question = f"What is the {label}? (MM/DD/YYYY)"
        elif "address" in label:
            question = f"What is the full {label} (street, city, state, ZIP)?"
        elif "phone" in label:
            question = f"What is the {label} number?"
        elif "email" in label:
            question = f"What is the {label} address?"
        else:
            question = f"Please provide the {label}."
        
        questions.append({
            "field_name": f["field_name"],
            "form_name": f["form_name"],
            "field_label": f["field_label"],
            "question": question,
            "current_value": f["current_value"],
            "confidence": f["confidence"]
        })
    
    return {
        "success": True,
        "questions": questions,
        "total_missing": len(missing_fields)
    }


@app.post("/api/arq/send")
async def send_arq_to_client(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    body = await request.json()
    session_id = body.get("session_id")
    client_email = body.get("client_email")
    client_name = body.get("client_name", "")
    questions = body.get("questions", [])
    
    if not session_id or not client_email or not questions:
        raise HTTPException(400, "Missing required fields")
    
    token = secrets.token_urlsafe(32)
    arq_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    expires_at = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT INTO arq_sessions 
        (id, session_id, user_id, token, email, status, questions, expires_at, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
    """, (
        arq_id, session_id, current_user['id'], token, client_email,
        "pending", json.dumps(questions), expires_at, now
    ))
    conn.commit()
    cur.close()
    conn.close()
    
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173")
    client_link = f"{frontend_url}/client-questionnaire/{token}"
    
    # Send email to client
    subject = f"Insurance Information Needed from {current_user.get('full_name', 'Your agent')}"
    body_html = f"""
    <div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;padding:20px;">
        <h2 style="color:#e6007a;">Insurance Information Needed</h2>
        <p>Dear {client_name or 'Customer'},</p>
        <p>Your agent needs a few details to complete your insurance application.</p>
        <p>Please click the button below to answer some simple questions (takes 2-3 minutes).</p>
        
        <div style="text-align:center;margin:25px 0;">
            <a href="{client_link}" style="background:#e6007a;color:white;padding:10px 25px;text-decoration:none;border-radius:6px;">
                Answer Questions →
            </a>
        </div>
        
        <p style="color:#666;font-size:12px;">This link expires in 7 days.</p>
    </div>
    """
    
    _send_generic_email(client_email, subject, f"Please visit: {client_link}", body_html)
    
    return {
        "success": True,
        "message": f"Questionnaire sent to {client_email}",
        "share_link": client_link
    }


@app.post("/api/arq/submit/{token}")
async def submit_arq_answers(
    token: str,
    request: Request
):
    """Client submits answers - automatically fills PDFs"""
    body = await request.json()
    answers = body.get("answers", {})
    
    if not answers:
        raise HTTPException(400, "No answers provided")
    
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM arq_sessions WHERE token = %s", (token,))
    row = cur.fetchone()
    
    if not row:
        raise HTTPException(404, "Questionnaire not found")
    
    arq = dict(row)
    
    # Check expiry
    if datetime.fromisoformat(arq['expires_at']) < datetime.now(timezone.utc):
        raise HTTPException(410, "Questionnaire has expired")
    
    # Check if already submitted
    if arq['status'] == 'submitted':
        raise HTTPException(400, "Already submitted")
    
    # Parse stored questions
    stored_questions = json.loads(arq['questions']) if isinstance(arq['questions'], str) else arq['questions']
    
    # Map answers to field names
    field_updates = {}
    for q in stored_questions:
        field_name = q.get("field_name")
        answer = answers.get(field_name, "")
        if answer and str(answer).strip() not in ("", "null", "None"):
            field_updates[field_name] = str(answer).strip()
    
    # UPDATE PDF SESSION WITH ANSWERS
    if field_updates:
        # Get the processing session
        proc_session = get_processing_session(arq['session_id'])
        generated_forms = proc_session.get("generated_forms", {})
        
        # Update each form that contains these fields
        for field_name, answer in field_updates.items():
            for form_id, form_data in generated_forms.items():
                # Check if field exists in this form
                if field_name in form_data.get("mapped", {}):
                    # Get current field_state or initialize with mapped values
                    current_state = form_data.get("field_state", form_data.get("mapped", {}))
                    current_state[field_name] = answer
                    
                    # Update confidence to "filled"
                    confidence = form_data.get("confidence", {})
                    confidence[field_name] = "filled"
                    
                    # Update form data
                    generated_forms[form_id]["field_state"] = current_state
                    generated_forms[form_id]["confidence"] = confidence
                    generated_forms[form_id]["_pdf_cache_hash"] = None  # Invalidate cache
                    generated_forms[form_id]["pdf_bytes"] = None  # ADD THIS LINE
                    
                    # Recalculate SQS for this form
                    if form_data.get("schema"):
                        new_sqs = calculate_sqs(
                            facts=proc_session.get("facts", {}),
                            flags=proc_session.get("flags", {}),
                            mapped_data=current_state,
                            form_schema=form_data.get("schema", {}),
                            selected_form_ids=proc_session.get("selected_form_ids", []),
                            hard_stops=proc_session.get("hard_stops", []),
                            soft_stops=proc_session.get("soft_stops", []),
                            tier2_score=proc_session.get("tier2_score", 50),
                            form_id=form_id,
                            schema_size=len(form_data.get("schema", {})),
                            fields_mapped=sum(1 for v in current_state.values() 
                                              if v is not None and str(v).strip() not in ("", "null", "None"))
                        )
                        generated_forms[form_id]["sqs"] = new_sqs
                    
                    logger.info(f"Updated field {field_name} in form {form_id} with answer: {answer[:50]}")
        
        # Save updated session
        upd_processing_session(arq['session_id'], {"generated_forms": generated_forms})
    
    # Mark ARQ session as submitted
    now = datetime.now(timezone.utc).isoformat()
    cur.execute("""
        UPDATE arq_sessions 
        SET status = 'submitted', answers = %s, submitted_at = %s
        WHERE id = %s
    """, (json.dumps(answers), now, arq['id']))
    conn.commit()
    
    cur.close()
    conn.close()
    try:
    # Producer ki info fetch karo
        prod_conn = get_db()
        prod_cur = prod_conn.cursor()
        prod_cur.execute("SELECT email, full_name FROM users WHERE id = %s", (arq['user_id'],))
        producer = prod_cur.fetchone()
        prod_cur.close()
        prod_conn.close()
    
        if producer:
            producer = dict(producer)
            producer_email = producer['email']
            producer_name = producer.get('full_name', 'Producer')
            client_email = arq['email']
            session_id = arq['session_id']
            
            # Frontend URL — producer directly PDF preview page pe jaaye
            frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173")
            # Session resume link — overage redirect jaisi hi logic
            resume_link = f"{frontend_url}/#resume={session_id}"
            
            # Fields jo fill hue
            filled_fields_list = "\n".join([
                f"• {k}: {v}" 
                for k, v in field_updates.items()
            ]) or "No fields updated"
            
            subject = f"✅ Client has submitted the questionnaire — {client_email}"
            
            body_txt = f"""Hi {producer_name},

Great news! Your client ({client_email}) has submitted their insurance questionnaire.

Fields Updated:
{filled_fields_list}

Click the link below to review the updated forms:
{resume_link}

— Acordly Team"""

        body_html = f"""
<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;">
  <div style="background:#0f172a;padding:20px 24px;border-radius:12px 12px 0 0;">
    <h2 style="color:#e6007a;margin:0;font-size:22px;">acordly</h2>
  </div>
  <div style="background:#fff;border:1px solid #e2e8f0;border-top:none;padding:28px 24px;border-radius:0 0 12px 12px;">
    <h3 style="color:#0f172a;margin-top:0;">✅ Client Questionnaire Submitted</h3>
    <p style="color:#475569;">Hi {producer_name},</p>
    <p style="color:#475569;">
      Your client <strong>{client_email}</strong> has submitted 
      their insurance questionnaire. The following fields have been 
      automatically populated in your forms:
    </p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:20px 0;">
      <p style="margin:0 0 8px;font-weight:600;color:#0f172a;font-size:13px;">Fields Updated:</p>
      {"".join([f'<p style="margin:4px 0;font-size:13px;color:#475569;">✓ <strong>{k}</strong>: {v}</p>' for k, v in field_updates.items()])}
    </div>
    <div style="text-align:center;margin:28px 0 16px;">
      <a href="{resume_link}" 
         style="background:#e6007a;color:#fff;padding:14px 32px;
                text-decoration:none;border-radius:8px;font-weight:700;
                font-size:15px;display:inline-block;">
        Review Updated Forms →
      </a>
    </div>
    <p style="color:#94a3b8;font-size:12px;text-align:center;margin-top:24px;">
      Acordly · AI-powered ACORD form automation
    </p>
  </div>
</div>"""

        _send_generic_email(producer_email, subject, body_txt, body_html)
        logger.info(f"Producer notification sent to {producer_email} for session {session_id}")
        
    except Exception as ex:
        logger.error(f"Producer notification failed: {ex}")
    # Email fail hone se submit fail nahi hona chahiye
    # ============================================================
    # Optional: Notify the producer that answers were submitted
    # You can add email notification here
    
    return {
        "success": True,
        "message": "Thank you! Your answers have been submitted and the forms have been updated.",
        "fields_updated": len(field_updates)
    }

@app.get("/api/arq/client-view/{token}")
async def get_arq_client_view(token: str):
    """
    Client ko dikhane wala questionnaire page
    Returns questions with their answers (empty for client to fill)
    """
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM arq_sessions WHERE token = %s", (token,))
    row = cur.fetchone()
    cur.close()
    conn.close()
    
    if not row:
        raise HTTPException(404, "Questionnaire not found")
    
    arq = dict(row)
    
    # Check expiry
    if datetime.fromisoformat(arq['expires_at']) < datetime.now(timezone.utc):
        return JSONResponse({
            "success": False,
            "error": "expired",
            "message": "This questionnaire link has expired."
        }, status_code=410)
    
    # Check if already submitted
    if arq['status'] == 'submitted':
        return JSONResponse({
            "success": False,
            "error": "already_submitted",
            "message": "You have already submitted answers for this questionnaire."
        }, status_code=400)
    
    # Parse questions from stored JSON
    questions = json.loads(arq['questions']) if isinstance(arq['questions'], str) else arq['questions']
    
    # Format for client view
    client_questions = []
    for q in questions:
        client_questions.append({
            "field_name": q.get("field_name"),
            "question": q.get("question"),
            "form_name": q.get("form_name"),
            "field_type": q.get("field_type", "text"),
            "current_value": "",  # Empty for client to fill
            "placeholder": q.get("placeholder", "")
        })
    
    return {
        "success": True,
        "questions": client_questions,
        "expires_at": arq['expires_at'],
        "client_name": arq.get('email', '').split('@')[0]  # Optional: for personalization
    }
# ============================================================
# ARQ ENDPOINTS - Send to Client Feature
# ============================================================
@app.api_route("/api/arq/generate-questions/{session_id}", methods=["GET", "POST"])
async def generate_arq_questions(
    session_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Generate questions for missing fields only - with proper field types"""
    proc_session = get_processing_session(session_id)
    generated_forms = proc_session.get("generated_forms", {})
    
    if not generated_forms:
        raise HTTPException(400, "No forms generated yet")
    
    # Collect ONLY missing/empty fields
    missing_fields = []
    
    for form_id, form_data in generated_forms.items():
        confidence = form_data.get("confidence", {})
        field_state = form_data.get("field_state", form_data.get("mapped", {}))
        schema = form_data.get("schema", {})
        
        for field_name, conf_status in confidence.items():
            current_value = field_state.get(field_name, "")
            is_empty = not current_value or str(current_value).strip() in ("", "null", "None")
            
            if is_empty:
                # Get field type from schema
                field_info = schema.get(field_name, {})
                field_type = "text"  # default
                if isinstance(field_info, dict):
                    ft = field_info.get("ft", "")
                    if "/Btn" in ft:
                        field_type = "checkbox"
                    elif "/Ch" in ft:
                        field_type = "dropdown"
                    else:
                        field_type = "text"
                
                # Get friendly label
                friendly_label = ""
                if isinstance(field_info, dict):
                    friendly_label = field_info.get("tu", "") or field_info.get("T", "")
                
                if not friendly_label:
                    friendly_label = field_name.replace("_", " ").replace("/", " ").title()
                    friendly_label = friendly_label.replace("Named Insured ", "").replace("Producer ", "")
                
                missing_fields.append({
                    "field_name": field_name,
                    "form_name": form_data.get("form_name", form_id),
                    "field_label": friendly_label,
                    "field_type": field_type,
                    "current_value": current_value
                })
    
    if not missing_fields:
        raise HTTPException(400, "No missing fields found! All information is complete.")
    
    # Generate questions based on field type
    questions = []
    for f in missing_fields:
        label = f["field_label"]
        field_type = f["field_type"]
        
        if field_type == "checkbox":
            question = f"Does your business have {label.lower()}? (Yes/No)"
            input_type = "checkbox"
        elif field_type == "dropdown":
            question = f"Please select the {label.lower()}:"
            input_type = "dropdown"
        else:
            # Text field - create user-friendly question
            label_lower = label.lower()
            if "name" in label_lower:
                question = f"What is the {label_lower}?"
            elif "date" in label_lower:
                question = f"What is the {label_lower}? (MM/DD/YYYY)"
            elif "address" in label_lower:
                question = f"What is the full {label_lower}?"
            elif "phone" in label_lower:
                question = f"What is the {label_lower} number?"
            elif "email" in label_lower:
                question = f"What is the {label_lower} address?"
            elif "fein" in label_lower or "tax" in label_lower:
                question = f"What is your Federal Tax ID (FEIN)?"
            elif "revenue" in label_lower:
                question = f"What is your annual revenue? (in USD)"
            elif "payroll" in label_lower:
                question = f"What is your annual payroll? (in USD)"
            elif "signature" in label_lower:
                question = f"Please provide your full name as signature:"
            else:
                question = f"Please provide the {label_lower}:"
            input_type = "text"
        
        questions.append({
            "field_name": f["field_name"],
            "form_name": f["form_name"],
            "field_label": f["field_label"],
            "question": question,
            "field_type": input_type,
            "current_value": f["current_value"]
        })
    
    return {
        "success": True, 
        "questions": questions,
        "total_missing": len(missing_fields)
    }

@app.post("/api/arq/send")
async def send_arq_to_client(request: Request, current_user: dict = Depends(get_current_user)):
    """Send questionnaire to client"""
    body = await request.json()
    session_id = body.get("session_id")
    client_email = body.get("client_email")
    questions = body.get("questions", [])
    
    if not session_id or not client_email:
        raise HTTPException(400, "Missing session_id or client_email")
    
    # Create unique token
    token = secrets.token_urlsafe(32)
    arq_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    expires_at = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT INTO arq_sessions 
        (id, session_id, user_id, token, email, status, questions, expires_at, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
    """, (arq_id, session_id, current_user['id'], token, client_email, "pending", 
          json.dumps(questions), expires_at, now))
    conn.commit()
    cur.close()
    conn.close()
    
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173")
    client_link = f"{frontend_url}/client-questionnaire/{token}"
    
    return {"success": True, "message": "Questionnaire ready", "share_link": client_link}


# ============================================================
# ARQ ENDPOINTS - Send to Client Feature (FINAL)
# ============================================================

@app.api_route("/api/arq/generate-questions/{session_id}", methods=["GET", "POST"])
async def generate_arq_questions_final(
    session_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Generate questions for missing fields only - with proper field types"""
    proc_session = get_processing_session(session_id)
    generated_forms = proc_session.get("generated_forms", {})
    
    if not generated_forms:
        raise HTTPException(400, "No forms generated yet")
    
    # Collect ONLY missing/empty fields
    missing_fields = []
    
    for form_id, form_data in generated_forms.items():
        confidence = form_data.get("confidence", {})
        field_state = form_data.get("field_state", form_data.get("mapped", {}))
        schema = form_data.get("schema", {})
        
        for field_name, conf_status in confidence.items():
            current_value = field_state.get(field_name, "")
            is_empty = not current_value or str(current_value).strip() in ("", "null", "None")
            
            if is_empty:
                # Get field type from schema
                field_info = schema.get(field_name, {})
                field_type = "text"
                if isinstance(field_info, dict):
                    ft = field_info.get("ft", "")
                    if "/Btn" in ft:
                        field_type = "checkbox"
                    elif "/Ch" in ft:
                        field_type = "dropdown"
                    else:
                        field_type = "text"
                
                # Get friendly label
                friendly_label = ""
                if isinstance(field_info, dict):
                    friendly_label = field_info.get("tu", "") or field_info.get("T", "")
                
                if not friendly_label:
                    friendly_label = field_name.replace("_", " ").replace("/", " ").title()
                    friendly_label = friendly_label.replace("Named Insured ", "").replace("Producer ", "")
                
                missing_fields.append({
                    "field_name": field_name,
                    "form_name": form_data.get("form_name", form_id),
                    "field_label": friendly_label,
                    "field_type": field_type,
                    "current_value": current_value
                })
    
    if not missing_fields:
        raise HTTPException(400, "No missing fields found! All information is complete.")
    
    # Generate questions based on field type
    questions = []
    for f in missing_fields:
        label = f["field_label"]
        field_type = f["field_type"]
        
        if field_type == "checkbox":
            question = f"Does your business have {label.lower()}? (Yes/No)"
            input_type = "checkbox"
        elif field_type == "dropdown":
            question = f"Please select the {label.lower()}:"
            input_type = "dropdown"
        else:
            label_lower = label.lower()
            
            import re
            
            # Clean the label - remove all instruction text
            clean_label = label_lower
            
            # Remove "enter text" and similar phrases
            clean_label = re.sub(r'enter\s+text[:\s]*', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'enter\s+[a-z]\s+for\s+[a-z]+', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'please\s+provide\s+', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'please\s+enter\s+', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'enter\s+', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'provide\s+the\s+', '', clean_label, flags=re.IGNORECASE)
            
            # Remove parentheses and brackets content
            clean_label = re.sub(r'\s*\([^)]*\)\s*', ' ', clean_label)
            clean_label = re.sub(r'\s*\[[^\]]*\]\s*', ' ', clean_label)
            
            # Remove common prefixes
            clean_label = re.sub(r'^the\s+', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'^additional\s+', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'^insured\'s\s+', '', clean_label, flags=re.IGNORECASE)
            clean_label = re.sub(r'^applicant\'s\s+', '', clean_label, flags=re.IGNORECASE)
            
            # Clean up spaces and punctuation
            clean_label = re.sub(r'\s+', ' ', clean_label).strip()
            clean_label = clean_label.rstrip(':').rstrip('?').rstrip('.')
            
            # Skip if label is garbage
            if not clean_label or len(clean_label) < 3:
                continue
            
            # Known field mappings for better questions
            field_mappings = {
                "additional interest": "Who is the additional interest?",
                "additional insured": "Who is the additional insured?",
                "certificate holder": "Who is the certificate holder?",
                "mortgagee": "Who is the mortgagee?",
                "loss payee": "Who is the loss payee?",
                "applicant name": "What is your business's full legal name?",
                "dba name": "Does your business operate under any other name?",
            }
            
            # Check for known mappings
            question = None
            for key, mapped_q in field_mappings.items():
                if key in clean_label:
                    question = mapped_q
                    break
            
            # If no mapping found, generate question
            if not question:
                if "name" in clean_label:
                    question = f"What is the {clean_label}?"
                elif "date" in clean_label:
                    question = f"What is the {clean_label}? (MM/DD/YYYY)"
                elif "address" in clean_label:
                    question = f"What is the full {clean_label}?"
                elif "phone" in clean_label:
                    question = f"What is the {clean_label} number?"
                elif "email" in clean_label:
                    question = f"What is the {clean_label} address?"
                elif "fein" in clean_label or "tax" in clean_label:
                    question = "What is your Federal Tax ID (FEIN)?"
                elif "revenue" in clean_label:
                    question = "What is your annual revenue? (in USD)"
                elif "payroll" in clean_label:
                    question = "What is your annual payroll? (in USD)"
                elif "signature" in clean_label:
                    question = "Please provide your full name as signature:"
                elif "yes" in clean_label or "no" in clean_label:
                    question = f"Please answer: {clean_label}? (Yes/No)"
                    input_type = "checkbox"
                else:
                    # Capitalize first letter
                    clean_label = clean_label[0].upper() + clean_label[1:] if len(clean_label) > 1 else clean_label
                    question = f"Please provide the {clean_label}:"
            
            input_type = "text"

        questions.append({
            "field_name": f["field_name"],
            "form_name": f["form_name"],
            "field_label": f["field_label"],
            "question": question,
            "field_type": input_type,
            "current_value": f["current_value"]
        })
    
    return {
        "success": True, 
        "questions": questions,
        "total_missing": len(missing_fields)
    }