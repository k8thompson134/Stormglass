import { useState } from "react";
import { getApiToken, setApiToken } from "../../services/api";

export default function ApiTokenPanel() {
  const [saved, setSaved] = useState(Boolean(getApiToken()));
  const [draft, setDraft] = useState("");

  const save = () => {
    setApiToken(draft);
    setSaved(Boolean(draft.trim()));
    setDraft("");
  };

  const clear = () => {
    setApiToken("");
    setSaved(false);
  };

  return (
    <div className="border-t border-[#1e2d45] pt-5">
      <label className="text-[10px] text-gray-300 font-bold uppercase tracking-wider block mb-2">
        API Access
      </label>
      <p className="text-[11px] text-gray-300 mb-3">
        Weather is public. Symptom logging and changing the location need your
        API token, saved only on this device. Apps like OpenClaw use the same
        token as a Bearer header.
      </p>
      <div className="bg-[#0f172a] rounded-xl border border-[#1e2d45] p-3 space-y-2">
        {saved ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[11px] text-emerald-400">
              Token saved on this device
            </span>
            <button
              onClick={clear}
              className="text-[11px] text-gray-400 hover:text-gray-200 transition-colors"
            >
              Remove
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <input
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Paste API token"
              aria-label="API token"
              autoComplete="off"
              className="flex-1 bg-transparent text-[11px] font-mono text-gray-200 placeholder-gray-600 outline-none"
            />
            <button
              onClick={save}
              disabled={!draft.trim()}
              className="text-[11px] text-blue-300 hover:text-blue-200 disabled:text-gray-600 transition-colors"
            >
              Save
            </button>
          </div>
        )}
        <p className="text-[10px] text-gray-500">
          Endpoint:{" "}
          <span className="font-mono text-gray-300">
            {window.location.origin}/api/briefing
          </span>
        </p>
      </div>
    </div>
  );
}
