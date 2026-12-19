const HOST = window.location.hostname;
const trimSlash = (url: string) => url.replace(/\/+$/, "");

const envControlUrl = import.meta.env.VITE_CONTROL_URL?.trim();
const envWhepBase = import.meta.env.VITE_WHEP_BASE_URL?.trim();

export const API_BASE = envControlUrl ? trimSlash(envControlUrl) : `http://${HOST}:3001`;
export const WHEP_URL = envWhepBase
  ? `${trimSlash(envWhepBase)}/watch/whep`
  : `http://${HOST}:8889/watch/whep`;
