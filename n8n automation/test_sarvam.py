
import os
from pathlib import Path
from dotenv import load_dotenv
from sarvamai import SarvamAI

env_path = Path(__file__).resolve().parent / ".env"

print(".env file exists:", env_path.is_file())

load_dotenv(dotenv_path=env_path)

api_key = os.getenv("SARVAM_API_KEY")

if not api_key:
    print("ERROR: API key not found.")
    exit(1)

client = SarvamAI(api_subscription_key=api_key)

print("API key loaded successfully.")
print("Sarvam AI client initialized successfully.")
