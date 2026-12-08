"""설정. 환경변수로 덮어쓸 수 있어요."""
import os

E = os.environ.get
DATA_DIR = E("CHART_DATA_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"))
PORT = int(E("CHART_PORT", "8765"))

# 환자 구분: 이 시간(초) 이상 말이 없으면 한 환자 상담이 끝난 것으로 봅니다.
SESSION_GAP_SEC = float(E("CHART_SESSION_GAP_SEC", "90"))
# 상담 중 항목별 정리를 갱신하는 간격(초). GPU가 느리면 늘리세요. 상담이 끝나면 최종 요약을 한 번 더 만듭니다.
SUMMARY_EVERY_SEC = float(E("CHART_SUMMARY_EVERY_SEC", "30"))
# 저장된 텍스트 보관 일수. 음성 원본은 저장하지 않습니다.
RETAIN_DAYS = int(E("CHART_RETAIN_DAYS", "7"))

# 마이크
MIC_DEVICE = E("CHART_MIC_DEVICE", "")  # 비우면 기본 마이크. 번호나 이름 일부
SAMPLE_RATE = 16000
SPEECH_RMS = float(E("CHART_SPEECH_RMS", "0.012"))  # 말소리로 볼 최소 크기. 조용한 방이면 낮추세요
CUT_SILENCE_SEC = float(E("CHART_CUT_SILENCE_SEC", "1.2"))  # 말이 이만큼 쉬면 그 자리에서 전사
MAX_CHUNK_SEC = float(E("CHART_MAX_CHUNK_SEC", "30"))  # 이어 말해도 이 길이마다 전사

# 로컬 전사. faster = faster-whisper(NVIDIA GPU 또는 CPU), server = whisper.cpp 서버(AMD GPU 등)
WHISPER_BACKEND = E("CHART_WHISPER_BACKEND", "faster")
WHISPER_SERVER_URL = E("CHART_WHISPER_SERVER_URL", "http://127.0.0.1:8080")
WHISPER_MODEL = E("CHART_WHISPER_MODEL", "large-v3")
WHISPER_DEVICE = E("CHART_WHISPER_DEVICE", "auto")  # auto/cuda/cpu
WHISPER_PROMPT = E(
    "CHART_WHISPER_PROMPT",
    "한의원 진료 상담. 침, 뜸, 부항, 추나, 한약, 물리치료, 통증, 어지러움, 요통, 목디스크, 교통사고, 테이핑.",
)

# 로컬 LLM. ollama = Ollama, openai = LM Studio·llama.cpp 서버 같은 OpenAI 호환 서버
LLM_API = E("CHART_LLM_API", "ollama")
OLLAMA_URL = E("CHART_OLLAMA_URL", "http://127.0.0.1:11434")  # LM Studio면 http://127.0.0.1:1234
LLM_MODEL = E("CHART_LLM_MODEL", "qwen2.5:14b")
