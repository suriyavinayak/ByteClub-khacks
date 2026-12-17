
import os
import uuid
import httpx
from dotenv import load_dotenv

load_dotenv()

ACTION_URL = os.getenv("KARAM_ACTION_URL")
ACTION_KEY = os.getenv("KARAM_ACTION_KEY")

# Only tested actions are enabled.
ALLOWED_ACTIONS = {
    "create_appointment"
}


def generate_request_id():
    return str(uuid.uuid4())


def execute_action(
    action,
    data,
    user_confirmed=False,
    request_id=None
):

    if action not in ALLOWED_ACTIONS:
        return {
            "success": False,
            "error": "Action is not enabled yet"
        }

    if user_confirmed is not True:
        return {
            "success": False,
            "error": "Patient confirmation required"
        }

    if not ACTION_URL or not ACTION_KEY:
        return {
            "success": False,
            "error": "Action engine credentials missing"
        }

    if not request_id:
        return {
            "success": False,
            "error": "Request ID required"
        }

    payload = {
        "action": action,
        "request_id": request_id,
        "user_confirmed": user_confirmed,
        "data": data
    }

    try:
        response = httpx.post(
            ACTION_URL,
            headers={
                "X-KARAM-KEY": ACTION_KEY
            },
            json=payload,
            timeout=30
        )

        response.raise_for_status()

        result = response.json()

        if not isinstance(result, dict):
            raise ValueError("Invalid action response")

        return result

    except Exception:
        return {
            "success": False,
            "execution_status": "unknown",
            "request_id": request_id,
            "error": (
                "Could not verify the action result. "
                "Do not report success or retry "
                "with a new request ID."
            )
        }


if __name__ == "__main__":
    print("KARAM Action Handler loaded successfully")
    print("Enabled actions:", ALLOWED_ACTIONS)
    print("Webhook configured:", bool(ACTION_URL))
    print("Authentication configured:", bool(ACTION_KEY))
