"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Button } from "antd";
import { CloudSyncOutlined, WifiOutlined } from "@ant-design/icons";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type PwaContextValue = {
  isOnline: boolean;
  isStandalone: boolean;
  isIos: boolean;
  canInstall: boolean;
  hasUpdate: boolean;
  promptInstall: () => Promise<"accepted" | "dismissed" | "ios" | "unavailable">;
  applyUpdate: () => void;
};

const PwaContext = createContext<PwaContextValue>({
  isOnline: true,
  isStandalone: false,
  isIos: false,
  canInstall: false,
  hasUpdate: false,
  promptInstall: async () => "unavailable",
  applyUpdate: () => {},
});

export function usePwa() {
  return useContext(PwaContext);
}

export default function PwaRegistration({ children }: { children?: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState(true);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [canInstall, setCanInstall] = useState(false);
  const [hasUpdate, setHasUpdate] = useState(false);
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const standaloneMatch = window.matchMedia("(display-mode: standalone)");
    const updateStandalone = () => {
      const iosStandalone = Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
      setIsStandalone(standaloneMatch.matches || iosStandalone);
    };
    updateStandalone();
    standaloneMatch.addEventListener("change", updateStandalone);

    const ua = navigator.userAgent;
    const iosDevice = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIsIos(iosDevice);

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      deferredPromptRef.current = event as BeforeInstallPromptEvent;
      setCanInstall(true);
    };
    const onAppInstalled = () => {
      deferredPromptRef.current = null;
      setCanInstall(false);
      setIsStandalone(true);
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);

    let reloading = false;
    const onControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };

    const registerSw = async () => {
      if (!("serviceWorker" in navigator)) return;
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
      try {
        const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        if (registration.waiting && navigator.serviceWorker.controller) {
          waitingWorkerRef.current = registration.waiting;
          setHasUpdate(true);
        }
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              waitingWorkerRef.current = installing;
              setHasUpdate(true);
            }
          });
        });
      } catch {
        // The app remains fully usable when service workers are unavailable.
      }
    };

    const onLoad = () => {
      void registerSw();
    };

    if (document.readyState === "complete") {
      void registerSw();
    } else {
      window.addEventListener("load", onLoad, { once: true });
    }

    return () => {
      standaloneMatch.removeEventListener("change", updateStandalone);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
      window.removeEventListener("load", onLoad);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "ios" | "unavailable"> => {
    const promptEvent = deferredPromptRef.current;
    if (promptEvent) {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      deferredPromptRef.current = null;
      setCanInstall(false);
      return outcome;
    }
    if (isIos && !isStandalone) return "ios";
    return "unavailable";
  }, [isIos, isStandalone]);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      waiting.postMessage({ type: "SKIP_WAITING" });
    } else {
      window.location.reload();
    }
  }, []);

  return (
    <PwaContext.Provider value={{ isOnline, isStandalone, isIos, canInstall, hasUpdate, promptInstall, applyUpdate }}>
      {!isOnline && (
        <div className="pwa-status-bar is-offline" role="status" aria-live="polite">
          <WifiOutlined />
          <span>Bạn đang ngoại tuyến. Dữ liệu sẽ đồng bộ lại khi có mạng.</span>
        </div>
      )}
      {isOnline && hasUpdate && (
        <div className="pwa-status-bar is-update" role="status" aria-live="polite">
          <CloudSyncOutlined />
          <span>Đã có phiên bản mới của ứng dụng.</span>
          <Button size="small" type="primary" onClick={applyUpdate}>Cập nhật</Button>
        </div>
      )}
      {children}
    </PwaContext.Provider>
  );
}
