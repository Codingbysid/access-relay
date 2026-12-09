/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  readonly VITE_MUSEUM_ORIGIN: string;
  readonly VITE_CAFES_ORIGIN: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
