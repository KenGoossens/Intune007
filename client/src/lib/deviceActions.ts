import { useState } from "react";

export type DeviceAction = "sync" | "restart" | "autopilot";
export interface DeviceActionResult { action: DeviceAction; ok: boolean; msg: string }

/**
 * Remote actions for one device, shared by the classic Device Card and the
 * Night Ops dossier. Sync and restart go through the agent; Autopilot checks
 * readiness and runs the automatic fixes when the check fails.
 */
export function useDeviceActions(deviceName: string, serialNumber: string) {
  const [loading, setLoading] = useState<DeviceAction | null>(null);
  const [result, setResult] = useState<DeviceActionResult | null>(null);

  const callAgent = async (action: DeviceAction, prompt: string) => {
    setLoading(action);
    setResult(null);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: prompt, history: [] }),
      });
      const data = await res.json();
      setResult({ action, ok: !data.error, msg: (data.response || "Done").substring(0, 200) });
    } catch {
      setResult({ action, ok: false, msg: "Request failed" });
    } finally {
      setLoading(null);
    }
  };

  const prepareAutopilot = async () => {
    setLoading("autopilot");
    setResult(null);
    try {
      const res = await fetch("/api/autopilot-readiness/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serialNumber, deviceName }),
      });
      const data = await res.json();
      const score = data.readinessScore ?? 0;
      const checks = (data.checks || []) as Array<{ step: string; status: string; detail: string }>;
      const failedChecks = checks.filter((c) => c.status === "fail");

      if (score >= 80 && failedChecks.length === 0) {
        setResult({ action: "autopilot", ok: true, msg: `Autopilot ready! Score: ${score}%. All checks passed.` });
      } else {
        const remRes = await fetch("/api/autopilot-readiness/remediate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ serialNumber }),
        });
        const remData = await remRes.json();
        const fixed = (remData.steps || []).filter((s: { status: string }) => s.status === "fixed").length;
        const manual = (remData.steps || []).filter((s: { status: string }) => s.status === "manual_required").length;

        if (fixed > 0 && manual === 0) {
          setResult({ action: "autopilot", ok: true, msg: `Autopilot prepared! ${fixed} issue(s) fixed. Score: ${remData.postCheckScore ?? score}%` });
        } else if (fixed > 0) {
          setResult({ action: "autopilot", ok: true, msg: `${fixed} fixed, ${manual} need manual action. Check Autopilot Readiness for details.` });
        } else if (!remData.deviceFound) {
          setResult({ action: "autopilot", ok: false, msg: "Device not registered in Autopilot. Use the agent to deploy a hash collector first." });
        } else {
          setResult({ action: "autopilot", ok: false, msg: `${manual} issue(s) need manual action. ${(remData.summary || "").substring(0, 100)}` });
        }
      }
    } catch {
      setResult({ action: "autopilot", ok: false, msg: "Autopilot check failed" });
    } finally {
      setLoading(null);
    }
  };

  return {
    loading,
    result,
    clearResult: () => setResult(null),
    sync: () => callAgent("sync", `sync device ${deviceName}`),
    restart: () => callAgent("restart", `restart device ${deviceName}`),
    prepareAutopilot,
  };
}
