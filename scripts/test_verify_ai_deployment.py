"""Offline checks for deployment verification; no Azure credentials are used."""

import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "verify_ai_deployment", Path(__file__).with_name("verify-ai-deployment.py"))
verify_ai = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verify_ai)


def azure_settings():
    return {
        "AI_PROVIDER": "azure-openai",
        "AZURE_OPENAI_DEPLOYMENT": "gpt-6.2-sol",
        "AZURE_OPENAI_BASE_URL": "https://example.openai.azure.com/openai/v1/",
        "AZURE_OPENAI_API_KEY": "test-only-key-never-log",
    }


def arguments(provider="azure-openai"):
    return SimpleNamespace(resource_group="test-group", name="test-app",
                           url="https://test-app.azurewebsites.net",
                           expected_model="gpt-6.2-sol" if provider == "azure-openai" else "gemini-4-hydrogen",
                           expected_provider=provider)


def management(requests=0, model="azure-openai/gpt-6.2-sol"):
    return {
        "model": "gpt-6.2-sol", "apiProvider": "azure-openai", "rates": None,
        "models": [{"model": model, "requests": str(requests),
                    "inputTokens": str(requests * 20), "outputTokens": str(requests * 10)}],
        "totals": {"failed": "0"},
    }


class DeploymentVerificationTests(unittest.TestCase):
    def test_keys_cannot_be_sent_to_arbitrary_or_redirect_destinations(self):
        invalid_urls = [
            "https://attacker.example/openai/v1/",
            "https://example.openai.azure.com.attacker.example/openai/v1/",
            "https://example.openai.azure.com@attacker.example/openai/v1/",
            "http://example.openai.azure.com/openai/v1/",
            "https://example.openai.azure.com:8443/openai/v1/",
            "https://example.openai.azure.com/openai/v1/?api-key=secret",
            "https://example.openai.azure.com/openai/v1/#fragment",
            "https://example.openai.azure.com/openai/v1/responses",
        ]
        for url in invalid_urls:
            with self.subTest(url=url), patch.object(verify_ai, "request_json") as request:
                settings = azure_settings()
                settings["AZURE_OPENAI_BASE_URL"] = url
                with self.assertRaisesRegex(verify_ai.CheckFailed, "^azure_endpoint_invalid$"):
                    verify_ai.check_azure_response(settings, "gpt-6.2-sol", {})
                request.assert_not_called()
        handler = verify_ai.NoRedirect()
        self.assertIsNone(handler.redirect_request(None, None, 302, "Found", {},
                                                   "https://other.openai.azure.com/openai/v1/responses"))

    def test_azure_domains_resolve_to_responses_without_api_version(self):
        for base in ("https://example.openai.azure.com/openai/v1/",
                     "https://example.services.ai.azure.com/openai/v1"):
            self.assertEqual(verify_ai.azure_responses_url(base), base.rstrip("/") + "/responses")

    def test_provider_response_check_uses_stateless_request_and_reports_no_text_or_key(self):
        payload = {
            "status": "completed", "error": None,
            "output": [{"type": "message", "content": [{"type": "output_text", "text": "private-output"}]}],
            "usage": {"input_tokens": 10, "output_tokens": 12},
        }
        report = {}
        with patch.object(verify_ai, "request_json", return_value=(200, payload)) as request:
            verify_ai.check_azure_response(azure_settings(), "gpt-6.2-sol", report)
        body = request.call_args.args[2]
        self.assertEqual(body["model"], "gpt-6.2-sol")
        self.assertIs(body["store"], False)
        self.assertEqual(body["reasoning"], {"effort": "low"})
        self.assertNotIn("temperature", body)
        self.assertNotIn("top_p", body)
        self.assertEqual(report["providerResponseCheck"], "passed")
        self.assertEqual(report["providerUsage"], {"inputTokens": 10, "outputTokens": 12})
        self.assertNotIn("test-only-key", json.dumps(report))
        self.assertNotIn("private-output", json.dumps(report))

    def test_refused_incomplete_or_empty_responses_do_not_pass(self):
        cases = [
            {"status": "incomplete", "output": []},
            {"status": "completed", "output": [{"content": [{"type": "refusal", "refusal": "No"}]}]},
            {"status": "completed", "output": []},
        ]
        for payload in cases:
            with self.subTest(payload=payload), patch.object(verify_ai, "request_json", return_value=(200, payload)):
                with self.assertRaisesRegex(verify_ai.CheckFailed, "^azure_response_check_failed$"):
                    verify_ai.check_azure_response(azure_settings(), "gpt-6.2-sol", {})

    def test_provider_mismatch_is_rejected_before_any_authenticated_request(self):
        settings = azure_settings()
        settings["AI_PROVIDER"] = "google"
        with patch.object(verify_ai, "read_settings", return_value=settings), \
                patch.object(verify_ai, "request_json") as request:
            with self.assertRaisesRegex(verify_ai.CheckFailed, "^configured_provider_mismatch$"):
                verify_ai.verify(arguments(), {})
            request.assert_not_called()

    def test_direct_azure_check_still_runs_without_application_admin_credentials(self):
        report = {}
        with patch.object(verify_ai, "read_settings", return_value=azure_settings()), \
                patch.object(verify_ai, "check_azure_response") as provider_check:
            self.assertEqual(verify_ai.verify(arguments(), report), 0)
            provider_check.assert_called_once()
            self.assertEqual(report["authenticatedCheck"], "unavailable")
        with patch.object(verify_ai, "read_settings", return_value=azure_settings()), \
                patch.object(verify_ai, "check_azure_response", side_effect=verify_ai.CheckFailed("azure_response_check_failed")):
            with self.assertRaisesRegex(verify_ai.CheckFailed, "^azure_response_check_failed$"):
                verify_ai.verify(arguments(), {})

    def test_management_rejects_wrong_provider_and_preserves_google_rate_checks(self):
        verify_ai.check_management(management(), "gpt-6.2-sol", "azure-openai")
        with self.assertRaisesRegex(verify_ai.CheckFailed, "^active_model_or_provider_mismatch$"):
            verify_ai.check_management(management(), "gpt-6.2-sol", "google")
        google = {"model": "gemini-4-hydrogen", "apiProvider": "google",
                  "rates": {"input": 1.5, "output": 7.5, "cached": 0.075}}
        verify_ai.check_management(google, "gemini-4-hydrogen")
        google["rates"]["input"] = 2.0
        with self.assertRaisesRegex(verify_ai.CheckFailed, "^model_rates_mismatch$"):
            verify_ai.check_management(google, "gemini-4-hydrogen")

    def test_live_application_usage_must_increase_for_azure_tracking_model(self):
        for tracking_model, expected_success in (("azure-openai/gpt-6.2-sol", True), ("gpt-6.2-sol", False)):
            with self.subTest(tracking_model=tracking_model):
                settings = {**azure_settings(), "ADMIN_ID": "test-admin", "ADMIN_PASSWORD": "test-only-password"}
                responses = [
                    (200, {"ok": True}),
                    (200, management()),
                    (200, {"answer": {"confidence": 95, "text": "private-guide-answer"}}),
                    (200, management(1, tracking_model)),
                ]
                report = {}
                with patch.object(verify_ai, "read_settings", return_value=settings), \
                        patch.object(verify_ai, "check_azure_response"), \
                        patch.object(verify_ai, "request_json", side_effect=responses) as request:
                    if expected_success:
                        self.assertEqual(verify_ai.verify(arguments(), report), 0)
                        self.assertEqual(report["authenticatedCheck"], "passed")
                        self.assertEqual(report["usageDelta"], {"requests": 1, "inputTokens": 20, "outputTokens": 10})
                    else:
                        with self.assertRaisesRegex(verify_ai.CheckFailed, "^live_ai_usage_not_observed$"):
                            verify_ai.verify(arguments(), report)
                    self.assertEqual(request.call_count, 4)
                self.assertNotIn("test-only-password", json.dumps(report))
                self.assertNotIn("private-guide-answer", json.dumps(report))


if __name__ == "__main__":
    unittest.main()
