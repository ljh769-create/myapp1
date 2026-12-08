"""로컬 LLM(Ollama)으로 한의원 차트용 요약을 만듭니다. 외부로 전송되지 않아요."""
import json
import urllib.request

SYSTEM = """너는 한의원 진료 상담 녹취를 차트 기록으로 정리하는 도우미다.
규칙:
- 대화에 나온 내용만 쓴다. 없는 증상, 진단, 수치, 약 이름을 지어내지 않는다.
- 문장은 차트 문체(음슴체)로 짧게 쓴다. 예: "우측 무릎 통증 호소함."
- 전사 오류로 이름이나 용어가 이상하면 추측하지 말고 생략한다. 환자 이름은 쓰지 않는다.
- 아래 항목 중 내용이 있는 것만 쓴다. 항목 이름 뒤에 줄바꿈하고 내용은 줄마다 한 가지씩 쓴다.
  주소증 / 현병력 / 치료 / 설명·주의사항 / 다음 내원
- 인사, 잡담, 결제 같은 진료와 무관한 말은 뺀다.
- 상담이 아직 진행 중일 수 있으니 지금까지 나온 내용만 정리한다."""


def summarize(text, base_url, model, timeout=300):
    text = text[-12000:]
    body = json.dumps({
        "model": model, "stream": False,
        "options": {"temperature": 0.2},
        "messages": [{"role": "system", "content": SYSTEM},
                     {"role": "user", "content": "상담 녹취:\n" + text}],
    }).encode()
    req = urllib.request.Request(base_url.rstrip("/") + "/api/chat", body,
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)["message"]["content"].strip()
