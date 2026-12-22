import os
import requests
import time

NETLIFY_URL = os.environ["NETLIFY_URL"]
API_SECRET = os.environ["NETLIFY_API_SECRET"]
POLL_SECONDS = 3

HA_URL = os.environ["HA_URL"]
HA_TOKEN = os.environ["HA_TOKEN"]

PLUGS = {
    "fan_one": "switch.wharehouse_fan1",
    "fan_two": "switch.wharehouse_fan2",
}

netlify_headers = {"X-API-KEY": API_SECRET, "Content-Type": "application/json"}
ha_headers = {"Authorization": f"Bearer {HA_TOKEN}", "Content-Type": "application/json"}

def call_ha(entity_id, turn_on):
    service = "turn_on" if turn_on else "turn_off"
    url = f"{HA_URL}/api/services/switch/{service}"
    try:
        r = requests.post(url, headers=ha_headers, json={"entity_id": entity_id}, timeout=5)
        return r.status_code == 200
    except Exception as e:
        print("Error llamando a Home Assistant:", e)
        return False

def heartbeat():
    try:
        requests.post(f"{NETLIFY_URL}/api/heartbeat", headers=netlify_headers, timeout=5)
    except Exception as e:
        print("Error heartbeat:", e)

def poll_and_execute():
    try:
        r = requests.get(f"{NETLIFY_URL}/api/get-command", headers=netlify_headers, timeout=5)
        result = r.json()
        data = result.get("command")
        if data and not data.get("acked", False):
            cmd_id = data["id"]
            plug = data["plug"]
            state = data["state"] == "on"
            print(f"Comando recibido: {plug} -> {state}")

            if plug == "all":
                for name, entity_id in PLUGS.items():
                    call_ha(entity_id, state)
            elif plug in PLUGS:
                call_ha(PLUGS[plug], state)

            requests.post(f"{NETLIFY_URL}/api/ack-command", headers=netlify_headers, json={"id": cmd_id}, timeout=5)
            print("Comando confirmado (ack)")
    except Exception as e:
        print("Error poll:", e)

if __name__ == "__main__":
    print("Iniciando polling a Netlify...")
    while True:
        heartbeat()
        poll_and_execute()
        time.sleep(POLL_SECONDS)
