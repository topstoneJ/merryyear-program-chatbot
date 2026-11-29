"""Verify the deployed AI model without logging credentials or response text."""

import argparse
from datetime import datetime, timedelta, timezone
import http.cookiejar
import json
import math
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request


class CheckFailed(Exception):
    """Only static, allowlisted reason codes may cross the reporting boundary."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def korean_date():
    return datetime.now(timezone(timedelta(hours=9))).date().isoformat()


def read_settings(group, name):
    try:
        result = subprocess.run(
            ["az", "webapp", "config", "appsettings", "list", "--resource-group", group,
             "--name", name, "--output", "json", "--only-show-errors"],
            capture_output=True, text=True, check=False, timeout=90,
        )
        if result.returncode:
            raise CheckFailed("azure_settings_unavailable")
        values = json.loads(result.stdout)
        if not isinstance(values, list):
            raise CheckFailed("azure_settings_invalid")
        return {item["name"]: item.get("value", "") for item in values
                if isinstance(item, dict) and isinstance(item.get("name"), str)}
    except CheckFailed:
        raise
    except Exception:
        raise CheckFailed("azure_settings_unavailable") from None


def request_json(opener, url, body=None, timeout=30, extra_headers=None):
    headers = {"Accept": "application/json"}
    if extra_headers:
        headers.update(extra_headers)
    if body is not None:
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(
        url, data=json.dumps(body).encode("utf-8") if body is not None else None,
        headers=headers, method="POST" if body is not None else "GET",
    )
    try:
        with opener.open(request, timeout=timeout) as response:
            status = response.status
            payload = json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, None
    except Exception:
        return None, None
    return status, payload if isinstance(payload, dict) else None


def counter(value):
    # PostgreSQL COUNT/SUM values may be serialized as decimal strings.
    if isinstance(value, str) and re.fullmatch(r"\d+", value):
        value = int(value)
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise CheckFailed("usage_counters_invalid")
    return value


def model_usage(payload, model):
    rows = payload.get("models")
    if not isinstance(rows, list):
        raise CheckFailed("usage_counters_invalid")
    for item in rows:
        if isinstance(item, dict) and item.get("model") == model:
            return {field: counter(item.get(field))
                    for field in ("requests", "inputTokens", "outputTokens")}
    return {"requests": 0, "inputTokens": 0, "outputTokens": 0}


def check_management(payload, model, provider="google"):
    if payload.get("model") != model or payload.get("apiProvider") != provider:
        raise CheckFailed("active_model_or_provider_mismatch")
    rates = payload.get("rates")
    # Azure pricing depends on the actual region and deployment type. An honest
    # unknown rate is valid; a guessed OpenAI-direct rate is not required here.
    if provider == "azure-openai" and rates is None:
        return
    if not isinstance(rates, dict):
        raise CheckFailed("model_rates_unavailable")
    expected = {"input": 1.5, "output": 7.5, "cached": 0.075}
    for field, amount in expected.items():
        value = rates.get(field)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
            raise CheckFailed("model_rates_invalid")
        if provider == "google" and model == "gemini-4-hydrogen" and not math.isclose(value, amount, rel_tol=0, abs_tol=1e-12):
            raise CheckFailed("model_rates_mismatch")


def azure_responses_url(base_url):
    """Validate the credential destination before building an authenticated request."""
    if not isinstance(base_url, str):
        raise CheckFailed("azure_endpoint_invalid")
    try:
        parsed = urllib.parse.urlsplit(base_url.strip())
        if (parsed.scheme != "https" or not parsed.hostname
                or parsed.username or parsed.password or parsed.port
                or parsed.query or parsed.fragment
                or not re.fullmatch(r"[a-z0-9][a-z0-9-]*\.(?:openai\.azure\.com|services\.ai\.azure\.com)",
                                    parsed.hostname, re.IGNORECASE)
                or parsed.path not in ("/openai/v1", "/openai/v1/")):
            raise CheckFailed("azure_endpoint_invalid")
        return urllib.parse.urlunsplit(("https", parsed.netloc, "/openai/v1/responses", "", ""))
    except CheckFailed:
        raise
    except Exception:
        raise CheckFailed("azure_endpoint_invalid") from None


def check_azure_response(settings, model, report):
    url = azure_responses_url(settings.get("AZURE_OPENAI_BASE_URL"))
    key = settings.get("AZURE_OPENAI_API_KEY")
    if not isinstance(key, str) or not key.strip():
        raise CheckFailed("azure_api_key_unavailable")
    # Do not follow any redirect with the credential, even to another Azure host.
    opener = urllib.request.build_opener(NoRedirect())
    status, payload = request_json(opener, url, {
        "model": model,
        "input": "Reply only with OK.",
        "store": False,
        "reasoning": {"effort": "low"},
        "max_output_tokens": 1024,
    }, timeout=90, extra_headers={"api-key": key.strip()})
    if status != 200 or not payload or payload.get("status") != "completed" or payload.get("error"):
        raise CheckFailed("azure_response_check_failed")
    outputs = payload.get("output")
    if not isinstance(outputs, list):
        raise CheckFailed("azure_response_check_failed")
    content = [part for item in outputs if isinstance(item, dict)
               for part in item.get("content", []) if isinstance(part, dict)]
    if (any(part.get("type") == "refusal" for part in content)
            or not any(part.get("type") == "output_text" and isinstance(part.get("text"), str)
                       and part["text"].strip() for part in content)):
        raise CheckFailed("azure_response_check_failed")
    usage = payload.get("usage")
    if not isinstance(usage, dict):
        raise CheckFailed("azure_response_usage_missing")
    input_tokens, output_tokens = counter(usage.get("input_tokens")), counter(usage.get("output_tokens"))
    if input_tokens <= 0 or output_tokens <= 0:
        raise CheckFailed("azure_response_usage_missing")
    report.update(providerResponseCheck="passed", providerUsage={
        "inputTokens": input_tokens, "outputTokens": output_tokens,
    })


def management_url(base, first_date):
    return base + "/api/api-management?" + urllib.parse.urlencode(
        {"from": first_date, "to": korean_date()})


def verify(args, report):
    settings = read_settings(args.resource_group, args.name)
    provider = args.expected_provider
    model_setting = "AZURE_OPENAI_DEPLOYMENT" if provider == "azure-openai" else "GEMINI_MODEL"
    if settings.get(model_setting) != args.expected_model:
        raise CheckFailed("configured_model_mismatch")
    if provider == "azure-openai" and settings.get("AI_PROVIDER") != provider:
        raise CheckFailed("configured_provider_mismatch")
    if provider == "google" and settings.get("AI_PROVIDER") == "azure-openai":
        raise CheckFailed("configured_provider_mismatch")
    report["settingsCheck"] = "passed"
    report["model"] = args.expected_model
    report["provider"] = provider
    if provider == "azure-openai":
        # This check is mandatory even when an application administrator session
        # is unavailable. It sends no foundation documents or personal data.
        check_azure_response(settings, args.expected_model, report)

    admin_id, password = settings.get("ADMIN_ID"), settings.get("ADMIN_PASSWORD")
    if not isinstance(admin_id, str) or not admin_id or not isinstance(password, str) or not password:
        report.update(authenticatedCheck="unavailable", reason="administrator_credentials_unavailable")
        return 0
    opener = urllib.request.build_opener(
        NoRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    # Exactly one normal login attempt; never reset credentials or mint sessions.
    status, login = request_json(opener, args.url + "/api/admin-login",
                                 {"id": admin_id, "password": password})
    if status != 200 or not login or login.get("ok") is not True:
        report.update(authenticatedCheck="unavailable", reason="administrator_login_unavailable")
        return 0

    first_date = korean_date()
    status, before = request_json(opener, management_url(args.url, first_date))
    if status in (401, 403):
        report.update(authenticatedCheck="unavailable", reason="administrator_access_unavailable")
        return 0
    if status != 200 or before is None:
        raise CheckFailed("management_check_failed")
    check_management(before, args.expected_model, provider)
    usage_model = f"azure-openai/{args.expected_model}" if provider == "azure-openai" else args.expected_model
    baseline = model_usage(before, usage_model)
    report["activeModelCheck"] = "passed"

    # This existing guide route does not create consultation records or use FAQ answers.
    status, chat = request_json(opener, args.url + "/api/chat", {
        "businessId": "__admin-guide",
        "question": "사업 자료를 등록하는 방법을 한 문장으로 알려주세요.",
        "history": [],
    }, timeout=90)
    answer = chat.get("answer") if chat else None
    if (status != 200 or not isinstance(answer, dict) or answer.get("confidence") != 95
            or not isinstance(answer.get("text"), str) or not answer["text"].strip()):
        raise CheckFailed("live_ai_answer_failed")

    status, after = request_json(opener, management_url(args.url, first_date))
    if status != 200 or after is None:
        raise CheckFailed("usage_check_failed")
    check_management(after, args.expected_model, provider)
    observed = model_usage(after, usage_model)
    delta = {field: observed[field] - baseline[field] for field in baseline}
    report["usageDelta"] = delta
    # Other users can make requests concurrently; global failures are informational.
    before_failed = (before.get("totals") or {}).get("failed")
    after_failed = (after.get("totals") or {}).get("failed")
    report["globalFailedDelta"] = counter(after_failed or 0) - counter(before_failed or 0)
    if delta["requests"] < 1 or delta["inputTokens"] <= 0 or delta["outputTokens"] <= 0:
        raise CheckFailed("live_ai_usage_not_observed")
    report["authenticatedCheck"] = "passed"
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resource-group", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--url", required=True)
    parser.add_argument("--expected-model", default="gemini-4-hydrogen")
    parser.add_argument("--expected-provider", choices=("google", "azure-openai"), default="google")
    args = parser.parse_args()
    parsed = urllib.parse.urlsplit(args.url)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or parsed.query or parsed.fragment or parsed.path not in ("", "/")):
        parser.error("url must be an HTTPS application origin")
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,100}", args.expected_model):
        parser.error("expected-model must be a model or deployment ID")
    args.url = args.url.rstrip("/")
    report = {"settingsCheck": "failed", "authenticatedCheck": "not_run"}
    try:
        exit_code = verify(args, report)
    except CheckFailed as error:
        report.update(authenticatedCheck="failed", reason=str(error))
        exit_code = 1
    except Exception:
        report.update(authenticatedCheck="failed", reason="deployment_verification_failed")
        exit_code = 1
    print(json.dumps(report, ensure_ascii=True, sort_keys=True))
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
