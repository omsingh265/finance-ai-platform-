from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Shared secret for every endpoint except /health and /ai/health. Startup fails when unset.
    internal_token: str = ""
    # Comma separated browser origins allowed by CORS.
    cors_origins: str = "http://localhost:3000"
    # Only these recipient domains may be emailed by the chat assistant.
    email_allowed_domains: str = "example.com,financeai.com"

    # LLM: ollama (free local open-source model) | openai (paid, opt-in) | mock (no model, deterministic templates).
    # .env (written by scripts/bootstrap-env.sh / setup-ollama.sh) decides; the code default is the safe offline one.
    llm_provider: str = "mock"
    embedding_provider: str = "hash"  # hash | ollama | openai
    llm_timeout_seconds: float = 60.0  # one attempt for answers/summaries
    llm_routing_timeout_seconds: float = 20.0  # routing is on the critical path of every chat message
    llm_retries: int = 1  # extra attempts after the first one
    llm_temperature: float = 0.1
    llm_concurrency: int = 2  # one local GPU: generations beyond this wait their turn
    llm_breaker_threshold: int = 3  # consecutive failed calls before the LLM is skipped ...
    llm_breaker_reset_seconds: float = 60.0  # ... for this long (callers use their template fallback)
    llm_warmup: bool = True

    ollama_base_url: str = "http://host.docker.internal:11434"
    ollama_model: str = "qwen3.5:4b"
    ollama_embed_model: str = "nomic-embed-text"
    ollama_num_ctx: int = 4096
    ollama_keep_alive: str = "10m"  # how long an idle model stays in RAM (~6 GB for the 4B model)

    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    openai_embed_model: str = "text-embedding-3-small"

    qdrant_host: str = "localhost"
    qdrant_port: int = 6333
    qdrant_api_key: str = ""
    qdrant_collection: str = "finance-docs"

    kafka_bootstrap_servers: str = "localhost:29092"
    mcp_server_url: str = "http://localhost:8020/mcp"

    policies_dir: str = "policies"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def email_domain_list(self) -> set[str]:
        return {d.strip().lower() for d in self.email_allowed_domains.split(",") if d.strip()}


settings = Settings()
