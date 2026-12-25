# 상담 자동 차팅 (원장실 PC용, 전부 로컬)

원장실 마이크를 계속 듣다가 → 환자별로 나누고 → 로컬 Whisper로 실시간 전사 → 로컬 LLM(Ollama)이
두 가지 버전으로 정리(30초마다, 매번 전체 녹취로 다시 요약) → 복사 한 번.
- 🩺 **경과기록**: 프로그레스(진료 경과)에 넣는 의료용 간결 버전 (3~6줄)
- 📝 **참고사항**: 풀버전. 주소증 / 현병력 / 치료 / 한약·처방 / 설명·주의사항 / 다음 내원 항목별 상세 음성은 저장하지 않고, 어떤 데이터도 PC 밖으로 나가지 않아요.
(클라우드 서버인 상위 폴더 myapp1 앱과는 별개로, 원장실 GPU PC에서만 돌립니다. Bandicam 녹음용 노트북에는 설치하지 않아요.)

## 설치 (원장실 Windows PC, 한 번만)
1. Python 3.10+ 설치 (설치 때 "Add to PATH" 체크)
2. `pip install -r requirements.txt`
3. GPU(NVIDIA)용 CUDA 라이브러리: `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12` (faster-whisper 안내 참고)
4. [Ollama](https://ollama.com) 설치 후 `ollama pull qwen2.5:14b` (VRAM이 적으면 `qwen2.5:7b`로 받고 `CHART_LLM_MODEL=qwen2.5:7b`)
5. `start.bat` 더블클릭 → 브라우저에 화면이 열려요. 처음엔 Whisper 모델(large-v3)을 내려받느라 몇 분 걸려요.

PC를 켤 때 자동 실행: `Win+R` → `shell:startup` 폴더에 `start.bat` 바로가기를 넣으세요.
Bandicam(별도 노트북)은 백업 녹음용으로 그대로 두세요. 이 앱은 원장실 PC의 마이크를 직접 들어요.

## AMD GPU(예: RX 6700 XT 12GB)일 때
faster-whisper는 NVIDIA 전용이라, AMD에서는 아래처럼 **whisper.cpp 서버(Vulkan)** 와 **LM Studio**를 씁니다. (3·4번 대신 이 구성)
1. **전사**: whisper.cpp의 Vulkan 지원 빌드를 준비합니다 (배포본에 Vulkan 빌드가 없으면 `cmake -DGGML_VULKAN=1`로 직접 빌드, Vulkan SDK 필요).
   한국어는 `ggml-large-v3.bin`(또는 더 빠른 `large-v3-turbo`) 모델을 받아 `whisper-server -m 모델파일 --port 8080` 으로 켭니다.
   앱 쪽: `CHART_WHISPER_BACKEND=server` (주소 기본 `http://127.0.0.1:8080`)
2. **요약**: [LM Studio](https://lmstudio.ai)를 설치하고 Qwen2.5 7B Instruct 또는 14B(GGUF)를 받아 Local Server를 켭니다 (GPU offload는 Vulkan/ROCm 자동 선택).
   앱 쪽: `CHART_LLM_API=openai`, `CHART_OLLAMA_URL=http://127.0.0.1:1234`, `CHART_LLM_MODEL=LM Studio에 표시된 모델 이름`
   (Ollama도 AMD를 일부 지원하지만 카드마다 달라서, 안 되면 LM Studio가 더 쉬워요.)
3. 12GB 기준 추천: 전사 large-v3(약 3~4GB) + 요약 7B~8B 4비트(약 5GB). 14B는 합이 빠듯해 느려질 수 있어요.
환경변수는 `start.bat`에 `set CHART_...=값` 줄로 넣으면 돼요.

## 전사 모델: Cohere Transcribe 2.0 (선택)
Hugging Face의 Cohere Transcribe 2.0은 **오픈 가중치(Apache-2.0)** 모델이고 한국어를 지원해요 (FLEURS 한국어 오류율 CER 2.28%로 모델 카드의 오픈 모델 중 최저).
**주의: 그 Space 데모는 Cohere 클라우드 API를 부르는 화면이라, 환자 음성이 외부로 나가요. 이 앱은 그 API를 쓰지 않고, 모델 파일을 받아 이 PC에서 직접 돌려요.**
- `CHART_WHISPER_BACKEND=cohere` : 이 PC에서 직접 실행 (`pip install "transformers[torch,audio]>=5.27.0"`, Python 3.11+).
  2B(`CohereLabs/cohere-transcribe-2.0`)는 정확하고, 가벼운 Nano(450M)는 `CHART_COHERE_MODEL=CohereLabs/cohere-transcribe-2.0-nano`.
  **NVIDIA GPU**가 있으면 그대로 GPU를 써요. **AMD(RX 6700 XT 등) + Windows**는 PyTorch가 GPU를 못 쓸 가능성이 높아서 CPU로 돌아가요 → Nano 권장, 속도는 직접 재 봐야 해요.
- `CHART_WHISPER_BACKEND=openai` : `/v1/audio/transcriptions`를 제공하는 로컬 서버에 보내요 (`CHART_ASR_URL`, `CHART_ASR_MODEL`).
  모델 카드에 AMD에서 쓸 수 있는 Vulkan 런타임(transcribe.cpp 등 GGUF 방식)이 나열돼 있는데, 서버로 띄우는 방법은 확인하지 못했어요.
- 이 모델은 **용어 힌트(`CHART_WHISPER_PROMPT`)를 지원하지 않고**, 화자 구분도 없어요. 스트리밍은 없어서 이 앱의 "말 끊기면 바로 전사" 방식으로 씁니다.

## 마이크 점검 (원형 마이크 MT105 등)
`python mic_check.py` → 입력 장치 번호 목록과 소리 크기 막대가 나오고, 맞는 `CHART_SPEECH_RMS` 값을 추천해요.
USB 마이크면 장치 목록에 보이고, 그 번호를 `CHART_MIC_DEVICE`로 지정하세요. 원형(탁상형) 마이크는 멀리서도 잡혀서 조용한 방 소리에도 반응할 수 있으니 임계값을 꼭 맞춰 보세요.

## 쓰는 법
- 상담이 시작되면 **"상담 중" 카드**가 생기고, 내용이 항목별 칸으로 나뉘어 30초마다 갱신돼요.
- 90초 이상 말이 없으면 카드가 확정되고 최종 요약이 만들어져요. 다음 말부터는 새 환자 카드예요.
- 환자가 나갈 때 항목별 **복사** 또는 **📋 전체 복사**를 눌러 차트에 붙여넣기. 저장·완료 버튼은 없어요 (자동 저장).
- 잘못 나뉘면 "앞 카드와 합치기", 항목을 직접 고치면 그 항목은 자동 갱신이 덮어쓰지 않아요 ("다시 요약"으로 되돌림).
- 환자 이름은 AI가 쓰지 않아요 (이름 혼동 방지). 필요하면 카드의 메모 칸에 직접 적으세요.

## 조절 (환경변수, 모두 선택)
| 이름 | 기본 | 설명 |
|---|---|---|
| CHART_SESSION_GAP_SEC | 90 | 이 시간 말이 없으면 환자 교체 |
| CHART_SUMMARY_EVERY_SEC | 30 | 상담 중 항목별 정리 갱신 간격. 느리면 늘리세요 |
| CHART_SPEECH_RMS | 0.012 | 말소리 감지 민감도. 말이 안 잡히면 낮추고, 잡음에 반응하면 높임 |
| CHART_MIC_DEVICE | 기본 마이크 | 마이크 번호/이름 |
| CHART_WHISPER_MODEL | large-v3 | 느리면 `medium` |
| CHART_LLM_MODEL | qwen2.5:14b | Ollama 모델 이름 |
| CHART_RETAIN_DAYS | 7 | 전사·요약 텍스트 보관일 (지나면 자동 삭제) |

## 개인정보
- 진료실 상시 녹음이므로 **"녹음·AI 기록 중" 안내문을 붙여 두세요.**
- `data/sessions.json`에 전사 원문과 요약이 보관돼요 (기본 7일). 화면은 이 PC(127.0.0.1)에서만 열려요.
- 요약은 참고용이에요. 차트에 붙이기 전에 원장님이 확인하세요.

## 개발
`python -m pytest test_core.py` (분할·요약 주기·합치기·화면 API 테스트, 마이크/모델 없이 돌아요)
