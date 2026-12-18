import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  HardDrive,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from "lucide-react";
import { idbAvailable, DB_NAME } from "../storage/idb";
import { exportVault, importVault, panicWipe, storageFootprint } from "../storage/vaultDb";

type StorageKind = "indexeddb" | "memory";

interface Footprint {
  usageBytes: number | null;
  quotaBytes: number | null;
  rows: { store: string; count: number }[];
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Vault controls: storage badge, Export / Import / Panic Wipe. Rendered inside the
 * OS Top Bar menu and in Settings on the static site.
 */
export function VaultPanel({ onLoadSample }: { onLoadSample?: () => void }) {
  const [kind, setKind] = useState<StorageKind>("indexeddb");
  const [dbOnline, setDbOnline] = useState<boolean | null>(null);
  const [footprint, setFootprint] = useState<Footprint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const available = await idbAvailable();
    setDbOnline(available);
    setKind(available ? "indexeddb" : "memory");
    if (available) {
      try {
        setFootprint(await storageFootprint());
      } catch {
        setFootprint(null);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onExport = async () => {
    setBusy("export");
    try {
      const envelope = await exportVault();
      const blob = new Blob([JSON.stringify(envelope, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `myday-vault-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({ tone: "ok", text: "Vault exported. The file contains everything stored in this browser." });
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Export failed." });
    } finally {
      setBusy(null);
    }
  };

  const onImportFile = async (file: File) => {
    setBusy("import");
    try {
      const text = await file.text();
      const result = await importVault(JSON.parse(text));
      if (result.ok) {
        setNotice({ tone: "ok", text: "Vault imported. Reloading so every view reads the restored data." });
        setTimeout(() => window.location.reload(), 700);
      } else {
        setNotice({ tone: "err", text: result.error ?? "Import rejected." });
      }
    } catch (err) {
      setNotice({
        tone: "err",
        text: err instanceof Error ? `Import failed: ${err.message}` : "Import failed.",
      });
    } finally {
      setBusy(null);
    }
  };

  const onWipe = async () => {
    setBusy("wipe");
    try {
      await panicWipe();
      setNotice({ tone: "ok", text: "Panic wipe complete. Every local record is gone." });
      setConfirmWipe(false);
      setTimeout(() => window.location.reload(), 700);
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Wipe failed." });
    } finally {
      setBusy(null);
    }
  };

  const totalRows = footprint?.rows.reduce((sum, r) => sum + r.count, 0) ?? 0;

  return (
    <section
      aria-label="Data vault"
      style={{
        border: "1px solid var(--hairline)",
        borderRadius: 12,
        padding: 16,
        background: "var(--surface, #fff)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        {dbOnline ? (
          <Wifi size={16} aria-hidden />
        ) : (
          <WifiOff size={16} aria-hidden />
        )}
        <strong>Data vault</strong>
        <span
          style={{
            marginLeft: "auto",
            fontSize: 12,
            color: "var(--muted)",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <HardDrive size={13} aria-hidden />
          {dbOnline === null
            ? "checking…"
            : kind === "indexeddb"
              ? `IndexedDB · ${DB_NAME} · ${totalRows} rows · ${formatBytes(footprint?.usageBytes ?? null)}`
              : "In-memory fallback — data will not survive a refresh"}
        </span>
      </div>

      <p style={{ fontSize: 13, color: "var(--ink-soft, #334155)", margin: "4px 0 12px" }}>
        Everything you log on this site lives only in this browser. Export writes one JSON
        file you own; Import restores it; Panic Wipe deletes it all immediately.
      </p>

      {kind === "memory" && (
        <div
          role="status"
          style={{
            background: "#FFF7E6",
            border: "1px solid #E5C363",
            color: "#5C4400",
            borderRadius: 8,
            padding: "8px 12px",
            fontSize: 13,
            marginBottom: 12,
          }}
        >
          This browser is blocking local database storage (private mode or hardened settings).
          My-Day switched to in-memory storage: everything works, but records disappear when you
          close the tab. Nothing was lost and nothing crashed.
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="button" onClick={onExport} disabled={busy !== null}
          style={btn()}>
          <Download size={14} aria-hidden /> Export vault
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy !== null}
          style={btn()}>
          <Upload size={14} aria-hidden /> Import vault
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onImportFile(f);
            e.target.value = "";
          }}
        />
        {onLoadSample && (
          <button type="button" onClick={onLoadSample} disabled={busy !== null} style={btn()}>
            <Sparkles size={14} aria-hidden /> Load 14-day sample
          </button>
        )}
        <button
          type="button"
          onClick={() => setConfirmWipe(true)}
          disabled={busy !== null}
          style={{ ...btn(), color: "#B3261E", borderColor: "#E8B3AF" }}
        >
          <Trash2 size={14} aria-hidden /> Panic wipe
        </button>
      </div>

      {confirmWipe && (
        <div
          role="alertdialog"
          aria-label="Confirm panic wipe"
          style={{
            marginTop: 12,
            border: "1px solid #E8B3AF",
            background: "#FDF3F2",
            borderRadius: 8,
            padding: 12,
          }}
        >
          <p style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, color: "#5F2120", margin: 0 }}>
            <AlertTriangle size={16} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
            Delete every record in this browser — profile, days, meals, goals, agent history —
            plus exported preferences? This cannot be undone.
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button type="button" onClick={onWipe} disabled={busy === "wipe"} style={{ ...btn(), color: "#B3261E", borderColor: "#E8B3AF" }}>
              <Check size={14} aria-hidden /> {busy === "wipe" ? "Wiping…" : "Yes, delete everything"}
            </button>
            <button type="button" onClick={() => setConfirmWipe(false)} style={btn()}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {notice && (
        <p
          role="status"
          style={{
            marginTop: 10,
            fontSize: 13,
            color: notice.tone === "ok" ? "#1B6E3C" : "#B3261E",
          }}
        >
          {notice.text}
        </p>
      )}

      <p style={{ marginTop: 12, fontSize: 12, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center" }}>
        <ShieldCheck size={13} aria-hidden />
        Zero-network storage: writes never leave this device.
      </p>
    </section>
  );
}

function btn(): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "8px 12px",
    borderRadius: 8,
    border: "1px solid var(--hairline, rgba(15,23,42,0.08))",
    background: "var(--canvas, #F7F8FA)",
    color: "var(--ink, #0F172A)",
    fontSize: 13,
    cursor: "pointer",
  };
}
