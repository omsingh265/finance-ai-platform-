from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"

    qdrant_host: str = "localhost"
    qdrant_port: int = 6333
    qdrant_collection: str = "finance-docs"

    postgres_url: str = "postgresql://fap:fap_secret@localhost:5432/finance_platform"

    kafka_bootstrap_servers: str = "localhost:29092"

    minio_endpoint: str = "localhost:9000"
    minio_access_key: str = "minioadmin"
    minio_secret_key: str = "minioadmin"
    minio_bucket: str = "finance-docs"


settings = Settings()
