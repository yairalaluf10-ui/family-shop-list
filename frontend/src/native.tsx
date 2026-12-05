import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { routeForUrl } from "./logic";

export const isNative = Capacitor.isNativePlatform();

/** Native share sheet in the app; null when unavailable so the caller falls back to the web share / copy. */
export async function nativeShare(title: string, url: string): Promise<boolean> {
  if (!isNative) return false;
  try {
    await Share.share({ title, url });
  } catch {
    /* dismissed */
  }
  return true;
}

/** Wires the app shell: group links open in the app, and the Android back button navigates instead of closing. */
export function NativeBridge() {
  const nav = useNavigate();
  const loc = useLocation();

  useEffect(() => {
    if (!isNative) return;
    const sub = CapApp.addListener("appUrlOpen", ({ url }) => {
      const route = routeForUrl(url); // only group links are accepted; anything else is ignored
      if (route) nav(route);
    });
    return () => void sub.then((h) => h.remove());
  }, [nav]);

  useEffect(() => {
    if (!isNative) return;
    const sub = CapApp.addListener("backButton", () => {
      if (loc.pathname === "/") void CapApp.exitApp();
      else nav(-1);
    });
    return () => void sub.then((h) => h.remove());
  }, [nav, loc.pathname]);

  return null;
}
