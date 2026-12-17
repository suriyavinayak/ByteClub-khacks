
from voice_agent import listen, speak
from action_controller import ActionController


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


def detect_reply_language(text, detected_language):

    # Tamil characters take priority.
    if any(
        "\u0B80" <= char <= "\u0BFF"
        for char in text
    ):
        return "ta-IN"

    supported_languages = {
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

    if detected_language in supported_languages:
        return detected_language

    return DEFAULT_LANGUAGE


def safe_speak(text, language):

    try:

        speak(text, language)

    except Exception as e:

        print("\nSpeech output error:", str(e))
        print("KARAM response:", text)


def main():

    controller = ActionController()

    print("\n====================================")
    print("    KARAM INTELLIGENT VOICE AGENT")
    print("====================================")
    print("Tamil | English | Tanglish")
    print("AI conversation: Enabled")
    print("Conversation memory: Enabled")
    print("Appointment action: Enabled")
    print("Patient confirmation: Required")
    print("Demo patient: P001")
    print("====================================")
    print("Press Enter to speak.")
    print("Type exit to stop.")
    print("====================================\n")

    greeting = (
        "வணக்கம்! நான் கரம். "
        "உங்களுக்கு என்ன உதவி வேண்டும்?"
    )

    print("KARAM:", greeting)

    safe_speak(greeting, DEFAULT_LANGUAGE)

    for turn in range(MAX_TURNS):

        try:

            command = input(
                "\nPress Enter to speak: "
            ).strip().lower()

            if command == "exit":

                break

            print("\nListening...")

            # Reuse the existing Sarvam STT function.
            user_text, detected_language = listen()

            if not user_text or not user_text.strip():

                print("No speech detected.")

                safe_speak(
                    "மீண்டும் சொல்ல முடியுமா?",
                    DEFAULT_LANGUAGE
                )

                continue

            user_text = user_text.strip()

            print("\nYou:", user_text)

            print(
                "Detected language:",
                detected_language
            )

            normalized = user_text.lower().rstrip(
                ".!?"
            ).strip()

            if normalized in EXIT_WORDS:

                if controller.uncertain:

                    print(
                        "WARNING: Verify the previous "
                        "request in Google Sheets."
                    )

                break

            print("\nKARAM is thinking...")

            # The controller handles:
            # - AI reasoning
            # - Conversation memory
            # - Missing information
            # - Corrections
            # - Confirmation
            # - Database execution

            reply = controller.process(user_text)

            print("\nKARAM:", reply)

            reply_language = detect_reply_language(
                reply,
                detected_language
            )

            safe_speak(
                reply,
                reply_language
            )

        except KeyboardInterrupt:

            break

        except Exception as e:

            print("\nError:", str(e))

            if controller.uncertain:

                print(
                    "Check Google Sheets before "
                    "attempting another request."
                )

                break

            safe_speak(
                "மன்னிக்கவும், மீண்டும் சொல்ல முடியுமா?",
                DEFAULT_LANGUAGE
            )

    if controller.uncertain:

        print(
            "\nIMPORTANT: An appointment request "
            "has an uncertain execution status."
        )

        print(
            "Verify the record before restarting."
        )

    elif controller.pending_action:

        print(
            "\nUnconfirmed appointment proposal "
            "was not submitted."
        )

    goodbye = (
        "கரம் சேவையை பயன்படுத்தியதற்கு நன்றி. "
        "வணக்கம்!"
    )

    print("\nKARAM:", goodbye)

    safe_speak(
        goodbye,
        DEFAULT_LANGUAGE
    )

    print("\nKARAM Voice Agent stopped.")


if __name__ == "__main__":
    main()
