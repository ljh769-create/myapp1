# 상담 자동 차팅 (원장실 PC용, 전부 로컬)

원장실 마이크를 계속 듣다가 → 환자별로 나누고 → 로컬 Whisper로 전사 → 로컬 LLM(Ollama)으로
차트 형식 요약 → 화면에서 **📋 복사 한 번**. 음성은 저장하지 않고, 어떤 데이터도 PC 밖으로 나가지 않아요.
(클라우드 서버인 상위 폴더 myapp1 앱과는 별개로, 원장실 PC에서만 돌립니다.)

## 설치 (원장실 Windows PC, 한 번만)
1. Python 3.10+ 설치 (설치 때 "Add to PATH" 체크)
2. `pip install -r requirements.txt`
3. GPU(NVIDIA)용 CUDA 라이브러리: `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12` (faster-whisper 안내 참고)
4. [Ollama](https://ollama.com) 설치 후 `ollama pull qwen2.5:14b` (VRAM이 적으면 `qwen2.5:7b`로 받고 `CHART_LLM_MODEL=qwen2.5:7b`)
5. `start.bat` 더블클릭 → 브라우저에 화면이 열려요. 처음엔 Whisper 모델(large-v3)을 내려받느라 몇 분 걸려요.

PC를 켤 때 자동 실행: `Win+R` → `shell:startup` 폴더에 `start.bat` 바로가기를 넣으세요.
Bandicam은 지금처럼 백업으로 그대로 두세요. 이 앱은 마이크를 같이 듣기만 해요.

## 쓰는 법
- 상담이 시작되면 **"상담 중" 카드**가 생기고 요약이 2분마다 갱신돼요.
- 90초 이상 말이 없으면 카드가 확정되고 최종 요약이 만들어져요. 다음 말부터는 새 환자 카드예요.
- 환자가 나갈 때 **📋 복사**를 눌러 차트에 붙여넣기. 저장·완료 버튼은 없어요 (자동 저장).
- 잘못 나뉘면 "앞 카드와 합치기", 요약을 직접 고치면 그 카드는 자동 갱신이 덮어쓰지 않아요 ("다시 요약"으로 되돌림).
- 환자 이름은 AI가 쓰지 않아요 (이름 혼동 방지). 필요하면 카드의 메모 칸에 직접 적으세요.

## 조절 (환경변수, 모두 선택)
| 이름 | 기본 | 설명 |
|---|---|---|
| CHART_SESSION_GAP_SEC | 90 | 이 시간 말이 없으면 환자 교체 |
| CHART_SUMMARY_EVERY_SEC | 120 | 상담 중 요약 갱신 간격 |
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
