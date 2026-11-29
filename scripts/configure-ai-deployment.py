"""Manage AI application settings without exposing credentials in deployment logs."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit


SETTING_NAMES = (
    "AI_PROVIDER", "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_BASE_URL",
    "AZURE_OPENAI_DEPLOYMENT", "GEMINI_MODEL",
)


class ConfigurationFailed(Exception):
    pass


def az(*args):
    result = subprocess.run(
        ["az", *args, "--output", "json", "--only-show-errors"],
        capture_output=True, text=True, check=False, timeout=180,
    )
    if result.returncode:
        # Azure errors may contain request parameters; never echo stdout/stderr.
        code = re.search(r"\((AuthorizationFailed|ResourceNotFound|Forbidden)\)", result.stderr)
        raise ConfigurationFailed("azure_command_failed" + (":" + code.group(1) if code else ""))
    return json.loads(result.stdout) if result.stdout.strip() else None


def settings(scope):
    return {item["name"]: item.get("value", "")
            for item in az("webapp", "config", "appsettings", "list", *scope)}


def desired_settings():
    provider = os.environ.get("AI_PROVIDER", "google")
    if provider == "google":
        return {"AI_PROVIDER": "", "GEMINI_MODEL": os.environ.get("GEMINI_MODEL", "gemini-4-hydrogen")}
    if provider != "azure-openai":
        raise ConfigurationFailed("unsupported_deployment_provider")
    base = os.environ.get("AZURE_OPENAI_BASE_URL", "")
    parsed = urlsplit(base)
    account = os.environ.get("AZURE_OPENAI_RESOURCE_NAME", "")
    deployment = os.environ.get("AZURE_OPENAI_DEPLOYMENT", "")
    if (parsed.scheme != "https" or parsed.hostname not in (
            account + ".openai.azure.com", account + ".services.ai.azure.com")
            or not account or parsed.username or parsed.password or parsed.port
            or parsed.path not in ("/openai/v1", "/openai/v1/")
            or parsed.query or parsed.fragment):
        raise ConfigurationFailed("azure_endpoint_invalid")
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}", deployment):
        raise ConfigurationFailed("azure_deployment_invalid")
    return {"AI_PROVIDER": provider, "AZURE_OPENAI_BASE_URL": base.rstrip("/") + "/",
            "AZURE_OPENAI_DEPLOYMENT": deployment}


def preflight(scope, desired):
    app = az("webapp", "show", *scope)
    origin = urlsplit(os.environ["AZURE_WEBAPP_URL"])
    if (origin.scheme != "https" or origin.hostname != app.get("defaultHostName")
            or origin.username or origin.password or origin.port or origin.query
            or origin.fragment or origin.path not in ("", "/")):
        raise ConfigurationFailed("deployment_target_mismatch")
    current = settings(scope)
    if not current.get("DATABASE_URL"):
        raise ConfigurationFailed("production_database_not_configured")
    if desired.get("AI_PROVIDER") == "azure-openai":
        resource_group = os.environ["AZURE_OPENAI_RESOURCE_GROUP"]
        account_name = os.environ["AZURE_OPENAI_RESOURCE_NAME"]
        deployed = az("cognitiveservices", "account", "deployment", "show",
                      "--resource-group", resource_group, "--name", account_name,
                      "--deployment-name", desired["AZURE_OPENAI_DEPLOYMENT"])
        properties = deployed.get("properties", {})
        if properties.get("provisioningState") != "Succeeded":
            raise ConfigurationFailed("azure_model_deployment_not_ready")
        model = properties.get("model", {})
        if model.get("name") != os.environ.get("AZURE_OPENAI_MODEL", desired["AZURE_OPENAI_DEPLOYMENT"]):
            raise ConfigurationFailed("azure_model_identity_mismatch")
        version = os.environ.get("AZURE_OPENAI_MODEL_VERSION")
        if version and model.get("version") != version:
            raise ConfigurationFailed("azure_model_version_mismatch")
        print(json.dumps({"preflight": "passed", "app": app["name"], "host": app["defaultHostName"],
                          "location": app.get("location"), "provider": "azure-openai",
                          "deployment": desired["AZURE_OPENAI_DEPLOYMENT"],
                          "model": properties.get("model", {}).get("name"),
                          "version": properties.get("model", {}).get("version")}, sort_keys=True))
    else:
        print(json.dumps({"preflight": "passed", "app": app["name"], "provider": "google"}))


def configure(scope, desired, backup):
    # Save only settings that this script changes. The runner file is never an artifact.
    current = settings(scope)
    previous = {key: current[key] for key in SETTING_NAMES if key in current}
    with backup.open("x", encoding="utf-8") as output:
        os.chmod(backup, 0o600)
        json.dump(previous, output)
    if desired.get("AI_PROVIDER") == "azure-openai":
        keys = az("cognitiveservices", "account", "keys", "list", "--resource-group",
                  os.environ["AZURE_OPENAI_RESOURCE_GROUP"], "--name", os.environ["AZURE_OPENAI_RESOURCE_NAME"])
        key = keys.get("key1")
        if not isinstance(key, str) or not key or "\n" in key or "\r" in key:
            raise ConfigurationFailed("azure_key_unavailable")
        if os.environ.get("GITHUB_ACTIONS") == "true":
            print("::add-mask::" + key, flush=True)
        desired["AZURE_OPENAI_API_KEY"] = key
    az("webapp", "config", "appsettings", "set", *scope, "--settings",
       *(key + "=" + value for key, value in desired.items()))
    actual = settings(scope)
    if any(actual.get(key) != value for key, value in desired.items()):
        raise ConfigurationFailed("application_settings_verification_failed")
    print(json.dumps({"configuration": "passed", "provider": desired.get("AI_PROVIDER") or "google"}))


def rollback(scope, backup):
    if not backup.exists():
        print('{"rollback":"not_needed"}')
        return
    previous = json.loads(backup.read_text("utf-8"))
    if not isinstance(previous, dict) or any(key not in SETTING_NAMES for key in previous):
        raise ConfigurationFailed("rollback_snapshot_invalid")
    if previous:
        az("webapp", "config", "appsettings", "set", *scope, "--settings",
           *(key + "=" + value for key, value in previous.items()))
    added = [key for key in SETTING_NAMES if key not in previous]
    if added:
        az("webapp", "config", "appsettings", "delete", *scope, "--setting-names", *added)
    az("webapp", "restart", *scope)
    print('{"rollback":"passed"}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("preflight", "configure", "rollback", "cleanup"))
    args = parser.parse_args()
    backup = Path(os.environ["RUNNER_TEMP"]) / "ai-settings-rollback.json"
    try:
        if args.mode == "cleanup":
            backup.unlink(missing_ok=True)
            return 0
        scope = ("--resource-group", os.environ["AZURE_RESOURCE_GROUP"], "--name", os.environ["AZURE_WEBAPP_NAME"])
        if args.mode == "rollback":
            rollback(scope, backup)
        elif args.mode == "preflight":
            preflight(scope, desired_settings())
        else:
            configure(scope, desired_settings(), backup)
        return 0
    except ConfigurationFailed as error:
        print(json.dumps({"configuration": "failed", "reason": str(error)}))
        return 1
    except Exception:
        print('{"configuration":"failed","reason":"configuration_unavailable"}')
        return 1


if __name__ == "__main__":
    sys.exit(main())
