
import os
import httpx
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from dotenv import load_dotenv

load_dotenv()

URL = os.getenv("KARAM_ACTION_URL")
KEY = os.getenv("KARAM_ACTION_KEY")

tomorrow = (
    datetime.now(ZoneInfo("Asia/Kolkata"))
    + timedelta(days=1)
).strftime("%Y-%m-%d")

print("\n===== KARAM APPOINTMENT TEST =====")
print("1. Valid appointment")
print("2. Missing appointment details")
print("3. Appointment without confirmation")

choice = input("Select test: ").strip()

payload = {
    "action": "create_appointment",
    "request_id": "DEMO-APPT-001",
    "user_confirmed": True,
    "data": {
        "patient_id": "P001",
        "facility": "Demo Government Hospital",
        "date": tomorrow,
        "time": "11:00",
        "reason": "General health checkup"
    }
}

if choice == "2":
    payload["data"]["facility"] = ""

elif choice == "3":
    payload["user_confirmed"] = False

elif choice != "1":
    print("Invalid selection")
    raise SystemExit

print("\nSending appointment request...")

try:
    response = httpx.post(
        URL,
        headers={"X-KARAM-KEY": KEY},
        json=payload,
        timeout=30
    )

    response.raise_for_status()

    result = response.json()

    print("\nResponse from KARAM Action Engine:")

    for key, value in result.items():
        print(f"{key}: {value}")

except Exception as e:
    print("Error:", str(e))
