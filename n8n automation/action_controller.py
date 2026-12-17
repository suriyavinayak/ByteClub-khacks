
import json
import re

from action_brain import (
    decide,
    classify_confirmation
)

from action_handler import (
    execute_action,
    generate_request_id
)


# DEMO PATIENT ONLY
DEMO_PATIENT_ID = "P001"


CONFIRM_WORDS = {
    "yes",
    "confirm",
    "proceed",
    "ஆம்",
    "ஆமாம்",
    "அனுப்புங்க",
    "உறுதி செய்கிறேன்",
    "aama",
    "aamam",
    "confirm pannunga"
}


CANCEL_WORDS = {
    "cancel",
    "no",
    "வேண்டாம்",
    "இல்லை",
    "ரத்து செய்யுங்க",
    "vendam",
    "venaam"
}


def normalize(text):

    text = text.strip().lower()

    text = re.sub(
        r"[.,!?;:।]+",
        " ",
        text
    )

    return " ".join(text.split())


class ActionController:

    def __init__(self):

        self.messages = []
        self.pending_action = None
        self.request_id = None
        self.uncertain = False
        self.language = "ta-IN"
        self.failed_turn = False


    def reset(self):

        if self.uncertain:
            return False

        self.messages.clear()
        self.pending_action = None
        self.request_id = None
        self.failed_turn = False

        return True


    def update_language(self, text):

        if any(
            "\u0B80" <= char <= "\u0BFF"
            for char in text
        ):
            self.language = "ta-IN"

        elif self.language != "ta-IN":
            self.language = "en-IN"


    def localized(self, tamil, english):

        if self.language == "ta-IN":
            return tamil

        return english


    def confirmation_message(self, data):

        if self.language == "en-IN":

            return (
                "Please review your appointment request.\n"
                f"Hospital: {data['facility']}\n"
                f"Date: {data['date']}\n"
                f"Time: {data['time']}\n"
                f"Reason: {data['reason']}\n\n"
                "Shall I submit this request? "
                "It has not been submitted yet."
            )

        return (
            "இந்த விவரங்களை சரிபாருங்க.\n"
            f"மருத்துவமனை: {data['facility']}\n"
            f"தேதி: {data['date']}\n"
            f"நேரம்: {data['time']}\n"
            f"காரணம்: {data['reason']}\n\n"
            "இந்த appointment request-ஐ "
            "அனுப்பலாமா? இன்னும் அனுப்பவில்லை."
        )


    def missing_details_message(self, data):

        if not data.get("facility"):

            return self.localized(
                "எந்த மருத்துவமனைக்கு போகணும்?",
                "Which hospital would you like to visit?"
            )

        if not data.get("date"):

            return self.localized(
                "எந்த தேதிக்கு appointment வேணும்?",
                "Which date would you prefer?"
            )

        if not data.get("time"):

            return self.localized(
                "எந்த நேரத்துக்கு appointment வேணும்?",
                "What time would you prefer?"
            )

        if not data.get("reason"):

            return self.localized(
                "எதற்காக டாக்டரை பார்க்கணும்?",
                "What is the reason for your visit?"
            )

        return self.localized(
            "வேறு ஏதாவது விவரம் சேர்க்கணுமா?",
            "Is there anything else to add?"
        )


    def get_confirmation_decision(self, user_text):

        normalized = normalize(user_text)

        # Exact, unambiguous responses do not
        # require another Sarvam API request.

        if normalized in CONFIRM_WORDS:
            return "CONFIRM"

        if normalized in CANCEL_WORDS:
            return "CANCEL"

        # Natural sentences require contextual
        # classification.

        try:

            decision = classify_confirmation(
                user_text,
                self.pending_action["data"]
            )

            print(
                "\nConfirmation decision:",
                decision
            )

            return decision

        except Exception as e:

            print(
                "Confirmation classification failed:",
                type(e).__name__
            )

            return "UNCLEAR"


    def process(self, user_text):

        if not isinstance(user_text, str):
            return "Invalid input."

        user_text = user_text.strip()

        if not user_text:

            return self.localized(
                "மீண்டும் சொல்ல முடியுமா?",
                "Could you repeat that?"
            )

        self.update_language(user_text)

        # Block further execution after an
        # uncertain database result.

        if self.uncertain:

            return self.localized(
                "முந்தைய கோரிக்கையின் நிலையை "
                "சரிபார்க்க வேண்டும்.",
                "The previous request must be "
                "verified before continuing."
            )

        # Handle a proposal awaiting confirmation.

        if self.pending_action:

            decision = self.get_confirmation_decision(
                user_text
            )

            if decision == "CANCEL":

                self.reset()

                return self.localized(
                    "சரி, கோரிக்கையை அனுப்பவில்லை. "
                    "வேறு என்ன உதவி வேண்டும்?",
                    "Okay, the request was not submitted. "
                    "How else can I help?"
                )

            if decision == "CONFIRM":

                normalized = normalize(user_text)

                # Exact confirmation can execute.
                # Model-classified natural confirmation
                # requires a final explicit confirmation
                # in this controlled voice demo.

                if normalized in CONFIRM_WORDS:

                    return self.execute_pending()

                return self.localized(
                    "உங்கள் ஒப்புதல் புரிந்தது. "
                    "இதே விவரங்களை அனுப்ப உறுதியாக "
                    "ஆமாம் என்று சொல்லுங்க.",
                    "I understand your approval. "
                    "Please say yes to submit "
                    "these exact details."
                )

            if decision == "UNCLEAR":

                return (
                    self.confirmation_message(
                        self.pending_action["data"]
                    )
                )

            if decision == "MODIFY":

                # Old confirmation is invalidated.
                # Previous details remain in memory.

                self.pending_action = None
                self.request_id = None

        # Preserve information after failed AI turns.

        if self.failed_turn:

            self.messages[-1]["content"] += (
                "\n" + user_text
            )

        else:

            self.messages.append({
                "role": "user",
                "content": user_text
            })

        self.failed_turn = True

        try:

            result = decide(self.messages)

        except Exception as e:

            print(
                "AI decision failed:",
                type(e).__name__
            )

            return self.localized(
                "மன்னிக்கவும், தகவலை புரிந்துகொள்ள "
                "முடியவில்லை. மீண்டும் சொல்லுங்க.",
                "Sorry, I could not process that. "
                "Please try again."
            )

        self.failed_turn = False

        action = result["action"]
        data = result["data"]

        if action == "create_appointment":

            if result["ready_for_confirmation"]:

                self.pending_action = {
                    "action": action,
                    "data": dict(data)
                }

                self.request_id = generate_request_id()

                reply = self.confirmation_message(data)

            else:

                # Controlled questions prevent
                # premature appointment success claims.

                reply = self.missing_details_message(data)

        else:

            # General conversational responses
            # are not authorized execution results.

            reply = result["reply"]

            # Basic protection against misleading
            # appointment success claims.

            suspicious_claims = (
                "appointment booked",
                "successfully booked",
                "request submitted",
                "request has been sent",
                "request saved",
                "அனுப்பிட்டேன்",
                "அனுப்பிருக்கேன்",
                "பதிவு செய்துவிட்டேன்",
                "பதிவு செய்யப்பட்டது",
                "புக் பண்ணிட்டேன்",
                "கோரிக்கை வச்சிருக்கேன்"
            )

            if any(
                phrase in reply.lower()
                for phrase in suspicious_claims
            ):

                reply = self.localized(
                    "இதுவரை எந்த புதிய கோரிக்கையும் "
                    "அனுப்பப்படவில்லை. "
                    "உங்களுக்கு என்ன உதவி வேண்டும்?",
                    "No new request has been submitted. "
                    "How can I help?"
                )

        memory_result = dict(result)
        memory_result["reply"] = reply

        self.messages.append({
            "role": "assistant",
            "content": json.dumps(
                memory_result,
                ensure_ascii=False
            )
        })

        return reply


    def execute_pending(self):

        if not self.pending_action:

            return self.localized(
                "அனுப்புவதற்கு கோரிக்கை இல்லை.",
                "There is no pending request."
            )

        action = self.pending_action["action"]

        data = dict(
            self.pending_action["data"]
        )

        data["patient_id"] = DEMO_PATIENT_ID

        print("\nExecuting confirmed action...")
        print("Action:", action)
        print("Request ID:", self.request_id)

        try:

            result = execute_action(
                action=action,
                data=data,
                user_confirmed=True,
                request_id=self.request_id
            )

        except Exception:

            self.uncertain = True

            return self.localized(
                "கோரிக்கையின் நிலையை உறுதி செய்ய "
                "முடியவில்லை. சரிபார்க்க வேண்டும்.",
                "The request status is uncertain. "
                "It must be verified."
            )

        print("\nAction Engine Response:")
        print(result)

        expected_id = "APT-" + self.request_id

        # Verify that the response belongs to
        # this exact appointment request.

        verified = (
            result.get("success") is True
            and result.get("validated") is True
            and result.get("executed") is True
            and result.get("action") == action
            and result.get("appt_id") == expected_id
            and result.get("status") == "Pending"
            and all(
                result.get(key) == value
                for key, value in data.items()
            )
        )

        if verified:

            print(
                "Verified appointment ID:",
                expected_id
            )

            self.reset()

            # Do not read a long UUID aloud.

            return self.localized(
                "உங்கள் appointment request "
                "வெற்றிகரமாக பதிவு செய்யப்பட்டது. "
                "இது மருத்துவமனையின் உறுதி செய்யப்பட்ட "
                "appointment அல்ல. "
                "வேறு என்ன உதவி வேண்டும்?",
                "Your appointment request has been "
                "saved successfully. "
                "This is not a confirmed hospital booking. "
                "How else can I help?"
            )

        # Treat anything other than an explicit
        # validation rejection as uncertain.

        rejected = (
            result.get("success") is False
            and result.get("validated") is False
            and result.get("executed") is False
        )

        if rejected:

            self.pending_action = None
            self.request_id = None

            return self.localized(
                "கோரிக்கை நிராகரிக்கப்பட்டது. "
                "விவரங்களை சரிபார்க்க வேண்டும்.",
                "The request was rejected. "
                "Please check the details."
            )

        self.uncertain = True

        return self.localized(
            "உங்கள் கோரிக்கை பதிவு செய்யப்பட்டதா "
            "என்பதை உறுதி செய்ய முடியவில்லை. "
            "மீண்டும் அனுப்புவதற்கு முன் "
            "சரிபார்க்க வேண்டும்.",
            "I could not verify whether the request "
            "was saved. Please check before retrying."
        )


# ==========================================
# INTERACTIVE TEST
# ==========================================

def main():

    controller = ActionController()

    print("\n====================================")
    print("    KARAM ACTION CONTROLLER V2")
    print("====================================")
    print("Intelligent confirmation: Enabled")
    print("Controlled execution: Enabled")
    print("Demo patient: P001")
    print("Type exit to stop.")
    print("Type reset to clear conversation.")
    print("====================================\n")

    while True:

        try:

            user_text = input("You: ").strip()

        except (KeyboardInterrupt, EOFError):

            break

        if user_text.lower() == "exit":

            break

        if user_text.lower() == "reset":

            if controller.reset():

                print("Conversation reset.\n")

            else:

                print(
                    "Verify the previous request "
                    "before resetting."
                )

            continue

        if not user_text:

            continue

        reply = controller.process(user_text)

        print("\nKARAM:", reply, "\n")

    if controller.uncertain:

        print(
            "\nWARNING: Check Google Sheets "
            "before restarting."
        )


if __name__ == "__main__":
    main()
