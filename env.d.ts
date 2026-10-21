/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 后端接口前缀，默认走 vite 代理 /api */
  readonly VITE_API_BASE?: string
}
