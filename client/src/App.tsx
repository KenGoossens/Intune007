import { useEffect } from "react";
import ClassicShell from "./components/ClassicShell.tsx";
import NightOpsShell from "./components/nightops/NightOpsShell.tsx";
import { useSettingsStore } from "./stores/settingsStore.ts";

const NIGHTOPS_FONTS_ID = "nightops-fonts";
const NIGHTOPS_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500&display=swap";

/**
 * Picks the shell from the UI mode in Settings. The mode is mirrored onto
 * <html data-ui>, which swaps the gray palette every panel is styled with.
 */
export default function App() {
  const uiMode = useSettingsStore((s) => s.uiMode);

  useEffect(() => {
    document.documentElement.dataset.ui = uiMode;
    // Night Ops typography loads only when that mode is on, so the classic
    // UI makes no font requests it didn't make before.
    if (uiMode === "nightops" && !document.getElementById(NIGHTOPS_FONTS_ID)) {
      const link = document.createElement("link");
      link.id = NIGHTOPS_FONTS_ID;
      link.rel = "stylesheet";
      link.href = NIGHTOPS_FONTS_HREF;
      document.head.appendChild(link);
    }
  }, [uiMode]);

  return uiMode === "nightops" ? <NightOpsShell /> : <ClassicShell />;
}
