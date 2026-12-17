
import asyncio
import threading
import wave
import numpy as np
import sounddevice as sd

from pathlib import Path

from pipecat.audio.vad.silero import (
    SileroVADAnalyzer
)

from pipecat.audio.vad.vad_analyzer import (
    VADParams,
    VADState
)


AUDIO_FILE = Path("karam_voice.wav")

SAMPLE_RATE = 16000
BLOCK_SIZE = 512
PLAYBACK_REPEATS = 3

stop_event = threading.Event()
playback_active = threading.Event()
playback_finished = threading.Event()

playback_errors = []


# ==========================================
# AUDIO OUTPUT
# ==========================================

def play_audio():

    try:

        with wave.open(str(AUDIO_FILE), "rb") as wav:

            sample_rate = wav.getframerate()
            channels = wav.getnchannels()

            if wav.getsampwidth() != 2:

                raise ValueError(
                    "Expected 16-bit PCM WAV audio."
                )

            audio = np.frombuffer(
                wav.readframes(wav.getnframes()),
                dtype=np.int16
            ).reshape(-1, channels)

        block_size = max(
            1, int(sample_rate * 0.02)
        )

        with sd.OutputStream(
            samplerate=sample_rate,
            channels=channels,
            dtype="int16",
            blocksize=block_size,
            latency="low"
        ) as stream:

            playback_active.set()

            print("\nKARAM audio playback started.")

            for repeat in range(PLAYBACK_REPEATS):

                for position in range(
                    0, len(audio), block_size
                ):

                    if stop_event.is_set():

                        stream.abort()
                        return

                    stream.write(
                        audio[
                            position:
                            position + block_size
                        ]
                    )

        print("\nKARAM audio playback completed.")

    except Exception as e:

        playback_errors.append(str(e))

        print("\nPlayback error:", str(e))

    finally:

        playback_active.clear()
        playback_finished.set()


# ==========================================
# SIMULTANEOUS MICROPHONE INPUT
# ==========================================

async def main():

    print("\n====================================")
    print("     KARAM FULL-DUPLEX AUDIO TEST")
    print("====================================")
    print("Microphone input: Enabled")
    print("Speaker output: Enabled")
    print("Silero VAD: Enabled")
    print("Wear headphones for this test.")
    print("Press Ctrl+C to stop.")
    print("====================================")

    if not AUDIO_FILE.exists():

        print("Audio file not found:", AUDIO_FILE)
        return

    stop_event.clear()
    playback_active.clear()
    playback_finished.clear()
    playback_errors.clear()

    vad = SileroVADAnalyzer(
        sample_rate=SAMPLE_RATE,
        params=VADParams(
            confidence=0.7,
            start_secs=0.2,
            stop_secs=0.8,
            min_volume=0.6
        )
    )

    vad.set_sample_rate(SAMPLE_RATE)

    previous_state = VADState.QUIET

    speech_during_playback = 0
    speech_active = False

    playback_thread = threading.Thread(
        target=play_audio,
        daemon=True
    )

    try:

        with sd.RawInputStream(
            samplerate=SAMPLE_RATE,
            blocksize=BLOCK_SIZE,
            channels=1,
            dtype="int16"
        ) as stream:

            print("\nMicrophone listening started.")

            playback_thread.start()

            while not playback_finished.is_set():

                audio, overflowed = stream.read(
                    BLOCK_SIZE
                )

                if overflowed:

                    raise RuntimeError(
                        "Microphone audio overflow."
                    )

                state = await vad.analyze_audio(
                    bytes(audio)
                )

                if state != previous_state:

                    if (
                        state == VADState.SPEAKING
                        and not speech_active
                    ):

                        speech_active = True

                        if playback_active.is_set():

                            speech_during_playback += 1

                            print(
                                "\nPATIENT SPEECH DETECTED"
                            )

                            print(
                                "KARAM is still speaking."
                            )

                            print(
                                "Simultaneous audio confirmed."
                            )

                    elif state == VADState.QUIET:

                        if speech_active:

                            print("Patient speech ended.")

                        speech_active = False

                    previous_state = state

    finally:

        stop_event.set()

        if playback_thread.is_alive():

            playback_thread.join(timeout=3)

    print("\n====================================")
    print("           TEST RESULT")
    print("====================================")

    print(
        "Speech events during playback:",
        speech_during_playback
    )

    if playback_errors:

        print("FULL-DUPLEX TEST FAILED")
        print("Check the playback error.")

    elif speech_during_playback > 0:

        print("FULL-DUPLEX TEST PASSED")

    else:

        print("FULL-DUPLEX TEST NOT VERIFIED")
        print("No speech detected during playback.")

    print("====================================")


if __name__ == "__main__":

    try:

        asyncio.run(main())

    except KeyboardInterrupt:

        stop_event.set()

        print("\nKARAM full-duplex test stopped.")

    except Exception as e:

        print("\nError:", str(e))
