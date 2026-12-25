"""마이크 점검: python mic_check.py
1) 사용 가능한 입력 장치 목록(번호)  2) 10초 동안 소리 크기를 막대로 보여주고 CHART_SPEECH_RMS 값을 추천해요.
처음 10초는 조용히, 이어서 평소 상담 목소리로 말해 보세요."""
import sys
import time

import numpy as np
import sounddevice as sd

print("입력 장치:")
for i, d in enumerate(sd.query_devices()):
    if d["max_input_channels"] > 0:
        print(f"  [{i}] {d['name']}  (입력 {d['max_input_channels']}채널)")
dev = sys.argv[1] if len(sys.argv) > 1 else None
dev = int(dev) if dev and dev.isdigit() else dev
rms = []
print("\n측정 시작: 5초 조용히 → 5초 말하기")
with sd.InputStream(samplerate=16000, channels=1, dtype="float32", device=dev, blocksize=4000) as st:
    for n in range(20):
        x, _ = st.read(4000)
        r = float(np.sqrt(np.mean(x ** 2)))
        rms.append(r)
        if n == 10:
            print("--- 이제 말씀해 보세요 ---")
        print(f"{r:.4f} " + "#" * min(60, int(r * 600)))
quiet, talk = max(rms[:10]), float(np.percentile(rms[10:], 90))
print(f"\n조용할 때 최대 {quiet:.4f}, 말할 때 {talk:.4f}")
if talk <= quiet * 2:
    print("말소리와 잡음 차이가 작아요. 마이크 위치/볼륨을 올리고 다시 해 보세요.")
else:
    print(f"추천: CHART_SPEECH_RMS={max(quiet * 1.5, talk * 0.25):.4f}")
