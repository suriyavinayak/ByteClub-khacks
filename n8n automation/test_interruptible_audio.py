
import time
import wave
import threading
import numpy as np
import sounddevice as sd

from pathlib import Path


AUDIO_FILE = Path("karam_voice.wav")

stop_event = threading.Event()


def play_audio():

    with wave.open(str(AUDIO_FILE), "rb") as wav:

        sample_rate = wav.getframerate()
        channels = wav.getnchannels()
        sample_width = wav.getsampwidth()

        if sample_width != 2:

            raise ValueError(
                "Expected 16-bit PCM WAV audio."
            )

        audio = np.frombuffer(
            wav.readframes(wav.getnframes()),
            dtype=np.int16
        )

        audio = audio.reshape(-1, channels)

    block_size = max(
        1, int(sample_rate * 0.02)
    )

    print("\nAudio playback started.")

    with sd.OutputStream(
        samplerate=sample_rate,
        channels=channels,
        dtype="int16",
        blocksize=block_size,
        latency="low"
    ) as stream:

        position = 0

        while position < len(audio):

            if stop_event.is_set():

                stream.abort()

                print("Audio playback interrupted.")

                return

            end = min(
                position + block_size,
                len(audio)
            )

            stream.write(
                audio[position:end]
            )

            position = end

    print("Audio playback completed.")


def interrupt_after_delay():

    time.sleep(1.5)

    print("\nSimulating patient interruption...")

    stop_event.set()


def main():

    print("\n====================================")
    print("   KARAM INTERRUPTIBLE AUDIO TEST")
    print("====================================")

    if not AUDIO_FILE.exists():

        print("Audio file not found:", AUDIO_FILE)
        print("Use an existing test WAV file.")

        return

    stop_event.clear()

    interruption_thread = threading.Thread(
        target=interrupt_after_delay,
        daemon=True
    )

    interruption_thread.start()

    play_audio()

    print("\nTest finished.")


if __name__ == "__main__":

    try:

        main()

    except KeyboardInterrupt:

        stop_event.set()

        print("\nTest stopped.")

    except Exception as e:

        print("\nError:", str(e))
