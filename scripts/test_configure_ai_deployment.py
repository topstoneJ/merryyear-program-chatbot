"""Offline regression checks for AI configuration; all credentials are fake."""

from contextlib import redirect_stdout
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "configure_ai_deployment", Path(__file__).with_name("configure-ai-deployment.py"))
configure_ai = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(configure_ai)

SCOPE = ("--resource-group", "test-app-group", "--name", "test-app")
ENVIRONMENT = {
    "AI_PROVIDER": "azure-openai",
    "AZURE_RESOURCE_GROUP": "test-app-group",
    "AZURE_WEBAPP_NAME": "test-app",
    "AZURE_WEBAPP_URL": "https://test-app.azurewebsites.net/",
    "AZURE_OPENAI_RESOURCE_GROUP": "test-ai-group",
    "AZURE_OPENAI_RESOURCE_NAME": "test-ai",
    "AZURE_OPENAI_BASE_URL": "https://test-ai.openai.azure.com/openai/v1/",
    "AZURE_OPENAI_DEPLOYMENT": "chat-deployment",
    "AZURE_OPENAI_MODEL": "gpt-6.2-sol",
    "AZURE_OPENAI_MODEL_VERSION": "2026-11-17",
}
APP = {"name": "test-app", "defaultHostName": "test-app.azurewebsites.net", "location": "Korea Central"}


def deployment(model="gpt-6.2-sol", version="2026-11-17"):
    return {"properties": {"provisioningState": "Succeeded", "model": {"name": model, "version": version}}}


class ConfigurationTests(unittest.TestCase):
    def test_target_mismatch_stops_before_database_or_model_checks(self):
        with patch.dict(os.environ, ENVIRONMENT, clear=True), \
                patch.object(configure_ai, "az", return_value={**APP, "defaultHostName": "other-app.azurewebsites.net"}) as azure, \
                patch.object(configure_ai, "settings") as settings:
            with self.assertRaisesRegex(configure_ai.ConfigurationFailed, "^deployment_target_mismatch$"):
                configure_ai.preflight(SCOPE, configure_ai.desired_settings())
            self.assertEqual(azure.call_count, 1)
            settings.assert_not_called()

    def test_azure_endpoint_must_match_the_selected_resource_and_v1_route(self):
        invalid = [
            "https://other-ai.openai.azure.com/openai/v1/",
            "https://test-ai.openai.azure.com.attacker.example/openai/v1/",
            "http://test-ai.openai.azure.com/openai/v1/",
            "https://user:password@test-ai.openai.azure.com/openai/v1/",
            "https://test-ai.openai.azure.com:8443/openai/v1/",
            "https://test-ai.openai.azure.com/openai/v1/responses",
            "https://test-ai.openai.azure.com/openai/v1/?api-key=test-only-secret",
            "https://test-ai.openai.azure.com/openai/v1/#fragment",
        ]
        for url in invalid:
            with self.subTest(url=url), patch.dict(os.environ, {**ENVIRONMENT, "AZURE_OPENAI_BASE_URL": url}, clear=True):
                with self.assertRaisesRegex(configure_ai.ConfigurationFailed, "^azure_endpoint_invalid$"):
                    configure_ai.desired_settings()
        with patch.dict(os.environ, {**ENVIRONMENT, "AZURE_OPENAI_BASE_URL": "https://test-ai.services.ai.azure.com/openai/v1"}, clear=True):
            self.assertEqual(configure_ai.desired_settings()["AZURE_OPENAI_BASE_URL"], "https://test-ai.services.ai.azure.com/openai/v1/")

    def test_deployment_alias_cannot_hide_a_different_model_or_version(self):
        for actual, reason in ((deployment(model="gpt-5-mini"), "azure_model_identity_mismatch"),
                               (deployment(version="2026-09-29"), "azure_model_version_mismatch")):
            with self.subTest(reason=reason), patch.dict(os.environ, ENVIRONMENT, clear=True), \
                    patch.object(configure_ai, "settings", return_value={"DATABASE_URL": "test-only-database"}), \
                    patch.object(configure_ai, "az", side_effect=[APP, actual]):
                with self.assertRaisesRegex(configure_ai.ConfigurationFailed, "^" + reason + "$"):
                    configure_ai.preflight(SCOPE, configure_ai.desired_settings())
        report = io.StringIO()
        with patch.dict(os.environ, ENVIRONMENT, clear=True), \
                patch.object(configure_ai, "settings", return_value={"DATABASE_URL": "test-only-database"}), \
                patch.object(configure_ai, "az", side_effect=[APP, deployment()]), redirect_stdout(report):
            configure_ai.preflight(SCOPE, configure_ai.desired_settings())
        self.assertEqual(json.loads(report.getvalue())["model"], "gpt-6.2-sol")
        self.assertNotIn("test-only-database", report.getvalue())

    def test_configuration_snapshots_only_ai_settings_with_private_permissions(self):
        previous = {"AI_PROVIDER": "", "GEMINI_MODEL": "old-google-model", "DATABASE_URL": "private-database",
                    "ADMIN_PASSWORD": "private-admin-password", "UNRELATED_SETTING": "untouched"}
        with tempfile.TemporaryDirectory() as directory:
            backup = Path(directory) / "rollback.json"
            output = io.StringIO()
            with patch.dict(os.environ, {**ENVIRONMENT, "GITHUB_ACTIONS": "true"}, clear=True):
                desired = configure_ai.desired_settings()
                actual = {**previous, **desired, "AZURE_OPENAI_API_KEY": "test-only-azure-key"}
                with patch.object(configure_ai, "settings", side_effect=[previous, actual]), \
                        patch.object(configure_ai, "az", side_effect=[{"key1": "test-only-azure-key"}, None]), \
                        patch.object(configure_ai.os, "chmod", wraps=os.chmod) as chmod, redirect_stdout(output):
                    configure_ai.configure(SCOPE, desired, backup)
                self.assertEqual(json.loads(backup.read_text("utf-8")), {
                    "AI_PROVIDER": "", "GEMINI_MODEL": "old-google-model"})
                chmod.assert_called_once_with(backup, 0o600)
                if os.name != "nt":
                    self.assertEqual(stat.S_IMODE(backup.stat().st_mode), 0o600)
            lines = output.getvalue().splitlines()
            self.assertEqual(lines[0], "::add-mask::test-only-azure-key")
            self.assertNotIn("test-only-azure-key", "\n".join(lines[1:]))
            self.assertNotIn("private-admin-password", output.getvalue())
            self.assertNotIn("private-database", backup.read_text("utf-8"))

    def test_local_configuration_never_emits_the_github_mask_command_or_key(self):
        output = io.StringIO()
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, ENVIRONMENT, clear=True):
            desired = configure_ai.desired_settings()
            actual = {**desired, "AZURE_OPENAI_API_KEY": "test-only-local-key"}
            with patch.object(configure_ai, "settings", side_effect=[{}, actual]), \
                    patch.object(configure_ai, "az", side_effect=[{"key1": "test-only-local-key"}, None]), \
                    redirect_stdout(output):
                configure_ai.configure(SCOPE, desired, Path(directory) / "rollback.json")
        self.assertNotIn("test-only-local-key", output.getvalue())
        self.assertNotIn("::add-mask::", output.getvalue())
        self.assertEqual(json.loads(output.getvalue())["configuration"], "passed")

    def test_rollback_restores_exact_ai_values_and_removes_only_previously_absent_ai_settings(self):
        previous = {"AI_PROVIDER": "", "GEMINI_MODEL": "gemini-before", "AZURE_OPENAI_API_KEY": "old-test-key"}
        current = {**previous, "AI_PROVIDER": "azure-openai", "AZURE_OPENAI_API_KEY": "new-test-key",
                   "AZURE_OPENAI_BASE_URL": ENVIRONMENT["AZURE_OPENAI_BASE_URL"],
                   "AZURE_OPENAI_DEPLOYMENT": "chat-deployment", "DATABASE_URL": "private-database"}
        calls = []

        def azure(*args):
            calls.append(args)
            if args[:4] == ("webapp", "config", "appsettings", "set"):
                for value in args[args.index("--settings") + 1:]:
                    name, value = value.split("=", 1)
                    current[name] = value
            elif args[:4] == ("webapp", "config", "appsettings", "delete"):
                for name in args[args.index("--setting-names") + 1:]:
                    current.pop(name, None)

        with tempfile.TemporaryDirectory() as directory:
            backup = Path(directory) / "rollback.json"
            backup.write_text(json.dumps(previous), encoding="utf-8")
            with patch.object(configure_ai, "az", side_effect=azure), redirect_stdout(io.StringIO()):
                configure_ai.rollback(SCOPE, backup)
        self.assertEqual(current, {**previous, "DATABASE_URL": "private-database"})
        self.assertEqual(calls[-1][:2], ("webapp", "restart"))
        deleted = calls[1][calls[1].index("--setting-names") + 1:]
        self.assertEqual(set(deleted), {"AZURE_OPENAI_BASE_URL", "AZURE_OPENAI_DEPLOYMENT"})

    def test_command_errors_report_static_codes_without_echoing_azure_output(self):
        for stderr, reason in (("(AuthorizationFailed) secret-key=test-private-value", "azure_command_failed:AuthorizationFailed"),
                               ("request body contains test-private-value", "azure_command_failed")):
            result = subprocess.CompletedProcess(["az"], 1, "test-private-value", stderr)
            output = io.StringIO()
            with self.subTest(reason=reason), tempfile.TemporaryDirectory() as directory, \
                    patch.dict(os.environ, {**ENVIRONMENT, "RUNNER_TEMP": directory}, clear=True), \
                    patch.object(configure_ai.sys, "argv", ["configure-ai-deployment.py", "preflight"]), \
                    patch.object(configure_ai.subprocess, "run", return_value=result), redirect_stdout(output):
                self.assertEqual(configure_ai.main(), 1)
            self.assertEqual(json.loads(output.getvalue()), {"configuration": "failed", "reason": reason})
            self.assertNotIn("test-private-value", output.getvalue())


if __name__ == "__main__":
    unittest.main()
