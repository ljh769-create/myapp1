"""마이크를 듣다가 말이 있는 구간만 잘라 로컬 Whisper로 전사합니다. 음성은 저장하지 않아요."""
import queue
import time

import numpy as np


class Segmenter:
    """0.5초 블록을 받아 말소리 구간을 모아요. 말이 CUT_SILENCE 쉬거나 MAX_CHUNK 길이가 되면 한 덩어리를 내보냅니다."""

    def __init__(self, rate, speech_rms, cut_silence_sec, max_chunk_sec):
        self.rate, self.thr = rate, speech_rms
        self.cut, self.max = cut_silence_sec, max_chunk_sec
        self.buf, self.has_speech, self.quiet = [], False, 0.0

    def push(self, block):
        dur = len(block) / self.rate
        loud = float(np.sqrt(np.mean(block ** 2))) >= self.thr if len(block) else False
        if loud:
            self.has_speech, self.quiet = True, 0.0
        else:
            self.quiet += dur
        if self.has_speech:
            self.buf.append(block)
        length = sum(len(b) for b in self.buf) / self.rate
        if self.has_speech and (self.quiet >= self.cut or length >= self.max):
            return self._flush()
        return None

    def _flush(self):
        chunk = np.concatenate(self.buf)
        self.buf, self.has_speech, self.quiet = [], False, 0.0
        return chunk


class Transcriber:
    def __init__(self, model, device, prompt):
        from faster_whisper import WhisperModel
        self.prompt = prompt
        try:
            dev = "cuda" if device in ("auto", "cuda") else "cpu"
            self.m = WhisperModel(model, device=dev, compute_type="float16" if dev == "cuda" else "int8")
        except Exception:
            if device == "cuda":
                raise
            self.m = WhisperModel(model, device="cpu", compute_type="int8")

    def __call__(self, audio):
        segs, _ = self.m.transcribe(audio, language="ko", vad_filter=True,
                                    condition_on_previous_text=False, initial_prompt=self.prompt,
                                    no_speech_threshold=0.6)
        return " ".join(s.text.strip() for s in segs).strip()


class ServerTranscriber:
    """whisper.cpp 서버(whisper-server)에 음성 조각을 보내 전사해요. AMD GPU(Vulkan)에서 쓰기 좋아요."""

    def __init__(self, url, prompt):
        self.url, self.prompt = url.rstrip("/") + "/inference", prompt

    @staticmethod
    def wav_bytes(audio, rate=16000):
        import io
        import wave
        pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
        b = io.BytesIO()
        with wave.open(b, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm)
        return b.getvalue()

    def __call__(self, audio):
        import json
        import urllib.request
        bd = "----chartsidecar"
        fields = {"response_format": "json", "language": "ko", "temperature": "0.0", "prompt": self.prompt}
        body = b""
        for k, v in fields.items():
            body += f'--{bd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
        body += (f'--{bd}\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n'
                 f'Content-Type: audio/wav\r\n\r\n').encode() + self.wav_bytes(audio) + f"\r\n--{bd}--\r\n".encode()
        req = urllib.request.Request(self.url, body, {"Content-Type": f"multipart/form-data; boundary={bd}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return (json.load(r).get("text") or "").strip()


class CohereTranscriber:
    """Cohere Transcribe 2.0 오픈 가중치를 이 PC에서 직접 실행해요 (transformers>=5.27, Python 3.11+).
    음성은 PC 밖으로 나가지 않아요. 사용자 지정 용어 힌트(prompt)는 이 모델이 지원하지 않아요."""

    def __init__(self, model_id, mode):
        import torch
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor
        self.mode = mode
        self.p = AutoProcessor.from_pretrained(model_id)
        self.m = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, device_map="auto")
        print("Cohere 전사 장치:", self.m.device, "(cuda 가 아니면 CPU라서 느려요. nano 모델을 고려하세요)")

    def __call__(self, audio):
        inputs = self.p.apply_transcription_request(audio, language="ko", transcript_mode=self.mode)
        inputs = inputs.to(self.m.device, dtype=self.m.dtype)
        out = self.m.generate(**inputs)
        return self.p.decode(out, skip_special_tokens=True, audio_chunk_index=inputs["audio_chunk_index"])[0].strip()


class OpenAIAudioTranscriber:
    """OpenAI 호환 /v1/audio/transcriptions 서버(로컬)에 음성 조각을 보내요."""

    def __init__(self, base_url, model):
        self.url, self.model = base_url.rstrip("/") + "/v1/audio/transcriptions", model

    def __call__(self, audio):
        import json
        import urllib.request
        bd = "----chartsidecar"
        body = b""
        for k, v in {"model": self.model, "language": "ko", "response_format": "json"}.items():
            body += f'--{bd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
        body += (f'--{bd}\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n'
                 f'Content-Type: audio/wav\r\n\r\n').encode() + ServerTranscriber.wav_bytes(audio) + f"\r\n--{bd}--\r\n".encode()
        req = urllib.request.Request(self.url, body, {"Content-Type": f"multipart/form-data; boundary={bd}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return (json.load(r).get("text") or "").strip()


def make_transcriber(cfg):
    b = cfg.WHISPER_BACKEND
    if b == "cohere":
        return CohereTranscriber(cfg.COHERE_MODEL, cfg.COHERE_MODE)
    if b == "openai":
        return OpenAIAudioTranscriber(cfg.ASR_URL, cfg.ASR_MODEL)
    if b == "server":
        return ServerTranscriber(cfg.WHISPER_SERVER_URL, cfg.WHISPER_PROMPT)
    return Transcriber(cfg.WHISPER_MODEL, cfg.WHISPER_DEVICE, cfg.WHISPER_PROMPT)


def listen(cfg, on_text, stop):
    """마이크 -> 구간 -> 전사 -> on_text(text, ts). stop 이 켜질 때까지 돕니다."""
    import sounddevice as sd

    tr = make_transcriber(cfg)
    seg = Segmenter(cfg.SAMPLE_RATE, cfg.SPEECH_RMS, cfg.CUT_SILENCE_SEC, cfg.MAX_CHUNK_SEC)
    q = queue.Queue()
    dev = cfg.MIC_DEVICE
    dev = int(dev) if dev.isdigit() else (dev or None)
    block = int(cfg.SAMPLE_RATE * 0.5)

    with sd.InputStream(samplerate=cfg.SAMPLE_RATE, channels=1, dtype="float32", blocksize=block,
                        device=dev, callback=lambda d, f, t, s: q.put(d[:, 0].copy())):
        print("마이크 듣는 중...")
        while not stop.is_set():
            try:
                chunk = seg.push(q.get(timeout=0.5))
            except queue.Empty:
                continue
            if chunk is not None:
                text = tr(chunk)
                if text:
                    on_text(text, time.time())
