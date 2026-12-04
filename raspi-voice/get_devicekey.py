import os
import requests
import hashlib
import hmac
import base64
import json

EMAIL = os.environ["EWELINK_EMAIL"]
PASSWORD = os.environ["EWELINK_PASSWORD"]
APP_ID = os.environ["EWELINK_APP_ID"]  # app id publico usado por clientes eWeLink de terceros
APP_SECRET = os.environ["EWELINK_APP_SECRET"]  # secret publico correspondiente

# Region mas probable para Europa
BASE_URL = "https://eu-apia.coolkit.cc"

def sign_request(body):
    body_json = json.dumps(body)
    sign = base64.b64encode(
        hmac.new(APP_SECRET.encode(), body_json.encode(), hashlib.sha256).digest()
    ).decode()
    return sign, body_json

def login():
    body = {"email": EMAIL, "password": PASSWORD, "countryCode": "+34"}
    sign, body_json = sign_request(body)
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Sign {sign}",
        "X-CK-Appid": APP_ID,
    }
    r = requests.post(f"{BASE_URL}/v2/user/login", data=body_json, headers=headers)
    return r.json()

def get_devices(token, region):
    headers = {
        "Authorization": f"Bearer {token}",
        "X-CK-Appid": APP_ID,
    }
    r = requests.get(f"https://{region}-apia.coolkit.cc/v2/device/thing", headers=headers)
    return r.json()

result = login()
print("Login result:", json.dumps(result, indent=2))

if result.get("error") == 0:
    token = result["data"]["at"]
    region = result["data"]["region"]
    devices = get_devices(token, region)
    print("\nDispositivos:\n")
    for item in devices.get("data", {}).get("thingList", []):
        d = item.get("itemData", {})
        print(f"Nombre: {d.get('name')}")
        print(f"  deviceid: {d.get('deviceid')}")
        print(f"  devicekey: {d.get('devicekey')}")
        print()
