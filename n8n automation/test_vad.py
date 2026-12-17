
import sounddevice as sd
import asyncio

from pipecat.audio.vad.silero import (
    SileroVADAnalyzer
)

from pipecat.audio.vad.vad_analyzer import (
    VADParams,
    VADState
)


SAMPLE_RATE = 16000
BLOCK_SIZE = 512


async def main():

    print("\n====================================")
    print("       KARAM SPEECH DETECTION")
    print("====================================")
    print("Automatic speech detection: Enabled")
    print("Sample rate: 16000 Hz")
    print("Press Ctrl+C to stop.")
    print("====================================\n")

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

    print("Waiting for you to speak...\n")

    with sd.RawInputStream(
        samplerate=SAMPLE_RATE,
        blocksize=BLOCK_SIZE,
        channels=1,
        dtype="int16"
    ) as stream:

        while True:

            audio, overflowed = stream.read(
                BLOCK_SIZE
            )

            if overflowed:
                print("Warning: Audio overflow")

            state = await vad.analyze_audio(
                bytes(audio)
            )

            if state != previous_state:

                if state == VADState.STARTING:

                    print("Detecting speech...")

                elif state == VADState.SPEAKING:

                    print("SPEECH STARTED")

                elif state == VADState.STOPPING:

                    print("Detecting silence...")

                elif state == VADState.QUIET:

                    print("SPEECH ENDED")
                    print(
                        "\nWaiting for you to speak...\n"
                    )

                previous_state = state


if __name__ == "__main__":

    try:

        asyncio.run(main())

    except KeyboardInterrupt:

        print("\nKARAM speech detection stopped.")
