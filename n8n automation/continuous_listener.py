
import os
import asyncio
import httpx

from dotenv import load_dotenv
from dynamic_recorder import record_speech

load_dotenv()

API_KEY = os.getenv("SARVAM_API_KEY")

STT_URL = "https://api.sarvam.ai/speech-to-text"


# ==========================================
# SARVAM SPEECH-TO-TEXT
# ==========================================

async def transcribe_audio(audio_data):

    if not API_KEY:

        raise ValueError(
            "SARVAM_API_KEY missing from .env"
        )

    if not audio_data:

        return "", "unknown"

    print("Understanding your speech...")

    async with httpx.AsyncClient(
        timeout=60
    ) as client:

        response = await client.post(
            STT_URL,
            headers={
                "api-subscription-key": API_KEY
            },
            files={
                "file": (
                    "speech.wav",
                    audio_data,
                    "audio/wav"
                )
            },
            data={
                "model": "saaras:v4",
                "language_code": "unknown",
                "mode": "transcribe"
            }
        )

    response.raise_for_status()

    result = response.json()

    transcript = result.get("transcript") or ""

    language = (
        result.get("language_code") or "unknown"
    )

    return transcript.strip(), language


# ==========================================
# AUTOMATIC LISTENING
# ==========================================

async def listen_continuously():

    audio_data = await record_speech()

    if not audio_data:

        return "", "unknown"

    transcript, language = await transcribe_audio(
        audio_data
    )

    return transcript, language


# ==========================================
# INDEPENDENT TEST
# ==========================================

async def main():

    print("\n====================================")
    print("     KARAM CONTINUOUS LISTENER")
    print("====================================")
    print("Automatic listening: Enabled")
    print("Silero VAD: Enabled")
    print("Dynamic recording: Enabled")
    print("Sarvam STT: Enabled")
    print("Automatic language detection: Enabled")
    print("Press Ctrl+C to stop.")
    print("====================================")

    turn = 1

    while True:

        try:

            transcript, language = (
                await listen_continuously()
            )

            if not transcript:

                print("No speech recognized.")
                continue

            print("\n------------------------------------")
            print("Turn:", turn)
            print("You:", transcript)
            print("Detected language:", language)
            print("------------------------------------")

            turn += 1

        except httpx.HTTPStatusError as e:

            print(
                "\nSarvam API error:",
                e.response.status_code
            )

            print("Listener stopped.")
            break

        except Exception as e:

            print("\nError:", str(e))
            print("Listener stopped.")
            break


if __name__ == "__main__":

    try:

        asyncio.run(main())

    except KeyboardInterrupt:

        print("\nKARAM continuous listener stopped.")
