"""로컬 LLM(Ollama)으로 상담 내용을 항목별로 분류·요약합니다. 외부로 전송되지 않아요."""
import json
import urllib.request

CATS = ["주소증", "현병력", "치료", "한약·처방", "설명·주의사항", "다음 내원"]  # 참고사항(풀버전) 항목
PROGRESS = "경과기록"  # 프로그레스(진료 경과)에 넣는 의료용 간결 버전
ALL = [PROGRESS] + CATS

SYSTEM = """너는 한의원 진료 상담 녹취를 차트 항목별로 분류해 정리하는 도우미다.
반드시 JSON 객체 하나만 출력한다. 키는 정확히 다음 일곱 개이고, 값은 문자열이다.
"경과기록", "주소증", "현병력", "치료", "한약·처방", "설명·주의사항", "다음 내원"
두 가지 버전을 함께 만든다.
- "경과기록": 진료기록 경과(프로그레스) 칸에 넣을 의료용 간결 버전. 3~6줄, 줄마다 한 가지.
  의료·한의학 용어로 압축해 쓴다(예: "우측 슬관절 통증 호소함"). 호소 증상, 경과, 시행한 치료, 계획 순서.
  대화에 근거가 있는 용어만 쓰고, 불확실하면 환자 표현 그대로 쓴다. 진단명을 새로 붙이지 않는다.
- 나머지 여섯 항목: 참고사항 칸에 넣을 풀버전. 환자가 말한 세부 내용(상황, 시기, 정도, 설명 내용)까지 빠짐없이 쓴다.
규칙:
- 대화에 나온 내용만 쓴다. 없는 증상, 진단, 수치, 약 이름을 지어내지 않는다.
- 각 값은 차트 문체(음슴체)로 짧은 줄을 줄바꿈(\\n)으로 나열한다. 예: "우측 무릎 통증 호소함."
- 한 내용은 가장 알맞은 한 항목에만 넣는다. 해당 내용이 없으면 빈 문자열("")이다.
- 주소증: 환자가 호소하는 증상과 부위. 현병력: 발병 시기, 원인(사고 등), 경과, 과거력.
  치료: 오늘 시행했거나 시행할 침, 뜸, 부항, 추나, 물리치료. 한약·처방: 한약과 처방 관련 내용.
  설명·주의사항: 환자에게 한 설명, 생활 주의, 주의할 점. 다음 내원: 다음 내원 일정과 권고.
- 전사 오류로 이름이나 용어가 이상하면 추측하지 말고 생략한다. 환자 이름은 쓰지 않는다.
- 인사, 잡담, 결제 같은 진료와 무관한 말은 뺀다.
- 상담이 아직 진행 중일 수 있으니 지금까지 나온 내용만 정리한다."""


def parse(raw):
    """모델 출력에서 항목 dict 를 뽑아요. JSON 이 깨지면 빈 dict."""
    try:
        d = json.loads(raw[raw.index("{"):raw.rindex("}") + 1])
    except ValueError:
        return {}
    out = {}
    for k in ALL:
        v = d.get(k, "")
        if isinstance(v, list):
            v = "\n".join(str(x) for x in v)
        out[k] = str(v or "").strip()
    return out


def join(sections):
    return "\n\n".join(f"{k}\n{sections[k]}" for k in CATS if sections.get(k))


def summarize(text, base_url, model, api="ollama", timeout=300):
    msgs = [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": "상담 녹취:\n" + text[-12000:]}]
    base = base_url.rstrip("/")
    if api == "openai":  # LM Studio, llama.cpp 서버 등
        url = base + "/v1/chat/completions"
        body = {"model": model, "messages": msgs, "temperature": 0.1, "stream": False}
    else:
        url = base + "/api/chat"
        body = {"model": model, "messages": msgs, "stream": False, "format": "json",
                "options": {"temperature": 0.1}}
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        d = json.load(r)
    raw = d["choices"][0]["message"]["content"] if api == "openai" else d["message"]["content"]
    out = parse(raw)
    if not out:
        raise ValueError("요약 형식 오류")
    return out
