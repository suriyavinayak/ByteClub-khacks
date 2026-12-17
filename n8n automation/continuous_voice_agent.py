
import asyncio

from continuous_listener import listen_continuously
from action_controller import ActionController
from voice_agent import speak


MAX_TURNS = 30
DEFAULT_LANGUAGE = "ta-IN"

EXIT_WORDS = {
    "exit",
    "quit",
    "goodbye",
    "bye",
    "நன்றி வணக்கம்",
    "போதும்",
    "விடைபெறுகிறேன்"
}

SUPPORTED_LANGUAGES = {
    "ta-IN",
    "en-IN",
    "hi-IN",
    "te-IN",
    "ml-IN",
    "kn-IN",
    "bn-IN",
    "gu-IN",
    "mr-IN",
    "od-IN",
    "pa-IN"
}


# ==========================================
# RESPONSE LANGUAGE
# ==========================================

def detect_reply_language(text, detected_language):

    if any(
        "\u0B80" <= char <= "\u0BFF"
        for char in text
    ):
        return "ta-IN"

    if detected_language in SUPPORTED_LANGUAGES:

        return detected_language

    return DEFAULT_LANGUAGE


# ==========================================
# SAFE VOICE RESPONSE
# ==========================================

def safe_speak(text, language):

    try:

        speak(text, language)

    except Exception as e:

        print("\nSpeech output error:", type(e).__name__)
        print("KARAM response:", text)


# ==========================================
# CONTINUOUS INTELLIGENT VOICE AGENT
# ==========================================

async def main():

    controller = ActionController()

    print("\n====================================")
    print("    KARAM CONTINUOUS VOICE AGENT")
    print("====================================")
    print("Automatic listening: Enabled")
    print("Silero VAD: Enabled")
    print("Dynamic recording: Enabled")
    print("Sarvam STT: Enabled")
    print("AI conversation: Enabled")
    print("Conversation memory: Enabled")
    print("Appointment action: Enabled")
    print("Patient confirmation: Required")
    print("Sarvam TTS: Enabled")
    print("Demo patient: P001")
    print("====================================")
    print("Speak naturally.")
    print("No need to press Enter.")
    print("Press Ctrl+C to stop.")
    print("====================================\n")

    greeting = (
        "வணக்கம்! நான் கரம். "
        "உங்களுக்கு என்ன உதவி வேண்டும்?"
    )

    print("KARAM:", greeting)

    safe_speak(
        greeting,
        DEFAULT_LANGUAGE
    )

    turn = 0

    try:

        while turn < MAX_TURNS:

            user_text, detected_language = (
                await listen_continuously()
            )

            if not user_text:

                print("No speech recognized.")
                continue

            user_text = user_text.strip()

            turn += 1

            print("\n------------------------------------")
            print("Conversation turn:", turn)
            print("You:", user_text)
            print("Detected language:", detected_language)
            print("------------------------------------")

            normalized = (
                user_text.lower()
                .rstrip(".!?।")
                .strip()
            )

            if normalized in EXIT_WORDS:

                print("Exit request detected.")
                break

            print("\nKARAM is thinking...")

            reply = controller.process(user_text)

            print("\nKARAM:", reply)

            reply_language = detect_reply_language(
                reply,
                detected_language
            )

            print("Reply language:", reply_language)

            safe_speak(
                reply,
                reply_language
            )

            if controller.uncertain:

                print("\nIMPORTANT:")
                print("Action execution status is uncertain.")
                print("Verify Google Sheets before retrying.")

                break

    except asyncio.CancelledError:

        print("\nConversation interrupted.")

    except Exception as e:

        print("\nAgent error:", type(e).__name__)
        print("Conversation stopped safely.")

    finally:

        if controller.uncertain:

            print("\nWARNING:")
            print("Verify the previous action in Google Sheets.")

        elif controller.pending_action:

            print("\nUnconfirmed proposal was not submitted.")

        goodbye = (
            "கரம் சேவையை பயன்படுத்தியதற்கு "
            "நன்றி. வணக்கம்!"
        )

        print("\nKARAM:", goodbye)

        safe_speak(
            goodbye,
            DEFAULT_LANGUAGE
        )

        print("\nKARAM Continuous Voice Agent stopped.")


if __name__ == "__main__":

    try:

        asyncio.run(main())

    except KeyboardInterrupt:

        print("\nKARAM stopped.")
