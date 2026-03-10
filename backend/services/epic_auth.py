import requests
import base64

KEY = "FPQvzq9wVjEO49gtwfGplY8LklDHdSGv9J7wdiEmTdPCvNWi"
SECRET = "GfYAhCY5COAKhEdgjFRFknQA5x5LMGoy5D2jS0L1dvGwhp4Lwxu9ob7bsDevTNGD"

def get_epic_token():

    url = "https://api.mock.myappliedproducts.com/v1/auth/connect/token"

    auth = base64.b64encode(f"{KEY}:{SECRET}".encode()).decode()

    headers = {
        "Authorization": f"Basic {auth}",
        "Content-Type": "application/x-www-form-urlencoded"
    }

    data = {
        "grant_type": "client_credentials",
        "audience": "api.myappliedproducts.com/epic"
    }

    r = requests.post(url, headers=headers, data=data)

    return r.json()["access_token"]