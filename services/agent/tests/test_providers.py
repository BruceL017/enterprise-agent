import httpx
import pytest

from app import providers
from app.providers import ProviderStatus, call_openai_compatible_chat, chat_with_tools, provider_statuses, select_provider


PROVIDER_ENV_KEYS = [
    "LLM_API_KEY",
    "LLM_PROVIDER",
    "LLM_MODEL",
    "LLM_BASE_URL",
    "LLM_TIMEOUT_SECONDS",
    "LLM_RETRY_ATTEMPTS",
    "LLM_RATE_LIMIT_PER_MINUTE",
    "ENABLE_REAL_PROVIDER_CALLS",
    "LLM_DISABLE_FALLBACK",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "DEEPSEEK_API_KEY",
    "ZHIPU_API_KEY",
    "KIMI_API_KEY",
]


def clear_provider_env(monkeypatch):
    for key in PROVIDER_ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    providers._REQUEST_TIMESTAMPS.clear()


def test_provider_statuses_include_required_providers():
    providers = {status.provider for status in provider_statuses()}
    assert {"anthropic", "openai", "gemini", "deepseek", "zhipu", "kimi"}.issubset(providers)


def test_select_provider_has_deterministic_fallback_when_unconfigured(monkeypatch):
    clear_provider_env(monkeypatch)
    selected = select_provider()
    assert selected.provider == "deterministic-local"


def test_select_provider_prefers_first_configured_provider(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    selected = select_provider()

    assert selected.provider == "openai"
    assert selected.fallback_to == "gemini"


@pytest.mark.asyncio
async def test_chat_with_tools_keeps_claude_style_contract(monkeypatch):
    clear_provider_env(monkeypatch)

    result = await chat_with_tools([{"role": "user", "content": "Need sql data and mcp tool review"}], [])

    assert result["provider"] == "deterministic-local"
    assert result["provider_mode"] == "deterministic_fallback"
    assert all(tool_call["type"] == "tool_use" for tool_call in result["tool_calls"])
    assert {"supabase.read_sql", "mcp.call_tool", "file.write"}.issubset({tool_call["name"] for tool_call in result["tool_calls"]})


@pytest.mark.asyncio
async def test_real_provider_path_is_gated_when_disabled(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.delenv("ENABLE_REAL_PROVIDER_CALLS", raising=False)

    called = False

    async def fake_call(*args):
        nonlocal called
        called = True
        return {"provider": "openai", "tool_calls": [{"id": "x"}]}

    monkeypatch.setattr(providers, "call_openai_compatible_chat", fake_call)

    result = await chat_with_tools([{"role": "user", "content": "simple task"}], [])

    assert called is False
    assert result["provider"] == "openai"
    assert result["provider_mode"] == "adapter_fallback"


@pytest.mark.asyncio
async def test_openai_compatible_adapter_parses_tool_calls_and_usage(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("LLM_API_KEY", "test-key")

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "id": "chatcmpl_test",
                "choices": [
                    {
                        "message": {
                            "content": "",
                            "tool_calls": [
                                {
                                    "id": "call_1",
                                    "function": {"name": "mock__analyze", "arguments": "{\"goal\":\"safe\"}"},
                                }
                            ],
                        }
                    }
                ],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
            }

    class FakeClient:
        def __init__(self, timeout):
            self.timeout = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def post(self, url, headers, json):
            assert url == "https://example.test/v1/chat/completions"
            assert headers["Authorization"] == "Bearer test-key"
            assert json["model"] == "gpt-test"
            return FakeResponse()

    monkeypatch.setattr(providers.httpx, "AsyncClient", FakeClient)

    result = await call_openai_compatible_chat(
        [{"role": "user", "content": "Plan safely"}],
        [{"name": "mock.analyze", "input_schema": {"type": "object", "properties": {"goal": {"type": "string"}}}}],
        ProviderStatus(provider="openai", configured=True, default_model="gpt-test", fallback_to="gemini", base_url="https://example.test/v1/chat/completions", api_key_env="LLM_API_KEY"),
    )

    assert result["provider"] == "openai"
    assert result["raw_provider_response_id"] == "chatcmpl_test"
    assert result["tool_calls"][0]["name"] == "mock.analyze"
    assert result["provider_telemetry"]["usage"]["total_tokens"] == 15


@pytest.mark.asyncio
async def test_provider_timeout_retries_then_falls_back(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("ENABLE_REAL_PROVIDER_CALLS", "true")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("LLM_RETRY_ATTEMPTS", "1")
    calls = 0

    async def no_sleep(*args):
        return None

    class FakeClient:
        def __init__(self, timeout):
            self.timeout = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def post(self, *args, **kwargs):
            nonlocal calls
            calls += 1
            raise httpx.TimeoutException("timeout")

    monkeypatch.setattr(providers.asyncio, "sleep", no_sleep)
    monkeypatch.setattr(providers.httpx, "AsyncClient", FakeClient)

    result = await chat_with_tools([{"role": "user", "content": "simple task"}], [{"name": "mock.analyze"}])

    assert calls == 2
    assert result["provider_mode"] == "adapter_fallback"
    assert result["provider_telemetry"]["fallback_reason"]["category"] == "provider_timeout"


@pytest.mark.asyncio
async def test_provider_rate_limit_falls_back(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("ENABLE_REAL_PROVIDER_CALLS", "true")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_RATE_LIMIT_PER_MINUTE", "1")
    providers._REQUEST_TIMESTAMPS.append(providers.time.monotonic())

    result = await chat_with_tools([{"role": "user", "content": "simple task"}], [{"name": "mock.analyze"}])

    assert result["provider_mode"] == "adapter_fallback"
    assert result["provider_telemetry"]["fallback_reason"]["category"] == "provider_rate_limited"
