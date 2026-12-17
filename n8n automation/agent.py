
import os
import httpx
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.getenv("SARVAM_API_KEY")

SYSTEM_PROMPT = """
You are KARAM, a friendly multilingual AI healthcare
and community assistance agent.

Your responsibilities:
- Understand Tamil, English, Tanglish and other
  supported Indian languages.
- Reply naturally in the user's preferred language.
- Remember the context of the conversation.
- Understand corrections and multiple requests.
- Ask follow-up questions when information is missing.

Available service categories:
1. Appointment requests
2. Health worker assistance
3. Patient registration
4. Medicine reminders
5. Transport assistance
6. Government health schemes
7. Complaints
8. Feedback
9. Follow-up calls
10. Emergency guidance
11. General service requests

If a request does not match these categories,
understand it and offer human assistance.

Rules:
- Keep responses short, friendly and conversational.
- Ask one question at a time.
- Confirm details before requesting any action.
- Never invent patient information.
- Never diagnose diseases or prescribe medicines.
- For potential emergencies, advise immediate
  emergency medical assistance.
- This is a demonstration. Database tools are not
  connected yet. Never claim that records have
  been created, updated or deleted.
"""

messages = [
    {"role": "system", "content": SYSTEM_PROMPT}
]

print("\nKARAM AI is ready!")
print("Speak through text in your preferred language.")
print("Type exit to stop.\n")

while True:

    user_input = input("You: ").strip()

    if user_input.lower() == "exit":
        print("KARAM: Thank you! Goodbye.")
        break

    if not user_input:
        continue

    messages.append({
        "role": "user",
        "content": user_input
    })

    try:
        response = httpx.post(
            "https://api.sarvam.ai/v2/chat/completions",
            headers={
                "api-subscription-key": API_KEY
            },
            json={
                "model": "sarvam-105b-conversations",
                "messages": messages,
                "temperature": 0.4,
                "max_tokens": 250
            },
            timeout=60.0
        )

        response.raise_for_status()

        reply = response.json()["choices"][0]["message"]["content"]

        messages.append({
            "role": "assistant",
            "content": reply
        })

        print("\nKARAM:", reply, "\n")

    except httpx.HTTPStatusError as e:
        messages.pop()
        print("API error:", e.response.status_code)
        break

    except Exception as e:
        messages.pop()
        print("Error:", str(e))
        break
