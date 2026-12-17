
import os
import httpx
from dotenv import load_dotenv

load_dotenv()

URL = os.getenv("KARAM_ACTION_URL")
KEY = os.getenv("KARAM_ACTION_KEY")

if not URL or not KEY:
    raise RuntimeError("KARAM credentials missing in .env")

print("Connecting to KARAM Action Engine...")

try:
    response = httpx.post(
        URL,
        headers={
            "X-KARAM-KEY": KEY
        },
        json={
            "action": "connection_test"
        },
        timeout=30
    )

    response.raise_for_status()

    print("Connection successful!")
    print("Response:", response.json())

except httpx.HTTPStatusError as e:
    print("HTTP error:", e.response.status_code)
    print(e.response.text)

except Exception as e:
    print("Error:", str(e))
