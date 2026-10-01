/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SWAGGER_URL?: string
  readonly VITE_KAFKA_UI_URL?: string
  readonly VITE_MINIO_URL?: string
  readonly VITE_GATEWAY_PORT?: string
  readonly VITE_AI_PORT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
