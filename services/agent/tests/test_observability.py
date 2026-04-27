from app.observability import redact_secrets


def test_redact_secrets_removes_nested_credentials():
    provider_like_secret = "sk-" + "abcdefghijklmnopqrstuvwxyz"
    github_like_secret = "ghp_" + "abcdefghijklmnopqrstuvwxyz123456"
    payload = {
        "apiKey": "sk-test",
        "nested": {"authorization": "Bearer token", "safe": "visible"},
        "items": [{"password": "pw"}, {"value": "ok"}],
        "content": f"provider key {provider_like_secret} and {github_like_secret}",
    }

    assert redact_secrets(payload) == {
        "apiKey": "[redacted]",
        "nested": {"authorization": "[redacted]", "safe": "visible"},
        "items": [{"password": "[redacted]"}, {"value": "ok"}],
        "content": "provider key [redacted] and [redacted]",
    }
