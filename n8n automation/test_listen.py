
import os
import wave
import httpx
import sounddevice as sd
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.getenv("SARVAM_API_KEY")

SAMPLE_RATE = 16000
DURATION = 8

input("Press Enter when you are ready to speak...")

print("Listening... Speak now!")

recording = sd.rec(
    int(DURATION * SAMPLE_RATE),
    samplerate=SAMPLE_RATE,
    channels=1,
    dtype="int16"
)

sd.wait()

print("Recording completed.")

with wave.open("user_voice.wav", "wb") as file:
    file.setnchannels(1)
    file.setsampwidth(2)
    file.setframerate(SAMPLE_RATE)
    file.writeframes(recording.tobytes())

print("Understanding your speech...")

with open("user_voice.wav", "rb") as audio:
    response = httpx.post(
        "https://api.sarvam.ai/speech-to-text",
        headers={
            "api-subscription-key": API_KEY
        },
        files={
            "file": ("user_voice.wav", audio, "audio/wav")
        },
        data={
            "model": "saaras:v4",
            "language_code": "unknown",
            "mode": "transcribe"
        },
        timeout=60.0
    )

response.raise_for_status()

result = response.json()

print("\nDetected language:", result.get("language_code"))
print("You said:", result.get("transcript"))
