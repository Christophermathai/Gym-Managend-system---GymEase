interface GymEaseKVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

interface CloudflareEnv {
  GYMEASE_CONFIG?: GymEaseKVNamespace;
  DATABASE_URL?: string;
  JWT_SECRET?: string;
  CONFIG_ENCRYPTION_KEY?: string;
  NEXT_PUBLIC_MESSAGE_BACKEND_URL?: string;
}
