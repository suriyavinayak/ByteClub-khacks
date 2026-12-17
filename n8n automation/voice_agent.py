
import os
import io
import wave
import base64
import httpx
import winsound
import sounddevice as sd
from datetime import datetime
from zoneinfo import ZoneInfo
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.getenv("SARVAM_API_KEY")

if not API_KEY:
    raise RuntimeError("Sarvam API key not found.")

HEADERS = {"api-subscription-key": API_KEY}

SAMPLE_RATE = 16000
DURATION = 8
MAX_TURNS = 15

SYSTEM_PROMPT = """
You are KARAM, a friendly multilingual AI healthcare
and community assistance voice agent.

You understand Tamil, English, Tanglish and other
supported Indian languages.

Your service categories include:
- Appointment requests
- Health worker assistance
- Patient registration
- Medicine reminders
- Transport assistance
- Government health schemes
- Complaints and feedback
- Follow-up calls
- General service requests
- Emergency guidance

Instructions:
- Speak naturally like a helpful human assistant.
- Reply in the user's preferred language.
- Keep replies short and suitable for telephone calls.
- Remember earlier conversation details.
- Understand corrections and multiple requests.
- Ask only one question at a time.
- Confirm important information.
- Do not invent patient information.
- Never diagnose or prescribe medicines.
- For potential emergencies, advise immediate
  emergency medical assistance.
- Database tools are not connected yet.
- Never claim that a request has been saved or booked.
- Use plain spoken language without markdown.
"""

today = datetime.now(
    ZoneInfo("Asia/Kolkata")
).strftime("%Y-%m-%d")

messages = [
    {
        "role": "system",
        "content": SYSTEM_PROMPT + "\nToday's date: " + today
    }
]

SUPPORTED_LANGUAGES = {
    "ta-IN", "en-IN", "hi-IN", "te-IN",
    "ml-IN", "kn-IN", "bn-IN", "gu-IN",
    "mr-IN", "od-IN", "pa-IN"
}


def listen():

    print("\nListening... Speak now!")

    recording = sd.rec(
        int(DURATION * SAMPLE_RATE),
        samplerate=SAMPLE_RATE,
        channels=1,
        dtype="int16"
    )

    sd.wait()

    buffer = io.BytesIO()

    with wave.open(buffer, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(SAMPLE_RATE)
        audio.writeframes(recording.tobytes())

    print("Understanding your speech...")

    response = httpx.post(
        "https://api.sarvam.ai/speech-to-text",
        headers=HEADERS,
        files={
            "file": (
                "voice.wav",
                buffer.getvalue(),
                "audio/wav"
            )
        },
        data={
            "model": "saaras:v4",
            "language_code": "unknown",
            "mode": "transcribe"
        },
        timeout=60
    )

    response.raise_for_status()

    result = response.json()

    return (
        result.get("transcript", ""),
        result.get("language_code", "ta-IN")
    )


def think(user_text):

    messages.append({
        "role": "user",
        "content": user_text
    })

    print("KARAM is thinking...")

    response = httpx.post(
        "https://api.sarvam.ai/v2/chat/completions",
        headers=HEADERS,
        json={
            "model": "sarvam-105b-conversations",
            "messages": messages,
            "temperature": 0.4,
            "max_tokens": 200
        },
        timeout=60
    )

    response.raise_for_status()

    reply = response.json()["choices"][0]["message"]["content"]

    messages.append({
        "role": "assistant",
        "content": reply
    })

    return reply


def speak(text, language="ta-IN"):

    if language not in SUPPORTED_LANGUAGES:
        language = "ta-IN"

    print("Generating voice reply...")

    response = httpx.post(
        "https://api.sarvam.ai/text-to-speech",
        headers=HEADERS,
        json={
            "text": text,
            "language_code": language,
            "model": "bulbul:v3",
            "speaker": "ishita",
            "pace": 1.0,
            "output_audio_codec": "wav"
        },
        timeout=60
    )

    response.raise_for_status()

    audio = base64.b64decode(
        response.json()["audios"][0]
    )

    winsound.PlaySound(
        audio,
        winsound.SND_MEMORY
    )


def main():

    print("\n===== KARAM AI VOICE AGENT =====")
    print("Type exit to stop the conversation.")

    greeting = (
        "வணக்கம்! நான் உங்கள் KARAM உதவியாளர். "
        "உங்களுக்கு என்ன உதவி வேண்டும்?"
    )

    print("\nKARAM:", greeting)

    speak(greeting)

    for turn in range(MAX_TURNS):

        command = input(
            "\nPress Enter to speak or type exit: "
        ).strip().lower()

        if command == "exit":
            print("KARAM: Thank you! Goodbye.")
            break

        user_text, language = listen()

        if not user_text.strip():
            print("No speech detected. Please try again.")
            continue

        print("\nYou:", user_text)
        print("Language:", language)

        reply = think(user_text)

        print("\nKARAM:", reply)

        speak(reply, language)

    else:
        print("Demo conversation limit reached.")


if __name__ == "__main__":

    try:
        main()

    except KeyboardInterrupt:
        print("\nKARAM stopped.")

    except httpx.HTTPStatusError as e:
        print("\nAPI error:", e.response.status_code)

    except Exception as e:
        print("\nError:", str(e))
