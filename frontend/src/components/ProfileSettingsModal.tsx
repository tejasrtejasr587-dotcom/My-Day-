import { useState } from "react";
import { X } from "lucide-react";
import { api } from "../api/client";
import type { GoalType, Sex, UserProfile } from "../types/chronos";

interface Props {
  profile: UserProfile;
  onClose: () => void;
  onSaved: () => Promise<void>;
  children?: React.ReactNode;
}

export function ProfileSettingsModal({ profile, onClose, onSaved, children }: Props) {
  const [form, setForm] = useState({
    age: profile.age,
    sex: profile.sex as Sex,
    height_cm: profile.height_cm,
    weight_kg: profile.weight_kg,
    timezone: profile.timezone,
    target_wake_time: profile.target_wake_time,
    target_sleep_time: profile.target_sleep_time,
    goal_type: profile.goal_type as GoalType,
    target_daily_deep_work_hrs: profile.target_daily_deep_work_hrs,
    target_protein_g: profile.target_protein_g ?? Math.round(profile.weight_kg * 1.8),
  });
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateProfile(form);
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white border border-black/10 shadow-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#1D1D1F]">Profile & Targets</h2>
            <p className="text-xs text-[#6E6E73]">
              Drives Mifflin-St Jeor BMR, Daylight Window & Adaptive TDEE targets
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F5F5F7] text-[#6E6E73] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Age</span>
            <input
              type="number"
              value={form.age}
              onChange={(e) => setForm({ ...form, age: Number(e.target.value) })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Sex</span>
            <select
              value={form.sex}
              onChange={(e) => setForm({ ...form, sex: e.target.value as Sex })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5 bg-white"
            >
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Height (cm)</span>
            <input
              type="number"
              step="0.5"
              value={form.height_cm}
              onChange={(e) => setForm({ ...form, height_cm: Number(e.target.value) })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Weight (kg)</span>
            <input
              type="number"
              step="0.1"
              value={form.weight_kg}
              onChange={(e) => setForm({ ...form, weight_kg: Number(e.target.value) })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Target Wake (HH:MM)</span>
            <input
              type="time"
              value={form.target_wake_time}
              onChange={(e) => setForm({ ...form, target_wake_time: e.target.value })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Target Sleep (HH:MM)</span>
            <input
              type="time"
              value={form.target_sleep_time}
              onChange={(e) => setForm({ ...form, target_sleep_time: e.target.value })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Goal Mode</span>
            <select
              value={form.goal_type}
              onChange={(e) => setForm({ ...form, goal_type: e.target.value as GoalType })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5 bg-white"
            >
              <option value="cut">Cut</option>
              <option value="maintain">Maintain</option>
              <option value="bulk">Bulk</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Deep Work Target (hrs)</span>
            <input
              type="number"
              step="0.5"
              value={form.target_daily_deep_work_hrs}
              onChange={(e) =>
                setForm({ ...form, target_daily_deep_work_hrs: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Protein Target (g)</span>
            <input
              type="number"
              value={form.target_protein_g}
              onChange={(e) => setForm({ ...form, target_protein_g: Number(e.target.value) })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#6E6E73] font-medium">Timezone (IANA)</span>
            <input
              type="text"
              value={form.timezone}
              onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              className="w-full rounded-lg border border-black/15 px-3 py-1.5"
            />
          </label>

          <div className="col-span-2 rounded-xl bg-[#FBFBFD] border border-black/[0.06] p-3 text-[11px] text-[#6E6E73]">
            Android Companion Sync Endpoint:{" "}
            <code className="text-[#1D1D1F] font-mono">POST /api/v1/ingest/mobile</code>
          </div>

          <div className="col-span-2 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-[#F5F5F7] px-4 py-2 font-medium text-[#424245] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#1D1D1F] text-white px-4 py-2 font-medium cursor-pointer"
            >
              {saving ? "Saving..." : "Save Profile"}
            </button>
          </div>
        </form>
        {children}
      </div>
    </div>
  );
}
