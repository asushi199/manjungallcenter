"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setPpdUser } from "@/lib/actions/ppd-setting";

export type PpdAccountOption = { id: number; nama: string; jawatan: string; sektor: string };

export default function PpdAccountSection({
  options,
  currentUserId,
}: {
  options: PpdAccountOption[];
  currentUserId: number | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState<string>(currentUserId ? String(currentUserId) : "");
  const [isSaving, startSave] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function onSave() {
    setMsg(null);
    startSave(async () => {
      const result = await setPpdUser({ userId: value ? Number(value) : null });
      if (!result.ok) {
        setMsg({ ok: false, text: result.error });
        return;
      }
      setMsg({ ok: true, text: "Akaun Pegawai PPD disimpan." });
      router.refresh();
    });
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        Akaun Pegawai PPD (Takwim)
      </h2>
      <p className="mt-2 text-sm text-slate-600">
        Aktiviti Takwim yang ditanda <strong>Perlu kehadiran Tuan PPD</strong> akan dimasukkan
        secara automatik ke takwim akaun ini. Tukar akaun di sini apabila pegawai bertukar; aktiviti
        akan dipaut semula kepada akaun baharu apabila disunting. Pegawai PPD boleh memadam rekod
        sendiri di Pergerakan Saya jika tidak hadir.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          className="input max-w-xs"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={isSaving}
        >
          <option value="">— Belum ditetapkan —</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nama}
              {o.jawatan ? ` (${o.jawatan})` : ""} — {o.sektor}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="rounded-md bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          onClick={onSave}
          disabled={isSaving}
        >
          {isSaving ? "Menyimpan..." : "Simpan"}
        </button>
        {msg && (
          <span className={msg.ok ? "text-sm font-medium text-emerald-700" : "text-sm font-medium text-red-700"}>
            {msg.text}
          </span>
        )}
      </div>
    </section>
  );
}
