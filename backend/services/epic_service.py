import requests
from services.epic_auth import get_epic_token

BASE_URL = "https://api.mock.myappliedproducts.com/sdk/v1"


def _headers(token):
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }


def create_client(name):
    token = get_epic_token()
    r = requests.post(f"{BASE_URL}/clients", json={"name": name}, headers=_headers(token), timeout=20)
    print("Create Client:", r.status_code, r.text)
    return r.json()


def create_contact(client_id, email):
    token = get_epic_token()
    r = requests.post(f"{BASE_URL}/contacts", json={"clientId": client_id, "email": email}, headers=_headers(token), timeout=20)
    print("Create Contact:", r.status_code, r.text)
    return r.json()


def create_opportunity(client_id):
    token = get_epic_token()
    r = requests.post(f"{BASE_URL}/opportunities", json={"clientId": client_id, "type": "New Business"}, headers=_headers(token), timeout=20)
    print("Create Opportunity:", r.status_code, r.text)
    return r.json()


def create_activity(opportunity_id, description):
    token = get_epic_token()
    r = requests.post(f"{BASE_URL}/activities", json={"opportunityId": opportunity_id, "description": description}, headers=_headers(token), timeout=20)
    print("Create Activity:", r.status_code, r.text)
    return r.json()


def upload_document(activity_id, pdf_bytes):
    token = get_epic_token()
    headers = {"Authorization": f"Bearer {token}"}
    files = {"file": ("acord.pdf", pdf_bytes, "application/pdf")}
    data = {"activityId": str(activity_id)}
    r = requests.post(f"{BASE_URL}/attachments", files=files, data=data, headers=headers, timeout=30)
    print("Upload Document:", r.status_code, r.text)
    try:
        return r.json()
    except Exception:
        return {"status": "uploaded", "http_status": r.status_code}


def get_clients():
    token = get_epic_token()
    r = requests.get(f"{BASE_URL}/clients", headers={"Authorization": f"Bearer {token}"}, timeout=20)
    print("Clients:", r.status_code, r.text)
    return r.json()


def get_contacts():
    token = get_epic_token()
    r = requests.get(f"{BASE_URL}/contacts", headers={"Authorization": f"Bearer {token}"}, timeout=20)
    print("Contacts:", r.status_code, r.text)
    return r.json()


def get_opportunities():
    token = get_epic_token()
    r = requests.get(f"{BASE_URL}/opportunities", headers={"Authorization": f"Bearer {token}"}, timeout=20)
    print("Opportunities:", r.status_code, r.text)
    return r.json()