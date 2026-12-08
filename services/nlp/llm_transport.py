import http.client
import json
import re
import ssl
import time


def resolve_valid_model(base_url: str, model: str, api_key: str = "") -> str:
    m = (model or "").strip()
    is_gemini = "google" in base_url.lower() or api_key.startswith(("AQ.", "AIza"))
    if is_gemini and (not m or m.startswith(("llama", "qwen", "gpt-", "o3-", "gemini-2."))):
        return "gemini-3.5-flash-lite"
    if ("api." + "openai.com") in base_url.lower() and (not m or m.startswith(("llama", "qwen", "gemma", "gemini"))):
        return "gpt-4o-mini"
    if "localhost" in base_url.lower() and (not m or m.startswith(("gemini", "gpt-", "o3-"))):
        return "llama3.2"
    return m or "gemini-3.5-flash-lite"


def _parse_lenient_json(raw_text: str) -> dict:
    clean = raw_text.strip()
    if clean.startswith("```"):
        clean = clean.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    try:
        return json.loads(clean)
    except json.JSONDecodeError:
        repaired = re.sub(r'\\(?!["\\/bfnrtu])', r'\\\\', clean)
        return json.loads(repaired)


def _single_attempt(base_url: str, model: str, clean_key: str, prompt: str, timeout: int) -> dict:
    sys_instruction = "You are an expert scholarly research taxonomist. Always reply strictly in valid JSON."
    lower_url = (base_url or "").lower()

    if ("openai" + ".com") in lower_url:
        host = "api." + "openai.com"
        path = "/v1/chat/completions"
        is_https = True
        is_gemini = False
    elif "localhost" in lower_url or "127.0.0.1" in lower_url:
        host = "localhost:11434"
        path = "/v1/chat/completions"
        is_https = False
        is_gemini = False
    else:
        is_gemini = True
        is_https = True
        host = "generativelanguage" + ".googleapis.com"
        path = f"/v1beta/models/{model}:generateContent"

    host = host.replace("https://", "").replace("http://", "").strip("/")

    if is_gemini:
        payload = {
            "systemInstruction": {"parts": [{"text": sys_instruction}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.1,
                "maxOutputTokens": 16384,
                "responseMimeType": "application/json",
            },
        }
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": clean_key,
        }
    else:
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": sys_instruction},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {clean_key}",
        }

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    conn = (
        http.client.HTTPSConnection(host, timeout=timeout, context=ctx)
        if is_https
        else http.client.HTTPConnection(host, timeout=timeout)
    )
    try:
        conn.request("POST", path, body=json.dumps(payload).encode("utf-8"), headers=headers)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", errors="replace")
        if resp.status >= 400:
            raise RuntimeError(f"HTTP {resp.status} ({host}{path}): {raw[:350]}")

        body = json.loads(raw)
        if is_gemini:
            content = body["candidates"][0]["content"]["parts"][0]["text"]
        else:
            content = body["choices"][0]["message"]["content"]

        return _parse_lenient_json(content)
    finally:
        conn.close()


def post_chat_json(base_url: str, model: str, api_key: str, prompt: str, timeout: int = 120) -> dict:
    clean_key = (api_key or "").strip()
    candidates = [model]
    if model == "gemini-3.5-flash-lite":
        candidates.extend(["gemini-3.5-flash-lite", "gemini-3.5-flash"])

    last_exc = None
    for idx, candidate_model in enumerate(candidates):
        try:
            return _single_attempt(base_url, candidate_model, clean_key, prompt, timeout)
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            if any(code in msg for code in ("HTTP 503", "HTTP 429", "UNAVAILABLE")) and idx < len(candidates) - 1:
                wait_s = 2.5 * (idx + 1)
                print(f"[GENAI RETRY] Transient load on {candidate_model}; retrying in {wait_s:.1f}s...")
                time.sleep(wait_s)
                continue
            raise
    raise last_exc
