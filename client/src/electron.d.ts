export {};

declare global {
  interface Window {
    echoDesktopNotifications?: {
      showNotification(options: { title: string; body?: string; tag?: string }): string;
      onNotificationClick(handler: (id: string) => void): () => void;
    };
    echoDesktopConfig?: {
      backendUrl?: string;
      appVersion?: string;
      wasUpdated?: boolean;
      saveBackendUrl(value: string): Promise<{ ok: boolean; error?: string }>;
      changeBackendUrl(value: string): Promise<{ ok: boolean; error?: string }>;
      getFullscreen(): Promise<{ ok: boolean; fullScreen: boolean }>;
      toggleFullscreen(): Promise<{ ok: boolean; fullScreen: boolean }>;
      openWindowsPath?(value: string): Promise<{ ok: boolean; error?: string }>;
      onFullscreenChange(handler: (fullScreen: boolean) => void): () => void;
    };
    echoDesktopApps?: {
      open(options: { key: string; url: string; userId: string }): Promise<void>;
      getZoomFactor(): number;
      setBounds(key: string, bounds: { x: number; y: number; width: number; height: number } | null): void;
      close(key: string): void;
      command(key: string, command: "back" | "reload"): void;
      onState(handler: (key: string, state: { url: string; canGoBack: boolean; loading: boolean }) => void): () => void;
      onError(handler: (key: string, message: string) => void): () => void;
    };
    echoDesktopAuth?: {
      loadToken(): Promise<string | null>;
      saveToken(token: string): Promise<{ ok: boolean }>;
      clearToken(): Promise<{ ok: boolean }>;
      startRhssoLogin(): Promise<{ ok: boolean; error?: string }>;
    };
  }
}
