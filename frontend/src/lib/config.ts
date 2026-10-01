// Dev-tool links and ports shown on the dashboard; override via VITE_* env vars (see .env.example).
const env = import.meta.env

export const SWAGGER_URL = env.VITE_SWAGGER_URL || 'http://localhost:8010/docs'
export const KAFKA_UI_URL = env.VITE_KAFKA_UI_URL || 'http://localhost:8090'
export const MINIO_URL = env.VITE_MINIO_URL || 'http://localhost:9011'
export const GATEWAY_PORT = env.VITE_GATEWAY_PORT || '8080'
export const AI_PORT = env.VITE_AI_PORT || '8010'
