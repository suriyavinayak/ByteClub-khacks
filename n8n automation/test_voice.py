
import os
import base64
import httpx
import winsound
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.getenv("SARVAM_API_KEY")

text = """
வணக்கம்! நான் உங்கள் KARAM செயற்கை நுண்ணறிவு
உதவியாளர். உங்களுக்கு என்ன உதவி வேண்டும்?
"""

print("Generating KARAM voice...")

response = httpx.post(
    "https://api.sarvam.ai/text-to-speech",
    headers={
        "api-subscription-key": API_KEY
    },
    json={
        "text": text.strip(),
        "language_code": "ta-IN",
        "model": "bulbul:v3",
        "speaker": "ishita",
        "pace": 1.0,
        "output_audio_codec": "wav"
    },
    timeout=60.0
)

response.raise_for_status()

audio = base64.b64decode(
    response.json()["audios"][0]
)

with open("karam_voice.wav", "wb") as file:
    file.write(audio)

print("Voice generated successfully!")
print("Playing KARAM voice...")

winsound.PlaySound(
    "karam_voice.wav",
    winsound.SND_FILENAME
)

print("Playback completed.")
