
import asyncio
import io
import wave
import time
import sounddevice as sd

from collections import deque

from pipecat.audio.vad.silero import (
    SileroVADAnalyzer
)

from pipecat.audio.vad.vad_analyzer import (
    VADParams,
    VADState
)


SAMPLE_RATE = 16000
BLOCK_SIZE = 512
CHANNELS = 1
SAMPLE_WIDTH = 2

PRE_ROLL_SECONDS = 0.5
MAX_RECORD_SECONDS = 30

PRE_ROLL_BLOCKS = int(
    PRE_ROLL_SECONDS * SAMPLE_RATE / BLOCK_SIZE
)


async def record_speech():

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

    pre_roll = deque(
        maxlen=PRE_ROLL_BLOCKS
    )

    recorded_frames = []

    recording = False
    start_time = None

    print("\nWaiting for you to speak...")

    with sd.RawInputStream(
        samplerate=SAMPLE_RATE,
        blocksize=BLOCK_SIZE,
        channels=CHANNELS,
        dtype="int16"
    ) as stream:

        while True:

            audio, overflowed = stream.read(
                BLOCK_SIZE
            )

            audio_bytes = bytes(audio)

            if overflowed:
                raise RuntimeError(
                    "Audio overflow. Please repeat."
                )

            state = await vad.analyze_audio(
                audio_bytes
            )

            if not recording:

                pre_roll.append(audio_bytes)

                if state == VADState.SPEAKING:

                    recording = True

                    start_time = time.monotonic()

                    recorded_frames.extend(
                        pre_roll
                    )

                    pre_roll.clear()

                    print("Speech detected.")
                    print("Recording...")

            else:

                recorded_frames.append(
                    audio_bytes
                )

                elapsed = (
                    time.monotonic() - start_time
                )

                if state == VADState.QUIET:

                    print("Speech ended.")

                    break

                if elapsed >= MAX_RECORD_SECONDS:

                    print(
                        "Maximum recording duration reached."
                    )

                    break

    if not recorded_frames:

        return None

    pcm_audio = b"".join(recorded_frames)

    duration = len(pcm_audio) / (
        SAMPLE_RATE
        * CHANNELS
        * SAMPLE_WIDTH
    )

    wav_buffer = io.BytesIO()

    with wave.open(wav_buffer, "wb") as wav:

        wav.setnchannels(CHANNELS)
        wav.setsampwidth(SAMPLE_WIDTH)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm_audio)

    wav_data = wav_buffer.getvalue()

    print(
        f"Recorded duration: {duration:.2f} seconds"
    )

    print(
        f"Audio size: {len(wav_data)} bytes"
    )

    return wav_data


async def main():

    print("\n====================================")
    print("     KARAM DYNAMIC AUDIO RECORDER")
    print("====================================")
    print("Automatic listening: Enabled")
    print("Dynamic recording: Enabled")
    print("Silero VAD: Enabled")
    print("Press Ctrl+C to stop.")
    print("====================================")

    recording_number = 1

    while True:

        audio_data = await record_speech()

        if not audio_data:

            continue

        filename = (
            f"karam_recording_{recording_number}.wav"
        )

        with open(filename, "wb") as file:

            file.write(audio_data)

        print("Audio saved:", filename)

        recording_number += 1


if __name__ == "__main__":

    try:

        asyncio.run(main())

    except KeyboardInterrupt:

        print("\nKARAM dynamic recorder stopped.")
